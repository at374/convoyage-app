import json
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, 'scripts'))
import rafraichir_reseaux_importes as refresh


class ReseauxEnPlusieursParties(unittest.TestCase):
    def test_jamais_reecrits_par_le_rafraichissement(self):
        with open(os.path.join(ROOT, 'data', 'gtfs', 'manifest.json'), encoding='utf-8') as handle:
            networks = json.load(handle)['networks']
        multi = {k for k, v in networks.items() if len(v.get('files') or []) > 1}
        self.assertTrue(multi)
        self.assertLessEqual(multi, refresh.managed_ids(networks))


if __name__ == '__main__':
    unittest.main()
