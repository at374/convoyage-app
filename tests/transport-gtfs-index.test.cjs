const assert=require('node:assert/strict');
const {parseCSV,activeServices,buildIndex,scheduledTrips,directTrips,transferTrips,nearbyStops,nearbyDirectTrips}=require('../transport-gtfs-index.js');
assert.deepEqual(parseCSV('id,name\n1,"Annecy, Gare"\n2,"Stop ""A"""\n'),[
 {id:'1',name:'Annecy, Gare'},{id:'2',name:'Stop "A"'}]);
assert.deepEqual(parseCSV(''),[]);
assert.throws(()=>parseCSV('a\n"unfinished'),/Unclosed/);
const index=buildIndex({
 'stops.txt':'stop_id,stop_name\nS1,Annecy\nS2,Albertville\n',
 'routes.txt':'route_id,route_short_name\nR1,Y51\n',
 'trips.txt':'route_id,service_id,trip_id\nR1,WK,T1\n',
 'stop_times.txt':'trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT1,11:48:00,11:48:00,S2,2\nT1,10:30:00,10:30:00,S1,1\n'
});
assert.equal(index.counts.stops,2);
assert.equal(index.counts.routes,1);
assert.equal(index.counts.trips,1);
assert.equal(index.timesByTrip.get('T1')[0].stop_id,'S1');
assert.equal(index.timesByTrip.get('T1')[1].stop_id,'S2');
assert.equal(index.serviceConfirmed,false);
const calendar={
 'calendar.txt':'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWK,1,1,1,1,1,0,0,20261001,20261031\n',
 'calendar_dates.txt':'service_id,date,exception_type\nWK,20261030,2\nSPECIAL,20261031,1\n'
};
assert.equal(activeServices(calendar,'2026-10-29').has('WK'),true);
assert.equal(activeServices(calendar,'2026-10-30').has('WK'),false);
assert.equal(activeServices(calendar,'2026-10-31').has('SPECIAL'),true);
assert.equal(activeServices(calendar,'2026-11-02').has('WK'),false);
assert.throws(()=>activeServices(calendar,'2026-02-30'),/Invalid service date/);
const dated=scheduledTrips(calendar,index,'2026-10-29');
assert.equal(dated.length,1);
assert.equal(dated[0].line,'Y51');
assert.equal(dated[0].stops[1].arrival,'11:48:00');
assert.equal(dated[0].serviceConfirmed,false);
assert.equal(scheduledTrips(calendar,index,'2026-10-30').length,0);
const direct=directTrips(calendar,index,'2026-10-29','S1','S2');
assert.equal(direct.length,1);
assert.equal(direct[0].departure,'10:30:00');
assert.equal(direct[0].arrival,'11:48:00');
assert.equal(direct[0].serviceConfirmed,false);
assert.equal(direct[0].priceEUR,null);
assert.equal(directTrips(calendar,index,'2026-10-29','S2','S1').length,0);
assert.equal(directTrips(calendar,index,'2026-10-30','S1','S2').length,0);
const connectionFiles={
 'stops.txt':'stop_id,stop_name\nA,Annecy\nB,Chambery\nC,Grenoble\n',
 'routes.txt':'route_id,route_short_name\nR1,L1\nR2,L2\n',
 'trips.txt':'route_id,service_id,trip_id\nR1,WK,T1\nR2,WK,T2\n',
 'stop_times.txt':'trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT1,09:00:00,09:00:00,A,1\nT1,10:00:00,10:00:00,B,2\nT2,10:08:00,10:08:00,B,1\nT2,11:00:00,11:00:00,C,2\n'
};
const transfers=transferTrips(calendar,buildIndex(connectionFiles),'2026-10-29','A','C',5);
assert.equal(transfers.length,1);
assert.equal(transfers[0].transferStopId,'B');
assert.equal(transfers[0].legs.length,2);
assert.equal(transfers[0].serviceConfirmed,false);
assert.equal(transferTrips(calendar,buildIndex(connectionFiles),'2026-10-29','A','C',10).length,0);
assert.equal(transferTrips(calendar,buildIndex(connectionFiles),'2026-10-30','A','C',5).length,0);
const geo=buildIndex({
 'stops.txt':'stop_id,stop_name,stop_lat,stop_lon\nA,Annecy Gare,45.901,6.122\nB,Loin,46.500,6.900\n',
 'routes.txt':'route_id,route_short_name\n',
 'trips.txt':'trip_id,route_id\n',
 'stop_times.txt':'trip_id,stop_id,stop_sequence\n'
});
const close=nearbyStops(geo,45.901,6.122,500);
assert.equal(close.length,1);
assert.equal(close[0].stopId,'A');
assert.equal(close[0].distanceMeters,0);
assert.equal(close[0].accessVerified,false);
assert.equal(nearbyStops(geo,999,6.122).length,0);
const doorFiles={
 'stops.txt':'stop_id,stop_name,stop_lat,stop_lon\nS1,Annecy,45.901,6.122\nS2,Albertville,45.675,6.390\n',
 'routes.txt':'route_id,route_short_name\nR1,Y51\n',
 'trips.txt':'route_id,service_id,trip_id\nR1,WK,T1\n',
 'stop_times.txt':'trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT1,10:30:00,10:30:00,S1,1\nT1,11:48:00,11:48:00,S2,2\n'
};
const doorIndex=buildIndex(doorFiles);
const nearby=nearbyDirectTrips(calendar,doorIndex,'2026-10-29',
 {lat:45.901,lon:6.122},{lat:45.675,lon:6.390});
