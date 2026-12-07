const {test}=require('node:test');
const assert=require('node:assert/strict');
const g=require('../transport-gtfs-index.js');
const {crossNetworkTripsChained}=require('../transport-gtfs-federation.js');

// 06/12/2026 (Laurent : « Veux-tu que j'étende la fonctionnalité pour gérer ce chaînage à 3 réseaux (local
// départ → nationale → local arrivée), au lieu d'un seul côté comme actuellement ? » — oui) : reproduit en
// miniature le cas réel à 3 réseaux — ni le départ ni l'arrivée réels ne sont desservis par le réseau national
// (gare), mais chacun est relié à SON PROPRE pôle d'échange par SON PROPRE réseau de bus local, les deux pôles
// étant reliés entre eux par le réseau national.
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
 return {files,index:g.buildIndex(files),source:{datasetId:'Sibra',network:'Sibra'}};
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
 return {files,index:g.buildIndex(files),source:{datasetId:'SNCF',network:'SNCF'}};
}
// Through network with NO direct trip between the two hub sets — only a transfer (Gare -> Mid -> Gare2),
// to exercise the transferCandidates (kind:'transfer') branch of the through stage.
function throughFeedWithTransfer(){
 const files={
  'agency.txt':'agency_id,agency_name,agency_timezone\nSNCF,SNCF,Europe/Paris',
  'stops.txt':'stop_id,stop_name,stop_lat,stop_lon\n'
   +'Gare,Gare,45.9017,6.1219\nMid,Mid,46.0,6.17\nGare2,Gare2,46.19,6.13',
  'routes.txt':'route_id,agency_id,route_short_name\nTERA,SNCF,TERA\nTERB,SNCF,TERB',
  'trips.txt':'trip_id,route_id,service_id\nTA,TERA,S\nTB,TERB,S',
  'stop_times.txt':'trip_id,stop_id,stop_sequence,arrival_time,departure_time,pickup_type\n'
   +'TA,Gare,1,07:10:00,07:10:00,0\nTA,Mid,2,07:35:00,07:35:00,0\n'
   +'TB,Mid,1,07:40:00,07:40:00,0\nTB,Gare2,2,08:05:00,08:05:00,0',
  'calendar_dates.txt':'service_id,date,exception_type\nS,20261209,1'
 };
 return {files,index:g.buildIndex(files),source:{datasetId:'SNCF',network:'SNCF'}};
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
 return {files,index:g.buildIndex(files),source:{datasetId:'TAC',network:'TAC Annemasse'}};
}
// Gare2 (46.19,6.13) doit être à moins de localTransferRadiusMeters (5 km par défaut) de `destination`,
// pour que le pôle d'échange national soit bien trouvé côté arrivée (symétrique de hubsA côté départ).
const origin={lat:45.925,lon:6.095},destination={lat:46.21,lon:6.16};
const window={earliestDeparture:'2026-12-09T05:00:00+01:00',latestArrival:'2026-12-09T10:00:00+01:00'};
const search=(options={})=>crossNetworkTripsChained(
 [localOriginFeed(),throughFeed(),localDestinationFeed()],'2026-12-09',origin,destination,window,options);

test('chaîne saut local départ (bus→bus) → trajet national direct → saut local arrivée (bus→bus)',()=>{
 const result=search();
 assert.equal(result.searchTruncated,false);
 assert.equal(result.journeys.length,1);
 const row=result.journeys[0];
 assert.equal(row.legs.length,5);
 assert.equal(row.legs.map(l=>l.tripId).join(','),'Bus25,Bus1,T,BusA,BusB');
 assert.equal(row.departure,'2026-12-09T05:00:00.000Z');
 assert.equal(row.arrival,'2026-12-09T07:50:00.000Z');
 assert.equal(row.transferKind,'local-then-through-then-local');
 assert.equal(row.throughTransferKind,'direct');
 assert.ok(row.localOriginTransferMinutes>0);
 assert.ok(row.localDestinationTransferMinutes>0);
 assert.ok(row.waitBeforeThroughMinutes>0);
 assert.ok(row.waitAfterThroughMinutes>0);
 assert.equal(row.serviceConfirmed,false);assert.equal(row.priceEUR,null);
 // Chaque jambe porte son réseau réel (3 réseaux distincts), pour les URLs "Tous les horaires" par jambe.
 assert.equal(row.legs[0].networkId,'Sibra');assert.equal(row.legs[1].networkId,'Sibra');
 assert.equal(row.legs[2].networkId,'SNCF');
 assert.equal(row.legs[3].networkId,'TAC');assert.equal(row.legs[4].networkId,'TAC');
 assert.equal(row.networkId,'["Sibra","SNCF","TAC"]');
 assert.equal(row.network,'Sibra → SNCF → TAC Annemasse');
});

