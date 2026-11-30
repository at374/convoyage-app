const assert=require('node:assert/strict');
const g=require('../transport-gtfs-index.js');
const files={
'stops.txt':'stop_id,stop_name,stop_lat,stop_lon\nA,A,45,6\nB,B,45.01,6\n',
'routes.txt':'route_id,route_short_name\nR,Cable\n',
'trips.txt':'route_id,service_id,trip_id\nR,S,T\n',
'stop_times.txt':'trip_id,stop_id,stop_sequence,arrival_time,departure_time\nT,A,1,00:00:00,00:00:00\nT,B,2,00:08:00,00:08:00\n',
'calendar_dates.txt':'service_id,date,exception_type\nS,20261204,1\n',
'frequencies.txt':'trip_id,start_time,end_time,headway_secs,exact_times\nT,09:00:00,09:30:00,600,1\nT,10:00:00,11:00:00,600,0\n'};
const index=g.buildIndex(files),date='2026-12-04';
assert.deepEqual(g.directTrips(files,index,date,'A','B').map(x=>x.departure),['09:00:00','09:10:00','09:20:00']);
assert.equal(g.scheduledTrips(files,index,date).length,3);
assert.equal(g.directTrips(files,index,'2026-12-05','A','B').length,0);
const windows=g.intervalFrequencyTrips(files,index,date,'A','B');
assert.equal(windows.length,1);
assert.equal(g.estimateIntervalJourney(windows[0],36000).estimatedArrivalSeconds,37080);
assert.equal(g.estimateIntervalJourney(windows[0],39300),null);
assert.equal(g.estimateIntervalJourney(windows[0],36000).serviceConfirmed,false);
const legs=g.boundaryLegs(files,index,date,new Map([['A',true]]),new Map([['B',true]]));
assert.equal(legs.firstByStop.get('B').length,3);
assert.equal(legs.secondByStop.get('A').length,3);

const nearby=g.nearbyIntervalFrequencyTrips(files,index,date,{lat:45,lon:6},{lat:45.01,lon:6},100);
assert.equal(nearby.length,1);
assert.equal(nearby[0].from,'A');
assert.equal(nearby[0].to,'B');
assert.equal(nearby[0].walkingRouteConfirmed,false);
assert.equal(g.nearbyIntervalFrequencyTrips(files,index,'2026-12-05',{lat:45,lon:6},{lat:45.01,lon:6},100).length,0);

// Bounded generation preserves the original cadence and inclusive upper bound.
assert.deepEqual([...g.exactFrequencyTrips(index,'T',{minStartSeconds:32701,maxStartSeconds:33600})].map(x=>x.instanceStartSeconds),[33000,33600]);
assert.equal([...g.exactFrequencyTrips(index,'T',{minStartSeconds:34200})].length,0);
assert.equal([...g.exactFrequencyTrips(index,'T',{maxStartSeconds:32399})].length,0);

const origin={lat:45,lon:6},destination={lat:45.01,lon:6};
assert.deepEqual(g.nearbyDirectTrips(files,index,date,origin,destination,100,{clockSeconds:33000}).map(x=>x.departure),['09:10:00','09:20:00']);
assert.deepEqual(g.nearbyDirectTrips(files,index,date,origin,destination,100,{clockSeconds:33480,arriveBy:true}).map(x=>x.departure),['09:00:00','09:10:00']);
assert.equal(g.nearbyDirectTrips(files,index,date,origin,destination,100).length,3);
