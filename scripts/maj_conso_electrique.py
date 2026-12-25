#!/usr/bin/env python3
"""Petite base « marque → modèle → kWh/100 km » des véhicules électriques.

Source : Open EV Data (https://github.com/KilowattApp/open-ev-data), licence MIT avec attribution.
Valeurs indicatives (non officielles), utilisées seulement si l'ADEME ne publie pas le modèle.
"""
import json
import re
import unicodedata
import urllib.request

SOURCE = 'https://raw.githubusercontent.com/KilowattApp/open-ev-data/master/data/ev-data.json'
SORTIE = 'data/conso-electrique.json'
# Noms de « modèles » mal découpés dans la source : écartés plutôt que devinés.
ILLISIBLE = re.compile(r'^(\d+\.|U|R|EV|ELECTRIC|FLAGSHIP|LONG|STANDARD)($|\s)')
MARQUES = {'OPEL / VAUXHALL': 'OPEL', 'MERCEDES-BENZ': 'MERCEDES'}


def normaliser(texte):
    texte = unicodedata.normalize('NFD', str(texte)).encode('ascii', 'ignore').decode()
    return re.sub(r'\s+', ' ', texte.upper()).strip()


def construire(donnees):
    valeurs = {}
    for v in donnees['data']:
        if v.get('vehicle_type') not in ('car', 'van'):
            continue
        conso = (v.get('energy_consumption') or {}).get('average_consumption')
        marque = normaliser(v.get('brand', ''))
        marque = MARQUES.get(marque, marque)
        modele = normaliser(v.get('model', ''))
        modele = re.sub(r'( \d+([.,]\d+)? ?KWH.*| EV| ELECTRIC.*)$', '', modele)
        if marque == 'TESLA':
            court = re.match(r'(?:MODEL )?([3SXY])\b', modele)
            modele = 'MODEL ' + court.group(1) if court else modele
        if not marque or not modele or ILLISIBLE.match(modele) or re.match(r'^\d+ ?KWH', modele) or not isinstance(conso, (int, float)) or not 8 <= conso <= 45:
            continue
        valeurs.setdefault(marque, {}).setdefault(modele, []).append(conso)
    return {m: {n: round(sum(x) / len(x), 1) for n, x in sorted(d.items())} for m, d in sorted(valeurs.items())}


def main():
    with urllib.request.urlopen(SOURCE, timeout=60) as r:
        marques = construire(json.load(r))
    if len(marques) < 30:
        raise SystemExit('source incomplète : dernière base conservée')
    with open(SORTIE, 'w', encoding='utf-8') as f:
        json.dump({'schemaVersion': 1, 'source': 'Open EV Data', 'url': 'https://github.com/KilowattApp/open-ev-data',
                   'unit': 'kWh/100km', 'marques': marques}, f, ensure_ascii=False, separators=(',', ':'))
        f.write('\n')
    print(len(marques), 'marques,', sum(map(len, marques.values())), 'modèles')


if __name__ == '__main__':
    main()
