const {test}=require('node:test');const assert=require('node:assert/strict');
const G=require('../geo.js');
// 29/11/2026 (Laurent : « on cherchera plutôt l'adresse geocodée de ville à ville sans adresse pour qu'on soit
// sûr ») : pour une commune absente de la liste statique VILLES (ex. Cluses, Publier avant leur ajout), le repli
// était le centre du DÉPARTEMENT — bien trop grossier, pouvant tomber par coïncidence tout près ou très loin du
// point réel (cf. Annecy/Epagny). chercherVille() géocode la commune SEULE (sans adresse de rue), de façon fiable
// et indépendante du succès du géocodage d'adresse précise ; coordonnees() l'utilise comme palier intermédiaire,
// avant (jamais après) le repli département.

function fetcherVille(point){
  return async u => {
    assert.ok(decodeURIComponent(u).includes('type=municipality'), 'doit interroger le service en mode commune, sans adresse');
    return {ok:true, json: async () => ({features: point ? [{geometry:{coordinates:[point.lng, point.lat]}, properties:{score:0.9, type:'municipality'}}] : []})};
  };
}

test('chercherVille : géocode une commune seule et renvoie une précision "ville"', async () => {
  const r = await G.chercherVille('Cluses', '74', fetcherVille({lat:46.0608, lng:6.5758}));
  assert.equal(r.trouve, true);
  assert.equal(r.point.precision, 'ville');
  assert.ok(Math.abs(r.point.lat - 46.0608) < 1e-6);
});

test('chercherVille : aucun résultat exploitable -> rien d’inventé', async () => {
  const r = await G.chercherVille('Une-Commune-Inexistante-Zzz', '74', fetcherVille(null));
  assert.equal(r.trouve, false);
});

test('coordonnees() : utilise le cache "ville seule" avant de retomber sur le département', () => {
  // Sallanches (74) n’est ni dans la liste statique VILLES, ni dotée d’une adresse de rue précise ici : isole le
  // nouveau palier "ville seule" de celui, déjà testé séparément, de la liste statique (Cluses y figure déjà).
  assert.equal(G.trouverVille('Sallanches', '74'), null, 'Sallanches ne doit pas déjà être dans la liste statique (sinon le test n’isole rien)');
  const m = {from_city:'Sallanches', from_department:'74'};
  const cle = G.cleVille('Sallanches', '74');
  G.POINTS[cle] = {lat:45.9333, lng:6.6333, precision:'ville'};
  try {
    const c = G.coordonnees(m, 'origin');
    assert.deepEqual(c, {lat:45.9333, lng:6.6333, precision:'ville'});
  } finally { delete G.POINTS[cle]; }
});

test('coordonnees() : sans aucun cache "ville seule" et hors liste statique, repli département (dernier recours)', () => {
  const m = {from_city:'Une-Commune-Totalement-Inconnue-Zzz', from_department:'74'};
  const c = G.coordonnees(m, 'origin');
  assert.equal(c.precision, 'departement');
});
