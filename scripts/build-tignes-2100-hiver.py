"""Build the daily winter 2026–27 Tignes 2100 shuttle.

Timetable: https://public.tignes.net/TIGNES.NET/NAVETTES/TIGNES_2100_HIVER.pdf
Stop locations: Official Tignes GTFS.
"""
import sys
from pathlib import Path
from runpy import run_path
from zipfile import ZipFile

write_table = run_path(str(Path(__file__).with_name('build-plagne-altitude.py')))['write_table']
SOURCE = 'https://public.tignes.net/TIGNES.NET/NAVETTES/TIGNES_2100_HIVER.pdf'


# Only calls with published clock times are represented.
STOPS = [
    ('lavachet', 'Le Lavachet (4)', 45.471012, 6.914346),
    ('gare', 'Tignes 2100 – Gare routière (6)', 45.469638, 6.907286),
    ('motte', 'Val Claret – Grande Motte (12)', 45.453125, 6.898104),
    ('toviere', 'Tovière (1)', 45.468845, 6.907728),
]
# Asterisk: outside weekends. Times after midnight belong to the previous day.
TIMETABLES = (
    (('lavachet', 'gare', 'motte'), '''
06:30 06:35 06:45
07:00 07:05 07:15
07:30 07:35 07:45
08:00 08:05 08:15
08:15 08:20 08:30
21:00 21:05 21:15
21:15 21:20 21:30
21:30 21:35 21:45
22:00 22:05 22:15
22:15 22:20 22:30*
22:30 22:35 22:45
22:45 22:50 23:00*
23:00 23:05 23:15
23:15 23:20 23:30*
23:30 23:35 23:45
23:45 23:50 24:00*
24:15 24:20 24:30*
24:35 24:38 24:45
24:45 24:50 25:00*
25:15 25:20 25:30*
25:30 25:35 25:45
25:45 25:50 26:00*
26:35 26:38 26:45
27:00 27:05 27:15
27:30 27:35 27:45
28:00 28:05 28:15
29:05 29:10 29:15
29:30 29:35 29:45
'''),
    (('motte', 'toviere', 'lavachet'), '''
06:45 06:55 07:00
07:15 07:25 07:30
07:45 07:55 08:00
08:15 08:25 08:30
20:30 20:40 20:45
20:45 20:50 21:00
21:15 21:25 21:30
21:30 21:40 21:45
21:45 21:55 22:00
22:15 22:25 22:30
22:30 22:40 22:45*
22:45 22:55 23:00
23:00 23:10 23:15*
23:15 23:25 23:30
23:30 23:40 23:45*
23:45 23:55 24:00
24:00 24:10 24:15*
24:30 24:40 24:45*
24:45 24:55 25:00
25:00 25:10 25:15*
25:30 25:40 25:45*
25:45 25:55 26:00
26:00 26:05 26:10*
26:45 26:55 27:00
27:15 27:25 27:30
27:45 27:55 28:00
28:15 28:25 28:30
29:15 29:25 29:30
29:45 29:55 30:00
'''),
)



def build(output):
    names = {stop_id: name for stop_id, name, _, _ in STOPS}
    trips, times = [], []
    for direction, (stops, table) in enumerate(TIMETABLES):
        for number, row in enumerate(table.strip().splitlines(), start=1):
            trip_id = f'winter-{direction}-{number}'
            service = 'weekday' if row.endswith('*') else 'daily'
            trips.append(('2100', service, trip_id, names[stops[-1]], direction))
            for sequence, (stop_id, time) in enumerate(zip(stops, row.rstrip('*').split(), strict=True), start=1):
                clock = time + ':00'
                times.append((trip_id, clock, clock, stop_id, sequence, int(sequence == len(stops)), int(sequence == 1)))
    with ZipFile(output, 'w') as archive:
        write_table(archive, 'agency', 'agency_id,agency_name,agency_url,agency_timezone',
                    [('haute-tarentaise', 'Navettes Haute-Tarentaise', SOURCE, 'Europe/Paris')])
        write_table(archive, 'routes', 'route_id,agency_id,route_short_name,route_long_name,route_type',
                    [('2100', 'haute-tarentaise', '2100', 'Le Lavachet – Val Claret', 3)])
        write_table(archive, 'stops', 'stop_id,stop_name,stop_lat,stop_lon', STOPS)
        write_table(archive, 'calendar', 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date',
                    [('daily', 1, 1, 1, 1, 1, 1, 1, '20261212', '20270502'),
                     ('weekday', 1, 1, 1, 1, 1, 0, 0, '20261212', '20270502')])
        write_table(archive, 'trips', 'route_id,service_id,trip_id,trip_headsign,direction_id', trips)
        write_table(archive, 'stop_times', 'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type', times)


if __name__ == '__main__':
    build(sys.argv[1])
