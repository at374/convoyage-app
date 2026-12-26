import hashlib, sys, tempfile, unittest
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]/'scripts'))
from refresh_sncf_fallback import keep_far_days

class FarDays(unittest.TestCase):
    def test_far_days_are_kept_for_a_week(self):
        days = ['2027-01-%02d' % i for i in range(1, 12)]
        def entry(day, text, **extra):
            return {'file': 'sncf-'+day+'.json', 'sha256': hashlib.sha256(text).hexdigest(), **extra}
        with tempfile.TemporaryDirectory() as tmp:
            target, staged = Path(tmp)/'t', Path(tmp)/'s'
            target.mkdir(); staged.mkdir()
            for day in days:
                (target/('sncf-'+day+'.json')).write_bytes(b'old')
                (staged/('sncf-'+day+'.json')).write_bytes(b'new')
            current = {'dates': {d: entry(d, b'old', builtOn='2026-12-28') for d in days}}
            current['dates'][days[10]]['builtOn'] = '2026-12-20'
            manifest = {'dates': {d: entry(d, b'new') for d in days}}
            out = keep_far_days(target, current, manifest, staged, date(2027, 1, 1))
            kept = [d for d in days if (staged/('sncf-'+d+'.json')).read_bytes() == b'old']
            self.assertEqual(kept, days[8:10])
            self.assertEqual(out['dates'][days[0]]['builtOn'], '2027-01-01')
            self.assertEqual(out['dates'][days[8]]['builtOn'], '2026-12-28')

if __name__ == '__main__':
    unittest.main()
