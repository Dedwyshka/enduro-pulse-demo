"""Парсеры RSS/Atom, JSON-моста rss2json и WordPress REST API издателей."""

from urllib.parse import quote, urlsplit
import hashlib
import json
import re
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET

from .compat import resolve
from .config import BROWSER_UA, NEWS_CLIENT_UA, PUBLISHER_POSTS
from .images import _expand_image_candidates, _extract_image_candidates, _extract_img_from_html
from .text_utils import (
    _clean_html_text,
    _extract_paragraphs_from_html,
    _feed_slug,
    _is_promo_or_ad,
    _loads_json_with_prefix_strip,
)


def _parse_rss_raw_entries(
    feed_name: str,
    feed_url: str,
    category: str,
    category_label: str,
    topic: str | None = None,
    limit: int = 8,
) -> list[dict]:
    req = urllib.request.Request(
        feed_url,
        headers={"User-Agent": BROWSER_UA},
    )
    with urllib.request.urlopen(req, timeout=4) as resp:
        raw_bytes = resp.read()
    root = ET.fromstring(raw_bytes)

    nodes = root.findall(".//item")
    is_atom = False
    if not nodes:
        nodes = root.findall(".//{http://www.w3.org/2005/Atom}entry")
        is_atom = True

    slug = _feed_slug(feed_name, feed_url)
    raw_entries = []
    for node in nodes[:50 if topic else max(limit * 3, 20)]:
        if is_atom:
            ns = "{http://www.w3.org/2005/Atom}"
            title = _clean_html_text(node.findtext(f"{ns}title"))
            link_el = node.find(f"{ns}link")
            link = link_el.attrib.get("href", feed_url) if link_el is not None else feed_url
            pub_raw = node.findtext(f"{ns}updated") or node.findtext(f"{ns}published")
            content_raw = node.findtext(f"{ns}content") or ""
            summary_raw = node.findtext(f"{ns}summary") or ""
            desc_raw = content_raw or summary_raw
            img_markup = f"{content_raw}\n{summary_raw}"
        else:
            title = _clean_html_text(node.findtext("title"))
            link = (_clean_html_text(node.findtext("link")) or feed_url).strip()
            pub_raw = node.findtext("pubDate")
            content_encoded = node.findtext("{http://purl.org/rss/1.0/modules/content/}encoded") or ""
            description_raw = node.findtext("description") or ""
            content_raw = content_encoded
            summary_raw = description_raw
            desc_raw = content_encoded or description_raw
            img_markup = f"{content_encoded}\n{description_raw}"

        description = _clean_html_text(desc_raw)
        if not title or re.fullmatch(r"\d{1,2}\s+[а-яё]+\s+\d{4}", title, re.IGNORECASE):
            continue
        if _is_promo_or_ad(link, title, description):
            continue
        if topic and not re.search(topic, f"{title} {description}", re.IGNORECASE):
            continue

        paragraphs = _extract_paragraphs_from_html(content_raw, title=title, max_paragraphs=8)
        if not paragraphs:
            paragraphs = _extract_paragraphs_from_html(
                summary_raw,
                title=title,
                max_paragraphs=8,
                allow_short_fallback=True,
            )

        stable_key = link if link != feed_url else title
        article_key = hashlib.sha256(stable_key.encode("utf-8")).hexdigest()[:20]
        raw_entries.append(
            {
                "id": f"live_{slug}_{article_key}",
                "feed_name": feed_name,
                "category": category,
                "category_label": category_label,
                "title_raw": title,
                "link": link,
                "pub_raw": pub_raw,
                "desc_text": description,
                "paragraphs": paragraphs,
                "img_candidates": _extract_image_candidates(node, img_markup, link),
            }
        )
        if len(raw_entries) >= limit:
            break
    return raw_entries


