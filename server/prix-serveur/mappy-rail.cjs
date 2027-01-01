'use strict';
const {resolveStation,stationDistance}=require('./station-codes.cjs');
const {sameStation,matchFareByUic}=require('./mappy-match.cjs');
const {stationPairQueries,searchMappy}=require('./mappy-search.cjs');
const stations=require('./stations-sncf.json');
const ACCESS_METERS=10000; // search radius, NOT a walk allowance
function publicPoint(p){
 const lat=p?.lat,lon=p?.lon??p?.lng;
 return typeof lat==='number'&&typeof lon==='number'&&Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<=90&&Math.abs(lon)<=180?{lat,lon}:null;
}
function parisParts(value){
 const ts=typeof value==='number'?value:Date.parse(value);
 if(!Number.isFinite(ts))return null;
 const x=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(ts)).map(y=>[y.type,y.value]));
 return {date:x.year+'-'+x.month+'-'+x.day,time:x.hour+':'+x.minute};
}
function parisInstant(date,time){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))return null;
 // Reject ambiguous/nonexistent DST times rather than choosing an offset.
 const matches=['+01:00','+02:00'].map(offset=>Date.parse(date+'T'+time+':00'+offset)).filter(t=>{
  const x=parisParts(t);return x?.date===date&&x.time===time;
 });
 return matches.length===1?matches[0]:null;
}
function nearestRows(point,rows){
 return rows.map(row=>({row,d:stationDistance(point,row.point)})).filter(x=>x.d<=ACCESS_METERS)
  .sort((a,b)=>a.d-b.d).slice(0,3);
}
function planMappyRail(task,rows=stations,stats,rank=0){
 const reject=reason=>{if(stats)stats[reason]=(stats[reason]||0)+1;return null;};
 const from=publicPoint(task?.from),to=publicPoint(task?.to),when=Date.parse(task?.when),earliest=Date.parse(task?.earliestDeparture||'');
 if(!from||!to||!Number.isFinite(when)||typeof task.arriveBy!=='boolean'||(task.arriveBy&&Number.isFinite(earliest)&&earliest>when))return null;
 const origins=nearestRows(from,rows),destinations=nearestRows(to,rows);
 if(!origins.length)return reject('directPlanNoOriginStation');
 if(!destinations.length)return reject('directPlanNoDestinationStation');
 const pairs=[];
 for(const a of origins)for(const b of destinations){
  if(sameStation(a.row.uic,b.row.uic))continue;
  const ids=[a.row,b.row].map(r=>String(r.uic).split(';')[0].trim());
  const p=stationPairQueries(ids[0],ids[1],rows);
  if(p)pairs.push({pair:p,score:a.d+b.d});
 }
 const best=pairs.sort((a,b)=>a.score-b.score)[rank];if(!best)return reject('directPlanNoValidStationPair');
 // This is just an initial SEARCH time, not an estimated train timetable.
 // Mappy currently exposes a departure query, so an arrival search starts
 // earlier and all returned trains are still checked against the real deadline.
 const km=stationDistance(best.pair.from.point,best.pair.to.point)/1000;
 const lead=Math.max(180,Math.min(360,Math.ceil(km*60/80+60)));
 let start=task.arriveBy?when-lead*60000:when;
 if(Number.isFinite(earliest))start=Math.max(start,earliest);
 const parts=parisParts(start),deadlineDay=parisParts(when);
 if(!parts||!deadlineDay)return null;
 // No implicit previous-day search for a same-day morning mission.
 if(task.arriveBy&&!Number.isFinite(earliest)&&parts.date!==deadlineDay.date){
  const midnight=parisInstant(deadlineDay.date,'00:00');if(midnight===null)return null;
  start=midnight;
 }
 const local=parisParts(start);
 return {query:{origin:best.pair.official[0],destination:best.pair.official[1],date:local.date,time:local.time,prefill:true},
  from,to,when,earliest,arriveBy:task.arriveBy};
}
function identifiedStation(uic,rows){
 const first=String(uic||'').split(';')[0].trim(),r=resolveStation(first,rows);
 return r&&sameStation(r.uic,uic)&&publicPoint(r.point)?r:null;
}
function railLabel(description){
 const text=String(description||'').replace(/\s+/g,' ').trim();
 // Train cards observed in Mappy's rail mode. Do not model a coach or an
 // unknown mode as a train; intermediate stations are never inferred.
 if(/\b(?:autocar|car TER|bus TER)\b/i.test(text))return null;
 const x=/\ben\s+(TGV(?:\s+INOUI)?|OUIGO|TER|INTERCIT[ÉE]S)\b/i.exec(text);
 return x?x[1].toUpperCase():null;
}
function directMappyJourneys(offers,plan,rows=stations,observedAt=Date.now(),stats){
 const reject=k=>{if(stats)stats[k]=(stats[k]||0)+1;};
 if(!plan)return [];
 const results=new Map();
 for(const o of offers||[]){
  if(o.connections!==0)reject('directRejectConnections');
  const from=identifiedStation(o.stationIdentity?.originUic,rows),to=identifiedStation(o.stationIdentity?.destinationUic,rows),line=railLabel(o.description);
  if(!from||!to||!line||sameStation(from.uic,to.uic)){reject('directRejectIdentityOrMode');continue;}
  // A station substituted by Mappy is a DISTINCT candidate, not an
  // alternative spelling of the requested station. It must remain near
  // the task's endpoint, then pass real walking and timing checks in Hub.
  if(stationDistance(plan.from,from.point)>ACCESS_METERS||stationDistance(plan.to,to.point)>ACCESS_METERS){reject('directRejectAccess');continue;}
  const m=/^(\d{4}-\d{2}-\d{2})-(\d{2})-(\d{2})$/.exec(o.departure||'');
  if(!m||m[1]!==plan.query.date){reject('directRejectDate');continue;}
  const dep=parisInstant(m[1],m[2]+':'+m[3]),arr=parisInstant(m[1],o.arrivalTime);
  if(dep===null||arr===null||arr<=dep){reject('directRejectTime');continue;}
  if((plan.arriveBy&&arr>plan.when)||(!plan.arriveBy&&dep<plan.when)||(Number.isFinite(plan.earliest)&&dep<plan.earliest)){reject('directRejectWindow');continue;}
  if(o.connections!==0){reject('connectionEndpointsAndWindowEligible');continue;}
  const quote=matchFareByUic([o],{...o,originUic:from.uic,destinationUic:to.uic,originCode:from.commercialCode,destinationCode:to.commercialCode,connections:0,via:[]});
  if(!quote){reject('directRejectFare');continue;}
  const leg={kind:'transit',mode:'Train',provider:'SNCF',line,from:from.name,to:to.name,fromPoint:publicPoint(from.point),toPoint:publicPoint(to.point),departure:new Date(dep).toISOString(),arrival:new Date(arr).toISOString(),realtime:false};
  const key=JSON.stringify([from.uic,to.uic,dep,arr]),old=results.get(key);
  if(!old||quote.cents<old.quote.cents)results.set(key,{journey:{source:'SNCF · Mappy',sources:['SNCF · Mappy'],legs:[leg],alerts:[],realtime:false},
   quote:{cents:quote.cents,source:'mappy',cardCode:null,observedAt}});
 }
 return [...results.values()].sort((a,b)=>Date.parse(a.journey.legs[0].departure)-Date.parse(b.journey.legs[0].departure));
}
function createMappyRailSearch({rows=stations,searcher=searchMappy,clock=Date.now,cacheMs=10*60000}={}){
 const queues=[Promise.resolve(),Promise.resolve()],pending=[0,0];const cache=new Map();
 const inc=(s,k,n=1)=>{s[k]=(s[k]||0)+n;};
 async function searchOne(browser,task,stats,rank){
  const plan=planMappyRail(task,rows,rank===0?stats:undefined,rank);
  if(!plan){inc(stats,'directNoStationPair');return [];}
  const now=clock(),key=JSON.stringify(plan.query),old=cache.get(key);
  const budget=Math.min(75000,Number.isFinite(task.budgetMs)?Math.max(0,task.budgetMs):75000),deadline=now+budget;
  let p;
  if(old&&old.until>now){inc(stats,'directCacheHits');p=old.promise;}
  else {
   if(budget<20000){inc(stats,'directBudgetTooShort');return [];}
   const entry={until:now+cacheMs,promise:null};
   const lane=pending[0]<=pending[1]?0:1;pending[lane]++;
   p=queues[lane].then(async()=>{
    const started=clock();
    if(started-now>40000||deadline-started<20000){inc(stats,'directQueueExpired');return null;}
    const c=new AbortController(),timer=setTimeout(()=>c.abort(),Math.max(1,deadline-started));
    inc(stats,'directSearches');
    try{
     // Pass ONLY official public station labels and a search window.
     // Task points remain in this process and are never sent to Mappy.
     const offers=await searcher(browser,{...plan.query,signal:c.signal});
     if(c.signal.aborted){inc(stats,'directDeadline');return null;}
     const observedAt=clock();inc(stats,'directPublicOffers',offers.length);
     entry.until=observedAt+(offers.length?cacheMs:Math.min(cacheMs,120000));return {offers,observedAt};
    }catch(_){inc(stats,c.signal.aborted?'directDeadline':'directSearchErrors');return null;}
    finally{clearTimeout(timer);}
   });
   entry.promise=p;cache.set(key,entry);queues[lane]=p.catch(()=>{}).finally(()=>{pending[lane]--;});
   p.then(x=>{if(!x&&cache.get(key)===entry)cache.delete(key);},()=>{if(cache.get(key)===entry)cache.delete(key);});
   while(cache.size>200)cache.delete(cache.keys().next().value);
  }
  let timer;const data=await Promise.race([p,new Promise(resolve=>{timer=setTimeout(()=>resolve(null),Math.max(0,deadline-clock()));})]).finally(()=>clearTimeout(timer));
  if(!data)return [];
  const found=directMappyJourneys(data.offers,plan,rows,data.observedAt,stats);
  inc(stats,'directCandidates',found.length);
  return found;
 }
 return async function search(browser,task,stats={}){
  const start=clock(),budget=Math.min(75000,Number.isFinite(task.budgetMs)?Math.max(0,task.budgetMs):75000);
  const hasAlternative=!!planMappyRail(task,rows,undefined,1);
  const firstBudget=hasAlternative&&budget>=60000?budget-35000:budget;
  const found=await searchOne(browser,{...task,budgetMs:firstBudget},stats,0);
  const remaining=budget-(clock()-start);
  if(found.length)return found;
  if(remaining<20000){inc(stats,'directAlternativeBudgetTooShort');return found;}
  if(!planMappyRail(task,rows,undefined,1)){inc(stats,'directAlternativeNoPair');return found;}
  inc(stats,'directAlternativeAttempts');
  return searchOne(browser,{...task,budgetMs:remaining},stats,1);
 };
}
module.exports={planMappyRail,directMappyJourneys,createMappyRailSearch,parisInstant};
if(require.main===module){
 const a=require('node:assert/strict');
 const rows=[
  {name:'Amiens',uic:'87313874',point:{lat:49.8901,lon:2.3081}},
  {name:'Longueau',uic:'87313049',point:{lat:49.86344,lon:2.35215}},
  {name:'Paris Gare du Nord',uic:'87271031;87271023;87271007',point:{lat:48.8809,lon:2.3553}},
  {name:'Lyon Part Dieu',uic:'87723197',point:{lat:45.760559,lon:4.859355}}
 ];
 const task={from:rows[0].point,to:rows[2].point,when:'2027-01-02T08:00:00+01:00',arriveBy:false};
 const plan=planMappyRail(task,rows);
 a.deepEqual(plan.query,{origin:"Gare d'Amiens",destination:'Paris Gare du Nord',date:'2027-01-02',time:'08:00',prefill:true});
 const offer={origin:'FRQAM',destination:'FRPNO',departure:'2027-01-02-09-20',arrivalTime:'10:54',connections:0,cents:2590,source:'mappy',cardCode:null,description:'en TER Départ demain - 09h20 de Amiens Arrivée demain - 10h54 à Paris Nord 2ème classe - Direct',stationIdentity:{originUic:rows[0].uic,destinationUic:rows[2].uic}};
 const substitute={...offer,origin:'FRCQL',stationIdentity:{originUic:rows[1].uic,destinationUic:rows[2].uic}};
 const candidates=directMappyJourneys([offer,substitute],plan,rows,1000);
 a.equal(candidates.length,2);a.equal(candidates[0].journey.legs[0].from,'Amiens');a.equal(candidates[1].journey.legs[0].from,'Longueau');
 a.equal(candidates[0].journey.legs[0].departure,'2027-01-02T08:20:00.000Z');a.equal(candidates[0].quote.cents,2590);
 for(const wrong of [{...offer,connections:1},{...offer,description:'en car TER'},{...offer,departure:'2027-01-03-09-20'},{...offer,arrivalTime:'08:10'},{...offer,cardCode:'liberte'},{...offer,stationIdentity:{originUic:rows[3].uic,destinationUic:rows[2].uic}}])a.equal(directMappyJourneys([wrong],plan,rows).length,0);
 a.equal(directMappyJourneys([offer],{...plan,arriveBy:true,when:Date.parse('2027-01-02T10:00:00+01:00')},rows).length,0);
 const connectionStats={};
 a.equal(directMappyJourneys([{...offer,connections:1}],plan,rows,Date.now(),connectionStats).length,0);
 a.equal(connectionStats.directRejectConnections,1);
 a.equal(connectionStats.connectionEndpointsAndWindowEligible,1);
 const lateConnectionStats={};
 a.equal(directMappyJourneys([{...offer,connections:1}],{...plan,arriveBy:true,when:Date.parse('2027-01-02T10:00:00+01:00')},rows,Date.now(),lateConnectionStats).length,0);
 a.equal(lateConnectionStats.directRejectWindow,1);
 a.equal(lateConnectionStats.connectionEndpointsAndWindowEligible,undefined);
 a.equal(parisInstant('2027-03-28','02:15'),null);a.equal(parisInstant('2027-10-31','02:15'),null);
 (async()=>{
  let calls=0;const stats={};const execute=createMappyRailSearch({rows,searcher:async(_,q)=>{calls++;a.deepEqual(Object.keys(q).sort(),['date','destination','origin','prefill','signal','time']);return [offer];}});
  const r=await execute(null,task,stats);a.equal(r.length,1);a.equal((await execute(null,task,stats)).length,1);a.equal(calls,1);a.equal(stats.directCacheHits,1);
  let emptyNow=1000,emptyCalls=0;const emptyStats={};
  const empty=createMappyRailSearch({rows,clock:()=>emptyNow,searcher:async()=>{emptyCalls++;return [];}});
  await empty(null,task,emptyStats);const initialEmptyCalls=emptyCalls;a.ok(initialEmptyCalls>0);
  await empty(null,task,emptyStats);a.equal(emptyCalls,initialEmptyCalls);
  emptyNow+=121000;await empty(null,task,emptyStats);a.equal(emptyCalls,2*initialEmptyCalls);
  let errorCalls=0;const failing=createMappyRailSearch({rows,searcher:async()=>{errorCalls++;throw Error('test');}});
  await failing(null,task,{});const initialErrorCalls=errorCalls;
  await failing(null,task,{});a.equal(errorCalls,2*initialErrorCalls);
  let active=0,peak=0;
  const parallel=createMappyRailSearch({rows,searcher:async()=>{active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,20));active--;return [offer];}});
  await Promise.all(['08:00','08:01','08:02','08:03'].map(time=>parallel(null,{...task,when:'2027-01-02T'+time+':00+01:00'})));
  a.equal(peak,2);a.equal(active,0);
  let attempts=0;const altStats={};const alternative=createMappyRailSearch({rows,searcher:async()=>++attempts===1?[]:[substitute]});
  a.equal((await alternative(null,task,altStats)).length,1);a.equal(attempts,2);a.equal(altStats.directAlternativeAttempts,1);
  let fakeNow=1000,slowCalls=0;const slowStats={};
  const slow=createMappyRailSearch({rows,clock:()=>fakeNow,searcher:async()=>{slowCalls++;if(slowCalls===1){fakeNow+=40000;return [];}return [substitute];}});
  a.equal((await slow(null,{...task,budgetMs:75000},slowStats)).length,1);a.equal(slowCalls,2);a.equal(slowStats.directAlternativeAttempts,1);
  console.log('Mappy direct journey candidate, distinct station, deadline and public-only query tests passed');
 })().catch(e=>{console.error(e);process.exitCode=1;});
}
