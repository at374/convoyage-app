'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const F = require('../transport-fare-grids.js');
const leg = (mode, line) => ({ mode, line, provider: 'TCL Lyon', departure: '2027-01-05T10:00:00+01:00' });
test('TCL : métro, tram et lignes C/TB au ticket zones 1 et 2', () => {
  for (const [m, l] of [['Métro', 'B'], ['Tram', 'T1'], ['Bus', 'C9'], ['Bus', 'TB11']]) assert.equal(F.fareFor(leg(m, l)).amount, 2.1);
});
test('TCL : les autres cars restent sans prix (zone inconnue)', () => {
  for (const l of ['K23', 'K1+', '86']) assert.equal(F.fareFor(leg('Car', l)), null);
  assert.equal(F.fareFor(leg('Bus', '86')), null);
});
