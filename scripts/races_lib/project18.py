"""Источник 4: официальный тренировочный календарь «Проект 18» (motoproject18.ru)."""

from __future__ import annotations

from datetime import date, datetime
import re
import sys
from typing import Callable

from .config import PROJECT18_CALENDAR, _PROJECT18_LOCATIONS, _PROJECT18_RIDE_LOCATIONS, _REG_LABELS
from .http_client import _http_get_text
from .normalize import _clean_html, _format_fee, _in_date_window, is_msk_mo


def parse_project18_calendar(raw: str, today: date) -> list[dict] | None:
    parts = re.split(r'<h2 class="title__inner">\s*[А-Яа-яЁё]+\s+(20\d{2})\s*</h2>', raw)
    items: dict[str, dict] = {}
    seen_cards = 0
    valid_cards = 0
    broken_cards = 0
    for year, month_block in zip(parts[1::2], parts[2::2]):
        for card in month_block.split('<div class="calendar__item"')[1:]:
            seen_cards += 1
            kind = re.search(r'calendar__item-text_type">([^<]+)<', card)
            if not kind:
                broken_cards += 1
                continue
            kind_low = _clean_html(kind[1]).lower()
            is_training = "тренировка" in kind_low
            is_abroad = "зарубеж" in kind_low
            link = re.search(r'href="/?turyi/([a-z0-9-]+)\.html"\s+class="calendar__item-info[^"]*"', card)
            if not link:
                if is_abroad:
                    valid_cards += 1
                else:
                    broken_cards += 1
                continue
            slug = link[1]
            if is_training and slug in _PROJECT18_LOCATIONS:
                city, region = _PROJECT18_LOCATIONS[slug]
                is_ride = False
            elif not is_training and not is_abroad and slug in _PROJECT18_RIDE_LOCATIONS:
                city, region = _PROJECT18_RIDE_LOCATIONS[slug]
                is_ride = True
            else:
                valid_cards += 1
                continue
            title = re.search(r'calendar__item-place">([^<]+)<', card)
            period = re.search(r'calendar__item-time">\s*(\d{2}\.\d{2})\s*[-–—]\s*(\d{2}\.\d{2})\s*<', card)
            if not title or not period:
                broken_cards += 1
                continue
            try:
                start = datetime.strptime(f"{period[1]}.{year}", "%d.%m.%Y").date()
                end_year = int(year) + int(start.month == 12 and period[2].endswith(".01"))
                end = datetime.strptime(f"{period[2]}.{end_year}", "%d.%m.%Y").date()
            except ValueError:
                broken_cards += 1
                continue
            if not 0 <= (end - start).days <= 31:
                broken_cards += 1
                continue
            valid_cards += 1
            if not _in_date_window(start.isoformat(), today):
                continue
            title_text = _clean_html(title[1])
            status = "finished" if end < today else "announced"
            price = re.search(r'calendar__item-pay">[\s\S]*?calendar__item-text">([\d\s\u00a0]+)\s*₽', card)
            item_id = f"p18-{slug}-{start.isoformat()}"
            items[item_id] = {
                "id": item_id,
                "source": "project18",
                "sourceLabel": "Проект 18",
                "title": title_text,
                "discipline": "Эндуро-прохват" if is_ride else "Тренировка на турэндуро",
                "startDate": start.isoformat(),
                "endDate": end.isoformat(),
                "city": city,
                "region": region,
                "locationText": ", ".join(filter(None, (city, region))),
                "isMskMo": is_msk_mo(city, region, title_text),
                "classes": [],
                "registrationStatus": status,
                "registrationLabel": _REG_LABELS[status],
                "competitorsCount": None,
                "maxCompetitors": None,
                "feeText": _format_fee(price[1]) if price else "",
                "summary": (
                    "Маршрутный эндуро-прохват по бездорожью. Программу, маршрут и места уточняйте у организатора."
                    if is_ride
                    else "Тренировочный тур на эндуро. Программу, условия и места уточняйте у организатора."
                ),
                "url": f"https://motoproject18.ru/turyi/{slug}.html",
                "extraUrls": [{"label": "Календарь «Проект 18»", "url": PROJECT18_CALENDAR}],
                "poster": "",
                "coords": None,
            }
    if not seen_cards or (broken_cards > 0 and valid_cards == 0):
        return None
    return list(items.values())


def fetch_project18(today: date, http_get_text: Callable[[str], str] = _http_get_text) -> list[dict] | None:
    try:
        raw = http_get_text(PROJECT18_CALENDAR)
    except Exception as err:
        print(f"Проект 18 недоступен: {err}", file=sys.stderr, flush=True)
        return None
    return parse_project18_calendar(raw, today)
