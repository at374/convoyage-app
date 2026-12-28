#!/usr/bin/env python3
"""Fichiers VCA (Royaume-Uni), téléchargés à la main → data/conso-vca.json.
Usage : python3 scripts/maj_conso_vca.py fichier.csv [autres.csv…]
Le site de la VCA refuse les programmes : pas de téléchargement automatique."""
import collections
import csv
import json
import re
import sys

MARQUES = {'MERCEDES-BENZ': 'MERCEDES', 'CHRYSLER JEEP': 'JEEP', 'VOLKSWAGEN C.V.': 'VOLKSWAGEN', 'MG MOTORS UK': 'MG', 'VAUXHALL': 'OPEL',
           'SMART UK AUTOMOTIVE LTD': 'SMART'}
CARBURANTS = {'PETROL HYBRID': 'EE', 'PETROL': 'ES', 'PETROL / LPG': 'ES', 'DIESEL': 'GO', 'ELECTRICITY': 'EL'}


def nombre(v, mini, maxi):
    try:
        x = float(str(v).replace(',', '.'))
    except ValueError:
        return None
    return x if mini <= x <= maxi else None


def code(l):
    carburant, chaine = l['Fuel Type'].strip().upper(), l.get('Powertrain', '').upper()
    if 'RANGE EXTENDED' in chaine:
        return None
    if 'PLUG-IN' in chaine or carburant.startswith('ELECTRICITY /'):
        # Hybride rechargeable : seule la consommation batterie vide est retenue (colonne « Combined »), et
        # seulement si la colonne pondérée (batterie pleine) prouve qu'il s'agit bien d'une autre valeur.
        vide = nombre(l.get('WLTP Metric Combined'), 4, 30)
        pondere = nombre(l.get('WLTP Metric Combined (Weighted)'), 0.1, 30)
        return 'HR' if vide and pondere and vide >= pondere * 1.5 else None
    if carburant in ('PETROL ELECTRIC', 'DIESEL ELECTRIC'):
        hybride = '(HEV)' in chaine and 'MILD' not in chaine
        essence = carburant.startswith('PETROL')
        return ('EE' if essence else 'GH') if hybride else ('ES' if essence else 'GO')
    return CARBURANTS.get(carburant)


def annee_fichier(f):
    a = re.findall(r'20[12]\d', f.split('/')[-1])
    return int(a[-1]) if a else 2026


def nom_modele(t):
    t = t.upper().split(',')[0]
    t = re.sub(r'\(.*?\)|\bMY ?(20)?\d\d(\.\d)?\b|MODEL YEAR.*$|\bSERIES \d+|\bNEW\b|\bEURO ?\d\b', ' ', t)
    t = re.sub(r'\s+20\d\d$', '', re.sub(r'\s+', ' ', t).strip(' -'))
    return t.strip(' -')


def puissance(l):
    kw = nombre(l.get('Engine Power (Kw)'), 1, 900)
    ch = re.search(r'(\d{2,3}) ?(BHP|PS|HP)\b', (l.get('Description') or '').upper())
    return round(kw or (int(ch[1]) * 0.7355 if ch else 0))


def main(fichiers):
    cumul = {}
    electriques = {}

    def garder(base, cle, an, v):
        # La génération la plus récente d'un modèle remplace les anciennes.
        if cle not in base or base[cle][0] < an:
            base[cle] = (an, [])
        if base[cle][0] == an:
            base[cle][1].append(v)

    for f in fichiers:
        an = annee_fichier(f)
        with open(f, encoding='latin-1', newline='') as h:
            for l in csv.DictReader(h):
                marque = l['Manufacturer'].strip().upper()
                marque = MARQUES.get(marque, marque)
                modele = nom_modele(l['Model'])
                modele = re.sub(r'\b\d\d(\.\d)?MY\b.*$|\b20\d\dMY\b', ' ', modele)
                modele = re.sub(r'^(ALL |%s )+' % re.escape(marque), '', re.sub(r'\s+', ' ', modele).strip(' -')).strip()
                if marque == 'MG':
                    modele = re.sub(r'^MG ?', '', modele)
                    modele = re.sub(r'^3\b.*', 'MG3', modele)
                e = code(l)
                if not marque or not modele or not e:
                    continue
                if e == 'EL':
                    wh = nombre(l.get('wh/km') or l.get('Wh/km'), 80, 400)
                    if wh:
                        garder(electriques, (marque, modele), an, wh / 10)
                    continue
                v = [nombre(l.get('WLTP Metric ' + c), 2.5, 30)
                     for c in ('Combined', 'Low', 'Medium', 'High', 'Extra High')]
                if not v[0]:  # fichiers 2016-2018 : ancien cycle, mixte seul
                    v = [nombre(l.get('Metric Combined'), 2.5, 30), None, None, None, None]
                if v[0]:
                    garder(cumul, (marque, modele, e), an, (puissance(l), v))

    def moy(vs, i):
        x = [a[i] for a in vs if a[i]]
        return round(sum(x) / len(x), 2) if x else None

    lignes = []
    for (marque, modele, e), (an, versions) in sorted(cumul.items()):
        par_kw = collections.defaultdict(list)
        for kw, v in versions:
            par_kw[kw].append(v)
        lignes += [[marque, modele, e, kw, an] + [moy(v, i) for i in range(5)] for kw, v in sorted(par_kw.items())]
    elec = collections.defaultdict(dict)
    for (marque, modele), (an, v) in sorted(electriques.items()):
        elec[marque][modele] = round(sum(v) / len(v), 1)
    if len(lignes) < 300:
        raise SystemExit(f'résultat incomplet : {len(lignes)}')
    champs = ['Marque', 'Modèle', 'Energie', 'kw', 'annee', 'mixte', 'basse', 'moyenne', 'haute', 'tres_haute']
    with open('data/conso-vca.json', 'w', encoding='utf-8') as h:
        h.write('{"source":"Vehicle Certification Agency (Royaume-Uni), WLTP (NEDC avant 2019)","champs":' +
                json.dumps(champs, ensure_ascii=False) + ',"electriques":' + json.dumps(elec) +
                ',"lignes":[\n' + ',\n'.join(json.dumps(l, ensure_ascii=False) for l in lignes) + '\n]}\n')
    print(len(lignes), 'versions thermiques,', sum(map(len, elec.values())), 'modèles électriques')


if __name__ == '__main__':
    main(sys.argv[1:])
