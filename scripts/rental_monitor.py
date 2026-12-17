"""Публичные тарифы прокатов. Это не проверка мест, расписания или завоза техники."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from html.parser import HTMLParser
from http.client import HTTPException
import json
from pathlib import Path
import re
from urllib.parse import unquote, urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request


SOURCES = {
    "r1": "https://endurotrailhouse.ru/",
    "r2": "https://pitbike24.ru/prokat-pitbaykov-enduro-istra",
    "r4": "https://pitbike24.ru/prokat-pitbaykov-domodedovo",
    "r5": "https://pushkino.krossmoto.ru/",
    "r12": "https://zvenigorod.krossmoto.ru/",
    "r22": "https://prokatpit.ru/",
}
PUBLISHED = "https://dedwyshka.github.io/enduro-pulse-demo/assets/live-rentals.json"

# Order is part of each adapter's contract. No «софт»/«хард» guessed from «эндуро».
GROUPS = (
    ("group-90", "Групповой заезд", 90, None),
    ("extended-120", "Расширенный заезд", 120, None),
)
PACKAGES = {
    "r1": (
        ("pit-180", "Тур на питбайке 125 см³", 180, "Питбайк"),
        ("full-180", "Тур на полноразмерном мотоцикле", 180, None),
        ("pit-300", "Тур «Экстрим» на питбайке 125 см³", 300, "Питбайк"),
        ("full-300", "Тур «Экстрим» на полноразмерном мотоцикле", 300, None),
    ),
    "r2": GROUPS,
    "r4": GROUPS,
    "r5": (
        ("pit-60", "Питбайк для новичков", 60, "Питбайк"),
        ("cross-120", "Кроссовый мотоцикл для опытных", 120, None),
    ),
    "r12": tuple((f"ride-{n}", "Прогулка на мотоцикле", n, None) for n in (60, 120, 180, 240)),
    "r22": (
        ("pit-120", "Питбайк", 120, "Питбайк"),
        ("enduro-120", "Эндуро", 120, None),
        ("full-120", "Полноразмерный эндуро", 120, None),
    ),
}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None  # A branch page redirecting to a generic listing is not a match.


def fetch(url):
    if url not in SOURCES.values() and url != PUBLISHED:
        raise ValueError("unapproved source")
    req = Request(url, headers={"User-Agent": "EnduroPulse/1.0 (+https://dedwyshka.github.io/enduro-pulse-demo/)"})
    limit = 1_500_000
    with build_opener(NoRedirect()).open(req, timeout=10) as response:
        if response.status != 200 or response.geturl() != url:
            raise ValueError("unexpected source")
        raw = response.read(limit + 1)
        if len(raw) > limit:
            raise ValueError("oversized response")
        return raw.decode("utf-8-sig")


class VisibleText(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []
        self.hidden = None

    def handle_starttag(self, tag, attrs):
        if not self.hidden and tag in {"script", "style", "template", "noscript", "svg"}:
            self.hidden = tag

    def handle_endtag(self, tag):
        if tag == self.hidden:
            self.hidden = None

    def handle_data(self, text):
        if not self.hidden:
            self.parts.append(text)


# Require entire, labelled tariffs. Do not select the lowest number on a page:
# it may be a gift card, an instructor fee, or a trial with mandatory subscription.
PRICE = r"([1-9][0-9]? ?[0-9]{3})"


def one(text, pattern):
    matches = set(re.findall(pattern, text, re.I))
    if len(matches) != 1:
        raise ValueError("missing or ambiguous price block")
    return matches.pop()


def amounts(match):
    return [int(value.replace(" ", "")) for value in match]


def parse(rid, html):
    """Return pairs of weekday/weekend rates and the optional extra guide fee."""
    parser = VisibleText()
    parser.feed(html)
    parser.close()
    text = " ".join(" ".join(parser.parts).split())
    if rid in ("r2", "r4"):
        city = "Истре" if rid == "r2" else "Домодедово"
        if not re.match(fr"Прокат (?:эндуро и питбайков|питбайков и эндуро) в {city}\b", text, re.I):
            raise ValueError("wrong branch")
        pairs = []
        for label, hours in (("Групповой заезд", r"1[,.]5"), ("Расширенный заезд", "2")):
            block = one(text, fr"\b{label} {hours} часа от {PRICE} ₽ Будни {PRICE} / выходные {PRICE} ₽(?= Группа\b)")
            start, work, weekend = amounts(block)
            if start != min(work, weekend):
                raise ValueError("inconsistent group prices")
            pairs.append((work, weekend))
        return pairs, None

    if rid == "r1":
        # Parse table columns by header. Do not mix in training on the practice
        # ground or the 7–8 h all-day package (no precise duration).
        head = (r"Полная экипировка, - Сопровождение гида-инструктора,.{0,120}"
                r"\| Категория \| 3 часа \(тур\) \| Тур «Экстрим» \(5 часов\) "
                r"\| Дневной тур \([^|]{1,60}\) ")
        cells = fr"\| {PRICE} ₽ \| {PRICE} ₽ \| {PRICE} ₽ \|"
        pit, extreme, _, full, extreme_full, _ = amounts(one(
            text, head + fr"\| Питбайки 125 кубов {cells} \| Китайские полноразмерные {cells}"))
        prices = [pit, full, extreme, extreme_full]
    elif rid == "r22":
        price = (fr"{PRICE} руб / 2 часа За 2 часа с полной экипировкой\. "
                 fr"Инструктор оплачивается отдельно: {PRICE} руб / 1 час")
        row = one(text, fr"Тарифы Стоимость услуг проката Питбайк {price} Записаться на прокат "
                        fr"Эндуро мотоцикл {price} Забронировать эндуро "
                        fr"Полноразмерный эндуро мотоцикл {price} Забронировать")
        pit, fee, enduro, fee2, full, fee3 = amounts(row)
        if fee != fee2 or fee != fee3:
            raise ValueError("ambiguous guide fee")
        return [(p, p) for p in (pit, enduro, full)], fee
    elif rid == "r5":
        row = one(text, fr"Цена проката в Пушкино {PRICE} руб Катание на кроссовом мотоцикле, "
                        fr"Питбайк \(для новичков, с 14 лет\), 1 час Записаться "
                        fr"{PRICE} руб Катание на кроссовом мотоцикле, "
                        fr"кроссовый мотоцикл \(для опытного\), 2 часа Записаться")
        prices = amounts(row)
    elif rid == "r12":
        # Exclude training without a defined duration. Only exact rides count.
        prefix = fr"{PRICE} руб Прогулка на мотоцикле, "
        row = one(text, fr"Цена проката в Звенигороде {prefix}1 час Записаться "
                        fr".{{0,240}}?Записаться {prefix}2 часа Записаться "
                        fr"{prefix}3 часа Записаться {prefix}4 часа Записаться")
        prices = amounts(row)
    else:
        raise ValueError("unknown source")
    return [(p, p) for p in prices], None


def item(rid, timestamp, pairs, fee, status):
    if len(pairs) != len(PACKAGES[rid]) or (fee is not None) != (rid == "r22"):
        raise ValueError("incomplete tariff set")
    if fee is not None and (type(fee) is not int or not 1_000 <= fee < 50_000):
        raise ValueError("invalid fee")
    note = {
        "r1": "Туры с экипировкой и гидом-инструктором.",
        "r5": "Зимние выезды и ограничения по возрасту уточняйте у клуба.",
        "r12": "Уточните у клуба условия выезда и модель мотоцикла.",
    }.get(rid, "Цены для группового формата. Праздничные дни уточняйте у клуба.")
    if fee is not None:
        note = f"Экипировка включена. Инструктор отдельно: {fee:,} ₽/ч.".replace(",", " ")
    tariffs = []
    for (key, label, duration, bike), (weekday, weekend) in zip(PACKAGES[rid], pairs):
        if any(type(p) is not int or not 1_000 <= p < 100_000 for p in (weekday, weekend)):
            raise ValueError("invalid price")
        if rid not in ("r2", "r4") and weekday != weekend:
            raise ValueError("unexpected day-specific prices")
        tariffs.append({"id": key, "label": label, "durationMinutes": duration, "bikeClass": bike,
                        "weekdayPrice": weekday, "weekendPrice": weekend, "instructorHourlyPrice": fee})
    return {"id": rid, "sourceUrl": SOURCES[rid], "checkedAt": timestamp, "status": status,
            "note": note, "tariffs": tariffs}


def previous_items(previous, now):
    """Rebuild only known tariffs; never propagate arbitrary cached URLs/markup."""
    try:
        if isinstance(previous, dict):
            snapshot = previous
        elif previous == PUBLISHED:
            snapshot = json.loads(fetch(PUBLISHED))
        else:
            if str(previous).startswith("file:///"):
                previous = unquote(urlsplit(previous).path)
            snapshot = json.loads(Path(previous).read_text(encoding="utf-8"))
        if not isinstance(snapshot, dict) or snapshot.get("schemaVersion") != 1 or not isinstance(snapshot.get("items"), list):
            return {}
    except (OSError, ValueError, HTTPException, TypeError):
        return {}
    result = {}
    for entry in snapshot["items"]:
        try:
            rid = entry["id"]
            date = entry["checkedAt"]
            ts = datetime.fromisoformat(date.replace("Z", "+00:00"))
            if ts > now or entry["sourceUrl"] != SOURCES[rid]:
                continue
            rows = entry["tariffs"]
            prices = [(row["weekdayPrice"], row["weekendPrice"]) for row in rows]
            old = item(rid, date, prices, rows[0].get("instructorHourlyPrice"), "stale")
            if old["tariffs"] == rows:
                result[rid] = old
        except (ValueError, KeyError, TypeError, IndexError, AttributeError):
            continue
    return result


def export(out_path, previous=None):
    """Write a staged snapshot, retaining original checkedAt per stale branch."""
    out_path = Path(out_path)
    now = datetime.now(timezone.utc).replace(microsecond=0)
    stamp = now.isoformat().replace("+00:00", "Z")
    old = previous_items(out_path if previous is None else previous, now)

    def collect(rid):
        try:
            pairs, fee = parse(rid, fetch(SOURCES[rid]))
            return item(rid, stamp, pairs, fee, "ok"), None
        except (OSError, HTTPException):
            return old.get(rid), "fetch_failed"
        except (ValueError, AssertionError, RecursionError):
            return old.get(rid), "unconfirmed_tariffs"

    items, errors = [], {}
    with ThreadPoolExecutor(max_workers=3) as pool:
        for rid, (entry, error) in zip(SOURCES, pool.map(collect, SOURCES)):
            if entry:
                items.append(entry)
            if error:
                errors[rid] = error
    success = len(SOURCES) - len(errors)
    latest = max((entry["checkedAt"] for entry in items), default=None,
                 key=lambda value: datetime.fromisoformat(value.replace("Z", "+00:00")))
    result = {"schemaVersion": 1, "attemptedAt": stamp, "lastSuccessAt": latest,
              "checkedAt": latest, "sourceCount": len(SOURCES), "successCount": success,
              "collectionFailed": not success, "partial": bool(success and errors),
              "errors": errors, "items": items}
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    return result
