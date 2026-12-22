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

    def test_denied_robots_does_not_create_attempts(self):
        data = catalog(["42","43"])
        calls, rows = self.run_cycle(data,html,"User-agent: *\nDisallow: /catalog/")
        self.assertEqual(calls,[RULES])
        self.assertTrue(all("lastAttemptedAt" not in o for o in rows))
        self.assertEqual(data["monitor"]["skipped"],2)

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
