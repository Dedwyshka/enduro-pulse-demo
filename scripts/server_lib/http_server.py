"""Локальный HTTP-сервер прототипа ENDURO.PULSE с эндпоинтами /api/live-news и /api/img."""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit
import json
import os
import re
import sys

from .compat import resolve
from .config import ROOT
from .images import fetch_proxied_image
from .news_pipeline import fetch_live_news

_PUBLIC_ROOT_FILES = frozenset({"index.html", "app.js", "data.js", "styles.css", "favicon.ico"})
_CONTROL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f]")


class QuietHandler(SimpleHTTPRequestHandler):
    def _is_local_host_header(self) -> bool:
        host = (self.headers.get("Host") or "").strip().lower()
        if not host:
            return True
        host_only = host.rsplit(":", 1)[0] if not host.startswith("[") else host.split("]", 1)[0].lstrip("[")
        return host_only in ("127.0.0.1", "localhost", "::1")

    def _is_allowed_static_route(self, route: str) -> bool:
        decoded = unquote(route)
        if "\\" in decoded or "\x00" in decoded:
            return False
        parts = [part for part in decoded.split("/") if part]
        if not parts:
            return True
        if any(part in (".", "..") or part.startswith(".") for part in parts):
            return False
        if len(parts) == 1 and parts[0] in _PUBLIC_ROOT_FILES:
            return True
        return parts[0] == "assets"

    def _safe_resolve_static(self, route: str) -> Path | None:
        if not self._is_allowed_static_route(route):
            return None
        root_dir = Path(self.directory).resolve()
        rel = unquote(route).lstrip("/") or "index.html"
        candidate = (root_dir / rel).resolve()
        if not candidate.is_relative_to(root_dir) or not candidate.is_file():
            return None
        return candidate

    def _send_bytes(self, status: int, content_type: str, data: bytes, *, head_only: bool = False, cache_control: str | None = None) -> None:
        self._custom_cache_control = cache_control is not None
        try:
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("X-Content-Type-Options", "nosniff")
            if cache_control is not None:
                self.send_header("Cache-Control", cache_control)
            self.end_headers()
            if not head_only and data:
                self.wfile.write(data)
        finally:
            self._custom_cache_control = False

    def _handle_request(self, *, head_only: bool = False) -> None:
        parsed = urlsplit(self.path)
        route = parsed.path

        if route == "/api/live-news":
            if not self._is_local_host_header():
                self._send_bytes(403, "text/plain; charset=utf-8", b"Forbidden", head_only=head_only)
                return
            try:
                items = resolve("fetch_live_news", fetch_live_news)()
            except Exception:
                items = []
            payload = json.dumps({"items": items}, ensure_ascii=False).encode("utf-8")
            self._send_bytes(200, "application/json; charset=utf-8", payload, head_only=head_only)
            return

        if route == "/api/img":
            if not self._is_local_host_header():
                self._send_bytes(403, "text/plain; charset=utf-8", b"Forbidden", head_only=head_only)
                return
            qs = parse_qs(parsed.query)
            target_url = (qs.get("url") or [""])[0]
            result = resolve("fetch_proxied_image", fetch_proxied_image)(target_url)
            if not result:
                self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found", head_only=head_only)
                return
            ctype, data = result
            self._send_bytes(200, ctype, data, head_only=head_only, cache_control="public, max-age=3600")
            return

        if self._safe_resolve_static(route) is None:
            self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found", head_only=head_only)
            return

        if head_only:
            super().do_HEAD()
        else:
            super().do_GET()

    def do_GET(self):
        self._handle_request(head_only=False)

    def do_HEAD(self):
        self._handle_request(head_only=True)

    def list_directory(self, path):
        self._send_bytes(403, "text/plain; charset=utf-8", b"Forbidden")
        return None

    def end_headers(self):
        if not getattr(self, "_custom_cache_control", False):
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, format, *args):
        safe = _CONTROL_CHARS_RE.sub(" ", format % args)
        sys.stdout.write(f"[enduro-ui] {self.address_string()} - {safe}\n")
        sys.stdout.flush()


class SingleBindHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = False


def main():
    raw_port = (os.environ.get("PORT") or "4173").strip()
    try:
        port = int(raw_port)
    except ValueError as err:
        raise SystemExit(f"Некорректный PORT: {raw_port!r}") from err
    if not 1 <= port <= 65535:
        raise SystemExit(f"PORT вне диапазона 1..65535: {port}")
    root = resolve("ROOT", ROOT)
    handler = partial(resolve("QuietHandler", QuietHandler), directory=str(root))
    server = resolve("SingleBindHTTPServer", SingleBindHTTPServer)(("127.0.0.1", port), handler)
    print(f"ENDURO.PULSE prototype running at http://127.0.0.1:{port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
