"""Извлечение абзацев основного текста статьи с HTML-страниц издателей."""

from html.parser import HTMLParser
import re
import urllib.error
import urllib.request

from .compat import resolve
from .config import (
    BROWSER_UA,
    NEWS_CLIENT_UA,
    _ARTICLE_CACHE_LOCK,
    _ARTICLE_PARAGRAPHS_CACHE,
)
from .images import _normalize_image_url
from .text_utils import (
    _clean_paragraph_text,
    _decode_html_bytes,
    _dedupe_paragraphs,
    _extract_paragraphs_from_html,
    _is_junk_paragraph,
)


class _ArticleBodyExtractor(HTMLParser):
    VOID_TAGS = frozenset({
        "area", "base", "br", "col", "embed", "hr", "img", "input",
        "link", "meta", "param", "source", "track", "wbr",
    })
    SKIP_TAGS = frozenset({
        "script", "style", "noscript", "svg", "iframe", "nav", "footer",
        "aside", "form", "figcaption", "template", "button",
    })
    SKIP_CLASS_ID_RE = re.compile(
        r"(?:^|[\s_-])(?:cookie|consent|gdpr|comments?|respond|sidebar|widget|related|inline-related|"
        r"share|social|newsletter|subscribe|breadcrumb|menu|navbar|popup|modal|banner|author-bio|"
        r"post-nav|pagination|tags-list|entry-meta|article-meta|news-card)(?:$|[\s_-])",
        re.I,
    )
    BODY_CONTAINER_RE = re.compile(
        r"(?:^|\s)(?:news-article-body|entry-content|post-content|article-content|article-body|"
        r"story-body|td-post-content|single-content|post_content|content-body|arttext|news-text|prose)(?:\s|$)",
        re.I,
    )
    LEAD_CLASS_RE = re.compile(
        r"(?:^|\s)(?:news-article-lead|article-lead|article-opening|entry-lead|post-lead)(?:\s|$)",
        re.I,
    )
    ARTP_CLASS_RE = re.compile(r"(?:^|\s)artp(?:\s|$)", re.I)

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self._stack: list[dict] = []
        self._skip_depth = 0
        self._header_depth = 0
        self._main_depth = 0
        self._body_container_id = 0
        self._active_body_ids: list[int] = []
        self._article_id = 0
        self._active_article_ids: list[int] = []

        self._cur_block: dict | None = None
        self._br_run = 0

        self.lead_paragraphs: list[str] = []
        self.artp_paragraphs: list[str] = []
        self.body_containers: dict[int, list[str]] = {}
        self.articles: dict[int, list[str]] = {}
        self.main_paragraphs: list[str] = []
        self.page_paragraphs: list[str] = []

    def _flush_block(self) -> None:
        if self._cur_block is None:
            return
        text = _clean_paragraph_text("".join(self._cur_block["parts"]))
        meta = self._cur_block
        self._cur_block = None
        self._br_run = 0
        if not text or len(text) < 28 or _is_junk_paragraph(text):
            return
        if meta["is_lead"]:
            self.lead_paragraphs.append(text)
            return
        if meta["is_artp"]:
            self.artp_paragraphs.append(text)
        if meta["body_id"]:
            self.body_containers.setdefault(meta["body_id"], []).append(text)
        if meta["article_id"]:
            self.articles.setdefault(meta["article_id"], []).append(text)
        if meta["in_main"]:
            self.main_paragraphs.append(text)
        if not meta["in_header"]:
            self.page_paragraphs.append(text)

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]):
        tag = tag.lower()
        attr_map = {k.lower(): (v or "") for k, v in attrs}
        cls = attr_map.get("class", "")
        el_id = attr_map.get("id", "")
        ident = f"{cls} {el_id}".strip()

        if tag == "br":
            if self._cur_block is not None:
                self._br_run += 1
                if self._br_run >= 2:
                    meta = dict(self._cur_block)
                    self._flush_block()
                    meta["parts"] = []
                    self._cur_block = meta
                else:
                    self._cur_block["parts"].append(" ")
            return

        if tag in self.VOID_TAGS:
            return

        self._br_run = 0
        is_lead = tag == "p" and bool(self.LEAD_CLASS_RE.search(cls))
        is_skip = (
            tag in self.SKIP_TAGS
            or (bool(ident) and bool(self.SKIP_CLASS_ID_RE.search(ident)) and not is_lead)
        )
        is_body_container = not is_skip and tag in ("div", "section", "article") and bool(self.BODY_CONTAINER_RE.search(ident))
        is_article = not is_skip and tag == "article"

        if is_skip:
            self._skip_depth += 1
        if tag == "header":
            self._header_depth += 1
        if tag == "main":
            self._main_depth += 1
        if is_body_container:
            self._body_container_id += 1
            self._active_body_ids.append(self._body_container_id)
        if is_article:
            self._article_id += 1
            self._active_article_ids.append(self._article_id)

        self._stack.append({
            "tag": tag,
            "skip": is_skip,
            "header": tag == "header",
            "main": tag == "main",
            "body_container": is_body_container,
            "article": is_article,
        })

        if self._skip_depth > 0:
            return
        if self._header_depth > 0 and not is_lead:
            return

        if tag in ("p", "li", "blockquote"):
            self._flush_block()
            self._cur_block = {
                "tag": tag,
                "parts": [],
                "is_lead": is_lead,
                "is_artp": tag == "p" and bool(self.ARTP_CLASS_RE.search(cls)),
                "body_id": self._active_body_ids[0] if self._active_body_ids else 0,
                "article_id": self._active_article_ids[0] if self._active_article_ids else 0,
                "in_main": self._main_depth > 0,
                "in_header": self._header_depth > 0,
            }

    def handle_data(self, data: str):
        if self._skip_depth > 0 or self._cur_block is None:
            return
        if data.strip():
            self._br_run = 0
        self._cur_block["parts"].append(data)

    def handle_endtag(self, tag: str):
        tag = tag.lower()
        if tag in self.VOID_TAGS:
            return
        if self._cur_block is not None and tag == self._cur_block["tag"]:
            self._flush_block()
        for idx in range(len(self._stack) - 1, -1, -1):
            if self._stack[idx]["tag"] == tag:
                while len(self._stack) > idx:
                    frame = self._stack.pop()
                    if frame["skip"]:
                        self._skip_depth = max(0, self._skip_depth - 1)
                    if frame["header"]:
                        self._header_depth = max(0, self._header_depth - 1)
                    if frame["main"]:
                        self._main_depth = max(0, self._main_depth - 1)
                    if frame["body_container"] and self._active_body_ids:
                        self._active_body_ids.pop()
                    if frame["article"] and self._active_article_ids:
                        self._active_article_ids.pop()
                break


