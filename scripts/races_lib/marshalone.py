"""Источник 2: парсер и загрузчик гонок с marshalone.ru."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
import json
import re
import sys
from typing import Callable

from .config import MARSHALONE_MOTO_CODE, PAST_WINDOW_DAYS, _MONTH_PATTERN, _REG_LABELS, _RU_MONTHS, _WS_RE
from .http_client import _http_get_text
from .normalize import (
    _clean_classes,
    _clean_html,
    _detect_discipline,
    _extract_fee,
    _in_date_window,
    _is_test_title,
    _split_city_region,
    _truncate,
    _validate_coords,
    is_msk_mo,
)


def _marshalone_end(title: str, start: date) -> date:
    """Берёт диапазон дат только если он начинается точно в start, не путая с датами регистрации."""
    for m in re.finditer(
        rf"(?<![\d.])(\d{{1,2}})(?:\s+({_MONTH_PATTERN})(?:\s+(20\d{{2}}))?)?\s*[-–—]\s*(\d{{1,2}})\s+({_MONTH_PATTERN})\b(?:\s+(20\d{{2}}))?",
        title,
        re.I,
    ):
        first, first_mon, first_year, last, month, year = m.groups()
        end_month = _RU_MONTHS[month.lower()]
        start_month = _RU_MONTHS[first_mon.lower()] if first_mon else end_month
        end_year = int(year) if year else (start.year + int(start_month == 12 and end_month == 1))
        start_year = int(first_year) if first_year else (end_year - int(start_month > end_month))
        if (int(first), start_month, start_year) != (start.day, start.month, start.year):
            continue
        try:
            end_dt = date(end_year, end_month, int(last))
        except ValueError:
            continue
        if 0 <= (end_dt - start).days <= 31:
            return max(start, end_dt)
    return start


def _marshalone_rows(payload: dict | list) -> list[dict] | None:
    if isinstance(payload, dict) and payload.get("status", "SUCCESS") != "SUCCESS":
        return None
    rows = payload.get("data") if isinstance(payload, dict) else payload
    return rows if isinstance(rows, list) and all(isinstance(row, dict) for row in rows) else None


def _safe_int(value: object, default: int = 0) -> int:
    if isinstance(value, bool) or value is None:
        return default
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def parse_marshalone_races(payload: dict | list, today: date, now_ms: int) -> list[dict]:
    raw_list = payload.get("data", []) if isinstance(payload, dict) else payload
    if not isinstance(raw_list, list):
        return []
    items: list[dict] = []
    for row in raw_list:
        if not isinstance(row, dict):
            continue
        if (row.get("sportType") or {}).get("code") != MARSHALONE_MOTO_CODE:
            continue
        if row.get("private") or row.get("deleted"):
            continue
        ruid = str(row.get("rUid") or "").strip()
        title = _WS_RE.sub(" ", str(row.get("name") or "")).strip()
        iso_date = str(row.get("date") or "")[:10]
        if not ruid or _is_test_title(title) or not _in_date_window(iso_date, today):
            continue

        city_obj = row.get("city") or {}
        location_text = _WS_RE.sub(" ", str(city_obj.get("address") or city_obj.get("name") or "")).strip()
        city, region = _split_city_region(location_text or str(city_obj.get("name") or ""))
        gps = city_obj.get("gps") or {}
        coords = _validate_coords(gps.get("latitude"), gps.get("longitude"), russia_only=False)

        end_date = _marshalone_end(title, date.fromisoformat(iso_date))
        is_past = end_date < today
        race_state = row.get("raceState")
        start_reg = _safe_int(row.get("startRegistration"), 0)
        end_reg = _safe_int(row.get("endRegistration"), 0)
        comp_count = row.get("competitorsCount")
        max_comp = row.get("maxCompetitors") or None

        if is_past:
            reg_status = "finished"
        elif race_state == 1 or (end_reg > 0 and end_reg < now_ms):
            reg_status = "closed"
        elif start_reg > 0 and start_reg <= now_ms:
            reg_status = "open"
        elif start_reg > now_ms:
            reg_status = "announced"
        else:
            reg_status = "announced"

        desc_text = _clean_html(row.get("description"))
        pic = str(row.get("titlePicture") or row.get("logo") or "").strip()
        if pic.startswith(("http://", "https://")):
            poster = pic
        elif pic and re.fullmatch(r"[A-Za-z0-9_.-]+", pic) and ".." not in pic:
            poster = f"https://fget.marshalone.ru/files/race/uid/{pic}"
        else:
            poster = ""

        items.append({
            "id": f"mo-{ruid}",
            "source": "marshalone",
            "sourceLabel": "MarshalOne",
            "title": title,
            "startDate": iso_date,
            "endDate": end_date.isoformat(),
            "city": city or str(city_obj.get("name") or "").strip(),
            "region": region,
            "locationText": location_text,
            "isMskMo": is_msk_mo(location_text, city, region, title),
            "discipline": _detect_discipline(title, desc_text),
            "classes": [],
            "registrationStatus": reg_status,
            "registrationLabel": _REG_LABELS[reg_status],
            "competitorsCount": comp_count if isinstance(comp_count, int) and not isinstance(comp_count, bool) else None,
            "maxCompetitors": max_comp if isinstance(max_comp, int) and not isinstance(max_comp, bool) and max_comp > 0 else None,
            "feeText": _extract_fee(desc_text),
            "summary": _truncate(desc_text, 300),
            "url": f"https://marshalone.ru/card/{ruid}",
            "extraUrls": [],
            "poster": poster,
            "coords": coords,
            "_ruid": ruid,
        })
    return items


def enrich_marshalone_classes(item: dict, payload: dict | list) -> dict:
    updated = dict(item)
    rows = payload.get("data", []) if isinstance(payload, dict) else payload
    if isinstance(rows, list):
        updated["classes"] = _clean_classes([str(r.get("name") or "") for r in rows if isinstance(r, dict)])
        if not updated["feeText"]:
            for r in rows:
                if isinstance(r, dict):
                    fee = _extract_fee(_clean_html(r.get("description")))
                    if fee:
                        updated["feeText"] = fee
                        break
    updated.pop("_ruid", None)
    return updated


def fetch_marshalone(
    today: date,
    now_utc: datetime,
    http_get_text: Callable[[str], str] = _http_get_text,
) -> list[dict] | None:
    d_from = (today - timedelta(days=PAST_WINDOW_DAYS)).isoformat()
    d_to = (today + timedelta(days=365)).isoformat()
    url = f"https://marshalone.ru/api/race/list?date_from={d_from}&date_to={d_to}&type=all&lang=ru"
    try:
        payload = json.loads(http_get_text(url))
    except Exception as err:
        print(f"MarshalOne недоступен: {err}", file=sys.stderr, flush=True)
        return None
    rows = _marshalone_rows(payload)
    if rows is None:
        return None
    if rows and not any(row.get("date") and row.get("rUid") for row in rows):
        return None
    moto_rows = [row for row in rows if (row.get("sportType") or {}).get("code") == MARSHALONE_MOTO_CODE]
    if moto_rows and any(not row.get("date") or not row.get("rUid") for row in moto_rows):
        return None
    races = parse_marshalone_races(rows, today, int(now_utc.timestamp() * 1000))

    def _load_classes(race: dict) -> dict:
        ruid = race.get("_ruid")
        if not ruid:
            return race
        try:
            cls_url = f"https://marshalone.ru/api/race/class/list?rUid={ruid}&forSelector=true&lang=ru"
            cls_payload = json.loads(http_get_text(cls_url))
            if _marshalone_rows(cls_payload) is None:
                raise ValueError("не распознан список классов")
            return enrich_marshalone_classes(race, cls_payload)
        except Exception as err:
            print(f"MarshalOne classes {ruid}: {err}", file=sys.stderr, flush=True)
            cleaned = dict(race)
            cleaned.pop("_ruid", None)
            cleaned["_detailFailed"] = True
            return cleaned

    if races:
        with ThreadPoolExecutor(max_workers=6) as pool:
            races = list(pool.map(_load_classes, races))
    return races
