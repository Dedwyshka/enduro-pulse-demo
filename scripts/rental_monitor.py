"""Публичные тарифы прокатов. Это не проверка мест, расписания или завоза техники."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from html.parser import HTMLParser
from http.client import HTTPException
import json
from pathlib import Path
import re
import sys
from urllib.error import HTTPError
from urllib.parse import unquote, urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request, url2pathname

_SCRIPTS_DIR = str(Path(__file__).resolve().parent)
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

from atomic_io import atomic_write_text  # noqa: E402
from rental_config import GROUPS, NOTES, PACKAGES, PUBLISHED, SOURCES  # noqa: E402, F401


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


def fetch(url):
    if url not in SOURCES.values() and url != PUBLISHED:
        raise ValueError("unapproved source")
    document = _read_source(url)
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
        code = err.code
        err.close()
        raise OSError(f"HTTP {code}") from None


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
    elif rid == "r6":
        row=one(text,fr"Цена зависит от времени проката {PRICE} руб Катание на кроссовом мотоцикле, "
                     fr"Питбайк \(для новичков, с 14 лет\), 1 час Записаться на катания Подарочный сертификат "
                     fr"{PRICE} руб Катание на кроссовом мотоцикле, кроссовый мотоцикл \(для опытного\), 2 часа Записаться")
        prices=amounts(row)
    elif rid == "r7":
        prices = amounts(one(text, fr"Прокат эндуро 150-250 куб\. Стоимость: 1 час – {PRICE} ₽ 2 часа – {PRICE} ₽ "
                                   r"Каждый следующий час – [0-9 ]+ ₽ В прокате эндуро"))
    elif rid == "r20":
        prices = amounts(one(text, fr"1 час проката Для кого .{{1,320}}?Требования есть навыки управления эндуро "
                                   fr"или городским мотоциклом .{{1,70}}?Стоимость — {PRICE} руб\. каждый следующий час — [0-9 ]+ руб\. "
                                   fr"2 часа проката Для кого .{{1,340}}?Требования нет Стоимость — {PRICE} руб\. каждый следующий час"))
    elif rid == "r8":
        pairs=[]
        for bike in ("Питбайк","Эндуро"):
            line=fr"• 1 час — {PRICE} ₽ с человека • 2 часа — {PRICE} ₽ с человека"
            a,b,c,d=amounts(one(text,fr"Прокат мотоцикла - {bike} Цена понедельник – четверг: {line} "
                                fr"Пятница, суббота, воскресенье и праздничные дни: {line} "
                                r"В стоимость проката входит: аренда техники, сопровождение инструктора, полный комплект экипировки"))
            pairs.extend([(a,c),(b,d)])
        return pairs,None
    elif rid == "r11":
        value=one(text,fr"Позвонить {PRICE} ₽ за час на человека, всё включено")
        prices=amounts([value])
    elif rid == "r13":
        line=fr"2 часа {PRICE} ₽ с понедельника по четверг {PRICE} ₽ с пятницы по воскресенье Забронировать"
        a,b,c,d=amounts(one(text,fr"Тренировка в группе до 5 человек {line} Персональная тренировка {line}"))
        return [(a,b),(c,d)],None
    elif rid == "r19":
        prices=amounts(one(text,fr"Аренда бензинового эндуро [^0-9]{{1,200}}Цена в час: {PRICE} руб\. Забронировать эндуро "
                           fr"Аренда электрического эндуро [^0-9]{{1,220}}Цена в час: {PRICE} руб\. Забронировать эндуро"))
    elif rid == "r3":
        if not re.search(r"Дзержинский",text,re.I) or "Групповые заезды по выходным" not in text:
            raise ValueError("wrong weekend tour")
        price = one(text, fr"Мото тур эндуро лайт 2 часа - {PRICE} руб\.")
        booking = one(text, fr"Записаться онлайн от {PRICE} р\.")
        if amounts([price]) != amounts([booking]):
            raise ValueError("inconsistent weekend prices")
        return [(None,amounts([price])[0])],None
    elif rid == "r9":
        if "Брёхово" not in text or "MotoAcademy" not in text:
            raise ValueError("wrong academy")
        price = one(text, fr"Аренда и прокат мотоциклов Занятие {PRICE} р\. Включено: "
                          r"[^0-9]{0,130}мотоцикл.{0,80}экипиров.{0,70}инструктор.{0,180}"
                          r"Продолжительность: 1 занятие — 1,5 часа Занятие проводится в малых группах")
        prices = amounts([price])
    elif rid == "r14":
        if "МотоБайкЛэнд" not in text:
            raise ValueError("wrong club")
        block = fr" 1 час - {PRICE}₽ 2 часа - {PRICE}₽ 3 часа - {PRICE}₽ Забронировать"
        prices = amounts(one(text,"Аренда мотоцикла Falcon A8 300"+block))
        prices.extend(amounts(one(text,"Аренда питбайка Falcon 125"+block)))
    elif rid == "r15":
        if not re.search("Project18",text,re.I):
            raise ValueError("wrong tour provider")
        prices = []
        for key, model, *_ in PACKAGES[rid]:
            deposit = 30 if key in ("tenere","ktm890") else 20
            price = one(text, re.escape(model)+fr" (?:(?!залог|Цена от).){{0,650}}обязателен залог {deposit}\.000₽"
                              fr".{{0,170}}?Цена от {PRICE}₽ в сутки")
            prices.extend(amounts([price]))
    elif rid == "r16":
        if "Adventure Rent Moscow" not in text or not re.search(r"задатка.{0,60}от 1 до 4 суток - 30%",text,re.I):
            raise ValueError("unexpected reservation terms")
        # Use the rate for a single day. The catalogue also advertises lower long-term prices.
        rate = fr" От 1 до 2 суток – {PRICE},00 руб/сут, пробег свыше 600 км – 30 руб/км"
        prices = amounts(one(text,re.escape(model)+rate) for _,model,*_ in PACKAGES[rid])
    elif rid == "r17":
        if not (text.startswith("ЭНДУРОПРОКАТ.МОСКВА ") and "Село Петрово-Дальнее" in text
                and "+7 993 256 256 4" in text and "СТОИМОСТЬ УСЛУГ" in text):
            raise ValueError("wrong rental club")
        single = one(text, r"ЭНДУРО-МАРШРУТ 1 ТРЕНИРОВКА \+ 2 часа чистого времени катания "
                           r"\+ Подготовленный мотоцикл \+ Комплект экипировки \+ Инструктор на группу "
                           fr"\+ Группа до 4-5 человек {PRICE} ЗАПИСАТЬСЯ\b")
        prices = amounts([single])
    elif rid == "r18":
        if "Дзержинский" not in text:
            raise ValueError("wrong address")
        prices = amounts(one(text,fr"Прокат эндуро 150-250 1 час — {PRICE} ₽ 2 часа — {PRICE} ₽ Погнали"))
        prices.extend(amounts(one(text,fr"Прокат эндуро 300 куб\.см водянка 1 час — {PRICE} ₽ "
                                       fr"2 часа \(только для опытных\)\s*— {PRICE} ₽")))
    elif rid == "r21":
        route=r"title: 'Маршрут «{}»', main: '"
        first,more=amounts(one(text,route.format("Начинающий")+
                               fr"Первый час — {PRICE} ₽ ', sub: 'Доп\. час — {PRICE} ₽ · Минимум 2 часа'"))
        prices=[first+more]
        prices.extend(amounts(one(text,route.format(name)+fr"2 часа — {PRICE} ₽ '")
                              for name in ("Прогулочный","Вызов")))
    elif rid == "r23":
        # The order of brands on this page is ambiguous. Publish the group minimum only.
        if not re.search(r"Ерино\s*Родео",text,re.I):
            raise ValueError("wrong park")
        row=one(text,r"Цены на прокат эндуро мотоциклов.{0,185}комплект экипировки.{0,100}инструктор"
                     r".{0,250}Продолжительность выезда — 2 часа\. Заезды проходят в группах[^0-9]{0,210}"
                     r"([1-9]\d?\.\d{3})р ([1-9]\d?\.\d{3})р KTM / GASGAS Hasky / Honda")
        prices=[min(int(p.replace(".","")) for p in row)]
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
        if rid not in ("r2","r3","r4","r8","r13") and weekday != weekend:
            raise ValueError("unexpected day-specific prices")
        tariffs.append({"id": key, "label": label, "durationMinutes": duration, "bikeClass": bike,
                        "weekdayPrice": weekday, "weekendPrice": weekend, "instructorHourlyPrice": fee})
        if rid == "r3":
            tariffs[-1]["weekendOnly"]=True
        if rid == "r15":
            tariffs[-1]["deposit"]=30000 if key in ("tenere","ktm890") else 20000
        if rid in ("r3","r15","r23"):
            tariffs[-1]["fromPrice"]=True
        if rid in ("r8","r13"):
            tariffs[-1]["fridayWeekend"]=True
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
    atomic_write_text(out_path, json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    return result
