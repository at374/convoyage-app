#!/usr/bin/env python3
"""Convertit en heure française un GTFS publié en heure UTC (FlixBus, Trenitalia France).

29/12/2026 : les moteurs de l'application lisent les heures comme des heures locales ; sans conversion,
un car parti d'Annecy à 08:05 était affiché à 07:05. Un fichier déjà en heure locale est rendu tel quel.
Usage : python3 scripts/gtfs_heure_paris.py fichier.zip [...]
"""
import csv
import datetime
import hashlib
import io
import json
import os
import sys
import zipfile
from zoneinfo import ZoneInfo

PARIS = ZoneInfo('Europe/Paris')
DAYS = ('monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday')
UTC_NAMES = {'UTC', 'Etc/UTC', 'GMT', 'Etc/GMT'}


def day(text):
    return datetime.datetime.strptime(text.strip(), '%Y%m%d').date()


def offset(date):
    noon = datetime.datetime(date.year, date.month, date.day, 12, tzinfo=datetime.timezone.utc)
    return int(noon.astimezone(PARIS).utcoffset().total_seconds())


def shifted(value, seconds):
    if not value.strip():
        return value
    h, m, s = (int(x) for x in value.strip().split(':'))
    total = h * 3600 + m * 60 + s + seconds
    return '%02d:%02d:%02d' % (total // 3600, total % 3600 // 60, total % 60)


def vers_heure_paris(data):
    """Octets d'un zip GTFS -> octets du même GTFS en heure de Paris."""
    with zipfile.ZipFile(io.BytesIO(data)) as source:
        def read(name):
            if name not in source.namelist():
                return [], []
            reader = csv.DictReader(io.TextIOWrapper(source.open(name), 'utf-8-sig', newline=''))
            return list(reader.fieldnames or []), list(reader)

        afields, agencies = read('agency.txt')
        if not agencies or not all(a.get('agency_timezone', '').strip() in UTC_NAMES for a in agencies):
            return data
        tfields, trips = read('trips.txt')
        sfields, times = read('stop_times.txt')
        cfields, calendar = read('calendar.txt')
        dfields, exceptions = read('calendar_dates.txt')
        ffields, frequencies = read('frequencies.txt')

        active = {}
        for row in calendar:
            date, end = day(row['start_date']), day(row['end_date'])
            while date <= end:
                if row[DAYS[date.weekday()]] == '1':
                    active.setdefault(row['service_id'], set()).add(date)
                date += datetime.timedelta(days=1)
        for row in exceptions:
            dates = active.setdefault(row['service_id'], set())
            (dates.add if row['exception_type'] == '1' else dates.discard)(day(row['date']))

        offsets = {service: sorted({offset(d) for d in dates}) or [3600] for service, dates in active.items()}
        # Un service à cheval sur le changement d'heure est coupé en deux : un par décalage.
        split = {service for service, values in offsets.items() if len(values) > 1}
        if split:
            calendar = [r for r in calendar if r['service_id'] not in split]
            exceptions = [r for r in exceptions if r['service_id'] not in split]
            dfields = dfields or ['service_id', 'date', 'exception_type']
            for service in sorted(split):
                for value in offsets[service]:
                    exceptions += [{'service_id': '%s~%d' % (service, value), 'date': d.strftime('%Y%m%d'),
                                    'exception_type': '1'} for d in sorted(active[service]) if offset(d) == value]

        by_trip = {}
        for row in times:
            by_trip.setdefault(row['trip_id'], []).append(row)
        new_trips, new_times, new_frequencies = [], [], []
        for trip in trips:
            service = trip['service_id']
            values = offsets.get(service, [3600])
            for index, value in enumerate(values):
                copy = dict(trip)
                if service in split:
                    copy['service_id'] = '%s~%d' % (service, value)
                    if index:
                        copy['trip_id'] = '%s~%d' % (trip['trip_id'], value)
                new_trips.append(copy)
                for row in by_trip.get(trip['trip_id'], []):
                    new_times.append(dict(row, trip_id=copy['trip_id'],
                                          arrival_time=shifted(row['arrival_time'], value),
                                          departure_time=shifted(row['departure_time'], value)))
                for row in frequencies:
                    if row['trip_id'] == trip['trip_id']:
                        new_frequencies.append(dict(row, trip_id=copy['trip_id'],
                                                    start_time=shifted(row['start_time'], value),
                                                    end_time=shifted(row['end_time'], value)))
        for agency in agencies:
            agency['agency_timezone'] = 'Europe/Paris'
        tables = {'agency.txt': (afields, agencies), 'trips.txt': (tfields, new_trips),
                  'stop_times.txt': (sfields, new_times)}
        if calendar or 'calendar.txt' in source.namelist():
            tables['calendar.txt'] = (cfields, calendar)
        if exceptions:
            tables['calendar_dates.txt'] = (dfields, exceptions)
        if frequencies:
            tables['frequencies.txt'] = (ffields, new_frequencies)

        output = io.BytesIO()
        with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED) as target:
            for name in list(source.namelist()) + [n for n in tables if n not in source.namelist()]:
                if name not in tables:
                    target.writestr(name, source.read(name))
                    continue
                text = io.StringIO()
                writer = csv.DictWriter(text, fieldnames=tables[name][0], extrasaction='ignore', lineterminator='\n')
                writer.writeheader()
                writer.writerows(tables[name][1])
                target.writestr(name, text.getvalue())
        return output.getvalue()


def main(paths):
    for path in paths:
        with open(path, 'rb') as f:
            before = f.read()
        data = vers_heure_paris(before)
        if data == before:
            print(path, 'inchangé')
            continue
        with open(path, 'wb') as f:
            f.write(data)
        digest = {'sha256': hashlib.sha256(data).hexdigest(), 'bytes': len(data)}
        # Empreintes des manifestes à côté du fichier.
        if os.path.exists(path + '.json'):
            with open(path + '.json', encoding='utf-8') as f:
                meta = json.load(f)
            meta.update(digest)
            with open(path + '.json', 'w', encoding='utf-8') as f:
                json.dump(meta, f, ensure_ascii=False, indent=2)
        manifest = os.path.join(os.path.dirname(path), 'manifest.json')
        if os.path.exists(manifest):
            with open(manifest, encoding='utf-8') as f:
                meta = json.load(f)
            entry = next((e for e in meta.get('networks', {}).values() if e.get('file') == os.path.basename(path)), None)
            if entry:
                entry.update(digest)
                with open(manifest, 'w', encoding='utf-8') as f:
                    json.dump(meta, f, ensure_ascii=False, indent=1)
        print(path, 'converti')


if __name__ == '__main__':
    main(sys.argv[1:])
