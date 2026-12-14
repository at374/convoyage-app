"""Tests hors ligne de scripts/build_regional_gtfs.py sur un agrégat Oùra de test."""
import datetime, importlib.util, io, json, os, subprocess, sys, tempfile, unittest, zipfile
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

def load_module():
    spec = importlib.util.spec_from_file_location('build_regional_gtfs', os.path.join(ROOT, 'scripts', 'build_regional_gtfs.py'))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m

def tcl_like_feed():
    """Flux mono-agence avec des arrêts dans et hors de la bbox de test (lat 45.70-45.80, lon 4.80-4.90) :
    T1 entièrement dans la zone (gardé), T2 part de la zone mais sort (un seul arrêt dans la zone : écarté),
    T3 entièrement hors zone (écarté)."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w') as z:
        z.writestr('agency.txt', 'agency_id,agency_name,agency_timezone\nTC,TCL,Europe/Paris\n')
        z.writestr('routes.txt', 'route_id,agency_id,route_short_name,route_type\nR1,TC,C1,3\nR2,TC,C2,3\nR3,TC,C3,3\n')
        z.writestr('trips.txt', 'route_id,service_id,trip_id\nR1,S,T1\nR2,S,T2\nR3,S,T3\n')
        z.writestr('stop_times.txt',
                    'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n'
                    'T1,08:00:00,08:00:00,PARTDIEU,1\nT1,08:10:00,08:10:00,PERRACHE,2\n'
                    'T2,09:00:00,09:00:00,PARTDIEU,1\nT2,09:30:00,09:30:00,DEHORS,2\n'
                    'T3,10:00:00,10:00:00,DEHORS,1\nT3,10:20:00,10:20:00,DEHORS2,2\n')
        z.writestr('stops.txt',
                    'stop_id,stop_name,stop_lat,stop_lon\n'
                    'PARTDIEU,Part-Dieu,45.760,4.859\nPERRACHE,Perrache,45.749,4.826\n'
                    'DEHORS,Hors zone,46.200,5.200\nDEHORS2,Hors zone 2,46.300,5.300\n')
        z.writestr('calendar_dates.txt', 'service_id,date,exception_type\nS,20261116,1\n')
        z.writestr('fare_attributes.txt', 'fare_id,price,currency_type,payment_method,transfers,agency_id\nFC1,1.90,EUR,0,,TC\nFC3,1.90,EUR,0,,TC\n')
        z.writestr('fare_rules.txt', 'fare_id,route_id\nFC1,R1\nFC3,R3\n')
    return buf.getvalue()

def aggregate(path):
    files = {
        'agency.txt': "agency_id,agency_name,agency_timezone\nJY,RUMILLY - J'ybus,Europe/Paris\nTA,AMBERIEU-EN-BUGEY - Tam,Europe/Paris\nHS,Cars Région Haute-Savoie,Europe/Paris\nSV,Cars Région Savoie,Europe/Paris\nIS,Cars Région Isère,Europe/Paris\nTC,TCL,Europe/Paris\n",
        'routes.txt': 'route_id,agency_id,route_short_name,route_type\nR1,JY,1,3\nR2,TA,A,3\nR3,HS,Y51,3\nR4,SV,S1,3\nR5,IS,T60,3\nR6,TC,C1,3\n',
        'trips.txt': 'route_id,service_id,trip_id\nR1,S,T1\nR2,S,T2\nR3,S,T3\nR4,S,T4\nR5,S,T5\nR6,S,T6\n',
        'stop_times.txt': 'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n' + ''.join(f'T{i},08:00:00,08:00:00,A{i},1\nT{i},08:20:00,08:20:00,B{i},2\n' for i in range(1, 7)),
        'stops.txt': 'stop_id,stop_name,stop_lat,stop_lon,zone_id\n' + ''.join(f'A{i},Arret A{i},45.8{i},5.9{i},Z1\nB{i},Arret B{i},45.9{i},6.0{i},Z2\n' for i in range(1, 7)),
        'calendar_dates.txt': 'service_id,date,exception_type\nS,20261116,1\n',
        'fare_attributes.txt': 'fare_id,price,currency_type,payment_method,transfers,agency_id\nFJ,1.50,EUR,0,,JY\nFT,1.20,EUR,0,,TA\n',
        'fare_rules.txt': 'fare_id,route_id\nFJ,R1\nFT,R2\n',
    }
    with zipfile.ZipFile(path, 'w') as z:
        for k, v in files.items():
            z.writestr(k, v)

class T(unittest.TestCase):
    def test_extract(self):
        with tempfile.TemporaryDirectory() as d:
            agg = os.path.join(d, 'oura.zip'); aggregate(agg); out = os.path.join(d, 'gtfs')
            r = subprocess.run([sys.executable, '-I', os.path.join(ROOT, 'scripts', 'build_regional_gtfs.py'), '--aggregate', agg, '--out', out, '--offline'], capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)
            m = json.load(open(os.path.join(out, 'manifest.json'), encoding='utf-8'))
            self.assertEqual(sorted(m['networks']), ['cars-region-haute-savoie', 'cars-region-isere', 'cars-region-savoie', 'jybus-rumilly', 'tam-amberieu'])
            self.assertEqual(m['networks']['cars-region-savoie']['agencies'], ['Cars Région Savoie'], 'Haute-Savoie à part (extraite dans son propre fichier)')
            with zipfile.ZipFile(os.path.join(out, 'jybus-rumilly.zip')) as z:
                trips = z.read('trips.txt').decode()
                self.assertIn('T1', trips); self.assertNotIn('T6', trips, 'TCL non recopié')
                fares = z.read('fare_attributes.txt').decode()
                self.assertIn('FJ,1.50,EUR', fares); self.assertNotIn('FT', fares, 'tarif TAM non recopié dans J’y bus')
            self.assertTrue(m['networks']['jybus-rumilly']['fares'])
            ag = json.load(open(os.path.join(out, 'oura-agencies.json'), encoding='utf-8'))
            self.assertEqual(len(ag), 6)

class TFilterByBounds(unittest.TestCase):
    def test_keeps_only_trips_with_two_stops_in_zone(self):
        m = load_module()
        spec = {'bounds': [45.70, 4.80, 45.80, 4.90]}
        with zipfile.ZipFile(io.BytesIO(tcl_like_feed())) as z:
            data, info = m.filter_by_bounds(z, spec)
        self.assertIsNotNone(data, info)
        self.assertEqual(info['trips'], 1, 'seul T1 a ses deux arrêts dans la bbox')
        with zipfile.ZipFile(io.BytesIO(data)) as out:
            trips = out.read('trips.txt').decode()
            self.assertIn('T1', trips)
            self.assertNotIn('T2', trips, 'T2 sort de la zone : écarté, pas tronqué silencieusement')
            self.assertNotIn('T3', trips, 'T3 entièrement hors zone')
            stops = out.read('stops.txt').decode()
            self.assertIn('PARTDIEU', stops); self.assertIn('PERRACHE', stops)
            self.assertNotIn('DEHORS', stops)
            fares = out.read('fare_attributes.txt').decode()
            self.assertIn('FC1', fares, 'tarif de la ligne gardée conservé')
            self.assertNotIn('FC3', fares, 'tarif de la ligne écartée (T3) non recopié')

    def test_compact_ids_keeps_same_trips_and_transfers(self):
        m = load_module()
        source = io.BytesIO(tcl_like_feed())
        with zipfile.ZipFile(source, 'a') as z:
            z.writestr('transfers.txt', 'from_stop_id,to_stop_id,transfer_type,from_trip_id,to_trip_id\n'
                       'PARTDIEU,PERRACHE,2,T1,\nPARTDIEU,PERRACHE,2,T3,\nPARTDIEU,DEHORS,2,,\n')
        spec = {'bounds': [45.70, 4.80, 45.80, 4.90], 'compact_ids': 'zz', 'keep_transfers': True}
        with zipfile.ZipFile(source) as z:
            data, info = m.filter_by_bounds(z, spec)
        self.assertEqual(info['trips'], 1)
        with zipfile.ZipFile(io.BytesIO(data)) as out:
            _, trips = m.read_table(out, 'trips.txt')
            _, times = m.read_table(out, 'stop_times.txt')
            _, transfers = m.read_table(out, 'transfers.txt')
        self.assertEqual([t['trip_id'] for t in trips], ['zz1'])
        self.assertEqual([(r['trip_id'], r['departure_time']) for r in times], [('zz1', '08:00:00'), ('zz1', '08:10:00')])
        self.assertEqual([r['from_trip_id'] for r in transfers], ['zz1'], 'règle d’une course ou d’un arrêt écarté retirée')

    def test_no_stop_in_zone_is_reported_not_silently_empty(self):
        m = load_module()
        spec = {'bounds': [0, 0, 1, 1]}
        with zipfile.ZipFile(io.BytesIO(tcl_like_feed())) as z:
            data, info = m.filter_by_bounds(z, spec)
        self.assertIsNone(data)
        self.assertIn('aucun arrêt', info)

    def test_oversized_filtered_output_is_rejected(self):
        m = load_module()
        old_max = m.MAX_OUT
        m.MAX_OUT = 10  # force le dépassement pour vérifier que la limite de taille est bien appliquée
        try:
            spec = {'bounds': [45.70, 4.80, 45.80, 4.90]}
            with zipfile.ZipFile(io.BytesIO(tcl_like_feed())) as z:
                data, info = m.filter_by_bounds(z, spec)
            self.assertIsNone(data)
            self.assertIn('trop volumineux', info)
        finally:
            m.MAX_OUT = old_max

class TMirrorConfig(unittest.TestCase):
    """Vérifie la forme des entrées MIRROR/FILTERED_MIRROR (pas de téléchargement réel) : URL https,
    bbox cohérente (min < max), identifiant unique — pour détecter une erreur de configuration avant le
    passage CI réel qui, lui, télécharge et valide les flux (seul juge de leur contenu)."""
    def _check(self, entries):
        seen = set()
        for spec in entries:
            self.assertNotIn(spec['id'], seen, 'identifiant dupliqué : ' + spec['id'])
            seen.add(spec['id'])
            self.assertTrue(spec.get('url', '').startswith('https://'), spec['id'] + ' : URL non https')
            bounds = spec.get('bounds')
            self.assertEqual(len(bounds), 4, spec['id'] + ' : bbox incomplète')
            lat_min, lon_min, lat_max, lon_max = bounds
            self.assertLess(lat_min, lat_max, spec['id'] + ' : latitudes inversées')
            self.assertLess(lon_min, lon_max, spec['id'] + ' : longitudes inversées')

    def test_mirror_entries_well_formed(self):
        m = load_module()
        self._check(m.MIRROR)

    def test_network_source_ids_are_unique_and_tain_uses_operator(self):
        m = load_module()
        specs = m.EXTRACT + m.MIRROR + m.FILTERED_MIRROR
        ids = [spec['id'] for spec in specs]
        self.assertEqual(len(ids), len(set(ids)), 'un réseau ne doit pas être extrait puis écrasé par un miroir')
        operator = next(spec for spec in m.MIRROR if spec['id'] == 'lebus-tain-tournon')
        self.assertIn('arche-agglo', operator['dataset'])
        self.assertIn('/resources/84226/download', operator['url'])
        self.assertNotIn('lebus-tain-tournon', {spec['id'] for spec in m.EXTRACT})

    def test_stas_and_paris_pan_downloads(self):
        m = load_module()
        specs = {s['id']: s for s in m.FILTERED_MIRROR}
        self.assertEqual(specs['stas-saint-etienne']['url'], 'https://transport.data.gouv.fr/resources/81023/download')
        paris = specs['idfm-paris']
        self.assertIn('/resources/80921/', paris['url'])
        self.assertGreaterEqual(paris['download_limit'], 164 * 1024 * 1024)
        self.assertEqual(paris['horizon_days'], 1)
        self.assertLessEqual(m.MAX_OUT, 12 * 1024 * 1024)

    def test_stas_archive_only_during_validity_after_network_failure(self):
        from unittest.mock import patch
        m = load_module()
        spec = next(s for s in m.FILTERED_MIRROR if s['id']=='stas-saint-etienne')
        with patch.object(m, 'download', return_value='live') as fetch:
            self.assertEqual(m.download_mirror(spec, spec['url']), ('live', spec['url']))
            fetch.assert_called_once()
        with patch.object(m, 'download', side_effect=[OSError('404'), 'backup']) as fetch:
            self.assertEqual(m.download_mirror(dict(spec, archive_until='20991231'), spec['url']),
                             ('backup', spec['archive_url']))
            self.assertEqual(fetch.call_args.args[0], spec['archive_url'])
        with patch.object(m, 'download', side_effect=OSError('404')) as fetch:
            with self.assertRaises(OSError):
                m.download_mirror(dict(spec, archive_until='20000101'), spec['url'])
            fetch.assert_called_once()

    def test_filtered_mirror_entries_well_formed(self):
        m = load_module()
        self._check(m.FILTERED_MIRROR)
        ids = {s['id'] for s in m.FILTERED_MIRROR}
        self.assertIn('citea-valence', ids)
        self.assertIn('stas-saint-etienne', ids)
        self.assertIn('t2c-clermont', ids)

    def test_proximiti_clip_includes_official_la_clusaz_bus_station(self):
        m = load_module()
        entries = m.EXTRACT + m.MIRROR + m.FILTERED_MIRROR
        spec = next(s for s in entries if s['id'] == 'proximiti-bonneville')
        lat_min, lon_min, lat_max, lon_max = spec['bounds']
        # L'arrêt publié « La Clusaz Gare routière » est cartographié à 45.90651, 6.41931.
        self.assertLessEqual(lat_min, 45.90651, 'la découpe sud doit inclure la gare routière')
        self.assertGreaterEqual(lat_max, 45.90651)
        self.assertLessEqual(lon_min, 6.41931)
        self.assertGreaterEqual(lon_max, 6.41931)

class TLargeSource(unittest.TestCase):
    def test_validate_never_loads_the_large_tables(self):
        m = load_module()
        def refuse(*args):
            raise AssertionError('validate() ne doit pas charger une table entière')
        m.read_table = refuse
        with zipfile.ZipFile(io.BytesIO(tcl_like_feed())) as z:
            self.assertEqual(m.validate(z), (3, 6))

    def test_horizon_keeps_only_upcoming_services(self):
        m = load_module()
        soon = (datetime.date.today() + datetime.timedelta(2)).strftime('%Y%m%d')
        later = (datetime.date.today() + datetime.timedelta(12)).strftime('%Y%m%d')
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, 'w') as z:
            z.writestr('agency.txt', 'agency_id,agency_name\nTP,TPG\n')
            z.writestr('routes.txt', 'route_id,agency_id\nR,TP\n')
            z.writestr('trips.txt', 'route_id,service_id,trip_id\nR,A,T1\nR,B,T2\n')
            z.writestr('stop_times.txt', 'trip_id,stop_id,stop_sequence\nT1,X,1\nT2,X,1\n')
            z.writestr('stops.txt', 'stop_id,stop_name\nX,X\n')
            z.writestr('calendar_dates.txt', 'service_id,date,exception_type\nA,%s,1\nB,%s,1\n' % (soon, later))
        with zipfile.ZipFile(buf) as z:
            data, info = m.extract_fitting(z, {'pattern': 'tpg', 'horizon_steps': [7]})
            self.assertEqual((info['trips'], info['horizon_days']), (1, 7))
            self.assertEqual(m.extract_fitting(z, {'pattern': 'tpg', 'horizon_steps': [21]})[1]['trips'], 2)
            self.assertEqual(m.extract_fitting(z, {'pattern': 'tpg'})[1]['trips'], 2, 'sans horizon : tout')

    def test_manifest_keeps_archives_built_elsewhere(self):
        m = load_module()
        with tempfile.TemporaryDirectory() as d:
            open(os.path.join(d, 'ailleurs.zip'), 'wb').write(b'x')
            json.dump({'networks': {'ailleurs': {'network': 'Ailleurs', 'file': 'ailleurs.zip'},
                                    'absent': {'network': 'Absent', 'file': 'absent.zip'},
                                    'tcl-lyon': {'network': 'TCL', 'file': 'ailleurs.zip'}}},
                      open(os.path.join(d, 'manifest.json'), 'w'))
            manifest = {'networks': {}}
            m.keep_external_entries(d, manifest)
            self.assertEqual(list(manifest['networks']), ['ailleurs'])
            self.assertEqual(manifest['networks']['ailleurs']['bytes'], 1)

class TTargetedMirrors(unittest.TestCase):
    def test_targeted_refresh_includes_filtered_official_feeds(self):
        m = load_module()
        ids = {spec['id'] for spec in m.available_mirror_specs()}
        self.assertIn('zou-proximite-sophia', ids)
        self.assertIn('cvl-chinon-ligne-a', ids)
        self.assertIn('tac-annemasse', ids)
        self.assertEqual(len(ids), len(m.MIRROR) + len(m.FILTERED_MIRROR))

class TFlagStops(unittest.TestCase):
    def test_only_named_routes_lose_code_3(self):
        m = load_module()
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, 'w') as z:
            z.writestr('routes.txt', 'route_id,route_short_name,route_type\nR1,1,3\nR2,LAD 13,3\n')
            z.writestr('trips.txt', 'route_id,service_id,trip_id\nR1,S,T1\nR2,S,T2\n')
            z.writestr('stop_times.txt', 'trip_id,stop_id,stop_sequence,pickup_type,drop_off_type\nT1,A,1,3,3\nT2,A,1,3,2\n')
        with zipfile.ZipFile(buf) as z:
            out = m.flag_stops_as_regular(z, ('1',))
        with zipfile.ZipFile(io.BytesIO(out)) as z:
            rows = m.read_table(z, 'stop_times.txt')[1]
        self.assertEqual([(r['pickup_type'], r['drop_off_type']) for r in rows], [('0', '0'), ('3', '2')])

if __name__ == '__main__':
    unittest.main()
