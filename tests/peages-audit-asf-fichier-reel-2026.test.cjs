'use strict';
// Verification exhaustive du VRAI fichier officiel Tarifs_ASF.txt (fourni par
// Laurent le 8 nov. 2026, telecharge depuis
// https://public-content.vinci-autoroutes.com/PDF/Tarifs-peage-asf/Tarifs_ASF.txt,
// 2055 relations, meme format que Tarifs_ESCOTA.txt, tarifs au 1er juin 2026).
// Remplace l'audit historique peages-audit-asf-2056-cloture.test.cjs (qui
// utilisait une source locale anterieure, legerement differente) par une
// verification sur la source VINCI telechargee directement.
//
// Methode : correspondance de nom (normalisation casse/accents/ponctuation)
// contre aprr.g + overlay.gares + overlay.paires, puis preuve de prix exacte
// (classe 1 ET classe 2) pour chaque relation resolue -- jamais une simple
// correspondance de nom.
//
// Les libellés génériques de la grille ne modifient pas les gares GPS.
// Périgueux : le même tarif Thénon Est est enregistré pour les trois sorties.
// Le contrôle compare toutes les valeurs des candidats afin de signaler un conflit.

// Run: node --test tests/peages-audit-asf-fichier-reel-2026.test.cjs
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const aprr = require('../peages-aprr.json');
const overlay = require('../peages-overlay.json');

const ASF_PATH = process.env.ASF_TARIFS_PATH || path.join(__dirname, '..', 'data', 'sources-officielles', 'Tarifs_ASF.txt');

function norm(s) { return s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\([^)]*\)/g, '').replace(/[^A-Za-z0-9]/g, '').toUpperCase(); }

function buildIndex() {
  const m = new Map();
  const add = (n, orig) => { const k = norm(n); if (!m.has(k)) m.set(k, new Set()); m.get(k).add(orig); };
  aprr.g.forEach(g => add(g[0], g[0]));
  overlay.gares.forEach(g => add(g.nom, g.nom));
  overlay.paires.forEach(p => { add(p[0], p[0]); add(p[1], p[1]); });
  for (const [alias, station] of [['BIARRITZ ECHANGEUR', 'Biarritz (echangeur)'], ['ST GERMAIN LES VERGN', 'ST GERMAIN LES VERGNE'], ['GIGNAC', 'Martel'], ['ST JEAN DE LUZ NORD', 'Saint-Jean-de-Luz Nord'], ['PERIGUEUX', 'Périgueux est'], ['PERIGUEUX', 'Périgueux sud'], ['PERIGUEUX', 'Périgueux ouest']]) {
    for (const name of m.get(norm(station)) || []) add(alias, name);
  }
  return m;
}

function indexPrices() {
  const key = (a, b) => JSON.stringify([a, b].sort());
  const prices = new Map();
  const add = (a, b, c1, c2) => {
    const id = key(a, b);
    if (!prices.has(id)) prices.set(id, []);
    prices.get(id).push([c1, c2]);
  };
  for (const row of aprr.p.split(';').filter(Boolean)) {
    const [a, b, c1, c2] = row.split(',');
    add(aprr.g[parseInt(a, 36)][0], aprr.g[parseInt(b, 36)][0], Number(c1) / 10, Number(c2) / 10);
  }
  for (const [a, b, c1, c2] of overlay.paires) add(a, b, c1, c2);
  return (a, b) => prices.get(key(a, b)) || [];
}

function auditer() {
  const lines = fs.readFileSync(ASF_PATH, 'utf8').split('\n').slice(1).filter(Boolean);
  const idx = buildIndex();
  const prices = indexPrices();
  let matched = 0, mismatched = 0, unresolved = 0, structural = 0;
  const unresolvedNames = new Set();
  for (const l of lines) {
    const f = l.split(';');
    if (f.length < 6) continue;
    const origin = f[1], dest = f[3];
    if (/^ORIGINE|^A\d+:/.test(origin) || /^A\d+:/.test(dest)) { structural++; continue; }
    const c1raw = f[4], c2raw = f[5];
    if (c1raw === '#N/A' || c2raw === '#N/A') { structural++; continue; }
    const c1 = parseFloat(c1raw.replace(',', '.')), c2 = parseFloat(c2raw.replace(',', '.'));
    if (origin === dest) { structural++; continue; }
    const oSet = idx.get(norm(origin)), dSet = idx.get(norm(dest));
    if (!oSet || !dSet) { unresolved++; unresolvedNames.add(!oSet ? origin : dest); continue; }
    const candidats = [];
    for (const o of oSet) for (const d of dSet) { candidats.push(...prices(o, d)); }
    if (candidats.length === 0) { unresolved++; unresolvedNames.add(origin === dest ? origin + ' <-> ' + dest : origin + ' | ' + dest); continue; }
    const sigs = new Set(candidats.map(v => v.join('/')));
    if (sigs.size !== 1) { mismatched++; continue; }
    const [bc1, bc2] = candidats[0];
    if (Math.abs(bc1 - c1) > 0.05 || Math.abs(bc2 - c2) > 0.05) { mismatched++; continue; }
    matched++;
  }
  return { total: lines.length, matched, mismatched, unresolved, structural, unresolvedNames };
}

test('fichier officiel reel Tarifs_ASF.txt (2055 relations) : 0 divergence de prix', { skip: !fs.existsSync(ASF_PATH) && 'Tarifs_ASF.txt absent : audit non execute' }, () => {
  const r = auditer();
  console.log(`# ASF reel lignes=${r.total} confirmees=${r.matched} divergentes=${r.mismatched} non_rapprochees=${r.unresolved} structurelles=${r.structural}`);
  assert.equal(r.mismatched, 0, 'aucune divergence de prix ne doit exister sur une relation resolue');
  assert.equal(r.total, 2055);
  assert.equal(r.unresolved, 0, [...r.unresolvedNames].join(', '));
  assert.equal(r.structural, 4);
  assert.equal(r.matched, 2051);
});

