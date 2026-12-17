"""Сбор актуальных анонсов эндуро-гонок и локалок МСК/МО для ENDURO.PULSE."""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
import hashlib
import html
import json
import os
from pathlib import Path
import re
import sys
from urllib.parse import urljoin, urlsplit
from urllib.request import Request, urlopen


BROWSER_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)
HTTP_TIMEOUT = 15
IMAGE_TIMEOUT = 12
MIN_IMAGE_BYTES = 1024
MAX_IMAGE_BYTES = 8 * 1024 * 1024
PAST_WINDOW_DAYS = 45
FUTURE_WINDOW_DAYS = 400
MARSHALONE_MOTO_CODE = "0910007511Я"

SOURCES = ("enduro-club", "marshalone", "tg-raceenduro", "project18")
SOURCE_PRIORITY = {"enduro-club": 2, "marshalone": 2, "tg-raceenduro": 1, "project18": 2}

_COMMENT_RE = re.compile(r"<!--[\s\S]*?-->")
_TAG_RE = re.compile(r"<[^>]+>")
_WS_RE = re.compile(r"\s+")
_ALNUM_RE = re.compile(r"[A-Za-zА-Яа-яЁё0-9]")
_VSEENDURO_AD_RE = re.compile(
    r"рекламн\w*\s+(?:информац|интеграц|пост|блок|слот)|под\s+вашу\s+реклам|размещен\w*\s+реклам|"
    r"по\s+вопросам\s+реклам|свободное\s+место[^.\n]{0,45}реклам|\berid\b|\bпромокод\b|\bпродам\b",
    re.I,
)
_TEST_TITLE_RE = re.compile(r"(?:^|[\s«\"'(/\-])(?:тест(?:овая|овый|овое|ы)?|test)(?:$|[\s»\"')/\-!.])", re.I)
_COORD_RE = re.compile(r"(-?\d{2}\.\d{4,})\s*[,;\s]\s*(-?\d{2,3}\.\d{4,})")
_FEE_LABELED_RE = re.compile(
    r"(?:стартов\w*\s+взнос|взнос|участие)[^0-9\n]{0,28}(\d{1,3}(?:[\s\u00a0.,]?\d{3})+|\d{3,6})\s*(?:₽|руб\.?|р\b)",
    re.I,
)
_FEE_PLAIN_RE = re.compile(r"(\d{1,2}[\s\u00a0]\d{3}|\d{4,5})\s*(?:₽|руб\.?|р\.)", re.I)

_RU_MONTHS = {
    "января": 1, "февраля": 2, "марта": 3, "апреля": 4, "мая": 5, "июня": 6,
    "июля": 7, "августа": 8, "сентября": 9, "октября": 10, "ноября": 11, "декабря": 12,
}
_MONTH_PATTERN = "|".join(_RU_MONTHS)
_TG_HEADER_RE = re.compile(
    rf"(?P<d1>\d{{1,2}})(?:(?:\s+(?P<first_mon>{_MONTH_PATTERN})(?:\s+(?P<first_year>20\d{{2}}))?)?\s*[-–—]\s*(?P<d2>\d{{1,2}}))?\s+(?P<mon>{_MONTH_PATTERN})\s+(?P<year>20\d{{2}})\s*[–—\-:]\s*(?P<title>[^\n]+)",
    re.I,
)

_TG_SKIP_RE = re.compile(
    r"планируем выходные|завершаем сезон правильно|эндуро[\s\-]?тур\b|новогодний\s+эндуро\s+тур\b|"
    r"геленджик\s+жд[её]т|продам\b|календарь\s+зимнего\s+чемпионата|все\s+включено|вс[её]\s+включено",
    re.I,
)

_MSK_MO_RE = re.compile(
    r"\b(?:москва|московск(?:ая|ой|ую)|моск\.?\s*обл|новая\s+москва|мск(?:/мо)?|"
    r"егорьевск\w*|павлов(?:ский\s+посад|о-посад\w*)|орехово-зуев\w*|дзержинск(?:ий|ого|ому|ом)|"
    r"балаших\w*|подольск\w*|мытищ\w*|серпухов\w*|дмитров\w*|истр[аеуы]|тучков\w*|ерино|зеленоград\w*|"
    r"домодедов\w*|ногинск\w*|коломн\w*|раменск\w*|чехов\w*|одинцов\w*|воскресенск\w*|ступин\w*|кашир\w*|"
    r"шатур\w*|люберц\w*|красногорск\w*|химк[иа]\w*|королёв\w*|королев\w*|щёлков\w*|щелков\w*|пушкино|"
    r"сергиев\s*посад\w*|солнечногорск\w*|наро-фоминск\w*|можайск\w*|руз[аеу]|волоколамск\w*|"
    r"дубн[аеу]|жуковск\w*|бронниц\w*|электростал\w*|электрогорск\w*|богородск(?:ий|ого)|"
    r"купавн\w*|кукшево|орлово|видн(?:ое|ом)|троицк\w*|кубинк\w*|клин(?:а|е|у)?)\b",
    re.I,
)
_NON_MO_EXCLUSION_RE = re.compile(r"нижегород|клинцы|брянск|ленинград|свердлов|краснодар|чечен|ярослав|карели|новгород|башкортостан|самар", re.I)
_TZ_MSK_RE = re.compile(r"(?:\d{1,2}[:.]\d{2}\s*мск|по\s+мск)", re.I)

_STOP_WORDS = {
    "гонка", "эндуро", "enduro", "кубок", "этап", "супер", "super", "хард", "hard",
    "race", "в", "на", "по", "и", "с", "к", "для", "от", "честь", "др", "клуба", "сезона",
    "2025", "2026", "2027", "2028", "открытая", "тренировка", "день", "финал", "заезд", "кантри", "кросс",
}

_REG_LABELS = {
    "open": "Регистрация открыта",
    "closed": "Регистрация закрыта",
    "announced": "Анонс",
    "finished": "Завершена",
}

