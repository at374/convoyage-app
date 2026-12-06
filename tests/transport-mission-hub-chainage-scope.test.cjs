// 06/12/2026 (Laurent : « je veux que tu résoud le trajet gare annemasse dont le car ter arrive à 08h10 » —
// « Correspondances entre réseaux (GTFS) : loaded is not defined », aucun trajet car+TER trouvé, alors que les
// autres moteurs (SNCF seul, etc.) renvoyaient bien des propositions) : le bloc chaînage à 3 réseaux
// (local départ → SNCF → local arrivée, ajouté le même jour) avait été placé APRÈS la fermeture du
// `if(rows===null){...}` (secours sans worker) dans transport-mission-hub.js, alors qu'il lit `loaded` et
// `netUrls`, tous deux déclarés par `const` À L'INTÉRIEUR de ce bloc. `const`/`let` sont à portée de BLOC en
// JS : une fois le bloc refermé, les deux noms n'existent plus DU TOUT, que la branche ait été prise ou non.
// Résultat : ce bloc plantait avec « ReferenceError: loaded is not defined » À CHAQUE appel (pas seulement
// quand le worker réussit), dès que CPGTFSFederation.crossNetworkTripsChained existe — ce qui explique que le
// moteur « Correspondances entre réseaux (GTFS) » était intégralement cassé depuis l'ajout du chaînage à 3
// réseaux, pendant que les moteurs qui ne l'utilisent pas (SNCF direct, etc.) continuaient de fonctionner.
// Reproduit ici en conditions quasi réelles (via makeProviders(), comme app.js l'utilise), avec un vrai
// CPGTFSFederation/CPGTFSIndex/CPGTFSTime (pas de mock) et un CPGTFSLoader simulé (pas de réseau) : sans la
// correction, ce test échoue avec exactement l'erreur de production ; avec la correction, il trouve le trajet
// chaîné bus → TER → bus.
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const H=require('../transport-mission-hub.js');
const g=require('../transport-gtfs-index.js');
const CPGTFSTime=require('../transport-gtfs-time.js');
const CPGTFSFederation=require('../transport-gtfs-federation.js');

