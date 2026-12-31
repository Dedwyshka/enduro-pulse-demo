"""Дедупликация инфоповодов, точная классификация РФ/Мир и проверка локальных обложек."""

from datetime import datetime, timezone
from pathlib import Path
import re

from .text_utils import _normalize_compare_text

_STORY_STOPWORDS = frozenset({
    "в", "во", "на", "с", "со", "по", "из", "к", "ко", "от", "до", "для", "за", "о", "об",
    "и", "а", "но", "или", "как", "что", "это", "уже", "все", "всё", "свой", "своей", "своего",
    "после", "спустя", "год", "года", "году", "лет", "новый", "новая", "новые", "нового",
    "эндуро", "enduro", "мотоцикл", "мотоцикла", "мотоциклы", "мотоциклов", "байк", "байка",
    "чемпионат", "чемпионата", "гонки", "гонка", "гонок", "соревнований", "соревнования",
    "место", "местом", "проведения", "станет", "состоится", "объявил", "объявила", "объявляет",
    "работы", "составе", "встретится", "стартует", "покинул", "расстался", "покидает",
    "the", "in", "on", "of", "to", "for", "with", "after", "and", "news", "video", "видео",
    "обзор", "тест", "под", "при", "над", "без", "через", "между", "среди", "только", "более",
})
_YEAR_TOKENS = frozenset({"2024", "2025", "2026", "2027", "2028", "2029"})
_STORY_SYNONYMS = (
    (re.compile(r"\b(?:бета[-\s]?верси\w*|бет(?:а|ы|е|у|ой|ою))\b", re.I), "beta"),
    (re.compile(r"\bдакарск\w*\b|\bдакар\w*\b", re.I), "dakar"),
    (re.compile(r"\bмисси(?:я|и|ю|ей)\b", re.I), "mission"),
    (re.compile(r"\b(?:шестидневн\w*|isde|6days)\b", re.I), "6days"),
    (re.compile(r"\b(?:хард[-\s]?эндуро|hard\s+enduro)\b", re.I), "hardenduro"),
    (re.compile(r"\bсуперэндуро\b", re.I), "superenduro"),
)
_RU_SUFFIX_RE = re.compile(
    r"(?:иями|ями|ами|ого|его|ому|ему|ыми|ими|ова|ева|ией|ать|ять|ить|еть|"
    r"иях|ях|ах|ов|ев|ей|ой|ий|ый|ая|яя|ое|ее|ые|ие|ом|ем|им|ым|ую|юю|ию|ия|ии|"
    r"ся|сь|ет|ит|ут|ют|ат|ят|ал|ил|ел|ам|ям|а|я|у|ю|е|и|ы|о)$"
)

_RU_SCENE_SIGNAL_RE = re.compile(
    r"(?<![А-Яа-яЁё])(?:"
    r"росси[яиюей]|российск\w*|рф(?![А-Яа-яЁё])|ссср(?![А-Яа-яЁё])|мфр(?![А-Яа-яЁё])|"
    r"москв\w*|подмосков\w*|санкт-?петербург\w*|петербург\w*|ленинград\w*|"
    r"геленджик\w*|владикавказ\w*|шадринск\w*|сукко(?![А-Яа-яЁё])|ярославл\w*|краснодар\w*|сочи(?![А-Яа-яЁё])|"
    r"казан[иью]|екатеринбург\w*|свердловск\w*|новосибирск\w*|красноярск\w*|челябинск\w*|"
    r"перм[иью]|пермск\w*|самар[аеуы]|самарск\w*|нижн\w*\s+новгород\w*|ростов\w*\s+на\s+дону|ростовск\w*|"
    r"крым(?:а|у|ом|е)?(?![А-Яа-яЁё])|северн\w*\s+кавказ\w*|алта[йяе](?![А-Яа-яЁё])|"
    r"урал(?:а|е|у|ом)?(?![А-Яа-яЁё])|сибир[иью]|карели[яиюей]|примор\w*|камчатк\w*|дагестан\w*|"
    r"северн\w*\s+осети\w*|адыге[яиюей]|башкири[яиюей]|татарстан\w*|рязан[иью]|тул[аеуы](?![А-Яа-яЁё])|"
    r"калуг[аеуи]|твер[иью](?![А-Яа-яЁё])|воронеж\w*|саратов\w*|волгоград\w*|тюмен[иью]|"
    r"омск(?:а|е|у|ий|ой)?(?![А-Яа-яЁё])|томск(?:а|е|у|ий|ой)?(?![А-Яа-яЁё])|иркутск\w*|хабаровск\w*|"
    r"руб(?:л[яей]|лей|\.)(?![А-Яа-яЁё])|чемпионат\w*\s+россии|кубк\w*\s+россии|первенств\w*\s+россии|"
    r"федераци\w*\s+мотоциклетн\w*\s+спорта\s+россии|сборн\w*\s+(?:россии|москвы|санкт-петербурга)|"
    r"буйн\w*\s+есть|100%\s*эндуро|байкпост\w*"
    r")|\brgp\s*mx\b|\bxenduro\b|\benduro\s*club\b|₽",
    re.I,
)
_FOREIGN_SOURCES = frozenset({
    "Enduro21", "ADV Pulse", "Dirt Bike Magazine", "Enduro.de",
    "SuperEnduro", "Dirt Hub", "Zona Enduro",
})
_EXPLICIT_RUSSIA_RE = re.compile(r"(?<![А-Яа-яЁё])(?:росси[яиюей]|российск\w*|рф|мфр)(?![А-Яа-яЁё])", re.I)