test('accepte aussi un trajet national avec une correspondance interne (pas seulement direct)',()=>{
 const result=crossNetworkTripsChained(
  [localOriginFeed(),throughFeedWithTransfer(),localDestinationFeed()],'2026-12-09',origin,destination,window);
 assert.equal(result.journeys.length,1);
 const row=result.journeys[0];
 assert.equal(row.legs.map(l=>l.tripId).join(','),'Bus25,Bus1,TA,TB,BusA,BusB');
 assert.equal(row.throughTransferKind,'transfer');
 assert.equal(row.arrival,'2026-12-09T07:50:00.000Z');
});

test('respecte les bornes (correspondance trop courte, trop longue, rayon local insuffisant)',()=>{
 assert.equal(search({minTransferMinutes:40}).journeys.length,0);
 assert.equal(search({maxWaitMinutes:5}).journeys.length,0);
 assert.equal(search({localTransferRadiusMeters:0.001}).journeys.length,0);
});

// 06/12/2026 (Laurent : « il n y a toujours pas dans les trajets le train qui arrive à 08h10 à la gare
// d'annemasse » — un trajet local d'arrivée valide disparaissait du chaînage dès qu'il existait, au même
// arrêt, PLUS de combinaisons locales distinctes que `maxLocalCandidates` (4 par défaut) et que les
// premières par ordre de départ dans la journée n'étaient PAS compatibles avec l'horaire du trajet national
// retenu. Reproduit ici : 4 combinaisons locales d'arrivée (bus→bus) partent largement AVANT le train
// (06h00/06h30/07h00/07h30, donc hors bornes), et UNE SEULE, plus tardive (08h20), est réellement compatible
// avec l'arrivée du train à 08h10 — mais `.slice(0,maxLocalCandidates)` appliqué par date de départ, AVANT
// tout filtrage par rapport au trajet national, ne retenait que les 4 premières et perdait la bonne.
function localDestinationFeedManyEarly(){
 const files={
  'agency.txt':'agency_id,agency_name,agency_timezone\nTAC,TAC,Europe/Paris',
  'stops.txt':'stop_id,stop_name,stop_lat,stop_lon\n'
   +'G2,G2,46.19,6.13\nH2,Relais,46.2,6.145\nD,Arrivee,46.21,6.16',
  'routes.txt':'route_id,agency_id,route_short_name\n'
   +'RA1,TAC,A1\nRB1,TAC,B1\nRA2,TAC,A2\nRB2,TAC,B2\nRA3,TAC,A3\nRB3,TAC,B3\n'
   +'RA4,TAC,A4\nRB4,TAC,B4\nRA,TAC,A\nRB,TAC,B',
  'trips.txt':'trip_id,route_id,service_id\n'
   +'BusA1,RA1,S\nBusB1,RB1,S\nBusA2,RA2,S\nBusB2,RB2,S\n'
   +'BusA3,RA3,S\nBusB3,RB3,S\nBusA4,RA4,S\nBusB4,RB4,S\nBusA,RA,S\nBusB,RB,S',
  'stop_times.txt':'trip_id,stop_id,stop_sequence,arrival_time,departure_time,pickup_type\n'
   +'BusA1,G2,1,06:00:00,06:00:00,0\nBusA1,H2,2,06:10:00,06:10:00,0\n'
   +'BusB1,H2,1,06:16:00,06:16:00,0\nBusB1,D,2,06:30:00,06:30:00,0\n'
   +'BusA2,G2,1,06:30:00,06:30:00,0\nBusA2,H2,2,06:40:00,06:40:00,0\n'
   +'BusB2,H2,1,06:46:00,06:46:00,0\nBusB2,D,2,07:00:00,07:00:00,0\n'
   +'BusA3,G2,1,07:00:00,07:00:00,0\nBusA3,H2,2,07:10:00,07:10:00,0\n'
   +'BusB3,H2,1,07:16:00,07:16:00,0\nBusB3,D,2,07:30:00,07:30:00,0\n'
   +'BusA4,G2,1,07:30:00,07:30:00,0\nBusA4,H2,2,07:40:00,07:40:00,0\n'
   +'BusB4,H2,1,07:46:00,07:46:00,0\nBusB4,D,2,08:00:00,08:00:00,0\n'
   +'BusA,G2,1,08:20:00,08:20:00,0\nBusA,H2,2,08:30:00,08:30:00,0\n'
   +'BusB,H2,1,08:35:00,08:35:00,0\nBusB,D,2,08:50:00,08:50:00,0',
  'calendar_dates.txt':'service_id,date,exception_type\nS,20261209,1'
 };
 return {files,index:g.buildIndex(files),source:{datasetId:'TAC',network:'TAC Annemasse'}};
}