def _parse_rss_bridge(
    feed_name: str,
    feed_url: str,
    category: str,
    category_label: str,
    topic: str | None = None,
) -> list[dict]:
    endpoint = "https://api.rss2json.com/v1/api.json?rss_url=" + quote(feed_url, safe="")
    with urllib.request.urlopen(endpoint, timeout=6) as response:
        payload = json.load(response)
    if payload.get("status") != "ok" or not isinstance(payload.get("items"), list):
        raise ValueError("RSS недоступен через JSON")

    slug = re.sub(r"[^a-z0-9]+", "", feed_name.lower())
    items = []
    for entry in payload["items"][:20 if topic else 12]:
        title = _clean_html_text(entry.get("title"))
        link = entry.get("link") or ""
        content_raw = entry.get("content") or ""
        desc_raw = entry.get("description") or ""
        desc_text = _clean_html_text(content_raw or desc_raw)
        if not title or urlsplit(link).scheme != "https" or not entry.get("pubDate"):
            continue
        if _is_promo_or_ad(link, title, desc_text):
            continue
        if topic and not re.search(topic, f"{title} {desc_text}", re.IGNORECASE):
            continue
        paragraphs = _extract_paragraphs_from_html(content_raw, title=title, max_paragraphs=8)
        if not paragraphs:
            paragraphs = _extract_paragraphs_from_html(
                desc_raw,
                title=title,
                max_paragraphs=8,
                allow_short_fallback=True,
            )
        enclosure = entry.get("enclosure")
        images = [
            entry.get("thumbnail"),
            enclosure.get("link") if isinstance(enclosure, dict) else None,
            _extract_img_from_html(content_raw or desc_raw, link),
        ]
        article_key = hashlib.sha256(link.encode("utf-8")).hexdigest()[:20]
        items.append({
            "id": f"live_{slug}_{article_key}",
            "feed_name": feed_name,
            "category": category,
            "category_label": category_label,
            "title_raw": title,
            "link": link,
            "pub_raw": entry["pubDate"],
            "desc_text": desc_text,
            "paragraphs": paragraphs,
            "img_candidates": _expand_image_candidates(images, link),
        })
        if len(items) >= 8:
            break
    return items


