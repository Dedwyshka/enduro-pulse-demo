"""Configuration constants and regexes for merchant product parsing."""

from datetime import timedelta
import re
from urllib.parse import parse_qs, urlsplit, urlunsplit


PREFIX = "window.ENDURO_SHOP_CATALOG = "
TIMEOUT = 15
PAGE_LIMIT = 4_000_000
INTERVAL = timedelta(hours=12)
MAX_OFFERS_PER_STORE = 25
MAX_WORKERS = 12
RUB = {"", "RUB", "RUR", "₽"}

TEXT_FIELDS = {
    "bvdshop.ru": {"section-product-avail__item_delivery-is-expected", "section-product-avail__item_in-stock"},
    "lkmoto.ru": {"product-price", "journal-stock"},
    "pitbikeclub.ru": {"item--in-stock", "item--out-of-stock", "no_avail_block", "title"},
    "tempmoto.ru": {"goodsDataMainModificationAvailable"},
    "motostyles.ru": {"store_view"},
    "mxbike.ru": {"mx-buybox", "mx-buybox__status", "mx-status--order", "mx-buybox__unavailable"},
    "crossenduro.ru": {"product-stock-data__row"},
    "motorrika.ru": {"in-stock", "out-of-stock"},
}

ASPRO_PRODUCT_HOSTS = {"crossenduro.ru", "daysen.ru", "rollingmoto.ru"}
ASPRO_DETAIL_FIELDS = {"detail-text-wrap", "js-prop-replace", "js-prop-title", "js-prop-value"}
ASPRO_PROPERTY_FIELDS = {"js-prop-title", "js-prop-value"}

MERCHANT_DESCRIPTION_FIELDS = {
    "avantsb.ru": ("#product-tab-1",),
    "bikeland.ru": ("m-0",),
    "flipup.ru": ("changeShortDescription", "#detailText"),
    "jazzmoto.ru": ("js-detail-description", "js-preview-description"),
    "moto85.ru": ("tab-vue",),
    "moto-hobby.ru": ("card_product_desc",),
    "motorrika.ru": ("description-panel",),
    "motostyles.ru": ("#desc", "detail-text-wrap"),
    "mr-moto.ru": ("description-wrapper",),
    "pitbikeclub.ru": ("product-about__text",),
    "pitbikemarket.ru": ("#tab-2",),
    "ride100mx.ru": ("description_tab_block",),
    "tempmoto.ru": ("htmlDataBlock",),
}

MERCHANT_DETAIL_SCOPE = {
    "bikeland.ru": {"js-tabs-content"},
    "moto85.ru": {"js-prop-replace", *ASPRO_PROPERTY_FIELDS},
    "jazzmoto.ru": {"js-prop-replace", *ASPRO_PROPERTY_FIELDS},
    "motorrika.ru": {"#tab-specification"},
    "moto-hobby.ru": {"tag:h1"},
    "motostyles.ru": {"description-bullet"},
    "ride100mx.ru": {"size_table_list"},
    "tempmoto.ru": {"tag:h1"},
}

MERCHANT_PROPERTY_PAIRS = {
    "pitbikeclub.ru": ("#nav-content-about-1", "list__item", "item__text", "item__count"),
    "pitbikemarket.ru": ("#tab-1", "line", "tag:b", "tag:span"),
}

VARIANT_SPEC_FIELDS = {
    "артикул", "артикул производителя", "бренд", "производитель", "код товара", "цвет", "размер",
    "размер одежды", "размер обуви", "наличие", "доступность", "цена", "снято с производства по артикулу",
    "категория", "группа", "тип товара", "код для озон", "ozon", "вес упаковки", "вес с упаковкой",
    "размер упаковки", "габариты упаковки",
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
# External hosts that return text/html or 403 + CORP:same-origin on <img> (ERR_BLOCKED_BY_ORB).
ORB_BLOCKED_IMAGE_HOSTS = {
    "sevenmx.com",
    "images.cmsnl.com",
}
VOID_TAGS = set("area base br col embed hr img input link meta param source track wbr".split())
SIZE_CHART = re.compile(r"\b(?:siz(?:e|ing)[ _-]+(?:chart|guide)|размерная\s+(?:сетка|таблица)|таблица\s+размеров)\b", re.I)
SPECIFICATIONS = re.compile(r"\b(?:product[ _-]+(?:specifications|characteristics)|характеристики)\b", re.I)
SALES_DESCRIPTION = re.compile(
    r"(?:^(?:купите|купить|хотите\s+купить)\b|^предлагаем\s+приобрести\b|\bможно\s+купить\s+с\s+примеркой\b|"
    r"\bкупить\s+в\s+байк\s+ленд\b|\bв\s+интернет-магазине\b.{0,30}:\s*купить\b)",
    re.I,
)

_BITRIX_RESIZE_CACHE_RE = re.compile(
    r"^(/upload)/resize_cache/(iblock/.+?)/(\d{1,4})_(\d{1,4})(?:_[^/]+)?/([^/]+)$",
    re.I,
)
_THUMB_SUFFIX_RE = re.compile(r"[-_](\d{1,4})x(\d{1,4})(?:_\d+)?(?=\.[^./]+$)", re.I)
_THUMB_DIR_RE = re.compile(r"/(\d{1,4})[x_](\d{1,4})(?:_[^/]+)?(?=/[^/]+$)", re.I)


def upgrade_thumbnail_url(url):
    """Upgrade small Bitrix resize_cache thumbnails (<160px) to full-size /upload/iblock/ URLs."""
    if not isinstance(url, str):
        return url
    raw = url.strip()
    if not raw or "resize_cache" not in raw.lower():
        return raw
    try:
        parsed = urlsplit(raw)
    except ValueError:
        return raw
    match = _BITRIX_RESIZE_CACHE_RE.match(parsed.path)
    if not match:
        return raw
    width, height = int(match.group(3)), int(match.group(4))
    if min(width, height) >= 160:
        return raw
    full_path = f"{match.group(1)}/{match.group(2)}/{match.group(5)}"
    return urlunsplit((parsed.scheme, parsed.netloc, full_path, parsed.query, parsed.fragment))


def is_small_thumbnail_url(url, min_px=150):
    """Return True if URL explicitly encodes thumbnail dimensions smaller than min_px."""
    if not isinstance(url, str) or not url.strip():
        return False
    try:
        parsed = urlsplit(url.strip())
    except ValueError:
        return False
    for pattern in (_THUMB_SUFFIX_RE, _THUMB_DIR_RE):
        match = pattern.search(parsed.path)
        if match:
            w, h = int(match.group(1)), int(match.group(2))
            if (0 < w < min_px) or (0 < h < min_px):
                return True
    if parsed.query:
        query = parse_qs(parsed.query)
        for key in ("w", "width", "h", "height"):
            for raw_val in query.get(key, ()):
                val = raw_val.strip().rstrip("pxPX")
                if val.isdigit() and 0 < int(val) < min_px:
                    return True
    return False
