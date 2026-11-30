"""Build the daily winter 2026–27 Séez–Les Écudets shuttle.

Timetable: https://seez.fr/wp-content/uploads/Horaires-de-la-navette-Ecudets-hiver-26-27.pdf
Stop locations: OpenStreetMap contributors.
"""
import sys
from pathlib import Path
from runpy import run_path
from zipfile import ZipFile

write_table = run_path(str(Path(__file__).with_name('build-plagne-altitude.py')))['write_table']
SOURCE = 'https://seez.fr/wp-content/uploads/Horaires-de-la-navette-Ecudets-hiver-26-27.pdf'
STOPS = [
    ('seez', 'Séez Centre', 45.6229959, 6.7992531),
    ('breuil', 'Croix du Breuil', 45.6209115, 6.8061348),
    ('villard-dessous', 'Villard-Dessous', 45.6239266, 6.8091813),
    ('villard-dessus', 'Villard-Dessus', 45.6267225, 6.8124984),
    ('noyerai', 'Le Noyerai', 45.6201699, 6.8204177),
    ('molliebon', 'Molliebon', 45.6228560, 6.8186140),
    ('ecudets', 'Les Écudets – Télésiège', 45.6325632, 6.8220536),
]
OUTBOUND = (
    '09:15 09:16 09:17 09:18 09:19 09:21 09:25',
    '11:45 11:46 11:47 11:48 11:49 11:51 11:55',
    '13:15 13:16 13:17 13:18 13:19 13:21 13:25',
    '16:45 16:46 16:47 16:48 16:49 16:51 16:55',
)
INBOUND = (
    '09:30 09:33 09:35 09:37 09:39 09:41 09:42',
    '12:00 12:03 12:05 12:07 12:09 12:11 12:12',
    '13:30 13:33 13:35 13:37 13:39 13:41 13:42',
    '17:10 17:13 17:15 17:17 17:19 17:21 17:22',
)



def build(output):
    stop_ids = [stop[0] for stop in STOPS]
    names = {stop_id: name for stop_id, name, _, _ in STOPS}
    outbound = stop_ids
    inbound = outbound[::-1]
    trips, times = [], []
    for direction, (stops, departures) in enumerate(((outbound, OUTBOUND), (inbound, INBOUND))):
        for number, row in enumerate(departures, start=1):
            trip_id = f'winter-{direction}-{number}'
            trips.append(('seez-ecudets', 'winter', trip_id, names[stops[-1]], direction))
            for sequence, (stop_id, time) in enumerate(zip(stops, row.split(), strict=True), start=1):
                clock = time + ':00'
                times.append((trip_id, clock, clock, stop_id, sequence, int(sequence == len(stops)), int(sequence == 1)))
    with ZipFile(output, 'w') as archive:
        write_table(archive, 'agency', 'agency_id,agency_name,agency_url,agency_timezone',
                    [('haute-tarentaise', 'Navettes Haute-Tarentaise', SOURCE, 'Europe/Paris')])
        write_table(archive, 'routes', 'route_id,agency_id,route_short_name,route_long_name,route_type',
                    [('seez-ecudets', 'haute-tarentaise', 'Écudets', 'Séez – Les Écudets', 3)])
        write_table(archive, 'stops', 'stop_id,stop_name,stop_lat,stop_lon', STOPS)
        write_table(archive, 'calendar', 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date',
                    [('winter', 1, 1, 1, 1, 1, 1, 1, '20261219', '20270328')])
        write_table(archive, 'trips', 'route_id,service_id,trip_id,trip_headsign,direction_id', trips)
        write_table(archive, 'stop_times', 'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type', times)


if __name__ == '__main__':
    build(sys.argv[1])
