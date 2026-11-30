"""Build the Aime Gare and village portions of the winter shuttle timetable.

https://www.la-plagne.com/sites/default/files/brochures/pdf/Affiche%20navette%20gratuite%20saison%20hiver%202026-2027.pdf
"""
import sys
from zipfile import ZipFile

from pathlib import Path
from runpy import run_path

write_table = run_path(str(Path(__file__).with_name('build-plagne-altitude.py')))['write_table']

# Coordinates from the corresponding stop pages on la-plagne.com.
STOPS = [
    ('aime-gare', 'Aime Gare SNCF', 45.554627, 6.649081),
    ('longefoy', 'Longefoy', 45.536465, 6.627566),
    ('montalbert', 'Montalbert Centre', 45.535383, 6.637319),
]

MONTVILLIERS = ('montvilliers', 'Montvilliers', 45.54, 6.6477)

# Each row gives the passage times in travel order.
COURSES = (
    ('winter1', 0, '07:50 08:05 08:10'),
    ('winter1', 0, '15:05 15:20 15:25'),
    ('winter1', 0, '17:35 17:50 17:55'),
    ('winter1', 1, '14:45 14:50 15:05'),
    ('winter1', 1, '17:15 17:20 17:35'),
    ('winter2', 0, '07:50 08:05 08:10'),
    ('winter2', 0, '15:05 15:20 15:25'),
    ('winter2', 0, '18:05 18:20 18:25'),
    ('winter2', 1, '14:45 14:50 15:05'),
    ('winter2', 1, '17:45 17:50 18:05'),
)


def services():
    for service, direction, hours in COURSES:
        stops = STOPS if direction == 0 else STOPS[::-1]
        yield service, direction, stops, hours

    _, longefoy, montalbert = STOPS
    for service, last_departure in (('winter1', '19:05 19:10'), ('winter2', '19:15 19:20')):
        for direction, stops, hours in (
            (0, (MONTVILLIERS, longefoy, montalbert), '09:05 09:10 09:15'),
            (0, (longefoy, montalbert), '11:50 11:55'),
            (0, (MONTVILLIERS, longefoy, montalbert), '16:55 17:00 17:05'),
            (1, (montalbert, longefoy, MONTVILLIERS), '08:55 09:00 09:05'),
            (1, (montalbert, longefoy), '11:45 11:50'),
            (1, (montalbert, longefoy, MONTVILLIERS), '16:45 16:50 16:55'),
            (1, (montalbert, longefoy), last_departure),
        ):
            yield service, direction, stops, hours


MOUNTAIN_STOPS = (
    ('chanteloup', 'Le Chanteloup', 45.533, 6.635),
    ('lauziere', 'Sowell – La Lauzière', 45.532072, 6.63391),
    ('montgesin', 'Miléade – Montgésin', 45.527, 6.6274),
    ('jean-franco', 'Jean Franco', 45.521642, 6.631523),
    ('dou', 'Montalbert 1600 – Dou de la Ramaz', 45.526186, 6.634471),
)
ALL_STOPS = [*STOPS, MONTVILLIERS, *MOUNTAIN_STOPS]

