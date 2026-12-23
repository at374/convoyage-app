const {test}=require('node:test');const assert=require('node:assert/strict');
const G=require('../geo.js');

// 23/12/2026 (Laurent, mission 5408704 Sallanches : « j'ai déjà marché à pied de la gare de Sallanches
// jusqu'à la prise en charge donc ça se fait », puis « il faudra impérativement mettre un test des adresses
// pour celles qui ont une erreur et qui se rapprochent », puis « comme un moteur de verification orthographique
// pour les adresses et les villes ») : l'adresse demandée (« Avenue Andrée Lasquin ») et celle renvoyée par le
// géocodeur officiel (« Avenue Andre Lasquin », sans le second « e ») ne différaient que d'une lettre, mais les
// comparaisons strictes de chercherPoint() rejetaient quand même la correspondance, faisant retomber l'app sur
// le centre-ville. distanceLevenshtein()/texteProche() tolèrent un petit écart d'orthographe entre deux noms
// de voie ou de commune DÉJÀ normalisés (accents enlevés, articles retirés) sans confondre deux voies ou deux
// communes réellement différentes.

test('distanceLevenshtein : nombre minimal de substitutions/insertions/suppressions',()=>{
 assert.equal(G.distanceLevenshtein('andre','andre'),0);
 assert.equal(G.distanceLevenshtein('andre','andree'),1);
 assert.equal(G.distanceLevenshtein('andre','andree lasquin'.slice(0,5)),0);
 assert.equal(G.distanceLevenshtein('chamonix','chamonis'),1);
 assert.equal(G.distanceLevenshtein('sallanches','megeve'),9);
 assert.equal(G.distanceLevenshtein('','abc'),3);
 assert.equal(G.distanceLevenshtein('abc',''),3);
});

test('texteProche : tolère un petit écart d’orthographe, proportionné à la longueur, sans confondre deux noms différents',()=>{
 // Identique.
 assert.ok(G.texteProche('avenue andre lasquin','avenue andre lasquin'));
 // Un caractère d'écart (« Andrée »/« Andre » après normalisation) : nom assez long (>= 5) pour tolérer 1.
 assert.ok(G.texteProche('avenue andree lasquin','avenue andre lasquin'));
 assert.ok(G.texteProche('chamonix','chamonis'));
 // Deux caractères d'écart : toléré seulement à partir d'un nom assez long (>= 12).
 assert.ok(G.texteProche('avenue andree lasquin','avenue andre lasqin'));
 assert.ok(!G.texteProche('chamonix','chamoxis')); // 8 caractères, 2 d'écart : pas toléré en dessous de 12.
 // Noms courts : aucune tolérance (un seul caractère change souvent complètement le sens, ex. deux communes différentes).
 assert.ok(!G.texteProche('gex','jex'));
 assert.ok(!G.texteProche('eze','aze'));
 // Noms réellement différents, même de longueur proche : jamais confondus.
 assert.ok(!G.texteProche('rue de la paix','rue de la gare'));
 assert.ok(!G.texteProche('sallanches','megeve'));
 // Entrée vide ou manquante : jamais un faux « proche ».
 assert.ok(!G.texteProche('', 'andre'));
 assert.ok(!G.texteProche('andre', ''));
});

function reponseIGN({type,score,housenumber,street,city}){
 return {ok:true,json:async()=>({features:[{geometry:{coordinates:[6.634926,45.95236]},properties:{type,score,housenumber,street,city}}]})};
}

test('chercherPoint : un numéro exact trouvé sous un nom de voie à une lettre près (Andre/Andrée) est accepté, pas réduit au centre-ville',async()=>{
 const m={from_city:'Sallanches',from_department:'74',origin_address:'1490 Avenue Andrée Lasquin, 74700 Sallanches'};
 const fetchFn=async u=>{
  const q=decodeURIComponent(u);
  if(q.includes('data.geopf.fr/geocodage/search')) return reponseIGN({type:'housenumber',score:0.86,housenumber:'1490',street:'Avenue Andre Lasquin',city:'Sallanches'});
  throw new Error('appel réseau inattendu : '+q);
 };
 const r=await G.chercherPoint(m,'origin',fetchFn);
 assert.ok(r&&r.trouve,'adresse non trouvée');
 assert.equal(r.point.precision,'adresse');
 assert.ok(Math.abs(r.point.lat-45.95236)<1e-6);
 assert.ok(Math.abs(r.point.lng-6.634926)<1e-6);
});

