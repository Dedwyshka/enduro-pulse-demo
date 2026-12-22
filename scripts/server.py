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
import urllib.error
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

_LIVE_NEWS_LOCK = threading.Lock()
_LIVE_NEWS_CACHE = {"ts": 0.0, "items": []}

_TRANSLATE_LOCK = threading.Lock()
_TRANSLATE_CACHE: dict[str, str] = {}
_TRANSLATE_ERRORS: set[str] = set()

_ARTICLE_CACHE_LOCK = threading.Lock()
_ARTICLE_PARAGRAPHS_CACHE: dict[str, list[str]] = {}

_IMG_LOCK = threading.Lock()
_IMG_CACHE: dict[str, tuple[float, str, bytes]] = {}

_TAG_RE = re.compile(r"<[^>]+>")
_VC_SHORTCODE_RE = re.compile(
    r"\[/?(?:vc_[a-z0-9_]*|et_pb_[a-z0-9_]*|fusion_[a-z0-9_]*|uncode_[a-z0-9_]*|caption|gallery|embed|video|audio|wp_[a-z0-9_]*)[^\]]*\]",
    re.I,
)
_BLOCK_SHORTCODE_RE = re.compile(
    r"\[/?(?:vc_row|vc_row_inner|vc_column|vc_column_inner|vc_column_text|vc_section|et_pb_text|fusion_text)[^\]]*\]",
    re.I,
)
_HTML_COMMENT_RE = re.compile(r"<!--[\s\S]*?-->")
_STRIP_NON_CONTENT_RE = re.compile(
    r"<(script|style|noscript|svg|iframe|form|figcaption|nav|footer|aside|template|button)\b[^>]*>[\s\S]*?</\1>",
    re.I,
)
_STRIP_JUNK_P_RE = re.compile(
    r'<p\b[^>]*class="[^"]*(?:inline-related|comment-notes|comment-form|cookie|consent|share|newsletter)[^"]*"[^>]*>[\s\S]*?</p>',
    re.I,
)
_BLOCK_BREAK_RE = re.compile(
    r"(?:<br\s*/?>\s*){2,}|</(?:p|li|div|blockquote|tr|h[1-6]|section|article)>|<hr\b[^>]*>",
    re.I,
)
_BLOCK_OPEN_RE = re.compile(r"<(?:p|li|blockquote)\b[^>]*>", re.I)
_SINGLE_BR_RE = re.compile(r"<br\s*/?>", re.I)
_WS_RE = re.compile(r"\s+")
_HWS_RE = re.compile(r"[ \t\r\f\v]+")
_CYRILLIC_RE = re.compile(r"[А-Яа-яЁё]")
_TRAILING_ELLIPSIS_JUNK_RE = re.compile(r"\s*(?:\[\s*(?:\.\.\.|…|&hellip;)\s*\])\s*$")
_READ_MORE_TAIL_RE = re.compile(
    r"(?:\s*(?:read\s+more|continue\s+reading|weiterlesen|читать\s+далее|подробнее\s+на\s+сайте)[\s.:…»→]*)+$",
    re.I,
)
_STUB_TEXT_RE = re.compile(r"свежий\s+материал\s+из\s+ленты", re.I)
_JUNK_PARAGRAPH_RE = re.compile(
    r"we\s+use\s+cookies|cookie\s+policy|privacy\s+policy|accept\s+(?:all\s+)?cookies|"
    r"manage\s+consent|cookie-einstellungen|datenschutzerklärung|файлы?\s+cookie|"
    r"your\s+email\s+address\s+will\s+not\s+be\s+published|required\s+fields\s+are\s+marked|"
    r"deine\s+e-mail-adresse\s+wird\s+nicht\s+veröffentlicht|name,\s*e-mail-adresse\s+und\s+website|"
    r"leave\s+a\s+(?:reply|comment)|subscribe\s+to\s+our|sign\s+up\s+for\s+(?:our|the)\s+newsletter|"
    r"follow\s+us\s+on|share\s+this\s+(?:article|post|story)|"
    r"подписывайтесь\s+на\s+наш|подписаться\s+на|читайте\s+также|поделиться\s+в\s+соцсетях|"
    r"все\s+содержащиеся\s+на\s+[сc]айте\s+сведения|не\s+является\s+публичной\s+офертой|"
    r"all\s+rights\s+reserved|alle\s+rechte\s+vorbehalten|"
    r"the\s+post\s+.{3,160}\s+appeared\s+first\s+on|"
    r"weitere\s+fachgeschäfte\s+für\s+deine\s+ausrüstung|"
    r"^(?:read\s+more|continue\s+reading|click\s+here|weiterlesen|читать\s+далее|подробнее)[\s.:…»→]*$",
    re.I,
)
_SHORT_CREDIT_RE = re.compile(
    r"^(?:photo|photos|image|images|pic|video|credit|source|фото|изображение|видео|источник|bild|bilder|quelle)\s*(?:credit|by|:|—|–|-)\s*",
    re.I,
)
_SENTENCE_SPLIT_RE = re.compile(
    r'(?<!\bг)(?<!\bсм)(?<!\bмлн)(?<!\bтыс)(?<!\bруб)(?<!\bдр)(?<!\bим)(?<!\bул)(?<!\bvs)(?<!\bNo)(?<!\bSt)(?<!\bDr)(?<!\bMr)(?<!\bMs)(?<=[.!?…])\s+(?=[A-ZА-ЯЁ0-9«"„(\[])'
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
    text = _HTML_COMMENT_RE.sub(" ", raw)
    text = _STRIP_NON_CONTENT_RE.sub(" ", text)
    text = html.unescape(_TAG_RE.sub(" ", text))
    text = _VC_SHORTCODE_RE.sub(" ", text)
    text = _TRAILING_ELLIPSIS_JUNK_RE.sub("", text)
    text = _READ_MORE_TAIL_RE.sub("", text)
    text = _WS_RE.sub(" ", text).strip()
    return re.sub(r"\s+([,.;:!?])", r"\1", text)


def _normalize_compare_text(text: str) -> str:
    cleaned = _WS_RE.sub(" ", (text or "").strip()).lower()
    cleaned = re.sub(r"[\s.,;:!?…\"'«»„“”()\[\]–—-]+", " ", cleaned)
    return cleaned.strip()


def _is_junk_paragraph(text: str) -> bool:
    if not text:
        return True
    if _JUNK_PARAGRAPH_RE.search(text):
        return True
    if len(text) < 110 and _SHORT_CREDIT_RE.match(text):
        return True
    if re.fullmatch(r"https?://\S+", text, re.I):
        return True
    if re.fullmatch(r"(?:[#@]\S+\s*)+", text):
        return True
    return False


def _clean_paragraph_text(raw: str | None) -> str:
    if not raw:
        return ""
    text = html.unescape(_TAG_RE.sub(" ", raw))
    text = _VC_SHORTCODE_RE.sub(" ", text)
    text = _TRAILING_ELLIPSIS_JUNK_RE.sub("", text)
    text = _READ_MORE_TAIL_RE.sub("", text)
    text = _WS_RE.sub(" ", text).strip()
    text = re.sub(r"\s+([,.;:!?])", r"\1", text)
    return text.strip()


def _dedupe_paragraphs(
    candidates: list[str],
    *,
    title: str = "",
    min_chars: int = 32,
    max_paragraphs: int = 8,
    max_total_chars: int = 3200,
) -> list[str]:
    result: list[str] = []
    seen: list[str] = []
    title_norm = _normalize_compare_text(title)
    total_chars = 0
    for raw in candidates:
        text = _clean_paragraph_text(raw)
        if not text or len(text) < min_chars or _is_junk_paragraph(text):
            continue
        norm = _normalize_compare_text(text)
        if not norm or (title_norm and norm == title_norm):
            continue
        if any(norm == prev or (len(norm) >= 40 and (norm in prev or prev in norm)) for prev in seen):
            continue
        if result and total_chars + len(text) > max_total_chars and len(result) >= 3:
            break
        seen.append(norm)
        result.append(text)
        total_chars += len(text)
        if len(result) >= max_paragraphs:
            break
    return result


def _extract_paragraphs_from_html(
    markup: str | None,
    *,
    title: str = "",
    max_paragraphs: int = 8,
    min_chars: int = 32,
    allow_short_fallback: bool = False,
) -> list[str]:
    if not markup:
        return []
    cleaned = _HTML_COMMENT_RE.sub(" ", markup)
    cleaned = _STRIP_NON_CONTENT_RE.sub(" ", cleaned)
    cleaned = _STRIP_JUNK_P_RE.sub(" ", cleaned)
    cleaned = _BLOCK_SHORTCODE_RE.sub("\n\n", cleaned)
    cleaned = _VC_SHORTCODE_RE.sub(" ", cleaned)
    cleaned = _BLOCK_BREAK_RE.sub("\n\n", cleaned)
    cleaned = _BLOCK_OPEN_RE.sub("\n\n", cleaned)
    cleaned = _SINGLE_BR_RE.sub(" ", cleaned)

    raw_blocks = [chunk.strip() for chunk in re.split(r"\n\s*\n+", cleaned) if chunk.strip()]
    paragraphs = _dedupe_paragraphs(
        raw_blocks,
        title=title,
        min_chars=min_chars,
        max_paragraphs=max_paragraphs,
    )
    if not paragraphs and allow_short_fallback:
        fallback = _clean_html_text(markup)
        if fallback and not _is_junk_paragraph(fallback):
            paragraphs = [fallback]
    return paragraphs


class _ArticleBodyExtractor(HTMLParser):
    VOID_TAGS = frozenset({
        "area", "base", "br", "col", "embed", "hr", "img", "input",
        "link", "meta", "param", "source", "track", "wbr",
    })
    SKIP_TAGS = frozenset({
        "script", "style", "noscript", "svg", "iframe", "nav", "footer",
        "aside", "form", "figcaption", "template", "button",
    })
    SKIP_CLASS_ID_RE = re.compile(
        r"(?:^|[\s_-])(?:cookie|consent|gdpr|comments?|respond|sidebar|widget|related|inline-related|"
        r"share|social|newsletter|subscribe|breadcrumb|menu|navbar|popup|modal|banner|author-bio|"
        r"post-nav|pagination|tags-list|entry-meta|article-meta|news-card)(?:$|[\s_-])",
        re.I,
    )
    BODY_CONTAINER_RE = re.compile(
        r"(?:^|\s)(?:news-article-body|entry-content|post-content|article-content|article-body|"
        r"story-body|td-post-content|single-content|post_content|content-body|arttext|news-text|prose)(?:\s|$)",
        re.I,
    )
    LEAD_CLASS_RE = re.compile(
        r"(?:^|\s)(?:news-article-lead|article-lead|article-opening|entry-lead|post-lead)(?:\s|$)",
        re.I,
    )
    ARTP_CLASS_RE = re.compile(r"(?:^|\s)artp(?:\s|$)", re.I)

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self._stack: list[dict] = []
        self._skip_depth = 0
        self._header_depth = 0
        self._main_depth = 0
        self._body_container_id = 0
        self._active_body_ids: list[int] = []
        self._article_id = 0
        self._active_article_ids: list[int] = []

        self._cur_block: dict | None = None
        self._br_run = 0

        self.lead_paragraphs: list[str] = []
        self.artp_paragraphs: list[str] = []
        self.body_containers: dict[int, list[str]] = {}
        self.articles: dict[int, list[str]] = {}
        self.main_paragraphs: list[str] = []
        self.page_paragraphs: list[str] = []

    def _flush_block(self) -> None:
        if self._cur_block is None:
            return
        text = _clean_paragraph_text("".join(self._cur_block["parts"]))
        meta = self._cur_block
        self._cur_block = None
        self._br_run = 0
        if not text or len(text) < 28 or _is_junk_paragraph(text):
            return
        if meta["is_lead"]:
            self.lead_paragraphs.append(text)
            return
        if meta["is_artp"]:
            self.artp_paragraphs.append(text)
        if meta["body_id"]:
            self.body_containers.setdefault(meta["body_id"], []).append(text)
        if meta["article_id"]:
            self.articles.setdefault(meta["article_id"], []).append(text)
        if meta["in_main"]:
            self.main_paragraphs.append(text)
        if not meta["in_header"]:
            self.page_paragraphs.append(text)

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]):
        tag = tag.lower()
        attr_map = {k.lower(): (v or "") for k, v in attrs}
        cls = attr_map.get("class", "")
        el_id = attr_map.get("id", "")
        ident = f"{cls} {el_id}".strip()

        if tag == "br":
            if self._cur_block is not None:
                self._br_run += 1
                if self._br_run >= 2:
                    meta = dict(self._cur_block)
                    self._flush_block()
                    meta["parts"] = []
                    self._cur_block = meta
                else:
                    self._cur_block["parts"].append(" ")
            return

        if tag in self.VOID_TAGS:
            return

        self._br_run = 0
        is_lead = tag == "p" and bool(self.LEAD_CLASS_RE.search(cls))
        is_skip = (
            tag in self.SKIP_TAGS
            or (bool(ident) and bool(self.SKIP_CLASS_ID_RE.search(ident)) and not is_lead)
        )
        is_body_container = not is_skip and tag in ("div", "section", "article") and bool(self.BODY_CONTAINER_RE.search(ident))
        is_article = not is_skip and tag == "article"

        if is_skip:
            self._skip_depth += 1
        if tag == "header":
            self._header_depth += 1
        if tag == "main":
            self._main_depth += 1
        if is_body_container:
            self._body_container_id += 1
            self._active_body_ids.append(self._body_container_id)
        if is_article:
            self._article_id += 1
            self._active_article_ids.append(self._article_id)

        self._stack.append({
            "tag": tag,
            "skip": is_skip,
            "header": tag == "header",
            "main": tag == "main",
            "body_container": is_body_container,
            "article": is_article,
        })

        if self._skip_depth > 0:
            return
        if self._header_depth > 0 and not is_lead:
            return

        if tag in ("p", "li", "blockquote"):
            self._flush_block()
            self._cur_block = {
                "tag": tag,
                "parts": [],
                "is_lead": is_lead,
                "is_artp": tag == "p" and bool(self.ARTP_CLASS_RE.search(cls)),
                "body_id": self._active_body_ids[0] if self._active_body_ids else 0,
                "article_id": self._active_article_ids[0] if self._active_article_ids else 0,
                "in_main": self._main_depth > 0,
                "in_header": self._header_depth > 0,
            }

    def handle_data(self, data: str):
        if self._skip_depth > 0 or self._cur_block is None:
            return
        if data.strip():
            self._br_run = 0
        self._cur_block["parts"].append(data)

    def handle_endtag(self, tag: str):
        tag = tag.lower()
        if tag in self.VOID_TAGS:
            return
        if self._cur_block is not None and tag == self._cur_block["tag"]:
            self._flush_block()
        # Pop matching tag (tolerant to minor HTML imbalance)
        for idx in range(len(self._stack) - 1, -1, -1):
            if self._stack[idx]["tag"] == tag:
                while len(self._stack) > idx:
                    frame = self._stack.pop()
                    if frame["skip"]:
                        self._skip_depth = max(0, self._skip_depth - 1)
                    if frame["header"]:
                        self._header_depth = max(0, self._header_depth - 1)
                    if frame["main"]:
                        self._main_depth = max(0, self._main_depth - 1)
                    if frame["body_container"] and self._active_body_ids:
                        self._active_body_ids.pop()
                    if frame["article"] and self._active_article_ids:
                        self._active_article_ids.pop()
                break


