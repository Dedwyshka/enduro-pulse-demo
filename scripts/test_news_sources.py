import base64
import hashlib
import io
import json
import struct
import sys
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

_SCRIPTS_DIR = str(Path(__file__).resolve().parent)
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

import server


def _make_png(width: int, height: int, min_bytes: int = 20000) -> bytes:
    header = b"\x89PNG\r\n\x1a\n" + struct.pack(">I", 13) + b"IHDR" + struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0) + b"\x00\x00\x00\x00"
    pad = max(0, min_bytes - len(header))
    return header + (b"\x00" * pad)


def _make_jpeg(width: int, height: int, min_bytes: int = 20000) -> bytes:
    sof0 = b"\xff\xc0" + struct.pack(">HBHHB", 11, 8, height, width, 1) + b"\x01\x11\x00"
    header = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00" + sof0 + b"\xff\xda\x00\x08\x01\x01\x00\x00?\x00"
    pad = max(0, min_bytes - len(header) - 2)
    return header + (b"\x00" * pad) + b"\xff\xd9"


def _make_webp_vp8x(width: int, height: int, min_bytes: int = 20000) -> bytes:
    payload = b"\x00\x00\x00\x00" + (width - 1).to_bytes(3, "little") + (height - 1).to_bytes(3, "little")
    body = b"WEBP" + b"VP8X" + struct.pack("<I", len(payload)) + payload
    pad = max(0, min_bytes - len(body) - 8)
    body += b"\x00" * pad
    return b"RIFF" + struct.pack("<I", len(body)) + body


def _make_webp_vp8l(width: int, height: int) -> bytes:
    bits = ((width - 1) & 0x3FFF) | (((height - 1) & 0x3FFF) << 14)
    payload = b"\x2f" + struct.pack("<I", bits)
    body = b"WEBP" + b"VP8L" + struct.pack("<I", len(payload)) + payload
    return b"RIFF" + struct.pack("<I", len(body)) + body


def _make_webp_vp8(width: int, height: int) -> bytes:
    payload = b"\x00\x00\x00\x9d\x01\x2a" + struct.pack("<HH", width, height)
    body = b"WEBP" + b"VP8 " + struct.pack("<I", len(payload)) + payload
    return b"RIFF" + struct.pack("<I", len(body)) + body


def _make_gif(width: int, height: int) -> bytes:
    return b"GIF89a" + struct.pack("<HH", width, height) + b"\x00\x00\x00"


