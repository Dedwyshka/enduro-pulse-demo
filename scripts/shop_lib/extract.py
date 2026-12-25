"""Product offer extraction, HTTP fetch and single-offer check."""

from http.client import HTTPException
import re
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

from shop_lib.config import (
    PAGE_LIMIT,
    RUB,
    TIMEOUT,
    is_small_thumbnail_url,
    upgrade_thumbnail_url,
)
from shop_lib.details import read_details, read_gallery
from shop_lib.merchants import (
    atvarmor_variations,
    avantis_model,
    bikeland_sizes,
    grouped_sizes,
    hobby_part,
    jazz_model,
    merchant_offer,
    merchant_stock,
    moto85_lens,
    motorrika_preorder,
    motorrika_sizes,
    motostyles_size,
    price_value,
    ride100_model,
    stock_value,
    unanimous,
)
from shop_lib.page_parser import exact_url, objects, parse_page, product_url, schema_type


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
        visible = unanimous(True if t in {"Много на складе", "Всегда в наличии"} else merchant_stock(t) for t in page.text["store_view"])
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
                if (host == "atvarmor.ru" and not require_size and not variant
                        and label == "Как на странице магазина"
                        and len(products) == len(matching) == 1 and len(candidates) == 1
                        and exact_url(offer.get("url"), url)):
                    return atvarmor_variations(html, url, offer, page)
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
    if (host == "bvdshop.ru" and not query and not shared and label == "Как на странице магазина"
            and len(offers) == 1 and exact_url(offers[0].get("url"), url) and stock is None):
        avail = str(offers[0].get("availability") or "").strip().rstrip("/").rsplit("/", 1)[-1].lower()
        delivery = page.text["section-product-avail__item_delivery-is-expected"]
        in_stock = page.text["section-product-avail__item_in-stock"]
        if (avail == "preorder" and delivery and not in_stock
                and all(text.casefold() == "доступно к заказу" for text in delivery)):
            page.backorder = True
            return price, False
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
    if (host == "motorrika.ru" and stock is None and not shared
            and label == "Как на странице магазина" and motorrika_preorder(html, page)):
        page.backorder = True
        stock = False
    if (host == "motorrika.ru" and stock is True and not shared
            and re.fullmatch(r"\d{2}(?:,\s+\d{2})+", label or "")):
        page.available_sizes = motorrika_sizes(html, url)
    if host == "bikeland.ru" and stock is True and not shared and not query and grouped_sizes(label):
        page.available_sizes = bikeland_sizes(html, url)
    return price, stock


def fetch(url, limit=PAGE_LIMIT):
    parsed = urlsplit(str(url or ""))
    if parsed.scheme != "https" or not parsed.hostname:
        raise ValueError("only HTTPS URLs are allowed")
    request = Request(url, headers={"User-Agent": "EnduroPulse/1.0", "Accept": "text/html,*/*;q=0.1"})
    with urlopen(request, timeout=TIMEOUT) as response:
        data = response.read(limit + 1)
        encoding = response.headers.get_content_charset() or ""
        if len(data) > limit:
            raise ValueError("response exceeds size limit")
        if not encoding:
            head = data[:2048].decode("ascii", errors="ignore").lower()
            if "charset=windows-1251" in head or 'charset="windows-1251"' in head or "charset=cp1251" in head:
                encoding = "windows-1251"
            else:
                encoding = "utf-8"
        try:
            decoded = data.decode(encoding)
        except (UnicodeError, LookupError):
            fallback = "utf-8" if encoding.lower().replace("_", "-") in ("utf-8", "utf8") else "windows-1251"
            decoded = data.decode(fallback, errors="replace")
        return decoded, response.geturl()


def check_offer(url, label, shared=False, *, pages=None, fetch_fn=None):
    loader = fetch_fn or fetch
    try:
        html, final_url = pages.get(url) if pages else loader(url)
        if pages and getattr(pages, "page_error", None) in (404, 410):
            return None, None, [], None, None, False, pages.page_error
        if product_url(url) == product_url(final_url):
            page = parse_page(html, url)
            price, stock = read_product(html, url, label, page=page, shared=shared)
            result = price, stock, read_gallery(html, url, page=page), read_details(html, url, page=page)
            if page.variant_range:
                return (*result, page.available_sizes or None, False, None, page.variant_range)
            if page.backorder:
                return (*result, None, True)
            return (*result, page.available_sizes) if page.available_sizes else result
    except HTTPError as error:
        error.close()
        print(f"{urlsplit(url).hostname}: HTTPError")
    except (OSError, ValueError, HTTPException, RecursionError) as error:
        print(f"{urlsplit(url).hostname}: {type(error).__name__}")
    return None, None, [], None


