"""Extract the S40 winter service from the regional tourism GTFS."""
import csv
import sys
from datetime import date
from io import TextIOWrapper
from pathlib import Path
from runpy import run_path
from zipfile import ZipFile

build = run_path(str(Path(__file__).with_name('build-savoie-s82-s83.py')))['build']

if __name__ == '__main__':
    source, output = sys.argv[1:]
    build(source, output, ('S40',), date(2026, 12, 12), date(2027, 4, 10))
    with ZipFile(output) as feed:
        with feed.open('trips.txt') as trips:
            active_routes = {row['route_id'] for row in csv.DictReader(TextIOWrapper(trips, encoding='utf-8-sig'))}
    if len(active_routes) != 1:
        Path(output).unlink()
        raise SystemExit(f'Expected one active winter S40 route, found {sorted(active_routes)}')
