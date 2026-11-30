"""Winter 2026–27 S71 scheduled services.
https://www.altibus.com/wp-content/uploads/S71-Aime-La-Plagne-station.pdf
"""
import sys
from pathlib import Path
from runpy import run_path
from zipfile import ZipFile

write_table = run_path(str(Path(__file__).with_name('build-plagne-altitude.py')))['write_table']

STOPS = [
    ('aime', 'Aime – Gare routière', 45.554627, 6.649081),
    ('bellecote', 'Plagne Bellecôte', 45.5149499, 6.6974908),
    ('centre', 'Plagne Centre – Gare routière', 45.5067884, 6.6755677),
    ('aime2000', 'Plagne Aime 2000', 45.510015, 6.667830),
    # Published coordinates of the Belle Plagne railway shuttle stop.
    ('belleplagne', 'Belle Plagne', 45.508415, 6.706104),
    # Bas is the timed 1800 stop in the detailed operator timetable.
    ('plagne1800-bas', 'Plagne 1800 – Bas', 45.514393, 6.677120),
]
# The intervening calls are omitted until the S71 boarding points are verified.
COURSES = [
    ('long', 0, '11:35 12:20 12:35 13:10'),
    ('short', 0, '13:35 14:20 14:35 15:10'),
    ('short', 0, '16:20 17:05 17:20 17:55'),
    ('late', 0, '17:45 18:30 18:45 19:20'),
    ('holiday', 0, '12:30 13:15 13:30 14:05'),
    ('holiday', 0, '16:35 17:20 17:35 18:10'),
    ('short', 1, '08:45 09:10 09:30 10:10'),
    ('long', 1, '13:50 14:15 14:35 15:15'),
    ('spring', 1, '15:45 16:10 16:30 17:10'),
    ('friday', 1, '15:10 15:35 15:55 16:35'),
    ('holiday', 1, '08:25 08:45 09:05 09:45'),
]

# Sunday variants serving Plagne Centre without passing through Bellecôte.
SUNDAY = [
    ('sun_mid_full', 0, '11:15 12:00 12:35'),
    ('sun_mid_short', 0, '12:50 13:35 14:10'),
    ('sun_early_short', 0, '13:45 14:30 15:05'),
    ('sun_mid_full', 0, '15:10 15:55 16:30'),
    ('sun_early_full', 0, '16:25 17:10 17:45'),
    ('sun_early_short', 0, '17:10 17:55 18:30'),
    ('sun_mid_short', 1, '07:55 08:20 09:10'),
    ('sun_mid_full', 1, '09:15 09:40 10:30'),
    ('sun_mid_full', 1, '13:30 13:55 14:45'),
    ('sun_mid_short', 1, '14:30 14:55 15:45'),
    ('sun_mid_full', 1, '15:35 16:00 16:50'),
    ('sun_mid_full', 1, '17:00 17:25 18:15'),
]

# Separate Sunday variants via Bellecôte, in the order published by Altibus.
SUNDAY_BELLECOTE = [
    ('sun_mid_full', 0, '11:15 12:00'),
    ('sun_mid_short', 0, '12:50 13:35'),
    ('sun_early_short', 0, '13:45 14:30'),
    ('sun_mid_full', 0, '15:10 15:55'),
    ('sun_early_full', 0, '16:25 17:10'),
    ('sun_early_short', 0, '17:10 17:55'),
    ('sun_mid_short', 1, '08:25 08:30 09:10'),
    ('sun_mid_full', 1, '09:45 09:50 10:30'),
    ('sun_mid_full', 1, '14:00 14:05 14:45'),
    ('sun_mid_short', 1, '15:00 15:05 15:45'),
    ('sun_mid_full', 1, '16:05 16:10 16:50'),
    ('sun_mid_full', 1, '17:30 17:35 18:15'),
]


