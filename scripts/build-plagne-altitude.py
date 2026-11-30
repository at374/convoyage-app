"""Build the published winter bus timetables for La Plagne.

Timetable: https://www.la-plagne.com/sites/default/files/brochures/pdf/PLAGNE%20CENTRE%20%20PLAGNE%201800%20%20PLAGNE%20BELLECOTE%20hiver%202026%202027.pdf
Villages timetable: https://www.la-plagne.com/sites/default/files/brochures/pdf/Plagne%20Villages%20-%20Plagne%20Soleil%202026%202027.pdf
Charmettes timetable: https://www.la-plagne.com/sites/default/files/brochures/pdf/Les%20Charmettes%20Plagne%20Centre%20Aime%202000%20hiver%202026%202027.pdf
Montchavin timetable: https://www.la-plagne.com/sites/default/files/brochures/pdf/Montchavin%20Les%20Coches%20hiver%202026%202027.pdf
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
    # OSM boarding platforms 5777501741 and 5777501744.
    ('villages-telebus', 'Plagne Villages – Télébus', 45.5062200, 6.6843224),
    ('villages-sommet', 'Plagne Villages – Sommet', 45.5044323, 6.6883934),
    # Coordinates published by La Plagne for the named shuttle stops.
    ('charmettes', 'Les Charmettes', 45.535493, 6.671799),
    ('bobsleigh', 'Piste de Bobsleigh', 45.519837, 6.683011),
    ('aime2000', 'Plagne Aime 2000', 45.510015, 6.667830),
    # OSM boarding platforms 6184249030 and 5603045793, and official Patinoire stop.
    ('montchavin', 'Montchavin – Village', 45.5602489, 6.7339975),
    ('coches', 'Les Coches – Office de tourisme', 45.5551580, 6.7268179),
    ('patinoire', 'Les Coches – Pignard / Patinoire', 45.553697, 6.733829),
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
    # The Soleil column does not distinguish the Cervin and Granges platforms.
    # Use the three timed calls whose boarding points are unambiguous.
    for departure in range(8 * 60 + 55, 23 * 60 + 16, 20):
        trip_id = f'villages-{departure // 60:02d}{departure % 60:02d}'
        trips.append(('villages', 'winter', trip_id, 'Plagne Villages – Télébus (boucle)', 0))
        for sequence, (stop, offset) in enumerate(
            [('villages-telebus', 0), ('villages-sommet', 5), ('villages-telebus', 10)], start=1
        ):
            time = clock(departure + offset)
            times.append((trip_id, time, time, stop, sequence, int(sequence == 3), int(sequence == 1)))
    charmettes_stops = ('charmettes', 'bobsleigh', 'centre', 'aime2000')
    outbound = [420, 475, *range(540, 1201, 60), 1350, 1410]
    inbound = [*range(450, 1171, 60), 1320, 1380, 1440]
    for direction, departures, stop_ids, terminus in (
        (0, outbound, charmettes_stops, 'Plagne Aime 2000'),
        (1, inbound, charmettes_stops[::-1], 'Les Charmettes'),
    ):
        for departure in departures:
            trip_id = f'charmettes-{direction}-{departure}'
            offsets = (0, 10, 25, 35) if direction == 0 and departure == 475 else (0, 10, 20, 30)
            trips.append(('charmettes', 'winter', trip_id, terminus, direction))
            for sequence, (stop, offset) in enumerate(zip(stop_ids, offsets, strict=True), start=1):
                time = clock(departure + offset)
                times.append((trip_id, time, time, stop, sequence, int(sequence == 4), int(sequence == 1)))
    for departure in (1025, 1065, 1105, 1145, 1185, 1225, 1305, 1345, 1385):
        trip_id = f'coches-{departure}'
        trips.append(('coches', 'montchavin-winter', trip_id, 'Les Coches via Patinoire', 0))
        for sequence, stop in enumerate(('montchavin', 'coches', 'patinoire', 'coches'), start=1):
            time = clock(departure + 10 * (sequence - 1))
            times.append((trip_id, time, time, stop, sequence, int(sequence == 4), int(sequence == 1)))
    with ZipFile(output, 'w') as archive:
        write_table(archive, 'agency', 'agency_id,agency_name,agency_url,agency_timezone',
                    [('plagne', 'Navettes de La Plagne', OPERATOR_URL, 'Europe/Paris')])
        write_table(archive, 'routes', 'route_id,agency_id,route_short_name,route_long_name,route_type',
                    [('centre-bellecote', 'plagne', 'Bellecôte', 'Plagne Centre – Plagne Bellecôte', 3),
                     ('villages', 'plagne', 'Villages', 'Plagne Soleil – Plagne Villages', 3),
                     ('charmettes', 'plagne', 'Charmettes', 'Les Charmettes – Plagne Aime 2000', 3),
                     ('coches', 'plagne', 'Les Coches', 'Montchavin – Les Coches – Patinoire', 3)])
        write_table(archive, 'stops', 'stop_id,stop_name,stop_lat,stop_lon', STOPS)
        write_table(archive, 'calendar',
                    'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date',
                    [('winter', 1, 1, 1, 1, 1, 1, 1, '20261212', '20270424'),
                     ('montchavin-winter', 1, 1, 1, 1, 1, 1, 1, '20261212', '20270417')])
        write_table(archive, 'trips', 'route_id,service_id,trip_id,trip_headsign,direction_id', trips)
        write_table(archive, 'stop_times',
                    'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type', times)


if __name__ == '__main__':
    build(sys.argv[1])
