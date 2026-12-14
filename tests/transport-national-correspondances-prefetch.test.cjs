'use strict';
// 14/12/2026 (Laurent : « BlaBlaCar Bus : erreur », « FlixBus : erreur », toujours le même « délai
// fournisseur dépassé » malgré le correctif du jour sur l'empilement de budget) : les moteurs nationaux
// (national_*) n'avaient pas de préchargement (contrairement aux réseaux locaux, local_*) —
// preparerTransports() (app.js) ne leur en proposait d'ailleurs aucun non plus. Ce fichier couvre le
// prefetch() ajouté pour que le flux GTFS soit déjà en cache (cp-gtfs-zips) avant la recherche réelle.
//
// 14/12/2026, même soir : un prefetch(task) équivalent avait aussi été ajouté à local_correspondances,
// mais retiré presque aussitôt (Laurent : « page ne répondant pas sur Chrome », « recherche Retour
// bloquée à 0 % », juste après son déploiement) — il téléchargeait jusqu'à 8 flux GTFS d'un coup, sans
// aucune pause, y compris en concurrence avec une recherche réelle en cours. Le dernier test ci-dessous
// garde une trace de ce retrait : il doit rester sans prefetch tant qu'il n'est pas réintroduit, pacé
// correctement.
const test=require('node:test');
const assert=require('node:assert/strict');
const H=require('../transport-mission-hub.js');

const nationalRoot={CPNationalGTFSJourneys:{loadAndSearch:async()=>({journeys:[]})}};

test('national_* prefetch() télécharge resource.url via le fetcher fourni',async()=>{
 const calls=[];
 const fetcher=async url=>{calls.push(url);return {ok:true,arrayBuffer:async()=>new ArrayBuffer(4)};};
 const providers=H.makeProviders(nationalRoot,{fetcher,nationalGTFSResources:{
  flixbus:{operator:'flixbus',url:'https://example.org/data/gtfs/national-flixbus-aura.zip',fallbackUrls:['https://example.org/fallback/national-flixbus-aura.zip']}
 }});
 assert.ok(providers.national_flixbus,'le moteur national_flixbus doit exister');
 assert.equal(typeof providers.national_flixbus.prefetch,'function');
 const ok=await providers.national_flixbus.prefetch();
 assert.equal(ok,true);
 assert.deepEqual(calls,['https://example.org/data/gtfs/national-flixbus-aura.zip']);
});

test('national_* prefetch() passe aux fallbackUrls si la première adresse échoue',async()=>{
 const calls=[];
 const fetcher=async url=>{
  calls.push(url);
  if(url.includes('/data/gtfs/'))throw new Error('réseau indisponible');
  return {ok:true,arrayBuffer:async()=>new ArrayBuffer(4)};
 };
 const providers=H.makeProviders(nationalRoot,{fetcher,nationalGTFSResources:{
  sncf:{operator:'sncf',url:'https://example.org/data/gtfs/national-sncf-aura.zip',fallbackUrls:['https://example.org/secours/national-sncf-aura.zip']}
 }});
 const ok=await providers.national_sncf.prefetch();
 assert.equal(ok,true);
 assert.deepEqual(calls,['https://example.org/data/gtfs/national-sncf-aura.zip','https://example.org/secours/national-sncf-aura.zip']);
});

test('national_* prefetch() renvoie false sans lever si toutes les adresses échouent',async()=>{
 const fetcher=async()=>{throw new Error('réseau indisponible');};
 const providers=H.makeProviders(nationalRoot,{fetcher,nationalGTFSResources:{
  blablacarBus:{operator:'blablacarBus',url:'https://example.org/data/gtfs/national-blablacarBus-aura.zip',fallbackUrls:[]}
 }});
 const ok=await providers.national_blablacarBus.prefetch();
 assert.equal(ok,false);
});

test('local_correspondances n\'a pas de prefetch (retiré le 14/12 : trop lourd, non pacé)',()=>{
 const provider=H.makeProviders({CPGTFSLoader:require('../transport-gtfs-loader.js'),CPGTFSIndex:require('../transport-gtfs-index.js'),
  CPGTFSTime:require('../transport-gtfs-time.js'),CPGTFSFederation:require('../transport-gtfs-federation.js')},{fetcher:async()=>({ok:false})}).local_correspondances;
 assert.equal(provider.prefetch,undefined);
});
