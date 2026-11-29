#!/usr/bin/env python3
"""Vérifie un instantané GTFS-RT contre une archive GTFS publiée.

Dépendance : python -m pip install gtfs-realtime-bindings
"""
import argparse
import csv
import io
import json
import time
import zipfile
from collections import Counter
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from google.transit import gtfs_realtime_pb2


def rows(archive, filename):
    with archive.open(filename) as stream:
        yield from csv.DictReader(io.TextIOWrapper(stream, encoding='utf-8-sig'))


def scheduled_timestamp(service_day, clock, zone):
    hours, minutes, seconds = map(int, clock.split(':'))
    # GTFS mesure le temps du service depuis midi local moins douze heures.
    noon = datetime.combine(service_day, datetime.min.time(), zone) + timedelta(hours=12)
    return int(noon.timestamp()) - 12 * 3600 + hours * 3600 + minutes * 60 + seconds


def active_services(archive, day):
    date = day.strftime('%Y%m%d')
    weekday = ('monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday')[day.weekday()]
    files = set(archive.namelist())
    services = {row['service_id'] for row in rows(archive, 'calendar.txt')
                if row['start_date'] <= date <= row['end_date'] and row[weekday] == '1'} if 'calendar.txt' in files else set()
    if 'calendar_dates.txt' in files:
        for row in rows(archive, 'calendar_dates.txt'):
            if row['date'] != date:
                continue
            if row['exception_type'] == '1':
                services.add(row['service_id'])
            elif row['exception_type'] == '2':
                services.discard(row['service_id'])
    return services


def audit(archive, feed, now):
    if not feed.IsInitialized() or not feed.header.HasField('timestamp'):
        raise ValueError('Horodatage ou champs GTFS-RT obligatoires absents')
    timestamp = feed.header.timestamp
    if not -60 <= now - timestamp <= 300:
        raise ValueError('Instantané GTFS-RT hors fenêtre de fraîcheur')
    zone = ZoneInfo(next(rows(archive, 'agency.txt'))['agency_timezone'])
    today = datetime.fromtimestamp(timestamp, zone).date()
    updates = [entity.trip_update for entity in feed.entity
               if not entity.is_deleted and entity.HasField('trip_update')]
    ids = {update.trip.trip_id for update in updates}
    known = {row['trip_id']: row['service_id'] for row in rows(archive, 'trips.txt') if row['trip_id'] in ids}
    service_days = {day: active_services(archive, day) for day in
                    (today - timedelta(days=1), today, today + timedelta(days=1))}
    timetable = {(row['trip_id'], int(row['stop_sequence']), row['stop_id']): row
                 for row in rows(archive, 'stop_times.txt') if row['trip_id'] in known}
    counts = Counter(updates=len(updates), known_trips=0, matched_stops=0, matched_events=0)
    for update in updates:
        trip = update.trip
        if trip.trip_id not in known or trip.schedule_relationship != 0:
            continue
        counts['known_trips'] += 1
        days = [day for day, services in service_days.items() if known[trip.trip_id] in services]
        if trip.start_date:
            days = [d for d in days if d.strftime('%Y%m%d') == trip.start_date]
        for stop in update.stop_time_update:
            if not stop.HasField('stop_sequence') or stop.schedule_relationship != 0:
                continue
            row = timetable.get((trip.trip_id, stop.stop_sequence, stop.stop_id))
            if not row:
                continue
            counts['matched_stops'] += 1
            for kind in ('arrival', 'departure'):
                event = getattr(stop, kind)
                clock = row.get(kind + '_time')
                if not clock or not event.HasField('time') or not event.HasField('delay'):
                    continue
                projected = event.time - event.delay
                if any(abs(scheduled_timestamp(day, clock, zone) - projected) <= 60 for day in days):
                    counts['matched_events'] += 1
    return {'timestamp': datetime.fromtimestamp(timestamp, timezone.utc).isoformat(), **counts}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('gtfs', help='archive ZIP servie par Convoyage Ultra')
    parser.add_argument('snapshot', help='instantané GTFS-RT au format protobuf')
    parser.add_argument('--at', type=int, help='instant UNIX du contrôle pour une capture archivée')
    args = parser.parse_args()
    feed = gtfs_realtime_pb2.FeedMessage()
    with open(args.snapshot, 'rb') as stream:
        feed.ParseFromString(stream.read())
    with zipfile.ZipFile(args.gtfs) as archive:
        result = audit(archive, feed, time.time() if args.at is None else args.at)
    print(json.dumps(result, ensure_ascii=False))
    return 0 if result['matched_events'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
