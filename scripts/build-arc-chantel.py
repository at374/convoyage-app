"""Arc 1800–Chantel winter timetable published by Les Arcs.

Stop locations: Navettes Bourg-Saint-Maurice GTFS, transport.data.gouv.fr.
"""
import sys
from pathlib import Path
from runpy import run_path
from zipfile import ZipFile

write_table = run_path(str(Path(__file__).with_name('build-plagne-altitude.py')))['write_table']
SOURCE = 'https://www.lesarcs.com/fr/guide-pratique-les-arcs/se-deplacer-et-se-stationner/navettes-arc-1800'
STOPS = [
    ('charvet', 'Arc 1800 – Gare Le Charvet', 45.57682, 6.78178),
    ('balcons', 'Les Balcons du Chantel', 45.57688, 6.78464),
    ('roselend', 'Roselend', 45.57633, 6.78655),
    ('cristaux', 'Les Cristaux', 45.57530, 6.78820),
    ('edenarc', 'Eden Arc', 45.57425, 6.78540),
    ('chantel', 'Le Chantel', 45.57517, 6.78653),
    ('cristaux-retour', 'Les Cristaux', 45.57530, 6.78810),
    ('roselend-retour', 'Roselend', 45.57636, 6.78646),
    ('balcons-retour', 'Les Balcons du Chantel', 45.57694, 6.78455),
]
OUTBOUND = ('charvet', 'balcons', 'roselend', 'cristaux', 'edenarc', 'chantel')
INBOUND = ('chantel', 'cristaux-retour', 'roselend-retour', 'balcons-retour', 'charvet')
SERVICES = ('saturday', 'weekday', 'sunday')
# The specifically dated February Sundays take precedence over the overlapping range.
SUNDAY_EXCEPTIONS = {
    'weekday': ('20270110', '20270117', '20270124', '20270131', '20270214', '20270221', '20270228'),
    'sunday': ('20261220', '20261227', '20270103', '20270207', '20270307', '20270404', '20270411', '20270418'),
}
TIMETABLES = (
    """
    08:00 08:05 08:05 08:05 08:05 08:10
    09:20 09:25 09:25 09:25 09:25 09:30
    10:45 10:50 10:50 10:50 10:50 10:55
    11:15 11:20 11:20 11:20 11:20 11:25
    12:00 12:05 12:05 12:05 12:05 12:10
    12:30 12:35 12:35 12:35 12:35 12:40
    12:50 12:55 12:55 12:55 12:55 13:00
    14:00 14:05 14:05 14:05 14:05 14:10
    14:30 14:35 14:35 14:35 14:35 14:40
    15:00 15:05 15:05 15:05 15:05 15:10
    15:30 15:35 15:35 15:35 15:35 15:40
    16:00 16:05 16:05 16:05 16:05 16:10
    16:30 16:35 16:35 16:35 16:35 16:40
    17:00 17:05 17:05 17:05 17:05 17:10
    18:00 18:05 18:05 18:05 18:05 18:10
    18:20 18:25 18:25 18:25 18:25 18:30
    19:30 19:35 19:35 19:35 19:35 19:40
    20:00 20:05 20:05 20:05 20:05 20:10
    20:40 20:45 20:45 20:45 20:45 20:50
    21:30 21:35 21:35 21:35 21:35 21:40
    """,
    """
    08:00 08:05 08:05 08:05 08:05 08:10
    09:20 09:25 09:25 09:25 09:25 09:30
    11:05 11:10 11:10 11:10 11:10 11:15
    11:30 11:35 11:35 11:35 11:35 11:40
    12:00 12:05 12:05 12:05 12:05 12:10
    15:30 15:35 15:35 15:35 15:35 15:40
    16:05 16:10 16:10 16:10 16:10 16:15
    16:30 16:35 16:35 16:35 16:35 16:40
    17:00 17:05 17:05 17:05 17:05 17:10
    18:00 18:05 18:05 18:05 18:05 18:10
    18:20 18:25 18:25 18:25 18:25 18:30
    """,
    """
    08:00 08:05 08:05 08:05 08:05 08:10
    09:20 09:25 09:25 09:25 09:25 09:30
    11:05 11:10 11:10 11:10 11:10 11:15
    11:30 11:35 11:35 11:35 11:35 11:40
    12:00 12:05 12:05 12:05 12:05 12:10
    12:30 12:35 12:35 12:35 12:35 12:40
    12:50 12:55 12:55 12:55 12:55 13:00
    14:00 14:05 14:05 14:05 14:05 14:10
    14:30 14:35 14:35 14:35 14:35 14:40
    15:35 15:40 15:40 15:40 15:40 15:45
    16:00 16:05 16:05 16:05 16:05 16:10
    16:30 16:35 16:35 16:35 16:35 16:40
    17:00 17:05 17:05 17:05 17:05 17:10
    18:20 18:25 18:25 18:25 18:25 18:30
    """,
    """
    08:10 08:15 08:15 08:15 08:20
    09:30 09:35 09:35 09:35 09:40
    10:55 11:00 11:00 11:00 11:05
    11:25 11:30 11:30 11:30 11:35
    12:10 12:15 12:15 12:15 12:20
    12:40 12:45 12:45 12:45 12:50
    13:00 13:05 13:05 13:05 13:10
    14:10 14:15 14:15 14:15 14:20
    14:40 14:45 14:45 14:45 14:50
    15:10 15:15 15:15 15:15 15:20
    15:40 15:45 15:45 15:45 15:50
    16:10 16:15 16:15 16:15 16:20
    16:40 16:45 16:45 16:45 16:50
    17:10 17:15 17:15 17:15 17:20
    18:10 18:15 18:15 18:15 18:20
    18:30 18:35 18:35 18:35 18:40
    19:40 19:45 19:45 19:45 19:50
    20:10 20:15 20:15 20:15 20:20
    20:50 20:55 20:55 20:55 21:00
    21:40 21:45 21:45 21:45 21:50
    """,
    """
    08:10 08:15 08:15 08:15 08:20
    09:30 09:35 09:35 09:35 09:40
    11:15 11:20 11:20 11:20 11:25
    11:40 11:45 11:45 11:45 11:50
    12:10 12:15 12:15 12:15 12:20
    15:40 15:45 15:45 15:45 15:50
    16:15 16:20 16:20 16:20 16:25
    16:40 16:45 16:45 16:45 16:50
    17:10 17:15 17:15 17:15 17:20
    18:10 18:15 18:15 18:15 18:20
    18:30 18:35 18:35 18:35 18:40
    """,
    """
    08:10 08:15 08:15 08:15 08:20
    09:30 09:35 09:35 09:35 09:40
    11:15 11:20 11:20 11:20 11:25
    11:40 11:45 11:45 11:45 11:50
    12:10 12:15 12:15 12:15 12:20
    12:40 12:45 12:45 12:45 12:50
    13:00 13:05 13:05 13:05 13:10
    14:10 14:15 14:15 14:15 14:20
    14:40 14:45 14:45 14:45 14:50
    15:45 15:50 15:50 15:50 15:55
    16:10 16:15 16:15 16:15 16:20
    16:40 16:45 16:45 16:45 16:50
    17:10 17:15 17:15 17:15 17:20
    18:30 18:35 18:35 18:35 18:40
    """,
)



