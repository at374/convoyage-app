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


def build(output):
    trips = []
    times = []
    for number, (service, direction, stops, hours) in enumerate(services(), start=1):
        trip = f'montalbert-{number}'
        trips.append(('montalbert', service, trip, stops[-1][1], direction))
        for sequence, (stop, value) in enumerate(zip(stops, hours.split(), strict=True), start=1):
            clock = value + ':00'
            times.append((trip, clock, clock, stop[0], sequence, int(sequence == len(stops)), int(sequence == 1)))
    with ZipFile(output, 'w') as archive:
        write_table(archive, 'agency', 'agency_id,agency_name,agency_url,agency_timezone',
                    [('plagne', 'Navettes de La Plagne', 'https://www.la-plagne.com/', 'Europe/Paris')])
        write_table(archive, 'routes', 'route_id,agency_id,route_short_name,route_long_name,route_type',
                    [('montalbert', 'plagne', 'Montalbert', 'Navette de Montalbert', 3)])
        write_table(archive, 'stops', 'stop_id,stop_name,stop_lat,stop_lon', [*STOPS, MONTVILLIERS])
        write_table(archive, 'calendar',
                    'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date',
                    [('winter1', 1, 1, 1, 1, 1, 0, 1, '20261213', '20270117'),
                     ('winter2', 1, 1, 1, 1, 1, 0, 1, '20270118', '20270416')])
        write_table(archive, 'trips', 'route_id,service_id,trip_id,trip_headsign,direction_id', trips)
        write_table(archive, 'stop_times',
                    'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type', times)


if __name__ == '__main__':
    build(sys.argv[1])
