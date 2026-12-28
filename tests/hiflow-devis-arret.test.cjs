const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const src = fs.readFileSync(require.resolve('../server/hiflow-sync-deploy/hiflow-sync.cjs'), 'utf8');
const bloc = src.slice(src.indexOf('function pageDevisAncienne'), src.indexOf('async function devisPlusAncienUtile'));
const { pageDevisAncienne, arretDevisPermis } = new Function(bloc + 'return { pageDevisAncienne, arretDevisPermis };')();
const maintenant = Date.parse('2026-12-28T00:00:00Z');

test('une page sans mouvement depuis 30 jours est ancienne, sauf devis en attente ou date absente', () => {
  const vieux = { statut: 'rejected', maj: '2026-10-01T00:00:00Z' };
  assert.equal(pageDevisAncienne([vieux, { ...vieux, statut: 'accepted' }], maintenant), true);
  assert.equal(pageDevisAncienne([vieux, { ...vieux, statut: 'pending' }], maintenant), false);
  assert.equal(pageDevisAncienne([vieux, { statut: 'rejected', maj: '2026-12-20T00:00:00Z' }], maintenant), false);
  assert.equal(pageDevisAncienne([vieux, { statut: 'rejected', maj: null }], maintenant), false);
  assert.equal(pageDevisAncienne([], maintenant), false);
});

test('arrêt seulement après deux pages anciennes et une fois la cible atteinte', () => {
  assert.equal(arretDevisPermis(1, 100, Infinity), false);
  assert.equal(arretDevisPermis(2, 100, Infinity), true);
  assert.equal(arretDevisPermis(2, 5000, 4000), false);
  assert.equal(arretDevisPermis(2, 3999, 4000), true);
  assert.equal(arretDevisPermis(5, 1, null), false);
});
