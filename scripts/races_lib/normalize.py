"""Очистка текста, валидация дат/координат, извлечение взносов, дисциплин и регионов."""

from __future__ import annotations

from datetime import date, timedelta
import html
import math
import re

from .config import (
    FUTURE_WINDOW_DAYS,
    PAST_WINDOW_DAYS,
    _ALNUM_RE,
    _CITY_TO_REGION,
    _COMMENT_RE,
    _COORD_RE,
    _FEE_LABELED_RE,
    _FEE_PLAIN_RE,
    _MSK_MO_RE,
    _NON_MO_EXCLUSION_RE,
    _TAG_RE,
    _TEST_TITLE_RE,
    _TZ_MSK_RE,
    _WS_RE,
)

_ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_INLINE_REGION_RE = re.compile(
    r"^(.+?)\s+([А-ЯЁа-яё\-]+\s+(?:обл\.?|область|край)|Респ(?:ублика|\.)\s+[А-ЯЁа-яё\-]+)$",
    re.I,
)
_REGION_PREFIX_EXCLUSIONS = ("автономн", "городск", "муниципальн", "республик", "респ", "новая", "северн", "южн")
_REGION_STOP_RE = re.compile(
    r"\b(?:республика|респ\.?|область|обл\.?|край|автономный|авт\.?|округ|г\.|город)\b",
    re.I,
)


def _clean_html(raw: str | None, keep_newlines: bool = False) -> str:
    if not raw:
        return ""
    text = _COMMENT_RE.sub(" ", raw)
    text = re.sub(r"<br\s*/?>|</(?:p|div|li|h[1-6]|tr)>", "\n" if keep_newlines else " ", text, flags=re.I)
    text = html.unescape(_TAG_RE.sub(" ", text))
    text = text.replace("\ufffc", "").replace("\u00a0", " ")
    if keep_newlines:
        lines = [_WS_RE.sub(" ", line).strip() for line in text.splitlines()]
        return "\n".join(line for line in lines if line)
    return _WS_RE.sub(" ", text).strip()


_PROTECTED_TOKEN_RE = re.compile(
    r"https?://[^\s<>\"']+"
    r"|[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}"
    r"|(?:www\.)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*"
    r"\.(?:ru|su|рф|com|org|net|me|io|pro|club|info|tv|app|dev)(?:/[^\s<>\"']*)?",
    re.I,
)


def _normalize_punctuation(text: str) -> str:
    if not text:
        return ""
    tokens: list[str] = []

    def _mask(match: re.Match[str]) -> str:
        tokens.append(match.group(0))
        return f"\x00L{len(tokens) - 1}\x00"

    masked = _PROTECTED_TOKEN_RE.sub(_mask, text)
    masked = re.sub(r"\s+([.!?:])([А-ЯЁA-Z«(])", r"\1 \2", masked)
    masked = re.sub(r"([а-яёa-z0-9»)\"])([.!?])([А-ЯЁA-Z«\"(])", r"\1\2 \3", masked)
    masked = re.sub(r"([А-ЯЁA-Z]{2,})([.!?])([А-ЯЁA-Z«\"(])", r"\1\2 \3", masked)
    masked = re.sub(r"([а-яёА-ЯЁa-zA-Z»)])(:)([А-ЯЁA-Z«(])", r"\1\2 \3", masked)
    masked = re.sub(r"(»)([А-ЯЁA-Z0-9])", r"\1 \2", masked)
    return re.sub(r"\x00L(\d+)\x00", lambda m: tokens[int(m.group(1))], masked)


def _truncate(text: str, limit: int = 320) -> str:
    clean = _normalize_punctuation(_WS_RE.sub(" ", (text or "").strip()))
    if len(clean) <= limit:
        return clean
    cut = clean[: limit - 1].rsplit(" ", 1)[0].rstrip(" ,;:-")
    return (cut or clean[: limit - 1]) + "…"


def _is_test_title(title: str) -> bool:
    return not title or bool(_TEST_TITLE_RE.search(title))


def _in_date_window(iso_date: str, today: date) -> bool:
    if not isinstance(iso_date, str) or not _ISO_DATE_RE.match(iso_date):
        return False
    try:
        dt = date.fromisoformat(iso_date)
    except ValueError:
        return False
    return (today - timedelta(days=PAST_WINDOW_DAYS)) <= dt <= (today + timedelta(days=FUTURE_WINDOW_DAYS))


def is_msk_mo(*parts: str | None) -> bool:
    haystack = _TZ_MSK_RE.sub("", " ".join(p for p in parts if p))
    if not haystack or _NON_MO_EXCLUSION_RE.search(haystack):
        return False
    return bool(_MSK_MO_RE.search(haystack))


def _validate_coords(lat: object, lng: object, *, russia_only: bool = False) -> dict[str, float] | None:
    if isinstance(lat, bool) or isinstance(lng, bool):
        return None
    if not isinstance(lat, (int, float)) or not isinstance(lng, (int, float)):
        return None
    lat_f, lng_f = float(lat), float(lng)
    if not (math.isfinite(lat_f) and math.isfinite(lng_f)):
        return None
    if abs(lat_f) < 1e-6 and abs(lng_f) < 1e-6:
        return None
    if russia_only:
        if not (40.0 <= lat_f <= 82.0 and 19.0 <= lng_f <= 180.0):
            return None
    else:
        if not (-90.0 <= lat_f <= 90.0 and -180.0 <= lng_f <= 180.0):
            return None
    return {"lat": round(lat_f, 6), "lng": round(lng_f, 6)}


