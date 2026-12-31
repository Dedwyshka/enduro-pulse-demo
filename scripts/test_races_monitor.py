"""Unit-тесты для scripts/races_monitor.py."""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

_SCRIPTS_DIR = Path(__file__).resolve().parent
if str(_SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(_SCRIPTS_DIR))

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
                mock.patch.object(rm, "fetch_project18", return_value=[]),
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
                  mock.patch.object(rm,"fetch_project18",return_value=None),
                  mock.patch.object(rm,"fetch_vseenduro_feed",return_value=None)):
                result,_=rm.export_all(path,None,Path(folder),str(path),now_utc=NOW_UTC)
                self.assertEqual(result["items"],old["items"])
                self.assertEqual(result["lastSuccessAt"],old["checkedAt"])
                self.assertNotEqual(result["attemptedAt"],result["lastSuccessAt"])
                result,_=rm.export_all(path,None,Path(folder),now_utc=NOW_UTC)
                self.assertIsNone(result["lastSuccessAt"])
                self.assertEqual(json.loads(path.read_text())["items"],old["items"])


class CalendarAutomationTest(unittest.TestCase):
    CARD = """
        <h2 class="title__inner">Март 2027</h2>
        <div class="calendar__item" data-type="14,16,">
          <div class="calendar__item-time">31.03 - 04.04</div>
          <div class="calendar__item-place">Геленджик тренинг</div>
          <div class="calendar__item-text calendar__item-text_type">короткий тур, тренировка</div>
          <div class="calendar__item-pay">
             <div class="calendar__item-text">90 000 ₽</div>
          </div>
          <a href="turyi/gelendzhik-trening-tur.html" class="calendar__item-info">Подробнее</a>
        </div>"""

    def test_project18_only_known_training_with_real_dates(self):
        non_training = self.CARD.replace("тренировка", "по России")
        abroad = self.CARD.replace("gelendzhik-trening-tur", "nepal")
        races = rm.parse_project18_calendar(self.CARD * 2 + non_training + abroad, TODAY)
        self.assertEqual(len(races), 1)
        self.assertEqual((races[0]["startDate"], races[0]["endDate"]), ("2027-03-31", "2027-04-04"))
        self.assertEqual(races[0]["registrationStatus"], "announced")
        self.assertEqual(races[0]["feeText"], "90 000 ₽")
        self.assertEqual(rm.parse_project18_calendar(abroad + non_training, TODAY), [])
        self.assertIsNone(rm.parse_project18_calendar(self.CARD.replace("31.03", "32.03"), TODAY))
        self.assertIsNone(rm.parse_project18_calendar("сервис недоступен", TODAY))

    def test_project18_parses_russian_rides_and_skips_snowbikes_and_abroad(self):
        ride_mo = """
        <h2 class="title__inner">Июнь 2027</h2>
        <div class="calendar__item">
          <div class="calendar__item-time">12.06 - 14.06</div>
          <div class="calendar__item-place">Палаточный тур в Коломну</div>
          <div class="calendar__item-text calendar__item-text_type">короткий тур, по России</div>
          <div class="calendar__item-pay"><div class="calendar__item-text">55 000 ₽</div></div>
          <a href="turyi/palatochnyij-tur-v-kolomnu.html" class="calendar__item-info">Подробнее</a>
        </div>
        <div class="calendar__item">
          <div class="calendar__item-time">20.06 - 23.06</div>
          <div class="calendar__item-place">Тверской хайвэй</div>
          <div class="calendar__item-text calendar__item-text_type">короткий тур, по России</div>
          <a href="turyi/tverskoj-xajvej.html" class="calendar__item-info">Подробнее</a>
        </div>
        <div class="calendar__item">
          <div class="calendar__item-time">05.02 - 08.02</div>
          <div class="calendar__item-place">На Сноубайках по Архызу</div>
          <div class="calendar__item-text calendar__item-text_type">короткий тур, по России</div>
          <a href="turyi/na-snoubajkax-po-arxyizu.html" class="calendar__item-info">Подробнее</a>
        </div>
        <div class="calendar__item">
          <div class="calendar__item-time">10.07 - 20.07</div>
          <div class="calendar__item-place">Непал</div>
          <div class="calendar__item-text calendar__item-text_type">продолжительный тур, Зарубежные</div>
          <a href="turyi/nepal.html" class="calendar__item-info">Подробнее</a>
        </div>"""
        races = rm.parse_project18_calendar(ride_mo, TODAY)
        self.assertEqual(len(races), 2)
        by_id = {r["id"]: r for r in races}
        mo = by_id["p18-palatochnyij-tur-v-kolomnu-2027-06-12"]
        self.assertEqual(mo["discipline"], "Эндуро-прохват")
        self.assertTrue(mo["isMskMo"])
        self.assertEqual(mo["region"], "Московская область")
        rf = by_id["p18-tverskoj-xajvej-2027-06-20"]
        self.assertEqual(rf["discipline"], "Эндуро-прохват")
        self.assertFalse(rf["isMskMo"])
        self.assertEqual(rf["region"], "Тверская область")

    def test_marshalone_range_and_status(self):
        row = dict(rUid="abc", date="2027-06-26", name='APOCALYPTO, 26-29 июня',
                   sportType={"code": rm.MARSHALONE_MOTO_CODE}, competitorsCount=3)
        race = rm.parse_marshalone_races([row], date(2027, 6, 28), NOW_MS)[0]
        self.assertEqual((race["endDate"], race["registrationStatus"]), ("2027-06-29", "announced"))
        self.assertEqual(rm.parse_marshalone_races([row], date(2027, 6, 30), NOW_MS)[0]["registrationStatus"], "finished")
        for label in ("25-29 июня", "26-29 июня 2026", "26-32 июня", "26-29 июля"):
            self.assertEqual(rm._marshalone_end(label, date(2027, 6, 26)), date(2027, 6, 26))

    def test_telegram_pagination_finds_ride_but_not_ad_or_unrelated_channel(self):
        def page(number, text):
            return f'<div class="tgme_widget_message_wrap"><div data-post="raceenduro/{number}"><div class="tgme_widget_message_text">{text}</div></div></div>'
        page1 = '<a data-before="52">' + page(52, "Объявление") + page(53, "25 декабря 2026 – Продам перчатки")
        page2 = page(51, "28 декабря 2026 – Прохват<br/>Московская область, г. Москва")
        with mock.patch.object(rm, "_http_get_text", side_effect=[page1, page2]) as get:
            races = rm.fetch_tg_raceenduro(TODAY)
        self.assertEqual([r["id"] for r in races], ["tg-raceenduro-51"])
        self.assertTrue(races[0]["isMskMo"])
        self.assertEqual(get.call_args.args[0], "https://t.me/s/raceenduro?before=52")
        self.assertEqual(rm.parse_telegram_posts(page2, "otherchannel"), [])

    def test_invalid_responses_are_not_valid_empty(self):
        with mock.patch.object(rm, "_http_get_text", return_value='{"status":"ERROR","data":[]}'):
            self.assertIsNone(rm.fetch_marshalone(TODAY, NOW_UTC))
            self.assertIsNone(rm.fetch_enduro_club(TODAY))
            self.assertIsNone(rm.fetch_tg_raceenduro(TODAY))
            self.assertIsNone(rm.fetch_vseenduro_feed())
        with mock.patch.object(rm, "_http_get_text", return_value='{"status":"SUCCESS","data":[]}'):
            self.assertEqual(rm.fetch_marshalone(TODAY, NOW_UTC), [])

    def export(self, old, ec=None, mo=None, tg=None, p18=None):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "races.json"
            if old:
                path.write_text(json.dumps(old))
            with (mock.patch.object(rm, "fetch_enduro_club", return_value=ec),
                  mock.patch.object(rm, "fetch_marshalone", return_value=mo),
                  mock.patch.object(rm, "fetch_tg_raceenduro", return_value=tg),
                  mock.patch.object(rm, "fetch_project18", return_value=p18),
                  mock.patch.object(rm, "fetch_vseenduro_feed", return_value=[])):
                snapshot, _ = rm.export_all(path, None, Path(folder), str(path), now_utc=NOW_UTC)
            self.assertEqual(path.exists(), bool(old or snapshot["items"] or snapshot["collectionStatus"] in ("ok", "empty")))
            return snapshot

    def test_partial_does_not_refresh_last_success_or_imply_cancellation(self):
        old_stamp = "2026-12-01T10:00:00Z"
        saved = dict(id="ec-1", title="Прохват", source="enduro-club", startDate="2026-12-25",
                     url="https://enduro-club.ru/1", registrationStatus="open")
        old = dict(checkedAt=old_stamp, items=[saved], sourceSuccess={"enduro-club": old_stamp})
        partial = self.export(old, tg=[], p18=rm.parse_project18_calendar(self.CARD, TODAY))
        self.assertFalse(partial["collectionFailed"])
        self.assertTrue(partial["partial"])
        self.assertEqual(partial["collectionStatus"], "partial")
        self.assertEqual(partial["lastSuccessAt"], old_stamp)
        self.assertEqual(partial["sourceSuccess"]["enduro-club"], old_stamp)
        self.assertEqual(partial["sourceSuccess"]["project18"], partial["attemptedAt"])
        self.assertEqual(len(partial["items"]), 2)
        self.assertTrue(partial["items"][0]["stale"])
        self.assertNotEqual(partial["items"][0]["registrationStatus"], "open")
        self.assertFalse(any(k.startswith("_") for item in partial["items"] for k in item))

    def test_no_successful_release_on_partial_empty(self):
        partial = self.export(None, tg=[])
        self.assertIsNone(partial["lastSuccessAt"])
        self.assertEqual(partial["collectionStatus"], "partial")
        empty = self.export(None, [], [], [], [])
        self.assertFalse(empty["collectionFailed"])
        self.assertEqual(empty["collectionStatus"], "empty")
        self.assertEqual(empty["lastSuccessAt"], empty["attemptedAt"])

    def test_detail_errors_keep_known_range_and_classes_without_fresh_status(self):
        saved = dict(id="mo-x", title="Гонка", source="marshalone", startDate="2027-06-26",
                     endDate="2027-06-29", classes=["Лайт"], url="https://marshalone.ru/card/x")
        old = dict(checkedAt="2026-12-01T10:00:00Z", items=[saved])
        broken = dict(saved, endDate=saved["startDate"], classes=[], _detailFailed=True)
        run = self.export(old, [], [broken], [], [])
        self.assertEqual(run["sourceStatus"]["marshalone"], "partial")
        self.assertEqual(run["items"][0]["classes"], ["Лайт"])
        self.assertEqual(run["items"][0]["endDate"], "2027-06-29")


