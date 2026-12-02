import csv,io,json,sys,zipfile,datetime,re,os
hub=open('transport-mission-hub.js',encoding='utf8').read()
# Identifiants avec tirets et guillemets doubles compris : sans cela, les réseaux récents n'étaient jamais vérifiés (30/11/2026).
nets=re.findall(r"""\[\s*['"]([\w-]+)['"],\s*(?:'[^']*'|"[^"]*"),\s*['"]([\w-]+\.zip)['"],\s*\[([-0-9.,\s]+)\]\]""",hub)
start=datetime.date.today()+datetime.timedelta(1);out=[]
selected=set(sys.argv[2:])
if selected:
    nets=[n for n in nets if n[0] in selected]
    missing=selected-{n[0] for n in nets}
    if missing: raise SystemExit('Unknown regional networks: '+', '.join(sorted(missing)))
for id_,file,b in nets:
    b=[float(x) for x in b.split(',')];p='data/gtfs/'+file
    if not os.path.exists(p): out.append({'id':id_,'file':file,'error':'fichier absent'});continue
    z=zipfile.ZipFile(p);rd=lambda n:list(csv.DictReader(io.TextIOWrapper(z.open(n),encoding='utf-8-sig'))) if n in z.namelist() else []
    stops={s['stop_id']:(float(s['stop_lat']),float(s['stop_lon'])) for s in rd('stops.txt') if s.get('stop_lat')}
    cal={c['service_id']:c for c in rd('calendar.txt')};cd={}
    for c in rd('calendar_dates.txt'): cd.setdefault(c['service_id'],{})[c['date']]=c['exception_type']
    def active(sid,d):
        k=d.strftime('%Y%m%d');e=cd.get(sid,{}).get(k)
        if e=='1':return True
        if e=='2':return False
        c=cal.get(sid);return bool(c) and c['start_date']<=k<=c['end_date'] and c[['monday','tuesday','wednesday','thursday','friday','saturday','sunday'][d.weekday()]]=='1'
    trips=rd('trips.txt');st={}
    for t in rd('stop_times.txt'): st.setdefault(t['trip_id'],[]).append(t)
    inb=lambda q:b[0]<=q[0]<=b[2] and b[1]<=q[1]<=b[3]
    founds={}
    # Check the immediate week first, then future dates actually declared by the feed.
    # Limit the fallback to one year; expired feeds must still fail.
    horizon=start+datetime.timedelta(days=365)
    candidates={start+datetime.timedelta(dd) for dd in range(8)}
    for service in cal.values():
        first=max(start,datetime.datetime.strptime(service['start_date'],'%Y%m%d').date())
        last=min(horizon,datetime.datetime.strptime(service['end_date'],'%Y%m%d').date())
        if first<=last:
            candidates.update(first+datetime.timedelta(dd) for dd in range((last-first).days+1))
    for exceptions in cd.values():
        for key,kind in exceptions.items():
            if kind=='1':
                day=datetime.datetime.strptime(key,'%Y%m%d').date()
                if start<=day<=horizon: candidates.add(day)
    # Prepare only usable journeys once; avoid re-sorting every trip for every date.
    eligible={}
    for t in trips:
        rows=sorted(st.get(t['trip_id'],[]),key=lambda x:int(x['stop_sequence']))
        if len(rows)<2 or rows[0]['stop_id'] not in stops or rows[-1]['stop_id'] not in stops:continue
        a,c=stops[rows[0]['stop_id']],stops[rows[-1]['stop_id']]
        if not(inb(a) and inb(c)) or abs(a[0]-c[0])+abs(a[1]-c[1])<0.01:continue
        dep=rows[0]['departure_time']
        if not('06:00:00'<=dep<='20:00:00'):continue
        eligible.setdefault(t['service_id'],{'from':{'lat':a[0],'lon':a[1]},'to':{'lat':c[0],'lon':c[1]},'dep':dep})
    for d in sorted(candidates):
        if len(founds)==3:break
        cls='semaine' if d.weekday()<5 else ('samedi' if d.weekday()==5 else 'dimanche')
        if cls in founds:continue
        for sid,pair in eligible.items():
            if active(sid,d):
                founds[cls]={'date':d.isoformat(),'jour':cls,**pair};break
    if not founds: out.append({'id':id_,'file':file,'trips':len(trips),'error':'aucune course dans l’emprise sur les dates déclarées (12 mois maximum)'})
    for f in founds.values(): out.append({'id':id_,'file':file,'trips':len(trips),**f})
json.dump(out,open(sys.argv[1],'w'))
print(len(out),[o['id']+': '+o['error'] for o in out if 'error' in o])
