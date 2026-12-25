"""Парсеры HTML-индексов и JSON-лент: Enduro21, All-Moto-MX, Мотогонки.РУ и RGP MX."""

from datetime import datetime, timezone
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit
import hashlib
import html
import json
import re
import urllib.request

from .config import BROWSER_UA, NEWS_CLIENT_UA
from .images import _expand_image_candidates, _extract_img_from_html, _normalize_image_url
from .text_utils import (
    _RU_ROAD_EXCLUDE_RE,
    _WS_RE,
    _clean_html_text,
    _extract_paragraphs_from_html,
    _feed_slug,
    _is_promo_or_ad,
)

_ALL_MOTO_CARD_RE = re.compile(r'<article\b[^>]*class="[^"]*news-card[^"]*"[^>]*>([\s\S]*?)</article>', re.I)
_MOTOGONKI_CARD_RE = re.compile(
    r'<a\s+href="(/(?:mx|offroad)/(\d{2})-(\d{2})-(\d{4})_[^"]+\.html)"[^>]*title="([^"]*)"[^>]*>'
    r"(?:(?!<a\s+href=\"/(?:mx|offroad)/\d{2}-\d{2}-\d{4}_)[\s\S]){0,600}?background-image:url\('([^']+)'\)"
    r'(?:(?!<a\s+href="/(?:mx|offroad)/\d{2}-\d{2}-\d{4}_)[\s\S]){0,1200}?<p\s+class="titlenewstext23">([\s\S]*?)</p>',
    re.I,
)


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
        if preview and ".." not in preview and re.fullmatch(r"[A-Za-z0-9_.-]+", preview):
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
        raw = response.read(2_500_001)
    if len(raw) > 2_500_000:
        raise ValueError("Ответ API RGP MX превышает допустимый размер.")
    payload = json.loads(raw.decode("utf-8-sig"))
    return _parse_rgpmx_payload(payload, feed_name, category, category_label)
