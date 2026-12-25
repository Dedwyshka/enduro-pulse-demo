"""Catalog state, observations, price history, queue scheduling and refresh."""

from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path
import re

from atomic_io import atomic_write_text
from merchant_pages import MerchantPages, SkippedPage
import shop_feed
from shop_lib.config import INTERVAL, MAX_OFFERS_PER_STORE, MAX_WORKERS, PREFIX, upgrade_thumbnail_url
from shop_lib.dedupe import dedupe_catalog
from shop_lib.extract import canonicalize_brand, check_offer, fetch, infer_brand
from shop_lib.page_parser import product_url, unique_photos

_CATALOG_PREFIX_RE = re.compile(r"^window\.ENDURO_SHOP_CATALOG\s*=\s*")


def iso_utc_key(value):
    """Normalize ISO timestamps (including 'Z' vs '+00:00') for safe ordering."""
    if not isinstance(value, str) or not value:
        return ""
    try:
        stamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if stamp.tzinfo is not None:
            return stamp.astimezone(timezone.utc).isoformat(timespec="seconds")
        return stamp.isoformat(timespec="seconds")
    except ValueError:
        return ""


def apply_observation(offer, observation, timestamp, sizes=None, backorder=False, page_error=None, variant_range=None):
    price, stock = observation
    if page_error in (404, 410):
        offer["pageError"] = page_error
    elif price is not None or stock is not None:
        offer.pop("pageError", None)
    offer["lastAttemptedAt"] = timestamp
    offer.pop("availableSizes", None)
    offer.pop("backorder", None)
    offer.pop("variantPriceRange", None)
    if variant_range and price is None and stock is True:
        offer["variantPriceRange"] = variant_range
    if stock is False and backorder:
        offer["backorder"] = True
    if stock is True and sizes:
        offer["availableSizes"] = sizes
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
    match = _CATALOG_PREFIX_RE.match(source)
    if not match or not source.endswith(";"):
        raise ValueError("invalid catalog script")
    return json.loads(source[match.end():-1])


def write_catalog(catalog, output_path, *, json_path=None, write_json=True):
    """Atomically write compact shop-catalog.js and optional companion shop-catalog.json."""
    out = Path(output_path)
    payload = json.dumps(catalog, ensure_ascii=False, separators=(",", ":"))
    atomic_write_text(out, PREFIX + payload + ";\n", encoding="utf-8")
    companion = None
    if write_json:
        target = Path(json_path) if json_path is not None else out.with_suffix(".json")
        if target != out:
            atomic_write_text(target, payload + "\n", encoding="utf-8")
            companion = target
    return out, companion


def enrich_brands(catalog):
    """Canonicalize existing brands and infer missing brands from name/URL/offers."""
    for product in catalog.get("products") or ():
        if not isinstance(product, dict):
            continue
        current = (product.get("brand") or "").strip()
        if current:
            product["brand"] = canonicalize_brand(current)
            continue
        offers = [
            offer
            for variant in product.get("variants") or ()
            if isinstance(variant, dict)
            for offer in variant.get("offers") or ()
            if isinstance(offer, dict)
        ]
        offers.extend(o for o in (product.get("offers") or ()) if isinstance(o, dict))
        inferred = infer_brand(product.get("name") or "", product.get("url") or "", offers)
        if inferred:
            product["brand"] = inferred
    return catalog


def keep_latest(offer, previous):
    for timestamp, fields in (
        ("priceCheckedAt", ("price", "oldPrice")),
        ("stockCheckedAt", ("inStock", "availableSizes", "backorder")),
        ("lastAttemptedAt", ("pageError", "variantPriceRange")),
    ):
        observed = previous.get(timestamp)
        if observed and iso_utc_key(observed) > iso_utc_key(offer.get(timestamp, "")):
            offer[timestamp] = observed
            for field in fields:
                if field in ("availableSizes", "backorder", "pageError", "variantPriceRange") and not previous.get(field):
                    offer.pop(field, None)
                else:
                    offer[field] = previous.get(field)


def keep_gallery(product, additional):
    excluded = {upgrade_thumbnail_url(url) for url in product.get("excludedImages", [])} | set(product.get("excludedImages", []))
    combined = [upgrade_thumbnail_url(url) for url in (product.get("images", []) + additional)]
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
    now_utc = now.replace(tzinfo=timezone.utc) if now.tzinfo is None else now.astimezone(timezone.utc)
    today_iso = now_utc.date().isoformat()
    cutoff = (now_utc - timedelta(days=29)).date().isoformat()
    history = dict(offer.get("history", []))
    if archived:
        history[archived[0]] = archived[1]
    history.update(previous.get("history", []))
    for sample in sorted((previous, offer), key=lambda x: iso_utc_key(x.get("priceCheckedAt") or "")):
        stamp = iso_utc_key(sample.get("priceCheckedAt") or "")
        if len(stamp) >= 10 and sample.get("price") is not None:
            history[stamp[:10]] = sample["price"]
    if history:
        offer["history"] = sorted((d, p) for d, p in history.items() if cutoff <= d <= today_iso)


