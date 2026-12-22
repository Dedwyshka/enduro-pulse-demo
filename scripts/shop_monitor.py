"""Refresh offers and product details from known merchant product pages."""

import argparse
import hashlib
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from html import unescape
from http.client import HTTPException
from html.parser import HTMLParser
import json
from pathlib import Path
import re
from urllib.parse import parse_qs, urljoin, urlsplit
from urllib.request import Request, urlopen

import shop_feed
from merchant_pages import MerchantPages, SkippedPage


PREFIX = "window.ENDURO_SHOP_CATALOG = "
TIMEOUT = 8
PAGE_LIMIT = 4_000_000
INTERVAL = timedelta(hours=12)
MAX_OFFERS_PER_STORE = 25
MAX_WORKERS = 12
RUB = {"", "RUB", "RUR", "₽"}
TEXT_FIELDS = {
    "lkmoto.ru": {"product-price", "journal-stock"},
    "pitbikeclub.ru": {"item--in-stock", "item--out-of-stock", "no_avail_block", "title"},
    "tempmoto.ru": {"goodsDataMainModificationAvailable"},
    "motostyles.ru": {"store_view"},
    "mxbike.ru": {"mx-buybox", "mx-buybox__status", "mx-status--order", "mx-buybox__unavailable"},
    "crossenduro.ru": {"product-stock-data__row"},
    "motorrika.ru": {"in-stock", "out-of-stock"},
}
ASPRO_PRODUCT_HOSTS = {"crossenduro.ru", "daysen.ru", "rollingmoto.ru"}
ASPRO_DETAIL_FIELDS = {"detail-text-wrap", "js-prop-replace", "js-prop-title", "js-prop-value"}
ASPRO_PROPERTY_FIELDS = {"js-prop-title", "js-prop-value"}
MERCHANT_DESCRIPTION_FIELDS = {
    "avantsb.ru": ("#product-tab-1",),
    "bikeland.ru": ("m-0",),
    "flipup.ru": ("changeShortDescription", "#detailText"),
    "jazzmoto.ru": ("js-detail-description", "js-preview-description"),
    "moto85.ru": ("tab-vue",),
    "moto-hobby.ru": ("card_product_desc",),
    "motorrika.ru": ("description-panel",),
    "motostyles.ru": ("#desc", "detail-text-wrap"),
    "mr-moto.ru": ("description-wrapper",),
    "pitbikeclub.ru": ("product-about__text",),
    "pitbikemarket.ru": ("#tab-2",),
    "ride100mx.ru": ("description_tab_block",),
    "tempmoto.ru": ("htmlDataBlock",),
}
MERCHANT_DETAIL_SCOPE = {
    "bikeland.ru": {"js-tabs-content"},
    "moto85.ru": {"js-prop-replace", *ASPRO_PROPERTY_FIELDS},
    "jazzmoto.ru": {"js-prop-replace", *ASPRO_PROPERTY_FIELDS},
    "motorrika.ru": {"#tab-specification"},
    "moto-hobby.ru": {"tag:h1"},
    "motostyles.ru": {"description-bullet"},
    "ride100mx.ru": {"size_table_list"},
    "tempmoto.ru": {"tag:h1"},
}
MERCHANT_PROPERTY_PAIRS = {
    "pitbikeclub.ru": ("#nav-content-about-1", "list__item", "item__text", "item__count"),
    "pitbikemarket.ru": ("#tab-1", "line", "tag:b", "tag:span"),
}
VARIANT_SPEC_FIELDS = {
    "артикул", "артикул производителя", "бренд", "производитель", "код товара", "цвет", "размер",
    "размер одежды", "размер обуви", "наличие", "доступность", "цена", "снято с производства по артикулу",
    "категория", "группа", "тип товара", "код для озон", "ozon", "вес упаковки", "вес с упаковкой",
    "размер упаковки", "габариты упаковки",
}
GALLERY_FIELDS = {
    "atvarmor.ru": {"woocommerce-product-gallery__wrapper"},
    "bikeland.ru": {"catalog-element__gallery"},
    "crossenduro.ru": {"product-detail-gallery"},
    "daysen.ru": {"product-detail-gallery"},
    "flipup.ru": {"pictureSlider"},
    "jazzmoto.ru": {"detail-gallery-big"},
    "lkmoto.ru": {"image-gallery"},
    "moto85.ru": {"product-detail-gallery__container"},
    "motorrika.ru": {"product-gallery"},
    "motostyles.ru": {"product-detail-gallery"},
    "mr-moto.ru": {"slider-gallery__top"},
    "rollingmoto.ru": {"product-detail-gallery"},
}
IMAGE_TYPES = re.compile(r"\.(avif|gif|jpe?g|png|webp)$", re.I)
NON_PRODUCT_BASENAME = re.compile(
    r"^(?:no[-_ ]?(?:image|photo)(?:[-_].*)?|(?:woocommerce[-_])?placeholder(?:[-_].*)?|ogimage(?:[-_].*)?)\.",
    re.I,
)
BIKELAND_BRAND_IMAGES = {
    "alpinestars.png", "acerbis_logo.png", "logo_arctic_cat.png", "kage_logo.png", "hyosung_logo.png",
    "ebc.png", "progrip.png", "ngk.png", "ls2.png", "bike_lift.png", "mcp.png", "athena.png", "pirelli.png",
}
MERCHANT_GENERIC_IMAGES = {
    "daysen.ru": {"l7fpmu743gw62xgfv7v40xxsqb6ghuwo.png"},
    "moto-hobby.ru": {"richagi_motocross.jpg"},
}
VOID_TAGS = set("area base br col embed hr img input link meta param source track wbr".split())
SIZE_CHART = re.compile(r"\b(?:siz(?:e|ing)[ _-]+(?:chart|guide)|размерная\s+(?:сетка|таблица)|таблица\s+размеров)\b", re.I)
SPECIFICATIONS = re.compile(r"\b(?:product[ _-]+(?:specifications|characteristics)|характеристики)\b", re.I)
SALES_DESCRIPTION = re.compile(
    r"(?:^(?:купите|купить|хотите\s+купить)\b|^предлагаем\s+приобрести\b|\bможно\s+купить\s+с\s+примеркой\b|"
    r"\bкупить\s+в\s+байк\s+ленд\b|\bв\s+интернет-магазине\b.{0,30}:\s*купить\b)",
    re.I,
)


