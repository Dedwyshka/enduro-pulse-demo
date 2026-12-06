import io
import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import server


class NewsSourcesTest(unittest.TestCase):
    def test_published_feed_records_success_when_there_are_no_new_articles(self):
        previous = {"id": "existing", "title": "Сохранённая новость", "publishedIso": "2026-12-05T12:52:17Z"}
        with TemporaryDirectory() as folder, \
                patch.object(server, "_read_previous_news", return_value=[previous]), \
                patch.object(server, "_load_enduro21", return_value=[]), \
                patch.object(server, "_parse_publisher_posts", return_value=[]), \
                patch.object(server, "_parse_rss_raw_entries", return_value=[]), \
                patch.dict(server.os.environ, {"GITHUB_RUN_ID": "12345"}):
            output = Path(folder) / "live-news.json"
            server.export_news(output, "https://example.test/live-news.json")
            snapshot = json.loads(output.read_text(encoding="utf-8"))
        self.assertEqual(snapshot["items"], [previous])
        self.assertEqual(snapshot["buildRunId"], "12345")
        self.assertIn("checkedAt", snapshot)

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


if __name__ == "__main__":
    unittest.main()
