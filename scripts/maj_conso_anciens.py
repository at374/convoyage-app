#!/usr/bin/env python3
"""Consommations des véhicules vendus de 2008 à 2015 (ADEME, data.gouv.fr) → data/conso-anciens.json."""
import csv
import io
import json
import re
import sys
import unicodedata
import urllib.request
import zipfile

JEU = 'https://www.data.gouv.fr/api/1/datasets/emissions-de-co2-et-de-polluants-des-vehicules-commercialises-en-france/'


def ouvrir(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'convoyage-app'})
    with urllib.request.urlopen(req, timeout=300) as r:
        return r.read()


def cle(t):
    t = unicodedata.normalize('NFD', str(t)).encode('ascii', 'ignore').decode().lower()
    return re.sub(r'[^a-z0-9]+', '_', t).strip('_')


def colonne(noms, *motifs):
    for m in motifs:
        for n in noms:
            if re.fullmatch(m, n):
                return n
    return None


def tableaux(contenu):
    if contenu[:2] == b'PK':
        with zipfile.ZipFile(io.BytesIO(contenu)) as z:
            noms = z.namelist()
            if any(n.startswith('xl/') for n in noms):
                print('classeur xlsx ignoré', flush=True)
                return
            for n in noms:
                if n.lower().endswith(('.csv', '.txt')):
                    yield n, z.read(n)
                else:
                    print('fichier ignoré :', n, flush=True)
    else:
        yield 'fichier', contenu


def nombre(v):
    try:
        x = float(str(v).replace(',', '.').strip())
        return x if x > 0 else None
    except ValueError:
        return None


def main():
    jeu = json.loads(ouvrir(JEU))
    cumul = {}
    for res in jeu['resources']:
        an = re.search(r'\[?(20\d\d)\]?', res.get('title', ''))
        if not an or int(an[1]) < 2008:
            continue
        an = int(an[1])
        try:
            contenu = ouvrir(res['url'])
            for nom, brut in tableaux(contenu):
                texte = brut.decode('utf-8-sig' if brut[:3] == b'\xef\xbb\xbf' else 'latin-1')
                sep = max(';\t,|', key=texte.split('\n', 1)[0].count)
                lecteur = csv.reader(io.StringIO(texte), delimiter=sep)
                tete = [cle(x) for x in next(lecteur)]
                print(an, nom, 'colonnes :', tete, flush=True)
                mk = colonne(tete, r'lib_mrq(_utac)?', r'mrq_utac', r'marque')
                mod = colonne(tete, r'lib_mod_doss', r'mod_utac', r'modele_dossier', r'dscom', r'modele_utac', r'modele')
                en = colonne(tete, r'energ', r'typ_crb', r'typ_cbr', r'cod_cbr', r'carburant', r'energie')
                kw = colonne(tete, r'puiss_max', r'puissance_maximale.*')
                cols = {'mix': colonne(tete, r'conso_mixte', r'conso_mix', r'consommation_mixte.*'),
                        'urb': colonne(tete, r'conso_urb', r'consommation_urbaine.*'),
                        'ext': colonne(tete, r'conso_exurb', r'conso_ex', r'consommation_extra_urbaine.*')}
                if not (mk and mod and en and cols['mix']):
                    print(an, 'colonnes non reconnues', file=sys.stderr, flush=True)
                    continue
                idx = {n: i for i, n in enumerate(tete)}
                for l in lecteur:
                    if len(l) < len(tete) - 2:
                        continue
                    val = lambda c: l[idx[c]] if c and idx[c] < len(l) else ''
                    k = tuple(re.sub(r'\s+', ' ', val(c)).strip().upper() for c in (mk, mod, en))
                    mixte = nombre(val(cols['mix']))
                    if not all(k) or not mixte or mixte > 30:
                        continue
                    acc = cumul.setdefault(k + (round(nombre(val(kw)) or 0),), {'an': an, 'v': []})
                    if an > acc['an']:
                        acc['an'], acc['v'] = an, []
                    if an == acc['an']:
                        acc['v'].append((mixte, nombre(val(cols['urb'])), nombre(val(cols['ext']))))
        except Exception as e:
            print(an, 'échec :', str(e)[:200], file=sys.stderr, flush=True)
    if len(cumul) < 1000:
        raise SystemExit(f'résultat incomplet : {len(cumul)}')

    def moy(v, i):
        x = [a[i] for a in v if a[i]]
        return round(sum(x) / len(x), 2) if x else None

    champs = ['Marque', 'Modèle', 'Energie', 'kw', 'annee', 'mixte', 'urbain', 'route']
    lignes = [list(k) + [a['an'], moy(a['v'], 0), moy(a['v'], 1), moy(a['v'], 2)] for k, a in sorted(cumul.items())]
    with open('data/conso-anciens.json', 'w', encoding='utf-8') as f:
        f.write('{"source":"ADEME / UTAC, véhicules commercialisés en France","champs":' +
                json.dumps(champs, ensure_ascii=False) + ',"lignes":[\n' +
                ',\n'.join(json.dumps(l, ensure_ascii=False) for l in lignes) + '\n]}\n')
    print(len(lignes), 'modèles, énergies et puissances')


if __name__ == '__main__':
    main()