LOCALS_DIRECTORY: tuple[dict, ...] = (
    # Чаты и сообщества (community)
    {
        "id": "loc-endurorussia",
        "name": "Enduro RUSSIA",
        "category": "community",
        "platform": "telegram",
        "area": "МСК и МО / РФ",
        "description": "Крупный общий ТГ-чат эндуристов (1200+ участников): железо, прохваты, поиск компании.",
        "url": "https://t.me/endurorussia",
        "tags": ["Чат", "Прохваты", "Железо"],
    },
    {
        "id": "loc-vseenduro",
        "name": "Всё Эндуро",
        "category": "community",
        "platform": "telegram",
        "area": "МСК и МО",
        "description": "Живой канал эндуро-сообщества (6K+): тренировки, выезды в Ерино и МО, разборы техники.",
        "url": "https://t.me/vseenduro",
        "tags": ["Канал", "Тренировки", "МО"],
    },
    {
        "id": "loc-enduromoscow",
        "name": "Эндуро Москва",
        "category": "community",
        "platform": "vk",
        "area": "Москва и МО",
        "description": "Сообщество столичных эндуристов во ВКонтакте: маршруты, совместные выезды и барахолка.",
        "url": "https://vk.com/enduromoscow",
        "tags": ["Сообщество", "Маршруты", "Выезды"],
    },
    {
        "id": "loc-motogon",
        "name": "Motogon.ru форум",
        "category": "community",
        "platform": "site",
        "area": "МСК и МО / РФ",
        "description": "Классический внедорожный форум: трассы Подмосковья, настройка подвески и отчёты.",
        "url": "https://motogon.ru/",
        "tags": ["Форум", "Трассы", "Техбаза"],
    },
    {
        "id": "loc-endurodvor",
        "name": "Эндуро Двор",
        "category": "community",
        "platform": "telegram",
        "area": "Москва и МО",
        "description": "Локальный контакт и тусовка эндуро-райдеров Московского региона.",
        "url": "https://t.me/endurodvor",
        "tags": ["Контакт", "Локалка", "Тусовка"],
    },
    # Локальные орги и агрегаторы (organizer)
    {
        "id": "loc-raceenduro-tg",
        "name": "Анонсы эндуро гонок",
        "category": "organizer",
        "platform": "telegram",
        "area": "МСК и МО / РФ",
        "description": "Ежедневный ТГ-агрегатор (17K+): анонсы гонок, классы, расписания и ссылки на регистрацию.",
        "url": "https://t.me/raceenduro",
        "tags": ["Календарь", "Анонсы", "Регистрация"],
    },
    {
        "id": "loc-raceenduro-vk",
        "name": "Анонсы эндуро гонок (VK)",
        "category": "organizer",
        "platform": "vk",
        "area": "МСК и МО / РФ",
        "description": "Зеркало календаря и обсуждение предстоящих эндуро-стартов во ВКонтакте.",
        "url": "https://vk.com/raceenduro",
        "tags": ["Календарь", "Анонсы", "VK"],
    },
    {
        "id": "loc-bouiny-est",
        "name": "Буйные есть?",
        "category": "organizer",
        "platform": "vk",
        "area": "Москва и МО",
        "description": "Подмосковные хард-прохваты, гонки и командные выезды по сложному рельефу.",
        "url": "https://vk.com/bouiny_est",
        "tags": ["Хард-эндуро", "Орги", "МО"],
    },
    {
        "id": "loc-enduro-club",
        "name": "Enduro Club",
        "category": "organizer",
        "platform": "site",
        "area": "МСК и МО / РФ",
        "description": "Площадка регистрации на любительские и клубные гонки (Егорьевск, Павловский Посад и РФ).",
        "url": "https://enduro-club.ru/",
        "tags": ["Регистрация", "Тайминг", "Старты"],
    },
    {
        "id": "loc-endurist-rf",
        "name": "ЭНДУРИСТ.РФ",
        "category": "organizer",
        "platform": "site",
        "area": "МСК и МО / РФ",
        "description": "Всероссийский портал и сводный календарь эндуро-соревнований.",
        "url": "https://xn--d1ainnggd1f.xn--p1ai/",
        "tags": ["Календарь", "Портал", "Гонки"],
    },
    {
        "id": "loc-marshalone",
        "name": "MarshalOne",
        "category": "organizer",
        "platform": "site",
        "area": "МСК и МО / РФ",
        "description": "Система электронной регистрации, хронометража и стартовых протоколов мотоспорта.",
        "url": "https://marshalone.ru/",
        "tags": ["Хронометраж", "Протоколы", "Регистрация"],
    },
    {
        "id": "loc-mfr-enduro",
        "name": "МФР Комиссия эндуро",
        "category": "organizer",
        "platform": "vk",
        "area": "РФ / Официальный календарь",
        "description": "Официальные регламенты, чемпионат и кубок России по эндуро под эгидой МФР.",
        "url": "https://vk.com/mfr_enduro",
        "tags": ["МФР", "Чемпионат", "Регламент"],
    },
    {
        "id": "loc-100enduro",
        "name": "100% Enduro",
        "category": "organizer",
        "platform": "site",
        "area": "МСК и МО / РФ",
        "description": "Крупная серия эндуро-соревнований и тренировочных сборов.",
        "url": "https://100enduro.ru/",
        "tags": ["Серия", "Сборы", "Гонки"],
    },
    # Прокаты и тренировочные споты МСК/МО (spot)
    {
        "id": "loc-erinorodeo",
        "name": "Ерино Родео",
        "category": "spot",
        "platform": "vk",
        "area": "Новая Москва / Юг МО",
        "description": "Популярный тренировочный спот и эндуро-стадион с тренерами, треками и клубными выездами.",
        "url": "https://vk.com/erinorodeo",
        "tags": ["Спот", "Тренировки", "Новая Москва"],
    },
    {
        "id": "loc-foxdrive",
        "name": "Fox Drive — Орлово",
        "category": "spot",
        "platform": "site",
        "area": "Юг МО / Орлово",
        "description": "База проката и обучения эндуро на юге Подмосковья с маршрутами разной сложности.",
        "url": "https://foxdrive.ru/",
        "extraUrls": [
            {"label": "VK Fox Drive", "url": "https://vk.com/foxdrive_msk"},
            {"label": "Telegram-чат", "url": "https://t.me/foxdrive_msk"},
        ],
        "tags": ["Прокат", "Обучение", "Юг МО"],
    },
    {
        "id": "loc-foxdrive-tg",
        "name": "Fox Drive Чат (Орлово)",
        "category": "spot",
        "platform": "telegram",
        "area": "Юг МО / Орлово",
        "description": "Открытый чат спота Fox Drive (500+ участников): совместные выезды и расписание каталок.",
        "url": "https://t.me/foxdrive_msk",
        "tags": ["Чат", "Спот", "Юг МО"],
    },
    {
        "id": "loc-prokat-domodedovo",
        "name": "Прокат Домодедово",
        "category": "spot",
        "platform": "vk",
        "area": "Юг МО / Домодедово",
        "description": "Локальный прокат эндуро-мотоциклов и лесные маршруты в Домодедовском округе.",
        "url": "https://vk.com/pro_kat.enduro",
        "tags": ["Прокат", "Лесные треки", "Домодедово"],
    },
    {
        "id": "loc-crossmania",
        "name": "Crossmania Club",
        "category": "spot",
        "platform": "site",
        "area": "ЮВАО / Дзержинский",
        "description": "Тренировочная база, прокат и песчаные карьеры в Дзержинском рядом со МКАД.",
        "url": "https://crossmania.club/",
        "tags": ["Карьер", "Прокат", "Дзержинский"],
    },
    {
        "id": "loc-pitbikegarage",
        "name": "Питбайк Гараж",
        "category": "spot",
        "platform": "site",
        "area": "ЮВАО / Дзержинский",
        "description": "Прокат питбайков и эндуро в Дзержинском, маршруты для новичков и уверенных райдеров.",
        "url": "https://pitbikegarage.ru/",
        "tags": ["Питбайки", "Прокат", "Дзержинский"],
    },
    {
        "id": "loc-prokatenduro",
        "name": "Мото Культура",
        "category": "spot",
        "platform": "site",
        "area": "Восток и СЗ МО (Балашиха, Купавна, Зеленоград)",
        "description": "Несколько эндуро-баз в Балашихе, Купавне и Зеленограде: прокат, экип и инструкторы.",
        "url": "https://prokatenduro.ru/",
        "tags": ["Прокат", "Балашиха", "Зеленоград"],
    },
    {
        "id": "loc-endurolider",
        "name": "ЭндуроЛидер",
        "category": "spot",
        "platform": "site",
        "area": "Восток МО / Балашиха",
        "description": "Прокат и прохваты в Балашихе по лесным тропам, песку и рельефу востока МО.",
        "url": "https://prokatenduromsk.ru/",
        "extraUrls": [{"label": "Telegram ЭндуроЛидер", "url": "https://t.me/ENDUROLIDER"}],
        "tags": ["Прокат", "Прохваты", "Балашиха"],
    },
    {
        "id": "loc-enduroquadro50",
        "name": "ENDUROQUADRO50",
        "category": "spot",
        "platform": "vk",
        "area": "Восток МО / Богородский округ",
        "description": "Локальная эндуро- и квадробаза на востоке МО в Богородском округе.",
        "url": "https://vk.com/enduroquadro50",
        "tags": ["Спот", "Прокат", "Богородский округ"],
    },
    {
        "id": "loc-ridetour",
        "name": "Ride Tour / СТК «СТАРТ»",
        "category": "spot",
        "platform": "telegram",
        "area": "Запад МО / Тучково, Патриот",
        "description": "Западное направление МО: тренировки, туры и треки в районе Тучково и парка Патриот.",
        "url": "https://t.me/ridetourenduro",
        "tags": ["Спот", "Треки", "Запад МО"],
    },
    {
        "id": "loc-motomitino",
        "name": "MotoМитино",
        "category": "spot",
        "platform": "vk",
        "area": "СЗАО / Митино",
        "description": "Прокат и локальные эндуро-выезды на северо-западе Москвы и ближайшего Подмосковья.",
        "url": "https://vk.com/motomitino",
        "tags": ["Прокат", "СЗАО", "Митино"],
    },
    {
        "id": "loc-enduro-federation",
        "name": "Эндуро Федерация",
        "category": "spot",
        "platform": "site",
        "area": "МСК и МО (сеть баз)",
        "description": "Сеть тренировочных баз и проката эндуро по разным направлениям Подмосковья.",
        "url": "https://enduro.club/",
        "tags": ["Сеть баз", "Прокат", "Обучение"],
    },
    {
        "id": "loc-endurent",
        "name": "ЭндуРент",
        "category": "spot",
        "platform": "site",
        "area": "МСК и МО (сеть баз)",
        "description": "Прокат эндуро-техники и экипировки с выездами на трассы Москвы и МО.",
        "url": "https://endurent.ru/",
        "tags": ["Сеть баз", "Прокат", "Экип"],
    },
    {
        "id": "loc-pitbike24",
        "name": "Питбайк 24",
        "category": "spot",
        "platform": "site",
        "area": "МСК и МО (сеть баз)",
        "description": "Прокат питбайков и эндуро на нескольких площадках Подмосковья.",
        "url": "https://pitbike24.ru/",
        "tags": ["Питбайки", "Сеть баз", "Прокат"],
    },
    {
        "id": "loc-prokatpit",
        "name": "Prokatpit",
        "category": "spot",
        "platform": "site",
        "area": "МСК и МО (сеть баз)",
        "description": "Прокат эндуро и питбайков, групповые каталки и базовое обучение в МО.",
        "url": "https://prokatpit.ru/",
        "tags": ["Прокат", "Обучение", "Сеть баз"],
    },
)


