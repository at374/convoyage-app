import datetime, os, sys, tempfile, unittest
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..', 'scripts'))
import surveiller_tarifs as s


class Watch(unittest.TestCase):
    def test_change_is_flagged_and_outage_keeps_previous(self):
        first = s.check(['u'], {}, lambda _: (b'a', 'application/pdf'))[0]
        self.assertFalse(first['u']['a_relire'])
        second, changed, _, _ = s.check(['u'], first, lambda _: (b'b', 'application/pdf'))
        self.assertEqual(changed, ['u'])
        self.assertTrue(second['u']['a_relire'])
        def down(_):
            raise OSError('x')
        third, changed, unreachable, _ = s.check(['u'], second, down)
        self.assertEqual((third, changed, len(unreachable)), (second, [], 1))

    def test_html_ignores_noise(self):
        a = s.fingerprint(b'<p>2,60 \xe2\x82\xac</p><i>1</i>', 'text/html')
        self.assertEqual(a, s.fingerprint(b'<p>2,60 \xe2\x82\xac</p><i>2</i>', 'text/html'))
        self.assertIsNone(s.fingerprint(b'<div id=app></div>', 'text/html'))

    def test_expiring_grids(self):
        with tempfile.NamedTemporaryFile('w', delete=False, suffix='.js') as f:
            f.write("{validUntil:'2026-12-12',source:'https://x'},{validUntil:'2028-01-01'}")
        self.assertEqual(s.expiring(f.name, datetime.date(2026, 12, 25)), [('2026-12-12', 'https://x')])
        os.unlink(f.name)




class SourcesTransportTest(unittest.TestCase):
    def test_les_pages_de_prix_des_transports_sont_suivies(self):
        import os, sys
        racine = os.path.join(os.path.dirname(__file__), '..', '..')
        sys.path.insert(0, os.path.join(racine, 'scripts'))
        import surveiller_tarifs
        urls = surveiller_tarifs.grid_sources(os.path.join(racine, 'transport-fare-grids.js'))
        self.assertGreater(len(urls), 80)
        self.assertTrue(any('tac-mobilites.fr' in u for u in urls))
        self.assertTrue(all(u.startswith('http') for u in urls))


if __name__ == '__main__':
    unittest.main()
