const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const D = require('../server/driiveme-sync-deploy/driiveme-vendor/driiveme.js');
const reservee = n => `<div class="block-trajet x"><p>Trajet ${n}</p><span>Réservé</span></div>`;

test('deux pages de cartes réservées différentes ne sont pas une répétition', () => {
  const p1 = D.parseListe(reservee(1) + reservee(2)), p2 = D.parseListe(reservee(3) + reservee(4));
  assert.equal(p1.missions.length, 0);
  assert.equal(p1.signatures.length, 2);
  assert.ok(p2.signatures.some(s => !p1.signatures.includes(s)));
  assert.deepEqual(D.parseListe(reservee(1) + reservee(2)).signatures, p1.signatures);
});

test('la synchro n’arrête la pagination que si aucune carte n’est nouvelle', () => {
  const src = fs.readFileSync(path.join(__dirname, '../server/driiveme-sync-deploy/driiveme-sync.cjs'), 'utf8');
  assert.match(src, /nouveaux === 0 && cartesNouvelles === 0/);
});
