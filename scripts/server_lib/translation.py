"""Перевод новостей на русский и доменная нормализация мототерминов."""

from urllib.parse import quote
import hashlib
import html
import json
import re
import sys
import urllib.request

from .compat import resolve
from .config import (
    BROWSER_UA,
    _BICYCLE_CONTEXT,
    _BIKE_TRANSLATIONS,
    _BIKE_WORD,
    _MOTO_TERMS,
    _MOTORCYCLE_CONTEXT,
    _RUSSIAN_BICYCLE_WORD,
    _TRANSLATE_CACHE,
    _TRANSLATE_ERRORS,
    _TRANSLATE_LOCK,
)
from .news_quality import (
    _protect_moto_terms,
    _restore_moto_terms,
    _sanitize_news_ru_text,
)
from .text_utils import (
    _CYRILLIC_RE,
    _WS_RE,
    _clean_paragraph_text,
    _dedupe_paragraphs,
    _is_junk_paragraph,
    _make_concise_lead,
    _normalize_compare_text,
    _split_long_paragraph,
    _split_sentences,
)


def _normalize_translate_input(text: str) -> str:
    raw = (text or "").replace("\r\n", "\n").replace("\r", "\n").strip()
    if not raw:
        return ""
    if "\n\n" not in raw:
        return _WS_RE.sub(" ", raw).strip()
    blocks = [_WS_RE.sub(" ", block).strip() for block in re.split(r"\n\s*\n+", raw)]
    return "\n\n".join(block for block in blocks if block)


def _normalize_translate_output(text: str, preserve_paragraphs: bool) -> str:
    raw = (text or "").replace("\r\n", "\n").replace("\r", "\n").strip()
    if not raw:
        return ""
    if not preserve_paragraphs:
        return _WS_RE.sub(" ", raw).strip()
    blocks = [_WS_RE.sub(" ", block).strip() for block in re.split(r"\n\s*\n+", raw)]
    return "\n\n".join(block for block in blocks if block)


_TRANSLATE_CACHE_MAX = 2000
_TRANSLATE_ERRORS_MAX = 100
_MAX_TRANSLATE_RESP_BYTES = 512_000


