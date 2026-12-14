"""Compare official AURA feeds with existing archives, without modifying production."""
import csv, io, json, zipfile
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from collecte_escargot import ROOT, get

SOURCES = {83113:'cars-region-ain',38889:'cars-region-allier',80961:'cars-region-ardeche',81245:'cars-region-cantal',38881:'cars-region-haute-loire',80964:'cars-region-haute-savoie',40287:'cars-region-isere',83114:'cars-region-loire',81244:'cars-region-savoie',80960:'cars-region-drome',84136:'transcab-aurillac'}

def inspect(z):
    def rows(name):
        with z.open(name+'.txt') as f:
            yield from csv.DictReader(io.TextIOWrapper(f,encoding='utf-8-sig'))
    trips = {r['trip_id']:r for r in rows('trips')}
    stops = {r['stop_id'] for r in rows('stops')}
    routes = {r['route_id'] for r in rows('routes')}
    times = Counter()
    invalid = 0
    for r in rows('stop_times'):
        times[r['trip_id']] += 1
        invalid += r['trip_id'] not in trips or r['stop_id'] not in stops
    return dict(trips=len(trips),stops=len(stops),routes=len(routes),stop_times=sum(times.values()),invalid=invalid,missing_routes=sum(t['route_id'] not in routes for t in trips.values()),empty_trips=len(trips.keys()-times.keys()))

def compare(item):
    rid,key=item
    try:
        raw=get(f'https://transport.data.gouv.fr/resources/{rid}/download',64*1024*1024,60)
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            new=inspect(z)
        with zipfile.ZipFile(ROOT/'data/gtfs'/f'{key}.zip') as z:
            old=inspect(z)
        return dict(id=rid,network=key,old=old,new=new)
    except Exception as e:
        return dict(id=rid,network=key,error=str(e))

if __name__=='__main__':
    with ThreadPoolExecutor(max_workers=4) as pool:
        report=list(pool.map(compare,SOURCES.items()))
    print(json.dumps(report,ensure_ascii=False))
    out=ROOT/'audit/aura-comparison.json'
    out.parent.mkdir(parents=True,exist_ok=True)
    out.write_text(json.dumps(report,indent=2))