assert.equal(nearby.length,1);
assert.equal(nearby[0].line,'Y51');
assert.equal(nearby[0].accessVerified,false);
assert.equal(nearby[0].serviceConfirmed,false);
assert.equal(nearbyDirectTrips(calendar,doorIndex,'2026-10-30',
 {lat:45.901,lon:6.122},{lat:45.675,lon:6.390}).length,0);
console.log('GTFS index: 42 assertions passed');

{ // direction (terminus) fournie pour chaque course
 const files={'stops.txt':'stop_id,stop_name,stop_lat,stop_lon\nA,Gare,45.0,5.0\nB,Mairie,45.01,5.01\nC,Hôpital,45.02,5.02\n',
  'routes.txt':'route_id,route_short_name\nR1,21\n','trips.txt':'route_id,service_id,trip_id,trip_headsign\nR1,S,T1,\nR1,S,T2,Direction_Plateau\n',
  'calendar.txt':'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nS,1,1,1,1,1,1,1,20260101,20271231\n',
  'stop_times.txt':'trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT1,08:00:00,08:00:00,A,1\nT1,08:10:00,08:10:00,B,2\nT1,08:20:00,08:20:00,C,3\nT2,09:00:00,09:00:00,A,1\nT2,09:10:00,09:10:00,B,2\n'};
 const index=buildIndex(files);const trips=scheduledTrips(files,index,'2026-11-19');
 const by=Object.fromEntries(trips.map(t=>[t.tripId,t.headsign]));
 assert.equal(by.T1,'Hôpital');assert.equal(by.T2,'Direction_Plateau');
 assert.equal(trips.find(t=>t.tripId==='T2').terminus,'Mairie');
}

{
 const stations=[
  ['south','-0.01','179.999'],['north','0.01','179.999'],
  ['opposite','0','-179.999'],['far','0.10','179.999'],
  ['invalid','95','179.999']
 ];
 const entries=new Map(stations.map(([id,lat,lon])=>[id,{stop_id:id,stop_lat:lat,stop_lon:lon}]));
 const index={stopById:entries};
 const nearby=nearbyStops(index,0,179.999,1200);
 assert.deepEqual(nearby.map(stop=>stop.stopId),['opposite','south','north']);
 nearby[0].name='changed';
 assert.equal(nearbyStops(index,0,179.999,1200)[0].name,'');
 assert.deepEqual(nearbyStops(index,0,179.999,500).map(stop=>stop.stopId),['opposite']);
}

const specialHeader=parseCSV('__proto__,name,name\nvalue,first,last')[0];
assert.equal(Object.getPrototypeOf(specialHeader),Object.prototype);
assert.equal(Object.hasOwn(specialHeader,'__proto__'),true);
assert.equal(specialHeader.__proto__,'value');
assert.equal(specialHeader.name,'last');

{
 const files={'calendar_dates.txt':'service_id,date,exception_type\nA,20261127,1\nA,20261128,2\nB,20261128,1'};
 const first=activeServices(files,'2026-11-27');
 first.add('modified');
 assert.deepEqual([...activeServices(files,'2026-11-27')],['A']);
 assert.deepEqual([...activeServices(files,'2026-11-28')],['B']);
 files['calendar_dates.txt']='service_id,date,exception_type\nC,20261127,1';
 assert.deepEqual([...activeServices(files,'2026-11-27')],['C']);
}

{
 const files={...calendar};
 const sameIndex=buildIndex(connectionFiles);
 const count=()=>transferTrips(files,sameIndex,'2026-10-29','A','C',5).length;
 assert.equal(count(),1);
 files['transfers.txt']='from_stop_id,to_stop_id,transfer_type\n,,3';
 assert.equal(count(),0);
 assert.equal(count(),0);
 delete files['transfers.txt'];
 assert.equal(count(),1);
}

{
 const {nearbyTransferTrips,boundaryLegs}=require('../transport-gtfs-index.js');
 const oneSide=buildIndex({...connectionFiles,'stops.txt':
  'stop_id,stop_name,stop_lat,stop_lon\nA,Annecy,45.9,6.12\nB,Chambery,45.57,5.92\nC,Grenoble,45.19,5.72\n'});
 const day='2026-10-29';
 for(const [from,to] of [[{lat:45.9,lon:6.12},{lat:48.85,lon:2.35}],
                        [{lat:48.85,lon:2.35},{lat:45.19,lon:5.72}]]){
  assert.deepEqual(nearbyTransferTrips(calendar,oneSide,day,from,to),{journeys:[],searchTruncated:false});
 }
 const boundary=boundaryLegs(calendar,oneSide,day,new Map([['A',true]]),new Map());
 assert.equal(boundary.firstByStop.get('B')[0].tripId,'T1');
}