def _http_get(url: str, timeout: int = HTTP_TIMEOUT, max_bytes: int = 4 * 1024 * 1024) -> bytes:
    req = Request(url, headers={"User-Agent": BROWSER_UA, "Accept-Language": "ru-RU,ru;q=0.9"})
    with urlopen(req, timeout=timeout) as resp:
        return resp.read(max_bytes)


def _http_get_text(url: str, timeout: int = HTTP_TIMEOUT) -> str:
    return _http_get(url, timeout=timeout).decode("utf-8", errors="replace")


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


def _truncate(text: str, limit: int = 320) -> str:
    clean = _WS_RE.sub(" ", (text or "").strip())
    if len(clean) <= limit:
        return clean
    cut = clean[: limit - 1].rsplit(" ", 1)[0].rstrip(" ,;:-")
    return (cut or clean[: limit - 1]) + "…"


def _normalize_url(url: str | None) -> str:
    if not url:
        return ""
    u = html.unescape(url).strip()
    if u.startswith("//"):
        u = "https:" + u
    parsed = urlsplit(u)
    return u if parsed.scheme in ("http", "https") and parsed.netloc else ""


def _sniff_image_ext(data: bytes) -> str | None:
    if not data or len(data) < MIN_IMAGE_BYTES or len(data) > MAX_IMAGE_BYTES:
        return None
    if data.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "gif"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return None


def _is_test_title(title: str) -> bool:
    return not title or bool(_TEST_TITLE_RE.search(title))


def _in_date_window(iso_date: str, today: date) -> bool:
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


