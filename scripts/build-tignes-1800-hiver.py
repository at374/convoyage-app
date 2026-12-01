"""Build the daily winter 2026–27 Tignes 1800–2100 shuttle.

Timetable: https://public.tignes.net/TIGNES.NET/NAVETTES/TIGNES_1800_HIVER.pdf
Stop locations: Official Tignes GTFS.
"""
import sys
from pathlib import Path
from runpy import run_path
from zipfile import ZipFile

write_table = run_path(str(Path(__file__).with_name('build-plagne-altitude.py')))['write_table']
SOURCE = 'https://public.tignes.net/TIGNES.NET/NAVETTES/TIGNES_1800_HIVER.pdf'


# Intermediate stops lack published times. Continuous-service windows lack a
# published interval. The 12–18 Dec 02:15 return has an inconsistent arrival.
STOPS = [
    ('gare', 'Tignes 2100 – Gare routière', 45.469638, 6.907286),
    ('tignes1800', 'Tignes 1800 (B2)', 45.495601, 6.927233),
]
CALENDAR = (
    ('early', 1, 1, 1, 1, 1, 1, 1, '20261212', '20261218'),
    ('winter', 1, 1, 1, 1, 1, 1, 1, '20261219', '20270502'),
    ('weekday', 1, 1, 1, 1, 1, 0, 0, '20261219', '20270502'),
)
# Each row provides a list of published departures and/or explicit quarter-hour windows.
SCHEDULES = (
    ('early', 0, '07:00 07:30 08:00 13:00 18:00 18:30 19:00 19:30 20:00 20:30 21:00 22:00 24:00 26:00',
     ((510, 750), (810, 1050))),
    ('early', 1, '07:15 07:45 08:15 12:45 13:15 18:15 18:45 19:15 19:45 20:15 20:45 21:15 22:15 24:15',
     ((525, 750), (825, 1065))),
    ('winter', 0, '07:00 07:30 08:00 08:30 12:30 13:00 13:30 13:45 14:00 14:15 14:30 14:45 15:00 18:00 18:30 19:00 19:30 20:30 21:15 22:00 23:15 24:00 26:00',
     ((540, 720),)),
    ('winter', 1, '07:15 07:45 08:15 12:15 12:45 13:15 13:30 13:45 14:00 14:15 14:30 14:45 17:45 18:15 18:45 19:15 19:45 20:45 21:00 22:15 23:00 24:15 26:15',
     ((525, 705),)),
    ('weekday', 0, '18:15 18:45 19:15 19:45', ()),
    ('weekday', 1, '18:00 18:30 19:00 19:30', ()),
)


def clock(minutes):
    hour, minute = divmod(minutes, 60)
    return f'{hour:02d}:{minute:02d}:00'



def build(output):
    stop_ids = [stop[0] for stop in STOPS]
    names = {stop_id: name for stop_id, name, _, _ in STOPS}
    trips, times = [], []
    for service, direction, departures, windows in SCHEDULES:
        stops = stop_ids[::-1] if direction else stop_ids
        minutes = [int(time[:2]) * 60 + int(time[3:]) for time in departures.split()]
        for first, last in windows:
            minutes.extend(range(first, last + 1, 15))
        for departure in sorted(minutes):
            trip_id = f'{service}-{direction}-{departure}'
            trips.append(('1800', service, trip_id, names[stops[-1]], direction))
            times.append((trip_id, clock(departure), clock(departure), stops[0], 1, 0, 1))
            arrival = clock(departure + 15)
            times.append((trip_id, arrival, arrival, stops[1], 2, 1, 0))
    with ZipFile(output, 'w') as archive:
        write_table(archive, 'agency', 'agency_id,agency_name,agency_url,agency_timezone',
                    [('haute-tarentaise', 'Navettes Haute-Tarentaise', SOURCE, 'Europe/Paris')])
        write_table(archive, 'routes', 'route_id,agency_id,route_short_name,route_long_name,route_type',
                    [('1800', 'haute-tarentaise', '1800', 'Tignes 2100 – Tignes 1800', 3)])
        write_table(archive, 'stops', 'stop_id,stop_name,stop_lat,stop_lon', STOPS)
        write_table(archive, 'calendar', 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date',
                    CALENDAR)
        write_table(archive, 'trips', 'route_id,service_id,trip_id,trip_headsign,direction_id', trips)
        write_table(archive, 'stop_times', 'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type', times)


if __name__ == '__main__':
    build(sys.argv[1])
