'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '..', 'routes-ui.js'), 'utf8');

test('toutes les Tesla sont reconnues électriques même si le champ energy est absent ou inconnu', () => {
  assert.match(source, /ev: \/\\btesla\\b\/.test\(txt\) \|\|/);
});

test('un véhicule électrique ne reçoit jamais de calcul carburant', () => {
  const start = source.indexOf('const txtConso = (km, mn) =>');
  const end = source.indexOf('const majConso =', start);
  assert.ok(start >= 0 && end > start);
  const fn = source.slice(start, end);
  // 25/12/2026 : un électrique reçoit un coût en kWh, et sort de la fonction avant tout calcul de carburant.
  assert.ok(fn.indexOf('if (V.ev || (A && A.ev)) return txtElec(km, V, A);') > 0);
  assert.ok(fn.indexOf('return txtElec(km, V, A)') < fn.indexOf('⛽ ≈'));
});

test('les liens des bornes de recharge sont affichés aussi pour le trajet sans péage', () => {
  assert.match(source, /const tagsSans = .*etqConso\(sp\.distanceKm, sp\.durationMinutes\) \+ evLiens\(\)/);
  assert.match(source, /https:\/\/abetterrouteplanner\.com\//);
  assert.match(source, /https:\/\/fr\.chargemap\.com\//);
});
