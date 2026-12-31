'use strict';
// Contrôle sur la tranche SNCF réellement publiée (data/gtfs/national-sncf-aura.zip), sans réseau :
// un même train ne doit plus occuper toutes les places du résultat.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const journeys=require('../transport-national-gtfs-journeys.js');
const zip=path.join(__dirname,'..','data','gtfs','national-sncf-aura.zip');
// Les tranches nationales sont republiées chaque semaine et ne couvrent que l'avenir : on contrôle
// toujours le premier vendredi situé au moins deux jours après aujourd'hui, jamais une date figée.
const day=new Date(Date.now()+2*86400000);
while(day.getUTCDay()!==5)day.setUTCDate(day.getUTCDate()+1);
const DATE=day.toISOString().slice(0,10),SATURDAY=new Date(day.getTime()+86400000).toISOString().slice(0,10);
const fetcher=async()=>new Response(fs.readFileSync(zip),{status:200,headers:{'content-type':'application/zip'}});
const search=(from,to)=>journeys.loadAndSearch({operator:'sncf',resource:{url:'https://example.org/national-sncf-aura.zip',format:'GTFS'},fetcher,
 from,to,date:DATE,earliestDeparture:'08:00:00',radiusMeters:3000,maxResults:20,includeTransfers:true});

test('Thonon → Genève : plusieurs départs distincts, un seul résultat direct par train',{skip:!fs.existsSync(zip)},async t=>{
 const {journeys:rows}=await search({lat:46.3688,lon:6.4816},{lat:46.2102,lon:6.1424});
 if(!rows.length)return t.skip('tranche publiée ne couvrant plus le '+DATE);
 const directs=rows.filter(r=>!r.legs);
 assert.equal(new Set(directs.map(r=>r.tripId+'|'+r.departure)).size,directs.length,'un direct par véhicule');
 assert.ok(new Set(rows.map(r=>r.departure)).size>=4,'au moins 4 heures de départ différentes : '+[...new Set(rows.map(r=>r.departure))].join(','));
 for(const t of rows.filter(r=>r.legs))assert.ok(!directs.some(d=>d.departure>=t.departure&&d.arrival<=t.arrival),'correspondance dominée par un direct');
});

test('Lyon Part-Dieu → Grenoble : pas de correspondance Perrache → Part-Dieu quand le direct existe',{skip:!fs.existsSync(zip)},async t=>{
 const {journeys:rows}=await search({lat:45.7606,lon:4.8593},{lat:45.1914,lon:5.7143});
 if(!rows.length)return t.skip('tranche publiée ne couvrant plus le '+DATE);
 assert.ok(rows.filter(r=>!r.legs).length>=5);
 assert.ok(!rows.some(r=>r.legs&&/Perrache/.test(r.originStop?.name||r.originStop?.stop_name||'')));
});

test('SNCF : la fiche retrouve la grille de la ligne même sans configuration globale',async()=>{
 globalThis.CPGTFSLoader=require('../transport-gtfs-loader.js');
 globalThis.CPSibraPlanner=require('../sibra-planner.js');
 const hub=require('../transport-mission-hub.js');
 const resource={url:'https://example.org/national-sncf-aura.zip',format:'GTFS'};
 const {journeys:rows}=await search({lat:45.7606,lon:4.8593},{lat:45.1914,lon:5.7143});
 const direct=rows.find(row=>!row.legs);
 assert.ok(direct?.routeId);
 const [result]=hub.fromNationalGTFS([direct],'sncf',resource);
 const source=hub.scheduleSourceForLeg(result.legs[0]);
 assert.equal(source.from,direct.fromStopId);
 assert.equal(source.to,direct.toStopId);
 const previousFetch=globalThis.fetch;
 try{
  globalThis.fetch=fetcher;
  const schedule=await hub.dayScheduleForLeg(source);
  assert.ok(schedule.length>1);
  assert.ok(schedule.some(row=>hub.hmFromSeconds(row.departureSeconds)===direct.departure.slice(0,5)));
 }finally{globalThis.fetch=previousFetch;}
});

// 31/12/2026 : BlaBlaCar Bus s'arrête le 6/01/2027 (Laurent) ; ses contrôles sur données réelles sont retirés.
for(const operator of ['flixbus']){
 test(operator+' : le bouton charge les départs du jour depuis le flux utilisé par la recherche',async()=>{
  globalThis.CPGTFSLoader=require('../transport-gtfs-loader.js');
  globalThis.CPSibraPlanner=require('../sibra-planner.js');
  const hub=require('../transport-mission-hub.js');
  const file='national-'+operator+'-aura.zip';
  const resource={url:'https://example.org/'+file,format:'GTFS'};
  const fetcher=async()=>new Response(fs.readFileSync(path.join(path.dirname(zip),file)));
  const {journeys:rows}=await journeys.loadAndSearch({operator,resource,fetcher,date:DATE,
   from:{lat:45.748,lon:4.826},to:{lat:45.1914,lon:5.7143},radiusMeters:5000});
  const direct=rows.find(row=>!row.legs);
  assert.ok(direct?.routeId);
  const [result]=hub.fromNationalGTFS([direct],operator,resource);
  const previousFetch=globalThis.fetch;
  try{
   globalThis.fetch=fetcher;
   const schedule=await hub.dayScheduleForLeg(hub.scheduleSourceForLeg(result.legs[0]));
   assert.ok(schedule.some(row=>hub.hmFromSeconds(row.departureSeconds)===direct.departure.slice(0,5)));
  }finally{globalThis.fetch=previousFetch;}
 });
}

