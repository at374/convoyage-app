"""Winter 2026–27 S71 scheduled services.
https://www.altibus.com/wp-content/uploads/S71-Aime-La-Plagne-station.pdf
"""
import sys
from pathlib import Path
from runpy import run_path
from zipfile import ZipFile

write_table = run_path(str(Path(__file__).with_name('build-plagne-altitude.py')))['write_table']

STOPS = [
    ('aime', 'Aime – Gare routière', 45.554627, 6.649081),
    ('bellecote', 'Plagne Bellecôte', 45.5149499, 6.6974908),
    ('centre', 'Plagne Centre – Gare routière', 45.5067884, 6.6755677),
    ('aime2000', 'Plagne Aime 2000', 45.510015, 6.667830),
]
# The intervening calls are omitted until the S71 boarding points are verified.
COURSES = [
    ('long', 0, '11:35 12:20 12:35 13:10'),
    ('short', 0, '13:35 14:20 14:35 15:10'),
    ('short', 0, '16:20 17:05 17:20 17:55'),
    ('late', 0, '17:45 18:30 18:45 19:20'),
    ('holiday', 0, '12:30 13:15 13:30 14:05'),
    ('holiday', 0, '16:35 17:20 17:35 18:10'),
    ('short', 1, '08:45 09:10 09:30 10:10'),
    ('long', 1, '13:50 14:15 14:35 15:15'),
    ('spring', 1, '15:45 16:10 16:30 17:10'),
    ('friday', 1, '15:10 15:35 15:55 16:35'),
    ('holiday', 1, '08:25 08:45 09:05 09:45'),
]

# Sunday variants serving Plagne Centre without passing through Bellecôte.
SUNDAY = [
    ('sun_mid_full', 0, '11:15 12:00 12:35'),
    ('sun_mid_short', 0, '12:50 13:35 14:10'),
    ('sun_early_short', 0, '13:45 14:30 15:05'),
    ('sun_mid_full', 0, '15:10 15:55 16:30'),
    ('sun_early_full', 0, '16:25 17:10 17:45'),
    ('sun_early_short', 0, '17:10 17:55 18:30'),
    ('sun_mid_short', 1, '07:55 08:20 09:10'),
    ('sun_mid_full', 1, '09:15 09:40 10:30'),
    ('sun_mid_full', 1, '13:30 13:55 14:45'),
    ('sun_mid_short', 1, '14:30 14:55 15:45'),
    ('sun_mid_full', 1, '15:35 16:00 16:50'),
    ('sun_mid_full', 1, '17:00 17:25 18:15'),
]

# Separate Sunday variants via Bellecôte, in the order published by Altibus.
SUNDAY_BELLECOTE = [
    ('sun_mid_full', 0, '11:15 12:00'),
    ('sun_mid_short', 0, '12:50 13:35'),
    ('sun_early_short', 0, '13:45 14:30'),
    ('sun_mid_full', 0, '15:10 15:55'),
    ('sun_early_full', 0, '16:25 17:10'),
    ('sun_early_short', 0, '17:10 17:55'),
    ('sun_mid_short', 1, '08:25 08:30 09:10'),
    ('sun_mid_full', 1, '09:45 09:50 10:30'),
    ('sun_mid_full', 1, '14:00 14:05 14:45'),
    ('sun_mid_short', 1, '15:00 15:05 15:45'),
    ('sun_mid_full', 1, '16:05 16:10 16:50'),
    ('sun_mid_full', 1, '17:30 17:35 18:15'),
]


def scheduled_courses():
    yield from ((service, direction, hours, (3, 2, 1, 0) if direction else (0, 1, 2, 3))
                for service, direction, hours in COURSES)
    yield from ((service, direction, hours, (3, 2, 0) if direction else (0, 2, 3))
                for service, direction, hours in SUNDAY)
    yield from ((service, direction, hours, (2, 1, 0) if direction else (0, 1))
                for service, direction, hours in SUNDAY_BELLECOTE)


def build(path):
    trips, times = [], []
    for index, (service, direction, hours, stop_indices) in enumerate(scheduled_courses(), start=1):
        stops = [STOPS[i] for i in stop_indices]
        trip = f's71-{index}'
        trips.append(('S71', service, trip, stops[-1][1], direction))
        for seq, (stop, time) in enumerate(zip(stops, hours.split(), strict=True), start=1):
            clock = time + ':00'
            times.append((trip, clock, clock, stop[0], seq, int(seq == len(stops)), int(seq == 1)))
    with ZipFile(path, 'w') as archive:
        write_table(archive, 'agency', 'agency_id,agency_name,agency_url,agency_timezone',
                    [('savoie', 'Cars Région Savoie', 'https://www.altibus.com/', 'Europe/Paris')])
        write_table(archive, 'routes', 'route_id,agency_id,route_short_name,route_long_name,route_type',
                    [('S71', 'savoie', 'S71', 'Aime – La Plagne Station', 3)])
        write_table(archive, 'stops', 'stop_id,stop_name,stop_lat,stop_lon', STOPS)
        write_table(archive, 'calendar',
                    'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date', [
                        ('long', 1, 1, 1, 1, 1, 0, 0, '20261214', '20270423'),
                        ('short', 1, 1, 1, 1, 1, 0, 0, '20261214', '20270402'),
                        ('late', 1, 1, 1, 1, 1, 0, 0, '20261214', '20270423'),
                        ('spring', 1, 1, 1, 1, 1, 0, 0, '20261217', '20270329'),
                        ('sun_mid_full', 0, 0, 0, 0, 0, 0, 1, '20261220', '20270418'),
                        ('sun_mid_short', 0, 0, 0, 0, 0, 0, 1, '20261220', '20270321'),
                        ('sun_early_short', 0, 0, 0, 0, 0, 0, 1, '20261213', '20270321'),
                        ('sun_early_full', 0, 0, 0, 0, 0, 0, 1, '20261213', '20270418'),
                        ('friday', 0, 0, 0, 0, 1, 0, 0, '20261218', '20270326'),
                    ])
        write_table(archive, 'calendar_dates', 'service_id,date,exception_type',
                    [(service, day, 2 if service != 'holiday' else 1)
                     for day in ('20261225', '20270101') for service in ('long', 'short', 'holiday')])
        write_table(archive, 'trips', 'route_id,service_id,trip_id,trip_headsign,direction_id', trips)
        write_table(archive, 'stop_times',
                    'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type', times)


if __name__ == '__main__':
    build(sys.argv[1])
