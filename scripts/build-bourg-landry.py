"""Build the daily winter 2026–27 Bourg-Saint-Maurice–Landry shuttle.

Timetable: https://www.lesarcs.com/fr/guide-pratique-les-arcs/se-deplacer-et-se-stationner/navettes-bourg-saint-maurice
Stop locations: Navettes Bourg-Saint-Maurice GTFS, transport.data.gouv.fr.
"""
import sys
from pathlib import Path
from runpy import run_path
from zipfile import ZipFile

write_table = run_path(str(Path(__file__).with_name('build-plagne-altitude.py')))['write_table']
SOURCE = 'https://www.lesarcs.com/fr/guide-pratique-les-arcs/se-deplacer-et-se-stationner/navettes-bourg-saint-maurice'
STOPS = [
    ('funiculaire', 'Bourg-Saint-Maurice – Funiculaire', 45.61436, 6.77377),
    ('savoy', 'Le Savoy', 45.61591, 6.77023),
    ('alpins', 'Alpins', 45.61324, 6.76707),
    ('regence', 'La Régence', 45.61049, 6.76460),
    ('kayak', 'Base de kayak', 45.60314, 6.76579),
    ('plans', 'Hauteville – Les Plans', 45.59621, 6.76045),
    ('petit-gondon', 'Petit Gondon', 45.58534, 6.75236),
    ('grand-gondon', 'Grand Gondon', 45.58257, 6.74945),
    ('villards', 'Les Villards (vallée)', 45.57868, 6.74417),
    ('landry-centre', 'Landry Centre', 45.57128, 6.73929),
    ('landry-eden', 'Landry Éden – Parking du Perrey', 45.57617, 6.73418),
    ('arbonne', 'Jardins de l’Arbonne', 45.61114, 6.76494),
]
OUTBOUND = [
    '08:30 08:32 08:35 08:36 08:37 08:38 08:40 08:42 08:43 08:45 08:50',
    '12:05 12:07 12:10 12:11 12:12 12:13 12:15 12:17 12:18 12:20 12:25',
    '13:05 13:07 13:10 13:11 13:12 13:13 13:15 13:17 13:18 13:20 13:25',
    '16:15 16:17 16:20 16:21 16:22 16:23 16:25 16:27 16:28 16:30 16:35',
    '17:15 17:17 17:20 17:21 17:22 17:23 17:25 17:27 17:28 17:30 17:35',
    '18:15 18:17 18:20 18:21 18:22 18:23 18:25 18:27 18:28 18:30 18:35',
]
INBOUND = [
    '07:55 07:57 07:58 08:00 08:01 08:03 08:05 08:07 08:09 08:10 08:12 08:15',
    '08:55 08:57 08:58 09:00 09:01 09:03 09:05 09:07 09:09 09:10 09:12 09:15',
    '12:30 12:32 12:33 12:35 12:36 12:38 12:40 12:42 12:44 12:45 12:47 12:50',
    '14:25 14:27 14:28 14:30 14:31 14:33 14:35 14:37 14:39 14:40 14:42 14:45',
    '16:40 16:42 16:43 16:45 16:46 16:48 16:50 16:52 16:54 16:55 16:57 17:00',
    '17:40 17:42 17:43 17:45 17:46 17:48 17:50 17:52 17:54 17:55 17:57 18:00',
]


def build(output):
    stop_ids = [stop[0] for stop in STOPS]
    names = {stop_id: name for stop_id, name, _, _ in STOPS}
    outbound = stop_ids[:-1]
    inbound = outbound[::-1]
    inbound.insert(inbound.index('alpins'), 'arbonne')
    trips, times = [], []
    for direction, (stops, departures) in enumerate(((outbound, OUTBOUND), (inbound, INBOUND))):
        for number, row in enumerate(departures, start=1):
            trip_id = f'winter-{direction}-{number}'
            trips.append(('bourg-landry', 'winter', trip_id, names[stops[-1]], direction))
            for sequence, (stop_id, time) in enumerate(zip(stops, row.split(), strict=True), start=1):
                clock = time + ':00'
                times.append((trip_id, clock, clock, stop_id, sequence, int(sequence == len(stops)), int(sequence == 1)))
    with ZipFile(output, 'w') as archive:
        write_table(archive, 'agency', 'agency_id,agency_name,agency_url,agency_timezone',
                    [('haute-tarentaise', 'Navettes Haute-Tarentaise', SOURCE, 'Europe/Paris')])
        write_table(archive, 'routes', 'route_id,agency_id,route_short_name,route_long_name,route_type',
                    [('bourg-landry', 'haute-tarentaise', 'Bourg–Landry', 'Bourg-Saint-Maurice – Landry', 3)])
        write_table(archive, 'stops', 'stop_id,stop_name,stop_lat,stop_lon', STOPS)
        write_table(archive, 'calendar', 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date',
                    [('winter', 1, 1, 1, 1, 1, 1, 1, '20261212', '20270424')])
        write_table(archive, 'trips', 'route_id,service_id,trip_id,trip_headsign,direction_id', trips)
        write_table(archive, 'stop_times', 'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type', times)


if __name__ == '__main__':
    build(sys.argv[1])
