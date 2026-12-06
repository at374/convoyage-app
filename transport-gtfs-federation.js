/* Proximity candidates between two distinct feeds. No pedestrian path is inferred. */
(function(root){
'use strict';
const g=root.CPGTFSIndex||(typeof module==='object'&&module.exports?require('./transport-gtfs-index.js'):null);
const clock=root.CPGTFSTime||(typeof module==='object'&&module.exports?require('./transport-gtfs-time.js'):null);
function connectionServiceDates(date,days=[date]){
 if(!Array.isArray(days)||!days.length||days.length>5||!days.includes(date))throw new Error('Invalid federation service dates');
 for(const day of days)clock.serviceTimestamp(day,'12:00:00','UTC');
 return [date,...new Set(days.filter(day=>day!==date))];
}
// 23/11/2026 (Laurent : « toutes les recherches sont trop longues » — jusqu'à 28 paires de réseaux passées
// à crossNetworkTrips, chacune bornée à ~1,2 s par son propre budget de temps, soit jusqu'à ~34 s de calcul
// pur rien que pour les paires : beaucoup de ces paires concernent deux réseaux locaux dont les emprises
// géographiques ne se touchent nulle part (ex. TCL Lyon et Sibra Annecy, séparés de plus de 60 km) — aucune
// correspondance à moins de transferRadiusMeters (150 m par défaut) n'est alors possible, quel que soit le
// contenu réel des flux. bboxesNear() filtre ces paires AVANT le calcul coûteux, sur la seule base des
// emprises [minLat,minLon,maxLat,maxLon] déjà connues (transport-mission-hub.js, localNetworks), avec une
// marge généreuse (0,1° ≈ 8-11 km en France) par rapport aux rayons réels utilisés (≤ 5 km) : par prudence,
// une emprise manquante ou invalide ne filtre jamais (on calcule la paire comme avant).
function bboxesNear(a,b,marginDeg=0.1){
 if(!Array.isArray(a)||a.length!==4||!Array.isArray(b)||b.length!==4)return true;
 const [aMinLat,aMinLon,aMaxLat,aMaxLon]=a,[bMinLat,bMinLon,bMaxLat,bMaxLon]=b;
 if([aMinLat,aMinLon,aMaxLat,aMaxLon,bMinLat,bMinLon,bMaxLat,bMaxLon].some(n=>!Number.isFinite(n)))return true;
 return aMinLat-marginDeg<=bMaxLat&&bMinLat-marginDeg<=aMaxLat&&aMinLon-marginDeg<=bMaxLon&&bMinLon-marginDeg<=aMaxLon;
}
function crossNetworkTrips(feeds,date,origin,destination,window,options={}){
 if(!options||typeof options!=='object'||Array.isArray(options))throw new Error('Invalid federation options');
 const {radiusMeters=700,transferRadiusMeters=150,minTransferMinutes=5,maxWaitMinutes=120,
 maxLegs=20000,maxPairs=50000,maxJourneys=2000,maxStopLookups=1000,connectionDates=[date]}=options;
 const validPoint=p=>p&&typeof p==='object'&&Number.isFinite(p.lat)&&Number.isFinite(p.lon)&&
  Math.abs(p.lat)<=90&&Math.abs(p.lon)<=180;
 if(!validPoint(origin)||!validPoint(destination))throw new Error('Invalid federation coordinates');
 if(!window||typeof window!=='object'||Array.isArray(window))throw new Error('Invalid federation window');
 if(!Array.isArray(feeds)||feeds.length!==2)throw new Error('Exactly two GTFS networks required');
 for(const n of [radiusMeters,transferRadiusMeters,minTransferMinutes,maxWaitMinutes])if(!Number.isFinite(n)||n<=0)throw new Error('Invalid federation interval or radius');
 if(transferRadiusMeters>500||radiusMeters>5000||maxWaitMinutes<minTransferMinutes)throw new Error('Invalid federation interval or radius');
 for(const n of [maxLegs,maxPairs,maxJourneys,maxStopLookups])if(!Number.isSafeInteger(n)||n<1)throw new Error('Invalid federation budget');
 const dates=connectionServiceDates(date,connectionDates);
 if(feeds.some(feed=>!feed||typeof feed!=='object'||!feed.source||!feed.index||!feed.files))
  throw new Error('Invalid federation feed');
 const ids=feeds.map(feed=>feed.source.datasetId||feed.source.resourceId);
 if(ids.some(id=>!id)||new Set(ids).size!==2)throw new Error('Distinct GTFS network identifiers required');
 // 22/11/2026 (Laurent : « ça bloque toujours ») : mêmes plafonds en NOMBRE que nearbyTransferTrips, même
 // limite : ils ne bornent pas le TEMPS. Budget de temps réel ajouté (voir transport-gtfs-index.js) pour que
 // cette fonction ne puisse jamais bloquer le fil principal plus de ~1,2 s d'affilée, quel que soit le volume
 // de données du réseau interrogé.
 const startedAt=Date.now(),timeBudgetMs=Number.isFinite(options.timeBudgetMs)&&options.timeBudgetMs>0?options.timeBudgetMs:1200;
 let searchTruncated=false,pairs=0,lookups=0;const journeys=[];
 const prepared=feeds.map((feed,i)=>{
  if(feed.indexServiceDates&&dates.some(day=>!feed.indexServiceDates.includes(day)))throw new Error('Date outside GTFS index scope');
  const origins=new Map(g.nearbyStops(feed.index,origin.lat,origin.lon,radiusMeters).map(stop=>[stop.stopId,stop]));
  const destinations=new Map(g.nearbyStops(feed.index,destination.lat,destination.lon,radiusMeters).map(stop=>[stop.stopId,stop]));
  const rows=[];let remaining=maxLegs;
  for(const day of dates){
   if(remaining<=0){searchTruncated=true;break;}
   const bounds=clock.serviceWindow(feed.files,day,window);
   const raw=g.boundaryLegs(feed.files,feed.index,day,day===date?origins:new Map(),destinations,{maxLegs:remaining,...bounds});
   searchTruncated=searchTruncated||raw.searchTruncated;
   const legs=[...raw.firstByStop.values()].flat().map(leg=>({...leg,date:day,side:'first'}))
    .concat([...raw.secondByStop.values()].flat().map(leg=>({...leg,date:day,side:'second'})));
   if(legs.length>remaining){searchTruncated=true;rows.push(...legs.slice(0,remaining));remaining=0;}
   else {rows.push(...legs);remaining-=legs.length;}
  }
  const dated=clock.datedTrips(feed.files,feed.index,rows,window),first=new Map(),second=new Map();
  for(const leg of dated){
   const map=leg.side==='first'?first:second;
   if(!map.has(leg.toTransfer))map.set(leg.toTransfer,[]);
   const {side,toTransfer,...value}=leg;
   map.get(leg.toTransfer).push({...value,networkId:ids[i],network:feed.source.network||ids[i]});
  }
  for(const [id,list] of second){
   second.set(id,list.map(leg=>({leg,departure:Date.parse(leg.departure)}))
    .sort((a,b)=>a.departure-b.departure));
  }
  return {feed,origins,destinations,first,second};
 });
 const stopInfo=(index,id)=>{
  const stop=index.stopById.get(id);
  if(!stop||stop.stop_lat==null||stop.stop_lon==null||String(stop.stop_lat).trim()===''||String(stop.stop_lon).trim()==='')return null;
  const lat=Number(stop.stop_lat),lon=Number(stop.stop_lon);
  if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)return null;
  return {stopId:id,name:stop.stop_name||'',lat,lon,description:stop.stop_desc||null,accessVerified:false};
 };
 directions: for(const [a,b] of [[prepared[0],prepared[1]],[prepared[1],prepared[0]]]){
  if(!a.first.size||!b.second.size)continue;
  for(const [stopId,first] of a.first){
   const stop=stopInfo(a.feed.index,stopId);if(!stop)continue;
   if(++lookups>maxStopLookups||(lookups%50===0&&Date.now()-startedAt>timeBudgetMs)){searchTruncated=true;break directions;}
   const nearby=g.nearbyStops(b.feed.index,stop.lat,stop.lon,transferRadiusMeters);
   for(const peer of nearby){
    const second=b.second.get(peer.stopId);
    if(!second?.length)continue;
    const minimumWalkMinutes=Math.ceil(peer.distanceMeters/60); // Lower-bound estimate, not a verified walking route.
    const minimumTransferMinutes=Math.max(minTransferMinutes,minimumWalkMinutes);
    for(const x of first){
     const arrival=Date.parse(x.arrival);
     const earliest=arrival+minimumTransferMinutes*60000;
     let low=0,high=second.length;
     while(low<high){const mid=(low+high)>>>1;if(second[mid].departure<earliest)low=mid+1;else high=mid;}
     for(let i=low;i<second.length;i++){
      const {leg:y,departure}=second[i],interval=departure-arrival;
      if(interval>maxWaitMinutes*60000)break;
      if(++pairs>maxPairs||journeys.length>=maxJourneys||(pairs%500===0&&Date.now()-startedAt>timeBudgetMs)){searchTruncated=true;break directions;}
      journeys.push({tripId:JSON.stringify([[x.networkId,x.tripId],[y.networkId,y.tripId]]),
       networkId:JSON.stringify([x.networkId,y.networkId]),network:x.network+' → '+y.network,
       date,serviceDate:date,serviceDates:[x.serviceDate,y.serviceDate],timeZone:x.timeZone,from:x.from,to:y.to,legs:[x,y],
       line:x.network+' '+x.line+' → '+y.network+' '+y.line,
       departure:x.departure,arrival:y.arrival,originStop:a.origins.get(x.from),destinationStop:b.destinations.get(y.to),
       accessDistanceMeters:a.origins.get(x.from).distanceMeters,egressDistanceMeters:b.destinations.get(y.to).distanceMeters,
       transferStopId:JSON.stringify([stopId,peer.stopId]),transferStop:stop,transferDestinationStop:peer,
       transferDistanceMeters:peer.distanceMeters,transferMinutes:interval/60000,
       minimumTransferMinutes,walkingDurationSeconds:null,
       interNetwork:true,transferKind:'nearby-stops',timetableOnly:true,transferVerified:false,
       accessVerified:false,exactOrigin:false,exactDestination:false,serviceConfirmed:false,faresVerified:false,priceEUR:null});
     }
    }
   }
  }
 }
 return {journeys:journeys.sort((a,b)=>Date.parse(a.departure)-Date.parse(b.departure)),searchTruncated};
}
// 06/12/2026 (Laurent : « toutes les correspondances entre moyens de transport doit être possible et
// recherché » — cas réel : domicile Epagny Metz-Tessy, mission Annemasse → Albertville, aucune option
// n'arrivait avant 09h00 alors qu'un trajet existe réellement : bus Sibra 25 jusqu'à Parc des Glaisins, PUIS
// bus Sibra 1 jusqu'à la gare d'Annecy, PUIS TER jusqu'à Annemasse. crossNetworkTrips() ne sait chaîner
// qu'UNE SEULE correspondance entre exactement 2 réseaux (ex. Sibra → SNCF) : une correspondance purement
// interne à un réseau (bus → bus, « localTransfer » ci-dessous) AVANT la correspondance inter-réseaux n'était
// jamais envisagée, même quand aucune ligne locale ne relie directement le point de départ/arrivée réel au
// pôle d'échange (ici : aucune ligne Sibra de l'arrêt « Epagny Metz-Tessy » ne va jusqu'à la gare). Cette
// fonction COMPLÈTE crossNetworkTrips (sans toucher à son comportement ni à ses tests existants, ni à son
// code) : une fois à l'arrêt d'échange, la suite du trajet (gare SNCF → destination réelle) n'est PLUS une
// correspondance entre 2 réseaux mais un trajet direct sur un seul réseau — crossNetworkTrips ne peut, par
// construction, représenter un journey qui ne mobilise qu'UN SEUL des deux réseaux (il exige toujours
// exactement 1 patte par réseau) : le relancer avec une origine/destination synthétique à l'arrêt d'échange
// ne trouve donc jamais rien. On recalcule ici, nous-mêmes, la correspondance inter-réseaux « normale » (un
// seul trajet de l'AUTRE réseau, via boundaryLegsDated — même logique que crossNetworkTrips, dupliquée car
// non exportée séparément) pour la combiner avec le saut purement local (2 trajets, via nearbyTransferTrips)
// côté origine ET côté destination, pour chacun des deux réseaux. Bornée en nombre de candidats et en temps
// (comme crossNetworkTrips), pour ne pas faire exploser le coût d'une recherche déjà lourde. Limitée à UNE
// SEULE date de service (voir boundaryLegsDated ci-dessous).
// NOTE : contrairement à crossNetworkTrips, cette fonction travaille sur UNE SEULE date de service (comme
// nearbyTransferTrips, dont elle dépend) — pas de connectionDates/traversée de minuit ici. Les missions
// réelles visées (petit détour local pour rejoindre/quitter un pôle d'échange) sont toujours sur la même
// journée de service ; si un besoin multi-dates apparaît plus tard, on l'ajoutera alors spécifiquement.
function boundaryLegsDated(feed,day,origins,destinations,window,maxLegs,timeBudgetMs){
 const bounds=clock.serviceWindow(feed.files,day,window);
 const raw=g.boundaryLegs(feed.files,feed.index,day,origins,destinations,{maxLegs,...bounds,timeBudgetMs});
 const rows=[...[...raw.firstByStop.values()].flat().map(leg=>({...leg,date:day,side:'first'})),
  ...[...raw.secondByStop.values()].flat().map(leg=>({...leg,date:day,side:'second'}))];
 let dated;try{dated=clock.datedTrips(feed.files,feed.index,rows,window);}catch(_){dated=[];}
 const first=new Map(),second=new Map();
 for(const leg of dated){
  const map=leg.side==='first'?first:second;
  if(!map.has(leg.toTransfer))map.set(leg.toTransfer,[]);
  const {side,toTransfer,...value}=leg;
  map.get(leg.toTransfer).push(value);
 }
 for(const list of first.values())list.sort((a,b)=>Date.parse(a.arrival)-Date.parse(b.arrival));
 for(const list of second.values())list.sort((a,b)=>Date.parse(a.departure)-Date.parse(b.departure));
 return {first,second,searchTruncated:raw.searchTruncated};
}
function crossNetworkTripsWithLocalTransfer(feeds,date,origin,destination,window,options={}){
 if(!options||typeof options!=='object'||Array.isArray(options))throw new Error('Invalid federation options');
 const validPoint=p=>p&&typeof p==='object'&&Number.isFinite(p.lat)&&Number.isFinite(p.lon)&&
  Math.abs(p.lat)<=90&&Math.abs(p.lon)<=180;
 if(!validPoint(origin)||!validPoint(destination))throw new Error('Invalid federation coordinates');
 if(!window||typeof window!=='object'||Array.isArray(window))throw new Error('Invalid federation window');
 if(!Array.isArray(feeds)||feeds.length!==2)throw new Error('Exactly two GTFS networks required');
 if(feeds.some(feed=>!feed||typeof feed!=='object'||!feed.source||!feed.index||!feed.files))
  throw new Error('Invalid federation feed');
 const {localTransferRadiusMeters=5000,maxLocalCandidates=4,radiusMeters=700,transferRadiusMeters=150,
  minTransferMinutes=5,maxWaitMinutes=120,maxLegs=20000,timeBudgetMs}=options;
 if(!Number.isFinite(localTransferRadiusMeters)||localTransferRadiusMeters<=0||localTransferRadiusMeters>20000)
  throw new Error('Invalid federation interval or radius');
 if(!Number.isSafeInteger(maxLocalCandidates)||maxLocalCandidates<1||maxLocalCandidates>12)
  throw new Error('Invalid federation budget');
 for(const n of [radiusMeters,transferRadiusMeters,minTransferMinutes,maxWaitMinutes])
  if(!Number.isFinite(n)||n<=0)throw new Error('Invalid federation interval or radius');
 if(!Number.isSafeInteger(maxLegs)||maxLegs<1)throw new Error('Invalid federation budget');
 const startedAt=Date.now(),budgetMs=Number.isFinite(timeBudgetMs)&&timeBudgetMs>0?timeBudgetMs:1200;
 const remaining=()=>Math.max(50,budgetMs-(Date.now()-startedAt));
 const timeLeft=()=>Date.now()-startedAt>budgetMs;
 const journeys=[];let searchTruncated=false;
 // Côté « origine » : le réseau local (localFeed) doit atteindre, via 2 trajets internes (nearbyTransferTrips),
 // un arrêt proche de l'AUTRE réseau (otherFeed) — ce dernier prend ensuite directement le relais jusqu'à la
 // vraie destination (correspondance normale, 1 seul trajet otherFeed, calculée ici comme un « second » de
 // boundaryLegs, exactement comme le ferait crossNetworkTrips lui-même).
 // Identifiants de réseau posés sur chaque jambe, pour permettre à l'appelant (transport-mission-hub.js,
 // transport-hub-local-worker.js) d'attacher les bonnes URLs GTFS/« Tous les horaires » par jambe, exactement
 // comme crossNetworkTrips le fait déjà pour ses propres trajets à 2 jambes.
 const netTag=feed=>{const id=feed.source.datasetId||feed.source.resourceId;return {id,name:feed.source.network||id};};
 const originSide=(localFeed,otherFeed)=>{
  if(timeLeft())return void(searchTruncated=true);
  const localNet=netTag(localFeed),otherNet=netTag(otherFeed);
  let hubs;try{hubs=g.nearbyStops(otherFeed.index,origin.lat,origin.lon,localTransferRadiusMeters);}catch(_){return;}
  if(!hubs.length)return;
  const destinations=new Map(g.nearbyStops(otherFeed.index,destination.lat,destination.lon,radiusMeters).map(s=>[s.stopId,s]));
  if(!destinations.size)return;
  const {second,searchTruncated:otherTruncated}=boundaryLegsDated(otherFeed,date,new Map(),destinations,window,maxLegs,remaining());
  if(otherTruncated)searchTruncated=true;
  if(!second.size)return;
  for(const hub of hubs.slice(0,maxLocalCandidates)){
   if(timeLeft())return void(searchTruncated=true);
   let combos;
   try{
    // nearbyTransferTrips() renvoie des horaires GTFS bruts (« 09:00:00 », parfois > 24:00:00), pas des
    // horodatages absolus — comme pour la correspondance interne au réseau déjà utilisée ailleurs
    // (transport-mission-hub.js ligne ~2398-2399), il faut les dater via datedTransferTrips() avant de
    // pouvoir les comparer/enchaîner avec les horaires déjà datés du saut otherFeed ci-dessus.
    const raw=g.nearbyTransferTrips(localFeed.files,localFeed.index,date,origin,hub,transferRadiusMeters,
     {minTransferMinutes,maxWaitMinutes,timeBudgetMs:remaining()});
    if(raw.searchTruncated)searchTruncated=true;
    combos=clock.datedTransferTrips(localFeed.files,localFeed.index,raw.journeys,window);
   }catch(_){continue;}
   for(const combo of combos.slice(0,maxLocalCandidates)){
    if(timeLeft())return void(searchTruncated=true);
    const comboArrival=Date.parse(combo.arrival);
    if(!Number.isFinite(comboArrival)||!validPoint(combo.destinationStop))continue;
    let nearby;try{nearby=g.nearbyStops(otherFeed.index,combo.destinationStop.lat,combo.destinationStop.lon,transferRadiusMeters);}
    catch(_){continue;}
    for(const peer of nearby){
     const legs=second.get(peer.stopId);if(!legs?.length)continue;
     for(const leg of legs){
      const departure=Date.parse(leg.departure),waitMs=departure-comboArrival;
      if(!Number.isFinite(departure)||waitMs<minTransferMinutes*60000)continue;
      if(waitMs>maxWaitMinutes*60000)break;
      journeys.push({tripId:JSON.stringify([combo.tripId,leg.tripId]),
       networkId:JSON.stringify([localNet.id,otherNet.id]),network:localNet.name+' → '+otherNet.name,
       date,serviceDate:date,
       from:combo.from,to:leg.to,
       legs:[...combo.legs.map(l=>({...l,networkId:localNet.id,network:localNet.name})),
        {...leg,networkId:otherNet.id,network:otherNet.name}],
       line:combo.line+' → '+leg.line,
       departure:combo.departure,arrival:leg.arrival,originStop:combo.originStop,
       destinationStop:destinations.get(leg.to)||null,
       localTransferStop:combo.transferStop,localTransferMinutes:combo.transferMinutes,
       transferStopId:JSON.stringify([combo.destinationStop.stopId,peer.stopId]),
       transferStop:combo.destinationStop,transferDestinationStop:peer,
       transferDistanceMeters:peer.distanceMeters,transferMinutes:waitMs/60000,
       interNetwork:true,transferKind:'local-then-nearby-stops',timetableOnly:true,
       transferVerified:false,accessVerified:false,exactOrigin:false,exactDestination:false,
       serviceConfirmed:false,faresVerified:false,priceEUR:null,
       onDemand:!!(combo.legs.some(l=>l.onDemand)||leg.onDemand)});
     }
    }
   }
  }
 };
 // Côté « destination » : symétrique — l'AUTRE réseau part directement de la vraie origine (1 seul trajet,
 // calculé comme un « first » de boundaryLegs) jusqu'à un arrêt proche du réseau local, qui termine ensuite
 // via 2 trajets internes jusqu'à la vraie destination.
 const destinationSide=(localFeed,otherFeed)=>{
  if(timeLeft())return void(searchTruncated=true);
  const localNet=netTag(localFeed),otherNet=netTag(otherFeed);
  let hubs;try{hubs=g.nearbyStops(otherFeed.index,destination.lat,destination.lon,localTransferRadiusMeters);}catch(_){return;}
  if(!hubs.length)return;
  const origins=new Map(g.nearbyStops(otherFeed.index,origin.lat,origin.lon,radiusMeters).map(s=>[s.stopId,s]));
  if(!origins.size)return;
  const {first,searchTruncated:otherTruncated}=boundaryLegsDated(otherFeed,date,origins,new Map(),window,maxLegs,remaining());
  if(otherTruncated)searchTruncated=true;
  if(!first.size)return;
  for(const hub of hubs.slice(0,maxLocalCandidates)){
   if(timeLeft())return void(searchTruncated=true);
   let combos;
   try{
    const raw=g.nearbyTransferTrips(localFeed.files,localFeed.index,date,hub,destination,transferRadiusMeters,
     {minTransferMinutes,maxWaitMinutes,timeBudgetMs:remaining()});
    if(raw.searchTruncated)searchTruncated=true;
    combos=clock.datedTransferTrips(localFeed.files,localFeed.index,raw.journeys,window);
   }catch(_){continue;}
   for(const combo of combos.slice(0,maxLocalCandidates)){
    if(timeLeft())return void(searchTruncated=true);
    const comboDeparture=Date.parse(combo.departure);
    if(!Number.isFinite(comboDeparture)||!validPoint(combo.originStop))continue;
    let nearby;try{nearby=g.nearbyStops(otherFeed.index,combo.originStop.lat,combo.originStop.lon,transferRadiusMeters);}
    catch(_){continue;}
    for(const peer of nearby){
     const legs=first.get(peer.stopId);if(!legs?.length)continue;
     for(const leg of legs){
      const arrival=Date.parse(leg.arrival),waitMs=comboDeparture-arrival;
      if(!Number.isFinite(arrival)||waitMs<minTransferMinutes*60000)continue;
      if(waitMs>maxWaitMinutes*60000)continue;
      journeys.push({tripId:JSON.stringify([leg.tripId,combo.tripId]),
       networkId:JSON.stringify([otherNet.id,localNet.id]),network:otherNet.name+' → '+localNet.name,
       date,serviceDate:date,
       from:leg.from,to:combo.to,
       legs:[{...leg,networkId:otherNet.id,network:otherNet.name},
        ...combo.legs.map(l=>({...l,networkId:localNet.id,network:localNet.name}))],
       line:leg.line+' → '+combo.line,
       departure:leg.departure,arrival:combo.arrival,originStop:origins.get(leg.from)||null,
       destinationStop:combo.destinationStop,
       localTransferStop:combo.transferStop,localTransferMinutes:combo.transferMinutes,
       transferStopId:JSON.stringify([peer.stopId,combo.originStop.stopId]),
       transferStop:peer,transferDestinationStop:combo.originStop,
       transferDistanceMeters:peer.distanceMeters,transferMinutes:waitMs/60000,
       interNetwork:true,transferKind:'nearby-stops-then-local',timetableOnly:true,
       transferVerified:false,accessVerified:false,exactOrigin:false,exactDestination:false,
       serviceConfirmed:false,faresVerified:false,priceEUR:null,
       onDemand:!!(leg.onDemand||combo.legs.some(l=>l.onDemand))});
     }
    }
   }
  }
 };
 originSide(feeds[0],feeds[1]);originSide(feeds[1],feeds[0]);
 destinationSide(feeds[0],feeds[1]);destinationSide(feeds[1],feeds[0]);
 return {journeys:journeys.sort((a,b)=>Date.parse(a.departure)-Date.parse(b.departure)),searchTruncated};
}
const api={crossNetworkTrips,crossNetworkTripsWithLocalTransfer,connectionServiceDates,bboxesNear};
if(typeof module==='object'&&module.exports)module.exports=api;
root.CPGTFSFederation=api;
})(typeof window!=='undefined'?window:globalThis);