class ProductPage(HTMLParser):
    def __init__(self, fields=(), gallery_fields=(), rolling_id=None, *, host=""):
        super().__init__()
        self.host = host
        self.property_scope, self.property_group, self.property_title, self.property_value = MERCHANT_PROPERTY_PAIRS.get(
            host, ("", "js-prop-replace", "js-prop-title", "js-prop-value")
        )
        self.product_title = False
        self.data = []
        self.meta = defaultdict(list)
        self.product_scope = False
        self.script = None
        self.skip_text = False
        self.fields = set(fields)
        self.text = defaultdict(list)
        self.capture = []
        self.gallery_fields = set(gallery_fields)
        self.gallery = []
        self.gallery_stack = []
        self.rolling_id = rolling_id
        self.rolling_stack = []
        self.rolling_offers = []
        self.available_sizes = []
        self.backorder = False
        self.variant_range = None
        self.size_options = defaultdict(set)
        self.tables = []
        self.table = None
        self.table_depth = 0
        self.table_row = None
        self.table_cell = None
        self.table_caption = False
        self.property_pairs = []

    def start_table_element(self, tag, attrs):
        if tag == "table":
            self.table_depth += 1
            if self.table_depth == 1:
                labels = " ".join(attrs.get(key) or "" for key in ("class", "id", "aria-label"))
                scope = {field for record in self.capture for field in record[1]}
                classes = (attrs.get("class") or "").split()
                merchant_sizes = self.host == "ride100mx.ru" and "size_table_list" in scope
                merchant_specs = (
                    (self.host == "flipup.ru" and "stats" in classes)
                    or (self.host == "motorrika.ru" and "#tab-specification" in scope)
                    or (self.host == "motostyles.ru" and "props_list" in classes)
                )
                self.table = {
                    "sizeChart": merchant_sizes or "data-size-chart" in attrs or bool(SIZE_CHART.search(labels)),
                    "specifications": merchant_specs or "data-product-specifications" in attrs or bool(SPECIFICATIONS.search(labels)),
                    "merchantLinkColumn": self.host == "flipup.ru" and "stats" in classes,
                    "caption": [],
                    "rows": [],
                }
        elif self.table_depth == 1:
            if tag == "caption":
                self.table_caption = True
            elif tag == "tr":
                self.table_row = []
            elif tag in ("th", "td") and self.table_row is not None:
                self.table_cell = []

    def end_table_element(self, tag):
        if self.table_depth == 1:
            if tag == "caption":
                self.table_caption = False
            elif tag in ("th", "td") and self.table_cell is not None:
                self.table_row.append(clean_text(" ".join(self.table_cell)))
                self.table_cell = None
            elif tag == "tr" and self.table_row:
                self.table["rows"].append(self.table_row)
                self.table_row = None
            elif tag == "table":
                self.tables.append(self.table)
                self.table = self.table_row = self.table_cell = None
                self.table_caption = False
        if tag == "table" and self.table_depth:
            self.table_depth -= 1

    def capture_rolling_offer(self, tag, attrs, key, value):
        if self.rolling_stack:
            offer = self.rolling_stack[-1][1]
            if (attrs.get("itemtype") or "").rstrip("/").endswith("/Offer") and attrs.get("itemprop") == "offers":
                offer = defaultdict(list)
                self.rolling_offers.append(offer)
            if offer is not None and key and value:
                offer[key].append(value)
            if tag not in VOID_TAGS:
                self.rolling_stack.append((tag, offer))
        elif self.host == "moto-hobby.ru" and (attrs.get("itemtype") or "").rstrip("/").endswith("/Product"):
            self.rolling_stack.append((tag, None))
        elif tag == "div" and "product-info" in (attrs.get("class") or "").split():
            if re.fullmatch(rf"bx_\d+_{self.rolling_id}", attrs.get("id") or ""):
                self.rolling_stack.append((tag, None))

    def capture_gallery(self, tag, attrs):
        classes = set((attrs.get("class") or "").split())
        if self.gallery_stack or self.gallery_fields.intersection(classes):
            in_original_link = any(original for _, original in self.gallery_stack)
            original = tag == "a" and image_path(attrs.get("href"))
            if original:
                self.gallery.append(attrs["href"])
            if tag == "img" and not in_original_link:
                for field in ("data-large_image", "data-full", "data-zoom-image", "data-src", "src"):
                    if image_path(attrs.get(field)):
                        self.gallery.append(attrs[field])
                        break
            if tag not in VOID_TAGS:
                self.gallery_stack.append((tag, original))

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        self.capture_gallery(tag, attrs)
        if tag in {"style", "script"}:
            self.skip_text = True
        if self.host == "tempmoto.ru" and tag == "span" and any(
                "goodsDataMainModificationAvailable" in record[1] for record in self.capture):
            state = attrs.get("rel")
            if state in ("true", "false") and "available-" + state in (attrs.get("class") or "").split():
                style = re.sub(r"\s+", "", attrs.get("style") or "").lower()
                if not style and "hidden" not in attrs:
                    self.text["visible-availability"].append(state)
                elif style.rstrip(";") == "display:none":
                    self.text["hidden-availability"].append(state)
        self.start_table_element(tag, attrs)
        if tag == "script" and attrs.get("type") == "application/ld+json":
            self.script = []
        if (attrs.get("itemtype") or "").rstrip("/").endswith("/Product"):
            self.product_scope = True
        if self.host == "jazzmoto.ru":
            if attrs.get("data-offer-id"):
                self.meta["selected-id"].append(attrs["data-offer-id"])
            if (attrs.get("data-item") or "").startswith("{"):
                self.meta["selected-item"].append(attrs["data-item"])
        key = attrs.get("itemprop") or attrs.get("property")
        value = attrs.get("content") or attrs.get("href") or attrs.get("value")
        if self.rolling_id or self.host == "moto-hobby.ru":
            self.capture_rolling_offer(tag, attrs, key, value)
        if key and value and (tag == "meta" or attrs.get("itemprop")):
            self.meta[key].append(value)
        if self.host == "motostyles.ru" and self.rolling_stack and tag == "li":
            size = re.fullmatch(r"Размер: (.{1,60})", attrs.get("title") or "")
            code = attrs.get("data-onevalue") or ""
            if size and code.isdigit() and attrs.get("data-treevalue") == "746_" + code:
                self.size_options[size[1].casefold()].add(code)
        if tag == "link" and "canonical" in (attrs.get("rel") or "").split() and attrs.get("href"):
            self.meta["canonical"].append(attrs["href"])
        if tag == "h1" and attrs.get("itemprop") == "name":
            self.product_title = True
        if self.capture and tag in {"br", "p", "li", "h2", "div"}:
            active_fields = self.capture[-1][1]
            if "detail-text-wrap" in active_fields or active_fields.intersection(MERCHANT_DESCRIPTION_FIELDS.get(self.host, ())):
                self.capture[-1][2].append(" ")
        if tag not in VOID_TAGS:
            tokens = ["tag:" + tag, *(attrs.get("class") or "").split()]
            if attrs.get("id"):
                tokens.append("#" + attrs["id"])
            classes = self.fields.intersection(tokens)
            if self.host == "avantsb.ru":
                # У похожих товаров свои блоки статуса. Сопоставляем ID основной секции.
                block = attrs.get("id") or ""
                if (tag == "section" and "product-page" in tokens
                        and re.fullmatch(r"bx_\d+_\d+", block)
                        and block.rsplit("_", 1)[1] == attrs.get("data-item")):
                    self.meta["avantis-main"].append(block)
                    classes.add(block + "_availability")
                elif (tag == "div" and "status" in tokens and block.endswith("_availability")
                      and any(block in record[1] for record in self.capture)):
                    classes.add("avantis-stock")
            if (self.host == "motostyles.ru" and tag == "li"
                    and any("#desc" in record[1] for record in self.capture)):
                classes.add("description-bullet")
            if self.host == "mxbike.ru" and classes:
                scope = {field for record in self.capture for field in record[1]}
                if not {"mx-buybox", "mx-buybox__status"} <= scope:
                    classes.difference_update({"mx-status--order", "mx-buybox__unavailable"})
            if self.host == "motostyles.ru" and not self.rolling_stack:
                classes.discard("store_view")
            if self.host == "pitbikeclub.ru" and "title" in classes and not any(
                    "no_avail_block" in record[1] for record in self.capture):
                classes.remove("title")
            if "m-0" in classes and not any("js-tabs-content" in record[1] for record in self.capture):
                classes.remove("m-0")
            if "htmlDataBlock" in classes and attrs.get("itemprop") != "description":
                classes.remove("htmlDataBlock")
            if self.property_scope and self.property_group in classes and not any(
                self.property_scope in record[1] for record in self.capture
            ):
                classes.remove(self.property_group)
            property_fields = {self.property_title, self.property_value}
            if classes & property_fields and not any(self.property_group in record[1] for record in self.capture):
                classes -= property_fields
            if classes:
                self.capture.append([tag, classes, [], 0, {}])
            elif self.capture and self.capture[-1][0] == tag:
                self.capture[-1][3] += 1

    def handle_data(self, data):
        if self.script is not None:
            self.script.append(data)
        if self.skip_text:
            return
        if self.capture:
            self.capture[-1][2].append(data)
        if self.table_depth == 1 and self.table_caption:
            self.table["caption"].append(data)
        if self.table_depth == 1 and self.table_cell is not None:
            self.table_cell.append(data)

    def handle_endtag(self, tag):
        if tag in {"style", "script"}:
            self.skip_text = False
        self.end_table_element(tag)
        for index in range(len(self.rolling_stack) - 1, -1, -1):
            if self.rolling_stack[index][0] == tag:
                del self.rolling_stack[index:]
                break
        for index in range(len(self.gallery_stack) - 1, -1, -1):
            if self.gallery_stack[index][0] == tag:
                del self.gallery_stack[index:]
                break
        if tag == "script" and self.script is not None:
            try:
                self.data.append(json.loads("".join(self.script)))
            except ValueError:
                pass
            self.script = None
        if self.capture and self.capture[-1][0] == tag:
            record = self.capture[-1]
            if record[3]:
                record[3] -= 1
            else:
                self.capture.pop()
                value = " ".join("".join(record[2]).split())
                for field in record[1]:
                    if field in {self.property_title, self.property_value}:
                        for parent in reversed(self.capture):
                            if self.property_group in parent[1]:
                                parent[4].setdefault(field, value)
                                break
                    elif field == self.property_group:
                        label = record[4].get(self.property_title, "").rstrip(":").strip()
                        self.property_pairs.append((label, record[4].get(self.property_value, "")))
                    else:
                        self.text[field].append(value)


