'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
let reponse = { prix: [{ via: 'DIRECT', plein: 40.1, carte: 30.1 }], tarif2026: true };
global.CP_SESSION_RELAIS = () => ({ accessToken: 't', url: 'https://x.invalid', cle: 'k' });
global.fetch = async () => ({ ok: true, json: async () => reponse });
const Hub = require('../transport-mission-hub.js');
const CALC = require('../calc.js');
const trajet = (de, vers) => ({ departure: '2027-01-06T12:00:00.000Z', arrival: '2027-01-06T17:00:00.000Z',
  legs: [{ kind: 'transit', mode: 'Train', line: '071B', provider: 'SNCF', from: 'Montpellier', to: de },
    { kind: 'transit', mode: 'Car', line: 'K21', provider: 'SNCF', from: de, to: vers, departure: '2027-01-06T14:25:00.000Z' }],
  price: { status: 'unknown', amounts: { EUR: 56 }, legFares: [{ amount: 56, plafond: true }, null], sources: [] } });

test('tarif TER 2026 compté pour 2027, avec la mention, puis remplacé par le tarif 2027', async () => {
  const j = trajet('Valence', 'Annecy');
  j.price = await Hub.completeTerPrice(j);
  assert.equal(j.price.amounts.EUR, 96.1);
  assert.equal(j.price.tarif2026, true);
  assert.match(j.price.label, /Attention : tarif 2026/);
  assert.equal(CALC.meilleurBillet([j], Date.parse('2027-01-01')).tarif2026, true);
  reponse = { prix: [{ via: 'DIRECT', plein: 41 }] };
  j.legs[1].from = 'Valence bis';
  const neuf = await Hub.completeTerPrice(j);
  assert.equal(neuf.amounts.EUR, 97);
  assert.ok(!neuf.tarif2026);
  assert.doesNotMatch(neuf.label, /2026/);
});
