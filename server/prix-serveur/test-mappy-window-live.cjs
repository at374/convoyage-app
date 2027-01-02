'use strict';
// Target previously observed public timetables (not assumed available fares).
// This test uses the real public Mappy UI, no SNCF Connect API, no private data.
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {createMappyCache}=require('./mappy-cache.cjs');
const {searchMappyExact}=require('./mappy-search.cjs');
const {inspectRequestedMappyTrain,matchRequestedMappyFare}=require('./mappy-quote.cjs');
const {sameStation}=require('./mappy-match.cjs');
const {PUBLIC_DATE:date,ORIGIN:origin,DESTINATION:destination,TRAIN_DEPARTURE:time,TRAIN_ARRIVAL:arrivalTime,VIA}=process.env;
const via=VIA?[VIA]:[];
const req={origin,destination,date,time,train:{departure:date+'-'+time?.replace(':','-'),arrivalTime,connections:via.length,via}};
const target=inspectRequestedMappyTrain(req).target;
assert.ok(target,'Public fixture station/time must resolve');
const parisToday=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
(async()=>{
 if(date<parisToday){console.log('TARGET_WINDOW_RESULT',JSON.stringify({date,origin,destination,status:'past_fixture_skipped',verifiedQuotes:0}));return;}
 const browser=await chromium.launch();
 try{
  const stats={},windows=[];
  const cache=createMappyCache({searcher:async(b,q,opts)=>{
   const window={time:q.time,offers:0};windows.push(window);
   try{
    const offers=await searchMappyExact(b,q,{...opts,onAttempt:x=>{opts.onAttempt(x);console.log('TARGET_STATION_ATTEMPT',JSON.stringify(x));}});
    window.offers=offers.length;return offers;
   }catch(e){window.error=String(e.message||e).slice(0,200);throw e;}
  }});
  let offers=[],error=null;
  try{offers=await cache.get(browser,req,stats);}catch(e){error=String(e.message||e).slice(0,200);}
  assert.ok(windows.length<=2,'The initial and closer windows must remain bounded');
  const matched=matchRequestedMappyFare(offers,req);
  const sameTimes=offers.filter(o=>o.departure===target.departure&&o.arrivalTime===target.arrivalTime&&
   o.connections===target.connections&&sameStation(o.stationIdentity?.originUic,target.originUic)&&
   sameStation(o.stationIdentity?.destinationUic,target.destinationUic)&&o.source==='mappy'&&o.cardCode===null&&
   Number.isSafeInteger(o.cents)&&o.cents>0);
  // No result, disagreement or an unverified via is explicitly distinguished
  // from a matched fare. Never force a quote just to make the workflow green.
  const status=matched?'verified_quote':error?'search_error':sameTimes.length?'same_times_unverified':'no_exact_offer';
  if(matched){
   assert.equal(matched.departure,target.departure);assert.equal(matched.arrivalTime,arrivalTime);
   assert.equal(matched.connections,via.length);
   if(via.length)assert.ok(Array.isArray(matched.via)&&matched.via.length===via.length);
   assert.equal(matched.cardCode,null);assert.equal(matched.source,'mappy');
  }
  console.log('TARGET_WINDOW_RESULT',JSON.stringify({date,origin,destination,time,arrivalTime,requestedVia:via,windows,stats,status,
   verifiedQuotes:matched?1:0,cents:matched?.cents??null,
   unverifiedPublicOffers:matched?[]:sameTimes.map(o=>({cents:o.cents,connections:o.connections})),error}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
