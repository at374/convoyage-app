'use strict';
// 22/12/2026 (Laurent : « rajouter à côté du prix immédiatement quand on peut valider immédiatement le
// prix », couleur différente du bleu utilisé par l'app partenaire Hiflow pour le cas NON immédiat) :
// Hiflow propose, à côté du système de devis, une « réservation immédiate » (is_instant_booking_activated)
// à un prix fixé (instant_booking_cost) — ce signal était calculé par trajetsHiflow() (net-core.js) mais
// jamais stocké : `fees` y restait toujours {} et `prix_reservation_immediate` vivait en champ frère,
// jamais lu par row() (sync-core.js), donc jamais propagé jusqu'à l'app. Ce test couvre la chaîne complète
// jusqu'à app.js (badge « ⚡ Immédiat », jamais bleu).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const CPNet = require('../server/hiflow-sync-deploy/hiflow-vendor/net-core.js');
const CPSync = require('../server/hiflow-sync-deploy/hiflow-vendor/sync-core.js');
const appSource = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

const journeyBase = (overrides) => ({
  id_journey: 1309000, stations: { start: { city: 'Annecy', postal_code: '74000' }, end: { city: 'Grenoble', postal_code: '38000' } },
  dates: { start: '202612100800', end: '202612101000' }, duration: '2:00',
  pricing: { conveyor_price: 60 },
  ...overrides,
});

test('trajetsHiflow : réservation immédiate active → fees.prix_reservation_immediate stocké (plus un champ frère mort)', () => {
  const [m] = CPNet.trajetsHiflow({ response: { journeys: [journeyBase({
    is_instant_booking_activated: true, pricing: { conveyor_price: 60, instant_booking_cost: 75 },
  })] } });
  assert.ok(m, 'la mission doit être reconnue');
  assert.equal(m.prix_reservation_immediate, undefined, 'plus de champ frère — tout doit vivre dans fees');
  assert.equal(m.fees.prix_reservation_immediate, 75);
  const row = CPSync.buildRows({ cp50_hiflow_missions: { 1309000: m } }, 'user-1', { plateformes: ['Hiflow'] }).find((r) => r.external_id === '1309000');
  assert.ok(row);
  assert.equal(row.fees.prix_reservation_immediate, 75, 'doit survivre au filtrage fees() de row() (sync-core.js)');
});

test('trajetsHiflow : réservation immédiate désactivée ou absente → fees reste vide (pas de prix_reservation_immediate)', () => {
  for (const overrides of [{ is_instant_booking_activated: false, pricing: { conveyor_price: 60, instant_booking_cost: 75 } }, { pricing: { conveyor_price: 60 } }]) {
    const [m] = CPNet.trajetsHiflow({ response: { journeys: [journeyBase(overrides)] } });
    assert.deepEqual(m.fees, {});
    const row = CPSync.buildRows({ cp50_hiflow_missions: { 1309000: m } }, 'user-1', { plateformes: ['Hiflow'] }).find((r) => r.external_id === '1309000');
    assert.equal(row.fees, null, 'fees() (sync-core.js) renvoie null pour un objet vide');
  }
});

test('trajetsHiflow : le prix affiché reste le plus haut des deux (conveyor_price vs instant_booking_cost), inchangé par ce branchement', () => {
  const [plusCher] = CPNet.trajetsHiflow({ response: { journeys: [journeyBase({ is_instant_booking_activated: true, pricing: { conveyor_price: 60, instant_booking_cost: 90 } })] } });
  assert.equal(plusCher.fee, 90);
  assert.equal(plusCher.fees.prix_reservation_immediate, 90);
  const [moinsCher] = CPNet.trajetsHiflow({ response: { journeys: [journeyBase({ is_instant_booking_activated: true, pricing: { conveyor_price: 60, instant_booking_cost: 40 } })] } });
  assert.equal(moinsCher.fee, 60, 'le plus haut des deux prix reste affiché même si la réservation immédiate est moins chère');
  assert.equal(moinsCher.fees.prix_reservation_immediate, 40, 'mais le prix de réservation immédiate stocké reste le sien, pas le plus haut des deux');
});

test('app.js : badge « ⚡ Immédiat » à côté du prix, réservé à Hiflow disponible, jamais bleu', () => {
  assert.match(appSource, /const prixImmediat = m => \(m\.platform === 'Hiflow' && m\.kind !== 'acceptee' && m\.fees && m\.fees\.prix_reservation_immediate != null\)/);
  assert.match(appSource, /class="immediat"/);
  // 30/12/2026 : l’ordre dépend du devis (au-dessus du prix proposé quand il est envoyé), via blocPrix.
  assert.match(appSource, /\$\{blocPrix\(m, `<div class="prix">\$\{m\.fee != null \? esc\(euros\(m\.fee\)\) : '—'\}<\/div>`\)\}\$\{prixVar\(m\)\}/);
});

test('style.css : le badge « immediat » n\'utilise aucune couleur bleue', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  const m = /\.immediat \{([^}]*)\}/.exec(css);
  assert.ok(m, 'la règle .immediat doit exister');
  assert.ok(!/\bblue\b/i.test(m[1]), 'pas de mot-clé CSS "blue"');
  // Bleus Hiflow/usuels explicitement exclus plutôt qu'une détection générique de teinte bleue (fragile) :
  // garantit juste que ce badge ne reprend pas une couleur bleue connue et risque de confusion.
  for (const bleu of ['#0d6efd', '#007bff', '#1e90ff', '#2979ff', '#0066', '#0000ff']) assert.ok(!m[1].includes(bleu));
});
