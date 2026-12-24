"""Domain-specific merchant offer and variant validation parsers."""

from html import unescape
import json
import re
from urllib.parse import urljoin, urlsplit

from shop_lib.config import RUB
from shop_lib.page_parser import exact_url, product_url, schema_type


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


def crossenduro_stock(rows):
    """Parse explicit CrossEnduro stock rows; 'Уточняйте наличие' means unknown."""
    cleaned = [row.strip().lower() for row in rows if isinstance(row, str) and row.strip()]
    if not cleaned:
        return False, None
    statuses = []
    for text in cleaned:
        if "уточняйте наличие" in text or "под заказ" in text:
            return True, None
        if "нет в наличии" in text:
            statuses.append(False)
        elif re.match(r"^в наличии(?:\b|$)", text):
            statuses.append(True)
        else:
            statuses.append(None)
    resolved = unanimous(statuses)
    return True, resolved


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
    if host == "crossenduro.ru":
        has_row, visible = crossenduro_stock(page.text["product-stock-data__row"])
        if has_row:
            if visible is None:
                stock = None
            elif stock is None:
                stock = visible if not page.meta["availability"] else None
            elif stock != visible:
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


def motorrika_preorder(html, page):
    """Detect Motorrika preorder cards where cart is hidden and Предзаказ CTA is visible."""
    if not page.text["in-stock"] or any(value.strip() for value in page.text["in-stock"]):
        return False
    if any(value.strip() for value in page.text["out-of-stock"]):
        return False
    if page.meta["motorrika-action"] != ["4:Предзаказ"]:
        return False
    return bool(re.search(
        r'<span\s+class="in-stock"[^>]*>\s*<style[^>]*>[^<]*#button-cart\s*\{\s*display\s*:\s*none\b[^}]*\}[^<]*</style>\s*</span>',
        html,
        re.I | re.S,
    ))


def atvarmor_variations(html, url, aggregate, page):
    """Parse WooCommerce variable product offers on atvarmor.ru."""
    if not exact_url(aggregate.get("url"), url):
        return None, None
    currency = aggregate.get("priceCurrency")
    low = price_value(aggregate.get("lowPrice"), currency)
    high = price_value(aggregate.get("highPrice"), currency)
    agg_stock = stock_value(aggregate.get("availability"))
    match = re.search(r'data-product_variations="([^"]{2,400000})"', html)
    if not match:
        if low is not None and low == high:
            return low, agg_stock
        return None, None
    try:
        rows = json.loads(unescape(match.group(1)))
    except (ValueError, RecursionError):
        return None, None
    if not isinstance(rows, list) or not rows:
        return None, None
    prices, in_stock_prices, sizes = [], [], []
    for row in rows:
        if not isinstance(row, dict) or not isinstance(row.get("is_in_stock"), bool):
            return None, None
        cost = price_value(row.get("display_price"), currency)
        if cost is None:
            return None, None
        prices.append(cost)
        if row["is_in_stock"]:
            in_stock_prices.append(cost)
            attrs = row.get("attributes")
            size = attrs.get("attribute_pa_size") if isinstance(attrs, dict) else None
            if isinstance(size, str) and size.strip():
                sizes.append(size.strip().upper())
    if not in_stock_prices:
        if agg_stock is False:
            return unanimous(prices), False
        return None, None
    if agg_stock is not True:
        return None, None
    if low is not None and high is not None and (min(prices) < low or max(prices) > high):
        return None, None
    unique_sizes = list(dict.fromkeys(sizes))
    if unique_sizes and len(unique_sizes) == len(in_stock_prices):
        page.available_sizes = unique_sizes
    common = unanimous(in_stock_prices)
    if common is not None:
        return common, True
    page.variant_range = [min(in_stock_prices), max(in_stock_prices)]
    return None, True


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