_CANONICAL_BRANDS = (
    "Alpinestars", "Leatt", "Airoh", "Fox", "100%", "Gaerne", "Sidi", "KTM",
    "Husqvarna", "GasGas", "Beta", "Sherco", "BSE", "Kayo", "GR", "Avantis",
    "Regulmoto", "Progasi", "Hengjian", "Motul", "Maxima", "Putoline", "DID",
    "JT", "Supersprox", "Hiflofiltro", "Twin Air", "Brembo", "Nissin", "Renthal",
    "ProTaper", "Cycra", "Polisport", "Acerbis", "AXP", "Michelin", "Mitas",
    "Metzeler", "Dunlop", "Pirelli", "Kenda", "Kriega", "Mosko Moto", "Quad Lock",
    "All Balls", "Prox", "Vertex", "Athena", "NGK", "Zeta", "FMF", "Akrapovic",
    "Termignoni", "Scott", "Oakley", "O'Neal", "Thor", "Shift", "Seven", "Klim",
    "Pod", "EVS", "Sena", "Cardo", "LS2", "Arai", "Shoei", "Bell", "Fly Racing",
    "Kenny", "Troy Lee Designs", "Starks", "WLT", "Nibbi", "Koso", "Yuasa",
    "Hinson", "Rekluse", "KYB", "WP", "Showa", "Ohlins", "EBC", "Galfer",
    "Motorex", "Liqui Moly", "Ipone", "Silkolene", "Castrol", "Yamalube",
    "Honda", "Yamaha", "Suzuki", "Kawasaki", "Kove", "Zuum", "Zuumav", "Ataki",
    "Motoland", "Roliz", "Sharmax", "FXMoto", "Kews", "Scorpion", "HJC", "Nolan",
    "AGV", "MT Helmets", "UFO", "Racetech", "ODI", "Domino", "Magura", "ASV",
    "ARC", "Moose Racing", "Tusk", "IMS", "Enduristan", "USWE", "OGIO", "Dainese",
    "Rev'It", "Forma", "TCX", "Shot", "Jitsie", "Hebo", "Just1", "6D", "LeoVince",
    "Yoshimura", "Pro Circuit", "Scalvini", "HGS", "X-Grip", "Tubliss", "S3 Parts",
    "OTOM", "SZC", "SYM", "ProGrip", "Wossner", "Wiseco", "RK", "Sunstar", "AFAM",
    "K&N", "RAM Mounts", "SW-Motech", "Givi", "Barkbusters", "SC-Project",
)

_BRAND_ALIASES = {
    **{b.casefold(): b for b in _CANONICAL_BRANDS},
    "gas gas": "GasGas", "gas-gas": "GasGas",
    "oneal": "O'Neal", "o neal": "O'Neal", "o-neal": "O'Neal",
    "pro taper": "ProTaper", "pro-taper": "ProTaper",
    "100 %": "100%", "100percent": "100%", "100-percent": "100%", "ride100percent": "100%",
    "d.i.d": "DID", "d.i.d.": "DID",
    "twinair": "Twin Air", "twin-air": "Twin Air",
    "hiflo": "Hiflofiltro",
    "allballs": "All Balls", "all-balls": "All Balls",
    "quadlock": "Quad Lock", "quad-lock": "Quad Lock",
    "moskomoto": "Mosko Moto", "mosko-moto": "Mosko Moto",
    "fox racing": "Fox", "fox-racing": "Fox",
    "fly-racing": "Fly Racing",
    "troy lee": "Troy Lee Designs", "troy-lee-designs": "Troy Lee Designs", "tld": "Troy Lee Designs",
    "revit": "Rev'It", "rev'it!": "Rev'It", "rev-it": "Rev'It",
    "öhlins": "Ohlins", "akrapovič": "Akrapovic",
    "jt sprockets": "JT", "jt-sprockets": "JT",
    "liquimoly": "Liqui Moly", "liqui-moly": "Liqui Moly",
    "pod active": "Pod", "pod-active": "Pod",
    "pro-circuit": "Pro Circuit", "x grip": "X-Grip", "xgrip": "X-Grip",
    "mt-helmets": "MT Helmets", "s3-parts": "S3 Parts",
    "ram-mounts": "RAM Mounts", "sw motech": "SW-Motech", "sc project": "SC-Project",
    "moose-racing": "Moose Racing", "pro grip": "ProGrip", "pro-grip": "ProGrip",
}

