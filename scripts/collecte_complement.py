"""Lot complémentaire PAN : gros flux et URL non rapprochées du manifeste."""
import csv
import io
import json
import re
import zipfile
from concurrent.futures import ThreadPoolExecutor
from collecte_escargot import ROOT, PAN, get, norm, probe, ring

OUT = ROOT / 'audit/escargot'


def inspect_feed(row):
    probe(row)
    if row['etat'] != 'GTFS récupéré':
        return
    path = OUT / 'gtfs' / f"{row['id']}.zip"
    try:
        with zipfile.ZipFile(path) as z:
            if z.getinfo('agency.txt').file_size < 2000000:
                with z.open('agency.txt') as f:
                    data = csv.DictReader(io.TextIOWrapper(f, encoding='utf-8-sig'))
                    row['agences'] = sorted({a['agency_name'] for a in data})[:80]
    except (KeyError, UnicodeError, csv.Error, OSError, zipfile.BadZipFile, RuntimeError):
        row['lecture'] = 'agence à vérifier'



def main():
    for name in ['gtfs','volumes']:
        (OUT/name).mkdir(exist_ok=True, parents=True)
    networks = json.loads((ROOT/'data/gtfs/manifest.json').read_text())['networks']
    known = {v.get('origin') for v in networks.values()}
    big = {v.get('origin') for v in networks.values() if v.get('bytes',0) >= 800000}
    previous = {r['url'] for r in json.loads((ROOT/'data/gtfs/inventaire-escargot.json').read_text())['sources']}
    rows, apis = {}, {}
    for d in json.loads(get(PAN,64*1024*1024,60)):
        title = d.get('title') or ''
        area = {k:d.get(k) for k in ('aom','regions','departements','covered_area','territory') if d.get(k)}
        for r in d.get('resources') or []:
            url = r.get('url') or ''
            fmt = norm(r.get('format')).replace(' ','')
            label = title+' '+(r.get('title') or '')
            if not url.startswith('https://') or '?' in url or '@' in url or not str(r.get('id')).isdigit():
                continue
            if re.search(r'\b(bateaux?|bacs?|ferries|ferry|maritimes?|fluvia(?:l|ux)|lebateau|sailcoop)\b',norm(label)):
                continue
            row = dict(id=int(r['id']),jeu=d.get('id'),nom=title,format=fmt,url=url)
            if fmt in ('siri','sirilite','gtfsrt','gtfsrealtime'):
                apis[url] = row
            if fmt == 'gtfs' and (url not in known or url in big):
                row.update(couronne=ring(label,json.dumps(area,ensure_ascii=False)),nouvelleUrl=url not in previous,
                           groupe='volume' if url in known else 'rapprochement')
                rows[url] = row
    sources = sorted(rows.values(),key=lambda x:(x['couronne'],x['nom'],x['id']))
    with ThreadPoolExecutor(max_workers=10) as pool:
        list(pool.map(inspect_feed,sources))
    # Garder les lots volumineux téléchargeables séparément.
    priority = {str(r['id']) for r in sources if r['groupe']=='volume'}
    folders = [OUT/'volumes'/str(i) for i in range(6)]
    for folder in folders:
        folder.mkdir(exist_ok=True)
    sizes = [0]*len(folders)
    for path in sorted((OUT/'gtfs').glob('*.zip'),key=lambda p:-p.stat().st_size):
        if path.stat().st_size <= 5000000:
            continue
        choices = range(2) if path.stem in priority else range(2,len(folders))
        i = min(choices,key=sizes.__getitem__)
        sizes[i] += path.stat().st_size
        path.rename(folders[i]/path.name)
    # Compare content hashes before treating a changed URL as a new network.
    known_hashes = {}
    for key, entry in networks.items():
        digest = entry.get('sha256')
        if digest:
            known_hashes.setdefault(digest, []).append(key)
    aura = {83113:'cars-region-ain',38889:'cars-region-allier',80961:'cars-region-ardeche',81245:'cars-region-cantal',38881:'cars-region-haute-loire',80964:'cars-region-haute-savoie',40287:'cars-region-isere',83114:'cars-region-loire',81244:'cars-region-savoie',80960:'cars-region-drome',84136:'transcab-aurillac'}
    aura.update({82328:"cars-region-correze",82330:"cars-region-creuse",82344:"cars-region-lot-et-garonne",84072:"mobigo-bfc-yonne",84075:"mobigo-bfc-nievre",84076:"mobigo-bfc-jura"})
    aura.update({39593:"allauch",39594:"gemenos",39595:"cassis-carnoux-roquefort",39596:"cote-bleue",39597:"est-etang",39601:"aix-lecar",80736:"la-ciotat",83519:"agglobus-bourges"})
    aura.update({8487:"max-mende",39602:"metropole-lecar",39589:"marseille"})
    for row in sources:
        if row['id'] == 8487:
            row['couronne'] = 1  # Mende, Lozère
        if row['id'] == 81416:
            row['couronne'] = 3  # Saumur, Maine-et-Loire
        if row['id'] == 39599 or any(norm(a)=='lebateau' for a in row.get('agences', [])):
            row['etat'] = 'exclu maritime'
        key = aura.get(row['id'])
        if key in networks:
            row['reseau_a_enrichir'] = key
            row['archive_existante'] = networks[key]['file']
        row['reseaux_identiques'] = known_hashes.get(row.get('sha256'), [])
    datasets = {x['jeu'] for x in sources}
    report = dict(sources=sources,apis=[a for a in apis.values() if a['jeu'] in datasets])
    # Produce a durable, compact queue for integration, not just archive downloads.
    from collections import Counter
    report['couronnes'] = {str(c): dict(Counter(r['etat'] for r in sources if r['couronne']==c)) for c in sorted({r['couronne'] for r in sources})}
    report['lots_enrichissement'] = [dict(id=r['id'], reseau=r['reseau_a_enrichir'], archive=r['archive_existante'], url=r['url']) for r in sources if r['etat']=='GTFS récupéré' and r.get('reseau_a_enrichir') and not r['reseaux_identiques']]
    report['lots_integration'] = [
        dict(couronne=c, ressources=[r['id'] for r in sources if r['couronne']==c and r['etat']=='GTFS récupéré' and r['groupe']=='rapprochement' and not r['reseaux_identiques'] and not r.get('reseau_a_enrichir')])
        for c in sorted({r['couronne'] for r in sources})
    ]
    print(json.dumps({'premieres_couronnes': [r for r in sources if r['couronne']<=2 and r['etat']=='GTFS récupéré' and r['groupe']=='rapprochement']},ensure_ascii=False))
    print(json.dumps({'couronnes':report['couronnes'],'lots_integration':report['lots_integration']},ensure_ascii=False))
    (OUT/'complement.json').write_text(json.dumps(report,ensure_ascii=False,indent=2))


if __name__ == '__main__':
    main()
