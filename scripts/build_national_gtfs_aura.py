#!/usr/bin/env python3
"""Build a bounded geographic GTFS slice from an already downloaded official operator archive.
No timetable or ticket price is generated. Run on server/CI, not Android.
"""
import argparse
from datetime import date, datetime, timedelta
import hashlib
import io
import json
import os
import sys
import zipfile
from zoneinfo import ZoneInfo

sys.path.insert(0, os.path.dirname(__file__))
from build_regional_gtfs import filter_by_bounds, read_table, validate
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gtfs_heure_paris import vers_heure_paris

REGIONS = {
    'aura': (44.0, 3.6, 46.7, 7.4),
    'paris-lyon': (45.55, 2.15, 49.05, 5.45),
    'lyon-marseille': (43.10, 3.65, 46.15, 5.85),
    'paris-marseille': (43.10, 2.15, 49.05, 5.85),
    'marseille-toulouse': (43.05, 1.25, 44.25, 5.65),
    'toulouse-bordeaux': (43.35, -0.85, 45.05, 1.65),
    # 29/12/2026 : filet pour tout le reste de la métropole (Ouest, Nord, Est, Centre, Côte d'Azur).
    'france': (41.3, -5.2, 51.15, 9.6),
}
OPERATORS = ('sncf', 'blablacarBus', 'flixbus', 'alsa')
# BlaBlaCar Bus publishes a rolling booking window, shorter than a week around
# New Year (31/12/2026). The refresh is daily: rejecting it only froze older data.
MINIMUM_VALIDITY_DAYS = {'sncf': 30, 'blablacarBus': 2, 'flixbus': 30, 'alsa': 14}
MAX_OUTPUT = 12 * 1024 * 1024


def last_service_date(archive):
    _, trips = read_table(archive, 'trips.txt')
    services = {trip['service_id'] for trip in trips}
    _, exceptions = read_table(archive, 'calendar_dates.txt')
    added = []
    removed = set()
    for row in exceptions:
        service = row['service_id']
        if service in services:
            day = date.fromisoformat(row['date'])
            if row['exception_type'] == '1':
                added.append(day)
            elif row['exception_type'] == '2':
                removed.add((service, day))

    last = max(added, default=date.min)
    _, calendar = read_table(archive, 'calendar.txt')
    weekdays = ('monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday')
    week = timedelta(days=7)
    for row in calendar:
        service = row['service_id']
        if service not in services:
            continue
        start, end = date.fromisoformat(row['start_date']), date.fromisoformat(row['end_date'])
        for index, weekday in enumerate(weekdays):
            if row.get(weekday) != '1':
                continue
            day = end - timedelta(days=(end.weekday() - index) % 7)
            while day >= start and day > last and (service, day) in removed:
                day -= week
            if day >= start:
                last = max(last, day)
    return last if last != date.min else None


def in_france_side(lat, lon):
    """Approximation of the Franco-Spanish border (Pyrenees), metropolitan France only."""
    if not (41.3 <= lat <= 51.15 and -5.2 <= lon <= 9.6):
        return False
    return ((lon >= -1.78 and lat >= 43.36) or (lon >= -1.2 and lat >= 43.0) or
            (lon >= 0.5 and lat >= 42.8) or (lon >= 1.75 and lat >= 42.5) or (lon >= 2.6 and lat >= 42.44))


