import io
import json
import unittest
from unittest.mock import patch

import server


class NewsSourcesTest(unittest.TestCase):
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


if __name__ == "__main__":
    unittest.main()