class Ep13DeduplicationAndCalendarTest(unittest.TestCase):
    def _race(self, **overrides):
        base = {
            "id": "r-1",
            "source": "enduro-club",
            "sourceLabel": "Enduro Club",
            "title": "Тестовое событие",
            "startDate": "2026-11-21",
            "endDate": "2026-11-21",
            "city": "",
            "region": "",
            "locationText": "",
            "isMskMo": False,
            "discipline": "Эндуро",
            "classes": [],
            "registrationStatus": "finished",
            "registrationLabel": "Завершена",
            "competitorsCount": None,
            "maxCompetitors": None,
            "feeText": "",
            "summary": "",
            "url": "https://example.test/1",
            "extraUrls": [],
            "poster": "",
            "coords": None,
        }
        base.update(overrides)
        return base

    def test_dedupes_pavlovsky_posad_city_inflection(self):
        ec = self._race(
            id="ec-1275",
            source="enduro-club",
            title="Карп, Лосось, Два Колеса",
            startDate="2026-11-21",
            endDate="2026-11-21",
            city="Павловский Посад",
            region="Московская область",
            locationText="Павловский Посад",
            isMskMo=True,
            url="https://enduro-club.ru/1275",
        )
        tg = self._race(
            id="tg-raceenduro-2961",
            source="tg-raceenduro",
            sourceLabel="Telegram @raceenduro",
            title="Карп, Лосось, Два колеса",
            startDate="2026-11-21",
            endDate="2026-11-21",
            city="Павлово-Посадский",
            region="Московская область",
            locationText="Московская обл., г.о. Павлово-Посадский",
            isMskMo=True,
            classes=["Питбайк до 14", "Воздушка"],
            url="https://t.me/raceenduro/2961",
        )
        merged = rm.deduplicate_races([tg, ec])
        self.assertEqual(len(merged), 1)
        self.assertEqual(merged[0]["id"], "ec-1275")
        self.assertEqual(merged[0]["classes"], ["Питбайк до 14", "Воздушка"])
        self.assertEqual(merged[0]["extraUrls"], [{"label": "Telegram @raceenduro", "url": "https://t.me/raceenduro/2961"}])

    def test_dedupes_venue_in_city_field_and_enriches_real_city(self):
        ec = self._race(
            id="ec-1279",
            source="enduro-club",
            title="Открытая тренировка Квадро93",
            startDate="2026-11-28",
            endDate="2026-11-28",
            city="Квадро 93",
            region="",
            locationText="Квадро 93",
            summary="Место проведения: Квадро 93, г. Геленджик",
            url="https://enduro-club.ru/1279",
        )
        tg = self._race(
            id="tg-raceenduro-2965",
            source="tg-raceenduro",
            sourceLabel="Telegram @raceenduro",
            title="Открытая тренировка в КВАДРО93",
            startDate="2026-11-28",
            endDate="2026-11-28",
            city="Геленджик",
            region="",
            locationText="г. Геленджик, п. Светлый, ул. Шоссейная, 45Б",
            classes=["ВЗРОСЛЫЕ – HARD и LIGHT"],
            feeText="2 500 ₽",
            url="https://t.me/raceenduro/2965",
        )
        merged = rm.deduplicate_races([tg, ec])
        self.assertEqual(len(merged), 1)
        self.assertEqual(merged[0]["id"], "ec-1279")
        self.assertEqual(merged[0]["city"], "Геленджик")
        self.assertEqual(merged[0]["region"], "Краснодарский край")
        self.assertEqual(merged[0]["feeText"], "2 500 ₽")
        self.assertEqual(merged[0]["classes"], ["ВЗРОСЛЫЕ – HARD и LIGHT"])

    def test_dedupes_same_region_village_and_capital_for_unique_title(self):
        mo = self._race(
            id="mo-298bee18-00d4-407b-9d02-f9587ba59e2d",
            source="marshalone",
            sourceLabel="MarshalOne",
            title="ICEWATER",
            startDate="2026-12-05",
            endDate="2026-12-05",
            city="УФА",
            region="",
            locationText="УФА",
            classes=["Шипы", "Без шипов"],
            url="https://marshalone.ru/card/298bee18-00d4-407b-9d02-f9587ba59e2d",
        )
        tg = self._race(
            id="tg-raceenduro-2967",
            source="tg-raceenduro",
            sourceLabel="Telegram @raceenduro",
            title="ICEWATER",
            startDate="2026-12-05",
            endDate="2026-12-05",
            city="Новомусино",
            region="Республика Башкортостан",
            locationText="Республика Башкортостан, д. Новомусино",
            feeText="3 000 ₽",
            url="https://t.me/raceenduro/2967",
        )
        merged = rm.deduplicate_races([tg, mo])
        self.assertEqual(len(merged), 1)
        self.assertEqual(merged[0]["id"], mo["id"])
        self.assertEqual(merged[0]["region"], "Республика Башкортостан")
        self.assertEqual(merged[0]["feeText"], "3 000 ₽")
        self.assertEqual(len(merged[0]["extraUrls"]), 1)

    def test_dedupes_repeated_telegram_post_in_same_channel(self):
        p1 = self._race(
            id="tg-raceenduro-2957",
            source="tg-raceenduro",
            sourceLabel="Telegram @raceenduro",
            title="Эндуро Лабиринт",
            startDate="2026-11-21",
            endDate="2026-11-21",
            city="Тумаково",
            region="Ярославская область",
            url="https://t.me/raceenduro/2957",
        )
        p2 = self._race(
            id="tg-raceenduro-2969",
            source="tg-raceenduro",
            sourceLabel="Telegram @raceenduro",
            title="Эндуро Лабиринт",
            startDate="2026-11-21",
            endDate="2026-11-21",
            city="Тумаково",
            region="Ярославская область",
            url="https://t.me/raceenduro/2969",
        )
        merged = rm.deduplicate_races([p1, p2])
        self.assertEqual(len(merged), 1)
        self.assertEqual(len(merged[0]["extraUrls"]), 1)

    def test_does_not_merge_distinct_days_stages_or_generic_same_region_races(self):
        day1 = self._race(
            id="mo-day1",
            source="marshalone",
            title="Терновские дебри 2026 (1й День)",
            startDate="2026-11-14",
            endDate="2026-11-14",
            city="Терновка",
            url="https://marshalone.ru/card/day1",
        )
        day2 = self._race(
            id="mo-day2",
            source="marshalone",
            title="Терновские дебри 2026 (2й День)",
            startDate="2026-11-15",
            endDate="2026-11-15",
            city="Терновка",
            url="https://marshalone.ru/card/day2",
        )
        overall = self._race(
            id="mo-all",
            source="marshalone",
            title="Терновские дебри 2026",
            startDate="2026-11-14",
            endDate="2026-11-14",
            city="Терновка",
            url="https://marshalone.ru/card/all",
        )
        self.assertEqual(len(rm.deduplicate_races([day1, day2, overall])), 3)

        stage1 = self._race(
            id="tg-raceenduro-3001",
            source="tg-raceenduro",
            title="Кубок Урала — 1 этап",
            startDate="2026-11-21",
            endDate="2026-11-21",
            city="Пермь",
            region="Пермский край",
            url="https://t.me/raceenduro/3001",
        )
        stage2 = self._race(
            id="tg-raceenduro-3002",
            source="tg-raceenduro",
            title="Кубок Урала — 2 этап",
            startDate="2026-11-21",
            endDate="2026-11-21",
            city="Пермь",
            region="Пермский край",
            url="https://t.me/raceenduro/3002",
        )
        self.assertFalse(rm._is_duplicate_race(stage1, stage2))

        mo_generic_a = self._race(
            id="ec-9001",
            source="enduro-club",
            title="Зимний спринт",
            startDate="2026-12-12",
            endDate="2026-12-12",
            city="Егорьевск",
            region="Московская область",
            isMskMo=True,
        )
        mo_generic_b = self._race(
            id="tg-raceenduro-9002",
            source="tg-raceenduro",
            title="Зимний спринт",
            startDate="2026-12-12",
            endDate="2026-12-12",
            city="Коломна",
            region="Московская область",
            isMskMo=True,
        )
        self.assertFalse(rm._is_duplicate_race(mo_generic_a, mo_generic_b))

    def test_timezones_and_date_window_boundaries(self):
        # Часовые пояса МСК/МСК+2 не должны давать ложный флаг МСК/МО
        self.assertFalse(rm.is_msk_mo("Уфа", "Старт в 10:00 (МСК+2)"))
        self.assertFalse(rm.is_msk_mo("Казань", "Регистрация в 09:30, время московское"))
        self.assertFalse(rm.is_msk_mo("Троицк, Челябинская область"))
        self.assertTrue(rm.is_msk_mo("Троицк, Новая Москва"))

        # Границы окна PAST_WINDOW_DAYS / FUTURE_WINDOW_DAYS
        self.assertTrue(rm._in_date_window((TODAY - timedelta(days=rm.PAST_WINDOW_DAYS)).isoformat(), TODAY))
        self.assertFalse(rm._in_date_window((TODAY - timedelta(days=rm.PAST_WINDOW_DAYS + 1)).isoformat(), TODAY))
        self.assertTrue(rm._in_date_window((TODAY + timedelta(days=rm.FUTURE_WINDOW_DAYS)).isoformat(), TODAY))
        self.assertFalse(rm._in_date_window((TODAY + timedelta(days=rm.FUTURE_WINDOW_DAYS + 1)).isoformat(), TODAY))
        for bad_date in ("", "20261205", "2026-02-30", "invalid", None):
            self.assertFalse(rm._in_date_window(bad_date, TODAY))

        # 22:30 UTC 5 декабря -> уже 01:30 МСК 6 декабря, поэтому гонка 5 декабря завершена
        late_utc = datetime(2026, 12, 5, 22, 30, 0, tzinfo=timezone.utc)
        race = self._race(id="ec-tz", startDate="2026-12-05", endDate="2026-12-05", registrationStatus="open")
        with tempfile.TemporaryDirectory() as folder:
            with (
                mock.patch.object(rm, "fetch_enduro_club", return_value=[race]),
                mock.patch.object(rm, "fetch_marshalone", return_value=[]),
                mock.patch.object(rm, "fetch_tg_raceenduro", return_value=[]),
                mock.patch.object(rm, "fetch_project18", return_value=[]),
                mock.patch.object(rm, "fetch_vseenduro_feed", return_value=[]),
            ):
                snap, _ = rm.export_all(Path(folder) / "races.json", None, Path(folder), now_utc=late_utc)
            self.assertEqual(snap["checkedAt"], "2026-12-05T22:30:00Z")
            # Naive datetime тоже корректно приводится к UTC
            naive_utc = datetime(2026, 12, 5, 17, 30, 0)
            with (
                mock.patch.object(rm, "fetch_enduro_club", return_value=[]),
                mock.patch.object(rm, "fetch_marshalone", return_value=[]),
                mock.patch.object(rm, "fetch_tg_raceenduro", return_value=[]),
                mock.patch.object(rm, "fetch_project18", return_value=[]),
                mock.patch.object(rm, "fetch_vseenduro_feed", return_value=[]),
            ):
                snap_naive, _ = rm.export_all(Path(folder) / "races2.json", None, Path(folder), now_utc=naive_utc)
            self.assertEqual(snap_naive["checkedAt"], "2026-12-05T17:30:00Z")

        # Telegram timestamp с +03:00 приводится к UTC Z
        tg_html = (
            '<div class="tgme_widget_message_wrap"><div data-post="raceenduro/5001">'
            '<div class="tgme_widget_message_text">Тест</div>'
            '<time datetime="2026-12-05T13:00:00+03:00"></time></div></div>'
        )
        posts = rm.parse_telegram_posts(tg_html, "raceenduro")
        self.assertEqual(posts[0]["publishedAt"], "2026-12-05T10:00:00Z")

    def test_coordinates_extraction_and_validation(self):
        self.assertEqual(rm._extract_coords("Точка старта: 55.361326, 38.978233."), {"lat": 55.361326, "lng": 38.978233})
        self.assertEqual(rm._extract_coords("GPS 44.827973;37.512265"), {"lat": 44.827973, "lng": 37.512265})
        # Битые, вне РФ или обрывки версий/чисел -> None (без выдуманных координат)
        for text in (
            "Координаты: 95.123456, 38.978233",
            "Координаты: 0.000000, 0.000000",
            "Координаты: 10.626891, 103.511532",
            "Версия 1.55.361326, 38.978233.1",
            "Без координат, г. Москва",
        ):
            self.assertIsNone(rm._extract_coords(text), msg=text)

        # Структурированный GPS MarshalOne: валидные мировые координаты сохраняются, битые отбрасываются
        self.assertEqual(rm._validate_coords(10.626891, 103.511532), {"lat": 10.626891, "lng": 103.511532})
        for bad_lat, bad_lng in (
            (999.0, 37.0),
            (55.0, -200.0),
            (0.0, 0.0),
            (True, 37.5),
            (float("nan"), 37.5),
            (float("inf"), 37.5),
            ("55.5", "37.5"),
            (None, None),
        ):
            self.assertIsNone(rm._validate_coords(bad_lat, bad_lng))

        row_bad_gps = {
            "rUid": "bad-gps",
            "name": "Зимний прохват",
            "date": "2026-12-20",
            "sportType": {"code": rm.MARSHALONE_MOTO_CODE},
            "city": {"name": "УФА", "address": "УФА", "gps": {"latitude": 999.0, "longitude": 54.3}},
        }
        parsed = rm.parse_marshalone_races([row_bad_gps], TODAY, NOW_MS)
        self.assertIsNone(parsed[0]["coords"])
        self.assertEqual(parsed[0]["region"], "Республика Башкортостан")

    def test_region_splitting_and_enduro_club_summary_cleanup(self):
        self.assertEqual(rm._split_city_region("Тумаково Ярославская обл."), ("Тумаково", "Ярославская область"))
        self.assertEqual(rm._split_city_region("Ленинградская обл., c. Разметелево"), ("Разметелево", "Ленинградская область"))
        self.assertEqual(rm._split_city_region("УФА"), ("УФА", "Республика Башкортостан"))

        item = self._race(id="ec-clean", title="Мстинский вызов", startDate="2026-12-20", endDate="2026-12-20")
        html = '<div class="page" id="page_main"><p>Регистрация на месте.</p></div><div class="page" id="page_racer"></div>'
        enriched = rm.enrich_enduro_club_detail(item, html, TODAY)
        self.assertEqual(enriched["summary"], "Регистрация на месте.")
        self.assertNotIn("<div", enriched["summary"])

    def test_edge_cases_source_outage_empty_broken_json_and_partial_fallback(self):
        # 1. Исключение сети в источниках -> None, без падения
        with mock.patch.object(rm, "_http_get_text", side_effect=OSError("network down")):
            self.assertIsNone(rm.fetch_enduro_club(TODAY))
            self.assertIsNone(rm.fetch_marshalone(TODAY, NOW_UTC))
            self.assertIsNone(rm.fetch_tg_raceenduro(TODAY))
            self.assertIsNone(rm.fetch_project18(TODAY))
            self.assertIsNone(rm.fetch_vseenduro_feed())

        # 2. Пустой ответ -> None (не валидный пустой календарь)
        with mock.patch.object(rm, "_http_get_text", return_value=""):
            self.assertIsNone(rm.fetch_enduro_club(TODAY))
            self.assertIsNone(rm.fetch_marshalone(TODAY, NOW_UTC))
            self.assertIsNone(rm.fetch_tg_raceenduro(TODAY))
            self.assertIsNone(rm.fetch_project18(TODAY))
            self.assertIsNone(rm.fetch_vseenduro_feed())

        # 3. Повреждённый JSON в MarshalOne и load_previous_json
        with mock.patch.object(rm, "_http_get_text", return_value="{broken json"):
            self.assertIsNone(rm.fetch_marshalone(TODAY, NOW_UTC))
            self.assertIsNone(rm.load_previous_json("https://example.test/broken.json"))
        with tempfile.TemporaryDirectory() as folder:
            broken_file = Path(folder) / "broken.json"
            broken_file.write_text("{not valid json", encoding="utf-8")
            self.assertIsNone(rm.load_previous_json(str(broken_file)))

            # 4. Частичное обновление (исключение в одном источнике) -> collectionStatus == 'partial' + сохранение прошлых данных
            prev_file = Path(folder) / "prev-races.json"
            old_stamp = "2026-12-01T10:00:00Z"
            prev_file.write_text(json.dumps({
                "checkedAt": old_stamp,
                "sourceSuccess": {"enduro-club": old_stamp, "marshalone": old_stamp},
                "items": [self._race(
                    id="ec-prev",
                    source="enduro-club",
                    title="Прохват МО",
                    startDate="2026-12-20",
                    endDate="2026-12-20",
                    city="Егорьевск",
                    region="Московская область",
                    isMskMo=True,
                    registrationStatus="open",
                    registrationLabel="Регистрация открыта",
                )],
            }, ensure_ascii=False), encoding="utf-8")
            fresh_mo = self._race(
                id="mo-fresh",
                source="marshalone",
                sourceLabel="MarshalOne",
                title="Свежая гонка",
                startDate="2026-12-22",
                endDate="2026-12-22",
                city="Тольятти",
                region="Самарская область",
                registrationStatus="open",
                registrationLabel="Регистрация открыта",
                url="https://marshalone.ru/card/fresh",
            )
            out_file = Path(folder) / "out-races.json"
            with (
                mock.patch.object(rm, "fetch_enduro_club", side_effect=RuntimeError("timeout")),
                mock.patch.object(rm, "fetch_marshalone", return_value=[fresh_mo]),
                mock.patch.object(rm, "fetch_tg_raceenduro", return_value=[]),
                mock.patch.object(rm, "fetch_project18", return_value=[]),
                mock.patch.object(rm, "fetch_vseenduro_feed", return_value=[]),
            ):
                snap, _ = rm.export_all(out_file, None, Path(folder), str(prev_file), now_utc=NOW_UTC)

            self.assertEqual(snap["collectionStatus"], "partial")
            self.assertFalse(snap["collectionFailed"])
            self.assertTrue(snap["partial"])
            self.assertEqual(snap["lastSuccessAt"], old_stamp)
            self.assertEqual(snap["sourceStatus"]["enduro-club"], "failed")
            self.assertEqual(snap["sourceStatus"]["marshalone"], "ok")
            self.assertEqual(snap["sourceSuccess"]["enduro-club"], old_stamp)
            self.assertEqual(snap["sourceSuccess"]["marshalone"], snap["attemptedAt"])
            by_id = {r["id"]: r for r in snap["items"]}
            self.assertIn("ec-prev", by_id)
            self.assertIn("mo-fresh", by_id)
            self.assertTrue(by_id["ec-prev"]["stale"])
            self.assertEqual(by_id["ec-prev"]["registrationStatus"], "announced")
            self.assertEqual(by_id["mo-fresh"]["registrationStatus"], "open")

    def test_normalize_punctuation_fixes_glued_sentences_without_breaking_urls_or_numbers(self):
        raw = (
            "Приглашаем!КАНТРИ-КРОСС на 2027 год.Собираемся в 10.00 на трассе 3.5 км "
            "«Безумный Новый год»3 января (координаты 44.827973,37.512265 и т.д.)."
            "Формат:Хобби.Лайт. Сайт https://enduro-club.ru/1289 и t.me/EnduroChat, А.С. Пушкин."
        )
        got = rm._normalize_punctuation(raw)
        self.assertIn("Приглашаем! КАНТРИ-КРОСС", got)
        self.assertIn("2027 год. Собираемся", got)
        self.assertIn("в 10.00 на трассе 3.5 км", got)
        self.assertIn("«Безумный Новый год» 3 января", got)
        self.assertIn("44.827973,37.512265", got)
        self.assertIn("и т.д.", got)
        self.assertIn("Формат: Хобби. Лайт.", got)
        self.assertIn("https://enduro-club.ru/1289", got)
        self.assertIn("t.me/EnduroChat", got)
        self.assertIn("А.С. Пушкин", got)


if __name__ == "__main__":
    unittest.main()
