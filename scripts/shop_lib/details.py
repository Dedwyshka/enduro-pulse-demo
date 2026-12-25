"""Product gallery, descriptions, specifications and size charts."""

import re
from urllib.parse import urljoin

from shop_lib.config import (
    ASPRO_PRODUCT_HOSTS,
    MERCHANT_DESCRIPTION_FIELDS,
    SALES_DESCRIPTION,
    SIZE_CHART,
    SPECIFICATIONS,
    VARIANT_SPEC_FIELDS,
)
from shop_lib.page_parser import (
    clean_text,
    exact_url,
    image_path,
    objects,
    parse_page,
    product_url,
    schema_images,
    schema_type,
    unique_photos,
    upgrade_thumbnail_url,
)


def unanimous_text(values):
    values = set(values)
    return next(iter(values)) if len(values) == 1 else None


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
    addresses = (
        upgrade_thumbnail_url(urljoin(url, image))
        for image in metadata + page.gallery
        if isinstance(image, str) and image.strip()
    )
    return list(unique_photos(addresses))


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
             or unanimous_text(filter(None, map(clean_text, page.text["tag:h1"]))) or "")
    description_options = []
    if merchant or tempmoto:
        if host == "motostyles.ru":
            bullets = list(dict.fromkeys(filter(None, map(clean_text, page.text["description-bullet"]))))
            description_options.append(" ".join(bullets[:3]))
        description_options.extend(unanimous_text(filter(None, map(clean_text, page.text[field]))) or ""
                                   for field in MERCHANT_DESCRIPTION_FIELDS[host])
    description_options.append(clean_text(node.get("description")))
    if aspro:
        description_options.append(unanimous_text(filter(None, map(clean_text, page.text["detail-text-wrap"]))) or "")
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