_GEAR_TITLE_RE = re.compile(
    r"мотобот|мотошлем|экипиров|мотоперчат|мотоочк|кроссов\w*\s+очк|защитн\w*\s+очк|эндуро[- ]очк|"
    r"очки\s+(?:100%|leatt|scott|oakley|fox|klim|ariete|alpinestars|eks|havoc)|линз\w*\s+для\s+очк|goggles|"
    r"джерси|мотокуртк|fxr.*(?:helium|podium)|топливн\w*\s+бак|\bбак(?:а|и)?\b.*(?:rtech|tenere|ténéré)|"
    r"rtech.*\bбак|fuel\s+tank|выбор\s+шин|моторезин|шины\s+для",
    re.I,
)
_TOURNAMENT_RE = re.compile(
    r"анонс\s+гонки|этап\s+чемпионата|стартует\s+гонка|\bdakar\b|дакар|\bmxgp\b|\bama\b|"
    r"суперкросс|supercross|endurogp|superenduro|хард-?эндуро|isde|6days|\bfim\b|rallygp|"
    r"mission\s+1000|erzberg|romaniacs|x-?trial|adac\s+mx|подиум|титул|чемпионат|кубок\s+мира|"
    r"спонсорств|состав\s+команд|выставляет\s+\d+\s+пилот|продолжит\s+работу\s+с\s+команд",
    re.I,
)
_ADV_TOUR_RE = re.compile(
    r"турэндуро|приключенческ\w*\s+мотоцикл|adventure|dual[-\s]?sport|дуал[-\s]?спорт|tenere|ténéré|baja",
    re.I,
)
_BIKE_TITLE_RE = re.compile(
    r"тест-драйв|обзор\s+(?:нового\s+|мотоцикла\s+|эндуро\s+|ktm|yamaha|honda|suzuki|beta|sherco|gasgas)",
    re.I,
)


def _stem_story_token(token: str) -> str:
    if len(token) >= 5 and re.fullmatch(r"[а-я]+", token):
        stemmed = _RU_SUFFIX_RE.sub("", token)
        if len(stemmed) >= 4:
            return stemmed
    return token


def _extract_story_tokens(title: str) -> set[str]:
    text = (title or "").lower().replace("ё", "е")
    for pattern, repl in _STORY_SYNONYMS:
        text = pattern.sub(repl, text)
    tokens: set[str] = set()
    for tok in re.findall(r"[a-zа-я0-9]+", text):
        if tok in _STORY_STOPWORDS or (len(tok) == 1 and not tok.isdigit()):
            continue
        stemmed = _stem_story_token(tok)
        if stemmed and stemmed not in _STORY_STOPWORDS:
            tokens.add(stemmed)
    return tokens


def _parse_iso_timestamp(item: dict) -> float | None:
    raw = str(item.get("publishedIso") or item.get("publishedAt") or "").strip()
    if not raw:
        return None
    try:
        iso = raw[:-1] + "+00:00" if raw.endswith("Z") else raw
        dt = datetime.fromisoformat(iso)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.timestamp()
    except ValueError:
        return None


def _is_duplicate_story(item_a: dict, item_b: dict, *, max_days: float = 5.0) -> bool:
    if not isinstance(item_a, dict) or not isinstance(item_b, dict):
        return False
    title_a = (item_a.get("title") or "").strip()
    title_b = (item_b.get("title") or "").strip()
    if not title_a or not title_b:
        return False
    if _normalize_compare_text(title_a) == _normalize_compare_text(title_b):
        return True
    ts_a = _parse_iso_timestamp(item_a)
    ts_b = _parse_iso_timestamp(item_b)
    if ts_a is None or ts_b is None or abs(ts_a - ts_b) > max_days * 86400:
        return False
    tokens_a = _extract_story_tokens(title_a)
    tokens_b = _extract_story_tokens(title_b)
    if len(tokens_a) < 3 or len(tokens_b) < 3:
        return False
    common = tokens_a & tokens_b
    strong_common = common - _YEAR_TOKENS
    if len(strong_common) < 3:
        return False
    union_len = len(tokens_a | tokens_b)
    min_len = min(len(tokens_a), len(tokens_b))
    jaccard = len(common) / union_len if union_len else 0.0
    overlap = len(common) / min_len if min_len else 0.0
    return jaccard >= 0.35 or overlap >= 0.55 or (len(strong_common) >= 4 and overlap >= 0.45)


