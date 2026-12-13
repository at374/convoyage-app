"""Contrôle du lot GTFS en attente. Extraits de diagnostic uniquement."""
import csv, datetime as dt, hashlib, io, json, re, urllib.request, urllib.error, zipfile
from pathlib import Path
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo
from pan_sample_batch import collect

root=Path('audit/reprise')
today=dt.datetime.now(ZoneInfo('Europe/Paris')).date()
days=[today+dt.timedelta(days=i) for i in range(90)]
week='monday tuesday wednesday thursday friday saturday sunday'.split()

def records(z,name):
    key=name+'.txt'
    if key not in z.namelist():
        return
    if z.getinfo(key).file_size>900*1024**2:
        raise ValueError('table trop grande')
    with z.open(key) as stream:
        yield from csv.DictReader(io.TextIOWrapper(stream,encoding='utf-8-sig',newline=''))

def first_service(z,ids):
    calendar=[r for r in records(z,'calendar') if r['service_id'] in ids]
    changes={}
    for r in records(z,'calendar_dates'):
        if r['service_id'] in ids:
            changes.setdefault(r['date'],{})[r['service_id']]=r['exception_type']
    for d in days:
        key=d.strftime('%Y%m%d')
        active={r['service_id'] for r in calendar if r['start_date']<=key<=r['end_date'] and r[week[d.weekday()]]=='1'}
        for sid,kind in changes.get(key,{}).items():
            if kind=='1':active.add(sid)
            elif kind=='2':active.discard(sid)
        if active:return d.isoformat(),active
    return None,set()

def sample(z,row):
    routes={r['route_id']:r for r in records(z,'routes') if r['route_type'] not in ('4','1000','1200')}
    frequency={r['trip_id'] for r in records(z,'frequencies')}
    def trips():
        for t in records(z,'trips'):
            if t['route_id'] in routes and t['trip_id'] not in frequency:
                yield t
    date,active=first_service(z,{t['service_id'] for t in trips()})
    if not date:
        row['etat']='Aucun service fixe trouvé sur 90 jours'
        return
    row['date']=date
    selected={}
    for t in trips():
        if t['service_id'] in active:
            selected.setdefault(t['route_id'],t)
            if len(selected)>=150:break
    ids={t['trip_id'] for t in selected.values()}
    tables={'routes':[routes[k] for k in selected],'trips':list(selected.values()),'agency':list(records(z,'agency'))}
    for t in tables['trips']:t.pop('shape_id',None)
    tables['stop_times']=[r for r in records(z,'stop_times') if r['trip_id'] in ids]
    times=tables['stop_times']
    windows={(t.get('start_pickup_drop_off_window'),t.get('end_pickup_drop_off_window')) for t in times if t.get('start_pickup_drop_off_window') and t.get('end_pickup_drop_off_window')}
    if windows:
        row['plages']=sorted(windows)
    stops={r['stop_id'] for r in times if r.get('stop_id')}
    if not stops:
        row['etat']='Plages GTFS-Flex à vérifier' if windows else 'Aucun arrêt fixe sur les courses retenues'
        return
    for r in records(z,'stops'):
        if r['stop_id'] in stops and r.get('parent_station'):stops.add(r['parent_station'])
    tables['stops']=[r for r in records(z,'stops') if r['stop_id'] in stops]
    services={t['service_id'] for t in selected.values()}
    for key in ('calendar','calendar_dates'):
        tables[key]=[r for r in records(z,key) if r['service_id'] in services]
    with zipfile.ZipFile(root/(row['id']+'.zip'),'w',compression=zipfile.ZIP_DEFLATED) as dest:
        for name,rows in tables.items():
            if not rows:continue
            buffer=io.StringIO()
            w=csv.DictWriter(buffer,fieldnames=rows[0].keys())
            w.writeheader();w.writerows(rows)
            dest.writestr(name+'.txt',buffer.getvalue())
    row.update(etat='Extrait à tester',courses=len(ids))

def fetch(item):
    _,r=item
    row=dict(id=r[1],nom=r[2],couronne=r[0],url=r[12])
    if re.search('maritime|glénan|bateau|ferry',r[2],re.I):
        return dict(row,etat='Hors périmètre maritime')
    parts=urlsplit(r[12])
    if not r[1].isdigit() or parts.scheme!='https' or parts.netloc not in ('www.data.gouv.fr','transport.data.gouv.fr'):
        return dict(row,etat='Adresse à revoir')
    try:
        req=urllib.request.Request(r[12],headers={'User-Agent':'ConvoyageUltra PAN GTFS audit'})
        with urllib.request.urlopen(req,timeout=18) as response:
            data=response.read(64*1024**2+1)
        if len(data)>64*1024**2:return dict(row,etat='Volume à reprendre')
        row['sha256']=hashlib.sha256(data).hexdigest()
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            sample(archive,row)
    except urllib.error.HTTPError as e:
        row.update(etat='HTTP '+str(e.code),_retry=e.code in (408,500,502,503,504))
    except KeyError as e:
        row['etat']='Champ absent · '+str(e.args[0])
    except OSError:
        row.update(etat='Erreur réseau',_retry=True)
    except Exception as e:
        row['etat']='À reprendre · '+type(e).__name__
    return row

if __name__=='__main__':
    root.mkdir(exist_ok=True,parents=True)
    with open('docs/ESSAIS-GTFS.csv',encoding='utf-8') as f:
        rows=[r for r in csv.reader(f) if r[3].startswith(('Aucun','GTFS exceeds','ZIP64'))]
    results=collect(rows,fetch,workers=6)
    local={}
    for path in Path('data/gtfs').glob('*.zip'):
        local[hashlib.sha256(path.read_bytes()).hexdigest()]=path.name
    for row in results:
        row['identique']=local.get(row.get('sha256'))
    (root/'sources.json').write_text(json.dumps(dict(debut=today.isoformat(),fin=days[-1].isoformat(),rows=results)))
