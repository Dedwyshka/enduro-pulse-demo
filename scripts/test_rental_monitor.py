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
        self.assertEqual(result["successCount"], 6)
        items = {x["id"]: x for x in result["items"]}
        self.assertEqual(set(items), set(rm.SOURCES))
        prices = {k: [t["weekdayPrice"] for t in v["tariffs"]] for k, v in items.items()}
        self.assertEqual(prices, {"r1": [7100, 11300, 11100, 15100], "r2": [6700, 8100],
                                  "r4": [6700, 8100], "r5": [4300, 7500],
                                  "r12": [4500, 7500, 10500, 13500], "r22": [5200, 6200, 7200]})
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

    def test_cache_cannot_redirect_rename_or_retime_tariffs(self):
        bad = self.snapshot()
        bad["items"][0]["sourceUrl"] = "https://example.org/"
        bad["items"][1]["tariffs"][0]["durationMinutes"] = 1
        bad["items"][2]["checkedAt"] = "2999-01-01T00:00:00Z"
        bad["items"][3]["tariffs"][0]["weekdayPrice"] = -1
        bad["items"][4]["tariffs"] = []
        bad["items"][5]["tariffs"][0]["label"] = "<img>"
        with patch.object(rm, "fetch", side_effect=OSError):
            result = rm.export(self.path, bad)
        self.assertEqual(result["items"], [])
        with self.assertRaises(ValueError):
            rm.fetch("https://example.org/")
        self.assertIsNone(rm.NoRedirect().redirect_request(None))


if __name__ == "__main__":
    unittest.main()
