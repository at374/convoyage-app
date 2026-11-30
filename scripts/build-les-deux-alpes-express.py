"""Build the winter 2026–27 Les 2 Alpes lines 1 to 8 GTFS.
Usage: python build-les-deux-alpes-express.py official-stop-source.zip output.zip
Stop source: https://transport-data-gouv-fr-resource-history-prod.cellar-c2.services.clever-cloud.com/83810/83810.20260122.171349.183237.zip
Line 8: https://www.mairie2alpes.fr/wp-content/uploads/2026/11/HIV-26-27_LES-2-ALPES_LIGNE-8.pdf
Line 7: https://www.mairie2alpes.fr/wp-content/uploads/2026/11/HIV-26-27_LES-2-ALPES_LIGNE-7.pdf
Line 6: https://www.mairie2alpes.fr/wp-content/uploads/2026/11/HIV-26-27_LES-2-ALPES_LIGNE-6-NOCTURNE.pdf
Line 5: https://www.mairie2alpes.fr/wp-content/uploads/2026/11/HIV-26-27_LES-2-ALPES_LIGNE-5-NOCTURNE.pdf
Line 4: https://www.mairie2alpes.fr/wp-content/uploads/2026/11/HIV-26-27_LES-2-ALPES_SAISONS-COMBINEES_LIGNE-4.pdf
Line 3: https://www.mairie2alpes.fr/wp-content/uploads/2026/11/HIV-26-27_LES-2-ALPES_SAISONS-COMBINEES_LIGNE-3.pdf
Line 2: https://www.mairie2alpes.fr/wp-content/uploads/2026/11/HIV-26-27_LES-2-ALPES_SAISONS-COMBINEES_LIGNE-2.pdf
Line 1: https://www.mairie2alpes.fr/wp-content/uploads/2026/11/HIV-26-27_LES-2-ALPES_SAISONS-COMBINEES_LIGNE-1.pdf
"""
import csv
from datetime import date, timedelta
import io
import sys
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

# Stop IDs follow the former official line 1, including platforms by direction.
STOPS = [
    ('60203', 'Parking de la Passerelle', 0),
    ('112100', 'Les Glaciers', 1),
    ('60301', 'Maison Médicale', 2),
    ('61703', "Mur d’Escalade", 3),
    ('60400', 'Palais des Sports', 4),
    ('168503', 'Diamant', 6),
    ('60603', 'Les Bleuets', 7),
    ('61103', 'Télécabine de Venosc', 10),
    ('61203', 'Télémixte du Diable', 12),
    ('61303', 'Les Vikings', 13),
    ('61403', 'Côte Brune', 14),
    ('60500', 'Maison du Tourisme – Jandri', 17),
    ('60401', 'Palais des Sports', 18),
    ('61703', "Mur d’Escalade", 19),
    ('60301', 'Maison Médicale', 20),
    ('112101', 'Les Glaciers', 21),
    ('60203', 'Parking de la Passerelle', 22),
]


JANDRI_STOPS = [
    ('60500', 'Maison du Tourisme – Jandri', 0),
    ('60401', 'Palais des Sports', 1),
    ('61703', "Mur d’Escalade", 2),
    ('156203', 'Belle Étoile', 4),
    ('61903', 'Le Lautaret', 6),
    ('62003', 'La Meije', 7),
    ('59403', 'Village 1800', 12),
    ('59503', 'Petite Aiguille', 14),
    ('59603', 'Arc-en-Ciel', 15),
    ('59803', 'Vénéon', 16),
    ('59903', 'La Buissonnière', 17),
    ('60103', 'Les Prairies', 18),
    ('112100', 'Les Glaciers', 19),
    ('60301', 'Maison Médicale', 20),
    ('61703', "Mur d’Escalade", 21),
    ('60400', 'Palais des Sports', 22),
    ('60500', 'Maison du Tourisme – Jandri', 25),
]