def _fetch_wp_json(endpoint: str, agent: str, timeout: float = 8.0):
    req = urllib.request.Request(endpoint, headers={"User-Agent": agent, "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as response:
            raw_bytes = response.read(2_500_000)
    except urllib.error.HTTPError as err:
        err.close()
        raise
    return _loads_json_with_prefix_strip(raw_bytes)


def _fetch_wp_post_paragraphs_by_url(url: str, feed_name: str, title: str = "", timeout: float = 5.0) -> list[str]:
    base = resolve("PUBLISHER_POSTS", PUBLISHER_POSTS).get(feed_name)
    if not base or not url:
        return []
    path_parts = [part for part in urlsplit(url).path.split("/") if part]
    if not path_parts:
        return []
    slug = path_parts[-1]
    if not slug or len(slug) > 200:
        return []
    parsed_base = urlsplit(base)
    if parsed_base.query and "rest_route=" in parsed_base.query:
        endpoint = f"{base}&slug={quote(slug, safe='')}&_fields=content,excerpt"
    else:
        clean_base = parsed_base._replace(query="", fragment="").geturl()
        endpoint = f"{clean_base}?slug={quote(slug, safe='')}&_fields=content,excerpt"
    agent = NEWS_CLIENT_UA if feed_name == "Dirt Bike Magazine" else BROWSER_UA
    fetch_wp = resolve("_fetch_wp_json", _fetch_wp_json)
    try:
        posts = fetch_wp(endpoint, agent, timeout=timeout)
    except Exception:
        return []
    if not isinstance(posts, list) or not posts or not isinstance(posts[0], dict):
        return []
    post = posts[0]
    content_html = (post.get("content") or {}).get("rendered") or ""
    excerpt_html = (post.get("excerpt") or {}).get("rendered") or ""
    paragraphs = _extract_paragraphs_from_html(content_html, title=title, max_paragraphs=8)
    if not paragraphs:
        paragraphs = _extract_paragraphs_from_html(excerpt_html, title=title, max_paragraphs=8, allow_short_fallback=True)
    return paragraphs


def _parse_publisher_posts(
    feed_name: str,
    feed_url: str,
    category: str,
    category_label: str,
    *_extra,
) -> list[dict]:
    base_endpoint = resolve("PUBLISHER_POSTS", PUBLISHER_POSTS)[feed_name]
    fields_with_content = "date_gmt,link,title,excerpt,content,yoast_head_json.og_image,jetpack_featured_media_url,_embedded,_links"
    fields_excerpt_only = "date_gmt,link,title,excerpt,yoast_head_json.og_image,jetpack_featured_media_url,_embedded,_links"
    sep = "&" if "?" in base_endpoint else "?"
    endpoint = f"{base_endpoint}{sep}per_page=12&_embed=wp:featuredmedia&_fields={fields_with_content}"
    agent = NEWS_CLIENT_UA if feed_name == "Dirt Bike Magazine" else BROWSER_UA
    fetch_wp = resolve("_fetch_wp_json", _fetch_wp_json)
    try:
        posts = fetch_wp(endpoint, agent, timeout=8.0)
    except ValueError:
        fallback_endpoint = f"{base_endpoint}{sep}per_page=12&_embed=wp:featuredmedia&_fields={fields_excerpt_only}"
        posts = fetch_wp(fallback_endpoint, agent, timeout=8.0)
    if not isinstance(posts, list):
        raise ValueError("Некорректный ответ API издателя.")
    slug = re.sub(r"[^a-z0-9]+", "", feed_name.lower())
    items = []
    for post in posts:
        link = post.get("link") or ""
        title = _clean_html_text((post.get("title") or {}).get("rendered"))
        published = post.get("date_gmt")
        excerpt_html = (post.get("excerpt") or {}).get("rendered") or ""
        content_html = (post.get("content") or {}).get("rendered") or ""
        excerpt_text = _clean_html_text(excerpt_html)
        paragraphs = _extract_paragraphs_from_html(content_html, title=title, max_paragraphs=8)
        if not paragraphs:
            paragraphs = _extract_paragraphs_from_html(
                excerpt_html,
                title=title,
                max_paragraphs=8,
                allow_short_fallback=True,
            )
        desc_text = excerpt_text or (" ".join(paragraphs) if paragraphs else "")
        if not title or not published or urlsplit(link).netloc != urlsplit(feed_url).netloc:
            continue
        if _is_promo_or_ad(link, title, f"{desc_text} {' '.join(paragraphs[:2])}"):
            continue
        meta = (post.get("yoast_head_json") or {}).get("og_image") or []
        meta_url = meta[0].get("url") if meta and isinstance(meta[0], dict) else None
        embedded_media = (post.get("_embedded") or {}).get("wp:featuredmedia") or []
        media = embedded_media[0] if embedded_media and isinstance(embedded_media[0], dict) else {}
        cover_variants = []
        if feed_name == "Zona Enduro":
            sizes = (media.get("media_details") or {}).get("sizes") or {}
            cover_variants = [(sizes.get(size) or {}).get("source_url") for size in ("ze-article-840", "large")]
        img_candidates = _expand_image_candidates(
            [*cover_variants, media.get("source_url"), meta_url, post.get("jetpack_featured_media_url")],
            link,
        )
        key = hashlib.sha256(link.encode("utf-8")).hexdigest()[:20]
        items.append({
            "id": f"live_{slug}_{key}",
            "feed_name": feed_name,
            "category": category,
            "category_label": category_label,
            "title_raw": title,
            "link": link,
            "pub_raw": published,
            "desc_text": desc_text,
            "paragraphs": paragraphs,
            "img_candidates": img_candidates,
        })
    if not items:
        raise ValueError("API издателя вернул пустую ленту.")
    return items
