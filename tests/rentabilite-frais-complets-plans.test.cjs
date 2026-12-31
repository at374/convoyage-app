'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const C = require('../calc.js');
const r = { avec: { peage: 10, carburant: 20 }, sans: { carburant: 22 } };
test('plusieurs missions : transports, péages, carburant et hôtel déduits', () => {
  const x = C.fraisComplets({ prestation: 300, cotisations: 60, hotel: 50, transports: 30 }, [r, r]);
  assert.equal(x.avec.net, 300 - 60 - 50 - 30 - 20 - 40); assert.equal(x.sans.net, 300 - 60 - 50 - 30 - 44);
  assert.equal(x.avec.borne, 'exact');
});
test('montant inconnu : net au mieux, rien d’inventé', () => {
  const x = C.fraisComplets({ prestation: 100 }, [{ avec: { peage: null, carburant: 5 }, sans: null }]);
  assert.equal(x.avec.peage, null); assert.equal(x.avec.borne, 'mieux'); assert.equal(x.sans, null);
});
