#!/usr/bin/env python3
"""Liste les lignes entièrement à la demande des GTFS publiés (au moins 95 % des passages sur réservation),
pour que l'application les signale en rouge quel que soit le moteur qui les propose.
Sortie : data/gtfs/tad-lignes.json, clés « réseau|ligne »."""
import collections, csv, io, json, os, sys, zipfile


def lignes(chemin):
    with zipfile.ZipFile(chemin) as z:
        noms = set(z.namelist())
        if not {'routes.txt', 'trips.txt', 'stop_times.txt'} <= noms:
            return []
        lire = lambda n: csv.DictReader(io.TextIOWrapper(z.open(n), 'utf-8-sig'))
        courses = {t['trip_id']: t['route_id'] for t in lire('trips.txt')}
        total, demande = collections.Counter(), collections.Counter()
        for s in lire('stop_times.txt'):
            route = courses.get(s['trip_id'])
            total[route] += 1
            if s.get('pickup_type') in ('2', '3') or s.get('drop_off_type') in ('2', '3'):
                demande[route] += 1
        parts = collections.defaultdict(list)
        for r in lire('routes.txt'):
            if total[r['route_id']]:
                nom = r.get('route_short_name') or r.get('route_long_name')
                parts[nom].append(demande[r['route_id']] / total[r['route_id']])
    return sorted(n for n, v in parts.items() if n and min(v) >= 0.95)


def main(dossier='data/gtfs'):
    with open(os.path.join(dossier, 'manifest.json'), encoding='utf-8') as f:
        reseaux = json.load(f)['networks'].values()
    cles = set()
    for r in reseaux:
        chemin = os.path.join(dossier, os.path.basename(r.get('file') or ''))
        if os.path.isfile(chemin):
            cles.update(r['network'] + '|' + ligne for ligne in lignes(chemin))
    with open(os.path.join(dossier, 'tad-lignes.json'), 'w', encoding='utf-8') as f:
        json.dump(sorted(cles), f, ensure_ascii=False, separators=(',', ':'))
    print(len(cles), 'lignes entièrement à la demande')


if __name__ == '__main__':
    main(*sys.argv[1:])
