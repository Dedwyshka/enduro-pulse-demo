import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
import rental_photos as photos


class RentalPhotoTests(unittest.TestCase):
    def test_name_and_conflicts(self):
        names = ["KAYO K1", "KAYO K125EA", "BRZ X7"]
        self.assertEqual(photos.match(names, "Питбайк Kayo K125EA"), "KAYO K125EA")
        self.assertIsNone(photos.match(names, "KAYO K1 и BRZ X7"))

    def test_branch_page(self):
        url = "https://pitbikegarage.ru/"
        html = b'<div class="image_short"><img src="/1.jpg">BRZ X7</div><div class="image_short"><img src="https://other.example/a.jpg">BRZ X8</div>'
        with patch.object(photos, "download", return_value=html):
            self.assertEqual(photos.collect(("r3", url, ["BRZ X7", "BRZ X8"])), ("r3", {"BRZ X7": url+"1.jpg"}))

    def test_keep_previous_photo_on_failure(self):
        with TemporaryDirectory() as folder, patch.object(photos, "refresh", return_value={}):
            base = Path(folder)
            file = base / "rentals/fleet/r3-0123456789abcdef.webp"
            file.parent.mkdir(parents=True)
            file.touch()
            old = {"fleetPhotos": {"r3": {"brz x7": "./assets/rentals/fleet/"+file.name}}}
            result = {}
            photos.update_photos(base, result, old)
            self.assertEqual(result["fleetPhotos"], old["fleetPhotos"])
            self.assertEqual(result["pitbikeGaragePhotos"], {"checked": [], "retained": ["brz x7"]})

    @patch("rental_monitor.time.sleep")
    def test_pitbike_retries_same_path(self, sleep):
        from urllib.error import URLError
        url = "https://pitbikegarage.ru/uploads/1.jpg"
        with patch.object(photos, "_download", side_effect=[URLError(TimeoutError()), b"ok"]) as get:
            self.assertEqual(photos.download(url, 100), b"ok")
            get.assert_called_with("https://www.pitbikegarage.ru/uploads/1.jpg", 100)
            sleep.assert_called_once_with(1)

    @patch("rental_monitor.time.sleep")
    def test_pitbike_no_retry_on_missing_image(self, sleep):
        from urllib.error import HTTPError
        url = "https://pitbikegarage.ru/uploads/404.jpg"
        with patch.object(photos, "_download", side_effect=HTTPError(url, 404, "missing", {}, None)):
            with self.assertRaises(HTTPError):
                photos.download(url, 100)
        sleep.assert_not_called()

    def test_photo_titles_are_scoped_to_club_cards(self):
        for rid, selector in [("r9", "swiper-slide"), ("r22", "equipment-card")]:
            markup = f'<div class="{selector}"><h3>BSE 250</h3><img alt="BSE 250" src="/bike.jpg"></div><img src="/other.jpg">'
            self.assertEqual(list(photos.cards(rid, markup, "")), [("BSE 250", "/bike.jpg")])

    def test_federation_skips_ambiguous_images(self):
        block = '<div class="r" data-record-type="396">'
        title = '<div class="tn-elem" data-field-width-value="269" data-field-left-value="65" data-field-top-value="408">Прокат эндуро 150-250</div>'
        image = '<div class="tn-elem" data-field-width-value="400" data-field-left-value="33" data-field-top-value="26"><img data-original="bike.jpg"></div>'
        self.assertEqual(list(photos.cards("r18",block+title+image+"</div>","")), [("Эндуро 150–250 см³","bike.jpg")])
        self.assertFalse(list(photos.cards("r18",block+title+image+image+"</div>","")))
