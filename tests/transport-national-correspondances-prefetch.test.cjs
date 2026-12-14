'use strict';
// 14/12/2026 (Laurent : « BlaBlaCar Bus : erreur », « FlixBus : erreur », « worker de calcul en échec
// 22 fois », toujours « délai fournisseur dépassé » malgré le correctif du jour sur l'empilement de
// budget) : ni les moteurs nationaux (national_*) ni les correspondances (local_correspondances)
// n'avaient de préchargement (contrairement aux réseaux locaux, local_*) — preparerTransports() (app.js)
// ne leur en proposait d'ailleurs aucun non plus. Ce fichier couvre les prefetch() ajoutés aux deux pour
// que le flux GTFS soit déjà en cache (cp-gtfs-zips) avant la recherche réelle, au lieu d'être
// téléchargé en direct pendant celle-ci sur une connexion lente.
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

test('local_correspondances.prefetch(task) télécharge les réseaux que la recherche réelle utiliserait',async()=>{
 const fs=require('node:fs'),path=require('node:path');
 const L=require('../transport-gtfs-loader.js'),G=require('../transport-gtfs-index.js');
 const A={lat:45.902047,lon:6.121826},V={lat:45.164081,lon:6.427617};
 const requested=new Set();
 const fetcher=async url=>{
  const file=url.split('/').pop();
  requested.add(file);
  if(!['national-sncf-aura.zip','savoie-s40.zip'].includes(file))return {ok:false};
  return {ok:true,arrayBuffer:async()=>fs.readFileSync(path.join(__dirname,'../data/gtfs',file)).buffer};
 };
 const provider=H.makeProviders({CPGTFSLoader:L,CPGTFSIndex:G,CPGTFSTime:require('../transport-gtfs-time.js'),CPGTFSFederation:require('../transport-gtfs-federation.js')},{fetcher}).local_correspondances;
 assert.equal(typeof provider.prefetch,'function');
 const task={label:'Aller',from:A,to:V,walkMaxMeters:3000,latestArrival:'2026-12-16T10:45:00+01:00',marginMinutes:5};
 const ok=await provider.prefetch(task);
 assert.equal(ok,true);
 // Les mêmes réseaux que ceux réellement trouvés par la recherche (test "S40 · recherche Annecy –
 // Valloire…" ci-dessus dans transport-mission-hub.test.cjs : SNCF + savoie-s40) doivent avoir été
 // demandés par le prefetch, avant toute recherche réelle.
 assert.ok(requested.has('savoie-s40.zip'),'savoie-s40.zip aurait dû être préchargé');
 assert.ok(requested.has('national-sncf-aura.zip'),'national-sncf-aura.zip aurait dû être préchargé');
});

test('local_correspondances.prefetch() sans tâche ne lève pas et ne fait aucun appel réseau',async()=>{
 const calls=[];
 const fetcher=async url=>{calls.push(url);return {ok:true,arrayBuffer:async()=>new ArrayBuffer(4)};};
 const provider=H.makeProviders({CPGTFSLoader:require('../transport-gtfs-loader.js'),CPGTFSIndex:require('../transport-gtfs-index.js'),
  CPGTFSTime:require('../transport-gtfs-time.js'),CPGTFSFederation:require('../transport-gtfs-federation.js')},{fetcher}).local_correspondances;
 const ok=await provider.prefetch();
 assert.equal(ok,false);
 assert.deepEqual(calls,[]);
});
