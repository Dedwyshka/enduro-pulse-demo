"""Refresh the published offers using data on the known merchant product pages."""

import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
import json
from pathlib import Path
import re
from urllib.parse import parse_qs, urljoin, urlsplit
from urllib.request import Request, urlopen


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


class ProductPage(HTMLParser):
    def __init__(self, fields=(), gallery_fields=(), rolling_id=None):
        super().__init__()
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
        if tag not in VOID_TAGS:
            classes = self.fields.intersection((attrs.get("class") or "").split())
            if classes:
                self.capture.append([tag, classes, [], 0])
            elif self.capture and self.capture[-1][0] == tag:
                self.capture[-1][3] += 1

    def handle_data(self, data):
        if self.script is not None:
            self.script.append(data)
        if self.capture:
            self.capture[-1][2].append(data)

    def handle_endtag(self, tag):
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
                for field in record[1]:
                    self.text[field].append(" ".join("".join(record[2]).split()))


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
    page = ProductPage(TEXT_FIELDS.get(host, ()), GALLERY_FIELDS.get(host, ()), rolling.group(1) if rolling else None)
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


def read_product(html, url, label=None, *, page=None):
    host, _, query = product_url(url)
    page = page if page is not None else parse_page(html, url)
    if host == "rollingmoto.ru":
        matching = [o for o in page.rolling_offers if any(exact_url(value, url) for value in o["url"])]
        prices = (price_value(unanimous(o["price"]), unanimous(o["priceCurrency"])) for o in matching if set(o["priceCurrency"]) == {"RUB"})
        stocks = (stock_value(unanimous(o["availability"])) for o in matching)
        return unanimous(prices), unanimous(stocks)
    nodes = list(objects(page.data))
    products = [node for node in nodes if schema_type(node, "Product")]
    matching = [node for node in products if exact_url(node.get("url") or node.get("@id"), url)]
    if len(products) > 1 and not matching:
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
                if host == "bikeland.ru" and not variant and exact_url(offer.get("url"), url):
                    low = price_value(offer.get("lowPrice"), offer.get("priceCurrency"))
                    high = price_value(offer.get("highPrice"), offer.get("priceCurrency"))
                    offers.append(dict(offer, price=low if low == high else None))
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
    if variant or not is_product or len(products) > 1 or len(offers) > 1:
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


def check_offer(url, label):
    try:
        html, final_url = fetch(url)
        if product_url(url) == product_url(final_url):
            page = parse_page(html, url)
            price, stock = read_product(html, url, label, page=page)
            return price, stock, read_gallery(html, url, page=page)
    except (OSError, ValueError) as error:
        print(f"{urlsplit(url).hostname}: {error}")
    return None, None, []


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


def refresh(catalog, previous, now, force=False):
    saved = previous.get("monitor")
    saved_offers = dict(catalog_offers(previous))
    saved_photos = {product["id"]: product.get("images", []) for product in previous["products"]}
    new_photos = defaultdict(list)
    offers_by_host = defaultdict(dict)
    for key, offer in catalog_offers(catalog):
        url = offer["url"]
        previous_offer = saved_offers.get(key, {})
        keep_latest(offer, previous_offer)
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
        if saved:
            catalog["monitor"] = saved
        return

    def check_store(urls):
        return {key: check_offer(*key) for key in urls}

    timestamp = now.isoformat(timespec="seconds")
    prices = stocks = total = 0
    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
        for urls, observed in zip(stores_to_check, pool.map(check_store, stores_to_check)):
            for url, matching_offers in urls.items():
                price, stock, photos = observed[url]
                for product_id, offer in matching_offers:
                    apply_observation(offer, (price, stock), timestamp)
                    prices += price is not None
                    stocks += stock is not None
                    total += 1
                    new_photos[product_id].extend(photos)
    for product in catalog["products"]:
        identifier = product["id"]
        gallery = new_photos[identifier] or saved_photos.get(identifier, [])
        keep_gallery(product, gallery)
    catalog["monitor"] = {"checkedAt": timestamp, "total": total, "prices": prices, "stocks": stocks}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--previous", required=True, help="published catalog URL or a local test fixture")
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()
    catalog = read_catalog(args.source.read_text(encoding="utf-8"))
    if args.previous.startswith("https://"):
        previous = read_catalog(fetch(args.previous)[0])
    else:
        previous = read_catalog(Path(args.previous).read_text(encoding="utf-8"))
    refresh(catalog, previous, datetime.now(timezone.utc), args.force)
    args.output.write_text(PREFIX + json.dumps(catalog, ensure_ascii=False, separators=(",", ":")) + ";\n", encoding="utf-8")
    print(json.dumps(catalog.get("monitor")))


if __name__ == "__main__":
    main()
