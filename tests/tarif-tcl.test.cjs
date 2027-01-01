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
test('même réseau écrit autrement dans les horaires : le tarif de sa grille est repris', () => {
  for (const [nom, mode] of [['DiviaMobilités Dijon', 'Tram'], ['Rubis Bourg-en-Bresse', 'Bus'], ['Naolib Nantes', 'Tram'], ['TBM (Bordeaux Métropole)', 'Tram'], ['ilévia (Métropole Européenne de Lille)', 'Métro']]) {
    const t = F.fareFor({ mode, line: '1', provider: nom, departure: '2027-01-05T10:00:00+01:00' });
    assert.ok(t && t.amount > 0, nom);
  }
});
