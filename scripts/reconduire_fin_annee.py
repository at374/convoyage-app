#!/usr/bin/env python3
"""Horaires arrêtés au 31 décembre et nouvelle année pas encore publiée : on reprend ceux de l'année écoulée,
marqués « (horaires AAAA) » dans l'application (Laurent, 01/01/2027). Le rafraîchissement quotidien remplace
le fichier dès que le producteur publie la suite. Les flux arrêtés à une autre date (saisons) ne sont pas touchés."""
import datetime, hashlib, io, json, pathlib, sys, zipfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import build_regional_gtfs as regional

JOURS = 90


def dernier_jour(data):
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        _, semaines = regional.read_table(z, 'calendar.txt')
        _, exceptions = regional.read_table(z, 'calendar_dates.txt')
    jours = ('monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday')
    fins = [r['end_date'] for r in semaines if '1' in [r[j] for j in jours]]
    fins += [r['date'] for r in exceptions if r['exception_type'] == '1']
    return max(fins, default='')


def semaine_ordinaire(annee):
    """Lundi de fin novembre : période scolaire sans jour férié."""
    jour = datetime.date(annee, 11, 30)
    return (jour - datetime.timedelta(days=jour.weekday())).strftime('%Y%m%d')


def main(dossier='data/gtfs', aujourd_hui=None):
    aujourd_hui = aujourd_hui or datetime.date.today()
    annee = aujourd_hui.year - 1
    faits = []
    for chemin in sorted(pathlib.Path(dossier).glob('*.zip')):
        try:
            data = chemin.read_bytes()
            if dernier_jour(data) != '%d1231' % annee:
                continue
            neuf = regional.reconduire(data, JOURS, aujourd_hui, semaine_ordinaire(annee))
        except Exception as exc:  # un flux illisible ne bloque pas les autres
            print('ignoré %s : %s' % (chemin.name, str(exc)[:120]))
            continue
        if neuf != data:
            if len(neuf) > 95 * 1024 * 1024:
                print('ignoré %s : fichier trop gros après reprise' % chemin.name)
                continue
            chemin.write_bytes(neuf)
            faits.append(chemin.name)
    manifeste = pathlib.Path(dossier) / 'manifest.json'
    if faits and manifeste.exists():
        contenu = json.loads(manifeste.read_text(encoding='utf-8'))
        for entree in contenu['networks'].values():
            for partie in [entree] + [p for p in entree.get('files') or [] if isinstance(p, dict)]:
                if partie.get('file') in faits:
                    octets = (manifeste.parent / partie['file']).read_bytes()
                    partie['sha256'] = hashlib.sha256(octets).hexdigest()
                    partie['bytes'] = len(octets)
        manifeste.write_text(json.dumps(contenu, ensure_ascii=False, indent=1), encoding='utf-8')
    print('reconduits : %d' % len(faits))
    return faits


if __name__ == '__main__':
    main()
