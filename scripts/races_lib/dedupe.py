"""Дедупликация, слияние карточек из разных источников и сортировка календаря."""

from __future__ import annotations

from datetime import date
import re

from .config import SOURCE_PRIORITY, _CITY_TO_REGION, _GENERIC_TITLE_WORDS, _REG_LABELS, _STOP_WORDS
from .normalize import _infer_region, _norm_region, is_msk_mo


_CITY_NOISE_WORDS = {
    "г", "го", "мо", "д", "с", "c", "п", "пгт", "пос", "ст", "ул", "р", "рн",
    "район", "округ", "городской", "муниципальный", "область", "обл", "край",
    "респ", "республика", "город", "деревня", "село", "поселок", "станица",
}
_CITY_SUFFIX_RE = re.compile(
    r"(?:ский|цкий|ское|цкое|ская|цкая|ские|цкие|ого|его|ому|ему|ое|ее|ий|ый|ой|ая|яя|[оаеуыи])$"
)
_STAGE_PATTERNS = (
    re.compile(r"\b(\d{1,2})\s*[-–—]?\s*(?:й|ий|ый|ой)?\s*этап\w*\b", re.I),
    re.compile(r"\bэтап\s*№?\s*(\d{1,2})\b", re.I),
    re.compile(r"\bstage\s*#?\s*(\d{1,2})\b", re.I),
)
_DAY_PATTERNS = (
    re.compile(r"\b(\d{1,2})\s*[-–—]?\s*(?:й|ий|ый|ой)?\s*день\b", re.I),
    re.compile(r"\bдень\s*№?\s*(\d{1,2})\b", re.I),
    re.compile(r"\bday\s*#?\s*(\d{1,2})\b", re.I),
)


def _norm_alnum(text: str) -> str:
    return re.sub(r"[^a-zа-яё0-9]", "", (text or "").lower().replace("ё", "е"))


def _title_tokens(text: str) -> set[str]:
    clean = re.sub(r"[^a-zа-яё0-9]+", " ", (text or "").lower().replace("ё", "е"))
    return {
        tok for tok in clean.split()
        if len(tok) >= 3 and tok not in _STOP_WORDS and not re.fullmatch(r"20\d{2}", tok)
    }


def _norm_city(city: str) -> str:
    return _norm_alnum(city)


def _stem_city_word(word: str) -> str:
    if len(word) <= 3:
        return word
    stemmed = _CITY_SUFFIX_RE.sub("", word)
    if len(stemmed) >= 3:
        word = stemmed
    return word.rstrip("ьъ") or word


def _city_stems(city: str) -> list[str]:
    words = re.findall(r"[a-zа-яё0-9]+", (city or "").lower().replace("ё", "е"))
    stems = [_stem_city_word(w) for w in words if w not in _CITY_NOISE_WORDS]
    return [s for s in stems if s]


def _cities_match(city_a: str, city_b: str) -> bool:
    ca, cb = _norm_city(city_a), _norm_city(city_b)
    if not ca or not cb:
        return False
    if ca == cb or ca in cb or cb in ca:
        return True
    sa, sb = _city_stems(city_a), _city_stems(city_b)
    if not sa or not sb or len(sa) != len(sb):
        return False
    for wa, wb in zip(sa, sb):
        if wa == wb:
            continue
        shorter, longer = (wa, wb) if len(wa) <= len(wb) else (wb, wa)
        if len(shorter) >= 5 and longer.startswith(shorter):
            continue
        return False
    return True


def _city_mentioned_in_item(city: str, item: dict) -> bool:
    stems = _city_stems(city)
    if not stems or len("".join(stems)) < 4:
        return False
    haystack = " ".join(
        str(item.get(field) or "")
        for field in ("locationText", "summary", "region")
    ).lower().replace("ё", "е")
    if not haystack:
        return False
    hay_words = [_stem_city_word(w) for w in re.findall(r"[a-zа-яё0-9]+", haystack)]
    for stem in stems:
        if len(stem) < 4:
            continue
        if not any(hw == stem or (len(stem) >= 5 and hw.startswith(stem)) for hw in hay_words):
            return False
    return True