JANDRI_DEPARTURES = (
    '07:00 07:30 07:45 08:00 08:15 08:30 08:45 09:00 09:15 09:30 09:45 10:00 10:30 '
    '11:00 11:15 11:30 11:45 12:00 12:15 12:30 12:45 13:00 13:15 13:30 13:45 14:00 '
    '14:30 15:00 15:30 15:45 16:00 16:15 16:30 16:45 17:00 17:15 17:30 17:45 18:00 18:15 18:30'
).split()

# The municipal timetable marks these departures with a red outline.
JANDRI_PEAK = set((
    '07:45 08:15 08:45 09:15 09:45 11:15 11:45 12:15 12:45 '
    '13:15 13:45 15:45 16:15 16:45 17:15 17:45 18:15'
).split())


# The row order follows the municipal grid, including repeated stops.
VENOSC_STOPS = (
    '61103 61203 61303 61403 60500 60401 61703 60301 112101 60203 '
    '112100 60301 61703 60400 168503 60603 61103 61203 61303 61403 60500 '
    '60401 61703 156203 61903 62003 59403 59503 59603 59803 59903 60103 '
    '112100 60301 61703 60400 168503 60603 61103 61203 61303 61403 60500'
).split()

VENOSC_TO_BLEUETS = (0, 2, 3, 4, 7, 8, 9, 10, 11, 15, 16, 17, 18, 19, 21, 22)
VENOSC_TO_JANDRI = VENOSC_TO_BLEUETS + (25, 27, 28, 29, 32)
JANDRI_VIA_1800 = (0, 1, 2, 4, 6, 7, 12, 14, 15, 16, 17, 18, 19, 20, 21, 22, 24, 25, 28, 30, 31, 32, 35)


def venosc_courses():
    yield ('winter', '07:10 07:35 08:00', VENOSC_STOPS[:16], VENOSC_TO_BLEUETS)
    yield ('winter', '08:25', VENOSC_STOPS[:21] + VENOSC_STOPS[23:],
           VENOSC_TO_JANDRI + tuple(42 + offset for offset in JANDRI_VIA_1800[3:]))
    yield ('winter', '09:52 10:45 15:52 16:27 17:02 17:37 18:12', VENOSC_STOPS[20:], JANDRI_VIA_1800)
    yield ('peak', '12:39', VENOSC_STOPS[4:16], (0, 1, 2, 3, 4, 6, 7, 8, 9, 10, 12, 13))
    yield ('peak', '12:55 13:20 13:45', VENOSC_STOPS[:16], VENOSC_TO_BLEUETS)
    yield ('winter', '14:10', VENOSC_STOPS[:21], VENOSC_TO_JANDRI)


SOLEIL_STOPS = [
    ('60803', 'Prince des Écrins'),
    ('60703', 'Alpheratz'),
    ('60903', 'Pléiades'),
    ('61003', 'Zone du Soleil'),
    ('60603', 'Les Bleuets'),
    ('61203', 'Télémixte du Diable'),
    ('61303', 'Les Vikings'),
    ('61403', 'Côte Brune'),
    ('60500', 'Maison du Tourisme – Jandri'),
    ('175303', 'Terres de Venosc'),
    ('60603', 'Les Bleuets'),
    ('62203', 'Le Belvédère'),
    ('60703', 'Alpheratz'),
    ('60803', 'Prince des Écrins'),
]

SOLEIL_OFFSETS = (0, 1, 2, 3, 4, 8, 9, 10, 17, 18, 19, 20, 21, 25)


def soleil_courses():
    yield ('winter', '07:00', 5, (0, 1, 2, 7, 8, 9, 10, 11, 15))
    yield ('peak', '07:10', 5, (0, 1, 2, 7, 8, 9, 10, 11, 15))
    yield ('winter', (
        '07:15 07:40 08:05 08:15 08:30 08:40 08:55 09:05 09:20 09:30 09:45 10:10 '
        '10:35 11:00 11:10 11:25 11:35 11:50 12:00 12:15 12:25 12:40 12:50 13:05 '
        '13:15 13:30 13:40 13:55 14:20 14:45 15:10 15:35 15:45 16:00 16:10 16:25 '
        '16:35 16:50 17:00 17:15 17:25 17:40 17:50 18:05 18:30 18:55'
    ), 0, SOLEIL_OFFSETS)
    yield ('peak', '07:25 07:50 09:55 10:20 10:45 14:05 14:30 14:55 15:20 18:15 18:40 19:05',
           0, SOLEIL_OFFSETS)
    yield ('school', '08:10 08:35 09:00 09:25 09:50 10:15 15:40 16:05 16:30 16:55 17:20 17:45',
           0, SOLEIL_OFFSETS)


