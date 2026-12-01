"""Build the daily winter 2026–27 Tignes 1550–1800 shuttle.

Timetable: https://public.tignes.net/TIGNES.NET/NAVETTES/TIGNES_1550_HIVER.pdf
Stop locations: Official Tignes GTFS.
"""
import sys
from pathlib import Path
from runpy import run_path
from zipfile import ZipFile

write_table = run_path(str(Path(__file__).with_name('build-plagne-altitude.py')))['write_table']
SOURCE = 'https://public.tignes.net/TIGNES.NET/NAVETTES/TIGNES_1550_HIVER.pdf'

# Only the two stops with an explicit time in each direction are included.
STOPS = [
    ('ascenseur', 'Tignes 1550 – Ascenseur des Brévières', 45.50687, 6.921583),
    ('tignes1800', 'Tignes 1800 (B2)', 45.495601, 6.927233),
]
OUTBOUND = (
    '08:00 08:15', '08:30 08:45', '16:30 16:45', '17:00 17:15',
    '17:30 17:45', '18:00 18:15', '18:30 18:45', '19:00 19:15',
    '20:15 20:30', '20:45 21:00', '21:45 22:00', '22:15 22:30',
    '22:45 23:00', '23:45 24:00',
)
INBOUND = (
    '08:15 08:30', '16:45 17:00', '17:15 17:30', '17:45 18:00',
    '18:15 18:30', '18:45 19:00', '19:15 19:30', '20:30 20:45',
    '21:30 21:45', '22:00 22:15', '22:30 22:45', '23:30 23:45',
    '24:00 24:15',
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
            trips.append(('1550', 'winter', trip_id, names[stops[-1]], direction))
            for sequence, (stop_id, time) in enumerate(zip(stops, row.split(), strict=True), start=1):
                clock = time + ':00'
                times.append((trip_id, clock, clock, stop_id, sequence, int(sequence == len(stops)), int(sequence == 1)))
    with ZipFile(output, 'w') as archive:
        write_table(archive, 'agency', 'agency_id,agency_name,agency_url,agency_timezone',
                    [('haute-tarentaise', 'Navettes Haute-Tarentaise', SOURCE, 'Europe/Paris')])
        write_table(archive, 'routes', 'route_id,agency_id,route_short_name,route_long_name,route_type',
                    [('1550', 'haute-tarentaise', '1550', 'Tignes 1550 – Tignes 1800', 3)])
        write_table(archive, 'stops', 'stop_id,stop_name,stop_lat,stop_lon', STOPS)
        write_table(archive, 'calendar', 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date',
                    [('winter', 1, 1, 1, 1, 1, 1, 1, '20261212', '20270502')])
        write_table(archive, 'trips', 'route_id,service_id,trip_id,trip_headsign,direction_id', trips)
        write_table(archive, 'stop_times', 'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type', times)


if __name__ == '__main__':
    build(sys.argv[1])
