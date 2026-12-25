"""Локализация отдельных материалов, параллельный сбор лент и классификация новостей."""

from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote
import re
import sys
import time

from .article_parser import _fetch_article_paragraphs
from .compat import resolve
from .config import (
    LIVE_NEWS_CACHE_TTL_SEC,
    LIVE_NEWS_FEEDS,
    PUBLISHER_POSTS,
    RSS_BRIDGE_FEEDS,
    TELEGRAM_NEWS_CHANNELS,
    _FEED_LANGUAGES,
    _LIVE_NEWS_CACHE,
    _LIVE_NEWS_LOCK,
    _NEWS_SUMMARY_OVERRIDES,
    _NEWS_TITLE_OVERRIDES,
)
from .html_sources import _load_all_moto_mx, _load_enduro21, _load_motogonki, _load_rgpmx
from .images import _resolve_verified_image_url
from .rss_parsers import _parse_publisher_posts, _parse_rss_bridge, _parse_rss_raw_entries
from .telegram_sources import _load_telegram_channel
from .text_utils import (
    _CYRILLIC_RE,
    _clean_paragraph_text,
    _is_junk_paragraph,
    _is_promo_or_ad,
    _parse_pub_date,
    _prepare_article_paragraphs,
)
from .translation import (
    _build_summary_and_full_text,
    _translate_moto_news,
    _translate_paragraphs_to_ru,
)


