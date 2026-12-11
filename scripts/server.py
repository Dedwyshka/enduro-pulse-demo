"""Локальный HTTP-сервер для живого прототипа ENDURO.PULSE."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from functools import partial
from html.parser import HTMLParser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, urljoin, urlsplit
import argparse
import base64
import hashlib
import html
import json
import os
import re
import struct
import sys
import threading
import time
import urllib.request
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parent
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
    ("Zona Enduro", "https://zonaenduro.ro/feed/", "tournaments", "Турниры",
     r"superenduro|hard\s*enduro|extreme\s*enduro|endurogp|isde|rally|dakar|\benduro\b"),
    ("Мотосалон №1", "https://news.msn1.ru/rss.xml", "ru_scene", "РФ-сцена",
     r"эндуро|турэндуро|хард[\s-]?эндуро|суперэндуро|мотокросс|суперкросс|кросс-?кантри|ралли-?рейд|внедорожн\w*\s+мотоцикл|supercross|motocross|\benduro\b|\bдакк?ар(?:а|у|ом|е)?\b"),
    ("Hard-Enduro.ru", "https://hard-enduro.ru/feed/", "ru_scene", "РФ-сцена"),
    ("All-Moto-MX", "https://all-moto-mx.ru/news/", "ru_scene", "РФ-сцена"),
    ("Мотогонки.РУ", "https://motogonki.ru/mx/", "ru_scene", "РФ-сцена"),
    ("RGP MX", "https://admin.rgpmx.ru/items/news", "ru_scene", "РФ-сцена"),
    ("МФР", "https://t.me/s/mfr_ru_official", "ru_scene", "РФ-сцена"),
    ("#vsevenduro", "https://t.me/s/vseenduro", "ru_scene", "РФ-сцена"),
    ("Sukko-Enduro", "https://t.me/s/sukko_enduro", "ru_scene", "РФ-сцена"),
)
RSS_BRIDGE_FEEDS = {"https://www.advpulse.com/category/adv-news/feed/", "https://www.enduro.de/feed/"}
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

_LIVE_NEWS_LOCK = threading.Lock()
_LIVE_NEWS_CACHE = {"ts": 0.0, "items": []}

_TRANSLATE_LOCK = threading.Lock()
_TRANSLATE_CACHE: dict[str, str] = {}
_TRANSLATE_ERRORS: set[str] = set()

_IMG_LOCK = threading.Lock()
_IMG_CACHE: dict[str, tuple[float, str, bytes]] = {}

_TAG_RE = re.compile(r"<[^>]+>")
_VC_SHORTCODE_RE = re.compile(r"\[/?vc_[^\]]*\]", re.I)
_WS_RE = re.compile(r"\s+")
_CYRILLIC_RE = re.compile(r"[А-Яа-яЁё]")
_IMG_TAG_RE = re.compile(r"<img\b[^>]*>", re.I)
_ATTR_RE = re.compile(r'([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|\'([^\']*)\')')
_META_TAG_RE = re.compile(r"<meta\b[^>]*>", re.I)
_WP_RESIZE_SUFFIX_RE = re.compile(r"-\d{2,4}x\d{2,4}(?=\.(?:jpe?g|png|webp|gif)$)", re.I)
_ENDURO21_GLIDE_PATH_RE = re.compile(r"^/(?:en/)?img/asset/([A-Za-z0-9_-]+)/", re.I)
_RU_ROAD_EXCLUDE_RE = re.compile(r"\b(?:motogp|wsbk|worldsbk|sbk|moto2|moto3|шкмг)\b|шоссейно-кольцев", re.I)
_PROMO_URL_RE = re.compile(
    r"/enduro-de-|streckenfinder|merchandise-kollektion|"
    r"enduro-tour-[a-z0-9-]+-powerride|"
    r"gift-ideas|holiday-gift|dirt-bike-gifts|black-friday|cyber-monday|sweepstakes",
    re.I,
)
_PROMO_TEXT_RE = re.compile(
    r"\b(?:enduro\.de\s+merchandise|verzeichnis\s+von\s+enduro\.de|angebote\s+auf\s+enduro\.de|"
    r"offroad-wochenendplaner\s+auf\s+enduro\.de|neu\s+im\s+streckenfinder|im\s+enduro-streckenfinder|"
    r"enduro-reisen\s+finden|enduro-training\s+finden|enduro-modellübersicht\s*[–—-]\s*wie\s+man|"
    r"enduro-zeitenrechner)\b|"
    r"в\s+каталоге\s+enduro\.de|предложения\s+на\s+enduro\.de|мерч\w*\s+enduro\.de|"
    r"поиск\s+эндуро-путешествий|найдите\s+обучение\s+эндуро|"
    r"обзор\s+моделей\s+эндуро\s*[–—-]\s*как\s+найти|"
    r"(?:geführte\s+touren|туры\s+с\s+гидом).{0,120}(?:leihmotorrad|mietenduro|аренда\s+(?:эндуро|мотоцикл)|прокат\w*\s+мотоцикл|nächte|ночей)|"
    r"enduro-tour\s+in\s+brasilien\s+mit\s+powerride|эндуро-тур\s+по\s+бразилии\s+с\s+powerride|"
    r"\b(?:holiday\s+gift\s+guide|gift\s+ideas\s+for|gifts\s+(?:for\s+the\s+\d{4}\s+holiday|riders\s+will)|"
    r"black\s+friday\s+sale|cyber\s+monday\s+sale|\d+%\s+off\s+in-stock|sweepstakes|left\s+to\s+win)\b|"
    r"идеи\s+подарков|подарки\s+для\s+райдер|чёрн\w+\s+пятниц",
    re.I | re.S,
)
_ALL_MOTO_CARD_RE = re.compile(r'<article\b[^>]*class="[^"]*news-card[^"]*"[^>]*>([\s\S]*?)</article>', re.I)
_MOTOGONKI_CARD_RE = re.compile(
    r'<a\s+href="(/(?:mx|offroad)/(\d{2})-(\d{2})-(\d{4})_[^"]+\.html)"[^>]*title="([^"]*)"[^>]*>'
    r"[\s\S]{0,600}?background-image:url\('([^']+)'\)"
    r'[\s\S]{0,1200}?<p\s+class="titlenewstext23">([\s\S]*?)</p>',
    re.I,
)
_TG_AD_RE = re.compile(
    r"#реклама|\berid\b|рекламн\w*\s+(?:информац|интеграц|пост|блок|слот)|под\s+вашу\s+реклам|"
    r"по\s+вопросам\s+реклам|свободное\s+место[^.\n]{0,45}реклам|\bпромокод\b|\bрозыгрыш\b|"
    r"\bпродам\b|\bfor\s+sale\b|\bскидк[аиу]\b|автограф-сесси|анонимных\s+вопросов|восстановил\s+свою\s+работу|"
    r"приложени[еяи]\s+(?:enduro[\s.]?family|еnduro[\s.]?family)|"
    r"тур\s+(?:с\s+)?ерино\s+родео|запись\s+по\s+телефону|"
    r"выпуск[а]?\s+рилсов|как\s+оно\s+было\s+на\s+самом\s+деле",
    re.I,
)
_TG_FLUFF_RE = re.compile(
    r"поздравля(?:ет|ем)\s+(?:всех\s+)?с\s+дн[её]м|с\s+дн[её]м\s+(?:рождения|народного\s+единства|тренера)|мама\s*[—–-]\s*это",
    re.I,
)
_TG_OFFTOPIC_RE = re.compile(r"шоссейно-кольцев|мотоджимхан|спидве[йя]|мотобол|\bmotogp\b|скутер", re.I)
_TG_OFFROAD_GUARD_RE = re.compile(r"эндуро|мотокросс|суперкросс|кантри-?кросс|ралли-?рейд|enduro|motocross", re.I)
_TG_CTA_LINE_RE = re.compile(
    r"подписаться|подписывайтесь|наш\s+чат|ставьте\s+реакц|ссылка\s+в\s+коммент|перейти\s+в\s+чат",
    re.I,
)
_EMOJI_RE = re.compile(r"[\U00010000-\U0010ffff\u2600-\u27bf\ufe0e\ufe0f\u200d]+")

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


def _clean_html_text(raw: str | None) -> str:
    if not raw:
        return ""
    text = html.unescape(_TAG_RE.sub(" ", raw))
    text = _VC_SHORTCODE_RE.sub(" ", text)
    return _WS_RE.sub(" ", text).strip()


def _is_promo_or_ad(url: str = "", title: str = "", text: str = "") -> bool:
    if url and _PROMO_URL_RE.search(url):
        return True
    combined = f"{title or ''} {text or ''}".strip()
    if not combined:
        return False
    if _PROMO_TEXT_RE.search(combined):
        return True
    if url and "t.me/" in url.lower() and _TG_AD_RE.search(combined):
        return True
    return False


def _is_item_promo_or_ad(item: dict) -> bool:
    urls = [
        src.get("url") or ""
        for src in (item.get("sources") or [])
        if isinstance(src, dict)
    ]
    title = item.get("title") or ""
    parts: list[str] = []
    for field in ("summary", "fullText"):
        val = item.get(field)
        if isinstance(val, list):
            parts.extend(str(part) for part in val if part)
        elif isinstance(val, str):
            parts.append(val)
    text = " ".join(parts)
    if urls:
        return any(_is_promo_or_ad(url, title, text) for url in urls)
    return _is_promo_or_ad("", title, text)


def _parse_pub_date(raw: str | None) -> tuple[str, str]:
    dt = None
    if raw:
        cleaned = raw.strip()
        try:
            dt = parsedate_to_datetime(cleaned)
        except Exception:
            try:
                iso_val = cleaned[:-1] + "+00:00" if cleaned.endswith("Z") else cleaned
                dt = datetime.fromisoformat(iso_val)
            except Exception:
                dt = None
    if dt is None:
        dt = datetime.now(timezone.utc)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    dt_utc = dt.astimezone(timezone.utc)
    published_iso = dt_utc.strftime("%Y-%m-%dT%H:%M:%SZ")
    published_ru = f"{dt_utc.day:02d} {_RU_MONTHS[dt_utc.month]} {dt_utc.year}"
    return published_iso, published_ru


def translate_to_ru(text: str, source_language: str | None = None) -> str:
    cleaned = _WS_RE.sub(" ", (text or "").strip())
    if not cleaned:
        return ""
    if _CYRILLIC_RE.search(cleaned):
        return cleaned

    key = hashlib.sha256(f"{source_language}:{cleaned}".encode("utf-8")).hexdigest()
    with _TRANSLATE_LOCK:
        cached = _TRANSLATE_CACHE.get(key)
        if cached is not None:
            return cached

    url = (
        "https://translate.googleapis.com/translate_a/single"
        "?client=gtx&sl=auto&tl=ru&dt=t&q="
        + quote(cleaned[:1400], safe="")
    )
    req = urllib.request.Request(url, headers={"User-Agent": BROWSER_UA})
    try:
        with urllib.request.urlopen(req, timeout=4) as resp:
            payload = json.loads(resp.read().decode("utf-8", errors="replace"))
        parts = []
        if isinstance(payload, list) and payload and isinstance(payload[0], list):
            for seg in payload[0]:
                if isinstance(seg, list) and seg and isinstance(seg[0], str):
                    parts.append(seg[0])
        translated = _WS_RE.sub(" ", "".join(parts)).strip()
        if translated:
            with _TRANSLATE_LOCK:
                _TRANSLATE_CACHE[key] = translated
            return translated
    except Exception as error:
        description = str(error)
        with _TRANSLATE_LOCK:
            if description not in _TRANSLATE_ERRORS:
                _TRANSLATE_ERRORS.add(description)
                print(f"Перевод недоступен: {description}", file=sys.stderr, flush=True)
    if source_language:
        short = cleaned.encode("utf-8")[:475].decode("utf-8", errors="ignore")
        endpoint = "https://api.mymemory.translated.net/get?langpair=" + quote(source_language + "|ru", safe="")
        endpoint += "&q=" + quote(short, safe="")
        try:
            request = urllib.request.Request(endpoint, headers={"User-Agent": BROWSER_UA})
            with urllib.request.urlopen(request, timeout=5) as response:
                payload = json.load(response)
            translated = html.unescape((payload.get("responseData") or {}).get("translatedText") or "").strip()
            if str(payload.get("responseStatus")) == "200" and _CYRILLIC_RE.search(translated):
                with _TRANSLATE_LOCK:
                    _TRANSLATE_CACHE[key] = translated
                return translated
        except (OSError, ValueError):
            pass
    return cleaned


def _is_motorcycle_news(context: str) -> bool:
    return bool(_MOTORCYCLE_CONTEXT.search(context) and not _BICYCLE_CONTEXT.search(context))


def _match_news_word_case(word: str, replacement: str) -> str:
    if word.isupper():
        return replacement.upper()
    if word[0].isupper():
        return replacement[0].upper() + replacement[1:]
    return replacement


def _prepare_moto_translation(text: str, context: str, language: str | None = None) -> str:
    if not _is_motorcycle_news(f"{context} {text}"):
        return text
    for pattern, replacement in _MOTO_TERMS:
        text = pattern.sub(replacement, text)
    nouns = _BIKE_TRANSLATIONS.get(language, _BIKE_TRANSLATIONS["en"])
    return _BIKE_WORD.sub(
        lambda match: _match_news_word_case(match[0], nouns[bool(match[1])]), text,
    )


def _translate_moto_news(text: str, context: str, language: str | None = None) -> str:
    translated = translate_to_ru(_prepare_moto_translation(text, context, language), language)
    if not _BIKE_WORD.search(text) or not _is_motorcycle_news(f"{context} {text}"):
        return translated

    def replace_word(match: re.Match[str]) -> str:
        replacement = "мотоциклет" + match[1].lower() if match[1] else "мотоцикл" + (match[2] or "").lower()
        return _match_news_word_case(match[0], replacement)

    return _RUSSIAN_BICYCLE_WORD.sub(replace_word, translated)


def _feed_slug(feed_name: str, feed_url: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "", feed_name.lower())
    if slug:
        return slug
    host = re.sub(r"[^a-z0-9]+", "", (urlsplit(feed_url).hostname or "rss").lower())
    return host or "rss"


def _normalize_image_url(candidate: str | None, base_url: str = "") -> str | None:
    if not candidate:
        return None
    url = html.unescape(candidate).strip()
    if not url:
        return None
    if url.startswith("//"):
        url = "https:" + url
    elif base_url and not url.startswith(("http://", "https://")):
        url = urljoin(base_url, url)

    parsed = urlsplit(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return None
    host = (parsed.hostname or "").lower()
    if host in ("localhost", "127.0.0.1", "0.0.0.0", "::1"):
        return None
    if any(ord(ch) > 127 or ch.isspace() for ch in parsed.path):
        url = parsed._replace(path=quote(parsed.path, safe="/:@!$&'()*+,;=-._~%")).geturl()
    low = url.lower()
    if any(bad in low for bad in _SKIP_IMG_SUBSTRINGS):
        return None
    return url


def _is_valid_img_size_attrs(attrs: dict[str, str]) -> bool:
    for dim in ("width", "height"):
        val = (attrs.get(dim) or "").strip().lower().rstrip("px")
        if val.isdigit() and int(val) <= 32:
            return False
    return True


def _extract_img_from_html(markup: str, base_url: str) -> str | None:
    for match in _IMG_TAG_RE.finditer(markup or ""):
        attrs = {
            k.lower(): (v1 if v1 is not None else v2)
            for k, v1, v2 in _ATTR_RE.findall(match.group(0))
        }
        if not _is_valid_img_size_attrs(attrs):
            continue
        for key in ("src", "data-src", "data-lazy-src", "data-original"):
            norm = _normalize_image_url(attrs.get(key), base_url)
            if norm:
                return norm
    return None


def _fetch_og_image(article_url: str) -> str | None:
    norm_article = _normalize_image_url(article_url)
    if not norm_article:
        return None
    req = urllib.request.Request(
        norm_article,
        headers={
            "User-Agent": BROWSER_UA,
            "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=3) as resp:
            head_html = resp.read(163840).decode("utf-8", errors="ignore")
    except Exception:
        return None

    fallback_twitter = None
    for match in _META_TAG_RE.finditer(head_html):
        attrs = {
            k.lower(): (v1 if v1 is not None else v2)
            for k, v1, v2 in _ATTR_RE.findall(match.group(0))
        }
        prop = (attrs.get("property") or attrs.get("name") or "").lower().strip()
        content = attrs.get("content")
        if prop in ("og:image", "og:image:secure_url"):
            norm = _normalize_image_url(content, norm_article)
            if norm:
                return norm
        elif prop in ("twitter:image", "twitter:image:src") and not fallback_twitter:
            fallback_twitter = _normalize_image_url(content, norm_article)
    return fallback_twitter


def _upgrade_wp_image_url(url: str) -> str | None:
    parsed = urlsplit(url)
    if not _WP_RESIZE_SUFFIX_RE.search(parsed.path):
        return None
    upgraded_path = _WP_RESIZE_SUFFIX_RE.sub("", parsed.path)
    return _normalize_image_url(parsed._replace(path=upgraded_path).geturl())


def _upgrade_enduro21_image_url(url: str) -> str | None:
    parsed = urlsplit(url)
    host = (parsed.hostname or "").lower()
    if not (host == "enduro21.com" or host.endswith(".enduro21.com")):
        return None
    match = _ENDURO21_GLIDE_PATH_RE.match(parsed.path)
    if not match:
        return None
    token = match.group(1)
    padded = token + "=" * (-len(token) % 4)
    try:
        decoded = base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8")
    except (ValueError, UnicodeDecodeError):
        return None
    rel_path = decoded.lstrip("/")
    if rel_path.startswith("s3_public/"):
        rel_path = rel_path[len("s3_public/"):]
    if not rel_path or ".." in rel_path.split("/"):
        return None
    if not re.search(r"\.(?:jpe?g|png|webp|gif)$", rel_path, re.I):
        return None
    return _normalize_image_url("https://d2bwdw1gayom4d.cloudfront.net/" + rel_path)


def _expand_image_candidates(raw_urls: list[str | None], base_url: str = "") -> list[str]:
    candidates: list[str] = []
    seen: set[str] = set()

    def _add(url: str | None) -> None:
        if url and url not in seen:
            seen.add(url)
            candidates.append(url)

    for raw_url in raw_urls:
        norm = _normalize_image_url(raw_url, base_url)
        if not norm:
            continue
        _add(_upgrade_enduro21_image_url(norm))
        _add(_upgrade_wp_image_url(norm))
        _add(norm)
    return candidates


def _extract_image_candidates(item: ET.Element, description_raw: str, link: str) -> list[str]:
    raw_urls: list[str | None] = []

    # a) <media:content> / <media:thumbnail> (any namespace, incl. mrss)
    for elem in item.iter():
        tag = elem.tag.lower()
        if tag.endswith("}content") or tag == "content" or tag.endswith("}thumbnail") or tag == "thumbnail":
            medium = (elem.attrib.get("medium") or "").lower()
            mime = (elem.attrib.get("type") or "").lower()
            if (not medium or medium == "image") and (not mime or mime.startswith("image/")):
                raw_urls.append(elem.attrib.get("url"))

    # b) <enclosure url="..." type="image/...">
    for elem in item.iter():
        tag = elem.tag.lower()
        if tag.endswith("}enclosure") or tag == "enclosure":
            mime = (elem.attrib.get("type") or "").lower()
            if not mime or mime.startswith("image/"):
                raw_urls.append(elem.attrib.get("url"))

    # c) first valid <img src="..."> in content:encoded or description
    raw_urls.append(_extract_img_from_html(description_raw, link))
    return _expand_image_candidates(raw_urls, link)


def _sniff_image_mime(data: bytes) -> str | None:
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        return "image/webp"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    return None


def _get_image_dimensions(data: bytes) -> tuple[int, int] | None:
    if not data or len(data) < 10:
        return None
    if data.startswith(b"\x89PNG\r\n\x1a\n") and len(data) >= 24 and data[12:16] == b"IHDR":
        w, h = struct.unpack(">II", data[16:24])
        return (w, h) if w > 0 and h > 0 else None
    if data.startswith((b"GIF87a", b"GIF89a")):
        w, h = struct.unpack("<HH", data[6:10])
        return (w, h) if w > 0 and h > 0 else None
    if data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        pos = 12
        n = len(data)
        while pos + 8 <= n:
            chunk = data[pos:pos + 4]
            size = struct.unpack("<I", data[pos + 4:pos + 8])[0]
            payload_start = pos + 8
            if chunk == b"VP8X" and payload_start + 10 <= n:
                w = 1 + int.from_bytes(data[payload_start + 4:payload_start + 7], "little")
                h = 1 + int.from_bytes(data[payload_start + 7:payload_start + 10], "little")
                return (w, h) if w > 0 and h > 0 else None
            if chunk == b"VP8L" and payload_start + 5 <= n and data[payload_start] == 0x2F:
                bits = struct.unpack("<I", data[payload_start + 1:payload_start + 5])[0]
                w = (bits & 0x3FFF) + 1
                h = ((bits >> 14) & 0x3FFF) + 1
                return (w, h) if w > 0 and h > 0 else None
            if chunk == b"VP8 " and payload_start + 10 <= n and data[payload_start + 3:payload_start + 6] == b"\x9d\x01\x2a":
                w, h = struct.unpack("<HH", data[payload_start + 6:payload_start + 10])
                w &= 0x3FFF
                h &= 0x3FFF
                return (w, h) if w > 0 and h > 0 else None
            pos = payload_start + size + (size & 1)
        return None
    if data.startswith(b"\xff\xd8"):
        pos = 2
        n = len(data)
        while pos < n:
            while pos < n and data[pos] == 0xFF:
                pos += 1
            if pos >= n:
                break
            marker = data[pos]
            pos += 1
            if marker in (0xD8, 0x01) or 0xD0 <= marker <= 0xD7:
                continue
            if marker in (0xD9, 0xDA):
                break
            if pos + 2 > n:
                break
            seg_len = struct.unpack(">H", data[pos:pos + 2])[0]
            if seg_len < 2 or pos + seg_len > n:
                break
            if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
                if seg_len >= 7:
                    h, w = struct.unpack(">HH", data[pos + 3:pos + 7])
                    return (w, h) if w > 0 and h > 0 else None
                return None
            pos += seg_len
        return None
    return None


def _is_acceptable_image(data: bytes) -> bool:
    if not data or len(data) < MIN_IMAGE_BYTES or len(data) > MAX_IMAGE_BYTES:
        return False
    if not _sniff_image_mime(data):
        return False
    dims = _get_image_dimensions(data)
    if not dims:
        return False
    w, h = dims
    if w < MIN_IMAGE_WIDTH or h < MIN_IMAGE_HEIGHT:
        return False
    if (w / h) < MIN_IMAGE_ASPECT_RATIO:
        return False
    return True


def fetch_proxied_image(raw_url: str) -> tuple[str, bytes] | None:
    norm = _normalize_image_url(raw_url)
    if not norm:
        return None

    now = time.monotonic()
    with _IMG_LOCK:
        cached = _IMG_CACHE.get(norm)
        if cached and (now - cached[0]) < IMG_CACHE_TTL_SEC:
            return cached[1], cached[2]

    req = urllib.request.Request(
        norm,
        headers={
            "User-Agent": BROWSER_UA,
            "Accept": "image/webp,image/jpeg,image/png,image/*,*/*;q=0.8",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=4) as resp:
            ctype = (resp.headers.get("Content-Type") or "").split(";", 1)[0].strip().lower()
            data = resp.read(MAX_IMAGE_BYTES + 1)
    except Exception:
        return None

    if not _is_acceptable_image(data):
        return None
    sniffed = _sniff_image_mime(data)
    if not sniffed or ctype == "image/svg+xml":
        return None
    if not ctype.startswith("image/"):
        ctype = sniffed

    with _IMG_LOCK:
        if len(_IMG_CACHE) >= IMG_CACHE_MAX_ITEMS:
            oldest_key = min(_IMG_CACHE, key=lambda k: _IMG_CACHE[k][0])
            _IMG_CACHE.pop(oldest_key, None)
        _IMG_CACHE[norm] = (time.monotonic(), ctype, data)
    return ctype, data


def _resolve_verified_image_url(candidates: list[str], article_link: str) -> str | None:
    expanded = _expand_image_candidates(candidates, article_link)
    for url in expanded:
        if fetch_proxied_image(url) is not None:
            return url
    og_url = _fetch_og_image(article_link)
    if og_url:
        for url in _expand_image_candidates([og_url], article_link):
            if url not in expanded and fetch_proxied_image(url) is not None:
                return url
    return None


def _parse_rss_raw_entries(
    feed_name: str,
    feed_url: str,
    category: str,
    category_label: str,
    topic: str | None = None,
    limit: int = 8,
) -> list[dict]:
    req = urllib.request.Request(
        feed_url,
        headers={"User-Agent": BROWSER_UA},
    )
    with urllib.request.urlopen(req, timeout=4) as resp:
        raw_bytes = resp.read()
    root = ET.fromstring(raw_bytes)

    nodes = root.findall(".//item")
    is_atom = False
    if not nodes:
        nodes = root.findall(".//{http://www.w3.org/2005/Atom}entry")
        is_atom = True

    slug = _feed_slug(feed_name, feed_url)
    raw_entries = []
    for node in nodes[:50 if topic else max(limit * 3, 20)]:
        if is_atom:
            ns = "{http://www.w3.org/2005/Atom}"
            title = _clean_html_text(node.findtext(f"{ns}title"))
            link_el = node.find(f"{ns}link")
            link = link_el.attrib.get("href", feed_url) if link_el is not None else feed_url
            pub_raw = node.findtext(f"{ns}updated") or node.findtext(f"{ns}published")
            desc_raw = node.findtext(f"{ns}content") or node.findtext(f"{ns}summary") or ""
        else:
            title = _clean_html_text(node.findtext("title"))
            link = (_clean_html_text(node.findtext("link")) or feed_url).strip()
            pub_raw = node.findtext("pubDate")
            content_encoded = node.findtext("{http://purl.org/rss/1.0/modules/content/}encoded") or ""
            description = node.findtext("description") or ""
            desc_raw = content_encoded or description
            img_markup = f"{content_encoded}\n{description}"
        if is_atom:
            img_markup = desc_raw

        description = _clean_html_text(desc_raw)
        if not title or re.fullmatch(r"\d{1,2}\s+[а-яё]+\s+\d{4}", title, re.IGNORECASE):
            continue
        if _is_promo_or_ad(link, title, description):
            continue
        if topic and not re.search(topic, f"{title} {description}", re.IGNORECASE):
            continue

        stable_key = link if link != feed_url else title
        article_key = hashlib.sha256(stable_key.encode("utf-8")).hexdigest()[:20]
        raw_entries.append(
            {
                "id": f"live_{slug}_{article_key}",
                "feed_name": feed_name,
                "category": category,
                "category_label": category_label,
                "title_raw": title,
                "link": link,
                "pub_raw": pub_raw,
                "desc_text": description,
                "img_candidates": _extract_image_candidates(node, img_markup, link),
            }
        )
        if len(raw_entries) >= limit:
            break
    return raw_entries


def _parse_rss_bridge(feed_name: str, feed_url: str, category: str, category_label: str) -> list[dict]:
    endpoint = "https://api.rss2json.com/v1/api.json?rss_url=" + quote(feed_url, safe="")
    with urllib.request.urlopen(endpoint, timeout=6) as response:
        payload = json.load(response)
    if payload.get("status") != "ok" or not isinstance(payload.get("items"), list):
        raise ValueError("RSS недоступен через JSON")

    slug = re.sub(r"[^a-z0-9]+", "", feed_name.lower())
    items = []
    for entry in payload["items"][:12]:
        title = _clean_html_text(entry.get("title"))
        link = entry.get("link") or ""
        desc_text = _clean_html_text(entry.get("description"))
        if not title or urlsplit(link).scheme != "https" or not entry.get("pubDate"):
            continue
        if _is_promo_or_ad(link, title, desc_text):
            continue
        enclosure = entry.get("enclosure")
        images = [entry.get("thumbnail"), enclosure.get("link") if isinstance(enclosure, dict) else None]
        article_key = hashlib.sha256(link.encode("utf-8")).hexdigest()[:20]
        items.append({
            "id": f"live_{slug}_{article_key}",
            "feed_name": feed_name,
            "category": category,
            "category_label": category_label,
            "title_raw": title,
            "link": link,
            "pub_raw": entry["pubDate"],
            "desc_text": desc_text,
            "img_candidates": _expand_image_candidates(images, link),
        })
        if len(items) >= 8:
            break
    return items


def _parse_publisher_posts(
    feed_name: str,
    feed_url: str,
    category: str,
    category_label: str,
    *_extra,
) -> list[dict]:
    endpoint = PUBLISHER_POSTS[feed_name]
    query = (
        "per_page=12&_embed=wp:featuredmedia"
        "&_fields=date_gmt,link,title,excerpt,yoast_head_json.og_image,jetpack_featured_media_url,_embedded,_links"
    )
    endpoint += ("&" if "?" in endpoint else "?") + query
    agent = NEWS_CLIENT_UA if feed_name == "Dirt Bike Magazine" else BROWSER_UA
    with urllib.request.urlopen(urllib.request.Request(endpoint, headers={"User-Agent": agent, "Accept": "application/json"}), timeout=8) as response:
        posts = json.load(response)
    if not isinstance(posts, list):
        raise ValueError("Некорректный ответ API издателя.")
    slug = re.sub(r"[^a-z0-9]+", "", feed_name.lower())
    items = []
    for post in posts:
        link = post.get("link") or ""
        title = _clean_html_text((post.get("title") or {}).get("rendered"))
        published = post.get("date_gmt")
        desc_text = _clean_html_text((post.get("excerpt") or {}).get("rendered"))
        if not title or not published or urlsplit(link).netloc != urlsplit(feed_url).netloc:
            continue
        if _is_promo_or_ad(link, title, desc_text):
            continue
        meta = (post.get("yoast_head_json") or {}).get("og_image") or []
        meta_url = meta[0].get("url") if meta and isinstance(meta[0], dict) else None
        embedded_media = (post.get("_embedded") or {}).get("wp:featuredmedia") or []
        embedded_url = (
            embedded_media[0].get("source_url")
            if embedded_media and isinstance(embedded_media[0], dict)
            else None
        )
        img_candidates = _expand_image_candidates(
            [embedded_url, meta_url, post.get("jetpack_featured_media_url")],
            link,
        )
        key = hashlib.sha256(link.encode("utf-8")).hexdigest()[:20]
        items.append({
            "id": f"live_{slug}_{key}",
            "feed_name": feed_name,
            "category": category,
            "category_label": category_label,
            "title_raw": title,
            "link": link,
            "pub_raw": published,
            "desc_text": desc_text,
            "img_candidates": img_candidates,
        })
    if not items:
        raise ValueError("API издателя вернул пустую ленту.")
    return items


class _Enduro21Index(HTMLParser):
    NEWS_SECTIONS = {"Latest News & Results", "Industry News"}

    def __init__(self):
        super().__init__()
        self.sections = 0
        self.news_section = 0
        self.heading = None
        self.text = []
        self.card = None
        self.card_tag = ""
        self.card_depth = 0
        self.href = ""
        self.cards = []

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        if tag == "section":
            self.sections += 1
        if tag in {"h2", "h3", "h4"} and self.sections:
            self.heading, self.text = tag, []
        if self.card is not None:
            if tag == self.card_tag:
                self.card_depth += 1
            if tag == "a" and self.card_tag == "div":
                self.href = attrs.get("href") or ""
            elif tag == "time":
                self.card["published"] = attrs.get("datetime") or ""
            elif tag == "img" and not self.card.get("photo"):
                self.card["photo"] = attrs.get("src")
        elif tag in {"div", "a"} and self.news_section and "group" in (attrs.get("class") or "").split():
            self.card, self.card_tag, self.card_depth = {}, tag, 1
            self.href = (attrs.get("href") or "") if tag == "a" else ""

    def handle_data(self, data):
        if self.heading:
            self.text.append(data)

    def handle_endtag(self, tag):
        if tag == self.heading:
            heading = _WS_RE.sub(" ", "".join(self.text)).strip()
            if self.card is not None and tag in {"h3", "h4"}:
                self.card.update(title=heading, url=self.href)
            elif self.card is None and heading in self.NEWS_SECTIONS:
                self.news_section = self.sections
            self.heading = None
        if tag == self.card_tag and self.card is not None:
            self.card_depth -= 1
            if not self.card_depth:
                self.cards.append(self.card)
                self.card = None
        if tag == "section":
            if self.news_section == self.sections:
                self.news_section = 0
            self.sections = max(self.sections - 1, 0)


def _parse_enduro21_index(markup: str, url: str, feed_name: str, category: str, category_label: str) -> list[dict]:
    page = _Enduro21Index()
    page.feed(markup)
    items = {}
    for card in page.cards:
        title, path, published = (card.get(field) for field in ("title", "url", "published"))
        if not title or not path or not published:
            continue
        parsed = urlsplit(urljoin(url, path))
        if (
            parsed.scheme != "https"
            or parsed.netloc != urlsplit(url).netloc
            or not re.fullmatch(r"/en/(?:news|bikes|features|racing|gear|videos)/[^/]+/?", parsed.path)
        ):
            continue
        try:
            date = datetime.fromisoformat(published)
        except ValueError:
            continue
        if date.tzinfo is None:
            continue
        link = parsed._replace(query="", fragment="").geturl()
        if _is_promo_or_ad(link, title):
            continue
        img_candidates = _expand_image_candidates([card.get("photo")], link)
        key = hashlib.sha256(link.encode("utf-8")).hexdigest()[:20]
        items.setdefault(link, {
            "id": f"live_enduro21_{key}",
            "feed_name": feed_name,
            "category": category,
            "category_label": category_label,
            "title_raw": title,
            "link": link,
            "pub_raw": date.astimezone(timezone.utc).isoformat(),
            "desc_text": "",
            "img_candidates": img_candidates,
        })
    if not items:
        raise ValueError("Новостные разделы Enduro21 пусты или изменили разметку.")
    return sorted(items.values(), key=lambda item: item["pub_raw"], reverse=True)[:12]


def _load_enduro21(feed_name: str, feed_url: str, category: str, category_label: str) -> list[dict]:
    req = urllib.request.Request(feed_url, headers={"User-Agent": NEWS_CLIENT_UA})
    with urllib.request.urlopen(req, timeout=8) as response:
        markup = response.read(2_000_000).decode("utf-8", errors="replace")
    return _parse_enduro21_index(markup, feed_url, feed_name, category, category_label)


def _parse_all_moto_mx_index(
    markup: str,
    url: str,
    feed_name: str,
    category: str,
    category_label: str,
    limit: int = 8,
) -> list[dict]:
    slug = _feed_slug(feed_name, url)
    items: list[dict] = []
    seen_links: set[str] = set()
    for match in _ALL_MOTO_CARD_RE.finditer(markup or ""):
        card = match.group(1)
        href_match = (
            re.search(r'<a\b[^>]*class="[^"]*news-card-cover[^"]*"[^>]*href="([^"]+)"', card, re.I)
            or re.search(r'<h2\b[^>]*class="[^"]*news-card-title[^"]*"[^>]*>[\s\S]*?<a\b[^>]*href="([^"]+)"', card, re.I)
        )
        title_match = re.search(r'<h2\b[^>]*class="[^"]*news-card-title[^"]*"[^>]*>([\s\S]*?)</h2>', card, re.I)
        date_match = re.search(r'<time\b[^>]*datetime="([^"]+)"', card, re.I)
        if not (href_match and title_match and date_match):
            continue
        link = urljoin(url, html.unescape(href_match.group(1)).strip())
        parsed_link = urlsplit(link)
        if parsed_link.scheme != "https" or parsed_link.netloc != urlsplit(url).netloc or link in seen_links:
            continue
        title = _clean_html_text(title_match.group(1))
        meta_match = re.search(r'<div\b[^>]*class="[^"]*news-card-meta[^"]*"[^>]*>([\s\S]*?)</div>', card, re.I)
        meta_text = _clean_html_text(meta_match.group(1)) if meta_match else ""
        if not title or _RU_ROAD_EXCLUDE_RE.search(f"{title} {meta_text}"):
            continue
        lead_match = re.search(r'<p\b[^>]*class="[^"]*news-card-lead[^"]*"[^>]*>([\s\S]*?)</p>', card, re.I)
        desc = _clean_html_text(lead_match.group(1)) if lead_match else ""
        if _is_promo_or_ad(link, title, desc):
            continue
        pub_raw = date_match.group(1).strip()
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", pub_raw):
            pub_raw += "T09:00:00Z"
        image = _extract_img_from_html(card, link)
        seen_links.add(link)
        key = hashlib.sha256(link.encode("utf-8")).hexdigest()[:20]
        items.append({
            "id": f"live_{slug}_{key}",
            "feed_name": feed_name,
            "category": category,
            "category_label": category_label,
            "title_raw": title,
            "link": link,
            "pub_raw": pub_raw,
            "desc_text": desc,
            "img_candidates": [image] if image else [],
        })
        if len(items) >= limit:
            break
    if not items:
        raise ValueError("Лента All-Moto-MX пуста или изменила разметку.")
    return items


def _load_all_moto_mx(feed_name: str, feed_url: str, category: str, category_label: str) -> list[dict]:
    req = urllib.request.Request(feed_url, headers={"User-Agent": BROWSER_UA})
    with urllib.request.urlopen(req, timeout=8) as response:
        markup = response.read(2_000_000).decode("utf-8", errors="replace")
    return _parse_all_moto_mx_index(markup, feed_url, feed_name, category, category_label)


def _parse_motogonki_section(
    markup: str,
    section_url: str,
    feed_name: str,
    category: str,
    category_label: str,
) -> list[dict]:
    slug = _feed_slug(feed_name, section_url)
    items: list[dict] = []
    seen_links: set[str] = set()
    for path, dd, mm, yyyy, raw_title, raw_img, raw_lead in _MOTOGONKI_CARD_RE.findall(markup or ""):
        try:
            pub_dt = datetime(int(yyyy), int(mm), int(dd), 9, 0, tzinfo=timezone.utc)
        except ValueError:
            continue
        link = urljoin(section_url, path)
        if link in seen_links:
            continue
        title = _clean_html_text(raw_title)
        lead = _clean_html_text(raw_lead)
        if not title or _RU_ROAD_EXCLUDE_RE.search(title) or _is_promo_or_ad(link, title, lead):
            continue
        thumb = _normalize_image_url(raw_img, section_url)
        img_candidates: list[str] = []
        if thumb:
            full_img = _normalize_image_url(thumb.replace("/images/news/thumbs/", "/images/news/"), section_url)
            if full_img and full_img != thumb:
                img_candidates.append(full_img)
            img_candidates.append(thumb)
        seen_links.add(link)
        key = hashlib.sha256(link.encode("utf-8")).hexdigest()[:20]
        items.append({
            "id": f"live_{slug}_{key}",
            "feed_name": feed_name,
            "category": category,
            "category_label": category_label,
            "title_raw": title,
            "link": link,
            "pub_raw": pub_dt.isoformat(),
            "desc_text": lead,
            "img_candidates": img_candidates,
        })
    return items


def _load_motogonki(feed_name: str, feed_url: str, category: str, category_label: str) -> list[dict]:
    sections = ("https://motogonki.ru/mx/", "https://motogonki.ru/offroad/")
    by_link: dict[str, dict] = {}
    last_error: Exception | None = None
    for section_url in sections:
        try:
            req = urllib.request.Request(section_url, headers={"User-Agent": BROWSER_UA})
            with urllib.request.urlopen(req, timeout=8) as response:
                markup = response.read(2_000_000).decode("utf-8", errors="replace")
            for item in _parse_motogonki_section(markup, section_url, feed_name, category, category_label):
                by_link.setdefault(item["link"], item)
        except Exception as error:
            last_error = error
    if not by_link:
        raise ValueError(f"Лента Мотогонки.РУ недоступна: {last_error}") from last_error
    return sorted(by_link.values(), key=lambda item: item["pub_raw"], reverse=True)[:8]


def _parse_rgpmx_payload(
    payload: dict,
    feed_name: str,
    category: str,
    category_label: str,
    limit: int = 8,
) -> list[dict]:
    rows = payload.get("data") if isinstance(payload, dict) else None
    if not isinstance(rows, list):
        raise ValueError("Некорректный ответ API RGP MX.")
    slug = _feed_slug(feed_name, "https://rgpmx.ru/news")
    items: list[dict] = []
    for entry in rows:
        if not isinstance(entry, dict):
            continue
        item_id = entry.get("id")
        title = _clean_html_text(entry.get("title"))
        published = (entry.get("date_created") or "").strip()
        desc_text = _clean_html_text(entry.get("description"))
        if item_id is None or not title or not published:
            continue
        link = f"https://rgpmx.ru/news/{item_id}"
        if _is_promo_or_ad(link, title, desc_text):
            continue
        preview = (entry.get("preview") or "").strip()
        img_candidates: list[str] = []
        if preview:
            for fmt in ("webp", "jpg"):
                candidate = _normalize_image_url(
                    f"https://admin.rgpmx.ru/assets/{preview}?width=1200&quality=82&format={fmt}"
                )
                if candidate:
                    img_candidates.append(candidate)
        key = hashlib.sha256(link.encode("utf-8")).hexdigest()[:20]
        items.append({
            "id": f"live_{slug}_{key}",
            "feed_name": feed_name,
            "category": category,
            "category_label": category_label,
            "title_raw": title,
            "link": link,
            "pub_raw": published,
            "desc_text": desc_text,
            "img_candidates": img_candidates,
        })
        if len(items) >= limit:
            break
    if not items:
        raise ValueError("API RGP MX вернул пустую ленту.")
    return items


def _load_rgpmx(feed_name: str, feed_url: str, category: str, category_label: str) -> list[dict]:
    endpoint = (
        f"{feed_url}?limit=8&sort=-date_created&filter[archived][_eq]=false"
        "&fields=id,date_created,title,preview,description"
    )
    req = urllib.request.Request(endpoint, headers={"User-Agent": BROWSER_UA, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=8) as response:
        payload = json.load(response)
    return _parse_rgpmx_payload(payload, feed_name, category, category_label)


def _extract_telegram_title_and_body(raw_html: str, min_chars: int) -> tuple[str, str] | None:
    text_with_breaks = re.sub(r"<br\s*/?>", "\n", raw_html or "", flags=re.I)
    raw_text = html.unescape(_TAG_RE.sub("", text_with_breaks))
    if not raw_text or _TG_AD_RE.search(raw_text) or _TG_FLUFF_RE.search(raw_text):
        return None
    if _TG_OFFTOPIC_RE.search(raw_text) and not _TG_OFFROAD_GUARD_RE.search(raw_text):
        return None

    clean_lines: list[str] = []
    for line in raw_text.splitlines():
        line = _EMOJI_RE.sub(" ", line)
        line = _WS_RE.sub(" ", line).strip()
        if not line:
            continue
        if re.fullmatch(r"https?://\S+", line, re.I):
            continue
        if re.fullmatch(r"(?:[#@]\S+\s*)+", line):
            continue
        if _TG_CTA_LINE_RE.search(line):
            continue
        line = re.sub(r"\s+([,.;:!?])", r"\1", line)
        line = line.strip("•·|-–— ")
        if line:
            clean_lines.append(line)

    if not clean_lines:
        return None
    full_clean = " ".join(clean_lines)
    if len(full_clean) < min_chars or not _CYRILLIC_RE.search(full_clean):
        return None

    title_line = clean_lines[0].rstrip(":;-–— ")
    body_start = 1
    if (len(title_line) < 18 or (len(title_line) < 30 and title_line.endswith("?"))) and len(clean_lines) > 1:
        sep = " " if title_line.endswith(("?", "!")) else ": "
        title_line = f"{title_line}{sep}{clean_lines[1].rstrip(':;-–— ')}"
        body_start = 2

    title_line = re.sub(r"(?:^|\s)#[A-Za-zА-Яа-яЁё0-9_]+", "", title_line)
    title_line = re.sub(r"@([A-Za-z0-9_]+)", r"\1", title_line)
    title_line = _WS_RE.sub(" ", title_line).strip()

    body_prefix: list[str] = []
    if len(title_line) > 115:
        sentence = re.search(r"^(.{28,115}?[.!?])(?:\s|$)", title_line)
        if sentence:
            title = sentence.group(1).strip()
            tail = title_line[len(title):].strip()
            if tail:
                body_prefix.append(tail)
        else:
            title = title_line[:112].rsplit(" ", 1)[0].rstrip(" ,.;:!?-–—") + "…"
            body_prefix.append(clean_lines[body_start - 1] if body_start > 1 else title_line)
    else:
        title = title_line

    if len(title) < 12 or not _CYRILLIC_RE.search(title):
        return None

    body_lines = body_prefix + clean_lines[body_start:]
    if not body_lines:
        body_lines = clean_lines
    body = " ".join(body_lines)
    body = re.sub(r"(?:^|\s)[#@][A-Za-zА-Яа-яЁё0-9_]+", "", body)
    body = _WS_RE.sub(" ", body).strip()
    if len(body) < 40:
        body = re.sub(r"(?:^|\s)[#@][A-Za-zА-Яа-яЁё0-9_]+", "", full_clean)
        body = _WS_RE.sub(" ", body).strip()
    return title, body


def _parse_telegram_channel(
    markup: str,
    channel: str,
    feed_name: str,
    category: str,
    category_label: str,
    min_chars: int = 180,
    limit: int = 5,
) -> list[dict]:
    wraps = (markup or "").split("tgme_widget_message_wrap")[1:]
    slug = "tg" + re.sub(r"[^a-z0-9_]+", "", channel.lower())
    items: list[dict] = []
    seen_links: set[str] = set()
    for wrap in reversed(wraps):
        post_match = re.search(r'data-post="([^"]+)"', wrap)
        dt_match = re.search(r'datetime="([^"]+)"', wrap)
        text_match = re.search(r'class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)</div>', wrap)
        if not (post_match and dt_match and text_match):
            continue
        img_match = (
            re.search(r"tgme_widget_message_photo_wrap[^>]*background-image:url\('([^']+)'\)", wrap)
            or re.search(r"link_preview_image[^>]*background-image:url\('([^']+)'\)", wrap)
        )
        img_url = _normalize_image_url(img_match.group(1)) if img_match else None
        if not img_url:
            continue

        extracted = _extract_telegram_title_and_body(text_match.group(1), min_chars)
        if not extracted:
            continue
        title, body = extracted
        post_ref = post_match.group(1).strip("/")
        link = f"https://t.me/{post_ref}"
        if _is_promo_or_ad(link, title, body):
            continue
        if link in seen_links:
            continue
        seen_links.add(link)
        key = hashlib.sha256(link.encode("utf-8")).hexdigest()[:20]
        items.append({
            "id": f"live_{slug}_{key}",
            "feed_name": feed_name,
            "category": category,
            "category_label": category_label,
            "title_raw": title,
            "link": link,
            "pub_raw": dt_match.group(1).strip(),
            "desc_text": body,
            "img_candidates": [img_url],
        })
        if len(items) >= limit:
            break
    return items


def _load_telegram_channel(feed_name: str, feed_url: str, category: str, category_label: str) -> list[dict]:
    cfg = TELEGRAM_NEWS_CHANNELS[feed_name]
    req = urllib.request.Request(feed_url, headers={"User-Agent": BROWSER_UA})
    with urllib.request.urlopen(req, timeout=8) as response:
        markup = response.read(2_000_000).decode("utf-8", errors="replace")
    return _parse_telegram_channel(
        markup,
        cfg["channel"],
        feed_name,
        category,
        category_label,
        min_chars=cfg["min_chars"],
        limit=cfg["limit"],
    )


def _build_localized_news_item(raw: dict) -> dict | None:
    headline = raw["title_raw"]
    desc_text = raw["desc_text"]
    if _is_promo_or_ad(raw.get("link") or "", headline, desc_text):
        return None
    language = {
        "ADV Pulse": "en",
        "Dirt Bike Magazine": "en",
        "Dirt Hub": "en",
        "Enduro21": "en",
        "Enduro.de": "de",
        "SuperEnduro": "en",
        "Zona Enduro": "en",
    }.get(raw["feed_name"])
    context = f"{headline} {desc_text}"
    title_ru = _NEWS_TITLE_OVERRIDES.get(raw["id"]) or _translate_moto_news(headline, context, language)
    if not _CYRILLIC_RE.search(title_ru):
        return None

    short_raw = desc_text[:260].rstrip(" ,.;:") + ("..." if len(desc_text) > 260 else "")
    full_raw = desc_text[:760].rstrip(" ,.;:") + ("..." if len(desc_text) > 760 else "")

    body_override = _NEWS_SUMMARY_OVERRIDES.get(raw["id"])
    summary_ru = body_override or (_translate_moto_news(short_raw, context, language) if short_raw else "")
    if not _CYRILLIC_RE.search(summary_ru):
        summary_ru = f"Свежий материал из ленты {raw['feed_name']}: {title_ru}."

    full_ru = body_override or (_translate_moto_news(full_raw, context, language) if full_raw else summary_ru)
    if not _CYRILLIC_RE.search(full_ru):
        full_ru = summary_ru

    if _is_promo_or_ad(raw.get("link") or "", title_ru, f"{summary_ru} {full_ru}"):
        return None

    published_iso, published_ru = _parse_pub_date(raw["pub_raw"])
    verified_img = _resolve_verified_image_url(raw["img_candidates"], raw["link"])
    if not verified_img:
        return None
    proxied_img = "./api/img?url=" + quote(verified_img, safe="")
    images_list = [proxied_img]

    return {
        "id": raw["id"],
        "title": title_ru,
        "category": raw["category"],
        "categoryLabel": raw["category_label"],
        "region": "РФ" if raw["category"] == "ru_scene" else "Мир",
        "published": published_ru,
        "publishedIso": published_iso,
        "image": proxied_img,
        "images": images_list,
        "summary": [summary_ru],
        "fullText": [full_ru],
        "sources": [{"name": raw["feed_name"], "url": raw["link"]}],
    }


def fetch_live_news(force: bool = False, *, skip_ids: set[str] | None = None, require_source: bool = False) -> list[dict]:
    now = time.monotonic()
    with _LIVE_NEWS_LOCK:
        if not force and _LIVE_NEWS_CACHE["items"] and (now - _LIVE_NEWS_CACHE["ts"]) < LIVE_NEWS_CACHE_TTL_SEC:
            return list(_LIVE_NEWS_CACHE["items"])

    raw_entries: list[dict] = []

    def _load_feed(feed_tuple):
        try:
            feed_name = feed_tuple[0]
            if feed_name == "Enduro21":
                items = _load_enduro21(*feed_tuple)
                print(f"Сайт Enduro21: {len(items)} материалов", flush=True)
                return items
            if feed_name == "All-Moto-MX":
                items = _load_all_moto_mx(*feed_tuple)
                print(f"Сайт All-Moto-MX: {len(items)} материалов", flush=True)
                return items
            if feed_name == "Мотогонки.РУ":
                items = _load_motogonki(*feed_tuple)
                print(f"Сайт Мотогонки.РУ: {len(items)} материалов", flush=True)
                return items
            if feed_name == "RGP MX":
                items = _load_rgpmx(*feed_tuple)
                print(f"API RGP MX: {len(items)} материалов", flush=True)
                return items
            if feed_name in TELEGRAM_NEWS_CHANNELS:
                items = _load_telegram_channel(*feed_tuple)
                print(f"Telegram {feed_name}: {len(items)} материалов", flush=True)
                return items
            if feed_name in PUBLISHER_POSTS:
                try:
                    items = _parse_publisher_posts(*feed_tuple)
                    print(f"API {feed_name}: {len(items)} материалов", flush=True)
                    return items
                except (OSError, ValueError) as error:
                    print(f"API {feed_name}: {error}", file=sys.stderr, flush=True)
            if feed_tuple[1] in RSS_BRIDGE_FEEDS:
                try:
                    items = _parse_rss_bridge(*feed_tuple)
                except (OSError, ValueError) as error:
                    print(f"RSS {feed_name} (JSON): {error}", file=sys.stderr, flush=True)
                    items = _parse_rss_raw_entries(*feed_tuple)
            else:
                items = _parse_rss_raw_entries(*feed_tuple)
            print(f"RSS {feed_name}: {len(items)} материалов", flush=True)
            return items
        except Exception as error:
            print(f"RSS {feed_tuple[0]}: {error}", file=sys.stderr, flush=True)
            return None

    source_reached = False
    with ThreadPoolExecutor(max_workers=min(len(LIVE_NEWS_FEEDS), 10)) as feed_pool:
        for batch in feed_pool.map(_load_feed, LIVE_NEWS_FEEDS):
            if batch is None:
                continue
            source_reached = True
            raw_entries.extend(item for item in batch if not skip_ids or item["id"] not in skip_ids)
    if require_source and not source_reached:
        raise SystemExit("Все источники новостей недоступны. Публикация пропущена.")

    collected: list[dict] = []
    seen_titles: set[str] = set()
    if raw_entries:
        with ThreadPoolExecutor(max_workers=6) as item_pool:
            for item in item_pool.map(_build_localized_news_item, raw_entries):
                if not item:
                    continue
                key = item["title"].lower()
                if key not in seen_titles:
                    seen_titles.add(key)
                    collected.append(item)

    collected.sort(key=lambda x: x.get("publishedIso", ""), reverse=True)

    with _LIVE_NEWS_LOCK:
        if collected:
            _LIVE_NEWS_CACHE["ts"] = time.monotonic()
            _LIVE_NEWS_CACHE["items"] = collected
            return list(collected)
        return list(_LIVE_NEWS_CACHE["items"])


def _read_previous_news(previous_feed: str) -> list[dict]:
    try:
        with urllib.request.urlopen(previous_feed, timeout=9) as response:
            items = json.load(response)["items"]
    except (OSError, ValueError, KeyError) as error:
        raise SystemExit(f"Предыдущий выпуск недоступен. Публикация пропущена: {error}") from error
    if not isinstance(items, list):
        raise SystemExit("Предыдущий выпуск содержит некорректный список новостей.")
    return items


def _load_verified_previous_cover(previous_feed: str, image_dir: Path, image: str) -> bytes | None:
    match = re.fullmatch(r"\./assets/live-news/(live_[a-z0-9_]+-([a-f0-9]{12})\.(?:jpg|png|webp|gif))", image)
    if not match:
        return None
    asset = image_dir / match[1]
    try:
        if asset.is_file():
            data = asset.read_bytes()
        else:
            url = urljoin(previous_feed, "live-news/" + match[1])
            with urllib.request.urlopen(url, timeout=8) as response:
                data = response.read(MAX_IMAGE_BYTES + 1)
    except OSError:
        return None
    if hashlib.sha256(data).hexdigest()[:12] != match[2]:
        return None
    if not _is_acceptable_image(data):
        return None
    return data


def _copy_previous_cover(previous_feed: str, image_dir: Path, image: str) -> None:
    match = re.fullmatch(r"\./assets/live-news/(live_[a-z0-9_]+-([a-f0-9]{12})\.(?:jpg|png|webp|gif))", image)
    if not match:
        raise SystemExit(f"Некорректный путь к обложке предыдущего выпуска: {image}")
    data = _load_verified_previous_cover(previous_feed, image_dir, image)
    if data is None:
        raise SystemExit(f"Обложка предыдущего выпуска не прошла проверку: {image}")
    asset = image_dir / match[1]
    if not asset.is_file():
        image_dir.mkdir(parents=True, exist_ok=True)
        asset.write_bytes(data)


def _select_balanced_news(
    items: list[dict],
    limit: int = EXPORT_NEWS_LIMIT,
    min_ru: int = EXPORT_MIN_RU_NEWS,
) -> list[dict]:
    ordered = sorted(items, key=lambda item: item.get("publishedIso", ""), reverse=True)
    selected = ordered[:limit]
    ru_in_selected = sum(1 for item in selected if item.get("category") == "ru_scene")
    if ru_in_selected < min_ru:
        needed = min_ru - ru_in_selected
        extra_ru = [item for item in ordered[limit:] if item.get("category") == "ru_scene"][:needed]
        if extra_ru:
            to_drop = len(extra_ru)
            kept: list[dict] = []
            for item in reversed(selected):
                if to_drop > 0 and item.get("category") != "ru_scene":
                    to_drop -= 1
                    continue
                kept.append(item)
            selected = sorted(kept + extra_ru, key=lambda item: item.get("publishedIso", ""), reverse=True)
    return selected


def export_news(output: Path, previous_feed: str | None = None) -> None:
    image_dir = output.parent / "live-news"
    raw_previous = _read_previous_news(previous_feed) if previous_feed else []
    non_promo_previous = [
        dict(item)
        for item in raw_previous
        if isinstance(item, dict) and item.get("id") and not _is_item_promo_or_ad(item)
    ]

    verified_prev_covers: dict[str, bytes] = {}
    if previous_feed:
        prev_cover_paths = sorted({
            item["image"]
            for item in non_promo_previous
            if isinstance(item.get("image"), str) and item["image"].strip()
        })
        if prev_cover_paths:
            with ThreadPoolExecutor(max_workers=8) as pool:
                for cover_path, data in zip(
                    prev_cover_paths,
                    pool.map(lambda img: _load_verified_previous_cover(previous_feed, image_dir, img), prev_cover_paths),
                ):
                    if data is not None:
                        verified_prev_covers[cover_path] = data

    previous: list[dict] = []
    for item in non_promo_previous:
        img = item.get("image")
        if isinstance(img, str) and img.strip():
            if img not in verified_prev_covers:
                continue
        elif "image" in item:
            continue
        previous.append(item)

    items = [dict(item) for item in fetch_live_news(force=True, skip_ids={item["id"] for item in previous}, require_source=True)]
    checked_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    if not items and not previous:
        raise SystemExit("Не удалось собрать новости на русском. Публикация пропущена.")

    output.parent.mkdir(parents=True, exist_ok=True)
    extensions = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif"}
    pending_files: dict[str, bytes] = {}

    by_id = {item["id"]: dict(item) for item in previous}
    seen_titles = {(item.get("title") or "").strip().lower() for item in by_id.values()}
    seen_urls = {
        src.get("url")
        for item in by_id.values()
        for src in (item.get("sources") or [])
        if isinstance(src, dict) and src.get("url")
    }
    for item in items:
        if _is_item_promo_or_ad(item):
            continue
        old = by_id.get(item["id"])
        item_title = (item.get("title") or "").strip().lower()
        item_urls = {
            src.get("url")
            for src in (item.get("sources") or [])
            if isinstance(src, dict) and src.get("url")
        }
        if not old and (item_title in seen_titles or (item_urls & seen_urls)):
            continue
        raw_image = item.get("image") or ""
        if raw_image.startswith("./api/img?"):
            url = (parse_qs(urlsplit(raw_image).query).get("url") or [""])[0]
            result = fetch_proxied_image(url) if url else None
            image = ""
            if result:
                data = result[1]
                extension = extensions.get(_sniff_image_mime(data))
                if extension and _is_acceptable_image(data):
                    digest = hashlib.sha256(data).hexdigest()[:12]
                    name = f"{item['id']}-{digest}.{extension}"
                    image = f"./assets/live-news/{name}"
                    pending_files[name] = data
            item["image"] = image
            item["images"] = [image] if image else []
        if not item.get("image"):
            if old and old.get("image") and old["image"] in verified_prev_covers:
                item["image"] = old["image"]
                item["images"] = old["images"]
            else:
                continue
        by_id[item["id"]] = item
        seen_titles.add(item_title)
        seen_urls.update(item_urls)

    items = _select_balanced_news(list(by_id.values()))
    for item in items:
        if item["id"] in _NEWS_TITLE_OVERRIDES:
            item["title"] = _NEWS_TITLE_OVERRIDES[item["id"]]
        if item.get("category") == "ru_scene":
            item["region"] = "РФ"
        body_override = _NEWS_SUMMARY_OVERRIDES.get(item["id"])
        for field in ("summary", "fullText"):
            if body_override:
                item[field] = [body_override]
            elif isinstance(item.get(field), list):
                cleaned_parts = [_WS_RE.sub(" ", _VC_SHORTCODE_RE.sub(" ", str(p))).strip() for p in item[field]]
                item[field] = [p for p in cleaned_parts if p] or [item["title"]]
        img = item.get("image") or ""
        if img.startswith("./assets/live-news/"):
            name = img.removeprefix("./assets/live-news/")
            data = pending_files.get(name) or verified_prev_covers.get(img)
            if data is not None:
                image_dir.mkdir(parents=True, exist_ok=True)
                asset = image_dir / name
                if not asset.is_file():
                    asset.write_bytes(data)

    snapshot = {"checkedAt": checked_at, "buildRunId": os.environ.get("GITHUB_RUN_ID"), "items": items}
    output.write_text(json.dumps(snapshot, ensure_ascii=False), encoding="utf-8")
    print(f"Опубликовано новостей: {len(items)}", flush=True)


class QuietHandler(SimpleHTTPRequestHandler):
    def do_GET(self):
        parsed = urlsplit(self.path)
        route = parsed.path

        if route == "/api/live-news":
            try:
                items = fetch_live_news()
            except Exception:
                items = []
            payload = json.dumps({"items": items}, ensure_ascii=False).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return

        if route == "/api/img":
            qs = parse_qs(parsed.query)
            target_url = (qs.get("url") or [""])[0]
            result = fetch_proxied_image(target_url)
            if not result:
                self.send_response(404)
                self.send_header("Content-Type", "text/plain; charset=utf-8")
                self.send_header("Content-Length", "9")
                self.end_headers()
                self.wfile.write(b"Not Found")
                return
            ctype, data = result
            self._custom_cache_control = True
            try:
                self.send_response(200)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Cache-Control", "public, max-age=3600")
                self.end_headers()
                self.wfile.write(data)
            finally:
                self._custom_cache_control = False
            return

        super().do_GET()

    def end_headers(self):
        if not getattr(self, "_custom_cache_control", False):
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, format, *args):
        sys.stdout.write(f"[enduro-ui] {self.address_string()} - {format % args}\n")
        sys.stdout.flush()


class SingleBindHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = False


def main():
    port = int(os.environ.get("PORT", "4173"))
    handler = partial(QuietHandler, directory=str(ROOT))
    server = SingleBindHTTPServer(("127.0.0.1", port), handler)
    print(f"ENDURO.PULSE prototype running at http://127.0.0.1:{port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--export-news", type=Path)
    parser.add_argument("--previous-feed")
    args = parser.parse_args()
    if args.export_news:
        export_news(args.export_news, args.previous_feed)
    else:
        main()