{
 const {frequencyWindows,nearbyFrequencyWindows}=require('../transport-gtfs-index.js');
 const files={
  'stops.txt':'stop_id,stop_name,stop_lat,stop_lon\nA,Base,45,6\nB,Milieu,45.01,6.01\nC,Sommet,45.02,6.02',
  'routes.txt':'route_id,route_short_name,route_type\nR,Cable,6',
  'trips.txt':'route_id,service_id,trip_id\nR,S,T\nR,S,E',
  'stop_times.txt':'trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT,00:00:00,00:00:00,A,1\nT,00:05:00,00:05:00,B,2\nT,00:12:00,00:12:00,C,3\nE,00:00:00,00:00:00,A,1\nE,00:05:00,00:05:00,C,2',
  'calendar_dates.txt':'service_id,date,exception_type\nS,20261204,1',
  'frequencies.txt':'trip_id,start_time,end_time,headway_secs,exact_times\nT,09:00:00,10:00:00,600,0\nE,11:00:00,11:30:00,600,1'
 };
 const idx=buildIndex(files),day='2026-12-04';
 const windows=frequencyWindows(files,idx,day,'B','C');
 assert.equal(windows.length,1);
 assert.equal(windows[0].windowStart,'09:05:00');
 assert.equal(windows[0].windowEndExclusive,'10:05:00');
 assert.equal(windows[0].estimatedRideSeconds,420);
 assert.equal(windows[0].headwaySeconds,600);
 assert.equal(windows[0].serviceConfirmed,false);
 assert.equal(windows[0].serviceScheduled,false);
 assert.equal(frequencyWindows(files,idx,'2026-12-03','B','C').length,0);
 assert.equal(frequencyWindows(files,idx,day,'C','B').length,0);
 assert.deepEqual(directTrips(files,idx,day,'A','C').map(t=>t.departure),['11:00:00','11:10:00','11:20:00']);
 assert.equal(nearbyFrequencyWindows(files,idx,day,{lat:45.01,lon:6.01},{lat:45.02,lon:6.02},100).length,1);
 assert.equal(nearbyFrequencyWindows(files,idx,day,{lat:46,lon:6},{lat:45.02,lon:6.02},100).length,0);
}


{
 const files={...doorFiles,'trips.txt':'route_id,service_id,trip_id,trip_headsign\nR1,WK,T1,S2\n'};
 for(const [label,expected] of [['S2','Albertville'],['Quay:unknown','Albertville'],['17984','Albertville'],['Direction_Plateau','Direction_Plateau']]){
  files['trips.txt']='route_id,service_id,trip_id,trip_headsign\nR1,WK,T1,'+label+'\n';
  const idx=buildIndex(files);
  const row=directTrips(calendar,idx,'2026-10-29','S1','S2')[0];
  assert.equal(row.headsign,expected);
  assert.equal(row.terminus,'Albertville');
  assert.equal(row.departure,'10:30:00');
  assert.equal(row.arrival,'11:48:00');
 }
}

{
 const files={...doorFiles,
 'stops.txt':'stop_id,stop_name,stop_lat,stop_lon,parent_station\nS1,Quay:123,45.901,6.122,P1\nP1,Annecy Gare Routière,45.902,6.123,\nS2,17984,45.675,6.390,P2\nP2,Albertville Gare,45.676,6.391,\nS3,Quay:unknown,45.8,6.2,\nS4,Mairie,45.81,6.21,P1\n',
 'trips.txt':'route_id,service_id,trip_id,trip_headsign\nR1,WK,T1,S2\n'};
 const idx=buildIndex(files);
 const row=directTrips(calendar,idx,'2026-10-29','S1','S2')[0];
 assert.equal(row.headsign,'Albertville Gare');
 assert.equal(row.terminus,'Albertville Gare');
 assert.equal(row.departure,'10:30:00');
 assert.equal(row.arrival,'11:48:00');
 const stop=nearbyStops(idx,45.901,6.122,1000).find(s=>s.stopId==='S1');
 assert.equal(stop.name,'Annecy Gare Routière');
 assert.equal(stop.lat,45.901);
 assert.equal(stop.lon,6.122);
 assert.equal(nearbyStops(idx,45.8,6.2,100).find(s=>s.stopId==='S3').name,'');
 assert.equal(nearbyStops(idx,45.81,6.21,100).find(s=>s.stopId==='S4').name,'Mairie');
}
assert.equal(nearby[0].uniqueBoarding,true);
const repeatedIndex=buildIndex({...doorFiles,'stop_times.txt':doorFiles['stop_times.txt']+
 'T1,12:10:00,12:10:00,S1,3\nT1,12:40:00,12:40:00,S2,4\n'});
const repeated=nearbyDirectTrips(calendar,repeatedIndex,'2026-10-29',
 {lat:45.901,lon:6.122},{lat:45.675,lon:6.390});
assert.equal(repeated.length,2);
assert.ok(repeated.every(row=>row.uniqueBoarding===false));