def _best_bucket(buckets: dict[int, list[str]]) -> list[str]:
    best: list[str] = []
    best_len = 0
    for pars in buckets.values():
        total = sum(len(p) for p in pars)
        if total > best_len:
            best = pars
            best_len = total
    return best


def _extract_article_paragraphs_from_page(
    page_html: str | None,
    *,
    title: str = "",
    max_paragraphs: int = 8,
) -> list[str]:
    if not page_html:
        return []
    parser = _ArticleBodyExtractor()
    try:
        parser.feed(page_html)
        parser._flush_block()
    except Exception:
        return _extract_paragraphs_from_html(page_html, title=title, max_paragraphs=max_paragraphs)

    def _chars(pars: list[str]) -> int:
        return sum(len(p) for p in pars)

    best_body = _best_bucket(parser.body_containers)
    best_article = _best_bucket(parser.articles)

    if _chars(parser.artp_paragraphs) >= 150:
        chosen = parser.artp_paragraphs
    elif _chars(best_body) >= 150:
        chosen = parser.lead_paragraphs + best_body
    elif _chars(best_article) >= 150:
        chosen = parser.lead_paragraphs + best_article
    elif _chars(parser.main_paragraphs) >= 150:
        chosen = parser.lead_paragraphs + parser.main_paragraphs
    else:
        chosen = parser.lead_paragraphs + parser.page_paragraphs

    return _dedupe_paragraphs(chosen, title=title, min_chars=28, max_paragraphs=max_paragraphs)


