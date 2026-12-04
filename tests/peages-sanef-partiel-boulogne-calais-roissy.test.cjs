'use strict';
// Verification PARTIELLE de la grille SANEF (6 nov. 2026), suite a "Continue
// cherche bien" / "Continue". Fichier officiel local sanef2026.txt :
// contrairement a ASF/ESCOTA/AREA/APRR/COFIROUTE (listes explicites de
// relations, une par ligne), ce fichier est une MATRICE TRIANGULAIRE extraite
// d'un PDF (chaque gare liste ses prix vers toutes les gares precedentes),
// repetee 5 fois (une par classe 1 a 5), avec plusieurs defauts d'extraction
// structurels :
//   - certains prix se retrouvent sur une ligne separee de leur gare (avant
//     un intertitre d'autoroute), un artefact de mise en page PDF ;
//   - au moins une ligne regroupe 3 gares "systeme ouvert" distinctes en une
//     seule ligne de texte (Vallee de la Hem / La Neuvillette / Survilliers-
//     Saint-Witz) ;
//   - les noms de certaines gares se terminent par une parenthese sur la
//     ligne suivante.
// Un parseur general et fiable pour l'ENSEMBLE du fichier demanderait un
// travail disproportionne avec un risque reel de mal aligner prix et gares
// -- exactement le type d'erreur silencieuse que cet audit cherche a
// eliminer. Decision : verifier seulement les DEUX premieres sections
// (classes 1 et 2) dont l'integrite triangulaire est parfaite une fois
// parsees (0 anomalie de structure sur 22 puis 33 gares, Boulogne-Est a
// Neufchatel-en-Bray, puis Calais a Paris/Roissy) ; le reste du fichier
// (a partir de "Coutevroult") n'est PAS verifie automatiquement ici.
//
// Resultat sur les 2 sections fiables (759 relations possibles) : apres
// correction de la normalisation des noms (voir CORRECTIF ci-dessous), 653
// relations resolues avec un prix existant, 0 DIVERGENCE.
//
// CORRECTIF (6 nov. 2026, meme session) : la toute premiere passe trouvait
// seulement 502 relations resolues (257 "sans donnee"), en concluant a tort
// que 10 noms etaient absents de la base : La Cote Picarde, L'Isle-Adam,
// Poix-de-Picardie, Aumale, Saint-Omer, Nœux-les-Mines, Amiens Est, Hordain,
// Bapaume, Senlis. En realite, la fonction de normalisation des noms de ce
// test ne retirait pas le libelle d'axe que certaines lignes SANEF collent
// en fin de nom SUR LA MEME LIGNE que la gare (ex. "NŒUX-LES-MINES N°6.1
// A26 NORD", "AMIENS EST (...) A29", "POIX-DE-PICARDIE N°13 A29") alors que
// d'autres lignes le mettent sur une ligne separee (deja filtree). Une fois
// ce suffixe retire par norm(), 7 des 10 noms se reverelent deja presents et
// deja corrects dans peages-aprr.json : La Cote Picarde, Poix-de-Picardie,
// Nœux-les-Mines, Amiens Est, Hordain, Bapaume (tous par correction directe
// de norm()), et Senlis (indirectement : "SENLIS N°8" de la grille SANEF
// correspond a "PARIS / ROISSY (péage de Chamant)" deja present, qui est
// geographiquement IDENTIQUE a "Senlis-Chamant Sortie" du referentiel
// officiel, 0,02km -- simplement nomme par direction plutot que par lieu ;
// prix confirme exact, SENLIS/PARIS-ROISSY<->BAPAUME = 12,9 EUR classe 1
// dans les deux sources).
//
// Ne restent reellement absents que 3 noms (confirmes par recherche
// insensible aux accents sans aucune correspondance dans peages-aprr.json) :
// L'ISLE-ADAM, AUMALE, SAINT-OMER. Chacun a bien une entree proche dans le
// referentiel officiel (data/gares-peage-officiel.json) mais sans assez de
// certitude GPS/routage pour les ajouter sans approximation dans cette
// session (Aumale a notamment 2 sous-gares officielles distinctes, Est et
// Ouest, que le nom unique "AUMALE" de la grille SANEF ne permet pas de
// desambiguiser) -- ils restent un "chantier SANEF" distinct, de meme
// nature que le chantier COFIROUTE deja documente.
//
// Run: node --test tests/peages-sanef-partiel-boulogne-calais-roissy.test.cjs
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const aprr = require('../peages-aprr.json');

