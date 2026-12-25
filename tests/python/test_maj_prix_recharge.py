import json, os, sys, tempfile, unittest
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..', 'scripts'))
import maj_prix_recharge as m

LIGNE = '<li><a href="https://www.meilleurecharge.fr/operateur/x%d">R%d</a> — %s €/kWh (−8 %%)</li>\n'
PAGE = ('<p>Au 23 décembre 2026, médiane.</p><li><strong>0,40 €/kWh</strong> — Médiane en recharge normale (AC)</li>'
        + ''.join(LIGNE % (i, i, '0,40 – 0,69' if i == 1 else '0,61') for i in range(9)))


class Recharge(unittest.TestCase):
    def test_fourchette(self):
        d = m.extraire(PAGE)
        self.assertEqual((d['min'], d['max'], d['date']), (0.40, 0.69, '2026-12-23'))

    def test_page_illisible_refusee(self):
        with self.assertRaises(ValueError):
            m.extraire('<p>maintenance</p>')

    def test_ecrit_seulement_si_le_prix_change(self):
        with tempfile.TemporaryDirectory() as t:
            p = os.path.join(t, 'p.json')
            d = m.extraire(PAGE)
            self.assertTrue(m.enregistrer(d, p))
            self.assertFalse(m.enregistrer(dict(d, date='2026-12-30'), p))
            self.assertTrue(m.enregistrer(dict(d, max=0.72), p))
            self.assertEqual(json.load(open(p))['max'], 0.72)


if __name__ == '__main__':
    unittest.main()