_BOUND_L = r"(?<![A-Za-zА-Яа-яЁё0-9])"
_BOUND_R = r"(?![A-Za-zА-Яа-яЁё0-9])"
_SPECIAL_BRAND_TOKENS = {"gr", "pod", "wp", "100%", "100 %", "rk"}
_BRAND_PATTERNS = tuple(
    (
        re.compile(_BOUND_L + re.escape(alias) + _BOUND_R, re.I),
        canonical,
    )
    for alias, canonical in sorted(_BRAND_ALIASES.items(), key=lambda kv: (-len(kv[0]), kv[0]))
    if alias not in _SPECIAL_BRAND_TOKENS
)
_PERCENT_100_RE = re.compile(_BOUND_L + r"100\s*%" + _BOUND_R)
_GR_BRAND_RE = re.compile(_BOUND_L + r"GR(?:\s*[1-9]\b|(?=\s+[A-ZА-Я0-9]))")
_POD_BRAND_RE = re.compile(_BOUND_L + r"(?:POD(?=\s*(?:K[1-9]|MX|Active|[A-Z0-9-]))|POD\b)")
_WP_BRAND_RE = re.compile(_BOUND_L + r"WP(?=\s*(?:XACT|XPLOR|PRO|APEX|SUSPENSION|[0-9]{2}\b|\b))")
_RK_BRAND_RE = re.compile(_BOUND_L + r"RK(?=\s*(?:520|525|530|428|420|TAKASAGO|MXZ|GXW|GB|CHAIN|ЦЕП))", re.I)


def canonicalize_brand(value):
    """Canonicalize known enduro brand casing/spelling; preserve unknown non-empty names trimmed."""
    if not isinstance(value, str):
        return ""
    cleaned = " ".join(value.split()).strip()
    if not cleaned:
        return ""
    key = cleaned.casefold()
    if key in _BRAND_ALIASES:
        return _BRAND_ALIASES[key]
    compact = re.sub(r"[\s._-]+", " ", key).strip()
    if compact in _BRAND_ALIASES:
        return _BRAND_ALIASES[compact]
    return cleaned


def _match_brand_in_text(text, *, is_url_path=False):
    if not isinstance(text, str) or not text.strip():
        return ""
    if not is_url_path:
        if _PERCENT_100_RE.search(text):
            return "100%"
        if _GR_BRAND_RE.search(text):
            return "GR"
        if _POD_BRAND_RE.search(text):
            return "Pod"
        if _RK_BRAND_RE.search(text):
            return "RK"
    for pattern, canonical in _BRAND_PATTERNS:
        if pattern.search(text):
            return canonical
    if not is_url_path and _WP_BRAND_RE.search(text):
        return "WP"
    if is_url_path and re.search(_BOUND_L + r"gr[1-9]" + _BOUND_R, text, re.I):
        return "GR"
    return ""


def infer_brand(name="", url="", offers=None):
    """Infer canonical enduro brand from product name, URL path, and offers."""
    found = _match_brand_in_text(name or "")
    if found:
        return found
    if isinstance(url, str) and url.strip():
        path_text = re.sub(r"[/_\-]+", " ", urlsplit(url.strip()).path)
        found = _match_brand_in_text(path_text, is_url_path=True)
        if found:
            return found
    for offer in offers or ():
        if not isinstance(offer, dict):
            continue
        direct = canonicalize_brand(offer.get("brand") or "")
        if direct:
            return direct
        found = _match_brand_in_text(offer.get("name") or "")
        if found:
            return found
        offer_url = offer.get("url")
        if isinstance(offer_url, str) and offer_url.strip():
            path_text = re.sub(r"[/_\-]+", " ", urlsplit(offer_url.strip()).path)
            found = _match_brand_in_text(path_text, is_url_path=True)
            if found:
                return found
    return ""