def _extract_coords(text: str) -> dict[str, float] | None:
    for m in _COORD_RE.finditer(text or ""):
        lat, lng = float(m.group(1)), float(m.group(2))
        if 40.0 <= lat <= 75.0 and 19.0 <= lng <= 180.0:
            return {"lat": round(lat, 6), "lng": round(lng, 6)}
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
    if "кантри" in text or "country" in text:
        return "Кантри-кросс / Эндуро"
    if "спринт" in text or "sprint" in text:
        return "Эндуро-спринт"
    if "мотокросс" in text:
        return "Мотокросс / Эндуро"
    return "Эндуро"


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
            region = re.sub(r"\bобл\.?(?=\s|$)", "область", p, flags=re.I)
            if low == "москва":
                city = "Москва"
        elif not city:
            cleaned = re.sub(r"^(?:г\.о\.|м\.о\.|г\.|с\.|д\.|пгт\.?|п\.|пос\.|б/о)\s*", "", p, flags=re.I).strip()
            cleaned = re.split(r"\s+(?:д\.|ул\.|с\.|п\.)", cleaned, maxsplit=1)[0].strip()
            if cleaned:
                city = cleaned
    if not city and parts:
        first_clean = re.sub(r"^(?:г\.о\.|м\.о\.|г\.|с\.|д\.|пгт\.?|п\.)\s*", "", parts[0], flags=re.I).strip()
        if first_clean.lower() != region.lower():
            city = first_clean
    if is_msk_mo(loc) and not region:
        region = "Москва" if city.lower() == "москва" else "Московская область"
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


# ---------- Source 1: Enduro Club ----------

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
    for match in re.finditer(rf"\b(\d{{1,2}})\s*[-–—]\s*(\d{{1,2}})\s+({_MONTH_PATTERN})\s+(20\d{{2}})", _clean_html(detail_html), re.I):
        d1,d2,month,year=match.groups()
        if (int(year),_RU_MONTHS[month.lower()],int(d1)) == (start.year,start.month,start.day) and int(d2)>start.day:
            try:
                updated["endDate"]=start.replace(day=int(d2)).isoformat()
            except ValueError:
                continue
            break
    is_past = date.fromisoformat(updated.get("endDate") or updated["startDate"]) < today

    # Реальный статус регистрации по кнопкам header_reg_button
    if is_past:
        reg_status = "finished"
    else:
        btn_texts = [_clean_html(m).lower() for m in re.findall(r'<a[^>]*id="header_reg_button"[^>]*>([\s\S]*?)</a>', detail_html, re.I)]
        if any("закрыт" in b for b in btn_texts):
            reg_status = "closed"
        elif any(re.search("не открыт|откроется|скоро|начн[её]тся",b) for b in btn_texts):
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
        raw_cls = [_clean_html(m) for m in re.findall(r'<td[^>]*colspan=["\']?5["\']?[^>]*>[\s\S]*?<b[^>]*>([\s\S]*?)</b>', racer_block, re.I)]
        updated["classes"] = _clean_classes(raw_cls)
        racer_count = len(re.findall(r'class="td_text\s+nodivider"', racer_block))
        if racer_count > 0:
            updated["competitorsCount"] = racer_count

    # Описание, координаты и взнос из #page_main / .block_info
    main_idx = detail_html.find('id="page_main"')
    main_start = detail_html.find(">", main_idx) + 1 if main_idx != -1 else -1
    info_html = detail_html[main_start: racer_idx if racer_idx > main_start else len(detail_html)] if main_start > 0 else ""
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


def fetch_enduro_club(today: date) -> list[dict] | None:
    try:
        listing = _http_get_text("https://enduro-club.ru/")
    except Exception as err:
        print(f"Enduro Club недоступен: {err}", file=sys.stderr, flush=True)
        return None
    # A maintenance/captcha page or a changed listing is NOT an empty calendar.
    cards = listing.split('<div class="card features"')[1:]
    if not cards or not all(
        re.search(r'href="(?:https?:)?//enduro-club\.ru/\d+"', card)
        and '<h4 class="card-title">' in card
        and re.search(r"<b>Дата:</b>\s*\d{2}\.\d{2}\.\d{4}", card)
        for card in cards
    ):
        return None
    races = parse_enduro_club_list(listing, today)

    def _load_detail(race: dict) -> dict:
        try:
            detail_html = _http_get_text(race["url"])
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


# ---------- Source 2: MarshalOne ----------

def _marshalone_end(title: str, start: date) -> date:
    """Only take a range attached to the exact start date, never registration dates."""
    for m in re.finditer(
        rf"(?<![\d.])(\d{{1,2}})\s*[-–—]\s*(\d{{1,2}})\s+({_MONTH_PATTERN})\b(?:\s+(20\d{{2}}))?",
        title, re.I,
    ):
        first, last, month, year = m.groups()
        if (int(first), _RU_MONTHS[month.lower()], int(year or start.year)) != (start.day, start.month, start.year):
            continue
        try:
            return max(start, start.replace(day=int(last)))
        except ValueError:
            continue
    return start


def _marshalone_rows(payload: dict | list) -> list[dict] | None:
    if isinstance(payload, dict) and payload.get("status", "SUCCESS") != "SUCCESS":
        return None
    rows = payload.get("data") if isinstance(payload, dict) else payload
    return rows if isinstance(rows, list) and all(isinstance(row, dict) for row in rows) else None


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
        lat, lng = gps.get("latitude"), gps.get("longitude")
        coords = (
            {"lat": round(float(lat), 6), "lng": round(float(lng), 6)}
            if isinstance(lat, (int, float)) and isinstance(lng, (int, float)) and lat and lng
            else None
        )

        end_date = _marshalone_end(title, date.fromisoformat(iso_date))
        is_past = end_date < today
        race_state = row.get("raceState")
        start_reg = int(row.get("startRegistration") or 0)
        end_reg = int(row.get("endRegistration") or 0)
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
        poster = f"https://fget.marshalone.ru/files/race/uid/{pic}" if pic else ""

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
            "competitorsCount": comp_count if isinstance(comp_count, int) else None,
            "maxCompetitors": max_comp if isinstance(max_comp, int) and max_comp > 0 else None,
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


def fetch_marshalone(today: date, now_utc: datetime) -> list[dict] | None:
    d_from = (today - timedelta(days=PAST_WINDOW_DAYS)).isoformat()
    d_to = (today + timedelta(days=365)).isoformat()
    url = f"https://marshalone.ru/api/race/list?date_from={d_from}&date_to={d_to}&type=all&lang=ru"
    try:
        payload = json.loads(_http_get_text(url))
    except Exception as err:
        print(f"MarshalOne недоступен: {err}", file=sys.stderr, flush=True)
        return None
    rows = _marshalone_rows(payload)
    if rows is None or any(not row.get("date") or not row.get("rUid") for row in rows):
        return None
    races = parse_marshalone_races(rows, today, int(now_utc.timestamp() * 1000))

    def _load_classes(race: dict) -> dict:
        ruid = race.get("_ruid")
        if not ruid:
            return race
        try:
            cls_url = f"https://marshalone.ru/api/race/class/list?rUid={ruid}&forSelector=true&lang=ru"
            cls_payload = json.loads(_http_get_text(cls_url))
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


# ---------- Source 3 & Locals Feed: Telegram public /s/ ----------

