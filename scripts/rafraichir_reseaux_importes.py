#!/usr/bin/env python3
"""Rafraîchit les réseaux importés une seule fois (PAN, IDFM découpé, réseaux régionaux…).

25/12/2026 (Laurent : « tous les transports doivent être mis à jour très régulièrement ») : build_regional_gtfs.py
ne reconstruit que les réseaux de ses listes. Les autres entrées du manifeste gardaient l'horaire du jour de leur
import. Ce script retélécharge leur source officielle, reprend les mêmes agences (ou lignes pour l'IDFM) et ne
remplace le fichier que si le résultat passe les contrôles. Aucun horaire n'est créé ni modifié à la main :
en cas de doute, le fichier publié est conservé et le motif est écrit dans le rapport."""
import ast, collections, csv, datetime, gc, hashlib, io, json, os, re, sys, tempfile, zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_regional_gtfs as regional
from gtfs_heure_paris import vers_heure_paris

DATA = 'data/gtfs'
REPORT = 'docs/RAFRAICHISSEMENT-RESEAUX.md'
HORIZONS = [60, 45, 30, 21, 14]
# tables que la réduction par agence ne réécrit pas : un fichier publié qui en contient ne doit pas les perdre
CARRIED_TABLES = ('transfers.txt', 'booking_rules.txt', 'frequencies.txt')  # filtrées sur le réseau et reprises
EXTRA_TABLES = {'locations.geojson', 'location_groups.txt', 'pathways.txt'}  # recopie intégrale seulement
MAX_AGE_DAYS = 14  # source inchangée : réextraction quand même passé ce délai (la fenêtre de 60 jours avance)


def managed_ids(manifest):
    ids = {s['id'] for l in (regional.EXTRACT, regional.MIRROR, regional.FILTERED_MIRROR) for s in l}
    # 25/12/2026 : un réseau découpé en plusieurs archives (Naolib Nantes, Tao Orléans, Fil Bleu Tours, Star Rennes)
    # ne se rafraîchit pas ici : réécrire la seule première partie avec le réseau entier la rendait illisible.
    multi = {k for k, v in manifest.items() if len(v.get('files') or []) > 1}
    return ids | multi | {k for k, v in manifest.items() if k.startswith('atoumod-') and v.get('agencies') and v.get('origin')}


def as_list(value):
    if isinstance(value, str):
        try:
            value = ast.literal_eval(value)
        except (ValueError, SyntaxError):
            value = [value]
    return [str(x) for x in (value if isinstance(value, (list, tuple)) else []) if str(x).strip()]


def selection(key, entry, old):
    """Agences (et lignes pour l'IDFM) réellement présentes dans le fichier publié."""
    with zipfile.ZipFile(io.BytesIO(old)) as z:
        _, agencies = regional.read_table(z, 'agency.txt')
        _, routes = regional.read_table(z, 'routes.txt')
    names = as_list(entry.get('agencies')) + as_list(entry.get('agency_ids'))
    if not names:
        names = [a.get(k) for a in agencies for k in ('agency_name', 'agency_id') if a.get(k)]
    wanted = sorted({regional.norm(n) for n in names if regional.norm(n)})
    if not wanted:
        raise ValueError('aucune agence identifiable dans le fichier publié')
    spec = {'id': key, 'pattern': '^(?:' + '|'.join(re.escape(n) for n in wanted) + ')$'}
    if key.startswith('idfm-'):
        spec['route_ids'] = {r['route_id'] for r in routes}
    return spec, {'routes': len(routes), 'fares': 'fare_attributes.txt' in zipfile.ZipFile(io.BytesIO(old)).namelist()}


def content_digest(data):
    """Empreinte du contenu des tables, indépendante des dates internes de l'archive."""
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        return hashlib.sha256(b''.join(n.encode() + hashlib.sha256(z.read(n)).digest() for n in sorted(z.namelist()))).hexdigest()


def overlaps(a, b, margin=0.2):
    return not (a[2] < b[0] - margin or b[2] < a[0] - margin or a[3] < b[1] - margin or b[3] < a[1] - margin)


