"""Extract the S82/S83 winter services from the regional tourism GTFS."""
import csv
import io
import sys
from datetime import date, timedelta
from pathlib import Path
from runpy import run_path
from zipfile import ZipFile

write_table = run_path(str(Path(__file__).with_name('build-plagne-altitude.py')))['write_table']
FIRST = date(2026, 12, 1)
LAST = date(2027, 5, 2)
WEEKDAYS = ('monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday')


def build(source, output, lines=('S82', 'S83'), first=FIRST, last=LAST, weekdays=range(7), stop_filter=None):
    with ZipFile(source) as feed:
        def rows(table):
            with feed.open(table + '.txt') as file:
                return list(csv.DictReader(io.TextIOWrapper(file, encoding='utf-8-sig')))

        routes = [row for row in rows('routes') if row['route_short_name'] in lines]
        route_ids = {row['route_id'] for row in routes}
        trips = [row for row in rows('trips') if row['route_id'] in route_ids]
        trip_ids = {row['trip_id'] for row in trips}
        times = [row for row in rows('stop_times') if row['trip_id'] in trip_ids]
        if stop_filter is not None:
            calls = {}
            for row in times:
                calls.setdefault(row['trip_id'], []).append(row)
            trips = [row for row in trips if stop_filter(calls.get(row['trip_id'], []))]
        services = {row['service_id'] for row in trips}
        calendars = {row['service_id']: row for row in rows('calendar') if row['service_id'] in services}
        exceptions = {(row['service_id'], row['date']): row['exception_type']
                      for row in rows('calendar_dates') if row['service_id'] in services}
        dates = []
        for offset in range((last - first).days + 1):
            day = first + timedelta(days=offset)
            if day.weekday() not in weekdays:
                continue
            key = day.strftime('%Y%m%d')
            for service in sorted(services):
                calendar = calendars.get(service)
                active = (calendar and calendar['start_date'] <= key <= calendar['end_date']
                          and calendar[WEEKDAYS[day.weekday()]] == '1')
                exception = exceptions.get((service, key))
                if exception == '1' or (exception is None and active):
                    dates.append((service, key, 1))

        active_services = {service for service, _, _ in dates}
        trips = [row for row in trips if row['service_id'] in active_services]
        trip_ids = {row['trip_id'] for row in trips}
        times = [row for row in times if row['trip_id'] in trip_ids]
        stop_ids = {row['stop_id'] for row in times}
        stops = [row for row in rows('stops') if row['stop_id'] in stop_ids]
        agency_ids = {row['agency_id'] for row in routes}
        agencies = [row for row in rows('agency') if row['agency_id'] in agency_ids]

    with ZipFile(output, 'w') as archive:
        for name, data, header in (
            ('agency', agencies, 'agency_id,agency_name,agency_url,agency_timezone'),
            ('routes', routes, 'route_id,agency_id,route_short_name,route_long_name,route_type'),
            ('stops', stops, 'stop_id,stop_name,stop_lat,stop_lon'),
            ('trips', trips, 'route_id,service_id,trip_id,trip_headsign,direction_id,wheelchair_accessible'),
            ('stop_times', times, 'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type'),
        ):
            fields = header.split(',')
            write_table(archive, name, header, ([row[field] for field in fields] for row in data))
        write_table(archive, 'calendar_dates', 'service_id,date,exception_type', dates)


if __name__ == '__main__':
    build(sys.argv[1], sys.argv[2])