def _merge_story_sources(winner: dict, duplicate: dict) -> None:
    existing_sources = [s for s in (winner.get("sources") or []) if isinstance(s, dict) and s.get("url")]
    known_urls = {s["url"] for s in existing_sources}
    for src in (duplicate.get("sources") or []):
        if isinstance(src, dict) and src.get("url") and src["url"] not in known_urls:
            existing_sources.append(src)
            known_urls.add(src["url"])
    if existing_sources:
        winner["sources"] = existing_sources


def _story_quality_rank(item: dict) -> tuple[int, int, int, str]:
    has_img = 1 if (item.get("image") or "").strip() else 0
    full_text = [str(p).strip() for p in (item.get("fullText") or []) if str(p).strip()]
    joined = " ".join(full_text)
    is_not_stub = 0 if (not joined or "свежий материал из ленты" in joined.lower()) else 1
    return (has_img, is_not_stub, len(joined), str(item.get("publishedIso") or ""))


def _dedupe_news_stories(items: list[dict], *, max_days: float = 5.0) -> list[dict]:
    kept: list[dict] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        match_idx = next((idx for idx, prev in enumerate(kept) if _is_duplicate_story(prev, item, max_days=max_days)), None)
        if match_idx is None:
            kept.append(item)
            continue
        prev = kept[match_idx]
        if _story_quality_rank(item) > _story_quality_rank(prev):
            _merge_story_sources(item, prev)
            kept[match_idx] = item
        else:
            _merge_story_sources(prev, item)
    return kept


def _item_full_text_blob(item: dict) -> str:
    parts = [str(item.get("title") or "")]
    for field in ("summary", "fullText"):
        val = item.get(field)
        if isinstance(val, list):
            parts.extend(str(p) for p in val if p)
        elif isinstance(val, str):
            parts.append(val)
    return " ".join(parts)


def _has_ru_scene_signal(item: dict) -> bool:
    blob = _item_full_text_blob(item)
    sources = [str(s.get("name") or "") for s in (item.get("sources") or []) if isinstance(s, dict)]
    if sources and all(src in _FOREIGN_SOURCES for src in sources):
        return bool(_EXPLICIT_RUSSIA_RE.search(blob))
    return bool(_RU_SCENE_SIGNAL_RE.search(blob))


def _classify_news_region_and_category(item: dict) -> None:
    if not isinstance(item, dict) or item.get("manualCategory") or item.get("editorial"):
        return
    title = str(item.get("title") or "")
    blob = _item_full_text_blob(item)
    has_ru = _has_ru_scene_signal(item)

    if _GEAR_TITLE_RE.search(title):
        item.update(category="gear_parts", categoryLabel="Экип и запчасти")
    elif re.search(r"анонс гонки|этап чемпионата|стартует гонка", title, re.I):
        item.update(category="tournaments", categoryLabel="Турниры")
    elif _BIKE_TITLE_RE.search(title):
        item.update(category="new_bikes", categoryLabel="Новые байки")
    elif item.get("category") == "gear_parts" and not _GEAR_TITLE_RE.search(blob) and has_ru:
        item.update(category="ru_scene", categoryLabel="РФ-сцена")

    if has_ru:
        if "region" in item or item.get("category") == "ru_scene":
            item["region"] = "РФ"
    else:
        if item.get("category") == "ru_scene":
            if _GEAR_TITLE_RE.search(blob):
                item.update(category="gear_parts", categoryLabel="Экип и запчасти")
            elif _TOURNAMENT_RE.search(blob):
                item.update(category="tournaments", categoryLabel="Турниры")
            elif _ADV_TOUR_RE.search(blob):
                item.update(category="adv_tour", categoryLabel="Турэндуро")
            else:
                item.update(category="new_bikes", categoryLabel="Новые байки")
            item["region"] = "Мир"
        elif item.get("region") == "РФ":
            item["region"] = "Мир"


def _prune_missing_local_covers(items: list[dict], image_dir: Path) -> int:
    """Убирает ссылки ./assets/live-news/* на отсутствующие или пустые файлы перед записью снимка."""
    removed = 0
    resolved_dir = image_dir.resolve()
    for item in items:
        if not isinstance(item, dict):
            continue
        if "image" not in item and "images" not in item:
            continue
        raw_images = item.get("images")
        candidates: list[str] = []
        if isinstance(raw_images, list):
            candidates.extend(str(u).strip() for u in raw_images if str(u or "").strip())
        primary = str(item.get("image") or "").strip()
        if primary and primary not in candidates:
            candidates.insert(0, primary)
        kept: list[str] = []
        item_removed = 0
        for url in candidates:
            if url.startswith("./assets/live-news/"):
                name = url.removeprefix("./assets/live-news/")
                if not name or "/" in name or "\\" in name or ".." in name:
                    item_removed += 1
                    continue
                asset = (image_dir / name).resolve()
                if not asset.is_relative_to(resolved_dir) or not asset.is_file() or asset.stat().st_size <= 0:
                    item_removed += 1
                    continue
            if url not in kept:
                kept.append(url)
        if item_removed > 0:
            removed += item_removed
            item["images"] = kept
            item["image"] = kept[0] if kept else ""
    return removed
