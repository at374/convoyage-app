"""Horaires reconduits tant que la nouvelle année n'est pas publiée."""
import datetime, importlib.util, io, os, unittest, zipfile
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
spec = importlib.util.spec_from_file_location('b', os.path.join(ROOT, 'scripts', 'build_regional_gtfs.py'))
b = importlib.util.module_from_spec(spec)
spec.loader.exec_module(b)


def flux(dates):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w') as z:
        z.writestr('trips.txt', 'route_id,service_id,trip_id,trip_headsign\nR,S,T,Gare\n')
        z.writestr('stop_times.txt', 'trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT,08:00:00,08:00:00,A,1\n')
        z.writestr('calendar_dates.txt', 'service_id,date,exception_type\n' + ''.join('S,%s,1\n' % d for d in dates))
    return buf.getvalue()


class Reconduire(unittest.TestCase):
    def test_meme_jour_de_semaine_et_mention(self):
        data = b.reconduire(flux(['20260105', '20261231']), 20, datetime.date(2026, 12, 28))
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            dates = z.read('calendar_dates.txt').decode()
            self.assertIn('R2026_S,20270104,1', dates)
            self.assertNotIn('R2026_S,20261231', dates)
            self.assertIn('Gare (horaires 2026)', z.read('trips.txt').decode())
            self.assertIn('R2026_T,08:00:00', z.read('stop_times.txt').decode())

    def test_rien_quand_la_nouvelle_annee_est_publiee(self):
        data = flux(['20260105', '20271231'])
        self.assertEqual(b.reconduire(data, 90, datetime.date(2026, 12, 28)), data)

    def test_semaine_type_quand_l_annee_passee_manque(self):
        flux_court = flux(['20261207', '20261231'])
        data = b.reconduire(flux_court, 20, datetime.date(2026, 12, 28), semaine_type='20261207')
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            dates = z.read('calendar_dates.txt').decode()
            self.assertIn('R2026_S,20270104,1', dates)
            self.assertNotIn('R2026_S,20270105', dates)
        self.assertEqual(b.reconduire(flux_court, 20, datetime.date(2026, 12, 28)), flux_court)

    def test_feries(self):
        self.assertEqual(b.jour_reconduit(datetime.date(2027, 1, 1)), datetime.date(2026, 1, 1))
        self.assertEqual(b.jour_reconduit(datetime.date(2027, 1, 4)), datetime.date(2026, 1, 5))


if __name__ == '__main__':
    unittest.main()
