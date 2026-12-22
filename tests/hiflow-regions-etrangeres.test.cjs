'use strict';
// 22/12/2026 (Laurent : « peux tu inclure les pays étrangers avec hiflow et rajoutant aussi les filtres
// modifiables », défaut confirmé « tout reste actif par défaut », granularité confirmée « une case par
// région Hiflow ») : réglage reglages.hiflow_regions_etrangeres, activable région par région, INVERSE de
// reglages.pays_actifs (DriiveMe) — ici le défaut est la liste COMPLÈTE (Hiflow balaie déjà ces 4 régions à
// chaque cycle sans réglage), décocher une région l'exclut du prochain cycle sans affecter le reste.
// Comme hiflow-sync.cjs démarre un serveur HTTP dès qu'il est chargé (effet de bord, même style que
// driiveme-etranger.test.cjs), ce fichier n'est jamais require()-é ici : le code est vérifié par motif, et
// la fonction pure lireRegionsEtrangeresActives() est extraite et exécutée isolément via vm.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'server/hiflow-sync-deploy/hiflow-sync.cjs'), 'utf8');
const migration = fs.readFileSync(path.join(root, 'server/hiflow-sync-deploy/007_regions_etrangeres.sql'), 'utf8');
const appSource = fs.readFileSync(path.join(root, 'app.js'), 'utf8');

const REGIONS_ATTENDUES = ['DOM-TOM', 'Wallonie', 'Flandre', 'Bruxelles-Capitale'];

function setup(reponse) {
  const code = source.slice(
    source.indexOf('const REGIONS_ETRANGERES_HIFLOW ='),
    source.indexOf('async function syncUnUtilisateur'),
  );
  const appels = [];
  const lireRegionsEtrangeresActives = vm.runInNewContext(code + '\nlireRegionsEtrangeresActives', {
    fetch: async (url) => { appels.push(url); return reponse; },
  });
  return { lireRegionsEtrangeresActives, appels };
}

test('REGIONS_ETRANGERES_HIFLOW : exactement les 4 régions étrangères, synchronisées avec app.js et la migration', () => {
  assert.match(source, /const REGIONS_ETRANGERES_HIFLOW = \['DOM-TOM', 'Wallonie', 'Flandre', 'Bruxelles-Capitale'\];/);
  const m = /const HIFLOW_REGIONS_ETRANGERES = \{([^}]*)\};/.exec(appSource);
  assert.ok(m, 'HIFLOW_REGIONS_ETRANGERES doit être défini dans app.js');
  const codesApp = [...m[1].matchAll(/'([^']+)':/g)].map((x) => x[1]).sort();
  assert.deepEqual(codesApp, [...REGIONS_ATTENDUES].sort());
});

test('migration 007 : colonne hiflow_regions_etrangeres (jsonb, défaut = liste complète) contrainte aux 4 régions étrangères', () => {
  assert.match(migration, /alter table public\.reglages add column if not exists hiflow_regions_etrangeres jsonb not null default '\["DOM-TOM","Wallonie","Flandre","Bruxelles-Capitale"\]'::jsonb;/);
  assert.match(migration, /hiflow_regions_etrangeres <@ '\["DOM-TOM","Wallonie","Flandre","Bruxelles-Capitale"\]'::jsonb/);
  const codesMigration = /<@ '\[(.*?)\]'::jsonb/.exec(migration)[1].split(',').map((s) => s.trim().replace(/^"|"$/g, '')).sort();
  assert.deepEqual(codesMigration, [...REGIONS_ATTENDUES].sort());
});

test('lireRegionsEtrangeresActives : lit reglages.hiflow_regions_etrangeres, filtré à la liste connue', async () => {
  const { lireRegionsEtrangeresActives, appels } = setup({ ok: true, json: async () => [{ hiflow_regions_etrangeres: ['Wallonie', 'DOM-TOM', 'PaysInconnu'] }] });
  const actives = await lireRegionsEtrangeresActives('https://example.test', 'key', 'user');
  assert.deepEqual(actives, ['Wallonie', 'DOM-TOM']);
  assert.ok(String(appels[0]).includes('select=hiflow_regions_etrangeres'));
});