test('BlaBlaCar Bus réel : tous les départs Lyon Gerland → Saint-Exupéry, plusieurs parcours',{skip:'BlaBlaCar Bus s’arrête le 6/01/2027'},async()=>{
 const file=path.join(path.dirname(zip),'national-blablacarBus-paris-marseille.zip');
 const loader=require('../transport-gtfs-loader.js');
 const indexer=require('../transport-gtfs-index.js');
 const date=DATE;
 const bytes=fs.readFileSync(file);
 const feed=await loader.loadResource({url:'https://example.org/'+path.basename(file),format:'GTFS'},
  {fetcher:async()=>new Response(bytes),indexServiceDates:[date]});
 const rides=indexer.directTrips(feed.files,feed.index,date,'XYL','LYS');
 assert.ok(rides.length>1);
 assert.ok(new Set(rides.map(ride=>feed.index.routeById.get(ride.routeId).route_long_name)).size>1);
 const previous={fetch:globalThis.fetch,CPGTFSIndex:globalThis.CPGTFSIndex,CPGTFSLoader:globalThis.CPGTFSLoader};
 try{
  globalThis.fetch=async()=>new Response(bytes);
  globalThis.CPGTFSIndex=indexer;
  globalThis.CPGTFSLoader=loader;
  const hub=require('../transport-mission-hub.js');
  const rows=await hub.dayScheduleForLeg({networkUrls:['https://example.org/national-blablacarBus-paris-marseille.zip'],
   routeId:rides[0].routeId,from:'XYL',to:'LYS',serviceDate:date});
  assert.equal(rows.length,rides.length,'les parcours différents desservant les deux mêmes arrêts restent visibles');
  assert.ok(rows.every(row=>row.terminus));
 }finally{Object.assign(globalThis,previous);}
});

const lyon={lat:45.7504,lon:4.829};
const marseille={lat:43.303,lon:5.380};
for(const [slug,bounds,from,to] of [
 ['paris-lyon',[45.55,2.15,49.05,5.45],{lat:48.8443,lon:2.373},lyon],
 ['lyon-marseille',[43.10,3.65,46.15,5.85],lyon,marseille],
 ['paris-marseille',[43.10,2.15,49.05,5.85],{lat:48.8443,lon:2.373},marseille],
 ['marseille-toulouse',[43.05,1.25,44.25,5.65],marseille,{lat:43.611,lon:1.454}]
]){
test(slug+' charge un seul extrait par opérateur et fournit la grille du trajet',async()=>{
 globalThis.CPGTFSLoader=require('../transport-gtfs-loader.js');
 globalThis.CPSibraPlanner=require('../sibra-planner.js');
 const hub=require('../transport-mission-hub.js');
 const task={from,to,earliestDeparture:DATE+'T06:00:00+01:00'};
 const suffix='_'+slug.replaceAll('-','_');
 const operators=['sncf','flixbus'];
 const loads=[];
 const fetcher=async url=>{
  loads.push(url);
  return new Response(fs.readFileSync(path.join(path.dirname(zip),new URL(url).pathname.split('/').pop())));
 };
 const nationalGTFSResources=Object.fromEntries(operators.flatMap(operator=>[
  [operator,{url:'https://example.org/national-'+operator+'-aura.zip',bounds:[44,3.6,46.7,7.4]}],
  [operator+suffix,{operator,url:'https://example.org/national-'+operator+'-'+slug+'.zip',
   bounds}]
 ]));
 const providers=hub.makeProviders({CPNationalGTFSJourneys:journeys},{nationalGTFSResources,fetcher});
 const previousFetch=globalThis.fetch;
 try{
  globalThis.fetch=fetcher;
  for(const operator of operators){
   const aura=providers['national_'+operator],corridor=providers['national_'+operator+suffix];
   assert.equal(aura.enabled(task),false);
   assert.equal(corridor.enabled(task),true);
   assert.equal(corridor.enabled({...task,to:{lat:47.22,lon:-1.55}}),false);
   const trips=await corridor.run(task);
   const [trip]=trips;
   assert.ok(trip);
   if(slug==='paris-marseille'){
    const localDay=new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',dateStyle:'short'});
    const crossesMidnight=journey=>localDay.format(new Date(journey.legs[0].departure))!==
     localDay.format(new Date(journey.legs.at(-1).arrival));
    const candidate=trips.find(journey=>crossesMidnight(journey)===(operator!=='sncf'));
    assert.ok(candidate,operator+' : trajet '+(operator==='sncf'?'du jour':'après minuit'));
    const assessed=hub.assess(candidate,task,()=>null);
    assert.equal(assessed.reasons.some(reason=>reason.includes('hors plage de jour')),operator!=='sncf',operator);
    const reverse={...task,from:to,to:from};
    assert.equal(corridor.enabled(reverse),true);
    assert.ok((await corridor.run(reverse)).length>0,operator+' Marseille → Paris');
   }
   if(slug==='marseille-toulouse'){
    const reverse={...task,from:to,to:from};
    assert.equal(corridor.enabled(reverse),true);
    for(const [direction,candidates] of [[task,trips],[reverse,await corridor.run(reverse)]]){
     assert.ok(candidates.some(candidate=>candidate.legs.length===1&&
      !hub.assess(candidate,direction,()=>null).reasons.some(reason=>reason.includes('hors plage de jour'))),operator);
    }
   }
   for(const leg of trip.legs){
    const source=hub.scheduleSourceForLeg(leg);
    assert.ok(source?.networkUrls[0].endsWith('-'+slug+'.zip'));
    const schedule=await hub.dayScheduleForLeg(source);
    const time=new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',hour:'2-digit',minute:'2-digit'}).format(new Date(leg.departure));
    assert.ok(schedule.some(row=>hub.hmFromSeconds(row.departureSeconds)===time));
   }
  }
  assert.ok(loads.every(url=>url.endsWith('-'+slug+'.zip')));
 }finally{globalThis.fetch=previousFetch;}
});
}

