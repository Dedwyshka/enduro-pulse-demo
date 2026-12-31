"""Тесты синхронизации live-news.json с очередью премодерации Cloudflare Worker."""

from __future__ import annotations

import io
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import urllib.error

_SCRIPTS_DIR = str(Path(__file__).resolve().parent)
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

from server_lib import news_queue_sync as nqs
import update_feeds as updater


class _FakeResponse:
    def __init__(self, payload: bytes | str, status: int = 200):
        self._data = payload.encode("utf-8") if isinstance(payload, str) else payload
        self.status = status
        self.closed = False

    def read(self, n: int = -1) -> bytes:
        return self._data if n < 0 else self._data[:n]

    def getcode(self) -> int:
        return self.status

    def close(self) -> None:
        self.closed = True

    def __enter__(self) -> _FakeResponse:
        return self

    def __exit__(self, *_exc) -> bool:
        self.close()
        return False


def _make_news(
    item_id: str,
    title: str,
    published_iso: str,
    *,
    category: str = "ru_scene",
    region: str = "РФ",
    image: str = "",
    source_name: str = "Enduro21",
    source_url: str = "",
    summary: list[str] | None = None,
    full_text: list[str] | None = None,
) -> dict:
    return {
        "id": item_id,
        "title": title,
        "category": category,
        "categoryLabel": nqs.CATEGORY_LABELS.get(category, ""),
        "region": region,
        "published": "31 дек 2026",
        "publishedIso": published_iso,
        "image": image,
        "images": [image] if image else [],
        "summary": summary if summary is not None else [f"Лид {item_id}"],
        "fullText": full_text if full_text is not None else [f"Полный текст {item_id}"],
        "sources": [{"name": source_name, "url": source_url or f"https://example.com/{item_id}"}],
    }