def bounds_of(data):
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        _, stops = regional.read_table(z, 'stops.txt')
    points = []
    for s in stops:
        try:
            lat, lon = float(s.get('stop_lat') or ''), float(s.get('stop_lon') or '')
        except ValueError:
            continue
        if -90 <= lat <= 90 and -180 <= lon <= 180 and (lat or lon):
            points.append((lat, lon))
    if not points:
        raise ValueError('aucun arrêt localisé')
    return [min(p[0] for p in points), min(p[1] for p in points), max(p[0] for p in points), max(p[1] for p in points)]


def carry(data, original, names):
    """Ajoute à l'extrait les tables annexes de la source, limitées à ses arrêts, lignes et courses."""
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        stops = {s['stop_id'] for s in regional.read_table(z, 'stops.txt')[1]}
        routes = {s['route_id'] for s in regional.read_table(z, 'routes.txt')[1]}
        trips = {s['trip_id'] for s in regional.read_table(z, 'trips.txt')[1]}
        rules = {r.get(k) for r in regional.read_table(z, 'stop_times.txt')[1]
                 for k in ('pickup_booking_rule_id', 'drop_off_booking_rule_id')} - {None, ''}

    def keep(name, row):
        if name == 'frequencies.txt':
            return row.get('trip_id') in trips
        if name == 'booking_rules.txt':
            return row.get('booking_rule_id') in rules
        return (row.get('from_stop_id') in stops and row.get('to_stop_id') in stops
                and all(not row.get(k) or row[k] in routes for k in ('from_route_id', 'to_route_id'))
                and all(not row.get(k) or row[k] in trips for k in ('from_trip_id', 'to_trip_id')))
    buf = io.BytesIO(data)
    with zipfile.ZipFile(buf, 'a', zipfile.ZIP_DEFLATED) as out:
        for name in names:
            fields, rows = regional.read_table_filtered(original, name, lambda row, n=name: keep(n, row))
            if fields:
                regional.write_table(out, name, fields, rows)
    return buf.getvalue()


def rebuild(source, spec, before, previous_bounds, original=None):
    """Extrait le réseau de la source fraîche ; lève ValueError si le résultat n'est pas sûr."""
    reason, data, info = 'aucun horizon essayé', None, None
    if spec.get('copy'):
        # fichier avec fréquences, correspondances ou transport à la demande : recopie intégrale de la source,
        # seulement si elle ne contient aucune autre agence que celles du réseau.
        _, agencies = regional.read_table(source, 'agency.txt')
        wanted = re.compile(spec['pattern'])
        if not all(wanted.search(regional.norm(a.get('agency_name'))) or wanted.search(regional.norm(a.get('agency_id')))
                   for a in agencies):
            raise ValueError('source multi-réseaux avec tables spéciales : reprise manuelle')
        with open(source.filename, 'rb') as f:
            data = f.read()
        if len(data) > regional.MAX_OUT:
            raise ValueError('archive trop volumineuse')
    for days in [] if spec.get('copy') else HORIZONS:
        data, info = regional.extract(source, {**spec, 'horizon_days': days})
        if data is None:
            reason = info
            break
        if len(data) <= regional.MAX_OUT:
            break
        reason, data = 'extrait trop volumineux', None
    if data is None:
        raise ValueError(reason)
    if spec.get('carry') and not spec.get('copy'):
        data = carry(data, original, spec['carry'])
    with zipfile.ZipFile(io.BytesIO(data)) as check:
        trips, times = regional.validate(check)
        _, rows = regional.read_table(check, 'trips.txt')
        if not regional.active_services(check, {t['service_id'] for t in rows}, 14):
            raise ValueError('aucune course dans les 14 prochains jours')
        routes = regional.count_rows(check, 'routes.txt')
        stops = regional.count_rows(check, 'stops.txt')
        fares = 'fare_attributes.txt' in check.namelist()
    if routes * 2 < before['routes']:
        raise ValueError('lignes en forte baisse (%d contre %d)' % (routes, before['routes']))
    if before['fares'] and not fares:
        raise ValueError('les tarifs publiés disparaîtraient')
    bounds = bounds_of(data)
    if previous_bounds and not overlaps(bounds, previous_bounds):
        raise ValueError('zone géographique différente')
    return data, {'bounds': bounds, 'routes': routes, 'trips': trips, 'stop_times': times, 'stops': stops}


