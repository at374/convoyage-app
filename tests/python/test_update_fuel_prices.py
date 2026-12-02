import datetime as dt
import unittest
from unittest.mock import patch
from scripts import update_fuel_prices as fuel

class FuelPricesTest(unittest.TestCase):
    def setUp(self):
        self.now = dt.datetime.fromisoformat("2026-12-02T06:00:00+01:00")
        self.minima = {k: 1 for k in fuel.FUELS.values()}

    def collect(self, xml):
        with patch.object(fuel, "MIN_COUNTS", self.minima):
            return fuel.collect(xml, self.now)

    def test_mean_and_exclusions(self):
        base = ''.join(f'<prix id="{i}" valeur="1.500" maj="2026-12-01T10:00:00"/>' for i in fuel.FUELS)
        xml = f"""<pdv_liste><pdv id="a">{base}</pdv>
        <pdv id="b"><prix id="1" valeur="1700" maj="2026-12-01T10:00:00"/>
        <prix id="1" valeur="1800" maj="2026-12-01T11:00:00"/></pdv>
        <pdv id="c"><prix id="1" valeur="2.000" maj="2026-12-01T10:00:00"/>
        <rupture id="1"/></pdv>
        <pdv id="d"><prix id="1" valeur="2.000" maj="2026-10-01T10:00:00"/></pdv>
        </pdv_liste>"""
        result = self.collect(xml)
        self.assertEqual(result["prices"]["gazole"], {"eurPerLitre": 1.65, "stations": 2})
        self.assertEqual(result["prices"]["e10"]["eurPerLitre"], 1.5)
        self.assertEqual(result["date"], "2026-12-02")

    def test_reject_incomplete(self):
        with self.assertRaises(ValueError):
            self.collect('<pdv_liste/>')

if __name__ == "__main__":
    unittest.main()
