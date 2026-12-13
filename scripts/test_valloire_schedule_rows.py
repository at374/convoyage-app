import unittest,json
from pathlib import Path
from valloire_schedule_rows import rows
class ScheduleTests(unittest.TestCase):
    def test_staging(self):
        data=json.loads((Path(__file__).resolve().parents[1]/'data/staging/valloire-hiver-2026-2027.json').read_text())
        counts={}
        for p in data['patterns']:
            counts[p['line']]=counts.get(p['line'],0)+len(rows(p))
        self.assertEqual(counts,{'H1':98,'H2':49,'H5':0,'H6':20,'H3':3,'H4':5})
    def test_inconsistent(self):
        with self.assertRaises(ValueError):
            rows({'stops':['A','B'],'first':['08:00','08:05'],'last':['09:00','09:06'],'headwayMinutes':15})
    def test_irregular_not_expanded(self):
        self.assertEqual(rows({'stops':['A'],'expandFrequency':False,'publishedRows':[['08:00'],['09:30']]}),[['08:00:00'],['09:30:00']])
if __name__=='__main__':
    unittest.main()
