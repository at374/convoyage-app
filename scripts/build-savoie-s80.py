"""Cars Région S80 winter timetable published by La Rosière.

Stop locations: Navettes Bourg-Saint-Maurice GTFS and OpenStreetMap contributors.
Altibus stop map: https://www.google.com/maps/d/viewer?mid=11jR7DCLwP_cAsnIcLOuURTkQp-2o38nO
"""
import sys
from pathlib import Path
from runpy import run_path
from zipfile import ZipFile

write_table = run_path(str(Path(__file__).with_name('build-plagne-altitude.py')))['write_table']
SOURCE = 'https://www.larosiere.net/wp-content/uploads/2026/10/horaires-26-27-VD.pdf'
# Order of the columns in the uphill grid. None denotes a stop without
# verified boarding coordinates. The downhill grid lists the reverse order.
COLUMNS = [
    ('gare', 'Bourg-Saint-Maurice – Gare routière', 45.61905806, 6.77091500),
    ('camping-bourg', 'Bourg-Saint-Maurice – Camping', 45.62256000, 6.78467000),
    ('contamines', 'Séez – Les Contamines', 45.62344000, 6.79486389),
    ('seez', 'Séez Centre', 45.62309000, 6.79897000),
    ('croix', 'Séez – Croix du Breuil', 45.6209115, 6.8061348),
    # OpenStreetMap platform 5777885683, by the Auberge Val Joli.
    ('val-joli', 'Villard-Dessus – Val Joli', 45.6267225, 6.8124984),
    ('montvalezan', 'Montvalezan – Chef-Lieu', 45.6115855, 6.8467326),
    ('perrieres', 'Les Perrières', 45.6129566, 6.8510931),
    ('champaix', 'Le Champaix', 45.6138890, 6.8485932),
    ('crey', 'Le Crey', 45.6134361, 6.8539654),
    ('villaret', 'Le Villaret', 45.6125806, 6.8598595),
    ('genievre', 'Le Genièvre', 45.6141331, 6.8558895),
    ('planzanut', 'Planzanut', 45.6169220, 6.8518947),
    # Altibus stop map.
    ('chatelard', 'Le Châtelard', 45.6157, 6.8612),
    ('combaz', 'La Combaz', 45.6172040, 6.8553058),
    ('pre-four', 'Le Pré du Four', 45.6184528, 6.8502345),
    ('camping-foret', 'La Rosière – Camping la Forêt', 45.6230088, 6.8554413),
    ('eucherts', 'La Rosière – Place des Eucherts', 45.6253391, 6.8635442),
    ('rosiere', 'La Rosière Centre – Office de tourisme', 45.6267960, 6.8499792),
    ('pistes', 'La Rosière – Parking des Pistes', 45.6290144, 6.8479318),
    None,  # Écrin Blanc
    # Altibus stop map.
    ('club-med', 'La Rosière – Club Med', 45.6296, 6.8556),
]
# Saturday 19:00 from Bourg-Saint-Maurice is reservation-only, outside this feed.
TIMETABLES = (
    (0, 'daily', '07:35 07:38 07:40 07:41 07:44 07:49 07:54 07:56 07:57 07:58 08:00 08:02 08:03 08:06 08:08 08:10 08:15 08:20 08:25 08:30 08:35 08:40'),
    (0, 'daily', '11:15 11:18 11:20 11:21 11:24 11:29 11:34 11:36 11:37 11:38 11:40 11:42 11:43 11:46 11:48 11:50 11:55 12:00 12:05 12:10 - -'),
    (0, 'daily', '13:20 13:23 13:25 13:26 13:29 13:34 13:39 13:41 13:42 13:43 13:45 13:47 13:48 13:51 13:53 13:55 14:00 14:05 14:10 14:15 - -'),
    (0, 'daily', '17:00 17:03 17:05 17:06 17:09 17:14 17:19 17:21 17:22 17:23 17:25 17:27 17:28 17:31 17:33 17:35 17:40 17:45 17:50 17:55 - -'),
    (0, 'peak-saturday', '08:35 08:38 08:40 08:41 08:44 08:49 - - - - - - - - - - - 09:20 09:25 09:30 - -'),
    (0, 'peak-saturday', '10:00 10:03 10:05 10:06 10:09 10:14 - - - - - - - - - - - 10:45 10:50 10:55 - -'),
    (0, 'saturday', '12:00 12:03 12:05 12:06 12:09 12:14 - - - - - - - - - - - 12:45 12:50 12:55 - -'),
    (0, 'peak-saturday', '12:45 12:48 12:50 12:51 12:54 12:59 - - - - - - - - - - - 13:30 13:35 13:40 - -'),
    (0, 'saturday', '14:00 14:03 14:05 14:06 14:09 14:14 - - - - - - - - - - - 14:45 14:50 14:55 - -'),
    (0, 'peak-saturday', '14:40 14:43 14:45 14:46 14:49 14:54 - - - - - - - - - - - 15:25 15:30 15:35 - -'),
    (0, 'saturday', '15:40 15:43 15:45 15:46 15:49 15:54 - - - - - - - - - - - 16:25 16:30 16:35 - -'),
    (0, 'peak-saturday', '16:15 16:18 16:20 16:21 16:24 16:29 - - - - - - - - - - - 17:00 17:05 17:10 - -'),
    (0, 'sunday', '14:30 14:33 14:35 14:36 14:39 14:44 - - - - - - - - - - - 15:15 15:20 15:25 - -'),
    (1, 'daily', '08:40 08:45 08:50 08:55 09:00 09:05 09:10 09:13 09:15 09:17 09:18 09:20 09:22 09:23 09:25 09:27 09:32 09:37 09:39 09:41 09:45 09:50'),
    (1, 'daily', '- - 12:15 12:20 12:25 12:30 12:35 12:38 12:40 12:42 12:43 12:45 12:47 12:48 12:50 12:52 12:57 13:02 13:04 13:06 13:10 13:15'),
    (1, 'daily', '- - 15:00 15:05 15:10 15:15 15:20 15:23 15:25 15:27 15:28 15:30 15:32 15:33 15:35 15:37 15:42 15:47 15:49 15:51 15:55 16:00'),
    (1, 'daily', '- - 18:00 18:05 18:10 18:15 18:20 18:23 18:25 18:27 18:28 18:30 18:32 18:33 18:35 18:37 18:42 18:47 18:49 18:51 18:55 19:00'),
    (1, 'mid-saturday', '- 07:10 07:15 07:20 - - - - - - - - - - - - 07:53 07:58 08:00 08:04 08:08 08:15'),
    (1, 'mid-saturday', '- 07:50 07:55 08:00 - - - - - - - - - - - - 08:33 08:38 08:40 08:44 08:48 08:55'),
    (1, 'saturday', '- 10:10 10:15 10:20 - - - - - - - - - - - - 10:53 10:58 11:00 11:04 11:08 11:15'),
    (1, 'saturday', '- 11:40 11:45 11:50 - - - - - - - - - - - - 12:23 12:28 12:30 12:34 12:38 12:45'),
    (1, 'saturday', '- 13:10 13:15 13:20 - - - - - - - - - - - - 13:53 13:58 14:00 14:04 14:08 14:15'),
    (1, 'saturday', '- 16:40 16:45 16:50 - - - - - - - - - - - - 17:23 17:28 17:30 17:34 17:38 17:45'),
    (1, 'late-saturday', '- 18:45 18:50 18:55 - - - - - - - - - - - - 19:28 19:33 19:35 19:39 19:43 19:50'),
)

