'use strict';
// 05/12/2026 (Laurent : « sur driiveme on peut aussi trouver les missions avec plaques W pour mettre le logo
// rose plaque W dans les fiches. Elles sont bien écrites et bien visibles dans les fiches elles mêmes ») :
// la fiche détail DriiveMe affiche, dans son bloc « Assurance & Conditions », une puce FIXE quand la plaque W
// est exigée : « Le convoyeur doit être muni de sa plaque W ». Vérifié en direct (05/12/2026, session
// authentifiée) : présente sur la fiche #5378650 (Alès → Aix-en-Provence, qui affiche aussi le badge
// "Plaque W" dans la liste des missions), absente sur la fiche #5391327 (Rognac → Châteauneuf-les-Martigues,
// sans ce badge) — y compris leurs sections « Note du propriétaire » respectives (texte libre, non fiable :
// seule la puce fixe est utilisée pour la détection, cf. driiveme.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const CPDriiveMe = require(path.join(__dirname, '..', 'server/driiveme-sync-deploy/driiveme-vendor/driiveme.js'));
const CPSync = require(path.join(__dirname, '..', 'server/driiveme-sync-deploy/driiveme-vendor/sync-core.js'));
const plaqueW = require(path.join(__dirname, '..', 'plaque-w.js'));

const FICHE_AVEC_PLAQUE_W = `
  <div class="section"><h3>Trajet</h3></div>
  <div class="address">Dépôt<br>1 Avenue De La Zac Du Rieu<br>30100 Alès</div>
  <div class="comment">Comment s'y rendre ?</div>
  <div class="address">Chez le client<br>2 Rue De La Gare<br>13090 Aix-en-Provence</div>
  <div class="section"><h3>Disponibilité</h3></div>
  <div class="section section-head section-border"><h3>Véhicule</h3></div>
  <div class="row"><span>Catégorie</span><span class="large">Citadine</span>
  <span>Modèle</span><span class="large">Renault Clio V</span></div>
  <div class="section"><h3>Assurance &amp; Conditions</h3></div>
  <div class="note"><h4>Note du propriétaire</h4><p>Plaque W obligatoire pour ce transport.<br>Ne pas réserver si vous ne l'avez pas.</p></div>
  <ul class="conditions">
    <li>Le convoyeur doit être muni de sa plaque W</li>
    <li>Un état des lieux doit être réalisé au départ et à l'arrivée via l'application DriiveMe</li>
    <li>Si possible, ne pas remettre de carburant</li>
    <li>Franchise d'assurance de 800,00 €</li>
  </ul>
`;
const FICHE_SANS_PLAQUE_W = `
  <div class="section"><h3>Trajet</h3></div>
  <div class="address">Dépôt<br>1 Route De Rognac<br>13340 Rognac</div>
  <div class="comment">Comment s'y rendre ?</div>
  <div class="address">Chez le client<br>2 Chemin Du Port<br>13220 Châteauneuf-les-Martigues</div>
  <div class="section"><h3>Disponibilité</h3></div>
  <div class="section section-head section-border"><h3>Véhicule</h3></div>
  <div class="row"><span>Catégorie</span><span class="large">Utilitaire</span>
  <span>Modèle</span><span class="large">Renault Master</span></div>
  <div class="section"><h3>Assurance &amp; Conditions</h3></div>
  <div class="note"><h4>Note du propriétaire</h4></div>
  <ul class="conditions">
    <li>Une démonstration du véhicule doit-être réalisée à l'arrivée</li>
    <li>Un état des lieux doit être réalisé au départ et à l'arrivée via l'application DriiveMe</li>
    <li>Si possible, ne pas remettre de carburant</li>
    <li>Franchise d'assurance de 1 500,00 €</li>
  </ul>
`;

