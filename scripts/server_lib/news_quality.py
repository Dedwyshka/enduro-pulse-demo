"""Контроль качества текста новостей: защита брендов, санитизация перевода и нормализация КАПС."""

import re

from .config import _PROTECTED_TERMS
from .text_utils import _WS_RE

_DEFAULT_PROTECTED_TERMS = (
    "Hare and Hounds",
    "Hare & Hounds",
    "Hare Scramble",
    "Sprint Enduro",
    "Cross-Country",
    "Wild & Woolly",
    "TM Racing",
    "Stark Varg",
    "Dust Moto",
    "Mission 1000",
    "Hard Enduro",
    "SuperEnduro",
    "EnduroGP",
    "GasGas",
    "Husqvarna",
    "Sherco",
    "Fantic",
    "Rieju",
    "Dakar",
    "Beta",
    "KTM",
    "ISDE",
    "FIM",
)

_SOFTWARE_BETA_RE = re.compile(
    r"\b(?:прошивк|приложени|игр[аыу]|софт|ios|android|windows|macos|steam|тестировани[ея]\s+приложени|верси[яи]\s+по)\w*",
    re.I,
)
_MOTO_BETA_PREFIX_RE = re.compile(
    r"\b(покинул[аи]?|покида(?:ет|ют)|уш[её]л|ушла|уходит|уход\s+из|расстал(?:ся|ась|ись)\s+с|"
    r"расста[её]тся\s+с|переш[её]л\s+(?:в|из)|выступа(?:ет|л|ла|ют)\s+(?:за|на)|выступит\s+(?:за|на)|"
    r"подписал[аи]?\s+контракт\s+с|контракт\s+с|заводск\w+\s+команд\w*|команд\w*|пилот\w*|райдер\w*|"
    r"мотоцикл\w*|байк\w*|эндуро|из|с|со|от|для|на|за)\s+Бет(?:ы|е|у|ой|ою|а)(?![А-Яа-яЁё])",
    re.I,
)
_MOTO_BETA_START_RE = re.compile(
    r"(?:^|(?<=[\s«\"(]))Бета(?=\s+(?:Racing|Factory|RR|RX|XTrainer|представил|выпустил|обновил|подписал|покинул|объявил))",
    re.I,
)
_BETA_VERSION_RE = re.compile(r"\bбета[-\s]+верси(?:я|и|ю|ей|е|ями|ях)\b", re.I)
_DAKAR_MISSION_RE = re.compile(
    r"[«\"„]?Дакарск(?:ая|ой|ую|ом)\s+мисси(?:я|и|ю)\s+1000[»\"“]?",
    re.I,
)
_MISSION_1000_RE = re.compile(r"[«\"„]?мисси(?:я|и|ю|ей)\s+1000[»\"“]?", re.I)
_ELECTRIC_PODIUM_RE = re.compile(r"\b(подиум(?:а|у|е|ом)?)\s+по\s+электроэнергетик[еи]\b", re.I)
_ELECTRIC_CLASS_RE = re.compile(
    r"\b(?:класс|категори[яиюей]|зач[её]т|гонк[аиуе])\s+по\s+электроэнергетик[еи]\b",
    re.I,
)
_ELECTRIC_GENERAL_RE = re.compile(r"\bпо\s+электроэнергетик[еи]\b", re.I)
_RANGE_FLIGHT_RE = re.compile(
    r"\b(дальност(?:ь|и|ью))\s+пол[её]та(?=\s+(?:до\s+|более\s+|свыше\s+|около\s+|почти\s+|в\s+|достига\w+\s+)?\d|"
    r"(?=[\s,.;:!?]*(?:мил|км|километр)))",
    re.I,
)
_RANGE_FLIGHT_ANY_RE = re.compile(r"\b(дальност(?:ь|и|ью))\s+пол[её]та\b", re.I)
_FOR_YEAR_CASE_RE = re.compile(r"\b(на)\s+(20\d{2})\s+(году)\b", re.I)
_CLASSIC_CAR_RE = re.compile(r"\b(\d+-сильном\s+классическом)\s+автомобиле\b", re.I)
_DUP_TUESDAY_RE = re.compile(r"\bво\s+вторник\s+во\s+вторник\b", re.I)
_HARE_HOUNDS_INSTR_RE = re.compile(r"\b(\d+-часов)ым\s+зайц(?:ем|ами)\s+и\s+гонч(?:ими|их)\b", re.I)
_HARE_HOUNDS_NOM_RE = re.compile(r"\b(\d+-часов)ой\s+за[яй]ц(?:а|у|ы|ев)?\s+и\s+гонч(?:ие|их|им|ими)\b", re.I)
_HARE_HOUNDS_GEN_RE = re.compile(r"\b(?:заяц|зайцы|зайцем|зайцев|зайца|зайцами)\s+и\s+гонч(?:ие|их|ими|им)\b", re.I)
_HARE_SCRAMBLE_RE = re.compile(r"\bзаяч(?:ья|ьей|ью|ий|ьего|их)\s+(?:схватк[аиуео]?|скрэмбл[ауе]?)\b", re.I)
_ADV_BIKE_RU_RE = re.compile(
    r"\bприключенческ(?:ий|ого|ому|им|ом|ие|их|ими)\s+мотоцикл(?:а|у|ом|е|ы|ов|ам|ами|ах)?\b",
    re.I,
)
_KNOBBY_TIRE_RU_RE = re.compile(r"\bнасколько\s+они\s+должны\s+быть\s+неровными\b", re.I)
_FEATURE_IMAGE_RU_RE = re.compile(r"\bХудожественное\s+изображение\s+предоставлено\b", re.I)

