"""Unit-тесты для scripts/races_monitor.py."""

from __future__ import annotations

from datetime import date, datetime, timezone
import json
from pathlib import Path
import tempfile
import unittest
from unittest import mock

import races_monitor as rm


TODAY = date(2026, 12, 5)
NOW_UTC = datetime(2026, 12, 5, 17, 30, 0, tzinfo=timezone.utc)
NOW_MS = int(NOW_UTC.timestamp() * 1000)

FAKE_JPG = b"\xff\xd8\xff\xe0" + (b"\x00" * 1600)


class RacesMonitorTest(unittest.TestCase):
    def test_enduro_club_list_filters_garbage_and_far_dates(self):
        html_list = """
        <div class="card features"><a href="//enduro-club.ru/781"><div class="media">
          <img src="//media.enduro-club.ru/file/img/res/1/old.jpg">
          <h4 class="card-title">Grand Enduro Sprint: 2-й этап</h4>
          <p><b>Дата:</b> 26.07.2029</p>
          <p class="card-text">г. Павловский Посад, Московская область</p>
        </div></a></div>
        <div class="card features"><a href="//enduro-club.ru/1284"><div class="media">
          <img src="//media.enduro-club.ru/file/img/res/1/test.jpg">
          <h4 class="card-title">Тестовая гонка</h4>
          <p><b>Дата:</b> 11.01.2027</p>
          <p class="card-text">Воронеж</p>
        </div></a></div>
        <div class="card features"><a href="//enduro-club.ru/1283"><div class="media">
          <img src="//media.enduro-club.ru/file/img/res/1/opana.webp">
          <h4 class="card-title">Гонка снежный переполох в честь ДР клуба Эндуро ОпаНа</h4>
          <p><b>Дата:</b> 12.12.2026</p>
          <p><b>Классы:</b> Хард, Хобби, Лайт, Леди</p>
          <p class="card-text">г.Егорьевск д.Кукшево</p>
        </div></a></div>
        """
        races = rm.parse_enduro_club_list(html_list, TODAY)
        self.assertEqual([r["id"] for r in races], ["ec-1283"])
        self.assertEqual(races[0]["classes"], [])  # не берём захардкоженные классы с главной
        self.assertTrue(races[0]["isMskMo"])
        self.assertEqual(races[0]["city"], "Егорьевск")
        self.assertEqual(races[0]["region"], "Московская область")

    def test_enduro_club_detail_extracts_real_classes_status_fee_and_coords(self):
        base = {
            "id": "ec-1283",
            "source": "enduro-club",
            "sourceLabel": "Enduro Club",
            "title": "Гонка снежный переполох",
            "startDate": "2026-12-12",
            "endDate": "2026-12-12",
            "city": "Егорьевск",
            "region": "Московская область",
            "locationText": "г.Егорьевск д.Кукшево",
            "isMskMo": True,
            "discipline": "Эндуро",
            "classes": [],
            "registrationStatus": "announced",
            "registrationLabel": "Анонс",
            "competitorsCount": None,
            "maxCompetitors": None,
            "feeText": "",
            "summary": "",
            "url": "https://enduro-club.ru/1283",
            "extraUrls": [],
            "poster": "",
            "coords": None,
        }
        detail_html = """
        <a id="header_reg_button">Информация</a>
        <a id="header_reg_button">РЕГИСТРАЦИЯ</a>
        <div class="page page_sel" id="page_main">
          <!--<div class="section-title"><h3>Скрытый заголовок</h3></div>-->
          <p>Трасса: кантри-кросс, брёвна. Стартовый взнос 3 000 руб. Координаты: 55.361326, 38.978233.</p>
        </div>
        <div class="page" id="page_racer">
          <table class="table_result">
            <tr><td colspan="5"><b>Хобби</b></td></tr>
            <tr><td><div class="td_text  nodivider"><b>1</b></div></td><td>Иван</td></tr>
            <tr><td><div class="td_text nodivider"><b>2</b></div></td><td>Петр</td></tr>
            <tr><td colspan="5"><b>Лайт</b></td></tr>
            <tr><td><div class="td_text nodivider"><b>3</b></div></td><td>Анна</td></tr>
            <tr><td colspan="5"><b>ПитБайк</b></td></tr>
          </table>
        </div>
        <div class="page" id="page_result"></div>
        """
        enriched = rm.enrich_enduro_club_detail(base, detail_html, TODAY)
        self.assertEqual(enriched["registrationStatus"], "open")
        self.assertEqual(enriched["classes"], ["Хобби", "Лайт", "ПитБайк"])
        self.assertEqual(enriched["competitorsCount"], 3)
        self.assertEqual(enriched["feeText"], "3 000 ₽")
        self.assertEqual(enriched["coords"], {"lat": 55.361326, "lng": 38.978233})
        self.assertEqual(enriched["discipline"], "Кантри-кросс / Эндуро")
        self.assertNotIn("page_main", enriched["summary"])
        self.assertNotIn("Скрытый заголовок", enriched["summary"])

        closed_html = detail_html.replace(">РЕГИСТРАЦИЯ<", ">РЕГИСТРАЦИЯ закрыта<")
        self.assertEqual(rm.enrich_enduro_club_detail(base, closed_html, TODAY)["registrationStatus"], "closed")

    def test_marshalone_parsing_filters_sport_type_and_loads_classes(self):
        payload = {
            "status": "SUCCESS",
            "data": [
                {
                    "rUid": "uid-moto-1",
                    "name": "Sabitov_Race",
                    "date": "2026-12-19",
                    "sportType": {"code": "0910007511Я"},
                    "private": False,
                    "deleted": False,
                    "raceState": 0,
                    "startRegistration": NOW_MS - 3600_000,
                    "endRegistration": 0,
                    "competitorsCount": 9,
                    "maxCompetitors": 100,
                    "titlePicture": "pic123",
                    "description": "<p>Зимняя эндуро-гонка!</p>",
                    "city": {
                        "name": "Верхнеяркеево",
                        "address": "Верхнеяркеево, Респ. Башкортостан",
                        "gps": {"latitude": 55.4504546, "longitude": 54.3074796},
                    },
                },
                {
                    "rUid": "uid-ski-skip",
                    "name": "Лыжня России",
                    "date": "2026-12-20",
                    "sportType": {"code": "OTHER_SPORT"},
                    "private": False,
                    "deleted": False,
                },
                {
                    "rUid": "uid-private-skip",
                    "name": "Закрытый старт",
                    "date": "2026-12-20",
                    "sportType": {"code": "0910007511Я"},
                    "private": True,
                    "deleted": False,
                },
            ],
        }
        races = rm.parse_marshalone_races(payload, TODAY, NOW_MS)
        self.assertEqual(len(races), 1)
        race = rm.enrich_marshalone_classes(
            races[0],
            {"status": "SUCCESS", "data": [{"name": "Шипы", "description": "Взнос 3500 р."}, {"name": "Без шипов"}]},
        )
        self.assertEqual(race["id"], "mo-uid-moto-1")
        self.assertEqual(race["registrationStatus"], "open")
        self.assertEqual(race["classes"], ["Шипы", "Без шипов"])
        self.assertEqual(race["feeText"], "3 500 ₽")
        self.assertEqual(race["poster"], "https://fget.marshalone.ru/files/race/uid/pic123")
        self.assertFalse(race["isMskMo"])

    def test_telegram_raceenduro_parses_race_and_filters_ads_and_digests(self):
        tg_html = """
        <div class="tgme_widget_message_wrap">
          <div data-post="raceenduro/2979">
            <a class="tgme_widget_message_photo_wrap" style="background-image:url('https://cdn.example/poster1.jpg')"></a>
            <div class="tgme_widget_message_text">12 декабря 2026 – Снежный переполох<br/>Московская обл., м.о. Егорьевск<br/><br/>Классы<br/>Хобби<br/>Лайт<br/>Питбайк<br/><br/>Взнос – 3 000 р.<br/>Регистрация</div>
            <time datetime="2026-11-30T10:55:41+00:00"></time>
          </div>
        </div>
        <div class="tgme_widget_message_wrap">
          <div data-post="raceenduro/2981">
            <div class="tgme_widget_message_text">Планируем выходные правильно<br/>12-13 декабря<br/>Снежный переполох</div>
            <time datetime="2026-12-04T09:48:41+00:00"></time>
          </div>
        </div>
        <div class="tgme_widget_message_wrap">
          <div data-post="raceenduro/2983">
            <div class="tgme_widget_message_text">НОВОГОДНИЙ ЭНДУРО ТУР В ГЕЛЕНДЖИК<br/>Всё включено</div>
            <time datetime="2026-12-05T12:06:48+00:00"></time>
          </div>
        </div>
        """
        posts = rm.parse_telegram_posts(tg_html, "raceenduro")
        races = rm.parse_raceenduro_posts(posts, TODAY)
        self.assertEqual(len(races), 1)
        r = races[0]
        self.assertEqual(r["id"], "tg-raceenduro-2979")
        self.assertEqual(r["startDate"], "2026-12-12")
        self.assertEqual(r["classes"], ["Хобби", "Лайт", "Питбайк"])
        self.assertEqual(r["feeText"], "3 000 ₽")
        self.assertTrue(r["isMskMo"])
        self.assertEqual(rm._extract_fee("Самая дешевая спортивная страховка: на 100 000 р. / на 1 000 000 р. за 8 000 р."), "")
        self.assertEqual(rm._clean_classes(["🤷‍♂️", " — ", "Хобби", "Лайт"]), ["Хобби", "Лайт"])

    def test_vseenduro_feed_skips_empty_and_ad_posts(self):
        tg_html = """
        <div class="tgme_widget_message_wrap">
          <div data-post="vseenduro/4671">
            <div class="tgme_widget_message_text">В новом. Видео есть свободное место ! Под вашу рекламную информацию!</div>
            <time datetime="2026-12-02T10:00:00+00:00"></time>
          </div>
        </div>
        <div class="tgme_widget_message_wrap">
          <div data-post="vseenduro/4675">
            <div class="tgme_widget_message_text">Как обещал, фильм о поездке в Краснодарский край, Небуг.</div>
            <time datetime="2026-12-03T15:52:52+00:00"></time>
          </div>
        </div>
        <div class="tgme_widget_message_wrap">
          <div data-post="vseenduro/4676">
            <div class="tgme_widget_message_text"></div>
            <time datetime="2026-12-03T15:52:52+00:00"></time>
          </div>
        </div>
        <div class="tgme_widget_message_wrap">
          <div data-post="vseenduro/4677">
            <a class="tgme_widget_message_photo_wrap" style="background-image:url('https://cdn.example/erino.jpg')"></a>
            <div class="tgme_widget_message_text">Зимний кантри-кросс и тренировка в Ерино Родео, Новая Москва — запись открыта!</div>
            <time datetime="2026-12-04T07:14:24+00:00"></time>
          </div>
        </div>
        """
        feed = rm.parse_vseenduro_feed(rm.parse_telegram_posts(tg_html, "vseenduro"))
        self.assertEqual(len(feed), 1)
        self.assertEqual(feed[0]["id"], "tg-vseenduro-4677")
        self.assertEqual(feed[0]["area"], "Новая Москва / МО")

    def test_is_msk_mo_precision(self):
        self.assertTrue(rm.is_msk_mo("г. Егорьевск, д. Кукшево"))
        self.assertTrue(rm.is_msk_mo("Московская обл., Павловский Посад"))
        self.assertTrue(rm.is_msk_mo("Дзержинский, ЮВАО"))
        self.assertFalse(rm.is_msk_mo("Дзержинск, Нижегородская область"))
        self.assertFalse(rm.is_msk_mo("Клинцы, Брянская область"))
        self.assertFalse(rm.is_msk_mo("Новороссийск, Краснодарский край"))
        self.assertFalse(rm.is_msk_mo("Чеченская Республика, г. Гудермес", "Регистрация в 10:00 МСК"))
        self.assertFalse(rm.is_msk_mo("Ленинградская обл., д. Вороний Остров", "Регистрация открыта"))

    def test_deduplication_prefers_primary_and_keeps_extra_urls(self):
        ec = {
            "id": "ec-1283",
            "source": "enduro-club",
            "sourceLabel": "Enduro Club",
            "title": "Гонка снежный переполох в честь ДР клуба",
            "startDate": "2026-12-12",
            "endDate": "2026-12-12",
            "city": "Егорьевск",
            "region": "Московская область",
            "locationText": "г. Егорьевск",
            "isMskMo": True,
            "discipline": "Кантри-кросс / Эндуро",
            "classes": ["Хобби", "Лайт"],
            "registrationStatus": "open",
            "registrationLabel": "Регистрация открыта",
            "competitorsCount": 6,
            "maxCompetitors": None,
            "feeText": "",
            "summary": "Описание",
            "url": "https://enduro-club.ru/1283",
            "extraUrls": [],
            "poster": "",
            "coords": {"lat": 55.361326, "lng": 38.978233},
        }
        tg = {
            "id": "tg-raceenduro-2979",
            "source": "tg-raceenduro",
            "sourceLabel": "Telegram @raceenduro",
            "title": "Снежный переполох",
            "startDate": "2026-12-12",
            "endDate": "2026-12-12",
            "city": "Егорьевск",
            "region": "Московская область",
            "locationText": "Московская обл., м.о. Егорьевск",
            "isMskMo": True,
            "discipline": "Эндуро",
            "classes": ["Хобби", "Лайт", "Питбайк"],
            "registrationStatus": "open",
            "registrationLabel": "Регистрация открыта",
            "competitorsCount": None,
            "maxCompetitors": None,
            "feeText": "3 000 ₽",
            "summary": "",
            "url": "https://t.me/raceenduro/2979",
            "extraUrls": [],
            "poster": "",
            "coords": None,
        }
        merged = rm.deduplicate_races([tg, ec])
        self.assertEqual(len(merged), 1)
        self.assertEqual(merged[0]["id"], "ec-1283")
        self.assertEqual(merged[0]["feeText"], "3 000 ₽")
        self.assertEqual(merged[0]["extraUrls"], [{"label": "Telegram @raceenduro", "url": "https://t.me/raceenduro/2979"}])

    def test_graceful_fallback_preserves_previous_source_on_failure(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            prev_races = root / "prev-races.json"
            prev_locals = root / "prev-locals.json"
            media_dir = root / "live-races"
            media_dir.mkdir()

            cached_name = "ec-1283-0123456789.jpg"
            (media_dir / cached_name).write_bytes(FAKE_JPG)

            prev_races.write_text(json.dumps({
                "checkedAt": "2026-12-05T16:00:00Z",
                "items": [{
                    "id": "ec-1283",
                    "source": "enduro-club",
                    "sourceLabel": "Enduro Club",
                    "title": "Снежный переполох",
                    "startDate": "2026-12-12",
                    "endDate": "2026-12-12",
                    "city": "Егорьевск",
                    "region": "Московская область",
                    "locationText": "Егорьевск",
                    "isMskMo": True,
                    "discipline": "Эндуро",
                    "classes": ["Хобби"],
                    "registrationStatus": "open",
                    "registrationLabel": "Регистрация открыта",
                    "competitorsCount": 6,
                    "maxCompetitors": None,
                    "feeText": "3 000 ₽",
                    "summary": "Сохранено из кеша",
                    "url": "https://enduro-club.ru/1283",
                    "extraUrls": [],
                    "poster": f"./assets/live-races/{cached_name}",
                    "coords": None,
                }],
            }, ensure_ascii=False), encoding="utf-8")
            prev_locals.write_text(json.dumps({
                "checkedAt": "2026-12-05T16:00:00Z",
                "feed": [{
                    "id": "tg-vseenduro-4677",
                    "source": "vseenduro",
                    "sourceLabel": "@vseenduro",
                    "publishedAt": "2026-12-04T07:14:24Z",
                    "title": "Тренировка в Ерино",
                    "summary": "Пост из кеша",
                    "url": "https://t.me/vseenduro/4677",
                    "area": "Новая Москва / МО",
                    "image": "",
                }],
            }, ensure_ascii=False), encoding="utf-8")

            races_out = root / "out-races.json"
            locals_out = root / "out-locals.json"
            with (
                mock.patch.object(rm, "fetch_enduro_club", return_value=None),
                mock.patch.object(rm, "fetch_marshalone", return_value=[]),
                mock.patch.object(rm, "fetch_tg_raceenduro", return_value=[]),
                mock.patch.object(rm, "fetch_vseenduro_feed", return_value=None),
            ):
                races_snap, locals_snap = rm.export_all(
                    races_out=races_out,
                    locals_out=locals_out,
                    media_dir=media_dir,
                    previous_races=str(prev_races),
                    previous_locals=str(prev_locals),
                    build_run_id="test-run",
                    now_utc=NOW_UTC,
                )

            self.assertEqual([r["id"] for r in races_snap["items"]], ["ec-1283"])
            self.assertEqual(races_snap["items"][0]["poster"], f"./assets/live-races/{cached_name}")
            self.assertTrue(any(f["id"] == "tg-vseenduro-4677" for f in locals_snap["feed"]))
            # Проверяем отсутствие битых ссылок в каталоге локалок
            urls = " ".join(e["url"] for e in locals_snap["directory"])
            for broken in ("enduroprokat.moscow", "enduroclub_ru", "t.me/bouiny_est"):
                self.assertNotIn(broken, urls)


if __name__ == "__main__":
    unittest.main()

class RaceAuditTest(unittest.TestCase):
    def parse(self, text, day=15):
        return rm.parse_raceenduro_posts([dict(postNum=9,url="https://example.test",text=text)],date(2026,12,day))[0]

    def test_registration_and_range(self):
        for message,status in [("закрыта","closed"),("ещё не открыта","announced"),("откроется завтра","announced"),("открыта","open")]:
            race=self.parse("20–22 декабря 2026 – Зимний спринт\nРегистрация "+message,21)
            self.assertEqual(race["registrationStatus"],status)

    def test_new_year_and_tournament(self):
        item=self.parse("31 декабря – 2 января 2027 – Эндуро-турнир в Калуге")
        self.assertEqual((item["startDate"],item["endDate"]),("2026-12-31","2027-01-02"))

    def test_distinct_cities(self):
        a=dict(id="1",title="Зимний спринт",city="Тула",startDate="2026-12-28")
        self.assertFalse(rm._is_duplicate_race(a,dict(a,id="2",city="Казань")))

    def test_enduro_club_two_days(self):
        item=dict(title="NO FEAR",startDate="2027-04-10",endDate="2027-04-10")
        html='<div id="page_main">Гонка проводится 10–11 апреля 2027 года.</div>'
        self.assertEqual(rm.enrich_enduro_club_detail(item,html,TODAY)["endDate"],"2027-04-11")

class SnapshotSafetyTest(unittest.TestCase):
    def test_outage_preserves_success_including_items_outside_window(self):
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/"races.json"
            old={"checkedAt":"2025-01-01T10:00:00Z","items":[{"id":"old","startDate":"2025-01-01","source":"enduro-club"}]}
            path.write_text(json.dumps(old))
            with (mock.patch.object(rm,"fetch_enduro_club",return_value=None),
                  mock.patch.object(rm,"fetch_marshalone",return_value=None),
                  mock.patch.object(rm,"fetch_tg_raceenduro",return_value=None),
                  mock.patch.object(rm,"fetch_vseenduro_feed",return_value=None)):
                result,_=rm.export_all(path,None,Path(folder),str(path),now_utc=NOW_UTC)
                self.assertEqual(result["items"],old["items"])
                self.assertEqual(result["lastSuccessAt"],old["checkedAt"])
                self.assertNotEqual(result["attemptedAt"],result["lastSuccessAt"])
                result,_=rm.export_all(path,None,Path(folder),now_utc=NOW_UTC)
                self.assertIsNone(result["lastSuccessAt"])
                self.assertEqual(json.loads(path.read_text())["items"],old["items"])
