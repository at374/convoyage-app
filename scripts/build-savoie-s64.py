"""Extract the Moûtiers–Méribel corridor from winter S64 services."""
import sys
from datetime import date
from pathlib import Path
from runpy import run_path

build = run_path(str(Path(__file__).with_name('build-savoie-s82-s83.py')))['build']


def meribel_corridor(calls):
    communes = {call['stop_id'].split(':')[1] for call in calls}
    # The source also labels some Courchevel journeys S64.
    return '73181' in communes and '73015' in communes and '73227' not in communes


if __name__ == '__main__':
    build(sys.argv[1], sys.argv[2], ('S64',), date(2026, 12, 5), date(2027, 4, 18),
          stop_filter=meribel_corridor)
