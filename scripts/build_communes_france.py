"""Construit data/communes-france.json : le centre GPS officiel de chaque commune de France, en une seule fois,
pour que l'app résolve n'importe quelle ville INSTANTANÉMENT (et hors ligne, une fois le fichier en cache),
au lieu de dépendre d'un géocodage réseau ville par ville (lent à l'échelle de centaines de villes distinctes).

Source : geo.api.gouv.fr (API officielle de l'État, sur les mêmes données que le Code Officiel Géographique de
l'INSEE) — champ `centre`, qui donne le centre (centroïde) du territoire communal.

29/11/2026 (Laurent : « oui on intègre les 35000 entrées », après avoir vu qu'aucune de ses ~400 villes de
missions actuelles n'était couverte par la petite liste statique V de geo.js).

Exécuté en CI (jamais localement : ce dépôt n'a pas d'accès réseau externe en dehors de GitHub Actions).
"""
import argparse, json, urllib.request
from pathlib import Path

SOURCE = 'https://geo.api.gouv.fr/communes?fields=nom,code,departement,centre&format=json'
# Les arrondissements municipaux (Paris/Lyon/Marseille) ont des codes commençant par 751/693/132 et sont déjà
# couverts individuellement par geo.api.gouv.fr (ils remplacent avantageusement la commune globale pour ces
# 3 villes) ; on les garde tels quels, sans traitement particulier.


def construire(brut):
    lignes = []
    vus = set()
    for c in brut:
        centre = c.get('centre')
        dep = c.get('departement') or {}
        nom, code_dep = c.get('nom'), dep.get('code')
        if not (centre and nom and code_dep and centre.get('coordinates')):
            continue
        lng, lat = centre['coordinates']
        if not (isinstance(lat, (int, float)) and isinstance(lng, (int, float))):
            continue
        if not (-90 <= lat <= 90 and -180 <= lng <= 180):
            continue
        code = c.get('code')
        cle = (code, nom, code_dep)
        if cle in vus:
            continue
        vus.add(cle)
        lignes.append([code, nom, code_dep, round(lat, 5), round(lng, 5)])
    lignes.sort(key=lambda x: x[0])
    return lignes


def principal(sortie, source=None):
    source = source or SOURCE
    if source.startswith('http://') or source.startswith('https://'):
        with urllib.request.urlopen(source, timeout=60) as reponse:
            brut = json.loads(reponse.read().decode('utf-8'))
    else:
        # Chemin local : utilisé par les tests hors ligne (jamais en production, où `source` reste l'URL officielle).
        brut = json.loads(Path(source).read_text(encoding='utf-8'))
    if not isinstance(brut, list) or len(brut) < 30000:
        raise ValueError(f'Jeu de données suspect : {len(brut) if isinstance(brut, list) else type(brut)} entrées (35000+ attendues)')
    lignes = construire(brut)
    if len(lignes) < 30000:
        raise ValueError(f'Trop peu de communes avec un centre GPS exploitable : {len(lignes)}')
    sortie = Path(sortie)
    sortie.parent.mkdir(parents=True, exist_ok=True)
    # Format compact (tableaux, pas d'objets) : [code_insee, nom, departement, lat, lng]
    sortie.write_text(json.dumps(lignes, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    return len(lignes)


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default='data/communes-france.json')
    ap.add_argument('--source', help='URL ou chemin local de remplacement (tests hors ligne)')
    args = ap.parse_args()
    n = principal(args.out, args.source)
    print(f'{n} communes écrites dans {args.out}')