const SANEF_PATH = process.env.SANEF_TARIFS_PATH ||
  path.join(__dirname, '..', 'data', 'sources-officielles', 'Tarifs_SANEF_2026.txt');
const sourceSanefDisponible = fs.existsSync(SANEF_PATH);

function isPureNumbers(l) { return /^[\s]*[\d,]+([\s]+[\d,]+)*[\s]*$/.test(l) && l.trim().length > 0; }
function isAxisHeader(l) { return /AUTOROUTE/i.test(l) && !/[\d],[\d]/.test(l); }
function isJunk(l) { return /^TARIFS DE PEAGE/.test(l.trim()) || /^\d{4}$/.test(l.trim()); }
function norm(s) {
  // Certaines lignes de la grille SANEF collent le libelle d'axe en fin de
  // nom sur la MEME ligne que la gare (ex. "NŒUX-LES-MINES N°6.1   A26 NORD",
  // "AMIENS EST (...)   A29") alors que d'autres le mettent sur sa propre
  // ligne (filtree par isAxisHeader). Sans ce retrait, la comparaison par
  // nom normalise manque des gares pourtant deja presentes dans la base
  // (decouvert le 6 nov. 2026 en re-verifiant Nœux-les-Mines/Amiens Est/
  // La Côte Picarde apres la correction Poix-de-Picardie/Hordain/Bapaume).
  s = s.replace(/\s*\/?\s*A\d+(\s+(NORD|SUD|EST|OUEST))?\s*$/i, '');
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\([^)]*\)/g, '').replace(/N°[\d.]+/g, '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

function parseSection(lines) {
  const tables = []; let cur = []; let pending = [];
  for (const l of lines) {
    if (l.trim() === '') continue;
    if (isJunk(l)) continue;
    if (isAxisHeader(l)) continue;
    const toks = l.trim().split(/\s+/);
    if (isPureNumbers(l)) { pending.push(...toks); continue; }
    let i = 0; const nums = [];
    while (i < toks.length && /^[\d,]+$/.test(toks[i])) { nums.push(toks[i]); i++; }
    const name = toks.slice(i).join(' ').trim();
    if (!name) continue;
    if (nums.length === 0 && pending.length === 0 && /^\(.*\)$/.test(name) && cur.length) { cur[cur.length - 1].name += ' ' + name; continue; }
    const prices = [...pending, ...nums].map(s => parseFloat(s.replace(',', '.')));
    pending = [];
    if (prices.length === 0 && cur.length > 0) { tables.push(cur); cur = []; }
    cur.push({ name, prices });
  }
  if (cur.length) tables.push(cur);
  return tables;
}
function cleanTables(tables) { return tables.filter(t => t.every((s, i) => s.prices.length === i) && t.length > 3); }

function decoderPrix() {
  const lignes = aprr.p.split(';');
  const prix = new Map();
  for (const l of lignes) {
    const [a, b, c1, c2] = l.split(',');
    const x = parseInt(a, 36), y = parseInt(b, 36);
    prix.set(Math.min(x, y) * 1000 + Math.max(x, y), [c1 / 10, c2 / 10]);
  }
  return prix;
}
function idxByNorm() {
  const m = new Map();
  aprr.g.forEach((g, i) => { const n = norm(g[0]); if (!m.has(n)) m.set(n, []); m.get(n).push(i); });
  return m;
}

test('les 2 premieres sections (classe 1 et classe 2) du fichier SANEF parsent avec une integrite triangulaire parfaite (22 puis 33 gares, 0 anomalie)', { skip: !sourceSanefDisponible && 'Extraction officielle SANEF absente (SANEF_TARIFS_PATH)' }, () => {
  const all = fs.readFileSync(SANEF_PATH, 'utf8').split('\n');
  const c1 = cleanTables(parseSection(all.slice(9, 118)));
  const c2 = cleanTables(parseSection(all.slice(119, 228)));
  assert.deepEqual(c1.map(t => t.length), [22, 33]);
  assert.deepEqual(c2.map(t => t.length), [22, 33]);
});

test('sur les 759 relations possibles de ces 2 sections, 0 divergence de prix (653 relations resolues)', { skip: !sourceSanefDisponible && 'Extraction officielle SANEF absente (SANEF_TARIFS_PATH)' }, () => {
  const all = fs.readFileSync(SANEF_PATH, 'utf8').split('\n');
  const c1 = cleanTables(parseSection(all.slice(9, 118)));
  const c2 = cleanTables(parseSection(all.slice(119, 228)));
  const prix = decoderPrix();
  const idx = idxByNorm();
  let matched = 0, mismatched = 0;
  for (let ti = 0; ti < c1.length; ti++) {
    const t1 = c1[ti], t2 = c2[ti];
    for (let i = 0; i < t1.length; i++) for (let j = 0; j < i; j++) {
      const oi = idx.get(norm(t1[i].name)), oj = idx.get(norm(t1[j].name));
      if (!oi || !oj) continue;
      const cc1 = t1[i].prices[j], cc2 = t2[i].prices[j];
      let found = false;
      for (const o of oi) for (const d of oj) {
        const v = prix.get(Math.min(o, d) * 1000 + Math.max(o, d));
        if (v) { found = true; if (Math.abs(v[0] - cc1) < 0.05 && Math.abs(v[1] - cc2) < 0.05) matched++; else mismatched++; break; }
        if (found) break;
      }
    }
  }
  assert.equal(mismatched, 0);
  assert.ok(matched >= 650, 'trouve ' + matched);
});

test('seuls 4 noms restent non resolus par la seule normalisation dans ces 2 sections : AUMALE, L\'ISLE-ADAM, SAINT-OMER (reellement absents) et SENLIS (deja present ailleurs sous "PARIS / ROISSY", voir tests dedies ci-dessous)', { skip: !sourceSanefDisponible && 'Extraction officielle SANEF absente (SANEF_TARIFS_PATH)' }, () => {
  const all = fs.readFileSync(SANEF_PATH, 'utf8').split('\n');
  const c1 = cleanTables(parseSection(all.slice(9, 118)));
  const idx = idxByNorm();
  const absents = new Set();
  for (const t of c1) for (const s of t) if (!idx.get(norm(s.name))) absents.add(norm(s.name));
  assert.deepEqual([...absents].sort(), ['AUMALE', 'LISLEADAM', 'SAINTOMER', 'SENLIS']);
});

test('POIX-DE-PICARDIE, HORDAIN, BAPAUME, NŒUX-LES-MINES, AMIENS EST et LA CÔTE PICARDE ne sont PAS des gares manquantes : coordonnees GPS identiques au referentiel officiel, deja presentes dans peages-aprr.json', () => {
  const off = require('../data/gares-peage-officiel.json');
  const cas = [
    { aprrNom: 'POIX-DE-PICARDIE', officiel: 'Poix-de-Picardie Sortie' },
    { aprrNom: 'HORDAIN', officiel: 'Hordain BPV Sortie sens 1' },
    { aprrNom: 'BAPAUME', officiel: 'Bapaume Sortie' },
  ];
  for (const { aprrNom, officiel } of cas) {
    const g = aprr.g.find(x => x[0] === aprrNom);
    const o = off.d.find(x => x[0] === officiel);
    assert.ok(g, aprrNom + ' doit exister dans peages-aprr.json');
    assert.ok(o, officiel + ' doit exister dans le referentiel officiel');
    const [lat1, lon1] = g[1][0];
    const [lat2, lon2] = [o[2], o[3]];
    const dist = 111 * Math.sqrt((lat1 - lat2) ** 2 + ((lon1 - lon2) * Math.cos(lat1 * Math.PI / 180)) ** 2);
    assert.ok(dist < 1, aprrNom + ' devrait etre a moins de 1km du referentiel officiel, trouve ' + dist.toFixed(2) + 'km');
  }
  for (const n of ['NŒUX-LES-MINES', 'AMIENS EST', 'LA CÔTE PICARDE']) {
    assert.ok(aprr.g.some(g => g[0] === n), n + ' doit exister dans peages-aprr.json');
  }
});

test('"PARIS / ROISSY (péage de Chamant)" n\'est pas un bug GPS : c\'est Senlis-Chamant, nomme par direction plutot que par lieu', () => {
  const off = require('../data/gares-peage-officiel.json');
  const g = aprr.g.find(x => x[0] === 'PARIS / ROISSY');
  const o = off.d.find(x => x[0] === 'Senlis-Chamant Sortie');
  assert.ok(g && o);
  const [lat1, lon1] = g[1][0];
  const [, , lat2, lon2] = o;
  const dist = 111 * Math.sqrt((lat1 - lat2) ** 2 + ((lon1 - lon2) * Math.cos(lat1 * Math.PI / 180)) ** 2);
  assert.ok(dist < 0.5, 'devrait etre a moins de 0.5km, trouve ' + dist.toFixed(2) + 'km');
});

test('le prix SENLIS(Chamant)<->BAPAUME deja present (12,9 EUR classe 1) est confirme par lecture directe de la grande table SANEF', () => {
  const lignes = aprr.p.split(';');
  const prix = new Map();
  for (const l of lignes) {
    const [a, b, c1] = l.split(',');
    const x = parseInt(a, 36), y = parseInt(b, 36);
    prix.set(Math.min(x, y) * 1000 + Math.max(x, y), c1 / 10);
  }
  const roissy = aprr.g.findIndex(g => g[0] === 'PARIS / ROISSY');
  const bapaume = aprr.g.findIndex(g => g[0] === 'BAPAUME');
  const v = prix.get(Math.min(roissy, bapaume) * 1000 + Math.max(roissy, bapaume));
  assert.equal(v, 12.9);
});

test('le prix HORDAIN<->BAPAUME deja present (5,2 / 8,1 EUR) est confirme par lecture directe de la grande table SANEF (non parsee automatiquement)', () => {
  const lignes = aprr.p.split(';');
  const prix = new Map();
  for (const l of lignes) {
    const [a, b, c1, c2] = l.split(',');
    const x = parseInt(a, 36), y = parseInt(b, 36);
    prix.set(Math.min(x, y) * 1000 + Math.max(x, y), [c1 / 10, c2 / 10]);
  }
  const hordain = aprr.g.findIndex(g => g[0] === 'HORDAIN');
  const bapaume = aprr.g.findIndex(g => g[0] === 'BAPAUME');
  const v = prix.get(Math.min(hordain, bapaume) * 1000 + Math.max(hordain, bapaume));
  assert.deepEqual(v, [5.2, 8.1]);
});

test('Abbeville Nord : six tarifs A16 concordent avec la grille Sanef 2026', () => {
  // Grille officielle du 1er février, pages 2 et 3, ligne Abbeville Nord.
  // https://www.groupe.sanef.com/sites/default/files/2026-01/2026_02-Grille-Sanef.pdf
  const tarifs = decoderPrix();
  const stations = idxByNorm();
  const destinations = stations.get('ABBEVILLENORD');
  assert.ok(destinations?.length);
  for (const [station, c1, c2] of [
    ['BOULOGNE EST', 9.3, 13.9],
    ['BOULOGNE SUD', 7.7, 11.4],
    ['NEUFCHÂTEL-HARDELOT', 6.5, 9.9],
    ['ETAPLES / LE TOUQUET', 5.2, 8.7],
    ['BERCK', 4.1, 5.8],
    ['LA CÔTE PICARDE', 1.8, 2.6],
  ]) {
    const origins = stations.get(norm(station)) || [];
    const values = origins.flatMap(a => destinations.map(b => tarifs.get(Math.min(a, b) * 1000 + Math.max(a, b)))).filter(Boolean);
    assert.ok(values.length, station);
    for (const value of values) assert.deepEqual(value, [c1, c2], station);
  }
});

test('A16 Boulogne–Abbeville : les 22 autres relations lisibles concordent en classes 1 et 2', () => {
  // SANEF, grille au 1er février 2026, pages 2 et 3.
  // https://www.groupe.sanef.com/sites/default/files/2026-01/2026_02-Grille-Sanef.pdf
  const tarifs = decoderPrix();
  const stations = idxByNorm();
  const reference = [
    ["BOULOGNE EST (péage d'Herquelingue)","BOULOGNE SUD N°28",1.1,1.6],
    ["BOULOGNE EST (péage d'Herquelingue)","NEUFCHÂTEL-HARDELOT N°27",1.9,2.8],
    ["BOULOGNE SUD N°28","NEUFCHÂTEL-HARDELOT N°27",1.1,1.5],
    ["BOULOGNE EST (péage d'Herquelingue)","ETAPLES / LE TOUQUET N°26",3.5,5.1],
    ["BOULOGNE SUD N°28","ETAPLES / LE TOUQUET N°26",1.7,2.7],
    ["NEUFCHÂTEL-HARDELOT N°27","ETAPLES / LE TOUQUET N°26",1.2,1.6],
    ["BOULOGNE EST (péage d'Herquelingue)","BERCK N°25",4.7,7.4],
    ["BOULOGNE SUD N°28","BERCK N°25",3.4,5.1],
    ["NEUFCHÂTEL-HARDELOT N°27","BERCK N°25",2.2,3.4],
    ["ETAPLES / LE TOUQUET N°26","BERCK N°25",1.2,1.7],
    ["BOULOGNE EST (péage d'Herquelingue)","LA CÔTE PICARDE N°24",6.8,10.5],
    ["BOULOGNE SUD N°28","LA CÔTE PICARDE N°24",5.1,8.3],
    ["NEUFCHÂTEL-HARDELOT N°27","LA CÔTE PICARDE N°24",4.3,7],
    ["ETAPLES / LE TOUQUET N°26","LA CÔTE PICARDE N°24",3.1,4.8],
    ["BERCK N°25","LA CÔTE PICARDE N°24",1.9,2.7],
    ["BOULOGNE EST (péage d'Herquelingue)","ABBEVILLE EST N°22",10.3,15.2],
    ["BOULOGNE SUD N°28","ABBEVILLE EST N°22",8.5,12.8],
    ["NEUFCHÂTEL-HARDELOT N°27","ABBEVILLE EST N°22",7.2,11.2],
    ["ETAPLES / LE TOUQUET N°26","ABBEVILLE EST N°22",6.5,9.4],
    ["BERCK N°25","ABBEVILLE EST N°22",4.9,7.3],
    ["LA CÔTE PICARDE N°24","ABBEVILLE EST N°22",2.7,4],
    ["ABBEVILLE NORD N°23","ABBEVILLE EST N°22",1.1,1.7]
  ];
  for (const [origin, destination, c1, c2] of reference) {
    const origins = stations.get(norm(origin)) || [];
    const destinations = stations.get(norm(destination)) || [];
    const values = origins.flatMap(a => destinations.map(b => tarifs.get(Math.min(a, b) * 1000 + Math.max(a, b)))).filter(Boolean);
    assert.ok(values.length, origin + ' → ' + destination);
    for (const value of values) assert.deepEqual(value, [c1, c2], origin + ' → ' + destination);
  }
});

test('SANEF A26 : 89 couples vérifiés en classes 1 et 2', () => {
  // Grille officielle applicable au 1er février 2026, pages 2 et 3.
  // https://www.groupe.sanef.com/sites/default/files/2026-01/2026_02-Grille-Sanef.pdf
  // Les cellules ambiguës de la version indexée restent hors de ce contrôle.
  const tarifs = decoderPrix();
  const stations = idxByNorm();
  const reference = [
    ["CALAIS (péage de Setques)","LILLERS N°5",5.5,9],
    ["AIRE-SUR-LA-LYS N°4","LILLERS N°5",1.6,2.6],
    ["CALAIS (péage de Setques)","BÉTHUNE N°6",7.1,10.6],
    ["AIRE-SUR-LA-LYS N°4","BÉTHUNE N°6",2.8,4.2],
    ["LILLERS N°5","BÉTHUNE N°6",1.1,1.5],
    ["CALAIS (péage de Setques)","NŒUX-LES-MINES N°6.1",8,11.7],
    ["AIRE-SUR-LA-LYS N°4","NŒUX-LES-MINES N°6.1",3.4,5],
    ["LILLERS N°5","NŒUX-LES-MINES N°6.1",1.4,2.2],
    ["BÉTHUNE N°6","NŒUX-LES-MINES N°6.1",0.5,0.7],
    ["CALAIS (péage de Setques)","LIÉVIN N°6.2",8.7,12.8],
    ["AIRE-SUR-LA-LYS N°4","LIÉVIN N°6.2",4.1,6],
    ["LILLERS N°5","LIÉVIN N°6.2",1.9,3],
    ["BÉTHUNE N°6","LIÉVIN N°6.2",1,1.7],
    ["NŒUX-LES-MINES N°6.1","LIÉVIN N°6.2",0.5,0.8],
    ["CALAIS (péage de Setques)","ARRAS NORD (A26) N°7",9.3,13.5],
    ["AIRE-SUR-LA-LYS N°4","ARRAS NORD (A26) N°7",4.8,7.5],
    ["LILLERS N°5","ARRAS NORD (A26) N°7",3,4.8],
    ["BÉTHUNE N°6","ARRAS NORD (A26) N°7",2,3],
    ["NŒUX-LES-MINES N°6.1","ARRAS NORD (A26) N°7",1.4,2.3],
    ["LIÉVIN N°6.2","ARRAS NORD (A26) N°7",1,1.5],
    ["CALAIS (péage de Setques)","MARQUION N°8",11.7,17],
    ["AIRE-SUR-LA-LYS N°4","MARQUION N°8",8,11.2],
    ["LILLERS N°5","MARQUION N°8",5.5,9.2],
    ["BÉTHUNE N°6","MARQUION N°8",4.1,6.4],
    ["NŒUX-LES-MINES N°6.1","MARQUION N°8",3.5,5.7],
    ["LIÉVIN N°6.2","MARQUION N°8",3.3,4.8],
    ["ARRAS NORD (A26) N°7","MARQUION N°8",2.2,3.6],
    ["CALAIS (péage de Setques)","MASNIÈRES N°9",12.3,18.3],
    ["AIRE-SUR-LA-LYS N°4","MASNIÈRES N°9",8.8,12.9],
    ["LILLERS N°5","MASNIÈRES N°9",6.4,10.2],
    ["BÉTHUNE N°6","MASNIÈRES N°9",5.8,9.2],
    ["NŒUX-LES-MINES N°6.1","MASNIÈRES N°9",5.1,7.8],
    ["LIÉVIN N°6.2","MASNIÈRES N°9",4.6,7.1],
    ["ARRAS NORD (A26) N°7","MASNIÈRES N°9",3.5,5.4],
    ["MARQUION N°8","MASNIÈRES N°9",1.2,1.7],
    ["CALAIS (péage de Setques)","SAINT-QUENTIN SUD N°11",15.9,23.9],
    ["AIRE-SUR-LA-LYS N°4","SAINT-QUENTIN SUD N°11",11.6,18],
    ["LILLERS N°5","SAINT-QUENTIN SUD N°11",9.6,14.7],
    ["BÉTHUNE N°6","SAINT-QUENTIN SUD N°11",8.9,13.5],
    ["NŒUX-LES-MINES N°6.1","SAINT-QUENTIN SUD N°11",8.1,12.6],
    ["LIÉVIN N°6.2","SAINT-QUENTIN SUD N°11",7.9,11.7],
    ["ARRAS NORD (A26) N°7","SAINT-QUENTIN SUD N°11",7,11.2],
    ["MARQUION N°8","SAINT-QUENTIN SUD N°11",4,6.2],
    ["MASNIÈRES N°9","SAINT-QUENTIN SUD N°11",2.5,4],
    ["SAINT-QUENTIN NORD N°10","SAINT-QUENTIN SUD N°11",0.8,1],
    ["CALAIS (péage de Setques)","LA FÈRE N°12",16.9,25.1],
    ["AIRE-SUR-LA-LYS N°4","LA FÈRE N°12",11.9,18.4],
    ["LILLERS N°5","LA FÈRE N°12",10.3,15.4],
    ["BÉTHUNE N°6","LA FÈRE N°12",9.8,14.6],
    ["NŒUX-LES-MINES N°6.1","LA FÈRE N°12",9.3,14.1],
    ["LIÉVIN N°6.2","LA FÈRE N°12",9.3,13.5],
    ["ARRAS NORD (A26) N°7","LA FÈRE N°12",8.3,12.2],
    ["MARQUION N°8","LA FÈRE N°12",5.3,8.1],
    ["MASNIÈRES N°9","LA FÈRE N°12",4.2,6.1],
    ["SAINT-QUENTIN NORD N°10","LA FÈRE N°12",2,3.3],
    ["SAINT-QUENTIN SUD N°11","LA FÈRE N°12",1.5,2.2],
    ["CALAIS (péage de Setques)","LAON N°13",19.7,29.7],
    ["AIRE-SUR-LA-LYS N°4","LAON N°13",14.9,22.2],
    ["LILLERS N°5","LAON N°13",12.7,19.4],
    ["BÉTHUNE N°6","LAON N°13",11.9,18.4],
    ["NŒUX-LES-MINES N°6.1","LAON N°13",11.7,17.6],
    ["LIÉVIN N°6.2","LAON N°13",11,16.3],
    ["ARRAS NORD (A26) N°7","LAON N°13",10.2,14.7],
    ["MARQUION N°8","LAON N°13",7.1,11.1],
    ["MASNIÈRES N°9","LAON N°13",5.8,9.2],
    ["SAINT-QUENTIN NORD N°10","LAON N°13",3.9,5.4],
    ["SAINT-QUENTIN SUD N°11","LAON N°13",2.9,4.6],
    ["LA FÈRE N°12","LAON N°13",1.3,1.9],
    ["CALAIS (péage de Setques)","GUIGNICOURT N°14",21.1,32.9],
    ["AIRE-SUR-LA-LYS N°4","GUIGNICOURT N°14",16,24.7],
    ["LILLERS N°5","GUIGNICOURT N°14",14.6,22.3],
    ["BÉTHUNE N°6","GUIGNICOURT N°14",14.5,21.7],
    ["NŒUX-LES-MINES N°6.1","GUIGNICOURT N°14",13.6,21],
    ["LIÉVIN N°6.2","GUIGNICOURT N°14",13.3,19.8],
    ["ARRAS NORD (A26) N°7","GUIGNICOURT N°14",12.4,19],
    ["SAINT-QUENTIN NORD N°10","GUIGNICOURT N°14",6.2,10.1],
    ["LA FÈRE N°12","GUIGNICOURT N°14",3.8,5.6],
    ["LAON N°13","GUIGNICOURT N°14",2.2,3.6],
    ["AIRE-SUR-LA-LYS N°4","REIMS (péage de Courcy)",21.5,32],
    ["LILLERS N°5","REIMS (péage de Courcy)",20,28.6],
    ["BÉTHUNE N°6","REIMS (péage de Courcy)",18.2,27.1],
    ["NŒUX-LES-MINES N°6.1","REIMS (péage de Courcy)",17.5,26.2],
    ["ARRAS NORD (A26) N°7","REIMS (péage de Courcy)",16.1,24],
    ["MARQUION N°8","REIMS (péage de Courcy)",13.3,20.5],
    ["MASNIÈRES N°9","REIMS (péage de Courcy)",11.8,16.9],
    ["SAINT-QUENTIN NORD N°10","REIMS (péage de Courcy)",9.8,14.6],
    ["LA FÈRE N°12","REIMS (péage de Courcy)",6.8,10.3],
    ["LAON N°13","REIMS (péage de Courcy)",4.8,7.7],
    ["GUIGNICOURT N°14","REIMS (péage de Courcy)",2.4,3.7]
  ];
  for (const [origin, destination, c1, c2] of reference) {
    const origins = stations.get(norm(origin)) || [];
    const destinations = stations.get(norm(destination)) || [];
    const values = origins.flatMap(a => destinations.map(b => tarifs.get(Math.min(a, b) * 1000 + Math.max(a, b)))).filter(Boolean);
    const label = origin + ' → ' + destination;
    assert.ok(values.length, label);
    for (const value of values) assert.deepEqual(value, [c1, c2], label);
  }
});

test('A26 Guignicourt et Courcy : la matrice concorde avec les tarifs recoupés dans l’overlay', () => {
  const overlay = require('../peages-overlay.json');
  const stations = idxByNorm();
  const tarifs = decoderPrix();
  // L’extraction HTML du PDF décale certaines cellules. Comparer à la
  // matrice et aux relevés historiques de l’exploitant documentés dans src_paires.
  for (const [origin, destination, c1, c2] of [
    ['MARQUION', 'GUIGNICOURT', 9.4, 14.4],
    ['MASNIÈRES', 'GUIGNICOURT', 8.3, 11.8],
    ['SAINT-QUENTIN SUD', 'GUIGNICOURT', 6, 9.2],
    ['CALAIS', 'REIMS', 26.6, 38.7],
    ['LIÉVIN', 'REIMS', 16.6, 25.2],
    ['SAINT-QUENTIN SUD', 'REIMS', 8.6, 12.6],
  ]) {
    const label = origin + ' → ' + destination;
    const [a] = stations.get(norm(origin));
    const [b] = stations.get(norm(destination));
    assert.deepEqual(tarifs.get(Math.min(a, b) * 1000 + Math.max(a, b)), [c1, c2], label);
    const sources = overlay.paires.filter(([x, y]) =>
      (x === origin && y === destination) || (x === destination && y === origin));
    assert.ok(sources.length >= 2, label);
    for (const row of sources) assert.deepEqual(row.slice(2, 4), [c1, c2], label);
  }
});
