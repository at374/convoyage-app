'use strict';
// The public GTFS timetable is independent of Mappy's commercial offer.
// It can corroborate an itinerary, but must never manufacture a verified fare.
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const path=require('node:path');
const {inspectRequestedMappyTrain}=require('./mappy-quote.cjs');
const {resolveStation}=require('./station-codes.cjs');
const {sameStation}=require('./mappy-match.cjs');
const stations=require('./stations-sncf.json');
const exec=promisify(execFile);
const MAX_AGE=3*3600000;
function selectUnresolvedOffer(offers,target,now){
 const found=(offers||[]).filter(o=>o.source==='mappy'&&o.cardCode===null&&
  Number.isSafeInteger(o.cents)&&o.cents>0&&Number.isFinite(o.observedAt)&&o.observedAt<=now&&now-o.observedAt<MAX_AGE&&
  o.origin===target.originCode&&o.destination===target.destinationCode&&
  sameStation(o.stationIdentity?.originUic,target.originUic)&&sameStation(o.stationIdentity?.destinationUic,target.destinationUic)&&
  o.departure===target.departure&&o.arrivalTime===target.arrivalTime&&o.connections===target.connections&&
  (!Array.isArray(o.via)||!o.via.length));
 if(!found.length||new Set(found.map(o=>o.cents)).size!==1)return null;
 return found.sort((a,b)=>b.observedAt-a.observedAt)[0];
}
function createGtfsObservation({archive=process.env.PRIX_GTFS_ARCHIVE,rows=stations,clock=Date.now,runner=async args=>{
 const {stdout}=await exec('python3',[path.join(__dirname,'gtfs-via.py'),archive,...args],{timeout:12000,maxBuffer:1024*1024});
 const line=stdout.split('\n').find(x=>x.startsWith('GTFS_VIA_RESULT '));
 return JSON.parse(line.slice('GTFS_VIA_RESULT '.length));
}}={}){
 const cache=new Map();
 let queue=Promise.resolve();
 return async function observe(offers,a){
  if(!archive)return null;
  const info=inspectRequestedMappyTrain(a,rows),t=info.target;
  const directCoach=t?.connections===0&&a.observationOnly===true;
  if(!t||(!directCoach&&t.connections!==1)||!/^\d{8}$/.test(t.originUic)||!/^\d{8}$/.test(t.destinationUic))return null;
  const offer=selectUnresolvedOffer(offers,t,clock());
  const via=directCoach?null:resolveStation(t.via[0],rows);
  if(!offer||(!directCoach&&(!via||!/^\d{8}$/.test(via.uic))))return null;
  // Only public station ids and a dated timetable cross this boundary.
  const args=[a.date,t.originUic,t.destinationUic,a.time,t.arrivalTime,...(a.observationOnly===true?['--include-coach']:[])],key=JSON.stringify(args);
  let entry=cache.get(key);
  if(!entry||clock()-entry.at>=MAX_AGE){
   if(cache.size>=100)cache.delete(cache.keys().next().value);
   const started=clock();
   const promise=queue.then(()=>clock()-started>15000?null:runner(args)).catch(()=>null);
   queue=promise.catch(()=>null);
   entry={at:started,promise};cache.set(key,entry);
   promise.then(x=>{if(!x&&cache.get(key)===entry)cache.delete(key);});
  }
  const x=await entry.promise;
  if(!x||(a.observationOnly===true&&x.scope!=='rail_and_coach')||x.source!=='SNCF GTFS theoretical timetable'||x.price_verified!==false||x.date!==a.date||x.origin_uic!==t.originUic||x.destination_uic!==t.destinationUic||x.departure!==a.time||x.arrival!==t.arrivalTime||
    !Array.isArray(x.candidates)||!Array.isArray(x.candidate_stations)||!Array.isArray(x.direct_trips)||clock()-offer.observedAt>=MAX_AGE)return null;
  if(directCoach){if(!x.direct_trips.length)return null;}
  else if(x.direct_trips.length||!x.candidates.some(c=>c.via_uic===via.uic)||!x.candidate_stations.includes(via.uic))return null;
  // Deliberately incompatible with validMappyQuote(): no cents/source fields.
  return {kind:'mappy_timetable_observation',observedCents:offer.cents,observedAt:offer.observedAt,
   origin:info.from.name,destination:info.to.name,date:a.date,departure:a.time,arrival:t.arrivalTime,
   requestedVia:directCoach?null:via.name,viaStatus:directCoach?'direct_timetable':x.candidate_stations.length===1?'correlated_unique':'ambiguous',
   candidateStations:directCoach?[]:x.candidate_stations.map(u=>rows.find(r=>sameStation(r.uic,u))?.name||u),
   modeUnconfirmed:a.observationOnly===true,priceVerified:false};
 };
}
module.exports={createGtfsObservation,selectUnresolvedOffer};