test('ne perd pas une combinaison locale d\'arrivée tardive mais valide au profit de combinaisons locales plus précoces mais incompatibles',()=>{
 const result=crossNetworkTripsChained(
  [localOriginFeed(),throughFeed(),localDestinationFeedManyEarly()],'2026-12-09',origin,destination,window);
 assert.equal(result.journeys.length,1);
 const row=result.journeys[0];
 assert.equal(row.legs.map(l=>l.tripId).join(','),'Bus25,Bus1,T,BusA,BusB');
 assert.equal(row.arrival,'2026-12-09T07:50:00.000Z');
});

// 06/12/2026 (Laurent, 3e demande : « tu dois me trouver ce trajet » — le car TER arrivant à 08h10 gare
// d'Annemasse, PUIS le bus TAC local — train et bus programmés au MÊME horaire GTFS, arrêts à quelques
// dizaines de mètres l'un de l'autre) : exiger strictement minTransferMinutes (5 min par défaut) entre
// l'arrivée du trajet traversant et le départ de la correspondance locale rejetait purement et simplement
// toute correspondance « horaire à horaire » (0 min d'attente affichée), alors que ces correspondances
// existent réellement dans les référentiels GTFS français pour des arrêts très proches. On ne les rejette
// plus : elles sont conservées et marquées tightOriginTransfer/tightDestinationTransfer avec leur délai réel,
// pour que l'appli les affiche avec un avertissement plutôt que de les faire disparaître silencieusement.
function localDestinationFeedSameMinute(){
 const files={
  'agency.txt':'agency_id,agency_name,agency_timezone\nTAC,TAC,Europe/Paris',
  'stops.txt':'stop_id,stop_name,stop_lat,stop_lon\n'
   +'G2,G2,46.19,6.13\nH2,Relais,46.2,6.145\nD,Arrivee,46.21,6.16',
  'routes.txt':'route_id,agency_id,route_short_name\nRA,TAC,A\nRB,TAC,B',
  'trips.txt':'trip_id,route_id,service_id\nBusA,RA,S\nBusB,RB,S',
  'stop_times.txt':'trip_id,stop_id,stop_sequence,arrival_time,departure_time,pickup_type\n'
   +'BusA,G2,1,08:10:00,08:10:00,0\nBusA,H2,2,08:20:00,08:20:00,0\n'
   +'BusB,H2,1,08:25:00,08:25:00,0\nBusB,D,2,08:40:00,08:40:00,0',
  'calendar_dates.txt':'service_id,date,exception_type\nS,20261209,1'
 };
 return {files,index:g.buildIndex(files),source:{datasetId:'TAC',network:'TAC Annemasse'}};
}
test('conserve, en la signalant, une correspondance locale d\'arrivée au même horaire que le trajet traversant (0 min d\'attente)',()=>{
 const result=crossNetworkTripsChained(
  [localOriginFeed(),throughFeed(),localDestinationFeedSameMinute()],'2026-12-09',origin,destination,window);
 assert.equal(result.journeys.length,1);
 const row=result.journeys[0];
 assert.equal(row.legs.map(l=>l.tripId).join(','),'Bus25,Bus1,T,BusA,BusB');
 assert.equal(row.waitAfterThroughMinutes,0);
 assert.equal(row.tightDestinationTransfer,true);
 assert.equal(row.tightOriginTransfer,false);
});
function localDestinationFeedBusAlreadyGone(){
 const files={
  'agency.txt':'agency_id,agency_name,agency_timezone\nTAC,TAC,Europe/Paris',
  'stops.txt':'stop_id,stop_name,stop_lat,stop_lon\n'
   +'G2,G2,46.19,6.13\nH2,Relais,46.2,6.145\nD,Arrivee,46.21,6.16',
  'routes.txt':'route_id,agency_id,route_short_name\nRA,TAC,A\nRB,TAC,B',
  'trips.txt':'trip_id,route_id,service_id\nBusA,RA,S\nBusB,RB,S',
  'stop_times.txt':'trip_id,stop_id,stop_sequence,arrival_time,departure_time,pickup_type\n'
   +'BusA,G2,1,08:05:00,08:05:00,0\nBusA,H2,2,08:15:00,08:15:00,0\n'
   +'BusB,H2,1,08:20:00,08:20:00,0\nBusB,D,2,08:35:00,08:35:00,0',
  'calendar_dates.txt':'service_id,date,exception_type\nS,20261209,1'
 };
 return {files,index:g.buildIndex(files),source:{datasetId:'TAC',network:'TAC Annemasse'}};
}
test('écarte toujours une correspondance locale déjà partie avant l\'arrivée du trajet traversant (attente négative)',()=>{
 const result=crossNetworkTripsChained(
  [localOriginFeed(),throughFeed(),localDestinationFeedBusAlreadyGone()],'2026-12-09',origin,destination,window);
 assert.equal(result.journeys.length,0);
});

