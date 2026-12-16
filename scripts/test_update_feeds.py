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
