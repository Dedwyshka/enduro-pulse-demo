"""Регрессионные тесты качества новостей: глоссарий, КАПС, дедуп инфоповодов, РФ/Мир и локальные обложки."""

import hashlib
import json
import struct
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

_SCRIPTS_DIR = str(Path(__file__).resolve().parent)
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

import server


def _make_jpeg(width: int, height: int, min_bytes: int = 20000) -> bytes:
    sof0 = b"\xff\xc0" + struct.pack(">HBHHB", 11, 8, height, width, 1) + b"\x01\x11\x00"
    header = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00" + sof0 + b"\xff\xda\x00\x08\x01\x01\x00\x00?\x00"
    pad = max(0, min_bytes - len(header) - 2)
    return header + (b"\x00" * pad) + b"\xff\xd9"


class NewsQualityPipelineTests(unittest.TestCase):
    def test_glossary_and_term_protection_preserve_all_enduro_brands(self):
        required = (
            "Beta", "KTM", "GasGas", "Sherco", "Husqvarna", "TM Racing", "Rieju",
            "Fantic", "Stark Varg", "Dust Moto", "EnduroGP", "Hard Enduro",
            "SuperEnduro", "Dakar", "Mission 1000", "FIM", "ISDE",
        )
        for term in required:
            self.assertIn(term, server._PROTECTED_TERMS)

        captured: list[str] = []

        def fake_mt(text: str, lang: str | None = None) -> str:
            captured.append(text)
            return text.replace("Brad Freeman leaves", "Брэд Фриман покидает").replace("after 10 years in", "после 10 лет в")

        with patch.object(server, "translate_to_ru", side_effect=fake_mt):
            result = server._translate_moto_news(
                "Brad Freeman leaves Beta after 10 years in EnduroGP",
                "Hard Enduro Beta Racing",
                "en",
            )
        self.assertNotIn("Beta", captured[0])
        self.assertEqual(result, "Брэд Фриман покидает Beta после 10 лет в EnduroGP")

    def test_sanitize_fixes_bad_mt_and_all_caps_with_acronyms(self):
        cases = [
            (
                "Брэд Фриман покинул бета-версию после 10 лет работы в EnduroGP",
                "Брэд Фриман покинул Beta после 10 лет работы в EnduroGP",
            ),
            (
                "Брэд Фриман расстался с Бетой спустя 10 лет",
                "Брэд Фриман расстался с Beta спустя 10 лет",
            ),
            (
                "X-Trial Pamplona: Боу побеждает, Гелаберт поднимается на подиум по электроэнергетике",
                "X-Trial Pamplona: Боу побеждает, Гелаберт поднимается на подиум в электроклассе",
            ),
            (
                "TERRA Prime SS: E-Dual Sport весом менее 250 фунтов и дальностью полета 140 миль",
                "TERRA Prime SS: E-Dual Sport весом менее 250 фунтов и запасом хода 140 миль",
            ),
            (
                "ТЕСТИРОВАНИЕ ИЗМЕНЕНИЙ SUZUKI RM-Z450 НА 2027 ГОДУ: ОБЗОР",
                "Тестирование изменений Suzuki RM-Z450 на 2027 год: обзор",
            ),
            (
                "DUNLOP ОТКРЫВАЕТ ЗАЯВКИ НА СПОНСОРСТВО КОМАНДЫ DUNLOP ДЛЯ ЛЮБИТЕЛЕЙ 2027 ГОДА",
                "Dunlop открывает заявки на спонсорство команды Dunlop для любителей 2027 года",
            ),
            (
                "SLR HONDA ОБЪЯВЛЯЕТ СОСТАВ КОМАНДЫ НА 2027 ГОД",
                "SLR Honda объявляет состав команды на 2027 год",
            ),
            (
                "FIM И KTM В США И РФ: НОВЫЙ BMW В MX И GP",
                "FIM и KTM в США и РФ: новый BMW в MX и GP",
            ),
            (
                "Превращаем YZ125 ВО ВНЕДОРОЖНОЕ ОРУЖИЕ: 2-ТАКТНЫЙ ВИДЕО ВТОРНИКА",
                "Превращаем YZ125 во внедорожное оружие: 2-тактный видео вторника",
            ),
            (
                "Bullet In Baja: 1000 миль на юг на 20-сильном классическом автомобиле",
                "Bullet In Baja: 1000 миль на юг на 20-сильном классическом мотоцикле",
            ),
            (
                "2027 Glynduro Monster Mountain 3-часовой заяц и гончие – списки участников",
                "2027 Glynduro Monster Mountain 3-часовая эндуро-гонка Hare & Hounds – списки участников",
            ),
            (
                "Выбор шин для приключенческого мотоцикла: насколько они должны быть неровными?",
                "Выбор шин для турэндуро: насколько зубастым должен быть протектор?",
            ),
        ]
        for raw, expected in cases:
            self.assertEqual(server._sanitize_news_ru_text(raw, is_title=True), expected)
        self.assertEqual(
            server._sanitize_news_ru_text("с 3-часовым зайцем и гончими Monster Mountain. Художественное изображение предоставлено Glynduro"),
            "с 3-часовой эндуро-гонкой Hare & Hounds Monster Mountain. Фото предоставлено Glynduro",
        )
        self.assertEqual(server._sanitize_news_ru_text("Этап заячьей схватки в Уэльсе"), "Этап Hare Scramble в Уэльсе")

        # Software beta release is untouched
        sw = server._sanitize_news_ru_text("Вышла бета-версия приложения для Android", context="обновление софта Android")
        self.assertIn("бета-версия", sw)

    def test_story_deduplication_merges_freeman_and_jarvis_and_preserves_distinct_stories(self):
        items = [
            {
                "id": "live_zonaenduro_f1",
                "title": "Брэд Фриман покинул Beta после 10 лет работы в EnduroGP",
                "publishedIso": "2026-12-30T18:14:21Z",
                "image": "./assets/live-news/f1.webp",
                "fullText": ["Подробный материал об уходе Брэда Фримана из Beta Racing."],
                "sources": [{"name": "Zona Enduro", "url": "https://zonaenduro.ro/freeman/"}],
            },
            {
                "id": "live_dirthub_f2",
                "title": "Брэд Фриман расстался с Бетой спустя 10 лет",
                "publishedIso": "2026-12-30T12:03:41Z",
                "image": "./assets/live-news/f2.jpg",
                "fullText": ["Короткая заметка."],
                "sources": [{"name": "Dirt Hub", "url": "https://www.dirthub.co.uk/freeman/"}],
            },
            {
                "id": "live_zonaenduro_j1",
                "title": "Дакар-2027: Грэм Джарвис встретится с пятью соперниками в «Миссии 1000»",
                "publishedIso": "2026-12-30T15:32:42Z",
                "image": "./assets/live-news/j1.webp",
                "fullText": ["Дакар представил список участников Mission 1000."],
                "sources": [{"name": "Zona Enduro", "url": "https://zonaenduro.ro/jarvis/"}],
            },
            {
                "id": "live_endurode_j2",
                "title": "Дакарская миссия 1000 2027: Грэм Джарвис стартует в составе шести человек",
                "publishedIso": "2026-12-30T11:53:00Z",
                "image": "./assets/live-news/j2.webp",
                "fullText": ["В предварительном стартовом списке Mission 1000 шесть мотоциклов, включая Грэма Джарвиса."],
                "sources": [{"name": "Enduro.de", "url": "https://www.enduro.de/jarvis/"}],
            },
            {
                "id": "live_zonaenduro_africa",
                "title": "«Дакар-2027» возвращается в Африку – 4341 километр на время!",
                "publishedIso": "2026-12-29T07:01:10Z",
                "image": "./assets/live-news/africa.jpg",
                "fullText": ["Маршрут ралли Дакар 2027 в Португалии и Марокко."],
                "sources": [{"name": "Zona Enduro", "url": "https://zonaenduro.ro/africa/"}],
            },
            {
                "id": "live_zonaenduro_f_old",
                "title": "Брэд Фриман покинул Beta после 10 лет работы в EnduroGP (архив прошлого месяца)",
                "publishedIso": "2026-11-15T10:00:00Z",
                "image": "./assets/live-news/f_old.webp",
                "fullText": ["Старый материал вне 5-дневного окна."],
                "sources": [{"name": "Zona Enduro", "url": "https://zonaenduro.ro/freeman-old/"}],
            },
        ]
        deduped = server._dedupe_news_stories(items)
        self.assertEqual(len(deduped), 4)
        freeman = next(it for it in deduped if it["id"] == "live_zonaenduro_f1")
        self.assertEqual(len(freeman["sources"]), 2)
        jarvis = next(it for it in deduped if "Джарвис" in it["title"])
        self.assertEqual(len(jarvis["sources"]), 2)

    def test_region_and_category_classification_excludes_dust_moto_from_ru_scene(self):
        dust = {
            "id": "live_1_dust",
            "title": "Основатель Dust Moto ищет покупателя или партнера, чтобы запустить Hightail в производство",
            "category": "ru_scene",
            "categoryLabel": "РФ-сцена",
            "region": "РФ",
            "summary": ["Колин Годби, сооснователь Dust Moto, ищет инвестора для электромотоцикла Hightail."],
            "sources": [{"name": "Мотосалон №1", "url": "https://news.msn1.ru/dust-moto/"}],
        }
        server.classify_news(dust)
        self.assertEqual(dust["region"], "Мир")
        self.assertEqual(dust["category"], "new_bikes")

        freeman = {
            "id": "live_zona_f",
            "title": "Брэд Фриман покинул Beta после 10 лет в EnduroGP",
            "category": "tournaments",
            "categoryLabel": "Турниры",
            "region": "Мир",
            "summary": ["Британец завоевал 10 титулов чемпиона мира."],
            "sources": [{"name": "Zona Enduro", "url": "https://zonaenduro.ro/freeman/"}],
        }
        server.classify_news(freeman)
        self.assertEqual(freeman["region"], "Мир")

        spb = {
            "id": "live_rgpmx_spb",
            "title": "Сборная Санкт-Петербурга. На 65 очков ближе к золоту",
            "category": "gear_parts",
            "categoryLabel": "Экип и запчасти",
            "region": "РФ",
            "summary": ["Второй год подряд сборная Санкт-Петербурга берет серебро Чемпионата России RGP MX."],
            "sources": [{"name": "RGP MX", "url": "https://rgpmx.ru/news/316"}],
        }
        server.classify_news(spb)
        self.assertEqual(spb["region"], "РФ")
        self.assertEqual(spb["category"], "ru_scene")

    def test_export_news_prunes_missing_local_covers_and_dedupes_end_to_end(self):
        good_jpg = _make_jpeg(840, 560, 25000)
        good_digest = hashlib.sha256(good_jpg).hexdigest()[:12]
        good_path = f"./assets/live-news/live_enduro21_00000000000000000001-{good_digest}.jpg"
        missing_path = "./assets/live-news/live_enduro21_00000000000000000002-deadbeefcafe.jpg"

        incoming = [
            {
                "id": "live_enduro21_00000000000000000001",
                "title": "Брэд Фриман покинул бета-версию после 10 лет работы в EnduroGP",
                "category": "tournaments",
                "categoryLabel": "Турниры",
                "region": "Мир",
                "published": "30 дек 2026",
                "publishedIso": "2026-12-30T18:00:00Z",
                "image": "./api/img?url=https://enduro21.com/freeman.jpg",
                "images": ["./api/img?url=https://enduro21.com/freeman.jpg"],
                "summary": ["Уход Брэда Фримана из бета-версии."],
                "fullText": ["Уход Брэда Фримана из бета-версии после 10 лет работы."],
                "sources": [{"name": "Enduro21", "url": "https://enduro21.com/en/news/freeman"}],
            },
            {
                "id": "live_dirthub_00000000000000000002",
                "title": "Брэд Фриман расстался с Бетой спустя 10 лет",
                "category": "tournaments",
                "categoryLabel": "Турниры",
                "region": "Мир",
                "published": "30 дек 2026",
                "publishedIso": "2026-12-30T12:00:00Z",
                "image": missing_path,
                "images": [missing_path],
                "summary": ["Короткая заметка о Брэде Фримане."],
                "fullText": ["Короткая заметка о Брэде Фримане."],
                "sources": [{"name": "Dirt Hub", "url": "https://www.dirthub.co.uk/freeman/"}],
            },
            {
                "id": "live_1_00000000000000000003",
                "title": "Основатель Dust Moto ищет покупателя или партнера",
                "category": "ru_scene",
                "categoryLabel": "РФ-сцена",
                "region": "РФ",
                "published": "29 дек 2026",
                "publishedIso": "2026-12-29T12:00:00Z",
                "image": missing_path,
                "images": [missing_path],
                "summary": ["Колин Годби ищет покупателя для Dust Moto Hightail."],
                "fullText": ["Колин Годби ищет покупателя для Dust Moto Hightail."],
                "sources": [{"name": "Мотосалон №1", "url": "https://news.msn1.ru/dust-moto/"}],
            },
        ]

        with TemporaryDirectory() as folder, \
                patch.object(server, "fetch_live_news", return_value=incoming), \
                patch.object(server, "fetch_proxied_image", return_value=("image/jpeg", good_jpg)):
            output = Path(folder) / "live-news.json"
            server.export_news(output)
            snapshot = json.loads(output.read_text(encoding="utf-8"))
            items = snapshot["items"]
            self.assertEqual(len(items), 2)
            freeman = next(it for it in items if "Фриман" in it["title"])
            self.assertEqual(freeman["title"], "Брэд Фриман покинул Beta после 10 лет работы в EnduroGP")
            self.assertEqual(freeman["image"], good_path)
            self.assertTrue((Path(folder) / "live-news" / Path(good_path).name).is_file())
            self.assertEqual(len(freeman["sources"]), 2)

            dust = next(it for it in items if "Dust Moto" in it["title"])
            self.assertEqual(dust["region"], "Мир")
            self.assertEqual(dust["category"], "new_bikes")
            self.assertEqual(dust["image"], "")
            self.assertEqual(dust["images"], [])


if __name__ == "__main__":
    unittest.main()
