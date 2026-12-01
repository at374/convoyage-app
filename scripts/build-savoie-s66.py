"""Extract regular winter S66 services from the regional tourism GTFS."""
import sys
from datetime import date
from pathlib import Path
from runpy import run_path

build = run_path(str(Path(__file__).with_name('build-savoie-s82-s83.py')))['build']

# Timetable restrictions: https://www.valleedebozel.com/medias/images/info_pages/horaire-bus-moutiers-pralognan-via-bozel-s66-hiver-26-27-532.pdf
RESERVED = {
    '73181': {'13:00', '16:45', '17:45', '18:30', '21:00'},
    '73206': {'06:25'},
}


def regular_service(calls):
    first = min(calls, key=lambda row: int(row['stop_sequence']))
    commune = first['stop_id'].split(':')[1]
    return commune in RESERVED and first['departure_time'][:5] not in RESERVED[commune]


if __name__ == '__main__':
    build(sys.argv[1], sys.argv[2], ('S66',), date(2026, 12, 19), date(2027, 4, 20),
          stop_filter=regular_service)