def _decode_html_bytes(raw_bytes: bytes, content_type: str = "") -> str:
    encoding = "utf-8"
    ct_low = (content_type or "").lower()
    if "windows-1251" in ct_low or "cp1251" in ct_low:
        encoding = "windows-1251"
    text = raw_bytes.decode(encoding, errors="replace")
    if encoding == "utf-8":
        head = text[:2048].lower()
        if "charset=windows-1251" in head or 'charset="windows-1251"' in head:
            text = raw_bytes.decode("windows-1251", errors="replace")
    return text


def _fetch_article_paragraphs(url: str, feed_name: str = "", title: str = "", timeout: float = 5.0) -> list[str]:
    norm_url = _normalize_image_url(url)
    if not norm_url:
        return []
    with _ARTICLE_CACHE_LOCK:
        cached = _ARTICLE_PARAGRAPHS_CACHE.get(norm_url)
        if cached is not None:
            return list(cached)

    ua = NEWS_CLIENT_UA if feed_name in ("Enduro21", "Dirt Bike Magazine") else BROWSER_UA
    req = urllib.request.Request(
        norm_url,
        headers={
            "User-Agent": ua,
            "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            ctype = resp.headers.get("Content-Type") or ""
            raw_bytes = resp.read(524_288)
    except urllib.error.HTTPError as err:
        err.close()
        return []
    except Exception:
        return []

    page_html = _decode_html_bytes(raw_bytes, ctype)
    paragraphs = _extract_article_paragraphs_from_page(page_html, title=title, max_paragraphs=8)
    with _ARTICLE_CACHE_LOCK:
        _ARTICLE_PARAGRAPHS_CACHE[norm_url] = list(paragraphs)
    return paragraphs


def _loads_json_with_prefix_strip(raw_bytes: bytes):
    text = raw_bytes.decode("utf-8", errors="replace").lstrip("\ufeff \t\r\n")
    if not text:
        raise ValueError("Пустой JSON-ответ.")
    if text[0] in "[{":
        return json.loads(text)
    stripped = _STRIP_NON_CONTENT_RE.sub("", text).lstrip("\ufeff \t\r\n")
    if stripped and stripped[0] in "[{":
        return json.loads(stripped)
    for marker in ("[", "{"):
        pos = stripped.find(marker) if stripped else -1
        if pos >= 0:
            try:
                return json.loads(stripped[pos:])
            except ValueError:
                pass
    pos = text.find("[")
    if pos >= 0:
        return json.loads(text[pos:])
    raise ValueError("JSON-массив не найден в ответе.")


def _split_sentences(text: str) -> list[str]:
    cleaned = _WS_RE.sub(" ", (text or "").strip())
    if not cleaned:
        return []
    parts = [p.strip() for p in _SENTENCE_SPLIT_RE.split(cleaned) if p.strip()]
    return parts or [cleaned]


def _split_long_paragraph(text: str, max_chars: int = 540, target_chars: int = 340) -> list[str]:
    cleaned = _WS_RE.sub(" ", (text or "").strip())
    if len(cleaned) <= max_chars:
        return [cleaned] if cleaned else []
    sentences = _split_sentences(cleaned)
    if len(sentences) < 2:
        return [cleaned]
    chunks: list[str] = []
    buf: list[str] = []
    buf_len = 0
    for sent in sentences:
        add_len = len(sent) + (1 if buf else 0)
        if buf and buf_len + add_len > target_chars and buf_len >= 160:
            chunks.append(" ".join(buf))
            buf = [sent]
            buf_len = len(sent)
        else:
            buf.append(sent)
            buf_len += add_len
    if buf:
        if chunks and buf_len < 110:
            chunks[-1] = chunks[-1] + " " + " ".join(buf)
        else:
            chunks.append(" ".join(buf))
    return chunks


def _prepare_article_paragraphs(
    paragraphs: list[str],
    *,
    title: str = "",
    max_paragraphs: int = 6,
    max_total_chars: int = 2400,
) -> list[str]:
    expanded: list[str] = []
    for p in paragraphs:
        cleaned = _clean_paragraph_text(p)
        if not cleaned or _is_junk_paragraph(cleaned):
            continue
        expanded.extend(_split_long_paragraph(cleaned))

    deduped = _dedupe_paragraphs(
        expanded,
        title=title,
        min_chars=24,
        max_paragraphs=max_paragraphs + 2,
        max_total_chars=max_total_chars + 400,
    )
    if not deduped:
        return []

    selected: list[str] = []
    total = 0
    for p in deduped:
        if len(p) > 850:
            sentences = _split_sentences(p)
            trimmed: list[str] = []
            tlen = 0
            for sent in sentences:
                if trimmed and tlen + len(sent) + 1 > 750:
                    break
                trimmed.append(sent)
                tlen += len(sent) + 1
            p = " ".join(trimmed) if trimmed else p[:750].rsplit(" ", 1)[0].rstrip(" ,;:-") + "…"
        if selected and len(selected) >= 3 and total + len(p) > max_total_chars:
            break
        selected.append(p)
        total += len(p)
        if len(selected) >= max_paragraphs:
            break
    return selected


def _make_concise_lead(text: str, *, target_min: int = 130, target_max: int = 230) -> str:
    cleaned = _WS_RE.sub(" ", (text or "").strip())
    if not cleaned:
        return ""
    if len(cleaned) <= target_max:
        return cleaned
    sentences = _split_sentences(cleaned)
    chosen: list[str] = []
    cur_len = 0
    for sent in sentences:
        add_len = len(sent) + (1 if chosen else 0)
        if chosen and cur_len + add_len > target_max:
            break
        if not chosen and len(sent) > target_max:
            cut = sent[: target_max - 1].rsplit(" ", 1)[0].rstrip(" ,;:-–—")
            return (cut + "…") if cut else (sent[: target_max - 1].rstrip() + "…")
        chosen.append(sent)
        cur_len += add_len
        if cur_len >= target_min:
            break
    return " ".join(chosen) if chosen else cleaned[: target_max - 1].rsplit(" ", 1)[0].rstrip(" ,;:-–—") + "…"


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


def _normalize_translate_input(text: str) -> str:
    raw = (text or "").replace("\r\n", "\n").replace("\r", "\n").strip()
    if not raw:
        return ""
    if "\n\n" not in raw:
        return _WS_RE.sub(" ", raw).strip()
    blocks = [_WS_RE.sub(" ", block).strip() for block in re.split(r"\n\s*\n+", raw)]
    return "\n\n".join(block for block in blocks if block)


def _normalize_translate_output(text: str, preserve_paragraphs: bool) -> str:
    raw = (text or "").replace("\r\n", "\n").replace("\r", "\n").strip()
    if not raw:
        return ""
    if not preserve_paragraphs:
        return _WS_RE.sub(" ", raw).strip()
    blocks = [_WS_RE.sub(" ", block).strip() for block in re.split(r"\n\s*\n+", raw)]
    return "\n\n".join(block for block in blocks if block)


def translate_to_ru(text: str, source_language: str | None = None) -> str:
    cleaned = _normalize_translate_input(text)
    if not cleaned:
        return ""
    preserve_paragraphs = "\n\n" in cleaned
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
        translated = _normalize_translate_output("".join(parts), preserve_paragraphs)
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
                translated = _normalize_translate_output(translated, preserve_paragraphs)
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


def _repair_moto_russian_translation(original: str, translated: str, context: str) -> str:
    if not _BIKE_WORD.search(original) or not _is_motorcycle_news(f"{context} {original}"):
        return translated

    def replace_word(match: re.Match[str]) -> str:
        replacement = "мотоциклет" + match[1].lower() if match[1] else "мотоцикл" + (match[2] or "").lower()
        return _match_news_word_case(match[0], replacement)

    return _RUSSIAN_BICYCLE_WORD.sub(replace_word, translated)


def _translate_moto_news(text: str, context: str, language: str | None = None) -> str:
    translated = translate_to_ru(_prepare_moto_translation(text, context, language), language)
    return _repair_moto_russian_translation(text, translated, context)


def _translate_paragraphs_to_ru(
    paragraphs: list[str],
    context: str,
    source_language: str | None = None,
) -> list[str]:
    if not paragraphs:
        return []
    originals = [p for p in paragraphs if p and p.strip()]
    if not originals:
        return []
    prepared = [_prepare_moto_translation(p, context, source_language) for p in originals]

    results: list[str | None] = [None] * len(prepared)
    pending_indices: list[int] = []
    for idx, p in enumerate(prepared):
        if _CYRILLIC_RE.search(p) and (source_language is None or len(_CYRILLIC_RE.findall(p)) >= max(6, len(p) // 5)):
            results[idx] = _WS_RE.sub(" ", p).strip()
        else:
            pending_indices.append(idx)

    # Batch non-Cyrillic paragraphs into <= 1150-char chunks separated by \n\n
    batches: list[list[int]] = []
    cur_batch: list[int] = []
    cur_len = 0
    for idx in pending_indices:
        plen = len(prepared[idx])
        if cur_batch and cur_len + 2 + plen > 1150:
            batches.append(cur_batch)
            cur_batch = [idx]
            cur_len = plen
        else:
            cur_batch.append(idx)
            cur_len += (2 if cur_batch[:-1] else 0) + plen
    if cur_batch:
        batches.append(cur_batch)

    for batch in batches:
        if len(batch) == 1:
            idx = batch[0]
            translated = translate_to_ru(prepared[idx], source_language)
            results[idx] = _repair_moto_russian_translation(originals[idx], translated, context)
            continue
        joined = "\n\n".join(prepared[idx] for idx in batch)
        translated = translate_to_ru(joined, source_language)
        split_parts = [part.strip() for part in re.split(r"\n\s*\n+", translated) if part.strip()]
        if len(split_parts) == len(batch):
            for idx, part in zip(batch, split_parts):
                results[idx] = _repair_moto_russian_translation(originals[idx], part, context)
        else:
            for idx in batch:
                part = translate_to_ru(prepared[idx], source_language)
                results[idx] = _repair_moto_russian_translation(originals[idx], part, context)

    out: list[str] = []
    for part in results:
        cleaned = _WS_RE.sub(" ", (part or "").strip())
        if cleaned and _CYRILLIC_RE.search(cleaned):
            out.append(cleaned)
    return out


def _build_summary_and_full_text(
    ru_paragraphs: list[str],
    title_ru: str,
    feed_name: str,
) -> tuple[list[str], list[str]]:
    cleaned_pars = _dedupe_paragraphs(
        ru_paragraphs,
        title=title_ru,
        min_chars=24,
        max_paragraphs=6,
        max_total_chars=2600,
    )
    if not cleaned_pars:
        for p in ru_paragraphs:
            c = _clean_paragraph_text(p)
            if c and _CYRILLIC_RE.search(c) and not _is_junk_paragraph(c):
                cleaned_pars = [c]
                break

    if not cleaned_pars:
        stub = f"Свежий материал из ленты {feed_name}: {title_ru}."
        return [stub], [stub]

    if len(cleaned_pars) == 1 and len(cleaned_pars[0]) >= 340:
        split_pars = _split_long_paragraph(cleaned_pars[0], max_chars=340, target_chars=240)
        if len(split_pars) >= 2:
            cleaned_pars = split_pars[:6]

    full_text = cleaned_pars[:6]
    first = full_text[0]
    lead = _make_concise_lead(first, target_min=135, target_max=230)
    if len(full_text) == 1 and _normalize_compare_text(lead) == _normalize_compare_text(first):
        sentences = _split_sentences(first)
        if len(sentences) >= 2 and len(sentences[0]) >= 45:
            lead = sentences[0]
    summary = [lead] if lead else [first]
    return summary, full_text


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
    prefer_zona_sizes = urlsplit(base_url).hostname in ("zonaenduro.ro", "www.zonaenduro.ro")
    originals: list[str] = []

    def _add(url: str | None) -> None:
        if url and url not in seen:
            seen.add(url)
            candidates.append(url)

    for raw_url in raw_urls:
        norm = _normalize_image_url(raw_url, base_url)
        if not norm:
            continue
        _add(_upgrade_enduro21_image_url(norm))
        original = _upgrade_wp_image_url(norm)
        if prefer_zona_sizes:
            if original:
                originals.append(original)
        else:
            _add(original)
        _add(norm)
    for original in originals:
        _add(original)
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
            content_raw = node.findtext(f"{ns}content") or ""
            summary_raw = node.findtext(f"{ns}summary") or ""
            desc_raw = content_raw or summary_raw
            img_markup = f"{content_raw}\n{summary_raw}"
        else:
            title = _clean_html_text(node.findtext("title"))
            link = (_clean_html_text(node.findtext("link")) or feed_url).strip()
            pub_raw = node.findtext("pubDate")
            content_encoded = node.findtext("{http://purl.org/rss/1.0/modules/content/}encoded") or ""
            description_raw = node.findtext("description") or ""
            content_raw = content_encoded
            summary_raw = description_raw
            desc_raw = content_encoded or description_raw
            img_markup = f"{content_encoded}\n{description_raw}"

        description = _clean_html_text(desc_raw)
        if not title or re.fullmatch(r"\d{1,2}\s+[а-яё]+\s+\d{4}", title, re.IGNORECASE):
            continue
        if _is_promo_or_ad(link, title, description):
            continue
        if topic and not re.search(topic, f"{title} {description}", re.IGNORECASE):
            continue

        paragraphs = _extract_paragraphs_from_html(content_raw, title=title, max_paragraphs=8)
        if not paragraphs:
            paragraphs = _extract_paragraphs_from_html(
                summary_raw,
                title=title,
                max_paragraphs=8,
                allow_short_fallback=True,
            )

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
                "paragraphs": paragraphs,
                "img_candidates": _extract_image_candidates(node, img_markup, link),
            }
        )
        if len(raw_entries) >= limit:
            break
    return raw_entries


def _parse_rss_bridge(
    feed_name: str,
    feed_url: str,
    category: str,
    category_label: str,
    topic: str | None = None,
) -> list[dict]:
    endpoint = "https://api.rss2json.com/v1/api.json?rss_url=" + quote(feed_url, safe="")
    with urllib.request.urlopen(endpoint, timeout=6) as response:
        payload = json.load(response)
    if payload.get("status") != "ok" or not isinstance(payload.get("items"), list):
        raise ValueError("RSS недоступен через JSON")

    slug = re.sub(r"[^a-z0-9]+", "", feed_name.lower())
    items = []
    for entry in payload["items"][:20 if topic else 12]:
        title = _clean_html_text(entry.get("title"))
        link = entry.get("link") or ""
        content_raw = entry.get("content") or ""
        desc_raw = entry.get("description") or ""
        desc_text = _clean_html_text(content_raw or desc_raw)
        if not title or urlsplit(link).scheme != "https" or not entry.get("pubDate"):
            continue
        if _is_promo_or_ad(link, title, desc_text):
            continue
        if topic and not re.search(topic, f"{title} {desc_text}", re.IGNORECASE):
            continue
        paragraphs = _extract_paragraphs_from_html(content_raw, title=title, max_paragraphs=8)
        if not paragraphs:
            paragraphs = _extract_paragraphs_from_html(
                desc_raw,
                title=title,
                max_paragraphs=8,
                allow_short_fallback=True,
            )
        enclosure = entry.get("enclosure")
        images = [
            entry.get("thumbnail"),
            enclosure.get("link") if isinstance(enclosure, dict) else None,
            _extract_img_from_html(content_raw or desc_raw, link),
        ]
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
            "paragraphs": paragraphs,
            "img_candidates": _expand_image_candidates(images, link),
        })
        if len(items) >= 8:
            break
    return items


