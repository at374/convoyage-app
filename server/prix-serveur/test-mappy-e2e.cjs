'use strict';
// A public train, independently observed in a previous live Mappy test.
// No mission, account, Supabase key or private address is used here.
const assert=require('node:assert/strict'),path=require('node:path');
const {chromium}=require('playwright');
const {searchMappyExact}=require('./mappy-search.cjs');
const {requestedMappyTrain,matchRequestedMappyFare,mappyQuoteSearchArgs}=require('./mappy-quote.cjs');
const appPath=path.resolve(__dirname,'../..');
const date=process.env.PUBLIC_DATE,origin=process.env.ORIGIN,destination=process.env.DESTINATION;
const dep=process.env.TRAIN_DEPARTURE,arr=process.env.TRAIN_ARRIVAL;
if(!date||!origin||!destination||!dep||!arr||!process.env.UTC_OFFSET)throw Error('Missing public fixture');
const relay='https://relais.invalid',leg={kind:'transit',mode:'Train',provider:'SNCF',line:'TER',from:origin,to:destination,
 departure:new Date(date+'T'+dep+':00'+process.env.UTC_OFFSET).toISOString(),
 arrival:new Date(date+'T'+arr+':00'+process.env.UTC_OFFSET).toISOString()};
(async()=>{
 const browser=await chromium.launch();
 try{
  const c=await browser.newContext({locale:'fr-FR',timezoneId:'Europe/Paris'});
  let calls=0,last=null,error=null;
  await c.route(relay+'/**',async route=>{
   const request=route.request(),u=new URL(request.url());
   if(u.pathname==='/')return route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html><body></body></html>'});
   if(u.pathname!=='/functions/v1/mappy-train'||request.method()!=='POST')return route.abort();
   calls++;
   try{
    const a=JSON.parse(request.postData()||'{}');
    assert.equal(a.origin,origin);assert.equal(a.destination,destination);
    assert.equal(a.date,date);assert.equal(a.time,dep);assert.equal(a.train.arrivalTime,arr);assert.ok(requestedMappyTrain(a));
    // Diagnostic only: vary the public Mappy access window and station wording
    // without changing the train requested by the mission hub.
    const production=mappyQuoteSearchArgs(a);assert.ok(production);
    const time=process.env.MAPPY_SEARCH_TIME||production.time,start=Date.now();
    const searchOrigin=process.env.MAPPY_SEARCH_ORIGIN||production.origin,searchDestination=process.env.MAPPY_SEARCH_DESTINATION||production.destination;
    const target=requestedMappyTrain(a),variant=requestedMappyTrain({...a,origin:searchOrigin,destination:searchDestination});
    assert.ok(variant&&variant.originUic===target.originUic&&variant.destinationUic===target.destinationUic,'Diagnostic must search the same stations');
    const offers=await searchMappyExact(browser,{origin:searchOrigin,destination:searchDestination,date:a.date,time},{onAttempt:attempt=>console.log('STATION_ATTEMPT',JSON.stringify(attempt))});
    const quote=matchRequestedMappyFare(offers,a);
    last={queryTime:time,searchOrigin,searchDestination,elapsedMs:Date.now()-start,offers:offers.map(o=>({departure:o.departure,arrivalTime:o.arrivalTime,cents:o.cents,connections:o.connections})),quoteCents:quote?.cents??null};
    // A nearby departure must not be assigned to this itinerary.
    assert.equal(matchRequestedMappyFare(offers,{...a,time:'00:00'},undefined),null);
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
  if(last.elapsedMs>65000)console.log('MAPPY_BUDGET_WARNING',last.elapsedMs);
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

