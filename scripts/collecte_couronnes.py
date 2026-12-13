"""PAN : réinterroger les petites archives déjà importées, sans modifier la production."""
import argparse
import json
from concurrent.futures import ThreadPoolExecutor
from collecte_escargot import ROOT, probe
import re
from collecte_alpes import ALPES
from collecte_escargot import norm


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--zone', choices=['0-2','3-4','5-9'], default='0-2')
    low, high = map(int, parser.parse_args().zone.split('-'))
    folder = ROOT/'audit/escargot'
    (folder/'gtfs').mkdir(parents=True, exist_ok=True)
    data = ROOT/'data/gtfs'
    networks = json.loads((data/'manifest.json').read_text())['networks']
    inventory = json.loads((data/'inventaire-escargot.json').read_text())['sources']
    urls = {v['origin'] for v in networks.values() if v.get('importedAt') and v['bytes'] < 800000}
    rows = []
    for item in inventory:
        if item['format'] != 'gtfs' or not low <= item['couronne'] <= high or item['url'] not in urls:
            continue
        if re.search(ALPES, norm(item['nom'])) or not str(item['id']).isdigit():
            continue
        rows.append({k:item[k] for k in ('id','format','couronne','nom','url','jeu')})
    rows.sort(key=lambda r:r['couronne'])
    with ThreadPoolExecutor(max_workers=5) as pool:
        list(pool.map(probe, rows))
    datasets = {r['jeu'] for r in rows}
    apis = [r for r in inventory if r['jeu'] in datasets and r['format'] in ('siri','sirilite','gtfsrt') and r.get('url')]
    (folder/'couronnes.json').write_text(json.dumps(dict(sources=rows,apis=apis),ensure_ascii=False,indent=2))
    print(len(rows), 'sources,', len(apis), 'références API')
    for row in rows:
        print(row['id'], row['nom'], row['etat'])


if __name__ == '__main__':
    main()
