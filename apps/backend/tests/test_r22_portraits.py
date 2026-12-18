import base64
import hashlib
import json
import unittest
from unittest.mock import patch

from app.services.tts import r12_portraits as r12


class PortraitTests(unittest.TestCase):
    def setUp(self):
        r12._pictures.cache_clear()
        self.addCleanup(r12._pictures.cache_clear)
        self.people = {g + str(n): {"name": str(n), "portrait": "old"}
                       for g in "FM" for n in range(1, 6)}
        self.catalog = {"identities": self.people, "locale_names": {"fi-FI": {"F1": "Kerttu"}}}

    def test_exact_images_and_immutable_labels(self):
        out = r12.with_portraits(self.catalog)
        self.assertIs(out["locale_names"], self.catalog["locale_names"])
        hashes = set()
        for key, row in out["identities"].items():
            self.assertEqual(self.people[key]["portrait"], "old")
            self.assertEqual(row["name"], self.people[key]["name"])
            self.assertTrue(row["portrait"].startswith("data:image/webp;base64,"))
            image = base64.b64decode(row["portrait"].split(",")[1], validate=True)
            self.assertEqual(image[8:16], b"WEBPVP8 ")
            self.assertEqual(image[26:30], b"\xc0\x00\xc0\x00")
            hashes.add(hashlib.sha256(image).hexdigest())
        self.assertEqual(len(hashes), 10)
        self.assertLess(len(json.dumps(out)), 64000)

    def test_unknown_styles_are_preserved(self):
        self.people["F9"] = {}
        self.assertIs(r12.with_portraits(self.catalog), self.catalog)

    def test_missing_or_changed_assets_keep_worker_catalogue(self):
        for error in [False, True]:
            r12._pictures.cache_clear()
            with patch.object(r12.Path, "read_bytes", return_value=b"changed",
                              side_effect=OSError if error else None):
                self.assertIs(r12.with_portraits(self.catalog), self.catalog)
