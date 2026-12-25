"""Очистка HTML/текста, дедупликация и разбиение абзацев, парсинг дат и JSON с префиксом."""

from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from urllib.parse import urlsplit
import html
import json
import re

from .config import _RU_MONTHS
from .filters import (  # noqa: F401
    _EMOJI_RE,
    _PROMO_TEXT_RE,
    _PROMO_URL_RE,
    _RU_ROAD_EXCLUDE_RE,
    _TG_AD_RE,
    _TG_CTA_LINE_RE,
    _TG_FLUFF_RE,
    _TG_OFFROAD_GUARD_RE,
    _TG_OFFTOPIC_RE,
    _is_item_promo_or_ad,
    _is_promo_or_ad,
)

_TAG_RE = re.compile(r"<[^>]+>")
_VC_SHORTCODE_RE = re.compile(
    r"\[/?(?:vc_[a-z0-9_]*|et_pb_[a-z0-9_]*|fusion_[a-z0-9_]*|uncode_[a-z0-9_]*|caption|gallery|embed|video|audio|wp_[a-z0-9_]*)[^\]]*\]",
    re.I,
)
_BLOCK_SHORTCODE_RE = re.compile(
    r"\[/?(?:vc_row|vc_row_inner|vc_column|vc_column_inner|vc_column_text|vc_section|et_pb_text|fusion_text)[^\]]*\]",
    re.I,
)
_HTML_COMMENT_RE = re.compile(r"<!--[\s\S]*?-->")
_STRIP_NON_CONTENT_RE = re.compile(
    r"<(script|style|noscript|svg|iframe|form|figcaption|nav|footer|aside|template|button)\b[^>]*>[\s\S]*?</\1>",
    re.I,
)
_STRIP_JUNK_P_RE = re.compile(
    r'<p\b[^>]*class="[^"]*(?:inline-related|comment-notes|comment-form|cookie|consent|share|newsletter)[^"]*"[^>]*>[\s\S]*?</p>',
    re.I,
)
_BLOCK_BREAK_RE = re.compile(
    r"(?:<br\s*/?>\s*){2,}|</(?:p|li|div|blockquote|tr|h[1-6]|section|article)>|<hr\b[^>]*>",
    re.I,
)
_BLOCK_OPEN_RE = re.compile(r"<(?:p|li|blockquote)\b[^>]*>", re.I)
_SINGLE_BR_RE = re.compile(r"<br\s*/?>", re.I)
_WS_RE = re.compile(r"\s+")
_HWS_RE = re.compile(r"[ \t\r\f\v]+")
_CYRILLIC_RE = re.compile(r"[А-Яа-яЁё]")
_TRAILING_ELLIPSIS_JUNK_RE = re.compile(r"\s*(?:\[\s*(?:\.\.\.|…|&hellip;)\s*\])\s*$")
_READ_MORE_TAIL_RE = re.compile(
    r"(?:\s*(?:read\s+more|continue\s+reading|weiterlesen|читать\s+далее|подробнее\s+на\s+сайте)[\s.:…»→]*)+$",
    re.I,
)
_STUB_TEXT_RE = re.compile(r"свежий\s+материал\s+из\s+ленты", re.I)
_JUNK_PARAGRAPH_RE = re.compile(
    r"we\s+use\s+cookies|cookie\s+policy|privacy\s+policy|accept\s+(?:all\s+)?cookies|"
    r"manage\s+consent|cookie-einstellungen|datenschutzerklärung|файлы?\s+cookie|"
    r"your\s+email\s+address\s+will\s+not\s+be\s+published|required\s+fields\s+are\s+marked|"
    r"deine\s+e-mail-adresse\s+wird\s+nicht\s+veröffentlicht|name,\s*e-mail-adresse\s+und\s+website|"
    r"leave\s+a\s+(?:reply|comment)|subscribe\s+to\s+our|sign\s+up\s+for\s+(?:our|the)\s+newsletter|"
    r"follow\s+us\s+on|share\s+this\s+(?:article|post|story)|"
    r"подписывайтесь\s+на\s+наш|подписаться\s+на|читайте\s+также|поделиться\s+в\s+соцсетях|"
    r"все\s+содержащиеся\s+на\s+[сc]айте\s+сведения|не\s+является\s+публичной\s+офертой|"
    r"all\s+rights\s+reserved|alle\s+rechte\s+vorbehalten|"
    r"the\s+post\s+.{3,160}\s+appeared\s+first\s+on|"
    r"weitere\s+fachgeschäfte\s+für\s+deine\s+ausrüstung|"
    r"^(?:read\s+more|continue\s+reading|click\s+here|weiterlesen|читать\s+далее|подробнее)[\s.:…»→]*$",
    re.I,
)
_SHORT_CREDIT_RE = re.compile(
    r"^(?:photo|photos|image|images|pic|video|credit|source|фото|изображение|видео|источник|bild|bilder|quelle)\s*(?:credit|by|:|—|–|-)\s*",
    re.I,
)
_SENTENCE_SPLIT_RE = re.compile(
    r'(?<!\bг)(?<!\bсм)(?<!\bмлн)(?<!\bтыс)(?<!\bруб)(?<!\bдр)(?<!\bим)(?<!\bул)(?<!\bvs)(?<!\bNo)(?<!\bSt)(?<!\bDr)(?<!\bMr)(?<!\bMs)(?<=[.!?…])\s+(?=[A-ZА-ЯЁ0-9«"„(\[])'
)