# Explicit Saturday schedules and exceptions from the operator’s winter sheet.
SATURDAY = (
    (0, (), ('20270220', '20270227'), (((0, 2, 3), '07:00 07:45 08:00'), ((0, 1), '07:00 07:45'))),
    (0, ('20261219', '20270327'), (), (((0, 2, 3), '08:30 09:15 09:30'), ((0, 1), '08:30 09:15'))),
    (0, ('20261219', '20270417'), (), (((0, 2, 3), '09:45 10:30 10:45'), ((0, 1), '09:45 10:30'))),
    (0, ('20261212', '20270320'), (), (((0, 2, 3), '11:35 12:20 12:35'), ((0, 1), '11:35 12:20'))),
    (0, (), ('20261219', '20261226', '20270102', '20270220', '20270227', '20270306'), (((0, 2, 3), '12:30 13:15 13:30'), ((0, 1), '12:30 13:15'))),
    (0, ('20261212', '20270327'), (), (((0, 2, 3), '13:00 13:45 14:00'), ((0, 1), '13:00 13:45'))),
    (0, ('20261219', '20270417'), (), (((0, 2, 3), '13:35 14:20 14:35'), ((0, 1), '13:35 14:20'))),
    (0, ('20261219', '20270410'), (), (((0, 2, 3), '14:20 15:05 15:20'), ((0, 1), '14:20 15:05'))),
    (0, ('20261212', '20270417'), (), (((0, 2, 3), '15:45 16:30 16:45'), ((0, 1), '15:45 16:30'))),
    (0, ('20261219', '20270320'), (), (((0, 2, 3), '16:30 17:15 17:30'), ((0, 1), '16:30 17:15'))),
    (0, ('20261219', '20270417'), (), (((0, 2, 3), '17:15 18:00 18:15'), ((0, 1), '17:15 18:00'))),
    (0, ('20261219', '20270410'), (), (((0, 2, 3), '18:35 19:20 19:35'), ((0, 1), '18:35 19:20'))),
    (0, (), ('20270213', '20270220'), (((0, 2, 3), '19:00 19:45 20:00'), ((0, 1), '19:00 19:45'))),
    (1, (), ('20261226', '20270102', '20270213', '20270220', '20270227', '20270306', '20270313'), (((3, 2, 0), '07:15 07:30 09:00'), ((2, 1, 0), '07:30 07:35 09:00'))),
    (1, ('20261219', '20270424'), ('20261226', '20270102', '20270213', '20270220', '20270227', '20270306', '20270313'), (((3, 2, 0), '07:55 08:10 09:10'), ((2, 1, 0), '08:10 08:15 09:10'))),
    (1, (), ('20261226', '20270102', '20270213', '20270220', '20270227', '20270306', '20270313'), (((3, 2, 0), '07:55 08:10 09:40'), ((2, 1, 0), '08:10 08:15 09:40'))),
    (1, ('20261219', '20270424'), ('20261226', '20270102', '20270213', '20270220', '20270227', '20270306', '20270313'), (((3, 2, 0), '08:25 08:40 09:40'), ((2, 1, 0), '08:40 08:45 09:40'))),
    (1, ('20270206', '20270306'), (), (((3, 2, 0), '09:45 10:00 11:30'), ((2, 1, 0), '10:00 10:05 11:30'))),
    (1, (), ('20261226', '20270102', '20270213', '20270220', '20270227', '20270306', '20270313'), (((3, 2, 0), '10:30 10:45 12:30'), ((2, 1, 0), '10:45 10:50 12:30'))),
    (1, ('20261219', '20270424'), ('20261226', '20270102', '20270213', '20270220', '20270227', '20270306', '20270313'), (((3, 2, 0), '10:45 11:00 12:30'), ((2, 1, 0), '11:00 11:05 12:30'))),
    (1, ('20261212', '20270403'), (), (((3, 2, 0), '11:45 12:00 13:30'), ((2, 1, 0), '12:00 12:05 13:30'))),
    (1, ('20261219', '20270424'), (), (((3, 2, 0), '12:40 12:55 14:25'), ((2, 1, 0), '12:55 13:00 14:25'))),
    (1, ('20261226', '20270410'), (), (((3, 2, 0), '14:15 14:30 15:30'), ((2, 1, 0), '14:30 14:35 15:30'))),
    (1, ('20261219', '20270424'), (), (((3, 2, 0), '15:00 15:15 16:15'), ((2, 1, 0), '15:15 15:20 16:15'))),
    (1, ('20261219', '20270320'), (), (((3, 2, 0), '15:55 16:10 17:10'), ((2, 1, 0), '16:10 16:15 17:10'))),
    (1, ('20261219', '20270327'), (), (((3, 2, 0), '17:00 17:15 18:15'), ((2, 1, 0), '17:15 17:20 18:15'))),
    (1, ('20261219', '20270327'), (), (((3, 2, 0), '18:05 18:20 19:20'), ((2, 1, 0), '18:20 18:25 19:20'))),
)


def scheduled_courses():
    yield from ((service, direction, hours, (3, 2, 1, 0) if direction else (0, 1, 2, 3))
                for service, direction, hours in COURSES)
    yield from ((service, direction, hours, (3, 2, 0) if direction else (0, 2, 3))
                for service, direction, hours in SUNDAY)
    yield from ((service, direction, hours, (2, 1, 0) if direction else (0, 1))
                for service, direction, hours in SUNDAY_BELLECOTE)

    for index, (direction, _, _, courses) in enumerate(SATURDAY, start=1):
        for stop_indices, hours in courses:
            yield f'sat_{index}', direction, hours, stop_indices


def saturday_calendar():
    for index, (_, period, _, _) in enumerate(SATURDAY, start=1):
        if period:
            yield (f'sat_{index}', 0, 0, 0, 0, 0, 1, 0, *period)


