const test = require('node:test');
const assert = require('node:assert');
const C = require('../calc.js');

const offre = (id, vue) => ({ platform: 'MyExpress', kind: 'disponible', status: 'disponible', external_id: id, last_seen_at: vue });
const missions = [offre('vue', '2027-01-01T14:17:00Z'), offre('disparue', '2026-12-31T12:48:00Z'), { ...offre('acceptee', '2026-12-30T10:00:00Z'), kind: 'acceptee', status: 'acceptee' }];
const source = message => [{ platform: 'MyExpress', lu_le: '2027-01-01T14:17:28Z', ok: false, message }];

test('MED : une offre non revue depuis plus de 6 h n’est plus proposée après une lecture presque complète', () => {
  const restent = C.retirerMedNonRevues(missions, source('Dernière lecture MED · partielle · 10 offres annoncées · 9 reconnue(s)'));
  assert.deepStrictEqual(restent.map(m => m.external_id), ['vue', 'acceptee']);
});
test('MED : une lecture trop incomplète ne retire rien', () => {
  assert.strictEqual(C.retirerMedNonRevues(missions, source('Dernière lecture MED · partielle · 10 offres annoncées · 3 reconnue(s)')).length, 3);
  assert.strictEqual(C.retirerMedNonRevues(missions, null).length, 3);
});
