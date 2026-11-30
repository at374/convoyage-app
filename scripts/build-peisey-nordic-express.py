"""Peisey-Vallandry Nordic Express, winter 2026–27.
Timetable: https://www.peisey-vallandry.com/brochures-plans.html
Coordinates: OpenStreetMap contributors (boarding platforms).
"""
import sys
from pathlib import Path
from runpy import run_path
from zipfile import ZipFile

write_table = run_path(str(Path(__file__).with_name('build-plagne-altitude.py')))['write_table']
STOPS = [
    ('charvet', 'Arc 1800 – Gare Le Charvet', 45.5766700, 6.7817622),
    ('villards', 'Arc 1800 – Gare Les Villards', 45.5718331, 6.7783582),
    ('vallandry-sud', 'Vallandry – Office de tourisme', 45.5540339, 6.7618643),
    ('vallandry-nord', 'Vallandry – Office de tourisme', 45.5538222, 6.7619687),
    # Tourist office guide: large parking area with shuttle stop at Pont Baudin.
    # https://www.peisey-vallandry.com/medias/documents/flipbook/18/
    ('pont-baudin', 'Site nordique – Pont Baudin (parking)', 45.529056, 6.783639),
]
COURSES = [
    (('charvet', 'villards', 'vallandry-sud', 'pont-baudin'), (
        '07:40 07:45 08:00 08:20', '09:30 09:35 09:50 10:10', '12:15 12:20 12:35 12:55',
        '15:15 15:20 15:35 15:55', '16:45 16:50 17:05 17:25', '18:15 18:20 18:35 18:55',
    )),
    (('pont-baudin', 'vallandry-nord', 'villards', 'charvet'), (
        '08:45 09:05 09:20 09:25', '10:30 10:50 11:05 11:10', '13:45 14:05 14:20 14:25',
        '16:00 16:20 16:35 16:40', '17:30 17:50 18:05 18:10',
    )),
]


def build(output):
    trips, times = [], []
    for direction, (stops, departures) in enumerate(COURSES):
        headsign = ('Site nordique – Pont Baudin', 'Arc 1800 – Gare Le Charvet')[direction]
        for number, timetable in enumerate(departures, start=1):
            trip_id = f'c-{direction}-{number}'
            trips.append(('C', 'winter', trip_id, headsign, direction))
            for sequence, (stop, time) in enumerate(zip(stops, timetable.split(), strict=True), start=1):
                clock = time + ':00'
                times.append((trip_id, clock, clock, stop, sequence, int(sequence == len(stops)), int(sequence == 1)))
    with ZipFile(output, 'w') as archive:
        write_table(archive, 'agency', 'agency_id,agency_name,agency_url,agency_timezone',
                    [('peisey', 'Navettes Peisey-Vallandry', 'https://www.peisey-vallandry.com/navettes-bus.html', 'Europe/Paris')])
        write_table(archive, 'routes', 'route_id,agency_id,route_short_name,route_long_name,route_type',
                    [('C', 'peisey', 'C', 'Nordic Express', 3)])
        write_table(archive, 'stops', 'stop_id,stop_name,stop_lat,stop_lon', STOPS)
        write_table(archive, 'calendar',
                    'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date',
                    [('winter', 1, 1, 1, 1, 1, 1, 1, '20261212', '20270424')])
        write_table(archive, 'trips', 'route_id,service_id,trip_id,trip_headsign,direction_id', trips)
        write_table(archive, 'stop_times',
                    'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type', times)


if __name__ == '__main__':
    build(sys.argv[1])
