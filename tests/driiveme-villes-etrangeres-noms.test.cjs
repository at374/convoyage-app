const test = require('node:test');
const assert = require('node:assert');
const source = require('node:fs').readFileSync('server/driiveme-sync-deploy/driiveme-sync.cjs', 'utf8');

test('une ville étrangère est aussi cherchée sous son nom sur place', () => {
  for (const nom of ['Saarbrücken', 'Baden-Baden', 'Torino', 'Aosta', 'Ventimiglia']) assert.ok(source.includes("'" + nom + "'"), nom);
});

test('une ville que DriiveMe ne propose pas ne rend pas la lecture partielle', () => {
  assert.match(source, /if \(!v\) \{ depsOk\+\+; continue; \}/);
});

test('région et étranger ne pèsent sur le statut qu’après la décision du cycle national', () => {
  const cycle = source.indexOf("if (depsOk !== aLire.length || statut !== 'ok') cycleFailed = true;");
  assert.ok(cycle > 0 && source.indexOf("if (statutAutres !== 'ok' && statut === 'ok') statut = 'partiel';") > cycle);
  assert.doesNotMatch(source, /result[a-zA-Z]+\.statut !== 'ok' && statut === 'ok'/);
});
