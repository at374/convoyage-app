"""Build the daily winter 2026–27 Sainte-Foy–Villaroger shuttle.

Timetable: https://www.saintefoy-tarentaise.fr/wp-content/uploads/2026/11/Horaire-navette-Sainte-Foy-hiver.pdf#page=2
Stop locations: OpenStreetMap contributors.
"""
import sys
from pathlib import Path
from runpy import run_path
from zipfile import ZipFile

write_table = run_path(str(Path(__file__).with_name('build-plagne-altitude.py')))['write_table']
SOURCE = 'https://www.saintefoy-tarentaise.fr/wp-content/uploads/2026/11/Horaire-navette-Sainte-Foy-hiver.pdf#page=2'

STOPS = [
    ('village', 'Sainte-Foy – Village (chef-lieu)', 45.5903307, 6.8837044),
    ('mairie', 'Villaroger – Place de la mairie', 45.5914738, 6.8743408),
    ('pres-station', 'Villaroger – Les Prés Station', 45.5951224, 6.8641457),
    ('pres-est', 'Villaroger – Les Prés Est', 45.5922865, 6.8678632),
    ('planay', 'Villaroger – La Planay', 45.5831771, 6.8745030),
]
PERIODS = (
    ('noel', '20261219', '20270103'),
    ('hiver', '20270206', '20270307'),
    ('printemps', '20270403', '20270418'),
)
OUTBOUND = (
    '08:55 09:00 09:04 09:07 09:10', '12:00 12:05 12:09 12:12 12:15',
    '13:00 13:05 13:09 13:12 13:15', '14:00 14:05 14:09 14:12 14:15',
    '16:00 16:05 16:09 16:12 16:15', '17:00 17:05 17:09 17:12 17:15',
)
INBOUND = (
    '09:10 09:13 09:16 09:20 09:25', '12:15 12:18 12:21 12:25 12:30',
    '13:15 13:18 13:21 13:25 13:30', '14:15 14:18 14:21 14:25 14:30',
    '16:15 16:18 16:21 16:25 16:30', '17:15 17:18 17:21 17:25 17:30',
)



def build(output):
    stop_ids = [stop[0] for stop in STOPS]
    names = {stop_id: name for stop_id, name, _, _ in STOPS}
    outbound = stop_ids
    inbound = outbound[::-1]
    trips, times = [], []
    for direction, (stops, departures) in enumerate(((outbound, OUTBOUND), (inbound, INBOUND))):
        for service, _, _ in PERIODS:
            for number, row in enumerate(departures, start=1):
                trip_id = f'{service}-{direction}-{number}'
                trips.append(('villaroger', service, trip_id, names[stops[-1]], direction))
                for sequence, (stop_id, time) in enumerate(zip(stops, row.split(), strict=True), start=1):
                    clock = time + ':00'
                    times.append((trip_id, clock, clock, stop_id, sequence, int(sequence == len(stops)), int(sequence == 1)))
    with ZipFile(output, 'w') as archive:
        write_table(archive, 'agency', 'agency_id,agency_name,agency_url,agency_timezone',
                    [('haute-tarentaise', 'Navettes Haute-Tarentaise', SOURCE, 'Europe/Paris')])
        write_table(archive, 'routes', 'route_id,agency_id,route_short_name,route_long_name,route_type',
                    [('villaroger', 'haute-tarentaise', 'Villaroger', 'Sainte-Foy – Villaroger', 3)])
        write_table(archive, 'stops', 'stop_id,stop_name,stop_lat,stop_lon', STOPS)
        write_table(archive, 'calendar', 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date',
                    [(service, 1, 1, 1, 1, 1, 1, 1, first, last) for service, first, last in PERIODS])
        write_table(archive, 'trips', 'route_id,service_id,trip_id,trip_headsign,direction_id', trips)
        write_table(archive, 'stop_times', 'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type', times)


if __name__ == '__main__':
    build(sys.argv[1])
