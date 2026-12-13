import json
import unittest
from pathlib import Path
from valloire_schedule_rows import daily_trips

DATA = json.loads((Path(__file__).resolve().parents[1] /
                   'data/staging/valloire-hiver-2026-2027.json').read_text())


class CalendarTests(unittest.TestCase):
    def test_december(self):
        trips = daily_trips(DATA, '2026-12-16')
        self.assertEqual(len(trips), 239)
        self.assertEqual({line for line, _ in trips}, set('H'+str(i) for i in range(1,7)))
        self.assertFalse(any(name == 'Col du Télégraphe' for _, stops in trips for name, _ in stops))
        self.assertEqual(next(stops[0][1] for line, stops in trips if line == 'H1'
                              and stops[0][0] == 'Valloire centre' and stops[0][1] > '10:15:00'), '10:30:00')

    def test_season(self):
        for day in ['2026-12-11', '2027-04-12']:
            self.assertEqual(daily_trips(DATA, day), [])
        for day in ['2026-12-12', '2026-12-18', '2027-01-04', '2027-02-05', '2027-03-06', '2027-04-11']:
            self.assertEqual(len(daily_trips(DATA, day)), 239, day)

    def test_holidays(self):
        for day in ['2026-12-19', '2027-01-03', '2027-02-06', '2027-03-05']:
            self.assertEqual(len(daily_trips(DATA, day)), 242, day)

    def test_partial_departures(self):
        for day, expected in [('2026-12-16', {'H4': ('Serroz', '08:38:00')}),
                              ('2026-12-19', {'H3': ('L’Archaz', '08:45:00'),
                                              'H4': ('Serroz', '08:40:00')})]:
            actual = {line: (stops[0][0], stops[-1][1])
                      for line, stops in daily_trips(DATA, day)
                      if line in ('H3', 'H4') and stops[0][1] == '08:30:00'}
            self.assertEqual(actual, expected)
