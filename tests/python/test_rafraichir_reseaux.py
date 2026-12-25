import datetime, io, json, os, sys, tempfile, unittest, zipfile
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..', 'scripts'))
import rafraichir_reseaux_importes as r


def gtfs(path, hour, days=30, routes=('L1', 'L2'), transfers=True):
    day = [(datetime.date.today() + datetime.timedelta(d)).strftime('%Y%m%d') for d in range(1, days)]
    t = {'agency.txt': 'agency_id,agency_name\nA,Alpha\nB,Beta\n',
         'routes.txt': 'route_id,agency_id,route_type\n' + ''.join('%s,A,3\n' % x for x in routes) + 'Z,B,3\n',
         'trips.txt': 'route_id,service_id,trip_id\n' + ''.join('%s,S,T%s\n' % (x, x) for x in routes + ('Z',)),
         'stop_times.txt': 'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n' + ''.join(
             'T%s,%02d:00:00,%02d:00:00,P,1\nT%s,%02d:30:00,%02d:30:00,Q,2\n' % (x, hour, hour, x, hour, hour) for x in routes + ('Z',)),
         'stops.txt': 'stop_id,stop_name,stop_lat,stop_lon\nP,P,45.0,5.0\nQ,Q,45.1,5.1\n',
         'calendar_dates.txt': 'service_id,date,exception_type\n' + ''.join('S,%s,1\n' % d for d in day)}
    if transfers:
        t['transfers.txt'] = 'from_stop_id,to_stop_id,transfer_type\nP,Q,2\nP,ailleurs,2\n'
    with zipfile.ZipFile(path, 'w') as z:
        for n, c in t.items():
            z.writestr(n, c)


class Refresh(unittest.TestCase):
    def run_once(self, source_hour, **kw):
        with tempfile.TemporaryDirectory() as d:
            out = os.path.join(d, 'gtfs')
            os.mkdir(out)
            gtfs(os.path.join(out, 'alpha.zip'), 8)
            src = os.path.join(d, 'src.zip')
            gtfs(src, source_hour, **kw)
            json.dump({'networks': {'alpha': {'file': 'alpha.zip', 'agencies': "['Alpha']", 'origin': 'https://x/gtfs.zip'},
                                    'fiche': {'file': 'alpha.zip', 'origin': 'https://x/fiche.pdf'}}},
                      open(os.path.join(out, 'manifest.json'), 'w'))
            def fake(url, limit, **_):
                copy = os.path.join(d, 'dl.zip')
                with open(src, 'rb') as a, open(copy, 'wb') as b:
                    b.write(a.read())
                return copy
            saved = r.DATA, r.REPORT, r.regional.download
            r.DATA, r.REPORT, r.regional.download = out, os.path.join(d, 'r.md'), fake
            try:
                status = r.main()
                with zipfile.ZipFile(os.path.join(out, 'alpha.zip')) as z:
                    self.transfers = z.read('transfers.txt').decode()
                    return status, z.read('stop_times.txt').decode(), z.read('routes.txt').decode()
            finally:
                r.DATA, r.REPORT, r.regional.download = saved

    def test_new_times_replace_file_and_keep_only_own_agency(self):
        status, times, routes = self.run_once(9)
        self.assertEqual(status['alpha'][0], 'actualisé')
        self.assertIn('09:00:00', times)
        self.assertNotIn('Z,B', routes)
        self.assertEqual(status['fiche'][0], 'manuel')
        self.assertIn('P,Q,2', self.transfers)
        self.assertNotIn('ailleurs', self.transfers)

    def test_shared_source_is_split_once_per_network(self):
        with tempfile.TemporaryDirectory() as d:
            src = os.path.join(d, 'src.zip')
            gtfs(src, 9)
            specs = {k: {'pattern': '^(?:%s)$' % a} for k, a in (('un', 'alpha'), ('deux', 'beta'))}
            parts = r.split(src, specs, d)
            with zipfile.ZipFile(parts['deux']) as z:
                self.assertIn('TZ,09:00:00', z.read('stop_times.txt').decode())
                self.assertNotIn('TL1', z.read('stop_times.txt').decode())
                self.assertIn('Z,B', z.read('routes.txt').decode())

    def test_expired_source_keeps_published_file(self):
        status, times, _ = self.run_once(9, days=1)
        self.assertEqual(status['alpha'][0], 'conservé')
        self.assertIn('08:00:00', times)

    def test_massive_route_loss_keeps_published_file(self):
        status, times, _ = self.run_once(9, routes=())
        self.assertEqual(status['alpha'][0], 'conservé')
        self.assertIn('08:00:00', times)


if __name__ == '__main__':
    unittest.main()
