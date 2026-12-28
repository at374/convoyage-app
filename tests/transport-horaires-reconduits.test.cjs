const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '..', 'transport-mission-hub.js'), 'utf8');

test('un trajet aux horaires reconduits porte la mention demandée', () => {
  const debut = src.indexOf('function alerteHorairesReconduits');
  const f = new Function(src.slice(debut, src.indexOf('function card(doc', debut)) + 'return alerteHorairesReconduits;')();
  assert.equal(f({ legs: [{ headsign: '' }, { headsign: 'Gare (horaires 2026)' }] }), '⚠ Attention : horaires de 2026 (2027 pas encore sorti)');
  assert.equal(f({ legs: [{ headsign: 'Gare' }] }), null);
});
