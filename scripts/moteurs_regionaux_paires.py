import csv,io,json,sys,zipfile,datetime,re,os

def clock_seconds(clock):
    hours, minutes, seconds = map(int, clock.split(':'))
    return hours * 3600 + minutes * 60 + seconds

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
    frequency_rows = {}
    for row in rd('frequencies.txt'):
        frequency_rows.setdefault(row['trip_id'], []).append(row)
    inb=lambda q:b[0]<=q[0]<=b[2] and b[1]<=q[1]<=b[3]
    founds={}
    short_pairs={}
    # Les services de montagne peuvent commencer plusieurs semaines après le contrôle.
    seasonal = id_ == 'reseau-paco' or id_.startswith(('savoie_s','skibus-','navettes-tignes','navettes-val-disere','navettes-bourg-saint-maurice' ,'paca-palm-tad','rail-cff','rail-tmr','paca-ozcar','aura-montbus','aura-pays-ecrins','navettes-deux-alpes-','alpe-huez-','valmobus-','colette-','meribus-','transaltitude-','tignes_','funiculaire-des-arcs','tra_alti21','plagne_','sainte_foy_','seez_','bourg_','arc_','peisey_','courchevel-cable','mistral-telepherique-','biscabus_'))
    base_horizon = 60 if seasonal else 8
    # 24/12/2026 (Laurent : zéro échec non justifié) : une fenêtre de 8 jours peut tomber entièrement dans une
    # fermeture exceptionnelle ordinaire (vacances de Noël, pont, etc.) pour un réseau par ailleurs sain — ça a
    # produit plusieurs faux ÉCHEC le 24/12 (tm-montauban-periurbain, lislenbus, saint-sulpice-tarn...), tous
    # avec des exceptions calendar_dates.txt explicites couvrant juste cette semaine. Avant de déclarer un
    # réseau en échec, on retente sur une fenêtre élargie (21 jours) : un réseau qui répond encore dans ce
    # délai n'est pas cassé, juste fermé une semaine donnée. Les réseaux saisonniers (horizon déjà à 60 jours
    # + dates exceptionnelles explicites) ne sont pas concernés.
    extended_horizon = None if seasonal else 21
    dates={start+datetime.timedelta(dd) for dd in range(base_horizon)}
    # Pour les services saisonniers ponctuels, tester aussi les dates explicitement
    # ajoutées au calendrier officiel au-delà de la fenêtre ordinaire.
    if seasonal:
        for exceptions in cd.values():
            for day, kind in exceptions.items():
                if kind != '1':continue
                try: d=datetime.datetime.strptime(day,'%Y%m%d').date()
                except ValueError:continue
                if start<=d<=start+datetime.timedelta(days=365):dates.add(d)
    def search_dates(date_list):
        for d in date_list:
            if len(founds)==3:break
            cls='semaine' if d.weekday()<5 else ('samedi' if d.weekday()==5 else 'dimanche')
            if cls in founds:continue
            for t in trips:
                if not active(t['service_id'],d):continue
                s=sorted(st.get(t['trip_id'],[]),key=lambda x:int(x['stop_sequence']))
                # Tester aussi les arrêts intermédiaires : une navette circulaire
                # peut revenir à son point de départ. Conserver les horaires GTFS,
                # ne jamais inventer une durée ni un arrêt.
                candidates=[x for x in s if x['stop_id'] in stops and inb(stops[x['stop_id']])]
                # 24/12/2026 (Laurent : zéro échec non justifié) : un TAD à réservation (booking_rule_id
                # renseigné, cf. tad-reseau-tiva) liste souvent tous ses points de prise en charge d'une même
                # plage horaire avec un horaire IDENTIQUE à chaque arrêt (ce n'est pas une course séquencée,
                # juste une fenêtre de réservation) — strictement exiger arr>dep rejetait alors systématiquement
                # TOUTE paire pour ce type de flux, même un réseau par ailleurs sain. On accepte ici une arrivée
                # égale au départ (jamais une durée inventée : on garde l'horaire GTFS tel quel).
                is_flex_booking=bool(t.get('booking_rule_id'))
                for i,first in enumerate(candidates[:-1]):
                    dep=first.get('departure_time','')
                    if not ('06:00:00'<=dep<='20:00:00') or first.get('pickup_type')=='1':continue
                    a=stops[first['stop_id']]
                    for last in reversed(candidates[i+1:]):
                        arr=last.get('arrival_time','')
                        if not arr or (arr<dep if is_flex_booking else arr<=dep) or last.get('drop_off_type')=='1':continue
                        c=stops[last['stop_id']]
                        if a == c:continue
                        pair={'date':d.isoformat(),'jour':cls,'from':{'lat':a[0],'lon':a[1]},'to':{'lat':c[0],'lon':c[1]},'dep':dep}
                        frequencies = frequency_rows.get(t['trip_id'], [])
                        if frequencies and all(row.get('exact_times') != '1' for row in frequencies):
                            row = frequencies[0]
                            try:
                                offset = clock_seconds(dep) - clock_seconds(s[0]['departure_time'])
                                pair['frequency'] = {
                                    'tripId': t['trip_id'],
                                    'originStopId': first['stop_id'],
                                    'destinationStopId': last['stop_id'],
                                    'start': clock_seconds(row['start_time']) + offset,
                                    'end': clock_seconds(row['end_time']) + offset,
                                    'headway': int(row['headway_secs']),
                                }
                            except (KeyError, TypeError, ValueError):
                                continue
                        if abs(a[0]-c[0])+abs(a[1]-c[1])<0.002:
                            # Les quais d'un funiculaire court peuvent tomber dans le même rayon de recherche.
                            pair['exactStops'] = [first['stop_id'], last['stop_id']]
                            short_pairs.setdefault(cls, pair)
                            continue
                        founds[cls]=pair
                        break
                    if cls in founds:break
                if cls in founds:break
    search_dates(sorted(dates))
    horizon = base_horizon
    if not founds and not short_pairs and extended_horizon:
        extra={start+datetime.timedelta(dd) for dd in range(base_horizon, extended_horizon)} - dates
        dates |= extra
        search_dates(sorted(extra))
        horizon = extended_horizon
    for cls, pair in short_pairs.items():
        founds.setdefault(cls, pair)
    # Un calendrier expiré ne prouve pas une fermeture officielle : seulement
    # l'absence de validité future des horaires publiés. Ne jamais inventer de trajets.
    service_ids={t['service_id'] for t in trips}
    valid_days=[cal[s]['end_date'] for s in service_ids if s in cal and cal[s].get('end_date')]
    valid_days += [day for s in service_ids for day,kind in cd.get(s,{}).items() if kind=='1']
    covered=all(s in cal or any(k=='1' for k in cd.get(s,{}).values()) for s in service_ids)
    if not founds and trips and covered and valid_days and max(valid_days)<start.strftime('%Y%m%d'):
        out.append({'id':id_,'file':file,'trips':len(trips),'status':'calendrier_expire','last_service_date':max(valid_days)})
        continue
    if not founds:
        # Diagnostic factuel sans modifier les critères de validation.
        active_ids={t['trip_id'] for t in trips if any(active(t['service_id'], d) for d in dates)}
        inside={sid for sid, q in stops.items() if inb(q)}
        active_inside=[tid for tid in active_ids if sum(x['stop_id'] in inside for x in st.get(tid,[]))>=2]
        bounds_actual=([min(q[0] for q in stops.values()),min(q[1] for q in stops.values()),
                        max(q[0] for q in stops.values()),max(q[1] for q in stops.values())] if stops else [])
        diagnostic=(f' ; services actifs : {len(active_ids)}/{len(trips)} courses'
                    f' ; arrêts dans emprise : {len(inside)}/{len(stops)}'
                    f' ; courses actives avec deux arrêts : {len(active_inside)}'
                    f' ; dernière date publiée : {max(valid_days) if valid_days else "inconnue"}'
                    f' ; emprise réelle : {bounds_actual}')
        out.append({'id':id_,'file':file,'trips':len(trips),'error':f'aucune course dans l’emprise sur {horizon} jours'+(' ni aux dates exceptionnelles futures' if seasonal else '')+diagnostic})
    for f in founds.values(): out.append({'id':id_,'file':file,'trips':len(trips),**f})
json.dump(out,open(sys.argv[1],'w'))
print(len(out),[o['id']+': '+o['error'] for o in out if 'error' in o])
