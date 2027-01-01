'use strict';
// Synthetic public station-to-station mission; never uses a real mission or a private address.
// Default mode tests the real application hub and price calculation with a fixture.
// MAPPY_RAIL_LIVE=1 replaces ONLY the fixture with the live public Mappy UI.
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const {createMappyRailSearch}=require('./mappy-rail.cjs');
const {searchMappy}=require('./mappy-search.cjs');
const {resolveStation}=require('./station-codes.cjs');
const rows=require('./stations-sncf.json');
const live=process.env.MAPPY_RAIL_LIVE==='1',date=process.env.PUBLIC_DATE||'2027-01-02';
const stationFrom=resolveStation('Annecy',rows).point,stationTo=resolveStation('Lyon Part Dieu',rows).point;
// Public synthetic test points, not user GPS or actual mission addresses.
const walkLive=live&&process.env.MAPPY_RAIL_WALK_LIVE==='1';
const from=walkLive?{lat:45.90256,lon:6.12280}:stationFrom,to=walkLive?{lat:45.75961,lon:4.85767}:stationTo;
const fixture={origin:'FRNCY',destination:'FRLPD',departure:date+'-06-52',arrivalTime:'08:53',
 description:'en TER Direct',connections:0,cents:3490,source:'mappy',cardCode:null,
 stationIdentity:{originUic:'87746008',destinationUic:'87723197'}};
