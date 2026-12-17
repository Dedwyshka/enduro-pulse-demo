import copy
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import shop_feed
import shop_monitor


NOW = datetime(2026, 12, 17, 8, tzinfo=timezone.utc)
STORE = {
    "id": "test-seller", "store": "Демо", "location": "feed.json", "allowedHosts": ["shop.example"], "minOffers": 1,
}
SEED = {"products": [{"id": "shop-baseline", "name": "Проверенный товар", "variants": []}]}


def row(sku="BOOT-42", label="42 · чёрный", size="42", **changes):
    return {
        "productId": "BOOT1", "sku": sku, "name": "Демо мотоботы", "brand": "Демо",
        "category": "equip", "subcategory": "boots", "label": label, "size": size, "color": "чёрный",
        "url": f"https://shop.example/shop/boots?sku={sku}", "price": 14900, "inStock": True,
        **changes,
    }


def snapshot(stamp, *offers):
    return {"version": 1, "generatedAt": stamp.isoformat(), "offers": list(offers)}


class SellerFeedTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.config = self.root / "sources.json"
        self.config.write_text(json.dumps({"sources": [STORE]}), encoding="utf-8")
        self.feed = self.root / "feed.json"

    def run_feed(self, payload, old=None, now=NOW):
        self.feed.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        output = copy.deepcopy(SEED)
        shop_monitor.refresh_seller_feeds(output, old if old is not None else SEED, now, self.config)
        return output

    def offered(self, result, sku="BOOT-42"):
        return next(v["offers"][0] for p in result["products"] if p.get("sellerFeed")
                    for v in p["variants"] if v["id"] == sku)

    def test_discovers_exact_variants_and_adds_rich_details(self):
        result = self.run_feed(snapshot(
            NOW - timedelta(minutes=3),
            row(description="Боты для эндуро.", gtin="4006381333931", mpn="ABC-42-B",
                specifications=[{"label": "Материал", "value": "Полиуретан"}]),
            row("BOOT-43", "43 · чёрный", "43", inStock=False, price=15600)))
        self.assertEqual(len(result["products"]), 2)
        p = result["products"][1]
        self.assertEqual(p["variants"][0]["gtin"], "4006381333931")
        self.assertEqual(p["variants"][0]["mpn"], "ABC-42-B")
        self.assertEqual(p["details"]["specifications"], [{"label": "Материал", "value": "Полиуретан"}])
        self.assertEqual(self.offered(result)["price"], 14900)
        self.assertFalse(self.offered(result, "BOOT-43")["inStock"])
        self.assertEqual(result["sellerFeeds"]["test-seller"]["offers"], 2)

    def test_partial_observations_do_not_refresh_other_field(self):
        old = self.run_feed(snapshot(NOW, row()))
        later = NOW + timedelta(hours=10)
        result = self.run_feed(snapshot(later, row(price=None, inStock=False)), old, later)
        o = self.offered(result)
        self.assertEqual((o["price"], o["priceCheckedAt"]), (14900, NOW.isoformat()))
        self.assertEqual((o["inStock"], o["stockCheckedAt"]), (False, later.isoformat()))
        next_time = later + timedelta(hours=1)
        result = self.run_feed(snapshot(next_time, row(price=8000, inStock=None)), result, next_time)
        o = self.offered(result)
        self.assertEqual((o["price"], o["oldPrice"], o["priceCheckedAt"]), (8000, 14900, next_time.isoformat()))
        self.assertEqual((o["inStock"], o["stockCheckedAt"]), (False, later.isoformat()))

    def test_invalid_or_empty_snapshot_preserves_catalog_and_timestamps(self):
        old = self.run_feed(snapshot(NOW, row()))
        later = NOW + timedelta(hours=1)
        for payload in [
            snapshot(later),
            snapshot(later, row(), row()),
            snapshot(later, row(price=-1)),
            snapshot(later, row(price=True)),
            snapshot(later, row(currency="USD")),
            snapshot(later, row(inStock="yes")),
            snapshot(later, row(gtin="4006381333932")),
            snapshot(later, row(url="https://elsewhere.example/x")),
            snapshot(later, row(), row("ALIAS", label="42 · ЧЁРНЫЙ")),
            snapshot(later + timedelta(minutes=1), row()),
        ]:
            with self.subTest(payload=payload):
                result = self.run_feed(payload, old, later)
                self.assertEqual(result["products"], old["products"])
                info = result["sellerFeeds"]["test-seller"]
                self.assertEqual(info["status"], "error")
                self.assertEqual(info["snapshotAt"], NOW.isoformat())
                self.assertEqual(info["lastAttemptedAt"], later.isoformat())
                self.assertEqual(info["lastSuccessAt"], NOW.isoformat())

    def test_transport_failure_preserves_catalog(self):
        old = self.run_feed(snapshot(NOW, row()))
        with patch.object(shop_feed, "read_source", side_effect=OSError("test network failure")):
            result = self.run_feed({}, old, NOW + timedelta(hours=1))
        self.assertEqual(result["products"], old["products"])

    def test_duplicate_snapshot_does_not_count_omissions_twice(self):
        pair = row("BOOT-43", "43 · чёрный")
        old = self.run_feed(snapshot(NOW, row(), pair))
        later = NOW + timedelta(hours=2)
        new_snapshot = snapshot(later, row())
        result = self.run_feed(new_snapshot, old, later)
        missing = self.offered(result, "BOOT-43")
        self.assertIsNone(missing["inStock"])
        self.assertTrue(missing["lastKnownStock"])
        self.assertEqual(missing["notListedSince"], later.isoformat())
        self.assertEqual(missing["stockCheckedAt"], NOW.isoformat())
        self.assertEqual(missing["missingSnapshots"], 1)
        again = self.run_feed(new_snapshot, result, later + timedelta(minutes=30))
        self.assertEqual(again["sellerFeeds"]["test-seller"]["status"], "unchanged")
        self.assertEqual(again["products"], result["products"])
        stale = self.run_feed(snapshot(NOW, row(), pair), result, later + timedelta(minutes=30))
        self.assertEqual(stale["sellerFeeds"]["test-seller"]["status"], "stale")
        self.assertEqual(stale["products"], result["products"])
        returned = self.run_feed(snapshot(later + timedelta(hours=1), row(), pair), result, later + timedelta(hours=1))
        offer = self.offered(returned, "BOOT-43")
        self.assertNotIn("notListedSince", offer)
        self.assertEqual(offer["firstSeenAt"], NOW.isoformat())

    def test_large_drop_does_not_mark_items_missing(self):
        offers = [row(f"SKU-{n}", str(n)) for n in range(10)]
        old = self.run_feed(snapshot(NOW, *offers))
        later = NOW + timedelta(hours=2)
        result = self.run_feed(snapshot(later, *offers[:7]), old, later)
        self.assertEqual(result["products"], old["products"])
        self.assertEqual(result["sellerFeeds"]["test-seller"]["status"], "error")

    def test_conflicting_config_is_rejected_without_mutating(self):
        self.config.write_text(json.dumps({"sources": [STORE, STORE]}), encoding="utf-8")
        output = copy.deepcopy(SEED)
        with self.assertRaises(ValueError):
            shop_monitor.refresh_seller_feeds(output, SEED, NOW, self.config)
        self.assertEqual(output, SEED)

    def test_strict_json_rejects_duplicate_keys_and_invalid_numbers(self):
        for text in ('{"price":10,"price":15}', '{"price":NaN}'):
            with self.assertRaises(ValueError):
                shop_feed.strict_json(text)


if __name__ == "__main__":
    unittest.main()
