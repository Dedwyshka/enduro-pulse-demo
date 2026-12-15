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