const deadline=date+(walkLive?'T09:25:00+01:00':'T09:12:00+01:00');
const root=process.env.MAPPY_TEST_APP_DIR||path.resolve(__dirname,'../..');
const stats={},seen=[];
let calls=0,walkCalls=0,browser=null;
const clock=live?Date:class extends Date{constructor(...a){super(...(a.length?a:[date+'T00:00:00+01:00']));}static now(){return Date.parse(date+'T00:00:00+01:00');}};
const execute=createMappyRailSearch({clock:()=>clock.now(),searcher:async(b,q)=>{
 assert.deepEqual(Object.keys(q).sort(),['date','destination','origin','prefill','signal','time']);
 assert.equal(q.prefill,true);
 console.log('DIRECT_PUBLIC_QUERY',JSON.stringify({origin:q.origin,destination:q.destination,date:q.date,time:q.time,live}));
 const offers=live?await searchMappy(b,q):[fixture];return offers;
}});
(async()=>{
 if(live)browser=await require('playwright').chromium.launch();
 try{
  const sandbox={console,Date:clock,Intl,setTimeout,clearTimeout,setInterval,clearInterval,AbortController,URL,URLSearchParams,structuredClone,TextDecoder,
   fetch:async(url,opts)=>{
    const u=new URL(url);
    if(walkLive&&((u.hostname==='valhalla1.openstreetmap.de'&&u.pathname==='/route')||(u.hostname==='data.geopf.fr'&&u.pathname==='/navigation/itineraire'))){
     walkCalls++;
     try{
      const response=await fetch(url,opts);
      const data=await response.clone().json().catch(()=>null);
      console.log('WALK_ROUTER_DIAG',JSON.stringify({call:walkCalls,host:u.hostname,status:response.status,ok:response.ok,summary:data?.trip?.summary??null,distance:data?.distance??null,duration:data?.duration??null,error:data?.error??data?.message??null}));
      return response;
     }catch(e){console.log('WALK_ROUTER_DIAG',JSON.stringify({call:walkCalls,host:u.hostname,error:String(e.message||e)}));throw e;}
    }
    assert.equal(url,'https://relais.invalid/functions/v1/mappy-rail-search','No additional fare or external rail API call is permitted');
    calls++;
    const args=JSON.parse(opts.body);
    assert.deepEqual(args.from,from);assert.deepEqual(args.to,to);
    assert.equal(args.arriveBy,true);
    assert.equal(Date.parse(args.when),Date.parse(deadline)-900000);
    const candidates=await execute(browser,args,stats);seen.push(...candidates);
    return {ok:true,json:async()=>({candidates})};
   }};
  sandbox.window=sandbox;const ctx=vm.createContext(sandbox);
  for(const p of [path.join(root,'transport-mission-hub.js'),path.join(root,'calc.js'),...(walkLive?[path.join(root,'transport-walking.js')]:[]),path.join(__dirname,'page.js')])
   vm.runInContext(fs.readFileSync(p,'utf8'),ctx);
  const Hub=sandbox.CPTransportHub;
  Hub.makeProviders=()=>({}); // Isolate only Mappy as the rail source.
  sandbox.CPGeo={chercherPoint:async()=>null,coordonnees:(_,c)=>c==='origin'?{...to,precision:'adresse'}:null,routeKm:()=>100,departVeille:()=>({}),POINTS:{}};
  sandbox.CP_SESSION_RELAIS=()=>({url:'https://relais.invalid'});
  const r=await sandbox.__prixChercher({mission:{pickup_start:deadline,pickup_end:deadline},
   home:{...from,precision:'adresse'},marche:3,mappySeul:true,mappyRouteActif:true});
  console.log('MAPPY_DIRECT_E2E',JSON.stringify({live,walkLive,calls,walkCalls,stats,accepted:r.mappyDiag,billet:r.aller,diag:r.diag}));
  assert.equal(calls,1);assert.ok(stats.directSearches>=1&&stats.directSearches<=2);
  assert.equal(stats.directSearches,1+(stats.directAlternativeAttempts||0));
  assert.ok(r.mappyDiag.directProviderJourneyAccepted>=1);assert.ok(r.mappyDiag.directQuoteUsed>=1);
  const b=r.aller;assert.ok(b?.prix>0);assert.equal(b.statutTarif,'verified');assert.equal(b.trajetAConfirmer,false);
  if(walkLive){assert.ok(walkCalls>=2,'Both public station access paths must be calculated');assert.ok(b.walkMeters>0&&b.walkMeters<=3000);}
  else assert.equal(b.walkMeters,0);
  assert.ok(Date.parse(b.arrivee)+900000<=Date.parse(deadline));
  assert.ok(seen.some(x=>Date.parse(x.journey.legs[0].departure)>=Date.parse(b.depart)&&Date.parse(x.journey.legs[0].arrival)<=Date.parse(b.arrivee)&&x.quote.cents===Math.round(b.prix*100)));
  // Independently exercise strict admission rules, including cumulative walking,
  // approximate addresses and a time margin that cannot be relaxed.
  const task={from:stationFrom,to:stationTo,fromPrecision:'adresse',toPrecision:'adresse',latestArrival:deadline};
  const leg=seen[0].journey.legs[0],j={feasible:true,legs:[leg],walkMeters:0,departure:leg.departure,arrival:leg.arrival,marginMinutes:15};
  assert.equal(sandbox.mappyRouteUsable(j,task,3,Hub),true);
  assert.equal(sandbox.mappyRouteUsable({...j,walkMeters:3001},task,3,Hub),false);
  assert.equal(sandbox.mappyRouteUsable(j,{...task,fromPrecision:'ville'},3,Hub),false);
  assert.equal(sandbox.mappyRouteUsable(j,{...task,latestArrival:leg.arrival},3,Hub),false);
  assert.equal(sandbox.mappyRouteUsable({...j,walkMeters:50,legs:[{kind:'walk',fromPoint:stationFrom,toPoint:stationFrom,distanceMeters:50,gpsEndpointsMatched:true,walkSource:'quelques mètres (vol d’oiseau)'},leg]},task,3,Hub),false);
  assert.equal(sandbox.mappyRouteUsable({...j,legs:[{...leg,fromPoint:{lat:stationFrom.lat+0.001,lon:stationFrom.lon}}]},task,3,Hub),false);
 }finally{if(browser)await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
