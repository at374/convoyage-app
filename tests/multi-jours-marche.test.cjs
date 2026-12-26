'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const fn = src.slice(src.indexOf('  function marcheHtml(j) {'), src.indexOf('  function verifTrajetHtml(t) {'));
const marcheHtml = new Function('lireLocal', 'esc', fn + '\nreturn marcheHtml;')((k, d) => d, String);

test('chaque marche longue du trajet est annoncée avec la trottinette', () => {
  const h = marcheHtml({ legs: [{ kind: 'walk', distanceMeters: 2700, durationSeconds: 2100, from: 'Domicile', to: 'Gare' },
    { kind: 'transit' }, { kind: 'walk', distanceMeters: 300 }, { kind: 'walk', distanceMeters: 9000, from: { name: 'Arrêt' }, to: 'Dépôt' }] });
  assert.match(h, /2,7 km à pied<\/b> \(≈ 35 min\) · Domicile → Gare/);
  assert.match(h, /≈ 11 min en trottinette/);
  assert.match(h, /9,0 km à pied.*au-delà de ta distance réglée, 8 km/);
  assert.doesNotMatch(h, /0,3 km/);
});

test('sans marche d’au moins 1 km, rien n’est ajouté', () => {
  assert.equal(marcheHtml({ walkMeters: 800, legs: [{ kind: 'walk', distanceMeters: 800 }] }), '');
});
