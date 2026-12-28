'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');

const src = fs.readFileSync(require.resolve('../routes-ui.js'), 'utf8');
const bloc = (debut, fin) => src.slice(src.indexOf(debut), src.indexOf(fin));
const choisirEv = new Function('VOISIN', bloc('const motsModele', 'const modeleProche') +
  src.slice(src.indexOf('const modeleProche'), src.indexOf('\n  };', src.indexOf('const modeleProche')) + 5) +
  bloc('const choisirEv', 'const baseEv') + 'return choisirEv;')({});
const marques = require('../data/conso-electrique.json').marques;

test('EV4 sans marque et batterie 81,4 kWh : Kia EV4 longue autonomie', () => {
  const r = choisirEv(marques, { marque: '', mod: 'EV4', nom: 'EV4 100 ELECTRIQUE EARTH 81 4KWH' });
  assert.strictEqual(r.proche, 'EV4 HATCHBACK LONG RANGE');
  assert.strictEqual(r.kwh, marques.KIA['EV4 HATCHBACK LONG RANGE']);
});

test('sans batterie indiquée, aucune version n’est devinée', () => {
  assert.strictEqual(choisirEv(marques, { marque: '', mod: 'EV4', nom: 'EV4' }), null);
});
