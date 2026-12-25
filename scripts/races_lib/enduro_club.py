"""Источник 1: парсер и загрузчик гонок с enduro-club.ru."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import date
import re
import sys
from typing import Callable

from .config import _MONTH_PATTERN, _REG_LABELS, _RU_MONTHS
from .http_client import _http_get_text, _normalize_url
from .normalize import (
    _clean_classes,
    _clean_html,
    _detect_discipline,
    _extract_coords,
    _extract_fee,
    _in_date_window,
    _is_test_title,
    _split_city_region,
    _truncate,
    is_msk_mo,
)


def parse_enduro_club_list(html_text: str, today: date) -> list[dict]:
    items: list[dict] = []
    for block in html_text.split('<div class="card features"')[1:]:
        id_m = re.search(r'href="(?:https?:)?//enduro-club\.ru/(\d+)"', block)
        title_m = re.search(r'<h4 class="card-title">([\s\S]*?)</h4>', block)
        date_m = re.search(r"<b>Дата:</b>\s*(\d{2})\.(\d{2})\.(\d{4})", block)
        if not (id_m and title_m and date_m):
            continue
        title = _clean_html(title_m.group(1))
        if _is_test_title(title):
            continue
        iso_date = f"{date_m.group(3)}-{date_m.group(2)}-{date_m.group(1)}"
        if not _in_date_window(iso_date, today):
            continue
        loc_m = re.search(r'<p class="card-text">([\s\S]*?)</p>', block)
        img_m = re.search(r'<img[^>]+src="([^"]+)"', block)
        location_text = _clean_html(loc_m.group(1)) if loc_m else ""
        city, region = _split_city_region(location_text)
        is_past = date.fromisoformat(iso_date) < today
        reg_status = "finished" if is_past else "announced"
        items.append({
            "id": f"ec-{id_m.group(1)}",
            "source": "enduro-club",
            "sourceLabel": "Enduro Club",
            "title": title,
            "startDate": iso_date,
            "endDate": iso_date,
            "city": city,
            "region": region,
            "locationText": location_text,
            "isMskMo": is_msk_mo(location_text, city, region, title),
            "discipline": _detect_discipline(title),
            "classes": [],
            "registrationStatus": reg_status,
            "registrationLabel": _REG_LABELS[reg_status],
            "competitorsCount": None,
            "maxCompetitors": None,
            "feeText": "",
            "summary": "",
            "url": f"https://enduro-club.ru/{id_m.group(1)}",
            "extraUrls": [],
            "poster": _normalize_url(img_m.group(1)) if img_m else "",
            "coords": None,
        })
    return items


def enrich_enduro_club_detail(item: dict, detail_html: str, today: date) -> dict:
    updated = dict(item)
    start = date.fromisoformat(updated["startDate"])
    clean_detail = _clean_html(detail_html)
    for match in re.finditer(
        rf"(?<![\d.])(\d{{1,2}})(?:\s+({_MONTH_PATTERN})(?:\s+(20\d{{2}}))?)?\s*[-–—]\s*(\d{{1,2}})\s+({_MONTH_PATTERN})\b(?:\s+(20\d{{2}}))?",
        clean_detail,
        re.I,
    ):
        d1, m1, y1, d2, m2, y2 = match.groups()
        end_month = _RU_MONTHS[m2.lower()]
        start_month = _RU_MONTHS[m1.lower()] if m1 else end_month
        end_year = int(y2) if y2 else (start.year + int(start_month == 12 and end_month == 1))
        start_year = int(y1) if y1 else (end_year - int(start_month > end_month))
        if (start_year, start_month, int(d1)) != (start.year, start.month, start.day):
            continue
        try:
            end_dt = date(end_year, end_month, int(d2))
        except ValueError:
            continue
        if 0 < (end_dt - start).days <= 31:
            updated["endDate"] = end_dt.isoformat()
            break
    is_past = date.fromisoformat(updated.get("endDate") or updated["startDate"]) < today

    # Реальный статус регистрации по кнопкам header_reg_button
    if is_past:
        reg_status = "finished"
    else:
        btn_texts = [
            _clean_html(m).lower()
            for m in re.findall(r'<a[^>]*id="header_reg_button"[^>]*>([\s\S]*?)</a>', detail_html, re.I)
        ]
        if any("закрыт" in b for b in btn_texts):
            reg_status = "closed"
        elif any(re.search("не открыт|откроется|скоро|начн[её]тся", b) for b in btn_texts):
            reg_status = "announced"
        elif any("регистрац" in b for b in btn_texts):
            reg_status = "open"
        else:
            reg_status = "announced"
    updated["registrationStatus"] = reg_status
    updated["registrationLabel"] = _REG_LABELS[reg_status]

    # Реальные классы и счётчик участников из #page_racer
    racer_idx = detail_html.find('id="page_racer"')
    result_idx = detail_html.find('id="page_result"')
    racer_block = detail_html[racer_idx: result_idx if result_idx > racer_idx else len(detail_html)] if racer_idx != -1 else ""
    if racer_block:
        raw_cls = [
            _clean_html(m)
            for m in re.findall(r'<td[^>]*colspan=["\']?5["\']?[^>]*>[\s\S]*?<b[^>]*>([\s\S]*?)</b>', racer_block, re.I)
        ]
        updated["classes"] = _clean_classes(raw_cls)
        racer_count = len(re.findall(r'class="td_text\s+nodivider"', racer_block))
        if racer_count > 0:
            updated["competitorsCount"] = racer_count

    # Описание, координаты и взнос из #page_main / .block_info
    main_idx = detail_html.find('id="page_main"')
    main_start = detail_html.find(">", main_idx) + 1 if main_idx != -1 else -1
    info_html = ""
    if main_start > 0:
        next_sections = [idx for idx in (racer_idx, result_idx) if idx > main_start]
        if next_sections:
            section_pos = min(next_sections)
            tag_start = detail_html.rfind("<", main_start, section_pos)
            main_end = tag_start if tag_start != -1 else section_pos
        else:
            main_end = len(detail_html)
        info_html = detail_html[main_start:main_end]
    if not info_html:
        info_blocks = re.findall(r'class="block_info"[^>]*>([\s\S]*?)</div>', detail_html, re.I)
        info_html = " ".join(b for b in info_blocks if "table_result" not in b)
    info_text = _clean_html(info_html)
    if info_text:
        updated["summary"] = _truncate(info_text, 300)
        updated["feeText"] = _extract_fee(info_text)
        updated["coords"] = _extract_coords(info_text)
        updated["discipline"] = _detect_discipline(updated["title"], info_text)
    return updated


def fetch_enduro_club(today: date, http_get_text: Callable[[str], str] = _http_get_text) -> list[dict] | None:
    try:
        listing = http_get_text("https://enduro-club.ru/")
    except Exception as err:
        print(f"Enduro Club недоступен: {err}", file=sys.stderr, flush=True)
        return None
    # Страница обслуживания/капчи или сломанная вёрстка — это ошибка источника, а не пустой календарь.
    cards = listing.split('<div class="card features"')[1:]
    valid_cards = sum(
        1 for card in cards
        if re.search(r'href="(?:https?:)?//enduro-club\.ru/\d+"', card)
        and '<h4 class="card-title">' in card
        and re.search(r"<b>Дата:</b>\s*\d{2}\.\d{2}\.\d{4}", card)
    )
    if not cards or valid_cards == 0 or valid_cards * 2 < len(cards):
        return None
    races = parse_enduro_club_list(listing, today)

    def _load_detail(race: dict) -> dict:
        try:
            detail_html = http_get_text(race["url"])
            if not any(key in detail_html for key in ('id="page_main"', 'class="block_info"', 'id="header_reg_button"')):
                raise ValueError("не распознана карточка гонки")
            return enrich_enduro_club_detail(race, detail_html, today)
        except Exception as err:
            print(f"Enduro Club detail {race['id']}: {err}", file=sys.stderr, flush=True)
            return {**race, "_detailFailed": True}

    if races:
        with ThreadPoolExecutor(max_workers=6) as pool:
            races = list(pool.map(_load_detail, races))
    return races
