"""Обновление данных независимо от выпуска интерфейса. Кэш содержит только публичные снимки."""
import argparse
import json
import os
import re
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

_SCRIPTS_DIR = str(Path(__file__).resolve().parent)
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

from atomic_io import atomic_copy_file, atomic_write_bytes, atomic_write_text
import races_monitor as races
import rental_monitor as rentals
import server
import shop_monitor as shop

SITE = "https://dedwyshka.github.io/enduro-pulse-demo/assets/"
FILES = ("live-news.json", "live-races.json", "locals-data.json", "shop-catalog.js")
RENTALS_FILE = "live-rentals.json"
COMMUNITY_FILE = "locals-extra.json"
REPO_ASSETS = Path(__file__).resolve().parents[1] / "assets"


def copy_snapshots(source, target):
    target.mkdir(exist_ok=True, parents=True)
    for name in (*FILES, RENTALS_FILE):
        path = source/name
        if not path.is_file():
            continue
        try:
            raw = path.read_text(encoding="utf-8")
            if name.endswith(".js"):
                catalog = shop.read_catalog(raw)
                if not isinstance(catalog.get("products"), list):
                    raise ValueError(name)
                raw = shop.PREFIX + json.dumps(catalog,ensure_ascii=False,separators=(",",":")) + ";"
            else:
                snapshot = json.loads(raw)
                if not isinstance(snapshot.get("feed" if name=="locals-data.json" else "items"), list):
                    raise ValueError(name)
                for rel in set(re.findall(r'\./assets/(live-(?:news|races)/[\w-]+\.(?:png|webp|gif|jpg))',raw)):
                    if (source/rel).is_file():
                        atomic_copy_file(source/rel,target/rel)
            atomic_write_text(target/name,raw,encoding="utf-8")
        except (ValueError,AttributeError,OSError) as exc:
            print(f"::warning::Пропущен недоступный снимок {name} ({type(exc).__name__})")


def retain_covers(previous, out, backup):
    # The archive index lives only in Actions cache. Age starts on removal.
    def names(folder):
        feed = folder / "live-news.json"
        if not feed.is_file():
            return set()
        return set(re.findall(r"\./assets/live-news/(live_[a-z0-9_]+-[a-f0-9]{12}\.(?:jpg|png|gif|webp))",feed.read_text(encoding="utf-8")))

    current = names(out)
    if not current and not (out/"live-news.json").exists():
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
    for name, (age, removed) in sorted(archived.items(),key=lambda row:row[1][1],reverse=True):
        if name in current or not re.fullmatch(r"live_[a-z0-9_]+-[a-f0-9]{12}\.(?:jpg|png|gif|webp)", name):
            continue
        rel = Path("live-news") / name
        src = previous / rel
        if age >= 4 or now-removed >= 72*3600 or not src.is_file() or src.stat().st_size > budget:
            # copy_snapshots may already have copied a newly retired cover.
            (out/rel).unlink(missing_ok=True)
            continue
        budget -= src.stat().st_size
        for folder in (backup,out):
            atomic_copy_file(src,folder/rel)
        kept[name] = [age+1, removed]
    atomic_write_text(backup/"cover-archive.json",json.dumps(kept), encoding="utf-8")
    print("Архив обложек",len(kept),"файлов")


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
        source = urlsplit(entry.get("sourceUrl") or "")
        if (entry.get("kind") not in {"channel", "group", "chat"} or not entry.get("verifiedAt")
                or source.scheme != "https" or not source.hostname or source.username or source.password):
            raise ValueError("У нового сообщества не подтверждены тип или источник")
        if key not in urls and entry["id"] not in ids:
            snapshot["directory"].append(entry)
            urls.add(key)
            ids.add(entry["id"])
    atomic_write_text(path, json.dumps(snapshot, ensure_ascii=False, separators=(",",":")) + "\n", encoding="utf-8")
    return len(snapshot["directory"]) - before


