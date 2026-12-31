"""Копирование снимков, архив обложек, каталог сообществ и проверка релиза."""
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

_SCRIPTS_DIR = str(Path(__file__).resolve().parent)
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

from atomic_io import atomic_copy_file, atomic_write_text
import shop_monitor as shop

FILES = ("live-news.json", "live-races.json", "locals-data.json", "shop-catalog.js")
RENTALS_FILE = "live-rentals.json"
COMMUNITY_FILE = "locals-extra.json"
REPO_ASSETS = Path(__file__).resolve().parents[1] / "assets"


def copy_snapshots(source, target):
    target.mkdir(exist_ok=True, parents=True)
    for name in (*FILES, RENTALS_FILE):
        path = source / name
        if not path.is_file():
            continue
        try:
            raw = path.read_text(encoding="utf-8")
            if name.endswith(".js"):
                catalog = shop.read_catalog(raw)
                if not isinstance(catalog.get("products"), list):
                    raise ValueError(name)
                raw = shop.PREFIX + json.dumps(catalog, ensure_ascii=False, separators=(",", ":")) + ";"
            else:
                snapshot = json.loads(raw)
                if not isinstance(snapshot.get("feed" if name == "locals-data.json" else "items"), list):
                    raise ValueError(name)
                for rel in set(re.findall(r'\./assets/((?:live-(?:news|races)|rentals/fleet)/[\w-]+\.(?:png|webp|gif|jpe?g))', raw)):
                    if (source / rel).is_file():
                        atomic_copy_file(source / rel, target / rel)
            atomic_write_text(target / name, raw, encoding="utf-8")
        except (ValueError, AttributeError, OSError) as exc:
            print(f"::warning::Пропущен недоступный снимок {name} ({type(exc).__name__})")


def retain_covers(previous, out, backup):
    # The archive index lives only in Actions cache. Age starts on removal.
    def names(folder):
        feed = folder / "live-news.json"
        if not feed.is_file():
            return set()
        return set(re.findall(
            r"\./assets/live-news/(live_[a-z0-9_]+-[a-f0-9]{12}\.(?:jpe?g|png|gif|webp))",
            feed.read_text(encoding="utf-8"),
        ))

    current = names(out)
    if not current and not (out / "live-news.json").exists():
        return
    now = int(datetime.now(timezone.utc).timestamp())
    index = previous / "cover-archive.json"
    try:
        raw_archived = json.loads(index.read_text(encoding="utf-8")) if index.exists() else {}
        archived = {
            k: v
            for k, v in raw_archived.items()
            if isinstance(k, str)
            and isinstance(v, list)
            and len(v) == 2
            and isinstance(v[0], int)
            and isinstance(v[1], int)
        } if isinstance(raw_archived, dict) else {}
    except (ValueError, OSError):
        archived = {}
    for name in names(previous) - current:
        archived[name] = [0, now]
    kept = {}
    budget = 64 * 1024 * 1024
    for name, (age, removed) in sorted(archived.items(), key=lambda row: row[1][1], reverse=True):
        if name in current or not re.fullmatch(r"live_[a-z0-9_]+-[a-f0-9]{12}\.(?:jpe?g|png|gif|webp)", name):
            continue
        rel = Path("live-news") / name
        src = previous / rel
        if age >= 4 or now - removed >= 72 * 3600 or not src.is_file() or src.stat().st_size > budget:
            # copy_snapshots may already have copied a newly retired cover.
            (out / rel).unlink(missing_ok=True)
            continue
        budget -= src.stat().st_size
        for folder in (backup, out):
            atomic_copy_file(src, folder / rel)
        kept[name] = [age + 1, removed]
    atomic_write_text(backup / "cover-archive.json", json.dumps(kept), encoding="utf-8")
    print("Архив обложек", len(kept), "файлов")


def community_key(value):
    """Treat Telegram public photo previews and the canonical channel as one URL."""
    try:
        url = urlsplit(value)
        if url.scheme != "https" or not url.netloc or url.username or url.password:
            return ""
        host = url.netloc.lower().removeprefix("www.")
        path = url.path.strip("/").lower()
        if host == "t.me":
            path = path.removeprefix("s/")
        elif host in {"vk.ru", "vk.com"}:
            host = "vk.com"
        if not path or "/" in path or not re.fullmatch(r"[a-z0-9._+-]+", path):
            return ""
        return host + "/" + path
    except (TypeError, ValueError):
        return ""


