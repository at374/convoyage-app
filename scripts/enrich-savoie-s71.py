"""Add published regional S71 stops to matching scheduled journeys."""
import sys
from datetime import date
from runpy import run_path
from zipfile import ZipFile
from io import TextIOWrapper
import csv
build = run_path('scripts/build-savoie-s82-s83.py')['build']
build(sys.argv[1], '/tmp/s71.zip', ('S71',), date(2026, 12, 12), date(2027, 4, 24))
from collections import defaultdict
def calls_by_trip(path):
    with ZipFile(path) as archive, archive.open('stop_times.txt') as table:
        calls = defaultdict(list)
        for row in csv.DictReader(TextIOWrapper(table, encoding='utf-8-sig')):
            calls[row['trip_id']].append(row)
        return {trip: sorted(rows, key=lambda row: int(row['stop_sequence'])) for trip, rows in calls.items()}
aliases = {'aime': '102425', 'centre': '102428', 'bellecote': '102426', 'aime2000': '102408',
           'belleplagne': '102427', 'plagne1800-bas': '102436'}
target_names = ('Village', 'Soleil')
original = calls_by_trip(sys.argv[2])
regional = calls_by_trip('/tmp/s71.zip')
def service_days(path):
    from datetime import timedelta
    with ZipFile(path) as archive:
        def table(name):
            filename = name + '.txt'
            if filename not in archive.namelist():
                return []
            with archive.open(filename) as file:
                return list(csv.DictReader(TextIOWrapper(file, encoding='utf-8-sig')))
        active = defaultdict(set)
        weekdays = ('monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday')
        for row in table('calendar'):
            day = date.fromisoformat(row['start_date'])
            end = date.fromisoformat(row['end_date'])
            while day <= end:
                if row[weekdays[day.weekday()]] == '1':
                    active[row['service_id']].add(day.strftime('%Y%m%d'))
                day += timedelta(days=1)
        for row in table('calendar_dates'):
            days = active[row['service_id']]
            if row['exception_type'] == '1':
                days.add(row['date'])
            else:
                days.discard(row['date'])
        return {row['trip_id']: active[row['service_id']] for row in table('trips')}
original_days = service_days(sys.argv[2])
regional_days = service_days('/tmp/s71.zip')

import json

def read(archive, name):
    with archive.open(name + '.txt') as table:
        reader = csv.DictReader(TextIOWrapper(table, encoding='utf-8-sig'))
        return reader.fieldnames, list(reader)

with ZipFile('/tmp/s71.zip') as source, ZipFile(sys.argv[2]) as base:
    _, source_stops = read(source, 'stops')
    candidates = {row['stop_id']: row for row in source_stops
                  if any(name in row['stop_name'] for name in target_names)}
    stop_fields, stops = read(base, 'stops')
    time_fields, _ = read(base, 'stop_times')
    added = set()
    changed = []
    output = []
    for trip, calls in original.items():
        # Accept previously enriched regional stop IDs on subsequent runs.
        def anchor_id(stop_id):
            if stop_id in aliases:
                return aliases[stop_id]
            parts = stop_id.split(':')
            return parts[3] if len(parts) > 3 else None
        anchors = [(anchor_id(row['stop_id']), row['departure_time']) for row in calls]
        if any(stop_id is None for stop_id, _ in anchors):
            output.extend(dict(row, stop_sequence=i) for i, row in enumerate(calls, 1))
            continue
        options = []
        for other, candidate in regional.items():
            if not original_days[trip] or not original_days[trip] <= regional_days[other]:
                continue
            keys = [(row['stop_id'].split(':')[3], row['departure_time']) for row in candidate]
            # The operator's Sunday timetable includes Plagne 1800 Bas even
            # when the corresponding regional journey omits that call.
            sunday = trip in {f's71-{n}' for n in range(13, 18)}
            optional = {i for i, anchor in enumerate(anchors)
                        if sunday and anchor[0] == '102436' and anchor not in keys}
            if any(keys.count(anchor) != 1 for i, anchor in enumerate(anchors) if i not in optional):
                continue
            indices = [keys.index(anchor) if i not in optional else None
                       for i, anchor in enumerate(anchors)]
            matched = [index for index in indices if index is not None]
            if any(left >= right for left, right in zip(matched, matched[1:])):
                continue
            inserts = [[row for row in candidate[left+1:right] if row['stop_id'] in candidates
                        and row['pickup_type'] in ('0', '1') and row['drop_off_type'] in ('0', '1')
                        and calls[i]['departure_time'] <= row['arrival_time'] <= row['departure_time'] <= calls[i+1]['arrival_time']]
                       if left is not None and right is not None else []
                       for i, (left, right) in enumerate(zip(indices, indices[1:]))]
            # Several regional trip IDs may describe the same published service.
            # Accept only when every compatible candidate agrees on the inserted calls,
            # including cases where one candidate contains no additional stop.
            options.append(inserts)
        signatures = {tuple(tuple((row['stop_id'], row['arrival_time'], row['departure_time'],
                                  row['pickup_type'], row['drop_off_type']) for row in group)
                            for group in option) for option in options}
        if len(signatures) == 1 and any(options[0]):
            changed.append(trip)
            expanded = []
            for row, inserts in zip(calls[:-1], options[0]):
                expanded.append(row)
                for insert in inserts:
                    added.add(insert['stop_id'])
                    expanded.append(dict(insert, trip_id=trip))
            calls = expanded + calls[-1:]
        output.extend(dict(row, stop_sequence=i) for i, row in enumerate(calls, 1))
    existing_stop_ids = {row['stop_id'] for row in stops}
    added -= existing_stop_ids
    writer = run_path('scripts/build-plagne-altitude.py')['write_table']
    with ZipFile(sys.argv[3], 'w') as archive:
        for name in base.namelist():
            if name not in ('stops.txt', 'stop_times.txt'):
                archive.writestr(name, base.read(name))
        writer(archive, 'stops', ','.join(stop_fields), ([row[k] for k in stop_fields] for row in stops + [candidates[k] for k in sorted(added)]))
        writer(archive, 'stop_times', ','.join(time_fields), ([row[k] for k in time_fields] for row in output))
    print('S71_ENRICHED', json.dumps({'trips': changed, 'stops': len(stops)+len(added), 'added': sorted(added)}))
