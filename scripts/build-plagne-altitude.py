"""Build the published Plagne Centre → Bellecôte winter bus timetable.

Timetable: https://www.la-plagne.com/sites/default/files/brochures/pdf/PLAGNE%20CENTRE%20%20PLAGNE%201800%20%20PLAGNE%20BELLECOTE%20hiver%202026%202027.pdf
Season: https://www.la-plagne.com/dates-d-ouverture
"""
import csv
import io
import sys
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

OPERATOR_URL = 'https://www.la-plagne.com/decouvrir-la-plagne/pratique/navettes-liaisons/navettes-liaisons-en-altitude'

# OpenStreetMap contributors, https://www.openstreetmap.org/copyright
# Boarding platforms: nodes 2735895255 and 5777501724.
STOPS = [
    ('centre', 'Plagne Centre – Gare routière', 45.5067276, 6.6757305),
    ('bellecote', 'Plagne Bellecôte', 45.5149499, 6.6974908),
]

# The published column « Plagne 1800 » has no named platform, and
# the local stop plan lists several different boarding points there.
DEPARTURES = [
    *range(8 * 60 + 30, 20 * 60 + 16, 15),
    20 * 60 + 45,
    *range(21 * 60 + 15, 23 * 60 + 16, 15),
]


def clock(minutes):
    return f'{minutes // 60:02d}:{minutes % 60:02d}:00'


def write_table(archive, name, header, rows):
    buffer = io.StringIO(newline='')
    writer = csv.writer(buffer, lineterminator='\n')
    writer.writerow(header.split(','))
    writer.writerows(rows)
    archive.writestr(ZipInfo(name + '.txt'), buffer.getvalue(), ZIP_DEFLATED)


def build(output):
    trips = []
    times = []
    for departure in DEPARTURES:
        trip_id = f'bellecote-{departure // 60:02d}{departure % 60:02d}'
        trips.append(('centre-bellecote', 'winter', trip_id, 'Plagne Bellecôte', 0))
        first, last = clock(departure), clock(departure + 20)
        times.extend([
            (trip_id, first, first, 'centre', 1, 0, 1),
            (trip_id, last, last, 'bellecote', 2, 1, 0),
        ])
    with ZipFile(output, 'w') as archive:
        write_table(archive, 'agency', 'agency_id,agency_name,agency_url,agency_timezone',
                    [('plagne', 'Navettes de La Plagne', OPERATOR_URL, 'Europe/Paris')])
        write_table(archive, 'routes', 'route_id,agency_id,route_short_name,route_long_name,route_type',
                    [('centre-bellecote', 'plagne', 'Bellecôte', 'Plagne Centre – Plagne Bellecôte', 3)])
        write_table(archive, 'stops', 'stop_id,stop_name,stop_lat,stop_lon', STOPS)
        write_table(archive, 'calendar',
                    'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date',
                    [('winter', 1, 1, 1, 1, 1, 1, 1, '20261212', '20270424')])
        write_table(archive, 'trips', 'route_id,service_id,trip_id,trip_headsign,direction_id', trips)
        write_table(archive, 'stop_times',
                    'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type', times)


if __name__ == '__main__':
    build(sys.argv[1])
