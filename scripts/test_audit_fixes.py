"""Регрессионные тесты на фиксы аудита Python-пайплайнов ENDURO.PULSE."""

from datetime import date, datetime, timezone
from http.client import HTTPException
import json
from pathlib import Path
import tempfile
import unittest
from unittest import mock
import urllib.error
from urllib.parse import urlsplit

import atomic_io
import merchant_pages
import rental_config
import rental_monitor
import shop_feed
import update_feeds
from races_lib import dedupe, enduro_club, locals_directory, marshalone, normalize
from server_lib import html_sources, http_server, images, rss_parsers, text_utils, translation
from shop_lib import catalog, extract, merchants_extra, page_parser


class AuditFixesTest(unittest.TestCase):
    def test_http_server_static_allowlist_and_host_check(self):
        handler = object.__new__(http_server.QuietHandler)
        handler.headers = {"Host": "127.0.0.1:4173"}
        self.assertTrue(handler._is_local_host_header())
        handler.headers = {"Host": "evil.example:4173"}
        self.assertFalse(handler._is_local_host_header())
        self.assertTrue(handler._is_allowed_static_route("/"))
        self.assertTrue(handler._is_allowed_static_route("/index.html"))
        self.assertTrue(handler._is_allowed_static_route("/assets/live-news.json"))
        for blocked in (
            "/.git/config",
            "/.env",
            "/scripts/server.py",
            "/assets/../scripts/server.py",
            "/%2e%2e/secrets",
            "/assets/sub\\file.js",
        ):
            self.assertFalse(handler._is_allowed_static_route(blocked), blocked)

    def test_images_single_quoted_attrs_and_ssrf_guards(self):
        markup = "<img src='https://cdn.example.org/photo.jpg' alt='ok'>"
        self.assertEqual(
            images._extract_img_from_html(markup, "https://example.org/news"),
            "https://cdn.example.org/photo.jpg",
        )
        for bad in (
            "http://127.0.0.2/a.jpg",
            "http://10.0.0.1/a.jpg",
            "http://[::ffff:127.0.0.1]/a.jpg",
            "http://2130706433/a.jpg",
            "http://0177.0.0.1/a.jpg",
            "http://localhost./a.jpg",
            "https://cdn.example.org:8443/a.jpg",
            "https://user:pass@cdn.example.org/a.jpg",
        ):
            self.assertIsNone(images._normalize_image_url(bad), bad)
        self.assertEqual(
            images._normalize_image_url("https://cdn.example.org/ok.jpg"),
            "https://cdn.example.org/ok.jpg",
        )

    def test_translation_cyrillic_guard_and_long_sentence_trimming(self):
        self.assertFalse(translation._is_already_russian("Hard enduro race in Й city", "en"))
        self.assertTrue(translation._is_already_russian("Хард эндуро гонка в лесу", "en"))
        chunks = translation._split_for_translate("First sentence. " * 20, 80)
        self.assertGreater(len(chunks), 1)
        self.assertTrue(all(len(c) <= 80 for c in chunks))
        long_sentence = ("enduro " * 140).strip()
        prepared = text_utils._prepare_article_paragraphs([long_sentence])
        self.assertEqual(len(prepared), 1)
        self.assertLessEqual(len(prepared[0]), 760)

    def test_rss_and_html_source_guards(self):
        posts = [
            {
                "title": {"rendered": "MotoGP sprint race"},
                "link": "https://site/1",
                "excerpt": {"rendered": "MotoGP road circuit"},
                "date_gmt": "2026-12-25T10:00:00",
            },
            {
                "title": {"rendered": "Hard Enduro trail"},
                "link": "https://site/2",
                "excerpt": {"rendered": "Hard enduro offroad forest"},
                "date_gmt": "2026-12-25T11:00:00",
            },
            "bad-entry",
        ]

        def fake_resolve(name, default):
            if name == "PUBLISHER_POSTS":
                return {"WP Test": "https://site/wp-json/wp/v2/posts"}
            if name == "_fetch_wp_json":
                return lambda *a, **kw: posts
            return default

        with mock.patch.object(rss_parsers, "resolve", side_effect=fake_resolve):
            items = rss_parsers._parse_publisher_posts(
                "WP Test", "https://site/feed", "world", "Мир", topic="enduro"
            )
        self.assertEqual([i["link"] for i in items], ["https://site/2"])

        bad_rgpmx = html_sources._parse_rgpmx_payload(
            {"data": [{"id": 1, "title": "Test", "preview": "../secret", "date_created": "2026-12-25T10:00:00Z"}]},
            "RGPMX",
            "russia",
            "Россия",
        )
        self.assertEqual(bad_rgpmx[0]["img_candidates"], [])

    def test_races_cross_year_ranges_dedupe_and_locals_schema(self):
        base = {"startDate": "2026-12-30", "endDate": "2026-12-30", "classes": [], "extraUrls": []}
        enriched = enduro_club.enrich_enduro_club_detail(
            base, "<p>Этап пройдёт 30 декабря 2026 - 2 января 2027</p>", date(2026, 12, 25)
        )
        self.assertEqual(enriched["endDate"], "2027-01-02")
        self.assertEqual(
            marshalone._marshalone_end("Зимний этап 30 декабря - 2 января", date(2026, 12, 30)),
            date(2027, 1, 2),
        )
        self.assertEqual(
            marshalone._marshalone_end("Весенний этап 29 января - 2 февраля 2027", date(2027, 1, 29)),
            date(2027, 2, 2),
        )
        self.assertEqual(normalize._detect_discipline("Across the country ride"), "Эндуро")
        self.assertEqual(normalize._detect_discipline("Cross-Country Sprint"), "Кантри-кросс / Эндуро")
        self.assertNotIn("2027", dedupe._title_tokens("Гонка 2027 тест"))
        self.assertTrue(locals_directory.LOCALS_DIRECTORY)
        for entry in locals_directory.LOCALS_DIRECTORY:
            self.assertTrue(entry.get("kind"), entry["id"])
            self.assertTrue(entry.get("verifiedAt"), entry["id"])

    def test_shop_feed_independent_attempted_timestamps_and_error_handling(self):
        now = datetime(2026, 12, 25, 12, 0, tzinfo=timezone.utc)
        old = {
            "price": 50000,
            "priceCheckedAt": "2026-12-25T06:00:00Z",
            "priceAttemptedAt": "2026-12-25T06:00:00Z",
            "inStock": True,
            "stockCheckedAt": "2026-12-25T06:00:00Z",
            "stockAttemptedAt": "2026-12-25T06:00:00Z",
        }
        offer = {"price": None, "inStock": False}
        shop_feed.carry_observation(offer, old, "2026-12-25T12:00:00Z", lambda *_: None, now)
        self.assertEqual(offer["price"], 50000)
        self.assertEqual(offer["priceCheckedAt"], "2026-12-25T06:00:00Z")
        self.assertEqual(offer["priceAttemptedAt"], "2026-12-25T06:00:00Z")
        self.assertEqual(offer["stockCheckedAt"], "2026-12-25T12:00:00Z")
        self.assertEqual(offer["stockAttemptedAt"], "2026-12-25T12:00:00Z")

        with tempfile.TemporaryDirectory() as tmp:
            cfg = Path(tmp) / "sources.json"
            cfg.write_text(
                '{"sources":[{"id":"s1","store":"S","location":"https://shop.example/feed.json",'
                '"allowedHosts":["shop.example"],"minOffers":1}]}',
                encoding="utf-8",
            )
            out = {"products": []}
            with mock.patch.object(shop_feed, "read_source", side_effect=HTTPException("broken")):
                shop_feed.refresh_seller_feeds(out, {"products": []}, now, cfg, lambda *_: None)
            self.assertEqual(out["sellerFeeds"]["s1"]["status"], "error")

    def test_shop_lib_recursion_guard_iso_key_and_avantis_quotes(self):
        self.assertEqual(catalog.iso_utc_key("not-a-date"), "")
        nested = "[" * 500 + "{}" + "]" * 500
        page = page_parser.ProductPage()
        page.feed(f'<script type="application/ld+json">{nested}</script>')
        self.assertEqual(list(page_parser.objects(page.data)), [])

        js_html = (
            "new JCCatalogElement({"
            "'VISUAL':{'ID':'bx_42'},"
            "'PRODUCT':{'ID':'42','NAME':'Avantis A7 21\"/18\"'},"
            "'OFFERS':[{'ID':'1001','NAME':'Avantis A7 21\"/18\"','CAN_BUY':true,"
            "'AVAILIABLE':{'HTML':'<div class=\"item-avaliablity avaliable\">В наличии</div>'},"
            "'PRICE':{'CURRENCY':'RUB','DISCOUNT_VALUE':250000}}]"
            "});"
        )
        av_page = page_parser.ProductPage()
        av_page.meta["avantis-main"] = ["bx_42"]
        res = merchants_extra.avantis_model(
            js_html,
            av_page,
            "Как на странице магазина",
            250000,
            price_value=extract.price_value,
            unanimous=extract.unanimous,
        )
        self.assertEqual(res, (250000, True))

    def test_merchant_pages_crawl_delay_bounds_and_host_normalization(self):
        calls = []

        def fake_fetch(url, limit):
            calls.append((url, limit))
            return "User-agent: *\nAllow: /\n", url

        client = merchant_pages.MerchantPages(fake_fetch)
        pol1 = client._policy(urlsplit("https://Example.COM:443/catalog/a"))
        pol2 = client._policy(urlsplit("https://example.com/catalog/b"))
        self.assertIs(pol1, pol2)
        self.assertEqual(calls, [("https://example.com/robots.txt", 512_000)])

        parsed_inf = merchant_pages.RobotsPolicy("User-agent: *\nCrawl-delay: inf\n")
        self.assertIsNone(parsed_inf.crawl_delay("*"))
        parsed_neg = merchant_pages.RobotsPolicy("User-agent: *\nCrawl-delay: -5\n")
        self.assertIsNone(parsed_neg.crawl_delay("*"))
        parsed_ok = merchant_pages.RobotsPolicy("User-agent: *\nCrawl-delay: 2.5\n")
        self.assertEqual(parsed_ok.crawl_delay("*"), 2.5)

    def test_rental_monitor_nested_pricing_and_windows_file_uri(self):
        src = "const PRICING = [{title: 'Base', opts: [1, 2], price: '3700 ₽'}]; const X = 1;"
        block = rental_monitor._extract_js_array(src, r"\bconst PRICING\s*=\s*\[")
        self.assertIn("3700 ₽", block)
        with tempfile.TemporaryDirectory() as tmp:
            snap = Path(tmp) / "live-rentals.json"
            sample_prices = [(4000, 4000) for _ in rental_config.PACKAGES["r1"]]
            entry = rental_monitor.item("r1", "2026-12-25T10:00:00Z", sample_prices, None, "verified")
            atomic_io.atomic_write_text(
                snap,
                json.dumps({"schemaVersion": 1, "items": [entry]}, ensure_ascii=False),
            )
            items = rental_monitor.previous_items(snap.as_uri(), datetime(2026, 12, 25, 11, 0, tzinfo=timezone.utc))
            self.assertIn("r1", items)

    def test_update_feeds_community_key_matches_frontend(self):
        self.assertEqual(update_feeds.community_key("https://t.me/enduro_club/"), "t.me/enduro_club")
        self.assertEqual(update_feeds.community_key("https://t.me/enduro_club/123"), "")


if __name__ == "__main__":
    unittest.main()
