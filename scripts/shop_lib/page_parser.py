"""HTML parser, URL matching, image URL filtering and JSON-LD helpers."""

from collections import defaultdict
from html import unescape
from html.parser import HTMLParser
import json
import re
from urllib.parse import parse_qs, urljoin, urlsplit

from shop_lib.config import (
    ASPRO_DETAIL_FIELDS,
    ASPRO_PRODUCT_HOSTS,
    BIKELAND_BRAND_IMAGES,
    GALLERY_FIELDS,
    IMAGE_TYPES,
    MERCHANT_DESCRIPTION_FIELDS,
    MERCHANT_DETAIL_SCOPE,
    MERCHANT_GENERIC_IMAGES,
    MERCHANT_PROPERTY_PAIRS,
    NON_PRODUCT_BASENAME,
    ORB_BLOCKED_IMAGE_HOSTS,
    SIZE_CHART,
    SPECIFICATIONS,
    TEXT_FIELDS,
    VOID_TAGS,
    is_small_thumbnail_url,
    upgrade_thumbnail_url,
)


def clean_text(value):
    if not isinstance(value, str):
        return ""
    value = re.sub(r"<(script|style)\b[^>]*>.*?</\1\s*>", "", unescape(value), flags=re.I | re.S)
    return " ".join(re.sub(r"<[^>]*>", " ", value).split())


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
            href = upgrade_thumbnail_url(attrs.get("href"))
            original = tag == "a" and image_path(href) and not is_small_thumbnail_url(href)
            if original:
                self.gallery.append(href)
            if tag == "img" and not in_original_link:
                for field in ("data-large_image", "data-full", "data-zoom-image", "data-src", "src"):
                    cand = upgrade_thumbnail_url(attrs.get(field))
                    if image_path(cand) and not is_small_thumbnail_url(cand):
                        self.gallery.append(cand)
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
        if self.host == "motorrika.ru" and tag == "input" and "zakazVOninClick" in (attrs.get("class") or "").split():
            style = re.sub(r"\s+", "", attrs.get("style") or "").lower()
            if "display:none" not in style and "hidden" not in attrs:
                action_id = (attrs.get("data-id") or "").strip()
                action_val = (attrs.get("value") or "").strip()
                self.meta["motorrika-action"].append(f"{action_id}:{action_val}")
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
            except (ValueError, RecursionError):
                pass
            self.script = None
        if self.capture:
            match_idx = next(
                (i for i in range(len(self.capture) - 1, -1, -1) if self.capture[i][0] == tag),
                None,
            )
            if match_idx is not None:
                record = self.capture[match_idx]
                if match_idx == len(self.capture) - 1 and record[3]:
                    record[3] -= 1
                else:
                    while len(self.capture) > match_idx:
                        popped = self.capture.pop()
                        value = " ".join("".join(popped[2]).split())
                        for field in popped[1]:
                            if field in {self.property_title, self.property_value}:
                                for parent in reversed(self.capture):
                                    if self.property_group in parent[1]:
                                        parent[4].setdefault(field, value)
                                        break
                            elif field == self.property_group:
                                label = popped[4].get(self.property_title, "").rstrip(":").strip()
                                self.property_pairs.append((label, popped[4].get(self.property_value, "")))
                            else:
                                self.text[field].append(value)


def objects(value, _depth=0):
    if _depth > 32:
        return
    if isinstance(value, dict):
        yield value
        if schema_type(value, "BuyAction") and isinstance(value.get("object"), dict) and value["object"].get("url"):
            yield from objects(value["object"], _depth + 1)
        for field in ("@graph", "mainEntity", "hasVariant"):
            yield from objects(value.get(field), _depth + 1)
    elif isinstance(value, list):
        for item in value:
            yield from objects(item, _depth + 1)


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
    if host in ORB_BLOCKED_IMAGE_HOSTS:
        return False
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
    for raw_url in urls:
        url = upgrade_thumbnail_url(raw_url)
        if not image_path(url) or is_small_thumbnail_url(url):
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
