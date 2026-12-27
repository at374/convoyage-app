#!/usr/bin/env python3
"""Cases de 0,05 degré où chaque réseau de data/gtfs a au moins un arrêt.
L'application ne lit un réseau que s'il a un arrêt près du départ ET près de l'arrivée.
La taille du fichier sert de témoin : si le réseau a changé depuis, on ne filtre pas."""
import csv, io, json, math, os, zipfile
racine = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data', 'gtfs')
grille = {}
for nom in sorted(os.listdir(racine)):
    if not nom.endswith('.zip'):
        continue
    chemin = os.path.join(racine, nom)
    try:
        with zipfile.ZipFile(chemin) as z:
            stops = [n for n in z.namelist() if n.rsplit('/', 1)[-1] == 'stops.txt']
            if len(stops) != 1 or any(n.endswith('.geojson') for n in z.namelist()):
                continue
            cases = set()
            with z.open(stops[0]) as f:
                for l in csv.DictReader(io.TextIOWrapper(f, 'utf-8-sig', 'replace'), skipinitialspace=True):
                    try:
                        lat, lon = float(l['stop_lat']), float(l['stop_lon'])
                    except (KeyError, TypeError, ValueError):
                        continue
                    if lat or lon:
                        cases.add((math.floor(lat * 20), math.floor(lon * 20)))
    except Exception:
        continue
    if cases:
        grille[nom] = [os.path.getsize(chemin), ' '.join('%d,%d' % c for c in sorted(cases))]
with open(os.path.join(racine, '..', 'grille-arrets.json'), 'w') as f:
    json.dump(grille, f, separators=(',', ':'))
print(len(grille), 'réseaux')