def school_service_dates():
    # The timetable does not name a zone. Use Grenoble's official zone A dates:
    # https://www1.ac-grenoble.fr/media/39033/download
    for first_monday in (date(2026, 12, 21), date(2027, 2, 15)):
        for offset in range(14):
            day = first_monday + timedelta(days=offset)
            if day.weekday() < 5:
                yield ('school', day.strftime('%Y%m%d'), 1)


# The nocturne follows the 1800 loop with an extra stop at La Passerelle.
NOCTURNE_1800_STOPS = (
    '60500 60401 61703 156203 61903 62003 59403 59503 59603 59803 59903 60103 '
    '60203 112100 60301 61703 60400 60500'
).split()
NOCTURNE_1800_OFFSETS = (0, 1, 2, 4, 6, 7, 12, 14, 15, 16, 17, 18, 21, 22, 23, 24, 25, 30)


NOCTURNE_SOLEIL_STOPS = [stop_id for stop_id, _ in SOLEIL_STOPS]
NOCTURNE_SOLEIL_WITH_VENOSC = NOCTURNE_SOLEIL_STOPS[:5] + ['61103'] + NOCTURNE_SOLEIL_STOPS[5:]
NOCTURNE_SOLEIL_OFFSETS = (0, 1, 2, 3, 4, 9, 10, 11, 18, 19, 20, 21, 22, 26)
NOCTURNE_SOLEIL_VENOSC_OFFSETS = NOCTURNE_SOLEIL_OFFSETS[:5] + (7,) + NOCTURNE_SOLEIL_OFFSETS[5:]


def nocturne_soleil_courses():
    yield ('winter', '19:20 19:46 20:12 20:38', NOCTURNE_SOLEIL_WITH_VENOSC, NOCTURNE_SOLEIL_VENOSC_OFFSETS)
    late_departures = '21:04 21:30 21:56 22:22'
    yield ('usual_nocturne', late_departures, NOCTURNE_SOLEIL_STOPS, NOCTURNE_SOLEIL_OFFSETS)
    yield ('venosc_thursday', late_departures, NOCTURNE_SOLEIL_WITH_VENOSC, NOCTURNE_SOLEIL_VENOSC_OFFSETS)
    yield ('winter', '22:48 23:08', NOCTURNE_SOLEIL_STOPS, (0, 1, 2, 3, 4, 8, 9, 10, 12, 13, 14, 15, 16, 20))


def calendar_exceptions():
    yield from school_service_dates()
    first_thursday = date(2026, 12, 24)
    last_thursday = date(2027, 3, 11)
    for offset in range(0, (last_thursday - first_thursday).days + 1, 7):
        day = (first_thursday + timedelta(days=offset)).strftime('%Y%m%d')
        yield ('usual_nocturne', day, 2)


# Coordinates from the summer bus stop feed displayed by BusMaps:
# https://busmaps.com/fr/france/public_transit-line-MTL-2ALP-3371198356-1223697119
MONT_DE_LANS_STOPS = {
    'mont-de-lans-giratoire': ('Giratoire de Mont-de-Lans Village', 45.036392, 6.132293),
    'mont-de-lans-telesiege': ('Mont-de-Lans – Télésiège', 45.033464, 6.126702),
    'bons-les-oras': ('Bons – Les Oras', 45.034348, 6.119017),
    'bons-centre': ('Bons – Centre', 45.035134, 6.115020),
}


def mont_de_lans_courses():
    villages = tuple(MONT_DE_LANS_STOPS)
    yield (
        0, '07:00 08:05 11:00 13:15 14:10 17:15 18:15 19:15 20:20',
        villages + ('112100', '60301', '60400', '60500'),
        (0, 2, 5, 6, 16, 17, 19, 20),
    )
    yield (
        1, '09:30 12:15 13:45 16:45 17:45 18:45 19:40 23:30',
        ('60500', '60401', '60301', '112101') + villages[::-1],
        (0, 2, 5, 6, 16, 17, 18, 20),
    )


