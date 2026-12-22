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