def read_rental_snapshot(raw):
    data = json.loads(raw)
    if not isinstance(data, dict) or data.get("schemaVersion") != 1 or not isinstance(data.get("items"), list):
        raise ValueError("Некорректный снимок прокатов")
    if not data["items"] or any(not isinstance(item, dict) or not isinstance(item.get("id"),str) or not item["id"] for item in data["items"]):
        raise ValueError("В снимке прокатов нет идентификатора базы")
    if len({r["id"] for r in data["items"]}) != len(data["items"]):
        raise ValueError("Повтор проката")
    return data


def update_rentals(out, now=None):
    now = now or datetime.now(timezone.utc)
    path = out / RENTALS_FILE
    try:
        previous = read_rental_snapshot(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        try:
            previous = read_rental_snapshot(shop.fetch(SITE + RENTALS_FILE)[0])
            atomic_write_text(path,json.dumps(previous,ensure_ascii=False)+"\n",encoding="utf-8")
        except (OSError, ValueError):
            previous = None
    if previous:
        try:
            attempted = datetime.fromisoformat(previous["attemptedAt"].replace("Z","+00:00"))
            seconds = (now - attempted).total_seconds()
            interval = 3600 if previous.get("collectionFailed") or previous.get("partial") else 4*3600
            if 0 <= seconds < interval:
                return previous
        except (KeyError, ValueError, TypeError, AttributeError):
            pass
    staged = out / (RENTALS_FILE + ".tmp")
    try:
        result = rentals.export(staged, previous)
        result = read_rental_snapshot(json.dumps(result))
        ids = {row["id"] for row in result["items"]}
        for row in (previous or {}).get("items", []):
            if row["id"] not in ids:
                result["items"].append({**row, "status":"stale"})
                if not result.get("collectionFailed"):
                    result["partial"] = True
        # Verify the serialized contract before replacing the public artifact.
        staged.write_text(json.dumps(result,ensure_ascii=False,separators=(",",":"))+"\n",encoding="utf-8")
        staged.replace(path)
        if result.get("collectionFailed") or result.get("partial"):
            print("::warning::Прокаты: не все цены удалось сверить; прежние тарифы не считаются новыми.")
        return result
    finally:
        staged.unlink(missing_ok=True)


def update(out, cache, force=False, with_rentals=False):
    copy_snapshots(cache,out)

    def previous(name):
        return (cache/name).resolve().as_uri() if (cache/name).is_file() and (out/name).is_file() else SITE+name

    def news():
        path=out/"live-news.json"
        try:
            server.export_news(path,previous("live-news.json"))
        except (SystemExit,ValueError,OSError):
            if path.exists():
                raise
            server.export_news(path)

    def calendar():
        paths=[str(cache/name) if (cache/name).is_file() and (out/name).is_file() else SITE+name for name in FILES[1:3]]
        snapshot,_=races.export_all(out/FILES[1],out/FILES[2],out/"live-races",*paths)
        if snapshot.get("collectionStatus") == "partial":
            print("::warning::Обновилась часть источников календаря. Старые даты недоступных источников не подтверждены.")
        elif snapshot.get("collectionFailed"):
            print("::warning::Календарь не обновился. Сохранены предыдущие данные.")

    def catalog():
        source=Path(__file__).resolve().parents[1]/"assets/shop-catalog.js"
        base=shop.read_catalog(source.read_text(encoding="utf-8"))
        path=out/"shop-catalog.js"
        if (cache/path.name).exists() and path.exists():
            old=shop.read_catalog(path.read_text(encoding="utf-8"))
        else:
            try:
                old=shop.read_catalog(shop.fetch(SITE+path.name)[0])
            except (OSError,ValueError):
                print("::warning::Нет прошлого каталога. Используется снимок из Git.")
                old=shop.read_catalog(source.read_text(encoding="utf-8"))
        now=datetime.now(timezone.utc)
        run = shop.refresh(base,old,now,force)
        if run is None:
            print("Магазин за этот запуск: очередь пуста, запросов 0, предложений 0.")
        else:
            print("Магазин за этот запуск:", run)
        if config := os.environ.get("ENDURO_SHOP_FEEDS_CONFIG", "").strip():
            repo=Path(__file__).resolve().parents[1]
            try:
                config_path=(repo/config).resolve()
                if not config_path.is_relative_to(repo):
                    raise ValueError("Конфигурация должна находиться в репозитории")
                summary=shop.refresh_seller_feeds(base,old,now,config_path)
                print("Фиды магазинов:",summary)
            except (OSError,ValueError) as exc:
                print(f"::warning::Фиды магазинов не обновились ({type(exc).__name__}). Времена подтверждения сохранены.")
                ids={product["id"] for product in base["products"]}
                base["products"].extend(product for product in old["products"]
                                        if product.get("sellerFeed") and product["id"] not in ids)
                if old.get("sellerFeeds"):
                    base["sellerFeeds"]=old["sellerFeeds"]
        atomic_write_text(path,shop.PREFIX+json.dumps(base,ensure_ascii=False,separators=(",",":"))+";\n",encoding="utf-8")

    jobs = [("Новости",news),("Календарь",calendar),("Магазины",catalog)]
    if with_rentals:
        jobs.append(("Прокаты", lambda: update_rentals(out)))
    outputs={"Новости":FILES[:1],"Календарь":FILES[1:3],"Магазины":FILES[3:],"Прокаты":(RENTALS_FILE,)}
    for label,job in jobs:
        before={name:(out/name).read_bytes() for name in outputs[label] if (out/name).is_file()}
        try:
            job()
            for name in outputs[label]:
                raw=(out/name).read_text(encoding="utf-8")
                if name=="locals-data.json":
                    if not isinstance(json.loads(raw).get("feed"),list):
                        raise ValueError(name)
                    continue
                rows=shop.read_catalog(raw)["products"] if name.endswith(".js") else json.loads(raw)["items"]
                if not rows or len({row["id"] for row in rows if row.get("id")})!=len(rows):
                    raise ValueError(name)
        except (SystemExit,Exception) as exc:
            for name in outputs[label]:
                if name in before:
                    atomic_write_bytes(out/name, before[name])
                else:
                    (out/name).unlink(missing_ok=True)
            print(f"::warning::{label} — обновление не выполнено ({type(exc).__name__}). Оставлен предыдущий снимок.")
    try:
        print("Новые записи в каталоге сообществ:", merge_community_directory(out))
    except (OSError, ValueError, KeyError, TypeError) as exc:
        print(f"::warning::Каталог сообществ сохранён без дополнений ({type(exc).__name__}).")
    for name in FILES[:3]:
        if (out/name).exists():
            data=json.loads((out/name).read_text(encoding="utf-8"))
            print(name,"последний успех",data.get("lastSuccessAt",data.get("checkedAt")))
            source_success = data.get("sourceSuccess")
            if isinstance(source_success, dict):
                for source,stamp in source_success.items():
                    print("  ",source,stamp or "нет успешной проверки")
    if (out/"shop-catalog.js").is_file():
        monitor=shop.read_catalog((out/"shop-catalog.js").read_text(encoding="utf-8")).get("monitor")
        print("Последняя проверка магазина", (monitor or {}).get("checkedAt"))
    if os.environ.get("CLOUDFLARE_WATCHDOG")=="true":
        print("::warning::Публикацию запустил запасной таймер. Проверь основной график и время успешного сбора.")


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


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.parse_args(argv)
    forced=(os.environ.get("GITHUB_EVENT_NAME")=="workflow_dispatch" and os.environ.get("CLOUDFLARE_WATCHDOG")!="true") or os.environ.get("SCHEDULE_CRON")=="0 6,18 * * *"
    assets=Path("public/assets")
    update(assets,Path(".feed-backup"),forced,with_rentals=True)
    validate_release(assets)
    backup=Path(".feed-backup")
    used=Path(".feed-used")
    if used.exists():
        shutil.rmtree(used)
    if backup.exists():
        backup.rename(used)
    copy_snapshots(assets,backup)
    retain_covers(used,assets,backup)


if __name__=="__main__":
    main()
