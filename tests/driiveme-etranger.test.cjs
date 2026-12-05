'use strict';
// 05/12/2026 (Laurent : « on peut maintenant intégrer les missions à l'étranger car certains convoyeurs les
// font », puis « on va lire toute l'Europe driiveme mais en sécurisant la lecture pour ne pas se faire
// bloquer, prend le mieux pour ne pas se faire bloquer », puis « les filtres pays seront intégrés à
// Convoyage Ultra ») : rotation DriiveMe HORS FRANCE, activable pays par pays depuis les Réglages
// (reglages.pays_actifs), indépendante et bien plus prudente (LOT_ETRANGER très petit) que la rotation
// nationale. Comme driiveme-sync.cjs démarre un serveur HTTP dès qu'il est chargé (effet de bord), ce
// fichier n'est jamais require()-é ici (même style que driiveme-region-prioritaire.test.cjs) : le code est
// vérifié par motif, et les modules purs (geo-villes-etranger.js, driiveme.js) directement require()-és.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'server/driiveme-sync-deploy/driiveme-sync.cjs'), 'utf8');
const migration = fs.readFileSync(path.join(root, 'server/driiveme-sync-deploy/007_pays_actifs.sql'), 'utf8');
const appSource = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const CPVillesEtranger = require(path.join(root, 'server/driiveme-sync-deploy/driiveme-vendor/geo-villes-etranger.js'));
const CPDriiveMe = require(path.join(root, 'server/driiveme-sync-deploy/driiveme-vendor/driiveme.js'));
const CPGeo = require(path.join(root, 'server/driiveme-sync-deploy/driiveme-vendor/geo.js'));

test('geo-villes-etranger.js : 8 pays supportés, chacun avec au moins une ville-pivot', () => {
  const codes = CPVillesEtranger.paysSupportes().sort();
  assert.deepEqual(codes, ['AD', 'BE', 'CH', 'DE', 'ES', 'IT', 'LU', 'MC'].sort());
  for (const code of codes) {
    const villes = CPVillesEtranger.villesDuPays(code);
    assert.ok(Array.isArray(villes) && villes.length >= 1, 'le pays ' + code + ' doit avoir au moins une ville-pivot');
  }
  // Reprend exactement la liste déjà vérifiée par Laurent (VF, geo.js) plutôt qu'une extraction automatique :
  // mêmes décomptes par pays.
  assert.equal(CPVillesEtranger.villesDuPays('CH').length, 11);
  assert.equal(CPVillesEtranger.villesDuPays('BE').length, 7);
  assert.equal(CPVillesEtranger.villesDuPays('LU').length, 2);
  assert.equal(CPVillesEtranger.villesDuPays('DE').length, 5);
  assert.equal(CPVillesEtranger.villesDuPays('IT').length, 5);
  assert.equal(CPVillesEtranger.villesDuPays('ES').length, 5);
  assert.equal(CPVillesEtranger.villesDuPays('MC').length, 1);
  assert.equal(CPVillesEtranger.villesDuPays('AD').length, 1);
});

test('geo-villes-etranger.js : pays inconnu ou vide → liste vide (jamais d\'exception)', () => {
  assert.deepEqual(CPVillesEtranger.villesDuPays('FR'), []);
  assert.deepEqual(CPVillesEtranger.villesDuPays(''), []);
  assert.deepEqual(CPVillesEtranger.villesDuPays(undefined), []);
});

test('driiveme.js : villes() extrait aussi le pays (drapeau) depuis la réponse de recherche', () => {
  const json = { suggestions: [
    { id: 42, name: 'Genève', subName: '1201 Genève', icon: '/assets/img/flag-ch.svg' },
    { id: 7, name: 'Lyon', subName: '69000 Lyon', icon: '/assets/img/flag-fr.svg' },
  ] };
  const villes = CPDriiveMe.villes(json);
  assert.equal(villes.length, 2);
  assert.equal(villes[0].pays, 'CH');
  assert.equal(villes[1].pays, 'FR');
});

