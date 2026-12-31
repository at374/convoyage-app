'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const C = require('../calc.js');
const m = km => ({ platform: 'Hiflow', fee: 219, distance_km: km, pickup_start: '2027-01-06T09:00:00+01:00', delivery_end: '2027-01-06T11:00:00+01:00' });
test('418 km dans une fenêtre de 2 h : durée estimée d’après la route', () => {
  const r = C.rentabilite(m(418), {});
  assert.equal(r.heures, 6.47);
  assert.ok(r.parHeure < 35);
});
test('fenêtre tenable : inchangée', () => assert.equal(C.rentabilite(m(150), {}).heures, 2));
