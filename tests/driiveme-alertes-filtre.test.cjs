'use strict';
// 30/11/2026 (Laurent : « il ne faut afficher que les alertes de nos filtres de missions... les filtres
// qu'on présélectionne dans la partie missions ») : seules les missions disponibles qui correspondent aux
// filtres actuels de l'onglet Missions (lieu/rayon, position/domicile, « plus de filtres ») doivent
// déclencher une alerte « nouvelle mission ». alertes-filtre.cjs porte cette décision côté serveur, en
// réutilisant tel quel le moteur de correspondance de l'application (geo.js/filtres.js vendorisés).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const deploy = path.join(root, 'server/driiveme-sync-deploy');
const { correspondAuxFiltres, kmDepuis } = require(path.join(deploy, 'alertes-filtre.cjs'));
const CPGeo = require(path.join(deploy, 'driiveme-vendor/geo.js'));

const missionGrenoble = { platform: 'Hiflow', external_id: 'g1', from_city: 'Grenoble', to_city: 'Lyon', from_department: '38', to_department: '69', fee: 50 };
const missionAles = { platform: 'DriiveMe', external_id: 'a1', from_city: 'Alès', to_city: 'Signes', from_department: '30', to_department: '83', fee: 72 };

test('sans aucun filtre actif (zones vides, posMax=0, plus vide), toute mission correspond', () => {
  assert.equal(correspondAuxFiltres(missionAles, {}), true);
});

test('un filtre "lieu" par département exclut une mission hors zone', () => {
  const reg = { filtre_zones: [{ type: 'departement', code: '38', cote: 'tous' }], filtre_rayon_km: 0 };
  assert.equal(correspondAuxFiltres(missionGrenoble, reg), true);
  assert.equal(correspondAuxFiltres(missionAles, reg), false);
});

test('un filtre "lieu" par région exclut une mission dans une autre région (cas du screenshot : Alès/Signes hors Auvergne-Rhône-Alpes)', () => {
  const reg = { filtre_zones: [{ type: 'region', code: 'ARA', cote: 'tous' }], filtre_rayon_km: 0 };
  assert.equal(correspondAuxFiltres(missionGrenoble, reg), true);
  assert.equal(correspondAuxFiltres(missionAles, reg), false);
});

test('le prix minimum reste un filtre à part (vérifié avant correspondAuxFiltres dans evaluerAlertesFiltrees, pas dans la fonction elle-même)', () => {
  // correspondAuxFiltres ne connaît pas prix_minimum : c'est evaluerAlertesFiltrees qui l'applique en amont,
  // comme le faisait l'ancien déclencheur SQL.
  assert.equal(correspondAuxFiltres(missionAles, { prix_minimum: 999 }), true);
});

test('kmDepuis renvoie null (donc mission gardée) quand la précision n\'est connue qu\'au niveau département', () => {
  const point = { lat: 45.0, lng: 5.0 };
  const d = kmDepuis({ from_city: 'VilleInconnueXyz', from_department: '38' }, point);
  assert.equal(d, null);
});

test('correspondAuxFiltres applique "plus de filtres" (client/véhicule/km/durée) quand ils sont actifs', () => {
  const m = { ...missionGrenoble, client: 'ACME' };
  assert.equal(correspondAuxFiltres(m, { filtre_plus: { client: 'ACME' } }), true);
  assert.equal(correspondAuxFiltres(m, { filtre_plus: { client: 'Autre' } }), false);
});

test('le moteur géographique réutilisé est bien le même module que celui vendorisé pour DriiveMe (pas de duplication de logique)', () => {
  assert.equal(typeof CPGeo.filtrer, 'function');
  assert.equal(typeof CPGeo.coordonnees, 'function');
});

const sourceSync = fs.readFileSync(path.join(deploy, 'driiveme-sync.cjs'), 'utf8');
test('driiveme-sync.cjs appelle evaluerAlertesFiltrees à chaque /sync, pour toutes les plateformes, sans bloquer la réponse DriiveMe en cas d\'échec', () => {
  assert.match(sourceSync, /require\('\.\/alertes-filtre\.cjs'\)/);
  assert.match(sourceSync, /await evaluerAlertesFiltrees\(SUPABASE_URL, SERVICE_KEY, USER_ID\)/);
  assert.match(sourceSync, /catch \(e\) \{ console\.error\(`\[driiveme-sync\] évaluation des alertes filtrées échouée/);
});

test('le fichier des communes françaises est bien vendorisé pour la correspondance "ville + rayon" côté serveur', () => {
  assert.equal(fs.existsSync(path.join(deploy, 'driiveme-vendor/communes-france.json')), true);
  assert.equal(fs.existsSync(path.join(deploy, 'driiveme-vendor/filtres.js')), true);
});

const sourceApp = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
test('app.js synchronise les filtres Missions (lieu/rayon/position/plus) vers Réglages à chaque memoriser()', () => {
  assert.match(sourceApp, /function syncFiltresAlertes\(\)/);
  assert.match(sourceApp, /filtre_zones: etat\.zones, filtre_rayon_km: etat\.rayon, filtre_pos_max_km: etat\.posMax/);
  assert.match(sourceApp, /function memoriser\(\) \{[^\n]*ecrireLocal\('cp_preferences',[^\n]*syncFiltresAlertes\(\);/);
});

test('le serveur compare la durée estimée au plafond comme la liste Missions', () => {
  const mission = { distance_km: 350 };
  assert.equal(correspondAuxFiltres(mission, { filtre_plus: { dureeMax: 4 } }), false);
  assert.equal(correspondAuxFiltres(mission, { filtre_plus: { dureeMax: 6 } }), true);
});