def _city_is_venue_in_titles(city: str, norm_title_a: str, norm_title_b: str) -> bool:
    cn = _norm_city(city)
    if len(cn) < 4 or cn in _CITY_TO_REGION:
        return False
    return cn in norm_title_a and cn in norm_title_b


def _extract_stage_or_day(title: str) -> tuple[str | None, str | None]:
    text = (title or "").lower().replace("ё", "е")
    stage = next((m.group(1) for pat in _STAGE_PATTERNS if (m := pat.search(text))), None)
    day = next((m.group(1) for pat in _DAY_PATTERNS if (m := pat.search(text))), None)
    return stage, day


def _item_region_key(item: dict) -> str:
    reg = _norm_region(item.get("region") or "")
    if reg:
        return reg
    inferred = _infer_region(item.get("city") or "")
    if inferred:
        return _norm_region(inferred)
    if item.get("isMskMo") or is_msk_mo(item.get("locationText"), item.get("city")):
        return "московская"
    return ""


def _distinctive_tokens(tokens: set[str]) -> set[str]:
    return {tok for tok in tokens if tok not in _GENERIC_TITLE_WORDS and not tok.isdigit()}


def _is_duplicate_race(a: dict, b: dict) -> bool:
    try:
        da = date.fromisoformat(a["startDate"])
        db = date.fromisoformat(b["startDate"])
    except (KeyError, TypeError, ValueError):
        return False
    if abs((da - db).days) > 1:
        return False

    # Разные дни или этапы одной гонки/серии никогда не склеиваются.
    stage_a, day_a = _extract_stage_or_day(a.get("title") or "")
    stage_b, day_b = _extract_stage_or_day(b.get("title") or "")
    if stage_a and stage_b and stage_a != stage_b:
        return False
    if day_a and day_b and day_a != day_b:
        return False

    # В рамках одного источника склеиваем только повторные анонсы в Telegram-ленте
    # на строго те же даты и без расхождений по дню/этапу.
    same_source_diff_id = bool(
        a.get("source")
        and a["source"] == b.get("source")
        and a.get("id")
        and b.get("id")
        and a["id"] != b["id"]
    )
    if same_source_diff_id:
        if a["source"] != "tg-raceenduro":
            return False
        if da != db:
            return False
        end_a = a.get("endDate") or a["startDate"]
        end_b = b.get("endDate") or b["startDate"]
        if end_a != end_b:
            return False
        if stage_a != stage_b or day_a != day_b:
            return False

    ta, tb = _title_tokens(a.get("title") or ""), _title_tokens(b.get("title") or "")
    shared = ta & tb
    na, nb = _norm_alnum(a.get("title") or ""), _norm_alnum(b.get("title") or "")
    ca, cb = _norm_city(a.get("city") or ""), _norm_city(b.get("city") or "")

    same_city = _cities_match(a.get("city") or "", b.get("city") or "")
    city_mentioned = (
        _city_mentioned_in_item(a.get("city") or "", b)
        or _city_mentioned_in_item(b.get("city") or "", a)
    )
    venue_in_titles = (
        _city_is_venue_in_titles(a.get("city") or "", na, nb)
        or _city_is_venue_in_titles(b.get("city") or "", na, nb)
    )

    ra, rb = _item_region_key(a), _item_region_key(b)
    same_region = bool(ra and rb and ra == rb)
    distinct_regions = bool(ra and rb and ra != rb)
    if distinct_regions and not same_city and not city_mentioned:
        return False

    distinct_cities = bool(ca and cb and not same_city)
    if distinct_cities:
        if not (city_mentioned or venue_in_titles or same_region):
            return False
        if not (city_mentioned or venue_in_titles):
            distinctive_shared = _distinctive_tokens(shared)
            exact_distinctive = bool(na and nb and na == nb and len(na) >= 5 and distinctive_shared)
            strong_distinctive = bool(
                distinctive_shared
                and ta
                and tb
                and (len(distinctive_shared) >= 2 or (ta == tb and len(min(distinctive_shared, key=len)) >= 5))
            )
            if not (exact_distinctive or strong_distinctive):
                return False

    effective_same_place = same_city or city_mentioned or venue_in_titles
    if same_source_diff_id:
        if na and nb and na == nb:
            return True
        return bool(effective_same_place and ta and tb and ta == tb)

    if effective_same_place and (shared or (not ta and not tb)):
        return True
    if len(_distinctive_tokens(shared)) >= 2:
        return True
    if (
        ta
        and tb
        and len(shared) >= 1
        and len(shared) / min(len(ta), len(tb)) >= 0.6
        and (effective_same_place or len(min(ta, tb, key=len)) >= 2)
    ):
        return True
    return bool(na and nb and len(min(na, nb, key=len)) >= 6 and (na in nb or nb in na))


