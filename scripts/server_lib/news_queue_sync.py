"""Синхронизация выгрузки live-news.json с очередью премодерации Cloudflare Worker."""

from __future__ import annotations

from datetime import datetime, timezone
import inspect
import json
import os
from pathlib import Path
import urllib.error
import urllib.request

from atomic_io import atomic_write_text

from .config import EXPORT_NEWS_LIMIT, NEWS_CLIENT_UA

DEFAULT_INGEST_URL = (
    "https://enduro-pulse-admin.enduro-pulse-ops-95eb.workers.dev"
    "/api/admin/news-queue/ingest"
)
SITE_BASE_URL = "https://dedwyshka.github.io/enduro-pulse-demo"
DEFAULT_TIMEOUT_SEC = 15
MAX_RESPONSE_BYTES = 10 * 1024 * 1024
MAX_SUMMARY_CHARS = 1500

CATEGORY_LABELS = {
    "new_bikes": "Новые байки",
    "adv_tour": "Турэндуро",
    "tournaments": "Турниры",
    "ru_scene": "РФ-сцена",
    "gear_parts": "Экип и запчасти",
}
_QUEUE_META_KEYS = frozenset({
    "status", "created", "autoPublishAt", "resolvedAt", "resolvedBy", "tgChatId", "tgMessageId", "payload",
})


def _to_public_image_url(value: str) -> str:
    raw = str(value or "").strip()
    if raw.startswith(("https://", "http://")):
        return raw
    if raw.startswith("./assets/"):
        return f"{SITE_BASE_URL}/{raw.removeprefix('./')}"
    return f"{SITE_BASE_URL}/{raw}" if raw.startswith("assets/") else ""


def _local_cover_exists(assets_dir: Path, value: str) -> bool:
    raw = str(value or "").strip()
    if not raw.startswith("./assets/"):
        return False
    try:
        target = (assets_dir / raw.removeprefix("./assets/")).resolve()
        return target.is_relative_to(assets_dir.resolve()) and target.is_file() and target.stat().st_size > 0
    except OSError:
        return False


def _normalize_text_list(value: object) -> list[str]:
    if isinstance(value, list):
        return [str(part).strip() for part in value if str(part or "").strip()]
    if isinstance(value, str):
        return [line.strip() for line in value.splitlines() if line.strip()]
    return []


def _clean_sources(raw_sources: object) -> list[dict[str, str]]:
    if not isinstance(raw_sources, list):
        return []
    cleaned: list[dict[str, str]] = []
    for src in raw_sources:
        if isinstance(src, dict):
            url, name = str(src.get("url") or "").strip(), str(src.get("name") or "").strip()
            if url or name:
                cleaned.append({"name": name or "Источник", "url": url})
    return cleaned


def _build_candidate_payload(item: dict) -> dict | None:
    item_id = str(item.get("id") or "").strip()
    if not item_id:
        return None
    category = str(item.get("category") or "ru_scene").strip()
    sources = _clean_sources(item.get("sources"))
    source_name = str(item.get("source") or (sources[0]["name"] if sources else "")).strip()
    source_url = str(item.get("sourceUrl") or (sources[0]["url"] if sources else "")).strip()
    published = str(item.get("published") or item.get("date") or "").strip()
    published_iso = str(item.get("publishedIso") or item.get("publishedAt") or "").strip()
    summary_text = "\n\n".join(_normalize_text_list(item.get("summary")))[:MAX_SUMMARY_CHARS]

    raw_image = str(item.get("image") or "").strip()
    raw_images = [str(u).strip() for u in (item.get("images") or []) if isinstance(u, str) and str(u).strip()]
    explicit_url = str(item.get("imageUrl") or "").strip()
    external_url = next(
        (u for u in (explicit_url, raw_image, *raw_images) if u.startswith(("https://", "http://"))),
        "",
    )
    image_url = external_url or _to_public_image_url(raw_image) or (
        _to_public_image_url(raw_images[0]) if raw_images else ""
    )

    payload: dict = {
        "id": item_id,
        "title": str(item.get("title") or "").strip(),
        "summary": summary_text,
        "category": category,
        "categoryLabel": str(item.get("categoryLabel") or CATEGORY_LABELS.get(category, "")).strip(),
        "region": str(item.get("region") or ("РФ" if category == "ru_scene" else "Мир")).strip(),
        "source": source_name,
        "sourceUrl": source_url,
        "image": raw_image or image_url,
        "images": raw_images or ([raw_image] if raw_image else ([image_url] if image_url else [])),
        "published": published,
        "publishedAt": str(item.get("publishedAt") or published_iso).strip(),
        "date": str(item.get("date") or published).strip(),
    }
    if image_url:
        payload["imageUrl"] = image_url
    return payload


