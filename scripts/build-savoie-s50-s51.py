"""Extract the regular winter S50 and S51 services from the regional tourism GTFS."""
import sys
from datetime import date
from pathlib import Path
from runpy import run_path

build = run_path(str(Path(__file__).with_name('build-savoie-s82-s83.py')))['build']

if __name__ == '__main__':
    build(sys.argv[1], sys.argv[2], ('S50', 'S51'), date(2026, 12, 19), date(2027, 4, 10))