class NewsSourcesTest(unittest.TestCase):
    def test_adventure_bikes_are_motorcycles_in_hard_enduro(self):
        title = "Adventure bikes join the Hard Enduro World Championship"
        self.assertEqual(
            server._prepare_moto_translation(title, title),
            "Adventure motorcycles join the Hard Enduro World Championship",
        )
        cycling = "Adventure bikes for cycling and mountain biking"
        self.assertEqual(server._prepare_moto_translation(cycling, cycling), cycling)

    def test_generic_moto_bikes_are_expanded_and_bicycle_context_is_preserved(self):
        title = "The bike and two bikes on the starting line"
        self.assertEqual(
            server._prepare_moto_translation(title, "SuperEnduro race", "en"),
            "The motorcycle and two motorcycles on the starting line",
        )
        self.assertEqual(
            server._prepare_moto_translation("Welche Bikes kommen?", "Hard Enduro", "de"),
            "Welche Motorräder kommen?",
        )
        cycling = "New bikes and a bike for mountain biking"
        self.assertEqual(server._prepare_moto_translation(cycling, cycling), cycling)
        mixed = "Enduro motorcycles and mountain bikes"
        self.assertEqual(server._prepare_moto_translation("Two bikes", mixed), "Two bikes")
        self.assertEqual(server._prepare_moto_translation("Two bikes", "Enduro World Series"), "Two bikes")
        self.assertEqual(
            server._prepare_moto_translation("Enduro bikes on the start line", ""),
            "Enduro bikes on the start line",
        )
        publisher = "Dirt Bike Magazine tests a bike"
        self.assertEqual(
            server._prepare_moto_translation(publisher, "Enduro",
            ), "Dirt Bike Magazine tests a motorcycle",
        )

    def test_moto_translation_repairs_wrong_nouns_only_in_motorcycle_context(self):
        text = "The bikes and the bike impressed at the start"
        translated = "Велосипеды и велосипед впечатлили. Публика подошла к велосипедам и велосипедной трассе."
        with patch.object(server, "translate_to_ru", return_value=translated) as translate:
            self.assertEqual(
                server._translate_moto_news(text, "Hard Enduro", "en"),
                "Мотоциклы и мотоцикл впечатлили. Публика подошла к мотоциклам и мотоциклетной трассе.",
            )
            translate.assert_called_once_with("The motorcycles and the motorcycle impressed at the start", "en")
        with patch.object(server, "translate_to_ru", return_value=translated):
            self.assertEqual(server._translate_moto_news(text, "Mountain biking", "en"), translated)
            self.assertEqual(server._translate_moto_news(text, "Enduro motorcycles and bicycles", "en"), translated)
            self.assertEqual(server._translate_moto_news("The starting grid", "Hard Enduro", "en"), translated)

    def test_news_localization_uses_the_description_to_disambiguate_the_headline(self):
        raw = {
            "id": "test_bike_topic",
            "title_raw": "Which bikes made the final?",
            "desc_text": "The bikes competed in hard enduro.",
            "link": "https://example.test/which-bikes",
            "feed_name": "Enduro21",
            "pub_raw": "2026-12-11T10:39:00Z",
            "img_candidates": [],
            "category": "tournaments",
            "category_label": "Турниры",
        }
        russian = "Велосипеды вышли в финал."
        with patch.object(server, "translate_to_ru", return_value=russian), \
                patch.object(server, "_resolve_verified_image_url", return_value="https://example.test/cover.jpg"):
            moto = server._build_localized_news_item(raw)
            cycling = server._build_localized_news_item({**raw, "desc_text": "The bikes competed in mountain biking."})
        self.assertEqual(moto["title"], "Мотоциклы вышли в финал.")
        self.assertEqual(moto["summary"], ["Мотоциклы вышли в финал."])
        self.assertEqual(moto["fullText"], ["Мотоциклы вышли в финал."])
        self.assertEqual(cycling["title"], russian)
        self.assertEqual(cycling["summary"], [russian])

    def test_export_corrects_archived_adventure_world_cup_translation(self):
        previous = {
            "id": "live_enduro21_f83c3c07ea3a7e39e539",
            "title": "Приключенческие велосипеды присоединяются к чемпионату мира",
            "publishedIso": "2026-12-11T10:39:00Z",
            "summary": ["Приключенческие велосипеды"],
            "fullText": ["Приключенческие велосипеды"],
        }
        with TemporaryDirectory() as folder, \
                patch.object(server, "_read_previous_news", return_value=[previous]), \
                patch.object(server, "fetch_live_news", return_value=[]):
            output = Path(folder) / "live-news.json"
            server.export_news(output, "https://example.test/assets/live-news.json")
            [article] = json.loads(output.read_text(encoding="utf-8"))["items"]
        self.assertEqual(article["id"], previous["id"])
        self.assertEqual(article["publishedIso"], previous["publishedIso"])
        self.assertIn("Кубок мира для турэндуро", article["title"])
        self.assertIn("четыре этапа", article["summary"][0])
        self.assertEqual(article["fullText"], article["summary"])
        self.assertNotIn("велосипед", str(article).lower())


    def test_published_feed_records_success_when_there_are_no_new_articles(self):
        previous = {"id": "existing", "title": "Сохранённая новость", "publishedIso": "2026-12-05T12:52:17Z"}
        with TemporaryDirectory() as folder, \
                patch.object(server, "_read_previous_news", return_value=[previous]), \
                patch.object(server, "_load_enduro21", return_value=[]), \
                patch.object(server, "_load_all_moto_mx", return_value=[]), \
                patch.object(server, "_load_motogonki", return_value=[]), \
                patch.object(server, "_load_rgpmx", return_value=[]), \
                patch.object(server, "_load_telegram_channel", return_value=[]), \
                patch.object(server, "_parse_publisher_posts", return_value=[]), \
                patch.object(server, "_parse_rss_raw_entries", return_value=[]), \
                patch.dict(server.os.environ, {"GITHUB_RUN_ID": "12345"}):
            output = Path(folder) / "live-news.json"
            server.export_news(output, "https://example.test/live-news.json")
            snapshot = json.loads(output.read_text(encoding="utf-8"))
        self.assertEqual(snapshot["items"], [previous])
        self.assertEqual(snapshot["buildRunId"], "12345")
        self.assertIn("checkedAt", snapshot)

    def test_empty_feed_does_not_mask_failed_sources(self):
        with patch.object(server, "LIVE_NEWS_FEEDS", [("Enduro21",), ("RGP MX",)]), \
                patch.object(server, "_load_enduro21", return_value=[]), \
                patch.object(server, "_load_rgpmx", side_effect=OSError("offline")):
            with self.assertRaises(SystemExit):
                server.fetch_live_news(force=True, require_source=True)

    def test_total_source_failure_does_not_publish_a_fresh_snapshot(self):
        previous = {"id": "existing", "title": "Сохранённая новость", "publishedIso": "2026-12-05T12:52:17Z"}
        with TemporaryDirectory() as folder, \
                patch.object(server, "_read_previous_news", return_value=[previous]), \
                patch.object(server.urllib.request, "urlopen", side_effect=OSError("Нет связи")):
            output = Path(folder) / "live-news.json"
            with self.assertRaises(SystemExit):
                server.export_news(output, "https://example.test/live-news.json")
            self.assertFalse(output.exists())

    def test_russian_rss_accepts_inflected_dakar_but_rejects_motogp(self):
        feed = next(feed for feed in server.LIVE_NEWS_FEEDS if feed[0] == "Мотосалон №1")
        kove_url = "https://news.msn1.ru/kove-350-rally-mototsikl-dlya-dakkara-na-kazhdyy-den-3079/"
        rss = f"""<rss><channel>
          <item><title>Финал MotoGP в Валенсии</title></item>
          <item><title>KOVE 350 RALLY: мотоцикл для Даккара на каждый день?</title>
            <link>{kove_url}</link><pubDate>Sat, 05 Dec 2026 12:52:17 +0000</pubDate>
          </item>
          <item><title>KOVE 350 RALLY: мотоцикл для Дакара на каждый день?</title>
            <link>{kove_url}?variant=single-k</link>
          </item>
        </channel></rss>"""
        with patch.object(server.urllib.request, "urlopen", return_value=io.BytesIO(rss.encode())):
            results = server._parse_rss_raw_entries(*feed)
        self.assertEqual([item["link"] for item in results], [kove_url, kove_url + "?variant=single-k"])
        self.assertEqual(server._parse_pub_date(results[0]["pub_raw"])[0], "2026-12-05T12:52:17Z")

    def test_enduro21_reads_latest_cards_and_ignores_other_sections(self):
        card = '''
          <div class="group flex">
            <a href="/en/news/enduro-test"><img src="/en/img/test.jpg"></a>
            <div><time datetime="2026-12-03T15:52:00+00:00">19h</time></div>
            <a href="/en/news/enduro-test"><h4>Enduro <em>test</em> &amp; review</h4></a>
          </div>'''
        page = f'''
          <section><h3>Latest News &amp; Results</h3>{card}{card}
            {card.replace('2026-12-03T15:52:00+00:00', 'yesterday').replace('enduro-test', 'no-date')}
            {card.replace('/en/news/enduro-test', 'https://other.example/en/news/foreign')}
          </section>
          <section><h3>Most Popular</h3>{card.replace('enduro-test', 'old-post')}</section>'''
        results = server._parse_enduro21_index(page, "https://enduro21.com/en", "Enduro21", "new_bikes", "Новые байки")
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]["title_raw"], "Enduro test & review")
        self.assertEqual(results[0]["link"], "https://enduro21.com/en/news/enduro-test")
        self.assertEqual(results[0]["pub_raw"], "2026-12-03T15:52:00+00:00")
        self.assertEqual(results[0]["img_candidates"], ["https://enduro21.com/en/img/test.jpg"])

    def test_dirt_bike_magazine_uses_its_wordpress_api(self):
        feed = next(feed for feed in server.LIVE_NEWS_FEEDS if feed[0] == "Dirt Bike Magazine")
        post = {
            "link": "https://dirtbikemagazine.com/honda-test/",
            "date_gmt": "2026-12-03T13:00:47",
            "title": {"rendered": "Honda Test"},
            "excerpt": {"rendered": "<p>Trail test.</p>"},
        }
        with patch.object(server.urllib.request, "urlopen", return_value=io.BytesIO(json.dumps([post]).encode())) as open_url:
            results = server._parse_publisher_posts(*feed)
        self.assertTrue(open_url.call_args.args[0].full_url.startswith("https://dirtbikemagazine.com/wp-json/wp/v2/posts?"))
        self.assertEqual(results[0]["title_raw"], "Honda Test")
        self.assertEqual(results[0]["desc_text"], "Trail test.")

    def test_enduro21_merges_industry_news_by_date_and_url(self):
        path = "/en/news/x-grip-signs-up-manuel-lettenbichler-and-billy-bolt"
        title = "X-GRIP signs up Manuel Lettenbichler and Billy Bolt"
        industry_card = f'''
            <article><a class="group flex" href="{path}?ref=industry">
              <div><img src="/en/img/x-grip.jpg"></div>
              <div><time datetime="2026-12-04T10:45:00+00:00">15m</time>
              <h3>{title}</h3></div>
            </a></article>'''
        page = f'''
            <section><h2>Latest News &amp; Results</h2>
              <div class="group"><time datetime="2026-12-03T15:52:00+00:00">1d</time>
              <a href="/en/news/older"><h4>Older story</h4></a></div>
            </section>
            <section><h2>Industry News</h2>{industry_card}{industry_card}</section>
            <section><h2>Most Popular</h2>{industry_card.replace(path, '/en/news/popular')}</section>'''
        results = server._parse_enduro21_index(page, "https://enduro21.com/en", "Enduro21", "new_bikes", "Новые байки")
        self.assertEqual([item["title_raw"] for item in results], [title, "Older story"])
        self.assertEqual(results[0]["link"], "https://enduro21.com" + path)
        self.assertEqual(results[0]["pub_raw"], "2026-12-04T10:45:00+00:00")
        self.assertEqual(results[0]["img_candidates"], ["https://enduro21.com/en/img/x-grip.jpg"])

    def test_superenduro_and_zona_enduro_extract_embedded_featured_media(self):
        zona_feed = next(feed for feed in server.LIVE_NEWS_FEEDS if feed[0] == "Zona Enduro")
        post = {
            "link": "https://zonaenduro.ro/billy-bolt-wins-superenduro-opener/",
            "date_gmt": "2026-12-06T06:39:07",
            "title": {"rendered": "Billy  Bolt  Wins SuperEnduro Opener"},
            "excerpt": {"rendered": "<p>Bolt won round one in Poland.</p>"},
            "_embedded": {
                "wp:featuredmedia": [
                    {"source_url": "https://zonaenduro.ro/wp-content/uploads/2026/12/bolt.webp"}
                ]
            },
        }
        with patch.object(server.urllib.request, "urlopen", return_value=io.BytesIO(json.dumps([post]).encode())) as open_url:
            results = server._parse_publisher_posts(*zona_feed)
        req_url = open_url.call_args.args[0].full_url
        self.assertIn("categories=3007,11,10,5,25", req_url)
        self.assertIn("_embed=wp:featuredmedia", req_url)
        self.assertEqual(results[0]["title_raw"], "Billy Bolt Wins SuperEnduro Opener")
        self.assertEqual(results[0]["img_candidates"], ["https://zonaenduro.ro/wp-content/uploads/2026/12/bolt.webp"])

    def test_zona_enduro_tries_wordpress_sizes_before_original(self):
        feed = next(feed for feed in server.LIVE_NEWS_FEEDS if feed[0] == "Zona Enduro")
        base = "https://zonaenduro.ro/wp-content/uploads/2026/12/bolt"
        original, large, backup = (base + suffix for suffix in (".webp", "-1000x667.webp", "-840x560.webp"))
        post = {
            "link": "https://zonaenduro.ro/billy-bolt-wins-superenduro-opener/",
            "date_gmt": "2026-12-06T06:39:07",
            "title": {"rendered": "Billy Bolt Wins SuperEnduro Opener"},
            "_embedded": {"wp:featuredmedia": [{
                "source_url": original,
                "media_details": {"sizes": {
                    "large": {"source_url": large, "width": 1000, "height": 667},
                    "ze-article-840": {"source_url": backup, "width": 840, "height": 560},
                }},
            }]},
        }
        with patch.object(server, "_fetch_wp_json", return_value=[post]):
            item = server._parse_publisher_posts(*feed)[0]
        self.assertEqual(item["img_candidates"], [backup, large, original])
        with patch.object(server, "fetch_proxied_image", side_effect=[None, ("image/webp", b"cover")]) as fetch_cover:
            self.assertEqual(server._resolve_verified_image_url(item["img_candidates"], item["link"]), large)
        self.assertEqual([call.args[0] for call in fetch_cover.call_args_list], [backup, large])

    def test_dirthub_queries_enduro_category_only(self):
        feed = next(feed for feed in server.LIVE_NEWS_FEEDS if feed[0] == "Dirt Hub")
        post = {
            "link": "https://www.dirthub.co.uk/billy-bolt-targets-seventh-title/",
            "date_gmt": "2026-12-05T10:00:36",
            "title": {"rendered": "Billy Bolt targets seventh title"},
            "excerpt": {"rendered": "<p>SuperEnduro preview.</p>"},
            "yoast_head_json": {"og_image": [{"url": "https://www.dirthub.co.uk/wp-content/uploads/bolt.jpg"}]},
        }
        with patch.object(server.urllib.request, "urlopen", return_value=io.BytesIO(json.dumps([post]).encode())) as open_url:
            results = server._parse_publisher_posts(*feed)
        self.assertTrue(open_url.call_args.args[0].full_url.startswith("https://www.dirthub.co.uk/wp-json/wp/v2/posts?categories=6&"))
        self.assertEqual(results[0]["img_candidates"], ["https://www.dirthub.co.uk/wp-content/uploads/bolt.jpg"])

    def test_zona_enduro_rss_fallback_filters_non_enduro_promos(self):
        feed = next(feed for feed in server.LIVE_NEWS_FEEDS if feed[0] == "Zona Enduro")
        rss = """<rss><channel>
          <item><title>Calendarul Advent NordicaMoto – 25 de premii</title>
            <link>https://zonaenduro.ro/calendarul-advent/</link></item>
          <item><title>Billy Bolt Wins SuperEnduro Opener</title>
            <link>https://zonaenduro.ro/billy-bolt-wins-superenduro-opener/</link>
            <pubDate>Sun, 06 Dec 2026 06:39:07 +0000</pubDate></item>
        </channel></rss>"""
        with patch.object(server.urllib.request, "urlopen", return_value=io.BytesIO(rss.encode())):
            results = server._parse_rss_raw_entries(*feed)
        self.assertEqual([item["link"] for item in results], ["https://zonaenduro.ro/billy-bolt-wins-superenduro-opener/"])

    def test_hard_enduro_ru_uses_wp_api_and_sets_rf_region(self):
        feed = next(feed for feed in server.LIVE_NEWS_FEEDS if feed[0] == "Hard-Enduro.ru")
        post = {
            "link": "https://hard-enduro.ru/enduro-labirint-yaroslavl/",
            "date_gmt": "2026-11-09T05:58:55",
            "title": {"rendered": "«Эндуро Лабиринт» под Ярославлем"},
            "excerpt": {"rendered": "<p>9 км леса и новый стадион для хард-эндуро.</p>"},
            "_embedded": {
                "wp:featuredmedia": [
                    {"source_url": "https://hard-enduro.ru/wp-content/uploads/2026/11/cover.webp"}
                ]
            },
        }
        with patch.object(server.urllib.request, "urlopen", return_value=io.BytesIO(json.dumps([post]).encode())) as open_url:
            results = server._parse_publisher_posts(*feed)
        self.assertTrue(open_url.call_args.args[0].full_url.startswith("https://hard-enduro.ru/wp-json/wp/v2/posts?"))
        self.assertRegex(results[0]["id"], r"^live_hardenduroru_[a-f0-9]{20}$")
        with patch.object(server, "_resolve_verified_image_url", return_value="https://hard-enduro.ru/wp-content/uploads/2026/11/cover.webp"), \
                patch.object(server, "_fetch_article_paragraphs", return_value=[]):
            localized = server._build_localized_news_item(results[0])
        self.assertIsNotNone(localized)
        self.assertEqual(localized["region"], "РФ")
        self.assertEqual(localized["category"], "ru_scene")

    def test_all_moto_mx_parses_cards_and_filters_motogp(self):
        page = '''
          <article class="news-card">
            <a class="news-card-cover" href="/news/fim-enduro-2027/"><img src="/assets/news/fim.webp"/></a>
            <div class="news-card-meta"><time dateTime="2026-12-02">2 декабря</time><span>Эндуро</span></div>
            <h2 class="news-card-title"><a href="/news/fim-enduro-2027/">FIM опубликовала регламент эндуро на 2027 год</a></h2>
            <p class="news-card-lead">Обновлённые правила для SuperEnduro и HardEnduro.</p>
          </article>
          <article class="news-card">
            <a class="news-card-cover" href="/news/motogp-portimao/"><img src="/assets/news/gp.webp"/></a>
            <div class="news-card-meta"><time dateTime="2026-12-01">1 декабря</time><span>MotoGP</span></div>
            <h2 class="news-card-title"><a href="/news/motogp-portimao/">Гран-при Португалии MotoGP</a></h2>
            <p class="news-card-lead">Шоссейно-кольцевая гонка.</p>
          </article>'''
        results = server._parse_all_moto_mx_index(page, "https://all-moto-mx.ru/news/", "All-Moto-MX", "ru_scene", "РФ-сцена")
        self.assertEqual(len(results), 1)
        self.assertRegex(results[0]["id"], r"^live_allmotomx_[a-f0-9]{20}$")
        self.assertEqual(results[0]["link"], "https://all-moto-mx.ru/news/fim-enduro-2027/")
        self.assertEqual(results[0]["pub_raw"], "2026-12-02T09:00:00Z")
        self.assertEqual(results[0]["img_candidates"], ["https://all-moto-mx.ru/assets/news/fim.webp"])

    def test_motogonki_parses_date_and_upgrades_thumb_to_full_image(self):
        page = '''
          <a href="/offroad/25-10-2026_ralli_dakar_2027.html" title="Ралли Дакар 2027: подробности">
            <div style="background-image:url('//motogonki.ru/images/news/thumbs/25-10-2026_dakar.jpg');"></div>
          </a>
          <div style="padding:20px;">
            <div><a href="/offroad/25-10-2026_ralli_dakar_2027.html" class="titlenews22">Ралли Дакар 2027: подробности</a></div>
            <p class="titlenewstext23">Подробности маршрута главного ралли-рейда планеты.</p>
          </div>
          <a href="/mx/9-12-2026_zavodskaja_komanda_mxgp.html" title="Заводская команда MXGP">
            <div style="background-image:url('//motogonki.ru/images/news/thumbs/9-12-2026_mxgp.jpg');"></div>
          </a>
          <div><a href="/mx/9-12-2026_zavodskaja_komanda_mxgp.html" class="titlenews22">Заводская команда MXGP</a><p class="titlenewstext23">Китайская команда выходит в чемпионат мира.</p></div>'''
        results = server._parse_motogonki_section(page, "https://motogonki.ru/offroad/", "Мотогонки.РУ", "ru_scene", "РФ-сцена")
        self.assertEqual(len(results), 2)
        self.assertRegex(results[0]["id"], r"^live_motogonkiru_[a-f0-9]{20}$")
        self.assertEqual(results[0]["pub_raw"], "2026-10-25T09:00:00+00:00")
        self.assertEqual(results[1]["pub_raw"], "2026-12-09T09:00:00+00:00")
        self.assertEqual(results[0]["img_candidates"], [
            "https://motogonki.ru/images/news/25-10-2026_dakar.jpg",
            "https://motogonki.ru/images/news/thumbs/25-10-2026_dakar.jpg",
        ])

    def test_rgpmx_parses_directus_json_payload(self):
        payload = {
            "data": [{
                "id": 314,
                "date_created": "2026-11-30T08:11:00.000Z",
                "title": "Сборная Свердловской области по мотокроссу",
                "preview": "abc-123",
                "description": "<p>Итоги сезона чемпионата России по мотокроссу.</p>",
            }]
        }
        results = server._parse_rgpmx_payload(payload, "RGP MX", "ru_scene", "РФ-сцена")
        self.assertEqual(len(results), 1)
        self.assertRegex(results[0]["id"], r"^live_rgpmx_[a-f0-9]{20}$")
        self.assertEqual(results[0]["link"], "https://rgpmx.ru/news/314")
        self.assertEqual(results[0]["img_candidates"], [
            "https://admin.rgpmx.ru/assets/abc-123?width=1200&quality=82&format=webp",
            "https://admin.rgpmx.ru/assets/abc-123?width=1200&quality=82&format=jpg",
        ])

    def test_disabled_telegram_source_in_saved_feed(self):
        from server_lib.config import LIVE_NEWS_FEEDS, TELEGRAM_NEWS_CHANNELS
        from server_lib.filters import _is_item_promo_or_ad
        self.assertNotIn("#vsevenduro", TELEGRAM_NEWS_CHANNELS)
        self.assertFalse(any("vseenduro" in row[1] for row in LIVE_NEWS_FEEDS))
        self.assertTrue(_is_item_promo_or_ad({"id": "live_tgvseenduro_old"}))
        self.assertTrue(_is_item_promo_or_ad({"sources": [{"name": "#vsevenduro"}]}))
        self.assertTrue(_is_item_promo_or_ad({"sources": [{"url": "https://t.me/vseenduro/4731"}]}))
        self.assertFalse(_is_item_promo_or_ad({"sources": [{"url": "https://t.me/vseenduro_other/1"}]}))

    def test_telegram_channel_filters_ads_fluff_and_extracts_clean_title(self):
        markup = '''
          <div class="tgme_widget_message_wrap">
            <div data-post="vseenduro/100">
              <a class="tgme_widget_message_photo_wrap" style="background-image:url('https://cdn4.telesco.pe/file/ad.jpg')"></a>
              <div class="tgme_widget_message_text">#реклама erid: 12345 Покупайте наш экип со скидкой! ''' + ("Очень длинный рекламный текст для проверки фильтра. " * 6) + '''</div>
              <time datetime="2026-12-06T12:00:00+00:00"></time>
            </div>
          </div>
          <div class="tgme_widget_message_wrap">
            <div data-post="vseenduro/101">
              <a class="tgme_widget_message_photo_wrap" style="background-image:url('https://cdn4.telesco.pe/file/road.jpg')"></a>
              <div class="tgme_widget_message_text">Новость про шоссейно-кольцевые гонки MotoGP в Испании без единого слова про бездорожье. ''' + ("Детали асфальтового уикенда на треке. " * 6) + '''</div>
              <time datetime="2026-12-06T12:10:00+00:00"></time>
            </div>
          </div>
          <div class="tgme_widget_message_wrap">
            <div data-post="vseenduro/102">
              <a class="tgme_widget_message_photo_wrap" style="background-image:url('https://cdn4.telesco.pe/file/ktm.jpg')"></a>
              <div class="tgme_widget_message_text">https://vk.ru/wall-1_1<br/>🔥 KTM VS RIEJU<br/>Когда градусник показывает −7, маркетинг заканчивается!<br/>Инжектор на зимней трассе эндуро прошёл полную проверку в лесу без провалов и проблем на холодном пуске.<br/>Подписаться на наш чат<br/>#эндуро @vseenduro</div>
              <time datetime="2026-12-06T12:44:42+00:00"></time>
            </div>
          </div>'''
        results = server._parse_telegram_channel(markup, "vseenduro", "#vsevenduro", "ru_scene", "РФ-сцена", min_chars=150)
        self.assertEqual(len(results), 1)
        self.assertRegex(results[0]["id"], r"^live_tgvseenduro_[a-f0-9]{20}$")
        self.assertEqual(results[0]["link"], "https://t.me/vseenduro/102")
        self.assertEqual(results[0]["title_raw"], "KTM VS RIEJU: Когда градусник показывает −7, маркетинг заканчивается!")
        self.assertNotIn("Подписаться", results[0]["desc_text"])
        self.assertNotIn("#эндуро", results[0]["desc_text"])

    def test_telegram_preserves_tail_when_long_paragraph_is_truncated(self):
        markup = '''
          <div class="tgme_widget_message_wrap">
            <div data-post="sukko_enduro/886">
              <a class="tgme_widget_message_photo_wrap" style="background-image:url('https://cdn4.telesco.pe/file/p1.jpg')"></a>
              <div class="tgme_widget_message_text">Приехали на фабрику, где собирают моторки BS — и там как раз новое сцепление: диски смыкаются конусным приводом, а не пружинами. Чем выше обороты, тем сильнее центробежная сила.<br/>Нам установили это сцепление для теста.</div>
              <time datetime="2026-12-05T14:27:50+00:00"></time>
            </div>
          </div>
          <div class="tgme_widget_message_wrap">
            <div data-post="sukko_enduro/885">
              <a class="tgme_widget_message_photo_wrap" style="background-image:url('https://cdn4.telesco.pe/file/p2.jpg')"></a>
              <div class="tgme_widget_message_text">Как прошла эта гонка?<br/>Изначально планировали в горах снимать слоумо, прыжки не большие, прохождение камней и бревен на трассе хард-эндуро. Но всё получилось на просёлочной дороге.<br/>Потому что большинство клиентов ездят именно так.</div>
              <time datetime="2026-12-05T07:04:22+00:00"></time>
            </div>
          </div>
          <div class="tgme_widget_message_wrap">
            <div data-post="mfr_ru_official/3696">
              <a class="tgme_widget_message_photo_wrap" style="background-image:url('https://cdn4.telesco.pe/file/p3.jpg')"></a>
              <div class="tgme_widget_message_text">В Москве прошёл образовательный семинар «Архитектура победы» от МФР. Тренеры и спортсмены эндуро обсудили подготовку к сезону 2027 года и регламент соревнований.<br/>Участники обменялись опытом на практических сессиях.</div>
              <time datetime="2026-11-26T10:03:00+00:00"></time>
            </div>
          </div>'''
        results = server._parse_telegram_channel(markup, "sukko_enduro", "Sukko-Enduro", "ru_scene", "РФ-сцена", min_chars=150)
        by_link = {item["link"]: item for item in results}

        p886 = by_link["https://t.me/sukko_enduro/886"]
        self.assertTrue(p886["title_raw"].endswith("…"))
        self.assertIn("конусным приводом, а не пружинами", p886["desc_text"])
        self.assertIn("Нам установили это сцепление для теста.", p886["desc_text"])

        p885 = by_link["https://t.me/sukko_enduro/885"]
        self.assertTrue(p885["title_raw"].endswith("…"))
        self.assertIn("Изначально планировали в горах снимать слоумо", p885["desc_text"])
        self.assertIn("Потому что большинство клиентов ездят именно так.", p885["desc_text"])

        p3696 = by_link["https://t.me/mfr_ru_official/3696"]
        self.assertEqual(p3696["title_raw"], "В Москве прошёл образовательный семинар «Архитектура победы» от МФР.")
        self.assertIn("Тренеры и спортсмены эндуро обсудили подготовку к сезону 2027 года", p3696["desc_text"])
        self.assertIn("Участники обменялись опытом", p3696["desc_text"])

    def test_select_balanced_news_reserves_ru_scene_representation(self):
        foreign = [
            {"id": f"live_endurode_{i:020d}", "category": "tournaments", "publishedIso": f"2026-12-06T{i % 24:02d}:00:00Z"}
            for i in range(40)
        ]
        russian = [
            {"id": f"live_allmotomx_{i:020d}", "category": "ru_scene", "publishedIso": f"2026-11-{10 + i:02d}T10:00:00Z"}
            for i in range(18)
        ]
        selected = server._select_balanced_news(foreign + russian, limit=40, min_ru=16)
        self.assertEqual(len(selected), 40)
        self.assertEqual(sum(1 for item in selected if item["category"] == "ru_scene"), 16)
        self.assertEqual(selected, sorted(selected, key=lambda x: x["publishedIso"], reverse=True))

    def test_normalize_image_url_encodes_cyrillic_and_spaces(self):
        url = server._normalize_image_url("/upload/номера 2027.webp", "https://www.mfr.ru/news/")
        self.assertEqual(url, "https://www.mfr.ru/upload/%D0%BD%D0%BE%D0%BC%D0%B5%D1%80%D0%B0%202027.webp")

    def test_russian_rss_accepts_offroad_motorcycles_phrase(self):
        feed = next(feed for feed in server.LIVE_NEWS_FEEDS if feed[0] == "Мотосалон №1")
        rss = """<rss><channel>
          <item><title>Zero отзывает тысячи внедорожных мотоциклов из-за ошибки ПО</title>
            <link>https://news.msn1.ru/zero-offroad-recall/</link>
            <pubDate>Fri, 05 Dec 2026 10:00:00 +0000</pubDate></item>
        </channel></rss>"""
        with patch.object(server.urllib.request, "urlopen", return_value=io.BytesIO(rss.encode())):
            results = server._parse_rss_raw_entries(*feed)
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]["link"], "https://news.msn1.ru/zero-offroad-recall/")

    def test_get_image_dimensions_supports_jpeg_png_webp_and_gif(self):
        self.assertEqual(server._get_image_dimensions(_make_jpeg(1200, 800)), (1200, 800))
        self.assertEqual(server._get_image_dimensions(_make_png(1024, 682)), (1024, 682))
        self.assertEqual(server._get_image_dimensions(_make_webp_vp8x(1280, 720)), (1280, 720))
        self.assertEqual(server._get_image_dimensions(_make_webp_vp8l(960, 540)), (960, 540))
        self.assertEqual(server._get_image_dimensions(_make_webp_vp8(800, 533)), (800, 533))
        self.assertEqual(server._get_image_dimensions(_make_gif(640, 480)), (640, 480))
        self.assertIsNone(server._get_image_dimensions(b"not an image"))

    def test_is_acceptable_image_enforces_hd_dimensions_bytes_and_aspect_ratio(self):
        self.assertTrue(server._is_acceptable_image(_make_jpeg(1200, 800, 30000)))
        self.assertTrue(server._is_acceptable_image(_make_png(690, 517, 25000)))
        self.assertTrue(server._is_acceptable_image(_make_jpeg(640, 800, 25000)))  # AR=0.80 OK
        self.assertFalse(server._is_acceptable_image(_make_jpeg(1200, 800, 8000)))  # <15KB
        self.assertFalse(server._is_acceptable_image(_make_webp_vp8x(400, 300, 29000)))  # width < 640
        self.assertFalse(server._is_acceptable_image(_make_webp_vp8x(550, 380, 40000)))  # RGP preview
        self.assertFalse(server._is_acceptable_image(_make_jpeg(640, 320, 25000)))  # height < 360
        self.assertFalse(server._is_acceptable_image(_make_jpeg(180, 320, 20000)))  # TG video thumb
        self.assertFalse(server._is_acceptable_image(_make_jpeg(566, 800, 30000)))  # portrait < 640 & AR<0.72

    def test_image_upgrades_decode_enduro21_cloudfront_and_strip_wp_resize_suffix(self):
        token = base64.urlsafe_b64encode(b"s3_public/images/2026/superenduro-2026-(2)-2.jpg").decode("ascii").rstrip("=")
        glide = f"https://enduro21.com/en/img/asset/{token}/superenduro-2026-(2)-2.jpg?p=grid_item&s=abc"
        candidates = server._expand_image_candidates([glide])
        self.assertEqual(candidates[0], "https://d2bwdw1gayom4d.cloudfront.net/images/2026/superenduro-2026-(2)-2.jpg")
        self.assertEqual(candidates[1], glide)

        wp_thumb = "https://www.enduro.de/wp-content/uploads/2026/12/race-400x300.jpg"
        wp_candidates = server._expand_image_candidates([wp_thumb])
        self.assertEqual(wp_candidates, [
            "https://www.enduro.de/wp-content/uploads/2026/12/race.jpg",
            wp_thumb,
        ])

    def test_telegram_rejects_video_thumbs_and_app_tour_promos(self):
        long_body = "Длинный подробный разбор подвески эндуро-мотоцикла перед зимним сезоном в лесу и горах. " * 3
        markup = f'''
          <div class="tgme_widget_message_wrap">
            <div data-post="sukko_enduro/886">
              <i class="tgme_widget_message_video_thumb" style="background-image:url('https://cdn4.telesco.pe/file/thumb.jpg')"></i>
              <div class="tgme_widget_message_text">{long_body}</div>
              <time datetime="2026-12-06T12:00:00+00:00"></time>
            </div>
          </div>
          <div class="tgme_widget_message_wrap">
            <div data-post="vseenduro/4675">
              <a class="tgme_widget_message_photo_wrap" style="background-image:url('https://cdn4.telesco.pe/file/tour.jpg')"></a>
              <div class="tgme_widget_message_text">Фильм о поездке в Небуг. Тур Ерино родео доступен в приложении Еnduro.Family. {long_body}</div>
              <time datetime="2026-12-06T12:10:00+00:00"></time>
            </div>
          </div>
          <div class="tgme_widget_message_wrap">
            <div data-post="mfr_ru_official/3700">
              <a class="tgme_widget_message_photo_wrap" style="background-image:url('https://cdn4.telesco.pe/file/clean.jpg')"></a>
              <div class="tgme_widget_message_text">Календарь чемпионата России по хард-эндуро на 2027 год утверждён комиссией МФР. {long_body}</div>
              <time datetime="2026-12-06T12:20:00+00:00"></time>
            </div>
          </div>'''
        results = server._parse_telegram_channel(markup, "mfr_ru_official", "МФР", "ru_scene", "РФ-сцена", min_chars=150)
        by_link = {item["link"]: item for item in results}
        self.assertEqual(set(by_link.keys()), {"https://t.me/mfr_ru_official/3700", "https://t.me/sukko_enduro/886"})
        self.assertEqual(by_link["https://t.me/sukko_enduro/886"]["img_candidates"], [])
        self.assertEqual(by_link["https://t.me/mfr_ru_official/3700"]["img_candidates"], ["https://cdn4.telesco.pe/file/clean.jpg"])

    def test_promo_filters_reject_enduro_de_guides_tours_and_gift_guides(self):
        feed = next(feed for feed in server.LIVE_NEWS_FEEDS if feed[0] == "Enduro.de")
        posts = [
            {
                "link": "https://www.enduro.de/enduro-de-enduro-reisen-touren-finden-100199/",
                "date_gmt": "2026-12-06T10:00:00",
                "title": {"rendered": "Enduro-Reisen finden – so vergleichst du geführte Touren"},
                "excerpt": {"rendered": "<p>Angebote auf Enduro.de.</p>"},
            },
            {
                "link": "https://www.enduro.de/enduro-tour-brasilien-powerride-brazil-jungle-enduro-2027-101093/",
                "date_gmt": "2026-12-06T09:00:00",
                "title": {"rendered": "Enduro-Tour in Brasilien mit Powerride: Brazil Jungle Enduro 2027"},
                "excerpt": {"rendered": "<p>Fünf geführte Touren, KTM-Mietenduro, sieben Nächte.</p>"},
            },
            {
                "link": "https://www.enduro.de/superenduro-wm-2026-2027-billy-bolt-siegt-101120/",
                "date_gmt": "2026-12-06T08:00:00",
                "title": {"rendered": "SuperEnduro WM 2026/2027: Billy Bolt siegt zum Auftakt"},
                "excerpt": {"rendered": "<p>[vc_row][vc_column_text]Auftaktsieg in Polen.[/vc_column_text][/vc_row]</p>"},
                "_embedded": {"wp:featuredmedia": [{"source_url": "https://www.enduro.de/wp-content/uploads/bolt.jpg"}]},
            },
        ]
        with patch.object(server.urllib.request, "urlopen", return_value=io.BytesIO(json.dumps(posts).encode())):
            results = server._parse_publisher_posts(*feed)
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]["link"], "https://www.enduro.de/superenduro-wm-2026-2027-billy-bolt-siegt-101120/")
        self.assertEqual(results[0]["desc_text"], "Auftaktsieg in Polen.")

        self.assertTrue(server._is_promo_or_ad(
            "https://www.advpulse.com/adv-news/gift-ideas-for-adventure-riders-2026/",
            "10 Great Adventure Rider Gifts For The 2026 Holiday Season",
            "",
        ))
        self.assertTrue(server._is_promo_or_ad(
            "https://dirtbikemagazine.com/works-connection-black-friday-sale-30-off-in-stock-parts/",
            "Works Connection Black Friday Sale: 30% Off In-Stock Parts",
            "",
        ))
        self.assertFalse(server._is_promo_or_ad(
            "https://www.advpulse.com/adv-news/yamaha-tenere-700-rally-2027/",
            "Yamaha Unveils 2027 Tenere 700 Rally Edition",
            "Long-travel suspension and upgraded rally navigation tower.",
        ))

    def test_export_news_purges_previous_promos_and_low_res_covers(self):
        hd_bytes = _make_jpeg(1200, 800, 30000)
        hd_digest = hashlib.sha256(hd_bytes).hexdigest()[:12]
        hd_cover = f"./assets/live-news/live_enduro21_00000000000000000001-{hd_digest}.jpg"

        low_bytes = _make_jpeg(180, 320, 20000)
        low_digest = hashlib.sha256(low_bytes).hexdigest()[:12]
        low_cover = f"./assets/live-news/live_tgsukko_00000000000000000002-{low_digest}.jpg"

        previous = [
            {
                "id": "live_enduro21_00000000000000000001",
                "title": "Чистая HD-новость",
                "category": "new_bikes",
                "publishedIso": "2026-12-06T12:00:00Z",
                "image": hd_cover,
                "images": [hd_cover],
                "sources": [{"name": "Enduro21", "url": "https://enduro21.com/en/news/clean-hd"}],
            },
            {
                "id": "live_endurode_00000000000000000099",
                "title": "Поиск эндуро-путешествий — как сравнить туры с гидом",
                "category": "tournaments",
                "publishedIso": "2026-12-06T11:00:00Z",
                "image": hd_cover,
                "images": [hd_cover],
                "sources": [{"name": "Enduro.de", "url": "https://www.enduro.de/enduro-de-enduro-reisen-touren-finden-100199/"}],
            },
            {
                "id": "live_tgsukko_00000000000000000002",
                "title": "Мыльная карточка из видео",
                "category": "ru_scene",
                "publishedIso": "2026-12-06T10:00:00Z",
                "image": low_cover,
                "images": [low_cover],
                "sources": [{"name": "Sukko-Enduro", "url": "https://t.me/sukko_enduro/886"}],
            },
        ]

        def fake_urlopen(url, timeout=8):
            target = url.full_url if hasattr(url, "full_url") else str(url)
            if hd_digest in target:
                return io.BytesIO(hd_bytes)
            if low_digest in target:
                return io.BytesIO(low_bytes)
            raise OSError(f"unexpected url: {target}")

        with TemporaryDirectory() as folder, \
                patch.object(server, "_read_previous_news", return_value=previous), \
                patch.object(server.urllib.request, "urlopen", side_effect=fake_urlopen), \
                patch.object(server, "fetch_live_news", return_value=[]) as mocked_fetch:
            output = Path(folder) / "live-news.json"
            server.export_news(output, "https://example.test/assets/live-news.json")
            snapshot = json.loads(output.read_text(encoding="utf-8"))
            self.assertEqual([item["id"] for item in snapshot["items"]], ["live_enduro21_00000000000000000001"])
            # Only the surviving HD item is in skip_ids; dropped low-res/promo IDs can be re-fetched if upgraded.
            self.assertEqual(mocked_fetch.call_args.kwargs["skip_ids"], {"live_enduro21_00000000000000000001"})
            written_files = [p.name for p in (Path(folder) / "live-news").iterdir()]
            self.assertEqual(written_files, [f"live_enduro21_00000000000000000001-{hd_digest}.jpg"])

    def test_extract_paragraphs_from_html_strips_shortcodes_junk_and_preserves_breaks(self):
        markup = """
        <style>.banner { color: red; }</style>
        <script>console.log('ignored');</script>
        <nav><p>Главная / Новости / Эндуро</p></nav>
        [vc_row][vc_column][vc_column_text]
        <p>We use cookies to keep the site working and improve your experience. Cookie policy | Privacy policy</p>
        <p>Первая полноценная часть отчёта о новом мотоцикле KTM 300 EXC с обновлённой подвеской WP XACT &amp; рамой.</p>
        <p>Ок.</p>
        <p>Первая полноценная часть отчёта о новом мотоцикле KTM 300 EXC с обновлённой подвеской WP XACT &amp; рамой.</p>
        <div>Второй абзац описывает настройку впрыска TBI на скользких подъёмах и длинных лесных спецучастках.<br/><br/>
        Третий абзац раскрывает комплектацию Hardenduro с CNC-траверсами и вентилятором охлаждения. […]</div>
        <p class="article-inline-related">Читайте также: Обзор нового турэндуро 2027 года</p>
        <p>Subscribe to our newsletter for weekly offroad updates.</p>
        [/vc_column_text][/vc_column][/vc_row]
        <footer><p>All rights reserved 2026.</p></footer>
        """
        paragraphs = server._extract_paragraphs_from_html(markup)
        self.assertEqual(len(paragraphs), 3)
        self.assertIn("KTM 300 EXC", paragraphs[0])
        self.assertIn("WP XACT & рамой", paragraphs[0])
        self.assertIn("настройку впрыска TBI", paragraphs[1])
        self.assertIn("CNC-траверсами", paragraphs[2])
        self.assertFalse(paragraphs[2].endswith("[…]"))
        joined = " ".join(paragraphs)
        self.assertNotIn("cookies", joined.lower())
        self.assertNotIn("vc_row", joined.lower())
        self.assertNotIn("Читайте также", joined)
        self.assertNotIn("newsletter", joined.lower())
        self.assertNotIn("All rights reserved", joined)

    def test_enduro_de_strips_leading_style_tag_before_json_and_extracts_content(self):
        feed = next(feed for feed in server.LIVE_NEWS_FEEDS if feed[0] == "Enduro.de")
        post = {
            "link": "https://www.enduro.de/hard-enduro-wm-2027-auftakt-102500/",
            "date_gmt": "2026-12-10T10:00:00",
            "title": {"rendered": "Hard Enduro WM 2027: Auftakt in Portugal"},
            "excerpt": {"rendered": "<p>Kurzer Auszug [&hellip;]</p>"},
            "content": {
                "rendered": (
                    "<p>Die Hard Enduro Weltmeisterschaft startet 2027 erneut beim Extreme XL Lagares in Portugal mit starkem Teilnehmerfeld.</p>"
                    "<p>Neben den klassischen Zweitakt-Klassen geht erstmals der neue FIM Adventure World Cup für Zweizylinder an den Start.</p>"
                    "<p>Die Veranstalter erwarten über dreihundert Starter aus zwanzig Nationen auf der technisch anspruchsvollen Strecke.</p>"
                )
            },
            "_embedded": {"wp:featuredmedia": [{"source_url": "https://www.enduro.de/wp-content/uploads/2026/12/lagares.jpg"}]},
        }
        prefixed_payload = (
            "<style>.endur-parallax-container { position: relative; display: block; }</style>\n"
            + json.dumps([post])
        ).encode("utf-8")
        with patch.object(server.urllib.request, "urlopen", return_value=io.BytesIO(prefixed_payload)) as open_url:
            results = server._parse_publisher_posts(*feed)
        self.assertIn(",content,", open_url.call_args.args[0].full_url)
        self.assertEqual(len(results), 1)
        self.assertEqual(len(results[0]["paragraphs"]), 3)
        self.assertIn("Extreme XL Lagares", results[0]["paragraphs"][0])
        self.assertIn("FIM Adventure World Cup", results[0]["paragraphs"][1])

    def test_publisher_posts_falls_back_to_excerpt_when_content_response_is_broken(self):
        feed = next(feed for feed in server.LIVE_NEWS_FEEDS if feed[0] == "Dirt Hub")
        fallback_post = {
            "link": "https://www.dirthub.co.uk/enduro-preview-2027/",
            "date_gmt": "2026-12-10T09:00:00",
            "title": {"rendered": "Enduro Preview 2027"},
            "excerpt": {"rendered": "<p>Full season preview for British enduro teams ahead of round one.</p>"},
        }
        calls = []

        def fake_urlopen(req, timeout=8):
            calls.append(req.full_url)
            if ",content," in req.full_url:
                return io.BytesIO(b"<html>broken plugin output without json</html>")
            return io.BytesIO(json.dumps([fallback_post]).encode("utf-8"))

        with patch.object(server.urllib.request, "urlopen", side_effect=fake_urlopen):
            results = server._parse_publisher_posts(*feed)
        self.assertEqual(len(calls), 2)
        self.assertIn(",content,", calls[0])
        self.assertNotIn(",content,", calls[1])
        self.assertEqual(results[0]["paragraphs"], ["Full season preview for British enduro teams ahead of round one."])

    def test_article_page_extraction_handles_enduro21_allmoto_msn1_and_motogonki(self):
        enduro21_html = """
        <html><body>
          <p>We use cookies to keep the site working and improve your experience. Cookie policy | Privacy policy</p>
          <div class="mx-auto prose prose-stone">
            <div class="prose">
              <p>The new FIM Adventure World Cup is reserved for motorcycles with two or more cylinders and 450cc minimum displacement.</p>
            </div>
            <aside aria-label="Advertisement"><p>Buy new boots on sale right now with promo code!</p></aside>
            <div class="prose">
              <p>Riders like Pol Tarres and Mario Roman already proved twin-cylinder adventure bikes can tackle hard enduro terrain.</p>
              <p>Four European rounds are confirmed for the inaugural 2027 calendar starting in Portugal and finishing in Spain.</p>
            </div>
          </div>
        </body></html>
        """
        e21_pars = server._extract_article_paragraphs_from_page(enduro21_html)
        self.assertEqual(len(e21_pars), 3)
        self.assertIn("FIM Adventure World Cup", e21_pars[0])
        self.assertIn("Pol Tarres", e21_pars[1])
        self.assertNotIn("cookies", " ".join(e21_pars).lower())
        self.assertNotIn("Buy new boots", " ".join(e21_pars))

        all_moto_html = """
        <html><body><main>
          <header class="news-article-header">
            <p class="news-article-lead">Трансляции сезона MXGP показали в 105 странах. По оценке Nielsen Sports, аудитория составила 48 млн.</p>
          </header>
          <div class="news-article-body">
            <p>Итоги телевизионного охвата Infront Moto Racing опубликовала 9 декабря. В исследование вошли все этапы чемпионата мира и Мотокросс наций.</p>
            <p>Отдельно промоутер отметил рост аудитории на азиатских этапах и высокий интерес к новым заводским командам в классе MXGP.</p>
          </div>
        </main></body></html>
        """
        am_pars = server._extract_article_paragraphs_from_page(all_moto_html)
        self.assertEqual(len(am_pars), 3)
        self.assertIn("105 странах", am_pars[0])
        self.assertIn("Infront Moto Racing", am_pars[1])
        self.assertIn("росту" if False else "рост аудитории", am_pars[2])

        msn1_html = """
        <html><body><main>
          <article class="article">
            <p class="article-lead">Британский стартап Rippco Industries представил внедорожный мотоцикл Baja, который поставляется без двигателя.</p>
            <p class="article-opening">Модель вдохновлена классическими эндуро 1970-х годов и рассчитана на установку доступного горизонтального мотора.</p>
            <p class="article-inline-related">Читайте также: Новый Triumph для бездорожья</p>
            <p>Поставки серийных комплектов запланированы на 2027 год по ориентировочной цене 1850 долларов без силовой установки.</p>
          </article>
          <article class="related-card"><p>Короткая карточка другой новости.</p></article>
        </main></body></html>
        """
        msn1_pars = server._extract_article_paragraphs_from_page(msn1_html)
        self.assertEqual(len(msn1_pars), 3)
        self.assertNotIn("Читайте также", " ".join(msn1_pars))
        self.assertNotIn("Короткая карточка", " ".join(msn1_pars))

        motogonki_html = """
        <html><body>
          <p class="artp">МОТОГОНКИ.РУ, 11 декабря 2026 - Роман Фебвре получил перелом левой лопатки при падении на тренировке с Ducati в Испании.</p>
          <p class="artp">Операцию по фиксации сустава провёл известный итальянский хирург, установив две титановые пластины.</p>
          <p class="artp">Восстановление займёт несколько недель, после чего чемпион мира планирует вернуться к зимним тестам.</p>
          <p>Все содержащиеся на cайте сведения носят исключительно информационный характер. Информация о товарах не является публичной офертой.</p>
        </body></html>
        """
        mg_pars = server._extract_article_paragraphs_from_page(motogonki_html)
        self.assertEqual(len(mg_pars), 3)
        self.assertNotIn("публичной офертой", " ".join(mg_pars))

    def test_rss_and_rss_bridge_prefer_full_content_and_rgpmx_telegram_keep_paragraphs(self):
        feed = next(feed for feed in server.LIVE_NEWS_FEEDS if feed[0] == "Zona Enduro")
        rss = """<rss xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel>
          <item>
            <title>Hard Enduro World Cup 2027 announced</title>
            <link>https://zonaenduro.ro/hard-enduro-world-cup-2027/</link>
            <pubDate>Thu, 10 Dec 2026 10:00:00 +0000</pubDate>
            <description><![CDATA[<p>Short teaser […]</p>]]></description>
            <content:encoded><![CDATA[
              <p>First full paragraph covering the new Hard Enduro Adventure World Cup format for 2027.</p>
              <p>Second full paragraph detailing the 450cc twin-cylinder and 175kg minimum weight rules.</p>
            ]]></content:encoded>
          </item>
        </channel></rss>"""
        with patch.object(server.urllib.request, "urlopen", return_value=io.BytesIO(rss.encode())):
            rss_items = server._parse_rss_raw_entries(*feed)
        self.assertEqual(len(rss_items[0]["paragraphs"]), 2)
        self.assertIn("175kg minimum weight", rss_items[0]["paragraphs"][1])

        bridge_payload = {
            "status": "ok",
            "items": [{
                "title": "Hard Enduro World Cup 2027 announced",
                "link": "https://zonaenduro.ro/hard-enduro-world-cup-2027/",
                "pubDate": "2026-12-10 10:00:00",
                "description": "<p>Short teaser…</p>",
                "content": "<p>Paragraph one from rss2json content field about Hard Enduro racing.</p><p>Paragraph two with full calendar details in Portugal and Spain.</p>",
                "thumbnail": "https://zonaenduro.ro/img/cover.jpg",
            }],
        }
        with patch.object(server.urllib.request, "urlopen", return_value=io.BytesIO(json.dumps(bridge_payload).encode())):
            bridge_items = server._parse_rss_bridge(*feed)
        self.assertEqual(len(bridge_items[0]["paragraphs"]), 2)
        self.assertIn("Portugal and Spain", bridge_items[0]["paragraphs"][1])

        rgp_payload = {
            "data": [{
                "id": 500,
                "date_created": "2026-12-08T10:00:00Z",
                "title": "Итоги сезона чемпионата России по мотокроссу",
                "preview": "img-500",
                "description": "<p>Первый абзац подробного отчёта о финальном этапе чемпионата России по мотокроссу.</p><p>Второй абзац о победителях в классах 125 и 250 куб. см и планах на следующий сезон.</p>",
            }]
        }
        rgp_items = server._parse_rgpmx_payload(rgp_payload, "RGP MX", "ru_scene", "РФ-сцена")
        self.assertEqual(len(rgp_items[0]["paragraphs"]), 2)

        tg_markup = """
        <div class="tgme_widget_message_wrap">
          <div data-post="mfr_ru_official/4001">
            <a class="tgme_widget_message_photo_wrap" style="background-image:url('https://cdn4.telesco.pe/file/mfr.jpg')"></a>
            <div class="tgme_widget_message_text">Итоги комиссии эндуро МФР<br/><br/>Комиссия утвердила обновлённый календарь чемпионата России по хард-эндуро на 2027 год с шестью этапами в разных регионах страны.<br/><br/>Особое внимание уделено безопасности трасс и расширению юниорского зачёта для молодых спортсменов.</div>
            <time datetime="2026-12-09T12:00:00+00:00"></time>
          </div>
        </div>"""
        tg_items = server._parse_telegram_channel(tg_markup, "mfr_ru_official", "МФР", "ru_scene", "РФ-сцена", min_chars=150)
        self.assertEqual(len(tg_items), 1)
        self.assertEqual(len(tg_items[0]["paragraphs"]), 2)

    def test_build_localized_news_item_translates_paragraphs_without_duplicating_summary(self):
        raw = {
            "id": "live_enduro21_1234567890abcdef1234",
            "feed_name": "Enduro21",
            "category": "new_bikes",
            "category_label": "Новые байки",
            "title_raw": "KTM unveils 2027 300 EXC Hardenduro",
            "link": "https://enduro21.com/en/news/ktm-2027-300-exc",
            "pub_raw": "2026-12-10T10:00:00Z",
            "desc_text": "",
            "paragraphs": [],
            "needs_article_fetch": True,
            "img_candidates": ["https://d2bwdw1gayom4d.cloudfront.net/images/ktm.jpg"],
        }
        fetched_en = [
            "KTM has revealed the updated 2027 300 EXC Hardenduro with revised TBI fuel mapping for smoother low-end traction on wet roots and technical climbs.",
            "The closed-cartridge WP XACT 48mm fork receives new base valve settings that improve comfort over small rocks while retaining bottoming resistance.",
            "Factory protection parts including CNC triple clamps, radiator fan, skid plate and pull straps come fitted as standard equipment.",
            "Dealers across Europe will start receiving the first units in early spring ahead of the opening FIM Hard Enduro World Championship round.",
        ]
        translations = {
            "KTM unveils 2027 300 EXC Hardenduro": "KTM представила 300 EXC Hardenduro 2027 года",
            fetched_en[0]: "KTM показала обновлённый 300 EXC Hardenduro 2027 года с переработанными топливными картами TBI для ровной тяги на низах. Инженеры убрали резкий подхват на мокрых корнях и скользких подъёмах.",
            fetched_en[1]: "Закрытокартриджная вилка WP XACT 48 мм получила новые настройки клапанов для лучшей отработки мелких камней без потери энергоёмкости.",
            fetched_en[2]: "В заводскую комплектацию сразу входят CNC-траверсы, вентилятор радиатора, защита картера и ремни вытаскивания.",
            fetched_en[3]: "Первые товарные мотоциклы поступят к европейским дилерам ранней весной перед стартом чемпионата мира по хард-эндуро.",
        }

        def fake_translate(text, source_language=None):
            if "\n\n" in text:
                parts = [translations.get(p, "Перевод: " + p) for p in text.split("\n\n")]
                return "\n\n".join(parts)
            return translations.get(text, "Перевод: " + text)

        with patch.object(server, "_fetch_article_paragraphs", return_value=fetched_en), \
                patch.object(server, "_prepare_moto_translation", side_effect=lambda t, h, *args: t), \
                patch.object(server, "translate_to_ru", side_effect=fake_translate), \
                patch.object(server, "_resolve_verified_image_url", return_value="https://d2bwdw1gayom4d.cloudfront.net/images/ktm.jpg"):
            item = server._build_localized_news_item(raw)

        self.assertIsNotNone(item)
        self.assertEqual(len(item["fullText"]), 4)
        self.assertEqual(len(item["summary"]), 1)
        self.assertLessEqual(len(item["summary"][0]), 230)
        self.assertNotEqual(item["summary"], item["fullText"])
        self.assertNotIn("Свежий материал из ленты", " ".join(item["summary"] + item["fullText"]))

    def test_export_news_backfills_thin_previous_items_and_preserves_id_and_cover(self):
        hd_bytes = _make_jpeg(1200, 800, 30000)
        hd_digest = hashlib.sha256(hd_bytes).hexdigest()[:12]
        stub_cover = f"./assets/live-news/live_enduro21_00000000000000000010-{hd_digest}.jpg"
        dup_cover = f"./assets/live-news/live_allmotomx_00000000000000000020-{hd_digest}.jpg"

        previous = [
            {
                "id": "live_enduro21_00000000000000000010",
                "title": "Кубок мира по турэндуро стартует в 2027 году",
                "category": "new_bikes",
                "categoryLabel": "Новые байки",
                "region": "Мир",
                "published": "10 дек 2026",
                "publishedIso": "2026-12-10T10:00:00Z",
                "image": stub_cover,
                "images": [stub_cover],
                "summary": ["Свежий материал из ленты Enduro21: Кубок мира по турэндуро стартует в 2027 году."],
                "fullText": ["Свежий материал из ленты Enduro21: Кубок мира по турэндуро стартует в 2027 году."],
                "sources": [{"name": "Enduro21", "url": "https://enduro21.com/en/news/adventure-cup-2027"}],
            },
            {
                "id": "live_allmotomx_00000000000000000020",
                "title": "FIM обновила регламент эндуро на 2027 год",
                "category": "ru_scene",
                "categoryLabel": "РФ-сцена",
                "region": "РФ",
                "published": "09 дек 2026",
                "publishedIso": "2026-12-09T09:00:00Z",
                "image": dup_cover,
                "images": [dup_cover],
                "summary": ["Короткий дублированный лид."],
                "fullText": ["Короткий дублированный лид."],
                "sources": [{"name": "All-Moto-MX", "url": "https://all-moto-mx.ru/news/fim-enduro-2027/"}],
            },
        ]

        # First item gets upgraded via live feed re-scrape; second item is NOT in live feed and gets direct backfill!
        refreshed_from_feed = [{
            "id": "live_enduro21_00000000000000000010",
            "title": "Другой перевод заголовка",
            "category": "new_bikes",
            "categoryLabel": "Новые байки",
            "region": "Мир",
            "published": "11 дек 2026",
            "publishedIso": "2026-12-11T10:00:00Z",
            "image": "",
            "images": [],
            "summary": ["Новый Кубок мира FIM по турэндуро пройдёт в четыре этапа в 2027 году."],
            "fullText": [
                "Новый Кубок мира FIM по турэндуро пройдёт в четыре этапа в 2027 году и объединит тяжёлые двухцилиндровые байки.",
                "К участию допускаются серийные мотоциклы объёмом от 450 куб. см и сухой массой не менее 175 кг.",
                "Сезон откроется гонкой в Португалии и завершится финалом в Испании осенью 2027 года.",
            ],
            "sources": [{"name": "Enduro21", "url": "https://enduro21.com/en/news/adventure-cup-2027"}],
        }]

        backfill_all_moto_pars = [
            "Международная мотоциклетная федерация FIM утвердила технические требования для всех классов эндуро и хард-эндуро на сезон 2027 года.",
            "Главные изменения коснулись уровня шума выхлопных систем, электронного хронометража и обязательной экипировки участников.",
            "Национальные федерации уже получили обновлённый пакет правил для подготовки региональных чемпионатов.",
        ]

        def fake_urlopen(url, timeout=8):
            target = url.full_url if hasattr(url, "full_url") else str(url)
            if hd_digest in target:
                return io.BytesIO(hd_bytes)
            raise OSError(f"unexpected url: {target}")

        with TemporaryDirectory() as folder, \
                patch.object(server, "_read_previous_news", return_value=previous), \
                patch.object(server.urllib.request, "urlopen", side_effect=fake_urlopen), \
                patch.object(server, "fetch_live_news", return_value=refreshed_from_feed) as mocked_fetch, \
                patch.object(server, "_fetch_article_paragraphs", return_value=backfill_all_moto_pars):
            output = Path(folder) / "live-news.json"
            server.export_news(output, "https://example.test/assets/live-news.json")
            snapshot = json.loads(output.read_text(encoding="utf-8"))

        # Neither thin item should be skipped during fetch_live_news
        self.assertEqual(mocked_fetch.call_args.kwargs["skip_ids"], set())
        self.assertEqual(
            mocked_fetch.call_args.kwargs["reuse_image_ids"],
            {"live_enduro21_00000000000000000010", "live_allmotomx_00000000000000000020"},
        )

        by_id = {item["id"]: item for item in snapshot["items"]}
        e21 = by_id["live_enduro21_00000000000000000010"]
        self.assertEqual(e21["published"], "10 дек 2026")
        self.assertEqual(e21["publishedIso"], "2026-12-10T10:00:00Z")
        self.assertEqual(e21["image"], stub_cover)
        self.assertEqual(len(e21["fullText"]), 3)
        self.assertNotIn("Свежий материал из ленты", " ".join(e21["fullText"]))

        am = by_id["live_allmotomx_00000000000000000020"]
        self.assertEqual(am["published"], "09 дек 2026")
        self.assertEqual(am["publishedIso"], "2026-12-09T09:00:00Z")
        self.assertEqual(am["image"], dup_cover)
        self.assertEqual(len(am["fullText"]), 3)
        self.assertNotEqual(am["summary"], am["fullText"])