def _clean_html_text(raw: str | None) -> str:
    if not raw:
        return ""
    text = _HTML_COMMENT_RE.sub(" ", raw)
    text = _STRIP_NON_CONTENT_RE.sub(" ", text)
    text = html.unescape(_TAG_RE.sub(" ", text))
    text = _VC_SHORTCODE_RE.sub(" ", text)
    text = _TRAILING_ELLIPSIS_JUNK_RE.sub("", text)
    text = _READ_MORE_TAIL_RE.sub("", text)
    text = _WS_RE.sub(" ", text).strip()
    return re.sub(r"\s+([,.;:!?])", r"\1", text)


def _normalize_compare_text(text: str) -> str:
    cleaned = _WS_RE.sub(" ", (text or "").strip()).lower()
    cleaned = re.sub(r"[\s.,;:!?…\"'«»„“”()\[\]–—-]+", " ", cleaned)
    return cleaned.strip()


def _is_junk_paragraph(text: str) -> bool:
    if not text:
        return True
    if _JUNK_PARAGRAPH_RE.search(text):
        return True
    if len(text) < 110 and _SHORT_CREDIT_RE.match(text):
        return True
    if re.fullmatch(r"https?://\S+", text, re.I):
        return True
    if re.fullmatch(r"(?:[#@]\S+\s*)+", text):
        return True
    return False


def _clean_paragraph_text(raw: str | None) -> str:
    if not raw:
        return ""
    text = html.unescape(_TAG_RE.sub(" ", raw))
    text = _VC_SHORTCODE_RE.sub(" ", text)
    text = _TRAILING_ELLIPSIS_JUNK_RE.sub("", text)
    text = _READ_MORE_TAIL_RE.sub("", text)
    text = _WS_RE.sub(" ", text).strip()
    text = re.sub(r"\s+([,.;:!?])", r"\1", text)
    return text.strip()


def _dedupe_paragraphs(
    candidates: list[str],
    *,
    title: str = "",
    min_chars: int = 32,
    max_paragraphs: int = 8,
    max_total_chars: int = 3200,
) -> list[str]:
    result: list[str] = []
    seen: list[str] = []
    title_norm = _normalize_compare_text(title)
    total_chars = 0
    for raw in candidates:
        text = _clean_paragraph_text(raw)
        if not text or len(text) < min_chars or _is_junk_paragraph(text):
            continue
        norm = _normalize_compare_text(text)
        if not norm or (title_norm and norm == title_norm):
            continue
        if any(norm == prev or (len(norm) >= 40 and (norm in prev or prev in norm)) for prev in seen):
            continue
        if result and total_chars + len(text) > max_total_chars and len(result) >= 3:
            break
        seen.append(norm)
        result.append(text)
        total_chars += len(text)
        if len(result) >= max_paragraphs:
            break
    return result


