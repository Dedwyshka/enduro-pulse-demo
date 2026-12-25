"""Нормализация и апгрейд URL обложек, извлечение кандидатов и прокси-кэш изображений."""

from urllib.parse import quote, urljoin, urlsplit
import base64
import html
import ipaddress
import re
import socket
import time
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET

from .compat import resolve
from .config import (
    BROWSER_UA,
    IMG_CACHE_MAX_ITEMS,
    IMG_CACHE_TTL_SEC,
    MAX_IMAGE_BYTES,
    _IMG_CACHE,
    _IMG_LOCK,
    _SKIP_IMG_SUBSTRINGS,
)
from .image_codec import (  # noqa: F401
    _get_image_dimensions,
    _is_acceptable_image,
    _sniff_image_mime,
    _zona_title_card,
)

_IMG_TAG_RE = re.compile(r"<img\b[^>]*>", re.I)
_ATTR_RE = re.compile(r'([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|\'([^\']*)\')')
_META_TAG_RE = re.compile(r"<meta\b[^>]*>", re.I)
_WP_RESIZE_SUFFIX_RE = re.compile(r"-\d{2,4}x\d{2,4}(?=\.(?:jpe?g|png|webp|gif)$)", re.I)
_ENDURO21_GLIDE_PATH_RE = re.compile(r"^/(?:en/)?img/asset/([A-Za-z0-9_-]+)/", re.I)
_ORIG_URLOPEN = urllib.request.urlopen


def _is_public_ip_literal(host: str) -> bool | None:
    """Return True/False if host is an IP literal (incl. integer/octal), or None for domain names."""
    clean = host.strip("[]")
    try:
        ip = ipaddress.ip_address(clean)
    except ValueError:
        if re.fullmatch(r"(?:0x[0-9a-f]+|0[0-7]*|[1-9][0-9]*)", clean, re.I):
            return False
        if re.fullmatch(r"[0-9a-fx.]+", clean, re.I) and any(
            part.startswith("0") and len(part) > 1 or part.lower().startswith("0x")
            for part in clean.split(".")
        ):
            return False
        return None
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return ip.is_global


def _host_resolves_public(host: str) -> bool:
    literal = _is_public_ip_literal(host)
    if literal is not None:
        return literal
    try:
        infos = socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)
    except OSError:
        return False
    if not infos:
        return False
    for _, _, _, _, sockaddr in infos:
        addr = sockaddr[0].split("%", 1)[0]
        if _is_public_ip_literal(addr) is not True:
            return False
    return True


class _SafeRedirectHandler(urllib.request.HTTPRedirectHandler):
    max_redirections = 3

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        resolved = _normalize_image_url(urljoin(req.full_url, newurl))
        if not resolved:
            raise urllib.error.URLError("blocked redirect target")
        target_host = (urlsplit(resolved).hostname or "").rstrip(".").lower()
        if not target_host or not _host_resolves_public(target_host):
            raise urllib.error.URLError("blocked non-public redirect target")
        return super().redirect_request(req, fp, code, msg, headers, resolved)


_SAFE_IMAGE_OPENER = urllib.request.build_opener(_SafeRedirectHandler())


def _normalize_image_url(candidate: str | None, base_url: str = "") -> str | None:
    if not candidate:
        return None
    url = html.unescape(candidate).strip()
    if not url:
        return None
    if url.startswith("//"):
        url = "https:" + url
    elif base_url and not url.startswith(("http://", "https://")):
        url = urljoin(base_url, url)

    try:
        parsed = urlsplit(url)
        port = parsed.port
    except ValueError:
        return None
    if parsed.scheme not in ("http", "https") or not parsed.netloc or parsed.username or parsed.password:
        return None
    if port not in (None, 80, 443):
        return None
    host = (parsed.hostname or "").rstrip(".").lower()
    if not host or host in ("localhost", "localhost.localdomain") or host.endswith((".localhost", ".local", ".internal")):
        return None
    if _is_public_ip_literal(host) is False:
        return None
    if any(ord(ch) > 127 or ch.isspace() for ch in parsed.path):
        url = parsed._replace(path=quote(parsed.path, safe="/:@!$&'()*+,;=-._~%")).geturl()
    low = url.lower()
    if any(bad in low for bad in _SKIP_IMG_SUBSTRINGS):
        return None
    return url