test('chercherPoint : un autre numéro sur la même voie (même à une lettre près) n’est pas accepté comme adresse exacte',async()=>{
 const m={from_city:'Sallanches',from_department:'74',origin_address:'1492 Avenue Andrée Lasquin, 74700 Sallanches'};
 const fetchFn=async u=>{
  const q=decodeURIComponent(u);
  if(q.includes('data.geopf.fr/geocodage/search')&&q.includes('type=street')) return reponseIGN({type:'street',score:0.9,street:'Avenue Andre Lasquin',city:'Sallanches'});
  if(q.includes('data.geopf.fr/geocodage/search')&&q.includes('type=housenumber')) return {ok:true,json:async()=>({features:[]})};
  if(q.includes('data.geopf.fr/geocodage/search')) return reponseIGN({type:'housenumber',score:0.86,housenumber:'1490',street:'Avenue Andre Lasquin',city:'Sallanches'});
  throw new Error('appel réseau inattendu : '+q);
 };
 const r=await G.chercherPoint(m,'origin',fetchFn);
 // Le numéro 1490 renvoyé ne correspond pas au 1492 demandé : jamais retenu comme précision 'adresse'.
 assert.ok(!r||!r.trouve||r.point.precision!=='adresse');
});

test('chercherPoint : une voie réellement différente (même commune, même style de nom) reste rejetée',async()=>{
 const m={from_city:'Sallanches',from_department:'74',origin_address:'1490 Avenue Andrée Lasquin, 74700 Sallanches'};
 const fetchFn=async u=>{
  const q=decodeURIComponent(u);
  if(q.includes('data.geopf.fr/geocodage/search')) return reponseIGN({type:'housenumber',score:0.86,housenumber:'1490',street:'Rue de la Gare',city:'Sallanches'});
  throw new Error('appel réseau inattendu : '+q);
 };
 const r=await G.chercherPoint(m,'origin',fetchFn);
 assert.ok(!r||!r.trouve||r.point.precision!=='adresse');
});

test('chercherPoint : nom de commune à une lettre près (ex. erreur de saisie plateforme) toléré pour l’adresse exacte',async()=>{
 const m={from_city:'Sallanches',from_department:'74',origin_address:'1490 Avenue Andrée Lasquin, 74700 Sallanche'};
 const fetchFn=async u=>{
  const q=decodeURIComponent(u);
  if(q.includes('data.geopf.fr/geocodage/search')) return reponseIGN({type:'housenumber',score:0.86,housenumber:'1490',street:'Avenue Andre Lasquin',city:'Sallanches'});
  throw new Error('appel réseau inattendu : '+q);
 };
 const r=await G.chercherPoint(m,'origin',fetchFn);
 assert.ok(r&&r.trouve);
 assert.equal(r.point.precision,'adresse');
});

test('chercherPoint : une commune réellement différente n’est jamais acceptée malgré un nom qui se ressemble',async()=>{
 const m={from_city:'Sallanches',from_department:'74',origin_address:'1490 Avenue Andrée Lasquin, 74700 Sallanches'};
 const fetchFn=async u=>{
  const q=decodeURIComponent(u);
  if(q.includes('data.geopf.fr/geocodage/search')) return reponseIGN({type:'housenumber',score:0.86,housenumber:'1490',street:'Avenue Andre Lasquin',city:'Megève'});
  throw new Error('appel réseau inattendu : '+q);
 };
 const r=await G.chercherPoint(m,'origin',fetchFn);
 assert.ok(!r||!r.trouve||r.point.precision!=='adresse');
});
