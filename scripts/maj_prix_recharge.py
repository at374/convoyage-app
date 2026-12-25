#!/usr/bin/env python3
"""Fourchette du kWh sur borne publique, sans abonnement (baromètre meilleurecharge.fr, données ouvertes).

Bas = médiane des bornes normales (AC). Haut = tarif le plus élevé des grands réseaux listés.
Le fichier n'est réécrit que si la fourchette change ; toute page illisible laisse la dernière valeur valide.
"""
import datetime
import html
import json
import re
import sys
import urllib.request

SOURCE = 'https://www.meilleurecharge.fr/barometre-prix'
SORTIE = 'data/prix-recharge.json'
MOIS = ('janvier février mars avril mai juin juillet août septembre octobre novembre décembre').split()


def nombre(texte):
    return float(texte.replace(',', '.'))


def extraire(page):
    texte = re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', ' ', page)).replace('\xa0', ' '))
    bas = re.search(r'(\d,\d{2}) €/kWh — Médiane en recharge normale \(AC\)', texte)
    reseaux = re.findall(r'/operateur/[^"]+"[^>]*>[^<]*</a>\s*—\s*(\d,\d{2})(?:\s*–\s*(\d,\d{2}))?\s*€/kWh',
                         html.unescape(page).replace('\xa0', ' '))
    jour = re.search(r'[Aa]u (\d{1,2})(?:er)? (%s) (20\d\d)' % '|'.join(MOIS), texte)
    if not bas or len(reseaux) < 8 or not jour:
        raise ValueError('page du baromètre illisible')
    mini = nombre(bas.group(1))
    maxi = max(nombre(b or a) for a, b in reseaux)
    if not 0.15 <= mini < maxi <= 1.5:
        raise ValueError('fourchette invraisemblable : %s – %s' % (mini, maxi))
    date = datetime.date(int(jour.group(3)), MOIS.index(jour.group(2)) + 1, int(jour.group(1)))
    return {'schemaVersion': 1, 'currency': 'EUR', 'unit': 'kWh', 'date': date.isoformat(),
            'min': mini, 'max': maxi, 'source': SOURCE}


def enregistrer(nouveau, chemin=SORTIE):
    try:
        with open(chemin, encoding='utf-8') as f:
            ancien = json.load(f)
    except (OSError, ValueError):
        ancien = {}
    if (ancien.get('min'), ancien.get('max')) == (nouveau['min'], nouveau['max']):
        return False
    with open(chemin, 'w', encoding='utf-8') as f:
        json.dump(nouveau, f, ensure_ascii=False, indent=1)
        f.write('\n')
    return True


def main():
    requete = urllib.request.Request(SOURCE, headers={'User-Agent': 'ConvoyageUltra/1.0'})
    with urllib.request.urlopen(requete, timeout=60) as r:
        nouveau = extraire(r.read().decode('utf-8'))
    print(nouveau, 'mis à jour' if enregistrer(nouveau) else 'inchangé')


if __name__ == '__main__':
    sys.exit(main())
