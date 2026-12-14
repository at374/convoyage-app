"""Generate a local feed from Transdev's public Pysae export (municipal QR, page 2)."""
import csv
import io
import sys
import zipfile
from pathlib import Path

SOURCE = 'https://api.pysae.com/api/v4/groups/valloire/gtfs/pub'


def build(source, target):
    with zipfile.ZipFile(source) as z:
        def read(name):
            return list(csv.DictReader(io.StringIO(z.read(name + '.txt').decode('utf-8-sig'))))
        data = {n: read(n) for n in ('agency', 'routes', 'calendar', 'trips', 'stop_times', 'stops', 'shapes')}
        data['calendar'] = [r for r in data['calendar'] if r['service_id'] == 'Saison']
        if len(data['calendar']) != 1 or (data['calendar'][0]['start_date'], data['calendar'][0]['end_date']) != ('20261212','20270411'):
            raise ValueError('Review season dates')
        if any(r['service_id']=='Saison' and '20261212' <= r['date'] <= '20270411' for r in read('calendar_dates')):
            raise ValueError('Review season exceptions')
    # Only use segments with two or more identical timed calls in one
    # Transdev trip and one municipal row. Never equate Centre with Cinéma.
    from datetime import date, timedelta
    import json
    from collections import defaultdict
    schedule = json.loads((Path(__file__).resolve().parents[1] /
                           'data/staging/valloire-hiver-2026-2027.json').read_text())
    periods = {'Scolaires':'outside_school_holidays','Vacances scolaires':'school_holidays'}
    aliases = {'L’Archaz':"L'Archaz",'Serroz':'Place du Serroz'}
    calls = defaultdict(list)
    for r in data['stop_times']:
        calls[r['trip_id']].append(r)
    selected, times = [], []
    for trip in data['trips']:
        seq = sorted(calls[trip['trip_id']], key=lambda r:int(r['stop_sequence']))
        if trip['service_id'] == 'Saison':
            selected.append(trip)
            times.extend(seq)
            continue
        line = {'3A':'H3','3B':'H4'}.get(trip['route_id'])
        if not line or trip['service_id'] not in periods:
            continue
        for pattern in schedule['patterns']:
            if pattern['line'] != line or pattern.get('calendar') != periods[trip['service_id']]:
                continue
            for row in pattern['publishedRows']:
                expected = [(aliases.get(s,s), t) for s,t in zip(pattern['stops'],row)]
                # Match actual published GTFS calls against municipal frequency windows.
                # Only expand the unambiguous H3 school outbound segment.
                candidates = [expected]
                if line == 'H3' and trip['service_id'] == 'Scolaires' and expected[:2] == [('Cinéma','08:40'),("L'Archaz",'08:52')]:
                    for offset in range(40, 481, 40):
                        def shift(t):
                            h,m = map(int,t.split(':'))
                            n = h*60+m+offset
                            return f'{n//60:02d}:{n%60:02d}'
                        candidates.append([(stop,shift(t)) for stop,t in expected[:2]])
                if line == 'H4' and trip['service_id'] == 'Scolaires' and expected[0] == ('Cinéma','09:02'):
                    for offset in range(40, 481, 40):
                        shifted = []
                        for stop,t in expected[1:]:
                            h,m = map(int,t.split(':'))
                            n = h*60+m+offset
                            shifted.append((stop,f'{n//60:02d}:{n%60:02d}'))
                        candidates.append(shifted)
                if line == 'H3' and trip['service_id'] == 'Vacances scolaires' and expected[0] == ('Cinéma','08:50'):
                    for offset in range(30, 481, 30):
                        shifted = []
                        for stop,t in expected[1:]:
                            h,m = map(int,t.split(':'))
                            n = h*60+m+offset
                            shifted.append((stop,f'{n//60:02d}:{n%60:02d}'))
                        candidates.append(shifted)
                hits = []
                if line == 'H4' and trip['service_id'] == 'Vacances scolaires' and expected[0] == ('Cinéma','08:40'):
                    for offset in range(20, 521, 20):
                        shifted = []
                        for stop,t in expected[1:3]:
                            h,m = map(int,t.split(':'))
                            n = h*60+m+offset
                            shifted.append((stop,f'{n//60:02d}:{n%60:02d}'))
                        candidates.append(shifted)
                for candidate in candidates:
                    matched = [i for i,r in enumerate(seq) if (r['stop_id'],r['departure_time'][:5]) in candidate]
                    if len(matched) >= 2:
                        hits = matched
                        break
                if len(hits) >= 2:
                    if trip in selected:
                        raise ValueError('Ambiguous trip')
                    selected.append(dict(trip,trip_headsign=seq[hits[-1]]['stop_id']))
                    times.extend(seq[hits[0]:hits[-1]+1])
    data['trips'], data['stop_times'] = selected, times
    data['calendar_dates'] = []
    day = date.fromisoformat(schedule['validFrom'])
    while day <= date.fromisoformat(schedule['validTo']):
        holiday = any(a <= day.isoformat() <= b for a,b in schedule['schoolHolidayPeriods'])
        data['calendar_dates'].append(dict(service_id='Vacances scolaires' if holiday else 'Scolaires',
                                           date=day.strftime('%Y%m%d'),exception_type='1'))
        day += timedelta(days=1)
    for table, field, parent in [('routes','route_id','trips'), ('shapes','shape_id','trips'),
                                 ('stop_times','trip_id','trips'), ('stops','stop_id','stop_times')]:
        ids = {r[field] for r in data[parent]}
        data[table] = [r for r in data[table] if r[field] in ids]
        if {r[field] for r in data[table]} != ids:
            raise ValueError(field)
    if {r['route_short_name'] for r in data['routes']} != {'H1','H2','H3','H4','H5','H6'}:
        raise ValueError('Review routes')
    with zipfile.ZipFile(target,'w') as z:
        for name, rows in data.items():
            buf = io.StringIO()
            writer = csv.DictWriter(buf, fieldnames=rows[0].keys())
            writer.writeheader()
            writer.writerows(rows)
            z.writestr(zipfile.ZipInfo(name+'.txt'), buf.getvalue(), zipfile.ZIP_DEFLATED)
            print(name,len(rows))


if __name__ == '__main__':
    build(sys.argv[1], Path(__file__).resolve().parents[1]/'data/gtfs/valloire-hiver.zip')
