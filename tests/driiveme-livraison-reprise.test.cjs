'use strict';
// 05/12/2026 (Laurent, fiche DriiveMe #5388542 — https://www.driiveme.com/fr-FR/mission/lariche-saintpierredescorps-details-5388542.html,
// capture d'écran d'une carte liste « ↻ Livraison & Reprise ») : « une livraison + une reprise car c'est
// totalement différent d'une mission simple ». Le code pour cette distinction existait déjà (V270,
// vehicle.reprise, affiché par app.js sous « ÉTAPE 2 · REPRISE ») mais s'est avéré ne JAMAIS se déclencher sur
// une fiche réelle testée en direct : parseInfos() ne sait lire la section « Restitution » (2e étape, le
// véhicule repris) que si les repères littéraux « A »/« B »/« C » figurent dans le texte de la page — or la
// fiche #5388542 ne les contient pas du tout : « Restitution » n'y est que deux adresses à la suite, sans
// aucune étiquette, exactement comme la 1re étape (qui, elle, a toujours eu un repli sur « Comment s'y
// rendre »/« Comment revenir »). `reprise` restait donc `null`, la mission restait affichée comme une mission
// simple à une seule adresse/un seul véhicule. Ces tests figent la fiche réelle (texte extrait en direct de la
// page, vérifié par navigateur) comme fixture de non-régression.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const CPDriiveMe = require(path.join(__dirname, '..', 'server/driiveme-sync-deploy/driiveme-vendor/driiveme.js'));

// Fragment HTML reconstitué d'après le texte réel de la fiche #5388542 (lariche-saintpierredescorps), sans
// repère A/B/C — c'est la forme rencontrée en production pour cette mission.
function ficheSansRepereABC() {
  return `
    <div class="header">
      <span>Rémunération</span><span>24,00 €</span>
      <span>29 mins</span>
      <span>18 km</span>
    </div>
    <div class="section"><h3>Trajet</h3></div>
    <div class="address">Parc Auto STVA La Riche<br>Rue De Pont Libert<br>37520 La Riche</div>
    <div class="comment">Comment s'y rendre ?</div>
    <div class="address">RDV particulier<br>10 Rue Des Grands Mortiers<br>37700 Saint-Pierre-des-Corps</div>
    <div class="comment">Comment revenir ?</div>
    <div class="section"><h3>Restitution</h3></div>
    <div class="address">RDV particulier<br>10 Rue Des Grands Mortiers<br>37700 Saint-Pierre-des-Corps</div>
    <div class="address">Parc Auto<br>Rue De Pont Libert<br>37520 La Riche</div>
    <a href="#">Voir la carte</a>
    <div class="section"><h3>Disponibilité</h3></div>
    <div class="section section-head section-border"><h3>Véhicule à livrer</h3></div>
    <div class="row"><span>Catégorie</span><span class="large">4x4</span>
    <span>Nombre de places</span><span class="large">5 places</span>
    <span>Transmission</span><span class="large">Manuelle</span>
    <span>Modèle</span><span class="large">Renault Captur</span></div>
    <div class="section section-head section-border"><h3>Véhicule à reprendre</h3></div>
    <div class="row"><span>Catégorie</span><span class="large">Citadine</span>
    <span>Nombre de places</span><span class="large">5 places</span>
    <span>Transmission</span><span class="large">Manuelle</span>
    <span>Modèle</span><span class="large">Toyota Yaris</span></div>
  `;
}

test('parseInfos lit la 2e étape (reprise) d\'une fiche « Livraison & Reprise » réelle sans repère A/B/C (régression #5388542)', () => {
  const infos = CPDriiveMe.parseInfos(ficheSansRepereABC());
  assert.ok(infos, 'parseInfos ne doit pas renvoyer null sur cette fiche');
  assert.equal(infos.origin_address, 'Rue De Pont Libert, 37520 La Riche');
  assert.equal(infos.destination_address, '10 Rue Des Grands Mortiers, 37700 Saint-Pierre-des-Corps');
  assert.equal(infos.vehicle.category, '4x4');
  assert.equal(infos.vehicle.model, 'Renault Captur');
  assert.ok(infos.vehicle.reprise, 'vehicle.reprise doit être renseigné (2e étape)');
  assert.equal(infos.vehicle.reprise.origin_address, '10 Rue Des Grands Mortiers, 37700 Saint-Pierre-des-Corps');
  assert.equal(infos.vehicle.reprise.destination_address, 'Rue De Pont Libert, 37520 La Riche');
  assert.equal(infos.vehicle.reprise.vehicle.category, 'Citadine');
  assert.equal(infos.vehicle.reprise.vehicle.model, 'Toyota Yaris');
  assert.equal(infos.vehicle.reprise.total_km, 18);
  assert.equal(infos.vehicle.reprise.total_duree, '29 mins');
});

