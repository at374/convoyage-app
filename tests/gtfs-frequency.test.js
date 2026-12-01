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

/* Real archived GTFS regression: only use frequency records actually published. */
{
 const {execFileSync}=require('node:child_process');
 const path=require('node:path');
 const archives=['mreso-grenoble','mreso-gresivaudan','mreso-voironnais','navettes-tignes','navettes-val-disere'];
 let verified=null;
 for(const network of archives){
  const archive=path.join(__dirname,'../data/gtfs',network+'.zip');
  const names=execFileSync('unzip',['-Z1',archive],{encoding:'utf8'}).trim().split(/\r?\n/);
  const actual={};
  for(const file of ['stops.txt','routes.txt','trips.txt','stop_times.txt','calendar.txt','calendar_dates.txt','frequencies.txt']){
   const name=names.find(n=>n.split('/').pop()===file);
   if(name)actual[file]=execFileSync('unzip',['-p',archive,name],{encoding:'utf8',maxBuffer:128*1024*1024});
  }
  assert.ok(actual['frequencies.txt'],network+' contains frequencies.txt');
  const idx=g.buildIndex(actual);
  for(const [id] of idx.frequencyByTrip){
   const stops=idx.timesByTrip.get(id)||[];
   if(stops.length<2)continue;
   const from=stops[0].stop_id,to=stops[stops.length-1].stop_id;
   if(from===to)continue;
   for(let day=0;day<150;day++){
    const date=new Date(Date.UTC(2026,11,1+day)).toISOString().slice(0,10);
    const windows=g.intervalFrequencyTrips(actual,idx,date,from,to).filter(w=>w.tripId===id);
    if(!windows.length)continue;
    const w=windows[0],estimate=g.estimateIntervalJourney(w,w.departureWindowStartSeconds);
    if(!estimate)continue;
    assert.equal(estimate.serviceConfirmed,false);
    assert.equal(estimate.estimated,true);
    assert.equal(estimate.estimatedArrivalSeconds,estimate.estimatedDepartureSeconds+w.rideSeconds);
    verified={network,date,line:w.line,from:idx.stopById.get(from)?.stop_name,to:idx.stopById.get(to)?.stop_name,headwaySeconds:w.headwaySeconds};
    break;
   }
   if(verified)break;
  }
  if(verified)break;
 }
 assert.ok(verified,'at least one active real AURA interval trip in winter 2026–27');
 console.log('Official archived frequency regression:',JSON.stringify(verified));
}
