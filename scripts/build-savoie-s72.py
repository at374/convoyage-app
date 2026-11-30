"""Winter 2026–27 S72 scheduled services.
https://www.altibus.com/wp-content/uploads/S72-Landry-Montchavin-Les-Coches.pdf
"""
import sys
from pathlib import Path
from runpy import run_path
from zipfile import ZipFile

write_table = run_path(str(Path(__file__).with_name('build-plagne-altitude.py')))['write_table']

STOPS = [
    ('landry', 'Landry – Gare SNCF', 45.5739785, 6.7337776),
    ('montchavin', 'Montchavin – Poste de Police', 45.5602489, 6.7339975),
    ('coches', 'Les Coches – Office de tourisme', 45.5551580, 6.7268179),
]
COURSES = [
    ('sat-up', 0, '12:00 12:20 12:30'),
    ('sat-up', 0, '13:00 13:20 13:30'),
    ('sat-up', 0, '14:00 14:20 14:30'),
    ('sat-up', 0, '16:30 16:50 17:00'),
    ('sun-up-early', 0, '13:45 14:05 14:15'),
    ('sun-up-late', 0, '16:40 17:00 17:10'),
    ('sat-down', 1, '08:20 08:30 08:50'),
    ('sat-down', 1, '09:15 09:25 09:45'),
    ('sat-down', 1, '12:30 12:40 13:00'),
    ('sat-down', 1, '13:30 13:40 14:00'),
    ('sat-down', 1, '15:30 15:40 16:00'),
    ('sun-down-early', 1, '08:20 08:30 08:50'),
    ('sun-down-late', 1, '16:00 16:10 16:30'),
    ('sun-down-late', 1, '17:30 17:40 18:00'),
]


def build(path):
    trips, times = [], []
    for index, (service, direction, hours) in enumerate(COURSES, start=1):
        stops = STOPS[::-1] if direction else STOPS
        trip = f's72-{index}'
        trips.append(('S72', service, trip, stops[-1][1], direction))
        for seq, (stop, time) in enumerate(zip(stops, hours.split(), strict=True), start=1):
            clock = time + ':00'
            times.append((trip, clock, clock, stop[0], seq, int(seq == 3), int(seq == 1)))
    with ZipFile(path, 'w') as archive:
        write_table(archive, 'agency', 'agency_id,agency_name,agency_url,agency_timezone',
                    [('savoie', 'Cars Région Savoie', 'https://www.altibus.com/', 'Europe/Paris')])
        write_table(archive, 'routes', 'route_id,agency_id,route_short_name,route_long_name,route_type',
                    [('S72', 'savoie', 'S72', 'Landry – Montchavin – Les Coches', 3)])
        write_table(archive, 'stops', 'stop_id,stop_name,stop_lat,stop_lon', STOPS)
        write_table(archive, 'calendar',
                    'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date', [
                        ('sat-up', 0, 0, 0, 0, 0, 1, 0, '20261212', '20270417'),
                        ('sat-down', 0, 0, 0, 0, 0, 1, 0, '20261219', '20270417'),
                        ('sun-up-early', 0, 0, 0, 0, 0, 0, 1, '20261213', '20270328'),
                        ('sun-up-late', 0, 0, 0, 0, 0, 0, 1, '20261213', '20270411'),
                        ('sun-down-early', 0, 0, 0, 0, 0, 0, 1, '20261220', '20270328'),
                        ('sun-down-late', 0, 0, 0, 0, 0, 0, 1, '20261220', '20270411'),
                    ])
        write_table(archive, 'trips', 'route_id,service_id,trip_id,trip_headsign,direction_id', trips)
        write_table(archive, 'stop_times',
                    'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type', times)


if __name__ == '__main__':
    build(sys.argv[1])
