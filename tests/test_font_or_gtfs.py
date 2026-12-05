import csv
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("font_or", ROOT / "scripts/build_font_or_gtfs.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

class FontOrTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.source = Path(self.temp.name) / "source.json"
        self.output = Path(self.temp.name) / "candidate.zip"
        self.data = json.loads((ROOT / "data/gtfs-sources/feurs-font-or-timetable-2026.json").read_text())
    def write(self):
        self.source.write_text(json.dumps(self.data))
    def fixture_calendar(self):
        # Synthetic dates for tests only; never modify the real source.
        self.data["calendarEvidence"] = "UNIT TEST ONLY"
        self.data["confirmedServiceDates"] = ["2026-12-07", "2026-12-11"]
    def test_refuse_unconfirmed_calendar(self):
        self.data.pop("calendarEvidence", None)
        self.data.pop("confirmedServiceDates", None)
        self.write()
        with self.assertRaises(AssertionError):
            module.build(self.source, self.output)
        self.assertFalse(self.output.exists())
    def test_refuse_weekend(self):
        self.fixture_calendar()
        self.data["confirmedServiceDates"].append("2026-12-12")
        self.write()
        with self.assertRaises(AssertionError):
            module.build(self.source, self.output)
    def test_candidate_service_and_free_fare(self):
        self.fixture_calendar()
        self.write()
        module.build(self.source, self.output)
        with zipfile.ZipFile(self.output) as z:
            def read(name):
                return list(csv.DictReader(io.StringIO(z.read(name).decode())))
            self.assertEqual(len(read("stops.txt")),4)
            self.assertEqual(len(read("trips.txt")),3)
            self.assertEqual(len(read("stop_times.txt")),12)
            self.assertEqual({(r["service_id"],r["date"]) for r in read("calendar_dates.txt")},{("out","20261207"),("out","20261211"),("return-mon-thu","20261207"),("return-fri","20261211")})
            self.assertEqual(read("fare_attributes.txt")[0]["price"],"0")
    def test_refuse_reversed_times(self):
        self.fixture_calendar()
        self.data["trips"][0]["times"][1]="06:00"
        self.write()
        with self.assertRaises(AssertionError):
            module.build(self.source,self.output)
if __name__ == "__main__":
    unittest.main()
