"""Offline checks for trusted, duration-specific rental prices and snapshot fallback."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import rental_monitor as rm


# Short fixtures, not a production seed. Synthetic amounts must flow through
# the parsers, even when a cheap subscription, class or guide is advertised.
PIT = """<title>Прокат эндуро и питбайков в Домодедово</title>
Пробное занятие 1 час 4 000 ₽ при покупке абонемента
<div>Групповой заезд 1,5 часа от 6&nbsp;700 ₽</div>
Будни 6 700 / выходные 7 900 ₽ Группа до 6 человек
Расширенный заезд 2 часа от 8 100 ₽ Будни 8 100 / выходные 9 900 ₽ Группа"""
TRAIL = """Полная экипировка, - Сопровождение гида-инструктора, - Старт на базе.
| Категория | 3 часа (тур) | Тур «Экстрим» (5 часов) | Дневной тур (7–8 часов)
| Питбайки 125 кубов | 7 100 ₽ | 11 100 ₽ | 16 000 ₽ |
| Китайские полноразмерные | 11 300 ₽ | 15 100 ₽ | 22 000 ₽ | Обучение 2 часа 5 000 ₽"""
FEE = "руб / 2 часа За 2 часа с полной экипировкой. Инструктор оплачивается отдельно: 1200 руб / 1 час"
PRO = (f"Тарифы Стоимость услуг проката Питбайк 5200 {FEE} Записаться на прокат "
       f"Эндуро мотоцикл 6200 {FEE} Забронировать эндуро "
       f"Полноразмерный эндуро мотоцикл 7200 {FEE} Забронировать")
PUSH = ("Цена проката в Пушкино 4300 руб Катание на кроссовом мотоцикле, "
        "Питбайк (для новичков, с 14 лет), 1 час Записаться "
        "7500 руб Катание на кроссовом мотоцикле, кроссовый мотоцикл (для опытного), 2 часа Записаться")
ZVEN = ("Цена проката в Звенигороде 4500 руб Прогулка на мотоцикле, 1 час Записаться "
        "1500 руб Обучение Записаться 7500 руб Прогулка на мотоцикле, 2 часа Записаться "
        "10500 руб Прогулка на мотоцикле, 3 часа Записаться "
        "13500 руб Прогулка на мотоцикле, 4 часа Записаться")
PAGES = {"r1": TRAIL, "r2": PIT.replace("Домодедово", "Истре"), "r4": PIT,
         "r5": PUSH, "r12": ZVEN, "r22": PRO}


def epic(bike):
    return (f"Прокат мотоцикла - {bike} Цена понедельник – четверг: • 1 час — 3 100 ₽ с человека • 2 часа — 5100 ₽ с человека "
            "Пятница, суббота, воскресенье и праздничные дни: • 1 час — 4 100 ₽ с человека • 2 часа — 6 100 ₽ с человека "
            "В стоимость проката входит: аренда техники, сопровождение инструктора, полный комплект экипировки")


PAGES.update({
    "r7": "Хард от 3000 ₽ Прокат эндуро 150-250 куб. Стоимость: 1 час – 5300 ₽ 2 часа – 8500 ₽ Каждый следующий час – 3000 ₽ В прокате эндуро",
    "r20": "Промокод 3000 ₽ 1 час проката Для кого Новички Требования есть навыки управления эндуро или городским мотоциклом (опыт) Стоимость — 5700 руб. каждый следующий час — 4 500 руб. 2 часа проката Для кого Группа Требования нет Стоимость — 8100 руб. каждый следующий час",
    "r6":"Цена зависит от времени проката 4100 руб Катание на кроссовом мотоцикле, Питбайк (для новичков, с 14 лет), 1 час Записаться на катания Подарочный сертификат 7100 руб Катание на кроссовом мотоцикле, кроссовый мотоцикл (для опытного), 2 часа Записаться",
    "r8":epic("Питбайк")+" "+epic("Эндуро"),
    "r11":"Позвонить 3100 ₽ за час на человека, всё включено",
    "r13":"Тренировка в группе до 5 человек 2 часа 7 100 ₽ с понедельника по четверг 9 100 ₽ с пятницы по воскресенье Забронировать Персональная тренировка 2 часа 11 000 ₽ с понедельника по четверг 14 000 ₽ с пятницы по воскресенье Забронировать",
    "r19":"Аренда бензинового эндуро С механикой. Цена в час: 3400 руб. Забронировать эндуро Аренда электрического эндуро Автомат. Цена в час: 3800 руб. Забронировать эндуро"
})


PAGES.update({
    "r3": "Мото тур эндуро лайт 2 часа - 7400 руб. 16+ Дзержинский Групповые заезды по выходным: Записаться онлайн от 7400 р.",
    "r9": "MotoAcademy Брёхово Аренда и прокат мотоциклов Занятие 7100 р. Включено: мотоцикл, экипировка и инструктор. Продолжительность: 1 занятие — 1,5 часа Занятие проводится в малых группах",
    "r14": "МотоБайкЛэнд Сертификат 2000 рублей Аренда мотоцикла Falcon A8 300 1 час - 7 100₽ 2 часа - 10 000₽ 3 часа - 15 000₽ Забронировать Аренда питбайка Falcon 125 1 час - 5 100₽ 2 часа - 7 000₽ 3 часа - 11 000₽ Забронировать",
    "r15": "Аренда мотоциклов Project18 " + " ".join(
        f"{bike} обязателен залог {deposit}.000₽ Условия тура Цена от {price}₽ в сутки"
        for bike,deposit,price in (("Yamaha Tenere 700",30,16100),("KTM Adventure 890 R",30,17000),
                                   ("Husqvarna 701 enduro",20,14000),("CFMOTO 450MT",20,11000))),
    "r16": "Adventure Rent Moscow задатка от 1 до 4 суток - 30% " + " ".join(
        f"{bike} От 1 до 2 суток – {price},00 руб/сут, пробег свыше 600 км – 30 руб/км. От 10 суток – 5100,00 руб/сут"
        for bike,price in (("BMW F800GS Adventure",9100),("BMW R1200GS Adventure LC",14100),("BMW R1250GS Adventure",16100))),
    "r17": ("ЭНДУРОПРОКАТ.МОСКВА +7 993 256 256 4 Село Петрово-Дальнее СТОИМОСТЬ УСЛУГ "
            "ЭНДУРО-МАРШРУТ 1 ТРЕНИРОВКА + 2 часа чистого времени катания + Подготовленный мотоцикл "
            "+ Комплект экипировки + Инструктор на группу + Группа до 4-5 человек 7300 ЗАПИСАТЬСЯ "
            "ЭНДУРО-МАРШРУТ 5 ТРЕНИРОВОК 33500 ЗАПИСАТЬСЯ"),
    "r18": "Дзержинский Цена проката эндуро Прокат эндуро 150-250 1 час — 5200 ₽ 2 часа — 8500 ₽ Погнали Обучение 1 час — 11000 ₽ Прокат эндуро 300 куб.см водянка 1 час — 6200 ₽ 2 часа (только для опытных)— 10500 ₽",
    "r21": ("title: 'Маршрут «Начинающий»', main: 'Первый час — <b>3700 ₽</b>', sub: 'Доп. час — 2500 ₽ · Минимум 2 часа' "
            "title: 'Маршрут «Прогулочный»', main: '2 часа — <b>6500 ₽</b>' "
            "title: 'Маршрут «Вызов»', main: '2 часа — <b>8600 ₽</b>'"),
    "r23": "Ерино Родео Цены на прокат эндуро мотоциклов комплект экипировки и инструктор Продолжительность выезда — 2 часа. Заезды проходят в группах, два класса. 8.100р 12.000р KTM / GASGAS Hasky / Honda"
})


class RentalMonitorTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "live-rentals.json"

    def snapshot(self):
        pages = {rm.SOURCES[k]: v for k, v in PAGES.items()}
        with patch.object(rm, "fetch", side_effect=pages.__getitem__):
            return rm.export(self.path)

    def test_only_exact_package_prices(self):
        result = self.snapshot()
        self.assertEqual(json.loads(self.path.read_text(encoding="utf-8")), result)
        self.assertFalse(result["partial"])
        self.assertFalse(result["collectionFailed"])
        self.assertEqual(result["successCount"], len(PAGES))
        items = {x["id"]: x for x in result["items"]}
        self.assertEqual(set(items), set(rm.SOURCES))
        prices = {k: [t["weekdayPrice"] for t in v["tariffs"]] for k, v in items.items()}
        self.assertEqual(prices, {"r1": [7100, 11300, 11100, 15100], "r2": [6700, 8100],
                                  "r4": [6700, 8100], "r5": [4300, 7500],
                                  "r7":[5300,8500],"r20":[5700,8100],
                                  "r6":[4100,7100],"r8":[3100,5100,3100,5100],"r11":[3100],"r13":[7100,11000],"r19":[3400,3800],
                                  "r12": [4500, 7500, 10500, 13500], "r22": [5200, 6200, 7200],
                                  "r3":[None], "r9":[7100], "r14":[7100,10000,15000,5100,7000,11000],
                                  "r15":[16100,17000,14000,11000], "r16":[9100,14100,16100],
                                  "r17":[7300], "r18":[5200,8500,6200,10500], "r21":[6200,6500,8600], "r23":[8100]})
        self.assertEqual(items["r3"]["tariffs"][0]["weekendPrice"],7400)
        self.assertTrue(items["r3"]["tariffs"][0]["weekendOnly"])
        self.assertEqual(items["r15"]["tariffs"][-1]["deposit"],20000)
        self.assertEqual(items["r16"]["tariffs"][0]["durationMinutes"],1440)
        self.assertEqual(items["r14"]["tariffs"][3]["bikeClass"],"Питбайк")
        for rid in ("r2", "r4"):
            row = items[rid]["tariffs"][0]
            self.assertEqual(row["durationMinutes"], 90)
            self.assertEqual(row["weekendPrice"], 7900)
            self.assertIsNone(row["bikeClass"])
        self.assertEqual(items["r22"]["tariffs"][0]["instructorHourlyPrice"], 1200)
        self.assertIn("1 200", items["r22"]["note"])
        self.assertNotIn("available", items["r22"])

    def test_wrong_branch_inconsistent_prices_and_unexpected_terms_rejected(self):
        for rid, page in (
            ("r3",PAGES["r3"].replace("от 7400","от 7900")),
            ("r9",PAGES["r9"].replace("1,5 часа","1 час")),
            ("r14",PAGES["r14"].replace("Falcon 125","Falcon 150")),
            ("r15",PAGES["r15"].replace("30.000","50.000")),
            ("r16",PAGES["r16"].replace("1 до 2 суток","3 до 6 суток")),
            ("r17",PAGES["r17"].replace("Петрово-Дальнее","Другое село")),
            ("r17",PAGES["r17"].replace("1 ТРЕНИРОВКА","5 ТРЕНИРОВОК")),
            ("r17",PAGES["r17"].replace("2 часа","1 час")),
            ("r17",PAGES["r17"].replace("Инструктор на группу","Инструктор за доплату")),
            ("r18",PAGES["r18"].replace("только для опытных","без ограничений")),
            ("r21",PAGES["r21"].replace("Минимум 2 часа","Минимум 3 часа")),
            ("r23",PAGES["r23"].replace("2 часа","3 часа")),
            ("r7", PAGES["r7"].replace("150-250", "300")),
            ("r20", PAGES["r20"].replace("2 часа проката", "2 часа проката Свои")),
            ("r2", PIT),
            ("r4", PIT.replace("от 6&nbsp;700", "от 5 100")),
            ("r4", PIT.replace("2 часа", "1 час")),
            ("r4", PIT + PIT.replace("7 900", "8 000")),
            ("r4", PIT.replace("7 900 ₽", "7 900 ₽* только по абонементу")),
            ("r4", "<script>" + PIT + "</script>"),
            ("r1", TRAIL.replace("3 часа", "4 часа")),
            ("r5", PUSH.replace("Пушкино", "Истре")),
            ("r12", ZVEN.replace("2 часа", "3 часа")),
            ("r22", PRO.replace("1200", "1500", 1)),
            ("r22", PRO.replace("2 часа", "1 час")),
        ):
            with self.subTest(rid=rid, page=page[:60]), self.assertRaises(ValueError):
                rm.parse(rid, page)

    def test_first_run_failure_never_creates_false_success(self):
        with patch.object(rm, "fetch", side_effect=TimeoutError):
            result = rm.export(self.path)
        self.assertTrue(result["collectionFailed"])
        self.assertFalse(result["partial"])
        self.assertIsNone(result["lastSuccessAt"])
        self.assertEqual(result["items"], [])

    def test_stale_data_keeps_real_check_time_on_partial_and_total_failure(self):
        good = self.snapshot()
        before = "2024-07-11T03:04:05Z"
        for row in good["items"]:
            row["checkedAt"] = before
        with patch.object(rm, "fetch", side_effect=lambda url: PIT if url == rm.SOURCES["r4"] else "Captcha"):
            part = rm.export(self.path, good)
        self.assertTrue(part["partial"])
        self.assertEqual(part["successCount"], 1)
        for row in part["items"]:
            if row["id"] == "r4":
                self.assertEqual((row["status"], row["checkedAt"]), ("ok", part["attemptedAt"]))
            else:
                self.assertEqual((row["status"], row["checkedAt"]), ("stale", before))
        with patch.object(rm, "fetch", side_effect=OSError):
            failed = rm.export(self.path, self.path)
        self.assertTrue(failed["collectionFailed"])
        self.assertEqual(failed["lastSuccessAt"], part["lastSuccessAt"])
        self.assertTrue(all(x["status"] == "stale" for x in failed["items"]))
        self.assertEqual([x["tariffs"] for x in failed["items"]], [x["tariffs"] for x in good["items"]])

    def test_public_pricing_is_read_as_text_only_from_the_club(self):
        front = 'ЭндуроЛидер Салтыковка <script type="text/babel" src="data.jsx?v=10"></script>'
        source = "const PRICING = [" + PAGES["r21"] + "];"
        with patch.object(rm,"_read_source",side_effect=[front,source]) as read:
            self.assertEqual(rm.parse("r21",rm.fetch(rm.SOURCES["r21"]))[0][0],(6200,6200))
            self.assertEqual(read.call_args.args[0],"https://prokatenduromsk.ru/data.jsx?v=10")
        for bad in ["https://example.org/data.jsx?v=10","../data.jsx?v=10","data.jsx?next=a"]:
            with patch.object(rm,"_read_source",return_value=front.replace("data.jsx?v=10",bad)) as read:
                with self.assertRaises(ValueError):
                    rm.fetch(rm.SOURCES["r21"])
                read.assert_called_once()

    def test_cache_cannot_redirect_rename_or_retime_tariffs(self):
        bad = self.snapshot()
        bad["items"][0]["sourceUrl"] = "https://example.org/"
        bad["items"][1]["tariffs"][0]["durationMinutes"] = 1
        bad["items"][2]["checkedAt"] = "2999-01-01T00:00:00Z"
        bad["items"][3]["tariffs"][0]["weekdayPrice"] = -1
        bad["items"][4]["tariffs"] = []
        for entry in bad["items"][5:]:
            entry["tariffs"][0]["label"] = "<img>"
        with patch.object(rm, "fetch", side_effect=OSError):
            result = rm.export(self.path, bad)
        self.assertEqual(result["items"], [])
        with self.assertRaises(ValueError):
            rm.fetch("https://example.org/")
        self.assertIsNone(rm.NoRedirect().redirect_request(None))


class FleetTests(unittest.TestCase):
    def test_exact_model_names(self):
        html = "<div>BSE Z1 Enduro</div><p>BSE Z3 Enduro</p><p>BSE Z5 Enduro</p><script>BSE Z7 Enduro</script>"
        self.assertEqual(rm.fleet_models("r4",html),["BSE Z1 Enduro","BSE Z3 Enduro","BSE Z5 Enduro"])
        self.assertEqual(rm.fleet_models("r2",html),[])
        self.assertEqual(rm.fleet_models("r4","<div>BSE Z1 Enduro</div>"),[])


if __name__ == "__main__":
    unittest.main()