def _extract_paragraphs_from_html(
    markup: str | None,
    *,
    title: str = "",
    max_paragraphs: int = 8,
    min_chars: int = 32,
    allow_short_fallback: bool = False,
) -> list[str]:
    if not markup:
        return []
    cleaned = _HTML_COMMENT_RE.sub(" ", markup)
    cleaned = _STRIP_NON_CONTENT_RE.sub(" ", cleaned)
    cleaned = _STRIP_JUNK_P_RE.sub(" ", cleaned)
    cleaned = _BLOCK_SHORTCODE_RE.sub("\n\n", cleaned)
    cleaned = _VC_SHORTCODE_RE.sub(" ", cleaned)
    cleaned = _BLOCK_BREAK_RE.sub("\n\n", cleaned)
    cleaned = _BLOCK_OPEN_RE.sub("\n\n", cleaned)
    cleaned = _SINGLE_BR_RE.sub(" ", cleaned)

    raw_blocks = [chunk.strip() for chunk in re.split(r"\n\s*\n+", cleaned) if chunk.strip()]
    paragraphs = _dedupe_paragraphs(
        raw_blocks,
        title=title,
        min_chars=min_chars,
        max_paragraphs=max_paragraphs,
    )
    if not paragraphs and allow_short_fallback:
        fallback = _clean_html_text(markup)
        if fallback and not _is_junk_paragraph(fallback):
            paragraphs = [fallback]
    return paragraphs


def _decode_html_bytes(raw_bytes: bytes, content_type: str = "") -> str:
    encoding = "utf-8"
    ct_low = (content_type or "").lower()
    if "windows-1251" in ct_low or "cp1251" in ct_low:
        encoding = "windows-1251"
    text = raw_bytes.decode(encoding, errors="replace")
    if encoding == "utf-8":
        head = text[:2048].lower()
        if "charset=windows-1251" in head or 'charset="windows-1251"' in head:
            text = raw_bytes.decode("windows-1251", errors="replace")
    return text


def _loads_json_with_prefix_strip(raw_bytes: bytes):
    text = raw_bytes.decode("utf-8", errors="replace").lstrip("\ufeff \t\r\n")
    if not text:
        raise ValueError("Пустой JSON-ответ.")
    if text[0] in "[{":
        return json.loads(text)
    stripped = _STRIP_NON_CONTENT_RE.sub("", text).lstrip("\ufeff \t\r\n")
    if stripped and stripped[0] in "[{":
        return json.loads(stripped)
    for marker in ("[", "{"):
        pos = stripped.find(marker) if stripped else -1
        if pos >= 0:
            try:
                return json.loads(stripped[pos:])
            except ValueError:
                pass
    pos = text.find("[")
    if pos >= 0:
        return json.loads(text[pos:])
    raise ValueError("JSON-массив не найден в ответе.")


def _split_sentences(text: str) -> list[str]:
    cleaned = _WS_RE.sub(" ", (text or "").strip())
    if not cleaned:
        return []
    parts = [p.strip() for p in _SENTENCE_SPLIT_RE.split(cleaned) if p.strip()]
    return parts or [cleaned]


def _split_long_paragraph(text: str, max_chars: int = 540, target_chars: int = 340) -> list[str]:
    cleaned = _WS_RE.sub(" ", (text or "").strip())
    if len(cleaned) <= max_chars:
        return [cleaned] if cleaned else []
    sentences = _split_sentences(cleaned)
    if len(sentences) < 2:
        return [cleaned]
    chunks: list[str] = []
    buf: list[str] = []
    buf_len = 0
    for sent in sentences:
        add_len = len(sent) + (1 if buf else 0)
        if buf and buf_len + add_len > target_chars and buf_len >= 160:
            chunks.append(" ".join(buf))
            buf = [sent]
            buf_len = len(sent)
        else:
            buf.append(sent)
            buf_len += add_len
    if buf:
        if chunks and buf_len < 110:
            chunks[-1] = chunks[-1] + " " + " ".join(buf)
        else:
            chunks.append(" ".join(buf))
    return chunks