SEASON = ('20261212', '20270417')
CALENDAR = (
    ('daily', 1, 1, 1, 1, 1, 1, 1, *SEASON),
    ('saturday', 0, 0, 0, 0, 0, 1, 0, *SEASON),
    ('sunday', 0, 0, 0, 0, 0, 0, 1, *SEASON),
    ('peak-saturday', 0, 0, 0, 0, 0, 1, 0, '20261219', '20270327'),
    ('mid-saturday', 0, 0, 0, 0, 0, 1, 0, '20261219', SEASON[1]),
    ('late-saturday', 0, 0, 0, 0, 0, 1, 0, '20261226', '20270327'),
)



def build(output):
    stops = [stop for stop in COLUMNS if stop]
    trips, times = [], []
    for number, (direction, service, row) in enumerate(TIMETABLES, start=1):
        columns = COLUMNS[::-1] if direction else COLUMNS
        calls = [(stop, time) for stop, time in zip(columns, row.split(), strict=True) if stop and time != '-']
        trip_id = f's80-{number}'
        trips.append(('S80', service, trip_id, calls[-1][0][1], direction))
        for sequence, ((stop_id, *_), time) in enumerate(calls, start=1):
            clock = time + ':00'
            times.append((trip_id, clock, clock, stop_id, sequence, int(sequence == len(calls)), int(sequence == 1)))
    with ZipFile(output, 'w') as archive:
        write_table(archive, 'agency', 'agency_id,agency_name,agency_url,agency_timezone',
                    [('cars-region', 'Cars Région Savoie', SOURCE, 'Europe/Paris')])
        write_table(archive, 'routes', 'route_id,agency_id,route_short_name,route_long_name,route_type',
                    [('S80', 'cars-region', 'S80', 'Bourg-Saint-Maurice – La Rosière', 3)])
        write_table(archive, 'stops', 'stop_id,stop_name,stop_lat,stop_lon', stops)
        write_table(archive, 'calendar', 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date',
                    CALENDAR)
        write_table(archive, 'trips', 'route_id,service_id,trip_id,trip_headsign,direction_id', trips)
        write_table(archive, 'stop_times', 'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type', times)


if __name__ == '__main__':
    build(sys.argv[1])
