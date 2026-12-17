"""Refresh offers and product details from known merchant product pages."""

import argparse
import hashlib
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from html import unescape
from html.parser import HTMLParser
import json
from pathlib import Path
import re
from urllib.parse import parse_qs, urljoin, urlsplit
from urllib.request import Request, urlopen

import shop_feed


PREFIX = "window.ENDURO_SHOP_CATALOG = "
TIMEOUT = 8
PAGE_LIMIT = 4_000_000
INTERVAL = timedelta(hours=12)
MAX_OFFERS_PER_STORE = 25
MAX_WORKERS = 12
RUB = {"", "RUB", "RUR", "₽"}
TEXT_FIELDS = {
    "lkmoto.ru": {"product-price", "journal-stock"},
    "pitbikeclub.ru": {"item--in-stock", "item--out-of-stock"},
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
        self.fields = set(fields)
        self.text = defaultdict(list)
        self.capture = []
        self.gallery_fields = set(gallery_fields)
        self.gallery = []
        self.gallery_stack = []
        self.rolling_id = rolling_id
        self.rolling_stack = []
        self.rolling_offers = []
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
        self.start_table_element(tag, attrs)
        if tag == "script" and attrs.get("type") == "application/ld+json":
            self.script = []
        if (attrs.get("itemtype") or "").rstrip("/").endswith("/Product"):
            self.product_scope = True
        key = attrs.get("itemprop") or attrs.get("property")
        value = attrs.get("content") or attrs.get("href") or attrs.get("value")
        if self.rolling_id:
            self.capture_rolling_offer(tag, attrs, key, value)
        if key and value and (tag == "meta" or attrs.get("itemprop")):
            self.meta[key].append(value)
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
            if (self.host == "motostyles.ru" and tag == "li"
                    and any("#desc" in record[1] for record in self.capture)):
                classes.add("description-bullet")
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
        if self.capture:
            self.capture[-1][2].append(data)
        if self.table_depth == 1 and self.table_caption:
            self.table["caption"].append(data)
        if self.table_depth == 1 and self.table_cell is not None:
            self.table_cell.append(data)

    def handle_endtag(self, tag):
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
    return price, stock


def read_product(html, url, label=None, *, page=None, shared=False):
    host, _, query = product_url(url)
    page = page if page is not None else parse_page(html, url)
    require_size = shared or (host == "moto85.ru" and bool(label))
    if host == "rollingmoto.ru":
        if shared:
            return None, None
        matching = [o for o in page.rolling_offers if any(exact_url(value, url) for value in o["url"])]
        prices = (price_value(unanimous(o["price"]), unanimous(o["priceCurrency"])) for o in matching if set(o["priceCurrency"]) == {"RUB"})
        stocks = (stock_value(unanimous(o["availability"])) for o in matching)
        return unanimous(prices), unanimous(stocks)
    nodes = list(objects(page.data))
    products = [node for node in nodes if schema_type(node, "Product")]
    matching = [node for node in products if exact_url(node.get("url") or node.get("@id"), url)]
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
                    offers.extend(
                        inner for inner in (offer.get("offers") or [])
                        if isinstance(inner, dict) and str(inner.get("sku")).casefold() == label.casefold()
                        and (
                            exact_url(inner.get("url"), url)
                            or (variant and canonical_match
                                and product_url(urljoin(url, str(inner.get("url"))))[:2] == product_url(url)[:2])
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
    return merchant_offer(page, host, price, stock)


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


def check_offer(url, label, shared=False):
    try:
        html, final_url = fetch(url)
        if product_url(url) == product_url(final_url):
            page = parse_page(html, url)
            price, stock = read_product(html, url, label, page=page, shared=shared)
            return price, stock, read_gallery(html, url, page=page), read_details(html, url, page=page)
    except (OSError, ValueError) as error:
        print(f"{urlsplit(url).hostname}: {error}")
    return None, None, [], None


def apply_observation(offer, observation, timestamp):
    price, stock = observation
    offer["lastAttemptedAt"] = timestamp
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
        ("stockCheckedAt", ("inStock",)),
        ("lastAttemptedAt", ()),
    ):
        observed = previous.get(timestamp)
        if observed and observed > offer.get(timestamp, ""):
            offer[timestamp] = observed
            for field in fields:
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
        return {key: check_offer(*key, shared=len(labels_by_url[key[0]]) > 1) for key in urls}

    timestamp = now.isoformat(timespec="seconds")
    prices = stocks = total = 0
    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
        for urls, observed in zip(stores_to_check, pool.map(check_store, stores_to_check)):
            for url, matching_offers in urls.items():
                price, stock, photos, details = observed[url]
                for product_id, offer in matching_offers:
                    apply_observation(offer, (price, stock), timestamp)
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
    catalog["monitor"] = {"checkedAt": timestamp, "total": total, "prices": prices, "stocks": stocks}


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