class ZonaPublicationTests(unittest.TestCase):
    def test_zona_editorial_cover_replaced_by_real_image(self):
        item = {"id":"live_zonaenduro_12345","title":"Билли Болт выиграл этап в Польше",
                "publishedIso":"2026-12-10T00:00:00Z","sources":[{"name":"Zona Enduro","url":"https://zonaenduro.ro/bolt/"}]}
        with TemporaryDirectory() as folder, patch.object(server,"fetch_live_news",return_value=[item]) as get:
            path=Path(folder)/"live-news.json"
            server.export_news(path)
            first=json.loads(path.read_text(encoding="utf-8"))["items"][0]
            self.assertEqual(first["coverKind"],"editorial")
            self.assertTrue(server._is_acceptable_image((path.parent/"live-news"/Path(first["image"]).name).read_bytes()))
            get.return_value=[dict(item,image="./api/img?url=https://zonaenduro.ro/bolt.jpg")]
            with patch.object(server,"fetch_proxied_image",return_value=("image/jpeg",_make_jpeg(840,560))):
                server.export_news(path,path.as_uri())
            self.assertNotIn(item["id"], get.call_args.kwargs["skip_ids"])
            updated=json.loads(path.read_text(encoding="utf-8"))["items"][0]
            self.assertNotEqual(updated.get("coverKind"),"editorial")
            self.assertTrue(updated["image"].endswith(".jpg"))

    def test_zona_outside_top_40_keeps_validated_file_and_survives_outage(self):
        image = _make_jpeg(840,560)
        def item(i):
            return {"id":f"live_zonaenduro_{i:020d}","image":"./api/img?url=https://zonaenduro.ro/wp-content/uploads/test.jpg",
                    "title":f"Результаты эндуро {i}","publishedIso":f"2026-12-{i:02}T00:00:00Z",
                    "sources":[{"name":"Zona Enduro","url":f"https://zonaenduro.ro/news-{i}/"}]}
        with TemporaryDirectory() as folder, patch.object(server,"fetch_live_news",return_value=[item(i) for i in range(1,15)]) as get, \
                patch.object(server,"fetch_proxied_image",return_value=("image/jpeg",image)), \
                patch.object(server,"_select_balanced_news",return_value=[]):
            path=Path(folder)/"live-news.json"
            server.export_news(path)
            first=json.loads(path.read_text(encoding="utf-8"))["zonaItems"]
            self.assertEqual(len(first),12)
            self.assertEqual(first[0]["id"],item(14)["id"])
            self.assertEqual((path.parent/"live-news"/Path(first[0]["image"]).name).read_bytes(),image)
            get.return_value=[]
            server.export_news(path,path.as_uri())
            self.assertEqual(json.loads(path.read_text(encoding="utf-8"))["zonaItems"],first)


