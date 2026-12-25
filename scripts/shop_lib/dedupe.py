"""Smart cross-merchant product deduplication and offer merging."""

from copy import deepcopy
import math
import re

from shop_lib.config import upgrade_thumbnail_url
from shop_lib.extract import canonicalize_brand, infer_brand
from shop_lib.page_parser import product_url, unique_photos


_GENERIC_STOPWORDS = frozenset({
    "мотоботы", "мотобот", "боты", "ботинки", "шлем", "мотошлем", "кроссовый", "кроссовые",
    "кроссовая", "очки", "мотоочки", "перчатки", "мотоперчатки", "наколенники", "наколенник",
    "налокотники", "панцирь", "черепаха", "моточерепаха", "джерси", "штаны", "мотоштаны",
    "куртка", "мотокуртка", "покрышка", "шина", "мотошина", "резина", "камера", "мусс",
    "цепь", "приводная", "звезда", "ведомая", "ведущая", "масло", "моторное", "синтетическое",
    "полусинтетическое", "минеральное", "фильтр", "воздушный", "масляный", "топливный",
    "колодки", "тормозные", "свеча", "зажигания", "руль", "грипсы", "рычаг", "защита",
    "рук", "шеи", "радиатора", "картера", "двигателя", "для", "мотоцикла", "мотоциклов",
    "мотокросса", "мото", "и", "с", "в", "на", "под", "от", "по", "без", "из", "к",
    "the", "for", "with", "and", "of", "in", "on", "motorcycle", "motocross", "helmet",
    "boots", "boot", "goggles", "goggle", "gloves", "glove", "jersey", "pants", "oil",
    "tire", "tyre", "chain", "sprocket", "filter", "brake", "pads", "guard", "guards",
    "knee", "shin", "neck", "brace", "protector", "chest", "jacket", "spark", "plug",
})

_COLOR_REGEXES = tuple((name, re.compile(pat, re.I)) for name, pat in (
    ("black", r"\b(?:black|blk|ч[её]рн\w*)\b"), ("white", r"\b(?:white|wht|бел\w*)\b"),
    ("red", r"\b(?:red|красн\w*)\b"), ("blue", r"\b(?:blue|blu|син\w*|голуб\w*|navy)\b"),
    ("green", r"\b(?:green|grn|зел[её]н\w*|салатов\w*)\b"), ("yellow", r"\b(?:yellow|ylw|ж[её]лт\w*)\b"),
    ("orange", r"\b(?:orange|org|оранж\w*)\b"), ("grey", r"\b(?:gr[ae]y|сер\w*|graphite|графит\w*|titanium|титан\w*)\b"),
    ("pink", r"\b(?:pink|розов\w*)\b"), ("gold", r"\b(?:gold|золот\w*)\b"),
    ("silver", r"\b(?:silver|серебр\w*)\b"), ("fluo", r"\b(?:fluo|флуо\w*|neon|неон\w*|hi-?viz)\b"),
    ("camo", r"\b(?:camo|камуфляж\w*)\b"), ("purple", r"\b(?:purple|violet|фиолет\w*)\b"),
    ("brown", r"\b(?:brown|коричн\w*|tan|sand|песоч\w*|khaki|хаки)\b"), ("cyan", r"\b(?:cyan|teal|aqua|бирюз\w*)\b"),
))

_TIRE_METRIC_RE = re.compile(r"\b(\d{2,3})\s*/\s*(\d{2,3})\s*[-rR]\s*(\d{2})\b")
_TIRE_INCH_RE = re.compile(r"\b([2-6]\.\d{2})\s*[-]\s*(\d{2})\b")
_VISCOSITY_RE = re.compile(r"\b(\d{1,2})w[-/\s]?(\d{2})\b", re.I)
_VOLUME_RE = re.compile(r"\b(\d+(?:[.,]\d+)?)\s*(мл|ml|л|l)\b", re.I)
_STROKE_RE = re.compile(r"\b([24])[tт]\b", re.I)
_CHAIN_PITCH_RE = re.compile(r"\b(420|428|520|525|530)\b")
_CHAIN_LINKS_RE = re.compile(r"\b(\d{2,3})\s*(?:l\b|зв(?:ен\w*)?|links?)\b", re.I)
_TEETH_RE = re.compile(r"\b(\d{2})\s*(?:t\b|з\b|зуб\w*)\b", re.I)
_APPAREL_SIZE_RE = re.compile(
    r"(?:(?:разм(?:ер)?|size)[:.\s-]*|[\(,/\s])(xxs|xs|xxl|2xl|3xl|4xl|xl|s|m|l)(?=[\),/\s]|$)",
    re.I,
)
_SHOE_SIZE_RE = re.compile(r"(?:разм(?:ер)?|р-?р|eu|size)[:.\s-]*(\d{2}(?:[.,]5)?)\b", re.I)
_DEFAULT_VARIANT_LABELS = frozenset({"как на странице магазина", "версия по ссылке магазина", "без размера", ""})


