"""Публичные карточки с вариантами. Используем только синтетические данные."""
import json
from html import escape
import unittest

from shop_monitor import read_product

UNSPECIFIED = "Как на странице магазина"
HOBBY = "https://moto-hobby.ru/parts.php?id=4812"
JAZZ = "https://jazzmoto.ru/catalog/product/boots.html"
GOGGLES = "https://moto85.ru/catalog/motoochki/lens/?oid=5467"


def meta(url):
    return '<meta property="og:url" content="' + url + '">'


def offer():
    return meta(HOBBY) + """
    <div itemscope itemtype="https://schema.org/Product">
    <div itemprop="offers" itemscope itemtype="https://schema.org/Offer">
    <meta itemprop="availability" content="https://schema.org/OutOfStock">
    <meta itemprop="priceCurrency" content="RUB">
    <meta itemprop="price" content="1250">
    <link itemprop="url" href="/ekipirovka-zapchasti/id/4812.html">
    </div><span>1250&nbsp;</span><b>Временно нет в наличии<br>Спросите в магазине</b></div>"""


def sizes(ids):
    entries = json.dumps([{"ID": oid, "CAN_BUY": buying} for oid, buying in ids])
    selected = escape(json.dumps({"ID": 12, "DETAIL_PAGE_URL": "/catalog/product/boots.html?oid=12"}))
    return meta(JAZZ) + f"""
    <template class="offers-template-json">{entries}</template>
    <div data-item="{selected}" data-offer-id="12">
    <meta itemprop="price" content="4900"><meta itemprop="priceCurrency" content="RUB">
    <span class="js-replace-status status-icon nostock">Нет в наличии <span>0 шт.</span></span></div>"""


def glasses(available=True, amount="В наличии"):
    url = GOGGLES.split("?")[0]
    name = "Мотоочки Black / Clear Lens, двойная линза"
    price = {"@type": "Offer", "url": url, "price": "7770.00", "priceCurrency": "RUB",
             "availability": "https://schema.org/InStock", "sku": "Без размера"}
    product = {"@type": "Product", "url": url, "name": name, "sku": "27",
               "offers": {"@type": "AggregateOffer", "offerCount": 1, "offers": [price]}}
    entry = {"NAME": name, "DETAIL_PAGE_URL": url, "SIZES_FOR_BUY": {"Без размера": "5467"},
             "OFFERS": [{"ID": 5467, "VALUE": "Без размера", "IN_SHOP": available, "PRICE": 7770}],
             "AMOUNT": {"5467": '<span class="value font_sxs">' + amount + "</span>"}}
    payload = {"ID": 27, "PRODUCTS": {"27": entry}}
    return (meta(GOGGLES) + '<script type="application/ld+json">' + json.dumps(product) +
            '</script><script>window.__PRODUCT_DATA__ = ' + json.dumps(payload) + ";</script>")


class MerchantVariantTests(unittest.TestCase):
    def test_hobby_two_paths_need_same_product_and_an_unambiguous_offer(self):
        check = lambda html: read_product(html, HOBBY, UNSPECIFIED)
        self.assertEqual(check(offer()), (1250, False))
        self.assertEqual(check(offer() + '<link itemprop="url" href="https://moto-hobby.ru/">'), (1250, False))
        self.assertEqual(check(offer().replace("4812.html", "83.html") +
                        '<link itemprop="url" href="/ekipirovka-zapchasti/id/4812.html">'), (None, None))
        for bad in (offer().replace("4812.html", "4813.html"), offer().replace("id=4812", "id=41"),
                    offer().replace("RUB", "USD"), offer() + offer()):
            self.assertEqual(check(bad), (None, None))
        self.assertEqual(read_product(offer(), HOBBY, "М"), (None, None))
        self.assertEqual(check(offer().replace("Временно нет в наличии", "Уточнить")), (1250, None))

    def test_jazz_size_price_is_not_applied_to_the_whole_model(self):
        check = lambda html: read_product(html, JAZZ, UNSPECIFIED)
        one = sizes([(12, 0)])
        self.assertEqual(check(one), (4900, False))
        self.assertEqual(check(sizes([(12, 0), (13, 0)])), (None, False))
        self.assertEqual(check(sizes([(12, 0), (13, 1)])), (None, None))
        self.assertEqual(check(one.replace("oid=12", "oid=45")), (None, None))
        self.assertEqual(check(one.replace("4900", "0")), (None, False))
        self.assertEqual(check(one.replace("Нет в наличии", "Уточнить")), (4900, None))
        self.assertEqual(read_product(one, JAZZ, "42"), (None, None))
        self.assertEqual(read_product(one, JAZZ, UNSPECIFIED, shared=True), (None, None))

    def test_jazz_exact_link_matches_only_the_selected_size(self):
        def check(html, suffix="?oid=12"):
            return read_product(html.replace(meta(JAZZ), meta(JAZZ + suffix)), JAZZ + suffix, UNSPECIFIED)
        page = sizes([(12, 0), (13, 0)])
        self.assertEqual(check(page), (4900, False))
        self.assertEqual(check(page.replace("4900", "0")), (None, False))
        self.assertEqual(check(sizes([(12, 0), (13, 1)])), (4900, None))
        self.assertEqual(check(page.replace("RUB", "EUR")), (None, False))
        self.assertEqual(check(page.replace("oid=12", "oid=13")), (None, None))
        self.assertEqual(check(page.replace('data-offer-id="12"', 'data-offer-id="13"')), (None, None))
        for suffix in ["?oid=13", "?oid=12&oid=13", "?oid=12&color=b", "?oid=", "?oid=012"]:
            self.assertEqual(check(page, suffix), (None, None))
        self.assertEqual(read_product(page, JAZZ + "?oid=12", UNSPECIFIED), (None, None))
        self.assertEqual(read_product(page, JAZZ, UNSPECIFIED), (None, False))

    def test_moto85_single_lens_requires_the_matching_offer_and_stock(self):
        label = "Black / Clear Lens, двойная линза"
        check = lambda html: read_product(html, GOGGLES, label)
        self.assertEqual(check(glasses()), (7770, True))
        self.assertEqual(check(glasses(amount="Нет в наличии")), (7770, None))
        self.assertEqual(check(glasses(available=False)), (7770, None))
        self.assertEqual(check(glasses().replace('"PRICE": 7770', '"PRICE": 2900')), (None, None))
        self.assertEqual(check(glasses().replace('"ID": 5467', '"ID": 23')), (None, None))
        self.assertEqual(check(glasses().replace('"ID": 27', '"ID": 28')), (None, None))
        self.assertEqual(read_product(glasses(), GOGGLES, "Yellow / Dark Lens"), (None, None))
        self.assertEqual(read_product(glasses(), GOGGLES, "42"), (None, None))
        self.assertEqual(check(glasses().replace("window.__PRODUCT_DATA__", "window.invalid")), (None, None))
