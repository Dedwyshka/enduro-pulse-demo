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
import hashlib
import html
import json
import os
import re
import sys
import threading
import time
import urllib.request
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parent
ASSETS = (ROOT if (ROOT / "assets").is_dir() else ROOT.parent) / "assets"
_NEWS_GLOSSARY = json.loads((ASSETS / "news-glossary.json").read_text(encoding="utf-8"))
_NEWS_TITLE_OVERRIDES = _NEWS_GLOSSARY.get("titleOverrides", {})
_MOTORCYCLE_CONTEXT = re.compile(_NEWS_GLOSSARY["motorcycleContext"], re.IGNORECASE)
_BICYCLE_CONTEXT = re.compile(_NEWS_GLOSSARY["bicycleContext"], re.IGNORECASE)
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
     r"эндуро|мотокросс|суперкросс|supercross|motocross|\benduro\b|\bдакк?ар(?:а|у|ом|е)?\b"),
)
RSS_BRIDGE_FEEDS = {"https://www.advpulse.com/category/adv-news/feed/", "https://www.enduro.de/feed/"}
PUBLISHER_POSTS = {
    "Enduro.de": "https://www.enduro.de/wp-json/wp/v2/posts",
    "ADV Pulse": "https://www.advpulse.com/?rest_route=/wp/v2/posts",
    "Dirt Bike Magazine": "https://dirtbikemagazine.com/wp-json/wp/v2/posts",
    "SuperEnduro": "https://superenduro.org/wp-json/wp/v2/posts",
    "Dirt Hub": "https://www.dirthub.co.uk/wp-json/wp/v2/posts?categories=6",
    "Zona Enduro": "https://zonaenduro.ro/wp-json/wp/v2/posts?categories=3007,11,10,5,25",
}
LIVE_NEWS_CACHE_TTL_SEC = 600
IMG_CACHE_TTL_SEC = 3600
IMG_CACHE_MAX_ITEMS = 200
MIN_IMAGE_BYTES = 5120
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
_WS_RE = re.compile(r"\s+")
_CYRILLIC_RE = re.compile(r"[А-Яа-яЁё]")
_IMG_TAG_RE = re.compile(r"<img\b[^>]*>", re.I)
_ATTR_RE = re.compile(r'([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|\'([^\']*)\')')
_META_TAG_RE = re.compile(r"<meta\b[^>]*>", re.I)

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
    return _WS_RE.sub(" ", text).strip()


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


def _prepare_moto_translation(text: str, headline: str) -> str:
    context = f"{headline} {text}"
    if not _MOTORCYCLE_CONTEXT.search(context) or _BICYCLE_CONTEXT.search(context):
        return text
    for pattern, replacement in _MOTO_TERMS:
        text = pattern.sub(replacement, text)
    return text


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


def _extract_image_candidates(item: ET.Element, description_raw: str, link: str) -> list[str]:
    candidates: list[str] = []
    seen: set[str] = set()

    def _add(raw_url: str | None) -> None:
        norm = _normalize_image_url(raw_url, link)
        if norm and norm not in seen:
            seen.add(norm)
            candidates.append(norm)

    # a) <media:content> / <media:thumbnail> (any namespace, incl. mrss)
    for elem in item.iter():
        tag = elem.tag.lower()
        if tag.endswith("}content") or tag == "content" or tag.endswith("}thumbnail") or tag == "thumbnail":
            medium = (elem.attrib.get("medium") or "").lower()
            mime = (elem.attrib.get("type") or "").lower()
            if (not medium or medium == "image") and (not mime or mime.startswith("image/")):
                _add(elem.attrib.get("url"))

    # b) <enclosure url="..." type="image/...">
    for elem in item.iter():
        tag = elem.tag.lower()
        if tag.endswith("}enclosure") or tag == "enclosure":
            mime = (elem.attrib.get("type") or "").lower()
            if not mime or mime.startswith("image/"):
                _add(elem.attrib.get("url"))

    # c) first valid <img src="..."> in content:encoded or description
    _add(_extract_img_from_html(description_raw, link))
    return candidates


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
            "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=4) as resp:
            ctype = (resp.headers.get("Content-Type") or "").split(";", 1)[0].strip().lower()
            data = resp.read(6 * 1024 * 1024)
    except Exception:
        return None

    if len(data) < MIN_IMAGE_BYTES:
        return None
    sniffed = _sniff_image_mime(data)
    if not ctype.startswith("image/"):
        if not sniffed:
            return None
        ctype = sniffed
    elif ctype == "image/svg+xml":
        return None

    with _IMG_LOCK:
        if len(_IMG_CACHE) >= IMG_CACHE_MAX_ITEMS:
            oldest_key = min(_IMG_CACHE, key=lambda k: _IMG_CACHE[k][0])
            _IMG_CACHE.pop(oldest_key, None)
        _IMG_CACHE[norm] = (time.monotonic(), ctype, data)
    return ctype, data


