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
from shop_lib import catalog, dedupe as shop_dedupe, details as shop_details, extract, merchants_extra, page_parser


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

    def test_upgrade_thumbnail_url_and_small_thumb_filtering(self):
        self.assertEqual(
            merchants_extra.upgrade_thumbnail_url(
                "https://motorrika.ru/upload/resize_cache/iblock/ab1/84_84_1/boot.jpg"
            ),
            "https://motorrika.ru/upload/iblock/ab1/boot.jpg",
        )
        self.assertEqual(
            extract.upgrade_thumbnail_url(
                "https://motorrika.ru/upload/resize_cache/iblock/ab1/cd2/120_120_2/boot.png"
            ),
            "https://motorrika.ru/upload/iblock/ab1/cd2/boot.png",
        )
        self.assertEqual(
            list(page_parser.unique_photos([
                "https://motorrika.ru/upload/resize_cache/iblock/ab1/84_84_1/boot.jpg",
                "https://shop.example/img/photo-84x84.jpg",
                "https://shop.example/img/100x100/small.jpg",
                "https://shop.example/img/photo.jpg?w=120",
                "https://shop.example/img/full-800x600.jpg",
            ])),
            [
                "https://motorrika.ru/upload/iblock/ab1/boot.jpg",
                "https://shop.example/img/full-800x600.jpg",
            ],
        )
        html = (
            '<div class="product-gallery">'
            '<img src="/upload/resize_cache/iblock/f12/84_84_1/helmet.jpg">'
            '<img src="/img/tiny-84x84.jpg">'
            "</div>"
        )
        self.assertEqual(
            shop_details.read_gallery(html, "https://motorrika.ru/catalog/item/"),
            ["https://motorrika.ru/upload/iblock/f12/helmet.jpg"],
        )

    def test_infer_brand_and_canonicalize_brand(self):
        self.assertEqual(extract.canonicalize_brand("ALPINESTARS"), "Alpinestars")
        self.assertEqual(extract.canonicalize_brand("gas gas"), "GasGas")
        self.assertEqual(extract.canonicalize_brand("oneal"), "O'Neal")
        self.assertEqual(extract.canonicalize_brand("d.i.d."), "DID")
        self.assertEqual(extract.infer_brand("Очки мотокросс 100% Armega"), "100%")
        self.assertEqual(extract.infer_brand("Цепь D.I.D. 520 ERVT 118L"), "DID")
        self.assertEqual(extract.infer_brand("Наколенники POD K4 2.0"), "Pod")
        self.assertEqual(extract.infer_brand("Мотоцикл GR7 250 Enduro"), "GR")
        self.assertEqual(extract.infer_brand("Подставка под мотоцикл 500 gr"), "")
        self.assertEqual(
            extract.infer_brand(
                "Фильтр воздушный",
                "https://shop.example/catalog/twin-air-ktm-exc/",
            ),
            "Twin Air",
        )
        self.assertEqual(
            extract.infer_brand(
                "Мотоботы",
                "",
                [{"url": "https://shop.example/catalog/gaerne-sg12/"}],
            ),
            "Gaerne",
        )

    def test_shop_dedupe_merges_cross_merchant_and_keeps_distinct_items(self):
        products = [
            {
                "id": "p-main",
                "brand": "alpinestars",
                "name": "Мотоботы Alpinestars Tech 7",
                "category": "equip",
                "subcategory": "boots",
                "images": ["https://motorrika.ru/upload/resize_cache/iblock/a1/84_84_1/t7.jpg"],
                "details": {"description": "Короткое"},
                "variants": [{
                    "label": "Как на странице магазина",
                    "offers": [
                        {"store": "Motorrika", "url": "https://motorrika.ru/t7", "price": 45000, "inStock": False},
                    ],
                }],
            },
            {
                "id": "p-dup",
                "brand": "",
                "name": "Боты Alpinestars Tech-7",
                "category": "equip",
                "subcategory": "boots",
                "images": ["https://bikeland.ru/upload/iblock/b2/t7-big.jpg"],
                "details": {
                    "description": "Подробное описание эндуро мотобот Tech 7.",
                    "specifications": [{"label": "Застёжки", "value": "4 пряжки"}],
                },
                "variants": [{
                    "label": "Версия по ссылке магазина",
                    "offers": [
                        {"store": "Bikeland", "url": "https://bikeland.ru/t7", "price": 42000, "inStock": True},
                        {"store": "Motorrika", "url": "https://motorrika.ru/t7", "price": 45000, "inStock": False},
                    ],
                }],
            },
            {
                "id": "p-enduro",
                "brand": "Alpinestars",
                "name": "Мотоботы Alpinestars Tech 7 Enduro",
                "category": "equip",
                "subcategory": "boots",
                "variants": [{
                    "label": "Как на странице магазина",
                    "offers": [{"store": "Rolling Moto", "url": "https://rollingmoto.ru/t7e", "price": 47000, "inStock": True}],
                }],
            },
            {
                "id": "p-tire-110",
                "brand": "Mitas",
                "name": "Шина Mitas EF-07 110/100-18",
                "category": "tires",
                "subcategory": "tires",
                "variants": [{"label": "110/100-18", "offers": [{"store": "A", "url": "https://a/1", "price": 8000, "inStock": True}]}],
            },
            {
                "id": "p-tire-120",
                "brand": "Mitas",
                "name": "Шина Mitas EF-07 120/90-18",
                "category": "tires",
                "subcategory": "tires",
                "variants": [{"label": "120/90-18", "offers": [{"store": "B", "url": "https://b/2", "price": 8500, "inStock": True}]}],
            },
        ]
        merged = shop_dedupe.dedupe_products(products)
        self.assertEqual(len(merged), 4)
        t7 = next(p for p in merged if p["id"] in ("p-main", "p-dup"))
        self.assertEqual(t7["brand"], "Alpinestars")
        self.assertEqual(t7["minPrice"], 42000)
        self.assertEqual([o["store"] for o in t7["variants"][0]["offers"]], ["Bikeland", "Motorrika"])
        self.assertIn("https://motorrika.ru/upload/iblock/a1/t7.jpg", t7["images"])
        self.assertIn("https://bikeland.ru/upload/iblock/b2/t7-big.jpg", t7["images"])
        self.assertEqual(t7["details"]["specifications"], [{"label": "Застёжки", "value": "4 пряжки"}])

    def test_compact_catalog_write_and_json_companion(self):
        sample = {"checkedOn": "2026-12-25", "products": [{"id": "p1", "brand": "KTM", "variants": []}]}
        with tempfile.TemporaryDirectory() as tmp:
            js_path = Path(tmp) / "shop-catalog.js"
            out_js, out_json = catalog.write_catalog(sample, js_path)
            self.assertEqual(out_js, js_path)
            self.assertEqual(out_json, js_path.with_suffix(".json"))
            raw_js = out_js.read_text(encoding="utf-8")
            raw_json = out_json.read_text(encoding="utf-8")
            self.assertNotIn("\n  ", raw_js)
            self.assertEqual(catalog.read_catalog(raw_js), sample)
            self.assertEqual(json.loads(raw_json), sample)
            # Also verify read_catalog accepts no-space minified prefix.
            self.assertEqual(catalog.read_catalog("window.ENDURO_SHOP_CATALOG=" + raw_json.strip() + ";"), sample)


if __name__ == "__main__":
    unittest.main()
