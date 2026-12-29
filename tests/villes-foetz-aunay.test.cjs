const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), path = require('node:path');
const G = require('../geo.js');
const f = async u => { const p = path.join(__dirname, '..', u.split('?')[0]); return fs.existsSync(p) ? { ok: true, json: async () => JSON.parse(fs.readFileSync(p)) } : { ok: false }; };
test('Foetz (L-3980), Aunay /s Auneau et Luxembourg-Findel ne sont plus « à vérifier »', async () => {
  await G.chargerCommunesFrance(f); await G.chargerAliasesCommunes(f); await G.chargerVillesFrontalieres(f);
  const m = { platform: 'DriiveMe', from_city: 'Foetz', origin: { city: 'Foetz', postal_code: '3980' } };
  await G.chargerPaysEuropeMission(m, 'origin', f);
  assert.equal(G.paysMission(m, 'origin'), 'LU');
  assert.equal(G.paysMissionIncertain(m, 'origin'), false);
  const a = { platform: 'DriiveMe', from_city: 'Aunay /s Auneau', from_department: '28' };
  assert.equal(G.paysMissionIncertain(a, 'origin'), false);
  assert.ok(G.trouverVille('Aunay /s Auneau', '28'));
  await G.chargerCodesPostauxEurope('LU', f);
  assert.equal(G.verifierCodePostalEurope('Luxembourg', 'LU', '2632'), true);
});
