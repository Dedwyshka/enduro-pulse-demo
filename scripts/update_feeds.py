"""Обновление данных независимо от выпуска интерфейса. Кэш содержит только публичные снимки."""
import json
import os
import re
import shutil
from datetime import datetime, timezone
from pathlib import Path
import races_monitor as races
import server
import shop_monitor as shop

SITE = "https://dedwyshka.github.io/enduro-pulse-demo/assets/"
FILES = ("live-news.json", "live-races.json", "locals-data.json", "shop-catalog.js")


def copy_snapshots(source, target):
    target.mkdir(exist_ok=True, parents=True)
    for name in FILES:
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
                        (target/rel).parent.mkdir(exist_ok=True,parents=True)
                        shutil.copyfile(source/rel,target/rel)
            (target/name).write_text(raw,encoding="utf-8")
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
        archived = json.loads(index.read_text()) if index.exists() else {}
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
            (folder/rel).parent.mkdir(exist_ok=True,parents=True)
            shutil.copyfile(src,folder/rel)
        kept[name] = [age+1, removed]
    (backup/"cover-archive.json").write_text(json.dumps(kept))
    print("Архив обложек",len(kept),"файлов")


def update(out, cache, force=False):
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
        paths=[str(cache/name) if (cache/name).exists() else SITE+name for name in FILES[1:3]]
        snapshot,_=races.export_all(out/FILES[1],out/FILES[2],out/"live-races",*paths)
        if snapshot.get("collectionFailed"):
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
        shop.refresh(base,old,datetime.now(timezone.utc),force)
        path.write_text(shop.PREFIX+json.dumps(base,ensure_ascii=False,separators=(",",":"))+";\n",encoding="utf-8")

    for label,job in [("Новости",news),("Календарь",calendar),("Магазины",catalog)]:
        try:
            job()
        except (SystemExit,Exception) as exc:
            print(f"::warning::{label} — обновление не выполнено ({type(exc).__name__}). Оставлен предыдущий снимок.")
    for name in FILES[:3]:
        if (out/name).exists():
            data=json.loads((out/name).read_text(encoding="utf-8"))
            print(name,"последний успех",data.get("lastSuccessAt",data.get("checkedAt")))
            for source,stamp in data.get("sourceSuccess",{}).items():
                print("  ",source,stamp or "нет успешной проверки")
    if (out/"shop-catalog.js").is_file():
        monitor=shop.read_catalog((out/"shop-catalog.js").read_text(encoding="utf-8")).get("monitor")
        print("Последняя проверка магазина",monitor)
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


if __name__=="__main__":
    forced=(os.environ.get("GITHUB_EVENT_NAME")=="workflow_dispatch" and os.environ.get("CLOUDFLARE_WATCHDOG")!="true") or os.environ.get("SCHEDULE_CRON")=="0 6,18 * * *"
    assets=Path("public/assets")
    update(assets,Path(".feed-backup"),forced)
    validate_release(assets)
    backup=Path(".feed-backup")
    if backup.exists():
        backup.rename(".feed-used")
    copy_snapshots(assets,backup)
    retain_covers(Path(".feed-used"),assets,backup)