def split(path, specs, folder):
    """Source partagée par beaucoup de réseaux (IDFM : 92) : une seule lecture de chaque table, qui écrit une
    petite archive par réseau. Relire la source entière pour chacun dépassait le temps alloué à la tâche."""
    with zipfile.ZipFile(path) as z:
        afields, agencies = regional.read_table(z, 'agency.txt')
        rfields, routes = regional.read_table(z, 'routes.txt')
        by_route = collections.defaultdict(list)
        own = {}
        for key, spec in specs.items():
            pattern = re.compile(spec['pattern'])
            mine = [a for a in agencies if pattern.search(regional.norm(a.get('agency_name')))
                    or pattern.search(regional.norm(a.get('agency_id')))]
            ids = {a.get('agency_id') or '' for a in mine}
            rows = [r for r in routes if ((r.get('agency_id') or '') in ids or (len(agencies) == 1 and not r.get('agency_id')))
                    and (not spec.get('route_ids') or r['route_id'] in spec['route_ids'])]
            own[key] = (mine, rows)
            for r in rows:
                by_route[r['route_id']].append(key)
        tfields, trips = regional.read_table_filtered(z, 'trips.txt', lambda t: t['route_id'] in by_route)
        by_trip = {t['trip_id']: by_route[t['route_id']] for t in trips}
        own_trips, services = collections.defaultdict(list), collections.defaultdict(set)
        for t in trips:
            for key in by_route[t['route_id']]:
                own_trips[key].append(t)
                services[key].add(t['service_id'])
        # stop_times : lu une seule fois, écrit au fil de l'eau (jamais matérialisé en mémoire)
        stop_ids, handles, writers = collections.defaultdict(set), {}, {}
        with z.open('stop_times.txt') as raw:
            reader = csv.reader(io.TextIOWrapper(raw, encoding='utf-8-sig', newline=''))
            header = next(reader)
            trip_at, stop_at = header.index('trip_id'), header.index('stop_id')
            for key in own:
                handles[key] = open(os.path.join(folder, key + '.times'), 'w', encoding='utf-8', newline='')
                writers[key] = csv.writer(handles[key], lineterminator='\n')
                writers[key].writerow(header)
            for row in reader:
                for key in by_trip.get(row[trip_at] if row else None, ()):
                    writers[key].writerow(row)
                    stop_ids[key].add(row[stop_at])
        for handle in handles.values():
            handle.close()
        sfields, stops = regional.read_table(z, 'stops.txt')
        calendars = {name: regional.read_table(z, name) for name in ('calendar.txt', 'calendar_dates.txt')}
        extras = {name: regional.read_table(z, name) for name in ('feed_info.txt', 'fare_attributes.txt', 'fare_rules.txt')}
    result = {}
    for key, (mine, rows) in own.items():
        parents = {s.get('parent_station') for s in stops if s['stop_id'] in stop_ids[key] and s.get('parent_station')}
        result[key] = os.path.join(folder, key + '.zip')
        with zipfile.ZipFile(result[key], 'w', zipfile.ZIP_DEFLATED) as out:
            regional.write_table(out, 'agency.txt', afields, mine)
            regional.write_table(out, 'routes.txt', rfields, rows)
            regional.write_table(out, 'trips.txt', tfields, own_trips[key])
            out.write(os.path.join(folder, key + '.times'), 'stop_times.txt')
            regional.write_table(out, 'stops.txt', sfields,
                                 [s for s in stops if s['stop_id'] in stop_ids[key] or s['stop_id'] in parents])
            for name, (fields, table) in calendars.items():
                if fields:
                    regional.write_table(out, name, fields, [r for r in table if r['service_id'] in services[key]])
            for name, (fields, table) in extras.items():
                if fields:
                    regional.write_table(out, name, fields, table)
        os.remove(os.path.join(folder, key + '.times'))
    return result