// 06/12/2026 (Laurent, 3e demande : « tu dois me trouver ce trajet » — cas réel : gare d'Annemasse → UN SEUL
// bus TAC (ligne T1) → destination, SANS changer de bus en route) : nearbyTransferTrips()/transferCandidates()
// ne renvoient QUE des combinaisons à deux trajets (une correspondance interne), jamais un trajet local à une
// seule jambe — ce cas disparaissait donc systématiquement, quel que soit minTransferMinutes. Reproduit ici :
// un seul bus (BusDirect) relie directement G2 (proche du pôle d'échange national) à D (proche de la vraie
// destination), sans aucun arrêt intermédiaire relié à un autre bus.
function localDestinationFeedDirectSingleLeg(){
 const files={
  'agency.txt':'agency_id,agency_name,agency_timezone\nTAC,TAC,Europe/Paris',
  'stops.txt':'stop_id,stop_name,stop_lat,stop_lon\nG2,G2,46.19,6.13\nD,Arrivee,46.21,6.16',
  'routes.txt':'route_id,agency_id,route_short_name\nRD,TAC,T1',
  'trips.txt':'trip_id,route_id,service_id\nBusDirect,RD,S',
  'stop_times.txt':'trip_id,stop_id,stop_sequence,arrival_time,departure_time,pickup_type\n'
   +'BusDirect,G2,1,08:10:00,08:10:00,0\nBusDirect,D,2,08:11:00,08:11:00,0',
  'calendar_dates.txt':'service_id,date,exception_type\nS,20261209,1'
 };
 return {files,index:g.buildIndex(files),source:{datasetId:'TAC',network:'TAC Annemasse'}};
}
test('trouve aussi une correspondance locale d\'arrivée à UNE SEULE jambe (un seul bus, sans correspondance interne)',()=>{
 const result=crossNetworkTripsChained(
  [localOriginFeed(),throughFeed(),localDestinationFeedDirectSingleLeg()],'2026-12-09',origin,destination,window);
 assert.equal(result.journeys.length,1);
 const row=result.journeys[0];
 assert.equal(row.legs.map(l=>l.tripId).join(','),'Bus25,Bus1,T,BusDirect');
 assert.equal(row.legs.length,4);
 assert.equal(row.arrival,'2026-12-09T07:11:00.000Z');
 assert.equal(row.waitAfterThroughMinutes,0);
 assert.equal(row.tightDestinationTransfer,true);
});

// Deux lignes TAC différentes qui partent à 08:15, après l'arrivée du TER doivent toutes les deux
// rester candidates après le TER d'Annecy : une déduplication par seule heure les écrasait.
function localDestinationFeedTwoLinesSameDeparture(){
 const files={
  'agency.txt':'agency_id,agency_name,agency_timezone\nTAC,TAC,Europe/Paris',
  'stops.txt':'stop_id,stop_name,stop_lat,stop_lon\nG2,G2,46.19,6.13\nD,Arrivee,46.21,6.16',
  'routes.txt':'route_id,agency_id,route_short_name\nRD1,TAC,T1\nRD2,TAC,4',
  'trips.txt':'trip_id,route_id,service_id\nBusT1,RD1,S\nBus4,RD2,S',
  'stop_times.txt':'trip_id,stop_id,stop_sequence,arrival_time,departure_time,pickup_type\n'
   +'BusT1,G2,1,08:15:00,08:15:00,0\nBusT1,D,2,08:21:00,08:21:00,0\n'
   +'Bus4,G2,1,08:15:00,08:15:00,0\nBus4,D,2,08:22:00,08:22:00,0',
  'calendar_dates.txt':'service_id,date,exception_type\nS,20261209,1'
 };
 return {files,index:g.buildIndex(files),source:{datasetId:'TAC',network:'TAC Annemasse'}};
}
test('conserve plusieurs lignes TAC partant à la même minute après le TER de 08h10',()=>{
 const result=crossNetworkTripsChained(
  [localOriginFeed(),throughFeed(),localDestinationFeedTwoLinesSameDeparture()],
  '2026-12-09',origin,destination,window);
 const local=result.journeys.map(row=>row.legs.at(-1).tripId);
 assert.deepEqual(local.sort(),['Bus4','BusT1']);
});

