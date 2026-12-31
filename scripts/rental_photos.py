"""Привязка фотографий только внутри карточки техники одного проката."""
import hashlib
import io
import json
import re
from urllib.error import HTTPError
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import quote, urljoin, urlsplit
from urllib.request import Request, build_opener

from rental_monitor import NoRedirect, read_with_retry

CARDS = {
    "r2": ".tech", "r3": ".image_short", "r4": ".tech",
    "r5": ".b06_card", "r6": ".fe11_feature_wrap", "r8": ".elementor-widget-wrap",
    "r12": ".b06_card", "r13": ".t853__content,.t923__wrapper",
    "r14": ".t923__wrapper", "r15": ".arenda__item__content",
    "r17": ".t-card__col", "r19": ".elements-list", "r20": ".elementor-image-box-wrapper",
}
EXTRA = {
    "r7": ["https://crossmania.club/enduro", "https://crossmania.club/pitbike"],
    "r18": ["https://enduro.club/pitbike"],
    "r16": ["https://www.adventurerent.ru/moto_arenda_bmw/"], "r13": ["https://prokatenduro.ru/prokat-pitbajkov", "https://prokatenduro.ru/elektrobayk"]}
CDN = {"static.tildacdn.com", "static.tildacdn.net", "static.tildacdn.info"}


def download(url, limit):
    try:
        return read_with_retry(url, lambda target: _download(target, limit))
    except HTTPError as exc:
        exc.close()
        raise


def _download(url, limit):
    url = quote(url, safe=":/?&=%+._-~")
    req = Request(url, headers={"User-Agent": "EnduroPulse/1.0"})
    with build_opener(NoRedirect()).open(req, timeout=14) as response:
        data = response.read(limit + 1)
        if response.status != 200 or len(data) > limit:
            raise ValueError("size/status")
        return data


def key(label):
    label = label.lower().replace("к125", "k125").replace("см³", "").replace("ktm adventure 890 r", "ktm 890 adventure r")
    label = re.sub(r"ktm exc(\d+)f", r"ktm \1 exc-f", label)
    return re.sub("[^a-zа-яё0-9]", "", label)


def federation_cards(soup):
    # В Zero Block заголовки и фото соседствуют по координатам, а не по порядку HTML.
    labels = {
        "Прокат эндуро 150-250": "Эндуро 150–250 см³",
        "Прокат эндуро 300 куб.см водянка": "Эндуро 300 см³ с жидкостным охлаждением",
        "Аренда Питбайков": "Питбайк",
    }
    for block in soup.select('.r[data-record-type="396"]'):
        headings, photos = [], []
        for element in block.select(".tn-elem"):
            try:
                x, y, width = (int(element[f"data-field-{field}-value"]) for field in ("left", "top", "width"))
            except (KeyError, ValueError):
                continue
            label = labels.get(element.get_text(" ", strip=True))
            if label:
                headings.append((x, y, label))
            img = element.select_one("[data-original]")
            if img and width >= 300 and re.search(r"\.jpe?g$", img["data-original"], re.I):
                photos.append((x, y, width, img["data-original"]))
        for left, top, label in headings:
            urls = [src for x, y, w, src in photos if x <= left < x + w and 0 < top - y < 550]
            if len(urls) == 1:
                yield label, urls[0]