def _is_already_russian(text: str, source_language: str | None) -> bool:
    if not _CYRILLIC_RE.search(text):
        return False
    if source_language is None:
        return True
    cyr_count = len(_CYRILLIC_RE.findall(text))
    return cyr_count >= max(6, len(text) // 5)


def _split_for_translate(text: str, max_chars: int) -> list[str]:
    if len(text) <= max_chars:
        return [text]
    chunks: list[str] = []
    buf: list[str] = []
    cur_len = 0
    for sent in _split_sentences(text):
        if len(sent) > max_chars:
            if buf:
                chunks.append(" ".join(buf))
                buf, cur_len = [], 0
            rest = sent
            while len(rest) > max_chars:
                cut = rest[:max_chars].rsplit(" ", 1)[0].strip()
                if not cut:
                    cut = rest[:max_chars]
                chunks.append(cut)
                rest = rest[len(cut):].strip()
            if rest:
                chunks.append(rest)
            continue
        add = len(sent) + (1 if buf else 0)
        if buf and cur_len + add > max_chars:
            chunks.append(" ".join(buf))
            buf, cur_len = [sent], len(sent)
        else:
            buf.append(sent)
            cur_len += add
    if buf:
        chunks.append(" ".join(buf))
    return chunks or [text[:max_chars]]


def _translate_single_chunk(chunk: str, source_language: str | None, preserve_paragraphs: bool) -> str | None:
    url = (
        "https://translate.googleapis.com/translate_a/single"
        "?client=gtx&sl=auto&tl=ru&dt=t&q="
        + quote(chunk[:1400], safe="")
    )
    req = urllib.request.Request(url, headers={"User-Agent": BROWSER_UA})
    try:
        with urllib.request.urlopen(req, timeout=4) as resp:
            raw = resp.read(_MAX_TRANSLATE_RESP_BYTES)
        payload = json.loads(raw.decode("utf-8", errors="replace"))
        parts = []
        if isinstance(payload, list) and payload and isinstance(payload[0], list):
            for seg in payload[0]:
                if isinstance(seg, list) and seg and isinstance(seg[0], str):
                    parts.append(seg[0])
        translated = _normalize_translate_output("".join(parts), preserve_paragraphs)
        if translated:
            return translated
    except Exception as error:
        description = str(error)
        with _TRANSLATE_LOCK:
            if description not in _TRANSLATE_ERRORS and len(_TRANSLATE_ERRORS) < _TRANSLATE_ERRORS_MAX:
                _TRANSLATE_ERRORS.add(description)
                print(f"Перевод недоступен: {description}", file=sys.stderr, flush=True)
    if source_language:
        short = chunk.encode("utf-8")[:475].decode("utf-8", errors="ignore")
        endpoint = "https://api.mymemory.translated.net/get?langpair=" + quote(source_language + "|ru", safe="")
        endpoint += "&q=" + quote(short, safe="")
        try:
            request = urllib.request.Request(endpoint, headers={"User-Agent": BROWSER_UA})
            with urllib.request.urlopen(request, timeout=5) as response:
                raw = response.read(_MAX_TRANSLATE_RESP_BYTES)
            payload = json.loads(raw.decode("utf-8", errors="replace"))
            translated = html.unescape((payload.get("responseData") or {}).get("translatedText") or "").strip()
            if str(payload.get("responseStatus")) == "200" and _CYRILLIC_RE.search(translated):
                return _normalize_translate_output(translated, preserve_paragraphs)
        except (OSError, ValueError):
            pass
    return None


def translate_to_ru(text: str, source_language: str | None = None) -> str:
    cleaned = _normalize_translate_input(text)
    if not cleaned:
        return ""
    preserve_paragraphs = "\n\n" in cleaned
    if _is_already_russian(cleaned, source_language):
        return cleaned

    translate_cache = resolve("_TRANSLATE_CACHE", _TRANSLATE_CACHE)
    key = hashlib.sha256(f"{source_language}:{cleaned}".encode("utf-8")).hexdigest()
    with _TRANSLATE_LOCK:
        cached = translate_cache.get(key)
        if cached is not None:
            return cached

    if preserve_paragraphs or len(cleaned) <= 1350:
        translated = _translate_single_chunk(cleaned, source_language, preserve_paragraphs)
    else:
        pieces = []
        for chunk in _split_for_translate(cleaned, 1200):
            part = _translate_single_chunk(chunk, source_language, False)
            if part is None:
                pieces = []
                break
            pieces.append(part)
        translated = " ".join(pieces).strip() if pieces else None

    if translated:
        with _TRANSLATE_LOCK:
            if len(translate_cache) >= _TRANSLATE_CACHE_MAX:
                translate_cache.pop(next(iter(translate_cache)), None)
            translate_cache[key] = translated
        return translated
    return cleaned


def _is_motorcycle_news(context: str) -> bool:
    moto_re = resolve("_MOTORCYCLE_CONTEXT", _MOTORCYCLE_CONTEXT)
    bike_re = resolve("_BICYCLE_CONTEXT", _BICYCLE_CONTEXT)
    return bool(moto_re.search(context) and not bike_re.search(context))


def _match_news_word_case(word: str, replacement: str) -> str:
    if not word or not replacement:
        return replacement
    if word.isupper():
        return replacement.upper()
    if word[0].isupper():
        return replacement[0].upper() + replacement[1:]
    return replacement


def _prepare_moto_translation(text: str, context: str, language: str | None = None) -> str:
    if not _is_motorcycle_news(f"{context} {text}"):
        return text
    for pattern, replacement in resolve("_MOTO_TERMS", _MOTO_TERMS):
        text = pattern.sub(replacement, text)
    nouns = resolve("_BIKE_TRANSLATIONS", _BIKE_TRANSLATIONS).get(language, _BIKE_TRANSLATIONS["en"])
    bike_word = resolve("_BIKE_WORD", _BIKE_WORD)
    return bike_word.sub(
        lambda match: _match_news_word_case(match[0], nouns[bool(match[1])]),
        text,
    )


def _repair_moto_russian_translation(original: str, translated: str, context: str) -> str:
    result = translated
    bike_word = resolve("_BIKE_WORD", _BIKE_WORD)
    if bike_word.search(original) and _is_motorcycle_news(f"{context} {original}"):
        def replace_word(match: re.Match[str]) -> str:
            replacement = "мотоциклет" + match[1].lower() if match[1] else "мотоцикл" + (match[2] or "").lower()
            return _match_news_word_case(match[0], replacement)

        ru_bike_re = resolve("_RUSSIAN_BICYCLE_WORD", _RUSSIAN_BICYCLE_WORD)
        result = ru_bike_re.sub(replace_word, result)
    return _sanitize_news_ru_text(result, context=f"{context} {original}")


def _translate_moto_news(text: str, context: str, language: str | None = None) -> str:
    prepare_fn = resolve("_prepare_moto_translation", _prepare_moto_translation)
    translate_fn = resolve("translate_to_ru", translate_to_ru)
    repair_fn = resolve("_repair_moto_russian_translation", _repair_moto_russian_translation)
    prepared = prepare_fn(text, context, language)
    protected, placeholders = _protect_moto_terms(prepared, context)
    translated = translate_fn(protected, language)
    restored = _restore_moto_terms(translated, placeholders)
    return repair_fn(text, restored, context)


def _translate_paragraphs_to_ru(
    paragraphs: list[str],
    context: str,
    source_language: str | None = None,
) -> list[str]:
    if not paragraphs:
        return []
    originals = [p for p in paragraphs if p and p.strip()]
    if not originals:
        return []
    prepare_fn = resolve("_prepare_moto_translation", _prepare_moto_translation)
    translate_fn = resolve("translate_to_ru", translate_to_ru)
    repair_fn = resolve("_repair_moto_russian_translation", _repair_moto_russian_translation)
    prepared = [prepare_fn(p, context, source_language) for p in originals]

    results: list[str | None] = [None] * len(prepared)
    pending_indices: list[int] = []
    for idx, p in enumerate(prepared):
        if _CYRILLIC_RE.search(p) and (source_language is None or len(_CYRILLIC_RE.findall(p)) >= max(6, len(p) // 5)):
            results[idx] = _WS_RE.sub(" ", p).strip()
        else:
            pending_indices.append(idx)

    batches: list[list[int]] = []
    cur_batch: list[int] = []
    cur_len = 0
    for idx in pending_indices:
        plen = len(prepared[idx])
        if cur_batch and cur_len + 2 + plen > 1150:
            batches.append(cur_batch)
            cur_batch = [idx]
            cur_len = plen
        else:
            cur_batch.append(idx)
            cur_len += (2 if cur_batch[:-1] else 0) + plen
    if cur_batch:
        batches.append(cur_batch)

    for batch in batches:
        if len(batch) == 1:
            idx = batch[0]
            protected, placeholders = _protect_moto_terms(prepared[idx], context)
            translated = _restore_moto_terms(translate_fn(protected, source_language), placeholders)
            results[idx] = repair_fn(originals[idx], translated, context)
            continue
        joined = "\n\n".join(prepared[idx] for idx in batch)
        protected_joined, placeholders_joined = _protect_moto_terms(joined, context)
        translated = _restore_moto_terms(translate_fn(protected_joined, source_language), placeholders_joined)
        split_parts = [part.strip() for part in re.split(r"\n\s*\n+", translated) if part.strip()]
        if len(split_parts) == len(batch):
            for idx, part in zip(batch, split_parts):
                results[idx] = repair_fn(originals[idx], part, context)
        else:
            for idx in batch:
                protected, placeholders = _protect_moto_terms(prepared[idx], context)
                part = _restore_moto_terms(translate_fn(protected, source_language), placeholders)
                results[idx] = repair_fn(originals[idx], part, context)

    out: list[str] = []
    for part in results:
        cleaned = _WS_RE.sub(" ", (part or "").strip())
        if cleaned and _CYRILLIC_RE.search(cleaned):
            out.append(cleaned)
    return out


def _build_summary_and_full_text(
    ru_paragraphs: list[str],
    title_ru: str,
    feed_name: str,
) -> tuple[list[str], list[str]]:
    cleaned_pars = _dedupe_paragraphs(
        ru_paragraphs,
        title=title_ru,
        min_chars=24,
        max_paragraphs=6,
        max_total_chars=2600,
    )
    if not cleaned_pars:
        for p in ru_paragraphs:
            c = _clean_paragraph_text(p)
            if c and _CYRILLIC_RE.search(c) and not _is_junk_paragraph(c):
                cleaned_pars = [c]
                break

    if not cleaned_pars:
        stub = f"Свежий материал из ленты {feed_name}: {title_ru}."
        return [stub], [stub]

    if len(cleaned_pars) == 1 and len(cleaned_pars[0]) >= 340:
        split_pars = _split_long_paragraph(cleaned_pars[0], max_chars=340, target_chars=240)
        if len(split_pars) >= 2:
            cleaned_pars = split_pars[:6]

    full_text = cleaned_pars[:6]
    first = full_text[0]
    lead = _make_concise_lead(first, target_min=135, target_max=230)
    if len(full_text) == 1 and _normalize_compare_text(lead) == _normalize_compare_text(first):
        sentences = _split_sentences(first)
        if len(sentences) >= 2 and len(sentences[0]) >= 45:
            lead = sentences[0]
    summary = [lead] if lead else [first]
    return summary, full_text