def _fetch_wp_json(endpoint: str, agent: str, timeout: float = 8.0):
    req = urllib.request.Request(endpoint, headers={"User-Agent": agent, "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as response:
            raw_bytes = response.read(2_500_000)
    except urllib.error.HTTPError as err:
        err.close()
        raise
    return _loads_json_with_prefix_strip(raw_bytes)


def _fetch_wp_post_paragraphs_by_url(url: str, feed_name: str, title: str = "", timeout: float = 5.0) -> list[str]:
    base = PUBLISHER_POSTS.get(feed_name)
    if not base or not url:
        return []
    path_parts = [part for part in urlsplit(url).path.split("/") if part]
    if not path_parts:
        return []
    slug = path_parts[-1]
    if not slug or len(slug) > 200:
        return []
    parsed_base = urlsplit(base)
    if parsed_base.query and "rest_route=" in parsed_base.query:
        endpoint = f"{base}&slug={quote(slug, safe='')}&_fields=content,excerpt"
    else:
        clean_base = parsed_base._replace(query="", fragment="").geturl()
        endpoint = f"{clean_base}?slug={quote(slug, safe='')}&_fields=content,excerpt"
    agent = NEWS_CLIENT_UA if feed_name == "Dirt Bike Magazine" else BROWSER_UA
    try:
        posts = _fetch_wp_json(endpoint, agent, timeout=timeout)
    except Exception:
        return []
    if not isinstance(posts, list) or not posts or not isinstance(posts[0], dict):
        return []
    post = posts[0]
    content_html = (post.get("content") or {}).get("rendered") or ""
    excerpt_html = (post.get("excerpt") or {}).get("rendered") or ""
    paragraphs = _extract_paragraphs_from_html(content_html, title=title, max_paragraphs=8)
    if not paragraphs:
        paragraphs = _extract_paragraphs_from_html(excerpt_html, title=title, max_paragraphs=8, allow_short_fallback=True)
    return paragraphs


def _parse_publisher_posts(
    feed_name: str,
    feed_url: str,
    category: str,
    category_label: str,
    *_extra,
) -> list[dict]:
    base_endpoint = PUBLISHER_POSTS[feed_name]
    fields_with_content = "date_gmt,link,title,excerpt,content,yoast_head_json.og_image,jetpack_featured_media_url,_embedded,_links"
    fields_excerpt_only = "date_gmt,link,title,excerpt,yoast_head_json.og_image,jetpack_featured_media_url,_embedded,_links"
    sep = "&" if "?" in base_endpoint else "?"
    endpoint = f"{base_endpoint}{sep}per_page=12&_embed=wp:featuredmedia&_fields={fields_with_content}"
    agent = NEWS_CLIENT_UA if feed_name == "Dirt Bike Magazine" else BROWSER_UA
    try:
        posts = _fetch_wp_json(endpoint, agent, timeout=8.0)
    except ValueError:
        fallback_endpoint = f"{base_endpoint}{sep}per_page=12&_embed=wp:featuredmedia&_fields={fields_excerpt_only}"
        posts = _fetch_wp_json(fallback_endpoint, agent, timeout=8.0)
    if not isinstance(posts, list):
        raise ValueError("Некорректный ответ API издателя.")
    slug = re.sub(r"[^a-z0-9]+", "", feed_name.lower())
    items = []
    for post in posts:
        link = post.get("link") or ""
        title = _clean_html_text((post.get("title") or {}).get("rendered"))
        published = post.get("date_gmt")
        excerpt_html = (post.get("excerpt") or {}).get("rendered") or ""
        content_html = (post.get("content") or {}).get("rendered") or ""
        excerpt_text = _clean_html_text(excerpt_html)
        paragraphs = _extract_paragraphs_from_html(content_html, title=title, max_paragraphs=8)
        if not paragraphs:
            paragraphs = _extract_paragraphs_from_html(
                excerpt_html,
                title=title,
                max_paragraphs=8,
                allow_short_fallback=True,
            )
        desc_text = excerpt_text or (" ".join(paragraphs) if paragraphs else "")
        if not title or not published or urlsplit(link).netloc != urlsplit(feed_url).netloc:
            continue
        if _is_promo_or_ad(link, title, f"{desc_text} {' '.join(paragraphs[:2])}"):
            continue
        meta = (post.get("yoast_head_json") or {}).get("og_image") or []
        meta_url = meta[0].get("url") if meta and isinstance(meta[0], dict) else None
        embedded_media = (post.get("_embedded") or {}).get("wp:featuredmedia") or []
        media = embedded_media[0] if embedded_media and isinstance(embedded_media[0], dict) else {}
        cover_variants = []
        if feed_name == "Zona Enduro":
            sizes = (media.get("media_details") or {}).get("sizes") or {}
            cover_variants = [(sizes.get(size) or {}).get("source_url") for size in ("ze-article-840", "large")]
        img_candidates = _expand_image_candidates(
            [*cover_variants, media.get("source_url"), meta_url, post.get("jetpack_featured_media_url")],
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
            "paragraphs": paragraphs,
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
            "paragraphs": [],
            "needs_article_fetch": True,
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
            "paragraphs": [desc] if desc else [],
            "needs_article_fetch": True,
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
            "paragraphs": [lead] if lead else [],
            "needs_article_fetch": True,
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
        raw_desc = entry.get("description") or ""
        desc_text = _clean_html_text(raw_desc)
        if item_id is None or not title or not published:
            continue
        link = f"https://rgpmx.ru/news/{item_id}"
        if _is_promo_or_ad(link, title, desc_text):
            continue
        paragraphs = _extract_paragraphs_from_html(
            raw_desc,
            title=title,
            max_paragraphs=8,
            allow_short_fallback=True,
        )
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
            "paragraphs": paragraphs,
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


def _clean_telegram_paragraph(text: str) -> str:
    cleaned = re.sub(r"(?:^|\s)[#@][A-Za-zА-Яа-яЁё0-9_]+", "", text or "")
    cleaned = _WS_RE.sub(" ", cleaned).strip()
    return re.sub(r"\s+([,.;:!?])", r"\1", cleaned)


def _extract_telegram_parts(raw_html: str, min_chars: int) -> tuple[str, str, list[str]] | None:
    text_with_breaks = re.sub(r"(?:<br\s*/?>\s*){2,}", "\n\n", raw_html or "", flags=re.I)
    text_with_breaks = re.sub(r"<br\s*/?>", "\n", text_with_breaks, flags=re.I)
    raw_text = html.unescape(_TAG_RE.sub("", text_with_breaks))
    if not raw_text or _TG_AD_RE.search(raw_text) or _TG_FLUFF_RE.search(raw_text):
        return None
    if _TG_OFFTOPIC_RE.search(raw_text) and not _TG_OFFROAD_GUARD_RE.search(raw_text):
        return None

    clean_lines: list[tuple[str, bool]] = []
    para_break_next = False
    for raw_line in raw_text.splitlines():
        if not raw_line.strip():
            para_break_next = True
            continue
        line = _EMOJI_RE.sub(" ", raw_line)
        line = _WS_RE.sub(" ", line).strip()
        if not line:
            para_break_next = True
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
            clean_lines.append((line, para_break_next))
            para_break_next = False

    if not clean_lines:
        return None
    plain_lines = [line for line, _ in clean_lines]
    full_clean = " ".join(plain_lines)
    if len(full_clean) < min_chars or not _CYRILLIC_RE.search(full_clean):
        return None

    title_line = plain_lines[0].rstrip(":;-–— ")
    body_start = 1
    if (len(title_line) < 18 or (len(title_line) < 30 and title_line.endswith("?"))) and len(plain_lines) > 1:
        sep = " " if title_line.endswith(("?", "!")) else ": "
        title_line = f"{title_line}{sep}{plain_lines[1].rstrip(':;-–— ')}"
        body_start = 2

    title_line = re.sub(r"(?:^|\s)#[A-Za-zА-Яа-яЁё0-9_]+", "", title_line)
    title_line = re.sub(r"@([A-Za-z0-9_]+)", r"\1", title_line)
    title_line = _WS_RE.sub(" ", title_line).strip()

    body_prefix: list[tuple[str, bool]] = []
    if len(title_line) > 115:
        sentence = re.search(r"^(.{28,115}?[.!?])(?:\s|$)", title_line)
        if sentence:
            title = sentence.group(1).strip()
            tail = title_line[len(title):].strip()
            if tail:
                body_prefix.append((tail, True))
        else:
            title = title_line[:112].rsplit(" ", 1)[0].rstrip(" ,.;:!?-–—") + "…"
            body_prefix.append((plain_lines[body_start - 1] if body_start > 1 else title_line, True))
    else:
        title = title_line

    if len(title) < 12 or not _CYRILLIC_RE.search(title):
        return None

    body_entries = body_prefix + clean_lines[body_start:]
    if not body_entries:
        body_entries = clean_lines

    paragraphs: list[str] = []
    for line, is_new_para in body_entries:
        cleaned_line = _clean_telegram_paragraph(line)
        if not cleaned_line:
            continue
        if not paragraphs or is_new_para or len(paragraphs[-1]) >= 120 or len(cleaned_line) >= 100:
            paragraphs.append(cleaned_line)
        else:
            paragraphs[-1] = f"{paragraphs[-1]} {cleaned_line}"

    body = _clean_telegram_paragraph(" ".join(paragraphs))
    if len(body) < 40:
        body = _clean_telegram_paragraph(full_clean)
        paragraphs = [body] if body else []
    return title, body, paragraphs


def _extract_telegram_title_and_body(raw_html: str, min_chars: int) -> tuple[str, str] | None:
    extracted = _extract_telegram_parts(raw_html, min_chars)
    if not extracted:
        return None
    return extracted[0], extracted[1]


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

        extracted = _extract_telegram_parts(text_match.group(1), min_chars)
        if not extracted:
            continue
        title, body, paragraphs = extracted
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
            "paragraphs": paragraphs,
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


def _build_localized_news_item(raw: dict, *, reuse_image: bool = False) -> dict | None:
    headline = raw["title_raw"]
    desc_text = raw.get("desc_text") or ""
    if _is_promo_or_ad(raw.get("link") or "", headline, desc_text):
        return None
    language = _FEED_LANGUAGES.get(raw["feed_name"])
    context = f"{headline} {desc_text}"
    title_ru = _NEWS_TITLE_OVERRIDES.get(raw["id"]) or _translate_moto_news(headline, context, language)
    if not _CYRILLIC_RE.search(title_ru):
        return None

    raw_paragraphs = list(raw.get("paragraphs") or [])
    if not raw_paragraphs and desc_text:
        raw_paragraphs = [desc_text]

    link = raw.get("link") or ""
    total_raw_chars = sum(len(p) for p in raw_paragraphs)
    should_fetch_page = (
        bool(link)
        and link.startswith(("http://", "https://"))
        and "t.me/" not in link.lower()
        and (raw.get("needs_article_fetch") or total_raw_chars < 450)
    )
    if should_fetch_page:
        fetched_paragraphs = _fetch_article_paragraphs(link, raw["feed_name"], title=headline, timeout=5.0)
        fetched_chars = sum(len(p) for p in fetched_paragraphs)
        if fetched_paragraphs and (
            fetched_chars > total_raw_chars + 40
            or (len(fetched_paragraphs) >= 2 and len(raw_paragraphs) < 2)
            or not raw_paragraphs
        ):
            raw_paragraphs = fetched_paragraphs

    source_paragraphs = _prepare_article_paragraphs(
        raw_paragraphs,
        title=headline,
        max_paragraphs=6,
        max_total_chars=2400,
    )
    if not source_paragraphs and desc_text:
        cleaned_desc = _clean_paragraph_text(desc_text)
        if cleaned_desc and not _is_junk_paragraph(cleaned_desc):
            source_paragraphs = [cleaned_desc]

    ru_paragraphs = _translate_paragraphs_to_ru(source_paragraphs, context, language)
    summary_list, full_text_list = _build_summary_and_full_text(ru_paragraphs, title_ru, raw["feed_name"])
    body_override = _NEWS_SUMMARY_OVERRIDES.get(raw["id"])
    if body_override:
        summary_list = [body_override]
        if len(full_text_list) < 2:
            full_text_list = [body_override]

    if _is_promo_or_ad(link, title_ru, " ".join(summary_list + full_text_list[:2])):
        return None

    published_iso, published_ru = _parse_pub_date(raw["pub_raw"])
    if reuse_image:
        proxied_img = ""
        images_list: list[str] = []
    else:
        verified_img = _resolve_verified_image_url(raw["img_candidates"], link)
        if not verified_img and raw["feed_name"] != "Zona Enduro":
            return None
        proxied_img = "./api/img?url=" + quote(verified_img, safe="") if verified_img else ""
        images_list = [proxied_img] if proxied_img else []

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
        "summary": summary_list,
        "fullText": full_text_list,
        "sources": [{"name": raw["feed_name"], "url": link}],
    }


def fetch_live_news(
    force: bool = False,
    *,
    skip_ids: set[str] | None = None,
    reuse_image_ids: set[str] | None = None,
    require_source: bool = False,
    source_status: dict | None = None,
) -> list[dict]:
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
    failed_sources = False
    seen_raw_ids: set[str] = set()
    with ThreadPoolExecutor(max_workers=min(len(LIVE_NEWS_FEEDS), 10)) as feed_pool:
        for feed,batch in zip(LIVE_NEWS_FEEDS,feed_pool.map(_load_feed, LIVE_NEWS_FEEDS)):
            if source_status is not None:
                source_status[feed[0]]=batch is not None
            if batch is None:
                failed_sources = True
                continue
            if not batch:
                continue
            source_reached = True
            for item in batch:
                item_id = item["id"]
                if (skip_ids and item_id in skip_ids) or item_id in seen_raw_ids:
                    continue
                seen_raw_ids.add(item_id)
                raw_entries.append(item)
    if require_source and failed_sources and not source_reached:
        raise SystemExit("Нет материалов для подтверждения обновления при сбое источников.")

    collected: list[dict] = []
    seen_titles: set[str] = set()
    if raw_entries:
        def _build_entry(raw_entry: dict) -> dict | None:
            return _build_localized_news_item(
                raw_entry,
                reuse_image=bool(reuse_image_ids and raw_entry["id"] in reuse_image_ids),
            )

        with ThreadPoolExecutor(max_workers=10) as item_pool:
            for item in item_pool.map(_build_entry, raw_entries):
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
            snapshot = json.load(response)
            items = snapshot["items"]
    except (OSError, ValueError, KeyError) as error:
        raise SystemExit(f"Предыдущий выпуск недоступен. Публикация пропущена: {error}") from error
    if not isinstance(items, list):
        raise SystemExit("Предыдущий выпуск содержит некорректный список новостей.")
    extra = snapshot.get("zonaItems")
    if isinstance(extra, list):
        ids = {item.get("id") for item in items if isinstance(item, dict)}
        items.extend(item for item in extra[:12] if isinstance(item, dict) and
                     str(item.get("id")).startswith("live_zonaenduro_") and item["id"] not in ids)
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


def _is_thin_news_item(item: dict) -> bool:
    if not isinstance(item, dict):
        return False
    if "summary" not in item and "fullText" not in item:
        return False
    urls = [
        src.get("url")
        for src in (item.get("sources") or [])
        if isinstance(src, dict) and src.get("url")
    ]
    if not urls:
        return False
    summary = [str(part).strip() for part in (item.get("summary") or []) if str(part).strip()]
    full_text = [str(part).strip() for part in (item.get("fullText") or []) if str(part).strip()]
    if not full_text:
        return True
    full_joined = " ".join(full_text)
    if _STUB_TEXT_RE.search(full_joined) or any(_STUB_TEXT_RE.search(part) for part in summary):
        return True
    if summary and _normalize_compare_text(" ".join(summary)) == _normalize_compare_text(full_joined):
        return True
    if len(full_text) < 2 and (len(full_joined) < 600 or full_joined.endswith(("…", "[…]", "[...]", "..."))):
        return True
    return False


def _news_content_score(item: dict) -> tuple[int, int, int, int]:
    summary = [str(part).strip() for part in (item.get("summary") or []) if str(part).strip()]
    full_text = [str(part).strip() for part in (item.get("fullText") or []) if str(part).strip()]
    full_joined = " ".join(full_text)
    is_not_stub = 0 if (not full_joined or _STUB_TEXT_RE.search(full_joined)) else 1
    is_not_dup = 0 if (summary and _normalize_compare_text(" ".join(summary)) == _normalize_compare_text(full_joined)) else 1
    return (is_not_stub, is_not_dup, len(full_text), len(full_joined))


def _is_richer_news_content(candidate: dict, existing: dict) -> bool:
    return _news_content_score(candidate) > _news_content_score(existing)


def _backfill_thin_item(item: dict) -> bool:
    sources = [src for src in (item.get("sources") or []) if isinstance(src, dict) and src.get("url")]
    if not sources:
        return False
    url = sources[0]["url"]
    feed_name = sources[0].get("name") or ""
    if not url.startswith(("http://", "https://")) or "t.me/" in url.lower():
        return False

    title = item.get("title") or ""
    paragraphs: list[str] = []
    if feed_name in PUBLISHER_POSTS:
        paragraphs = _fetch_wp_post_paragraphs_by_url(url, feed_name, title=title, timeout=5.0)
    if sum(len(p) for p in paragraphs) < 450:
        html_paragraphs = _fetch_article_paragraphs(url, feed_name, title=title, timeout=5.0)
        if sum(len(p) for p in html_paragraphs) > sum(len(p) for p in paragraphs):
            paragraphs = html_paragraphs
    if not paragraphs:
        return False

    prepared = _prepare_article_paragraphs(paragraphs, title=title, max_paragraphs=6, max_total_chars=2400)
    if not prepared:
        return False

    language = _FEED_LANGUAGES.get(feed_name)
    ru_paragraphs = _translate_paragraphs_to_ru(prepared, title, language)
    if not ru_paragraphs:
        return False

    new_summary, new_full_text = _build_summary_and_full_text(ru_paragraphs, title, feed_name)
    candidate = {"summary": new_summary, "fullText": new_full_text}
    if _is_richer_news_content(candidate, item):
        item["summary"] = new_summary
        item["fullText"] = new_full_text
        return True
    return False


def _zona_title_card(item: dict) -> bytes:
    from io import BytesIO
    from PIL import Image, ImageDraw, ImageFont
    font_path = next((str(f) for f in (
        Path("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"),
        Path("C:/Windows/Fonts/arialbd.ttf"),
        Path("/System/Library/Fonts/Supplemental/Arial Bold.ttf"),
    ) if f.exists()), "DejaVuSans-Bold.ttf")
    canvas = Image.new("RGB", (1200, 675), "#11171d")
    draw = ImageDraw.Draw(canvas)
    accent = ("#ff6839", "#c4ee53", "#63ceff")[int(hashlib.sha256(item["id"].encode()).hexdigest()[:2], 16) % 3]
    for x in range(600, 1650, 30):
        draw.line((x, 0, x-390, 675), fill="#202830", width=4)
    draw.polygon([(1040,675),(1200,398),(1200,675)], fill=accent)
    font = partial(ImageFont.truetype, font_path)
    draw.text((78,92), "ZONA ENDURO", font=font(36), fill=accent)
    stamp = ".".join(reversed(item.get("publishedIso","")[:10].split("-")))
    draw.text((1120,96), stamp, font=font(30), anchor="ra", fill="#c4cbd0")
    for size in (68,60,52,44,38):
        face = font(size)
        lines = [""]
        for word in item["title"][:220].split():
            line = (lines[-1]+" "+word).strip()
            if lines[-1] and draw.textlength(line, font=face)>1020:
                lines.append(word)
            else:
                lines[-1]=line
        if len(lines)*size*1.25 <= 330:
            break
    for i, line in enumerate(lines[:6]):
        while draw.textlength(line, font=face)>1020:
            line = line[:-2]+"…"
        draw.text((76,188+int(i*size*1.25)),line,font=face,fill="#f6f7fa")
    draw.text((80,545),"ENDURO  /  PULSE",font=font(26),fill=accent)
    out = BytesIO()
    canvas.save(out,format="JPEG",quality=90)
    return out.getvalue()


def classify_news(item: dict) -> None:
    if item.get("manualCategory") or item.get("editorial"):
        return
    title = item.get("title", "")
    if re.search(r"мотобот|мотошлем|экипиров|мотоперчат|очки |очков |джерси|мотокуртк|fxr.*(?:helium|podium)|топливн\w* бак|\bбак(?:а|и)?\b.*(?:rtech|tenere|ténéré)|rtech.*\bбак|fuel tank", title, re.I):
        item.update(category="gear_parts", categoryLabel="Экип и запчасти")
    elif re.search(r"анонс гонки|этап чемпионата|стартует гонка", title, re.I):
        item.update(category="tournaments", categoryLabel="Турниры")
    elif re.search(r"тест-драйв|обзор (?:нового |мотоцикла |эндуро |ktm|yamaha|honda)", title, re.I):
        item.update(category="new_bikes", categoryLabel="Новые байки")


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

    thin_prev_ids = {item["id"] for item in previous if _is_thin_news_item(item)}
    rich_prev_ids = {item["id"] for item in previous if item["id"] not in thin_prev_ids}
    retry = {item["id"] for item in previous if item.get("coverKind") == "editorial"}
    rich_prev_ids -= retry
    thin_prev_ids -= retry
    fetch_kwargs: dict = {"force": True, "skip_ids": rich_prev_ids, "require_source": True}
    if thin_prev_ids:
        fetch_kwargs["reuse_image_ids"] = thin_prev_ids
    status = {}
    items = [dict(item) for item in fetch_live_news(source_status=status,**fetch_kwargs)]
    checked_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    if not items and not previous:
        raise SystemExit("Не удалось собрать новости на русском. Публикация пропущена.")

    output.parent.mkdir(parents=True, exist_ok=True)
    extensions = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif"}
    pending_files: dict[str, bytes] = {}

    by_id = {item["id"]: dict(item) for item in previous}
    by_url = {
        src.get("url"): item["id"]
        for item in by_id.values()
        for src in (item.get("sources") or [])
        if isinstance(src, dict) and src.get("url")
    }
    seen_titles = {(item.get("title") or "").strip().lower() for item in by_id.values()}
    seen_urls = set(by_url.keys())
    for item in items:
        if _is_item_promo_or_ad(item):
            continue
        item_title = (item.get("title") or "").strip().lower()
        item_urls = {
            src.get("url")
            for src in (item.get("sources") or [])
            if isinstance(src, dict) and src.get("url")
        }
        old = by_id.get(item["id"])
        if not old:
            matched_id = next((by_url[u] for u in item_urls if u in by_url), None)
            if matched_id:
                old = by_id.get(matched_id)
        if old:
            if not old.get("editorial") and _is_richer_news_content(item, old):
                old["summary"] = item["summary"]
                old["fullText"] = item["fullText"]
            if old["id"] not in retry or not item.get("image"):
                continue
            item["id"] = old["id"]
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
        if not item.get("image") and not old and item["id"].startswith("live_zonaenduro_"):
            try:
                card = _zona_title_card(item)
            except (ImportError, OSError) as exc:
                print(f"Zona Enduro — ошибка генерации обложки {exc}", flush=True)
                continue
            if _is_acceptable_image(card):
                name = f"{item['id']}-{hashlib.sha256(card).hexdigest()[:12]}.jpg"
                pending_files[name] = card
                item["coverKind"] = "editorial"
                item["image"] = "./assets/live-news/" + name
                item["images"] = [item["image"]]
        if not item.get("image"):
            continue
        if old:
            item = dict(old, image=item["image"], images=item["images"])
            item.pop("coverKind", None)
        by_id[item["id"]] = item
        seen_titles.add(item_title)
        seen_urls.update(item_urls)
        for u in item_urls:
            by_url[u] = item["id"]

    items = _select_balanced_news(list(by_id.values()))
    # Preserve the publisher's 12 most recent verified covers even outside the main feed.
    zona = sorted((item for item in by_id.values()
                   if item["id"].startswith("live_zonaenduro_")
                   and (item.get("image") or "").startswith("./assets/live-news/")),
                  key=lambda item: item.get("publishedIso", ""), reverse=True)[:12]
    main_ids = {item["id"] for item in items}
    extra = [item for item in zona if item["id"] not in main_ids]
    cards = sum(i.get("coverKind") == "editorial" for i in zona)
    print(f"Zona Enduro — фото {len(zona)-cards}, редакционных {cards}, проверено обложек {len(zona)}, дополнительно к ленте {len(extra)}", flush=True)
    still_thin = [item for item in items if _is_thin_news_item(item)]
    if still_thin:
        with ThreadPoolExecutor(max_workers=min(len(still_thin), 8)) as backfill_pool:
            upgraded_count = sum(1 for ok in backfill_pool.map(_backfill_thin_item, still_thin) if ok)
        if upgraded_count:
            print(f"Дообогащено ранее опубликованных новостей: {upgraded_count}/{len(still_thin)}", flush=True)

    for item in items + extra:
        if item["id"] in _NEWS_TITLE_OVERRIDES:
            item["title"] = _NEWS_TITLE_OVERRIDES[item["id"]]
        if item.get("category") == "ru_scene":
            item["region"] = "РФ"
        body_override = _NEWS_SUMMARY_OVERRIDES.get(item["id"])
        for field in ("summary", "fullText"):
            if body_override and (field == "summary" or not (isinstance(item.get("fullText"), list) and len(item["fullText"]) >= 2)):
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

    for item in items:
        classify_news(item)
    prior = {}
    if output.is_file():
        try:
            prior = json.loads(output.read_text(encoding="utf-8")).get("sourceSuccess",{})
        except (ValueError,OSError,AttributeError):
            pass
    successes = {name:checked_at if ok else prior.get(name) for name,ok in status.items()}
    snapshot = {"zonaItems":extra,"sourceSuccess":successes,"lastSuccessAt":checked_at,"attemptedAt":checked_at,"checkedAt": checked_at, "buildRunId": os.environ.get("GITHUB_RUN_ID"), "items": items}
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
