"""Кеширование медиа, fallback прошлых снимков и экспорт live-races.json / locals-data.json."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import sys
from typing import Callable
from urllib.parse import urljoin

from atomic_io import atomic_write_bytes, atomic_write_text
from .config import IMAGE_TIMEOUT, MAX_IMAGE_BYTES, MIN_IMAGE_BYTES, SOURCES
from .dedupe import deduplicate_races, sort_races
from .enduro_club import fetch_enduro_club
from .http_client import _http_get, _http_get_text, _sniff_image_ext
from .locals_directory import LOCALS_DIRECTORY
from .marshalone import fetch_marshalone
from .normalize import _in_date_window
from .project18 import fetch_project18
from .telegram_sources import fetch_tg_raceenduro, fetch_vseenduro_feed


def load_previous_json(
    source: str | None,
    http_get_text: Callable[..., str] = _http_get_text,
) -> dict | None:
    if not source:
        return None
    try:
        if source.startswith(("http://", "https://")):
            data = json.loads(http_get_text(source, timeout=10))
            return data if isinstance(data, dict) else None
        path = Path(source)
        if path.is_file():
            data = json.loads(path.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else None
    except Exception as err:
        print(f"Предыдущий снапшот {source} недоступен (продолжаем без него): {err}", file=sys.stderr, flush=True)
    return None


def _preserve_previous_asset(
    rel_path: str,
    media_dir: Path,
    previous_source: str | None,
    http_get: Callable[..., bytes] = _http_get,
) -> str:
    m = re.fullmatch(r"\./assets/live-races/([a-z0-9_-]+-[a-f0-9]{10}\.(?:jpg|png|webp|gif))", rel_path or "")
    if not m:
        return ""
    filename = m.group(1)
    dest = media_dir / filename
    if dest.is_file() and dest.stat().st_size >= MIN_IMAGE_BYTES:
        return rel_path
    if not previous_source:
        return ""
    try:
        if previous_source.startswith(("http://", "https://")):
            data = http_get(urljoin(previous_source, "live-races/" + filename), timeout=IMAGE_TIMEOUT, max_bytes=MAX_IMAGE_BYTES + 1)
        else:
            local_prev = Path(previous_source).parent / "live-races" / filename
            if not local_prev.is_file():
                return ""
            data = local_prev.read_bytes()
        if _sniff_image_ext(data):
            atomic_write_bytes(dest, data)
            return rel_path
    except Exception as err:
        print(f"Не удалось восстановить кеш постера {filename}: {err}", file=sys.stderr, flush=True)
    return ""


def _cache_media_url(
    item_id: str,
    url: str,
    media_dir: Path,
    fallback_rel: str,
    previous_source: str | None,
    http_get: Callable[..., bytes] = _http_get,
) -> str:
    if url.startswith("./assets/live-races/"):
        return _preserve_previous_asset(url, media_dir, previous_source, http_get=http_get)
    if url:
        try:
            data = http_get(url, timeout=IMAGE_TIMEOUT, max_bytes=MAX_IMAGE_BYTES + 1)
            ext = _sniff_image_ext(data)
            if ext:
                safe_id = re.sub(r"[^a-z0-9_-]", "", item_id.lower())[:48] or "img"
                digest = hashlib.sha256(data).hexdigest()[:10]
                filename = f"{safe_id}-{digest}.{ext}"
                atomic_write_bytes(media_dir / filename, data)
                return f"./assets/live-races/{filename}"
        except Exception as err:
            print(f"Постер {item_id} не загружен: {err}", file=sys.stderr, flush=True)
    if fallback_rel:
        return _preserve_previous_asset(fallback_rel, media_dir, previous_source, http_get=http_get)
    return ""


def _build_locals_feed(vseenduro: list[dict], races: list[dict], checked_at: str) -> list[dict]:
    feed = [dict(x) for x in vseenduro]
    seen_urls = {x["url"] for x in feed if x.get("url")}
    for r in races:
        if not r.get("isMskMo"):
            continue
        if r["source"] not in ("enduro-club", "tg-raceenduro"):
            continue
        if r["url"] in seen_urls:
            continue
        seen_urls.add(r["url"])
        pub = r.get("_publishedAt") or ""
        valid_pub = ""
        if pub:
            try:
                pub_dt = datetime.fromisoformat(pub.replace("Z", "+00:00"))
                if pub_dt.tzinfo is None:
                    pub_dt = pub_dt.replace(tzinfo=timezone.utc)
                pub_iso = pub_dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
                if pub_iso <= checked_at:
                    valid_pub = pub_iso
            except ValueError:
                valid_pub = ""
        feed.append({
            "id": f"local-{r['id']}",
            "source": r["source"],
            "sourceLabel": r["sourceLabel"],
            "publishedAt": valid_pub,
            "eventDate": r["startDate"],
            "title": f"{r['title']} ({r['startDate']})",
            "summary": r.get("summary") or f"{r.get('locationText') or 'Москва и МО'} · {r.get('registrationLabel')}",
            "url": r["url"],
            "area": r.get("locationText") or r.get("city") or "Москва и МО",
            "image": r.get("poster") or "",
        })
    feed.sort(key=lambda x: x.get("publishedAt") or "", reverse=True)
    return feed[:20]


def export_all(
    races_out: Path | None,
    locals_out: Path | None,
    media_dir: Path,
    previous_races: str | None = None,
    previous_locals: str | None = None,
    build_run_id: str | None = None,
    now_utc: datetime | None = None,
    *,
    fetchers: dict[str, Callable] | None = None,
    http_get: Callable[..., bytes] = _http_get,
    http_get_text: Callable[..., str] = _http_get_text,
) -> tuple[dict, dict]:
    if now_utc is None:
        now_utc = datetime.now(timezone.utc)
    elif now_utc.tzinfo is None:
        now_utc = now_utc.replace(tzinfo=timezone.utc)
    else:
        now_utc = now_utc.astimezone(timezone.utc)
    today = now_utc.astimezone(timezone(timedelta(hours=3))).date()
    checked_at = now_utc.strftime("%Y-%m-%dT%H:%M:%SZ")
    run_id = build_run_id or os.environ.get("GITHUB_RUN_ID")

    prev_races_data = load_previous_json(previous_races, http_get_text=http_get_text)
    prev_races_items = [x for x in (prev_races_data or {}).get("items", []) if isinstance(x, dict)]
    prev_by_id = {x["id"]: x for x in prev_races_items if x.get("id")}

    prev_locals_data = load_previous_json(previous_locals, http_get_text=http_get_text)
    prev_feed_items = [x for x in (prev_locals_data or {}).get("feed", []) if isinstance(x, dict)]
    prev_feed_by_id = {x["id"]: x for x in prev_feed_items if x.get("id")}

    active_fetchers = fetchers or {
        "enduro-club": fetch_enduro_club,
        "marshalone": fetch_marshalone,
        "tg-raceenduro": fetch_tg_raceenduro,
        "project18": fetch_project18,
        "vseenduro": fetch_vseenduro_feed,
    }

    # Параллельный опрос всех живых источников
    with ThreadPoolExecutor(max_workers=5) as pool:
        jobs = {
            "enduro-club": pool.submit(active_fetchers["enduro-club"], today),
            "marshalone": pool.submit(active_fetchers["marshalone"], today, now_utc),
            "tg-raceenduro": pool.submit(active_fetchers["tg-raceenduro"], today),
            "project18": pool.submit(active_fetchers["project18"], today),
            "vseenduro": pool.submit(active_fetchers["vseenduro"]),
        }
        batches = {}
        for name, job in jobs.items():
            try:
                batches[name] = job.result()
            except Exception as err:
                print(f"{name}: {err}", file=sys.stderr, flush=True)
                batches[name] = None

    vse_items = batches.pop("vseenduro")
    locals_ok = vse_items is not None
    by_source = {
        name: (
            "failed" if batch is None
            else "partial" if any(r.get("_detailFailed") for r in batch)
            else "ok" if batch else "empty"
        )
        for name, batch in batches.items()
    }
    all_failed = all(status == "failed" for status in by_source.values())
    complete = all(status in ("ok", "empty") for status in by_source.values())
    raw_races: list[dict] = []
    for batch in batches.values():
        for item in batch or []:
            if item.get("_detailFailed"):
                old = prev_by_id.get(item["id"], {})
                if old.get("startDate") == item["startDate"]:
                    for field in ("classes", "summary", "coords", "endDate", "feeText"):
                        if old.get(field) and (not item.get(field) or field == "endDate"):
                            item[field] = old[field]
                item["stale"] = True
            raw_races.append(item)

    # Недоступный источник, битая карточка или ушедший из короткого превью Telegram пост
    # не означают отмену гонки: сохраняем даты, но снимаем статус «регистрация открыта».
    seen_ids = {row["id"] for row in raw_races}
    for old in prev_races_items:
        if old.get("id") in seen_ids or not old.get("id") or not old.get("title"):
            continue
        if not _in_date_window(str(old.get("startDate") or ""), today):
            continue
        if not complete or (old.get("source") == "tg-raceenduro" and (old.get("endDate") or old["startDate"]) >= today.isoformat()):
            raw_races.append({**old, "stale": True})

    for row in raw_races:
        if row.get("stale"):
            finished = (row.get("endDate") or row["startDate"]) < today.isoformat()
            row["registrationStatus"] = "finished" if finished else "announced"
            row["registrationLabel"] = "Завершена" if finished else "Уточните статус у организатора"
    races_status = "failed" if all_failed else "partial" if not complete else "ok" if raw_races else "empty"

    deduped = deduplicate_races(raw_races)
    sorted_races = sort_races(deduped, today)

    # Кешируем постеры гонок локально
    def _cache_race_poster(race: dict) -> dict:
        item = dict(race)
        old_poster = (prev_by_id.get(item["id"]) or {}).get("poster") or ""
        item["poster"] = _cache_media_url(
            item["id"],
            item.get("poster") or "",
            media_dir,
            old_poster,
            previous_races,
            http_get=http_get,
        )
        return item

    if sorted_races:
        with ThreadPoolExecutor(max_workers=6) as pool:
            sorted_races = list(pool.map(_cache_race_poster, sorted_races))

    # Локальная лента: @vseenduro (с fallback) + МО-анонсы из уже собранных гонок
    if vse_items is None:
        vse_items = [dict(x) for x in prev_feed_items if x.get("source") == "vseenduro"]
        print(f"Fallback vseenduro: сохранено {len(vse_items)} постов", flush=True)

    def _cache_feed_img(post: dict) -> dict:
        item = dict(post)
        old_img = (prev_feed_by_id.get(item["id"]) or {}).get("image") or ""
        item["image"] = _cache_media_url(
            item["id"],
            item.get("image") or "",
            media_dir,
            old_img,
            previous_locals,
            http_get=http_get,
        )
        return item

    if vse_items:
        with ThreadPoolExecutor(max_workers=6) as pool:
            vse_items = list(pool.map(_cache_feed_img, vse_items))

    locals_feed = _build_locals_feed(vse_items, sorted_races, checked_at)

    # Чистим внутренние служебные ключи перед записью JSON
    clean_races = [{k: v for k, v in r.items() if not k.startswith("_")} for r in sorted_races]

    races_snapshot = {
        "checkedAt": checked_at,
        "buildRunId": run_id,
        "sources": list(SOURCES),
        "items": clean_races,
    }
    locals_snapshot = {
        "checkedAt": checked_at,
        "buildRunId": run_id,
        "directory": [dict(entry) for entry in LOCALS_DIRECTORY],
        "feed": locals_feed,
    }

    def mark_result(snapshot: dict, previous: dict | None, status: str) -> dict:
        success = status in ("ok", "empty")
        snapshot["attemptedAt"] = checked_at
        last = checked_at if success else (previous or {}).get("lastSuccessAt", (previous or {}).get("checkedAt"))
        snapshot["checkedAt"] = snapshot["lastSuccessAt"] = last
        snapshot["collectionFailed"] = status == "failed"
        snapshot["partial"] = status == "partial"
        snapshot["collectionStatus"] = status
        return snapshot

    if all_failed and prev_races_data:
        # При полном отказе всех источников сохраняем прошлый снимок целиком и восстанавливаем его постеры.
        preserved_prev: list[dict] = []
        for prev_item in prev_races_items:
            copied = dict(prev_item)
            poster = copied.get("poster") or ""
            if poster.startswith("./assets/live-races/"):
                copied["poster"] = _preserve_previous_asset(poster, media_dir, previous_races, http_get=http_get)
            preserved_prev.append(copied)
        races_snapshot["items"] = preserved_prev
    races_snapshot = mark_result(races_snapshot, prev_races_data, races_status)
    locals_snapshot = mark_result(locals_snapshot, prev_locals_data, "ok" if locals_ok else "failed")
    prior = (prev_races_data or {}).get("sourceSuccess") or {}
    races_snapshot["sourceStatus"] = by_source
    races_snapshot["sourceSuccess"] = {
        name: checked_at if status in ("ok", "empty") else prior.get(name)
        for name, status in by_source.items()
    }
    if races_out and (complete or clean_races or prev_races_data):
        atomic_write_text(races_out, json.dumps(races_snapshot, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"Экспортировано гонок: {len(races_snapshot['items'])} ({races_status}) -> {races_out}", flush=True)
    if locals_out and (locals_ok or prev_locals_data):
        atomic_write_text(locals_out, json.dumps(locals_snapshot, ensure_ascii=False, indent=2), encoding="utf-8")
        print(
            f"Экспортировано локалок: {len(locals_snapshot['directory'])} в каталоге, {len(locals_feed)} в ленте -> {locals_out}",
            flush=True,
        )
    return races_snapshot, locals_snapshot
