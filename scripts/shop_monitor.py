"""Refresh offers and product details from known merchant product pages."""

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import sys

_SCRIPTS_DIR = str(Path(__file__).resolve().parent)
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

from merchant_pages import MerchantPages, SkippedPage
import shop_feed
from shop_lib import catalog as _catalog
from shop_lib import extract as _extract
from shop_lib.catalog import (
    apply_observation,
    catalog_offers,
    enrich_brands,
    iso_utc_key,
    keep_details,
    keep_gallery,
    keep_latest,
    read_catalog,
    record_price,
    refresh_seller_feeds,
    snapshot_key,
    write_catalog,
)
from shop_lib.dedupe import (
    compute_min_price,
    dedupe_catalog,
    dedupe_products,
    product_match_key,
    sort_offers,
)
from shop_lib.config import (
    ASPRO_DETAIL_FIELDS,
    ASPRO_PRODUCT_HOSTS,
    ASPRO_PROPERTY_FIELDS,
    BIKELAND_BRAND_IMAGES,
    GALLERY_FIELDS,
    IMAGE_TYPES,
    INTERVAL,
    MAX_OFFERS_PER_STORE,
    MAX_WORKERS,
    MERCHANT_DESCRIPTION_FIELDS,
    MERCHANT_DETAIL_SCOPE,
    MERCHANT_GENERIC_IMAGES,
    MERCHANT_PROPERTY_PAIRS,
    NON_PRODUCT_BASENAME,
    PAGE_LIMIT,
    PREFIX,
    RUB,
    SALES_DESCRIPTION,
    SIZE_CHART,
    SPECIFICATIONS,
    TEXT_FIELDS,
    TIMEOUT,
    VARIANT_SPEC_FIELDS,
    VOID_TAGS,
    is_small_thumbnail_url,
    upgrade_thumbnail_url,
)
from shop_lib.details import (
    description_excerpt,
    read_details,
    read_gallery,
    read_size_chart,
    read_specification_pairs,
)
from shop_lib.extract import canonicalize_brand, fetch, infer_brand, read_product
from shop_lib.merchants import (
    avantis_model,
    bikeland_sizes,
    crossenduro_stock,
    grouped_sizes,
    hobby_part,
    jazz_model,
    merchant_offer,
    merchant_stock,
    moto85_lens,
    motorrika_sizes,
    motostyles_size,
    price_value,
    ride100_model,
    single_card_url,
    stock_value,
    unanimous,
)
from shop_lib.page_parser import (
    ProductPage,
    clean_text,
    exact_url,
    image_path,
    objects,
    parse_page,
    product_url,
    schema_images,
    schema_type,
    unique_photos,
)


def check_offer(url, label, shared=False, *, pages=None):
    return _extract.check_offer(url, label, shared=shared, pages=pages, fetch_fn=fetch)


def refresh(catalog, previous, now, force=False):
    return _catalog.refresh(
        catalog,
        previous,
        now,
        force=force,
        fetch_fn=fetch,
        check_offer_fn=check_offer,
        snapshot_dir=Path(__file__).resolve().parent,
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--previous", required=True, help="published catalog URL or a local test fixture")
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--seller-feeds", type=Path, help="opt-in authorized seller JSON feeds configuration")
    parser.add_argument("--feed-only", action="store_true", help="skip legacy check of known merchant pages")
    args = parser.parse_args()
    if args.feed_only and not args.seller_feeds:
        parser.error("--feed-only requires --seller-feeds")
    catalog = read_catalog(args.source.read_text(encoding="utf-8"))
    if args.previous.startswith("https://"):
        previous = read_catalog(fetch(args.previous)[0])
    else:
        previous = read_catalog(Path(args.previous).read_text(encoding="utf-8"))
    now = datetime.now(timezone.utc)
    if not args.feed_only:
        refresh(catalog, previous, now, args.force)
    if args.seller_feeds:
        refresh_seller_feeds(catalog, previous, now, args.seller_feeds)
    enrich_brands(catalog)
    dedupe_catalog(catalog)
    write_catalog(catalog, args.output)
    print(json.dumps(catalog.get("monitor")))


if __name__ == "__main__":
    main()