def parse_telegram_posts(html_text: str, channel: str) -> list[dict]:
    posts: list[dict] = []
    for wrap in html_text.split("tgme_widget_message_wrap")[1:]:
        post_m = re.search(r'data-post="([^"]+)"', wrap)
        if not post_m:
            continue
        post_ref = post_m.group(1)
        if not re.fullmatch(rf"{re.escape(channel)}/\d+", post_ref, re.I):
            continue
        post_num = post_ref.rsplit("/", 1)[-1]
        dt_m = re.search(r'datetime="([^"]+)"', wrap)
        txt_m = re.search(r'class="tgme_widget_message_text\s+js-message_text"[^>]*>([\s\S]*?)</div>', wrap)
        if not txt_m:
            txt_m = re.search(r'class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)</div>', wrap)
        img_m = re.search(r"tgme_widget_message_photo_wrap[^>]+background-image:url\('([^']+)'\)", wrap)
        if not img_m:
            img_m = re.search(r"background-image:url\('([^']+)'\)", wrap)
        published_at = ""
        if dt_m:
            try:
                dt = datetime.fromisoformat(dt_m.group(1).replace("Z", "+00:00")).astimezone(timezone.utc)
                published_at = dt.strftime("%Y-%m-%dT%H:%M:%SZ")
            except ValueError:
                published_at = dt_m.group(1)
        posts.append({
            "postNum": post_num,
            "channel": channel,
            "url": f"https://t.me/{post_ref}",
            "publishedAt": published_at,
            "text": _clean_html(txt_m.group(1), keep_newlines=True) if txt_m else "",
            "image": _normalize_url(img_m.group(1)) if img_m else "",
        })
    return posts


def parse_raceenduro_posts(posts: list[dict], today: date) -> list[dict]:
    items: list[dict] = []
    for post in posts:
        text = post.get("text") or ""
        if not text or _TG_SKIP_RE.search(text) or _VSEENDURO_AD_RE.search(text):
            continue
        m = _TG_HEADER_RE.search(text)
        if not m:
            continue
        month = _RU_MONTHS[m.group("mon").lower()]
        year = int(m.group("year"))
        d1 = int(m.group("d1"))
        d2 = int(m.group("d2")) if m.group("d2") else d1
        try:
            first_month = _RU_MONTHS.get((m.group("first_mon") or "").lower(),month)
            first_year = int(m.group("first_year") or year - int(first_month > month))
            start_dt = date(first_year, first_month, d1)
            end_dt = date(year, month, d2)
            if end_dt < start_dt:
                continue
        except ValueError:
            continue
        start_iso, end_iso = start_dt.isoformat(), end_dt.isoformat()
        if not _in_date_window(start_iso, today):
            continue

        title = m.group("title").strip(" –—-!?.")
        tail_lines = [ln.strip() for ln in text[m.end():].splitlines() if ln.strip()]
        section_headers = ("классы", "расписание", "взнос", "требования", "яндекс", "регистрация", "чат")
        location_text = ""
        # Иногда Telegram склеивает название и регион в одну строку без <br>
        inline_loc = re.search(
            r"\s+([А-ЯЁ][а-яё\-]+\s+(?:обл\.?|область|край)|Республика\s+[А-ЯЁ][а-яё\-]+|г\.\s*[А-ЯЁ][а-яё\-]+.*)$",
            title,
        )
        if inline_loc:
            location_text = inline_loc.group(1).strip(" ,;")
            title = title[: inline_loc.start()].strip(" –—-!?.")
        elif tail_lines and not tail_lines[0].lower().startswith(section_headers):
            location_text = tail_lines[0]
        if _is_test_title(title):
            continue

        classes: list[str] = []
        in_classes = False
        summary_lines: list[str] = []
        for ln in tail_lines:
            low = ln.lower()
            if low.startswith("классы"):
                in_classes = True
                inline = re.sub(r"^классы[:\s–—-]*", "", ln, flags=re.I).strip()
                if inline:
                    classes.extend(re.split(r"[,;/]+", inline))
                continue
            if in_classes:
                if low.startswith(section_headers) or re.match(r"^\d{1,2}[:.]\d{2}", ln):
                    in_classes = False
                else:
                    classes.append(ln.lstrip("–—-•· "))
                    continue
            if any(skip in low for skip in ("страховк", "яндекс карта", "чат в максе", "самая дешевая", "👈")):
                continue
            if ln != location_text and low not in ("регистрация", "чат в телеграме"):
                summary_lines.append(ln)

        city, region = _split_city_region(location_text)
        is_past = end_dt < today
        if is_past:
            reg_status = "finished"
        elif re.search(r"регистрац\w*.{0,32}(?:закрыт|завершен|завершён|прекращен)",text,re.I):
            reg_status = "closed"
        elif re.search(r"регистрац\w*.{0,32}(?:не открыт|откроется|начнётся|начнется|скоро|открывается|открытие)",text,re.I):
            reg_status = "announced"
        elif re.search(r"регистрация\s+открыта|ид[её]т регистрация",text,re.I):
            reg_status = "open"
        else:
            reg_status = "announced"

        items.append({
            "id": f"tg-raceenduro-{post['postNum']}",
            "source": "tg-raceenduro",
            "sourceLabel": "Telegram @raceenduro",
            "title": title,
            "startDate": start_iso,
            "endDate": end_iso,
            "city": city,
            "region": region,
            "locationText": location_text,
            "isMskMo": is_msk_mo(location_text, city, region, title),
            "discipline": _detect_discipline(title, text),
            "classes": _clean_classes(classes),
            "registrationStatus": reg_status,
            "registrationLabel": _REG_LABELS[reg_status],
            "competitorsCount": None,
            "maxCompetitors": None,
            "feeText": _extract_fee(text),
            "summary": _truncate(" · ".join(summary_lines), 280),
            "url": post["url"],
            "extraUrls": [],
            "poster": post.get("image") or "",
            "coords": _extract_coords(text),
            "_publishedAt": post.get("publishedAt") or "",
        })
    return items


def fetch_tg_raceenduro(today: date) -> list[dict] | None:
    # A ride announced a few weeks in advance may no longer be on the first
    # page. Follow only the public channel's own cursor, at most two pages.
    base = "https://t.me/s/raceenduro"
    try:
        html_text = _http_get_text(base)
        posts = parse_telegram_posts(html_text, "raceenduro")
        if not any(post["text"] for post in posts):
            return None
        cursor = re.search(r'data-before="(\d+)"', html_text)
        if cursor:
            more = parse_telegram_posts(_http_get_text(f"{base}?before={cursor[1]}"), "raceenduro")
            if not any(post["text"] and int(post["postNum"]) < int(cursor[1]) for post in more):
                return None
            seen = {post["postNum"] for post in posts}
            posts.extend(post for post in more if post["postNum"] not in seen)
        return parse_raceenduro_posts(posts, today)
    except Exception as err:
        print(f"Telegram @raceenduro недоступен: {err}", file=sys.stderr, flush=True)
        return None


