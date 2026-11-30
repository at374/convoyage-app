"""Build the daily winter 2026–27 Arc 1600–Courbaton shuttle.

Timetable: https://www.lesarcs.com/fr/guide-pratique-les-arcs/se-deplacer-et-se-stationner/navettes-arc-1600
Stop locations: Navettes Bourg-Saint-Maurice GTFS, transport.data.gouv.fr.
"""
import sys
from pathlib import Path
from runpy import run_path
from zipfile import ZipFile

write_table = run_path(str(Path(__file__).with_name('build-plagne-altitude.py')))['write_table']
SOURCE = 'https://www.lesarcs.com/fr/guide-pratique-les-arcs/se-deplacer-et-se-stationner/navettes-arc-1600'
# The timetable gives one reference column for two Courbaton stops.
# Use the village terminus from the network plan, without assigning a time to the school stop.
STOPS = [
    ('arc1600', 'Arc 1600 – Gare routière', 45.59853806, 6.79562861),
    ('courbaton', 'Courbaton – Horaire de référence', 45.60348889, 6.79854139),
]
OUTBOUND = ('08:45 08:50', '09:55 10:00', '13:25 13:30', '17:45 17:55', '18:55 19:00')
INBOUND = ('08:50 09:00', '10:00 10:10', '13:30 13:40', '19:00 19:10')



def build(output):
    stop_ids = [stop[0] for stop in STOPS]
    names = {stop_id: name for stop_id, name, _, _ in STOPS}
    outbound = stop_ids
    inbound = outbound[::-1]
    trips, times = [], []
    for direction, (stops, departures) in enumerate(((outbound, OUTBOUND), (inbound, INBOUND))):
        for number, row in enumerate(departures, start=1):
            trip_id = f'winter-{direction}-{number}'
            trips.append(('courbaton', 'winter', trip_id, names[stops[-1]], direction))
            for sequence, (stop_id, time) in enumerate(zip(stops, row.split(), strict=True), start=1):
                clock = time + ':00'
                times.append((trip_id, clock, clock, stop_id, sequence, int(sequence == len(stops)), int(sequence == 1)))
    with ZipFile(output, 'w') as archive:
        write_table(archive, 'agency', 'agency_id,agency_name,agency_url,agency_timezone',
                    [('haute-tarentaise', 'Navettes Haute-Tarentaise', SOURCE, 'Europe/Paris')])
        write_table(archive, 'routes', 'route_id,agency_id,route_short_name,route_long_name,route_type',
                    [('courbaton', 'haute-tarentaise', 'Courbaton', 'Arc 1600 – Courbaton', 3)])
        write_table(archive, 'stops', 'stop_id,stop_name,stop_lat,stop_lon', STOPS)
        write_table(archive, 'calendar', 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date',
                    [('winter', 1, 1, 1, 1, 1, 1, 1, '20261212', '20270424')])
        write_table(archive, 'trips', 'route_id,service_id,trip_id,trip_headsign,direction_id', trips)
        write_table(archive, 'stop_times', 'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type', times)


if __name__ == '__main__':
    build(sys.argv[1])
