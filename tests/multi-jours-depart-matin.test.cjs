const test = require('node:test'), assert = require('node:assert');
const P = require('../planning.js');
const reglages = { domicile_ville: 'Epagny', domicile_lat: 45.9385, domicile_lng: 6.0892 };
const domicile = { nom: 'Epagny', lat: 45.9385, lng: 6.0892, precision: 'gps' };
test('créneau ouvert toute la journée : départ de chez soi le matin, pas de nuit la veille', () => {
  const m = { platform: 'driiveme', external_id: 'q', kind: 'disponible', status: 'disponible', fee: 250, distance_km: 370, from_city: 'Quincieux', to_city: 'Cublac',
    origin: { lat: 45.9133, lng: 4.7772 }, destination: { lat: 45.19, lng: 1.31 }, pickup_start: '2026-12-28T00:00:00+01:00', pickup_end: '2026-12-28T23:59:00+01:00', delivery_end: '2026-12-28T23:59:00+01:00' };
  const res = P.planifier([m], reglages, { domicile, debut: P.parisVersMs('2026-12-27', '06:00'), jours: 3, heureFin: 1320, maintenant: P.parisVersMs('2026-12-26', '12:00') });
  const p = res.plans[0];
  assert.ok(p, 'un planning');
  assert.strictEqual(P.jourParis(p.depart), P.jourParis(P.parisVersMs('2026-12-28', '12:00')), 'départ le lundi');
  assert.strictEqual(P.jourParis(p.etapes[0].debut), P.jourParis(p.depart));
});
