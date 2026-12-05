import csv, io, json, zipfile, urllib.request, re, unicodedata, tempfile
from pathlib import Path
def read(z,n):
    if n not in z.namelist():return []
    with z.open(n) as f:return list(csv.DictReader(io.TextIOWrapper(f,encoding='utf-8-sig')))
def stream(z,n):
    if n not in z.namelist():return
    with z.open(n) as f:yield from csv.DictReader(io.TextIOWrapper(f,encoding='utf-8-sig'))
def norm(s):
    return re.sub(r'[^a-z0-9]','',unicodedata.normalize('NFKD',s or '').encode('ascii','ignore').decode().lower())
def inspect(z):
    stops={s['stop_id']:norm(s.get('stop_name')) for s in read(z,'stops.txt')}
    routes={r['route_id']:r for r in read(z,'routes.txt')}
    trips={t['trip_id']:t['route_id'] for t in read(z,'trips.txt')}
    served={r:set() for r in routes}
    for t in stream(z,'stop_times.txt'):
        r=trips.get(t['trip_id'])
        if r in served and stops.get(t['stop_id']):served[r].add(stops[t['stop_id']])
    end=max([c.get('end_date','') for c in read(z,'calendar.txt')]+[c.get('date','') for c in read(z,'calendar_dates.txt') if c.get('exception_type')=='1']+[''])
    return routes,served,len(trips),end
with tempfile.TemporaryFile() as tmp:
    with urllib.request.urlopen('https://www.data.gouv.fr/api/1/datasets/r/e09ee736-ae5e-48c8-ac13-3839e3f2f74a',timeout=90) as r:
        total=0
        while chunk:=r.read(1024*1024):
            total+=len(chunk)
            if total>512*1024*1024:raise ValueError('Regional archive exceeds 512 MiB audit limit')
            tmp.write(chunk)
    tmp.seek(0)
    with zipfile.ZipFile(tmp) as z:
        if sum(i.file_size for i in z.infolist())>8*1024**3:raise ValueError('Uncompressed archive exceeds 8 GiB audit limit')
        routes,served,trips,end=inspect(z)
existing=[]
for p in sorted(Path('data/gtfs').glob('*.zip')):
    if not p.is_file():continue
    with zipfile.ZipFile(p) as z: rr,ss,tt,ee=inspect(z)
    existing.append({'archive':p.name,'routes':len(rr),'trips':tt,'calendar_end':ee,'data':[(norm(r.get('route_short_name')),ss[i],i) for i,r in rr.items()]})
results=[]
from collections import defaultdict
by_stop=defaultdict(set)
by_id=defaultdict(set)
for ei,e in enumerate(existing):
    for ri,(code,b,j) in enumerate(e['data']):
        by_id[j].add((ei,ri))
        for stop in b:by_stop[stop].add((ei,ri))
for i,r in routes.items():
    a=served[i]; candidates=[]
    possible=set(by_id[i])
    for stop in a:possible.update(by_stop[stop])
    for ei,ri in possible:
            e=existing[ei]
            code,b,j=e['data'][ri]
            score=len(a&b)/max(1,len(a|b))
            if i==j or score>=0.35:
                candidates.append({'archive':e['archive'],'route_id':j,'same_id':i==j,'same_code':code==norm(r.get('route_short_name')),'stop_jaccard':round(score,3)})
    candidates.sort(key=lambda c:(c['same_id'],c['stop_jaccard'],c['same_code']),reverse=True)
    results.append({'route_id':i,'code':r.get('route_short_name'),'name':r.get('route_long_name'),'stops':len(a),'matches':candidates[:5]})
report={'regional_routes':len(routes),'regional_trips':trips,'calendar_end':end,'existing':[{k:v for k,v in e.items() if k!='data'} for e in existing],'unmatched':[r for r in results if not r['matches']],'routes':results,'warning':'Stop-name similarity is a screening tool, not timetable equivalence.'}
print(json.dumps(report,ensure_ascii=False,indent=2))
assert routes and existing
