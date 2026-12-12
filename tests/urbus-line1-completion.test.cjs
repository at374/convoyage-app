const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');

test('Urbus line 1 includes verified Aiglon and Route de Lyon calls both ways', () => {
  const root = resolve(__dirname, '..');
  const temp = mkdtempSync(join(tmpdir(), 'urbus-line1-'));
  try {
    const zip = join(temp, 'urbus.zip');
    execFileSync('python3', [join(root, 'scripts/build-urbus-saint-claude.py'), zip]);
    const probe = String.raw`
import csv, json, sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as z:
    stops = {r['stop_id']: r for r in csv.DictReader(z.open('stops.txt').read().decode('utf-8-sig').splitlines())}
    trips = list(csv.DictReader(z.open('trips.txt').read().decode('utf-8-sig').splitlines()))
    times = list(csv.DictReader(z.open('stop_times.txt').read().decode('utf-8-sig').splitlines()))
    result = {'stop_count': len(stops), 'trip_count': len(trips), 'stops': {}, 'calls': {}}
    for stop_id in ('aiglon', 'caf-route-lyon'):
        s = stops[stop_id]
        result['stops'][stop_id] = [float(s['stop_lat']), float(s['stop_lon'])]
    for direction, ids in {'0':['aiglon','caf-route-lyon'], '1':['caf-route-lyon','aiglon']}.items():
        trip = next(t for t in trips if t['direction_id'] == direction and t['service_id'] == 'weekday' and t['trip_id'].endswith('-1'))
        by_id = {r['stop_id']: r['arrival_time'] for r in times if r['trip_id'] == trip['trip_id']}
        result['calls'][direction] = [by_id[i] for i in ids]
    print(json.dumps(result))
`;
    const result = JSON.parse(execFileSync('python3', ['-c', probe, zip], { encoding: 'utf8' }));
    assert.equal(result.stop_count, 16);
    assert.equal(result.trip_count, 32);
    assert.deepEqual(result.stops.aiglon, [46.380338, 5.823611]);
    assert.deepEqual(result.stops['caf-route-lyon'], [46.381028, 5.830026]);
    assert.deepEqual(result.calls['0'], ['06:01:00', '06:02:00']);
    assert.deepEqual(result.calls['1'], ['06:50:00', '06:51:00']);
    const indexer = require(join(root, 'transport-gtfs-index.js'));
    const files = {};
    for (const name of ['stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt', 'calendar.txt']) {
      files[name] = execFileSync('unzip', ['-p', zip, name], { encoding: 'utf8' });
    }
    const index = indexer.buildIndex(files);
    const northbound = indexer.directTrips(files, index, '2026-12-14', 'aiglon', 'caf-route-lyon')[0];
    const southbound = indexer.directTrips(files, index, '2026-12-14', 'caf-route-lyon', 'aiglon')[0];
    assert.deepEqual([northbound.departure, northbound.arrival], ['06:01:00', '06:02:00']);
    assert.deepEqual([southbound.departure, southbound.arrival], ['06:50:00', '06:51:00']);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
