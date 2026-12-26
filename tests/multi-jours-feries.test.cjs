const test = require('node:test'), assert = require('node:assert');
const R = require('../retours.js'), P = require('../planning.js');
test('les 11 jours fériés français, dates mobiles comprises', () => {
  const dates = []; for (let t = Date.UTC(2027, 0, 1); t < Date.UTC(2028, 0, 1); t += 86400000) { const d = new Date(t).toISOString().slice(0, 10); if (R.jourFerie(d)) dates.push(d.slice(5)); }
  assert.deepStrictEqual(dates, ['01-01', '03-29', '05-01', '05-06', '05-08', '05-17', '07-14', '08-15', '11-01', '11-11', '12-25']);
});
const lieu = { from_city: 'Annecy', to_city: 'Annecy', from_lat: 45.9, from_lng: 6.12, to_lat: 45.9, to_lng: 6.12, origin_lat: 45.9, origin_lng: 6.12, destination_lat: 45.9, destination_lng: 6.12 };
const mission = (id, debut, fin) => ({ platform: 'x', external_id: id, kind: 'disponible', status: 'disponible', fee: 100, distance_km: 40, duree_h: 1, pickup_start: debut, pickup_end: fin, delivery_end: fin, ...lieu });
test('aucune mission n’est placée le 1er janvier', () => {
  const reglages = { domicile_ville: 'Annecy', domicile_lat: 45.9, domicile_lng: 6.12, domicile_exact: { lat: 45.9, lng: 6.12 } };
  const domicile = { nom: 'Annecy', lat: 45.9, lng: 6.12, precision: 'gps' };
  const missions = [mission('ferie', '2027-01-01T09:00:00+01:00', '2027-01-01T17:00:00+01:00'), mission('large', '2027-01-01T08:00:00+01:00', '2027-01-03T18:00:00+01:00'), mission('veille', '2026-12-31T09:00:00+01:00', '2026-12-31T17:00:00+01:00')];
  const res = P.planifier(missions, reglages, { domicile, debut: P.parisVersMs('2026-12-31', '07:00'), jours: 3, heureFin: 1320, maintenant: P.parisVersMs('2026-12-26', '12:00') });
  assert.deepStrictEqual(res.feries, [{ date: '2027-01-01', nom: 'Jour de l’an' }]);
  assert.ok(res.plans.length);
  const etapes = res.plans.flatMap(p => p.etapes);
  assert.ok(etapes.some(e => e.mission.external_id === 'large'));
  assert.ok(!etapes.some(e => e.mission.external_id === 'ferie'));
  for (const e of etapes) assert.notStrictEqual(P.jourParis(e.debut), P.jourParis(P.parisVersMs('2027-01-01', '12:00')));
  for (const t of res.plans.flatMap(p => p.trajets)) assert.ok(t.arrivee <= P.parisVersMs('2027-01-01', '00:00') || t.depart >= P.parisVersMs('2027-01-02', '00:00'));
});
