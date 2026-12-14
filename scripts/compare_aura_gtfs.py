"""Compare official AURA feeds with existing archives, without modifying production."""
import csv, io, json, zipfile
from collections import Counter, defaultdict
from datetime import date, timedelta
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

def departures(z):
    def rows(name):
        if name+'.txt' in z.namelist():
            with z.open(name+'.txt') as f:
                yield from csv.DictReader(io.TextIOWrapper(f,encoding='utf-8-sig'))
    start=date.today()
    days=[start+timedelta(days=i) for i in range(140)]
    active=defaultdict(set)
    for r in rows('calendar'):
        for d in days:
            key=d.strftime('%Y%m%d')
            if r['start_date']<=key<=r['end_date'] and r[('monday','tuesday','wednesday','thursday','friday','saturday','sunday')[d.weekday()]]=='1':
                active[r['service_id']].add(key)
    valid={d.strftime('%Y%m%d') for d in days}
    for r in rows('calendar_dates'):
        if r['date'] in valid:
            if r['exception_type']=='1': active[r['service_id']].add(r['date'])
            elif r['exception_type']=='2': active[r['service_id']].discard(r['date'])
    stops={r['stop_id']:(r['stop_name'].strip().casefold(),round(float(r['stop_lat'] or 0),4),round(float(r['stop_lon'] or 0),4)) for r in rows('stops')}
    routes={r['route_id']:(r.get('route_short_name',''),r.get('route_long_name','')) for r in rows('routes')}
    times=defaultdict(list)
    for r in rows('stop_times'):
        times[r['trip_id']].append((int(r['stop_sequence']),stops[r['stop_id']],r['arrival_time'],r['departure_time']))
    result=defaultdict(set)
    for t in rows('trips'):
        seq=tuple(x[1:] for x in sorted(times[t['trip_id']]))
        if seq:
            result[(routes[t['route_id']],seq)].update(active[t['service_id']])
    return result

def compare(item):
    rid,key=item
    try:
        raw=get(f'https://transport.data.gouv.fr/resources/{rid}/download',64*1024*1024,60)
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            new=inspect(z)
            new_days=departures(z)
        with zipfile.ZipFile(ROOT/'data/gtfs'/f'{key}.zip') as z:
            old=inspect(z)
            old_days=departures(z)
        return dict(id=rid,network=key,old=old,new=new,dated_added=sum(len(v-old_days.get(k,set())) for k,v in new_days.items()),dated_removed=sum(len(v-new_days.get(k,set())) for k,v in old_days.items()))
    except Exception as e:
        return dict(id=rid,network=key,error=str(e))

if __name__=='__main__':
    with ThreadPoolExecutor(max_workers=4) as pool:
        report=list(pool.map(compare,SOURCES.items()))
    print(json.dumps(report,ensure_ascii=False))
    out=ROOT/'audit/aura-comparison.json'
    out.parent.mkdir(parents=True,exist_ok=True)
    out.write_text(json.dumps(report,indent=2))
