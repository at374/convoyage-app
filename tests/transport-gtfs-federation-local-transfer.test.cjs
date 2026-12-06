const {test}=require('node:test');
const assert=require('node:assert/strict');
const g=require('../transport-gtfs-index.js');
const {crossNetworkTripsWithLocalTransfer}=require('../transport-gtfs-federation.js');

// 06/12/2026 (Laurent : « toutes les correspondances entre moyens de transport doit être possible et
// recherché ») : reproduit en miniature le cas réel Epagny Metz-Tessy → Annemasse. Le réseau local (Sibra)
// n'a AUCUNE ligne directe du point de départ réel vers le pôle d'échange : il faut 2 trajets internes
// (P → H → G) avant de pouvoir monter dans le train (réseau SNCF) qui part de G et rejoint la destination.
function localFeed(){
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
function otherFeed(){
 const files={
  'agency.txt':'agency_id,agency_name,agency_timezone\nSNCF,SNCF,Europe/Paris',
  'stops.txt':'stop_id,stop_name,stop_lat,stop_lon\nGare,Gare,45.9017,6.1219\nDest,Destination,46.1,6.25',
  'routes.txt':'route_id,agency_id,route_short_name\nTER,SNCF,TER',
  'trips.txt':'trip_id,route_id,service_id\nT,TER,S',
  'stop_times.txt':'trip_id,stop_id,stop_sequence,arrival_time,departure_time,pickup_type\n'
   +'T,Gare,1,07:10:00,07:10:00,0\nT,Dest,2,08:10:00,08:10:00,0',
  'calendar_dates.txt':'service_id,date,exception_type\nS,20261209,1'
 };
 return {files,index:g.buildIndex(files),source:{datasetId:'SNCF',network:'SNCF'}};
}
const origin={lat:45.925,lon:6.095},destination={lat:46.1,lon:6.25};
const window={earliestDeparture:'2026-12-09T05:00:00+01:00',latestArrival:'2026-12-09T09:00:00+01:00'};
const search=(options={})=>crossNetworkTripsWithLocalTransfer([localFeed(),otherFeed()],'2026-12-09',origin,destination,window,options);

test('chaîne un saut interne (bus→bus) avant la correspondance inter-réseaux vers un trajet direct',()=>{
 const result=search();
 assert.equal(result.searchTruncated,false);
 assert.equal(result.journeys.length,1);
 const row=result.journeys[0];
 assert.equal(row.legs.length,3);
 assert.equal(row.legs[0].tripId,'Bus25');assert.equal(row.legs[1].tripId,'Bus1');assert.equal(row.legs[2].tripId,'T');
 assert.equal(row.departure,'2026-12-09T05:00:00.000Z');assert.equal(row.arrival,'2026-12-09T07:10:00.000Z');
 assert.equal(row.transferKind,'local-then-nearby-stops');
 assert.ok(row.localTransferMinutes>0);assert.ok(row.transferMinutes>0);
 assert.equal(row.serviceConfirmed,false);assert.equal(row.priceEUR,null);
 // Chaque jambe doit porter son réseau réel, pour que l'appelant (transport-mission-hub.js,
 // transport-hub-local-worker.js) attache les bonnes URLs GTFS « Tous les horaires » par jambe.
 assert.equal(row.legs[0].networkId,'Sibra');assert.equal(row.legs[1].networkId,'Sibra');assert.equal(row.legs[2].networkId,'SNCF');
 assert.equal(row.networkId,'["Sibra","SNCF"]');
});

test('ordre des réseaux indifférent et reconnaît la variante côté destination (symétrique)',()=>{
 const reversed=crossNetworkTripsWithLocalTransfer([otherFeed(),localFeed()],'2026-12-09',origin,destination,window);
 assert.equal(reversed.journeys.length,1);
 assert.equal(reversed.journeys[0].legs.map(l=>l.tripId).join(','),'Bus25,Bus1,T');

 // Variante symétrique : l'AUTRE réseau part en direct de l'origine réelle jusqu'à un pôle d'échange, PUIS
 // le réseau local termine le trajet par 2 correspondances internes jusqu'à la destination réelle.
 const nearOrigin={lat:45.905,lon:6.125},stationHub={lat:46.08,lon:6.23},trueDest={lat:46.1,lon:6.25};
 const directFiles={
  'agency.txt':'agency_id,agency_name,agency_timezone\nSNCF,SNCF,Europe/Paris',
  'stops.txt':'stop_id,stop_name,stop_lat,stop_lon\nNearOrigin,NearOrigin,'+nearOrigin.lat+','+nearOrigin.lon
   +'\nStationHub,StationHub,'+stationHub.lat+','+stationHub.lon,
  'routes.txt':'route_id,agency_id,route_short_name\nTER2,SNCF,TER2',
  'trips.txt':'trip_id,route_id,service_id\nT2,TER2,S',
  'stop_times.txt':'trip_id,stop_id,stop_sequence,arrival_time,departure_time,pickup_type\n'
   +'T2,NearOrigin,1,07:20:00,07:20:00,0\nT2,StationHub,2,07:50:00,07:50:00,0',
  'calendar_dates.txt':'service_id,date,exception_type\nS,20261209,1'
 };
 const directFeed={files:directFiles,index:g.buildIndex(directFiles),source:{datasetId:'SNCF2',network:'SNCF'}};
 const destFiles={
  'agency.txt':'agency_id,agency_name,agency_timezone\nSibra,Sibra,Europe/Paris',
  'stops.txt':'stop_id,stop_name,stop_lat,stop_lon\nG2,G2,'+stationHub.lat+','+stationHub.lon
   +'\nH2,Relais,45.95,6.2\nD2,Arrivee,'+trueDest.lat+','+trueDest.lon,
  'routes.txt':'route_id,agency_id,route_short_name\nRA,Sibra,A\nRB,Sibra,B',
  'trips.txt':'trip_id,route_id,service_id\nBusA,RA,S\nBusB,RB,S',
  'stop_times.txt':'trip_id,stop_id,stop_sequence,arrival_time,departure_time,pickup_type\n'
   +'BusA,G2,1,08:00:00,08:00:00,0\nBusA,H2,2,08:10:00,08:10:00,0\n'
   +'BusB,H2,1,08:15:00,08:15:00,0\nBusB,D2,2,08:30:00,08:30:00,0',
  'calendar_dates.txt':'service_id,date,exception_type\nS,20261209,1'
 };
 const destLocal={files:destFiles,index:g.buildIndex(destFiles),source:{datasetId:'Sibra2',network:'Sibra'}};
 const result=crossNetworkTripsWithLocalTransfer([destLocal,directFeed],'2026-12-09',nearOrigin,trueDest,window);
 const match=result.journeys.find(j=>j.transferKind==='nearby-stops-then-local');
 assert.ok(match,'aucun trajet trouvé côté destination');
 assert.equal(match.legs.map(l=>l.tripId).join(','),'T2,BusA,BusB');
 assert.equal(match.arrival,'2026-12-09T07:30:00.000Z');
});

test('respecte les bornes (correspondance trop courte, trop longue, rayon local insuffisant)',()=>{
 assert.equal(search({minTransferMinutes:40}).journeys.length,0);
 assert.equal(search({maxWaitMinutes:5}).journeys.length,0);
 assert.equal(search({localTransferRadiusMeters:0.001}).journeys.length,0);
});

test('rejette les entrées invalides comme crossNetworkTrips',()=>{
 assert.throws(()=>crossNetworkTripsWithLocalTransfer([localFeed()],'2026-12-09',origin,destination,window),/Exactly two/);
 assert.throws(()=>crossNetworkTripsWithLocalTransfer([localFeed(),otherFeed()],'2026-12-09',{lat:999,lon:0},destination,window),/coordinates/);
 assert.throws(()=>crossNetworkTripsWithLocalTransfer([localFeed(),otherFeed()],'2026-12-09',origin,destination,null),/window/);
 assert.throws(()=>crossNetworkTripsWithLocalTransfer([localFeed(),otherFeed()],'2026-12-09',origin,destination,window,false),/options/);
});
