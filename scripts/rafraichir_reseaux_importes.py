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

DATA = 'data/gtfs'
REPORT = 'docs/RAFRAICHISSEMENT-RESEAUX.md'
HORIZONS = [60, 45, 30, 21, 14]
# tables que la réduction par agence ne réécrit pas : un fichier publié qui en contient ne doit pas les perdre
CARRIED_TABLES = ('transfers.txt', 'booking_rules.txt', 'frequencies.txt')  # filtrées sur le réseau et reprises
EXTRA_TABLES = {'locations.geojson', 'location_groups.txt', 'pathways.txt'}  # recopie intégrale seulement
MAX_AGE_DAYS = 14  # source inchangée : réextraction quand même passé ce délai (la fenêtre de 60 jours avance)


def managed_ids(manifest):
    ids = {s['id'] for l in (regional.EXTRACT, regional.MIRROR, regional.FILTERED_MIRROR) for s in l}
    return ids | {k for k, v in manifest.items() if k.startswith('atoumod-') and v.get('agencies') and v.get('origin')}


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


def prefilter(path, specs):
    """Source partagée par beaucoup de réseaux (IDFM) : une seule réduction préalable aux agences voulues."""
    pattern = '|'.join('(?:%s)' % s['pattern'] for s in specs)
    routes = set().union(*(s['route_ids'] for s in specs)) if all(s.get('route_ids') for s in specs) else None
    with zipfile.ZipFile(path) as z:
        data, info = regional.extract(z, {'pattern': pattern, 'route_ids': routes, 'horizon_days': max(HORIZONS),
                                    'max_out': 400 * 1024 * 1024})
    if data is None:
        raise ValueError(info)
    return data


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
            reducible = [t[1] for t in todo.values() if not t[1]['copy']]
            shared = prefilter(path, reducible) if len(reducible) > 3 else None
            for key, (old, spec, before) in todo.items():
                entry = networks[key]
                try:
                    with zipfile.ZipFile(io.BytesIO(shared) if shared and not spec['copy'] else path) as source, \
                            zipfile.ZipFile(path) as original:
                        data, info = rebuild(source, spec, before, entry.get('bounds'), original)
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
