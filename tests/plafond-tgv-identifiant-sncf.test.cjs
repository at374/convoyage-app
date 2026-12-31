'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs');
const F = require('../transport-fare-grids.js');
F.setPlafonds(JSON.parse(fs.readFileSync(__dirname + '/../data/plafonds-sncf.json', 'utf8')));
const leg = id => ({ mode: 'Train', line: '001B', provider: 'SNCF', sncfTripId: id, from: 'Montpellier Sud de France', to: 'Lyon Part Dieu', departure: '2027-01-06T16:10:00.000Z' });
test('TGV reconnu par son identifiant officiel : prix maximum appliqué', () => {
  const p = F.plafondSncf(leg('OCESN1F1187_F:OUI:FR:Line::X:1:2:3'));
  assert.ok(p && p.plafond && p.amount > 0 && /INOUI/.test(p.network));
});
test('sans identifiant : aucun prix', () => assert.equal(F.plafondSncf(leg(undefined)), null));
