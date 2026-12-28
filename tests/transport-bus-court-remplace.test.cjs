'use strict';
const test = require('node:test');
const assert = require('node:assert');
const H = require('../transport-mission-hub.js');

const A = { lat: 45.9, lon: 6.1 }, B = { lat: 46.0, lon: 6.1 }, C = { lat: 46.2000, lon: 6.0 }, D = { lat: 46.2045, lon: 6.0 };
const t = h => '2026-12-30T' + h + ':00+01:00';
const bus = (line, from, to, fromPoint, toPoint, dep, arr) => ({ kind: 'transit', mode: 'Bus', line, from, to, fromPoint, toPoint, departure: t(dep), arrival: t(arr) });
const journey = () => ({ provider: 'test', missing: [], legs: [
  bus('68', 'A', 'C', A, C, '07:48', '08:09'),
  bus('67', 'C', 'D', C, D, '08:24', '08:25')
] });
const task = { from: A, to: D, walkMaxMeters: 3500 };
const router = seconds => ({ route: async () => ({ status: 'calculated', durationSeconds: seconds, distanceMeters: 600, endpointsMatched: true }) });

test('le dernier bus très court est remplacé par la marche quand on arrive plus tôt', async () => {
  const done = await H.completeWalks(journey(), task, router(480));
  assert.deepStrictEqual(done.legs.map(l => l.line || l.kind), ['68', 'walk']);
  assert.strictEqual(Date.parse(done.legs.at(-1).arrival), Date.parse(t('08:17')));
});

test('le bus est gardé quand la marche arriverait plus tard', async () => {
  const done = await H.completeWalks(journey(), task, router(1200));
  assert.strictEqual(done.legs.at(-1).line, '67');
});

test('la trottinette remplace le bus quand la marche dépasse la limite', async () => {
  const done = await H.completeWalks(journey(), { ...task, walkMaxMeters: 300 }, router(600),
    { enabled: true, router: router(600), maxKm: 10, speedKmh: 15 });
  assert.deepStrictEqual(done.legs.map(l => l.line || l.kind), ['68', 'scooter']);
});