# Stop coordinates from the summer and school feeds displayed by BusMaps:
# https://busmaps.com/en/france/public_transit-line-BRD-VENOSC-3369399635-162965850
# https://busmaps.com/en/france/public_transit-line-Bdo03-332425496-1342731547
VENOSC_VALLEY_STOPS = {
    'oisans-gare': ('Le Bourg-d’Oisans – Gare routière', 45.062957, 6.025029),
    'les-ougiers': ('Venosc – Les Ougiers', 44.994892, 6.079008),
    'venosc-ballatin': ('Venosc – Ballatin', 44.988976, 6.115710),
    'venosc-sellier': ('Venosc – Place du Sellier', 44.990200, 6.116982),
    'venosc-eglise': ('Venosc – Église', 44.990276, 6.114961),
    'venosc-ville': ('Venosc – Ville', 44.992844, 6.116157),
    'venosc-telecabine-vallee': ('Télécabine de Venosc – gare aval', 44.987482, 6.115640),
    'bourg-arud': ('Venosc – Bourg d’Arud', 44.987001, 6.120940),
    'alleau': ('Venosc – L’Alleau', 44.984692, 6.121753),
    # Boarding platforms from the OpenStreetMap stop area:
    # https://www.openstreetmap.org/relation/3578852
    'escoffier-venosc': ('Pont Escoffier', 45.0066989, 6.0689939),
    'escoffier-oisans': ('Pont Escoffier', 45.0065547, 6.0694440),
}

VALLEY_OUTBOUND_STOPS = (
    'oisans-gare', 'escoffier-venosc', 'les-ougiers', 'venosc-ballatin',
    'venosc-sellier', 'venosc-eglise', 'venosc-ville', 'venosc-telecabine-vallee',
    'bourg-arud', 'alleau', 'venosc-telecabine-vallee'
)
VALLEY_INBOUND_STOPS = (
    'venosc-telecabine-vallee', 'alleau', 'bourg-arud', 'venosc-ville', 'venosc-eglise',
    'venosc-sellier', 'venosc-ballatin', 'les-ougiers', 'escoffier-oisans', 'oisans-gare'
)

VALLEY_OUTBOUND_TIMES = (
    '06:45 -- 07:00 -- -- -- -- 07:06 -- -- --',
    '08:00 -- 08:15 -- -- -- -- 08:21 08:25 08:27 08:30',
    '11:30 -- 11:45 -- -- -- -- 11:51 11:55 11:57 12:00',
    '12:30 12:38 12:40 12:45 12:47 12:49 12:51 12:52 12:56 12:58 13:00',
    '15:00 -- 15:15 -- -- -- -- 15:21 15:25 15:27 15:30',
    '16:55 17:03 17:05 17:10 17:12 17:14 17:16 17:17 17:21 17:23 17:30',
)
VALLEY_INBOUND_TIMES = (
    '-- 07:27 07:29 07:34 07:36 07:38 07:40 07:45 07:46 07:55',
    '08:30 -- -- -- -- 08:36 -- 08:47 -- 09:00',
    '12:00 -- -- -- -- 12:06 -- 12:17 -- 12:30',
    '13:00 -- -- -- -- -- -- 13:17 -- 13:30',
    '15:30 -- -- -- -- -- -- 15:47 -- 16:00',
    '18:00 -- -- -- -- 18:06 -- 18:17 -- 18:30',
)

def write_table(archive, name, fields, rows):
    buffer = io.StringIO(newline='')
    writer = csv.writer(buffer, lineterminator='\n')
    writer.writerow(fields.split(','))
    writer.writerows(rows)
    archive.writestr(ZipInfo(name + '.txt'), buffer.getvalue(), ZIP_DEFLATED)


def clock(minutes):
    return f'{minutes // 60:02d}:{minutes % 60:02d}:00'