class NewsQueueSyncTests(unittest.TestCase):
    def test_noop_without_secret_leaves_feed_untouched(self):
        with TemporaryDirectory() as temp:
            feed_path = Path(temp) / "live-news.json"
            original = {"checkedAt": "2026-12-31T10:00:00Z", "items": [_make_news("n1", "Старая", "2026-12-31T09:00:00Z")]}
            raw = json.dumps(original, ensure_ascii=False)
            feed_path.write_text(raw, encoding="utf-8")

            called = False

            def fail_opener(_req, timeout=None):
                nonlocal called
                called = True
                raise AssertionError("opener must not be called when secret is empty")

            env = {k: v for k, v in os.environ.items() if k != "NEWS_INGEST_SECRET"}
            with patch.dict(os.environ, env, clear=True):
                result = nqs.sync_news_with_queue(feed_path, original["items"], opener=fail_opener)

            self.assertEqual(result, {"enabled": False})
            self.assertFalse(called)
            self.assertEqual(feed_path.read_text(encoding="utf-8"), raw)

    def test_sync_posts_candidates_and_seeds_filters_pending_rejected_and_applies_edits(self):
        with TemporaryDirectory() as temp:
            assets = Path(temp)
            (assets / "live-news").mkdir()
            local_cover = "./assets/live-news/live_approved-0123456789ab.jpg"
            (assets / "live-news" / "live_approved-0123456789ab.jpg").write_bytes(b"img-bytes")
            feed_path = assets / "live-news.json"

            old_keep = _make_news("live_old_keep", "Старая публикация", "2026-12-30T10:00:00+00:00")
            old_unpub = _make_news("live_old_unpub", "Снятая админом", "2026-12-30T09:00:00+00:00")
            new_pending = _make_news("live_new_pending", "Ждёт 3 часа", "2026-12-31T12:00:00+00:00")
            new_rejected = _make_news("live_new_rejected", "Отклонена в ТГ", "2026-12-31T11:30:00+00:00")
            new_approved = _make_news(
                "live_approved",
                "Черновой заголовок",
                "2026-12-31T11:00:00+00:00",
                category="new_bikes",
                region="Мир",
                image=local_cover,
            )

            snapshot = {
                "checkedAt": "2026-12-31T12:05:00+00:00",
                "zonaItems": [_make_news("live_zona_pending", "Зона в ожидании", "2026-12-31T08:00:00+00:00")],
                "items": [new_pending, new_rejected, new_approved, old_keep, old_unpub],
            }
            feed_path.write_text(json.dumps(snapshot, ensure_ascii=False), encoding="utf-8")

            captured: dict = {}
            responses: list[_FakeResponse] = []

            def fake_opener(req, timeout=None):
                captured["url"] = req.full_url
                captured["method"] = req.get_method()
                captured["headers"] = {k.lower(): v for k, v in req.header_items()}
                captured["body"] = json.loads(req.data.decode("utf-8"))
                captured["timeout"] = timeout
                resp = _FakeResponse(json.dumps({
                    "ok": True,
                    "insertedCount": 3,
                    "sentToTelegram": 3,
                    "approved": [
                        {
                            "id": "live_approved",
                            "title": "Отредактированный заголовок из админки",
                            "summary": "Обновлённый лид редактора",
                            "category": "ru_scene",
                            "region": "РФ",
                            "image": "https://cdn.example.com/edited-cover.jpg",
                            "publishedAt": "2026-12-31T11:00:00+00:00",
                        },
                        {
                            "id": "live_auto_worker",
                            "title": "Автоопубликованная через 3 часа",
                            "summary": ["Автопубликация без отклонения"],
                            "category": "tournaments",
                            "region": "Мир",
                            "source": "SuperEnduro",
                            "sourceUrl": "https://superenduro.org/post-1",
                            "image": "./assets/live-news/live_auto_worker-abcdef123456.jpg",
                            "published": "31 дек 2026",
                            "publishedAt": "2026-12-31T12:30:00+00:00",
                        },
                    ],
                    "pendingIds": ["live_new_pending", "live_zona_pending"],
                    "rejectedIds": ["live_new_rejected", "live_old_unpub"],
                }, ensure_ascii=False))
                responses.append(resp)
                return resp

            result = nqs.sync_news_with_queue(
                feed_path,
                [old_keep, old_unpub],
                secret="top-secret-token",
                opener=fake_opener,
            )

            self.assertTrue(result["enabled"])
            self.assertTrue(result["ok"])
            self.assertEqual(captured["url"], nqs.DEFAULT_INGEST_URL)
            self.assertEqual(captured["method"], "POST")
            self.assertEqual(captured["headers"]["authorization"], "Bearer top-secret-token")
            self.assertEqual(captured["headers"]["content-type"], "application/json")
            self.assertEqual(captured["headers"]["user-agent"], "EnduroPulse/1.0")
            self.assertTrue(responses[0].closed)

            self.assertEqual(captured["body"]["seedApprovedIds"], ["live_old_keep", "live_old_unpub"])
            sent_by_id = {row["id"]: row for row in captured["body"]["items"]}
            self.assertIsInstance(sent_by_id["live_approved"]["summary"], str)
            self.assertEqual(sent_by_id["live_approved"]["summary"], "Лид live_approved")
            self.assertEqual(
                sent_by_id["live_approved"]["imageUrl"],
                "https://dedwyshka.github.io/enduro-pulse-demo/assets/live-news/live_approved-0123456789ab.jpg",
            )

            written = json.loads(feed_path.read_text(encoding="utf-8"))
            ids = [row["id"] for row in written["items"]]
            self.assertEqual(ids, ["live_auto_worker", "live_approved", "live_old_keep"])
            self.assertEqual(written["zonaItems"], [])

            edited = written["items"][1]
            self.assertEqual(edited["title"], "Отредактированный заголовок из админки")
            self.assertEqual(edited["summary"], ["Обновлённый лид редактора"])
            self.assertEqual(edited["category"], "ru_scene")
            self.assertEqual(edited["categoryLabel"], "РФ-сцена")
            self.assertEqual(edited["region"], "РФ")
            self.assertEqual(edited["image"], "https://cdn.example.com/edited-cover.jpg")
            self.assertEqual(edited["fullText"], ["Полный текст live_approved"])
            self.assertEqual(edited["sources"][0]["name"], "Enduro21")

            auto_item = written["items"][0]
            self.assertEqual(
                auto_item["image"],
                "https://dedwyshka.github.io/enduro-pulse-demo/assets/live-news/live_auto_worker-abcdef123456.jpg",
            )
            self.assertEqual(auto_item["sources"], [{"name": "SuperEnduro", "url": "https://superenduro.org/post-1"}])

    def test_sync_unwraps_queue_row_payload_and_respects_limit(self):
        with TemporaryDirectory() as temp:
            feed_path = Path(temp) / "live-news.json"
            feed_path.write_text(json.dumps({"items": []}, ensure_ascii=False), encoding="utf-8")

            approved_rows = [
                {
                    "id": f"live_item_{idx:02d}",
                    "status": "approved",
                    "resolvedBy": "auto:3h",
                    "payload": {
                        "id": f"live_item_{idx:02d}",
                        "title": f"Новость #{idx}",
                        "summary": [f"Текст #{idx}"],
                        "category": "tournaments",
                        "region": "Мир",
                        "publishedAt": f"2026-12-31T{idx // 60:02d}:{idx % 60:02d}:00Z",
                    },
                }
                for idx in range(45)
            ]

            def fake_opener(_req):
                return _FakeResponse(json.dumps({
                    "ok": True,
                    "approved": approved_rows,
                    "pendingIds": [],
                    "rejectedIds": [],
                }, ensure_ascii=False))

            result = nqs.sync_news_with_queue(feed_path, [], secret="sec", opener=fake_opener)
            self.assertTrue(result["ok"])
            written = json.loads(feed_path.read_text(encoding="utf-8"))
            self.assertEqual(len(written["items"]), nqs.EXPORT_NEWS_LIMIT)
            self.assertEqual(written["items"][0]["id"], "live_item_44")
            self.assertNotIn("status", written["items"][0])
            self.assertNotIn("resolvedBy", written["items"][0])

    def test_external_image_preferred_for_telegram_preview(self):
        with TemporaryDirectory() as temp:
            feed_path = Path(temp) / "live-news.json"
            item = _make_news(
                "live_ext",
                "Внешнее фото",
                "2026-12-31T10:00:00Z",
                image="./assets/live-news/live_ext-1234567890ab.jpg",
            )
            item["imageUrl"] = "https://cdn.publisher.example/hero.jpg"
            feed_path.write_text(json.dumps({"items": [item]}, ensure_ascii=False), encoding="utf-8")

            captured_items = []

            def fake_opener(req):
                captured_items.extend(json.loads(req.data.decode("utf-8"))["items"])
                return _FakeResponse(json.dumps({"ok": True, "approved": [item], "pendingIds": [], "rejectedIds": []}))

            nqs.sync_news_with_queue(feed_path, [], secret="sec", opener=fake_opener)
            self.assertEqual(captured_items[0]["imageUrl"], "https://cdn.publisher.example/hero.jpg")

    def test_network_and_http_errors_roll_back_to_previous_items(self):
        with TemporaryDirectory() as temp:
            feed_path = Path(temp) / "live-news.json"
            prev_items = [_make_news("live_prev", "Предыдущая новость", "2026-12-30T10:00:00Z")]
            fresh_items = [
                _make_news("live_unmoderated", "Свежая немодерированная", "2026-12-31T12:00:00Z"),
                prev_items[0],
            ]

            for label, failing_opener in (
                ("urlerror", lambda _req: (_ for _ in ()).throw(urllib.error.URLError("offline"))),
                (
                    "httperror",
                    lambda _req: (_ for _ in ()).throw(
                        urllib.error.HTTPError(
                            nqs.DEFAULT_INGEST_URL,
                            503,
                            "Service Unavailable",
                            {},
                            io.BytesIO(b"unavailable"),
                        )
                    ),
                ),
                ("status500", lambda _req: _FakeResponse("err", status=500)),
                ("badjson", lambda _req: _FakeResponse("{broken", status=200)),
            ):
                with self.subTest(case=label):
                    feed_path.write_text(
                        json.dumps({"checkedAt": "2026-12-31T12:00:00Z", "items": fresh_items}, ensure_ascii=False),
                        encoding="utf-8",
                    )
                    stdout = io.StringIO()
                    with patch("sys.stdout", stdout):
                        result = nqs.sync_news_with_queue(
                            feed_path,
                            prev_items,
                            secret="sec",
                            opener=failing_opener,
                        )
                    self.assertTrue(result["enabled"])
                    self.assertFalse(result["ok"])
                    self.assertTrue(result["rolledBack"])
                    self.assertIn("::warning::Очередь новостей недоступна", stdout.getvalue())
                    written = json.loads(feed_path.read_text(encoding="utf-8"))
                    self.assertEqual([row["id"] for row in written["items"]], ["live_prev"])

    def test_update_feeds_calls_queue_sync_with_previous_items(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            cache = root / "cache"
            out = root / "public"
            cache.mkdir()
            out.mkdir()
            prev = _make_news("live_prev", "Старая", "2026-12-30T10:00:00Z")
            fresh_pending = _make_news("live_pending", "На модерации", "2026-12-31T12:00:00Z")
            (cache / "live-news.json").write_text(
                json.dumps({"checkedAt": "2026-12-30T10:00:00Z", "items": [prev]}, ensure_ascii=False),
                encoding="utf-8",
            )

            def write_news(path, *_):
                Path(path).write_text(
                    json.dumps(
                        {"checkedAt": "2026-12-31T12:00:00Z", "items": [fresh_pending, prev]},
                        ensure_ascii=False,
                    ),
                    encoding="utf-8",
                )

            def fake_urlopen(req, timeout=None):
                payload = json.loads(req.data.decode("utf-8"))
                self.assertEqual(payload["seedApprovedIds"], ["live_prev"])
                return _FakeResponse(json.dumps({
                    "ok": True,
                    "approved": [],
                    "pendingIds": ["live_pending"],
                    "rejectedIds": [],
                }, ensure_ascii=False))

            with patch.dict(os.environ, {"NEWS_INGEST_SECRET": "ci-secret"}), \
                 patch.object(nqs.urllib.request, "urlopen", side_effect=fake_urlopen), \
                 patch.object(updater.server, "export_news", side_effect=write_news), \
                 patch.object(updater.races, "export_all", side_effect=OSError()), \
                 patch.object(updater.shop, "refresh", side_effect=OSError()), \
                 patch.object(updater.shop, "fetch", side_effect=OSError()):
                updater.update(out, cache)

            final_news = json.loads((out / "live-news.json").read_text(encoding="utf-8"))
            self.assertEqual([row["id"] for row in final_news["items"]], ["live_prev"])


if __name__ == "__main__":
    unittest.main()
