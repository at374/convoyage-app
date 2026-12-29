'use strict';
// 29/12/2026 : Paris → Bordeaux restait estimé. Le point « sans tarif » de Saint-Arnoult, retiré en V292 (son péage est
// compris dans les paires depuis La Folie-Bessin), était revenu par erreur le 04/12 et décalait aussi Montesson.
const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '..', 'routes-ui.js'), 'utf8');
const UNK = JSON.parse(src.match(/const UNK = (\[\[.*?\]\]);/)[1]);
test('Saint-Arnoult n\'est pas un point sans tarif', () => assert.ok(!UNK.some(p => Math.abs(p[0] - 48.5532) < 0.005 && Math.abs(p[1] - 1.9306) < 0.005)));
test('UNK[7] et UNK[8] désignent bien Montesson (A14)', () => { for (const i of [7, 8]) assert.ok(Math.abs(UNK[i][0] - 48.913) < 0.002 && Math.abs(UNK[i][1] - 2.16) < 0.01, String(UNK[i])); });
