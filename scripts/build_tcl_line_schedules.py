#!/usr/bin/env python3
"""Publish complete TCL timetable archives per public line, without clipping stops."""
import csv
import hashlib
import io
import json
import pathlib
import shutil
import tempfile
import zipfile
from collections import defaultdict
from contextlib import ExitStack
from build_regional_gtfs import download, read_table, write_table, validate

SOURCE = "https://www.data.gouv.fr/api/1/datasets/r/abebedc6-28cf-4e2e-9c64-db57a40156f8"

class StableZip(zipfile.ZipFile):
    """Identical timetable content must produce identical archive hashes."""
    def entry(self, name):
        info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
        info.compress_type = zipfile.ZIP_DEFLATED
        info.create_system = 3
        info.external_attr = 0o100644 << 16
        return info

    def writestr(self, name, data):
        return super().writestr(self.entry(name), data)

    def write_csv(self, path, name):
        with path.open('rb') as src, self.open(self.entry(name), 'w') as dst:
            shutil.copyfileobj(src, dst, length=1024 * 1024)


def build(source, destination):
    destination = pathlib.Path(destination)
    destination.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(source) as z, tempfile.TemporaryDirectory() as temp:
        validate(z)
        rf, routes = read_table(z, 'routes.txt')
        tf, trips = read_table(z, 'trips.txt')
        sf, stops = read_table(z, 'stops.txt')
        groups = defaultdict(list)
        for route in routes:
            label = (route.get('route_short_name') or route.get('route_id') or '').strip()
            if not label:
                raise ValueError('Missing line identifier')
            groups[label].append(route)
        route_group = {r['route_id']: label for label, rs in groups.items() for r in rs}
        trip_group = {}
        grouped_trips = defaultdict(list)
        for trip in trips:
            label = route_group[trip['route_id']]
            trip_group[trip['trip_id']] = label
            grouped_trips[label].append(trip)
        files = {label: hashlib.sha256(label.encode()).hexdigest()[:24] for label in groups}
        used_stops = defaultdict(set)
        # Stream stop_times once. Bound open files rather than keeping hundreds of CSVs open.
        from collections import OrderedDict
        handles = OrderedDict()
        try:
            with z.open('stop_times.txt') as stream:
                reader = csv.DictReader(io.TextIOWrapper(stream, encoding='utf-8-sig', newline=''))
                fields = reader.fieldnames
                for row in reader:
                    label = trip_group.get(row['trip_id'])
                    if label is None:
                        raise ValueError('Unknown trip in stop_times')
                    if label not in handles:
                        if len(handles) >= 32:
                            _, old = handles.popitem(last=False)
                            old[0].close()
                        path = pathlib.Path(temp) / (files[label] + '.csv')
                        new = not path.exists()
                        handle = path.open('a', encoding='utf-8', newline='')
                        writer = csv.DictWriter(handle, fieldnames=fields, lineterminator='\n')
                        if new:
                            writer.writeheader()
                        handles[label] = (handle, writer)
                    handles.move_to_end(label)
                    handles[label][1].writerow(row)
                    used_stops[label].add(row['stop_id'])
        finally:
            for handle, _ in handles.values():
                handle.close()
        stop_by_id = {s['stop_id']: s for s in stops}
        tables = {name: read_table(z, name) for name in ('calendar.txt', 'calendar_dates.txt', 'frequencies.txt')}
        manifest = {'schemaVersion': 1, 'source': SOURCE, 'lines': {}}
        for label, rs in groups.items():
            ts = grouped_trips[label]
            if not ts:
                continue
            ids = used_stops[label].copy()
            for sid in list(ids):
                parent = stop_by_id[sid].get('parent_station')
                if parent:
                    ids.add(parent)
            services = {t['service_id'] for t in ts}
            tids = {t['trip_id'] for t in ts}
            tmp = pathlib.Path(temp) / (files[label] + '.zip')
            with StableZip(tmp, 'w', compression=zipfile.ZIP_DEFLATED) as out:
                out.writestr('agency.txt', z.read('agency.txt'))
                write_table(out, 'routes.txt', rf, rs)
                write_table(out, 'trips.txt', tf, ts)
                write_table(out, 'stops.txt', sf, [stop_by_id[sid] for sid in sorted(ids)])
                out.write_csv(pathlib.Path(temp) / (files[label] + '.csv'), 'stop_times.txt')
                for name, (fields, rows) in tables.items():
                    if fields:
                        key, allowed = ('trip_id', tids) if name == 'frequencies.txt' else ('service_id', services)
                        write_table(out, name, fields, [r for r in rows if r[key] in allowed])
            with zipfile.ZipFile(tmp) as check:
                validate(check)
            data = tmp.read_bytes()
            digest = hashlib.sha256(data).hexdigest()
            filename = files[label] + '-' + digest[:16] + '.zip'
            (destination / filename).write_bytes(data)
            manifest['lines'][label] = {'file': filename, 'sha256': digest, 'trips': len(ts), 'stops': len(ids), 'routes': len(rs)}
        if not manifest['lines']:
            raise ValueError('Empty TCL timetable manifest')
        tmp_manifest = destination / 'manifest.json.tmp'
        tmp_manifest.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        tmp_manifest.replace(destination / 'manifest.json')

if __name__ == '__main__':
    source = pathlib.Path(download(SOURCE, 60 * 1024 * 1024))
    try:
        build(source, pathlib.Path(__file__).resolve().parents[1] / 'data' / 'tcl-lines')
    finally:
        source.unlink(missing_ok=True)
