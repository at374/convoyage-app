/* National GTFS itinerary candidates. Static timetable only; no live prices or seat inventory. */
(function(root){
'use strict';
const indexer=typeof module==='object'&&module.exports?require('./transport-gtfs-index.js'):root.CPGTFSIndex;
const loader=typeof module==='object'&&module.exports?require('./transport-gtfs-loader.js'):root.CPGTFSLoader;
const OPERATORS=new Set(['sncf','blablacarBus','flixbus','alsa']);
// Les fenêtres d’une même mission partagent les trajets directs de la journée.
const directByIndex=new WeakMap();
function lowMemory(){try{return root.__cpGtfsLowMemory===true||root.CPNatif?.modeMemoireReduite?.()===true||(Number(root.navigator?.deviceMemory)>0&&Number(root.navigator?.deviceMemory)<=3);}catch(_){return false;}}
function directForDay(files,index,date,from,to,radiusMeters){
 let cache=directByIndex.get(index);
 if(!cache){cache=new Map();directByIndex.set(index,cache);}
 const key=JSON.stringify([date,from.lat,from.lon,to.lat,to.lon,radiusMeters]);
 if(cache.has(key)){
  const direct=cache.get(key);
  cache.delete(key);cache.set(key,direct);
  return direct;
 }
 const direct=indexer.nearbyDirectTrips(files,index,date,from,to,radiusMeters);
 if(direct.length<=3000){
  cache.set(key,direct);
  while(cache.size>(lowMemory()?1:2))cache.delete(cache.keys().next().value);
 }
 return direct;
}
function search({operator,files,index,date,from,to,radiusMeters=1200,maxResults=30,earliestDeparture=null,latestArrival=null,includeTransfers=false}={}){
 if(!OPERATORS.has(operator))throw new Error('Unsupported national operator');
 if(!files||!index)throw new Error('Prebuilt GTFS files and index required');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date||'')||
  !Number.isFinite(Date.parse(date+'T00:00:00Z'))||
  new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date)
  throw new Error('Invalid GTFS date');
 if(![from?.lat,from?.lon,to?.lat,to?.lon].every(Number.isFinite)||
  Math.abs(from.lat)>90||Math.abs(to.lat)>90||Math.abs(from.lon)>180||Math.abs(to.lon)>180)
  throw new Error('Valid exact origin/destination coordinates required');
 if(!Number.isFinite(radiusMeters)||radiusMeters<100||radiusMeters>6000)throw new Error('Invalid walking search radius'); // 6 km : repli borné des fiches mission (gares routières excentrées)
 if(!Number.isSafeInteger(maxResults)||maxResults<1||maxResults>100)throw new Error('Invalid result limit');
 // GTFS service times can exceed 24:00 after midnight. Compare seconds, not only HH:MM.
 const seconds=value=>{
  if(typeof value!=='string'||!/^\d{1,3}:[0-5]\d(?::[0-5]\d)?$/.test(value))return NaN;
  const [h,m,s='0']=value.split(':').map(Number);
  return h*3600+m*60+Number(s);
 };
 const min=earliestDeparture===null?-Infinity:seconds(earliestDeparture);
 if(Number.isNaN(min))throw new Error('Invalid departure threshold');
 const max=latestArrival===null?Infinity:seconds(latestArrival);
 if(Number.isNaN(max))throw new Error('Invalid arrival threshold');
 const direct=directForDay(files,index,date,from,to,radiusMeters);
 // Apply the mission time window inside the transfer search, not only afterwards.
 // This avoids scanning irrelevant departures across a full national timetable.
 const transfer=includeTransfers?indexer.nearbyTransferTrips(files,index,date,from,to,radiusMeters,
  {maxLegs:15000,maxCandidates:200,maxExaminedPairs:30000,minTransferMinutes:5,maxWaitMinutes:120,
   minDepartureSeconds:min,maxArrivalSeconds:max}):null;
 const candidates=direct.concat(transfer?.journeys||[]);
 // Un même véhicule au départ donnait autant de résultats que d'arrêts de descente et de correspondances possibles :
 // le train de 8 h 00 Thonon → Genève occupait à lui seul les 20 places (Eaux-Vives, Champel, Pont-Rouge, Cornavin,
 // Sécheron, puis des correspondances inutiles) et les départs suivants n'apparaissaient jamais (réel, 14/11/2026).
 // Par véhicule de départ on garde : le direct dont la descente est la plus proche de la destination, et une
 // correspondance seulement si elle rapproche d'au moins 1 km de plus (ou s'il n'existe aucun direct).
 // 21/11/2026 : même défaut que pour les correspondances locales (Y51/Albertville) — la clé incluait aussi
 // l'arrêt de montée (x.from) et l'horaire de départ, qui DÉPENDENT de l'arrêt choisi pour monter dans CE
 // véhicule. Un même train/car desservant plusieurs arrêts proches de l'adresse (gare principale ET halte
 // voisine, par exemple) produisait alors un groupe par arrêt de montée, et celui à la marche la plus longue
 // pouvait rester seul affiché si aucun autre direct ne le dominait déjà. L'identité stable d'un véhicule
 // emprunté est son trip_id + la date de service ; la meilleure variante se choisit sur la marche totale
 // (accès + sortie), pas seulement la sortie.
 const access=x=>Number.isFinite(x.accessDistanceMeters)?x.accessDistanceMeters:Infinity;
 const egress=x=>Number.isFinite(x.egressDistanceMeters)?x.egressDistanceMeters:Infinity;
 const better=(a,b)=>(access(a)+egress(a))-(access(b)+egress(b))||seconds(a.arrival)-seconds(b.arrival);
 const groups=new Map();
 for(const x of candidates.filter(x=>seconds(x.departure)>=min&&seconds(x.arrival)<=max)){
  const key=[x.legs?.[0]?.tripId||x.tripId||'',x.date||''].join('|');
  const g=groups.get(key)||{direct:null,transfer:null};
  const slot=x.legs?'transfer':'direct';
  if(!g[slot]||better(x,g[slot])<0)g[slot]=x;
  groups.set(key,g);
 }
 const kept=[];
 for(const g of groups.values()){
  if(g.direct)kept.push(g.direct);
  if(g.transfer&&(!g.direct||egress(g.transfer)<egress(g.direct)-1000))kept.push(g.transfer);
 }
 // Une correspondance est sans intérêt si un direct part au même moment ou plus tard et arrive au plus tard en même
 // temps (ex. Lyon Perrache → Part-Dieu puis Part-Dieu → Grenoble, alors que ce second train est déjà proposé seul).
 const directs=kept.filter(x=>!x.legs);
 const useful=kept.filter(x=>!x.legs||!directs.some(d=>seconds(d.departure)>=seconds(x.departure)&&seconds(d.arrival)<=seconds(x.arrival)));
 return useful
  .sort((a,b)=>seconds(a.departure)-seconds(b.departure)||seconds(a.arrival)-seconds(b.arrival))
  .slice(0,maxResults).map(x=>({
   operator,tripId:x.tripId,routeId:x.routeId,line:x.line,headsign:x.headsign||'',terminus:x.terminus||null,date:x.date,departure:x.departure,arrival:x.arrival,
   fromStopId:x.from,toStopId:x.to,originStop:{...x.originStop},destinationStop:{...x.destinationStop},
   accessDistanceMeters:x.accessDistanceMeters,egressDistanceMeters:x.egressDistanceMeters,
   serviceScheduled:true,serviceConfirmed:false,priceEUR:null,priceStatus:'unavailable',
   seatAvailability:'unknown',walkingRouteConfirmed:false,source:'official-gtfs',
   ...(x.legs?{legs:x.legs,transferStop:x.transferStop,transferMinutes:x.transferMinutes}:{}),
   ...(transfer?.searchTruncated?{searchTruncated:true}:{})
  }));
}
async function loadAndSearch({operator,resource,fetcher,signal,loadOptions={},feedByDate,feedSignal=signal,...searchOptions}={}){
 if(!OPERATORS.has(operator))throw new Error('Unsupported national operator');
 if(!resource||!/^https:\/\//i.test(resource.url||''))throw new Error('HTTPS GTFS resource required');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(searchOptions.date||'')||
  !Number.isFinite(Date.parse(searchOptions.date+'T00:00:00Z'))||
  new Date(searchOptions.date+'T00:00:00Z').toISOString().slice(0,10)!==searchOptions.date)
  throw new Error('Invalid service date before GTFS download');
 if(![searchOptions.from?.lat,searchOptions.from?.lon,searchOptions.to?.lat,searchOptions.to?.lon].every(Number.isFinite))
  throw new Error('Exact coordinates required before GTFS download');
 // Never download unbounded national GTFS archives into a phone; use a server-prepared regional slice.
 const {maxArchiveBytes=20*1024*1024,...rest}=loadOptions;
 if(!Number.isSafeInteger(maxArchiveBytes)||maxArchiveBytes<=0||maxArchiveBytes>20*1024*1024)
  throw new Error('National GTFS archive exceeds safe mobile cap; prepare a server-side slice');
 if(signal?.aborted||feedSignal?.aborted)throw new DOMException('GTFS loading cancelled','AbortError');
 const date=searchOptions.date;
 let pending=feedByDate?.get(date);
 if(!pending){
  pending=loader.loadResource(resource,{...rest,maxArchiveBytes,fetcher,signal:feedSignal,
   indexServiceDates:[date],retainSourceTables:false});
  feedByDate?.set(date,pending);
  if(feedByDate){
   while(feedByDate.size>(lowMemory()?1:2))feedByDate.delete(feedByDate.keys().next().value);
   pending.catch(()=>{if(feedByDate.get(date)===pending)feedByDate.delete(date);});
  }
 }
 let cancel;
 const cancellation=signal&&new Promise((_,reject)=>{
  cancel=()=>reject(new DOMException('GTFS loading cancelled','AbortError'));
  signal.addEventListener('abort',cancel,{once:true});
 });
 const feed=await (cancellation?Promise.race([pending,cancellation]):pending)
  .finally(()=>{if(cancel)signal.removeEventListener('abort',cancel);});
 if(signal?.aborted)throw new DOMException('GTFS loading cancelled','AbortError');
 return {source:feed.source,counts:feed.index.counts,journeys:search({
  operator,files:feed.files,index:feed.index,...searchOptions
 })};
}
const api={search,loadAndSearch};
if(typeof module==='object'&&module.exports)module.exports=api;
root.CPNationalGTFSJourneys=api;
})(typeof window!=='undefined'?window:globalThis);