def keep_trips_touching_france(source):
    from build_regional_gtfs import write_table
    _, stops = read_table(source, 'stops.txt')
    french = set()
    for stop in stops:
        try:
            if in_france_side(float(stop.get('stop_lat') or 'nan'), float(stop.get('stop_lon') or 'nan')):
                french.add(stop['stop_id'])
        except (TypeError, ValueError, KeyError):
            pass
    fields_times, times = read_table(source, 'stop_times.txt')
    keep = {row['trip_id'] for row in times if row['stop_id'] in french}
    if not keep:
        raise SystemExit('No ALSA trip serves a French stop')
    filtered = io.BytesIO()
    with zipfile.ZipFile(filtered, 'w', zipfile.ZIP_DEFLATED) as safe:
        for name in source.namelist():
            if name == 'stop_times.txt':
                write_table(safe, name, fields_times, [row for row in times if row['trip_id'] in keep])
            elif name == 'trips.txt':
                fields, rows = read_table(source, name)
                write_table(safe, name, fields, [row for row in rows if row['trip_id'] in keep])
            elif not name.endswith('/'):
                safe.writestr(name, source.read(name))
    filtered.seek(0)
    return zipfile.ZipFile(filtered)


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--input', required=True, help='Official GTFS archive downloaded server-side')
    p.add_argument('--operator', required=True, choices=OPERATORS)
    p.add_argument('--region', choices=REGIONS, default='aura')
    p.add_argument('--out', default='data/gtfs')
    p.add_argument('--source-url', required=True, help='Provenance URL of the official archive')
    args = p.parse_args()
    bounds = REGIONS[args.region]
    complete_trips = args.region in ('paris-marseille', 'marseille-toulouse', 'toulouse-bordeaux', 'france')
    filter_spec = {'bounds': bounds, 'keep_complete_trips': complete_trips}
    if not args.source_url.startswith('https://'):
        p.error('Official HTTPS provenance URL required')
    if not zipfile.is_zipfile(args.input):
        p.error('Invalid source ZIP')
    excluded_detour_count = 0
    with zipfile.ZipFile(args.input) as source:
        entries = source.infolist()
        names = [item.filename for item in entries]
        if len(entries) > 2000 or len(names) != len(set(names)):
            raise SystemExit('Unsafe GTFS archive: too many or duplicate entries')
        if any(item.flag_bits & 1 or item.filename.startswith('/') or
               '..' in item.filename.split('/') for item in entries):
            raise SystemExit('Unsafe GTFS archive: encrypted or traversing entry')
        if sum(item.file_size for item in entries) > 1024 * 1024 * 1024:
            raise SystemExit('GTFS archive expands beyond 1 GiB safety limit')
        validate(source)
        if args.operator == 'alsa':
            # 02/01/2027 : le GTFS ALSA couvre surtout l'Espagne ; le rectangle « France » contient aussi le nord de
            # l'Espagne. On ne garde que les courses qui desservent au moins un arrêt côté français (entières).
            source = keep_trips_touching_france(source)
        if complete_trips:
            data, info = filter_by_bounds(source, filter_spec)
        else:
            # Reject an archive with stops outside the area between two retained stops:
            # removing intermediate stops would falsely present an out-of-area detour as local.
            _, stops = read_table(source, 'stops.txt')
            inside = set()
            for stop in stops:
                try:
                    lat, lon = float(stop.get('stop_lat') or 'nan'), float(stop.get('stop_lon') or 'nan')
                    if bounds[0] <= lat <= bounds[2] and bounds[1] <= lon <= bounds[3]:
                        inside.add(stop['stop_id'])
                except (TypeError, ValueError, KeyError):
                    pass
            _, times = read_table(source, 'stop_times.txt')
            by_trip = {}
            for row in times:
                by_trip.setdefault(row['trip_id'], []).append(row)
            detours = set()
            for trip_id, rows in by_trip.items():
                ordered = sorted(rows, key=lambda row: int(row['stop_sequence']))
                positions = [i for i, row in enumerate(ordered) if row['stop_id'] in inside]
                if len(positions) >= 2 and any(ordered[i]['stop_id'] not in inside
                        for i in range(positions[0], positions[-1] + 1)):
                    detours.add(trip_id)
            excluded_detour_count = len(detours)
            if detours:
                from build_regional_gtfs import write_table
                filtered = io.BytesIO()
                with zipfile.ZipFile(filtered, 'w', zipfile.ZIP_DEFLATED) as safe:
                    for name in source.namelist():
                        if name == 'stop_times.txt':
                            fields, rows = read_table(source, name)
                            write_table(safe, name, fields, [row for row in rows if row['trip_id'] not in detours])
                        elif name == 'trips.txt':
                            fields, rows = read_table(source, name)
                            write_table(safe, name, fields, [row for row in rows if row['trip_id'] not in detours])
                        elif not name.endswith('/'):
                            safe.writestr(name, source.read(name))
                filtered.seek(0)
                with zipfile.ZipFile(filtered) as safe:
                    data, info = filter_by_bounds(safe, filter_spec)
            else:
                data, info = filter_by_bounds(source, filter_spec)
    if data is None:
        raise SystemExit('No trips in selected area: ' + str(info))
    if len(data) > MAX_OUTPUT:
        raise SystemExit('Regional slice exceeds 12 MiB; split by corridor before publishing')
    with zipfile.ZipFile(io.BytesIO(data)) as check:
        validate(check)
        last_day = last_service_date(check)
        today = datetime.now(ZoneInfo('Europe/Paris')).date()
        minimum_days = MINIMUM_VALIDITY_DAYS[args.operator]
        if last_day is None or last_day < today + timedelta(days=minimum_days):
            raise SystemExit(
                f'{args.region} GTFS has fewer than {minimum_days} days of timetable validity'
            )
        horizon_days = (last_day - today).days
        info['lastServiceDate'] = last_day.isoformat()
        info['minimumValidityDays'] = minimum_days
        info['validityHorizonDays'] = horizon_days
        # 02/01/2027 (ALSA) : on note si le flux officiel publie des tarifs GTFS ; aucun prix n'est déduit sinon.
        info['fareFiles'] = sorted(n for n in check.namelist() if n in (
            'fare_attributes.txt', 'fare_rules.txt', 'fare_products.txt', 'fare_leg_rules.txt'))
        info['validityWarning'] = (
            'Rolling booking window: refresh before the recorded last service date'
            if horizon_days < 30 else None
        )
    data = vers_heure_paris(data)
    os.makedirs(args.out, exist_ok=True)
    name = 'national-' + args.operator + '-' + args.region + '.zip'
    target = os.path.join(args.out, name)
    with open(target, 'wb') as output:
        output.write(data)
    result = {'operator': args.operator, 'file': name, 'sha256': hashlib.sha256(data).hexdigest(),
              'bytes': len(data), 'bounds': bounds, 'source': args.source_url,
              'scope': 'Static GTFS slice for ' + args.region + '; no live ticket prices or seat availability',
              'excludedOutOfRegionDetourTrips': excluded_detour_count,
              'keepsCompleteTrips': complete_trips,
              'details': info}
    with open(target + '.json', 'w', encoding='utf-8') as output:
        json.dump(result, output, ensure_ascii=False, indent=2)
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
