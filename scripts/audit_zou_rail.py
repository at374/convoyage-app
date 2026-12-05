import csv, io, json, zipfile, urllib.request, concurrent.futures
from pathlib import Path
ids=['0a554ecc-a9b7-490c-a4ad-bbd8a0dc0ded','305e9881-044a-4bfd-92c0-3ad18225e193','764d6d5b-d04e-4aa7-94b7-f8b2274d2964']
def inspect(z):
    def rows(name):
        if name not in z.namelist(): return []
        with z.open(name) as f: return list(csv.DictReader(io.TextIOWrapper(f,encoding='utf-8-sig')))
    routes=rows('routes.txt'); stops=rows('stops.txt'); trips=rows('trips.txt'); cal=rows('calendar.txt'); exc=rows('calendar_dates.txt')
    return {'routes':[{k:r.get(k) for k in ('route_id','route_short_name','route_long_name','route_type')} for r in routes], 'stops':len(stops),'trips':len(trips),'calendar_end':max([r.get('end_date','') for r in cal]+[r.get('date','') for r in exc if r.get('exception_type')=='1']+['']),'stations':sorted(set(s.get('stop_name','') for s in stops))}
def fetch(i):
    try:
        with urllib.request.urlopen('https://www.data.gouv.fr/api/1/datasets/r/'+i,timeout=60) as r:
            data=r.read(80000001)
        if len(data)>80000000: raise ValueError('archive exceeds audit size limit')
        with zipfile.ZipFile(io.BytesIO(data)) as z: return {'resource':i,**inspect(z)}
    except Exception as e: return {'resource':i,'error':str(e)}
with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool: feeds=list(pool.map(fetch,ids))
existing=[]
for p in Path('data/gtfs').glob('*.zip'):
    if not any(k in p.name.lower() for k in ('sncf','ter-','zou','rail')): continue
    try:
        with zipfile.ZipFile(p) as z:
            if 'stops.txt' not in z.namelist():continue
            with z.open('stops.txt') as f: names=set(s.get('stop_name','') for s in csv.DictReader(io.TextIOWrapper(f,encoding='utf-8-sig')))
        existing.append((p.name,names))
    except Exception:continue
for f in feeds:
    if 'stations' not in f:continue
    names=set(f['stations'])
    f['station_overlap']=[{'archive':p,'shared_names':len(names&s)} for p,s in existing if names&s]
    f['station_overlap'].sort(key=lambda x:-x['shared_names'])
print(json.dumps({'feeds':feeds,'warning':'Station-name overlap alone does not establish duplicate journeys; compare actual schedules before activation.'},ensure_ascii=False,indent=2))
