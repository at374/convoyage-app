"""Extend the regular Alti 21 weekend timetable into 2027 per the Arlysère sheet."""
import csv
import sys
from datetime import date, timedelta
from io import TextIOWrapper
from pathlib import Path
from runpy import run_path
from zipfile import ZipFile

write_table = run_path(str(Path(__file__).with_name('build-plagne-altitude.py')))['write_table']
ROUTE_ID = 'ARLYSERE:Line:58:LOC'
# The Saturday columns publish the same four schedules as winter Sundays.
REFERENCE_DAY = '20261219'
EXPECTED = {('10:45:00', '11:23:00'), ('18:35:00', '19:13:00'),
            ('08:30:00', '09:15:00'), ('17:20:00', '18:00:00')}

EXTRA = {('07:25:00', '08:03:00'), ('13:00:00', '13:38:00'), ('16:30:00', '17:08:00'),
         ('06:35:00', '07:20:00'), ('11:45:00', '12:30:00'), ('14:00:00', '14:40:00')}

VACATION = {('08:15:00', '08:53:00'), ('18:35:00', '19:13:00'),
            ('07:15:00', '07:55:00'), ('16:25:00', '17:05:00')}

def build(source, destination):
    with ZipFile(source) as archive:
        def read(name):
            with archive.open(name + '.txt') as table:
                return list(csv.DictReader(TextIOWrapper(table, encoding='utf-8-sig')))
        services = {row['service_id'] for row in read('calendar')
                    if row['start_date'] <= REFERENCE_DAY <= row['end_date'] and row['saturday'] == '1'}
        for row in read('calendar_dates'):
            if row['date'] == REFERENCE_DAY:
                if row['exception_type'] == '1':
                    services.add(row['service_id'])
                else:
                    services.discard(row['service_id'])
        vacation_day = '20261221'
        vacation_services = {row['service_id'] for row in read('calendar')
                             if row['start_date'] <= vacation_day <= row['end_date'] and row['monday'] == '1'}
        for row in read('calendar_dates'):
            if row['date'] == vacation_day:
                if row['exception_type'] == '1':
                    vacation_services.add(row['service_id'])
                else:
                    vacation_services.discard(row['service_id'])
        school_reference = [date(2026, 12, 7) + timedelta(days=i) for i in range(5)]
        school_services = {}
        for reference in school_reference:
            key = reference.strftime('%Y%m%d')
            weekday = reference.strftime('%A').lower()
            active = {row['service_id'] for row in read('calendar')
                      if row['start_date'] <= key <= row['end_date'] and row[weekday] == '1'}
            for row in read('calendar_dates'):
                if row['date'] == key:
                    if row['exception_type'] == '1':
                        active.add(row['service_id'])
                    else:
                        active.discard(row['service_id'])
            school_services[reference.weekday()] = active
        route = next(row for row in read('routes') if row['route_id'] == ROUTE_ID)
        agency = next(row for row in read('agency') if row['agency_id'] == route['agency_id'])
        stops = {row['stop_id']: row for row in read('stops')}
        eligible = {row['trip_id']: row for row in read('trips')
                    if row['route_id'] == ROUTE_ID and row['service_id'] in services | vacation_services | set().union(*school_services.values())}
        calls = {trip: [] for trip in eligible}
        for row in read('stop_times'):
            if row['trip_id'] in calls:
                calls[row['trip_id']].append(row)
        selected = {}
        for trip, rows in calls.items():
            rows.sort(key=lambda row: int(row['stop_sequence']))
            for i, first in enumerate(rows):
                for last in rows[i + 1:]:
                    endpoints = [stops[row['stop_id']] for row in (first, last)]
                    if not (any(s['stop_id'].startswith('FR:73011:') and 'gare' in s['stop_name'].lower() for s in endpoints)
                            and any('capitaine bulle' in s['stop_name'].lower() for s in endpoints)):
                        continue
                    times = first['departure_time'], last['arrival_time']
                    for group, active, expected in (('weekend', services, EXPECTED | EXTRA), ('vacation', vacation_services, VACATION)):
                        if eligible[trip]['service_id'] not in active or times not in expected:
                            continue
                        key = (group, times)
                        if key in selected and selected[key] != trip:
                            raise ValueError(f'Ambiguous Sunday journey: {times}')
                        selected[key] = trip
        expected_keys = {('weekend', pair) for pair in EXPECTED | EXTRA} | {('vacation', pair) for pair in VACATION}
        if set(selected) != expected_keys:
            raise ValueError(f'Missing expected journeys: {expected_keys - set(selected)}')
        scheduled = []
        for (group, pair), trip in sorted(selected.items()):
            service = 'vacation' if group == 'vacation' else ('extra' if pair in EXTRA else 'regular')
            scheduled.append((trip, f'{trip}:{service}', service))
        first_school, last_school = date(2027, 1, 4), date(2027, 7, 2)
        school_exceptions = {
            date(2027, 3, 29), date(2027, 5, 6), date(2027, 5, 7), date(2027, 5, 17)
        }
        school_days = {weekday: [] for weekday in school_services}
        for offset in range((last_school - first_school).days + 1):
            day = first_school + timedelta(days=offset)
            if (day.weekday() < 5 and day not in school_exceptions
                    and not date(2027, 2, 13) <= day <= date(2027, 2, 28)
                    and not date(2027, 4, 10) <= day <= date(2027, 4, 25)):
                school_days[day.weekday()].append(day)
        for weekday, active in school_services.items():
            service = f'school-{weekday}'
            scheduled.extend((trip, f'{trip}:{service}', service)
                             for trip, row in sorted(eligible.items()) if row['service_id'] in active)
        vacation_days = [start + timedelta(days=offset)
                         for start in (date(2027, 2, 15), date(2027, 4, 12))
                         for offset in range(12) if offset % 7 < 5]
        extra_days = [date(2027, 2, 6) + timedelta(weeks=i) for i in range(5)]
        # The operator marks the Ascension bridge as a vacation day.
        vacation_days.append(date(2027, 5, 7))
        times = [dict(row, trip_id=key) for trip, key, _ in scheduled for row in calls[trip]]
        used = {row['stop_id'] for row in times}
        first, last = date(2027, 1, 3), date(2027, 4, 4)
        days = {first + timedelta(weeks=i) for i in range((last-first).days//7+1)}
        days.add(date(2027, 3, 29))
        first_saturday, last_saturday = date(2027, 1, 2), date(2027, 6, 26)
        holidays = {date(2027, 5, 1), date(2027, 5, 8)}
        days.update(day for i in range((last_saturday-first_saturday).days//7+1)
                    if (day := first_saturday + timedelta(weeks=i)) not in holidays)
        with ZipFile(destination, 'w') as output:
            for name, rows, header in (
                ('agency', [agency], 'agency_id,agency_name,agency_url,agency_timezone'),
                ('routes', [dict(route, route_short_name='21')], 'route_id,agency_id,route_short_name,route_long_name,route_type'),
                ('stops', [stops[key] for key in sorted(used)], 'stop_id,stop_name,stop_lat,stop_lon'),
                ('trips', [dict(eligible[trip], trip_id=key, service_id=service) for trip, key, service in scheduled], 'route_id,service_id,trip_id,trip_headsign,direction_id'),
                ('stop_times', times, 'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type'),
            ):
                keys = header.split(',')
                write_table(output, name, header, ([row.get(key, '') for key in keys] for row in rows))
            write_table(output, 'calendar_dates', 'service_id,date,exception_type',
                        [('regular', day.strftime('%Y%m%d'), 1) for day in sorted(days)] +
                        [('extra', day.strftime('%Y%m%d'), 1) for day in extra_days] +
                        [('vacation', day.strftime('%Y%m%d'), 1) for day in vacation_days] +
                        [(f'school-{weekday}', day.strftime('%Y%m%d'), 1)
                         for weekday, days in school_days.items() for day in days])

if __name__ == '__main__':
    build(sys.argv[1], sys.argv[2])
