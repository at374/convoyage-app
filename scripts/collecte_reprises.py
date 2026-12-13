"""Reprendre les GTFS absents par téléchargement sur disque et relever les API."""
import datetime, hashlib, json, shutil, urllib.request, zipfile, csv
from pathlib import Path
from urllib.parse import urlsplit
from concurrent.futures import ThreadPoolExecutor
from controle_lot_api import read, fetch, collect, out
from collections import Counter

root = Path('audit/reprises')
limit = 768 * 1024**2


def download(item):
    _, source = item
    row = {k: source[k] for k in ('couronne', 'nom', 'id', 'url', 'etat')}
    tmp = root / (str(int(row['id'])) + '.part')
    url = urlsplit(row['url'])
    if url.scheme != 'https' or url.netloc not in {
        'www.data.gouv.fr', 'transport.data.gouv.fr', 'static.data.gouv.fr',
        'proxy.transport.data.gouv.fr'
    }:
        return dict(row, bilan='URL à vérifier')
    try:
        req = urllib.request.Request(row['url'], headers={'User-Agent':'ConvoyageUltra PAN/1.0'})
        digest = hashlib.sha256()
        with urllib.request.urlopen(req, timeout=40) as response, tmp.open('wb') as dst:
            if int(response.headers.get('Content-Length') or 0) > limit:
                return dict(row, bilan='Volume à reprendre')
            while block := response.read(1024**2):
                if dst.tell() + len(block) > limit or shutil.disk_usage(root).free < 1024**3:
                    return dict(row, bilan='Volume à reprendre')
                digest.update(block)
                dst.write(block)
        with zipfile.ZipFile(tmp) as z:
            names = set(z.namelist())
            if not names.intersection({'calendar.txt', 'calendar_dates.txt'}):
                return dict(row, bilan='Calendrier absent')
            for name in ('agency.txt','routes.txt','trips.txt','stop_times.txt','stops.txt'):
                if name not in names:
                    return dict(row, bilan='Table absente '+name)
                with z.open(name) as f:
                    if not f.readline(65536).strip() or not f.readline(65536).strip():
                        return dict(row, bilan='Table vide '+name)
            row['tarifs'] = sorted(names.intersection({'fare_attributes.txt','fare_products.txt','fare_rules.txt','fare_leg_rules.txt'}))
        row.update(octets=tmp.stat().st_size, sha256=digest.hexdigest(), bilan='Tables présentes')
        # Séparer les gros agrégats pour permettre une reprise par lot.
        group = 'aura' if row['couronne'] == 0 else 'autres'
        if row['id'] in (80921, 84306):
            group = 'idf'
        folder = root / 'gtfs' / group
        folder.mkdir(exist_ok=True)
        tmp.replace(folder / tmp.with_suffix('.zip').name)
    except Exception as e:
        code = getattr(e, 'code', None)
        row.update(bilan='HTTP '+str(code) if code else type(e).__name__,
                   _retry=code in (408,500,502,503,504) or (not code and isinstance(e,OSError)))
    finally:
        tmp.unlink(missing_ok=True)
    return row


if __name__ == '__main__':
    out.mkdir(parents=True, exist_ok=True)
    (root/'gtfs').mkdir(parents=True, exist_ok=True)
    sources = json.loads(Path('data/gtfs/inventaire-escargot.json').read_text())['sources']
    todo = sorted([s for s in sources if s['format']=='gtfs' and s['etat'] not in
                   ('GTFS récupéré','extrait local')],key=lambda s:s['couronne'])
    # Lot 41 : reprendre uniquement les échecs du lot 35, sans retélécharger les agrégats acquis.
    with open('docs/REPRISES-35.csv', encoding='utf-8-sig', newline='') as f:
        missing = {int(r['PAN']) for r in csv.DictReader(f) if r['Relevé 13/12/2026'] != 'Tables présentes'}
    todo = [s for s in todo if int(s['id']) in missing]
    hub = Path('transport-mission-hub.js').read_text()
    with open('docs/API-35.csv', encoding='utf-8-sig', newline='') as f:
        previous = list(csv.reader(f))
    # Conserver uniquement les API non raccordées et non déjà décodées au lot 35.
    successful = {cell for row in previous[1:] if any('GTFS-RT décodé' in x or 'SIRI à valider' in x for x in row) for cell in row if cell.startswith('https://')}
    candidates = [r for r in read('docs/API-ESCARGOT.csv') if r[8] not in hub and r[8] not in successful]
    with ThreadPoolExecutor(max_workers=2) as pool:
        future = pool.submit(collect, todo, download, 4)
        apis = collect(candidates, fetch, 8)
        gtfs = future.result()
    for r in apis:
        r.pop('pairs',None)
    print(Counter(r['bilan'] for r in gtfs),Counter(r['etat'] for r in apis))
    (root/'bilan.json').write_text(json.dumps(dict(date=datetime.datetime.now(datetime.timezone.utc).isoformat(),gtfs=gtfs,apis=apis),ensure_ascii=False))
