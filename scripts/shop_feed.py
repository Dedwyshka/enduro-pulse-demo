"""Opt-in import of normalized, merchant-authorized JSON catalog snapshots.

Only explicitly configured sources are contacted. Seller SKU identifies an exact
offer; a source-scoped productId groups models without guessing cross-store or
legacy matches. No marketplace discovery or scraping is done here.
"""

from copy import deepcopy
from datetime import datetime, timezone
from hashlib import sha256
from http.client import HTTPException
import json
from pathlib import Path
import math
import re
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from shop_lib.config import is_small_thumbnail_url, upgrade_thumbnail_url
from shop_lib.extract import canonicalize_brand, infer_brand


MAX_BYTES = 8_000_000
MAX_ROWS = 15_000
MAX_SOURCES = 20
ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}\Z")
HOST = re.compile(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}\Z")
CATEGORIES = {
    "equip": "Экипировка", "bike_protection": "Защита мотоцикла",
    "tires": "Шины и резина", "drivetrain": "Цепи и звёзды",
    "consumables": "Расходники", "chemistry": "Средства ухода и химия",
    "parts": "Запчасти", "accessories": "Аксессуары",
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def identifier(value, key):
    require(isinstance(value, str) and ID.fullmatch(value), f"invalid {key}")
    return value


def clean(value, key, limit=150, optional=False):
    if value is None and optional:
        return None
    require(isinstance(value, str) and 1 <= len(value.strip()) <= limit, f"invalid {key}")
    require(all(ord(c) >= 32 or c in "\t\r\n" for c in value), f"invalid {key}")
    return " ".join(value.split())


def trusted_url(value, hosts):
    require(isinstance(value, str) and 0 < len(value) <= 1500 and
            not any(c.isspace() or ord(c) < 32 or c == "\\" for c in value), "invalid HTTPS URL")
    url = urlsplit(value)
    netloc = (url.netloc or "").lower()
    require(url.scheme == "https" and netloc in {url.hostname, f"{url.hostname}:443"} and
            url.hostname in hosts, "URL outside configured HTTPS hosts")
    return value


def strict_json(data):
    def pairs(items):
        result = {}
        for key, value in items:
            require(key not in result, "duplicate JSON key")
            result[key] = value
        return result

    def reject_constant(_):
        raise ValueError("nonfinite JSON value")

    return json.loads(data, object_pairs_hook=pairs, parse_constant=reject_constant)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def read_source(source, config_dir):
    location = source["location"]
    if "://" in location:
        trusted_url(location, source["allowedHosts"])
        request = Request(location, headers={"User-Agent": "EnduroPulse/1.0", "Accept": "application/json"})
        # Do not follow redirects to a new host, alternate service, or unexpected file.
        try:
            with build_opener(NoRedirect()).open(request, timeout=10) as response:
                data = response.read(MAX_BYTES + 1)
        except HTTPError as err:
            code = err.code
            err.close()
            raise OSError(f"HTTP {code}") from None
    else:
        path = (config_dir / location).resolve()
        require(path.is_relative_to(config_dir) and path.is_file(), "fixture outside config directory or missing")
        with path.open("rb") as stream:
            data = stream.read(MAX_BYTES + 1)
    require(len(data) <= MAX_BYTES, "feed exceeds size limit")
    return strict_json(data.decode("utf-8-sig"))


def load_config(config_path):
    path = Path(config_path).resolve()
    with path.open("rb") as stream:
        raw = stream.read(64_001)
    require(len(raw) <= 64_000, "feed configuration exceeds size limit")
    config = strict_json(raw.decode("utf-8-sig"))
    require(isinstance(config, dict), "expected feed configuration object")
    sources = config.get("sources")
    require(isinstance(sources, list) and len(sources) <= MAX_SOURCES, "invalid feed sources")
    ids = set()
    for source in sources:
        require(isinstance(source, dict), "invalid feed source")
        seller = identifier(source.get("id"), "seller id")
        require(seller not in ids, "duplicate seller id")
        ids.add(seller)
        require(isinstance(source.get("store"), str) and clean(source["store"], "store", 100), "invalid store")
        require(isinstance(source.get("location"), str) and 0 < len(source["location"]) <= 1500,
                "invalid source location")
        hosts = source.get("allowedHosts")
        require(isinstance(hosts, list) and 0 < len(hosts) <= 20 and
                all(isinstance(host, str) and HOST.fullmatch(host) for host in hosts), "invalid allowedHosts")
        minimum = source.get("minOffers", 1)
        require(type(minimum) is int and 1 <= minimum <= MAX_ROWS, "invalid minOffers")
        if "://" in source["location"]:
            trusted_url(source["location"], hosts)
    return path.parent, sources


def observed_timestamp(value, now):
    require(isinstance(value, str) and "T" in value and len(value) <= 35, "invalid generatedAt")
    stamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
    now_utc = now.replace(tzinfo=timezone.utc) if now.tzinfo is None else now.astimezone(timezone.utc)
    require(stamp.tzinfo is not None and stamp <= now_utc, "generatedAt must have an offset and not be in the future")
    return stamp.astimezone(timezone.utc).isoformat()


def synthetic_product_id(seller, model):
    return "shop-feed-" + sha256(f"{seller}\n{model}".encode()).hexdigest()[:20]


def valid_gtin(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{8}|[0-9]{12,14}", value) or set(value) == {"0"}:
        return False
    return sum(int(digit) * (3 if i % 2 else 1) for i, digit in enumerate(reversed(value))) % 10 == 0


def parse_feed(document, seller, now):
    require(isinstance(document, dict) and type(document.get("version")) is int and document["version"] == 1,
            "unsupported feed version")
    generated = observed_timestamp(document.get("generatedAt"), now)
    offers = document.get("offers")
    require(isinstance(offers, list) and seller.get("minOffers", 1) <= len(offers) <= MAX_ROWS,
            "offer count outside configured limits")
    products, sku_seen, labels = {}, set(), {}
    for raw in offers:
        require(isinstance(raw, dict), "offer must be an object")
        sku = identifier(raw.get("sku"), "SKU")
        model = identifier(raw.get("productId"), "productId")
        require(sku not in sku_seen, "duplicate SKU")
        sku_seen.add(sku)
        category = raw.get("category")
        require(isinstance(category, str) and category in CATEGORIES, "invalid category")
        subcategory = identifier(raw.get("subcategory"), "subcategory")
        price, stock = raw.get("price"), raw.get("inStock")
        require(price is None or (type(price) in (float, int) and 0 < price <= 10_000_000 and
                                  math.isfinite(price) and raw.get("currency", "RUB") == "RUB"), "invalid RUB price")
        require(stock is None or type(stock) is bool, "invalid inStock")
        hosts = seller["allowedHosts"]
        offer_url = trusted_url(raw.get("url"), hosts)
        label = clean(raw.get("label"), "label")
        require(label.casefold() not in labels.setdefault(model, set()), "duplicate variant label within product")
        labels[model].add(label.casefold())
        images = raw.get("images", [])
        require(isinstance(images, list) and len(images) <= 8, "invalid images")
        images = list(dict.fromkeys(
            upgraded
            for image in images
            for upgraded in (upgrade_thumbnail_url(trusted_url(image, hosts)),)
            if not is_small_thumbnail_url(upgraded)
        ))
        description = clean(raw.get("description"), "description", 3_000, optional=True)
        specs = raw.get("specifications", [])
        require(isinstance(specs, list) and len(specs) <= 40, "invalid specifications")
        fields = []
        for field in specs:
            require(isinstance(field, dict), "invalid specification")
            fields.append({"label": clean(field.get("label"), "spec label", 80),
                           "value": clean(field.get("value"), "spec value", 300)})
        name = clean(raw.get("name"), "name", 230)
        raw_brand = raw.get("brand")
        if raw_brand is None or (isinstance(raw_brand, str) and not raw_brand.strip()):
            raw_brand = infer_brand(name, offer_url) or raw_brand
        brand = canonicalize_brand(clean(raw_brand, "brand", 80))
        product = products.setdefault(model, {
            "id": synthetic_product_id(seller["id"], model), "sellerFeed": seller["id"],
            "sellerProductId": model, "name": name, "brand": brand, "category": category,
            "categoryLabel": CATEGORIES[category], "subcategory": subcategory,
            "images": [], "variants": [], "reviews": [], "rating": 0, "reviewsCount": 0,
        })
        require((name, brand, category, subcategory) ==
                tuple(product[k] for k in ("name", "brand", "category", "subcategory")),
                "inconsistent product information")
        if description or fields:
            details = product.setdefault("details", {"sourceUrl": offer_url})
            if description and not details.get("description"):
                details["description"] = description
            if fields and not details.get("specifications"):
                details["specifications"] = fields
        product["images"] = list(dict.fromkeys(product["images"] + images))[:12]
        variant = {"id": sku, "sku": sku, "label": label, "images": images}
        for key in ("size", "color", "mpn"):
            value = clean(raw.get(key), key, 100, optional=True)
            if value is not None:
                variant[key] = value
        if raw.get("gtin") is not None:
            require(valid_gtin(raw["gtin"]), "invalid GTIN check digit")
            variant["gtin"] = raw["gtin"]
        variant["offers"] = [{
            "sellerId": seller["id"], "sku": sku, "store": clean(seller["store"], "store", 100),
            "url": offer_url, "price": price, "inStock": stock, "oldPrice": None,
        }]
        product["variants"].append(variant)
    return generated, products


def products_for(catalog, seller_id):
    return {p["sellerProductId"]: deepcopy(p) for p in catalog.get("products", [])
            if p.get("sellerFeed") == seller_id and p.get("sellerProductId")}


def carry_observation(offer, old, stamp, price_history, now):
    """Update the two independently observed fields, keeping the previous evidence."""
    offer["firstSeenAt"] = old.get("firstSeenAt") or stamp
    offer["lastListedAt"] = stamp
    offer["lastAttemptedAt"] = stamp
    if offer["price"] is not None:
        baseline = old.get("price")
        offer["priceCheckedAt"] = stamp
        offer["priceAttemptedAt"] = stamp
        if baseline is not None:
            if offer["price"] < baseline:
                offer["oldPrice"] = baseline
            elif offer["price"] == baseline:
                offer["oldPrice"] = old.get("oldPrice")
    else:
        for key in ("price", "oldPrice", "priceCheckedAt", "priceAttemptedAt"):
            if key in old:
                offer[key] = old[key]
        if "priceAttemptedAt" not in offer and "priceCheckedAt" in offer:
            offer["priceAttemptedAt"] = offer["priceCheckedAt"]
    if offer["inStock"] is not None:
        offer["stockCheckedAt"] = stamp
        offer["stockAttemptedAt"] = stamp
    else:
        # A previous omitted listing is not positive stock evidence when it returns.
        for key in ("inStock", "stockCheckedAt", "stockAttemptedAt"):
            if key in old and "notListedSince" not in old:
                offer[key] = old[key]
        if "stockAttemptedAt" not in offer and "stockCheckedAt" in offer:
            offer["stockAttemptedAt"] = offer["stockCheckedAt"]
    price_history(offer, old, now)


def merge_source(current, old, stamp, price_history, now):
    for model, product in current.items():
        previous = old.get(model, {})
        variants = {v["sku"]: v for v in previous.get("variants", []) if isinstance(v, dict) and v.get("sku")}
        for variant in product["variants"]:
            previous_variant = variants.pop(variant["sku"], None)
            prev_offers = previous_variant.get("offers") if isinstance(previous_variant, dict) else None
            old_offer = prev_offers[0] if isinstance(prev_offers, list) and prev_offers and isinstance(prev_offers[0], dict) else {}
            carry_observation(variant["offers"][0], old_offer, stamp, price_history, now)
        existing_labels = {v["label"].casefold() for v in product["variants"]}
        for variant in variants.values():
            # A seller may replace a SKU under the exact same label. The old
            # offer is not an alias for the new SKU, and exposing both would
            # break legacy clients which still address a variant by label.
            prev_offers = variant.get("offers")
            if variant.get("label", "").casefold() not in existing_labels and isinstance(prev_offers, list) and prev_offers:
                mark_not_listed(prev_offers[0], stamp)
                product["variants"].append(variant)
        if not product.get("details") and previous.get("details"):
            product["details"] = previous["details"]
        if not product["images"]:
            product["images"] = previous.get("images", [])
    for model, product in old.items():
        if model in current:
            continue
        for variant in product.get("variants", []):
            prev_offers = variant.get("offers") if isinstance(variant, dict) else None
            if isinstance(prev_offers, list) and prev_offers and isinstance(prev_offers[0], dict):
                mark_not_listed(prev_offers[0], stamp)
        current[model] = product
    return list(current.values())


def mark_not_listed(offer, stamp):
    """Absence in an otherwise valid snapshot is not stock=False or a deletion."""
    offer.setdefault("notListedSince", stamp)
    offer["missingSnapshots"] = offer.get("missingSnapshots", 0) + 1
    if "lastKnownStock" not in offer and offer.get("inStock") is not None:
        offer["lastKnownStock"] = offer["inStock"]
    offer["inStock"] = None


def refresh_seller_feeds(catalog, previous, now, config_path, price_history):
    config_dir, sources = load_config(config_path)  # all configuration checks before mutating
    attempted = now.astimezone(timezone.utc).isoformat()
    publication = [p for p in catalog["products"] if not p.get("sellerFeed")]
    metadata = {}
    for seller in sources:
        sid = seller["id"]
        old = products_for(previous, sid) or products_for(catalog, sid)
        info = deepcopy(previous.get("sellerFeeds", {}).get(sid, {}))
        info["lastAttemptedAt"] = attempted
        try:
            stamp, current = parse_feed(read_source(seller, config_dir), seller, now)
            prev_snap_at = info.get("snapshotAt")
            prev_dt = None
            if isinstance(prev_snap_at, str) and prev_snap_at:
                try:
                    prev_dt = datetime.fromisoformat(prev_snap_at.replace("Z", "+00:00"))
                    if prev_dt.tzinfo is None:
                        prev_dt = prev_dt.replace(tzinfo=timezone.utc)
                except ValueError:
                    prev_dt = None
            if prev_dt is not None and datetime.fromisoformat(stamp) <= prev_dt:
                # Old downloads never reconfirm stock, or increment a missing streak.
                info["status"] = "unchanged" if datetime.fromisoformat(stamp) == prev_dt else "stale"
                publication.extend(old.values())
            else:
                active = sum(len(p["variants"]) for p in current.values())
                previous_count = info.get("offers", 0)
                require(previous_count < 10 or active >= previous_count * 0.75,
                        "assortment drop exceeds 25% of previous accepted snapshot")
                products = merge_source(current, old, stamp, price_history, now)
                publication.extend(products)
                info.update(status="ok", lastSuccessAt=attempted, snapshotAt=stamp, offers=active,
                            missing=sum(len(p["variants"]) for p in products) - active)
        except (OSError, ValueError, HTTPException, RecursionError, KeyError, IndexError, TypeError):
            # Neither a transport error nor a malformed response changes the
            # previously published assortment or exact variant observations.
            info["status"] = "error"
            publication.extend(old.values())
        metadata[sid] = info
    catalog["products"] = publication
    catalog["sellerFeeds"] = metadata
    return metadata
