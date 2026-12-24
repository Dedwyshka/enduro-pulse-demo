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
        self.assertEqual(next(iter(first["monitor"]["stores"].values()))["queued"],2)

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
            run = refresh(first, baseline, morning)
            self.assertEqual(run,first["monitor"])

        # Before 12h elapses, a normal run skips the offer
        midday = deepcopy(baseline)
        with patch("shop_monitor.check_offer") as check:
            run = refresh(midday, first, datetime.fromisoformat("2026-12-06T18:00:00+00:00"))
            self.assertIsNone(run)
            self.assertEqual(midday["monitor"],first["monitor"])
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

class MerchantMarkupTest(unittest.TestCase):
    def test_bikeland_group_requires_matching_color_size_url_and_quantity(self):
        from shop_monitor import bikeland_sizes
        url = "https://bikeland.ru/catalog/test/"
        html = """<script>var offersData = {"MATRIX":{"COLOR":{"red":["S/M"]},"SIZE":{"S/M":["red"]}},
        "OFFERS":{"red#S/M":{"ID":123,"STORES":{"51":{"AMOUNT":1}}}}};</script>
        <script>window.maxmaOffers = {"123":{"title":"Knee (red, 13, S/M)","url":"/catalog/test/"}};</script>"""
        self.assertEqual(bikeland_sizes(html, url), ["S/M"])
        for bad in [html.replace("red#","blue#"), html.replace("/test/", "/other/"),
                    html.replace("13, S/M", "13, M"), html.replace('"AMOUNT":1','"AMOUNT":0'),
                    html.replace('"ID":123','"ID":124'), html+html]:
            self.assertEqual(bikeland_sizes(bad, url), [])

    def test_motorrika_group_lists_only_selectable_sizes(self):
        from shop_monitor import motorrika_sizes
        url = "https://motorrika.ru/index.php?route=product/product&product_id=698824"
        html = """<div id="product"><div class="product-options form-horizontal">
        <label class="control-label">Размер</label>
        <label class="newLabel">41 <input type="radio" name="option[123]" value="4"></label>
        <label class="newLabel">43 <input type="radio" name="option[123]" value="5"></label>
        <div class="product-reccurings"></div>
        <input type="hidden" name="product_id" value="698824"></div>"""
        self.assertEqual(motorrika_sizes(html, url), ["41", "43"])
        self.assertEqual(motorrika_sizes(html.replace("698824", "698823"), url), [])
        self.assertEqual(motorrika_sizes(html.replace("Размер", "Цвет"), url), [])
        self.assertEqual(motorrika_sizes(html.replace('value="5"', 'disabled value="5"'), url), [])
        self.assertEqual(motorrika_sizes(html.replace('>43 ', '>41 '), url), [])

    def test_avantis_main_offer_order_only(self):
        from shop_monitor import parse_page
        url = "https://www.avantsb.ru/product/part/"
        schema = """<script type="application/ld+json">{"@type":"Product",
          "url":"/product/part/","offers":{"@type":"Offer","price":175,
          "priceCurrency":"RUB","availability":"InStock"}}</script>"""
        status = """<div class="status" id="bx_12_34_availability">
          <div class="item-avaliablity notavaliable">Доступен под заказ</div></div>"""
        def check(content, expected, order=False):
            html = schema + '<section class="product product-page" id="bx_12_34" data-item="34">' + content + '</section>' + status
            page = parse_page(html, url)
            self.assertEqual(read_product(html, url, page=page), (175, expected))
            self.assertEqual(page.backorder, order)

        check(status, False, True)
        check('<!--' + status + '-->', True)
        check(status.replace('12_34_', '12_35_'), True)
        ready = status.replace('Доступен под заказ', 'В наличии').replace('notavaliable', 'avaliable')
        check(ready, True)
        check(status + ready, None)
        check(status.replace('Доступен под заказ', 'Уточняйте наличие'), None)

    def test_avantis_model_variants_need_common_price(self):
        url = "https://www.avantsb.ru/product/part/"
        schema = """<script type="application/ld+json">{"@type":"Product",
          "url":"/product/part/","offers":{"@type":"Offer","price":175,
          "priceCurrency":"RUB","availability":"InStock"}}</script>"""
        box = """<section class="product-page" id="bx_12_34" data-item="34">
          <div class="status" id="bx_12_34_availability"></div></section>"""
        row = r"""{'ID':'51','PRICE':{'DISCOUNT_VALUE':'175','CURRENCY':'RUB'},
          'CAN_BUY':true,'AVAILIABLE':{'HTML':'<div class=\"item-avaliablity avaliable\">В наличии</div>'}}"""
        other = row.replace("'51'", "'52'")
        def check(second, expected, label="Как на странице магазина"):
            script = """<script>new JCCatalogElement({'VISUAL':{'ID':'bx_12_34'},
              'PRODUCT':{'ID':'34'},'OFFERS':[%s,%s]});</script>""" % (row, second)
            from shop_monitor import parse_page
            page = parse_page(schema + box + script, url)
            self.assertEqual(read_product(schema + box + script, url, label, page=page), expected)
            return page.variant_range
        check(other, (175, True))
        self.assertEqual(check(other.replace("175", "280"), (None, True)), [175, 280])
        self.assertIsNone(check(other.replace("175", "0"), (None, True)))
        offer = {"price": 175, "priceCheckedAt": "2026-12-01T00:00:00+00:00"}
        apply_observation(offer, (None, True), NOW, variant_range=[175, 280])
        self.assertEqual(offer["variantPriceRange"], [175, 280])
        self.assertNotEqual(offer["priceCheckedAt"], NOW)
        apply_observation(offer, (None, None), NOW)
        self.assertNotIn("variantPriceRange", offer)
        check(other.replace("true", "false"), (None, None))
        check(other, (None, None), "45")
        check(row, (None, None))
        check("invalid()", (None, None))
        wheel = row.replace("'51'", "'51','NAME':'XY064 4.10-18 (МП)'")
        script = """<script>new JCCatalogElement({'VISUAL':{'ID':'bx_12_34'},
          'PRODUCT':{'ID':'34','NAME':'XY064 4.10-18'},'OFFERS':[%s]});</script>""" % wheel
        self.assertEqual(read_product(schema + box + script, url, "4.10-18"), (175, True))
        self.assertEqual(read_product(schema + box + script, url, "4.10-19"), (None, None))
        self.assertEqual(read_product(schema + box + script, url, "Версия по ссылке магазина"), (175, True))

    def test_action_object_only_for_active_product(self):
        html = """<script type="application/ld+json">{"@type":"BuyAction","object":{
          "@type":"Product","url":"/x","offers":{"@type":"Offer","price":5635,
          "priceCurrency":"RUB","availability":"InStock"}}}</script>"""
        self.assertEqual(read_product(html, "https://www.avantsb.ru/x"), (5635, True))
        self.assertEqual(read_product(html, "https://www.avantsb.ru/y"), (None, None))

    def test_product_stock_excludes_styles_and_other_card_titles(self):
        base = '<meta property="og:type" content="product"><meta itemprop="price" content="400">'
        html = base + '<span class="in-stock"><span>Нет в наличии</span><style>#button{display:none}</style></span>'
        self.assertEqual(read_product(html, "https://motorrika.ru/x"), (400, False))
        title = '<div class="title">Товара нет в наличии</div>'
        url = "https://pitbikeclub.ru/x"
        self.assertEqual(read_product(base + title, url), (400, None))
        self.assertEqual(read_product(base + '<div class="no_avail_block">' + title + '</div>', url), (400, False))
        self.assertEqual(read_product(base + '<div class="no_avail_block">' + title + '</div><meta itemprop="availability" content="InStock">', url), (400, None))

    def test_visible_modification_and_unknown_stock(self):
        base = '<meta property="og:type" content="product"><meta itemprop="price" content="400">'
        html = base + """<div class="goodsDataMainModificationAvailable">
          <span rel="false" class="available-false"></span>
          <span rel="true" class="available-true" style="display:none;"></span></div>"""
        url = "https://tempmoto.ru/x"
        self.assertEqual(read_product(html, url), (400, False))
        self.assertEqual(read_product(html.replace("display:none;", ""), url), (400, None))
        self.assertEqual(read_product(html, url, "42", shared=True), (None, None))
        html = base + '<meta itemprop="availability" content="InStock"><p class="product-stock-data__row">Уточняйте наличие</p>'
        self.assertEqual(read_product(html, "https://crossenduro.ru/x"), (400, None))

    def test_model_only_with_unanimous_variants(self):
        url = "https://ride100mx.ru/x"
        html = """<script type="application/ld+json">{"@type":"ProductGroup","url":"/x","hasVariant":[
          {"@type":"Product","@id":"#offer-1","offers":{"@type":"Offer","url":"?offer_id=1","price":400,"availability":"InStock"}},
          {"@type":"Product","@id":"#offer-2","offers":{"@type":"Offer","url":"?offer_id=2","price":400,"availability":"InStock"}}]}</script>"""
        label = "Как на странице магазина"
        self.assertEqual(read_product(html, url, label), (400, True))
        self.assertEqual(read_product(html.replace("InStock","OutOfStock",1), url, label), (400, None))
        self.assertEqual(read_product(html.replace("?offer_id=2","/y?offer_id=2"), url, label), (None,None))
        self.assertEqual(read_product(html, url, "43"), (None, None))
        from shop_monitor import parse_page
        sized = html.replace('"@id":"#offer-1"', '"size":"S","@id":"#offer-1"').replace(
            '"@id":"#offer-2"', '"size":"L","@id":"#offer-2"').replace("InStock","OutOfStock",1)
        page = parse_page(sized, url)
        self.assertEqual(read_product(sized, url, label, page=page), (400, True))
        grouped = parse_page(sized, url)
        self.assertEqual(read_product(sized, url, "S, L", page=grouped), (400, True))
        self.assertEqual(grouped.available_sizes, ["L"])
        self.assertEqual(read_product(sized, url, "S, L", shared=True), (None, None))
        self.assertEqual(page.available_sizes, ["L"])
        offer = {}
        apply_observation(offer, (400, True), NOW, page.available_sizes)
        self.assertEqual(offer["availableSizes"], ["L"])
        apply_observation(offer, (None, None), NOW)
        self.assertNotIn("availableSizes", offer)

    def test_canonical_oid_requires_sku_and_exact_product(self):
        url = "https://moto85.ru/x?oid=8"
        html = """<meta property="og:url" content="/x?oid=8"><script type="application/ld+json">
          {"@type":"Product","url":"/x","offers":{"@type":"AggregateOffer","offers":[
          {"@type":"Offer","url":"/x","sku":"S","price":400,"availability":"InStock"}]}}</script>"""
        self.assertEqual(read_product(html,url,"S"),(400,True))
        self.assertEqual(read_product(html,url,"M"),(None,None))
        self.assertEqual(read_product(html,url+"2","S"),(None,None))
        self.assertEqual(read_product(html.replace('"url":"/x","sku"', '"url":"/x?oid=9","sku"'),url,"S"),(None,None))

    def test_motostyles_only_main_card_and_available_prices(self):
        url = "https://motostyles.ru/catalog/42/"
        label = "Как на странице магазина"
        row = """<span itemprop="offers" itemtype="https://schema.org/Offer">
          <link itemprop="url" href="/catalog/42/"><meta itemprop="priceCurrency" content="RUB">
          <meta itemprop="price" content="4900"><link itemprop="availability" href="InStock"></span>"""
        main = '<div id="bx_12_42" class="product-info"><span class="store_view">В наличии</span>' + row
        html = main + row.replace("4900","3000").replace("InStock","OutOfStock") + "</div>" + row.replace("4900","100")
        self.assertEqual(read_product(html, url, label), (4900, True))
        self.assertEqual(read_product(html, url, "XXL"), (None, None))
        self.assertEqual(read_product(main + row.replace("4900","100") + "</div>", url, label), (None,True))
        self.assertEqual(read_product(html.replace("В наличии","Нет в наличии"), url, label), (None,None))

    def test_motostyles_exact_sku_requires_names_prices_and_status_to_agree(self):
        url = "https://motostyles.ru/catalog/42/"
        row = """<span itemprop="offers" itemtype="https://schema.org/Offer">
          <link itemprop="url" href="/catalog/42/"><meta itemprop="priceCurrency" content="RUB">
          <meta itemprop="price" content="3500"><link itemprop="availability" href="InStock"></span>"""
        main = '<div id="bx_12_42" class="product-info"><span class="store_view">В наличии</span>' + row
        html = main + row.replace("3500","7000").replace("InStock","OutOfStock") + """
        <li data-treevalue="746_10" data-onevalue="10" title="Размер: L"></li>
        <li data-treevalue="746_12" data-onevalue="12" title="Размер: M/L"></li></div>
        <script>{'PRODUCT':{'ID':'42','NAME':'Модель'},'OFFERS':[
        {'ID':'101','NAME':'Модель (L)','IBLOCK_ID':'42','TREE':{'PROP_746':'10'},
         'CAN_BUY':true,'MAX_QUANTITY':'1','ITEM_PRICES':[{'PRICE':'3500','CURRENCY':'RUB'}]},
        {'ID':'102','NAME':'Модель (M/L)','IBLOCK_ID':'42','TREE':{'PROP_746':'12'},
         'CAN_BUY':false,'MAX_QUANTITY':'0','ITEM_PRICES':[{'PRICE':'7000','CURRENCY':'RUB'}]}],
        'OFFER_SELECTED':'0'}</script>"""
        self.assertEqual(read_product(html, url, "L"), (3500, True))
        self.assertEqual(read_product(html, url, "M/L"), (7000, False))
        from shop_monitor import parse_page
        grouped = parse_page(html, url)
        self.assertEqual(read_product(html, url, "L, M/L", page=grouped), (3500, True))
        self.assertEqual(grouped.available_sizes, ["L"])
        self.assertEqual(read_product(html, url, "L, XL"), (None, None))
        self.assertEqual(read_product(html, url, "M"), (None, None))
        for bad in (html.replace("Размер: L","Размер: S"),html.replace("Модель (L)","Модель (XL)"),
                    html.replace("'ID':'42'","'ID':'43'"),html.replace("PROP_746","PROP_100"),
                    html.replace("MAX_QUANTITY':'1","MAX_QUANTITY':'0"),html.replace("CAN_BUY':true","CAN_BUY':false"),
                    html.replace("'PRICE':'3500'","'PRICE':'3400'"),html.replace("InStock","OutOfStock")):
            self.assertEqual(read_product(bad, url, "L"), (None, None))

    def test_mxbike_only_exact_item_and_visible_backorder(self):
        from shop_monitor import check_offer, keep_latest
        url = "https://mxbike.ru/product/p"
        html = """<script type="application/ld+json">{"@type":"Product","url":"/product/p",
          "offers":{"@type":"Offer","url":"/product/p","price":1500,"priceCurrency":"RUB",
           "availability":"https://schema.org/BackOrder"}}</script>
        <div class="mx-buybox"><span>Новая версия · В наличии</span>
        <div class="mx-buybox__status"><span class="mx-status mx-status--order">Под заказ · 3 месяца</span></div></div>"""
        label = "Как на странице магазина"
        self.assertEqual(read_product(html, url, label), (1500, False))
        self.assertEqual(read_product(html.replace("mx-buybox__status","recommend"), url, label), (1500, None))
        self.assertEqual(read_product(html.replace("Под заказ","Уточните"), url, label), (1500, None))
        self.assertEqual(read_product(html.replace("/product/p","/product/q"), url, label), (None, None))
        self.assertEqual(read_product(html, url, "44"), (1500, None))
        with patch("shop_monitor.fetch", return_value=(html,url)):
            price,stock,_,_,sizes,backorder = check_offer(url, label)
        offer = {}
        apply_observation(offer, (price,stock), NOW, sizes, backorder)
        self.assertTrue(offer["backorder"])
        saved = {}
        keep_latest(saved, offer)
        self.assertTrue(saved["backorder"])
        apply_observation(saved, (None, None), NOW)
        self.assertNotIn("backorder",saved)
        sold = """<script type="application/ld+json">{"@type":"Product","url":"/product/p"}</script>
        <div class="mx-buybox"><div class="mx-buybox__status">
        <div class="mx-buybox__unavailable">Товар закончился</div></div></div>"""
        self.assertEqual(read_product(sold,url,label),(None,False))
        self.assertEqual(read_product(sold.replace("mx-buybox__status","other"),url,label),(None,None))

    def test_partial_response_does_not_abort_other_shops(self):
        from http.client import IncompleteRead
        from shop_monitor import check_offer
        with patch("shop_monitor.fetch", side_effect=IncompleteRead(b"partial")):
            self.assertEqual(check_offer(URL, "43"), (None, None, [], None))

    def test_crossenduro_explicit_stock_conflict_and_unknown(self):
        url = "https://crossenduro.ru/catalog/boots/"
        base = '<meta property="og:type" content="product"><meta itemprop="price" content="69000">'
        in_stock_meta = '<meta itemprop="availability" content="http://schema.org/InStock">'
        out_stock_meta = '<meta itemprop="availability" content="http://schema.org/OutOfStock">'
        row = lambda txt: f'<p class="product-stock-data__row">{txt}</p>'
        # Explicit in-stock matches schema
        self.assertEqual(
            read_product(base + in_stock_meta + row("В наличии на складе, доставка 1-2 дня"), url),
            (69000.0, True),
        )
        # Explicit out-of-stock matches schema or stands alone without schema
        self.assertEqual(read_product(base + out_stock_meta + row("Нет в наличии"), url), (69000.0, False))
        self.assertEqual(read_product(base + row("Нет в наличии"), url), (69000.0, False))
        # Conflict between visible row and schema -> unknown
        self.assertEqual(read_product(base + in_stock_meta + row("Нет в наличии"), url), (69000.0, None))
        self.assertEqual(read_product(base + out_stock_meta + row("В наличии"), url), (69000.0, None))
        # Conflicting multi-variant meta must not be overridden by a generic visible row
        self.assertEqual(
            read_product(base + out_stock_meta + in_stock_meta + row("В наличии"), url),
            (69000.0, None),
        )
        # Unknown phrasing ("Уточняйте наличие", "Под заказ") overrides schema
        self.assertEqual(read_product(base + in_stock_meta + row("Уточняйте наличие"), url), (69000.0, None))
        self.assertEqual(read_product(base + in_stock_meta + row("Под заказ"), url), (69000.0, None))

    def test_queue_prioritizes_unconfirmed_on_equal_attempt_and_normalizes_z_utc(self):
        from shop_monitor import keep_latest
        # Z and +00:00 at the same second must not overwrite newer observations
        offer = {"price": 10000, "priceCheckedAt": "2026-12-03T19:00:01+00:00"}
        older_z = {"price": 9000, "priceCheckedAt": "2026-12-03T19:00:00Z"}
        keep_latest(offer, older_z)
        self.assertEqual(offer["price"], 10000)
        newer_z = {"price": 9500, "priceCheckedAt": "2026-12-03T19:00:02Z"}
        keep_latest(offer, newer_z)
        self.assertEqual(offer["price"], 9500)

        # Equal lastAttemptedAt: unconfirmed offers are scheduled ahead of confirmed ones
        same_attempt = "2026-12-03T06:00:00Z"
        offers = []
        for idx in range(MAX_OFFERS_PER_STORE + 1):
            item = {"store": "Shop", "url": f"{URL}/{idx}", "price": 10000, "oldPrice": None,
                    "inStock": True, "lastAttemptedAt": same_attempt}
            if idx < MAX_OFFERS_PER_STORE:
                item["priceCheckedAt"] = same_attempt
                item["stockCheckedAt"] = same_attempt
            offers.append(item)
        baseline = {"products": [{"id": "boots", "images": [], "variants": [{"label": "42", "offers": offers}]}]}
        now = datetime.fromisoformat("2026-12-03T18:00:00+00:00")
        with patch("shop_monitor.check_offer", return_value=(9900, True, [], None)) as check:
            refresh(baseline, deepcopy(baseline), now)
        checked_urls = {call.args[0] for call in check.call_args_list}
        self.assertEqual(len(checked_urls), MAX_OFFERS_PER_STORE)
        self.assertIn(f"{URL}/{MAX_OFFERS_PER_STORE}", checked_urls)

    def test_bvdshop_preorder_requires_schema_and_visible_status(self):
        from shop_monitor import parse_page
        url = "https://bvdshop.ru/aksessuary/chehol"
        label = "Как на странице магазина"
        schema = (
            '<script type="application/ld+json">{"@type":"Product","offers":{'
            '"@type":"Offer","availability":"https://schema.org/PreOrder",'
            f'"url":"{url}","price":"3990.00","priceCurrency":"RUB"}}}}</script>'
        )
        delivery = '<div class="section-product-avail__item section-product-avail__item_delivery-is-expected"> Доступно к заказу </div>'
        in_stock = '<div class="section-product-avail__item section-product-avail__item_in-stock"> В наличии </div>'

        page = parse_page(schema + delivery, url)
        self.assertEqual(read_product(schema + delivery, url, label, page=page), (3990.0, False))
        self.assertTrue(page.backorder)

        # Conflicting in-stock badge or missing delivery text -> unknown stock
        page_conflict = parse_page(schema + delivery + in_stock, url)
        self.assertEqual(read_product(schema + delivery + in_stock, url, label, page=page_conflict), (3990.0, None))
        self.assertFalse(page_conflict.backorder)
        self.assertEqual(read_product(schema, url, label), (3990.0, None))
        self.assertEqual(read_product(schema.replace("PreOrder", "InStock") + in_stock, url, label), (3990.0, True))

    def test_motorrika_preorder_requires_hidden_cart_and_preorder_button(self):
        from shop_monitor import parse_page
        url = "https://motorrika.ru/spares/zapchasti-yamaha/yamaha-filtr"
        label = "Как на странице магазина"
        base = '<meta property="og:type" content="product"><meta itemprop="price" content="10200">'
        hidden_cart = '<span class="in-stock"><style>#button-cart {display: none !important;}</style></span>'
        btn_preorder = '<input type="button" class="zakazVOninClick btn" data-id="4" value="Предзаказ" style="display: block;" />'
        btn_oneclick = '<input type="button" class="zakazVOninClick btn" data-id="2" value="Заказ в один клик" style="display: block;" />'

        page = parse_page(base + hidden_cart + btn_preorder, url)
        self.assertEqual(read_product(base + hidden_cart + btn_preorder, url, label, page=page), (10200.0, False))
        self.assertTrue(page.backorder)

        # Without hidden cart or with one-click order button -> unknown stock
        self.assertEqual(read_product(base + '<span class="in-stock"></span>' + btn_preorder, url, label), (10200.0, None))
        self.assertEqual(read_product(base + hidden_cart + btn_oneclick, url, label), (10200.0, None))

    def test_motostyles_always_in_stock_phrase(self):
        url = "https://motostyles.ru/catalog/aksessuary/491769/"
        label = "Как на странице магазина"
        row = """<span itemprop="offers" itemtype="https://schema.org/Offer">
          <link itemprop="url" href="/catalog/aksessuary/491769/"><meta itemprop="priceCurrency" content="RUB">
          <meta itemprop="price" content="10390"><link itemprop="availability" href="http://schema.org/InStock"></span>"""
        html = '<div id="bx_12_491769" class="product-info"><span class="store_view">Всегда в наличии</span>' + row + '</div>'
        self.assertEqual(read_product(html, url, label), (10390.0, True))
        self.assertEqual(read_product(html.replace("InStock", "OutOfStock"), url, label), (None, None))

    def test_atvarmor_variable_product_variations_and_range(self):
        from html import escape
        import json
        from shop_monitor import parse_page
        url = "https://atvarmor.ru/product/dzhersi-atvarmor-club"
        label = "Как на странице магазина"
        schema = (
            '<script type="application/ld+json">{"@type":"Product",'
            f'"url":"{url}","offers":[{{"@type":"AggregateOffer","lowPrice":"3490","highPrice":"6250",'
            f'"availability":"https://schema.org/InStock","url":"{url}","priceCurrency":"RUB"}}]}}'
            '</script>'
        )
        variations = [
            {"display_price": 3490, "is_in_stock": True, "attributes": {"attribute_pa_size": "s"}},
            {"display_price": 6250, "is_in_stock": True, "attributes": {"attribute_pa_size": "2xl"}},
        ]
        form = f'<form data-product_variations="{escape(json.dumps(variations))}"></form>'
        page = parse_page(schema + form, url)
        self.assertEqual(read_product(schema + form, url, label, page=page), (None, True))
        self.assertEqual(page.variant_range, [3490.0, 6250.0])
        self.assertEqual(page.available_sizes, ["S", "2XL"])

        # Uniform price across available variations returns exact price
        same = [
            {"display_price": 3490, "is_in_stock": True, "attributes": {"attribute_pa_size": "s"}},
            {"display_price": 3490, "is_in_stock": True, "attributes": {"attribute_pa_size": "m"}},
        ]
        form_same = f'<form data-product_variations="{escape(json.dumps(same))}"></form>'
        page_same = parse_page(schema + form_same, url)
        self.assertEqual(read_product(schema + form_same, url, label, page=page_same), (3490.0, True))
        self.assertIsNone(page_same.variant_range)

        # Out-of-bounds variation price rejected
        bad = [{"display_price": 99999, "is_in_stock": True, "attributes": {"attribute_pa_size": "s"}}]
        form_bad = f'<form data-product_variations="{escape(json.dumps(bad))}"></form>'
        self.assertEqual(read_product(schema + form_bad, url, label), (None, None))

    def test_gallery_filters_orb_blocked_external_image_hosts(self):
        good = "https://daysen.ru/upload/iblock/b1e/glove.png"
        orb_urls = [
            "https://sevenmx.com/cdn/shop/products/Annex.Dot.Glove.Flo-Orange.23.1.jpg?v=1656020040",
            "https://images.cmsnl.com/img/products/gear-sprocket-wheel_big2XJ2544020-01_5bcd.jpg",
        ]
        baseline = {"products": [{"id": "glove", "images": orb_urls, "variants": []}]}
        previous = {"products": [{"id": "glove", "images": [good, *orb_urls], "variants": []}]}
        refresh(baseline, previous, datetime.fromisoformat(NOW))
        self.assertEqual(baseline["products"][0]["images"], [good])