def objects(value):
    if isinstance(value, dict):
        yield value
        if schema_type(value, "BuyAction") and isinstance(value.get("object"), dict) and value["object"].get("url"):
            yield from objects(value["object"])
        for field in ("@graph", "mainEntity", "hasVariant"):
            yield from objects(value.get(field))
    elif isinstance(value, list):
        for item in value:
            yield from objects(item)


def schema_type(entry, expected):
    types = entry.get("@type", [])
    if isinstance(types, str):
        types = [types]
    return isinstance(types, list) and any(
        isinstance(value, str) and value.rsplit("/", 1)[-1] == expected for value in types
    )


def product_url(value):
    url = urlsplit(value)
    return (url.hostname or "").removeprefix("www."), url.path.rstrip("/"), parse_qs(url.query)


def exact_url(value, url):
    return isinstance(value, str) and product_url(urljoin(url, value)) == product_url(url)


def image_path(value):
    if not isinstance(value, str) or not value:
        return False
    address = urlsplit(value)
    if address.scheme not in ("", "https"):
        return False
    path = address.path.lower()
    filename = path.rsplit("/", 1)[-1]
    host = (address.hostname or "").removeprefix("www.")
    if NON_PRODUCT_BASENAME.match(filename):
        return False
    if host == "bikeland.ru" and filename in BIKELAND_BRAND_IMAGES:
        return False
    if host == "motorrika.ru" and filename.startswith("logomotorrika_"):
        return False
    if filename in MERCHANT_GENERIC_IMAGES.get(host, ()):
        return False
    extensionless_catalog_photo = (
        address.hostname in (None, "ride100mx.ru", "www.ride100mx.ru")
        and re.fullmatch(r"/upload/iblock/[^/]+/[^/]+/tmp\.[0-9a-f]{32}", path)
    )
    return bool(IMAGE_TYPES.search(path) or extensionless_catalog_photo) and not re.search(
        r"/(?:resize_cache|thumbs?|placeholders?)/|[-_]ogimage\.",
        path,
    )


def unique_photos(urls):
    seen = set()
    for url in urls:
        if not image_path(url):
            continue
        hostname, path, _ = product_url(url)
        path = re.sub(r"/image/cache/", "/image/", path, flags=re.I)
        path = re.sub(r"-\d{2,4}x\d{2,4}(?:_\d+)?(?=\.[^.]+$)", "", path, flags=re.I)
        key = (hostname, path)
        if key not in seen:
            seen.add(key)
            yield url


