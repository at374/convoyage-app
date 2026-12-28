#!/usr/bin/env python3
"""Tous les modèles immatriculés en France (Agence européenne pour l'environnement) → data/conso-eea.json."""
import json
import re
import sys
import time
import urllib.parse
import urllib.request

API = 'https://discodata.eea.europa.eu/sql'
TABLE = '[CO2Emission].[latest].[co2cars]'


def sql(requete, page=1, taille=10000):
    url = API + '?' + urllib.parse.urlencode({'query': requete, 'p': page, 'nrOfHits': taille})
    for essai in range(4):
        try:
            with urllib.request.urlopen(url, timeout=600) as r:
                rep = json.load(r)
            if rep.get('errors'):
                raise RuntimeError(str(rep['errors'])[:300])
            return rep.get('results', [])
        except Exception as e:
            print('essai', essai + 1, ':', str(e)[:300], file=sys.stderr, flush=True)
            time.sleep(20 * (essai + 1))
    return None


def colonne(noms, motif):
    return next((n for n in noms if re.search(motif, n, re.I)), None)


def main():
    exemple = sql(f'SELECT TOP 1 * FROM {TABLE}', taille=1)
    if not exemple:
        raise SystemExit('base européenne injoignable')
    noms = list(exemple[0])
    print('colonnes :', noms, flush=True)
    c = {k: colonne(noms, m) for k, m in {
        'mk': r'^mk$', 'cn': r'^cn$', 'ft': r'^ft$', 'ms': r'^ms$', 'an': r'^year$', 'fc': r'^fc$|fuel.?consumption',
        'co2': r'ewltp', 'nedc': r'enedc', 'z': r'^z($| )', 'kw': r'^ep($| )'}.items()}
    print('retenues :', c, flush=True)
    moy = lambda k: f'AVG(CAST([{c[k]}] AS float)) AS {k}' if c[k] else f'NULL AS {k}'
    cumul = {}
    annees = []
    for an in range(2015, 2027):
        lignes, page = [], 1
        while True:
            lot = sql(f"SELECT [{c['mk']}] AS mk, [{c['cn']}] AS cn, [{c['ft']}] AS ft, COUNT(*) AS n, "
                      f"{moy('fc')}, {moy('co2')}, {moy('nedc')}, {moy('z')}, {moy('kw')} FROM {TABLE} "
                      f"WHERE [{c['an']}] = {an} AND [{c['ms']}] = 'FR' "
                      f"GROUP BY [{c['mk']}], [{c['cn']}], [{c['ft']}] HAVING COUNT(*) >= 10", page)
            if lot is None:
                lignes = []
                break
            lignes += lot
            if len(lot) < 10000:
                break
            page += 1
        if lignes:
            annees.append(an)
        print(an, ':', len(lignes), 'lignes', flush=True)
        for l in lignes:
            cle = tuple(re.sub(r'\s+', ' ', str(l[k] or '')).strip().upper() for k in ('mk', 'cn', 'ft'))
            if not all(cle):
                continue
            acc = cumul.setdefault(cle, {'n': 0, 'an': an})
            acc['n'] += l['n']
            # les années sont lues dans l'ordre : la plus récente qui publie une valeur l'emporte
            for k in ('fc', 'co2', 'nedc', 'z', 'kw'):
                if l.get(k):
                    acc[k] = round(float(l[k]), 1)
                    acc['an'] = an
    if len(cumul) < 2000:
        raise SystemExit(f'résultat incomplet : {len(cumul)} modèles')
    champs = ['Marque', 'Modèle', 'Energie', 'annee', 'n', 'fc', 'co2_wltp', 'co2_nedc', 'wh_km', 'kw']
    lignes = [list(k) + [v['an'], v['n']] + [v.get(x) for x in ('fc', 'co2', 'nedc', 'z', 'kw')]
              for k, v in sorted(cumul.items())]
    with open('data/conso-eea.json', 'w', encoding='utf-8') as f:
        f.write('{"source":"Agence européenne pour l’environnement, immatriculations en France","annees":' +
                json.dumps(annees) + ',"champs":' + json.dumps(champs, ensure_ascii=False) + ',"lignes":[\n' +
                ',\n'.join(json.dumps(l, ensure_ascii=False) for l in lignes) + '\n]}\n')
    print(len(lignes), 'modèles et énergies')


if __name__ == '__main__':
    main()
