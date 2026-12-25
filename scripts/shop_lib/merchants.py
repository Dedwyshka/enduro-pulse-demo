"""Domain-specific merchant offer and variant validation parsers."""

import json
import re
from urllib.parse import urljoin, urlsplit

from shop_lib.config import RUB
from shop_lib.merchants_extra import (
    atvarmor_variations as _atvarmor_variations,
    avantis_model as _avantis_model,
    moto85_lens as _moto85_lens,
    motorrika_preorder,
    motorrika_sizes,
)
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
    return _moto85_lens(
        html, url, label, page, product, aggregate,
        single_card_url=single_card_url, price_value=price_value, stock_value=stock_value,
    )


def atvarmor_variations(html, url, aggregate, page):
    return _atvarmor_variations(
        html, url, aggregate, page,
        price_value=price_value, stock_value=stock_value, unanimous=unanimous,
    )


def avantis_model(html, page, label, price):
    return _avantis_model(
        html, page, label, price,
        price_value=price_value, unanimous=unanimous,
    )
