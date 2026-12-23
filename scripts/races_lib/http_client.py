"""HTTP-загрузка, нормализация URL и проверка бинарных изображений."""

from __future__ import annotations

import html
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

from .config import BROWSER_UA, HTTP_TIMEOUT, MAX_IMAGE_BYTES, MIN_IMAGE_BYTES


def _http_get(url: str, timeout: int = HTTP_TIMEOUT, max_bytes: int = 4 * 1024 * 1024) -> bytes:
    req = Request(url, headers={"User-Agent": BROWSER_UA, "Accept-Language": "ru-RU,ru;q=0.9"})
    with urlopen(req, timeout=timeout) as resp:
        return resp.read(max_bytes)


def _http_get_text(url: str, timeout: int = HTTP_TIMEOUT) -> str:
    return _http_get(url, timeout=timeout).decode("utf-8", errors="replace")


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