_BRAND_POST_FIXES = (
    (re.compile(r"\b(?:Даст|Пыль)\s+Мото\b", re.I), "Dust Moto"),
    (re.compile(r"\bСтарк\s+Варг\b", re.I), "Stark Varg"),
    (re.compile(r"\bТМ\s+Рейсинг\b", re.I), "TM Racing"),
    (re.compile(r"\bГа[зс]\s*Га[зс]\b", re.I), "GasGas"),
)

_ACRONYM_TOKENS = {
    "fim", "ktm", "mx", "mxgp", "mx2", "sx", "smx", "gp", "isde", "wess", "hewc",
    "adac", "ama", "ngpc", "nhh", "score", "wmx", "gncc", "slr", "hrc", "bmw",
    "cfmoto", "kyb", "wp", "tbi", "tpi", "tft", "abs", "imu", "led", "cnc", "pro",
    "ex", "exc", "rr", "rx", "se", "sef", "xe", "yz", "cr", "crf", "rm", "rmz",
    "kx", "klx", "drz", "tf", "te", "fe", "tx", "fx", "tc", "fc", "ec", "mc", "sm",
    "adv", "ss", "rgp", "fmf", "fxr", "usa", "uk", "eu", "2t", "4t", "e1", "e2", "e3",
    "6days", "рф", "сша", "ссср", "мфр", "мо", "чр", "кр", "чм", "снг", "цфо", "утс",
}

_CANONICAL_WORDS = {
    "dunlop": "Dunlop", "honda": "Honda", "suzuki": "Suzuki", "yamaha": "Yamaha",
    "kawasaki": "Kawasaki", "beta": "Beta", "gasgas": "GasGas", "sherco": "Sherco",
    "husqvarna": "Husqvarna", "triumph": "Triumph", "ducati": "Ducati", "fantic": "Fantic",
    "rieju": "Rieju", "stark": "Stark", "varg": "Varg", "dust": "Dust", "moto": "Moto",
    "endurogp": "EnduroGP", "superenduro": "SuperEnduro", "dakar": "Dakar",
    "mission": "Mission", "polisport": "Polisport", "alpinestars": "Alpinestars",
    "leatt": "Leatt", "mitas": "Mitas", "pirelli": "Pirelli", "michelin": "Michelin",
    "kove": "Kove", "talaria": "Talaria", "tromox": "Tromox", "livewire": "LiveWire",
    "terra": "Terra", "prime": "Prime", "hightail": "Hightail", "brembo": "Brembo",
    "showa": "Showa", "fox": "Fox", "klim": "Klim", "scott": "Scott", "oakley": "Oakley",
    "motul": "Motul", "racing": "Racing", "factory": "Factory", "enfield": "Enfield",
    "royal": "Royal", "bullet": "Bullet", "baja": "Baja", "hardenduro": "Hardenduro",
    "x-trial": "X-Trial", "e-dual": "E-Dual", "sport": "Sport",
    "москва": "Москва", "москвы": "Москвы", "москве": "Москве", "москву": "Москву",
    "санкт-петербург": "Санкт-Петербург", "санкт-петербурга": "Санкт-Петербурга",
    "санкт-петербурге": "Санкт-Петербурге", "россия": "Россия", "россии": "России",
    "россию": "Россию", "подмосковье": "Подмосковье", "подмосковья": "Подмосковья",
    "уэльс": "Уэльс", "уэльсе": "Уэльсе", "дакар": "Дакар", "дакара": "Дакара",
    "дакаре": "Дакаре", "хорватия": "Хорватия", "истрии": "Истрии", "африку": "Африку",
    "шадринске": "Шадринске", "геленджике": "Геленджике", "владикавказе": "Владикавказе",
    "сочи": "Сочи", "ярославлем": "Ярославлем", "памплона": "Памплона",
}