class EditorialTests(unittest.TestCase):
    def test_ep03_categories(self):
        for title, expected in [("Бак Rtech для Yamaha Ténéré 700","gear_parts"),
                                ("Анонс гонки в Сочи","tournaments"),("Обзор KTM 300","new_bikes")]:
            item = {"title":title,"category":"other"}
            server.classify_news(item)
            self.assertEqual(item["category"],expected)
            item.update(manualCategory=True,category="custom")
            server.classify_news(item)
            self.assertEqual(item["category"],"custom")


class EP12NewsAndEdgeCasesTests(unittest.TestCase):
    def test_dakar_electric_bike_translates_as_motorcycle_without_breaking_bicycles(self):
        headline = "Graham Jarvis is doing the Dakar on an electric bike"
        self.assertEqual(
            server._prepare_moto_translation(headline, headline, "en"),
            "Graham Jarvis is doing the Dakar on an electric motorcycle",
        )
        rally_line = "Who cares about electric rally bikes in Dakar Mission 1000?"
        self.assertEqual(
            server._prepare_moto_translation(rally_line, headline, "en"),
            "Who cares about electric rally motorcycles in Dakar Mission 1000?",
        )
        with patch.object(
            server,
            "translate_to_ru",
            return_value="Грэм Джарвис участвует в Дакаре на электрическом велосипеде",
        ):
            repaired = server._translate_moto_news(headline, headline, "en")
        self.assertEqual(repaired, "Грэм Джарвис участвует в Дакаре на электрическом мотоцикле")

        # Настоящие велосипеды (MTB / UCI / e-bike / bicycle) не должны подменяться мотоциклами.
        for cycling_text in (
            "New e-bike unveiled for UCI MTB racing",
            "Mountain biking on a gravel bike",
            "Hard Enduro motorcycles and e-bikes share the trails",
            "Electric bicycle for city cycling",
        ):
            self.assertEqual(
                server._prepare_moto_translation(cycling_text, cycling_text, "en"),
                cycling_text,
            )

    def test_enduro21_article_body_provides_moto_context_when_index_desc_is_empty(self):
        raw = {
            "id": "live_enduro21_test_dakar_context",
            "feed_name": "Enduro21",
            "category": "new_bikes",
            "category_label": "Новые байки",
            "title_raw": "Graham Jarvis is doing the rally on an electric bike",
            "link": "https://enduro21.com/en/news/jarvis-electric-test",
            "pub_raw": "2026-12-22T10:00:00Z",
            "desc_text": "",
            "paragraphs": [],
            "needs_article_fetch": True,
            "img_candidates": ["https://d2bwdw1gayom4d.cloudfront.net/images/jarvis.jpg"],
        }
        fetched = [
            "Hard Enduro legend Graham Jarvis will race on an electric bike for Arctic Leopard.",
            "The rally project brings electric rally bikes to Mission 1000.",
        ]

        def fake_translate(text, source_language=None):
            if "\n\n" in text:
                return "\n\n".join(
                    [
                        "Легенда хард-эндуро Грэм Джарвис выступит на электрическом велосипеде за Arctic Leopard.",
                        "Раллийный проект выводит электрические раллийные велосипеды в Mission 1000.",
                    ]
                )
            return "Грэм Джарвис поедет ралли на электрическом велосипеде"

        with patch.object(server, "_fetch_article_paragraphs", return_value=fetched), \
                patch.object(server, "translate_to_ru", side_effect=fake_translate), \
                patch.object(server, "_resolve_verified_image_url", return_value="https://d2bwdw1gayom4d.cloudfront.net/images/jarvis.jpg"):
            item = server._build_localized_news_item(raw)

        self.assertIsNotNone(item)
        self.assertIn("мотоцикле", item["title"].lower())
        self.assertNotIn("велосипед", item["title"].lower())
        self.assertNotIn("велосипед", " ".join(item["fullText"]).lower())

    def test_glossary_overrides_apply_by_exact_id_without_affecting_neighbor_ids(self):
        cases = [
            ("live_enduro21_d0b8e0dbef2e574915a0", "Грэм Джарвис участвует в Дакаре на электрическом велосипеде", "электромотоцикле"),
            ("live_dirtbikemagazine_d528842403dd659b0f45", "ДВА УДАРА, ДВА РАЗНЫХ ЗВЕРЯ! СХЕМА FANTIC XE300 И YZ125 PRO", "Pro Circuit"),
            ("live_dirtbikemagazine_150ae2e56d4a9a074651", "FXR ВЫПУСКАЕТ РЕЛЕ HELIUM INFINITY И PODIUM 2027 ГОДА", "Podium Relay"),
            ("live_endurode_4a6d99caba876517a0be", "Молодежный Кубок Эндуро середины 2027 года", "Jugend Cup Mitte"),
            ("live_endurode_57459140a4ce2e90f472", "ПОЛО и Пирс: контракты на покупку подписаны", "POLO Motorrad"),
            ("live_dirthub_c20d06081419f291fc1f", "«Дикая и шерстистая схватка» 2026 года отменена", "Wild & Woolly Scramble"),
            ("live_dirtbikemagazine_a21b9fe21e31ed8cee99", "ЕЗДА НА BETA RX350 2027 ГОДА, ДВУХТАКТНЫЙ ДВИГАТЕЛЬ: ЗАВЕРШЕНИЕ", "The Wrap"),
        ]
        previous = []
        for idx, (item_id, broken_title, _) in enumerate(cases):
            previous.append({
                "id": item_id,
                "title": broken_title,
                "category": "new_bikes",
                "publishedIso": f"2026-12-20T10:{idx:02d}:00Z",
                "summary": ["Старый анонс"],
                "fullText": ["Старый текст"],
            })
            previous.append({
                "id": item_id + "0",
                "title": f"Соседняя новость {idx}",
                "category": "new_bikes",
                "publishedIso": f"2026-12-20T09:{idx:02d}:00Z",
                "summary": [f"Соседний анонс {idx}"],
                "fullText": [f"Соседний текст {idx}"],
            })

        with TemporaryDirectory() as folder, \
                patch.object(server, "_read_previous_news", return_value=previous), \
                patch.object(server, "fetch_live_news", return_value=[]):
            output = Path(folder) / "live-news.json"
            server.export_news(output, "https://example.test/assets/live-news.json")
            snapshot = json.loads(output.read_text(encoding="utf-8"))

        by_id = {item["id"]: item for item in snapshot["items"]}
        for idx, (item_id, _, expected_fragment) in enumerate(cases):
            self.assertIn(expected_fragment, by_id[item_id]["title"])
            self.assertNotIn("велосипед", by_id[item_id]["title"].lower())
            neighbor = by_id[item_id + "0"]
            self.assertEqual(neighbor["title"], f"Соседняя новость {idx}")
            self.assertEqual(neighbor["summary"], [f"Соседний анонс {idx}"])
        self.assertEqual(by_id["live_dirtbikemagazine_150ae2e56d4a9a074651"]["category"], "gear_parts")
        self.assertNotIn("Ближнего и Востока", by_id["live_endurode_4a6d99caba876517a0be"]["summary"][0])

    def test_rss_fallback_failure_does_not_report_fake_success(self):
        enduro_de = next(feed for feed in server.LIVE_NEWS_FEEDS if feed[0] == "Enduro.de")
        status = {}
        with patch.object(server, "LIVE_NEWS_FEEDS", (enduro_de,)), \
                patch.object(server, "_parse_publisher_posts", side_effect=OSError("wp-json down")), \
                patch.object(server, "_parse_rss_bridge", side_effect=ValueError("rss2json error")), \
                patch.object(server, "_parse_rss_raw_entries", side_effect=OSError("raw rss down")) as raw_rss:
            with self.assertRaises(SystemExit):
                server.fetch_live_news(force=True, require_source=True, source_status=status)
        raw_rss.assert_called_once()
        self.assertEqual(status, {"Enduro.de": False})

    def test_empty_and_corrupted_source_responses_fail_cleanly(self):
        feed = ("Test Feed", "https://example.test/feed/", "tournaments", "Турниры")
        with patch.object(server.urllib.request, "urlopen", return_value=io.BytesIO(b"")):
            with self.assertRaises(ET.ParseError):
                server._parse_rss_raw_entries(*feed)
        with patch.object(server.urllib.request, "urlopen", return_value=io.BytesIO(b"<rss><broken")):
            with self.assertRaises(ET.ParseError):
                server._parse_rss_raw_entries(*feed)
        with patch.object(server.urllib.request, "urlopen", return_value=io.BytesIO(b'{"status":"error"}')):
            with self.assertRaises(ValueError):
                server._parse_rss_bridge(*feed)
        with self.assertRaises(ValueError):
            server._parse_rgpmx_payload({"data": "corrupted"}, "RGP MX", "ru_scene", "РФ-сцена")
        with self.assertRaises(ValueError):
            server._parse_enduro21_index("<html><body>empty</body></html>", "https://enduro21.com/en", "Enduro21", "new_bikes", "Новые байки")
        with self.assertRaises(ValueError):
            server._parse_all_moto_mx_index("", "https://all-moto-mx.ru/news/", "All-Moto-MX", "ru_scene", "РФ-сцена")

        status = {}
        with patch.object(server, "LIVE_NEWS_FEEDS", (feed,)), \
                patch.object(server.urllib.request, "urlopen", return_value=io.BytesIO(b"not valid xml")):
            with self.assertRaises(SystemExit):
                server.fetch_live_news(force=True, require_source=True, source_status=status)
        self.assertEqual(status, {"Test Feed": False})

    def test_cover_download_failure_uses_og_fallback_and_drops_or_uses_zona_card(self):
        og_url = "https://example.test/og-cover.jpg"
        with patch.object(server, "fetch_proxied_image", side_effect=[None, ("image/jpeg", _make_jpeg(1000, 600))]) as fetch_img, \
                patch.object(server, "_fetch_og_image", return_value=og_url) as fetch_og:
            resolved = server._resolve_verified_image_url(["https://example.test/broken.jpg"], "https://example.test/post")
        self.assertEqual(resolved, og_url)
        fetch_og.assert_called_once_with("https://example.test/post")
        self.assertEqual(fetch_img.call_count, 2)

        base_raw = {
            "id": "live_enduro21_00000000000000000077",
            "feed_name": "Enduro21",
            "category": "new_bikes",
            "category_label": "Новые байки",
            "title_raw": "Новая новость без рабочей обложки",
            "link": "https://enduro21.com/en/news/no-cover",
            "pub_raw": "2026-12-22T12:00:00Z",
            "desc_text": "Подробный текст новости на русском языке для проверки отказа обложки.",
            "paragraphs": ["Подробный текст новости на русском языке для проверки отказа обложки."],
            "img_candidates": ["https://example.test/broken.jpg"],
        }
        with patch.object(server, "_fetch_article_paragraphs", return_value=[]), \
                patch.object(server, "_resolve_verified_image_url", return_value=None):
            no_cover_item = server._build_localized_news_item(base_raw)
            zona_raw = {
                **base_raw,
                "id": "live_zonaenduro_00000000000000000077",
                "feed_name": "Zona Enduro",
                "link": "https://zonaenduro.ro/no-cover/",
            }
            zona_item = server._build_localized_news_item(zona_raw)
        self.assertIsNotNone(no_cover_item)
        self.assertEqual(no_cover_item["image"], "")
        self.assertEqual(no_cover_item["images"], [])
        self.assertIsNotNone(zona_item)
        self.assertEqual(zona_item["image"], "")

        with TemporaryDirectory() as folder:
            output = Path(folder) / "live-news.json"
            with patch.object(server, "fetch_live_news", return_value=[no_cover_item]):
                server.export_news(output)
            snap1 = json.loads(output.read_text(encoding="utf-8"))
            self.assertEqual([item["id"] for item in snap1["items"]], [no_cover_item["id"]])
            self.assertEqual(snap1["items"][0]["image"], "")
            with patch.object(server, "fetch_live_news", return_value=[]):
                server.export_news(output, output.as_uri())
            snap2 = json.loads(output.read_text(encoding="utf-8"))
            self.assertEqual([item["id"] for item in snap2["items"]], [no_cover_item["id"]])
            self.assertEqual(snap2["items"][0]["image"], "")


if __name__ == "__main__":
    unittest.main()