test('parseInfos détecte la puce fixe "Le convoyeur doit être muni de sa plaque W" → vehicle.competences', () => {
  const infos = CPDriiveMe.parseInfos(FICHE_AVEC_PLAQUE_W);
  assert.ok(infos && infos.vehicle, 'le véhicule doit être lu');
  assert.deepEqual(infos.vehicle.competences, ['Plaque W']);
  // Catégorie/modèle toujours lus par ailleurs : la détection plaque W ne doit jamais les écraser.
  assert.equal(infos.vehicle.category, 'Citadine');
  assert.equal(infos.vehicle.model, 'Renault Clio V');
});

test('parseInfos ne détecte rien sur une fiche sans cette puce (texte libre "Note du propriétaire" absent ou différent)', () => {
  const infos = CPDriiveMe.parseInfos(FICHE_SANS_PLAQUE_W);
  assert.ok(infos && infos.vehicle);
  assert.equal(infos.vehicle.competences, undefined);
});

test('la détection ne dépend jamais du texte libre "Note du propriétaire" seul (variable selon le propriétaire)', () => {
  // Note du propriétaire mentionne "Plaque W" mais la puce fixe de conditions est absente : ne doit PAS
  // suffire (texte non garanti, contrairement à la puce structurée).
  const html = `
    <div class="section"><h3>Trajet</h3></div>
    <div class="address">Dépôt<br>1 Rue<br>75000 Paris</div>
    <div class="comment">Comment s'y rendre ?</div>
    <div class="address">Chez le client<br>2 Rue<br>69000 Lyon</div>
    <div class="section"><h3>Disponibilité</h3></div>
    <div class="note"><h4>Note du propriétaire</h4><p>Merci de prévoir une Plaque W si besoin, selon le client.</p></div>
  `;
  const infos = CPDriiveMe.parseInfos(html);
  assert.equal(infos, null, 'aucune section lisible (pas de véhicule, pas de puce fixe) : null, comme avant ce correctif');
});

test('sync-core.js (buildRows) transporte vehicle.competences (puce plaque W) dans la colonne vehicle (jsonb)', () => {
  const infos = CPDriiveMe.parseInfos(FICHE_AVEC_PLAQUE_W);
  const store = { cp70_missions_autres: { DriiveMe: { '5378650': {
    external_id: '5378650', status: 'disponible', from: 'Alès', to: 'Aix-en-Provence', vehicle: infos.vehicle,
  } } } };
  const rows = CPSync.buildRows(store, '3ffcc9a2-ca38-49b7-aec1-6fc0893244a5');
  const r = rows.find((x) => x.platform === 'DriiveMe' && x.external_id === '5378650');
  assert.ok(r, 'la ligne DriiveMe doit être construite');
  assert.deepEqual(r.vehicle.competences, ['Plaque W']);
});

test('bout en bout : fiche DriiveMe avec plaque W → ligne Supabase → logo rose plaqueW affiché', () => {
  const infos = CPDriiveMe.parseInfos(FICHE_AVEC_PLAQUE_W);
  const store = { cp70_missions_autres: { DriiveMe: { '5378650': {
    external_id: '5378650', status: 'disponible', from: 'Alès', to: 'Aix-en-Provence', vehicle: infos.vehicle,
  } } } };
  const rows = CPSync.buildRows(store, '3ffcc9a2-ca38-49b7-aec1-6fc0893244a5');
  const r = rows.find((x) => x.platform === 'DriiveMe' && x.external_id === '5378650');
  assert.equal(plaqueW.detect(r), true);
  assert.match(plaqueW.render(r), /fill="#f0559f"/);
});

test('bout en bout : fiche DriiveMe sans plaque W → jamais de logo', () => {
  const infos = CPDriiveMe.parseInfos(FICHE_SANS_PLAQUE_W);
  const store = { cp70_missions_autres: { DriiveMe: { '5391327': {
    external_id: '5391327', status: 'disponible', from: 'Rognac', to: 'Châteauneuf-les-Martigues', vehicle: infos.vehicle,
  } } } };
  const rows = CPSync.buildRows(store, '3ffcc9a2-ca38-49b7-aec1-6fc0893244a5');
  const r = rows.find((x) => x.platform === 'DriiveMe' && x.external_id === '5391327');
  assert.equal(plaqueW.render(r), '');
});
