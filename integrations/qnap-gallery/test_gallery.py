"""Run with python3 -m unittest discover -s integrations/qnap-gallery."""
import importlib.util
import json
import os
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import patch
from zoneinfo import ZoneInfo


class GalleryRefreshTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.write("old.jpg")
        spec = importlib.util.spec_from_file_location("gallery", Path(__file__).with_name("gallery.py"))
        self.gallery = importlib.util.module_from_spec(spec)
        with patch.dict(os.environ, {"GLANCE_PHOTO_DIR": str(self.root)}):
            spec.loader.exec_module(self.gallery)
        self.gallery.SNAPSHOT = self.gallery.build_snapshot()
        self.gallery.LAST_ATTEMPT_DAY = "previous-day"

    def write(self, name):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"synthetic test data only")
        return path

    def test_new_phone_photos_added_once_but_videos_ignored(self):
        g = self.gallery
        cover = g.SNAPSHOT[1]
        self.write("Xiaomi sync/2026/12/new.jpg")
        self.write("Zosia sync/2026/12/new.jpeg")
        self.write("Zosia sync/2026/12/video.mp4")
        self.write("Xiaomi sync/2026/12/video.mov")
        self.write(".hidden/ignored.jpg")
        self.write("@eaDir/ignored.jpg")
        self.assertEqual(len(g.SNAPSHOT[0]), 1)
        with patch.object(g, "refresh_day", return_value="today"), patch.object(g, "build_snapshot", wraps=g.build_snapshot) as build:
            g.refresh_if_due()
            g.refresh_if_due()
            build.assert_called_once()
        index, new_cover, manifest = g.SNAPSHOT
        self.assertEqual(len(index), 3)
        self.assertEqual(new_cover, cover)
        self.assertEqual(len(json.loads(manifest)), 3)
        self.assertEqual(sum(bool(x.get("cover")) for x in json.loads(manifest)), 1)
        for entry in index.values():
            with g.open_photo(entry) as photo:
                self.assertEqual(photo.read(), b"synthetic test data only")

    def test_failed_refresh_retains_snapshot_without_repeated_scan(self):
        g = self.gallery
        before = g.SNAPSHOT
        with patch.object(g, "refresh_day", return_value="today"), patch.object(g, "build_snapshot", side_effect=OSError("test")) as build:
            g.refresh_if_due()
            g.refresh_if_due()
            build.assert_called_once()
        self.assertIs(g.SNAPSHOT, before)

    def test_locked_refresh_does_not_scan(self):
        g = self.gallery
        g.REFRESH_LOCK.acquire()
        try:
            with patch.object(g, "build_snapshot", wraps=g.build_snapshot) as build:
                g.refresh_if_due()
                build.assert_not_called()
        finally:
            g.REFRESH_LOCK.release()

    def test_warsaw_day_rolls_at_19_even_in_summer(self):
        g = self.gallery
        for year, month, day in [(2026, 12, 31), (2027, 7, 1)]:
            zone = ZoneInfo("Europe/Warsaw")
            before = datetime(year, month, day, 18, 59, tzinfo=zone)
            after = datetime(year, month, day, 19, 0, tzinfo=zone)
            self.assertNotEqual(g.refresh_day(before), g.refresh_day(after))
            self.assertEqual(g.refresh_day(after), after.date())


if __name__ == "__main__":
    unittest.main()