def cards(rid, html, page):
    from bs4 import BeautifulSoup
    if rid == "r21":
        src = re.search(r'src="(data\.jsx\?v=\d{1,8})"', html)
        if src:
            text = download(urljoin(page, src[1]), 500000).decode()
            for path, label in re.findall(r"img:\s*IMG\+'(bikes/[\w.-]+)',\s*name:\s*'([^']+)'", text):
                yield label, "images/" + path
        return
    soup = BeautifulSoup(html, "html.parser")
    if rid == "r1":
        for card in soup.select(".t853__content"):
            photo = card.select_one("[data-original]")
            if photo and card.get_text(" ", strip=True).startswith("Аренда мотоциклов"):
                yield "Парк клуба", photo["data-original"]
        return
    if rid == "r11":
        images = soup.select("img[alt][src]")
        for image in sorted(images, key=lambda img: "на площадке" not in img["alt"]):
            for kind in ("Питбайк", "Эндуро"):
                if image["alt"].startswith(kind + " из нашего парка"):
                    yield "Парк " + kind, image["src"]
        return
    if rid == "r27":
        post = soup.select_one('[data-post="ridetourenduro/16"] .tgme_widget_message_photo_wrap')
        if post:
            url = re.search(r"url\('([^']+)'\)", post.get("style", ""))
            if url:
                yield "Парк клуба", url[1]
        return
    if rid in ("r9", "r22"):
        selector = ".swiper-slide" if rid == "r9" else ".equipment-card"
        for card in soup.select(selector):
            if card.h3 and len(card.select("img[src]")) == 1:
                label = card.h3.get_text(" ", strip=True)
                if rid == "r9" or card.img.get("alt") == label:
                    yield label, card.img["src"]
        return
    if rid == "r7":
        for image in soup.select(".t730__bgimg[data-original]"):
            slide = image.find_parent(class_="t-slds__item")
            if slide and len(slide.select(".t730__bgimg")) == 1:
                yield next(slide.stripped_strings, ""), image["data-original"]
        return
    if rid == "r18":
        yield from federation_cards(soup)
        return
    if rid == "r16":
        for row in soup.select("tr"):
            title = row.get_text(" ", strip=True).split("Стоимость:")[0].strip()
            details = row.find_next_sibling("tr")
            if title.startswith("BMW ") and "/" not in title and details and details.img:
                yield title.replace("GS 1200", "R1200GS"), details.img.get("src", "")
        return
    if rid == "r20":
        for block in soup.select(".elementor-container"):
            if len(block.select("img")) == 1 and block.get_text(" ", strip=True).lower().startswith('тренировка "husqvarna fe 350'):
                yield "Husqvarna FE 350", block.img.get("src", "")
    for card in soup.select(CARDS.get(rid, "article,figure")):
        images = card.select("img,[data-original]")
        if len(images) != 1:
            continue
        img = images[0]
        url = img.get("data-original") or img.get("data-src") or img.get("src")
        if not url:
            continue
        title = card.get_text(" ", strip=True)
        if rid == "r20":
            heading = card.select_one(".elementor-image-box-title")
            if not heading:
                continue
            title = heading.get_text(strip=True)
        if rid in ("r2", "r4") and len(list(card.stripped_strings)) > 1:
            title = list(card.stripped_strings)[1]
        if rid == "r12" and title.startswith("Питбайк SSSR") and "автоматическую" in title:
            title = "Питбайк SSSR (автомат)"
        if rid == "r17":
            title = re.sub(r"\d{2}/\d{2}", "", title)
        if rid in CARDS:
            yield title[:100], url
        elif img.get("alt"):
            yield img["alt"], url


def match(names, title):
    text = key(title)
    matches = [n for n in dict.fromkeys(names) if len(key(n)) >= 4 and key(n) in text]
    matches = list({key(n): n for n in reversed(matches)}.values())
    best = [n for n in matches if not any(key(n) != key(o) and key(n) in key(o) for o in matches)]
    if len(best) == 1:
        return best[0]


def collect(job):
    rid, page, names = job
    found = {}
    try:
        html = download(page, 4000000).decode("utf8", "replace")
        return rid, match_cards(rid, page, names, html)
    except Exception as exc:
        print(rid, page, type(exc).__name__, flush=True)
    return rid, found


def match_cards(rid, page, names, html):
    found = {}
    for title, src in cards(rid, html, page):
        name = match(names, title)
        url = urljoin(page, src)
        parsed = urlsplit(url)
        allowed = parsed.netloc in CDN | {urlsplit(page).netloc}
        if rid == "r27":
            allowed = re.fullmatch(r"cdn[0-9]+\.telesco\.pe", parsed.netloc) and parsed.path.startswith("/file/")
        if name and parsed.scheme == "https" and allowed:
            found.setdefault(name, url)
    print(rid, len(found), page, flush=True)
    return found


