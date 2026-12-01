"""Build the daily winter 2026–27 Sainte-Foy village–station shuttle.

Timetable: https://www.saintefoy-tarentaise.fr/wp-content/uploads/2026/11/Horaire-navette-Sainte-Foy-hiver.pdf
Stop locations: OpenStreetMap contributors.
"""
import sys
from pathlib import Path
from runpy import run_path
from zipfile import ZipFile

write_table = run_path(str(Path(__file__).with_name('build-plagne-altitude.py')))['write_table']
SOURCE = 'https://www.saintefoy-tarentaise.fr/wp-content/uploads/2026/11/Horaire-navette-Sainte-Foy-hiver.pdf'

STOPS = [
    ('miroir','Le Miroir',45.6014018,6.8856221),
    ('masure','La Masure',45.6006090,6.8874474),
    ('lotissement','Lotissement',45.5924413,6.8829332),
    ('village','Sainte-Foy – Village (chef-lieu)',45.5903307,6.8837044),
    ('villard','Le Villard – Pompiers',45.5874649,6.8847867),
    ('thuile','La Thuile',45.5729149,6.8861640),
    ('dessous','Maisons Dessous',45.5792386,6.8878551),
    ('montalbert','Montalbert',45.5801416,6.8913540),
    ('fermes','CGH – Les Fermes',45.5771688,6.8927032),
    ('station','Sainte-Foy – Station',45.5755960,6.8942555),
]
# Keep Baptieu's column for transcription, pending verified boarding coordinates.
UP = ('miroir','masure',None,'lotissement','village','villard','thuile','dessous','montalbert','fermes','station')
DOWN = ('station','fermes','montalbert','dessous','thuile','villard','lotissement','village',None,'masure','miroir')
OUTBOUND = (
    '08:20 08:21 08:23 08:27 08:30 - - - - - -',
    '- - - - 08:30 08:32 08:37 08:39 08:41 08:43 08:45',
    '09:15 09:16 09:18 09:22 09:25 - - - - - -',
    '- - - - 09:25 09:27 09:32 09:34 09:36 09:38 09:40',
    '- - - - 10:20 10:22 10:27 10:29 10:31 10:33 10:35',
    '11:10 11:11 11:13 11:17 11:20 - - - - - -',
    '- - - - 11:20 11:22 11:27 11:29 11:31 11:33 11:35',
    '12:50 12:51 12:53 12:57 13:00 - - - - - -',
    '- - - - 13:00 13:02 13:07 13:09 13:11 13:13 13:15',
    '- - - - 14:30 14:32 14:37 14:39 14:41 14:43 14:45',
    '- - - - 15:30 15:32 15:37 15:39 15:41 15:43 15:45',
    '17:05 17:06 17:08 - - 17:12 17:17 17:19 17:21 17:23 17:25',
)
INBOUND = (
    '08:50 08:52 08:54 08:56 08:58 09:03 - - 09:06 09:09 09:10',
    '09:50 09:52 09:55 09:58 10:00 10:05 10:07 10:10 - - -',
    '10:50 10:52 10:54 10:56 10:58 11:03 - - 11:06 11:09 11:10',
    '12:30 12:32 12:34 12:36 12:38 12:43 - - 12:46 12:49 12:50',
    '13:30 13:32 13:35 13:38 13:40 13:45 13:47 13:50 - - -',
    '15:00 15:02 15:05 15:08 15:10 15:15 15:17 15:20 - - -',
    '16:40 16:42 16:45 16:48 16:50 16:55 16:57 17:00 - - -',
    '- - - - - - - 17:00 17:02 17:04 17:05',
    '17:30 17:32 17:35 17:38 17:40 17:45 17:47 17:50 - - -',
)



def build(output):
    names = {stop_id: name for stop_id, name, _, _ in STOPS}
    trips, times = [], []
    for direction, (stops, departures) in enumerate(((UP, OUTBOUND), (DOWN, INBOUND))):
        for number, row in enumerate(departures, start=1):
            calls = [(stop, time) for stop, time in zip(stops, row.split(), strict=True) if stop and time != '-']
            trip_id = f'winter-{direction}-{number}'
            trips.append(('village', 'winter', trip_id, names[calls[-1][0]], direction))
            for sequence, (stop, time) in enumerate(calls, start=1):
                clock = time + ':00'
                times.append((trip_id, clock, clock, stop, sequence, int(sequence == len(calls)), int(sequence == 1)))
    with ZipFile(output, 'w') as archive:
        write_table(archive, 'agency', 'agency_id,agency_name,agency_url,agency_timezone',
                    [('haute-tarentaise', 'Navettes Haute-Tarentaise', SOURCE, 'Europe/Paris')])
        write_table(archive, 'routes', 'route_id,agency_id,route_short_name,route_long_name,route_type',
                    [('village', 'haute-tarentaise', 'Navette Village', 'Sainte-Foy – Navette Village', 3)])
        write_table(archive, 'stops', 'stop_id,stop_name,stop_lat,stop_lon', STOPS)
        write_table(archive, 'calendar', 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date',
                    [('winter', 1, 1, 1, 1, 1, 1, 1, '20261212', '20270425')])
        write_table(archive, 'trips', 'route_id,service_id,trip_id,trip_headsign,direction_id', trips)
        write_table(archive, 'stop_times', 'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type', times)


if __name__ == '__main__':
    build(sys.argv[1])