// Mêmes fixtures que tests/transport-gtfs-federation-chained.test.cjs (chaînage à 3 réseaux), avec les
// identifiants réels du catalogue (transport-mission-hub.js : sibra, tac, sncf_ter) pour que pickFeeds() les
// sélectionne exactement comme en production.
function localOriginFeed(){
 const files={
  'agency.txt':'agency_id,agency_name,agency_timezone\nSibra,Sibra,Europe/Paris',
  'stops.txt':'stop_id,stop_name,stop_lat,stop_lon\n'
   +'P,Epagny,45.925,6.095\nH,Glaisins,45.92,6.08\nG,PresDeLaGare,45.9017,6.1219',
  'routes.txt':'route_id,agency_id,route_short_name\nR25,Sibra,25\nR1,Sibra,1',
  'trips.txt':'trip_id,route_id,service_id\nBus25,R25,S\nBus1,R1,S',
  'stop_times.txt':'trip_id,stop_id,stop_sequence,arrival_time,departure_time,pickup_type\n'
   +'Bus25,P,1,06:00:00,06:00:00,0\nBus25,H,2,06:20:00,06:20:00,0\n'
   +'Bus1,H,1,06:29:00,06:29:00,0\nBus1,G,2,06:47:00,06:47:00,0',
  'calendar_dates.txt':'service_id,date,exception_type\nS,20261209,1'
 };
 return {files,index:g.buildIndex(files),source:{datasetId:'sibra',network:'Sibra Annecy'}};
}
function throughFeed(){
 const files={
  'agency.txt':'agency_id,agency_name,agency_timezone\nSNCF,SNCF,Europe/Paris',
  'stops.txt':'stop_id,stop_name,stop_lat,stop_lon\nGare,Gare,45.9017,6.1219\nGare2,Gare2,46.19,6.13',
  'routes.txt':'route_id,agency_id,route_short_name\nTER,SNCF,TER',
  'trips.txt':'trip_id,route_id,service_id\nT,TER,S',
  'stop_times.txt':'trip_id,stop_id,stop_sequence,arrival_time,departure_time,pickup_type\n'
   +'T,Gare,1,07:10:00,07:10:00,0\nT,Gare2,2,08:10:00,08:10:00,0',
  'calendar_dates.txt':'service_id,date,exception_type\nS,20261209,1'
 };
 return {files,index:g.buildIndex(files),source:{datasetId:'sncf_ter',network:'SNCF (TER, TGV)'}};
}
function localDestinationFeed(){
 const files={
  'agency.txt':'agency_id,agency_name,agency_timezone\nTAC,TAC,Europe/Paris',
  'stops.txt':'stop_id,stop_name,stop_lat,stop_lon\n'
   +'G2,G2,46.19,6.13\nH2,Relais,46.2,6.145\nD,Arrivee,46.21,6.16',
  'routes.txt':'route_id,agency_id,route_short_name\nRA,TAC,A\nRB,TAC,B',
  'trips.txt':'trip_id,route_id,service_id\nBusA,RA,S\nBusB,RB,S',
  'stop_times.txt':'trip_id,stop_id,stop_sequence,arrival_time,departure_time,pickup_type\n'
   +'BusA,G2,1,08:20:00,08:20:00,0\nBusA,H2,2,08:30:00,08:30:00,0\n'
   +'BusB,H2,1,08:35:00,08:35:00,0\nBusB,D,2,08:50:00,08:50:00,0',
  'calendar_dates.txt':'service_id,date,exception_type\nS,20261209,1'
 };
 return {files,index:g.buildIndex(files),source:{datasetId:'tac',network:'TAC Annemasse'}};
}
const FEEDS={sibra:localOriginFeed,tac:localDestinationFeed,sncf_ter:throughFeed};

function makeFakeRoot(){
 return {
  // Pas de r.Worker ici (comme en Node) : canWorker() est faux, le secours sans worker tourne toujours —
  // c'est justement là que se trouvait le bug, indépendamment du résultat du worker en production.
  CPGTFSFederation,CPGTFSTime,CPGTFSIndex:g,
  CPGTFSLoader:{loadResource:async resource=>{
   const build=FEEDS[resource.datasetId];
   assert.ok(build,'réseau inattendu demandé : '+resource.datasetId);
   return build();
  }}
 };
}

// Mêmes coordonnées que le test de crossNetworkTripsChained (origine desservie par Sibra, destination par TAC,
// reliées par le TER Gare→Gare2 07h10→08h10 — même heure d'arrivée TER que le trajet réel rapporté par Laurent).
const from={lat:45.925,lon:6.095},to={lat:46.21,lon:6.16};
const task={label:'Aller',from,to,latestArrival:'2026-12-09T10:36:08.068+01:00'};

test('local_correspondances (chaînage à 3 réseaux) ne lève pas « loaded is not defined » et trouve le trajet bus→TER→bus',async()=>{
 const r=makeFakeRoot();
 const P=H.makeProviders(r,{});
 assert.ok(P.local_correspondances,'le moteur de correspondances doit être actif avec ce CPGTFSFederation simulé');
 assert.equal(P.local_correspondances.enabled(task),true);
 const rows=await P.local_correspondances.run(task);
 assert.ok(Array.isArray(rows),'run() doit renvoyer un tableau (pas lever ReferenceError: loaded is not defined)');
 const chained=rows.find(x=>x.legs?.map(l=>l.gtfsRaw?.tripId).join(',')==='Bus25,Bus1,T,BusA,BusB');
 assert.ok(chained,'le trajet chaîné bus → TER → bus doit être trouvé : '+JSON.stringify(rows.map(x=>x.legs?.map(l=>l.gtfsRaw?.tripId))));
 assert.equal(chained.legs.length,5);
 assert.equal(chained.legs[2].provider,'SNCF (TER, TGV)');
});
