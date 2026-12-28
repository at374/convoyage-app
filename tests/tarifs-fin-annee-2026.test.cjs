'use strict';
const test = require('node:test');
const assert = require('node:assert');
const isere = require('../transport-isere-zonal-fares.js');

test('la grille Isère par zones ne sert plus après le 31/12/2026', () => {
  const zoneEvidence = { verified: true, traversedZones: ['A'], source: 'https://data.auvergnerhonealpes.fr/x' };
  assert.strictEqual(isere.quote({ zones: 1, departure: '2026-12-31T10:00:00+01:00', zoneEvidence }).amount, 4.3);
  assert.strictEqual(isere.quote({ zones: 1, departure: '2027-01-01T10:00:00+01:00', zoneEvidence }), null);
});

test('les prix prolongés portent la date de relecture et s’arrêtent au 31/01/2027 au plus', () => {
  globalThis.window = globalThis;
  require('../transport-fare-grids.js');
  const relus = globalThis.CPTransportFareGrids.GRIDS.filter(g => /tarif relu le 28\/12\/2026/.test(g.product));
  assert.ok(relus.length > 0);
  for (const g of relus) assert.ok(g.validUntil <= '2027-01-31' && g.checkedAt === '2026-12-28', g.network);
});
