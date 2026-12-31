"""Антипромо-, антирекламные и тематические фильтры новостей и Telegram-постов."""

import re

_RU_ROAD_EXCLUDE_RE = re.compile(r"\b(?:motogp|wsbk|worldsbk|sbk|moto2|moto3|шкмг)\b|шоссейно-кольцев", re.I)
_PROMO_URL_RE = re.compile(
    r"/enduro-de-|streckenfinder|merchandise-kollektion|"
    r"enduro-tour-[a-z0-9-]+-powerride|"
    r"gift-ideas|holiday-gift|dirt-bike-gifts|black-friday|cyber-monday|sweepstakes",
    re.I,
)
_PROMO_TEXT_RE = re.compile(
    r"\b(?:enduro\.de\s+merchandise|verzeichnis\s+von\s+enduro\.de|angebote\s+auf\s+enduro\.de|"
    r"offroad-wochenendplaner\s+auf\s+enduro\.de|neu\s+im\s+streckenfinder|im\s+enduro-streckenfinder|"
    r"enduro-reisen\s+finden|enduro-training\s+finden|enduro-modellübersicht\s*[–—-]\s*wie\s+man|"
    r"enduro-zeitenrechner)\b|"
    r"в\s+каталоге\s+enduro\.de|предложения\s+на\s+enduro\.de|мерч\w*\s+enduro\.de|"
    r"поиск\s+эндуро-путешествий|найдите\s+обучение\s+эндуро|"
    r"обзор\s+моделей\s+эндуро\s*[–—-]\s*как\s+найти|"
    r"(?:geführte\s+touren|туры\s+с\s+гидом).{0,120}(?:leihmotorrad|mietenduro|аренда\s+(?:эндуро|мотоцикл)|прокат\w*\s+мотоцикл|nächte|ночей)|"
    r"enduro-tour\s+in\s+brasilien\s+mit\s+powerride|эндуро-тур\s+по\s+бразилии\s+с\s+powerride|"
    r"\b(?:holiday\s+gift\s+guide|gift\s+ideas\s+for|gifts\s+(?:for\s+the\s+\d{4}\s+holiday|riders\s+will)|"
    r"black\s+friday\s+sale|cyber\s+monday\s+sale|\d+%\s+off\s+in-stock|sweepstakes|left\s+to\s+win)\b|"
    r"идеи\s+подарков|подарки\s+для\s+райдер|чёрн\w+\s+пятниц",
    re.I | re.S,
)
_TG_AD_RE = re.compile(
    r"#реклама|\berid\b|рекламн\w*\s+(?:информац|интеграц|пост|блок|слот)|под\s+вашу\s+реклам|"
    r"по\s+вопросам\s+реклам|свободное\s+место[^.\n]{0,45}реклам|\bпромокод\b|\bрозыгрыш\b|"
    r"\bпродам\b|\bfor\s+sale\b|\bскидк[аиу]\b|автограф-сесси|анонимных\s+вопросов|восстановил\s+свою\s+работу|"
    r"приложени[еяи]\s+(?:enduro[\s.]?family|еnduro[\s.]?family)|"
    r"тур\s+(?:с\s+)?ерино\s+родео|запись\s+по\s+телефону|"
    r"выпуск[а]?\s+рилсов|как\s+оно\s+было\s+на\s+самом\s+деле",
    re.I,
)
_TG_FLUFF_RE = re.compile(
    r"поздравля(?:ет|ем)\s+(?:всех\s+)?с\s+дн[её]м|с\s+дн[её]м\s+(?:рождения|народного\s+единства|тренера)|мама\s*[—–-]\s*это",
    re.I,
)
_TG_OFFTOPIC_RE = re.compile(r"шоссейно-кольцев|мотоджимхан|спидве[йя]|мотобол|\bmotogp\b|скутер", re.I)
_TG_OFFROAD_GUARD_RE = re.compile(r"эндуро|мотокросс|суперкросс|кантри-?кросс|ралли-?рейд|enduro|motocross", re.I)
_TG_CTA_LINE_RE = re.compile(
    r"подписаться|подписывайтесь|наш\s+чат|ставьте\s+реакц|ссылка\s+в\s+коммент|перейти\s+в\s+чат",
    re.I,
)
_EMOJI_RE = re.compile(r"[\U00010000-\U0010ffff\u2600-\u27bf\ufe0e\ufe0f\u200d]+")


def _is_promo_or_ad(url: str = "", title: str = "", text: str = "") -> bool:
    if url and _PROMO_URL_RE.search(url):
        return True
    combined = f"{title or ''} {text or ''}".strip()
    if not combined:
        return False
    if _PROMO_TEXT_RE.search(combined):
        return True
    if url and "t.me/" in url.lower() and _TG_AD_RE.search(combined):
        return True
    return False


def _is_item_promo_or_ad(item: dict) -> bool:
    # Старые снимки могут вернуть отключённый канал даже после удаления из настроек.
    if str(item.get("id", "")).startswith("live_tgvseenduro_"):
        return True
    for source in item.get("sources") or []:
        if not isinstance(source, dict):
            continue
        if str(source.get("name", "")).lower().lstrip("#@") in {"vsevenduro", "vseenduro"}:
            return True
        if re.search(r"t\.me/(?:s/)?vsev?enduro(?:[/?#]|$)", source.get("url") or "", re.I):
            return True
    urls = [
        src.get("url") or ""
        for src in (item.get("sources") or [])
        if isinstance(src, dict)
    ]
    title = item.get("title") or ""
    parts: list[str] = []
    for field in ("summary", "fullText"):
        val = item.get(field)
        if isinstance(val, list):
            parts.extend(str(part) for part in val if part)
        elif isinstance(val, str):
            parts.append(val)
    text = " ".join(parts)
    if urls:
        return any(_is_promo_or_ad(url, title, text) for url in urls)
    return _is_promo_or_ad("", title, text)
