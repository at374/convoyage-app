'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

test('fiche mission : aucune rentabilite issue des couts kilometriques estimes', () => {
  const start = app.indexOf('function blocRenta(');
  const end = app.indexOf('\n  function detail(', start);
  assert.ok(start >= 0 && end > start, 'blocRenta et detail doivent exister');
  const body = app.slice(start, end);
  // Le net vient du calcul sur billets trouvés, plus des montants à la moyenne de rentabiliteComplete.
  assert.match(body, /rentaReelle\(m, r, depuis\)/);
  assert.doesNotMatch(body, /r\.net\b|r\.coutTransport|\.cout\b/);
});

test('fiche mission : le bloc rentabilite passe par une seule fonction', () => {
  assert.match(app, /function blocRenta\(/);
  const detail = app.slice(app.indexOf('\n  function detail('));
  assert.match(detail, /blocRenta\(/);
});
