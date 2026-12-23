"""Локальный HTTP-сервер прототипа ENDURO.PULSE с эндпоинтами /api/live-news и /api/img."""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit
import json
import os
import sys

from .compat import resolve
from .config import ROOT
from .images import fetch_proxied_image
from .news_pipeline import fetch_live_news


class QuietHandler(SimpleHTTPRequestHandler):
    def do_GET(self):
        parsed = urlsplit(self.path)
        route = parsed.path

        if route == "/api/live-news":
            try:
                items = resolve("fetch_live_news", fetch_live_news)()
            except Exception:
                items = []
            payload = json.dumps({"items": items}, ensure_ascii=False).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return

        if route == "/api/img":
            qs = parse_qs(parsed.query)
            target_url = (qs.get("url") or [""])[0]
            result = resolve("fetch_proxied_image", fetch_proxied_image)(target_url)
            if not result:
                self.send_response(404)
                self.send_header("Content-Type", "text/plain; charset=utf-8")
                self.send_header("Content-Length", "9")
                self.end_headers()
                self.wfile.write(b"Not Found")
                return
            ctype, data = result
            self._custom_cache_control = True
            try:
                self.send_response(200)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Cache-Control", "public, max-age=3600")
                self.end_headers()
                self.wfile.write(data)
            finally:
                self._custom_cache_control = False
            return

        super().do_GET()

    def end_headers(self):
        if not getattr(self, "_custom_cache_control", False):
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, format, *args):
        sys.stdout.write(f"[enduro-ui] {self.address_string()} - {format % args}\n")
        sys.stdout.flush()


class SingleBindHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = False


def main():
    port = int(os.environ.get("PORT", "4173"))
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