def _resolve_verified_image_url(candidates: list[str], article_link: str) -> str | None:
    for url in candidates:
        if fetch_proxied_image(url) is not None:
            return url
    og_url = _fetch_og_image(article_link)
    if og_url and og_url not in candidates:
        if fetch_proxied_image(og_url) is not None:
            return og_url
    return None


def _parse_rss_raw_entries(
    feed_name: str,
    feed_url: str,
    category: str,
    category_label: str,
    topic: str | None = None,
    limit: int = 5,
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

    slug = re.sub(r"[^a-z0-9]+", "", feed_name.lower()) or (urlsplit(feed_url).hostname or "rss").replace(".", "")
    raw_entries = []
    for node in nodes[:50 if topic else limit]:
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
    for entry in payload["items"][:5]:
        title = _clean_html_text(entry.get("title"))
        link = entry.get("link") or ""
        if not title or urlsplit(link).scheme != "https" or not entry.get("pubDate"):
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
            "desc_text": _clean_html_text(entry.get("description")),
            "img_candidates": [url for image in images if (url := _normalize_image_url(image, link))],
        })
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
        "per_page=8&_embed=wp:featuredmedia"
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
        if not title or not published or urlsplit(link).netloc != urlsplit(feed_url).netloc:
            continue
        meta = (post.get("yoast_head_json") or {}).get("og_image") or []
        embedded_media = (post.get("_embedded") or {}).get("wp:featuredmedia") or []
        embedded_url = (
            embedded_media[0].get("source_url")
            if embedded_media and isinstance(embedded_media[0], dict)
            else None
        )
        photo = (meta[0].get("url") if meta else None) or post.get("jetpack_featured_media_url") or embedded_url
        image = _normalize_image_url(photo, link)
        key = hashlib.sha256(link.encode("utf-8")).hexdigest()[:20]
        items.append({
            "id": f"live_{slug}_{key}",
            "feed_name": feed_name,
            "category": category,
            "category_label": category_label,
            "title_raw": title,
            "link": link,
            "pub_raw": published,
            "desc_text": _clean_html_text((post.get("excerpt") or {}).get("rendered")),
            "img_candidates": [image] if image else [],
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
        image = _normalize_image_url(card.get("photo"), link)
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
            "img_candidates": [image] if image else [],
        })
    if not items:
        raise ValueError("Новостные разделы Enduro21 пусты или изменили разметку.")
    return sorted(items.values(), key=lambda item: item["pub_raw"], reverse=True)[:8]


def _load_enduro21(feed_name: str, feed_url: str, category: str, category_label: str) -> list[dict]:
    req = urllib.request.Request(feed_url, headers={"User-Agent": NEWS_CLIENT_UA})
    with urllib.request.urlopen(req, timeout=8) as response:
        markup = response.read(2_000_000).decode("utf-8", errors="replace")
    return _parse_enduro21_index(markup, feed_url, feed_name, category, category_label)


