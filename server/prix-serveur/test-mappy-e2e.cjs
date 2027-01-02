'use strict';
// A public train, independently observed in a previous live Mappy test.
// No mission, account, Supabase key or private address is used here.
const assert=require('node:assert/strict'),path=require('node:path');
const {chromium}=require('playwright');
const {searchMappyExact}=require('./mappy-search.cjs');
const {createMappyCache}=require('./mappy-cache.cjs');
const {requestedMappyTrain,matchRequestedMappyFare,inspectRequestedMappyTrain}=require('./mappy-quote.cjs');
const {resolveStation}=require('./station-codes.cjs');
const stations=require('./stations-sncf.json');
const appPath=path.resolve(__dirname,'../..');
const date=process.env.PUBLIC_DATE,origin=process.env.ORIGIN,destination=process.env.DESTINATION;
const discover=process.env.DISCOVER_DIRECT==='1';
let dep=process.env.TRAIN_DEPARTURE,arr=process.env.TRAIN_ARRIVAL;
if(!date||!origin||!destination||(!discover&&(!dep||!arr))||!process.env.UTC_OFFSET)throw Error('Missing public fixture');
const fromStation=resolveStation(origin,stations),toStation=resolveStation(destination,stations);
if(!fromStation?.point||!toStation?.point)throw Error('Missing public station points');
const relay='https://relais.invalid';
(async()=>{
 const browser=await chromium.launch();
 try{
  if(discover){
   // Find a train from a fresh real public response instead of assuming
   // yesterday's timetable is still valid. No partner site is opened.
   const offers=await searchMappyExact(browser,{origin,destination,date,time:process.env.DISCOVERY_TIME||'07:00',prefill:true},{deadlineMs:Date.now()+95000,onAttempt:a=>console.log('DISCOVERY_STATION_ATTEMPT',JSON.stringify(a))});
   console.log('DISCOVERY_OFFERS',JSON.stringify({date,origin,destination,offers:offers.map(o=>({departure:o.departure,arrivalTime:o.arrivalTime,connections:o.connections,cents:o.cents,origin:o.originName,destination:o.destinationName}))}));
   const direct=offers.find(o=>o.connections===0&&o.departure.startsWith(date+'-')&&o.arrivalTime>o.departure.slice(-5).replace('-',':'));
   if(!direct){
    console.log('DISCOVERY_RESULT',JSON.stringify({origin,destination,status:offers.length?'connections_only':'no_exact_station_offers',verifiedQuotes:0}));
    if(process.env.REQUIRE_DIRECT==='1')throw Error('No observed exact direct public train');
    return; // Diagnostic absence, not a successful quote.
   }
   dep=direct.departure.slice(-5).replace('-',':');arr=direct.arrivalTime;
  }
  const leg={kind:'transit',mode:'Train',provider:'SNCF',line:'TER',from:origin,to:destination,fromPoint:fromStation.point,toPoint:toStation.point,
   departure:new Date(date+'T'+dep+':00'+process.env.UTC_OFFSET).toISOString(),
   arrival:new Date(date+'T'+arr+':00'+process.env.UTC_OFFSET).toISOString()};
  const c=await browser.newContext({locale:'fr-FR',timezoneId:'Europe/Paris'});
  let calls=0,last=null,error=null,publicOffers=[],alternative=null;
  const stats={};
  const cache=createMappyCache({searcher:async(b,args,opts)=>{
   const start=Date.now();
   const offers=await searchMappyExact(b,args,{...opts,onAttempt:attempt=>{
    opts.onAttempt(attempt);console.log('STATION_ATTEMPT',JSON.stringify(attempt));
   }});
   publicOffers=offers;
   last={queryTime:args.time,searchOrigin:args.origin,searchDestination:args.destination,elapsedMs:Date.now()-start,offers:offers.map(o=>({departure:o.departure,arrivalTime:o.arrivalTime,cents:o.cents,connections:o.connections}))};
   return offers;
  }});
  await c.route(relay+'/**',async route=>{
   const request=route.request(),u=new URL(request.url());
   if(u.pathname==='/')return route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html><body></body></html>'});
   if(u.pathname!=='/functions/v1/mappy-train'||request.method()!=='POST')return route.abort();
   calls++;
   try{
    const a=JSON.parse(request.postData()||'{}');
    assert.equal(a.origin,calls===1?origin:'Gare SNCF');assert.equal(a.destination,destination);
    assert.deepEqual(a.originPoint,fromStation.point);assert.deepEqual(a.destinationPoint,toStation.point);
    const identity=inspectRequestedMappyTrain(a);assert.ok(identity.target);
    if(calls>1){assert.equal(identity.originMethod,'point');assert.equal(identity.destinationMethod,'name');}
    assert.equal(a.date,date);assert.equal(a.time,calls===1?dep:alternative?.departure.slice(-5).replace('-',':'));
    assert.equal(a.train.arrivalTime,calls===1?arr:alternative?.arrivalTime);assert.ok(requestedMappyTrain(a));
    const offers=await cache.get(browser,a,stats);
    const quote=matchRequestedMappyFare(offers,a);
    if(calls===1&&last)last.quoteCents=quote?.cents??null;
    // A nearby departure must not be assigned to this itinerary.
    assert.equal(matchRequestedMappyFare(offers,{...a,time:'00:00'}),null);
    return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({quote})});
   }catch(e){error=String(e.message||e);return route.fulfill({status:502,contentType:'application/json',body:'{"quote":null}'});}
  });
  const page=await c.newPage();await page.goto(relay);
  await page.addScriptTag({path:path.join(appPath,'transport-mission-hub.js')});
  await page.addScriptTag({path:path.join(__dirname,'page.js')});
  const result=await page.evaluate(async({relay,leg})=>{
   // No real mission is fabricated: initialise only the same quote bridge used by the mission worker.
   window.CPGeo={chercherPoint:async()=>null,coordonnees:()=>null,routeKm:()=>0};
   window.CPCalc={};window.CP_SESSION_RELAIS=()=>({url:relay});
   await window.__prixChercher({mission:{},home:{lat:0,lng:0},mappySeul:true});
   const j={legs:[leg],price:{status:'unknown',amounts:{},legFares:[null]}};
   const first=await window.CPTransportHub.completeMappyPrice(j);
   const second=await window.CPTransportHub.completeMappyPrice(j);
   return {first,second};
  },{relay,leg});
  console.log('MAPPY_E2E',JSON.stringify({date,origin,destination,dep,arr,calls,last,error,result:result.first&&{status:result.first.status,cents:Math.round(result.first.amounts.EUR*100),source:result.first.legFares[0]?.source}}));
  assert.equal(error,null);
  assert.equal(calls,1,'Exact quote must be reused for identical legs');
  assert.ok(last?.quoteCents>0,'No exact live quote for the public train');
  assert.equal(result.first?.status,'verified','The actual mission hub did not accept the fare');
  assert.equal(Math.round(result.first.amounts.EUR*100),last.quoteCents);
  assert.equal(result.second?.amounts.EUR,result.first.amounts.EUR);
  assert.equal(result.first.legFares[0].source,'Mappy · plein tarif');
  const searchesForQuote=stats.searches;
  assert.ok(searchesForQuote>=1&&searchesForQuote<=2,'One initial search and at most one closer window');
  // When the real public response contains a second direct train, exercise
  // the actual mission bridge again at that train's exact time. No new Mappy
  // navigation may be required and the observation timestamp must be preserved.
  alternative=publicOffers.find(o=>o.connections===0&&o.departure!==date+'-'+dep.replace(':','-')&&o.arrivalTime>o.departure.slice(-5).replace('-',':'));
  if(alternative){
   const depAlt=alternative.departure.slice(-5).replace('-',':');
   const legAlt={...leg,from:'Gare SNCF',departure:new Date(date+'T'+depAlt+':00'+process.env.UTC_OFFSET).toISOString(),
    arrival:new Date(date+'T'+alternative.arrivalTime+':00'+process.env.UTC_OFFSET).toISOString()};
   const alt=await page.evaluate(async({l,canonicalOrigin,canonicalDestination})=>{
    const H=window.CPTransportHub;
    const priced=await H.completeMappyPrice({legs:[l],price:{status:'unknown',amounts:{},legFares:[null]}});
    const record=await window.CP_MAPPY_QUOTE({...l,connections:0,via:[]});
    const key=H.mappyQuoteKey({...l,from:canonicalOrigin,to:canonicalDestination,connections:0,via:[]});
    return {priced,record,key};
   },{l:legAlt,canonicalOrigin:fromStation.name,canonicalDestination:toStation.name});
   const priced=alt.priced;
   assert.equal(error,null);
   assert.equal(alt.record?.key,alt.key,'Generic station label must never become a shared price key');
   assert.equal(priced?.status,'verified');
   assert.equal(Math.round(priced.amounts.EUR*100),alternative.cents);
   assert.equal(priced.legFares[0].mappyObservedAt,result.first.legFares[0].mappyObservedAt);
   assert.equal(stats.searches,searchesForQuote);
   assert.equal(stats.reusedOffers,1);
   assert.equal(calls,2);
   console.log('MAPPY_REUSED_PUBLIC_OFFER',JSON.stringify({departure:depAlt,arrival:alternative.arrivalTime,cents:alternative.cents,searches:stats.searches,reusedOffers:stats.reusedOffers,resolvedByPoint:stats.resolvedByPoint}));
   assert.equal(stats.resolvedByPoint,1);
  }
  if(last.elapsedMs>90000)console.log('MAPPY_BUDGET_WARNING',last.elapsedMs);
  console.log('MAPPY_CACHE_STATS',JSON.stringify(stats));
  if(discover)console.log('DISCOVERY_RESULT',JSON.stringify({origin,destination,status:'verified_quote',verifiedQuotes:1,departure:dep,arrival:arr,cents:last.quoteCents}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

