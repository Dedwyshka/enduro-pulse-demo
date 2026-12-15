import unittest
from copy import deepcopy
from datetime import datetime, timedelta
from unittest.mock import patch

from shop_monitor import (
    INTERVAL,
    MAX_OFFERS_PER_STORE,
    apply_observation,
    catalog_offers,
    keep_details,
    read_details,
    read_gallery,
    read_product,
    refresh,
    record_price,
)


URL = "https://shop.example/product/boots"
NOW = "2026-12-03T19:00:00+00:00"


class PriceHistoryTest(unittest.TestCase):
    def test_merge_and_expire(self):
        offer = {"price": 11, "priceCheckedAt": "2026-12-05"}
        last = {"price": 12, "priceCheckedAt": "2026-12-12", "history": [["2026-10-30", 10]]}
        record_price(offer, last, datetime(2026, 12, 12), ["2026-12-11", 15])
        self.assertEqual(offer["history"], [("2026-12-05", 11), ("2026-12-11", 15), ("2026-12-12", 12)])
        offer.update(price=13, priceCheckedAt="2026-12-12")
        record_price(offer, offer, datetime(2026, 12, 12))
        self.assertEqual(offer["history"][-1], ("2026-12-12", 13))
        self.assertEqual(len(offer["history"]), 3)


