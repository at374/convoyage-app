'use strict';
const test = require('node:test');
const assert = require('node:assert');
const G = require('../geo.js');

test('avecMemo rend les mêmes points et ne garde rien après le lot', () => {
  const m = { origin: { lat: 45.9, lng: 6.12 }, from_city: 'Annecy' };
  const memo = new WeakMap();
  const direct = G.coordonnees(m, 'origin');
  assert.deepStrictEqual(G.avecMemo(memo, () => G.coordonnees(m, 'origin')), direct);
  assert.deepStrictEqual(G.avecMemo(memo, () => G.coordonnees(m, 'origin')), direct);
  m.origin = { lat: 46.2, lng: 6.2 };
  assert.strictEqual(G.coordonnees(m, 'origin').lat, 46.2);
});