def merge_community_directory(out, additions=None):
    """A missing event source must not take the curated directory with it."""
    path = out / "locals-data.json"
    if additions is None:
        source = REPO_ASSETS / COMMUNITY_FILE
        if not source.exists():
            return 0
        additions = json.loads(source.read_text(encoding="utf-8"))
    if not isinstance(additions, list):
        raise ValueError("Ожидается список проверенных сообществ")
    # The copied Git snapshot is used only if no other collection succeeded.
    from_repo = not path.is_file()
    source = path if not from_repo else REPO_ASSETS / path.name
    snapshot = json.loads(source.read_text(encoding="utf-8"))
    if not isinstance(snapshot, dict) or not isinstance(snapshot.get("directory"), list):
        raise ValueError("Некорректный снимок каталога сообществ")
    if from_repo:
        snapshot["feed"] = []
    before = len(snapshot["directory"])
    urls = {community_key(entry.get("url")) for entry in snapshot["directory"]}
    ids = {entry.get("id") for entry in snapshot["directory"]}
    for entry in additions:
        if not isinstance(entry, dict):
            raise ValueError("Некорректная запись сообщества")
        url = entry.get("url")
        key = community_key(url)
        platform = entry.get("platform")
        if not key or "/" not in key or not (
            platform == "telegram" and key.startswith("t.me/") or
            platform == "vk" and key.startswith("vk.com/")
        ) or not entry.get("id") or not entry.get("name"):
            raise ValueError("Некорректный публичный адрес сообщества")
        source_url = urlsplit(entry.get("sourceUrl") or "")
        if (entry.get("kind") not in {"channel", "group", "chat"} or not entry.get("verifiedAt")
                or source_url.scheme != "https" or not source_url.hostname or source_url.username or source_url.password):
            raise ValueError("У нового сообщества не подтверждены тип или источник")
        if key not in urls and entry["id"] not in ids:
            snapshot["directory"].append(entry)
            urls.add(key)
            ids.add(entry["id"])
    atomic_write_text(path, json.dumps(snapshot, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    return len(snapshot["directory"]) - before


def read_rental_snapshot(raw):
    data = json.loads(raw)
    if not isinstance(data, dict) or data.get("schemaVersion") != 1 or not isinstance(data.get("items"), list):
        raise ValueError("Некорректный снимок прокатов")
    if not data["items"] or any(not isinstance(item, dict) or not isinstance(item.get("id"), str) or not item["id"] for item in data["items"]):
        raise ValueError("В снимке прокатов нет идентификатора базы")
    if len({r["id"] for r in data["items"]}) != len(data["items"]):
        raise ValueError("Повтор проката")
    return data


def validate_release(assets):
    """Stop before publishing or rotating the backup if a required feed is broken."""
    def check_media(value):
        if isinstance(value, dict):
            for item in value.values():
                check_media(item)
        elif isinstance(value, list):
            for item in value:
                check_media(item)
        elif isinstance(value, str) and value.startswith(("./assets/live-news/", "./assets/live-races/")):
            path = (assets / value.removeprefix("./assets/")).resolve()
            if not path.is_relative_to(assets.resolve()) or not path.is_file() or not path.stat().st_size:
                raise ValueError(f"Нет локального медиа: {value}")

    for name in FILES:
        raw = (assets / name).read_text(encoding="utf-8")
        data = shop.read_catalog(raw) if name == "shop-catalog.js" else json.loads(raw)
        fields = {"locals-data.json": ["directory", "feed"], "shop-catalog.js": ["products"]}.get(name, ["items"])
        for field in fields:
            rows = data.get(field)
            if not isinstance(rows, list) or not all(isinstance(row, dict) for row in rows):
                raise ValueError(f"Некорректный список {name} / {field}")
            if field == "products" or name == "live-news.json":
                if not rows or not all(row.get("id") for row in rows):
                    raise ValueError(f"Нет корректных записей в {name}")
            if name == "live-races.json" and any(not row.get("id") or not row.get("startDate") for row in rows):
                raise ValueError("Нет идентификатора или даты гонки")
        if name != "shop-catalog.js" and not data.get("lastSuccessAt", data.get("checkedAt")):
            raise ValueError(f"Нет успешной выгрузки {name}")
        check_media(data)
    rentals_path = assets / RENTALS_FILE
    if rentals_path.exists():
        read_rental_snapshot(rentals_path.read_text(encoding="utf-8"))
