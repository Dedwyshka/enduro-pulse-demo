"""Проверки публичных карточек на локальных ответах, без сетевых обращений."""
from copy import deepcopy
from datetime import datetime
import json
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

import shop_monitor as shop


NOW = datetime.fromisoformat("2026-12-19T17:55:00+00:00")
URL = "https://moto85.ru/catalog/boots/"
RULES = "https://moto85.ru/robots.txt"


def catalog(labels, urls=None):
    if urls is None:
        urls = [URL]*len(labels)
    variants = [{"label": label, "offers": [{"store": "Moto85", "url": url,
                 "price": 9900, "inStock": True, "oldPrice": None}]}
                for label, url in zip(labels,urls)]
    return {"products":[{"id":"boots","images":[],"variants":variants}]}


def html(url=URL):
    offer = lambda sku, price, status: {"@type":"Offer","sku":sku,"price":price,
                                        "url":url,"availability":status}
    data = {"@type":"Product","url":url,"offers":{"@type":"AggregateOffer",
            "offers":[offer("42", 9100, "InStock"),offer("43", 9200, "OutOfStock")]}}
    return '<script type="application/ld+json">'+json.dumps(data)+'</script>'


class PublicCatalogTest(unittest.TestCase):
    def run_cycle(self, data, page, rules="User-agent: *\nAllow: /"):
        calls = []
        def fetch(url, *args):
            calls.append(url)
            if url == RULES:
                if isinstance(rules, Exception):
                    raise rules
                return rules, url
            return page(url), url
        with patch("shop_monitor.fetch", side_effect=fetch):
            shop.refresh(data, deepcopy(data), NOW)
        return calls, [offer for _, offer in shop.catalog_offers(data)]

    def test_missing_page_belongs_to_one_url_and_is_cleared_on_recovery(self):
        for status in (404,410):
            data=catalog(["42","43","42"],[URL,URL,URL+"other/"])
            def unavailable(url):
                if url==URL:
                    raise HTTPError(url,status,"Gone",{},None)
                return html(url)
            with patch("merchant_pages.MIN_PAUSE",0):
                calls,rows=self.run_cycle(data,unavailable)
            self.assertEqual(calls.count(URL),1)
            self.assertEqual([o.get("pageError") for o in rows],[status,status,None])
            self.assertEqual(rows[0]["price"],9900)
            self.assertNotIn("stockCheckedAt",rows[0])
            self.assertEqual(rows[2]["price"],9100)
            saved=deepcopy(rows[0])
            local={"price":9900}
            shop.keep_latest(local,saved)
            self.assertEqual(local["pageError"],status)
            shop.apply_observation(local,(9100,True),NOW.isoformat())
            self.assertNotIn("pageError",local)

    def test_one_response_different_sizes_no_guess_for_unlisted_size(self):
        data = catalog(["42","43","44"])
        calls, rows = self.run_cycle(data,html)
        self.assertEqual(calls, [RULES,URL])
        self.assertEqual([(o["price"],o["inStock"]) for o in rows],[(9100,True),(9200,False),(9900,True)])
        self.assertEqual(rows[1]["stockCheckedAt"],NOW.isoformat())
        self.assertNotIn("priceCheckedAt", rows[2])
        self.assertIn("lastAttemptedAt", rows[2])
        self.assertEqual(data["monitor"]["total"],3)
        self.assertEqual(data["monitor"]["stocks"],2)
        self.assertEqual(data["monitor"]["stores"]["moto85.ru"],
                         dict(due=3, queued=0, total=3, requests=1, skipped=0, prices=2, stocks=2, both=2))

    def test_empty_pages_stop_after_two_and_preserve_confirmation(self):
        data = catalog(["42"] * 3, [URL, URL+"b/", URL+"c/"])
        previous = "2026-12-17T10:00:00+00:00"
        for _, offer in shop.catalog_offers(data):
            offer.update(priceCheckedAt=previous, stockCheckedAt=previous)
        with patch("merchant_pages.MIN_PAUSE", 0):
            calls, rows = self.run_cycle(data, lambda _: "  ")
        self.assertEqual(calls, [RULES, URL, URL+"b/"])
        self.assertIn("Пустой ответ", data["monitor"]["issues"]["moto85.ru"])
        self.assertEqual(data["monitor"]["stores"]["moto85.ru"]["both"], 0)
        self.assertNotIn("lastAttemptedAt", rows[2])
        for offer in rows:
            self.assertEqual((offer["priceCheckedAt"], offer["stockCheckedAt"]), (previous, previous))

    def test_missing_product_interrupts_empty_response_streak(self):
        data = catalog(["42"] * 4, [URL, URL+"gone/", URL+"b/", URL+"c/"])
        def page(url):
            if url.endswith("/gone/"):
                raise HTTPError(url,404,"Gone",{},None)
            return html(url) if url.endswith("/c/") else ""
        with patch("merchant_pages.MIN_PAUSE", 0):
            calls, rows = self.run_cycle(data, page)
        self.assertEqual(calls[-1], URL+"c/")
        self.assertEqual(rows[-1]["price"], 9100)

    def test_empty_response_does_not_restore_missing_product(self):
        offer = {"pageError":410, "price":9900}
        shop.apply_observation(offer,(None,None),NOW.isoformat())
        self.assertEqual(offer.get("pageError"),410)
        shop.apply_observation(offer,(None,False),NOW.isoformat())
        self.assertNotIn("pageError",offer)

    def test_denied_robots_does_not_create_attempts(self):
        data = catalog(["42","43"])
        calls, rows = self.run_cycle(data,html,"User-agent: *\nDisallow: /catalog/")
        self.assertEqual(calls,[RULES])
        self.assertTrue(all("lastAttemptedAt" not in o for o in rows))
        self.assertEqual(data["monitor"]["skipped"],2)
        self.assertEqual(data["monitor"]["stores"]["moto85.ru"]["skipped"],2)

    def test_temporary_rules_error_does_not_grant_access(self):
        data = catalog(["42"])
        calls, rows = self.run_cycle(data,html,TimeoutError())
        self.assertEqual(calls,[RULES])
        self.assertNotIn("lastAttemptedAt",rows[0])

    def test_stop_after_protection_and_no_success_on_challenge(self):
        def blocked(url):
            raise HTTPError(url,429,"Later",{},None)
        for response in [blocked,lambda _: "<title>Проверка браузера</title>"+html()]:
            with self.subTest(response=response):
                data = catalog(["42","43","44"],[URL,URL,URL+"other/"])
                calls, rows = self.run_cycle(data,response)
                self.assertEqual(calls,[RULES,URL])
                self.assertEqual(data["monitor"]["total"],2)
                self.assertEqual(data["monitor"]["skipped"],1)
                self.assertTrue(all("priceCheckedAt" not in o for o in rows))
                self.assertNotIn("lastAttemptedAt",rows[2])

    def test_expiry_12h_outage_and_subsequent_recovery(self):
        from datetime import timedelta
        data = catalog(["42"])
        # Initial confirmed observation
        calls, rows = self.run_cycle(data, html)
        self.assertEqual((rows[0]["price"], rows[0]["inStock"]), (9100, True))
        first_stamp = rows[0]["priceCheckedAt"]

        # Within 12h: skipped without network calls
        before_12h = deepcopy(data)
        with patch("shop_monitor.fetch") as mocked:
            shop.refresh(before_12h, deepcopy(data), NOW + timedelta(hours=11, minutes=59))
            mocked.assert_not_called()

        # After 12h + outage (503): timestamps of confirmed price/stock stay old, lastAttemptedAt advances
        after_12h = NOW + timedelta(hours=12, minutes=1)
        outage_data = deepcopy(data)
        def outage_fetch(url, *args):
            if url == RULES:
                return "User-agent: *\nAllow: /", url
            raise HTTPError(url, 503, "Unavailable", {}, None)
        with patch("shop_monitor.fetch", side_effect=outage_fetch):
            shop.refresh(outage_data, deepcopy(data), after_12h)
        outage_offer = next(shop.catalog_offers(outage_data))[1]
        self.assertEqual(outage_offer["priceCheckedAt"], first_stamp)
        self.assertEqual(outage_offer["stockCheckedAt"], first_stamp)
        self.assertEqual(outage_offer["lastAttemptedAt"], after_12h.isoformat())

        # Recovery on next forced or due cycle updates price & stock timestamps
        recovered_at = after_12h + timedelta(hours=12)
        recovered_data = deepcopy(outage_data)
        def ok_fetch(url, *args):
            if url == RULES:
                return "User-agent: *\nAllow: /", url
            return html(url).replace("9100", "9300"), url
        with patch("shop_monitor.fetch", side_effect=ok_fetch):
            shop.refresh(recovered_data, deepcopy(outage_data), recovered_at)
        rec_offer = next(shop.catalog_offers(recovered_data))[1]
        self.assertEqual((rec_offer["price"], rec_offer["inStock"]), (9300, True))
        self.assertEqual(rec_offer["priceCheckedAt"], recovered_at.isoformat())
        self.assertEqual(rec_offer["stockCheckedAt"], recovered_at.isoformat())

    def test_robots_disallow_root_query_does_not_block_product_paths(self):
        from merchant_pages import RobotsPolicy
        rules = """User-agent: *
Disallow: /?
Disallow: *sort=*
Disallow: /personal/
Allow: /personal/public/
Crawl-delay: 10
Request-rate: 1/5

User-agent: SeekportBot
Disallow: /
"""
        policy = RobotsPolicy(rules)
        self.assertTrue(policy.can_fetch("EnduroPulse", "https://mr-moto.ru/catalog/boots/"))
        self.assertTrue(policy.can_fetch("EnduroPulse", "https://atvarmor.ru/product/dzhersi"))
        self.assertFalse(policy.can_fetch("EnduroPulse", "https://mr-moto.ru/?"))
        self.assertFalse(policy.can_fetch("EnduroPulse", "https://mr-moto.ru/?filter=1"))
        self.assertFalse(policy.can_fetch("EnduroPulse", "https://mr-moto.ru/catalog/boots/?sort=price"))
        self.assertFalse(policy.can_fetch("EnduroPulse", "https://mr-moto.ru/personal/orders"))
        self.assertTrue(policy.can_fetch("EnduroPulse", "https://mr-moto.ru/personal/public/info"))
        self.assertEqual(policy.crawl_delay("EnduroPulse"), 10.0)
        self.assertEqual(policy.request_rate("EnduroPulse"), (1, 5))
        self.assertFalse(RobotsPolicy("User-agent: *\nDisallow: /").can_fetch("EnduroPulse", "https://ex.ru/catalog/"))
        self.assertTrue(RobotsPolicy("User-agent: *\nDisallow:").can_fetch("EnduroPulse", "https://ex.ru/catalog/"))

        data = catalog(["42"])
        calls, rows = self.run_cycle(data, html, "User-agent: *\nDisallow: /?")
        self.assertEqual(calls, [RULES, URL])
        self.assertEqual(rows[0]["price"], 9100)

    def test_diagnostics_classify_robots_antibot_and_timeout(self):
        # blocked_by_robots
        data_robots = catalog(["42"])
        self.run_cycle(data_robots, html, "User-agent: *\nDisallow: /catalog/")
        self.assertEqual(data_robots["monitor"]["diagnostics"]["moto85.ru"]["codes"], ["blocked_by_robots"])

        # blocked_by_antibot on HTTP 403 at robots.txt
        data_403 = catalog(["42"])
        self.run_cycle(data_403, html, HTTPError(RULES, 403, "Forbidden", {}, None))
        self.assertEqual(data_403["monitor"]["diagnostics"]["moto85.ru"]["codes"], ["blocked_by_antibot"])

        # blocked_by_antibot on browser check page
        data_prot = catalog(["42"])
        self.run_cycle(data_prot, lambda _: "<title>Just a moment...</title>Verify you are human")
        self.assertEqual(data_prot["monitor"]["diagnostics"]["moto85.ru"]["codes"], ["blocked_by_antibot"])

        # timeout on robots.txt
        data_to = catalog(["42"])
        self.run_cycle(data_to, html, TimeoutError("timed out"))
        self.assertEqual(data_to["monitor"]["diagnostics"]["moto85.ru"]["codes"], ["timeout"])
