'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../retours.js');

const h = x => new Date(x).toISOString().slice(11, 16);
const m = o => ({ platform: 'Otoqi', external_id: '1', distance_km: 140, ...o });

test('créneau de livraison ouvert dès la prise en charge : la fin compte le trajet', () => {
  const x = R.fin(m({ pickup_start: '2027-01-04T08:00:00Z', delivery_start: '2027-01-04T08:00:00Z' }));
  assert.equal(h(x.t), '10:30');
  assert.equal(x.estimee, true);
});

test('rendez-vous de livraison plus tard que le trajet : il est respecté', () => {
  const x = R.fin(m({ pickup_start: '2027-01-04T08:00:00Z', delivery_start: '2027-01-04T13:10:00Z' }));
  assert.equal(h(x.t), '13:10');
  assert.equal(x.estimee, false);
});

test('mission suivante : jamais proposée avant la fin possible de la précédente', () => {
  const lieu = { lat: 45.9, lng: 6.12 };
  const source = m({ origin: lieu, destination: lieu, pickup_start: '2027-01-04T08:00:00Z', delivery_start: '2027-01-04T08:00:00Z', delivery_end: '2027-01-04T16:00:00Z' });
  const tot = m({ external_id: '2', kind: 'disponible', status: 'disponible', origin: lieu, destination: lieu, distance_km: 20, pickup_start: '2027-01-04T08:00:00Z', pickup_end: '2027-01-04T09:00:00Z' });
  const res = R.retours(source, [tot], {}, { maintenant: Date.parse('2027-01-01T00:00:00Z') });
  assert.equal(res.compatibles.length, 0);
  assert.equal(res.tropTot, 1);
});
