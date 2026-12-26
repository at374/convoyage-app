const test = require('node:test'), assert = require('node:assert');
const P = require('../planning.js');
const reglages = { domicile_ville: 'Annecy', domicile_lat: 45.9, domicile_lng: 6.12 };
const domicile = { nom: 'Annecy', lat: 45.9, lng: 6.12, precision: 'gps' };
const mission = (id, fee, from, to) => ({ platform: 'x', external_id: id, kind: 'disponible', status: 'disponible', fee, distance_km: 40, duree_h: 1, from_city: from, to_city: to,
  origin: { lat: 45.9, lng: 6.12 }, destination: { lat: 45.9, lng: 6.12 }, pickup_start: '2026-12-28T08:00:00+01:00', pickup_end: '2026-12-28T20:00:00+01:00', delivery_end: '2026-12-28T22:00:00+01:00' });
const calcul = missions => P.planifier(missions, reglages, { domicile, debut: P.parisVersMs('2026-12-28', '06:00'), jours: 1, heureFin: 1320, tous: true, maintenant: P.parisVersMs('2026-12-26', '12:00') });
test('les plannings à solde négatif ne sont pas proposés', () => {
  const res = calcul([mission('a', 0.5, 'Annecy', 'Annecy'), mission('b', 0.5, 'Annecy', 'Annecy')]);
  assert.ok(res.plans.every(p => p.net > 0)); assert.ok(res.tous.liste.every(x => x.net > 0));
});
test('deux plannings identiques (mêmes villes, même gain) n’apparaissent qu’une fois', () => {
  const res = calcul([mission('a', 100, 'Annecy', 'Seynod'), mission('a2', 100, 'Annecy', 'Seynod'), mission('b', 100, 'Seynod', 'Annecy')]);
  const vus = res.tous.liste.map(x => x.etapes.map(m => m.from_city + '>' + m.to_city).join() + Math.round(x.net));
  assert.ok(vus.length); assert.strictEqual(new Set(vus).size, vus.length);
});
