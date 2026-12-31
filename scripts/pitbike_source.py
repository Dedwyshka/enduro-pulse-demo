"""Получить исходные файлы Питбайк Гаража со второго узла текущей сборки."""
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPException
from pathlib import Path

from rental_monitor import SOURCES, photo_input_name, fetch, parse
from rental_photos import download, match_cards, rental_catalog


def main(folder):
    folder.mkdir(parents=True, exist_ok=True)

    def store(url):
        try:
            body = download(url, 10000000)
            (folder / photo_input_name(url)).write_bytes(body)
            return True
        except (OSError, ValueError, HTTPException) as exc:
            print(url, type(exc).__name__)
            return False

    try:
        text = fetch(SOURCES["r3"])
        parse("r3", text)
        (folder / photo_input_name(SOURCES["r3"])).write_bytes(text.encode("utf8"))
    except (OSError, ValueError, HTTPException, AssertionError) as exc:
        print("Тарифы:", type(exc).__name__)

    club = next(r for r in rental_catalog() if r["id"] == "r3")
    page = club["fleetSource"]
    try:
        html = download(page, 4000000)
        images = match_cards("r3", page, [b["name"] for b in club["bikes"]], html.decode("utf8"))
        if images:
            (folder / photo_input_name(page)).write_bytes(html)
        with ThreadPoolExecutor(max_workers=3) as pool:
            print("Скачано фотографий:", sum(pool.map(store, set(images.values()))))
    except (OSError, ValueError, HTTPException) as exc:
        print("Фотографии:", type(exc).__name__)


if __name__ == "__main__":
    main(Path("pbg-source"))
