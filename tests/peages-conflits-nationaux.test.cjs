const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { test } = require('node:test');
const source = fs.readFileSync(path.join(__dirname, '..', 'routes-ui.js'), 'utf8');
const base = require('../peages-aprr.json');
const overlay = require('../peages-overlay.json');
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start) + start.length));
const context = vm.createContext({ fetch: async url => ({ json: async () => structuredClone(url.endsWith('peages-aprr.json') ? base : overlay) }) });
const code = vm.runInContext([
  section('  const dist =', '\n'),
  section('  const joli =', '\n'),
  section('  const enregistrerTarif', '  const chargerPeages'),
  section('  const gareProche', '  // V233'),
  section('  const garesTraversees', '  // V239'),
  section('  const UNK =', '\n'),
  section('  const CODE_WORKER', '  const calculPeage'),
  'CODE_WORKER()',
].join('\n'), context);
const worker = vm.createContext({ fetch: context.fetch, onmessage: null });
vm.runInContext(code, worker);

test('la grille nationale ne contient plus de montants contradictoires', async () => {
  const data = await vm.runInContext("charger('')", worker);
  const key = (a, b) => {
    const ids = [a, b].map(name => data.g.findIndex(row => row[0] === name)).sort((x, y) => x-y);
    return ids[0] * 1000 + ids[1];
  };
  assert.equal(data.conflits.size, 0);
  assert.ok(!data.conflits.has(key('BEUZEVILLE N°28', 'BOURNEVILLE N°26')));
  assert.deepEqual(Array.from(data.prix.get(key('BEUZEVILLE N°28', 'BOURNEVILLE N°26'))).slice(0, 2), [4.6, 6.8]);
  assert.deepEqual(Array.from(data.prix.get(key('TOUTAINVILLE N°27', 'BOURNEVILLE N°26'))).slice(0, 2), [4.1, 6.5]);
  // Journal officiel du 30 janvier 2026, A65, classes 1 et 2.
  for (const [name, c1, c2] of [["Bazas A65",2,3.5],["Captieux A65",5.7,10],["Roquefort A65",11.5,20],["Garlin A65",19.9,34.3],["Thèze A65",25,43.6]]) {
    assert.ok(!data.conflits.has(key('Langon', name)), name);
    assert.deepEqual(Array.from(data.prix.get(key('Langon', name))).slice(0, 2), [c1, c2], name);
  }
  // Guide tarifaire ESCOTA du 1er février 2026, pages 7 et 8, ligne La Ciotat.
  for (const [name, c1, c2] of [["La Saulce",20,28.6],["Sisteron Nord",19.1,27.4],["Sisteron Sud",16.6,23.8],["Aubignosc",16,21.9],["Peyruis",14.2,20.8],["La Brillanne",12.3,17.3],["Manosque",10.7,16.2],["St Paul Lez Durances",9.1,13.7],["Pertuis",6.5,10.1],["Carnoules",6.7,10.4]]) {
    assert.deepEqual(Array.from(data.prix.get(key('La Ciotat', name))).slice(0, 2), [c1, c2], name);
  }
  assert.ok(!data.conflits.has(key('ANNECY CENTRE', 'ST MARTIN BELLEVUE A41 N')));
});

test('un couple ambigu est refusé dans les deux sens', () => {
  const result = vm.runInContext(`(() => {
    const prix = new Map(), conflits = new Set();
    const sh = [[45, 5], [45.01, 5], [45.02, 5]];
    const data = { g: [['A', [sh[0]]], ['B', [sh[2]]]], prix, conflits };
    const tms = [{ begin_shape_index: 0, end_shape_index: 2 }];
    enregistrerTarif(prix, conflits, 0, 1, [2, 3, 2.2]);
    enregistrerTarif(prix, conflits, 1, 0, [2, 3, 2.3]);
    const normal = prixExact(data, sh, tms, 2.2).c1;
    enregistrerTarif(prix, conflits, 1, 0, [2.1, 3, 2.2]);
    return JSON.stringify([normal, prixExact(data, sh, tms, 2.2), prixExact(data, [...sh].reverse(), tms, 2.2)]);
  })()`, worker);
  assert.deepEqual(JSON.parse(result), [2, null, null]);
});
