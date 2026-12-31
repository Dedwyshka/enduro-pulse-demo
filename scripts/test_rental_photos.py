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