_MODEL_CODE_RE = re.compile(r"^(?=.*[A-Za-z])(?=.*\d)[A-Za-z0-9][A-Za-z0-9-]*$")
_WORD_RE = re.compile(r"[A-Za-zА-Яа-яЁё0-9]+(?:-[A-Za-zА-Яа-яЁё0-9]+)*")


def _active_protected_terms() -> tuple[str, ...]:
    terms = _PROTECTED_TERMS if _PROTECTED_TERMS else _DEFAULT_PROTECTED_TERMS
    return tuple(sorted(set(terms), key=len, reverse=True))


def _protect_moto_terms(text: str, context: str = "") -> tuple[str, list[tuple[str, str]]]:
    if not text:
        return text, []
    skip_beta = bool(_SOFTWARE_BETA_RE.search(f"{context} {text}"))
    placeholders: list[tuple[str, str]] = []
    protected = text
    for term in _active_protected_terms():
        if term.lower() == "beta" and skip_beta:
            continue
        pattern = re.compile(rf"(?<![A-Za-z0-9]){re.escape(term)}(?![A-Za-z0-9])", re.I)
        if not pattern.search(protected):
            continue
        token = f"ZXBRAND{len(placeholders)}XZ"
        protected = pattern.sub(token, protected)
        placeholders.append((token, term))
    return protected, placeholders


def _restore_moto_terms(text: str, placeholders: list[tuple[str, str]]) -> str:
    if not text or not placeholders:
        return text
    restored = text
    for token, term in placeholders:
        restored = re.sub(rf"\b{re.escape(token)}\b", term, restored, flags=re.I)
    return restored


def _replace_range_flight(match: re.Match[str]) -> str:
    word = match.group(1)
    low = word.lower()
    repl = "запасом хода" if low.endswith("ью") else ("запаса хода" if low.endswith("и") else "запас хода")
    if word.isupper():
        return repl.upper()
    return repl[0].upper() + repl[1:] if word[0].isupper() else repl


def _is_preserved_caps_token(word: str) -> bool:
    low = word.lower()
    return low in _ACRONYM_TOKENS or bool(_MODEL_CODE_RE.match(word)) or (word.isascii() and word.isalpha() and len(word) <= 3)


def _restore_token_casing(word: str, sentence_start: bool) -> str:
    low = word.lower()
    if low in _ACRONYM_TOKENS:
        return "СПб" if low == "спб" else low.upper()
    if _MODEL_CODE_RE.match(word):
        return word.upper()
    if low in _CANONICAL_WORDS:
        return _CANONICAL_WORDS[low]
    if "-" in word:
        return "-".join(_restore_token_casing(part, sentence_start and idx == 0) for idx, part in enumerate(word.split("-")))
    return low[0].upper() + low[1:] if (sentence_start and word) else low


