import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
import update_feeds as updater


class PublishTest(unittest.TestCase):
    def test_outage_preserves_independent_backup(self):
        with TemporaryDirectory() as temp:
            root=Path(temp)
            cache=root/"cache"
            cache.mkdir()
            out=root/"public"
            out.mkdir()
            news={"checkedAt":"2026-12-01T10:00:00Z","items":[{"id":"previous"}]}
            (cache/"live-news.json").write_text(json.dumps(news))
            (cache/"shop-catalog.js").write_text('window.ENDURO_SHOP_CATALOG = {"products":[]};')
            with patch.object(updater.server,"export_news",side_effect=SystemExit("offline")),patch.object(updater.races,"export_all",side_effect=OSError()),patch.object(updater.shop,"refresh",side_effect=OSError()),patch.object(updater.shop,"fetch",side_effect=OSError()):
                updater.update(out,cache)
            self.assertEqual(json.loads((out/"live-news.json").read_text()),news)
            self.assertTrue((out/"shop-catalog.js").exists())

    def test_seller_feed_config_outage_keeps_last_shop_snapshot_without_new_timestamps(self):
        with TemporaryDirectory() as temp:
            root=Path(temp)
            cache=root/"cache"
            cache.mkdir()
            out=root/"public"
            out.mkdir()
            old_product={"id":"merchant-test-model","sellerFeed":"merchant","variants":[
                {"label":"42","offers":[{"store":"Тест","url":"https://shop.example/42",
                  "price":1000,"priceCheckedAt":"2026-12-01T10:00:00Z"}]}]}
            old={"products":[old_product],"sellerFeeds":{"merchant":{"lastSuccessAt":"2026-12-01T10:00:00Z"}}}
            (cache/"shop-catalog.js").write_text(updater.shop.PREFIX+json.dumps(old)+";")
            with patch.dict(updater.os.environ,{"ENDURO_SHOP_FEEDS_CONFIG":"scripts/test-seller-config.json"}), \
                 patch.object(updater.server,"export_news",side_effect=SystemExit("offline")), \
                 patch.object(updater.races,"export_all",side_effect=OSError()), \
                 patch.object(updater.shop,"refresh",return_value=None), \
                 patch.object(updater.shop,"refresh_seller_feeds",side_effect=ValueError("broken config"),create=True):
                updater.update(out,cache)
            current=updater.shop.read_catalog((out/"shop-catalog.js").read_text())
            self.assertEqual(next(p for p in current["products"] if p["id"]==old_product["id"]),old_product)
            self.assertEqual(current["sellerFeeds"],old["sellerFeeds"])

    def test_communities_merge_into_directory_when_calendar_is_not_updated(self):
        with TemporaryDirectory() as temp:
            path=Path(temp)
            source={"checkedAt":"2026-12-17T10:00:00Z","directory":[
                {"id":"existing","url":"https://t.me/HardEnduro/"}],"feed":[{"id":"keep"}]}
            (path/"locals-data.json").write_text(json.dumps(source))
            additions=[
                {"id":"dupe","name":"Дубликат","url":"https://t.me/s/hardenduro","platform":"telegram",
                "kind":"channel","verifiedAt":"2026-12-17","sourceUrl":"https://t.me/s/hardenduro"},
                {"id":"next","name":"Новый канал","url":"https://t.me/Next","platform":"telegram",
                "kind":"channel","verifiedAt":"2026-12-17","sourceUrl":"https://t.me/s/Next"}
            ]
            self.assertEqual(updater.merge_community_directory(path,additions),1)
            self.assertEqual(updater.merge_community_directory(path,additions),0)
            merged=json.loads((path/"locals-data.json").read_text())
            self.assertEqual([x["id"] for x in merged["directory"]],["existing","next"])
            self.assertEqual(merged["feed"],source["feed"])
            self.assertEqual(merged["checkedAt"],source["checkedAt"])

    def test_rental_update_respects_last_attempt_and_preserves_backup_on_error(self):
        from datetime import datetime, timezone
        with TemporaryDirectory() as temp:
            path=Path(temp)
            before={"schemaVersion":1,"attemptedAt":"2026-12-17T10:00:00+00:00","items":[{"id":"r4"}]}
            feed=path/updater.RENTALS_FILE
            feed.write_text(json.dumps(before))
            with patch.object(updater.rentals,"export",side_effect=OSError()) as exporter:
                now=datetime(2026,12,17,11,tzinfo=timezone.utc)
                self.assertEqual(updater.update_rentals(path,now),before)
                exporter.assert_not_called()
                with self.assertRaises(OSError):
                    updater.update_rentals(path,datetime(2026,12,17,14,tzinfo=timezone.utc))
                self.assertEqual(json.loads(feed.read_text()),before)
            result={**before,"attemptedAt":"2026-12-17T14:00:00+00:00","collectionFailed":True}
            with patch.object(updater.rentals,"export",return_value=result):
                returned=updater.update_rentals(path,datetime(2026,12,17,14,tzinfo=timezone.utc))
            self.assertEqual(returned,result)
            self.assertEqual(json.loads(feed.read_text()),result)
            with patch.object(updater.rentals,"export") as exporter:
                updater.update_rentals(path,datetime(2026,12,17,14,30,tzinfo=timezone.utc))
                exporter.assert_not_called()

    def test_archive_survives_multiple_releases_then_expires(self):
        with TemporaryDirectory() as temp:
            root=Path(temp)
            cache=root/"cache"
            name="live_news_a-0123456789ab.jpg"
            (cache/"live-news").mkdir(parents=True)
            (cache/"live-news"/name).write_bytes(b"old")
            (cache/"live-news.json").write_text(json.dumps({"items":[{"image":"./assets/live-news/"+name}]}))
            for i in range(1,6):
                out=root/str(i)
                updater.copy_snapshots(cache,out)
                (out/"live-news.json").write_text('{"items":[]}')
                nxt=root/("cache"+str(i))
                updater.copy_snapshots(out,nxt)
                updater.retain_covers(cache,out,nxt)
                self.assertEqual((out/"live-news"/name).exists(),i<=4)
                self.assertEqual((nxt/"live-news"/name).exists(),i<=4)
                cache=nxt

    def test_release_requires_snapshots_and_local_media(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            with self.assertRaises(FileNotFoundError):
                updater.validate_release(root)
            stamp = "2026-12-01T10:00:00Z"
            for name in updater.FILES[:3]:
                (root / name).write_text(json.dumps(dict(checkedAt=stamp, items=[], directory=[], feed=[])))
            (root / "shop-catalog.js").write_text('window.ENDURO_SHOP_CATALOG = {"products":[{"id":"p"}]};')
            with self.assertRaises(ValueError):
                updater.validate_release(root)
            (root / "live-news.json").write_text(json.dumps(dict(checkedAt=stamp, items=[dict(id="n",image="./assets/live-news/a.jpg")])))
            with self.assertRaises(ValueError):
                updater.validate_release(root)
            (root / "live-news").mkdir()
            (root / "live-news/a.jpg").write_bytes(b"fixture")
            updater.validate_release(root)


class SnapshotIntegrity(unittest.TestCase):
    def test_ep09_invalid_and_partial(self):
        for rows in [[],[{},{}],[{"id":"a"},{"id":"a"}]]:
            with self.assertRaises(ValueError):
                updater.read_rental_snapshot(json.dumps({"schemaVersion":1,"items":rows}))
        with TemporaryDirectory() as temp:
            path=Path(temp)
            before={"schemaVersion":1,"items":[{"id":"a"},{"id":"b","checkedAt":"old"}]}
            feed=path/updater.RENTALS_FILE
            feed.write_text(json.dumps(before))
            with patch.object(updater.rentals,"export",return_value={"schemaVersion":1,"items":[{"id":"a"}]}):
                result=updater.update_rentals(path)
            self.assertTrue(result["partial"])
            self.assertEqual(result["items"][-1],{"id":"b","checkedAt":"old","status":"stale"})

    def test_ep09_corrupt_json_empty_output_timeout_and_recovery(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            cache = root / "cache"
            out = root / "public"
            cache.mkdir()
            out.mkdir()
            good_news = {"checkedAt": "2026-12-01T10:00:00Z", "items": [{"id": "n1", "title": "Good"}]}
            good_races = {"checkedAt": "2026-12-01T10:00:00Z", "items": [{"id": "r1", "startDate": "2026-12-10"}]}
            (cache / "live-news.json").write_text(json.dumps(good_news), encoding="utf-8")
            (cache / "live-races.json").write_text("{broken json", encoding="utf-8")
            (out / "live-races.json").write_text(json.dumps(good_races), encoding="utf-8")

            # copy_snapshots skips corrupt file without breaking valid ones
            updater.copy_snapshots(cache, out)
            self.assertEqual(json.loads((out / "live-news.json").read_text(encoding="utf-8")), good_news)
            self.assertEqual(json.loads((out / "live-races.json").read_text(encoding="utf-8")), good_races)

            # Corrupt/empty output written by a failing job is rolled back to previous bytes
            def write_empty_news(path, *_):
                Path(path).write_text('{"checkedAt":"2026-12-02T10:00:00Z","items":[]}', encoding="utf-8")

            def timeout_races(*_):
                raise TimeoutError("source timeout")

            with patch.object(updater.server, "export_news", side_effect=write_empty_news), \
                 patch.object(updater.races, "export_all", side_effect=timeout_races), \
                 patch.object(updater.shop, "refresh", side_effect=TimeoutError("shop timeout")), \
                 patch.object(updater.shop, "fetch", side_effect=TimeoutError("site timeout")):
                updater.update(out, cache)
            self.assertEqual(json.loads((out / "live-news.json").read_text(encoding="utf-8")), good_news)
            self.assertEqual(json.loads((out / "live-races.json").read_text(encoding="utf-8")), good_races)

            # Recovery on next run updates only the recovered source and preserves others
            recovered_news = {"checkedAt": "2026-12-02T12:00:00Z", "items": [{"id": "n2", "title": "Fresh"}]}

            def write_fresh_news(path, *_):
                Path(path).write_text(json.dumps(recovered_news), encoding="utf-8")

            with patch.object(updater.server, "export_news", side_effect=write_fresh_news), \
                 patch.object(updater.races, "export_all", side_effect=TimeoutError("still down")), \
                 patch.object(updater.shop, "refresh", return_value=None), \
                 patch.object(updater.shop, "fetch", side_effect=OSError()):
                updater.update(out, cache)
            self.assertEqual(json.loads((out / "live-news.json").read_text(encoding="utf-8")), recovered_news)
            self.assertEqual(json.loads((out / "live-races.json").read_text(encoding="utf-8")), good_races)

    def test_retain_covers_handles_corrupt_index_and_cli_help(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            prev = root / "prev"
            out = root / "out"
            backup = root / "backup"
            (prev / "live-news").mkdir(parents=True)
            out.mkdir()
            (prev / "cover-archive.json").write_text('["broken"]', encoding="utf-8")
            (prev / "live-news.json").write_text('{"items":[]}', encoding="utf-8")
            (out / "live-news.json").write_text('{"items":[]}', encoding="utf-8")
            updater.retain_covers(prev, out, backup)
            self.assertEqual(json.loads((backup / "cover-archive.json").read_text(encoding="utf-8")), {})
        with self.assertRaises(SystemExit) as cm:
            updater.main(["--help"])
        self.assertEqual(cm.exception.code, 0)

    def test_backend_module_regressions(self):
        from datetime import date
        self.assertTrue((updater.server.ROOT / "index.html").is_file())
        self.assertTrue((updater.server.ASSETS / "news-glossary.json").is_file())
        self.assertIsNone(updater.server._normalize_image_url("https://user:pass@example.com/a.jpg"))
        self.assertIsNone(updater.server._normalize_image_url("http://169.254.169.254/latest/meta-data/"))
        rows = updater.races.parse_marshalone_races(
            [{
                "rUid": "bad-ts",
                "name": "Зимний этап эндуро",
                "date": "2026-12-25",
                "sportType": {"code": updater.races.MARSHALONE_MOTO_CODE},
                "startRegistration": "not-a-number",
                "endRegistration": "broken",
                "city": {"name": "Москва"},
            }],
            date(2026, 12, 20),
            0,
        )
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["registrationStatus"], "announced")
