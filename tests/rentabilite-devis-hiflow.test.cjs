'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const CALC = require('../calc.js');
const m = { platform: 'Hiflow', kind: 'acceptee', fee: 48, distance_km: 116, pickup_start: '2027-01-11T08:00:00Z', delivery_end: '2027-01-11T13:00:00Z',
  fees: { carburant: 12, transport: 2, devis_total: 62, devis_numero: 1, devis_accepte: 1 } };
const routes = { avec: { km: 116, minutes: 90, peage: 0, carburant: 15.5 }, sans: null };

test('devis Hiflow accepté : ses montants remplacent les estimations', () => {
  const d = CALC.devisHiflow(m);
  assert.deepEqual([d.transports, d.carburant, d.peage], [2, 12, null]);
  const r = CALC.rentabiliteComplete(m, {});
  const base = CALC.rentabilite(m, {});
  const x = CALC.rentabiliteReelle(base, { devis: d, aller: { prix: 30, minutes: 60 }, retour: null });
  assert.equal(x.transports, 2);
  assert.deepEqual(x.manquants, []);
  const e = CALC.netsSelonPeage(m, base, x, routes, 0).avec.estime;
  assert.deepEqual([e.transports, e.carburant, e.transportsIncomplets], [2, 12, false]);
  // 01/01/2027 « B » : total du devis (62) − cotisations − transport (2) − carburant (12).
  assert.equal(e.net, Math.round((62 - base.cotisations - 14) * 100) / 100);
  assert.equal(e.recettes, 62);
  assert.ok(r.connu);
});
test('pas de devis pour une mission non acceptée ou une autre plateforme', () => {
  assert.equal(CALC.devisHiflow({ ...m, kind: 'disponible', fees: { ...m.fees, devis_accepte: 0 } }), null);
  assert.equal(CALC.devisHiflow({ ...m, platform: 'DriiveMe' }), null);
});
test('livraison puis reprise au même endroit : la seconde mission est liée à la première', () => {
  const a = { platform: 'Hiflow', external_id: 'A', pickup_start: '2027-01-11T08:00:00Z', pickup_end: '2027-01-11T09:00:00Z', delivery_end: '2027-01-11T13:00:00Z', distance_km: 116,
    origin: { lat: 45.888, lng: 6.1 }, destination: { lat: 46.202, lng: 5.19 } };
  const b = { platform: 'Hiflow', external_id: 'B', pickup_start: '2027-01-11T10:15:00Z', pickup_end: '2027-01-11T13:00:00Z', delivery_end: '2027-01-11T16:00:00Z', distance_km: 140,
    origin: { lat: 46.202, lng: 5.19 }, destination: { lat: 45.9, lng: 6.128 } };
  const km = (p, q) => Math.hypot((p.lat - q.lat) * 111, (p.lng - q.lng) * 78), lieu = (z, c) => z[c], dom = { lat: 45.95, lng: 6.05 };
  assert.equal(CALC.missionsLiees(a, [a, b], lieu, dom, km).apres, b);
  assert.equal(CALC.missionsLiees(b, [a, b], lieu, dom, km).avant, a);
});
test('détail du devis comme sur Hiflow : les lignes à 0 € seulement si le total concorde', () => {
  const d = CALC.devisHiflow(m);
  assert.equal(d.complet, true);
  assert.deepEqual(d.lignes, [['Transport', 2], ['Taxi', 0], ['Carburant', 12], ['Péage', 0], ['Frais exceptionnels', 0]]);
  assert.equal(CALC.devisHiflow({ ...m, fees: { ...m.fees, devis_total: 70 } }).complet, false);
});