// Une même course peut desservir plusieurs arrêts proches de l'adresse finale.
// Le choix du meilleur arrêt doit être fait après le calcul de la marche réelle,
 // pas en supprimant les autres arrêts sur la seule heure de départ.
function localDestinationFeedSameVehicleTwoStops(){
 const files={
  'agency.txt':'agency_id,agency_name,agency_timezone\nTAC,TAC,Europe/Paris',
  'stops.txt':'stop_id,stop_name,stop_lat,stop_lon\nG2,G2,46.19,6.13\nD1,Arrivee proche 1,46.209,6.160\nD2,Arrivee proche 2,46.211,6.160',
  'routes.txt':'route_id,agency_id,route_short_name\nRD,TAC,T1',
  'trips.txt':'trip_id,route_id,service_id\nBusDirect,RD,S',
  'stop_times.txt':'trip_id,stop_id,stop_sequence,arrival_time,departure_time,pickup_type\n'
   +'BusDirect,G2,1,08:15:00,08:15:00,0\nBusDirect,D1,2,08:21:00,08:21:00,0\nBusDirect,D2,3,08:24:00,08:24:00,0',
  'calendar_dates.txt':'service_id,date,exception_type\nS,20261209,1'
 };
 return {files,index:g.buildIndex(files),source:{datasetId:'TAC',network:'TAC Annemasse'}};
}
test('conserve plusieurs arrêts de descente du même bus pour recalculer la marche finale',()=>{
 const result=crossNetworkTripsChained(
  [localOriginFeed(),throughFeed(),localDestinationFeedSameVehicleTwoStops()],
  '2026-12-09',origin,destination,window);
 const finalStops=result.journeys.map(row=>row.legs.at(-1).to).sort();
 assert.deepEqual(finalStops,['D1','D2']);
});

// Reproduction centrée sur la vraie adresse de mission (57 route de Thonon) et
// ses arrêts TAC proches : Résistance (T2) et Les Nants (5). Le TER arrive à
// Annemasse à 08:10 ; les deux bus locaux partent ensuite, et leurs courses
// doivent toutes deux rester visibles pour le calcul de marche jusqu'à l'adresse.
function localDestinationFeedForThonon(){
 const files={
  'agency.txt':'agency_id,agency_name,agency_timezone\nTAC,TAC,Europe/Paris',
  'stops.txt':'stop_id,stop_name,stop_lat,stop_lon\n'
   +'G2,Annemasse Gare,46.19868,6.23762\n'
   +'RES,Resistance,46.19659,6.25519\n'
   +'LN,Les Nants,46.19095,6.25762',
  'routes.txt':'route_id,agency_id,route_short_name\nR5,TAC,5\nRT2,TAC,T2',
  'trips.txt':'trip_id,route_id,service_id\nBus5,R5,S\nBusT2a,RT2,S\nBusT2b,RT2,S',
  'stop_times.txt':'trip_id,stop_id,stop_sequence,arrival_time,departure_time,pickup_type\n'
   +'BusT2a,G2,1,08:24:00,08:24:00,0\nBusT2a,RES,2,08:31:00,08:31:00,0\nBusT2b,G2,1,08:36:00,08:36:00,0\nBusT2b,RES,2,08:43:00,08:43:00,0\n'
   +'Bus5,G2,1,08:25:00,08:25:00,0\nBus5,LN,2,08:33:00,08:33:00,0',
  'calendar_dates.txt':'service_id,date,exception_type\nS,20261209,1'
 };
 return {files,index:g.buildIndex(files),source:{datasetId:'TAC',network:'TAC Annemasse'}};
}
test('mission 57 route de Thonon : conserve le bus T2 vers Résistance et le bus 5 vers Les Nants après le TER de 08h10',()=>{
 const arrival={lat:46.194099,lon:6.25664};
 const localOrigin=localOriginFeed(),through=throughFeed(),local=localDestinationFeedForThonon();
 // Pôles d'échange cohérents avec Annemasse Gare pour ce cas d'usage.
 through.index.stopById.get('Gare2').stop_lat='46.19868';
 through.index.stopById.get('Gare2').stop_lon='6.23762';
 const result=crossNetworkTripsChained(
  [localOrigin,through,local],'2026-12-09',origin,arrival,window,
  {transferRadiusMeters:3000});
 const localLines=new Set(result.journeys.map(row=>row.legs.at(-1).line));
 assert.ok(localLines.has('T2'),'T2 vers Résistance doit rester candidat');
 assert.ok(localLines.has('5'),'ligne 5 vers Les Nants doit rester candidate');
 const parisTime=value=>new Intl.DateTimeFormat('fr-FR',{
  timeZone:'Europe/Paris',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
 }).format(new Date(value));
 const t2Departures=[...new Set(result.journeys.filter(row=>row.legs.at(-1).line==='T2')
  .map(row=>parisTime(row.legs.at(-1).departure)))].sort();
 assert.deepEqual(t2Departures,['08:24','08:36'],
  'les deux courses T2 après le car de 08h10 doivent être conservées');
});