def schema_images(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        yield from schema_images(value.get("contentUrl") or value.get("url"))
    elif isinstance(value, list):
        for item in value:
            yield from schema_images(item)


def parse_page(html, url):
    host, path, _ = product_url(url)
    rolling = re.fullmatch(r"/product/[^/]+_(\d+)", path) if host == "rollingmoto.ru" else None
    if host == "motostyles.ru":
        rolling = re.search(r"/(\d+)$", path)
    fields = set(TEXT_FIELDS.get(host, ()))
    if host in ASPRO_PRODUCT_HOSTS:
        fields.update(ASPRO_DETAIL_FIELDS)
    fields.update(MERCHANT_DESCRIPTION_FIELDS.get(host, ()))
    fields.update(MERCHANT_DETAIL_SCOPE.get(host, ()))
    fields.update(MERCHANT_PROPERTY_PAIRS.get(host, ()))
    page = ProductPage(fields, GALLERY_FIELDS.get(host, ()), rolling.group(1) if rolling else None, host=host)
    page.feed(html)
    return page


def read_gallery(html, url, *, page=None):
    page = page if page is not None else parse_page(html, url)
    products = [node for node in objects(page.data) if schema_type(node, "Product")]
    matching = [node for node in products if exact_url(node.get("url"), url)]
    if not matching and len(products) == 1:
        matching = products
    metadata = [image for node in matching for image in schema_images(node.get("image"))]
    canonical = any(exact_url(value, url) for value in page.meta["og:url"])
    if not page.gallery and (canonical or matching or page.product_scope or "product" in page.meta["og:type"]):
        metadata.extend(page.meta["og:image"])
        if not metadata:
            metadata.extend(page.meta["image"][:1])
    addresses = (urljoin(url, image) for image in metadata + page.gallery if image_path(image))
    return list(unique_photos(addresses))


def clean_text(value):
    if not isinstance(value, str):
        return ""
    value = re.sub(r"<(script|style)\b[^>]*>.*?</\1\s*>", "", unescape(value), flags=re.I | re.S)
    return " ".join(re.sub(r"<[^>]*>", " ", value).split())


def description_excerpt(value, title=""):
    if title and (value.casefold() == title.casefold() or any(value.casefold().startswith(title.casefold() + sep) for sep in " .:—")):
        value = value[len(title):].lstrip(" .:—-")
        value = re.sub(r"^\([A-ZА-Я0-9][A-ZА-Я0-9. /-]{2,35}\)\s*[-.:—]?\s*", "", value)
    value = re.sub(r"^(?:описание товара\b[ .:—-]*|описание\s*(?:[:.—-]\s*|(?=(?-i:[A-ZА-ЯЁ])))|артикул\s*:\s*\S+\s+бренд\s*:\s*\S+\s+)", "", value, flags=re.I)
    value = re.split(r"(?i)(?<=[.!?])\s+(?:купить|купите|заказать|хотите купить)\b", value, maxsplit=1)[0]
    if not value or SALES_DESCRIPTION.search(value) or re.search(r"\bкупить с доставкой\b.*\b(?:гарантия|скидки)\b", value, re.I):
        return ""
    if re.fullmatch(r"(?:Артикул\s*:\s*\S+\s*)?(?:Бренд\s*:\s*[\w®. -]+)?", value, re.I):
        return ""
    words = value.split()
    return " ".join(words[:24]).rstrip(",;:") + ("…" if len(words) > 24 else "")


def read_size_chart(tables, url):
    chart = None
    for table in tables:
        rows = table["rows"]
        if not (table["sizeChart"] or SIZE_CHART.search(" ".join(table["caption"]))):
            continue
        if len(rows) < 2 or not 2 <= len(rows[0]) <= 6 or not all(rows[0]):
            continue
        if any(re.search(r"цен[аы]|наличие|stock|price", header, re.I) for header in rows[0]):
            continue
        if not any(re.search(r"размер|\bsize\b|\b(?:EU|US|UK)\b", header, re.I) for header in rows[0]):
            continue
        values = [
            row for row in rows[1:]
            if len(row) == len(rows[0]) and all(row) and any(re.search(r"\d", cell) for cell in row[1:])
        ]
        if values:
            candidate = {"columns": rows[0], "rows": values[:40], "sourceUrl": url}
            if chart and chart != candidate:
                return None
            chart = candidate
    return chart


def read_specification_pairs(node, tables):
    properties = node.get("additionalProperty")
    if isinstance(properties, dict):
        properties = [properties]
    for item in properties if isinstance(properties, list) else ():
        if isinstance(item, dict):
            value = item.get("value")
            if isinstance(value, (str, int, float)) and not isinstance(value, bool):
                value = clean_text(str(value))
                unit = clean_text(item.get("unitText"))
                yield clean_text(item.get("name")), " ".join(filter(None, (value, unit)))
    for table in tables:
        if table["specifications"] or SPECIFICATIONS.search(" ".join(table["caption"])):
            for row in table["rows"]:
                if table.get("merchantLinkColumn") and len(row) == 3 and row[2] in {"", "Другие товары"}:
                    row = row[:2]
                if len(row) == 2 and row[0].casefold() not in {"параметр", "характеристика", "specification", "property"}:
                    yield tuple(row)


def read_details(html, url, *, page=None):
    page = page if page is not None else parse_page(html, url)
    products = [node for node in objects(page.data) if schema_type(node, "Product")]
    candidates = [node for node in products if exact_url(node.get("url"), url)]
    if not candidates:
        candidates = [
            node for node in products
            if isinstance(node.get("url"), str) and exact_url(node.get("url"), url.split("?", 1)[0])
        ]
    if not candidates and len(products) == 1 and not products[0].get("url"):
        candidates = products
    host, path, _ = product_url(url)
    canonical_urls = page.meta["og:url"] + page.meta["canonical"]
    canonical = any(product_url(urljoin(url, value))[:2] == (host, path) for value in canonical_urls)
    aspro = canonical and host in ASPRO_PRODUCT_HOSTS and page.product_scope
    merchant = canonical and host in MERCHANT_DESCRIPTION_FIELDS
    tempmoto = host == "tempmoto.ru" and path.startswith("/goods/") and page.product_title and not canonical_urls
    if len(candidates) != 1 and not (merchant or tempmoto or (canonical and ("product" in page.meta["og:type"] or aspro))):
        return None

    node = candidates[0] if len(candidates) == 1 else {}
    title = (clean_text(node.get("name")) or clean_text(next(iter(page.meta["og:title"]), ""))
             or unanimous(filter(None, map(clean_text, page.text["tag:h1"]))) or "")
    description_options = []
    if merchant or tempmoto:
        if host == "motostyles.ru":
            bullets = list(dict.fromkeys(filter(None, map(clean_text, page.text["description-bullet"]))))
            description_options.append(" ".join(bullets[:3]))
        description_options.extend(unanimous(filter(None, map(clean_text, page.text[field]))) or ""
                                   for field in MERCHANT_DESCRIPTION_FIELDS[host])
    description_options.append(clean_text(node.get("description")))
    if aspro:
        description_options.append(unanimous(filter(None, map(clean_text, page.text["detail-text-wrap"]))) or "")
    if canonical and host != "moto-hobby.ru":
        description_options.extend(map(clean_text, page.meta["og:description"]))
    details = {}
    for option in description_options:
        if excerpt := description_excerpt(option, title):
            details["description"] = excerpt
            break

    specifications = {}
    pairs = list(read_specification_pairs(node, page.tables))
    if aspro or merchant:
        pairs.extend(page.property_pairs)
    for label, value in pairs:
        if (label and value and len(label) <= 100 and len(value) <= 180
                and label.rstrip(":").casefold() not in VARIANT_SPEC_FIELDS
                and not label.casefold().startswith(("другие товары", "ozon ", "снято с производства"))):
            specifications.setdefault(label, value)
    if specifications:
        details["specifications"] = [{"label": label, "value": value} for label, value in list(specifications.items())[:20]]
    if chart := read_size_chart(page.tables, url):
        details["sizeChart"] = chart
    if details:
        details["sourceUrl"] = url
    return details or None


def price_value(value, currency=None):
    if currency is not None and (not isinstance(currency, str) or currency.strip().upper() not in RUB):
        return None
    if isinstance(value, bool) or not isinstance(value, (str, int, float)):
        return None
    value = re.sub(r"[\s₽]", "", str(value)).replace(",", ".")
    if not re.fullmatch(r"[0-9]+(?:\.[0-9]{1,2}0*)?", value):
        return None
    price = float(value)
    return price if 0 < price < 100_000_000 else None


def stock_value(value):
    if not isinstance(value, str):
        return None
    status = re.sub(r"[ _-]", "", value.strip().rstrip("/").rsplit("/", 1)[-1].lower())
    if status in {"instock", "limitedavailability", "вналичии"}:
        return True
    if status in {"outofstock", "soldout", "discontinued", "нетвналичии"}:
        return False
    return None


def unanimous(values):
    values = set(values)
    return next(iter(values)) if len(values) == 1 else None


def merchant_stock(value):
    return stock_value(re.sub(r"\s+\d+\s+шт\.?$", "", value, flags=re.I))


def merchant_offer(page, host, price, stock):
    if host == "lkmoto.ru":
        if price is None:
            price = unanimous(price_value(value) for value in page.text["product-price"])
        if stock is None:
            stock = unanimous(merchant_stock(value) for value in page.text["journal-stock"])
    fields = {
        "pitbikeclub.ru": ("item--in-stock", "item--out-of-stock"),
        "motorrika.ru": ("in-stock", "out-of-stock"),
    }
    if host in fields and stock is None:
        stock = unanimous(merchant_stock(value) for field in fields[host] for value in page.text[field])
    if host == "pitbikeclub.ru" and "Товара нет в наличии" in page.text["title"]:
        stock = False if stock is not True else None
    if host == "tempmoto.ru":
        visible = page.text["visible-availability"]
        hidden = page.text["hidden-availability"]
        if len(visible) == len(hidden) == 1 and visible != hidden:
            observed = visible == ["true"]
            stock = observed if stock is None or stock == observed else None
    if host == "crossenduro.ru" and any("уточняйте наличие" in t.lower() for t in page.text["product-stock-data__row"]):
        stock = None
    return price, stock


def grouped_sizes(label):
    parts = (label or "").removeprefix("Размеры ").split(", ")
    if len(parts) < 2 or len(set(parts)) != len(parts):
        return []
    return parts if all(re.fullmatch(r"[0-9XSLMY./]{1,12}", size) for size in parts) else []


def bikeland_sizes(html, url):
    """Сверяем обе оси матрицы вариантов, склад и ссылку артикула на модель."""
    def payload(marker):
        if html.count(marker) != 1:
            raise ValueError
        return json.JSONDecoder().raw_decode(html.split(marker, 1)[1].lstrip())[0]

    try:
        data = payload("var offersData = ")
        links = payload("window.maxmaOffers = ")
        matrix = data["MATRIX"]
        sizes = matrix["SIZE"]
        if not isinstance(sizes, dict) or not isinstance(matrix["COLOR"], dict):
            return []
        checked = set()
        for size, colors in sizes.items():
            if not re.fullmatch(r"[0-9XSLMY./]{1,12}", size) or not isinstance(colors, list) or not colors:
                return []
            for color in colors:
                choices = matrix["COLOR"][color]
                if not isinstance(choices, list) or size not in choices:
                    return []
                row = data["OFFERS"][color + "#" + size]
                key = str(row["ID"])
                link = links[key]
                if (not key.isdigit() or key in checked or not exact_url(link["url"], url)
                        or not isinstance(link["title"], str) or not link["title"].endswith(", " + size + ")")):
                    return []
                stores = row["STORES"]
                if not isinstance(stores, dict) or not any(
                        type(v["AMOUNT"]) is int and v["AMOUNT"] > 0 for v in stores.values()):
                    return []
                checked.add(key)
        return sorted(sizes, key=float) if all(re.fullmatch(r"\d+(?:\.\d+)?", s) for s in sizes) else list(sizes)
    except (ValueError, KeyError, TypeError, RecursionError):
        return []


def ride100_model(group, url, page):
    # Only for a size-unspecified model. Every child must reference this model.
    variants = group.get("hasVariant")
    if not isinstance(variants, list) or not variants:
        return None, None
    prices, stocks, ids, sizes = [], [], set(), []
    for child in variants:
        offer = child.get("offers") if isinstance(child, dict) else None
        if not isinstance(offer, dict) or not schema_type(offer, "Offer") or not isinstance(offer.get("url"), str):
            return None, None
        host, path, query = product_url(urljoin(url, offer["url"]))
        if (host, path) != product_url(url)[:2] or set(query) != {"offer_id"} or len(query["offer_id"]) != 1:
            return None, None
        identifier = query["offer_id"][0]
        if not identifier.isdigit() or identifier in ids or not str(child.get("@id")).endswith("#offer-" + identifier):
            return None, None
        ids.add(identifier)
        prices.append(price_value(offer.get("price"), offer.get("priceCurrency")))
        stocks.append(stock_value(offer.get("availability")))
        size = child.get("size")
        sizes.append(size.strip() if isinstance(size, str) else "")
    if all(sizes) and len(set(sizes)) == len(sizes) and None not in stocks and any(stocks):
        page.available_sizes = [size for size, present in zip(sizes, stocks) if present]
        return unanimous(p for p, present in zip(prices, stocks) if present), True
    return unanimous(prices), unanimous(stocks)


def motostyles_size(html, label, page, prices, stocks):
    """Точный размер из открытых данных карточки. Код магазина не выполняется."""
    unknown = (None, None)
    if not label or not page.rolling_id:
        return unknown
    codes = page.size_options.get(label.casefold(), set())
    if len(codes) != 1:
        return unknown
    product = "'PRODUCT':{'ID':'" + page.rolling_id + "','NAME':"
    if html.count(product) != 1:
        return unknown
    config = html.partition(product)[2].partition("</script>")[0]
    rows = config.partition("'OFFERS':[")[2].partition("'OFFER_SELECTED':")[0]
    if not rows or "'OFFER_SELECTED':" not in config:
        return unknown
    matches = list(re.finditer(
        r"\{'ID':'\d+','NAME':'([^']{1,400})','IBLOCK_ID':'42','TREE':\{'PROP_746':'(\d+)'\}", rows
    ))
    if len(matches) != len(prices):
        return unknown
    found = [i for i, match in enumerate(matches) if match[2] in codes]
    if len(found) != 1:
        return unknown
    i = found[0]
    if not matches[i][1].casefold().endswith("(" + label.casefold() + ")"):
        return unknown
    row = rows[matches[i].end():matches[i + 1].start() if i + 1 < len(matches) else None]
    amounts = re.findall(r"'MAX_QUANTITY':'(\d+)'", row)
    buy = re.findall(r"'CAN_BUY':(true|false)", row)
    current = re.findall(r"'ITEM_PRICES':\[\{([^{}]{1,2048})\}\]", row)
    if len(amounts) != 1 or len(buy) != 1 or len(current) != 1 or "'CURRENCY':'RUB'" not in current[0]:
        return unknown
    price = unanimous(price_value(v, "RUB") for v in re.findall(r"'PRICE':'([^']+)'", current[0]))
    stock = buy[0] == "true"
    if not price or price != prices[i] or stock != stocks[i] or stock != (int(amounts[0]) > 0):
        return unknown
    return price, stock


def single_card_url(page, url):
    return bool(page.meta["og:url"]) and all(exact_url(u, url) for u in page.meta["og:url"])


def hobby_part(html, url, page):
    """The query string and public part page must identify the same item."""
    number = re.fullmatch(r"id=([1-9]\d{0,10})", urlsplit(url).query)
    if not number or not single_card_url(page, url) or not page.product_scope:
        return None, None
    target = "/ekipirovka-zapchasti/id/" + number[1] + ".html"
    if len(page.rolling_offers) != 1:
        return None, None
    item = page.rolling_offers[0]
    if (item["url"] != [target] or item["priceCurrency"] != ["RUB"]
            or len(item["price"]) != 1 or len(item["availability"]) != 1):
        return None, None
    price = price_value(item["price"][0], "RUB")
    sold = stock_value(item["availability"][0]) is False and "Временно нет в наличии" in html
    return price, False if sold else None


def jazz_model(html, url, page):
    """A price on the selected size cannot stand in for every size."""
    if not single_card_url(page, url) or len(page.meta["selected-item"]) != 1:
        return None, None
    blocks = re.findall(r'<template class="offers-template-json">\s*([^<]{1,64000})</template>', html)
    if len(blocks) != 1:
        return None, None
    try:
        sizes = json.loads(blocks[0])
        selected = json.loads(page.meta["selected-item"][0])
    except (ValueError, RecursionError):
        return None, None
    if not isinstance(selected, dict) or not isinstance(sizes, list) or not sizes:
        return None, None
    oid = selected.get("ID")
    # Цена нескольких размеров допустима только по ссылке на конкретный ID.
    target = url.split("?", 1)[0] + "?oid=" + str(oid)
    scoped = "?" in url
    if (type(oid) is not int or oid < 1 or page.meta["selected-id"] != [str(oid)]
            or (scoped and url != target)
            or not exact_url(selected.get("DETAIL_PAGE_URL"), target)
            or any(not isinstance(row, dict) or type(row.get("ID")) is not int for row in sizes)):
        return None, None
    ids = {row["ID"] for row in sizes}
    if oid not in ids or len(ids) != len(sizes):
        return None, None
    labels = re.findall(r'js-replace-status status-icon [^"]{1,40}">\s*([^<]{1,60})<', html)
    unavailable = (labels and all(label.strip() == "Нет в наличии" for label in labels)
                   and all(type(row.get("CAN_BUY")) is int and row["CAN_BUY"] == 0 for row in sizes))
    price = (unanimous(price_value(p, "RUB") for p in page.meta["price"])
             if (scoped or len(ids) == 1) and set(page.meta["priceCurrency"]) == {"RUB"} else None)
    return price, False if unavailable else None


def moto85_lens(html, url, label, page, product, aggregate):
    # The label describes a lens, while the sole SKU is literally «Без размера».
    # Cross-check the selected offer against the product component without running JS.
    oid = re.fullmatch(r"oid=([1-9]\d{0,10})", urlsplit(url).query)
    marker = "window.__PRODUCT_DATA__ = "
    if (not oid or not single_card_url(page, url) or html.count(marker) != 1
            or not exact_url(product.get("url"), url.split("?")[0])
            or aggregate.get("offerCount") != 1):
        return None, None
    try:
        payload = json.JSONDecoder().raw_decode(html.split(marker, 1)[1].lstrip())[0]
    except (ValueError, RecursionError):
        return None, None
    if (not isinstance(payload, dict) or type(payload.get("ID")) is not int
            or str(payload["ID"]) != str(product.get("sku"))
            or not isinstance(payload.get("PRODUCTS"), dict)):
        return None, None
    entry = payload["PRODUCTS"].get(str(payload["ID"]))
    if not isinstance(entry, dict):
        return None, None
    name = product.get("name")
    options = entry.get("OFFERS")
    if (not isinstance(name, str) or name != entry.get("NAME")
            or not exact_url(entry.get("DETAIL_PAGE_URL"), product["url"])
            or not isinstance(options, list) or len(options) != 1 or not isinstance(options[0], dict)
            or entry.get("SIZES_FOR_BUY") != {"Без размера": oid[1]}):
        return None, None
    lens = re.findall(r"\w+", label.casefold())
    words = set(re.findall(r"\w+", name.casefold()))
    if "lens" not in lens or not words.issuperset(lens):
        return None, None
    current, schema = options[0], aggregate["offers"][0]
    if (current.get("ID") != int(oid[1]) or current.get("VALUE") != "Без размера"
            or not schema_type(schema, "Offer") or not exact_url(schema.get("url"), product["url"])
            or schema.get("priceCurrency") != "RUB"):
        return None, None
    price = price_value(current.get("PRICE"), "RUB")
    if price is None or price != price_value(schema.get("price"), "RUB"):
        return None, None
    amount = entry.get("AMOUNT")
    text = amount.get(oid[1]) if isinstance(amount, dict) else None
    labels = re.findall(r'<span class="value font_sxs">\s*([^<]{1,60})</span>', text) if isinstance(text, str) else []
    stock = stock_value(schema.get("availability"))
    if current.get("IN_SHOP") is not stock or len(labels) != 1 or stock_value(labels[0]) is not stock:
        stock = None
    return price, stock


def motorrika_sizes(html, url):
    """Только элементы выбора основной модели. Остатки отдельных размеров неизвестны."""
    host, _, query = product_url(url)
    ids = re.findall(r'<input type="hidden" name="product_id" value="(\d+)"', html)
    if host != "motorrika.ru" or len(ids) != 1 or ids != query.get("product_id"):
        return []
    marker = '<div class="product-options form-horizontal"'
    if html.count(marker) != 1:
        return []
    block, end, _ = html.split(marker, 1)[1].partition('<div class="product-reccurings"')
    if not end or not re.search(r'<label class="control-label[^"]*"[^>]*>\s*Размер\s*</label>', block):
        return []
    rows = re.findall(r'<label class="newLabel">\s*(\d{2})\s*<input type="radio" name="option\[(\d+)\]"([^>]*)/?>\s*</label>', block)
    if (not rows or len(rows) != block.count('type="radio"') or len({r[1] for r in rows}) != 1
            or any("disabled" in attrs or "hidden" in attrs for _, _, attrs in rows)):
        return []
    sizes = [size for size, _, _ in rows]
    return sizes if len(sizes) == len(set(sizes)) else []


def avantis_model(html, page, label, price):
    """Пустой блок остатков заполняется вариантами Bitrix. Код магазина не выполняем."""
    marker = "new JCCatalogElement("
    unknown = None, None
    if html.count(marker) != 1:
        return unknown
    raw, end, _ = html.split(marker, 1)[1].partition(");")
    if not end or len(raw) > 500_000:
        return unknown
    try:
        # В объекте Bitrix строки ограничены одинарными кавычками.
        source = re.sub(r"'((?:[^'\\]|\\.)*)'", lambda m: '"' + m[1].replace("\\'", "'") + '"', raw)
        data = json.loads(source)
        block = data["VISUAL"]["ID"]
        rows = data["OFFERS"]
        if (page.meta["avantis-main"] != [block] or data["PRODUCT"]["ID"] != block.rsplit("_", 1)[1]
                or not isinstance(rows, list) or not rows):
            return unknown
        if label != "Как на странице магазина":
            if len(rows) != 1:
                return unknown
            if label != "Версия по ссылке магазина":
                # У покрышек единственный артикул. Размер обязан совпасть целиком.
                model, name = data["PRODUCT"]["NAME"], rows[0]["NAME"]
                if (not re.fullmatch(r"\d{1,3}(?:[./]\d{2,3})-\d{2}", label or "")
                        or not isinstance(model, str) or not isinstance(name, str)
                        or not model.endswith(" " + label) or not name.startswith(model + " (")):
                    return unknown
        ids, prices = set(), []
        for row in rows:
            key = row["ID"]
            if not isinstance(key, str) or not key.isdigit() or key in ids:
                return unknown
            ids.add(key)
            if (row["CAN_BUY"] is not True or row["AVAILIABLE"]["HTML"] !=
                    '<div class="item-avaliablity avaliable">В наличии</div>'):
                return unknown
            cost = row["PRICE"]
            if cost["CURRENCY"] != "RUB":
                return unknown
            prices.append(price_value(cost["DISCOUNT_VALUE"], "RUB"))
    except (ValueError, KeyError, TypeError, RecursionError):
        return unknown
    if None not in prices and len(set(prices)) > 1:
        page.variant_range = [min(prices), max(prices)]
    return price if price == unanimous(prices) else None, True


def read_product(html, url, label=None, *, page=None, shared=False):
    host, _, query = product_url(url)
    page = page if page is not None else parse_page(html, url)
    require_size = shared or (host == "moto85.ru" and bool(label))
    if host == "moto-hobby.ru" and urlsplit(url).path == "/parts.php":
        if shared or label != "Как на странице магазина":
            return None, None
        return hobby_part(html, url, page)
    if (host == "jazzmoto.ru" and page.meta["selected-id"] and not page.meta["availability"]
            and not page.data):
        if shared or label != "Как на странице магазина":
            return None, None
        return jazz_model(html, url, page)
    if host == "motostyles.ru":
        # Prices for similar products in the carousel must never reach the main offer.
        if query:
            return None, None
        rows = page.rolling_offers
        if not rows or any(not row["url"] or not all(exact_url(u, url) for u in row["url"]) for row in rows):
            return None, None
        stocks = [stock_value(unanimous(row["availability"])) for row in rows]
        prices = [price_value(unanimous(row["price"])) if set(row["priceCurrency"]) == {"RUB"} else None for row in rows]
        # Only a price common to the available sizes can describe the unsized card.
        available = [p for p, status in zip(prices, stocks) if status is True]
        visible = unanimous(True if t == "Много на складе" else merchant_stock(t) for t in page.text["store_view"])
        status = True if available else unanimous(stocks)
        if visible is None or status != visible:
            return None, None
        sizes = grouped_sizes(label)
        if sizes:
            if shared or len(sizes) != len(rows) or set(map(str.casefold, sizes)) != set(page.size_options):
                return None, None
            checks = [motostyles_size(html, size, page, prices, stocks) for size in sizes]
            if any(present is None for _, present in checks):
                return None, None
            page.available_sizes = [size for size, (_, present) in zip(sizes, checks) if present]
            return unanimous(p for p, present in checks if present), bool(page.available_sizes)
        if label != "Как на странице магазина":
            return motostyles_size(html, label, page, prices, stocks)
        return (None, None) if shared else (unanimous(available or prices), status)
    if host == "rollingmoto.ru":
        if shared:
            return None, None
        matching = [o for o in page.rolling_offers if any(exact_url(value, url) for value in o["url"])]
        prices = (price_value(unanimous(o["price"]), unanimous(o["priceCurrency"])) for o in matching if set(o["priceCurrency"]) == {"RUB"})
        stocks = (stock_value(unanimous(o["availability"])) for o in matching)
        return unanimous(prices), unanimous(stocks)
    nodes = list(objects(page.data))
    if host == "ride100mx.ru" and not query and not shared and (label == "Как на странице магазина" or grouped_sizes(label)):
        groups = [n for n in nodes if schema_type(n, "ProductGroup") and exact_url(n.get("url"), url)]
        if len(groups) == 1:
            return ride100_model(groups[0], url, page)
    products = [node for node in nodes if schema_type(node, "Product")]
    matching = [node for node in products if exact_url(node.get("url") or node.get("@id"), url)]
    if host == "moto85.ru" and label and set(query) == {"oid"} and len(products) == 1:
        aggregate = products[0].get("offers")
        if (isinstance(aggregate, dict) and schema_type(aggregate, "AggregateOffer")
                and exact_url(products[0].get("url"), url.split("?")[0])
                and any(exact_url(value, url) for value in page.meta["og:url"])):
            matching = products
    if products and not matching and (len(products) > 1 or products[0].get("url") or products[0].get("@id")):
        return None, None
    variant = bool(query) and host != "motorrika.ru"
    canonical_match = any(exact_url(value, url) for value in page.meta["og:url"])
    references = {
        node["@id"]: node for node in nodes if isinstance(node.get("@id"), str)
    }
    offers = []
    for product in matching or products:
        candidates = product.get("offers", [])
        if isinstance(candidates, dict):
            candidates = [candidates]
        if not isinstance(candidates, list):
            continue
        for offer in candidates:
            if not isinstance(offer, dict):
                continue
            reference = offer.get("@id")
            if len(offer) == 1 and isinstance(reference, str):
                offer = references.get(reference, offer)
            if schema_type(offer, "AggregateOffer"):
                if host == "moto85.ru" and label and (canonical_match or product in matching):
                    options = offer.get("offers")
                    if (not shared and variant and len(products) == 1 and len(candidates) == 1
                            and isinstance(options, list) and len(options) == 1 and isinstance(options[0], dict)
                            and options[0].get("sku") == "Без размера" and label != "Без размера"):
                        return moto85_lens(html, url, label, page, product, offer)
                    offers.extend(
                        inner for inner in (offer.get("offers") or [])
                        if isinstance(inner, dict) and str(inner.get("sku")).casefold() == label.casefold()
                        and (
                            exact_url(inner.get("url"), url)
                            or (variant and canonical_match
                                and exact_url(inner.get("url"), url.split("?")[0]))
                        )
                    )
                if host == "bikeland.ru" and not require_size and not variant and exact_url(offer.get("url"), url):
                    low = price_value(offer.get("lowPrice"), offer.get("priceCurrency"))
                    high = price_value(offer.get("highPrice"), offer.get("priceCurrency"))
                    offers.append(dict(offer, price=low if low == high else None))
                continue
            if require_size and (not label or str(offer.get("sku") or "").strip().casefold() != label.strip().casefold()):
                continue
            offer_url = offer.get("url")
            if offer_url and not exact_url(offer_url, url):
                continue
            if variant and not offer_url and product not in matching:
                continue
            offers.append(offer)
    price = unanimous(price_value(o.get("price"), o.get("priceCurrency")) for o in offers)
    stock = unanimous(stock_value(o.get("availability")) for o in offers)
    if host == "avantsb.ru" and page.text["avantis-stock"]:
        if shared or query or len(matching) != 1 or len(offers) != 1:
            return price, None
        # В JSON-LD магазин ставит InStock даже для заказа без остатка.
        visible = unanimous(page.text["avantis-stock"])
        if visible == "" and stock is True:
            return avantis_model(html, page, label, price)
        if visible == "Доступен под заказ":
            page.backorder = True
            return price, False
        return price, stock if stock_value(visible) == stock else None
    if (host == "mxbike.ru" and not query and not shared and label == "Как на странице магазина"
            and len(products) == len(matching) == 1):
        # На той же странице может быть другая, более новая версия товара.
        order = page.text["mx-status--order"]
        sold = page.text["mx-buybox__unavailable"]
        if (len(offers) == 1 and exact_url(offers[0].get("url"), url)
                and offers[0].get("availability") == "https://schema.org/BackOrder"
                and len(order) == 1 and order[0].startswith("Под заказ") and not sold):
            page.backorder = True
            return price, False
        if not offers and len(sold) == 1 and sold[0].startswith("Товар закончился") and not order:
            return None, False
    is_product = page.product_scope or products or "product" in page.meta["og:type"]
    if require_size or (products and not offers and any(p.get("offers") for p in products)) or variant or not is_product or len(products) > 1 or len(offers) > 1:
        return price, stock
    structured = page.meta
    if price is None:
        currencies = [value.strip().upper() for value in structured["priceCurrency"] + structured["product:price:currency"] + structured["og:price:currency"]]
        if set(currencies) <= RUB:
            price = unanimous(price_value(value) for value in structured["price"] + structured["product:price:amount"] + structured["og:price:amount"])
    if stock is None:
        stock = unanimous(stock_value(value) for value in structured["availability"] + structured["product:availability"] + structured["og:availability"])
    price, stock = merchant_offer(page, host, price, stock)
    if (host == "motorrika.ru" and stock is True and not shared
            and re.fullmatch(r"\d{2}(?:,\s+\d{2})+", label or "")):
        page.available_sizes = motorrika_sizes(html, url)
    if host == "bikeland.ru" and stock is True and not shared and not query and grouped_sizes(label):
        page.available_sizes = bikeland_sizes(html, url)
    return price, stock


def fetch(url, limit=PAGE_LIMIT):
    request = Request(url, headers={"User-Agent": "EnduroPulse/1.0", "Accept": "text/html,*/*;q=0.1"})
    with urlopen(request, timeout=TIMEOUT) as response:
        data = response.read(limit + 1)
        encoding = response.headers.get_content_charset() or "utf-8"
        if len(data) > limit:
            raise ValueError("response exceeds size limit")
        try:
            decoded = data.decode(encoding)
        except (UnicodeError, LookupError):
            decoded = data.decode("windows-1251", errors="replace")
        return decoded, response.geturl()


def check_offer(url, label, shared=False, *, pages=None):
    try:
        html, final_url = pages.get(url) if pages else fetch(url)
        if pages and getattr(pages, "page_error", None) in (404, 410):
            return None, None, [], None, None, False, pages.page_error
        if product_url(url) == product_url(final_url):
            page = parse_page(html, url)
            price, stock = read_product(html, url, label, page=page, shared=shared)
            result = price, stock, read_gallery(html, url, page=page), read_details(html, url, page=page)
            if page.variant_range:
                return (*result, None, False, None, page.variant_range)
            if page.backorder:
                return (*result, None, True)
            return (*result, page.available_sizes) if page.available_sizes else result
    except (OSError, ValueError, HTTPException) as error:
        print(f"{urlsplit(url).hostname}: {type(error).__name__}")
    return None, None, [], None


def apply_observation(offer, observation, timestamp, sizes=None, backorder=False, page_error=None, variant_range=None):
    if page_error in (404, 410):
        offer["pageError"] = page_error
    else:
        offer.pop("pageError", None)
    price, stock = observation
    offer["lastAttemptedAt"] = timestamp
    offer.pop("availableSizes", None)
    offer.pop("backorder", None)
    offer.pop("variantPriceRange", None)
    if variant_range and price is None and stock is True:
        offer["variantPriceRange"] = variant_range
    if stock is False and backorder:
        offer["backorder"] = True
    if stock is True and sizes:
        offer["availableSizes"] = sizes
    if price is not None:
        previous = offer.get("price")
        if previous is not None and price < previous:
            offer["oldPrice"] = previous
        elif previous is not None and price > previous:
            offer["oldPrice"] = None
        offer["price"] = price
        offer["priceCheckedAt"] = timestamp
    if stock is not None:
        offer["inStock"] = stock
        offer["stockCheckedAt"] = timestamp


def catalog_offers(catalog):
    for product in catalog["products"]:
        for variant in product["variants"]:
            for offer in variant["offers"]:
                yield (product["id"], variant["label"], offer["store"], offer["url"]), offer


def read_catalog(source):
    source = source.lstrip("\ufeff").strip()
    if not source.startswith(PREFIX) or not source.endswith(";"):
        raise ValueError("invalid catalog script")
    return json.loads(source[len(PREFIX):-1])


def keep_latest(offer, previous):
    for timestamp, fields in (
        ("priceCheckedAt", ("price", "oldPrice")),
        ("stockCheckedAt", ("inStock", "availableSizes", "backorder")),
        ("lastAttemptedAt", ("pageError", "variantPriceRange")),
    ):
        observed = previous.get(timestamp)
        if observed and observed > offer.get(timestamp, ""):
            offer[timestamp] = observed
            for field in fields:
                if field in ("availableSizes", "backorder", "pageError", "variantPriceRange") and not previous.get(field):
                    offer.pop(field, None)
                else:
                    offer[field] = previous.get(field)


def keep_gallery(product, additional):
    excluded = set(product.get("excludedImages", []))
    combined = product.get("images", []) + additional
    product["images"] = list(unique_photos(url for url in combined if url not in excluded))


def keep_details(product, *observations):
    baseline = product.get("details") or {}
    observations = list(filter(None, observations))
    fields = ("description", "specifications")

    def richness(details):
        return sum(bool(details.get(key)) for key in fields)

    preferred = baseline if richness(baseline) else max(observations, key=richness, default=baseline)
    details = dict(preferred)
    for key in fields:
        if details.get(key):
            continue
        if observation := next((item for item in observations if item.get(key)), None):
            details[key] = observation[key]
            source_key = key + "Url"
            source = observation.get(source_key) or observation.get("sourceUrl")
            if source and source != details.get("sourceUrl"):
                details[source_key] = source
    sources = (baseline, preferred, *observations)
    chart = next((observation["sizeChart"] for observation in sources if observation.get("sizeChart")), None)
    if chart:
        details["sizeChart"] = chart
    if details:
        product["details"] = details


def snapshot_key(key):
    return hashlib.sha256(json.dumps(key, ensure_ascii=False).encode()).hexdigest()[:24]


def record_price(offer, previous, now, archived=None):
    cutoff = (now - timedelta(days=29)).date().isoformat()
    history = dict(offer.get("history", []))
    if archived:
        history[archived[0]] = archived[1]
    history.update(previous.get("history", []))
    for sample in sorted((previous, offer), key=lambda x: x.get("priceCheckedAt") or ""):
        stamp = sample.get("priceCheckedAt")
        if stamp and sample.get("price") is not None:
            history[stamp[:10]] = sample["price"]
    if history:
        offer["history"] = sorted((d, p) for d, p in history.items() if cutoff <= d <= now.date().isoformat())


def refresh(catalog, previous, now, force=False):
    # Same product, variant, store and URL only. Never infer prices between observations.
    snapshot = Path(__file__).with_name("price-snapshot-20261211.json")
    archive = json.loads(snapshot.read_text(encoding="utf-8")) if now.date().isoformat() <= "2027-01-09" else {}
    saved = previous.get("monitor")
    saved_offers = dict(catalog_offers(previous))
    saved_photos = {product["id"]: product.get("images", []) for product in previous["products"]}
    saved_details = {product["id"]: product.get("details") for product in previous["products"]}
    new_photos = defaultdict(list)
    new_details = defaultdict(list)
    labels_by_url = defaultdict(set)
    offers_by_host = defaultdict(dict)
    for key, offer in catalog_offers(catalog):
        url = offer["url"]
        previous_offer = saved_offers.get(key, {})
        record_price(offer, previous_offer, now, archive.get(snapshot_key(key)))
        keep_latest(offer, previous_offer)
        labels_by_url[url].add(key[1])
        offers_by_host[product_url(url)[0]].setdefault((url, key[1]), []).append((key[0], offer))

    due_before = (now - INTERVAL).isoformat(timespec="seconds")

    def oldest_attempt(matching_offers):
        return min(offer.get("lastAttemptedAt", "") for _, offer in matching_offers)

    stores_to_check = []
    for urls in offers_by_host.values():
        ordered = sorted(urls.items(), key=lambda item: oldest_attempt(item[1]))
        due = [(key, offers) for key, offers in ordered if force or oldest_attempt(offers) <= due_before]
        if due:
            stores_to_check.append(dict(due[:MAX_OFFERS_PER_STORE]))

    if not stores_to_check:
        for product in catalog["products"]:
            keep_gallery(product, saved_photos.get(product["id"], []))
            keep_details(product, saved_details.get(product["id"]))
        if saved:
            catalog["monitor"] = saved
        return

    def check_store(urls):
        # Группируем только уже выбранные варианты. Ограничение пакета и очередь сохраняются.
        pages = MerchantPages(fetch)
        grouped = defaultdict(list)
        for url, label in urls:
            grouped[url].append(label)
        observed = {}
        for url, labels in grouped.items():
            for label in labels:
                try:
                    observed[url,label] = check_offer(url, label, shared=len(labels_by_url[url]) > 1, pages=pages)
                except SkippedPage:
                    continue
        return observed, pages.requests, sorted(pages.reasons)

    timestamp = now.isoformat(timespec="seconds")
    prices = stocks = total = skipped = requests = 0
    issues = {}
    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
        for urls, result in zip(stores_to_check, pool.map(check_store, stores_to_check)):
            observed, count, reasons = result
            requests += count
            if reasons:
                issues[product_url(next(iter(urls))[0])[0]] = reasons
            for key, matching_offers in urls.items():
                if key not in observed:
                    skipped += len(matching_offers)
                    continue
                price, stock, photos, details, *extra = observed[key]
                for product_id, offer in matching_offers:
                    apply_observation(offer, (price, stock), timestamp, *extra)
                    record_price(offer, offer, now)
                    prices += price is not None
                    stocks += stock is not None
                    total += 1
                    new_photos[product_id].extend(photos)
                    if details:
                        new_details[product_id].append(details)
    for product in catalog["products"]:
        identifier = product["id"]
        gallery = new_photos[identifier] or saved_photos.get(identifier, [])
        keep_gallery(product, gallery)
        keep_details(product, *new_details[identifier], saved_details.get(identifier))
    catalog["monitor"] = {"checkedAt": timestamp, "total": total, "prices": prices, "stocks": stocks,
                          "skipped": skipped, "requests": requests, "issues": issues}


def refresh_seller_feeds(catalog, previous, now, config_path):
    return shop_feed.refresh_seller_feeds(catalog, previous, now, config_path, record_price)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--previous", required=True, help="published catalog URL or a local test fixture")
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--seller-feeds", type=Path, help="opt-in authorized seller JSON feeds configuration")
    parser.add_argument("--feed-only", action="store_true", help="skip legacy check of known merchant pages")
    args = parser.parse_args()
    if args.feed_only and not args.seller_feeds:
        parser.error("--feed-only requires --seller-feeds")
    catalog = read_catalog(args.source.read_text(encoding="utf-8"))
    if args.previous.startswith("https://"):
        previous = read_catalog(fetch(args.previous)[0])
    else:
        previous = read_catalog(Path(args.previous).read_text(encoding="utf-8"))
    now = datetime.now(timezone.utc)
    if not args.feed_only:
        refresh(catalog, previous, now, args.force)
    if args.seller_feeds:
        refresh_seller_feeds(catalog, previous, now, args.seller_feeds)
    args.output.write_text(PREFIX + json.dumps(catalog, ensure_ascii=False, separators=(",", ":")) + ";\n", encoding="utf-8")
    print(json.dumps(catalog.get("monitor")))


if __name__ == "__main__":
    main()
