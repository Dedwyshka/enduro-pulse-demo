"""Источник 3 и локальная лента: публичные страницы Telegram /s/ (@raceenduro и @vseenduro)."""

from __future__ import annotations

from datetime import date, datetime, timezone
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


_VSEENDURO_AD_RE = re.compile(
    r"рекламн\w*\s+(?:информац|интеграц|пост|блок|слот)|под\s+вашу\s+реклам|размещен\w*\s+реклам|"
    r"по\s+вопросам\s+реклам|свободное\s+место[^.\n]{0,45}реклам|\berid\b|\bпромокод\b|\bпродам\b",
    re.I,
)
_TG_HEADER_RE = re.compile(
    rf"(?<![\d.])(?P<d1>\d{{1,2}})(?:(?:\s+(?P<first_mon>{_MONTH_PATTERN})(?:\s+(?P<first_year>20\d{{2}}))?)?\s*[-–—]\s*(?P<d2>\d{{1,2}}))?\s+(?P<mon>{_MONTH_PATTERN})\s+(?P<year>20\d{{2}})\s*[–—\-:]\s*(?P<title>[^\n]+)",
    re.I,
)
_TG_SKIP_RE = re.compile(
    r"планируем выходные|завершаем сезон правильно|эндуро[\s\-]?тур\b|новогодний\s+эндуро\s+тур\b|"
    r"геленджик\s+жд[её]т|продам\b|календарь\s+зимнего\s+чемпионата|все\s+включено|вс[её]\s+включено",
    re.I,
)
_VSEENDURO_EVENT_RE = re.compile(
    r"(?:гонк[аиуе]|прохват|кантри[\s-]?кросс|суперэндуро|эндуро[\s-]?спринт|соревнован|кубок|чемпионат|заезд|тренировк)",
    re.I,
)
_VSEENDURO_NON_EVENT_RE = re.compile(
    r"(?:фильм|обзор[аы]?|видео|ролик|подкаст|интервью|рубрик|рецепт|смотрел\s+обзор|готовят\s+революц|factory\s+edition|вредн)",
    re.I,
)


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
                dt = datetime.fromisoformat(dt_m.group(1).replace("Z", "+00:00"))
                if dt.tzinfo is None:
                    dt = dt.replace(tzinfo=timezone.utc)
                published_at = dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            except ValueError:
                published_at = ""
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
            first_month = _RU_MONTHS.get((m.group("first_mon") or "").lower(), month)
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
        elif re.search(r"регистрац\w*.{0,32}(?:закрыт|завершен|завершён|прекращен)", text, re.I):
            reg_status = "closed"
        elif re.search(r"регистрац\w*.{0,32}(?:не открыт|откроется|начнётся|начнется|скоро|открывается|открытие)", text, re.I):
            reg_status = "announced"
        elif re.search(r"регистрация\s+открыта|ид[её]т регистрация", text, re.I):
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


def fetch_tg_raceenduro(today: date, http_get_text: Callable[[str], str] = _http_get_text) -> list[dict] | None:
    # Анонс, опубликованный за несколько недель, может уйти с первой страницы.
    # Идём только по собственному курсору публичного канала, не глубже двух страниц.
    base = "https://t.me/s/raceenduro"
    try:
        html_text = http_get_text(base)
        posts = parse_telegram_posts(html_text, "raceenduro")
        if not any(post["text"] for post in posts):
            return None
        cursor = re.search(r'data-before="(\d+)"', html_text)
        if cursor:
            try:
                more = parse_telegram_posts(http_get_text(f"{base}?before={cursor[1]}"), "raceenduro")
            except Exception as page_err:
                print(f"Telegram @raceenduro page2: {page_err}", file=sys.stderr, flush=True)
                more = []
            if any(post["text"] and int(post["postNum"]) < int(cursor[1]) for post in more):
                seen = {post["postNum"] for post in posts}
                posts.extend(post for post in more if post["postNum"] not in seen)
        return parse_raceenduro_posts(posts, today)
    except Exception as err:
        print(f"Telegram @raceenduro недоступен: {err}", file=sys.stderr, flush=True)
        return None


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


def fetch_vseenduro_feed(http_get_text: Callable[[str], str] = _http_get_text) -> list[dict] | None:
    try:
        html_text = http_get_text("https://t.me/s/vseenduro")
    except Exception as err:
        print(f"Telegram @vseenduro недоступен: {err}", file=sys.stderr, flush=True)
        return None
    posts = parse_telegram_posts(html_text, "vseenduro")
    return parse_vseenduro_feed(posts) if any(post["text"] for post in posts) else None