test('driiveme.js : villeDuPays() filtre par pays (drapeau) et retrouve la ville demandée', () => {
  const liste = [
    { id: 1, nom: 'Genève', dep: '', pays: 'CH' },
    { id: 2, nom: 'Lausanne', dep: '', pays: 'CH' },
    { id: 3, nom: 'Bruxelles', dep: '', pays: 'BE' },
  ];
  const v = CPDriiveMe.villeDuPays(liste, 'CH', 'Lausanne', CPGeo.norm);
  assert.ok(v && v.id === 2);
  // Pays sans correspondance exacte de nom → repli sur la première ville de ce pays (même principe que
  // villeDuDepartement pour les départements français).
  const repli = CPDriiveMe.villeDuPays(liste, 'CH', 'Nyon', CPGeo.norm);
  assert.ok(repli && repli.id === 1);
  // Pays absent de la liste → null (jamais une ville d'un autre pays).
  assert.equal(CPDriiveMe.villeDuPays(liste, 'DE', 'Karlsruhe', CPGeo.norm), null);
});

// Comme driiveme-sync.cjs démarre un serveur HTTP dès qu'il est chargé (effet de bord, cf. en-tête de ce
// fichier), listePassesEtranger() n'est jamais exécutée ici via require() : on relit son code source pour
// vérifier sa construction, et on recalcule le compte attendu directement depuis CPVillesEtranger (module pur,
// sans effet de bord), même principe que « rythme » dans driiveme-region-prioritaire.test.cjs.
test('désactivée par défaut (reglages.pays_actifs vide) : zéro changement de comportement', () => {
  assert.match(source, /const LOT_ETRANGER = Math\.max\(1, Number\(process\.env\.DRIIVEME_LOT_ETRANGER\) \|\| 2\);/);
  assert.match(source, /function listePassesEtranger\(paysActifs\) \{\s*\n\s*const passes = \[\];\s*\n\s*for \(const pays of paysActifs \|\| \[\]\) \{/);
  assert.match(source, /for \(const pays of paysActifs \|\| \[\]\) \{\s*\n\s*for \(const ville of CPVillesEtranger\.villesDuPays\(pays\)\) \{/);
});

test('listePassesEtranger : une passe par ville-pivot et par côté (depart + arrivee), pour chaque pays actif', () => {
  // Reconstruction fidèle de listePassesEtranger() à partir de son code source (vérifié ci-dessus) et du seul
  // module pur dont elle dépend (CPVillesEtranger), sans jamais charger driiveme-sync.cjs.
  function listePassesEtranger(paysActifs) {
    const passes = [];
    for (const pays of paysActifs || []) {
      for (const ville of CPVillesEtranger.villesDuPays(pays)) {
        passes.push({ cote: 'depart', pays, ville });
        passes.push({ cote: 'arrivee', pays, ville });
      }
    }
    return passes;
  }
  assert.deepEqual(listePassesEtranger([]), []);
  const passes = listePassesEtranger(['CH', 'MC']);
  assert.equal(passes.length, (11 + 1) * 2, 'Suisse (11 villes) + Monaco (1 ville), x2 côtés');
  assert.ok(passes.every((p) => p.cote === 'depart' || p.cote === 'arrivee'));
  assert.ok(passes.some((p) => p.pays === 'CH' && p.ville === 'Genève' && p.cote === 'depart'));
  assert.ok(passes.some((p) => p.pays === 'MC' && p.ville === 'Monaco' && p.cote === 'arrivee'));
});

test('pays_actifs est lu à chaque appel (reglages), contraint à la liste supportée', () => {
  assert.match(source, /async function lireActifsPays\(url, key, userId\) \{/);
  assert.match(source, /rest\/v1\/reglages\?user_id=eq\.\$\{userId\}&select=pays_actifs/);
  assert.match(source, /const paysActifs = await lireActifsPays\(SUPABASE_URL, SERVICE_KEY, USER_ID\)\.catch\(\(\) => \[\]\);/);
});

test('migration 007 : colonne pays_actifs (jsonb, défaut []) contrainte aux mêmes pays que CPVillesEtranger', () => {
  assert.match(migration, /alter table public\.reglages add column if not exists pays_actifs jsonb not null default '\[\]'::jsonb;/);
  assert.match(migration, /pays_actifs <@ '\["CH","BE","LU","DE","IT","ES","MC","AD"\]'::jsonb/);
  const codesMigration = /<@ '\[(.*?)\]'::jsonb/.exec(migration)[1].split(',').map((s) => s.trim().replace(/^"|"$/g, '')).sort();
  assert.deepEqual(codesMigration, CPVillesEtranger.paysSupportes().sort());
});

test('curseur étranger indépendant : clé distincte des curseurs national et régional', () => {
  assert.match(source, /const CLE_CURSEUR_ETRANGER = PLATFORM \+ ':etranger';/);
});

test('le lot étranger ne se lit qu\'après un lot national (et région) sain, jamais pendant une déconnexion ou un blocage', () => {
  const idxLotEtranger = source.indexOf('lot étranger prioritaire, sur la même session déjà connectée');
  const idxGate = source.indexOf('if (aEtranger.length && !connexion && !cloudflareBloque) {');
  assert.ok(idxLotEtranger >= 0 && idxGate >= 0 && idxGate > idxLotEtranger, 'le garde-fou doit suivre le commentaire explicatif');
  const idxLogRegion = source.indexOf('lot région ${REGION_PRIORITAIRE}');
  assert.ok(idxLogRegion >= 0 && idxLogRegion < idxGate, 'le lot région doit être journalisé avant que le lot étranger ne démarre');
});

test('un souci étranger ne marque jamais le tour national en échec ni n\'empêche sa purge', () => {
  const ligne = "if (depsOk !== aLire.length || statut !== 'ok') cycleFailed = true;";
  assert.ok(source.includes(ligne), 'la ligne qui fixe cycleFailed doit exister telle quelle');
  assert.ok(!ligne.includes('Etranger'), 'et ne doit référencer ni aEtranger ni les résultats du lot étranger');
});

test('le curseur étranger n\'avance que si le lot étranger a vraiment pu être lu ce tour-ci', () => {
  assert.match(source, /if \(aEtranger\.length && !connexion\) \{\s*\n\s*const curseurEtrangerSuivant = \(curEtranger0 \+ aEtranger\.length\) % passesEtranger\.length;\s*\n\s*await ecrireCurseur\(SUPABASE_URL, SERVICE_KEY, USER_ID, curseurEtrangerSuivant, CLE_CURSEUR_ETRANGER\);/);
});

test('les missions étrangères profitent du même enrichissement pays/adresse (GeoEurope.enrichir) que les autres', () => {
  // GeoEurope.enrichir(missionsBucket) est appelé une seule fois, après la fusion de tous les lots
  // (national + région + étranger) dans missionsBucket, avant buildRows — pas besoin de le dupliquer pour
  // le lot étranger.
  const idxEtranger = source.indexOf("Object.assign(missionsBucket, resultatEtranger.missionsBucket);");
  const idxEnrichir = source.indexOf('await GeoEurope.enrichir(missionsBucket);');
  assert.ok(idxEtranger >= 0 && idxEnrichir >= 0 && idxEnrichir > idxEtranger);
});

test('app.js : case à cocher par pays (Réglages), mêmes 8 codes que CPVillesEtranger, jamais cochée par défaut', () => {
  assert.match(appSource, /pays_actifs: \[\], \.\.\.\(etat\.reglages \|\| \{\}\)/);
  assert.match(appSource, /class="rPays"/);
  const m = /const PAYS_DRIIVEME = \{([^}]*)\};/.exec(appSource);
  assert.ok(m, 'PAYS_DRIIVEME doit être défini dans app.js');
  const codesApp = [...m[1].matchAll(/(\w+):/g)].map((x) => x[1]).sort();
  assert.deepEqual(codesApp, CPVillesEtranger.paysSupportes().sort());
  assert.match(appSource, /pays_actifs: \[\.\.\.document\.querySelectorAll\('\.rPays'\)\]\.filter\(\(c\) => c\.checked\)\.map\(\(c\) => c\.value\) \};/);
});