def _build_localized_news_item(raw: dict) -> dict | None:
    headline = raw["title_raw"]
    language = {
        "ADV Pulse": "en",
        "Dirt Bike Magazine": "en",
        "Dirt Hub": "en",
        "Enduro21": "en",
        "Enduro.de": "de",
        "SuperEnduro": "en",
        "Zona Enduro": "en",
    }.get(raw["feed_name"])
    title_ru = _NEWS_TITLE_OVERRIDES.get(raw["id"]) or translate_to_ru(_prepare_moto_translation(headline, headline), language)
    if not _CYRILLIC_RE.search(title_ru):
        return None

    desc_text = raw["desc_text"]
    short_raw = desc_text[:260].rstrip(" ,.;:") + ("..." if len(desc_text) > 260 else "")
    full_raw = desc_text[:760].rstrip(" ,.;:") + ("..." if len(desc_text) > 760 else "")

    summary_ru = translate_to_ru(_prepare_moto_translation(short_raw, headline), language) if short_raw else ""
    if not _CYRILLIC_RE.search(summary_ru):
        summary_ru = f"Свежий материал из ленты {raw['feed_name']}: {title_ru}."

    full_ru = translate_to_ru(_prepare_moto_translation(full_raw, headline), language) if full_raw else summary_ru
    if not _CYRILLIC_RE.search(full_ru):
        full_ru = summary_ru

    published_iso, published_ru = _parse_pub_date(raw["pub_raw"])
    verified_img = _resolve_verified_image_url(raw["img_candidates"], raw["link"])
    if verified_img:
        proxied_img = "./api/img?url=" + quote(verified_img, safe="")
        images_list = [proxied_img]
    else:
        proxied_img = ""
        images_list = []

    return {
        "id": raw["id"],
        "title": title_ru,
        "category": raw["category"],
        "categoryLabel": raw["category_label"],
        "region": "Мир",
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
            if feed_tuple[0] == "Enduro21":
                items = _load_enduro21(*feed_tuple)
                print(f"Сайт Enduro21: {len(items)} материалов", flush=True)
                return items
            if feed_tuple[0] in PUBLISHER_POSTS:
                try:
                    items = _parse_publisher_posts(*feed_tuple)
                    print(f"API {feed_tuple[0]}: {len(items)} материалов", flush=True)
                    return items
                except (OSError, ValueError) as error:
                    print(f"API {feed_tuple[0]}: {error}", file=sys.stderr, flush=True)
            if feed_tuple[1] in RSS_BRIDGE_FEEDS:
                try:
                    items = _parse_rss_bridge(*feed_tuple)
                except (OSError, ValueError) as error:
                    print(f"RSS {feed_tuple[0]} (JSON): {error}", file=sys.stderr, flush=True)
                    items = _parse_rss_raw_entries(*feed_tuple)
            else:
                items = _parse_rss_raw_entries(*feed_tuple)
            print(f"RSS {feed_tuple[0]}: {len(items)} материалов", flush=True)
            return items
        except Exception as error:
            print(f"RSS {feed_tuple[0]}: {error}", file=sys.stderr, flush=True)
            return None

    source_reached = False
    with ThreadPoolExecutor(max_workers=len(LIVE_NEWS_FEEDS)) as feed_pool:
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


def _copy_previous_cover(previous_feed: str, image_dir: Path, image: str) -> None:
    match = re.fullmatch(r"\./assets/live-news/(live_[a-z0-9_]+-([a-f0-9]{12})\.(?:jpg|png|webp|gif))", image)
    if not match:
        raise SystemExit(f"Некорректный путь к обложке предыдущего выпуска: {image}")
    asset = image_dir / match[1]
    if asset.is_file():
        return
    url = urljoin(previous_feed, "live-news/" + match[1])
    with urllib.request.urlopen(url, timeout=8) as response:
        data = response.read(6 * 1024 * 1024 + 1)
    if not _sniff_image_mime(data) or hashlib.sha256(data).hexdigest()[:12] != match[2]:
        raise SystemExit(f"Обложка предыдущего выпуска не прошла проверку: {image}")
    image_dir.mkdir(parents=True, exist_ok=True)
    asset.write_bytes(data)


def export_news(output: Path, previous_feed: str | None = None) -> None:
    previous = _read_previous_news(previous_feed) if previous_feed else []
    items = [dict(item) for item in fetch_live_news(force=True, skip_ids={item["id"] for item in previous}, require_source=True)]
    checked_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    if not items and not previous:
        raise SystemExit("Не удалось собрать новости на русском. Публикация пропущена.")

    output.parent.mkdir(parents=True, exist_ok=True)
    image_dir = output.parent / "live-news"
    extensions = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif"}
    for item in items:
        url = (parse_qs(urlsplit(item["image"]).query).get("url") or [""])[0]
        result = fetch_proxied_image(url) if url else None
        image = ""
        if result:
            data = result[1]
            extension = extensions.get(_sniff_image_mime(data))
            if extension:
                digest = hashlib.sha256(data).hexdigest()[:12]
                name = f"{item['id']}-{digest}.{extension}"
                image_dir.mkdir(exist_ok=True)
                (image_dir / name).write_bytes(data)
                image = f"./assets/live-news/{name}"
        item["image"] = image
        item["images"] = [image] if image else []

    by_id = {item["id"]: item for item in previous}
    for item in items:
        old = by_id.get(item["id"])
        if old and old.get("image") and not item["image"]:
            item["image"] = old["image"]
            item["images"] = old["images"]
        by_id[item["id"]] = item
    items = sorted(by_id.values(), key=lambda item: item["publishedIso"], reverse=True)[:40]
    for item in items:
        if item["id"] in _NEWS_TITLE_OVERRIDES:
            item["title"] = _NEWS_TITLE_OVERRIDES[item["id"]]
    if previous_feed:
        covers = {item["image"] for item in items if item.get("image")}
        with ThreadPoolExecutor(max_workers=8) as pool:
            for result in pool.map(lambda image: _copy_previous_cover(previous_feed, image_dir, image), covers):
                pass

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
