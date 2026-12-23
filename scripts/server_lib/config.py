"""Конфигурация, константы источников, глоссарий и разделяемые кэши новостного сервера."""

from pathlib import Path
import json
import re
import threading

_PACKAGE_PARENT = Path(__file__).resolve().parents[1]
ROOT = _PACKAGE_PARENT.parent if (_PACKAGE_PARENT.parent / "index.html").is_file() else _PACKAGE_PARENT
ASSETS = (ROOT if (ROOT / "assets").is_dir() else ROOT.parent) / "assets"
_NEWS_GLOSSARY = json.loads((ASSETS / "news-glossary.json").read_text(encoding="utf-8"))
_NEWS_TITLE_OVERRIDES = _NEWS_GLOSSARY.get("titleOverrides", {})
_NEWS_SUMMARY_OVERRIDES = _NEWS_GLOSSARY.get("summaryOverrides", {})
_MOTORCYCLE_CONTEXT = re.compile(_NEWS_GLOSSARY["motorcycleContext"], re.IGNORECASE)
_BICYCLE_CONTEXT = re.compile(_NEWS_GLOSSARY["bicycleContext"], re.IGNORECASE)
_BIKE_WORD = re.compile(_NEWS_GLOSSARY["bikeWord"], re.IGNORECASE)
_RUSSIAN_BICYCLE_WORD = re.compile(_NEWS_GLOSSARY["russianBicycleWord"], re.IGNORECASE)
_BIKE_TRANSLATIONS = _NEWS_GLOSSARY["bikeTranslations"]
_MOTO_TERMS = [
    (re.compile(pattern, re.IGNORECASE), replacement)
    for pattern, replacement in _NEWS_GLOSSARY["replacements"]
]

LIVE_NEWS_FEEDS = (
    ("Enduro21", "https://enduro21.com/en", "new_bikes", "Новые байки"),
    ("ADV Pulse", "https://www.advpulse.com/category/adv-news/feed/", "adv_tour", "Турэндуро"),
    ("Dirt Bike Magazine", "https://dirtbikemagazine.com/feed/", "new_bikes", "Новые байки"),
    ("Enduro.de", "https://www.enduro.de/feed/", "tournaments", "Турниры"),
    ("SuperEnduro", "https://superenduro.org/feed/", "tournaments", "Турниры"),
    ("Dirt Hub", "https://www.dirthub.co.uk/category/enduro/feed/", "tournaments", "Турниры"),
    (
        "Zona Enduro",
        "https://zonaenduro.ro/feed/",
        "tournaments",
        "Турниры",
        r"superenduro|hard\s*enduro|extreme\s*enduro|endurogp|isde|rally|dakar|\benduro\b",
    ),
    (
        "Мотосалон №1",
        "https://news.msn1.ru/rss.xml",
        "ru_scene",
        "РФ-сцена",
        r"эндуро|турэндуро|хард[\s-]?эндуро|суперэндуро|мотокросс|суперкросс|кросс-?кантри|ралли-?рейд|внедорожн\w*\s+мотоцикл|supercross|motocross|\benduro\b|\bдакк?ар(?:а|у|ом|е)?\b",
    ),
    ("Hard-Enduro.ru", "https://hard-enduro.ru/feed/", "ru_scene", "РФ-сцена"),
    ("All-Moto-MX", "https://all-moto-mx.ru/news/", "ru_scene", "РФ-сцена"),
    ("Мотогонки.РУ", "https://motogonki.ru/mx/", "ru_scene", "РФ-сцена"),
    ("RGP MX", "https://admin.rgpmx.ru/items/news", "ru_scene", "РФ-сцена"),
    ("МФР", "https://t.me/s/mfr_ru_official", "ru_scene", "РФ-сцена"),
    ("#vsevenduro", "https://t.me/s/vseenduro", "ru_scene", "РФ-сцена"),
    ("Sukko-Enduro", "https://t.me/s/sukko_enduro", "ru_scene", "РФ-сцена"),
)

RSS_BRIDGE_FEEDS = {
    "https://www.advpulse.com/category/adv-news/feed/",
    "https://www.enduro.de/feed/",
    "https://zonaenduro.ro/feed/",
}

PUBLISHER_POSTS = {
    "Enduro.de": "https://www.enduro.de/wp-json/wp/v2/posts",
    "ADV Pulse": "https://www.advpulse.com/?rest_route=/wp/v2/posts",
    "Dirt Bike Magazine": "https://dirtbikemagazine.com/wp-json/wp/v2/posts",
    "SuperEnduro": "https://superenduro.org/wp-json/wp/v2/posts",
    "Dirt Hub": "https://www.dirthub.co.uk/wp-json/wp/v2/posts?categories=6",
    "Zona Enduro": "https://zonaenduro.ro/wp-json/wp/v2/posts?categories=3007,11,10,5,25",
    "Hard-Enduro.ru": "https://hard-enduro.ru/wp-json/wp/v2/posts",
}

TELEGRAM_NEWS_CHANNELS = {
    "МФР": {"channel": "mfr_ru_official", "min_chars": 180, "limit": 4},
    "#vsevenduro": {"channel": "vseenduro", "min_chars": 200, "limit": 4},
    "Sukko-Enduro": {"channel": "sukko_enduro", "min_chars": 220, "limit": 4},
}

EXPORT_NEWS_LIMIT = 40
EXPORT_MIN_RU_NEWS = 16
LIVE_NEWS_CACHE_TTL_SEC = 600
IMG_CACHE_TTL_SEC = 3600
IMG_CACHE_MAX_ITEMS = 400
MIN_IMAGE_BYTES = 15360
MAX_IMAGE_BYTES = 6 * 1024 * 1024
MIN_IMAGE_WIDTH = 640
MIN_IMAGE_HEIGHT = 360
MIN_IMAGE_ASPECT_RATIO = 0.72
NEWS_CLIENT_UA = "EnduroPulse/1.0"
BROWSER_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)

_FEED_LANGUAGES = {
    "ADV Pulse": "en",
    "Dirt Bike Magazine": "en",
    "Dirt Hub": "en",
    "Enduro21": "en",
    "Enduro.de": "de",
    "SuperEnduro": "en",
    "Zona Enduro": "en",
}

_SKIP_IMG_SUBSTRINGS = (
    "1x1",
    "pixel",
    "gravatar",
    "avatar",
    "doubleclick",
    "feedburner",
    "scorecardresearch",
    "facebook.com/tr",
    "sprite",
    "emoji",
    "favicon",
    ".svg",
    "data:image",
)

_RU_MONTHS = (
    "",
    "янв",
    "фев",
    "мар",
    "апр",
    "май",
    "июн",
    "июл",
    "авг",
    "сен",
    "окт",
    "ноя",
    "дек",
)

_LIVE_NEWS_LOCK = threading.Lock()
_LIVE_NEWS_CACHE = {"ts": 0.0, "items": []}

_TRANSLATE_LOCK = threading.Lock()
_TRANSLATE_CACHE: dict[str, str] = {}
_TRANSLATE_ERRORS: set[str] = set()

_ARTICLE_CACHE_LOCK = threading.Lock()
_ARTICLE_PARAGRAPHS_CACHE: dict[str, list[str]] = {}

_IMG_LOCK = threading.Lock()
_IMG_CACHE: dict[str, tuple[float, str, bytes]] = {}
