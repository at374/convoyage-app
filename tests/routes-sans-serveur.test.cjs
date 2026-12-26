const test = require('node:test'), assert = require('node:assert');
const R = require('../routes-pricing.js');
R.reglerEcart(0);
const forme = liste => { // encodage précision 6 pour simuler Valhalla
  return R.encoder(liste.map(([a, b]) => [a * 10, b * 10])); };
const reponse = corps => ({ ok: true, json: async () => corps });
const trip = peage => ({ trip: { summary: { length: 100.04, time: 3601 }, legs: [{ shape: forme([[45.9, 6.1], [45.7, 4.8]]), maneuvers: [{ toll: peage }] }] } });

test('péage détecté : trajet sans péage proposé, sans serveur à nous', async () => {
  const urls = [];
  const r = await R.estimate({ origin: { lat: 45.9, lng: 6.1 }, destination: { lat: 45.7, lng: 4.8 }, fetcher: async (u, i) => {
    urls.push(u); return reponse(trip(!String(i.body).includes('use_tolls'))); } });
  assert.strictEqual(r.distanceKm, 100);
  assert.strictEqual(r.durationMinutes, 61);
  assert.strictEqual(r.toll.status, 'prix_inconnu');
  assert.ok(r.sansPeage);
  assert.deepStrictEqual(R.points(r.polyline, 1e5), [[45.9, 6.1], [45.7, 4.8]]);
  assert.ok(urls.every(u => !u.includes('run.app')));
});

test('Valhalla en panne : IGN prend le relais sans affirmer l’absence de péage', async () => {
  const r = await R.estimate({ origin: { lat: 45.9, lng: 6.1 }, destination: { lat: 45.7, lng: 4.8 }, fetcher: async u =>
    u.includes('valhalla') ? { ok: false, status: 400 } : reponse({ distance: 140000, duration: 5400, geometry: '_p~iF~ps|U' }) });
  assert.strictEqual(r.source, 'IGN Géoplateforme');
  assert.strictEqual(r.toll.status, 'prix_inconnu');
  assert.strictEqual(r.durationMinutes, 90);
});
