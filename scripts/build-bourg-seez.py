"""Build the daily winter 2026–27 Bourg-Saint-Maurice–Séez line C.

Timetable: https://seez.fr/wp-content/uploads/FH-LigneC-2026-2027-HD.pdf
Stop locations: Navettes Bourg-Saint-Maurice GTFS, transport.data.gouv.fr.
"""
import sys
from pathlib import Path
from runpy import run_path
from zipfile import ZipFile

write_table = run_path(str(Path(__file__).with_name('build-plagne-altitude.py')))['write_table']
SOURCE = 'https://seez.fr/wp-content/uploads/FH-LigneC-2026-2027-HD.pdf'
STOPS = [
    ('73054370', 'Bourg-Saint-Maurice – Funiculaire', 45.61436000, 6.77377000),
    ('73054280', 'Bourg-Saint-Maurice – Gare SNCF', 45.61905806, 6.77091500),
    ('73054251', 'Le Stade', 45.62211000, 6.77553000),
    ('73054230', 'Camping', 45.62256000, 6.78467000),
    ('73285151', 'ZA Les Glières', 45.62060000, 6.79006000),
    ('194', 'Les Contamines', 45.62344000, 6.79486389),
    ('73285161', 'Foyer Rural', 45.62402889, 6.79700194),
    ('73285171', 'Séez Centre', 45.62309000, 6.79897000),
    ('73285140', 'Séez – École maternelle', 45.62075194, 6.80442611),
    ('73285172', 'Séez Centre', 45.62317000, 6.79898000),
    ('73285162', 'Foyer Rural', 45.62414194, 6.79693750),
    ('195', 'Les Contamines', 45.62356944, 6.79476000),
    ('73285152', 'ZA Les Glières', 45.62069000, 6.79013000),
    ('73054232', 'Camping', 45.62248000, 6.78562000),
    ('73054252', 'Le Stade', 45.62174111, 6.77453694),
    ('73054272', 'Arc en Ciel', 45.61902000, 6.77276000),
]
OUTBOUND_STOPS = ('73054370', '73054280', '73054251', '73054230', '73285151', '194', '73285161', '73285171', '73285140')
INBOUND_STOPS = ('73285140', '73285172', '73285162', '195', '73285152', '73054232', '73054252', '73054272', '73054370')

# Half-hourly patterns from the summer/winter timetable. The return
# serves Arc en Ciel, while the outbound direction serves Gare SNCF.
PATTERNS = (
    (OUTBOUND_STOPS, range(440, 1101, 30), (0, 3, 5, 7, 8, 9, 10, 11, 13)),
    (INBOUND_STOPS, range(425, 1116, 30), (0, 2, 3, 4, 5, 6, 8, 11, 14)),
)



def build(output):
    names = {stop_id: name for stop_id, name, _, _ in STOPS}
    trips, times = [], []
    for direction, (stops, departures, offsets) in enumerate(PATTERNS):
        for number, departure in enumerate(departures, start=1):
            trip_id = f'winter-{direction}-{number}'
            trips.append(('C', 'winter', trip_id, names[stops[-1]], direction))
            for sequence, (stop_id, offset) in enumerate(zip(stops, offsets, strict=True), start=1):
                hour, minute = divmod(departure + offset, 60)
                clock = f'{hour:02d}:{minute:02d}:00'
                times.append((trip_id, clock, clock, stop_id, sequence, int(sequence == len(stops)), int(sequence == 1)))
    with ZipFile(output, 'w') as archive:
        write_table(archive, 'agency', 'agency_id,agency_name,agency_url,agency_timezone',
                    [('haute-tarentaise', 'Navettes Haute-Tarentaise', SOURCE, 'Europe/Paris')])
        write_table(archive, 'routes', 'route_id,agency_id,route_short_name,route_long_name,route_type',
                    [('C', 'haute-tarentaise', 'C', 'Bourg-Saint-Maurice – Séez', 3)])
        write_table(archive, 'stops', 'stop_id,stop_name,stop_lat,stop_lon', STOPS)
        write_table(archive, 'calendar', 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date',
                    [('winter', 1, 1, 1, 1, 1, 1, 1, '20261212', '20270430')])
        write_table(archive, 'trips', 'route_id,service_id,trip_id,trip_headsign,direction_id', trips)
        write_table(archive, 'stop_times', 'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type', times)


if __name__ == '__main__':
    build(sys.argv[1])
