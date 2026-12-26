'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const api = require('../sncf-fallback.js');
const h = (x, m = 0) => x * 3600 + m * 60;
const jour = { date: '2026-12-28', stations: [['A', 'A-gare', 45, 1], ['B', 'B-gare', 45.5, 1], ['C', 'C-gare', 46, 1], ['D', 'D-gare', 46.5, 1], ['X', 'Terminus', 45.6, 2]],
  trips: [['t1', 'L1', '1', [[0, h(9), h(9), 0, 1], [1, h(10), h(10), 0, 0], [4, h(11), h(11), 1, 0]]],
    ['t2', 'L2', '2', [[1, h(12), h(12), 0, 1], [2, h(13), h(13), 1, 0]]],
    ['t3', 'L3', '3', [[2, h(14), h(14), 0, 1], [3, h(15), h(15), 1, 0]]]] };
const q = { from: { lat: 45.001, lon: 1 }, to: { lat: 46.501, lon: 1 }, earliest: Date.parse('2026-12-28T08:00:00+01:00'), latest: Date.parse('2026-12-28T20:00:00+01:00') };

test('trois trains enchaînés, avec la marche aux deux bouts', () => {
  const j = api.chainer([jour], q);
  assert.equal(j.changes, 2);
  assert.deepEqual(j.legs.filter(l => l.kind === 'transit').map(l => l.to), ['B-gare', 'C-gare', 'D-gare']);
  assert.deepEqual(j.legs[1].fromPoint, { lat: 45, lon: 1 });
  assert.ok(j.walkMeters > 100 && j.walkMeters < 400);
  assert.ok(Date.parse(j.departure) >= q.earliest && Date.parse(j.arrival) <= q.latest);
});

test('rien si l’heure limite ne permet pas la dernière correspondance', () => {
  assert.equal(api.chainer([jour], { ...q, latest: Date.parse('2026-12-28T14:30:00+01:00') }), null);
});

test('gare à plus de 10 km : aucun trajet proposé', () => {
  assert.equal(api.chainer([jour], { ...q, from: { lat: 44.88, lon: 1 } }), null);
});
