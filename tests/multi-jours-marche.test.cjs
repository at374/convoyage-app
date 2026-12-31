'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const fn = src.slice(src.indexOf('  const trotCochee = '), src.indexOf('  function verifTrajetHtml(t) {'));
const [marcheHtml, accesPossible] = avec(true);
function avec(trottinette) { return new Function('lireLocal', 'esc', 'etat', fn + '\nreturn [marcheHtml, accesPossible];')((k, d) => d, String, { reglages: { trottinette } }); }

test('chaque marche longue du trajet est annoncée avec la trottinette', () => {
  const h = marcheHtml({ legs: [{ kind: 'walk', distanceMeters: 2700, durationSeconds: 2100, from: 'Domicile', to: 'Gare' },
    { kind: 'transit' }, { kind: 'walk', distanceMeters: 300 }, { kind: 'walk', distanceMeters: 11000, from: { name: 'Arrêt' }, to: 'Dépôt' }] });
  assert.match(h, /2,7 km à pied<\/b> \(≈ 35 min\) · Domicile → Gare/);
  assert.match(h, /≈ 11 min en trottinette/);
  assert.match(h, /11,0 km à pied.*au-delà de ta distance réglée, 10 km/);
  assert.doesNotMatch(h, /0,3 km/);
});

test('sans marche d’au moins 1 km, rien n’est ajouté', () => {
  assert.equal(marcheHtml({ walkMeters: 800, legs: [{ kind: 'walk', distanceMeters: 800 }] }), '');
});

test('plus de 10 km jusqu’à la gare : trajet écarté', () => {
  assert.equal(accesPossible({ legs: [{ kind: 'walk', distanceMeters: 13600 }] }), false);
  assert.equal(accesPossible({ legs: [{ kind: 'walk', distanceMeters: 9800 }, { kind: 'transit' }] }), true);
});

test('trottinette non cochée : ni proposée, ni utilisée au-delà de 3,5 km', () => {
  const [html, possible] = avec(false);
  assert.doesNotMatch(html({ legs: [{ kind: 'walk', distanceMeters: 2700, durationSeconds: 2100 }] }), /trottinette/);
  assert.equal(possible({ legs: [{ kind: 'walk', distanceMeters: 3600 }] }), false);
});

test('trottinette non cochée : la marche totale au-delà de 3,5 km est signalée', () => {
  const [html] = avec(false);
  assert.match(html({ legs: [{ kind: 'walk', distanceMeters: 3200 }, { kind: 'transit' }, { kind: 'walk', distanceMeters: 3000 }] }), /Marche totale 6,2 km, au-delà de 3,5 km/);
});