def _extract_approved_article(entry: object) -> dict | None:
    if not isinstance(entry, dict):
        return None
    if isinstance(entry.get("payload"), dict):
        article = dict(entry["payload"])
        if not article.get("id") and entry.get("id"):
            article["id"] = entry["id"]
    else:
        article = {k: v for k, v in entry.items() if k not in _QUEUE_META_KEYS}
    item_id = str(article.get("id") or "").strip()
    if not item_id:
        return None
    article["id"] = item_id
    return article


def _resolve_cover_for_feed(approved_item: dict, base_item: dict | None, assets_dir: Path) -> tuple[str, list[str]]:
    base_image = str((base_item or {}).get("image") or "").strip()
    base_public = _to_public_image_url(base_image)
    has_image_key = "image" in approved_item or "imageUrl" in approved_item
    raw_new = str(approved_item.get("image") or "").strip()
    new_url = str(approved_item.get("imageUrl") or "").strip()

    if has_image_key and not raw_new and not new_url:
        return "", []
    chosen = raw_new or new_url
    if base_image and chosen in ("", base_image, base_public):
        chosen = base_image if (not base_image.startswith("./assets/") or _local_cover_exists(assets_dir, base_image)) else (base_public or base_image)
    elif chosen.startswith("./assets/") and not _local_cover_exists(assets_dir, chosen):
        chosen = new_url if new_url.startswith(("https://", "http://")) else (_to_public_image_url(chosen) or chosen)

    raw_images = [
        str(u).strip()
        for u in (approved_item.get("images") or (base_item or {}).get("images") or [])
        if isinstance(u, str) and str(u).strip()
    ]
    resolved_images: list[str] = [chosen] if chosen else []
    for img in raw_images:
        norm = img
        if norm == base_public and base_image and _local_cover_exists(assets_dir, base_image):
            norm = base_image
        elif norm.startswith("./assets/") and not _local_cover_exists(assets_dir, norm):
            norm = _to_public_image_url(norm) or ""
        if norm and norm not in resolved_images:
            resolved_images.append(norm)
    return chosen, resolved_images


def _merge_approved_item(approved_item: dict, base_item: dict | None, assets_dir: Path) -> dict:
    merged = dict(base_item) if isinstance(base_item, dict) else {}
    merged["id"] = approved_item["id"]

    if title := str(approved_item.get("title") or "").strip():
        merged["title"] = title
    if category := str(approved_item.get("category") or "").strip():
        merged["category"] = category
        cat_label = str(approved_item.get("categoryLabel") or "").strip()
        merged["categoryLabel"] = cat_label or CATEGORY_LABELS.get(category) or merged.get("categoryLabel") or ""
    elif approved_item.get("categoryLabel"):
        merged["categoryLabel"] = str(approved_item["categoryLabel"]).strip()
    if region := str(approved_item.get("region") or "").strip():
        merged["region"] = region

    if summary := _normalize_text_list(approved_item.get("summary")):
        merged["summary"] = summary
    elif not merged.get("summary") and merged.get("title"):
        merged["summary"] = [merged["title"]]

    if full_text := _normalize_text_list(approved_item.get("fullText")):
        merged["fullText"] = full_text
    elif not merged.get("fullText"):
        merged["fullText"] = list(merged.get("summary") or [])

    if sources := _clean_sources(approved_item.get("sources")):
        merged["sources"] = sources
    elif not merged.get("sources"):
        src_url = str(approved_item.get("sourceUrl") or "").strip()
        src_name = str(approved_item.get("source") or "").strip()
        if src_url or src_name:
            merged["sources"] = [{"name": src_name or "Источник", "url": src_url}]

    if published := str(approved_item.get("published") or approved_item.get("date") or "").strip():
        merged["published"] = published
    published_iso = str(
        approved_item.get("publishedIso") or approved_item.get("publishedAt")
        or merged.get("publishedIso") or merged.get("publishedAt") or ""
    ).strip()
    if published_iso:
        merged["publishedIso"] = published_iso
    if approved_item.get("publishedAt"):
        merged["publishedAt"] = str(approved_item["publishedAt"]).strip()

    merged["image"], merged["images"] = _resolve_cover_for_feed(approved_item, base_item, assets_dir)
    merged.pop("imageUrl", None)
    return merged


