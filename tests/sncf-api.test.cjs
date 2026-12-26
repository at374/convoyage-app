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

// Petit encodeur protobuf pour fabriquer un flux GTFS-RT d'essai.
const varint = n => { let v = BigInt.asUintN(64, BigInt(n)), o = []; do { let b = Number(v & 127n); v >>= 7n; if (v) b |= 128; o.push(b); } while (v); return o; };
const champ = (id, v) => typeof v === 'number' ? [...varint(id << 3), ...varint(v)] : [...varint(id << 3 | 2), ...varint(v.length), ...(typeof v === 'string' ? Buffer.from(v) : v)];
const dep = Date.parse('2026-12-28T06:00:00Z'), arr = dep + 3600000;
const arret = (uic, id, ms, retard) => champ(2, [...champ(id, [...champ(1, retard), ...champ(2, ms / 1000 + retard)]), ...champ(4, 'StopPoint:OCETrain TER-' + uic)]);
const flux = (relation, retard) => Uint8Array.from([...champ(1, champ(3, dep / 1000)), ...champ(2, [...champ(1, 'e'), ...champ(3, [
  ...champ(1, [...champ(1, 'autre'), ...champ(3, '20261228'), ...champ(4, relation)]),
  ...arret('87746008', 3, dep, retard), ...arret('87723197', 2, arr, retard)])])]);
const trajet = { legs: [{ tripId: 'x', serviceDate: '2026-12-28', from: 'Annecy', to: 'Lyon', fromStationId: 'StopArea:OCE87746008', toStationId: 'StopArea:OCE87723197',
  departure: new Date(dep).toISOString(), arrival: new Date(arr).toISOString() }] };

test('temps réel libre : retard signalé, train supprimé écarté, autre horaire ignoré', () => {
  const [retard] = A.appliquerTempsReel([trajet], A.lireFlux(flux(0, 600)));
  assert.match(retard.alertesDirect[0], /départ \+10 min, arrivée \+10 min/);
  assert.deepStrictEqual(A.appliquerTempsReel([trajet], A.lireFlux(flux(3, 0))), []);
  const autre = { legs: [{ ...trajet.legs[0], departure: new Date(dep + 7200000).toISOString() }] };
  assert.deepStrictEqual(A.appliquerTempsReel([autre], A.lireFlux(flux(3, 0))), [autre]);
});

test('flux injoignable : trajets inchangés', async () => {
  const out = await A.tempsReel([trajet], { fetcher: async () => ({ ok: false }) });
  assert.deepStrictEqual(out, [trajet]);
});