_VSEENDURO_EVENT_RE = re.compile(
    r"(?:гонк[аиуе]|прохват|кантри[\s-]?кросс|суперэндуро|эндуро[\s-]?спринт|соревнован|кубок|чемпионат|заезд|тренировк)",
    re.I,
)
_VSEENDURO_NON_EVENT_RE = re.compile(
    r"(?:фильм|обзор[аы]?|видео|ролик|подкаст|интервью|рубрик|рецепт|смотрел\s+обзор|готовят\s+революц|factory\s+edition|вредн)",
    re.I,
)


def parse_vseenduro_feed(posts: list[dict]) -> list[dict]:
    feed: list[dict] = []
    for post in reversed(posts):
        text = (post.get("text") or "").strip()
        if len(text) < 25 or _VSEENDURO_AD_RE.search(text) or _VSEENDURO_NON_EVENT_RE.search(text):
            continue
        if not _VSEENDURO_EVENT_RE.search(text):
            continue
        lines = [ln.strip() for ln in text.splitlines() if ln.strip() and not ln.strip().startswith("http")]
        if not lines:
            continue
        title = _truncate(lines[0], 96)
        body = " ".join(lines[1:]) if len(lines) > 1 else lines[0]
        area = "Новая Москва / МО" if "ерино" in text.lower() or "новая москва" in text.lower() else "Москва и МО"
        feed.append({
            "id": f"tg-vseenduro-{post['postNum']}",
            "source": "vseenduro",
            "sourceLabel": "@vseenduro",
            "publishedAt": post.get("publishedAt") or "",
            "title": title,
            "summary": _truncate(body, 220),
            "url": post["url"],
            "area": area,
            "image": post.get("image") or "",
        })
        if len(feed) >= 12:
            break
    return feed


def fetch_vseenduro_feed() -> list[dict] | None:
    try:
        html_text = _http_get_text("https://t.me/s/vseenduro")
    except Exception as err:
        print(f"Telegram @vseenduro недоступен: {err}", file=sys.stderr, flush=True)
        return None
    posts = parse_telegram_posts(html_text, "vseenduro")
    return parse_vseenduro_feed(posts) if any(post["text"] for post in posts) else None


# ---------- Source 4: official Project 18 training calendar ----------

PROJECT18_CALENDAR = "https://motoproject18.ru/kalendar.html"
# The calendar does not have a separate location field. Only use known
# Russian enduro training programmes, never snowbikes or sightseeing tours.
_PROJECT18_LOCATIONS = {
    "dag-trening-tur": ("", "Республика Дагестан"),
    "gelendzhik-trening-tur": ("Геленджик", "Краснодарский край"),
    "trening-tur-orlyonok": ("", "Краснодарский край"),
    "trening-lesnoj-skit": ("", "Тверская область"),
}


def parse_project18_calendar(raw: str, today: date) -> list[dict] | None:
    parts = re.split(r'<h2 class="title__inner">\s*[А-Яа-яЁё]+\s+(20\d{2})\s*</h2>', raw)
    items = {}
    seen_cards = 0
    for year, month_block in zip(parts[1::2], parts[2::2]):
        for card in month_block.split('<div class="calendar__item"')[1:]:
            seen_cards += 1
            kind = re.search(r'calendar__item-text_type">([^<]+)<', card)
            if not kind:
                return None
            if "тренировка" not in _clean_html(kind[1]).lower():
                continue
            link = re.search(r'href="/?turyi/([a-z0-9-]+)\.html"\s+class="calendar__item-info"', card)
            if not link:
                return None
            slug = link[1]
            if slug not in _PROJECT18_LOCATIONS:
                continue
            title = re.search(r'calendar__item-place">([^<]+)<', card)
            period = re.search(r'calendar__item-time">\s*(\d{2}\.\d{2})\s*[-–—]\s*(\d{2}\.\d{2})\s*<', card)
            if not title or not period:
                return None
            try:
                start = datetime.strptime(f"{period[1]}.{year}", "%d.%m.%Y").date()
                end_year = int(year) + int(start.month == 12 and period[2].endswith(".01"))
                end = datetime.strptime(f"{period[2]}.{end_year}", "%d.%m.%Y").date()
            except ValueError:
                return None
            if not 0 <= (end - start).days <= 31:
                return None
            if not _in_date_window(start.isoformat(), today):
                continue
            city, region = _PROJECT18_LOCATIONS[slug]
            status = "finished" if end < today else "announced"
            price = re.search(r'calendar__item-pay">[\s\S]*?calendar__item-text">([\d\s\u00a0]+)\s*₽', card)
            item_id = f"p18-{slug}-{start.isoformat()}"
            items[item_id] = {
                "id": item_id, "source": "project18", "sourceLabel": "Проект 18",
                "title": _clean_html(title[1]), "discipline": "Тренировка на турэндуро",
                "startDate": start.isoformat(), "endDate": end.isoformat(),
                "city": city, "region": region, "locationText": ", ".join(filter(None, (city, region))),
                "isMskMo": False, "classes": [], "registrationStatus": status,
                "registrationLabel": _REG_LABELS[status], "competitorsCount": None, "maxCompetitors": None,
                "feeText": _format_fee(price[1]) if price else "",
                "summary": "Тренировочный тур на эндуро. Программу, условия и места уточняйте у организатора.",
                "url": f"https://motoproject18.ru/turyi/{slug}.html",
                "extraUrls": [{"label": "Календарь «Проект 18»", "url": PROJECT18_CALENDAR}],
                "poster": "", "coords": None,
            }
    return list(items.values()) if seen_cards else None


def fetch_project18(today: date) -> list[dict] | None:
    return parse_project18_calendar(_http_get_text(PROJECT18_CALENDAR), today)


# ---------- Deduplication & Sorting ----------

def _title_tokens(text: str) -> set[str]:
    clean = re.sub(r"[^a-zа-яё0-9]+", " ", (text or "").lower().replace("ё", "е"))
    return {tok for tok in clean.split() if len(tok) >= 3 and tok not in _STOP_WORDS}


def _norm_city(city: str) -> str:
    return re.sub(r"[^a-zа-яё0-9]", "", (city or "").lower().replace("ё", "е"))