def main(only=None):
    manifest_path = os.path.join(DATA, 'manifest.json')
    with open(manifest_path, encoding='utf-8') as f:
        manifest = json.load(f)
    networks = manifest['networks']
    skip = managed_ids(networks)
    now = datetime.datetime.now(datetime.timezone.utc)
    groups, status = collections.defaultdict(list), {}
    for key, entry in networks.items():
        if key in skip or (only and key not in only):
            continue
        origin = str(entry.get('origin') or '')
        if not origin.startswith('http') or re.search(r'\.(pdf|html?|png|jpe?g)(\?|#|$)', origin, re.I):
            status[key] = ('manuel', 'source non GTFS (fiche horaire) : %s' % origin)
            continue
        groups[origin].append(key)
    for origin, keys in groups.items():
        path = None
        try:
            regional.log('source %s (%d réseaux)' % (origin.split('?')[0], len(keys)))
            path = regional.download(origin, 400 * 1024 * 1024)
            with open(path, 'rb') as f:
                source_digest = hashlib.sha256(f.read()).hexdigest()
            if not zipfile.is_zipfile(path):
                for key in keys:
                    status[key] = ('manuel', 'la source ne renvoie pas une archive GTFS')
                continue
            todo = {}
            for key in keys:
                entry = networks[key]
                checked = entry.get('refreshedAt')
                if (entry.get('source_sha256') == source_digest and checked
                        and (now - datetime.datetime.fromisoformat(checked)).days < MAX_AGE_DAYS):
                    status[key] = ('inchangé', 'source identique')
                    continue
                try:
                    with open(os.path.join(DATA, entry['file']), 'rb') as f:
                        old = f.read()
                    spec, before = selection(key, entry, old)
                    with zipfile.ZipFile(io.BytesIO(old)) as z:
                        spec['copy'] = bool(EXTRA_TABLES & set(z.namelist()))
                        spec['carry'] = [n for n in CARRIED_TABLES if n in z.namelist()]
                    todo[key] = (old, spec, before)
                except Exception as exc:
                    status[key] = ('conservé', str(exc)[:200])
            if not todo:
                continue
            folder = tempfile.TemporaryDirectory()
            reducible = {k: t[1] for k, t in todo.items() if not t[1]['copy']}
            parts = split(path, reducible, folder.name) if len(reducible) > 3 else {}
            with zipfile.ZipFile(path) as original:
                for key, (old, spec, before) in todo.items():
                    entry = networks[key]
                    try:
                        with zipfile.ZipFile(parts.get(key, path)) as source:
                            data, info = rebuild(source, spec, before, entry.get('bounds'), original)
                        data = vers_heure_paris(data)
                        entry['source_sha256'], entry['refreshedAt'] = source_digest, now.isoformat()
                        if content_digest(data) == content_digest(old):
                            status[key] = ('inchangé', 'mêmes horaires')
                            continue
                        with open(os.path.join(DATA, entry['file']), 'wb') as f:
                            f.write(data)
                        entry.update(info, bytes=len(data), sha256=hashlib.sha256(data).hexdigest())
                        status[key] = ('actualisé', '%d lignes, %d courses' % (info['routes'], info['trips']))
                    except Exception as exc:
                        status[key] = ('conservé', str(exc)[:200])
            folder.cleanup()
        except (Exception, SystemExit) as exc:
            gc.collect()
            for key in keys:
                status.setdefault(key, ('conservé', 'source injoignable ou illisible : %s' % str(exc)[:150]))
        finally:
            if path and os.path.exists(path):
                os.remove(path)
            gc.collect()
    with open(manifest_path, 'w', encoding='utf-8') as f:
        json.dump(manifest, f, ensure_ascii=False, indent=1)
    write_report(status, now)
    return status


def write_report(status, now):
    counts = collections.Counter(s for s, _ in status.values())
    lines = ['# Rafraîchissement des réseaux importés', '', 'Exécution du %s (UTC).' % now.strftime('%d/%m/%Y %H:%M'), '',
             ' · '.join('%s : %d' % (k, counts[k]) for k in ('actualisé', 'inchangé', 'conservé', 'manuel')), '']
    for label, title in (('conservé', 'Ancien fichier conservé'), ('manuel', 'À suivre à la main'), ('actualisé', 'Actualisés')):
        rows = sorted((k, d) for k, (s, d) in status.items() if s == label)
        if rows:
            lines += ['## ' + title, ''] + ['- `%s` : %s' % (k, re.sub(r'(?i)(api_?key|key|token)=[^&\s]+', r'\1=…', d)) for k, d in rows] + ['']
    os.makedirs(os.path.dirname(REPORT), exist_ok=True)
    with open(REPORT, 'w', encoding='utf-8') as f:
        f.write('\n'.join(lines))
    print(dict(counts))


if __name__ == '__main__':
    main(set(sys.argv[1:]) or None)
