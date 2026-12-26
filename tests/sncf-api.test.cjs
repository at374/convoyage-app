const test = require('node:test'), assert = require('node:assert');
const A = require('../sncf-api.js'), F = require('../sncf-fallback.js');
const lieu = (name, lat) => ({ name, stop_point: { name, coord: { lat: String(lat), lon: '6' } } });
const reponse = { journeys: [
  { status: '', sections: [{ type: 'street_network' }, { type: 'public_transport', data_freshness: 'realtime',
    display_informations: { commercial_mode: 'TER', headsign: '886', direction: 'Lyon Part-Dieu (Lyon)' },
    from: lieu('Annecy', 45.9), to: lieu('Lyon Part-Dieu', 45.76), departure_date_time: '20261228T065200', arrival_date_time: '20261228T085600' }] },
  { status: 'NO_SERVICE', sections: [] }] };

test('réponse de l’API SNCF convertie, heures de Paris, trains supprimés écartés', () => {
  const [it, ...reste] = A.convertir(reponse, F.serviceBase);
  assert.strictEqual(reste.length, 0);
  assert.strictEqual(it.departure, '2026-12-28T05:52:00.000Z');
  assert.strictEqual(it.tempsReel, true);
  assert.strictEqual(it.legs[0].terminus, 'Lyon Part-Dieu');
  assert.strictEqual(A.garePourApi('StopArea:OCE87746008'), 'stop_area:SNCF:87746008');
  assert.strictEqual(A.versNavitia(Date.parse('2026-07-01T06:00:00Z')), '20260701T080000');
});

test('relais non configuré : aucun trajet ajouté, aucune erreur', async () => {
  const session = { url: 'https://x.supabase.co', cle: 'k', accessToken: 't' };
  const out = await A.chercher({ session, fromId: 'StopArea:OCE87746008', toId: 'StopArea:OCE87723197', when: '2026-12-28T06:00:00Z',
    serviceBase: F.serviceBase, fetcher: async () => ({ ok: false, status: 503 }) });
  assert.deepStrictEqual(out, []);
});
