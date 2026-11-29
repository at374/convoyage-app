const {test}=require('node:test');const assert=require('node:assert/strict');
const G=require('../geo.js');
// 29/11/2026 (Laurent : "ca ne fait pas 6 kms à vol d'oiseau" pour une mission Cluses -> Publier) : avant correction,
// Cluses et Publier (Haute-Savoie, 74) étaient absentes de la liste de secours VILLES. Quand le géocodage précis
// (service IGN, à l'adresse) échoue (ou n'a pas encore été tenté), coordonnees() retombait sur le CHEF-LIEU DU
// DÉPARTEMENT (Annecy pour la 74) — un point qui peut se trouver, par pure coïncidence, tout près du domicile de
// l'utilisateur, produisant une distance "à vol d'oiseau" totalement fausse (et trompeusement petite) sans aucun
// avertissement de précision dégradée au-delà du simple niveau "departement".

test('Cluses (74) : repli sans adresse géocodée tombe sur la ville, pas sur Annecy (chef-lieu du 74)', () => {
  const m = {from_city:'Cluses', from_department:'74', origin:{city:'Cluses', street:'avenue andré gaillard', postal_code:'74300'}};
  const c = G.coordonnees(m, 'origin');
  assert.ok(c);
  assert.equal(c.precision, 'ville');
  // Cluses réel (~46.06, 6.58) : à distinguer d'Annecy (chef-lieu, ~45.90, 6.13), à ~39 km de plus du domicile
  // Epagny Metz-Tessy (~45.94, 6.09) que ne l'est Annecy.
  const domicile = {lat:45.943, lng:6.0934};
  const dAnnecy = G.volOiseauKm(domicile, {lat:45.899, lng:6.129});
  const dCluses = G.volOiseauKm(domicile, c);
  assert.ok(dAnnecy < 10, 'sanity: Annecy doit bien être tout près du domicile (~6 km), c’est la source du bug');
  assert.ok(dCluses > 30, 'Cluses doit être nettement plus loin qu’Annecy depuis ce domicile (~39 km réels)');
});

test('Publier (74) : repli sans adresse géocodée tombe sur la ville, pas sur Annecy', () => {
  const m = {to_city:'Publier', to_department:'74', destination:{city:'Publier', street:'rue de cartheray', postal_code:'74500'}};
  const c = G.coordonnees(m, 'destination');
  assert.ok(c);
  assert.equal(c.precision, 'ville');
  const domicile = {lat:45.943, lng:6.0934};
  const dPublier = G.volOiseauKm(domicile, c);
  assert.ok(dPublier > 45, 'Publier doit être loin du domicile (~58 km réels), pas confondu avec Annecy');
});