# Published columns, omitting Maignonne (on request without a scheduled time).
WINTER1_UP = (
    '08:10,-,-,-,-,08:20',
    '08:45,-,08:50,-,-,-',
    '09:15,09:18,09:20,09:25,09:30,09:35',
    '09:50,09:53,09:55,10:00,10:05,10:10',
    '11:10,11:13,11:15,11:20,11:25,11:30',
    '12:05,12:08,12:10,12:15,12:20,12:25',
    '13:25,-,-,-,-,13:35',
    '14:00,-,14:05,-,-,-',
    '14:10,14:13,14:15,14:20,14:25,14:30',
    '16:10,16:13,16:15,16:20,16:25,16:30',
    '17:55,17:58,18:00,18:05,18:10,18:15',
    '18:30,18:33,18:35,18:40,18:45,18:50',
)
WINTER1_DOWN = (
    '08:20,08:22,08:25,08:30,08:33,08:35',
    '-,-,-,08:50,08:52,08:55',
    '09:35,09:38,09:40,09:45,09:48,09:50',
    '10:10,10:13,10:15,10:20,10:23,10:25',
    '11:30,11:33,11:35,11:40,11:42,11:45',
    '12:25,12:28,12:30,12:35,12:38,12:40',
    '13:35,13:37,13:40,13:45,13:47,13:50',
    '-,-,-,14:05,-,14:10',
    '14:30,14:32,14:35,14:40,14:42,14:45',
    '16:30,16:32,16:35,16:40,16:42,16:45',
    '18:15,18:18,18:20,18:25,18:28,18:30',
    '18:50,18:53,18:55,19:00,-,19:05',
)
WINTER2_UP = (
    '08:10,-,-,-,-,08:20',
    '08:45,-,08:50,-,-,-',
    '09:15,09:18,09:20,09:25,09:30,09:35',
    '09:50,09:53,09:55,10:00,10:05,10:10',
    '11:10,11:13,11:15,11:20,11:25,11:30',
    '12:05,12:08,12:10,12:15,12:20,12:25',
    '13:25,-,-,-,-,13:35',
    '14:00,-,14:05,-,-,-',
    '14:10,14:13,14:15,14:20,14:25,14:30',
    '16:10,16:13,16:15,16:20,16:25,16:30',
    '17:15,-,17:20,17:25,17:28,17:30',
    '18:25,18:28,18:30,18:35,18:38,18:40',
    '18:55,-,-,19:05,-,-',
)
WINTER2_DOWN = (
    '08:20,08:22,08:25,08:30,08:33,08:35',
    '-,-,-,08:50,08:52,08:55',
    '09:35,09:38,09:40,09:45,09:48,09:50',
    '10:10,10:13,10:15,10:20,10:23,10:25',
    '11:30,11:33,11:35,11:40,11:42,11:45',
    '12:25,12:28,12:30,12:35,12:38,12:40',
    '13:35,13:37,13:40,13:45,13:47,13:50',
    '-,-,-,14:05,-,14:10',
    '14:30,14:32,14:35,14:40,14:42,14:45',
    '16:30,16:32,16:35,16:40,16:42,16:45',
    '17:30,17:32,17:35,17:40,-,17:45',
    '18:40,18:43,18:45,18:50,18:53,18:55',
    '-,-,19:05,-,-,19:15',
)

def mountain_services():
    uphill = (STOPS[-1], *MOUNTAIN_STOPS)
    for service, up, down in (
        ('winter1', WINTER1_UP, WINTER1_DOWN), ('winter2', WINTER2_UP, WINTER2_DOWN)
    ):
        for direction, stop_order, columns in ((0, uphill, up), (1, uphill[::-1], down)):
            for column in columns:
                calls = [(stop, time) for stop, time in zip(stop_order, column.split(','), strict=True) if time != '-']
                hub_time = next(time for stop, time in calls if stop[0] == 'montalbert')
                yield (service, direction, hub_time), calls


def connected_services():
    mountain = dict(mountain_services())
    for service, direction, stops, hours in services():
        calls = list(zip(stops, hours.split(), strict=True))
        hub_time = calls[-1 if direction == 0 else 0][1]
        extension = mountain.pop((service, direction, hub_time), None)
        if extension is not None:
            calls = calls[:-1] + extension if direction == 0 else extension + calls[1:]
        yield service, direction, calls
    for (service, direction, _), calls in mountain.items():
        yield service, direction, calls


def build(output):
    trips = []
    times = []
    for number, (service, direction, calls) in enumerate(connected_services(), start=1):
        trip = f'montalbert-{number}'
        trips.append(('montalbert', service, trip, calls[-1][0][1], direction))
        for sequence, (stop, value) in enumerate(calls, start=1):
            clock = value + ':00'
            times.append((trip, clock, clock, stop[0], sequence, int(sequence == len(calls)), int(sequence == 1)))
    with ZipFile(output, 'w') as archive:
        write_table(archive, 'agency', 'agency_id,agency_name,agency_url,agency_timezone',
                    [('plagne', 'Navettes de La Plagne', 'https://www.la-plagne.com/', 'Europe/Paris')])
        write_table(archive, 'routes', 'route_id,agency_id,route_short_name,route_long_name,route_type',
                    [('montalbert', 'plagne', 'Montalbert', 'Navette de Montalbert', 3)])
        write_table(archive, 'stops', 'stop_id,stop_name,stop_lat,stop_lon', ALL_STOPS)
        write_table(archive, 'calendar',
                    'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date',
                    [('winter1', 1, 1, 1, 1, 1, 0, 1, '20261213', '20270117'),
                     ('winter2', 1, 1, 1, 1, 1, 0, 1, '20270118', '20270416')])
        write_table(archive, 'trips', 'route_id,service_id,trip_id,trip_headsign,direction_id', trips)
        write_table(archive, 'stop_times',
                    'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type', times)


if __name__ == '__main__':
    build(sys.argv[1])
