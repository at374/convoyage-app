'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const C = require('../calc.js');
test('le prix immédiat et les repères de fiche ne sont pas des frais', () => {
  const m = { platform: 'Hiflow', fee: 219, distance_km: 418, fees: { prix_reservation_immediate: 219, distance_max_km: 500, otoqi_fiche: 1, carburant: 40 } };
  assert.deepEqual(C.fraisRembourses(m), [['carburant', 40]]);
  assert.equal(C.rentabilite(m, {}).remboursements, 40);
  assert.equal(C.rentabiliteComplete(m, {}, {}).fraisAvances, 40);
});
