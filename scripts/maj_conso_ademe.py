#!/usr/bin/env python3
"""Copie des consommations publiées par l'ADEME (Car Labelling) dans data/conso-ademe.json."""
import json
import urllib.parse
import urllib.request

BASE = 'https://data.ademe.fr/data-fair/api/v1/datasets/ademe-car-labelling/lines'
CHAMPS = ['Marque', 'Modèle', 'Energie', 'Puissance_maximale'] + [
    f'Conso_{p}_{b}' for p in ('vitesse_mixte', 'basse_vitesse', 'moyenne_vitesse', 'haute_vitesse', 'T-haute_vitesse')
    for b in ('Min', 'Max')] + ['Conso_elec_Min', 'Conso_elec_Max']


def lire():
    url = BASE + '?size=10000&select=' + urllib.parse.quote(','.join(CHAMPS))
    lignes = []
    while url:
        with urllib.request.urlopen(url, timeout=120) as r:
            page = json.load(r)
        lignes += page.get('results', [])
        url = page.get('next')
    return lignes


def main():
    lignes = lire()
    if len(lignes) < 500:
        raise SystemExit(f'réponse incomplète : {len(lignes)} lignes')
    uniques = sorted({json.dumps([l.get(c) for c in CHAMPS], ensure_ascii=False) for l in lignes})
    with open('data/conso-ademe.json', 'w', encoding='utf-8') as f:
        f.write('{"source":"ADEME Car Labelling","champs":' + json.dumps(CHAMPS, ensure_ascii=False) +
                ',"lignes":[\n' + ',\n'.join(uniques) + '\n]}\n')
    print(len(lignes), 'lignes lues,', len(uniques), 'gardées')


if __name__ == '__main__':
    main()