def _normalize_caps_title(title: str) -> str:
    cleaned = _WS_RE.sub(" ", (title or "").strip())
    if not cleaned:
        return ""
    letters = [ch for ch in cleaned if ch.isalpha()]
    if len(letters) < 6:
        return cleaned
    upper_ratio = sum(1 for ch in letters if ch.isupper()) / len(letters)

    if upper_ratio >= 0.68 and len(letters) >= 8:
        out: list[str] = []
        pos = 0
        need_upper = True
        for m in _WORD_RE.finditer(cleaned):
            gap = cleaned[pos:m.start()]
            out.append(gap)
            if re.search(r"[.!?…]\s*$", gap) or re.search(r"[«„\"]\s*$", gap):
                need_upper = True
            out.append(_restore_token_casing(m.group(0), need_upper))
            need_upper = False
            pos = m.end()
        out.append(cleaned[pos:])
        return "".join(out)

    tokens = list(_WORD_RE.finditer(cleaned))
    caps_flags = [
        len([c for c in m.group(0) if c.isalpha()]) >= 2
        and all(c.isupper() for c in m.group(0) if c.isalpha())
        and not _is_preserved_caps_token(m.group(0))
        for m in tokens
    ]
    to_lower: set[int] = set()
    i = 0
    while i < len(tokens):
        if not caps_flags[i]:
            i += 1
            continue
        j = i
        while j < len(tokens) and (caps_flags[j] or (tokens[j].group(0).isdigit() and j + 1 < len(tokens) and caps_flags[j + 1])):
            j += 1
        shout = [k for k in range(i, j) if caps_flags[k]]
        if len(shout) >= 2 and any(len(tokens[k].group(0)) >= 4 for k in shout):
            to_lower.update(shout)
        i = j

    if not to_lower:
        return cleaned

    out = []
    pos = 0
    for idx, m in enumerate(tokens):
        gap = cleaned[pos:m.start()]
        out.append(gap)
        if idx in to_lower:
            sent_start = idx == 0 or bool(re.search(r"[.!?…]\s*$", gap)) or bool(re.search(r"[«„\"]\s*$", gap))
            out.append(_restore_token_casing(m.group(0), sent_start))
        else:
            out.append(m.group(0))
        pos = m.end()
    out.append(cleaned[pos:])
    return "".join(out)


def _sanitize_news_ru_text(text: str, *, context: str = "", is_title: bool = False) -> str:
    if not text:
        return ""
    value = _WS_RE.sub(" ", text).strip()
    combined = f"{context} {value}"

    if not _SOFTWARE_BETA_RE.search(combined):
        value = _BETA_VERSION_RE.sub("Beta", value)
        value = _MOTO_BETA_PREFIX_RE.sub(r"\1 Beta", value)
        value = _MOTO_BETA_START_RE.sub("Beta", value)

    value = _DAKAR_MISSION_RE.sub("Dakar Mission 1000", value)
    value = _MISSION_1000_RE.sub("Mission 1000", value)
    value = _ELECTRIC_PODIUM_RE.sub(r"\1 в электроклассе", value)
    value = _ELECTRIC_CLASS_RE.sub("электрокласс", value)
    if re.search(r"подиум|триал|trial|эндуро|enduro|мото|байк|гонк|чемпионат|гелаберт|боу", combined, re.I):
        value = _ELECTRIC_GENERAL_RE.sub("в электроклассе", value)

    if re.search(r"мил|км|километр|электро|мотоцикл|байк|dual|эндуро|аккумулятор|батаре|terra|stark|dust", combined, re.I):
        value = _RANGE_FLIGHT_ANY_RE.sub(_replace_range_flight, value)
    else:
        value = _RANGE_FLIGHT_RE.sub(_replace_range_flight, value)

    value = _FOR_YEAR_CASE_RE.sub(
        lambda m: f"{m.group(1)} {m.group(2)} {'ГОД' if m.group(3).isupper() else 'год'}",
        value,
    )
    if re.search(r"royal\s+enfield|bullet|baja|мотоцикл|эндуро|байк", combined, re.I):
        value = _CLASSIC_CAR_RE.sub(r"\1 мотоцикле", value)
    value = _HARE_HOUNDS_INSTR_RE.sub(r"\1ой эндуро-гонкой Hare & Hounds", value)
    value = _HARE_HOUNDS_NOM_RE.sub(r"\1ая эндуро-гонка Hare & Hounds", value)
    value = _HARE_HOUNDS_GEN_RE.sub("Hare & Hounds", value)
    value = _HARE_SCRAMBLE_RE.sub("Hare Scramble", value)
    value = _ADV_BIKE_RU_RE.sub("турэндуро", value)
    if re.search(r"шин|покрыш|резин|протектор|колес|tire|tyre", combined, re.I):
        value = _KNOBBY_TIRE_RU_RE.sub("насколько зубастым должен быть протектор", value)
    value = _FEATURE_IMAGE_RU_RE.sub("Фото предоставлено", value)
    value = _DUP_TUESDAY_RE.sub("во вторник", value)

    for pattern, repl in _BRAND_POST_FIXES:
        value = pattern.sub(repl, value)

    if is_title:
        value = _normalize_caps_title(value)

    return _WS_RE.sub(" ", value).strip()
