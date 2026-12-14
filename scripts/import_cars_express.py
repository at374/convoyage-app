import io,json,zipfile,hashlib,csv
from collecte_escargot import ROOT,get
from compare_aura_gtfs import inspect,departures
raw=get('https://transport.data.gouv.fr/resources/83112/download',64*1024*1024,60)
with zipfile.ZipFile(io.BytesIO(raw)) as z:
    stats=inspect(z)
    assert not any(stats[k] for k in ('invalid','missing_routes','empty_trips')),stats
    assert sum(map(len,departures(z).values()))>0
    stops=list(csv.DictReader(io.TextIOWrapper(z.open('stops.txt'),encoding='utf-8-sig')))
    coords=[(float(r['stop_lat']),float(r['stop_lon'])) for r in stops if r.get('stop_lat') and r.get('stop_lon')]
    bounds=[min(x[0] for x in coords),min(x[1] for x in coords),max(x[0] for x in coords),max(x[1] for x in coords)]
    fares='fare_attributes.txt' in z.namelist() or 'fare_products.txt' in z.namelist()
folder=ROOT/'data/gtfs'
p=folder/'manifest.json'
m=json.loads(p.read_text())
key='cars-region-express-aura'
assert key not in m['networks']
m['networks'][key]=dict(network='Cars Région Express AURA',file=key+'.zip',sha256=hashlib.sha256(raw).hexdigest(),bytes=len(raw),origin='https://transport.data.gouv.fr/resources/83112/download',bounds=bounds,routes=stats['routes'],trips=stats['trips'],stops=stats['stops'],fares=fares)
(folder/(key+'.zip')).write_bytes(raw)
p.write_text(json.dumps(m,ensure_ascii=False,indent=2)+'\n')
print(json.dumps(m['networks'][key],ensure_ascii=False))
