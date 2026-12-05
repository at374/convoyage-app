#!/usr/bin/env python3
"""Compare active GTFS legs by service date, stop coordinates and exact times."""
import csv, io, json, zipfile, math
from pathlib import Path
from datetime import date,timedelta
import argparse
root=Path(__file__).resolve().parents[1]/'data/gtfs'
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--start',type=date.fromisoformat,default=date.today())
parser.add_argument('--days',type=int,default=14)
parser.add_argument('--candidate',default='zou-transdev-rail',choices=['zou-transdev-rail','plm-paray','monten-bus-monteux','sorgen-bus-sorgues','uggo-gard-rhodanien'])
parser.add_argument('--compare',nargs='+',default=None,help='GTFS archive stems to compare; default SNCF for rail, all other archives for bus')
args=parser.parse_args()
if not 1<=args.days<=31:parser.error('--days must be between 1 and 31')
dates=[args.start+timedelta(days=i) for i in range(args.days)]
def rows(z,n):
    if n not in z.namelist():return
    with z.open(n) as f:yield from csv.DictReader(io.TextIOWrapper(f,encoding='utf-8-sig'))
def sec(v):
    try:
        h,m,s=map(int,v.split(':'));return h*3600+m*60+s
    except (ValueError,AttributeError):return None
def scan(p):
    with zipfile.ZipFile(p) as z:
        stops={}
        for s in rows(z,'stops.txt'):
            try:stops[s['stop_id']]=(float(s['stop_lat']),float(s['stop_lon']),s.get('stop_name',''))
            except (ValueError,KeyError,TypeError):pass
        def eligible(r):
            v=r.get('route_type','')
            if not v.isdigit():return False
            t=int(v)
            return (t==2 or 100<=t<200) if args.candidate=='zou-transdev-rail' else (t in (3,11) or 200<=t<300 or 700<=t<900)
        rail={r['route_id']:r.get('route_short_name') or r.get('route_long_name','') for r in rows(z,'routes.txt') if eligible(r)}
        services={d:set() for d in dates}
        for c in rows(z,'calendar.txt'):
            for d in dates:
                key=d.strftime('%Y%m%d')
                if c['start_date']<=key<=c['end_date'] and c[['monday','tuesday','wednesday','thursday','friday','saturday','sunday'][d.weekday()]]=='1':services[d].add(c['service_id'])
        datekeys={d.strftime('%Y%m%d'):d for d in dates}
        for c in rows(z,'calendar_dates.txt'):
            d=datekeys.get(c['date'])
            if d is not None:
                if c['exception_type']=='1':services[d].add(c['service_id'])
                elif c['exception_type']=='2':services[d].discard(c['service_id'])
        active={s for v in services.values() for s in v}
        trips={t['trip_id']:t['service_id'] for t in rows(z,'trips.txt') if t['route_id'] in rail and t['service_id'] in active}
        trip_lines={t['trip_id']:rail[t['route_id']] for t in rows(z,'trips.txt') if t['trip_id'] in trips}
        calls={}
        for t in rows(z,'stop_times.txt'):
            if t['trip_id'] not in trips or t['stop_id'] not in stops:continue
            a,b=sec(t.get('arrival_time')),sec(t.get('departure_time'))
            if a is None or b is None:continue
            calls.setdefault(t['trip_id'],[]).append((int(t['stop_sequence']),stops[t['stop_id']],a,b))
        result=[]
        for tid,seq in calls.items():
            seq.sort()
            if len(seq)<2:continue
            for d in dates:
                if trips[tid] not in services[d]:continue
                for a,b in zip(seq,seq[1:]):
                    result.append((d.isoformat(),a[3],b[2],a[1],b[1],tid,trip_lines[tid]))
        return result
def distance(a,b):
    return math.hypot((a[0]-b[0])*111000,(a[1]-b[1])*81000)
candidate=scan(root/(args.candidate+'.zip'))
assert candidate,'No active candidate legs in audit window'
bytime={}
for i,x in enumerate(candidate):bytime.setdefault(x[:3],[]).append(i)
matches={}
close_matches={}
examples={}
archives=[]
manifest=json.loads((root/'manifest.json').read_text(encoding='utf-8'))
def overlaps(a,b):
    if not a or not b:return True
    return a[0]<=b[2]+0.01 and b[0]<=a[2]+0.01 and a[1]<=b[3]+0.01 and b[1]<=a[3]+0.01
bounds=manifest['networks'][args.candidate].get('bounds')
paths=[root/(x+'.zip') for x in args.compare] if args.compare else sorted(root.glob('national-sncf*.zip' if args.candidate=='zou-transdev-rail' else '*.zip'))
if not args.compare and args.candidate!='zou-transdev-rail':
    byfile={v.get('file'):v for v in manifest['networks'].values()}
    paths=[p for p in paths if overlaps(bounds,byfile.get(p.name,{}).get('bounds'))]
for p in paths:
    if p.stem==args.candidate:continue
    archives.append(p.name)
    for x in scan(p):
        for i in bytime.get(x[:3],[]):
            c=candidate[i]
            if distance(c[3],x[3])<=350 and distance(c[4],x[4])<=350:
                matches.setdefault(i,set()).add(p.name)
                d1,d2=distance(c[3],x[3]),distance(c[4],x[4])
                detail={'archive':p.name,'other_trip_id':x[5],'line':c[6],'other_line':x[6],'from':c[3][2],'other_from':x[3][2],'to':c[4][2],'other_to':x[4][2],'from_distance_m':round(d1,1),'to_distance_m':round(d2,1)}
                if len(examples.setdefault(i,[]))<5:examples[i].append(detail)
                if d1<=50 and d2<=50:close_matches.setdefault(i,set()).add(p.name)
report={'dates':[str(d) for d in dates],'archives':archives,'candidate_legs':len(candidate),'potential_duplicate_legs':len(matches),'within_50m_legs':len(close_matches),'examples':[{'date':candidate[i][0],'departure_seconds':candidate[i][1],'arrival_seconds':candidate[i][2],'trip_id':candidate[i][5],'archives':sorted(v),'comparisons':examples[i]} for i,v in list(matches.items())[:30]],'scope':'Exact times and stops within 350 m; 50 m subset and raw names are diagnostic only; potential duplicates only, not proof of identical operator or all future dates. Automatic bus comparisons use manifest bounds; unknown bounds are included.'}
print(json.dumps(report,ensure_ascii=False,indent=2))
assert archives,'No comparison archives found'