def build(source, output):
    with ZipFile(source) as archive:
        records = csv.DictReader(io.StringIO(archive.read('stops.txt').decode('utf-8-sig')))
        coordinates = {r['stop_id']: (r['stop_lat'], r['stop_lon']) for r in records}
    stops = {stop_id: (name, *coordinates[stop_id]) for stop_id, name, _ in STOPS + JANDRI_STOPS}
    stops.update({stop_id: (name, *coordinates[stop_id]) for stop_id, name in SOLEIL_STOPS})
    stops.update(MONT_DE_LANS_STOPS)
    stops.update(VENOSC_VALLEY_STOPS)
    trips = []
    times = []
    for index, departure in enumerate(range(430, 1156, 25), start=1):
        trip_id = f'express-{index:02d}'
        trips.append(('1', 'winter', trip_id, 'Parking de la Passerelle (boucle)', 0))
        for sequence, (stop_id, _, offset) in enumerate(STOPS, start=1):
            # The last circuit arrives three minutes later at the terminal.
            terminal = sequence == len(STOPS)
            arrival = clock(departure + offset + (3 if terminal and departure == 1155 else 0))
            times.append((trip_id, arrival, arrival, stop_id, sequence, int(terminal), int(sequence == 1)))
    for index, departure in enumerate(JANDRI_DEPARTURES, start=1):
        hour, minute = map(int, departure.split(':'))
        start = 60 * hour + minute
        trip_id = f'jandri-{index:02d}'
        service = 'peak' if departure in JANDRI_PEAK else 'winter'
        trips.append(('2', service, trip_id, 'Maison du Tourisme – Jandri (boucle)', 0))
        for sequence, (stop_id, _, offset) in enumerate(JANDRI_STOPS, start=1):
            terminal = sequence == len(JANDRI_STOPS)
            arrival = clock(start + offset + (5 if terminal and departure >= '18:15' else 0))
            times.append((trip_id, arrival, arrival, stop_id, sequence, int(terminal), int(sequence == 1)))
    for service, departures, stop_ids, offsets in venosc_courses():
        for departure in departures.split():
            hour, minute = map(int, departure.split(':'))
            start = hour * 60 + minute
            trip_id = 'venosc-' + departure.replace(':', '')
            trips.append(('3', service, trip_id, stops[stop_ids[-1]][0], 0))
            for sequence, (stop_id, offset) in enumerate(zip(stop_ids, offsets, strict=True), start=1):
                arrival = clock(start + offset)
                times.append((trip_id, arrival, arrival, stop_id, sequence, int(sequence == len(stop_ids)), int(sequence == 1)))
    for service, departures, first_stop, offsets in soleil_courses():
        stop_ids = [stop_id for stop_id, _ in SOLEIL_STOPS[first_stop:]]
        for departure in departures.split():
            hour, minute = map(int, departure.split(':'))
            start = hour * 60 + minute
            trip_id = 'soleil-' + departure.replace(':', '')
            trips.append(('4', service, trip_id, 'Prince des Écrins', 0))
            for sequence, (stop_id, offset) in enumerate(zip(stop_ids, offsets, strict=True), start=1):
                arrival = clock(start + offset)
                times.append((trip_id, arrival, arrival, stop_id, sequence, int(sequence == len(stop_ids)), int(sequence == 1)))
    for start in range(19 * 60, 23 * 60 + 1, 30):
        trip_id = f'nocturne-1800-{start // 60:02d}{start % 60:02d}'
        trips.append(('5', 'winter', trip_id, 'Maison du Tourisme – Jandri (boucle)', 0))
        for sequence, (stop_id, offset) in enumerate(
            zip(NOCTURNE_1800_STOPS, NOCTURNE_1800_OFFSETS, strict=True), start=1
        ):
            arrival = clock(start + offset)
            times.append((trip_id, arrival, arrival, stop_id, sequence,
                          int(sequence == len(NOCTURNE_1800_STOPS)), int(sequence == 1)))
    for service, departures, stop_ids, offsets in nocturne_soleil_courses():
        for departure in departures.split():
            hour, minute = map(int, departure.split(':'))
            start = hour * 60 + minute
            trip_id = 'nocturne-soleil-' + departure.replace(':', '') + '-' + service
            trips.append(('6', service, trip_id, 'Prince des Écrins', 0))
            for sequence, (stop_id, offset) in enumerate(zip(stop_ids, offsets, strict=True), start=1):
                arrival = clock(start + offset)
                times.append((trip_id, arrival, arrival, stop_id, sequence,
                              int(sequence == len(stop_ids)), int(sequence == 1)))
    for direction, departures, stop_ids, offsets in mont_de_lans_courses():
        for departure in departures.split():
            hour, minute = map(int, departure.split(':'))
            start = hour * 60 + minute
            trip_id = 'mont-de-lans-' + departure.replace(':', '')
            trips.append(('7', 'winter', trip_id, stops[stop_ids[-1]][0], direction))
            for sequence, (stop_id, offset) in enumerate(zip(stop_ids, offsets, strict=True), start=1):
                arrival = clock(start + offset)
                times.append((trip_id, arrival, arrival, stop_id, sequence,
                              int(sequence == len(stop_ids)), int(sequence == 1)))
    valley_directions = (
        (VALLEY_OUTBOUND_STOPS, VALLEY_OUTBOUND_TIMES),
        (VALLEY_INBOUND_STOPS, VALLEY_INBOUND_TIMES),
    )
    for direction, (stop_ids, timetable) in enumerate(valley_directions):
        for course, departure_times in enumerate(timetable, start=1):
            scheduled_stops = [(stop_id, time) for stop_id, time in zip(
                stop_ids, departure_times.split(), strict=True
            ) if time != '--']
            trip_id = f'venosc-valley-{direction}-{course}'
            trips.append(('8', 'winter', trip_id, stops[scheduled_stops[-1][0]][0], direction))
            for sequence, (stop_id, time) in enumerate(scheduled_stops, start=1):
                arrival = time + ':00'
                times.append((trip_id, arrival, arrival, stop_id, sequence,
                              int(sequence == len(scheduled_stops)), int(sequence == 1)))
    with ZipFile(output, 'w') as archive:
        write_table(archive, 'agency', 'agency_id,agency_name,agency_url,agency_timezone',
                    [('l2a', 'Navettes Les 2 Alpes', 'https://www.mairie2alpes.fr/mon-quotidien/transport-et-stationnement/navettes-gratuites/', 'Europe/Paris')])
        write_table(archive, 'routes', 'route_id,agency_id,route_short_name,route_long_name,route_type',
                    [('1', 'l2a', '1', 'Les 2 Alpes Express', 3), ('2', 'l2a', '2', '1800 Jandri', 3),
                     ('3', 'l2a', '3', 'Télécabine de Venosc – 1800', 3), ('4', 'l2a', '4', 'Zone du Soleil', 3),
                     ('5', 'l2a', '5', 'Nocturne 1800', 3), ('6', 'l2a', '6', 'Nocturne Zone du Soleil', 3),
                     ('7', 'l2a', '7', 'Les 2 Alpes – Mont-de-Lans', 3),
                     ('8', 'l2a', '8', 'Venosc – Le Bourg-d’Oisans', 3)])
        write_table(archive, 'stops', 'stop_id,stop_name,stop_lat,stop_lon',
                    [(stop_id, *values) for stop_id, values in stops.items()])
        write_table(archive, 'calendar', 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date',
                    [('winter', 1, 1, 1, 1, 1, 1, 1, '20261128', '20270502'),
                     ('peak', 1, 1, 1, 1, 1, 1, 1, '20261219', '20270502'),
                     ('usual_nocturne', 1, 1, 1, 1, 1, 1, 1, '20261128', '20270502'),
                     ('venosc_thursday', 0, 0, 0, 1, 0, 0, 0, '20261224', '20270311')])
        write_table(archive, 'calendar_dates', 'service_id,date,exception_type', calendar_exceptions())
        write_table(archive, 'trips', 'route_id,service_id,trip_id,trip_headsign,direction_id', trips)
        write_table(archive, 'stop_times', 'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type', times)


if __name__ == '__main__':
    build(*sys.argv[1:])
