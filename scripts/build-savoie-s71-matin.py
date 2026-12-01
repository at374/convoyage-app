"""Extract the three S71 journeys arriving at Aime at 07:45."""
import sys
from datetime import date
from pathlib import Path
from runpy import run_path

build = run_path(str(Path(__file__).with_name('build-savoie-s82-s83.py')))['build']
DATES = {date(2027, 2, 20), date(2027, 2, 27), date(2027, 3, 6)}

def arrives_at_aime(calls):
    return any(':102425:' in row['stop_id'] and row['arrival_time'] == '07:45:00'
               for row in calls)

if __name__ == '__main__':
    build(sys.argv[1], sys.argv[2], ('S71',), min(DATES), max(DATES),
          weekdays=(5,), stop_filter=arrives_at_aime)
