"""Extract regular S63 winter departures corroborated by the published timetable.

Source: https://www.valthorens.com/app/uploads/2026/11/ligne-s63-moutiers-val-thorens-hiver-26-27.pdf
"""
import csv
import io
import sys
from datetime import date
from pathlib import Path
from runpy import run_path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

helpers = run_path(str(Path(__file__).with_name('build-savoie-s82-s83.py')))
build, write_table = helpers['build'], helpers['write_table']
# Omit departures advertised as reservation-only and verify the full route endpoints.
UP = set('06:00 07:00 07:50 08:00 09:30 11:00 11:25 11:30 12:30 13:15 13:30 13:50 14:15 15:00 15:25 16:00 16:25 17:00 17:20 18:30 18:45 19:00'.split())
DOWN = set('05:25 06:40 06:45 07:45 08:00 08:15 08:45 09:15 09:40 11:15 11:30 11:45 12:30 13:15 13:30 13:45 15:00 15:10 15:40 15:50 16:30 17:20 17:30 18:30'.split())


def extract(source, output):
    with TemporaryDirectory() as tmp:
        intermediate = Path(tmp) / 'regional.zip'
        build(source, intermediate, ('S63',), date(2026, 12, 19), date(2027, 5, 2))
        with ZipFile(intermediate) as feed:
            def read(table):
                return list(csv.reader(io.StringIO(feed.read(table + '.txt').decode())))
            calls = {}
            for row in read('stop_times')[1:]:
                calls.setdefault(row[0], []).append(row)
            keep = set()
            for trip, stops in calls.items():
                ordered = sorted(stops, key=lambda row: int(row[4]))
                first, last = ordered[0], ordered[-1]
                endpoints = first[3].split(':')[1], last[3].split(':')[1]
                departure = first[2][:5]
                if endpoints == ('73181', '73257') and '102037:' in last[3] and departure in UP:
                    keep.add(trip)
                if (endpoints == ('73257', '73181') and '102037:' in first[3] and departure in DOWN
                        and not (first[2][:5] == '05:25' and last[1][:5] != '06:40')):
                    keep.add(trip)
            trips = read('trips')
            times = read('stop_times')
            times = [times[0], *(row for row in times[1:] if row[0] in keep)]
            trips = [trips[0], *(row for row in trips[1:] if row[2] in keep)]
            dates = read('calendar_dates')
            # The 05:25 departure is regular only on Saturdays.
            for row in trips[1:]:
                if min(calls[row[2]], key=lambda call: int(call[4]))[2][:5] == '05:25':
                    row[1] += '-saturday'
            stop_ids = {row[3] for row in times[1:]}
            stops = read('stops')
            with ZipFile(output, 'w') as archive:
                for table in ('agency', 'routes'):
                    archive.writestr(table + '.txt', feed.read(table + '.txt'))
                write_table(archive, 'trips', ','.join(trips[0]), trips[1:])
                write_table(archive, 'stop_times', ','.join(times[0]), times[1:])
                write_table(archive, 'stops', ','.join(stops[0]), (row for row in stops[1:] if row[0] in stop_ids))
                active = {row[1] for row in trips[1:]}
                calendar = [row for row in dates[1:] if row[0] in active]
                calendar.extend((service + '-saturday', day, flag) for service, day, flag in dates[1:]
                                if service + '-saturday' in active and date.fromisoformat(day).weekday() == 5)
                write_table(archive, 'calendar_dates', ','.join(dates[0]), calendar)


if __name__ == '__main__':
    extract(sys.argv[1], sys.argv[2])