test('parseInfos lit toujours correctement la 2e étape quand les repères littéraux A/B/C sont présents (ancienne mise en page)', () => {
  const html = `
    <div class="header"><span>45 mins</span><span>30 km</span></div>
    <div class="section"><h3>Trajet</h3></div>
    <span>A</span>
    <div class="address">Dépôt Nord<br>1 Rue De L'Usine<br>69100 Villeurbanne</div>
    <span>B</span>
    <div class="address">Chez le client<br>2 Rue De La Gare<br>69000 Lyon</div>
    <div class="section"><h3>Restitution</h3></div>
    <span>B</span>
    <div class="address">Chez le client<br>2 Rue De La Gare<br>69000 Lyon</div>
    <span>C</span>
    <div class="address">Dépôt Nord<br>1 Rue De L'Usine<br>69100 Villeurbanne</div>
    <div class="section"><h3>Disponibilité</h3></div>
    <div class="section section-head section-border"><h3>Véhicule à livrer</h3></div>
    <div class="row"><span>Catégorie</span><span class="large">Berline</span>
    <span>Modèle</span><span class="large">Peugeot 508</span></div>
    <div class="section section-head section-border"><h3>Véhicule à reprendre</h3></div>
    <div class="row"><span>Catégorie</span><span class="large">Citadine</span>
    <span>Modèle</span><span class="large">Clio</span></div>
  `;
  const infos = CPDriiveMe.parseInfos(html);
  assert.ok(infos.vehicle.reprise, 'le repli ne doit pas empêcher la lecture quand A/B/C existent');
  assert.equal(infos.vehicle.reprise.origin_address, "2 Rue De La Gare, 69000 Lyon");
  assert.equal(infos.vehicle.reprise.destination_address, "1 Rue De L'Usine, 69100 Villeurbanne");
  assert.equal(infos.vehicle.reprise.vehicle.model, 'Clio');
});

test('une mission simple (sans section Restitution) ne produit jamais de vehicle.reprise', () => {
  const html = `
    <div class="section"><h3>Trajet</h3></div>
    <div class="address">Dépôt<br>1 Rue De L'Usine<br>69100 Villeurbanne</div>
    <div class="comment">Comment s'y rendre ?</div>
    <div class="address">Chez le client<br>2 Rue De La Gare<br>69000 Lyon</div>
    <div class="section"><h3>Disponibilité</h3></div>
    <div class="section section-head section-border"><h3>Véhicule</h3></div>
    <div class="row"><span>Catégorie</span><span class="large">Berline</span>
    <span>Modèle</span><span class="large">Peugeot 508</span></div>
  `;
  const infos = CPDriiveMe.parseInfos(html);
  assert.ok(infos.vehicle, 'le véhicule simple doit toujours être lu');
  assert.equal(infos.vehicle.reprise, undefined);
});

test('sync-core.js (buildRows) transporte vehicle.reprise tel quel dans la colonne vehicle (jsonb)', () => {
  const CPSync = require(path.join(__dirname, '..', 'server/driiveme-sync-deploy/driiveme-vendor/sync-core.js'));
  const store = { cp70_missions_autres: { DriiveMe: { '5388542': {
    external_id: '5388542', status: 'disponible', from: 'Tours (Ouest)', to: 'Tours (Est)',
    vehicle: { category: '4x4', model: 'Renault Captur', reprise: { origin_address: 'A', destination_address: 'B', total_km: 18, total_duree: '29 mins', vehicle: { category: 'Citadine', model: 'Toyota Yaris' } } },
  } } } };
  const rows = CPSync.buildRows(store, '3ffcc9a2-ca38-49b7-aec1-6fc0893244a5');
  const r = rows.find((x) => x.platform === 'DriiveMe' && x.external_id === '5388542');
  assert.ok(r, 'la ligne DriiveMe doit être construite');
  assert.ok(r.vehicle && r.vehicle.reprise, 'reprise doit survivre à la sanitisation sync-core.js');
  assert.equal(r.vehicle.reprise.total_km, 18);
  assert.equal(r.vehicle.reprise.vehicle.model, 'Toyota Yaris');
});
