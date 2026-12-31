'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const C = require('../calc.js');
const lieu = (m, c) => ({ x: c === 'origin' ? m.o : m.d });
const km = (a, b) => Math.abs(a.x - b.x);
const mi = (id, o, d, jour, h) => ({ platform: 'Hiflow', external_id: id, o, d, distance_km: Math.abs(d - o), pickup_start: `2027-01-${jour}T${h}:00:00+01:00` });
const dom = { x: 0 };
test('mission acceptée après, proche de la livraison : liaison au lieu du retour', () => {
  const m = mi('1', 0, 400, '06', '08'), apres = mi('2', 390, 0, '07', '09');
  assert.equal(C.missionsLiees(m, [apres], lieu, dom, km).apres, apres);
  assert.equal(C.missionsLiees(apres, [m], lieu, dom, km).avant, m);
});
test('trop tard, trop loin ou avant la fin : pas de liaison', () => {
  const m = mi('1', 0, 400, '06', '08');
  for (const z of [mi('2', 390, 0, '09', '09'), mi('3', -50, 0, '07', '09'), mi('4', 390, 0, '06', '09')])
    assert.equal(C.missionsLiees(m, [z], lieu, dom, km).apres, null);
});