def _richness_score(item: dict) -> tuple[int, int]:
    prio = 0 if item.get("stale") else SOURCE_PRIORITY.get(item.get("source", ""), 0)
    rich = (
        (2 if item.get("classes") else 0)
        + (1 if item.get("coords") else 0)
        + (1 if item.get("feeText") else 0)
        + (1 if item.get("summary") else 0)
        + (1 if item.get("poster") else 0)
        + (1 if item.get("competitorsCount") is not None else 0)
    )
    return prio, rich


def _merge_race(primary: dict, secondary: dict) -> dict:
    merged = dict(primary)
    extra = list(merged.get("extraUrls") or [])
    known_urls = {merged.get("url")} | {e["url"] for e in extra if isinstance(e, dict) and e.get("url")}
    if secondary.get("url") and secondary["url"] not in known_urls:
        extra.append({"label": secondary.get("sourceLabel") or secondary.get("source") or "Источник", "url": secondary["url"]})
        known_urls.add(secondary["url"])
    for e in secondary.get("extraUrls") or []:
        if isinstance(e, dict) and e.get("url") and e["url"] not in known_urls:
            extra.append(e)
            known_urls.add(e["url"])
    merged["extraUrls"] = extra
    if secondary.get("stale"):
        # Никогда не позволяем кешированному статусу «регистрация открыта» перебить свежий анонс.
        return merged

    na, nb = _norm_alnum(merged.get("title") or ""), _norm_alnum(secondary.get("title") or "")
    if (
        secondary.get("city")
        and _city_is_venue_in_titles(merged.get("city") or "", na, nb)
        and not _city_is_venue_in_titles(secondary.get("city") or "", na, nb)
    ):
        merged["city"] = secondary["city"]
        if secondary.get("locationText") and len(secondary["locationText"]) > len(merged.get("locationText") or ""):
            merged["locationText"] = secondary["locationText"]

    if not merged.get("classes") and secondary.get("classes"):
        merged["classes"] = secondary["classes"]
    for field in ("feeText", "summary", "coords", "poster", "city", "region", "locationText", "competitorsCount", "maxCompetitors"):
        if not merged.get(field) and secondary.get(field):
            merged[field] = secondary[field]
    if not merged.get("region") and merged.get("city"):
        inferred = _infer_region(merged["city"])
        if inferred:
            merged["region"] = inferred
    if secondary.get("isMskMo"):
        merged["isMskMo"] = True
    if merged.get("registrationStatus") == "announced" and secondary.get("registrationStatus") in ("open", "closed"):
        merged["registrationStatus"] = secondary["registrationStatus"]
        merged["registrationLabel"] = _REG_LABELS[merged["registrationStatus"]]
    return merged


def deduplicate_races(items: list[dict]) -> list[dict]:
    ordered = sorted(items, key=_richness_score, reverse=True)
    result: list[dict] = []
    for item in ordered:
        matched_idx = next((i for i, existing in enumerate(result) if _is_duplicate_race(existing, item)), None)
        if matched_idx is None:
            result.append(dict(item))
        else:
            result[matched_idx] = _merge_race(result[matched_idx], item)
    return result


def sort_races(items: list[dict], today: date) -> list[dict]:
    today_iso = today.isoformat()
    upcoming = sorted(
        (r for r in items if (r.get("endDate") or r["startDate"]) >= today_iso),
        key=lambda r: (r["startDate"], r["title"].lower()),
    )
    past = sorted(
        (r for r in items if (r.get("endDate") or r["startDate"]) < today_iso),
        key=lambda r: (r["startDate"], r["title"].lower()),
        reverse=True,
    )
    return upcoming + past
