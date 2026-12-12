"""Rebuild the Urbus line 1 extract from the timetable of 17 March 2025.

Only stops located in OpenStreetMap or the official Mobigo Jura GTFS are
included. The other timetable stops are omitted without shifting any times.
Stop locations: © OpenStreetMap contributors, https://www.openstreetmap.org/copyright
and Mobigo Jura, https://transport.data.gouv.fr/resources/84076.
"""
from pathlib import Path
from runpy import run_path
import sys
from zipfile import ZipFile

write_table = run_path(str(Path(__file__).with_name('build-plagne-altitude.py')))['write_table']
OPERATOR = 'https://www.urbus.fr/'
SOURCE = OPERATOR + 'wp-content/uploads/2025/03/Depliant-Ligne-1-10032025.pdf'
STOPS = [
    ('etables-depart', 'Étables', 46.3802797, 5.8233428),  # OSM 6542290975
    ('etables-arrivee', 'Étables', 46.3807830, 5.8240918),  # OSM 6542290974
    ('aiglon', 'L’Aiglon', 46.380338, 5.823611),  # Mobigo Jura 200651
    ('caf-route-lyon', 'C.A.F Route de Lyon', 46.381028, 5.830026),  # Mobigo Jura 200664
    ('vallee', 'Centre de la Vallée', 46.3800497, 5.8365848),  # OSM 9470994334
    ('avril', 'Place du 9 Avril', 46.391358, 5.864299),  # Mobigo 200601
    ('voltaire-nord', 'Place Voltaire', 46.3930175, 5.8646753),  # OSM 9471223009
    ('voltaire-sud', 'Place Voltaire', 46.3930338, 5.8643351),  # OSM 9471223008
    ('gare', 'Gare SNCF', 46.3892388, 5.8601315),  # OSM 2491627761
    ('capucine-nord', 'Capucine CPAM', 46.3960919, 5.8632147),  # OSM 9471561910
    ('capucine-sud', 'Capucine CPAM', 46.3956233, 5.8627418),  # OSM 9471561881
    ('de-gaulle-nord', 'Général de Gaulle', 46.3987509, 5.8631230),  # OSM 9471563538
    ('de-gaulle-sud', 'Général de Gaulle', 46.3986207, 5.8629577),  # OSM 9471563540
    ('dunant', 'Henri Dunant', 46.3976955, 5.8605556),  # OSM 9471563575
    ('avignonnets', 'Les Avignonnets', 46.3973450, 5.8612635),  # OSM 9463194271
    ('musee', 'Musée de la Pipe', 46.3868749, 5.8666054),  # OSM 6544308529
]
DIRECTIONS = [
    (
        [('etables-depart', 0), ('aiglon', 1), ('caf-route-lyon', 2), ('vallee', 4), ('avril', 12), ('voltaire-nord', 14), ('gare', 16),
         ('capucine-nord', 19), ('de-gaulle-nord', 20), ('dunant', 23)],
        '06:00 07:00 08:30 09:30 10:30 11:20 12:15 13:30 14:30 15:30 16:25 17:30 19:00',
        '08:30 09:30 10:30 11:20',
    ),
    (
        [('dunant', 0), ('avignonnets', 1), ('de-gaulle-sud', 4), ('capucine-sud', 5),
         ('gare', 7), ('voltaire-sud', 10), ('avril', 11), ('musee', 13),
         ('vallee', 18), ('caf-route-lyon', 20), ('aiglon', 21), ('etables-arrivee', 23)],
        '06:30 07:30 09:00 10:00 10:55 11:50 14:00 15:00 16:00 17:00 18:00',
        '09:00 10:00 11:00 12:00',
    ),
]


def clock(minutes):
    hour, minute = divmod(minutes, 60)
    return f'{hour:02d}:{minute:02d}:00'


def build(output):
    names = {stop_id: name for stop_id, name, _, _ in STOPS}
    trips, times = [], []
    for direction, (stops, weekday, saturday) in enumerate(DIRECTIONS):
        for service, departures in [('weekday', weekday), ('saturday', saturday)]:
            for number, departure in enumerate(departures.split(), start=1):
                hour, minute = map(int, departure.split(':'))
                trip_id = f'urbus-1-{direction}-{service}-{number}'
                trips.append(('urbus-1', service, trip_id, names[stops[-1][0]], direction))
                for sequence, (stop_id, offset) in enumerate(stops, start=1):
                    time = clock(hour * 60 + minute + offset)
                    times.append((trip_id, time, time, stop_id, sequence,
                                  int(sequence == len(stops)), int(sequence == 1)))
    with ZipFile(output, 'w') as archive:
        write_table(archive, 'agency', 'agency_id,agency_name,agency_url,agency_timezone',
                    [('urbus', 'Urbus Saint-Claude', OPERATOR, 'Europe/Paris')])
        write_table(archive, 'routes', 'route_id,agency_id,route_short_name,route_long_name,route_type,route_url',
                    [('urbus-1', 'urbus', '1', 'Étables – Henri Dunant', 3, SOURCE)])
        write_table(archive, 'stops', 'stop_id,stop_name,stop_lat,stop_lon', STOPS)
        # La grille est annuelle. Limiter l’extrait à 2027 pour imposer une revalidation.
        write_table(archive, 'calendar', 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date',
                    [('weekday', 1, 1, 1, 1, 1, 0, 0, '20250317', '20271231'),
                     ('saturday', 0, 0, 0, 0, 0, 1, 0, '20250317', '20271231')])
        write_table(archive, 'trips', 'route_id,service_id,trip_id,trip_headsign,direction_id', trips)
        write_table(archive, 'stop_times', 'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type', times)


if __name__ == '__main__':
    build(sys.argv[1])
