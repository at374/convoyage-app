const test = require('node:test'), assert = require('node:assert');
const H = require('../transport-mission-hub.js'), S = require('../transports-serveur.js');

test('résultat enregistré avant le calcul des marches : les trajets restent affichés', () => {
  const trajet = { departure: '2026-12-28T06:00:00+01:00', arrival: '2026-12-28T08:00:00+01:00', durationMinutes: 120, reasons: [],
    legs: [{ kind: 'transit', mode: 'Train', fromPoint: { lat: 45.90, lon: 6.12 }, toPoint: { lat: 45.19, lon: 5.71 },
      departure: '2026-12-28T06:00:00+01:00', arrival: '2026-12-28T08:00:00+01:00' }] };
  const vue = { cpCachedPreview: true, done: false, picks: [], others: [trajet],
    task: { from: { lat: 45.93, lon: 6.09 }, to: { lat: 45.17, lon: 5.76 }, latestArrival: '2026-12-28T09:25:00+01:00', windowKind: 'arrival' } };
  assert.strictEqual(H.allBeforeDeadline(vue, null).length, 0);
  assert.strictEqual(H.cartesDeLaListe(vue, null).length, 1);
  assert.strictEqual(H.cartesDeLaListe({ ...vue, cpCachedPreview: false, done: true }, null).length, 0);
});

test('envoi immédiat à la mise en arrière-plan, résultat trop gros allégé plutôt que perdu', async () => {
  const memoire = {}, envois = [];
  const s = S.creer({ api: { session: { user_id: 'u1' }, enregistrerTransport: async (cle, d) => envois.push([cle, d]) },
    lire: (k, d) => memoire[k] || d, ecrire: (k, v) => { memoire[k] = v; }, lireLocales: () => ({}), appliquer: () => {}, attendre: 60000 });
  s.noter('vue:m1', { views: { Aller: { picks: [1], others: [2], hiddenPool: ['x'.repeat(600000)] } } });
  await s.vider();
  assert.deepStrictEqual(envois, [['vue:m1', { views: { Aller: { picks: [1], others: [2] } } }]]);
});