def build(output):
    names = {stop_id: name for stop_id, name, _, _ in STOPS}
    trips, times = [], []
    for index, table in enumerate(TIMETABLES):
        direction, period = divmod(index, len(SERVICES))
        service = SERVICES[period]
        stops = INBOUND if direction else OUTBOUND
        for number, row in enumerate(table.strip().splitlines(), start=1):
            calls = [(stop, time) for stop, time in zip(stops, row.split(), strict=True) if time != '-']
            if len(calls) < 2:
                continue
            trip_id = f'{service}-{direction}-{number}'
            trips.append(('chantel', service, trip_id, names[calls[-1][0]], direction))
            previous = ''
            for sequence, (stop, time) in enumerate(calls, start=1):
                assert time >= previous, (trip_id, stop, time, previous)
                previous = time
                clock = time + ':00'
                times.append((trip_id, clock, clock, stop, sequence, int(sequence == len(calls)), int(sequence == 1)))
    with ZipFile(output, 'w') as archive:
        write_table(archive, 'agency', 'agency_id,agency_name,agency_url,agency_timezone',
                    [('les-arcs', 'Navettes Les Arcs', SOURCE, 'Europe/Paris')])
        write_table(archive, 'routes', 'route_id,agency_id,route_short_name,route_long_name,route_type',
                    [('chantel', 'les-arcs', 'Chantel', 'Arc 1800 – Chantel', 3)])
        write_table(archive, 'stops', 'stop_id,stop_name,stop_lat,stop_lon', STOPS)
        write_table(archive, 'calendar', 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date',
                    [('weekday', 1, 1, 1, 1, 1, 0, 0, '20261212', '20270424'),
                     ('saturday', 0, 0, 0, 0, 0, 1, 0, '20261212', '20270424')])
        write_table(archive, 'calendar_dates', 'service_id,date,exception_type',
                    [(service, date, 1) for service, dates in SUNDAY_EXCEPTIONS.items() for date in dates])
        write_table(archive, 'trips', 'route_id,service_id,trip_id,trip_headsign,direction_id', trips)
        write_table(archive, 'stop_times', 'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type', times)


if __name__ == '__main__':
    build(sys.argv[1])
