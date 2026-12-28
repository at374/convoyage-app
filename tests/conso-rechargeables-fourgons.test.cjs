const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const racine = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(racine, 'routes-ui.js'), 'utf8');
const vca = require('../data/conso-vca.json');
const bloc = src.slice(src.indexOf('  const nomBase ='), src.indexOf('  const PRIX_URL ='));
const bloc2 = src.slice(src.indexOf('  const familleModele ='), src.indexOf('  const lireBase ='));
const M = new Function('const VOISIN = {}; const motsModele = ' + src.match(/const motsModele = (.*);\n/)[1] + ';\n' + bloc + bloc2 + 'return { choisirAncien };')();

test('hybride rechargeable : consommation batterie vide, jamais la valeur batterie pleine', () => {
  const o = M.choisirAncien(vca.lignes, { marque: 'PEUGEOT', nom: '3008', mod: '3008', nrj: 'HR', ch: 0 }, true);
  assert.ok(o.l >= 4, String(o.l));
  assert.equal(o.vide, true);
  assert.match(src, /rows = V\.nrj === 'HR' \? \[\]/);
});

test('fourgon sans chiffre : version voyageurs de la même marque, annoncée comme proche', () => {
  const o = M.choisirAncien(vca.lignes, { marque: 'TOYOTA', nom: 'PROACE LONG 2 0', mod: 'PROACE', nrj: '', ch: 0 }, true);
  assert.equal(o.proche, 'PROACE VERSO');
  assert.equal(M.choisirAncien(vca.lignes, { marque: 'TOYOTA', nom: 'PROACE CITY', mod: 'PROACE', nrj: '', ch: 0 }, true), null);
});

test('les minibus Volkswagen ne sont plus rangés sous « Volkswagen C.V. »', () => {
  assert.ok(!vca.lignes.some(l => /C\.V\./.test(l[0])));
  assert.ok(M.choisirAncien(vca.lignes, { marque: 'VOLKSWAGEN', nom: 'TRANSPORTER', mod: 'TRANSPORTER', nrj: '', ch: 0 }, true));
});
