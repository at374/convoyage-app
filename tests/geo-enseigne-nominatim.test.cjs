// 05/12/2026 (Laurent : trajet piéton vers la concession BYD « 453 Rue des Epinettes », 73000 Chambéry — la
// donnée source Hiflow ne contient aucun numéro de voie : « Pour être sur de la bonne adresse gps il faudrait
// systématiquement faire une recherche internet pour trouver l'adresse exacte. Ici on recherche la concession
// byd » — approuvé ensuite : « oui Nominatim ») : quand l'IGN ne résout qu'au niveau rue ou ville (jamais un
// numéro exact), et que la mission a un nom d'enseigne/client connu, chercherPoint() tente désormais Nominatim
// (OpenStreetMap) sur ce nom avant de se contenter de l'estimation IGN imprécise.
const {test}=require('node:test');const assert=require('node:assert/strict');
const G=require('../geo.js');

const featureRue=(coords)=>({geometry:{coordinates:coords},properties:{score:0.9,type:'street',street:'Rue des Epinettes',city:'Chambéry',postcode:'73000'}});

function fetcherAvec(nominatimResult){
  return async u => {
    if (String(u).includes('nominatim.openstreetmap.org')) {
      assert.ok(decodeURIComponent(u).includes('bymycar') || decodeURIComponent(u).toLowerCase().includes('cosmobilis'), 'doit interroger Nominatim avec le nom du client');
      return {ok:true, json: async () => nominatimResult};
    }
    // IGN (data.geopf.fr) : ne connaît que la rue, pas de numéro (comportement réel du cas signalé).
    return {ok:true, json: async () => ({features:[featureRue([5.9140,45.5770])]})};
  };
}

test('enseigne connue + IGN imprécis : Nominatim trouve le point exact du commerce',async()=>{
  const m={to_city:'Chambéry',to_department:'73',destination_address:'rue des epinettes, 73000 Chambéry',client:'cosmobilis - bymycar sud est'};
  const nominatim=[{lat:'45.5901',lon:'5.9312',class:'shop',type:'car',address:{city:'Chambéry'}}];
  const r=await G.chercherPoint(m,'destination',fetcherAvec(nominatim));
  assert.ok(r&&r.trouve);
  assert.equal(r.point.precision,'adresse');
  assert.equal(r.point.lat,45.5901);
  assert.equal(r.point.lng,5.9312);
});

test('enseigne connue mais Nominatim ne trouve rien : repli sur l’estimation IGN (rue)',async()=>{
  const m={to_city:'Chambéry',to_department:'73',destination_address:'rue des epinettes, 73000 Chambéry',client:'cosmobilis - bymycar sud est'};
  const r=await G.chercherPoint(m,'destination',fetcherAvec([]));
  assert.ok(r&&r.trouve);
  assert.equal(r.point.precision,'rue');
});

test('enseigne connue mais Nominatim renvoie une commune/frontière (pas un commerce) : rejeté, repli IGN',async()=>{
  const m={to_city:'Chambéry',to_department:'73',destination_address:'rue des epinettes, 73000 Chambéry',client:'cosmobilis - bymycar sud est'};
  const nominatim=[{lat:'45.5',lon:'5.9',class:'boundary',type:'administrative',address:{city:'Chambéry'}}];
  const r=await G.chercherPoint(m,'destination',fetcherAvec(nominatim));
  assert.ok(r&&r.trouve);
  assert.equal(r.point.precision,'rue');
});

test('enseigne connue mais Nominatim renvoie une autre commune (mauvaise correspondance) : rejeté, repli IGN',async()=>{
  const m={to_city:'Chambéry',to_department:'73',destination_address:'rue des epinettes, 73000 Chambéry',client:'cosmobilis - bymycar sud est'};
  const nominatim=[{lat:'45.1',lon:'5.1',class:'shop',type:'car',address:{city:'Lyon'}}];
  const r=await G.chercherPoint(m,'destination',fetcherAvec(nominatim));
  assert.ok(r&&r.trouve);
  assert.equal(r.point.precision,'rue');
});

test('aucun nom de client/enseigne sur la mission : Nominatim n’est jamais interrogé',async()=>{
  const m={to_city:'Chambéry',to_department:'73',destination_address:'rue des epinettes, 73000 Chambéry'};
  const r=await G.chercherPoint(m,'destination',async u => {
    assert.ok(!String(u).includes('nominatim.openstreetmap.org'), 'Nominatim ne doit pas être appelé sans nom d’enseigne');
    return {ok:true, json: async () => ({features:[featureRue([5.9140,45.5770])]})};
  });
  assert.ok(r&&r.trouve);
  assert.equal(r.point.precision,'rue');
});

test('adresse déjà précise (numéro trouvé par l’IGN) : Nominatim n’est jamais interrogé (non-régression)',async()=>{
  const m={to_city:'Chambéry',to_department:'73',destination_address:'453 Rue des Epinettes, 73000 Chambéry',client:'cosmobilis - bymycar sud est'};
  const r=await G.chercherPoint(m,'destination',async u => {
    assert.ok(!String(u).includes('nominatim.openstreetmap.org'), 'Nominatim ne doit pas être appelé quand l’IGN a déjà un numéro');
    return {ok:true, json: async () => ({features:[{geometry:{coordinates:[5.9205,45.5812]},properties:{score:0.9,type:'housenumber',housenumber:'453',street:'Rue des Epinettes',city:'Chambéry',postcode:'73000'}}]})};
  });
  assert.ok(r&&r.trouve);
  assert.equal(r.point.precision,'adresse');
});