def _extract_coords(text: str) -> dict[str, float] | None:
    for m in _COORD_RE.finditer(text or ""):
        try:
            lat, lng = float(m.group(1)), float(m.group(2))
        except ValueError:
            continue
        coords = _validate_coords(lat, lng, russia_only=True)
        if coords is not None:
            return coords
    return None


def _format_fee(raw_digits: str) -> str:
    digits = re.sub(r"\D", "", raw_digits)
    if not digits:
        return ""
    val = int(digits)
    if val < 300 or val > 150000:
        return ""
    return f"{val:,}".replace(",", " ") + " ₽"


def _extract_fee(text: str) -> str:
    if not text:
        return ""
    for pat in (_FEE_LABELED_RE, _FEE_PLAIN_RE):
        for m in pat.finditer(text):
            if pat is _FEE_PLAIN_RE:
                ctx = text[max(0, m.start() - 120): m.end() + 25].lower()
                if any(bad in ctx for bad in ("страхов", "призов", "штраф", "1 000 000", "100 000")):
                    continue
            fee = _format_fee(m.group(1))
            if fee:
                return fee
    return ""


def _detect_discipline(title: str, summary: str = "") -> str:
    text = f"{title} {summary}".lower()
    if "суперэндуро" in text or "супер эндуро" in text or "super enduro" in text or "superenduro" in text:
        return "Суперэндуро"
    if "хард" in text or "hard enduro" in text:
        return "Хард-эндуро"
    if "кантри" in text or re.search(r"\bcross[\s-]?country\b", text):
        return "Кантри-кросс / Эндуро"
    if "спринт" in text or "sprint" in text:
        return "Эндуро-спринт"
    if "мотокросс" in text:
        return "Мотокросс / Эндуро"
    return "Эндуро"


def _clean_city_piece(raw: str) -> str:
    cleaned = re.sub(r"^(?:г\.о\.|м\.о\.|г\.|[сc]\.|д\.|пгт\.?|п\.|пос\.|б/о)\s*", "", raw, flags=re.I).strip()
    cleaned = re.split(r"\s+(?:д\.|ул\.|[сc]\.|п\.)", cleaned, maxsplit=1)[0].strip()
    return cleaned


def _infer_region(city: str) -> str:
    key = re.sub(r"[^a-zа-яё0-9]", "", (city or "").lower().replace("ё", "е"))
    return _CITY_TO_REGION.get(key, "")


def _norm_region(region: str) -> str:
    cleaned = _REGION_STOP_RE.sub(" ", (region or "").lower().replace("ё", "е"))
    key = re.sub(r"[^a-zа-я0-9]", "", cleaned)
    if key in ("москва", "московская", "моск", "мо"):
        return "московская"
    if key in ("санктпетербург", "ленинградская", "спб"):
        return "ленинградская"
    if key in ("севастополь", "крым"):
        return "крым"
    return key


def _split_city_region(location: str) -> tuple[str, str]:
    loc = _WS_RE.sub(" ", (location or "").strip(" ,;"))
    if not loc:
        return "", ""
    parts = [p.strip(" ,;") for p in re.split(r"[,;]+", loc) if p.strip(" ,;")]
    region = ""
    city = ""
    region_markers = ("обл", "край", "респ", "округ", "москва")
    for p in parts:
        low = p.lower()
        if any(mk in low for mk in region_markers) and not region:
            inline = _INLINE_REGION_RE.match(p)
            if inline:
                prefix = inline.group(1).strip(" ,;")
                pref_low = prefix.lower()
                if not any(pref_low.startswith(ex) or ex in pref_low for ex in _REGION_PREFIX_EXCLUSIONS) and not re.search(
                    r"(?:ская|ский|ское|ая|ый|ий)$", pref_low
                ):
                    region = re.sub(r"\bобл\.?(?=\s|$)", "область", inline.group(2).strip(), flags=re.I)
                    if not city:
                        city = _clean_city_piece(prefix)
                    continue
            region = re.sub(r"\bобл\.?(?=\s|$)", "область", p, flags=re.I)
            if low == "москва":
                city = "Москва"
        elif not city:
            cleaned = _clean_city_piece(p)
            if cleaned:
                city = cleaned
    if not city and parts:
        first_clean = _clean_city_piece(parts[0])
        if first_clean.lower() != region.lower():
            city = first_clean
    if is_msk_mo(loc) and not region:
        region = "Москва" if city.lower() == "москва" else "Московская область"
    if not region and city:
        region = _infer_region(city)
    return city, region


def _clean_classes(raw_classes: list[str]) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for item in raw_classes:
        name = _WS_RE.sub(" ", (item or "").strip(" -–—•·:;,."))
        if not name or len(name) > 48 or not _ALNUM_RE.search(name):
            continue
        key = name.lower()
        if key not in seen:
            seen.add(key)
            out.append(name)
    return out