test('lireRegionsEtrangeresActives : repli sur la liste complète (comportement historique) si colonne absente, ligne absente, ou requête en échec', async () => {
  // Array.from(...) : REGIONS_ETRANGERES_HIFLOW (repli) est un littéral défini DANS le code exécuté via vm
  // (un autre "realm" JS) — deepEqual/deepStrictEqual le refuse face à un tableau de ce fichier-ci malgré un
  // contenu identique (prototypes Array différents d'un realm à l'autre) ; Array.from() recopie les valeurs
  // dans un tableau natif de CE realm avant comparaison.
  const vide = await setup({ ok: true, json: async () => [{}] }).lireRegionsEtrangeresActives('u', 'k', 'id');
  assert.deepEqual(Array.from(vide), REGIONS_ATTENDUES);
  const absente = await setup({ ok: true, json: async () => [] }).lireRegionsEtrangeresActives('u', 'k', 'id');
  assert.deepEqual(Array.from(absente), REGIONS_ATTENDUES);
  const echec = await setup({ ok: false }).lireRegionsEtrangeresActives('u', 'k', 'id');
  assert.deepEqual(Array.from(echec), REGIONS_ATTENDUES);
});

test('boucle régions : une région étrangère désactivée est ignorée sans compter comme un échec', () => {
  assert.match(source, /const regionsEtrangeresActives = await lireRegionsEtrangeresActives\(SUPABASE_URL, SERVICE_KEY, USER_ID\)\.catch\(\(\) => REGIONS_ETRANGERES_HIFLOW\);/);
  assert.match(source, /if \(REGIONS_ETRANGERES_HIFLOW\.includes\(region\) && !regionsEtrangeresActives\.includes\(region\)\) \{\s*\n\s*regionsOk\+\+;/);
  // La ligne qui décide de l'échec d'une région (statut='partiel') ne doit jamais s'appliquer à une région
  // désactivée : elle doit se trouver dans la branche try/catch normale, après ce garde-fou, jamais avant.
  const idxGarde = source.indexOf("regionResults.push(`${region}: désactivée (réglages)`);");
  const idxTry = source.indexOf('const regionStartedAt = new Date().toISOString();');
  assert.ok(idxGarde >= 0 && idxTry > idxGarde, 'le garde-fou doit précéder le reste de la boucle par région');
});

test('le nettoyage régional (reconcileRegion) ne concerne déjà aucune des 4 régions étrangères (REGION_DEPARTMENTS)', () => {
  for (const region of REGIONS_ATTENDUES) {
    assert.ok(!new RegExp('"' + region + '":\\s*\\[').test(source), region + ' ne doit pas être dans REGION_DEPARTMENTS');
  }
  assert.match(source, /if \(REGION_DEPARTMENTS\[region\]\) \{/);
});

test('app.js : case à cocher par région Hiflow (Réglages), toutes cochées par défaut', () => {
  assert.match(appSource, /hiflow_regions_etrangeres: \['DOM-TOM', 'Wallonie', 'Flandre', 'Bruxelles-Capitale'\], pays_actifs: \[\], \.\.\.\(etat\.reglages \|\| \{\}\)/);
  assert.match(appSource, /class="hRegion"/);
  assert.match(appSource, /const actifs = new Set\(Array\.isArray\(r\.hiflow_regions_etrangeres\) \? r\.hiflow_regions_etrangeres : Object\.keys\(HIFLOW_REGIONS_ETRANGERES\)\); document\.querySelectorAll\('\.hRegion'\)\.forEach/);
  assert.match(appSource, /hiflow_regions_etrangeres: \[\.\.\.document\.querySelectorAll\('\.hRegion'\)\]\.filter\(\(c\) => c\.checked\)\.map\(\(c\) => c\.value\),/);
});