test('rejette les entrées invalides (3 réseaux distincts exigés, coordonnées, fenêtre, options)',()=>{
 assert.throws(()=>crossNetworkTripsChained([localOriginFeed(),throughFeed()],'2026-12-09',origin,destination,window),/Exactly three/);
 assert.throws(()=>crossNetworkTripsChained(
  [localOriginFeed(),throughFeed(),localOriginFeed()],'2026-12-09',origin,destination,window),/distinct/);
 assert.throws(()=>crossNetworkTripsChained(
  [localOriginFeed(),throughFeed(),localDestinationFeed()],'2026-12-09',{lat:999,lon:0},destination,window),/coordinates/);
 assert.throws(()=>crossNetworkTripsChained(
  [localOriginFeed(),throughFeed(),localDestinationFeed()],'2026-12-09',origin,destination,null),/window/);
 assert.throws(()=>crossNetworkTripsChained(
  [localOriginFeed(),throughFeed(),localDestinationFeed()],'2026-12-09',origin,destination,window,false),/options/);
});


function throughFeedManyVariants(){
 const feed=throughFeed();
 const extraStops=[];
 const extraTimes=[];
 // Plusieurs arrêts du même véhicule sont à portée des deux pôles.
 // Sans regroupement par trip_id, leurs combinaisons remplissent le plafond
 // maxThroughCandidates et masquent les courses suivantes de la matinée.
 for(let i=1;i<=5;i++){
  extraStops.push('A'+i+',Annecy pole '+i+','+(45.9017+i*0.00015)+','+(6.1219+i*0.00015));
  extraTimes.push('T,A'+i+','+(i+1)+',07:'+String(10+i).padStart(2,'0')+':00,07:'+String(10+i).padStart(2,'0')+':00,0');
 }
 for(let i=1;i<=5;i++){
  extraStops.push('B'+i+',Annemasse pole '+i+','+(46.19+i*0.00015)+','+(6.13+i*0.00015));
  extraTimes.push('T,B'+i+','+(i+6)+',08:'+String(10+i).padStart(2,'0')+':00,08:'+String(10+i).padStart(2,'0')+':00,0');
 }
 feed.files['stops.txt'] += '\\n'+extraStops.join('\\n');
 feed.files['stop_times.txt'] += '\\n'+extraTimes.join('\\n');
 feed.index=g.buildIndex(feed.files);
 return feed;
}
test('les variantes d’arrêts du même véhicule ne saturent pas le plafond avant les courses suivantes',()=>{
 const result=crossNetworkTripsChained(
  [localOriginFeed(),throughFeedManyVariants(),localDestinationFeed()],
  '2026-12-09',origin,destination,window,{maxThroughCandidates:2});
 assert.ok(result.journeys.length>0);
 const throughLegs=result.journeys.map(row=>row.legs.find(leg=>leg.tripId==='T')).filter(Boolean);
 assert.ok(throughLegs.length>0,'la course traversante doit rester disponible malgré ses nombreuses variantes');
 assert.equal(new Set(throughLegs.map(leg=>leg.tripId)).size,1,'une seule variante du même véhicule est retenue');
});