def calendar_exceptions():
    for day in ('20261225', '20270101'):
        for service in ('long', 'short', 'holiday'):
            yield service, day, 1 if service == 'holiday' else 2
    for index, (_, period, exceptions, _) in enumerate(SATURDAY, start=1):
        for day in exceptions:
            yield f'sat_{index}', day, 2 if period else 1


def calls_with_belle_plagne(direction, hours, stop_indices):
    for index, time in zip(stop_indices, hours.split(), strict=True):
        if index != 1 or (direction == 1 and stop_indices != (3, 2, 1, 0)):
            yield STOPS[index], time
            continue
        # The published uphill calls are five minutes after Bellecôte.
        # Only the full weekday downhill rows publish this call, five minutes before.
        hour, minute = map(int, time.split(':'))
        nearby = hour * 60 + minute + (-5 if direction else 5)
        belle_plagne = (STOPS[4], f'{nearby // 60:02d}:{nearby % 60:02d}')
        if direction:
            yield belle_plagne
        yield STOPS[index], time
        if not direction:
            yield belle_plagne


# Plagne 1800 calls matched to the published winter timetable by direction and row.
PLAGNE_1800_TIMES = {
    (0, '07:00 07:45'): '07:35',
    (0, '07:00 07:45 08:00'): '07:35',
    (0, '08:30 09:15'): '09:05',
    (0, '08:30 09:15 09:30'): '09:05',
    (0, '09:45 10:30'): '10:20',
    (0, '09:45 10:30 10:45'): '10:20',
    (0, '11:15 12:00'): '11:50',
    (0, '11:15 12:00 12:35'): '11:50',
    (0, '11:35 12:20'): '12:10',
    (0, '11:35 12:20 12:35'): '12:10',
    (0, '11:35 12:20 12:35 13:10'): '12:10',
    (0, '12:30 13:15'): '13:05',
    (0, '12:30 13:15 13:30'): '13:05',
    (0, '12:30 13:15 13:30 14:05'): '13:05',
    (0, '12:50 13:35'): '13:25',
    (0, '12:50 13:35 14:10'): '13:25',
    (0, '13:00 13:45'): '13:35',
    (0, '13:00 13:45 14:00'): '13:35',
    (0, '13:35 14:20'): '14:10',
    (0, '13:35 14:20 14:35'): '14:10',
    (0, '13:35 14:20 14:35 15:10'): '14:10',
    (0, '13:45 14:30'): '14:20',
    (0, '13:45 14:30 15:05'): '14:20',
    (0, '14:20 15:05'): '14:55',
    (0, '14:20 15:05 15:20'): '14:55',
    (0, '15:10 15:55'): '15:45',
    (0, '15:10 15:55 16:30'): '15:45',
    (0, '15:45 16:30'): '16:20',
    (0, '15:45 16:30 16:45'): '16:20',
    (0, '16:20 17:05 17:20 17:55'): '16:55',
    (0, '16:25 17:10'): '17:00',
    (0, '16:25 17:10 17:45'): '17:00',
    (0, '16:30 17:15'): '17:05',
    (0, '16:30 17:15 17:30'): '17:05',
    (0, '16:35 17:20 17:35 18:10'): '17:10',
    (0, '17:10 17:55'): '17:45',
    (0, '17:10 17:55 18:30'): '17:45',
    (0, '17:15 18:00'): '17:50',
    (0, '17:15 18:00 18:15'): '17:50',
    (0, '17:45 18:30 18:45 19:20'): '18:20',
    (0, '18:35 19:20'): '19:10',
    (0, '18:35 19:20 19:35'): '19:10',
    (0, '19:00 19:45'): '19:35',
    (0, '19:00 19:45 20:00'): '19:35',
    (1, '07:15 07:30 09:00'): '07:40',
    (1, '07:30 07:35 09:00'): '07:40',
    (1, '07:55 08:10 09:10'): '08:20',
    (1, '07:55 08:10 09:40'): '08:20',
    (1, '07:55 08:20 09:10'): '08:25',
    (1, '08:10 08:15 09:10'): '08:20',
    (1, '08:10 08:15 09:40'): '08:20',
    (1, '08:25 08:30 09:10'): '08:35',
    (1, '08:25 08:40 09:40'): '08:50',
    (1, '08:25 08:45 09:05 09:45'): '09:10',
    (1, '08:40 08:45 09:40'): '08:50',
    (1, '08:45 09:10 09:30 10:10'): '09:35',
    (1, '09:15 09:40 10:30'): '09:45',
    (1, '09:45 09:50 10:30'): '09:55',
    (1, '09:45 10:00 11:30'): '10:10',
    (1, '10:00 10:05 11:30'): '10:10',
    (1, '10:30 10:45 12:30'): '10:55',
    (1, '10:45 10:50 12:30'): '10:55',
    (1, '10:45 11:00 12:30'): '11:10',
    (1, '11:00 11:05 12:30'): '11:10',
    (1, '11:45 12:00 13:30'): '12:10',
    (1, '12:00 12:05 13:30'): '12:10',
    (1, '12:40 12:55 14:25'): '13:05',
    (1, '12:55 13:00 14:25'): '13:05',
    (1, '13:30 13:55 14:45'): '14:00',
    (1, '13:50 14:15 14:35 15:15'): '14:40',
    (1, '14:00 14:05 14:45'): '14:10',
    (1, '14:15 14:30 15:30'): '14:40',
    (1, '14:30 14:35 15:30'): '14:40',
    (1, '14:30 14:55 15:45'): '15:00',
    (1, '15:00 15:05 15:45'): '15:10',
    (1, '15:00 15:15 16:15'): '15:25',
    (1, '15:10 15:35 15:55 16:35'): '16:00',
    (1, '15:15 15:20 16:15'): '15:25',
    (1, '15:35 16:00 16:50'): '16:05',
    (1, '15:45 16:10 16:30 17:10'): '16:35',
    (1, '15:55 16:10 17:10'): '16:20',
    (1, '16:05 16:10 16:50'): '16:15',
    (1, '16:10 16:15 17:10'): '16:20',
    (1, '17:00 17:15 18:15'): '17:25',
    (1, '17:00 17:25 18:15'): '17:30',
    (1, '17:15 17:20 18:15'): '17:25',
    (1, '17:30 17:35 18:15'): '17:40',
    (1, '18:05 18:20 19:20'): '18:30',
    (1, '18:20 18:25 19:20'): '18:30',
}


