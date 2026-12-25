"""Additional site-specific merchant offer and variant parsers."""

from html import unescape
import json
import re
from urllib.parse import urlsplit

from shop_lib.config import is_small_thumbnail_url, upgrade_thumbnail_url  # noqa: F401
from shop_lib.page_parser import exact_url, product_url, schema_type


def moto85_lens(html, url, label, page, product, aggregate, *, single_card_url, price_value, stock_value):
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


def atvarmor_variations(html, url, aggregate, page, *, price_value, stock_value, unanimous):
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


def avantis_model(html, page, label, price, *, price_value, unanimous):
    """Пустой блок остатков заполняется вариантами Bitrix. Код магазина не выполняем."""
    marker = "new JCCatalogElement("
    unknown = None, None
    if html.count(marker) != 1:
        return unknown
    raw, end, _ = html.split(marker, 1)[1].partition(");")
    if not end or len(raw) > 500_000:
        return unknown
    try:
        # В объекте Bitrix строки ограничены одинарными кавычками; экранируем голые двойные кавычки.
        def _sq_to_json(m):
            inner = m[1].replace("\\'", "'")
            inner = re.sub(r'(?<!\\)"', r'\"', inner)
            return '"' + inner + '"'

        source = re.sub(r"'((?:[^'\\]|\\.)*)'", _sq_to_json, raw)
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
