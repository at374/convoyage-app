'use strict';
const {mappySearchTime}=require('./mappy-window.cjs');
const {mappyQuoteSearchArgs,inspectRequestedMappyTrain,matchRequestedMappyFare}=require('./mappy-quote.cjs');
const {matchFareByUic}=require('./mappy-match.cjs');
const {searchMappyExact}=require('./mappy-search.cjs');
const stations=require('./stations-sncf.json');
// A Mappy search can contain several public train offers. Reuse an exact
// match from any recent query before opening another browser page. A different
// departure, destination, class or unverified transfer never inherits a fare.
function createMappyCache({searcher=searchMappyExact,rows=stations,clock=Date.now,ttlMs=15*60000,negativeTtlMs=90000,maxEntries=500,maxRequestMs=90000,maxQueueMs=15000,minSearchMs=25000}={}){
 const entries=new Map();let queue=Promise.resolve();
 const count=(stats,key,n=1)=>{stats[key]=(stats[key]||0)+n;};
 const remove=(key,entry)=>{if(entries.get(key)===entry)entries.delete(key);};
 function exactCached(target,now){
  if(!target)return null;
  let latest=null;
  for(const entry of entries.values()){
   if(!entry.offers||entry.until<=now)continue;
   const q=matchFareByUic(entry.offers,target);
   if(q&&(!latest||q.observedAt>latest.observedAt))latest=q;
  }
  return latest;
 }
 function get(browser,a,stats={}){
  const info=a.train?inspectRequestedMappyTrain(a,rows):null;
  const args=a.train?mappyQuoteSearchArgs(a,rows,info):{origin:a.origin,destination:a.destination,date:a.date,time:mappySearchTime(a.time,false)};
  if(!args){
   count(stats,'invalidTarget');
   if(info?.reason)count(stats,'target_'+info.reason);
   if(info?.originReason)count(stats,'origin_'+info.originReason);
   if(info?.destinationReason)count(stats,'destination_'+info.destinationReason);
   return Promise.resolve([]);
  }
  if(info?.originMethod==='point'||info?.destinationMethod==='point')count(stats,'resolvedByPoint');
  if(info?.originMethod==='alias'||info?.destinationMethod==='alias')count(stats,'resolvedByAlias');
  const now=clock(),target=info?.target,prior=exactCached(target,now);
  if(prior){count(stats,'reusedOffers');return Promise.resolve([prior]);}
  // Different exact targets can share the same access window (notably 00:00).
  // Do not let an empty/partial answer for one train suppress the other
  // train's target-specific closer-window search. Exact offers are still
  // pooled independently by exactCached, including across search windows.
  const key=JSON.stringify([args.origin,args.destination,args.date,args.time,target?
   [target.originUic,target.destinationUic,target.departure,target.arrivalTime,target.connections,target.via]:null]);
  const clientBudget=Number.isFinite(a.budgetMs)?Math.max(0,Math.floor(a.budgetMs)):maxRequestMs;
  const budget=Math.min(maxRequestMs,clientBudget),deadline=now+budget;
  const old=entries.get(key);
  if(old&&old.until>now){
   count(stats,'cacheHits');
   if(old.offers){if(old.negative)count(stats,'negativeCacheHits');return old.promise;}
   if(!budget){count(stats,'budgetTooShort');return Promise.resolve([]);}
   // A repeat client may have less time available than the original caller.
   // Return at its own deadline without cancelling the shared in-flight search.
   let timer;return Promise.race([old.promise,new Promise(resolve=>{timer=setTimeout(()=>{count(stats,'clientDeadline');resolve([]);},budget);})]).finally(()=>clearTimeout(timer));
  }
  if(budget<minSearchMs){count(stats,'budgetTooShort');return Promise.resolve([]);}
  const entry={until:now+ttlMs,promise:null,offers:null};
  const promise=queue.then(async()=>{
   const started=clock();
   // An earlier queued search may have retrieved this exact train in the meantime.
   const prior=exactCached(target,started);
   if(prior){count(stats,'reusedOffers');return [prior];}
   if(started-now>maxQueueMs){count(stats,'queueExpired');return [];}
   if(deadline-started<minSearchMs){count(stats,'budgetTooShort');return [];}
   let completedAttempts=0,attemptErrors=0;
   const search=async(query,searchDeadline=deadline)=>{
    count(stats,'searches');
    const found=await searcher(browser,{...query,...(target?{targetTrain:target}:{})},{rows,deadlineMs:searchDeadline,onAttempt:x=>{
     count(stats,'stationAttempts');
     if(x.error){attemptErrors++;count(stats,x.timedOut?'deadlineExpired':'stationAttemptErrors');}
     else {completedAttempts++;if(!x.observed?.length)count(stats,'noPublicOffers');else if(!x.accepted)count(stats,'otherStations');}
     if(x.unidentified>0)count(stats,'unidentifiedOffers',x.unidentified);
     if(x.substituted>0)count(stats,'substitutedOffers',x.substituted);
     if(x.codeMismatch>0)count(stats,'codeMismatchOffers',x.codeMismatch);
    }});
    const observedAt=clock();
    const offers=(Array.isArray(found)?found:[]).map(o=>({...o,observedAt}));
    count(stats,'exactStationOffers',offers.length);
    return offers;
   };
   const [h,m]=a.time.split(':').map(Number),minute=Math.max(0,h*60+m-10);
   const closerTime=String(Math.floor(minute/60)).padStart(2,'0')+':'+String(minute%60).padStart(2,'0');
   const differentWindow=!!target&&closerTime!==args.time;
   // Preserve the first UI/manual-station fallbacks when time is short,
   // but reserve one usable public search when the request allows both.
   const reserve=differentWindow&&deadline-started>=2*minSearchMs+10000?minSearchMs:0;
   let offers=[],firstError=null,closerError=null,triedCloser=false;
   try{offers=await search(args,deadline-reserve);}
   catch(e){firstError=e;attemptErrors++;count(stats,'firstWindowErrors');}
   // A valid but empty primary window can also miss the exact departure.
   // Never retry merely to relabel an already observed unresolved connection.
   const observedSameTimes=target&&offers.some(o=>o.departure===target.departure&&o.arrivalTime===target.arrivalTime&&o.connections===target.connections);
   const closerNeeded=differentWindow&&!matchFareByUic(offers,target)&&!observedSameTimes;
   if(closerNeeded&&deadline-clock()>=minSearchMs){
    count(stats,'closerWindowAttempts');if(!offers.length)count(stats,'emptyWindowRetries');
    triedCloser=true;
    try{
     const later=await search({...args,time:closerTime});
     if(matchFareByUic(later,target))count(stats,'closerWindowMatches');
     offers=[...later,...offers];
    }catch(e){closerError=e;attemptErrors++;count(stats,'closerWindowErrors');}
   }
   if(!offers.length&&!completedAttempts&&(firstError||closerError))throw firstError||closerError;
   if(offers.length){entry.offers=offers;entry.until=clock()+ttlMs;}
   else if(completedAttempts>0&&attemptErrors===0&&negativeTtlMs>0&&(!closerNeeded||triedCloser)){
    // Briefly reuse a completed public response with no exact offer.
    // Not a fare, not a proof of absence of trains, and not persisted.
    // A real quote found in another search always takes precedence.
    entry.offers=[];entry.negative=true;entry.until=clock()+Math.min(negativeTtlMs,ttlMs);count(stats,'negativeCached');
   }
   return offers;
  });
  entry.promise=promise;entries.set(key,entry);queue=promise.catch(()=>{});
  promise.then(()=>{if(!entry.offers)remove(key,entry);},()=>{count(stats,'searchErrors');remove(key,entry);});
  while(entries.size>maxEntries)entries.delete(entries.keys().next().value);
  return promise;
 }
 return {get};
}
module.exports={createMappyCache};
if(require.main===module){
 const a=require('node:assert/strict');
 const rows=[{name:'Annecy',uic:'87746008'},{name:'Lyon Part Dieu',uic:'87723197'},{name:'Lyon Perrache',uic:'87722025'}];
 const req=(dep,arr,extra={})=>({origin:'Annecy',destination:'Lyon Part Dieu',date:'2027-01-02',time:dep,train:{departure:'2027-01-02-'+dep.replace(':','-'),arrivalTime:arr,connections:0,via:[]},...extra});
 const offer=(dep,arr,cents)=>({origin:'FRNCY',destination:'FRLPD',departure:'2027-01-02-'+dep.replace(':','-'),arrivalTime:arr,connections:0,cents,source:'mappy',cardCode:null,stationIdentity:{originUic:'87746008',destinationUic:'87723197'}});
 (async()=>{
  let now=1000000,queries=0;const stats={};
  const cache=createMappyCache({rows,clock:()=>now,searcher:async(_,q)=>{queries++;a.ok(q.time);return [offer('06:52','08:53',3490),offer('11:23','12:30',3590)];}});
  const r1=req('06:52','08:53'),r2=req('11:23','12:30');
  a.equal(matchRequestedMappyFare(await cache.get(null,r1,stats),r1,rows).cents,3490);
  now+=1000;
  let second=await cache.get(null,r2,stats);
  a.equal(matchRequestedMappyFare(second,r2,rows).cents,3590);
  a.equal(second[0].observedAt,1000000);a.equal(queries,1);a.equal(stats.reusedOffers,1);
  const wrong=req('11:24','12:30',{budgetMs:1000});
  a.deepEqual(await cache.get(null,wrong,stats),[]);a.equal(stats.budgetTooShort,1);a.equal(queries,1);
  const wrongStation=req('11:23','12:30',{destination:'Lyon Perrache',budgetMs:1000});
  a.deepEqual(await cache.get(null,wrongStation,stats),[]);
  now+=16*60000;
  second=await cache.get(null,r2,stats);a.equal(queries,2);a.equal(second[0].observedAt,now);
  let release,started=0;const concurrent=createMappyCache({rows,clock:()=>now,searcher:()=>{started++;return new Promise(r=>{release=r;});}});
  const p1=concurrent.get(null,r1,stats),p2=concurrent.get(null,r2,stats),p3=concurrent.get(null,{...r1,budgetMs:1},stats);
  await Promise.resolve();a.equal(started,1);
  a.deepEqual(await p3,[]);a.equal(stats.clientDeadline,1);
  release([offer('06:52','08:53',3490),offer('11:23','12:30',3590)]);
  await Promise.all([p1,p2]);a.equal(started,1);
  // A slow first query cannot be followed by a search already outside its queue budget.
  let go;const queued=createMappyCache({rows,clock:()=>now,searcher:()=>new Promise(r=>{go=r;})});
  const q1=queued.get(null,r1,stats),q2=queued.get(null,req('16:12','17:59'),stats);
  await Promise.resolve();now+=16000;go([offer('06:52','08:53',3490)]);
  await q1;a.deepEqual(await q2,[]);a.equal(stats.queueExpired,1);
  const retryStats={}, times=[];
  const retry=createMappyCache({rows,clock:()=>now,searcher:async(_,q)=>{times.push(q.time);return times.length===1?[offer('07:43','09:52',3490)]:[offer('06:52','08:53',3390)];}});
  a.equal(matchRequestedMappyFare(await retry.get(null,r1,retryStats),r1,rows).cents,3390);
  a.deepEqual(times,['06:07','06:42']);a.equal(retryStats.closerWindowMatches,1);
  const noneStats={},none=createMappyCache({rows,clock:()=>now,searcher:async()=>[offer('07:43','09:52',3490)]});
  a.equal(matchRequestedMappyFare(await none.get(null,r1,noneStats),r1,rows),null);
  a.equal(noneStats.closerWindowAttempts,1);a.equal(noneStats.closerWindowMatches,undefined);
  const limitedStats={},limited=createMappyCache({rows,clock:()=>now,searcher:async()=>{now+=20000;return [offer('07:43','09:52',3490)];}});
  a.equal(matchRequestedMappyFare(await limited.get(null,{...r1,budgetMs:40000},limitedStats),r1,rows),null);
  a.equal(limitedStats.searches,1);
  const connStats={},conn=createMappyCache({rows,clock:()=>now,searcher:async()=>[{...offer('06:52','08:53',3490),connections:1}]});
  a.equal(matchRequestedMappyFare(await conn.get(null,req('06:52','08:53',{train:{...r1.train,connections:1,via:['Aix-les-Bains']}}),connStats),{...r1,train:{...r1.train,connections:1,via:['Aix-les-Bains']}},rows),null);
  a.equal(connStats.searches,1);
  // A completed empty primary window retries closer, reserving its time
  // budget; the exact ticket identity and public station checks are unchanged.
  const emptyRetryStats={},emptyWindows=[],emptyDeadlines=[];
  const emptyRetry=createMappyCache({rows,clock:()=>now,searcher:async(_,q,{deadlineMs,onAttempt})=>{
   emptyWindows.push(q.time);emptyDeadlines.push(deadlineMs);
   const found=emptyWindows.length===1?[]:[offer('06:52','08:53',3490)];
   onAttempt({observed:found,accepted:found.length});return found;
  }});
  a.equal(matchRequestedMappyFare(await emptyRetry.get(null,r1,emptyRetryStats),r1,rows).cents,3490);
  a.deepEqual(emptyWindows,['06:07','06:42']);a.equal(emptyRetryStats.emptyWindowRetries,1);
  a.equal(emptyDeadlines[1]-emptyDeadlines[0],25000);
  const retryAfterError=createMappyCache({rows,clock:()=>now,searcher:async(_,q)=>{if(q.time==='06:07')throw Error('timeout');return [offer('06:52','08:53',3490)];}});
  a.equal(matchRequestedMappyFare(await retryAfterError.get(null,r1,{}),r1,rows).cents,3490);
  // A completed public search may be cached briefly as empty, never as a fare.
  const negativeStats={};let emptyCalls=0,negativeNow=100000;
  const negative=createMappyCache({rows,clock:()=>negativeNow,negativeTtlMs:90000,searcher:async(_,q,{onAttempt})=>{
   emptyCalls++;onAttempt({observed:[],accepted:0});return emptyCalls===3?[offer('06:52','08:53',3490)]:[];
  }});
  a.deepEqual(await negative.get(null,r1,negativeStats),[]);
  a.deepEqual(await negative.get(null,r1,negativeStats),[]);a.equal(emptyCalls,2);a.equal(negativeStats.negativeCacheHits,1);
  negativeNow+=90001;
  a.equal(matchRequestedMappyFare(await negative.get(null,r1,negativeStats),r1,rows).cents,3490);a.equal(emptyCalls,3);
  // A timeout or incomplete response is never saved as an absence.
  let errors=0;const timeoutStats={};const timeout=createMappyCache({rows,clock:()=>negativeNow,searcher:async(_,q,{onAttempt})=>{
   errors++;onAttempt({error:'timeout',timedOut:true});return [];
  }});
  a.deepEqual(await timeout.get(null,r1,timeoutStats),[]);a.deepEqual(await timeout.get(null,r1,timeoutStats),[]);
  a.equal(errors,4);a.equal(timeoutStats.negativeCached,undefined);
  let mixedCalls=0;const mixed=createMappyCache({rows,clock:()=>negativeNow,searcher:async(_,q,{onAttempt})=>{
   mixedCalls++;onAttempt({observed:[],accepted:0});onAttempt({error:'timeout',timedOut:true});return [];
  }});
  await mixed.get(null,r1,{});await mixed.get(null,r1,{});a.equal(mixedCalls,4);
  let scope=0;const scoped=createMappyCache({rows,clock:()=>negativeNow,searcher:async(_,q,{onAttempt})=>{scope++;onAttempt({accepted:0,observed:[]});return [];}});
  await scoped.get(null,r1,{});await scoped.get(null,r2,{});await scoped.get(null,{...r1,destination:'Lyon Perrache'},{});a.equal(scope,6);
  // Positive cache from a different window must override the temporary negative.
  let acrossCalls=0;const across=createMappyCache({rows,clock:()=>negativeNow,searcher:async(_,q,{onAttempt})=>{
   acrossCalls++;onAttempt({accepted:acrossCalls<=2?0:2,observed:acrossCalls<=2?[]:[{},{}]});
   return acrossCalls<=2?[]:[offer('06:52','08:53',3490),offer('11:23','12:30',3590)];
  }});
  await across.get(null,r1,{});await across.get(null,r2,{});
  a.equal(matchRequestedMappyFare(await across.get(null,r1,{}),r1,rows).cents,3490);a.equal(acrossCalls,3);
  // Two distinct departures before 00:45 share the initial 00:00 window.
  // An empty result for the first must not prevent the second's own lookup.
  const nightA=req('00:20','01:20'),nightB=req('00:30','01:40'),nightCalls=[];
  const midnight=createMappyCache({rows,clock:()=>negativeNow,searcher:async(_,q,{onAttempt})=>{
   nightCalls.push([q.targetTrain.departure,q.time]);
   const found=q.time==='00:20'?[offer('00:30','01:40',1900)]:[];
   onAttempt({accepted:found.length,observed:found});return found;
  }});
  a.deepEqual(await midnight.get(null,nightA,{}),[]);
  a.equal(matchRequestedMappyFare(await midnight.get(null,nightB,{}),nightB,rows).cents,1900);
  a.deepEqual(nightCalls.map(c=>c[1]),['00:00','00:10','00:00','00:20']);
  const shortStats={};let shortCalls=0;
  const short=createMappyCache({rows,clock:()=>negativeNow,searcher:async(_,q,{onAttempt})=>{
   shortCalls++;negativeNow+=10000;onAttempt({accepted:0,observed:[]});return [];
  }});
  await short.get(null,{...r1,budgetMs:30000},shortStats);
  await short.get(null,{...r1,budgetMs:30000},shortStats);
  a.equal(shortCalls,2);a.equal(shortStats.negativeCached,undefined);
  console.log('Mappy cross-window exact-offer cache and bounded queue tests passed');
 })().catch(e=>{console.error(e);process.exitCode=1;});
}
