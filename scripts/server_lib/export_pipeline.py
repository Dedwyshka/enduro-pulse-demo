"""Экспорт итогового снимка live-news.json и локальных обложек."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
import hashlib
import json
import os

from atomic_io import atomic_write_bytes, atomic_write_text
from .compat import resolve
from .config import _NEWS_SUMMARY_OVERRIDES, _NEWS_TITLE_OVERRIDES
from .export_helpers import (  # noqa: F401
    _backfill_thin_item,
    _copy_previous_cover,
    _is_richer_news_content,
    _is_thin_news_item,
    _load_verified_previous_cover,
    _news_content_score,
    _read_previous_news,
    _select_balanced_news,
)
from .images import (
    _is_acceptable_image,
    _sniff_image_mime,
    _zona_title_card,
    fetch_proxied_image,
)
from .news_pipeline import classify_news, fetch_live_news
from .news_dedupe import (
    _dedupe_news_stories,
    _is_duplicate_story,
    _prune_missing_local_covers,
)
from .news_quality import _sanitize_news_ru_text
from .text_utils import _VC_SHORTCODE_RE, _WS_RE, _is_item_promo_or_ad


def export_news(output: Path, previous_feed: str | None = None) -> None:
    read_prev = resolve("_read_previous_news", _read_previous_news)
    load_prev_cover = resolve("_load_verified_previous_cover", _load_verified_previous_cover)
    fetch_live = resolve("fetch_live_news", fetch_live_news)
    fetch_img = resolve("fetch_proxied_image", fetch_proxied_image)
    make_zona_card = resolve("_zona_title_card", _zona_title_card)
    select_balanced = resolve("_select_balanced_news", _select_balanced_news)
    backfill_thin = resolve("_backfill_thin_item", _backfill_thin_item)
    classify = resolve("classify_news", classify_news)
    title_overrides = resolve("_NEWS_TITLE_OVERRIDES", _NEWS_TITLE_OVERRIDES)
    summary_overrides = resolve("_NEWS_SUMMARY_OVERRIDES", _NEWS_SUMMARY_OVERRIDES)

    image_dir = output.parent / "live-news"
    raw_previous = read_prev(previous_feed) if previous_feed else []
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
                    pool.map(lambda img: load_prev_cover(previous_feed, image_dir, img), prev_cover_paths),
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
            item["image"] = ""
            item["images"] = []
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
    items = [dict(item) for item in fetch_live(source_status=status, **fetch_kwargs)]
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
            result = fetch_img(url) if url else None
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
                card = make_zona_card(item)
            except (ImportError, OSError) as exc:
                print(f"Zona Enduro — ошибка генерации обложки {exc}", flush=True)
                card = b""
            if card and _is_acceptable_image(card):
                name = f"{item['id']}-{hashlib.sha256(card).hexdigest()[:12]}.jpg"
                pending_files[name] = card
                item["coverKind"] = "editorial"
                item["image"] = "./assets/live-news/" + name
                item["images"] = [item["image"]]
        if not item.get("image"):
            item["image"] = ""
            item["images"] = []
        if old:
            item = dict(old, image=item["image"], images=item["images"])
            item.pop("coverKind", None)
        by_id[item["id"]] = item
        seen_titles.add(item_title)
        seen_urls.update(item_urls)
        for u in item_urls:
            by_url[u] = item["id"]

    deduped_all = _dedupe_news_stories(list(by_id.values()))
    items = select_balanced(deduped_all)
    zona = sorted(
        (
            item
            for item in deduped_all
            if item["id"].startswith("live_zonaenduro_")
            and (item.get("image") or "").startswith("./assets/live-news/")
        ),
        key=lambda item: item.get("publishedIso", ""),
        reverse=True,
    )[:12]
    main_ids = {item["id"] for item in items}
    extra = [
        item for item in zona
        if item["id"] not in main_ids and not any(_is_duplicate_story(item, m) for m in items)
    ]
    cards = sum(i.get("coverKind") == "editorial" for i in zona)
    print(
        f"Zona Enduro — фото {len(zona) - cards}, редакционных {cards}, "
        f"проверено обложек {len(zona)}, дополнительно к ленте {len(extra)}",
        flush=True,
    )
    still_thin = [item for item in items if not item.get("editorial") and _is_thin_news_item(item)]
    if still_thin:
        with ThreadPoolExecutor(max_workers=min(len(still_thin), 8)) as backfill_pool:
            upgraded_count = sum(1 for ok in backfill_pool.map(backfill_thin, still_thin) if ok)
        if upgraded_count:
            print(f"Дообогащено ранее опубликованных новостей: {upgraded_count}/{len(still_thin)}", flush=True)

    for item in items + extra:
        if item["id"] in title_overrides:
            item["title"] = title_overrides[item["id"]]
        elif isinstance(item.get("title"), str) and not item.get("editorial"):
            ctx_blob = " ".join(str(p) for p in (item.get("summary") or []) if p)
            item["title"] = _sanitize_news_ru_text(item["title"], context=ctx_blob, is_title=True)
        body_override = summary_overrides.get(item["id"])
        for field in ("summary", "fullText"):
            if body_override and (
                field == "summary"
                or not (isinstance(item.get("fullText"), list) and len(item["fullText"]) >= 2)
            ):
                item[field] = [body_override]
            elif isinstance(item.get(field), list):
                cleaned_parts = [
                    _sanitize_news_ru_text(
                        _WS_RE.sub(" ", _VC_SHORTCODE_RE.sub(" ", str(p))).strip(),
                        context=str(item.get("title") or ""),
                    )
                    for p in item[field]
                ]
                item[field] = [p for p in cleaned_parts if p] or [item["title"]]
        img = item.get("image") or ""
        if img.startswith("./assets/live-news/"):
            name = img.removeprefix("./assets/live-news/")
            data = pending_files.get(name) or verified_prev_covers.get(img)
            if data is not None:
                asset = image_dir / name
                if not asset.is_file():
                    atomic_write_bytes(asset, data)

    for item in items + extra:
        classify(item)
    items = _dedupe_news_stories(items)
    extra = [item for item in extra if not any(_is_duplicate_story(item, m) for m in items)]
    _prune_missing_local_covers(items + extra, image_dir)
    prior = {}
    prev_last_success = None
    if output.is_file():
        try:
            prev_doc = json.loads(output.read_text(encoding="utf-8"))
            if isinstance(prev_doc, dict):
                raw_prior = prev_doc.get("sourceSuccess")
                if isinstance(raw_prior, dict):
                    prior = raw_prior
                prev_last_success = prev_doc.get("lastSuccessAt") or prev_doc.get("checkedAt")
        except (ValueError, OSError, AttributeError):
            pass
    successes = {name: checked_at if ok else prior.get(name) for name, ok in status.items()}
    any_ok = any(status.values()) if status else True
    any_failed = any(not ok for ok in status.values()) if status else False
    partial = bool(any_ok and any_failed)
    collection_failed = bool(status and not any_ok)
    last_success_at = checked_at if not collection_failed else (prev_last_success or checked_at)
    snapshot = {
        "zonaItems": extra,
        "sourceSuccess": successes,
        "lastSuccessAt": last_success_at,
        "attemptedAt": checked_at,
        "checkedAt": last_success_at,
        "collectionFailed": collection_failed,
        "partial": partial,
        "collectionStatus": "failed" if collection_failed else ("partial" if partial else "ok"),
        "buildRunId": os.environ.get("GITHUB_RUN_ID"),
        "items": items,
    }
    atomic_write_text(output, json.dumps(snapshot, ensure_ascii=False), encoding="utf-8")
    print(f"Опубликовано новостей: {len(items)}", flush=True)