def _prepare_article_paragraphs(
    paragraphs: list[str],
    *,
    title: str = "",
    max_paragraphs: int = 6,
    max_total_chars: int = 2400,
) -> list[str]:
    expanded: list[str] = []
    for p in paragraphs:
        cleaned = _clean_paragraph_text(p)
        if not cleaned or _is_junk_paragraph(cleaned):
            continue
        expanded.extend(_split_long_paragraph(cleaned))

    deduped = _dedupe_paragraphs(
        expanded,
        title=title,
        min_chars=24,
        max_paragraphs=max_paragraphs + 2,
        max_total_chars=max_total_chars + 400,
    )
    if not deduped:
        return []

    selected: list[str] = []
    total = 0
    for p in deduped:
        if len(p) > 850:
            sentences = _split_sentences(p)
            trimmed: list[str] = []
            tlen = 0
            for sent in sentences:
                if tlen + len(sent) + (1 if trimmed else 0) > 750:
                    break
                trimmed.append(sent)
                tlen += len(sent) + 1
            if trimmed:
                p = " ".join(trimmed)
            else:
                cut = p[:750].rsplit(" ", 1)[0].rstrip(" ,;:-")
                p = (cut or p[:750].rstrip(" ,;:-")) + "…"
        if selected and len(selected) >= 3 and total + len(p) > max_total_chars:
            break
        selected.append(p)
        total += len(p)
        if len(selected) >= max_paragraphs:
            break
    return selected


def _make_concise_lead(text: str, *, target_min: int = 130, target_max: int = 230) -> str:
    cleaned = _WS_RE.sub(" ", (text or "").strip())
    if not cleaned:
        return ""
    if len(cleaned) <= target_max:
        return cleaned
    sentences = _split_sentences(cleaned)
    chosen: list[str] = []
    cur_len = 0
    for sent in sentences:
        add_len = len(sent) + (1 if chosen else 0)
        if chosen and cur_len + add_len > target_max:
            break
        if not chosen and len(sent) > target_max:
            cut = sent[: target_max - 1].rsplit(" ", 1)[0].rstrip(" ,;:-–—")
            return (cut + "…") if cut else (sent[: target_max - 1].rstrip() + "…")
        chosen.append(sent)
        cur_len += add_len
        if cur_len >= target_min:
            break
    return " ".join(chosen) if chosen else cleaned[: target_max - 1].rsplit(" ", 1)[0].rstrip(" ,;:-–—") + "…"


def _parse_pub_date(raw: str | None) -> tuple[str, str]:
    dt = None
    if raw:
        cleaned = raw.strip()
        try:
            dt = parsedate_to_datetime(cleaned)
        except Exception:
            try:
                iso_val = cleaned[:-1] + "+00:00" if cleaned.endswith("Z") else cleaned
                dt = datetime.fromisoformat(iso_val)
            except Exception:
                dt = None
    if dt is None:
        dt = datetime.now(timezone.utc)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    dt_utc = dt.astimezone(timezone.utc)
    published_iso = dt_utc.strftime("%Y-%m-%dT%H:%M:%SZ")
    published_ru = f"{dt_utc.day:02d} {_RU_MONTHS[dt_utc.month]} {dt_utc.year}"
    return published_iso, published_ru


def _feed_slug(feed_name: str, feed_url: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "", feed_name.lower())
    if slug:
        return slug
    host = re.sub(r"[^a-z0-9]+", "", (urlsplit(feed_url).hostname or "rss").lower())
    return host or "rss"
