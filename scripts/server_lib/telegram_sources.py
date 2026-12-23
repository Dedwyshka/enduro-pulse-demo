"""Парсер публичных веб-превью Telegram-каналов новостей (t.me/s/<channel>)."""

import hashlib
import html
import re
import urllib.request

from .compat import resolve
from .config import BROWSER_UA, TELEGRAM_NEWS_CHANNELS
from .images import _normalize_image_url
from .text_utils import (
    _CYRILLIC_RE,
    _EMOJI_RE,
    _TAG_RE,
    _TG_AD_RE,
    _TG_CTA_LINE_RE,
    _TG_FLUFF_RE,
    _TG_OFFROAD_GUARD_RE,
    _TG_OFFTOPIC_RE,
    _WS_RE,
    _is_promo_or_ad,
)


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
    cfg = resolve("TELEGRAM_NEWS_CHANNELS", TELEGRAM_NEWS_CHANNELS)[feed_name]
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
