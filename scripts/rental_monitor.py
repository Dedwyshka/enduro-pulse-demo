"""Публичные тарифы прокатов. Это не проверка мест, расписания или завоза техники."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from http.client import HTTPException
import json
import hashlib
import os
from pathlib import Path
import re
import sys
import time
from urllib.error import HTTPError
from urllib.parse import unquote, urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request, url2pathname

_SCRIPTS_DIR = str(Path(__file__).resolve().parent)
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

from atomic_io import atomic_write_text  # noqa: E402
from rental_config import GROUPS, NOTES, PACKAGES, PUBLISHED, SOURCES  # noqa: E402, F401
from rental_parsers import PRICE, VisibleText, amounts, one, parse  # noqa: E402, F401


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None  # A branch page redirecting to a generic listing is not a match.


def _extract_js_array(source, marker_pattern, limit=18000):
    matches = list(re.finditer(marker_pattern, source))
    if len(matches) != 1:
        raise ValueError("missing or ambiguous price block")
    start = matches[0].end()
    depth = 1
    in_str = None
    escaped = False
    end = min(len(source), start + limit)
    for idx in range(start, end):
        ch = source[idx]
        if in_str:
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == in_str:
                in_str = None
            continue
        if ch in ("'", '"', "`"):
            in_str = ch
        elif ch == "[":
            depth += 1
        elif ch == "]":
            depth -= 1
            if depth == 0:
                return source[start:idx]
    raise ValueError("missing or ambiguous price block")


def photo_input_name(url):
    return hashlib.sha256(url.encode("utf8")).hexdigest()


def read_with_retry(url, reader):
    """Повторяем только временные сбои на двух проверенных адресах одного клуба."""
    if not url.startswith("https://pitbikegarage.ru/"):
        return reader(url)
    # Артефакт создаётся отдельным заданием только для текущего запуска Pages.
    folder = os.environ.get("PBG_INPUT_DIR")
    if folder:
        file = Path(folder) / photo_input_name(url)
        if file.is_file() and 0 < file.stat().st_size <= 10000000:
            print(f"Питбайк Гараж: резервный сбор {url}", flush=True)
            return file.read_bytes()
    mirror = url.replace("https://pitbikegarage.ru/", "https://www.pitbikegarage.ru/", 1)
    for attempt, target in enumerate((url, mirror, url), 1):
        try:
            return reader(target)
        except (OSError, HTTPException) as exc:
            reason = getattr(exc, "reason", exc)
            print(f"Питбайк Гараж: {target} попытка {attempt}: {type(reason).__name__}: {reason}", flush=True)
            if attempt == 3 or (isinstance(exc, HTTPError) and exc.code not in (408, 500, 502, 503, 504)):
                raise
            if isinstance(exc, HTTPError):
                exc.close()
            time.sleep(attempt)


def fetch(url):
    if url not in SOURCES.values() and url != PUBLISHED:
        raise ValueError("unapproved source")
    document = read_with_retry(url, _read_source)
    if isinstance(document, bytes):
        document = document.decode("utf-8-sig")
    if url != SOURCES["r21"]:
        return document
    # Только явно подключённый прайс клуба. Код страницы не запускается.
    if "ЭндуроЛидер" not in document or "Салтыковка" not in document:
        raise ValueError("unexpected rental page")
    filename = one(document, r'<script type="text/babel" src="(data\.jsx\?v=\d{1,8})"></script>')
    source = _read_source(SOURCES["r21"] + filename)
    return _extract_js_array(source, r"\bconst PRICING\s*=\s*\[")


def _read_source(url):
    req = Request(url, headers={"User-Agent": "EnduroPulse/1.0 (+https://dedwyshka.github.io/enduro-pulse-demo/)"})
    limit = 3_000_000 if url == SOURCES["r7"] else 1_500_000
    try:
        with build_opener(NoRedirect()).open(req, timeout=10) as response:
            if response.status != 200 or response.geturl() != url:
                raise ValueError("unexpected source")
            raw = response.read(limit + 1)
            if len(raw) > limit:
                raise ValueError("oversized response")
            charset = (response.headers.get_content_charset() or "utf-8-sig").strip()
            try:
                return raw.decode(charset)
            except (UnicodeError, LookupError):
                return raw.decode("utf-8-sig", errors="replace")
    except HTTPError as err:
        if urlsplit(url).hostname in ("pitbikegarage.ru", "www.pitbikegarage.ru"):
            err.close()
            raise
        code = err.code
        err.close()
        raise OSError(f"HTTP {code}") from None


def item(rid, timestamp, pairs, fee, status):
    if len(pairs) != len(PACKAGES[rid]) or (fee is not None) != (rid == "r22"):
        raise ValueError("incomplete tariff set")
    if fee is not None and (type(fee) is not int or not 1_000 <= fee < 50_000):
        raise ValueError("invalid fee")
    note = NOTES.get(rid, "Цены для группового формата. Праздничные дни уточняйте у клуба.")
    if fee is not None:
        note = f"Экипировка включена. Инструктор отдельно: {fee:,} ₽/ч.".replace(",", " ")
    tariffs = []
    for (key, label, duration, bike), (weekday, weekend) in zip(PACKAGES[rid], pairs):
        if (rid == "r3") != (weekday is None):
            raise ValueError("unexpected weekend restriction")
        days = (weekend,) if rid == "r3" else (weekday, weekend)
        if any(type(p) is not int or not 1_000 <= p < 100_000 for p in days):
            raise ValueError("invalid price")
        if rid not in ("r2", "r3", "r4", "r8", "r13") and weekday != weekend:
            raise ValueError("unexpected day-specific prices")
        tariffs.append({"id": key, "label": label, "durationMinutes": duration, "bikeClass": bike,
                        "weekdayPrice": weekday, "weekendPrice": weekend, "instructorHourlyPrice": fee})
        if rid == "r3":
            tariffs[-1]["weekendOnly"] = True
        if rid == "r15":
            tariffs[-1]["deposit"] = 30000 if key in ("tenere", "ktm890") else 20000
        if rid in ("r3", "r15", "r23"):
            tariffs[-1]["fromPrice"] = True
        if rid in ("r8", "r13"):
            tariffs[-1]["fridayWeekend"] = True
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
                if hasattr(Path, "from_uri"):
                    previous = Path.from_uri(str(previous))
                else:
                    previous = Path(url2pathname(unquote(urlsplit(str(previous)).path)))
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
            if ts.tzinfo is None:
                ts = ts.replace(tzinfo=timezone.utc)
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


# Названия только из отдельных подписей техники. Не переносим марки из отзывов и рекламных абзацев.
FLEET_LABELS = {
    "r2": (7, r"(?:Детский питбайк 110|BSE EVO \d+|KAYO Basic [\w-]+|BRZ H\d PR\d+|REGULMOTO Athlete \d+|Эндуро 300|KEWS K\d+ NB\d+)"),
    "r4": (3, r"BSE Z\d+[A-Z]? Enduro"),
    "r5": (2, r"(?:Питбайк )?(?:KAYO KRZ\d+|WELS RT\d+E)"),
    "r6": (2, r"(?:Питбайк )?(?:KAYO KRZ\d+|WELS RT\d+E)"),
    "r13": (5, r"(?:Мотоцикл )?(?:BRZ X\d [A-Z\d ]{2,12}|Kayo (?:K\d(?:-L 19/16)?|T\d Enduro))"),
    "r17": (5, r"(?:Мотоцикл кроссовый|Питбайк) KAYO [A-Z\d ()-]+ \d{2}/\d{2}(?: KRZ)? \(\d{4} г\.\)"),
    "r19": (10, r"(?:Средне|Полно)размерный (?:эндуро(?: ДВС)?|электро эндуро) [A-Za-z\d][A-Za-z\d -]{2,54}"),
    "r20": (9, r"(?:ZUUM (?:Hopper|Rocker) \d+s?|BSE (?:EX\d+e|Evo \d+)|KTM exc\d+f|Husqvarna FE \d+|Progasi Ibiza \d+|Tiger Sport \d+)"),
}


def fleet_models(rid, document):
    if rid not in FLEET_LABELS:
        return []
    parser = VisibleText()
    parser.feed(document)
    minimum, pattern = FLEET_LABELS[rid]
    names = {}
    for part in parser.parts:
        label = " ".join(part.split())
        if not re.fullmatch(pattern, label, re.I):
            continue
        label = re.sub(r"^(?:(?:Средне|Полно)размерный (?:эндуро(?: ДВС)?|электро эндуро)|Мотоцикл(?: кроссовый)?|Питбайк) ", "", label, flags=re.I)
        label = re.sub(r" \d{2}/\d{2}( KRZ)? \(\d{4} г\.\)$", r"\1", label)
        if label in ("Детский питбайк 110", "Эндуро 300"):
            label += " см³"
        label = re.sub(r"^KTM exc(\d+)f$", r"KTM \1 EXC-F", label, flags=re.I)
        names.setdefault(label.casefold(), label)
    if len(names) < minimum or len(names) > 40:
        return []
    return list(names.values())



def export(out_path, previous=None):
    """Write a staged snapshot, retaining original checkedAt per stale branch."""
    out_path = Path(out_path)
    now = datetime.now(timezone.utc).replace(microsecond=0)
    stamp = now.isoformat().replace("+00:00", "Z")
    old = previous_items(out_path if previous is None else previous, now)

    def collect(rid):
        try:
            document = fetch(SOURCES[rid])
            pairs, fee = parse(rid, document)
            entry = item(rid, stamp, pairs, fee, "ok")
            models = fleet_models(rid, document)
            if models:
                entry["models"] = models
            return entry, None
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
    atomic_write_text(out_path, json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    return result
