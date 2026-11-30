"""Peisey-Vallandry circuits B, B bis, C and D, winter 2026–27.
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
    ('vanoise', 'Plan-Peisey – Hôtel La Vanoise', 45.5499218, 6.7647428),
    ('chalets', 'Vallandry – Les Chalets de Bellecôte', 45.5596283, 6.7654125),
    # Published stopping places, OSM platforms 9954360216 and 5603051084.
    ('roscanvel', 'Peisey Village – Place Roscanvel', 45.5431585, 6.7572327),
    ('villaret', 'Le Villaret – Télévillage', 45.5484832, 6.7545761),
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


# Circuit D winter sheet. A dash denotes an unserved stop.
INTERSTATIONS = [
    (('vanoise', 'vallandry-nord', 'chalets', 'villards'), (
        '- 08:05 08:10 08:15', '08:35 08:45 08:50 08:55', '09:15 09:25 09:30 -',
        '09:45 09:55 10:00 10:05', '10:25 10:35 10:40 -', '10:55 11:05 11:10 -',
        '11:25 11:35 11:40 11:45', '12:05 12:15 12:20 -', '12:35 12:45 12:50 12:55',
        '13:15 13:25 13:30 -', '13:45 13:55 14:00 -', '14:15 14:25 14:30 14:35',
        '14:55 15:05 15:10 -', '15:25 15:35 15:40 15:45', '16:05 16:15 16:20 -',
        '16:35 16:45 16:50 16:55', '17:15 17:25 17:30 17:35', '17:55 18:05 18:10 -',
        '18:25 18:35 18:40 18:45', '19:05 19:15 19:20 -', '19:35 19:45 19:50 19:55',
        '20:15 20:25 20:30 20:35', '22:00 22:10 22:15 22:20', '22:40 22:50 22:55 -',
        '23:10 23:20 23:25 23:30', '23:50 23:56 - -',
    )),
    (('villards', 'chalets', 'vallandry-sud', 'vanoise'), (
        '08:15 08:20 08:25 08:35', '08:55 09:00 09:05 09:15', '- 09:30 09:35 09:45',
        '10:05 10:10 10:15 10:25', '- 10:40 10:45 10:55', '- 11:10 11:15 11:25',
        '11:45 11:50 11:55 12:05', '- 12:20 12:25 12:35', '12:55 13:00 13:05 13:15',
        '- 13:30 13:35 13:45', '- 14:00 14:05 14:15', '14:35 14:40 14:45 14:55',
        '- 15:10 15:15 14:55', '15:45 15:50 15:55 16:05', '- 16:20 16:25 16:35',
        '16:55 17:00 17:05 17:15', '17:35 17:40 17:45 17:55', '- 18:10 18:15 18:25',
        '18:45 18:50 18:55 19:05', '- 19:20 19:25 19:35', '19:55 20:00 20:05 20:15',
        '20:35 21:45 21:50 22:00', '22:20 22:25 22:30 22:40', '- 22:55 23:00 23:10',
        '23:30 23:35 23:40 23:50',
    )),
]


def interstations_calls():
    for direction, (stops, departures) in enumerate(INTERSTATIONS):
        for number, timetable in enumerate(departures, start=1):
            calls = [(stop, time) for stop, time in zip(stops, timetable.split(), strict=True) if time != '-']
            # The operator's 15:10 row lists a 14:55 arrival; keep only its valid calls.
            if calls[-1][1] < calls[-2][1]:
                calls.pop()
            yield direction, number, calls


def valley_courses():
    uphill = ('pont-baudin', 'roscanvel', 'villaret')
    for route, direction, departures in (
        ('B', 0, (*range(495, 1156, 30), 1205)),
        ('B', 1, (*range(510, 1141, 30), 1180)),
        ('Bbis', 0, range(540, 1081, 30)),
        ('Bbis', 1, range(525, 1066, 30)),
    ):
        stops = uphill[::-1] if direction else uphill
        offsets = (0, 5, 15) if direction else (0, 10, 15)
        for departure in departures:
            yield route, direction, departure, tuple(zip(stops, offsets, strict=True))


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
    stop_names = {stop_id: name for stop_id, name, _, _ in STOPS}
    for direction, number, calls in interstations_calls():
        trip_id = f'd-{direction}-{number}'
        trips.append(('D', 'winter', trip_id, stop_names[calls[-1][0]], direction))
        for sequence, (stop, time) in enumerate(calls, start=1):
            clock = time + ':00'
            times.append((trip_id, clock, clock, stop, sequence, int(sequence == len(calls)), int(sequence == 1)))
    for route, direction, departure, calls in valley_courses():
        for service in ('winter',) if route == 'B' else ('christmas', 'february'):
            trip_id = f'{route}-{direction}-{departure}-{service}'
            trips.append((route, service, trip_id, stop_names[calls[-1][0]], direction))
            for sequence, (stop, offset) in enumerate(calls, start=1):
                minute = departure + offset
                clock = f'{minute // 60:02d}:{minute % 60:02d}:00'
                times.append((trip_id, clock, clock, stop, sequence, int(sequence == len(calls)), int(sequence == 1)))
    with ZipFile(output, 'w') as archive:
        write_table(archive, 'agency', 'agency_id,agency_name,agency_url,agency_timezone',
                    [('peisey', 'Navettes Peisey-Vallandry', 'https://www.peisey-vallandry.com/navettes-bus.html', 'Europe/Paris')])
        write_table(archive, 'routes', 'route_id,agency_id,route_short_name,route_long_name,route_type',
                    [('C', 'peisey', 'C', 'Nordic Express', 3), ('D', 'peisey', 'D', 'Inter-stations', 3), ('B', 'peisey', 'B', 'Le Villaret – Site nordique', 3),
                     ('Bbis', 'peisey', 'B bis', 'Le Villaret – Site nordique (vacances)', 3)])
        write_table(archive, 'stops', 'stop_id,stop_name,stop_lat,stop_lon', STOPS)
        write_table(archive, 'calendar',
                    'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date',
                    [('winter', 1, 1, 1, 1, 1, 1, 1, '20261212', '20270424'),
                     ('christmas', 1, 1, 1, 1, 1, 1, 1, '20261219', '20270103'),
                     ('february', 1, 1, 1, 1, 1, 1, 1, '20270206', '20270307')])
        write_table(archive, 'trips', 'route_id,service_id,trip_id,trip_headsign,direction_id', trips)
        write_table(archive, 'stop_times',
                    'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type', times)


if __name__ == '__main__':
    build(sys.argv[1])
