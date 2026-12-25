"""Вспомогательные функции экспорта: чтение прошлого снимка, проверка обложек, баланс и дообогащение."""

from pathlib import Path
from urllib.parse import urljoin, urlsplit
import hashlib
import json
import re
import urllib.request

from atomic_io import atomic_write_bytes

from .article_parser import _fetch_article_paragraphs
from .compat import resolve
from .config import (
    EXPORT_MIN_RU_NEWS,
    EXPORT_NEWS_LIMIT,
    MAX_IMAGE_BYTES,
    PUBLISHER_POSTS,
    _FEED_LANGUAGES,
)
from .images import _is_acceptable_image
from .rss_parsers import _fetch_wp_post_paragraphs_by_url
from .text_utils import (
    _STUB_TEXT_RE,
    _normalize_compare_text,
    _prepare_article_paragraphs,
)
from .translation import _build_summary_and_full_text, _translate_paragraphs_to_ru


_MAX_PREVIOUS_FEED_BYTES = 10 * 1024 * 1024


def _read_previous_news(previous_feed: str) -> list[dict]:
    parsed = urlsplit(str(previous_feed or ""))
    if parsed.scheme not in ("http", "https", "file"):
        raise SystemExit(f"Предыдущий выпуск недоступен. Неподдерживаемая схема: {parsed.scheme or 'empty'}")
    try:
        with urllib.request.urlopen(previous_feed, timeout=9) as response:
            raw = response.read(_MAX_PREVIOUS_FEED_BYTES + 1)
        if len(raw) > _MAX_PREVIOUS_FEED_BYTES:
            raise ValueError("previous feed exceeds size limit")
        snapshot = json.loads(raw.decode("utf-8-sig"))
        if not isinstance(snapshot, dict):
            raise ValueError("previous feed root must be object")
        items = snapshot["items"]
    except (OSError, ValueError, KeyError) as error:
        raise SystemExit(f"Предыдущий выпуск недоступен. Публикация пропущена: {error}") from error
    if not isinstance(items, list):
        raise SystemExit("Предыдущий выпуск содержит некорректный список новостей.")
    extra = snapshot.get("zonaItems")
    if isinstance(extra, list):
        ids = {item.get("id") for item in items if isinstance(item, dict)}
        items.extend(
            item
            for item in extra[:12]
            if isinstance(item, dict)
            and str(item.get("id")).startswith("live_zonaenduro_")
            and item["id"] not in ids
        )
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
    data = resolve("_load_verified_previous_cover", _load_verified_previous_cover)(previous_feed, image_dir, image)
    if data is None:
        raise SystemExit(f"Обложка предыдущего выпуска не прошла проверку: {image}")
    asset = image_dir / match[1]
    if not asset.is_file():
        atomic_write_bytes(asset, data)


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
    publisher_posts = resolve("PUBLISHER_POSTS", PUBLISHER_POSTS)
    fetch_wp_post = resolve("_fetch_wp_post_paragraphs_by_url", _fetch_wp_post_paragraphs_by_url)
    fetch_article = resolve("_fetch_article_paragraphs", _fetch_article_paragraphs)
    translate_paragraphs = resolve("_translate_paragraphs_to_ru", _translate_paragraphs_to_ru)
    if feed_name in publisher_posts:
        paragraphs = fetch_wp_post(url, feed_name, title=title, timeout=5.0)
    if sum(len(p) for p in paragraphs) < 450:
        html_paragraphs = fetch_article(url, feed_name, title=title, timeout=5.0)
        if sum(len(p) for p in html_paragraphs) > sum(len(p) for p in paragraphs):
            paragraphs = html_paragraphs
    if not paragraphs:
        return False

    prepared = _prepare_article_paragraphs(paragraphs, title=title, max_paragraphs=6, max_total_chars=2400)
    if not prepared:
        return False

    language = _FEED_LANGUAGES.get(feed_name)
    ru_paragraphs = translate_paragraphs(prepared, title, language)
    if not ru_paragraphs:
        return False

    new_summary, new_full_text = _build_summary_and_full_text(ru_paragraphs, title, feed_name)
    candidate = {"summary": new_summary, "fullText": new_full_text}
    if _is_richer_news_content(candidate, item):
        item["summary"] = new_summary
        item["fullText"] = new_full_text
        return True
    return False