def refresh(catalog, previous, now, force=False, *, fetch_fn=None, check_offer_fn=None, snapshot_dir=None):
    # Same product, variant, store and URL only. Never infer prices between observations.
    loader = fetch_fn or fetch
    checker = check_offer_fn or check_offer
    now_utc = now.replace(tzinfo=timezone.utc) if now.tzinfo is None else now.astimezone(timezone.utc)
    base_dir = Path(snapshot_dir) if snapshot_dir is not None else Path(__file__).resolve().parents[1]
    snapshot = base_dir / "price-snapshot-20261211.json"
    archive = (json.loads(snapshot.read_text(encoding="utf-8"))
               if snapshot.is_file() and now_utc.date().isoformat() <= "2027-01-09" else {})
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
        try:
            host = product_url(url)[0]
        except ValueError:
            continue
        if not host:
            continue
        labels_by_url[url].add(key[1])
        offers_by_host[host].setdefault((url, key[1]), []).append((key[0], offer))

    due_before = iso_utc_key((now - INTERVAL).isoformat(timespec="seconds"))

    def oldest_attempt(matching_offers):
        return min(iso_utc_key(offer.get("lastAttemptedAt", "")) for _, offer in matching_offers)

    def oldest_confirmed(matching_offers):
        return min(
            min(iso_utc_key(offer.get("priceCheckedAt", "")), iso_utc_key(offer.get("stockCheckedAt", "")))
            for _, offer in matching_offers
        )

    stores_to_check = []
    stores = {}
    for host, urls in offers_by_host.items():
        ordered = sorted(
            urls.items(),
            key=lambda item: (oldest_attempt(item[1]), oldest_confirmed(item[1])),
        )
        due = [(key, offers) for key, offers in ordered if force or oldest_attempt(offers) <= due_before]
        if due:
            batch = dict(due[:MAX_OFFERS_PER_STORE])
            stores_to_check.append(batch)
            # Лимит относится к ключам URL + вариант, отчёт считает предложения.
            stores[host] = dict(due=sum(len(rows) for _, rows in due),
                                queued=sum(len(rows) for _, rows in due[len(batch):]),
                                total=0, requests=0, skipped=0, prices=0, stocks=0, both=0)

    if not stores_to_check:
        for product in catalog["products"]:
            keep_gallery(product, saved_photos.get(product["id"], []))
            keep_details(product, saved_details.get(product["id"]))
        enrich_brands(catalog)
        dedupe_catalog(catalog)
        if saved:
            catalog["monitor"] = saved
        return

    def check_store(urls):
        # Группируем только уже выбранные варианты. Ограничение пакета и очередь сохраняются.
        pages = MerchantPages(loader)
        grouped = defaultdict(list)
        for url, label in urls:
            grouped[url].append(label)
        observed = {}
        for url, labels in grouped.items():
            for label in labels:
                try:
                    observed[url, label] = checker(url, label, shared=len(labels_by_url[url]) > 1, pages=pages)
                except SkippedPage:
                    continue
        return observed, pages.requests, sorted(pages.reasons), sorted(pages.issue_codes)

    timestamp = now.isoformat(timespec="seconds")
    prices = stocks = total = skipped = requests = 0
    issues = {}
    diagnostics = {}
    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
        for urls, result in zip(stores_to_check, pool.map(check_store, stores_to_check)):
            observed, count, reasons, codes = result
            host = product_url(next(iter(urls))[0])[0]
            row = stores[host]
            row["requests"] = count
            requests += count
            if reasons:
                issues[host] = reasons
            if codes or reasons:
                diagnostics[host] = {"codes": codes, "reasons": reasons}
            for key, matching_offers in urls.items():
                if key not in observed:
                    skipped += len(matching_offers)
                    row["skipped"] += len(matching_offers)
                    continue
                price, stock, photos, details, *extra = observed[key]
                for product_id, offer in matching_offers:
                    apply_observation(offer, (price, stock), timestamp, *extra)
                    record_price(offer, offer, now)
                    prices += price is not None
                    stocks += stock is not None
                    total += 1
                    row["total"] += 1
                    row["prices"] += price is not None
                    row["stocks"] += stock is not None
                    row["both"] += price is not None and stock is not None
                    new_photos[product_id].extend(photos)
                    if details:
                        new_details[product_id].append(details)
    for product in catalog["products"]:
        identifier = product["id"]
        gallery = new_photos[identifier] or saved_photos.get(identifier, [])
        keep_gallery(product, gallery)
        keep_details(product, *new_details[identifier], saved_details.get(identifier))
    enrich_brands(catalog)
    dedupe_catalog(catalog)
    catalog["monitor"] = {"checkedAt": timestamp, "total": total, "prices": prices, "stocks": stocks,
                          "skipped": skipped, "requests": requests, "issues": issues,
                          "diagnostics": diagnostics, "stores": stores}
    return catalog["monitor"]


def refresh_seller_feeds(catalog, previous, now, config_path):
    return shop_feed.refresh_seller_feeds(catalog, previous, now, config_path, record_price)