def _valid_price(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and value > 0


def _offer_merchant(offer):
    return str(offer.get("store") or offer.get("merchant") or "").strip()


def _offer_url_key(url):
    if not isinstance(url, str) or not url.strip():
        return ""
    try:
        host, path, query = product_url(url.strip())
    except ValueError:
        return url.strip().casefold()
    q = tuple((k, tuple(v)) for k, v in sorted(query.items()))
    return (host, path, q)


def _offer_freshness(offer):
    stamps = [str(offer.get(k) or "") for k in ("priceCheckedAt", "stockCheckedAt", "lastAttemptedAt")]
    return max(stamps) if any(stamps) else ""


def sort_offers(offers):
    """Deduplicate offers by (merchant, normalized url) and sort by inStock desc, price asc."""
    merged = {}
    for raw in offers or ():
        if not isinstance(raw, dict):
            continue
        offer = deepcopy(raw)
        key = (_offer_merchant(offer).casefold(), _offer_url_key(offer.get("url")))
        existing = merged.get(key)
        if existing is None:
            merged[key] = offer
            continue
        newer, older = (offer, existing) if _offer_freshness(offer) >= _offer_freshness(existing) else (existing, offer)
        combined = dict(older)
        for field, val in newer.items():
            if val is not None or field not in combined:
                combined[field] = val
        merged[key] = combined

    def order_key(item):
        stock = item.get("inStock")
        stock_rank = 0 if stock is True else (1 if stock is None else 2)
        price = item.get("price")
        has_price = _valid_price(price)
        return (stock_rank, 0 if has_price else 1, float(price) if has_price else 0.0,
                _offer_merchant(item).casefold(), str(item.get("url") or ""))

    return sorted(merged.values(), key=order_key)


def _iter_product_offers(product):
    variants = product.get("variants")
    if isinstance(variants, list) and variants:
        for variant in variants:
            if isinstance(variant, dict):
                for offer in variant.get("offers") or ():
                    if isinstance(offer, dict):
                        yield offer
    for offer in product.get("offers") or ():
        if isinstance(offer, dict):
            yield offer


def compute_min_price(product):
    """Return lowest valid positive price, preferring in-stock offers."""
    in_stock_prices = []
    all_prices = []
    for offer in _iter_product_offers(product):
        price = offer.get("price")
        if _valid_price(price):
            all_prices.append(price)
            if offer.get("inStock") is True:
                in_stock_prices.append(price)
    if in_stock_prices:
        return min(in_stock_prices)
    return min(all_prices) if all_prices else None


def _extract_critical_specs(name, category):
    specs = [f"tire:{m.group(1)}/{m.group(2)}-{m.group(3)}" for m in _TIRE_METRIC_RE.finditer(name)]
    specs.extend(f"tire:{m.group(1)}-{m.group(2)}" for m in _TIRE_INCH_RE.finditer(name))
    specs.extend(f"visc:{m.group(1)}w{m.group(2)}" for m in _VISCOSITY_RE.finditer(name))
    for m in _VOLUME_RE.finditer(name):
        amount = float(m.group(1).replace(",", "."))
        ml = int(round(amount * 1000)) if m.group(2).casefold() in ("л", "l") else int(round(amount))
        specs.append(f"vol:{ml}ml")
    specs.extend(f"stroke:{m.group(1)}t" for m in _STROKE_RE.finditer(name))
    if category in ("drivetrain", "parts", "consumables", ""):
        specs.extend(f"pitch:{m.group(1)}" for m in _CHAIN_PITCH_RE.finditer(name))
        specs.extend(f"links:{m.group(1)}" for m in _CHAIN_LINKS_RE.finditer(name))
        specs.extend(f"teeth:{m.group(1)}" for m in _TEETH_RE.finditer(name))
    specs.extend(f"color:{color_name}" for color_name, pattern in _COLOR_REGEXES if pattern.search(name))
    if category in ("equip", ""):
        specs.extend(f"size:{m.group(1).casefold()}" for m in _APPAREL_SIZE_RE.finditer(name))
        specs.extend(f"size:{m.group(1).replace(',', '.')}" for m in _SHOE_SIZE_RE.finditer(name))
    return tuple(sorted(set(specs)))


def _normalize_model_tokens(name, brand):
    text = name.casefold().replace("ё", "е")
    if brand:
        brand_parts = [re.escape(part) for part in re.split(r"[\s'-]+", brand.casefold()) if part]
        if brand_parts:
            text = re.sub(r"(?<![a-zа-я0-9])" + r"[\s'-]*".join(brand_parts) + r"(?![a-zа-я0-9])", " ", text)
    # Split letter<->digit boundaries so SG-12 == SG 12 == SG12 and Tech-7 == Tech 7 == Tech7.
    text = re.sub(r"(?<=[a-zа-я])(?=\d)|(?<=\d)(?=[a-zа-я])", " ", text)
    raw_tokens = re.findall(r"[a-zа-я0-9]+", text)
    tokens = [tok for tok in raw_tokens if tok not in _GENERIC_STOPWORDS]
    return tuple(tokens)


def _single_gtin(product):
    gtins = {
        str(v.get("gtin") or "").strip()
        for v in (product.get("variants") or ())
        if isinstance(v, dict) and v.get("gtin")
    }
    direct = str(product.get("gtin") or "").strip()
    if direct:
        gtins.add(direct)
    if len(gtins) == 1:
        code = next(iter(gtins))
        if code.isdigit() and len(code) in (8, 12, 13, 14):
            return code
    return ""


def product_match_key(product):
    """Build normalized match key (category, brand, model, critical specs) or None if unsafe."""
    if not isinstance(product, dict):
        return None
    name = str(product.get("name") or "").strip()
    offers = list(_iter_product_offers(product))
    category = str(product.get("subcategory") or product.get("category") or "").strip().casefold()
    gtin = _single_gtin(product)
    if gtin:
        return ("gtin", category, gtin)
    brand = canonicalize_brand(product.get("brand") or "") or infer_brand(name, product.get("url") or "", offers)
    if not brand or not name:
        return None
    tokens = _normalize_model_tokens(name, brand)
    if not tokens:
        return None
    # Guard against overly generic single-word Russian titles without model index.
    if len(tokens) == 1 and not re.search(r"[a-z0-9]", tokens[0]):
        return None
    specs = _extract_critical_specs(name, category)
    return ("model", category, brand.casefold(), tokens, specs)


def _normalize_variant_label(label):
    cleaned = " ".join(str(label or "").strip().casefold().replace("ё", "е").split())
    if cleaned in _DEFAULT_VARIANT_LABELS:
        return "__default__"
    return cleaned


def _product_stores(product):
    return {_offer_merchant(o).casefold() for o in _iter_product_offers(product) if _offer_merchant(o)}


def _product_urls(product):
    return {_offer_url_key(o.get("url")) for o in _iter_product_offers(product) if o.get("url")}


def _product_richness(product):
    details = product.get("details") or {}
    return (
        0 if product.get("sellerFeed") else 1,
        1 if (product.get("brand") or "").strip() else 0,
        1 if details.get("description") or product.get("description") else 0,
        len(details.get("specifications") or product.get("specs") or ()),
        len(product.get("images") or ()),
        len(list(_iter_product_offers(product))),
    )


def _merge_details(primary, donor):
    p_det = dict(primary.get("details") or {})
    d_det = donor.get("details") or {}
    for key in ("description", "sizeChart", "sourceUrl"):
        if not p_det.get(key) and d_det.get(key):
            p_det[key] = deepcopy(d_det[key])
        elif key == "description" and len(str(d_det.get(key) or "")) > len(str(p_det.get(key) or "")):
            p_det[key] = d_det[key]
    p_specs = list(p_det.get("specifications") or [])
    seen_labels = {str(s.get("label") or "").casefold() for s in p_specs if isinstance(s, dict)}
    for spec in d_det.get("specifications") or ():
        if isinstance(spec, dict) and str(spec.get("label") or "").casefold() not in seen_labels:
            p_specs.append(deepcopy(spec))
            seen_labels.add(str(spec.get("label") or "").casefold())
    if p_specs:
        p_det["specifications"] = p_specs
    if p_det:
        primary["details"] = p_det
    if not primary.get("description") and donor.get("description"):
        primary["description"] = donor["description"]
    elif donor.get("description") and len(str(donor["description"])) > len(str(primary.get("description") or "")):
        primary["description"] = donor["description"]
    if donor.get("specs"):
        base_specs = list(primary.get("specs") or []) if isinstance(primary.get("specs"), list) else []
        if isinstance(donor["specs"], list):
            for spec in donor["specs"]:
                if spec not in base_specs:
                    base_specs.append(deepcopy(spec))
            primary["specs"] = base_specs
        elif isinstance(donor["specs"], dict):
            merged_dict = dict(primary.get("specs") or {}) if isinstance(primary.get("specs"), dict) else {}
            for k, v in donor["specs"].items():
                merged_dict.setdefault(k, v)
            primary["specs"] = merged_dict


def _merge_variants(primary, donor):
    if not isinstance(primary.get("variants"), list) and not isinstance(donor.get("variants"), list):
        return
    p_variants = list(primary.get("variants") or [])
    by_label = {}
    for idx, var in enumerate(p_variants):
        if isinstance(var, dict):
            by_label.setdefault(_normalize_variant_label(var.get("label")), idx)
    for var in donor.get("variants") or ():
        if not isinstance(var, dict):
            continue
        norm = _normalize_variant_label(var.get("label"))
        if norm in by_label:
            target = p_variants[by_label[norm]]
            target["offers"] = sort_offers(list(target.get("offers") or []) + list(var.get("offers") or []))
            var_imgs = list(target.get("images") or []) + list(var.get("images") or [])
            if var_imgs:
                target["images"] = list(unique_photos(upgrade_thumbnail_url(u) for u in var_imgs))
        else:
            cloned = deepcopy(var)
            cloned["offers"] = sort_offers(cloned.get("offers") or [])
            by_label[norm] = len(p_variants)
            p_variants.append(cloned)
    for var in p_variants:
        if isinstance(var, dict) and isinstance(var.get("offers"), list):
            var["offers"] = sort_offers(var["offers"])
    primary["variants"] = p_variants


def merge_product_group(group):
    """Merge a list of duplicate product cards into one enriched canonical card."""
    ordered = sorted(group, key=_product_richness, reverse=True)
    merged = deepcopy(ordered[0])
    excluded = {upgrade_thumbnail_url(u) for u in merged.get("excludedImages") or ()} | set(merged.get("excludedImages") or ())
    images = list(merged.get("images") or [])
    flat_offers = list(merged.get("offers") or []) if isinstance(merged.get("offers"), list) else None

    for donor in ordered[1:]:
        excluded |= {upgrade_thumbnail_url(u) for u in donor.get("excludedImages") or ()} | set(donor.get("excludedImages") or ())
        if not (merged.get("brand") or "").strip() and (donor.get("brand") or "").strip():
            merged["brand"] = canonicalize_brand(donor["brand"])
        images.extend(donor.get("images") or [])
        _merge_details(merged, donor)
        _merge_variants(merged, donor)
        if isinstance(donor.get("offers"), list):
            flat_offers = (flat_offers or []) + list(donor["offers"])

    if not (merged.get("brand") or "").strip():
        merged["brand"] = infer_brand(merged.get("name") or "", merged.get("url") or "", list(_iter_product_offers(merged)))
    else:
        merged["brand"] = canonicalize_brand(merged["brand"])

    if images or merged.get("images") is not None:
        merged["images"] = list(unique_photos(u for u in (upgrade_thumbnail_url(x) for x in images) if u not in excluded))
    if flat_offers is not None:
        merged["offers"] = sort_offers(flat_offers)
    elif isinstance(merged.get("variants"), list):
        for var in merged["variants"]:
            if isinstance(var, dict) and isinstance(var.get("offers"), list):
                var["offers"] = sort_offers(var["offers"])
    min_price = compute_min_price(merged)
    if min_price is not None:
        merged["minPrice"] = min_price
    elif "minPrice" in merged:
        merged["minPrice"] = None
    return merged


def _can_merge_into(bucket, candidate, is_gtin_key):
    if is_gtin_key:
        return True
    cand_stores = _product_stores(candidate)
    cand_urls = _product_urls(candidate)
    bucket_stores = set().union(*(_product_stores(p) for p in bucket))
    bucket_urls = set().union(*(_product_urls(p) for p in bucket))
    if cand_urls & bucket_urls:
        return True
    if cand_stores and bucket_stores and cand_stores.issubset(bucket_stores):
        return False
    return bool(cand_stores or bucket_stores)


def dedupe_products(products):
    """Deduplicate and merge matching cross-merchant product cards while preserving distinct variants."""
    result = []
    buckets_by_key = {}
    for product in products or ():
        if not isinstance(product, dict):
            continue
        key = product_match_key(product)
        if key is None:
            result.append([product])
            continue
        is_gtin = key[0] == "gtin"
        placed = False
        for bucket_idx in buckets_by_key.get(key, ()):
            if _can_merge_into(result[bucket_idx], product, is_gtin):
                result[bucket_idx].append(product)
                placed = True
                break
        if not placed:
            idx = len(result)
            result.append([product])
            buckets_by_key.setdefault(key, []).append(idx)
    return [merge_product_group(group) if len(group) > 1 else deepcopy(group[0]) for group in result]


def dedupe_catalog(catalog):
    """Run cross-merchant deduplication on catalog['products'] in place."""
    if isinstance(catalog, dict) and isinstance(catalog.get("products"), list):
        catalog["products"] = dedupe_products(catalog["products"])
    return catalog
