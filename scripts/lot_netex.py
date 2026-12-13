"""Inventaire NeTEx hors ligne. Les comptes décrivent des balises, pas des trajets validés."""
from pathlib import Path
from collections import Counter, defaultdict
from xml.parsers import expat
import hashlib, json, zipfile

def inspect_xml(stream):
    counts = Counter()
    parser = expat.ParserCreate(namespace_separator='|')
    def start(name, attrs):
        tag = name.split('|')[-1]
        if tag in ('PublicationDelivery','Line','ServiceJourney','TimetabledPassingTime',
                   'DepartureTime','ArrivalTime','ScheduledStopPoint','StopPlace','FareFrame'):
            counts[tag] += 1
    def reject(*args):
        raise ValueError('DOCTYPE')
    parser.StartElementHandler = start
    parser.StartDoctypeDeclHandler = reject
    parser.ParseFile(stream)
    if not counts['PublicationDelivery']:
        raise ValueError('PublicationDelivery absent')
    return counts

def inspect_file(path):
    if path.suffix == '.xml':
        with path.open('rb') as f:
            return inspect_xml(f), 0
    counts, bad = Counter(), 0
    with zipfile.ZipFile(path) as archive:
        files = [x for x in archive.infolist() if x.filename.lower().endswith('.xml')]
        if not files or sum(x.file_size for x in files) > 1024**3:
            raise ValueError('volume ou XML absent')
        for entry in files:
            try:
                with archive.open(entry) as f:
                    counts.update(inspect_xml(f))
            except (ValueError, expat.ExpatError, zipfile.BadZipFile):
                bad += 1
    return counts, bad

def main():
    root = Path('audit/essai')
    catalog = json.loads((root/'sources.json').read_text())
    sources = catalog['sources']
    rings = {r['url']:r['couronne'] for r in json.loads(Path('data/gtfs/inventaire-escargot.json').read_text())['sources']}
    related = defaultdict(list)
    for r in sources:
        if r['format'] in ('gtfs','gtfsrt','siri','sirilite') and r['url']:
            related[r['jeu']].append([r['format'],r['url']])
    seen, rows = {}, []
    for r in sorted(sources,key=lambda x:rings.get(x['url'],99)):
        if r['format'] != 'netex':
            continue
        row = dict(id=r['id'],nom=r['nom'],url=r['url'],couronne=rings.get(r['url']),etat=r['etat'],liens=related[r['jeu']])
        rows.append(row)
        if r['etat'] != 'NeTEx récupéré':
            continue
        try:
            path = next((root/'netex').glob(str(int(r['id']))+'.*'))
            sha = hashlib.sha256(path.read_bytes()).hexdigest()
            if sha != r['sha256']:
                raise ValueError('empreinte incorrecte')
            if sha in seen:
                row.update(etat='Doublon',reference=seen[sha])
                continue
            counts, bad = inspect_file(path)
            seen[sha] = r['id']
            row.update(compteurs=counts,xml_rejetes=bad)
            if counts['TimetabledPassingTime'] and (counts['DepartureTime'] or counts['ArrivalTime']):
                row['etat'] = 'Passages à vérifier'
            elif counts['PublicationDelivery']:
                row['etat'] = 'Autres données NeTEx'
            else:
                row['etat'] = 'XML à reprendre'
        except Exception as exc:
            row['etat'] = 'À reprendre — '+type(exc).__name__
    (root/'netex.json').write_text(json.dumps(rows,ensure_ascii=False))
    print(Counter(r['etat'] for r in rows))
    if not seen:
        raise ValueError('Aucune archive analysée')

if __name__ == '__main__':
    main()