def _best_bucket(buckets: dict[int, list[str]]) -> list[str]:
    best: list[str] = []
    best_len = 0
    for pars in buckets.values():
        total = sum(len(p) for p in pars)
        if total > best_len:
            best = pars
            best_len = total
    return best


def _extract_article_paragraphs_from_page(
    page_html: str | None,
    *,
    title: str = "",
    max_paragraphs: int = 8,
) -> list[str]:
    if not page_html:
        return []
    parser = _ArticleBodyExtractor()
    try:
        parser.feed(page_html)
        parser._flush_block()
    except Exception:
        return _extract_paragraphs_from_html(page_html, title=title, max_paragraphs=max_paragraphs)

    def _chars(pars: list[str]) -> int:
        return sum(len(p) for p in pars)

    best_body = _best_bucket(parser.body_containers)
    best_article = _best_bucket(parser.articles)

    if _chars(parser.artp_paragraphs) >= 150:
        chosen = parser.artp_paragraphs
    elif _chars(best_body) >= 150:
        chosen = parser.lead_paragraphs + best_body
    elif _chars(best_article) >= 150:
        chosen = parser.lead_paragraphs + best_article
    elif _chars(parser.main_paragraphs) >= 150:
        chosen = parser.lead_paragraphs + parser.main_paragraphs
    else:
        chosen = parser.lead_paragraphs + parser.page_paragraphs

    return _dedupe_paragraphs(chosen, title=title, min_chars=28, max_paragraphs=max_paragraphs)


def _fetch_article_paragraphs(url: str, feed_name: str = "", title: str = "", timeout: float = 5.0) -> list[str]:
    norm_url = _normalize_image_url(url)
    if not norm_url:
        return []
    article_cache = resolve("_ARTICLE_PARAGRAPHS_CACHE", _ARTICLE_PARAGRAPHS_CACHE)
    with _ARTICLE_CACHE_LOCK:
        cached = article_cache.get(norm_url)
        if cached is not None:
            return list(cached)

    ua = NEWS_CLIENT_UA if feed_name in ("Enduro21", "Dirt Bike Magazine") else BROWSER_UA
    req = urllib.request.Request(
        norm_url,
        headers={
            "User-Agent": ua,
            "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            ctype = resp.headers.get("Content-Type") or ""
            mime = ctype.split(";", 1)[0].strip().lower()
            if mime and mime not in ("text/html", "application/xhtml+xml", "text/plain", "application/xml", "text/xml"):
                return []
            raw_bytes = resp.read(524_288)
    except urllib.error.HTTPError as err:
        err.close()
        return []
    except Exception:
        return []

    page_html = _decode_html_bytes(raw_bytes, ctype)
    paragraphs = _extract_article_paragraphs_from_page(page_html, title=title, max_paragraphs=8)
    with _ARTICLE_CACHE_LOCK:
        if len(article_cache) >= 500:
            article_cache.pop(next(iter(article_cache)), None)
        article_cache[norm_url] = list(paragraphs)
    return paragraphs
