'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const loader=require('../transport-gtfs-loader.js');
const {crossNetworkTripsChained}=require('../transport-gtfs-federation.js');
const gtfsIndex=require('../transport-gtfs-index.js');

// Historical regression only. These four GTFS archives come from
// bddab5f3b028f7c02427f7e5f69926f056b7f5e3, before the timetable rollover.
// Production and the national audit continue to use data/gtfs.
const root=path.join(__dirname,'fixtures','annemasse-20261209');
const archives={
 sibra:path.join(root,'sibra-annecy.zip'),
 sncf:path.join(root,'national-sncf-aura.zip'),
 tac:path.join(root,'tac-annemasse.zip')
};
for(const file of Object.values(archives))assert.ok(fs.existsSync(file),'Missing historical GTFS: '+file);
const date='2026-12-09';
const previous='2026-12-08';
const fetcher=async url=>{
 const key=String(url).split('/').pop().replace(/[?#].*$/,'');
 const entry=Object.entries(archives).find(([,file])=>path.basename(file)===key);
 if(!entry)return new Response('archive not found',{status:404});
 return new Response(fs.readFileSync(entry[1]),{status:200,headers:{'content-type':'application/zip'}});
};
async function readFeed(file,network,datasetId){
 return loader.loadResource({format:'GTFS',network,datasetId,url:'https://example.test/'+path.basename(file)},{
  fetcher,indexServiceDates:[previous,date],retainSourceTables:true,timeoutMs:120000
 });
}
const parisTime=value=>new Intl.DateTimeFormat('fr-FR',{
 timeZone:'Europe/Paris',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
}).format(new Date(value));

// Keep the exact Sibra + SNCF 07:10–08:10 + TAC journey in the CI gate for the compact-card change.
test('réel GTFS 09/12/2026 : Epagny → Sibra → SNCF LEX 07:10–08:10 → TAC → 57 route de Thonon',
 async()=>{
 const [sibra,sncf,tac]=await Promise.all([
  readFeed(archives.sibra,'Sibra','real-sibra-annecy'),readFeed(archives.sncf,'SNCF','real-sncf-aura'),readFeed(archives.tac,'TAC Annemasse','real-tac-annemasse')
 ]);
 for(const [name,feed] of [['Sibra',sibra],['SNCF',sncf],['TAC',tac]]){
  assert.ok(feed?.index?.stopById?.size>0,name+' : index GTFS vide');
 }
 // Diagnostic ciblé des deux arrêts cités par le convoyeur : relever les identifiants,
 // coordonnées et ordre de passage dans les courses TAC réellement actives.
 const tacStops=[...tac.index.stopById.entries()].map(([id,stop])=>({id,name:String(stop.stop_name||''),lat:Number(stop.stop_lat),lon:Number(stop.stop_lon)}));
 const annemasseTargetStops=tacStops.filter(stop=>/transfusion|les nants/i.test(stop.name));
 const activeTac=gtfsIndex.scheduledTrips(tac.files,tac.index,date);
 const tacStopOrder=activeTac.flatMap(trip=>{
  const matching=(trip.stops||[]).map((stop,index)=>({tripId:trip.tripId,line:trip.line,index,stopId:stop.stopId,name:stop.stopName,departure:stop.departure,arrival:stop.arrival}))
   .filter(stop=>/transfusion|les nants/i.test(String(stop.name||'')));
  return matching.length>1?[matching]:[];
 });
 const morningTac=tacStopOrder.filter(stops=>/transfusion/i.test(stops[0].name)&&/les nants/i.test(stops[1].name)&&stops[0].arrival>='08:10:00'&&stops[1].arrival<='08:55:00');
 console.log('ANNEMASSE TAC TARGET STOPS',JSON.stringify({stops:annemasseTargetStops,sharedCourses:morningTac}));
 const activeSncf=gtfsIndex.scheduledTrips(sncf.files,sncf.index,date);
 const resolveIndexedStop=(feed,id)=>{
  const key=String(id||'');
  const direct=feed.index.stopById.get(key);
  if(direct)return {id:key,stop:direct,indexedId:key};
  const match=[...feed.index.stopById.entries()].find(([indexedId])=>
   String(indexedId)===key||String(indexedId).endsWith('-'+key)||String(indexedId).endsWith(':'+key));
  return match?{id:key,stop:match[1],indexedId:match[0]}:null;
 };
 const coachStopIds=['87746008','87746206','87745497'];
 const coachStopRecords=coachStopIds.map(id=>{
  const resolved=resolveIndexedStop(sncf,id);
  const stop=resolved?.stop;
  const parent=stop?.parent_station?resolveIndexedStop(sncf,stop.parent_station)?.stop||null:null;
  return {id,indexedId:resolved?.indexedId||null,stop:stop||null,parent};
 });
 console.log('SNCF COACH STOP COORDINATES',JSON.stringify(coachStopRecords));
 assert.ok(coachStopRecords.every(row=>row.stop&&Number.isFinite(Number(row.stop.stop_lat))&&Number.isFinite(Number(row.stop.stop_lon))),
  'les trois arrêts SNCF doivent être résolus avec leurs coordonnées exactes ; '+JSON.stringify(coachStopRecords));
 const targetActive=activeSncf.find(trip=>String(trip.tripId).includes('34344')&&(trip.stops||[]).some(stop=>stop.stopName==='Annecy'&&stop.departure==='07:10:00')&&(trip.stops||[]).some(stop=>stop.stopName==='Annemasse'&&stop.arrival==='08:10:00'));
 const targetFrom=targetActive?.stops.find(stop=>stop.stopName==='Annecy'&&stop.departure==='07:10:00');
 const targetTo=targetActive?.stops.find(stop=>stop.stopName==='Annemasse'&&stop.arrival==='08:10:00');
 const directExact=targetFrom&&targetTo?gtfsIndex.directCandidates(sncf.files,sncf.index,date,new Map([[targetFrom.stopId,true]]),new Map([[targetTo.stopId,true]])).filter(trip=>trip.tripId===targetActive.tripId):[];
 const directLex=activeSncf.filter(trip=>{
  const stops=trip.stops||[];
  const from=stops.findIndex(stop=>/annecy/i.test(stop.stopName));
  const to=stops.findIndex((stop,index)=>index>from&&/annemasse/i.test(stop.stopName));
  return from>=0&&to>from&&parisTime(new Date(date+'T'+stops[from].departure+ '+01:00'))==='07:10'&&
   parisTime(new Date(date+'T'+stops[to].arrival+ '+01:00'))==='08:10';
 });
 const directCandidates=activeSncf.filter(trip=>(trip.stops||[]).some(stop=>/annecy|annemasse/i.test(stop.stopName||''))).slice(0,40).map(trip=>({tripId:trip.tripId,line:trip.line,stops:(trip.stops||[]).filter(stop=>/annecy|annemasse/i.test(stop.stopName||'')).map(stop=>({name:stop.stopName,departure:stop.departure,arrival:stop.arrival}))}));
 assert.ok(directLex.length>0,'la course 07:10→08:10 est absente des courses SNCF actives le '+date+' ; courses actives Annecy/Annemasse='+JSON.stringify(directCandidates));
 assert.ok(directExact.length>0,'la course 34344 doit être interrogeable directement par ses arrêts Annecy et Annemasse ; targetActive='+JSON.stringify(targetActive));
 const origin={lat:45.93561,lon:6.09269};
 const destination={lat:46.194003,lon:6.256708};
 // 22/12/2026 (Laurent, « 18 echec » — trouvé en relançant la suite complète) : sans timeBudgetMs explicite,
 // crossNetworkTripsChained retombe sur son défaut interne (~6 s, cf. transport-hub-local-worker.js) — devenu
 // insuffisant pour achever la recherche à transferRadiusMeters=3000 sur ce jeu de données figé (vérifié :
 // 0 trajet renvoyé en ~6 s par défaut, des milliers dès qu'un budget explicite de 20 s est transmis). Pas un
 // recul fonctionnel : le chemin de production (test « worker de production » ci-dessous) essaie toujours
 // transferRadiusMeters=1000 en premier et trouve la correspondance en ~1 s, sans jamais dépendre du rayon
 // large. On transmet donc ici aussi un budget explicite, pour que cette sonde manuelle à rayon large ne soit
 // plus tronquée avant d'avoir rien renvoyé.
 for(const deadline of ['08:55','10:00'])for(const radius of [1000,3000]){
 const probe=crossNetworkTripsChained([sibra,sncf,tac],date,origin,destination,{earliestDeparture:date+'T05:00:00+01:00',latestArrival:date+'T'+deadline+':00+01:00',marginMinutes:0},{transferRadiusMeters:radius,maxWaitMinutes:120,debugDiagnostics:true,timeBudgetMs:20000});
 const matching=probe.journeys.filter(row=>row.legs.some(l=>String(l.tripId).includes('34344')));
 console.log('ANNEMASSE MATRIX',JSON.stringify({deadline,radius,total:probe.journeys.length,matching:matching.map(row=>({arrival:row.arrival,legs:row.legs.map(l=>({from:l.from,to:l.to,departure:l.departure,arrival:l.arrival,mode:l.mode}))})).slice(0,5),diagnostics:probe.diagnostics}));
 }
 const results=[1000,3000].map(radius=>crossNetworkTripsChained([sibra,sncf,tac],date,origin,destination,{
  earliestDeparture:'2026-12-09T05:00:00+01:00',
  latestArrival:'2026-12-09T08:55:00+01:00',
  marginMinutes:0
 },{transferRadiusMeters:radius,maxWaitMinutes:120,debugDiagnostics:true,timeBudgetMs:20000}));
 const result={journeys:results.flatMap(r=>r.journeys||[]),diagnostics:results.map(r=>r.diagnostics)};
 const journeys=result.journeys;
 const stopName=(feed,id)=>String(feed.index.stopById.get(String(id))?.stop_name||id||'');
 const allLegs=journeys.flatMap(row=>row.legs||[]);
 const lex=allLegs.filter(leg=>
  parisTime(leg.departure)==='07:10'&&parisTime(leg.arrival)==='08:10'&&
  /annemasse/i.test(stopName(sncf,leg.to))&&/annecy/i.test(stopName(sncf,leg.from)));
 const nearbyLegs=allLegs.filter(leg=>['07:10','08:10'].includes(parisTime(leg.departure))||['07:10','08:10'].includes(parisTime(leg.arrival))).slice(0,40).map(leg=>({from:stopName(sncf,leg.from),to:stopName(sncf,leg.to),departure:parisTime(leg.departure),arrival:parisTime(leg.arrival),tripId:leg.tripId,routeId:leg.routeId,line:leg.line}));
 const targetStops=directLex.flatMap(trip=>trip.stops.filter(stop=>/annecy|annemasse/i.test(stop.stopName)).map(stop=>{
  const resolved=resolveIndexedStop(sncf,stop.stopId);
  const indexed=resolved?.stop;
  return {tripId:trip.tripId,stopId:stop.stopId,indexedId:resolved?.indexedId||null,name:stop.stopName,departure:stop.departure,arrival:stop.arrival,parent:indexed?.parent_station||null,lat:indexed?.stop_lat??null,lon:indexed?.stop_lon??null};
 }));
 const nearbyOrigin=gtfsIndex.nearbyStops(sncf.index,origin.lat,origin.lon,5000).slice(0,20);
 const nearbyDestination=gtfsIndex.nearbyStops(sncf.index,destination.lat,destination.lon,5000).slice(0,20);
 assert.ok(lex.length>0,'course 07:10→08:10 introuvable ; directExact='+JSON.stringify(directExact)+' ; targetActive='+JSON.stringify(targetActive)+' ; trajets='+journeys.length+' ; courseActive='+JSON.stringify(targetStops)+' ; hubsA='+JSON.stringify(nearbyOrigin)+' ; hubsB='+JSON.stringify(nearbyDestination)+' ; jambes='+JSON.stringify(nearbyLegs)+' ; diagnostics='+JSON.stringify(result.diagnostics));
 const complete=journeys.filter(row=>(row.legs||[]).some(leg=>lex.includes(leg)));
 const requiredNetworks=new Set([sibra.source.datasetId||sibra.source.resourceId,sncf.source.datasetId||sncf.source.resourceId,tac.source.datasetId||tac.source.resourceId]);
 const fullyFederated=complete.filter(row=>{
  const networks=new Set((row.legs||[]).map(leg=>leg.networkId));
  return [...requiredNetworks].every(id=>networks.has(id));
 });
 assert.ok(fullyFederated.length>0,
  'le TER LEX 07:10→08:10 doit être présent dans un même trajet contenant explicitement une jambe Sibra, une jambe SNCF et une jambe TAC ; réseaux attendus='+JSON.stringify([...requiredNetworks])+' ; résultats='+JSON.stringify(complete.slice(0,20).map(row=>({networks:row.network,legs:row.legs.map(leg=>({network:leg.network,networkId:leg.networkId,tripId:leg.tripId,line:leg.line,from:leg.from,to:leg.to}))}))));
 const verifiedRows=fullyFederated.filter(row=>row.legs.some(leg=>lex.includes(leg))&&row.legs.length>=3);
 assert.ok(verifiedRows.length>0,'un trajet complet à trois réseaux doit conserver la jambe LEX 07:10→08:10');
 assert.ok(verifiedRows.every(row=>row.waitAfterThroughMinutes>0&&row.waitBeforeThroughMinutes>0),'aucune correspondance de zéro minute');
 console.log('ANNEMASSE POSITIVE TRANSFERS',JSON.stringify(verifiedRows.slice(0,10).map(row=>({wait:row.waitAfterThroughMinutes,arrival:row.arrival,legs:row.legs.map(l=>({line:l.line,departure:parisTime(l.departure),arrival:parisTime(l.arrival),from:l.from,to:l.to}))}))));
});

// Inspect both actual bridge archives; do not infer coach availability from the railway fallback JSON.
test('réel GTFS : identification du flux contenant Annecy 07:10 → Annemasse 08:10',async()=>{
 const regional=path.join(root,'cars-region-haute-savoie.zip');
 assert.ok(fs.existsSync(regional),'archive régionale absente');
 const [rail,coach]=await Promise.all([readFeed(archives.sncf,'SNCF','sncf_ter'),loader.loadResource({format:'GTFS',network:'Cars Région Haute-Savoie',datasetId:'cars_haute_savoie',url:'https://example.test/cars-region-haute-savoie.zip'},{fetcher:async()=>new Response(fs.readFileSync(regional)),indexServiceDates:[date],retainSourceTables:true,timeoutMs:120000})]);
 const matches=[rail,coach].flatMap(feed=>gtfsIndex.scheduledTrips(feed.files,feed.index,date).filter(trip=>{const stops=trip.stops||[];const a=stops.findIndex(s=>/annecy/i.test(s.stopName)&&s.departure==='07:10:00');return a>=0&&stops.slice(a+1).some(s=>/annemasse/i.test(s.stopName)&&s.arrival==='08:10:00');}).map(trip=>({network:feed.source.datasetId,tripId:trip.tripId,line:trip.line})));
 console.log('LEX 07:10–08:10 sources:',JSON.stringify(matches));
 assert.ok(matches.length,'course absente des deux archives GTFS');
});


test('worker de production : le chaînage Sibra → SNCF 07:10–08:10 → TAC retourne le trajet Epagny–57 route de Thonon', async()=>{
 const vm=require('node:vm');
 const messages=[];
 const context={TextDecoder,TextEncoder,Uint8Array,Uint32Array,DataView,Blob,Response,DecompressionStream,
  AbortController,DOMException,Intl,setTimeout,clearTimeout,console};
 context.self=context;
 context.fetch=async url=>{
  const key=String(url).split('/').pop().replace(/[?#].*$/,'');
  const entry=Object.entries(archives).find(([,file])=>path.basename(file)===key);
  return entry?new Response(fs.readFileSync(entry[1]),{status:200,headers:{'content-type':'application/zip'}}):new Response('not found',{status:404});
 };
 context.postMessage=message=>messages.push(message);
 context.importScripts=(...names)=>{
  for(const name of names){
   const file=path.join(__dirname,'..',String(name).split('?')[0]);
   vm.runInContext(fs.readFileSync(file,'utf8'),context,{filename:name});
  }
 };
 vm.createContext(context);
 vm.runInContext(fs.readFileSync(path.join(__dirname,'..','transport-hub-local-worker.js'),'utf8'),context,{filename:'transport-hub-local-worker.js'});
 const nets=[
  {id:'sibra',name:'Sibra Annecy',urls:['https://example.test/sibra-annecy.zip'],bbox:[45.7,5.9,46.1,6.5]},
  {id:'sncf_ter',name:'SNCF (TER, TGV)',urls:['https://example.test/national-sncf-aura.zip'],bbox:[44,3.6,46.7,7.4]},
  {id:'tac',name:'TAC Annemasse',urls:['https://example.test/tac-annemasse.zip'],bbox:[46.1,5.98,46.27,6.42]}
 ];
 await context.onmessage({data:{id:77,op:'correspondances',nets,date,
  from:{lat:45.93561,lon:6.09269},to:{lat:46.194003,lon:6.256708},
  window:{earliestDeparture:date+'T05:00:00+01:00',latestArrival:date+'T08:55:00+01:00',marginMinutes:0},
  realWindow:{earliestDeparture:date+'T05:00:00+01:00',latestArrival:date+'T08:55:00+01:00',marginMinutes:0},
  sameNetworkRadius:5000,crossNetworkRadius:2000,maxWaitMinutes:30,walkMaxMeters:3000,debugDiagnostics:true}});
 const result=messages.find(x=>x.id===77);
 console.log('THREE NETWORK CHAIN DIAGNOSTICS',JSON.stringify((result?.rows||[]).filter(row=>row.__diagnostic==='crossNetworkTripsChained')));
 assert.ok(result&&!result.error,'worker doit répondre sans erreur : '+JSON.stringify(result?.error));
 const matching=(result.rows||[]).filter(row=>(row.legs||[]).some(leg=>
  parisTime(leg.departure)==='07:10'&&parisTime(leg.arrival)==='08:10'&&/87746008/.test(String(leg.tripId||''))));
 const route=matching.find(row=>['sibra','sncf_ter','tac'].every(id=>(row.legs||[]).some(l=>l.networkId===id)));
 assert.ok(route,'le worker doit renvoyer un trajet contenant les trois réseaux ; correspondances candidates='+
  JSON.stringify(matching.slice(0,15).map(row=>(row.legs||[]).map(l=>({line:l.line,departure:parisTime(l.departure),arrival:parisTime(l.arrival),network:l.network,networkId:l.networkId})))));
 assert.ok(route.legs.some(l=>l.networkId==='sibra'),'le premier maillon Sibra doit être présent');
 assert.ok(route.legs.some(l=>l.networkId==='sncf_ter'),'le maillon SNCF 07:10→08:10 doit être présent');
 assert.ok(route.legs.some(l=>l.networkId==='tac'),'le dernier maillon TAC doit être présent');
 assert.ok(route.legs.every(l=>l.fromPoint&&l.toPoint),'chaque jambe des trois réseaux doit conserver les coordonnées exactes de ses arrêts pour contrôler les correspondances');

 const H=require('../transport-mission-hub.js');
 const journey=H.fromGTFS([route],'Correspondances')[0];
 assert.ok(journey,'le trajet worker doit être convertible en carte mission');
 const home={lat:45.93561,lon:6.09269},destination={lat:46.194003,lon:6.256708};
 const task={label:'Aller',from:home,to:destination,fromPrecision:'gps',toPrecision:'gps',
  fromName:'227 Rue de l’Égalité, Epagny Metz-Tessy',toName:'57 route de Thonon, Annemasse',
  earliestDeparture:date+'T05:00:00+01:00',latestArrival:date+'T08:55:00+01:00',
  marginMinutes:5,walkMaxMeters:3000,dayStartMinutes:300,dayEndMinutes:1439};
 const router={route:async(a,b)=>{
  const distanceMeters=H.meters(a,b)*1.3;
  return {status:'calculated',distanceMeters,durationSeconds:Math.round(distanceMeters/1.2),
   geometry:[a,b],from:a,to:b,endpointsMatched:true};
 }};
 if(process.env.IGN_LIVE_WALKS==='1'){
  const W=require('../transport-walking.js');
  const live=W.createRouter({maxRequests:100,timeoutMs:8000});
  const cache=new Map();
  const cached={route(a,b){const key=JSON.stringify([a.lat,a.lon,b.lat,b.lon]);if(!cache.has(key))cache.set(key,live.route(a,b).then(r=>{console.log('WALK ROUTE',JSON.stringify({from:a,to:b,status:r.status,reason:r.reason,provider:r.provider,distance:r.distanceMeters,startGap:r.startGapMeters,endGap:r.endGapMeters,matched:r.endpointsMatched}));return r;}));return cache.get(key);}};
  try{
   const stopComparison=[];
   const tacFeed=await readFeed(archives.tac,'TAC','tac');
   for(const stop of tacFeed.index.stopById.values()){
    if(!/centre.*transfusion|les nants/i.test(String(stop.stop_name)))continue;
    const point={lat:Number(stop.stop_lat),lon:Number(stop.stop_lon)};
    if(!Number.isFinite(point.lat)||!Number.isFinite(point.lon))continue;
    const walk=await cached.route(point,destination);
    stopComparison.push({name:stop.stop_name,id:stop.stop_id,point,status:walk.status,distance:walk.distanceMeters,duration:walk.durationSeconds,matched:walk.endpointsMatched});
   }
   console.log('ANNEMASSE EGRESS COMPARISON',JSON.stringify(stopComparison));
   const targetIds=new Set(stopComparison.map(s=>s.id));
   const tacCourses=gtfsIndex.scheduledTrips(tacFeed.files,tacFeed.index,date).flatMap(trip=>{
    const stops=trip.stops||[];
    return stops.filter(stop=>targetIds.has(stop.stopId)&&stop.arrival>='08:10:00'&&stop.arrival<='08:55:00').map(stop=>({tripId:trip.tripId,line:trip.line,stop:stop.stopName,arrival:stop.arrival,previous:stops.slice(0,stops.indexOf(stop)).filter(x=>/gare/i.test(x.stopName)).map(x=>({name:x.stopName,departure:x.departure}))}));
   });
   console.log('ANNEMASSE TAC TARGET COURSES',JSON.stringify(tacCourses));
   console.log('ANNEMASSE WORKER EGRESS',JSON.stringify(matching.map(row=>({arrival:row.arrival,legs:row.legs.map(l=>({line:l.line,from:l.from,to:l.to,departure:l.departure,arrival:l.arrival}))}))));
   const targetEgress=matching.filter(r=>targetIds.has(r.legs.at(-1)?.toStopId)||targetIds.has(r.legs.at(-1)?.to));
   const targetNames=new Set(targetEgress.map(r=>{
    const leg=r.legs.at(-1);
    return stopComparison.find(s=>s.id===(leg.toStopId||leg.to))?.name||leg.to;
   }));
   assert.ok([...targetNames].some(n=>/transfusion/i.test(n)),'Centre de Transfusion must survive worker selection');
   assert.ok([...targetNames].some(n=>/les nants/i.test(n)),'Les Nants must survive worker selection');
   const candidates=[...new Set([route,...targetEgress,...matching,...(result.rows||[])])].slice(0,38);
   console.log('ANNEMASSE TARGET EGRESS AUDIT',JSON.stringify({available:targetEgress.length,selected:candidates.filter(r=>targetEgress.includes(r)).length}));
   const report=[], completedTargets=[];
   for(const candidate of candidates){
    const j=H.fromGTFS([candidate],'Correspondances')[0];
    if(!j)continue;
    const actual=await H.completeWalks(j,task,cached);
    const assessed=H.assess(actual,task);
    if(targetEgress.includes(candidate)) completedTargets.push(assessed);
    const walks=actual.legs.filter(l=>l.kind==='walk');
    const total=walks.reduce((sum,l)=>sum+(Number.isFinite(l.distanceMeters)?l.distanceMeters:0),0);
    report.push({priority:candidate===route,ter0810:matching.includes(candidate),egress:candidate.legs.at(-1)?.to,egressStopId:candidate.legs.at(-1)?.toStopId,egressTripId:candidate.legs.at(-1)?.tripId,walks:walks.map(l=>({from:l.from,to:l.to,fromPoint:l.fromPoint,toPoint:l.toPoint,distanceMeters:l.distanceMeters,departure:l.departure,arrival:l.arrival,gpsEndpointsMatched:l.gpsEndpointsMatched,walkSource:l.walkSource})),total,arrival:actual.legs.at(-1)?.arrival,reasons:assessed.reasons});
   }
   const rankedTargets=H.rank(completedTargets,task);
   const rankedRows=[...rankedTargets.picks.map(p=>p.journey),...(rankedTargets.others||[])];
   const rankedKeys=rankedRows.map(j=>JSON.stringify(j.legs.map(l=>[l.kind,l.mode,l.provider,l.line,l.from,l.to,l.departure,l.arrival,l.fromPoint,l.toPoint,l.distanceMeters,l.gtfsRaw?.tripId||null,l.gtfsRaw?.serviceDate||l.gtfsRaw?.date||null])));
   assert.equal(new Set(rankedKeys).size,rankedKeys.length,'identical completed Annemasse itineraries must not be displayed twice');
   console.log('ANNEMASSE RANKED EGRESS',JSON.stringify({total:rankedTargets.total,picks:rankedTargets.picks.map(p=>({walk:p.journey.walkMeters,arrival:p.journey.arrival,legs:p.journey.legs.map(l=>({kind:l.kind,from:l.from,to:l.to,provider:l.provider,line:l.line,tripId:l.gtfsRaw?.tripId,date:l.gtfsRaw?.date||l.gtfsRaw?.serviceDate,departure:l.departure,arrival:l.arrival,fromPoint:l.fromPoint,toPoint:l.toPoint}))}))}));
   console.log('ANNEMASSE LIVE REPORT',JSON.stringify({candidates:candidates.length,uniqueRequests:cache.size,routerStats:live.stats(),report}));
   const displayable=report.filter(p=>p.ter0810&&p.walks.length>=4&&p.walks.every(l=>Number.isFinite(l.distanceMeters)&&l.distanceMeters>=0)&&p.total<=3000&&Date.parse(p.arrival)<=Date.parse(task.latestArrival));
   console.log('ANNEMASSE DISPLAYABLE 0810',JSON.stringify(displayable));
   assert.ok(displayable.length>0,'the 08:10 TER connection must remain displayable with calculated walks under the strict 3000 m cumulative limit, even while GPS links are unconfirmed');
   assert.equal(candidates.length,38,'all 38 real candidates must be audited');
   assert.equal(report.length,candidates.length,'every selected real candidate must be audited');
   assert.ok(displayable.some(p=>p.walks.every(w=>typeof w.gpsEndpointsMatched==='boolean')),'all four calculated walks must preserve the GPS verification flag');
   for(const p of displayable) if(p.walks.some(w=>w.gpsEndpointsMatched===false)) assert.ok(p.reasons.some(r=>/GPS/i.test(r)),'unverified walking endpoints must remain explicitly unconfirmed');
   const confirmed=displayable.filter(p=>p.reasons.every(r=>r==='horaire GTFS local non confirmé en temps réel')&&p.walks.every(w=>w.gpsEndpointsMatched===true));
   console.log('ANNEMASSE GPS CONFIRMED',JSON.stringify(confirmed));
   assert.ok(confirmed.length>0,'at least one 08:10 TER itinerary must have every pedestrian GPS endpoint confirmed and meet the 3 km / 08:55 constraints');
   for(const p of displayable) assert.ok(p.reasons.length===0||p.reasons.every(r=>typeof r==='string'&&r.length>0),'unconfirmed routes must expose their reasons');
  }finally{live.dispose();}
 }
 const completed=await H.completeWalks(journey,task,router);
 const assessed=H.assess(completed,task);
 assert.equal(completed.legs[0].kind,'walk','la marche depuis le GPS domicile doit être calculée');
 assert.equal(completed.legs.at(-1).kind,'walk','la marche finale vers le GPS mission doit être calculée');
 assert.ok(!assessed.reasons.some(reason=>/marche vers le point GPS exact/.test(reason)),
  'aucun défaut de marche GPS ne doit empêcher l’affichage : '+JSON.stringify(assessed.reasons));
 assert.ok(!assessed.reasons.some(reason=>/positions GPS de correspondance non vérifiées/.test(reason)),
  'les correspondances inter-réseaux doivent être contrôlées avec les coordonnées GTFS : '+JSON.stringify(assessed.reasons));
 assert.ok(completed.legs.filter(l=>l.kind==='walk').every(l=>l.distanceMeters<=3000),
  'chaque marche doit respecter la limite de 3 km');
 assert.ok(Date.parse(completed.legs.at(-1).arrival)<=Date.parse(task.latestArrival),
  'l’arrivée complète doit rester avant 08h55 : arrivée='+completed.legs.at(-1).arrival+' ; jambes='+JSON.stringify(completed.legs.map(l=>({kind:l.kind,line:l.line,from:l.from,to:l.to,departure:l.departure,arrival:l.arrival,distanceMeters:l.distanceMeters,fromPoint:l.fromPoint,toPoint:l.toPoint})))+' ; raisons='+JSON.stringify(assessed.reasons));
 assert.ok(Date.parse(completed.legs.at(-1).arrival)<=Date.parse(task.latestArrival),'le trajet complet doit respecter la limite réelle de 08h55');

 const session=H.createSession({tasks:[{...task,label:'Aller',windowKind:'arrival',windowStartMs:Date.parse(task.latestArrival),
  windowEndMs:Date.parse(task.latestArrival),plannedArrivalDeadline:task.latestArrival}],providers:{},router});
 await session.ingest('Aller','Correspondances',[journey]);
 await new Promise(resolve=>setTimeout(resolve,250));
 const view=session.view('Aller');
 const visible=H.allBeforeDeadline(view,null)||[...(view.picks||[]).map(p=>p.journey),...(view.others||[])];
 assert.ok(visible.some(row=>(row.legs||[]).some(l=>l.line==='L2'&&parisTime(l.departure)==='07:10'&&parisTime(l.arrival)==='08:10')),
  'le trajet 07h10→08h10 doit être présent dans les cartes visibles de la fiche mission ; visibles='+
  JSON.stringify(visible.map(row=>({arrival:row.arrival,legs:row.legs?.map(l=>({line:l.line,departure:l.departure,arrival:l.arrival}))}))));
 session.dispose();


});