def scheduled_calls(direction, hours, stop_indices):
    if direction == 1 and stop_indices == (2, 1, 0):
        # The first timed column of these weekend variants is Belle Plagne.
        stop_indices = (4, 1, 0)
    for stop, time in calls_with_belle_plagne(direction, hours, stop_indices):
        if direction and stop[0] == 'aime':
            yield STOPS[5], PLAGNE_1800_TIMES[direction, hours]
        yield stop, time
        if not direction and stop[0] == 'aime':
            yield STOPS[5], PLAGNE_1800_TIMES[direction, hours]


def build(path):
    trips, times = [], []
    for index, (service, direction, hours, stop_indices) in enumerate(scheduled_courses(), start=1):
        calls = list(scheduled_calls(direction, hours, stop_indices))
        trip = f's71-{index}'
        trips.append(('S71', service, trip, calls[-1][0][1], direction))
        for seq, (stop, time) in enumerate(calls, start=1):
            clock = time + ':00'
            times.append((trip, clock, clock, stop[0], seq, int(seq == len(calls)), int(seq == 1)))
    with ZipFile(path, 'w') as archive:
        write_table(archive, 'agency', 'agency_id,agency_name,agency_url,agency_timezone',
                    [('savoie', 'Cars Région Savoie', 'https://www.altibus.com/', 'Europe/Paris')])
        write_table(archive, 'routes', 'route_id,agency_id,route_short_name,route_long_name,route_type',
                    [('S71', 'savoie', 'S71', 'Aime – La Plagne Station', 3)])
        write_table(archive, 'stops', 'stop_id,stop_name,stop_lat,stop_lon', STOPS)
        write_table(archive, 'calendar',
                    'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date', [
                        ('long', 1, 1, 1, 1, 1, 0, 0, '20261214', '20270423'),
                        ('short', 1, 1, 1, 1, 1, 0, 0, '20261214', '20270402'),
                        ('late', 1, 1, 1, 1, 1, 0, 0, '20261214', '20270423'),
                        ('spring', 1, 1, 1, 1, 1, 0, 0, '20261217', '20270329'),
                        ('sun_mid_full', 0, 0, 0, 0, 0, 0, 1, '20261220', '20270418'),
                        ('sun_mid_short', 0, 0, 0, 0, 0, 0, 1, '20261220', '20270321'),
                        ('sun_early_short', 0, 0, 0, 0, 0, 0, 1, '20261213', '20270321'),
                        ('sun_early_full', 0, 0, 0, 0, 0, 0, 1, '20261213', '20270418'),
                        ('friday', 0, 0, 0, 0, 1, 0, 0, '20261218', '20270326'),
                        *saturday_calendar(),
                    ])
        write_table(archive, 'calendar_dates', 'service_id,date,exception_type',
                    calendar_exceptions())
        write_table(archive, 'trips', 'route_id,service_id,trip_id,trip_headsign,direction_id', trips)
        write_table(archive, 'stop_times',
                    'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type', times)


if __name__ == '__main__':
    build(sys.argv[1])