def _published_sort_key(item: dict) -> tuple[float, str, str]:
    raw = item.get("publishedAt") or item.get("publishedIso") or ""
    if isinstance(raw, (int, float)):
        ts = float(raw) / 1000.0 if abs(float(raw)) > 1e11 else float(raw)
        return (ts, "", str(item.get("id") or ""))
    text = str(raw or "").strip()
    if text:
        try:
            dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return (dt.timestamp(), text, str(item.get("id") or ""))
        except ValueError:
            pass
    return (0.0, text, str(item.get("id") or ""))


def _open_request(opener, req: urllib.request.Request, timeout: int):
    if opener is None:
        return urllib.request.urlopen(req, timeout=timeout)
    if hasattr(opener, "open") and callable(opener.open):
        return opener.open(req, timeout=timeout)
    try:
        params = inspect.signature(opener).parameters
        accepts_timeout = "timeout" in params or any(
            p.kind == inspect.Parameter.VAR_KEYWORD for p in params.values()
        )
    except (TypeError, ValueError):
        accepts_timeout = False
    return opener(req, timeout=timeout) if accepts_timeout else opener(req)


def _rollback_snapshot(path: Path, snapshot: dict, prev_list: list[dict]) -> None:
    if not prev_list:
        return
    prev_ids = {item["id"] for item in prev_list}
    rolled = dict(snapshot) if isinstance(snapshot, dict) else {}
    rolled["items"] = prev_list
    if isinstance(rolled.get("zonaItems"), list):
        rolled["zonaItems"] = [
            item for item in rolled["zonaItems"] if isinstance(item, dict) and item.get("id") in prev_ids
        ]
    atomic_write_text(path, json.dumps(rolled, ensure_ascii=False), encoding="utf-8")


def _post_ingest(endpoint: str, secret: str, payload: dict, opener) -> dict:
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        endpoint,
        data=body,
        method="POST",
        headers={
            "Authorization": f"Bearer {secret}",
            "Content-Type": "application/json",
            "User-Agent": NEWS_CLIENT_UA,
        },
    )
    with _open_request(opener, req, DEFAULT_TIMEOUT_SEC) as response:
        status = getattr(response, "status", None)
        if status is None and hasattr(response, "getcode"):
            status = response.getcode()
        if status is not None and status != 200:
            raise ValueError(f"HTTP {status}")
        raw_resp = response.read(MAX_RESPONSE_BYTES + 1)
        if len(raw_resp) > MAX_RESPONSE_BYTES:
            raise ValueError("Ответ очереди превышает лимит размера")
        resp_data = json.loads(raw_resp.decode("utf-8"))
    if not isinstance(resp_data, dict) or resp_data.get("ok") is False or not isinstance(resp_data.get("approved"), list):
        raise ValueError("Некорректный формат ответа очереди")
    return resp_data