class ShopMonitorTest(unittest.TestCase):
    def test_details_use_only_the_matching_product_and_explicit_size_chart(self):
        page = f'''<script type="application/ld+json">[
          {{"@type":"Product","url":"/product/other","description":"Другой товар"}},
          {{"@type":"Product","url":"{URL}","description":"Лёгкие <b>мотоботы</b>",
            "additionalProperty":[{{"@type":"PropertyValue","name":"Материал","value":"кожа"}}]}}
          ]</script>
          <table><tr><th>Магазин</th></tr><tr><td>Не размер</td></tr></table>
          <table id="size-chart"><tr><th>Размер</th><th>Стопа, см</th></tr>
          <tr><td>42</td><td>27</td></tr><tr><td>43</td><td>28</td></tr></table>'''
        self.assertEqual(read_details(page, URL), {
            "description": "Лёгкие мотоботы",
            "specifications": [{"label": "Материал", "value": "кожа"}],
            "sourceUrl": URL,
            "sizeChart": {
                "columns": ["Размер", "Стопа, см"],
                "rows": [["42", "27"], ["43", "28"]],
                "sourceUrl": URL,
            },
        })
        self.assertIsNone(read_details(page, "https://shop.example/product/another"))

    def test_details_do_not_treat_offered_sizes_as_measurements(self):
        page = f'''<meta property="og:type" content="product"><meta property="og:url" content="{URL}">
          <meta property="og:description" content="Описание модели">
          <script type="application/ld+json">{{"@type":"Product","url":"{URL}","size":["42","43"]}}</script>
          <table><caption>Наличие размеров</caption><tr><th>Размер</th><th>Наличие</th></tr>
          <tr><td>42</td><td>Есть</td></tr></table>'''
        self.assertEqual(read_details(page, URL), {"description": "Описание модели", "sourceUrl": URL})

    def test_details_omit_store_marketing_and_a_repeated_product_name(self):
        for description in ("Мотоботы", "Мотоботы можно купить с примеркой или онлайн"):
            with self.subTest(description=description):
                page = f'''<script type="application/ld+json">{{"@type":"Product","url":"{URL}",
                  "name":"Мотоботы","description":"{description}"}}</script>'''
                self.assertIsNone(read_details(page, URL))

    def test_details_use_merchant_spec_table_and_reject_conflicting_size_charts(self):
        page = f'''<meta property="og:type" content="product"><meta property="og:url" content="{URL}">
          <table class="product-characteristics"><tr><th>Параметр</th><th>Значение</th></tr>
          <tr><td>Материал верха</td><td>Микрофибра</td></tr></table>
          <table id="size-chart"><tr><th>Размер</th><th>Стопа, см</th></tr>
          <tr><td>42</td><td>27</td></tr></table>
          <table id="other-size-chart"><tr><th>Размер</th><th>Стопа, см</th></tr>
          <tr><td>42</td><td>31</td></tr></table>'''
        self.assertEqual(read_details(page, URL), {
            "specifications": [{"label": "Материал верха", "value": "Микрофибра"}],
            "sourceUrl": URL,
        })

    def test_aspro_product_description_and_properties_do_not_use_recommendations(self):
        url = "https://daysen.ru/catalog/boots/"
        page = f'''<meta property="og:type" content="website"><meta property="og:url" content="{url}">
          <div itemscope itemtype="https://schema.org/Product">
            <meta itemprop="description" content="Мотоботы">
            <div class="detail-text-wrap"><div>Мотоботы с защитой голени.<br>Для эндуро.</div></div>
            <div class="js-prop-replace"><div class="js-prop-title">Подошва</div>
              <div class="js-prop-value">Резина</div></div>
            <div class="js-prop-replace"><span class="js-prop-title">Цвет</span>
              <span class="js-prop-value">Чёрный</span></div>
          </div>
          <span class="js-prop-title">Вес другого товара</span><span class="js-prop-value">9 кг</span>'''
        self.assertEqual(read_details(page, url), {
            "description": "Мотоботы с защитой голени. Для эндуро.",
            "specifications": [{"label": "Подошва", "value": "Резина"}],
            "sourceUrl": url,
        })

    def test_refresh_preserves_verified_details_and_cached_merchant_details(self):
        baseline = {"products": [{"id": "boot", "images": [], "variants": [{"label": "42", "offers": [
            {"store": "Shop", "url": URL, "price": 10000, "inStock": True},
        ]}]}]}
        previous = deepcopy(baseline)
        previous["products"][0]["details"] = {"description": "Проверено ранее", "sourceUrl": URL}
        now = datetime.fromisoformat(NOW)
        with patch("shop_monitor.check_offer", return_value=(None, None, [], None)):
            refresh(baseline, previous, now)
        self.assertEqual(baseline["products"][0]["details"], previous["products"][0]["details"])

        fresh = deepcopy(baseline)
        del fresh["products"][0]["details"]
        previous["products"][0]["details"]["specifications"] = [{"label": "Вес", "value": "800 г"}]
        with patch("shop_monitor.check_offer", return_value=(
            None, None, [], {"description": "Другой магазин", "sourceUrl": "https://another.example/boots"},
        )):
            refresh(fresh, previous, now, force=True)
        self.assertEqual(fresh["products"][0]["details"], previous["products"][0]["details"])

        baseline["products"][0]["details"] = {"description": "От производителя", "sourceUrl": "https://brand.example/boots"}
        with patch("shop_monitor.check_offer", return_value=(None, None, [], {"description": "От магазина", "sourceUrl": URL})):
            refresh(baseline, previous, now, force=True)
        self.assertEqual(baseline["products"][0]["details"]["description"], "От производителя")

    def test_description_and_characteristics_keep_independent_sources(self):
        other = "https://brand.example/boots"
        product = {"details": {"description": "Кожаные мотоботы.", "sourceUrl": URL}}
        observed = {"specifications": [{"label": "Материал", "value": "Кожа"}], "sourceUrl": other}
        keep_details(product, observed)
        self.assertEqual(product["details"], {
            "description": "Кожаные мотоботы.",
            "sourceUrl": URL,
            "specifications": [{"label": "Материал", "value": "Кожа"}],
            "specificationsUrl": other,
        })
        restored = {}
        keep_details(restored, product["details"])
        self.assertEqual(restored["details"], product["details"])

    def test_ride100_keeps_scoped_model_measurements(self):
        url = "https://ride100mx.ru/catalog/helmet/"
        page = f"""<link rel="canonical" href="{url}">
          <div class="description_tab_block"><p>Шлем со съёмной подкладкой.</p>
          <p>Вентиляция через отверстия в корпусе.</p></div>
          <table><tr><td>Размер</td><td>Цена</td></tr><tr><td>S</td><td>15100</td></tr></table>
          <div class="size_table_list"><div class="table_wrapper"><table>
          <tr><td>Размер</td><td>Обхват головы (см)</td></tr><tr><td>S</td><td>55–56</td></tr>
          </table></div></div>"""
        details = read_details(page, url)
        self.assertEqual(details["description"], "Шлем со съёмной подкладкой. Вентиляция через отверстия в корпусе.")
        self.assertEqual(details["sizeChart"]["rows"], [["S", "55–56"]])
        self.assertIsNone(read_details(page, "https://ride100mx.ru/catalog/another/"))

    def test_flipup_exact_product_text_and_technical_properties(self):
        url = "https://flipup.ru/shop/boots/"
        page = """<meta property="og:url" content="/shop/boots/">
          <div class="changeShortDescription">Защитные мотоботы.<br>Корпус с вентиляцией.</div>
          <table class="stats"><tr><td>Подошва</td><td>Резина</td></tr>
          <tr><td>Артикул</td><td>12345</td></tr></table>"""
        self.assertEqual(read_details(page, url), {
            "description": "Защитные мотоботы. Корпус с вентиляцией.",
            "specifications": [{"label": "Подошва", "value": "Резина"}],
            "sourceUrl": url,
        })

    def test_tempmoto_requires_a_product_heading_for_prose_without_canonical(self):
        url = "https://tempmoto.ru/goods/Boot"
        text = '<div class="htmlDataBlock" itemprop="description">Защита голени с мягкой подкладкой.</div>'
        self.assertIsNone(read_details(text, url))
        page = '<h1 itemprop="name">Мотоботы</h1>' + text
        self.assertEqual(read_details(page, url)["description"], "Защита голени с мягкой подкладкой.")

    def test_pitbikeclub_reads_only_product_specification_pairs(self):
        url = "https://pitbikeclub.ru/goods/example.htm"
        page = f"""<meta property="og:type" content="product"><meta property="og:url" content="{url}">
          <div class="list__item"><div class="item__text">Вес другого товара</div><div class="item__count">9 кг</div></div>
          <div id="nav-content-about-1"><div class="list__item"><div class="item__text">Диаметр</div>
          <div class="item__count">14 мм</div></div></div>
          <div id="nav-content-about-2"><div class="product-about__text">Свеча зажигания с резистором.</div></div>"""
        self.assertEqual(read_details(page, url), {
            "description": "Свеча зажигания с резистором.",
            "specifications": [{"label": "Диаметр", "value": "14 мм"}],
            "sourceUrl": url,
        })

    def test_pitbikemarket_ignores_advertising_when_product_text_is_missing(self):
        url = "https://pitbikemarket.ru/catalog/example"
        page = f"""<meta property="og:type" content="product"><link rel="canonical" href="{url}">
          <meta property="og:description" content="Хотите купить с доставкой по России?">
          <div id="tab-1"><div class="line"><b>Крепление:</b><span>22 мм</span></div></div>"""
        self.assertEqual(read_details(page, url), {
            "specifications": [{"label": "Крепление", "value": "22 мм"}],
            "sourceUrl": url,
        })

    def test_moto_hobby_omits_titles_that_only_add_an_article_number(self):
        url = "https://moto-hobby.ru/ekipirovka-zapchasti/id/8050.html"
        page = f"""<meta property="og:url" content="{url}">
          <meta property="og:title" content="Рычаг тормоза">
          <meta property="og:description" content="✓ Артикул R07M ✓ Купить с доставкой в любую точку мира">
          <h1>Рычаг тормоза В наличии</h1><div class="card_product_desc"><br>Рычаг тормоза (R07M).<br></div>"""
        self.assertIsNone(read_details(page, url))
        page = page.replace("(R07M).", "(R07M).<br>Шарнир складывается при падении.")
        self.assertEqual(read_details(page, url)["description"], "Шарнир складывается при падении.")

    def test_graph_offer_and_schema_availability(self):
        page = '''<script type="application/ld+json">{"@graph":[
          {"@type":"Product","offers":{"@id":"#offer"}},
          {"@type":"Offer","@id":"#offer","price":"9400.00",
           "priceCurrency":"RUB","availability":"https://schema.org/OutOfStock"}]}
          </script>'''
        self.assertEqual(read_product(page, URL), (9400, False))

    def test_open_graph_price_and_independent_availability(self):
        page = '''<meta property="og:type" content="product">
          <meta property="product:price:amount" content="9 400,50">
          <meta property="product:price:currency" content="RUB">
          <meta property="product:availability" content="in stock">'''
        self.assertEqual(read_product(page, URL), (9400.50, True))
        self.assertEqual(read_product(page, URL + "?oid=2"), (None, None))

    def test_variant_offer_must_match(self):
        page = '''<script type="application/ld+json">{"@type":"Product","offers":[
          {"@type":"Offer","url":"?oid=1","price":100,"availability":"InStock"},
          {"@type":"Offer","url":"?oid=2","price":200,"availability":"OutOfStock"}]}
          </script>'''
        self.assertEqual(read_product(page, URL + "?oid=2"), (200, False))
        self.assertEqual(read_product(page, URL + "?oid=3"), (None, None))

    def test_moto85_matches_sizes_sharing_one_card_url(self):
        url = "https://moto85.ru/catalog/motoboty/boots/"
        page = f'''<script type="application/ld+json">{{"@type":"Product","url":"{url}",
          "offers":{{"@type":"AggregateOffer","offers":[
            {{"@type":"Offer","url":"{url}","sku":"42","price":100,"availability":"InStock"}},
            {{"@type":"Offer","url":"{url}","sku":"43","price":200,"availability":"OutOfStock"}},
            {{"@type":"Offer","url":"/catalog/other/","sku":"43","price":300,"availability":"InStock"}}
          ]}}}}</script>'''
        self.assertEqual(read_product(page, url, "42"), (100, True))
        self.assertEqual(read_product(page, url, "43"), (200, False))
        self.assertEqual(read_product(page, url, "44"), (None, None))

    def test_rolling_moto_uses_only_the_exact_offer_in_main_card(self):
        url = "https://www.rollingmoto.ru/product/boots_23/?oid=2"
        page = '''<div class="product-info" id="bx_12_23">
          <span itemscope itemtype="https://schema.org/AggregateOffer">
            <span itemprop="offers" itemscope itemtype="https://schema.org/Offer">
              <link itemprop="url" href="?oid=1"><meta itemprop="price" content="100">
              <meta itemprop="availability" content="InStock"></span>
            <span itemprop="offers" itemscope itemtype="https://schema.org/Offer">
              <link itemprop="url" href="?oid=2"><meta itemprop="price" content="200">
              <meta itemprop="priceCurrency" content="RUB">
              <meta itemprop="availability" content="OutOfStock"></span>
          </span></div>
          <div class="recommendations"><span itemprop="offers" itemscope itemtype="https://schema.org/Offer">
              <link itemprop="url" href="?oid=2"><meta itemprop="price" content="500">
              <meta itemprop="availability" content="InStock"></span></div>'''
        self.assertEqual(read_product(page, url), (200, False))
        self.assertEqual(read_product(page, url.replace("oid=2", "oid=3")), (None, None))

    def test_ignore_aggregate_and_multiple_products(self):
        page = '''<script type="application/ld+json">[
          {"@type":"Product","offers":{"@type":"AggregateOffer","lowPrice":500}},
          {"@type":"Product","offers":{"@type":"Offer","price":900}}]</script>'''
        self.assertEqual(read_product(page, URL), (None, None))

    def test_price_stock_update_independently_and_keep_last_value(self):
        offer = {"price": 10000, "inStock": True, "oldPrice": None}
        apply_observation(offer, (9400, None), NOW)
        self.assertEqual((offer["price"], offer["oldPrice"], offer["inStock"]), (9400, 10000, True))
        self.assertEqual(offer["priceCheckedAt"], NOW)
        self.assertNotIn("stockCheckedAt", offer)
        apply_observation(offer, (None, False), NOW)
        self.assertEqual((offer["price"], offer["oldPrice"], offer["inStock"]), (9400, 10000, False))
        apply_observation(offer, (9600, None), NOW)
        self.assertIsNone(offer["oldPrice"])

    def test_gallery_uses_original_links_and_ignores_related_images(self):
        url = "https://daysen.ru/product/boots/"
        page = '''<meta property="og:url" content="/product/boots/">
          <meta property="og:image" content="/images/front.jpg">
          <link itemprop="image" href="/images/related.jpg">
          <div class="product-detail-gallery">
            <a href="/images/front.jpg"><img src="/images/150x150/front.jpg"></a>
            <a href="/images/side.jpg"><img src="/images/150x150/side.jpg"></a>
          </div><div class="recommendations"><img src="/images/other.jpg"></div>'''
        self.assertEqual(read_gallery(page, url), [
            "https://daysen.ru/images/front.jpg", "https://daysen.ru/images/side.jpg",
        ])

    def test_gallery_omits_non_product_open_graph_defaults(self):
        page = '''<meta property="og:image" content="/include/ogimage.png">
          <script type="application/ld+json">{"@type":"Product",
          "image":[{"contentUrl":"/images/front.png"},"/images/side.webp"]}</script>'''
        self.assertEqual(read_gallery(page, URL), [
            "https://shop.example/images/front.png", "https://shop.example/images/side.webp",
        ])

    def test_gallery_rejects_known_merchant_placeholders(self):
        urls = [
            "https://www.rollingmoto.ru/local/templates/aspro_max/images/noimage_product.jpg",
            "https://motorrika.ru/image/cache/placeholder-84x84.png",
            "https://motorrika.ru/image/cache/catalog/LogoMotorrika_main-300x300.png",
            "https://atvarmor.ru/wp-content/uploads/woocommerce-placeholder-600x600.png",
            "https://bikeland.ru/upload/iblock/e7c/ALPINESTARS.png",
            "https://bikeland.ru/upload/iblock/2b9/folder/logo_arctic_cat.png",
            "https://bikeland.ru/upload/iblock/a41/folder/acerbis_logo.PNG",
            "https://bikeland.ru/upload/iblock/e40/folder/Kage_Logo.png",
            "https://bikeland.ru/upload/iblock/260/folder/hyosung_logo.png",
            "https://bikeland.ru/upload/iblock/321/PROGRIP.png",
            "https://daysen.ru/upload/CMax/a47/l7fpmu743gw62xgfv7v40xxsqb6ghuwo.png",
            "https://moto-hobby.ru/image_design/parts/richagi_motocross.jpg",
        ]
        baseline = {"products": [{"id": "boot", "images": [URL + "/front.jpg"], "variants": []}]}
        previous = {"products": [{"id": "boot", "images": urls, "variants": []}]}
        refresh(baseline, previous, datetime.fromisoformat(NOW))
        self.assertEqual(baseline["products"][0]["images"], [URL + "/front.jpg"])

    def test_gallery_retains_ride100mx_extensionless_image(self):
        image = "https://ride100mx.ru/upload/iblock/1c1/photo/tmp." + "a" * 32
        url = "https://ride100mx.ru/product/lens"
        html = f'<meta property="og:url" content="{url}"><meta property="og:image" content="{image}">'
        self.assertEqual(read_gallery(html, url), [image])

    def test_scheduled_rebuild_keeps_previous_results_and_outages_do_not_clear_them(self):
        baseline = {"products": [{"id": "boot", "images": [], "variants": [{"label": "42", "offers": [
            {"store": "Shop", "url": URL, "price": 10000, "inStock": True, "oldPrice": None},
        ]}]}]}
        now = datetime.fromisoformat(NOW)
        first = deepcopy(baseline)
        with patch("shop_monitor.check_offer", return_value=(9400, False, [URL + "/front.jpg"], None)):
            refresh(first, baseline, now)
        second = deepcopy(baseline)
        with patch("shop_monitor.check_offer") as check:
            refresh(second, first, now + timedelta(minutes=20))
            check.assert_not_called()
        self.assertEqual(first, second)
        still_fresh = deepcopy(baseline)
        with patch("shop_monitor.check_offer") as check:
            refresh(still_fresh, first, now + INTERVAL - timedelta(minutes=1))
            check.assert_not_called()
        self.assertEqual(first, still_fresh)
        failed = deepcopy(baseline)
        with patch("shop_monitor.check_offer", return_value=(None, None, [], None)):
            refresh(failed, first, now + INTERVAL)
        _, offer = next(catalog_offers(failed))
        self.assertEqual((offer["price"], offer["inStock"], offer["oldPrice"]), (9400, False, 10000))
        self.assertEqual(offer["stockCheckedAt"], NOW)
        self.assertEqual(failed["products"][0]["images"], first["products"][0]["images"])
        self.assertEqual((failed["monitor"]["prices"], failed["monitor"]["stocks"]), (0, 0))

    def test_rebuild_keeps_newer_direct_confirmation_and_does_not_restore_rejected_photo(self):
        source = {"products": [{"id": "boot", "images": [URL + "/full.jpg"],
            "excludedImages": [URL + "/cropped.jpg"], "variants": [{"label": "42", "offers": [
                {"store": "Shop", "url": URL, "price": 10000, "oldPrice": None, "inStock": True, "priceCheckedAt": NOW},
            ]}]}]}
        previous = deepcopy(source)
        p = previous["products"][0]
        p["images"].append(URL + "/cropped.jpg")
        previous_offer = next(catalog_offers(previous))[1]
        previous_offer["price"] = 9000
        previous_offer["priceCheckedAt"] = "2026-12-03T18:00:00+00:00"
        previous_offer["lastAttemptedAt"] = previous_offer["priceCheckedAt"]
        now = datetime.fromisoformat(NOW)
        with patch("shop_monitor.check_offer", return_value=(None, None, [URL + "/cropped.jpg"], None)):
            refresh(source, previous, now)
        self.assertEqual(next(catalog_offers(source))[1]["price"], 10000)
        self.assertEqual(source["products"][0]["images"], [URL + "/full.jpg"])

    def test_large_store_is_checked_in_oldest_first_batches(self):
        urls = [f"{URL}/{index}" for index in range(MAX_OFFERS_PER_STORE + 2)]
        baseline = {"products": [{
            "id": "boots", "images": [],
            "variants": [{"label": "42", "offers": [
                {"store": "Shop", "url": url, "price": 10000, "oldPrice": None, "inStock": True}
                for url in urls
            ]}],
        }]}
        now = datetime.fromisoformat(NOW)
        first = deepcopy(baseline)
        with patch("shop_monitor.check_offer", return_value=(9400, True, [], None)) as check:
            refresh(first, baseline, now)
        first_batch = {call.args[0] for call in check.call_args_list}
        self.assertEqual(len(first_batch), MAX_OFFERS_PER_STORE)
        self.assertLess(len(first_batch), len(urls))
        self.assertEqual(first["monitor"]["total"], len(first_batch))

        second = deepcopy(baseline)
        with patch("shop_monitor.check_offer", return_value=(9400, True, [], None)) as check:
            refresh(second, first, now + timedelta(minutes=20))
        self.assertEqual({call.args[0] for call in check.call_args_list}, set(urls) - first_batch)
        self.assertTrue(all(offer["price"] == 9400 for _, offer in catalog_offers(second)))

    def test_twice_daily_interval_and_force_refresh_handles_cron_jitter(self):
        self.assertEqual(INTERVAL, timedelta(hours=12))
        morning = datetime.fromisoformat("2026-12-06T06:02:00+00:00")
        baseline = {"products": [{"id": "boot", "images": [], "variants": [{"label": "42", "offers": [
            {"store": "Shop", "url": URL, "price": 10000, "inStock": True, "oldPrice": None},
        ]}]}]}
        first = deepcopy(baseline)
        with patch("shop_monitor.check_offer", return_value=(9500, True, [], None)):
            refresh(first, baseline, morning)

        # Before 12h elapses, a normal run skips the offer
        midday = deepcopy(baseline)
        with patch("shop_monitor.check_offer") as check:
            refresh(midday, first, datetime.fromisoformat("2026-12-06T18:00:00+00:00"))
            check.assert_not_called()

        # On the scheduled 0 6,18 * * * trigger (--force), 2-minute jitter does not skip the check
        evening_forced = deepcopy(baseline)
        with patch("shop_monitor.check_offer", return_value=(9200, False, [], None)) as check:
            refresh(evening_forced, first, datetime.fromisoformat("2026-12-06T18:00:00+00:00"), force=True)
            check.assert_called_once()
        _, offer = next(catalog_offers(evening_forced))
        self.assertEqual((offer["price"], offer["oldPrice"], offer["inStock"]), (9200, 9500, False))
        self.assertEqual(offer["lastAttemptedAt"], "2026-12-06T18:00:00+00:00")


if __name__ == "__main__":
    unittest.main()

class VariantSafetyTest(unittest.TestCase):
    def test_conflicting_product_and_size_are_not_confirmations(self):
        url = "https://moto85.ru/catalog/test/"
        for path, sku in [("another/", "43"), ("", "42"), ("", "")]:
            html = f'''<script type="application/ld+json">{{"@type":"Product","url":"{url}{path}",
             "offers":{{"@type":"Offer","sku":"{sku}","price":555,"availability":"InStock"}}}}</script>
             <meta itemprop="price" content="555">'''
            self.assertEqual(read_product(html, url, "43"), (None, None))
        self.assertEqual(read_product(html.replace('"sku":""','"sku":"43"'),url,"43"),(555,True))