def _is_valid_img_size_attrs(attrs: dict[str, str]) -> bool:
    for dim in ("width", "height"):
        val = (attrs.get(dim) or "").strip().lower().rstrip("px")
        if val.isdigit() and int(val) <= 32:
            return False
    return True


def _extract_img_from_html(markup: str, base_url: str) -> str | None:
    for match in _IMG_TAG_RE.finditer(markup or ""):
        attrs = {
            k.lower(): (v1 or v2)
            for k, v1, v2 in _ATTR_RE.findall(match.group(0))
        }
        if not _is_valid_img_size_attrs(attrs):
            continue
        for key in ("src", "data-src", "data-lazy-src", "data-original"):
            norm = _normalize_image_url(attrs.get(key), base_url)
            if norm:
                return norm
    return None


def _fetch_og_image(article_url: str) -> str | None:
    norm_article = _normalize_image_url(article_url)
    if not norm_article:
        return None
    req = urllib.request.Request(
        norm_article,
        headers={
            "User-Agent": BROWSER_UA,
            "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=3) as resp:
            head_html = resp.read(163840).decode("utf-8", errors="ignore")
    except Exception:
        return None

    fallback_twitter = None
    for match in _META_TAG_RE.finditer(head_html):
        attrs = {
            k.lower(): (v1 or v2)
            for k, v1, v2 in _ATTR_RE.findall(match.group(0))
        }
        prop = (attrs.get("property") or attrs.get("name") or "").lower().strip()
        content = attrs.get("content")
        if prop in ("og:image", "og:image:secure_url"):
            norm = _normalize_image_url(content, norm_article)
            if norm:
                return norm
        elif prop in ("twitter:image", "twitter:image:src") and not fallback_twitter:
            fallback_twitter = _normalize_image_url(content, norm_article)
    return fallback_twitter


def _upgrade_wp_image_url(url: str) -> str | None:
    parsed = urlsplit(url)
    if not _WP_RESIZE_SUFFIX_RE.search(parsed.path):
        return None
    upgraded_path = _WP_RESIZE_SUFFIX_RE.sub("", parsed.path)
    return _normalize_image_url(parsed._replace(path=upgraded_path).geturl())


def _upgrade_enduro21_image_url(url: str) -> str | None:
    parsed = urlsplit(url)
    host = (parsed.hostname or "").lower()
    if not (host == "enduro21.com" or host.endswith(".enduro21.com")):
        return None
    match = _ENDURO21_GLIDE_PATH_RE.match(parsed.path)
    if not match:
        return None
    token = match.group(1)
    padded = token + "=" * (-len(token) % 4)
    try:
        decoded = base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8")
    except (ValueError, UnicodeDecodeError):
        return None
    rel_path = decoded.lstrip("/")
    if rel_path.startswith("s3_public/"):
        rel_path = rel_path[len("s3_public/"):]
    if not rel_path or ".." in rel_path.split("/"):
        return None
    if not re.search(r"\.(?:jpe?g|png|webp|gif)$", rel_path, re.I):
        return None
    return _normalize_image_url("https://d2bwdw1gayom4d.cloudfront.net/" + rel_path)


def _expand_image_candidates(raw_urls: list[str | None], base_url: str = "") -> list[str]:
    candidates: list[str] = []
    seen: set[str] = set()
    prefer_zona_sizes = urlsplit(base_url).hostname in ("zonaenduro.ro", "www.zonaenduro.ro")
    originals: list[str] = []

    def _add(url: str | None) -> None:
        if url and url not in seen:
            seen.add(url)
            candidates.append(url)

    for raw_url in raw_urls:
        norm = _normalize_image_url(raw_url, base_url)
        if not norm:
            continue
        _add(_upgrade_enduro21_image_url(norm))
        original = _upgrade_wp_image_url(norm)
        if prefer_zona_sizes:
            if original:
                originals.append(original)
        else:
            _add(original)
        _add(norm)
    for original in originals:
        _add(original)
    return candidates


def _extract_image_candidates(item: ET.Element, description_raw: str, link: str) -> list[str]:
    raw_urls: list[str | None] = []

    for elem in item.iter():
        tag = elem.tag.lower()
        if tag.endswith("}content") or tag == "content" or tag.endswith("}thumbnail") or tag == "thumbnail":
            medium = (elem.attrib.get("medium") or "").lower()
            mime = (elem.attrib.get("type") or "").lower()
            if (not medium or medium == "image") and (not mime or mime.startswith("image/")):
                raw_urls.append(elem.attrib.get("url"))

    for elem in item.iter():
        tag = elem.tag.lower()
        if tag.endswith("}enclosure") or tag == "enclosure":
            mime = (elem.attrib.get("type") or "").lower()
            if not mime or mime.startswith("image/"):
                raw_urls.append(elem.attrib.get("url"))

    raw_urls.append(_extract_img_from_html(description_raw, link))
    return _expand_image_candidates(raw_urls, link)


def fetch_proxied_image(raw_url: str) -> tuple[str, bytes] | None:
    norm = _normalize_image_url(raw_url)
    if not norm:
        return None

    img_cache = resolve("_IMG_CACHE", _IMG_CACHE)
    now = time.monotonic()
    with _IMG_LOCK:
        cached = img_cache.get(norm)
        if cached and (now - cached[0]) < IMG_CACHE_TTL_SEC:
            return cached[1], cached[2]

    req = urllib.request.Request(
        norm,
        headers={
            "User-Agent": BROWSER_UA,
            "Accept": "image/webp,image/jpeg,image/png,image/*,*/*;q=0.8",
        },
    )
    use_safe_opener = urllib.request.urlopen is _ORIG_URLOPEN
    if use_safe_opener:
        host = (urlsplit(norm).hostname or "").rstrip(".").lower()
        if not host or not _host_resolves_public(host):
            return None
    try:
        opener = _SAFE_IMAGE_OPENER.open if use_safe_opener else urllib.request.urlopen
        with opener(req, timeout=4) as resp:
            final_url = resp.geturl() if hasattr(resp, "geturl") else norm
            if final_url and not _normalize_image_url(final_url):
                return None
            ctype = (resp.headers.get("Content-Type") or "").split(";", 1)[0].strip().lower()
            data = resp.read(MAX_IMAGE_BYTES + 1)
    except urllib.error.HTTPError as err:
        err.close()
        return None
    except Exception:
        return None

    if not _is_acceptable_image(data):
        return None
    sniffed = _sniff_image_mime(data)
    if not sniffed or ctype == "image/svg+xml":
        return None
    ctype = sniffed

    with _IMG_LOCK:
        if len(img_cache) >= IMG_CACHE_MAX_ITEMS:
            oldest_key = min(img_cache, key=lambda k: img_cache[k][0])
            img_cache.pop(oldest_key, None)
        img_cache[norm] = (time.monotonic(), ctype, data)
    return ctype, data


def _resolve_verified_image_url(candidates: list[str], article_link: str) -> str | None:
    fetch_img = resolve("fetch_proxied_image", fetch_proxied_image)
    fetch_og = resolve("_fetch_og_image", _fetch_og_image)
    expanded = _expand_image_candidates(candidates, article_link)
    for url in expanded:
        if fetch_img(url) is not None:
            return url
    og_url = fetch_og(article_link)
    if og_url:
        for url in _expand_image_candidates([og_url], article_link):
            if url not in expanded and fetch_img(url) is not None:
                return url
    return None
