#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""24/12/2026 (Laurent : zéro échec non justifié, docs/VERIFICATION-RESEAUX.md).

Certains réseaux importés une seule fois via pan-static-reimport.yml (outil de
DÉCOUVERTE, pas de rafraîchissement) viennent en réalité d'un producteur qui ne publie
qu'une fenêtre glissante de calendrier GTFS (~1 à 2 semaines devant lui), contrairement
à un GTFS « normal » valable plusieurs mois. Résultat : quelques jours après l'import,
plus aucune date valide dans la fenêtre de recherche → faux « calendrier expiré » alors
que le réseau tourne normalement. Repéré le 24/12/2026 via la vérification nationale :
navettes-deux-alpes-hiver, bretagne-lila-presquile, envibus_antibes, est-etang,
reseaux-urbains-star-t, hdf-tic-cars, bretagne-lineotim-periurbain avaient tous leur
dernière date valide entre le 18 et le 20/12/2026 (quelques jours avant le test).

Ce script ne refait PAS une découverte nationale (trop coûteux à exécuter souvent) : il
se contente de retélécharger, pour cette liste précise et déjà câblée, le fichier GTFS
à son URL d'origine (manifest.json), de le valider (mêmes contrôles que
pan-static-reimport.yml : fichiers requis présents, coordonnées valables, au moins un
service actif à une date future), et de ne remplacer le fichier local que si la
nouvelle version est valide ET a une date de validité calendrier plus récente que
l'actuelle. Jamais de donnée inventée : si le téléchargement échoue ou n'est pas
meilleur que l'existant, le fichier local est conservé tel quel et le réseau reste
documenté comme en attente côté producteur.
"""
import json, pathlib, urllib.request, zipfile, io, csv, hashlib, datetime, math, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
MANIFEST_PATH = ROOT / 'data/gtfs/manifest.json'

# (clé manifest.json, nom de fichier .zip, URL d'origine)
SOURCES = [
    ('navettes-hivernales-des-2-alpes', 'navettes-hivernales-des-2-alpes.zip', 'https://transport.data.gouv.fr/resources/83989/download'),
    ('reseau-urbain-et-scolaire-lila-presqu-ile', 'reseau-urbain-et-scolaire-lila-presqu-ile.zip', 'https://transport.data.gouv.fr/resources/83762/download'),
    ('envibus-antibes', 'envibus-antibes.zip', 'https://www.data.gouv.fr/api/1/datasets/r/344e5a88-e993-4952-a8bf-503048020116'),
    ('est-etang', 'est-etang.zip', 'https://www.data.gouv.fr/api/1/datasets/r/0d9a808a-9a9b-4fa1-b04f-339bbf2cfeb1'),
    ('reseaux-urbains-star-t', 'reseaux-urbains-star-t.zip', 'https://transport.data.gouv.fr/resources/84108/download'),
    ('hdf-tic-cars', 'hdf-tic-cars.zip', 'https://www.data.gouv.fr/api/1/datasets/r/d9ea4b4a-0717-4a7d-bd14-054afa192457'),
    ('bretagne-lineotim-periurbain', 'bretagne-lineotim-periurbain.zip', 'https://www.korrigo.bzh/ftp/OPENDATA/KORRIGOBRET.gtfs.zip'),
]


def validate(data, today):
    """Mêmes contrôles que pan-static-reimport.yml : lève ValueError si invalide,
    renvoie sinon un dict de métadonnées (dont calendar_end, la dernière date valide)."""
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        if sum(x.file_size for x in z.infolist()) > 350 * 1024 * 1024:
            raise ValueError('archive décompressée trop volumineuse')
        names = {n.rsplit('/', 1)[-1]: n for n in z.namelist()}
        required = {'agency.txt', 'routes.txt', 'trips.txt', 'stops.txt', 'stop_times.txt'}
        missing = required - names.keys()
        if missing:
            raise ValueError('fichiers GTFS manquants : ' + str(sorted(missing)))

        def rows(n):
            with z.open(names[n]) as f:
                yield from csv.DictReader(io.TextIOWrapper(f, encoding='utf-8-sig', errors='strict'))

        stops = set()
        bad = 0
        for s in rows('stops.txt'):
            stops.add(s['stop_id'])
            # 24/12/2026 : certains réseaux TAD (ex. bretagne-lineotim-periurbain) publient des « stations »
            # (location_type=1) à 0,0 en guise de simple regroupement zonal, jamais référencées directement par
            # stop_times.txt — ne pas les confondre avec un vrai arrêt de montée/descente mal géocodé.
            if s.get('location_type', '0') in ('', '0'):
                try:
                    lat, lon = float(s['stop_lat']), float(s['stop_lon'])
                    if not (math.isfinite(lat) and math.isfinite(lon) and -90 <= lat <= 90 and -180 <= lon <= 180 and (lat != 0 or lon != 0)):
                        bad += 1
                except (ValueError, TypeError, KeyError):
                    bad += 1
        if bad:
            raise ValueError(f'{bad} coordonnées de stops invalides')
        routes = {r['route_id']: r['route_type'] for r in rows('routes.txt')}
        trips = {t['trip_id']: t['service_id'] for t in rows('trips.txt') if t['route_id'] in routes}
        services = set(trips.values())
        end = []
        active = set()
        if 'calendar.txt' in names:
            for row in rows('calendar.txt'):
                if row['service_id'] in services:
                    end.append(row['end_date'])
                    if row['end_date'] >= today:
                        active.add(row['service_id'])
        if 'calendar_dates.txt' in names:
            for row in rows('calendar_dates.txt'):
                if row['service_id'] in services and row['exception_type'] == '1':
                    end.append(row['date'])
                    if row['date'] >= today:
                        active.add(row['service_id'])
        if not end:
            raise ValueError('aucun calendrier trouvé')
        if not active:
            raise ValueError('aucun service actif à une date future (calendar_end=' + max(end) + ')')
        count = 0
        dangling = 0
        for row in rows('stop_times.txt'):
            if row['trip_id'] in trips:
                count += 1
                if row.get('stop_id') and row['stop_id'] not in stops:
                    dangling += 1
        if dangling:
            raise ValueError(f'{dangling} stop_times pointent vers un arrêt inexistant')
        if not count:
            raise ValueError('aucun stop_time exploitable')
        return {
            'calendar_end': max(end), 'sha256': hashlib.sha256(data).hexdigest(), 'bytes': len(data),
            'stops': len(stops), 'routes': len(routes), 'trips': len(trips), 'stop_times': count,
        }


def main():
    today = datetime.date.today().strftime('%Y%m%d')
    manifest = json.loads(MANIFEST_PATH.read_text(encoding='utf-8'))
    changed = []
    for key, filename, url in SOURCES:
        path = ROOT / 'data/gtfs' / filename
        current = manifest['networks'].get(key, {})
        current_end = None
        if path.exists():
            try:
                with zipfile.ZipFile(path) as z:
                    names = {n.rsplit('/', 1)[-1]: n for n in z.namelist()}
                    end = []
                    for n in ('calendar.txt', 'calendar_dates.txt'):
                        if n in names:
                            with z.open(names[n]) as f:
                                for row in csv.DictReader(io.TextIOWrapper(f, encoding='utf-8-sig')):
                                    d = row.get('end_date') or row.get('date')
                                    if d and (row.get('exception_type', '1') == '1'):
                                        end.append(d)
                    current_end = max(end) if end else None
            except Exception as e:
                print(f'[{key}] fichier local illisible ({e}), tentative de remplacement')
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'ConvoyageUltra refresh-pan-short-window/1.0'})
            with urllib.request.urlopen(req, timeout=60) as response:
                data = response.read(80 * 1024 * 1024 + 1)
            if len(data) > 80 * 1024 * 1024:
                raise ValueError('archive dépasse la limite de téléchargement')
            meta = validate(data, today)
        except Exception as e:
            print(f'[{key}] échec de rafraîchissement, fichier local conservé : {e}')
            continue
        # 26/12/2026 : le fichier de Morlaix avait été remplacé par celui de toute la Bretagne (63 Mo, 1 143 lignes au
        # lieu de 10), illisible par l'application (limite 20 Mo).
        anciennes = current.get('routes') or 0
        if meta['bytes'] > 20 * 1024 * 1024 or (anciennes and meta['routes'] > 3 * anciennes):
            print(f'[{key}] fichier trop gros ou périmètre différent ({meta["bytes"]} octets, {meta["routes"]} lignes), local conservé')
            continue
        if current_end and meta['calendar_end'] <= current_end:
            print(f'[{key}] rien de plus récent côté producteur (local={current_end}, téléchargé={meta["calendar_end"]}), ignoré')
            continue
        path.write_bytes(data)
        net = manifest['networks'].setdefault(key, {})
        net.update(network=net.get('network', key), file=filename, sha256=meta['sha256'], bytes=meta['bytes'],
                   routes=meta['routes'], trips=meta['trips'], stop_times=meta['stop_times'], stops=meta['stops'],
                   origin=url)
        changed.append((key, current_end, meta['calendar_end']))
        print(f'[{key}] rafraîchi : {current_end} -> {meta["calendar_end"]}')
    if changed:
        MANIFEST_PATH.write_text(json.dumps(manifest, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    print('networks_updated=' + str(len(changed)))
    return 0


if __name__ == '__main__':
    sys.exit(main())
