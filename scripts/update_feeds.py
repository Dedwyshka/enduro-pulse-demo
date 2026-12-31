"""Обновление данных независимо от выпуска интерфейса. Кэш содержит только публичные снимки."""
import argparse
import json
import os
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path

_SCRIPTS_DIR = str(Path(__file__).resolve().parent)
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

from atomic_io import atomic_write_bytes, atomic_write_text
from feed_snapshots import (  # noqa: F401
    COMMUNITY_FILE,
    FILES,
    RENTALS_FILE,
    REPO_ASSETS,
    community_key,
    copy_snapshots,
    merge_community_directory,
    read_rental_snapshot,
    retain_covers,
    validate_release,
)
import races_monitor as races
import rental_monitor as rentals
import server
from server_lib.news_queue_sync import sync_news_with_queue
import shop_monitor as shop

SITE = "https://dedwyshka.github.io/enduro-pulse-demo/assets/"


def update_rentals(out, now=None, force=False):
    now = now or datetime.now(timezone.utc)
    path = out / RENTALS_FILE
    try:
        previous = read_rental_snapshot(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        try:
            previous = read_rental_snapshot(shop.fetch(SITE + RENTALS_FILE)[0])
            atomic_write_text(path, json.dumps(previous, ensure_ascii=False) + "\n", encoding="utf-8")
        except (OSError, ValueError):
            previous = None
    if previous:
        try:
            attempted = datetime.fromisoformat(previous["attemptedAt"].replace("Z", "+00:00"))
            seconds = (now - attempted).total_seconds()
            interval = 1800 if previous.get("collectionFailed") or previous.get("partial") else 3600
            needs_photo_check = (out / "rentals").is_dir() and not previous.get("pitbikeGaragePhotos", {}).get("checked") and (
                "pitbikeGaragePhotos" not in previous or Path(".pbg-input").is_dir()
            )
            if not force and not needs_photo_check and 0 <= seconds <= interval:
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
                result["items"].append({**row, "status": "stale"})
                if not result.get("collectionFailed"):
                    result["partial"] = True
        if (out / "rentals").is_dir():
            from rental_photos import update_photos
            update_photos(out, result, previous or {})
        # Verify the serialized contract before replacing the public artifact.
        staged.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
        staged.replace(path)
        if result.get("collectionFailed") or result.get("partial"):
            print("::warning::Прокаты: не все цены удалось сверить; прежние тарифы не считаются новыми.")
        return result
    finally:
        staged.unlink(missing_ok=True)


def update(out, cache, force=False, with_rentals=False):
    copy_snapshots(cache, out)

    def previous(name):
        return (cache / name).resolve().as_uri() if (cache / name).is_file() and (out / name).is_file() else SITE + name

    def read_previous_news_items(path):
        for candidate in (path, cache / "live-news.json"):
            if not candidate.is_file():
                continue
            try:
                data = json.loads(candidate.read_text(encoding="utf-8"))
                if isinstance(data, dict) and isinstance(data.get("items"), list):
                    return [item for item in data["items"] if isinstance(item, dict)]
            except (OSError, ValueError):
                continue
        return []

    def news():
        path = out / "live-news.json"
        previous_items = read_previous_news_items(path)
        try:
            server.export_news(path, previous("live-news.json"))
        except (SystemExit, ValueError, OSError):
            if path.exists():
                raise
            server.export_news(path)
        sync_news_with_queue(path, previous_items)

    def calendar():
        paths = [str(cache / name) if (cache / name).is_file() and (out / name).is_file() else SITE + name for name in FILES[1:3]]
        snapshot, _ = races.export_all(out / FILES[1], out / FILES[2], out / "live-races", *paths)
        if snapshot.get("collectionStatus") == "partial":
            print("::warning::Обновилась часть источников календаря. Старые даты недоступных источников не подтверждены.")
        elif snapshot.get("collectionFailed"):
            print("::warning::Календарь не обновился. Сохранены предыдущие данные.")

    def catalog():
        source = Path(__file__).resolve().parents[1] / "assets/shop-catalog.js"
        base = shop.read_catalog(source.read_text(encoding="utf-8"))
        path = out / "shop-catalog.js"
        if (cache / path.name).exists() and path.exists():
            old = shop.read_catalog(path.read_text(encoding="utf-8"))
        else:
            try:
                old = shop.read_catalog(shop.fetch(SITE + path.name)[0])
            except (OSError, ValueError):
                print("::warning::Нет прошлого каталога. Используется снимок из Git.")
                old = shop.read_catalog(source.read_text(encoding="utf-8"))
        now = datetime.now(timezone.utc)
        run = shop.refresh(base, old, now, force)
        if run is None:
            print("Магазин за этот запуск: очередь пуста, запросов 0, предложений 0.")
        else:
            print("Магазин за этот запуск:", run)
        if config := os.environ.get("ENDURO_SHOP_FEEDS_CONFIG", "").strip():
            repo = Path(__file__).resolve().parents[1]
            try:
                config_path = (repo / config).resolve()
                if not config_path.is_relative_to(repo):
                    raise ValueError("Конфигурация должна находиться в репозитории")
                summary = shop.refresh_seller_feeds(base, old, now, config_path)
                print("Фиды магазинов:", summary)
            except (OSError, ValueError) as exc:
                print(f"::warning::Фиды магазинов не обновились ({type(exc).__name__}). Времена подтверждения сохранены.")
                ids = {product["id"] for product in base["products"]}
                base["products"].extend(product for product in old["products"]
                                        if product.get("sellerFeed") and product["id"] not in ids)
                if old.get("sellerFeeds"):
                    base["sellerFeeds"] = old["sellerFeeds"]
        atomic_write_text(path, shop.PREFIX + json.dumps(base, ensure_ascii=False, separators=(",", ":")) + ";\n", encoding="utf-8")

    jobs = [("Новости", news), ("Календарь", calendar), ("Магазины", catalog)]
    if with_rentals:
        jobs.append(("Прокаты", lambda: update_rentals(out, force=force)))
    outputs = {"Новости": FILES[:1], "Календарь": FILES[1:3], "Магазины": FILES[3:], "Прокаты": (RENTALS_FILE,)}
    for label, job in jobs:
        before = {name: (out / name).read_bytes() for name in outputs[label] if (out / name).is_file()}
        try:
            job()
            for name in outputs[label]:
                raw = (out / name).read_text(encoding="utf-8")
                if name == "locals-data.json":
                    if not isinstance(json.loads(raw).get("feed"), list):
                        raise ValueError(name)
                    continue
                rows = shop.read_catalog(raw)["products"] if name.endswith(".js") else json.loads(raw)["items"]
                if not rows or len({row["id"] for row in rows if row.get("id")}) != len(rows):
                    raise ValueError(name)
        except (SystemExit, Exception) as exc:
            for name in outputs[label]:
                if name in before:
                    atomic_write_bytes(out / name, before[name])
                else:
                    (out / name).unlink(missing_ok=True)
            print(f"::warning::{label} — обновление не выполнено ({type(exc).__name__}). Оставлен предыдущий снимок.")
    try:
        print("Новые записи в каталоге сообществ:", merge_community_directory(out))
    except (OSError, ValueError, KeyError, TypeError) as exc:
        print(f"::warning::Каталог сообществ сохранён без дополнений ({type(exc).__name__}).")
    for name in FILES[:3]:
        if (out / name).exists():
            data = json.loads((out / name).read_text(encoding="utf-8"))
            print(name, "последний успех", data.get("lastSuccessAt", data.get("checkedAt")))
            source_success = data.get("sourceSuccess")
            if isinstance(source_success, dict):
                for source, stamp in source_success.items():
                    print("  ", source, stamp or "нет успешной проверки")
    if (out / "shop-catalog.js").is_file():
        monitor = shop.read_catalog((out / "shop-catalog.js").read_text(encoding="utf-8")).get("monitor")
        print("Последняя проверка магазина", (monitor or {}).get("checkedAt"))
    if os.environ.get("CLOUDFLARE_WATCHDOG") == "true":
        print("::warning::Публикацию запустил запасной таймер. Проверь основной график и время успешного сбора.")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.parse_args(argv)
    forced = (os.environ.get("GITHUB_EVENT_NAME") == "workflow_dispatch" and os.environ.get("CLOUDFLARE_WATCHDOG") != "true") or os.environ.get("SCHEDULE_CRON") == "0 6,18 * * *"
    assets = Path("public/assets")
    update(assets, Path(".feed-backup"), forced, with_rentals=True)
    validate_release(assets)
    backup = Path(".feed-backup")
    used = Path(".feed-used")
    if used.exists():
        shutil.rmtree(used)
    if backup.exists():
        backup.rename(used)
    copy_snapshots(assets, backup)
    retain_covers(used, assets, backup)


if __name__ == "__main__":
    main()
