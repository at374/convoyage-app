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
    data['trips'] = [r for r in data['trips'] if r['service_id']=='Saison']
    for table, field, parent in [('routes','route_id','trips'), ('shapes','shape_id','trips'),
                                 ('stop_times','trip_id','trips'), ('stops','stop_id','stop_times')]:
        ids = {r[field] for r in data[parent]}
        data[table] = [r for r in data[table] if r[field] in ids]
        if {r[field] for r in data[table]} != ids:
            raise ValueError(field)
    if {r['route_short_name'] for r in data['routes']} != {'H1','H2','H5','H6'}:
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