def sync_news_with_queue(
    feed_path: Path | str,
    previous_items: list[dict] | None,
    *,
    secret: str | None = None,
    url: str | None = None,
    opener=None,
) -> dict:
    """Отправляет кандидатов в очередь премодерации и фильтрует live-news.json."""
    resolved_secret = (secret if secret is not None else os.environ.get("NEWS_INGEST_SECRET", "")).strip()
    if not resolved_secret:
        return {"enabled": False}

    path = Path(feed_path)
    snapshot = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(snapshot, dict):
        raise ValueError("live-news.json root must be a JSON object")

    raw_candidates = [
        dict(item) for item in (snapshot.get("items") or [])
        if isinstance(item, dict) and str(item.get("id") or "").strip()
    ]
    candidates_by_id = {str(item["id"]).strip(): item for item in raw_candidates}

    prev_list: list[dict] = []
    seen_prev: set[str] = set()
    for item in previous_items or []:
        if not isinstance(item, dict):
            continue
        item_id = str(item.get("id") or "").strip()
        if item_id and item_id not in seen_prev:
            seen_prev.add(item_id)
            prev_list.append(dict(item))
    prev_by_id = {str(item["id"]).strip(): item for item in prev_list}
    seed_approved_ids = list(prev_by_id.keys())

    candidates_payload = [built for item in raw_candidates if (built := _build_candidate_payload(item)) is not None]
    endpoint = (url if url is not None else os.environ.get("NEWS_QUEUE_API_URL", "")).strip() or DEFAULT_INGEST_URL

    try:
        resp_data = _post_ingest(
            endpoint,
            resolved_secret,
            {"items": candidates_payload, "seedApprovedIds": seed_approved_ids},
            opener,
        )
    except (urllib.error.HTTPError, urllib.error.URLError, OSError, TimeoutError, ValueError, UnicodeDecodeError) as exc:
        if isinstance(exc, urllib.error.HTTPError):
            reason = f"HTTP {getattr(exc, 'code', 'error')}"
            try:
                exc.close()
            except Exception:
                pass
        else:
            reason = f"{type(exc).__name__}: {exc}"
        print(f"::warning::Очередь новостей недоступна ({reason}); сохранён предыдущий снимок.", flush=True)
        _rollback_snapshot(path, snapshot, prev_list)
        return {"enabled": True, "ok": False, "error": reason, "rolledBack": bool(prev_list)}

    rejected_ids = {str(x).strip() for x in (resp_data.get("rejectedIds") or []) if isinstance(x, str) and x.strip()}
    pending_ids = {str(x).strip() for x in (resp_data.get("pendingIds") or []) if isinstance(x, str) and x.strip()}
    blocked_ids = rejected_ids | pending_ids

    merged_by_id: dict[str, dict] = {
        pid: dict(candidates_by_id.get(pid) or prev_item)
        for pid, prev_item in prev_by_id.items()
        if pid not in blocked_ids
    }
    approved_count = 0
    for raw_entry in resp_data["approved"]:
        article = _extract_approved_article(raw_entry)
        if not article or article["id"] in blocked_ids:
            continue
        aid = article["id"]
        base = merged_by_id.get(aid) or candidates_by_id.get(aid) or prev_by_id.get(aid)
        merged = _merge_approved_item(article, base, path.parent)
        if not str(merged.get("title") or "").strip():
            continue
        merged_by_id[aid] = merged
        approved_count += 1

    final_items = sorted(merged_by_id.values(), key=_published_sort_key, reverse=True)[:EXPORT_NEWS_LIMIT]
    updated = dict(snapshot)
    updated["items"] = final_items
    if isinstance(updated.get("zonaItems"), list):
        updated["zonaItems"] = [
            item for item in updated["zonaItems"]
            if isinstance(item, dict) and str(item.get("id") or "").strip() not in blocked_ids
        ]
    atomic_write_text(path, json.dumps(updated, ensure_ascii=False), encoding="utf-8")
    return {
        "enabled": True,
        "ok": True,
        "sent": len(candidates_payload),
        "seeded": len(seed_approved_ids),
        "approved": approved_count,
        "pending": len(pending_ids),
        "rejected": len(rejected_ids),
        "published": len(final_items),
    }