def save_photo(job):
    from PIL import Image, ImageOps
    rid, name, url, directory = job
    try:
        raw = download(url, 10000000)
        with Image.open(io.BytesIO(raw), formats=["JPEG", "PNG", "WEBP"]) as im:
            if min(im.size) < 100 or im.width * im.height > 24000000 or im.width > 3 * im.height:
                raise ValueError("dimensions")
            im.thumbnail((960, 800))
            buf = io.BytesIO()
            ImageOps.exif_transpose(im).save(buf, "WEBP", quality=84)
        data = buf.getvalue()
        file = rid + "-" + hashlib.sha256(data).hexdigest()[:16] + ".webp"
        target = directory / file
        if not target.exists():
            target.write_bytes(data)
        return rid, name, "./assets/rentals/fleet/" + file
    except Exception as exc:
        print(rid, name, type(exc).__name__, urlsplit(url).hostname, flush=True)
        return rid, name, None


def rental_catalog():
    source = (Path(__file__).resolve().parents[1] / "data.js").read_text("utf8")
    return json.JSONDecoder().raw_decode(source.split("\n  rentals: ", 1)[1])[0]


def refresh(out, snapshot):
    rentals = rental_catalog()
    directory = out / "rentals" / "fleet"
    directory.mkdir(exist_ok=True, parents=True)
    jobs = []
    for rental in rentals:
        rid = rental["id"]
        names = [b.get("exampleKey", b["name"]) for b in rental["bikes"]]
        for row in snapshot["items"]:
            if row["id"] == rid:
                names.extend(n for n in row.get("models", []) if n not in names)
        for page in [rental["fleetSource"], *EXTRA.get(rid, [])]:
            jobs.append((rid, page, names))
    photos = {}
    with ThreadPoolExecutor(max_workers=5) as pool:
        queue = [(rid, name, url, directory) for rid, found in pool.map(collect, jobs)
                 for name, url in found.items()]
        for rid, name, path in pool.map(save_photo, queue):
            if path:
                photos.setdefault(rid, {})[name] = path
    return photos


def update_photos(out, result, previous):
    photos = {}
    saved = previous.get("fleetPhotos")
    for rid, entries in (saved if isinstance(saved, dict) else {}).items():
        if not re.fullmatch(r"r[0-9]+", rid) or not isinstance(entries, dict):
            continue
        for name, path in entries.items():
            if not isinstance(path, str) or not re.fullmatch(
                rf"\./assets/rentals/fleet/{rid}-[a-f0-9]{{16}}\.webp", path
            ):
                continue
            if (out / path.removeprefix("./assets/")).is_file():
                photos.setdefault(rid, {})[name] = path
    current = refresh(out, result)
    for rid, entries in current.items():
        photos.setdefault(rid, {}).update({name.lower(): path for name, path in entries.items()})
    # После очистки кеша Pages журнал может ещё не содержать ни одного фото клуба.
    # Восстанавливаем только файлы, действительно входящие в эту сборку.
    rentals = rental_catalog()
    club = next(r for r in rentals if r["id"] == "r3")
    for bike in club["bikes"]:
        path = bike.get("photo", "")
        if path.startswith("./assets/rentals/fleet/r3-") and (out / path.removeprefix("./assets/")).is_file():
            photos.setdefault("r3", {}).setdefault(bike["name"].lower(), path)
    checked = sorted(name.lower() for name in current.get("r3", {}))
    missing = sorted(set(photos.get("r3", {})) - set(checked))
    result["fleetPhotos"] = photos
    result["pitbikeGaragePhotos"] = {"checked": checked, "retained": missing}
    print(f"Питбайк Гараж: загружено {len(checked)}, сохранено прежних {len(missing)}", flush=True)
    if missing:
        print("::warning::Питбайк Гараж: использованы прежние фотографии: " + ", ".join(missing))
