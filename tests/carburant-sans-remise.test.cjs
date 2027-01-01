const test = require('node:test'), assert = require('node:assert');
const C = require('../calc.js');
test('sans remise à niveau : aucun carburant à charge', () => {
  const m = { platform: 'MyExpress', fees: {}, mail_info: { consignes: ['Ne pas remettre de carburant / charge dans le véhicule.'] } };
  assert.strictEqual(C.sansRemiseCarburant(m), true);
  assert.strictEqual(C.carburantACharge(m), false);
  assert.match(C.reglesFrais(m), /aucun carburant à payer/);
});
test('remise au même niveau ou sans mention : carburant compté', () => {
  assert.strictEqual(C.sansRemiseCarburant({ mail_info: { consignes: ['Restituez le véhicule avec le même niveau de carburant.'] } }), false);
  assert.strictEqual(C.sansRemiseCarburant({ fees: {} }), false);
  assert.strictEqual(C.sansRemiseCarburant({ fees: { carburant_niveau_fiche: 0 } }), true);
});
test('le péage compris dans un couple A13 ne bloque plus le prix, le Duplex A86 est évité', () => {
  const s = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'routes-ui.js'), 'utf8');
  assert.match(s, /unkA13\.some\(k => !segs\.some/);
  assert.match(s, /exclude_locations: DUPLEX/);
});
