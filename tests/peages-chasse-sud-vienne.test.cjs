'use strict';
// 29/12/2026 : Lyon → Marseille restait estimé (« Chasse sud → Lançon » absent). Chasse sud est l'entrée gratuite
// qui précède la barrière de Vienne : la grille donne le même prix que depuis Vienne.
const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), path = require('node:path');
const lire = f => JSON.parse(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'));
const d = lire('peages-aprr.json'), o = lire('peages-overlay.json');
const noms = d.g.map(x => x[0]);
for (const n of o.gares) if (!noms.includes(n.nom)) noms.push(n.nom);
const P = new Map();
for (const l of d.p.split(';')) { const [a, b, c1, c2] = l.split(','); P.set(noms[parseInt(a, 36)] + '|' + noms[parseInt(b, 36)], [c1 / 10, c2 / 10]); }
for (const q of o.paires) P.set(q[0] + '|' + q[1], [q[2], q[3]]);
const prix = (a, b) => P.get(a + '|' + b) || P.get(b + '|' + a);

test('Chasse sud → Lançon : 28,10 € / 45,70 €', () => assert.deepStrictEqual(prix('Chasse sud', 'Lancon'), [28.1, 45.7]));
test('Chasse sud et Vienne donnent toujours le même prix', () => {
  for (const q of o.paires) {
    const autre = q[0] === 'Chasse sud' ? q[1] : q[1] === 'Chasse sud' ? q[0] : null;
    if (autre && prix('Vienne', autre)) assert.deepStrictEqual([q[2], q[3]], prix('Vienne', autre), autre);
  }
});
