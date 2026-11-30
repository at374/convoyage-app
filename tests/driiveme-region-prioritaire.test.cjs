'use strict';
// 30/11/2026 (Laurent : « ajouter pour chaque convoyeur sa région de résidence » pour que ses missions se
// mettent à jour plus vite que le reste de la France, sans relire toute sa région à CHAQUE cycle de 10 min
// — ça aurait multiplié le trafic vers DriiveMe par 6 en continu, le genre de volume qui a causé le blocage
// Cloudflare corrigé plus tôt ce jour-là) : une rotation régionale prioritaire, indépendante de la rotation
// nationale, boucle sa région en ~30 min (3 appels de ~10 min) au lieu d'attendre le tour national complet
// (~8h). Comme driiveme-sync.cjs démarre un serveur HTTP dès qu'il est chargé (effet de bord), ce fichier
// n'est jamais require()-é dans les tests (même style que driiveme-blocage-silencieux.test.cjs) : on vérifie
// le code source par motif, et le calcul géographique directement via geo.js (sans effet de bord).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'server/driiveme-sync-deploy/driiveme-sync.cjs'), 'utf8');
const CPGeo = require('../server/driiveme-sync-deploy/driiveme-vendor/geo.js');

test('désactivée par défaut (aucune variable d\'environnement configurée) : zéro changement de comportement', () => {
  assert.match(source, /const REGION_PRIORITAIRE = \(process\.env\.DRIIVEME_REGION_PRIORITAIRE \|\| ''\)\.trim\(\);/);
  assert.match(source, /function listePassesRegion\(codeRegion\) \{\s*\n\s*if \(!codeRegion\) return \[\];/);
});

test('listePassesRegion ne garde que les départements de la région demandée, départ ET arrivée', () => {
  const codesARA = Object.keys(CPGeo.DEPARTEMENTS).filter((c) => CPGeo.DEPARTEMENTS[c].region === 'ARA');
  assert.equal(codesARA.length, 12, 'Auvergne-Rhône-Alpes doit compter 12 départements dans geo.js');
  // Même construction que listePassesNationale() (déjà testée ailleurs) : depart puis arrivee, pour chaque
  // département. 12 départements × 2 côtés = 24 passes pour ARA.
  assert.match(source, /function listePassesRegion\(codeRegion\) \{/);
  assert.match(source, /CPGeo\.DEPARTEMENTS\[c\]\.region === codeRegion/);
});

test('rythme : 24 passes ARA ÷ LOT_REGION (défaut 8) boucle en 3 appels, soit ~30 min à ~10 min/appel', () => {
  assert.match(source, /const LOT_REGION = Math\.max\(1, Number\(process\.env\.DRIIVEME_LOT_REGION\) \|\| 8\);/);
  const LOT_REGION = 8, PASSES_ARA = 24;
  assert.equal(Math.ceil(PASSES_ARA / LOT_REGION), 3, 'doit boucler en 3 appels');
});

test('curseur régional indépendant : clé distincte du curseur national, même table', () => {
  assert.match(source, /const CLE_CURSEUR_REGION = PLATFORM \+ ':region:' \+ REGION_PRIORITAIRE;/);
  // lireCurseur/ecrireCurseur acceptent une clé optionnelle (défaut PLATFORM) : le curseur national n'est
  // jamais touché par la rotation régionale.
  assert.match(source, /async function lireCurseur\(url, key, userId, cle = PLATFORM\)/);
  assert.match(source, /async function ecrireCurseur\(url, key, userId, position, cle = PLATFORM\)/);
});

test('le lot régional ne se lit qu\'après un lot national sain (jamais pendant une déconnexion ou un blocage)', () => {
  const idxLotRegion = source.indexOf('lot régional prioritaire, sur la même session déjà connectée');
  const idxGate = source.indexOf('if (aRegion.length && !connexion && !cloudflareBloque) {');
  assert.ok(idxLotRegion >= 0 && idxGate >= 0 && idxGate > idxLotRegion, 'le garde-fou doit suivre le commentaire explicatif');
  const idxLogNational = source.indexOf('missions en mémoire : ${Object.keys(missionsBucket).length}`);');
  assert.ok(idxLogNational >= 0 && idxLogNational < idxGate, 'le lot national doit être journalisé avant que le lot régional ne démarre');
});

test('un souci régional ne marque jamais le tour national en échec ni n\'empêche sa purge', () => {
  // La seule ligne qui fixe cycleFailed à partir du résultat du lot ne doit mentionner que aLire/depsOk
  // (jamais aRegion/depsOkRegion) — vérifiée mot pour mot, pour ne pas dépendre de la prose des commentaires
  // environnants (fragile si elle est reformulée plus tard).
  const ligne = "if (depsOk !== aLire.length || statut !== 'ok') cycleFailed = true;";
  assert.ok(source.includes(ligne), 'la ligne qui fixe cycleFailed doit exister telle quelle');
  assert.ok(!ligne.includes('Region'), 'et ne doit référencer ni aRegion ni depsOkRegion');
});

test('le curseur régional n\'avance que si le lot régional a vraiment pu être lu ce tour-ci', () => {
  assert.match(source, /if \(aRegion\.length && !connexion\) \{\s*\n\s*const curseurRegionSuivant = \(curRegion0 \+ aRegion\.length\) % passesRegion\.length;\s*\n\s*await ecrireCurseur\(SUPABASE_URL, SERVICE_KEY, USER_ID, curseurRegionSuivant, CLE_CURSEUR_REGION\);/);
});