def _is_duplicate_race(a: dict, b: dict) -> bool:
    try:
        da = date.fromisoformat(a["startDate"])
        db = date.fromisoformat(b["startDate"])
    except ValueError:
        return False
    if abs((da - db).days) > 1:
        return False

    ta, tb = _title_tokens(a["title"]), _title_tokens(b["title"])
    shared = ta & tb
    ca, cb = _norm_city(a.get("city") or ""), _norm_city(b.get("city") or "")
    if a.get("source") and a["source"]==b.get("source") and a.get("id") and b.get("id") and a["id"]!=b["id"]:
        return False
    if ca and cb and ca!=cb and ca not in cb and cb not in ca:
        return False
    same_city = bool(ca and cb and (ca == cb or ca in cb or cb in ca))
    if same_city and (shared or (not ta and not tb)):
        return True
    if len(shared) >= 2:
        return True
    if ta and tb and len(shared) >= 1 and len(shared) / min(len(ta), len(tb)) >= 0.6 and (same_city or len(min(ta, tb, key=len)) >= 2):
        return True
    na = re.sub(r"[^a-zа-яё0-9]", "", a["title"].lower())
    nb = re.sub(r"[^a-zа-яё0-9]", "", b["title"].lower())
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
        # Never let a cached "registration open" override a fresh announcement.
        return merged

    if not merged.get("classes") and secondary.get("classes"):
        merged["classes"] = secondary["classes"]
    for field in ("feeText", "summary", "coords", "poster", "city", "region", "locationText", "competitorsCount", "maxCompetitors"):
        if not merged.get(field) and secondary.get(field):
            merged[field] = secondary[field]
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


# ---------- Fallback & Local Media Cache ----------

def load_previous_json(source: str | None) -> dict | None:
    if not source:
        return None
    try:
        if source.startswith(("http://", "https://")):
            return json.loads(_http_get_text(source, timeout=10))
        path = Path(source)
        if path.is_file():
            return json.loads(path.read_text(encoding="utf-8"))
    except Exception as err:
        print(f"Предыдущий снапшот {source} недоступен (продолжаем без него): {err}", file=sys.stderr, flush=True)
    return None


def _preserve_previous_asset(rel_path: str, media_dir: Path, previous_source: str | None) -> str:
    m = re.fullmatch(r"\./assets/live-races/([a-z0-9_-]+-[a-f0-9]{10}\.(?:jpg|png|webp|gif))", rel_path or "")
    if not m:
        return ""
    filename = m.group(1)
    dest = media_dir / filename
    if dest.is_file() and dest.stat().st_size >= MIN_IMAGE_BYTES:
        return rel_path
    if not previous_source:
        return ""
    try:
        if previous_source.startswith(("http://", "https://")):
            data = _http_get(urljoin(previous_source, "live-races/" + filename), timeout=IMAGE_TIMEOUT, max_bytes=MAX_IMAGE_BYTES + 1)
        else:
            local_prev = Path(previous_source).parent / "live-races" / filename
            if not local_prev.is_file():
                return ""
            data = local_prev.read_bytes()
        if _sniff_image_ext(data):
            media_dir.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(data)
            return rel_path
    except Exception as err:
        print(f"Не удалось восстановить кеш постера {filename}: {err}", file=sys.stderr, flush=True)
    return ""


def _cache_media_url(item_id: str, url: str, media_dir: Path, fallback_rel: str, previous_source: str | None) -> str:
    if url.startswith("./assets/live-races/"):
        return _preserve_previous_asset(url, media_dir, previous_source)
    if url:
        try:
            data = _http_get(url, timeout=IMAGE_TIMEOUT, max_bytes=MAX_IMAGE_BYTES + 1)
            ext = _sniff_image_ext(data)
            if ext:
                safe_id = re.sub(r"[^a-z0-9_-]", "", item_id.lower())[:48] or "img"
                digest = hashlib.sha256(data).hexdigest()[:10]
                filename = f"{safe_id}-{digest}.{ext}"
                media_dir.mkdir(parents=True, exist_ok=True)
                (media_dir / filename).write_bytes(data)
                return f"./assets/live-races/{filename}"
        except Exception as err:
            print(f"Постер {item_id} не загружен: {err}", file=sys.stderr, flush=True)
    if fallback_rel:
        return _preserve_previous_asset(fallback_rel, media_dir, previous_source)
    return ""


def _build_locals_feed(vseenduro: list[dict], races: list[dict], checked_at: str) -> list[dict]:
    feed = [dict(x) for x in vseenduro]
    seen_urls = {x["url"] for x in feed if x.get("url")}
    for r in races:
        if not r.get("isMskMo"):
            continue
        if r["source"] not in ("enduro-club", "tg-raceenduro"):
            continue
        if r["url"] in seen_urls:
            continue
        seen_urls.add(r["url"])
        pub = r.get("_publishedAt") or ""
        feed.append({
            "id": f"local-{r['id']}",
            "source": r["source"],
            "sourceLabel": r["sourceLabel"],
            "publishedAt": pub if pub <= checked_at else "",
            "eventDate": r["startDate"],
            "title": f"{r['title']} ({r['startDate']})",
            "summary": r.get("summary") or f"{r.get('locationText') or 'Москва и МО'} · {r.get('registrationLabel')}",
            "url": r["url"],
            "area": r.get("locationText") or r.get("city") or "Москва и МО",
            "image": r.get("poster") or "",
        })
    feed.sort(key=lambda x: x.get("publishedAt") or "", reverse=True)
    return feed[:20]