def _build_localized_news_item(raw: dict, *, reuse_image: bool = False) -> dict | None:
    headline = raw["title_raw"]
    desc_text = raw.get("desc_text") or ""
    link = raw.get("link") or ""
    if _is_promo_or_ad(link, headline, desc_text):
        return None
    language = _FEED_LANGUAGES.get(raw["feed_name"])
    title_overrides = resolve("_NEWS_TITLE_OVERRIDES", _NEWS_TITLE_OVERRIDES)
    summary_overrides = resolve("_NEWS_SUMMARY_OVERRIDES", _NEWS_SUMMARY_OVERRIDES)
    fetch_article = resolve("_fetch_article_paragraphs", _fetch_article_paragraphs)
    translate_moto = resolve("_translate_moto_news", _translate_moto_news)
    translate_paragraphs = resolve("_translate_paragraphs_to_ru", _translate_paragraphs_to_ru)
    resolve_image = resolve("_resolve_verified_image_url", _resolve_verified_image_url)

    raw_paragraphs = list(raw.get("paragraphs") or [])
    if not raw_paragraphs and desc_text:
        raw_paragraphs = [desc_text]

    total_raw_chars = sum(len(p) for p in raw_paragraphs)
    should_fetch_page = (
        bool(link)
        and link.startswith(("http://", "https://"))
        and "t.me/" not in link.lower()
        and (raw.get("needs_article_fetch") or total_raw_chars < 450)
    )
    if should_fetch_page:
        fetched_paragraphs = fetch_article(link, raw["feed_name"], title=headline, timeout=5.0)
        fetched_chars = sum(len(p) for p in fetched_paragraphs)
        if fetched_paragraphs and (
            fetched_chars > total_raw_chars + 40
            or (len(fetched_paragraphs) >= 2 and len(raw_paragraphs) < 2)
            or not raw_paragraphs
        ):
            raw_paragraphs = fetched_paragraphs

    context = f"{headline} {desc_text}".strip()
    if not desc_text and raw_paragraphs:
        context = f"{context} {' '.join(raw_paragraphs[:2])}".strip()

    title_ru = title_overrides.get(raw["id"]) or translate_moto(headline, context, language)
    if not _CYRILLIC_RE.search(title_ru):
        return None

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

    ru_paragraphs = translate_paragraphs(source_paragraphs, context, language)
    summary_list, full_text_list = _build_summary_and_full_text(ru_paragraphs, title_ru, raw["feed_name"])
    body_override = summary_overrides.get(raw["id"])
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
        verified_img = resolve_image(raw["img_candidates"], link)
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
    live_cache = resolve("_LIVE_NEWS_CACHE", _LIVE_NEWS_CACHE)
    now = time.monotonic()
    with _LIVE_NEWS_LOCK:
        if not force and live_cache["items"] and (now - live_cache["ts"]) < LIVE_NEWS_CACHE_TTL_SEC:
            return list(live_cache["items"])

    feeds = resolve("LIVE_NEWS_FEEDS", LIVE_NEWS_FEEDS)
    tg_channels = resolve("TELEGRAM_NEWS_CHANNELS", TELEGRAM_NEWS_CHANNELS)
    publisher_posts = resolve("PUBLISHER_POSTS", PUBLISHER_POSTS)
    rss_bridge_feeds = resolve("RSS_BRIDGE_FEEDS", RSS_BRIDGE_FEEDS)

    load_enduro21 = resolve("_load_enduro21", _load_enduro21)
    load_all_moto_mx = resolve("_load_all_moto_mx", _load_all_moto_mx)
    load_motogonki = resolve("_load_motogonki", _load_motogonki)
    load_rgpmx = resolve("_load_rgpmx", _load_rgpmx)
    load_telegram = resolve("_load_telegram_channel", _load_telegram_channel)
    parse_publisher = resolve("_parse_publisher_posts", _parse_publisher_posts)
    parse_rss_bridge = resolve("_parse_rss_bridge", _parse_rss_bridge)
    parse_rss_raw = resolve("_parse_rss_raw_entries", _parse_rss_raw_entries)
    build_item = resolve("_build_localized_news_item", _build_localized_news_item)

    raw_entries: list[dict] = []

    def _load_feed(feed_tuple):
        try:
            feed_name = feed_tuple[0]
            if feed_name == "Enduro21":
                items = load_enduro21(*feed_tuple)
                print(f"Сайт Enduro21: {len(items)} материалов", flush=True)
                return items
            if feed_name == "All-Moto-MX":
                items = load_all_moto_mx(*feed_tuple)
                print(f"Сайт All-Moto-MX: {len(items)} материалов", flush=True)
                return items
            if feed_name == "Мотогонки.РУ":
                items = load_motogonki(*feed_tuple)
                print(f"Сайт Мотогонки.РУ: {len(items)} материалов", flush=True)
                return items
            if feed_name == "RGP MX":
                items = load_rgpmx(*feed_tuple)
                print(f"API RGP MX: {len(items)} материалов", flush=True)
                return items
            if feed_name in tg_channels:
                items = load_telegram(*feed_tuple)
                print(f"Telegram {feed_name}: {len(items)} материалов", flush=True)
                return items
            if feed_name in publisher_posts:
                try:
                    items = parse_publisher(*feed_tuple)
                    print(f"API {feed_name}: {len(items)} материалов", flush=True)
                    return items
                except (OSError, ValueError) as error:
                    print(f"API {feed_name}: {error}", file=sys.stderr, flush=True)
            if feed_tuple[1] in rss_bridge_feeds:
                try:
                    items = parse_rss_bridge(*feed_tuple)
                except (OSError, ValueError) as error:
                    print(f"RSS {feed_name} (JSON): {error}", file=sys.stderr, flush=True)
                    items = parse_rss_raw(*feed_tuple)
            else:
                items = parse_rss_raw(*feed_tuple)
            print(f"RSS {feed_name}: {len(items)} материалов", flush=True)
            return items
        except Exception as error:
            print(f"RSS {feed_tuple[0]}: {error}", file=sys.stderr, flush=True)
            return None

    source_reached = False
    failed_sources = False
    seen_raw_ids: set[str] = set()
    with ThreadPoolExecutor(max_workers=min(max(len(feeds), 1), 10)) as feed_pool:
        for feed, batch in zip(feeds, feed_pool.map(_load_feed, feeds)):
            if source_status is not None:
                source_status[feed[0]] = batch is not None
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
            return build_item(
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
            live_cache["ts"] = time.monotonic()
            live_cache["items"] = collected
            return list(collected)
        if force or skip_ids is not None:
            return []
        return list(live_cache["items"])


def classify_news(item: dict) -> None:
    if item.get("manualCategory") or item.get("editorial"):
        return
    title = item.get("title", "")
    if re.search(
        r"мотобот|мотошлем|экипиров|мотоперчат|очки |очков |джерси|мотокуртк|"
        r"fxr.*(?:helium|podium)|топливн\w* бак|\bбак(?:а|и)?\b.*(?:rtech|tenere|ténéré)|"
        r"rtech.*\bбак|fuel tank",
        title,
        re.I,
    ):
        item.update(category="gear_parts", categoryLabel="Экип и запчасти")
    elif re.search(r"анонс гонки|этап чемпионата|стартует гонка", title, re.I):
        item.update(category="tournaments", categoryLabel="Турниры")
    elif re.search(r"тест-драйв|обзор (?:нового |мотоцикла |эндуро |ktm|yamaha|honda)", title, re.I):
        item.update(category="new_bikes", categoryLabel="Новые байки")