test('les fenêtres SNCF réutilisent les directs du même jour et filtrent chacune leurs horaires',async()=>{
 const loader=require('../transport-gtfs-loader.js');
 const indexer=require('../transport-gtfs-index.js');
 const resource={url:'https://example.org/national-sncf-aura.zip',format:'GTFS'};
 const date=DATE;
 const {files,index}=await loader.loadResource(resource,{fetcher,indexServiceDates:[date],retainSourceTables:false});
 const base={operator:'sncf',files,date,from:{lat:45.7606,lon:4.8593},to:{lat:45.1914,lon:5.7143},
  radiusMeters:3000,maxResults:20,includeTransfers:false};
 const windows=[{latestArrival:'10:00:00'},{earliestDeparture:'13:00:00'},{latestArrival:'16:00:00'}];
 const expected=windows.map(window=>journeys.search({...base,...window,index:{...index}}));
 const original=indexer.nearbyDirectTrips;
 let scans=0;
 try{
  indexer.nearbyDirectTrips=(...args)=>{scans++;return original(...args);};
  const actual=windows.map(window=>journeys.search({...base,...window,index}));
  assert.deepEqual(actual,expected);
  assert.ok(actual.every(rows=>rows.length>0));
  assert.equal(scans,1);
  journeys.search({...base,index,radiusMeters:4000});
  assert.equal(scans,2);
 }finally{indexer.nearbyDirectTrips=original;}
});

test('le repli national à 5 km réutilise l’archive indexée à 3 km',async()=>{
 let downloads=0;
 const options={operator:'sncf',resource:{url:'https://example.org/national-sncf-aura.zip',format:'GTFS'},
  fetcher:async()=>{downloads++;return fetcher();},feedByDate:new Map(),date:DATE,
  from:{lat:45.7606,lon:4.8593},to:{lat:45.1914,lon:5.7143}};
 for(const radiusMeters of [3000,5000]){
  const result=await journeys.loadAndSearch({...options,radiusMeters});
  assert.ok(result.journeys.length);
 }
 assert.equal(downloads,1);
 await journeys.loadAndSearch({...options,date:SATURDAY});
 assert.equal(downloads,2);
});

test('deux créneaux sans worker partagent le chargement même si le premier est annulé',async()=>{
 const hub=require('../transport-mission-hub.js');
 const controller=new AbortController();
 let downloads=0,release;
 const gate=new Promise(resolve=>{release=resolve;});
 const providers=hub.makeProviders({CPNationalGTFSJourneys:journeys},{
  fetcher:async()=>{downloads++;await gate;return fetcher();},
  nationalGTFSResources:{sncf:{url:'https://example.org/national-sncf-aura.zip'}}
 });
 const task={from:{lat:45.7606,lon:4.8593},to:{lat:45.1914,lon:5.7143},earliestDeparture:DATE+'T08:00:00+01:00'};
 try{
  const first=providers.national_sncf.run(task,controller.signal);
  const second=providers.national_sncf.run({...task,earliestDeparture:DATE+'T13:00:00+01:00'});
  controller.abort();
  await assert.rejects(first,{name:'AbortError'});
  release();
  assert.ok((await second).length);
  assert.equal(downloads,1);
 }finally{release();providers.dispose();}
});