def export_all(
    races_out: Path | None,
    locals_out: Path | None,
    media_dir: Path,
    previous_races: str | None = None,
    previous_locals: str | None = None,
    build_run_id: str | None = None,
    now_utc: datetime | None = None,
) -> tuple[dict, dict]:
    now_utc = now_utc or datetime.now(timezone.utc)
    now_utc = now_utc.astimezone(timezone.utc)
    today = now_utc.astimezone(timezone(timedelta(hours=3))).date()
    checked_at = now_utc.strftime("%Y-%m-%dT%H:%M:%SZ")
    run_id = build_run_id or os.environ.get("GITHUB_RUN_ID")

    prev_races_data = load_previous_json(previous_races)
    prev_races_items = [x for x in (prev_races_data or {}).get("items", []) if isinstance(x, dict)]
    prev_by_id = {x["id"]: x for x in prev_races_items if x.get("id")}

    prev_locals_data = load_previous_json(previous_locals)
    prev_feed_items = [x for x in (prev_locals_data or {}).get("feed", []) if isinstance(x, dict)]
    prev_feed_by_id = {x["id"]: x for x in prev_feed_items if x.get("id")}

    # Параллельный опрос всех живых источников
    with ThreadPoolExecutor(max_workers=5) as pool:
        jobs = {
            "enduro-club": pool.submit(fetch_enduro_club, today),
            "marshalone": pool.submit(fetch_marshalone, today, now_utc),
            "tg-raceenduro": pool.submit(fetch_tg_raceenduro, today),
            "project18": pool.submit(fetch_project18, today),
            "vseenduro": pool.submit(fetch_vseenduro_feed),
        }
        batches = {}
        for name, job in jobs.items():
            try:
                batches[name] = job.result()
            except Exception as err:
                print(f"{name}: {err}", file=sys.stderr, flush=True)
                batches[name] = None

    vse_items = batches.pop("vseenduro")
    locals_ok = vse_items is not None
    by_source = {
        name: ("failed" if batch is None else "partial" if any(r.get("_detailFailed") for r in batch)
               else "ok" if batch else "empty")
        for name, batch in batches.items()
    }
    all_failed = all(status == "failed" for status in by_source.values())
    complete = all(status in ("ok", "empty") for status in by_source.values())
    raw_races: list[dict] = []
    for batch in batches.values():
        for item in batch or []:
            if item.get("_detailFailed"):
                old = prev_by_id.get(item["id"], {})
                if old.get("startDate") == item["startDate"]:
                    for field in ("classes", "summary", "coords", "endDate", "feeText"):
                        if old.get(field) and (not item.get(field) or field == "endDate"):
                            item[field] = old[field]
                item["stale"] = True
            raw_races.append(item)

    # A missing source, broken detail page or a post rolling out of Telegram's
    # short preview is not an explicit cancellation. Keep dates, NOT promises.
    seen_ids = {row["id"] for row in raw_races}
    for old in prev_races_items:
        if old.get("id") in seen_ids or not old.get("id") or not old.get("title"):
            continue
        if not _in_date_window(str(old.get("startDate") or ""), today):
            continue
        if not complete or (old.get("source") == "tg-raceenduro" and (old.get("endDate") or old["startDate"]) >= today.isoformat()):
            raw_races.append({**old, "stale": True})

    for row in raw_races:
        if row.get("stale"):
            finished = (row.get("endDate") or row["startDate"]) < today.isoformat()
            row["registrationStatus"] = "finished" if finished else "announced"
            row["registrationLabel"] = "Завершена" if finished else "Уточните статус у организатора"
    races_status = "failed" if all_failed else "partial" if not complete else "ok" if raw_races else "empty"

    deduped = deduplicate_races(raw_races)
    sorted_races = sort_races(deduped, today)

    # Кешируем постеры гонок локально
    def _cache_race_poster(race: dict) -> dict:
        item = dict(race)
        old_poster = (prev_by_id.get(item["id"]) or {}).get("poster") or ""
        item["poster"] = _cache_media_url(item["id"], item.get("poster") or "", media_dir, old_poster, previous_races)
        return item

    if sorted_races:
        with ThreadPoolExecutor(max_workers=6) as pool:
            sorted_races = list(pool.map(_cache_race_poster, sorted_races))

    # Локальная лента: @vseenduro (с fallback) + МО-анонсы из уже собранных гонок
    if vse_items is None:
        vse_items = [dict(x) for x in prev_feed_items if x.get("source") == "vseenduro"]
        print(f"Fallback vseenduro: сохранено {len(vse_items)} постов", flush=True)

    def _cache_feed_img(post: dict) -> dict:
        item = dict(post)
        old_img = (prev_feed_by_id.get(item["id"]) or {}).get("image") or ""
        item["image"] = _cache_media_url(item["id"], item.get("image") or "", media_dir, old_img, previous_locals)
        return item

    if vse_items:
        with ThreadPoolExecutor(max_workers=6) as pool:
            vse_items = list(pool.map(_cache_feed_img, vse_items))

    locals_feed = _build_locals_feed(vse_items, sorted_races, checked_at)

    # Чистим внутренние служебные ключи перед записью JSON
    clean_races = [{k: v for k, v in r.items() if not k.startswith("_")} for r in sorted_races]

    races_snapshot = {
        "checkedAt": checked_at,
        "buildRunId": run_id,
        "sources": list(SOURCES),
        "items": clean_races,
    }
    locals_snapshot = {
        "checkedAt": checked_at,
        "buildRunId": run_id,
        "directory": [dict(entry) for entry in LOCALS_DIRECTORY],
        "feed": locals_feed,
    }

    def mark_result(snapshot, previous, status):
        success = status in ("ok", "empty")
        snapshot["attemptedAt"] = checked_at
        last = checked_at if success else (previous or {}).get("lastSuccessAt", (previous or {}).get("checkedAt"))
        snapshot["checkedAt"] = snapshot["lastSuccessAt"] = last
        snapshot["collectionFailed"] = not success
        snapshot["collectionStatus"] = status
        return snapshot

    if all_failed and prev_races_data:
        # Keep the entire old snapshot on total outage, even outside the window.
        races_snapshot["items"] = prev_races_items
    races_snapshot = mark_result(races_snapshot, prev_races_data, races_status)
    locals_snapshot = mark_result(locals_snapshot, prev_locals_data, "ok" if locals_ok else "failed")
    prior = (prev_races_data or {}).get("sourceSuccess") or {}
    races_snapshot["sourceStatus"] = by_source
    races_snapshot["sourceSuccess"] = {
        name: checked_at if status in ("ok", "empty") else prior.get(name)
        for name, status in by_source.items()
    }
    if races_out and (complete or clean_races or prev_races_data):
        races_out.parent.mkdir(parents=True, exist_ok=True)
        races_out.write_text(json.dumps(races_snapshot, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"Экспортировано гонок: {len(races_snapshot['items'])} ({races_status}) -> {races_out}", flush=True)
    if locals_out and (locals_ok or prev_locals_data):
        locals_out.parent.mkdir(parents=True, exist_ok=True)
        locals_out.write_text(json.dumps(locals_snapshot, ensure_ascii=False, indent=2), encoding="utf-8")
        print(
            f"Экспортировано локалок: {len(locals_snapshot['directory'])} в каталоге, {len(locals_feed)} в ленте -> {locals_out}",
            flush=True,
        )
    return races_snapshot, locals_snapshot


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="Экспорт актуальных гонок и локалок ENDURO.PULSE.")
    parser.add_argument("--export-races", type=Path)
    parser.add_argument("--export-locals", type=Path)
    parser.add_argument("--media-dir", type=Path)
    parser.add_argument("--previous-races")
    parser.add_argument("--previous-locals")
    parser.add_argument("--build-run-id")
    args = parser.parse_args(argv)

    if not args.export_races and not args.export_locals:
        parser.error("Укажите хотя бы один из флагов: --export-races или --export-locals")

    base_dir = (args.export_races or args.export_locals).parent
    media_dir = args.media_dir or (base_dir / "live-races")
    export_all(
        races_out=args.export_races,
        locals_out=args.export_locals,
        media_dir=media_dir,
        previous_races=args.previous_races,
        previous_locals=args.previous_locals,
        build_run_id=args.build_run_id,
    )


if __name__ == "__main__":
    main()
