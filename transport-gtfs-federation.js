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
 return {journeys:journeys.sort((a,b)=>Date.parse(a.departure)-Date.parse(b.departure)),searchTruncated,
  ...(options.debugDiagnostics===true?{diagnostics:{throughCount:throughJourneys.length,through:throughJourneys.map(t=>({tripId:t.tripId,departure:t.departure,arrival:t.arrival,from:t.from,to:t.to,kind:t.kind})),journeyCount:journeys.length}}:{})};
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
 // Pour deux trajets SNCF suivis ou précédés d'un car de station, chercher
 // la jonction sur les arrêts du car réellement desservis dans la fenêtre.
 const railPair=(rail,bus)=>netTag(rail).id==='sncf_ter'&&/^savoie_s\d/.test(netTag(bus).id);
 const stationWait=options.stationMaxWaitMinutes??maxWaitMinutes;
 if(!Number.isFinite(stationWait)||stationWait<minTransferMinutes)throw Error('Invalid rail transfer interval');
 const railCombos=(rail,bus,boundary,point,outbound)=>{
  const endpoint=new Map(g.nearbyStops(rail.index,point.lat,point.lon,radiusMeters).map(s=>[s.stopId,s]));
  if(!endpoint.size)return [];
  const stations=new Map();
  for(const id of boundary.keys()){
   const stop=bus.index.stopById.get(id);
   if(!stop||!stop.stop_lat||!stop.stop_lon)continue;
   for(const station of g.nearbyStops(rail.index,Number(stop.stop_lat),Number(stop.stop_lon),transferRadiusMeters))
    stations.set(station.stopId,station);
  }
  if(!stations.size)return [];
  const raw=g.transferCandidates(rail.files,rail.index,date,outbound?endpoint:stations,outbound?stations:endpoint,
   {...clock.serviceWindow(rail.files,date,window),minTransferMinutes,maxWaitMinutes:stationWait,maxLegs,timeBudgetMs:remaining()});
  if(raw.searchTruncated)searchTruncated=true;
  return clock.datedTransferTrips(rail.files,rail.index,raw.journeys,window);
 };
 const originSide=(localFeed,otherFeed)=>{
  if(timeLeft())return void(searchTruncated=true);
  const localNet=netTag(localFeed),otherNet=netTag(otherFeed);
  const rail=railPair(localFeed,otherFeed);
  let hubs;try{hubs=rail?[null]:g.nearbyStops(otherFeed.index,origin.lat,origin.lon,localTransferRadiusMeters);}catch(_){return;}
  if(!hubs.length)return;
  const destinations=new Map(g.nearbyStops(otherFeed.index,destination.lat,destination.lon,radiusMeters).map(s=>[s.stopId,s]));
  if(!destinations.size)return;
  const {second,searchTruncated:otherTruncated}=boundaryLegsDated(otherFeed,date,new Map(),destinations,window,maxLegs,remaining());
  if(otherTruncated)searchTruncated=true;
  if(!second.size)return;
  for(const hub of hubs.slice(0,maxLocalCandidates)){
   if(timeLeft())return void(searchTruncated=true);
   let combos;
   if(rail)combos=railCombos(localFeed,otherFeed,second,origin,true);
   else try{
    // nearbyTransferTrips() renvoie des horaires GTFS bruts (« 09:00:00 », parfois > 24:00:00), pas des
    // horodatages absolus — comme pour la correspondance interne au réseau déjà utilisée ailleurs
    // (transport-mission-hub.js ligne ~2398-2399), il faut les dater via datedTransferTrips() avant de
    // pouvoir les comparer/enchaîner avec les horaires déjà datés du saut otherFeed ci-dessus.
    const raw=g.nearbyTransferTrips(localFeed.files,localFeed.index,date,origin,hub,transferRadiusMeters,
     {minTransferMinutes,maxWaitMinutes,timeBudgetMs:remaining()});
    if(raw.searchTruncated)searchTruncated=true;
    combos=clock.datedTransferTrips(localFeed.files,localFeed.index,raw.journeys,window);
   }catch(_){continue;}
   for(const combo of rail?combos:combos.slice(0,maxLocalCandidates)){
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
      if(waitMs>(rail?stationWait:maxWaitMinutes)*60000)break;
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
  const rail=railPair(localFeed,otherFeed);
  let hubs;try{hubs=rail?[null]:g.nearbyStops(otherFeed.index,destination.lat,destination.lon,localTransferRadiusMeters);}catch(_){return;}
  if(!hubs.length)return;
  const origins=new Map(g.nearbyStops(otherFeed.index,origin.lat,origin.lon,radiusMeters).map(s=>[s.stopId,s]));
  if(!origins.size)return;
  const {first,searchTruncated:otherTruncated}=boundaryLegsDated(otherFeed,date,origins,new Map(),window,maxLegs,remaining());
  if(otherTruncated)searchTruncated=true;
  if(!first.size)return;
  for(const hub of hubs.slice(0,maxLocalCandidates)){
   if(timeLeft())return void(searchTruncated=true);
   let combos;
   if(rail)combos=railCombos(localFeed,otherFeed,first,destination,false);
   else try{
    const raw=g.nearbyTransferTrips(localFeed.files,localFeed.index,date,hub,destination,transferRadiusMeters,
     {minTransferMinutes,maxWaitMinutes,timeBudgetMs:remaining()});
    if(raw.searchTruncated)searchTruncated=true;
    combos=clock.datedTransferTrips(localFeed.files,localFeed.index,raw.journeys,window);
   }catch(_){continue;}
   for(const combo of rail?combos:combos.slice(0,maxLocalCandidates)){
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
      if(waitMs>(rail?stationWait:maxWaitMinutes)*60000)continue;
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
 return {journeys:journeys.sort((a,b)=>Date.parse(a.departure)-Date.parse(b.departure)),searchTruncated,
  ...(options.debugDiagnostics===true?{diagnostics:{
   throughCount:throughJourneys.length,
   through:throughJourneys.map(t=>({tripId:t.tripId,departure:t.departure,arrival:t.arrival,from:t.from,to:t.to,originStop:t.originStop?.stopId,destinationStop:t.destinationStop?.stopId})),
   journeyCount:journeys.length,
   journeyLegs:journeys.slice(0,100).map(row=>({departure:row.departure,arrival:row.arrival,legs:row.legs.map(l=>({tripId:l.tripId,from:l.from,to:l.to,departure:l.departure,arrival:l.arrival}))}))
  }}:{})};
}
// 06/12/2026 (Laurent : « Veux-tu que j'étende la fonctionnalité pour gérer ce chaînage à 3 réseaux (local
// départ → nationale → local arrivée), au lieu d'un seul côté comme actuellement ? » — oui) : jusqu'ici,
// crossNetworkTripsWithLocalTransfer ne peut ajouter un saut purement local (2 trajets internes) que D'UN
// SEUL côté (origine OU destination), l'autre bout restant une correspondance inter-réseaux « normale » à
// 1 seul trajet. Cas réel visé : un départ/une arrivée dont aucun des deux n'est directement desservi par le
// réseau national (gare), mais chacun est relié à un pôle d'échange local par SON PROPRE réseau de bus local
// — potentiellement deux réseaux locaux DIFFÉRENTS de part et d'autre (ex. Sibra côté départ, TAC Annemasse
// côté arrivée), reliés entre eux par un troisième réseau (national, ex. SNCF) qui fait la liaison longue
// distance entre les deux pôles d'échange.
//
// Hypothèse délibérée : feeds est ORDONNÉ, exactement [réseau local départ, réseau « traversant »
// (national/longue distance), réseau local arrivée] — on ne permute pas les 6 ordres possibles (coût
// prohibitif pour un cas qui, par construction, a toujours ce rôle fixe : le réseau du milieu est celui qui
// relie les deux pôles d'échange, jamais celui qui dessert origin ou destination directement). Le chaînage
// est : saut local 2 trajets (réseau 1, via nearbyTransferTrips, même logique que originSide ci-dessus) de
// origin jusqu'à un arrêt proche du réseau 2 — PUIS un trajet du réseau 2 lui-même (direct OU 1 correspondance
// interne, via directCandidates/transferCandidates désormais exportés par transport-gtfs-index.js, appelés
// directement sur les jeux d'arrêts-pôles déjà connus plutôt que de re-géocoder) jusqu'à un arrêt proche du
// réseau 3 — PUIS un second saut local 2 trajets (réseau 3) jusqu'à destination. Une seule date de service
// (comme crossNetworkTripsWithLocalTransfer, dont elle réutilise boundaryLegsDated/nearbyTransferTrips) ;
// bornée en candidats à chaque étage (maxLocalCandidates, maxThroughCandidates) et en temps global
// (timeBudgetMs), pour qu'un enchaînement à 3 réseaux ne puisse pas faire exploser le coût d'une recherche
// déjà lourde à 2 réseaux. N'altère ni le comportement ni les tests existants de crossNetworkTrips /
// crossNetworkTripsWithLocalTransfer.
function crossNetworkTripsChained(feeds,date,origin,destination,window,options={}){
 if(!options||typeof options!=='object'||Array.isArray(options))throw new Error('Invalid federation options');
 const validPoint=p=>p&&typeof p==='object'&&Number.isFinite(p.lat)&&Number.isFinite(p.lon)&&
  Math.abs(p.lat)<=90&&Math.abs(p.lon)<=180;
 if(!validPoint(origin)||!validPoint(destination))throw new Error('Invalid federation coordinates');
 if(!window||typeof window!=='object'||Array.isArray(window))throw new Error('Invalid federation window');
 if(!Array.isArray(feeds)||feeds.length!==3)throw new Error('Exactly three GTFS networks required (local départ, national, local arrivée)');
 if(feeds.some(feed=>!feed||typeof feed!=='object'||!feed.source||!feed.index||!feed.files))
  throw new Error('Invalid federation feed');
 const ids=feeds.map(feed=>feed.source.datasetId||feed.source.resourceId);
 if(ids.some(id=>!id)||new Set(ids).size!==3)throw new Error('Three distinct GTFS network identifiers required');
 // 06/12/2026 (Laurent, 3e demande, suite : le trajet T1 réel « Annemasse Gare » → « Chablais Parc » puis ~430 m
 // de marche jusqu'à la destination (57 route de Thonon) n'apparaissait toujours pas, même après l'ajout des
 // combinaisons locales directes (directLocalCombos) : l'arrêt de descente correct est à ~430 m de la destination
 // réelle, au-delà des 150 m par défaut de transferRadiusMeters — ce rayon, prévu pour valider la proximité
 // RÉELLE d'une correspondance (gare ↔ arrêt de bus), s'avère trop strict une fois réutilisé ici pour le dernier
 // maillon (arrêt local ↔ adresse réelle de départ/arrivée), où une marche de quelques centaines de mètres est
 // tout à fait normale (la distance exacte de marche est de toute façon recalculée et validée plus loin par
 // l'appli, indépendamment de ce filtre de présélection). On porte donc ce rayon à 1000 m par défaut, cohérent
 // avec `radiusMeters` (700 m, utilisé pour chercher les gares du réseau traversant), pour ne plus écarter par
 // excès de prudence une correspondance locale réelle lors de cette présélection géographique.
 const {localTransferRadiusMeters=5000,maxLocalCandidates=4,maxThroughCandidates=30,maxThroughHubs=24,radiusMeters=700,
  transferRadiusMeters=1000,minTransferMinutes=5,maxWaitMinutes=120,maxLegs=20000,timeBudgetMs}=options;
 if(!Number.isFinite(localTransferRadiusMeters)||localTransferRadiusMeters<=0||localTransferRadiusMeters>20000)
  throw new Error('Invalid federation interval or radius');
 if(!Number.isSafeInteger(maxLocalCandidates)||maxLocalCandidates<1||maxLocalCandidates>12)
  throw new Error('Invalid federation budget');
 if(!Number.isSafeInteger(maxThroughCandidates)||maxThroughCandidates<1||maxThroughCandidates>50)
  throw new Error('Invalid federation budget');
 if(!Number.isSafeInteger(maxThroughHubs)||maxThroughHubs<maxLocalCandidates||maxThroughHubs>40)
  throw new Error('Invalid through-hub budget');
 for(const n of [radiusMeters,transferRadiusMeters,minTransferMinutes,maxWaitMinutes])
  if(!Number.isFinite(n)||n<=0)throw new Error('Invalid federation interval or radius');
 if(!Number.isSafeInteger(maxLegs)||maxLegs<1)throw new Error('Invalid federation budget');
 const startedAt=Date.now(),budgetMs=Number.isFinite(timeBudgetMs)&&timeBudgetMs>0?timeBudgetMs:6000;
 const remaining=()=>Math.max(50,budgetMs-(Date.now()-startedAt));
 const timeLeft=()=>Date.now()-startedAt>budgetMs;
 const [localOriginFeed,throughFeed,localDestinationFeed]=feeds;
 const netTag=feed=>{const id=feed.source.datasetId||feed.source.resourceId;return {id,name:feed.source.network||id};};
 const localOriginNet=netTag(localOriginFeed),throughNet=netTag(throughFeed),localDestinationNet=netTag(localDestinationFeed);
 let searchTruncated=false;
 const journeys=[];
 // 06/12/2026 (Laurent : train Annemasse 08h10 absent du chaînage alors qu'il existe bel et bien) :
 // transferCandidates()/nearbyTransferTrips() renvoient, pour UN SEUL départ possible, autant de variantes
 // que de secondes jambes imaginables (constaté : jusqu'à des dizaines par départ, et jusqu'à 1630 variantes
 // au total pour une poignée de départs distincts) — une fois triées par heure de départ et tronquées à
 // maxThroughCandidates/maxLocalCandidates, ces variantes (presque toutes moins bonnes qu'une autre déjà
 // listée au même départ) saturaient le plafond à elles seules avant même d'atteindre les départs plus
 // tardifs de la matinée, faisant disparaître sans erreur des trajets pourtant réels et utiles (ex. le train
 // direct Annecy/Pringy → Annemasse 07h10→08h10 heure de Paris). Un même départ ne vaut jamais la peine
 // d'être conservé plusieurs fois : on ne garde que sa MEILLEURE arrivée, avant tout tri/troncature —
 // utilisé pour le réseau traversant (throughJourneys) et pour les deux sauts locaux (Étage 3) ci-dessous.
 // Dédupliquer les variantes d'un MÊME véhicule (ou d'une même suite de véhicules),
 // mais jamais deux lignes distinctes qui partent à la même minute. La déduplication
 // uniquement par heure de départ faisait disparaître les alternatives TAC d'Annemasse
 // (par ex. T1 et ligne 4 à 08:10) avant même le calcul des marches finales.
 const meilleurParDepart=(liste,collapseSameVehicle=false)=>{
  const parVehicule=new Map();
  const vehicleKey=trajet=>{
   const legs=Array.isArray(trajet.legs)?trajet.legs:[];
   const trips=legs.map(leg=>String(leg?.tripId||'').trim());
   if(legs.length&&trips.every(Boolean)){
    // Au niveau du trajet traversant, regrouper les variantes d'arrêts d'une même
    // course pour ne pas saturer maxThroughCandidates avec le même véhicule.
    // Aux sauts locaux, garder chaque couple d'arrêts : la marche finale exacte
    // peut rendre plusieurs descentes du même bus pertinentes.
    if(collapseSameVehicle){
     // Dédupliquer les variantes techniques d'une même gare, mais ne jamais
     // fusionner deux pôles différents desservis par le même train (ex. Pringy
     // et Annecy). La distance à vol d'oiseau depuis Epagny ne mesure pas
     // l'accessibilité Sibra jusqu'à la gare : choisir Pringy uniquement parce
     // qu'il est plus proche éliminait la variante Annecy nécessaire au TER 07:10.
     const stationCode=(value,name)=>{
      const match=String(value||'').match(/(\d{8})$/);
      if(match)return match[1];
      return String(name||value||'').trim().toLocaleLowerCase('fr').replace(/\s+pole\s+\d+$/i,'');
     };
     const from=stationCode(legs[0]?.from||trajet.from,trajet.originStop?.name);
     const to=stationCode(legs.at(-1)?.to||trajet.to,trajet.destinationStop?.name);
     return JSON.stringify([trips,from,to]);
    }
    return JSON.stringify(legs.map(leg=>[String(leg.tripId),String(leg.from||''),String(leg.to||'')]));
   }
   return JSON.stringify([trajet.departure,trajet.line||'',trajet.from||'',trajet.to||'']);
  };
  const accessScore=trajet=>{
   const a=Number(trajet.originStop?.distanceMeters),b=Number(trajet.destinationStop?.distanceMeters);
   return (Number.isFinite(a)&&a>=0?a:1e12)+(Number.isFinite(b)&&b>=0?b:1e12);
  };
  for(const trajet of liste){
   const key=vehicleKey(trajet),existant=parVehicule.get(key);
   const score=accessScore(trajet),oldScore=existant?accessScore(existant):Infinity;
   const arrival=Date.parse(trajet.arrival),oldArrival=existant?Date.parse(existant.arrival):NaN;
   if(!existant||score<oldScore||(score===oldScore&&arrival<oldArrival))parVehicule.set(key,trajet);
  }
  return [...parVehicule.values()];
 };
 // Étage 1 : pôles d'échange du réseau traversant, proches de origin ET de destination (emprise large :
 // localTransferRadiusMeters, comme les « hubs » de crossNetworkTripsWithLocalTransfer).
 // Les gares en vallée peuvent être éloignées de la station. On cherche
 // les quais SNCF près des arrêts du car, sans élargir le rayon de marche.
 const mountain=feed=>ids[1]==='sncf_ter'&&/^savoie_s\d/.test(netTag(feed).id);
 const stationChain=mountain(localOriginFeed)||mountain(localDestinationFeed);
 const railWait=stationChain?(options.stationMaxWaitMinutes??maxWaitMinutes):maxWaitMinutes;
 if(!Number.isFinite(railWait)||railWait<minTransferMinutes)throw Error('Invalid rail transfer interval');
 const nearbyStationGroups=(lat,lon)=>{
  const nearby=g.nearbyStops(throughFeed.index,lat,lon,localTransferRadiusMeters),groups=new Map();
  for(const stop of nearby){
   const row=throughFeed.index.stopById.get(stop.stopId)||{};
   const key=row.parent_station||(/^(?:StopArea:|\w+:StopArea:)/.test(stop.stopId)?stop.stopId:stop.stopId);
   if(!groups.has(key))groups.set(key,[]);
   groups.get(key).push(stop);
  }
  return [...groups.values()]
   .sort((a,b)=>a[0].distanceMeters-b[0].distanceMeters)
   .slice(0,maxThroughHubs).flat();
 };
 const railStops=(feed,point)=>{
  const nearby=nearbyStationGroups(point.lat,point.lon);
  if(!mountain(feed))return nearby;
  const found=new Map(nearby.map(s=>[s.stopId,s]));
  for(const stop of feed.index.stopById.values()){
   if(!stop.stop_lat||!stop.stop_lon)continue;
   for(const station of g.nearbyStops(throughFeed.index,Number(stop.stop_lat),Number(stop.stop_lon),Math.min(150,transferRadiusMeters))){
    if(!found.has(station.stopId))found.set(station.stopId,station);
   }
  }
  return [...found.values()];
 };
 let hubsA,hubsB;
 try{hubsA=railStops(localOriginFeed,origin);}catch(_){hubsA=[];}
 try{hubsB=railStops(localDestinationFeed,destination);}catch(_){hubsB=[];}
 if(!hubsA.length||!hubsB.length)return {journeys,searchTruncated};
 const hubsAById=new Map(hubsA.map(s=>[s.stopId,s])),hubsBById=new Map(hubsB.map(s=>[s.stopId,s]));
 // Étage 2 : les trajets du réseau traversant LUI-MÊME entre ces deux jeux de pôles (direct OU une seule
 // correspondance interne à ce réseau) — jamais une correspondance entre réseaux ici, uniquement le réseau 2.
 // directCandidates/transferCandidates renvoient des horaires GTFS bruts (« 07:10:00 »), pas des horodatages
 // absolus — comme pour les sauts locaux ci-dessus, il faut les dater (clock.datedTrips/datedTransferTrips)
 // avant de pouvoir les comparer/enchaîner avec les horodatages déjà datés des deux sauts locaux.
 let throughJourneys=[];
 try{
  const directRaw=g.directCandidates(throughFeed.files,throughFeed.index,date,hubsAById,hubsBById);
  const directDated=clock.datedTrips(throughFeed.files,throughFeed.index,directRaw,window)
   .map(trip=>({...trip,kind:'direct',legs:[trip],
    originStop:hubsAById.get(trip.from),destinationStop:hubsBById.get(trip.to)}));
  const {journeys:transferRaw,searchTruncated:transferTruncated}=g.transferCandidates(
   throughFeed.files,throughFeed.index,date,hubsAById,hubsBById,
   {minTransferMinutes,maxWaitMinutes:railWait,timeBudgetMs:remaining()});
  if(transferTruncated)searchTruncated=true;
  const transferDated=clock.datedTransferTrips(throughFeed.files,throughFeed.index,transferRaw,window)
   .map(trip=>({...trip,kind:'transfer'}));
  const rankedThrough=meilleurParDepart(directDated.concat(transferDated),true)
   .sort((a,b)=>Date.parse(a.departure)-Date.parse(b.departure));
  // Ne pas laisser les seuls départs les plus matinaux remplir tout le plafond :
  // répartir d'abord les courses par tranches de 15 minutes, puis compléter par ordre horaire.
  // Cela conserve des possibilités de correspondance plus tardives (ex. LEX 07:10)
  // même lorsque le GTFS contient de nombreuses variantes/courses avant 07:00.
  const buckets=new Map();
  for(const trip of rankedThrough){
   const bucket=Math.floor(Date.parse(trip.departure)/900000);
   if(!buckets.has(bucket))buckets.set(bucket,[]);
   buckets.get(bucket).push(trip);
  }
  const timeBuckets=[...buckets.entries()].sort((a,b)=>a[0]-b[0]).map(([,items])=>items);
  throughJourneys=[];
  for(let round=0;throughJourneys.length<maxThroughCandidates;round++){
   let added=false;
   for(const items of timeBuckets){
    if(items[round]&&throughJourneys.length<maxThroughCandidates){
     throughJourneys.push(items[round]);added=true;
    }
   }
   if(!added)break;
  }
 }catch(_){return {journeys,searchTruncated:true};}
 if(!throughJourneys.length)return {journeys,searchTruncated};
 // Étage 3 : pour chaque trajet traversant retenu, le saut local des deux côtés (réseau 1 vers le pôle de
 // départ du trajet traversant, réseau 3 depuis son pôle d'arrivée), exactement comme originSide/destinationSide
 // ci-dessus mais appliqué aux DEUX bouts simultanément.
 // 06/12/2026 (Laurent, 3e demande : « tu dois me trouver ce trajet » — bus TAC Annemasse Gare → Chablais Parc,
 // UN SEUL trajet, sans aucune correspondance locale interne, toujours absent) : nearbyTransferTrips()/
 // transferCandidates() ne produisent QUE des combinaisons à DEUX trajets locaux (une correspondance interne
 // au réseau local) — jamais un trajet local direct à une seule jambe. Le cas réel (gare → arrêt de bus tout
 // proche → UN bus → destination, sans changer de bus en route) ne pouvait donc jamais apparaître ici, quel
 // que soit le réglage de minTransferMinutes. On ajoute, en plus des combinaisons à deux jambes déjà
 // calculées, les trajets locaux DIRECTS (un seul véhicule, comme pour le réseau traversant à l'Étage 2),
 // fusionnés avec les mêmes `meilleurParDepart` (une seule combinaison conservée par heure de départ locale).
 // Éviter un aller-retour sur la même ligne si le car dessert déjà
 // les mêmes arrêts ou s'arrête au point recherché sans changement.
 const localOptions=(feed,transfers,direct)=>{
  if(!mountain(feed))return meilleurParDepart(transfers.concat(direct));
  const useful=transfers.filter(t=>!direct.some(d=>
   (d.from===t.from||d.originStop?.distanceMeters===0)&&
   (d.to===t.to||d.destinationStop?.distanceMeters===0)&&
   Date.parse(d.departure)>=Date.parse(t.departure)&&Date.parse(d.arrival)<=Date.parse(t.arrival)&&
   !d.onDemand&&t.legs.every(l=>l.routeId===d.routeId||l.line&&l.line===d.line)));
  return meilleurParDepart(direct.concat(useful));
 };
 const directLocalCombos=(feed,fromPoint,toPoint)=>{
  let originsNear,destinationsNear;
  try{
   originsNear=new Map(g.nearbyStops(feed.index,fromPoint.lat,fromPoint.lon,transferRadiusMeters).map(s=>[s.stopId,s]));
   destinationsNear=new Map(g.nearbyStops(feed.index,toPoint.lat,toPoint.lon,transferRadiusMeters).map(s=>[s.stopId,s]));
  }catch(_){return [];}
  if(!originsNear.size||!destinationsNear.size)return [];
  const raw=g.directCandidates(feed.files,feed.index,date,originsNear,destinationsNear);
  return clock.datedTrips(feed.files,feed.index,raw,window)
   .map(trip=>({...trip,kind:'direct',legs:[trip],originStop:originsNear.get(trip.from),destinationStop:destinationsNear.get(trip.to)}));
 };
 // Plusieurs trains passent par le même pôle. Les options locales ne
 // dépendent pas du train tant que les horaires de jonction ne sont pas filtrés.
 const localCache=new Map();
 const localAt=(feed,start,end)=>{
  const key=[netTag(feed).id,start.lat,start.lon,end.lat,end.lon].join('|');
  if(localCache.has(key))return localCache.get(key);
  const raw=g.nearbyTransferTrips(feed.files,feed.index,date,start,end,transferRadiusMeters,
   {minTransferMinutes,maxWaitMinutes,timeBudgetMs:remaining(),...clock.serviceWindow(feed.files,date,window)});
  if(raw.searchTruncated)searchTruncated=true;
  const transfers=clock.datedTransferTrips(feed.files,feed.index,raw.journeys,window);
  const choices=localOptions(feed,transfers,directLocalCombos(feed,start,end));
  // Reuse complete local searches for every network chain, not just mountain stations.
  if(!raw.searchTruncated&&localCache.size<12)localCache.set(key,choices);
  return choices;
 };
 const filterTrace=[];
 for(const through of throughJourneys){
  const trace=options.debugDiagnostics===true?{tripId:through.tripId,departure:through.departure,arrival:through.arrival}:null;
  if(trace)filterTrace.push(trace);
  if(timeLeft()){if(trace)trace.reason='budget';searchTruncated=true;break;}
  const hubA=through.originStop,hubB=through.destinationStop;
  if(!hubA||!hubB){if(trace)trace.reason='missing-hub';continue;}
  let originCombos,destinationCombos;
  try{
   originCombos=localAt(localOriginFeed,origin,hubA);
   if(trace)trace.originRaw=originCombos.length;
   if(!originCombos.length){if(trace)trace.reason='no-origin';continue;}
   destinationCombos=localAt(localDestinationFeed,hubB,destination);
  }catch(error){if(trace)trace.reason='local-error: '+String(error?.message||error);continue;}
  if(trace)trace.destinationRaw=destinationCombos.length;
  if(!destinationCombos.length){if(trace)trace.reason='no-destination';continue;}
  const tagLeg=(feed,l)=>{
   const point=id=>{
    const stop=feed.index.stopById.get(id);
    return stop?.stop_lat&&stop?.stop_lon?{lat:Number(stop.stop_lat),lon:Number(stop.stop_lon),stop_name:stop.stop_name,stopId:id}:null;
   };
   const tag=netTag(feed);
   return {...l,networkId:tag.id,network:tag.name,...(stationChain?{fromPoint:point(l.from),toPoint:point(l.to)}:{})};
  };
  const throughDeparture=Date.parse(through.departure),throughArrival=Date.parse(through.arrival);
  if(!Number.isFinite(throughDeparture)||!Number.isFinite(throughArrival))continue;
  // 06/12/2026 : filtrer PAR RAPPORT à ce trajet traversant précis (fenêtre d'attente admissible) AVANT de
  // plafonner à maxLocalCandidates, plutôt que de trier par heure de départ la journée entière puis tronquer —
  // sinon, dès qu'il existe plus de départs locaux distincts que maxLocalCandidates (observé : 31 départs TAC
  // distincts sur la journée pour seulement 4-6 autorisés), seuls les tout premiers départs de l'aube passent
  // le plafond et aucun n'est compatible avec un trajet traversant arrivant en milieu/fin de matinée.
  // Reject impossible transfers before candidate truncation. Nearby-stop distance is a lower bound,
  // not a verified pedestrian route. Keep short positive connections flagged for later verification.
  const minimumWalkMs=stop=>Math.max(1,Math.ceil(Number.isFinite(stop?.distanceMeters)?stop.distanceMeters/60:5))*60000;
  // Reserve one candidate per local line before filling remaining slots by waiting time.
  const diverseLocal=(choices,preserveEgress=false)=>{
   const first=[],rest=[],seen=new Set();
   for(const choice of choices){
    const key=String(choice.combo.line||choice.combo.legs?.map(l=>l.line).join(' → ')||choice.combo.tripId);
    const diversityKey=preserveEgress?JSON.stringify([key,choice.combo.destinationStop?.stopId||choice.combo.legs?.at(-1)?.to||'']):key;
    if(seen.has(diversityKey))rest.push(choice);else{seen.add(diversityKey);first.push(choice);}
   }
   // Keep each distinct line/alighting-stop candidate until real pedestrian enrichment.
   const limit=preserveEgress?Math.max(maxLocalCandidates,first.length):maxLocalCandidates;
   return first.concat(rest).slice(0,limit);
  };
  // Prefer stops close to both endpoints, not merely the shortest waiting time.
  const localWalkScore=combo=>[combo.originStop,combo.destinationStop].reduce((sum,stop)=>sum+(Number.isFinite(stop?.distanceMeters)?stop.distanceMeters:5000),0);
  const originChoices=diverseLocal(originCombos
   .map(combo=>({combo,waitBeforeThroughMs:throughDeparture-Date.parse(combo.arrival)}))
   .filter(x=>Number.isFinite(x.waitBeforeThroughMs)&&x.waitBeforeThroughMs>=minimumWalkMs(x.combo.destinationStop)&&x.waitBeforeThroughMs<=(mountain(localOriginFeed)?railWait:maxWaitMinutes)*60000)
   .sort((a,b)=>localWalkScore(a.combo)-localWalkScore(b.combo)||b.waitBeforeThroughMs-a.waitBeforeThroughMs));
  const destinationChoices=diverseLocal(destinationCombos
   .map(combo=>({combo,waitAfterThroughMs:Date.parse(combo.departure)-throughArrival}))
   .filter(x=>Number.isFinite(x.waitAfterThroughMs)&&x.waitAfterThroughMs>=minimumWalkMs(x.combo.originStop)&&x.waitAfterThroughMs<=(mountain(localDestinationFeed)?railWait:maxWaitMinutes)*60000)
   .sort((a,b)=>localWalkScore(a.combo)-localWalkScore(b.combo)||Date.parse(a.combo.arrival)-Date.parse(b.combo.arrival)),true);
  if(trace){trace.originAccepted=originChoices.length;trace.destinationAccepted=destinationChoices.length;const summarize=(combos,originSide)=>combos.slice(0,200).map(combo=>({tripId:combo.tripId,waitMinutes:(originSide?throughDeparture-Date.parse(combo.arrival):Date.parse(combo.departure)-throughArrival)/60000,minimumWalkMinutes:minimumWalkMs(originSide?combo.destinationStop:combo.originStop)/60000}));trace.originCandidates=summarize(originCombos,true);trace.destinationCandidates=summarize(destinationCombos,false);}
  for(const {combo:originCombo,waitBeforeThroughMs} of originChoices){
   if(timeLeft()){searchTruncated=true;break;}
   for(const {combo:destinationCombo,waitAfterThroughMs} of destinationChoices){
    if(timeLeft()){searchTruncated=true;break;}
    journeys.push({tripId:JSON.stringify([originCombo.tripId,through.tripId,destinationCombo.tripId]),
     networkId:JSON.stringify([localOriginNet.id,throughNet.id,localDestinationNet.id]),
     network:localOriginNet.name+' → '+throughNet.name+' → '+localDestinationNet.name,
     date,serviceDate:date,
     from:originCombo.from,to:destinationCombo.to,
     legs:[...originCombo.legs.map(l=>tagLeg(localOriginFeed,l)),
      ...through.legs.map(l=>tagLeg(throughFeed,l)),
      ...destinationCombo.legs.map(l=>tagLeg(localDestinationFeed,l))],
     line:originCombo.line+' → '+through.line+' → '+destinationCombo.line,
     departure:originCombo.departure,arrival:destinationCombo.arrival,
     originStop:originCombo.originStop,destinationStop:destinationCombo.destinationStop,
     localOriginTransferStop:originCombo.transferStop,localOriginTransferMinutes:originCombo.transferMinutes,
     localDestinationTransferStop:destinationCombo.transferStop,localDestinationTransferMinutes:destinationCombo.transferMinutes,
     throughOriginStop:hubA,throughDestinationStop:hubB,
     throughTransferKind:through.kind,throughTransferStop:through.transferStop||null,throughTransferMinutes:through.transferMinutes??null,
     waitBeforeThroughMinutes:waitBeforeThroughMs/60000,waitAfterThroughMinutes:waitAfterThroughMs/60000,
     tightOriginTransfer:waitBeforeThroughMs<minTransferMinutes*60000,
     tightDestinationTransfer:waitAfterThroughMs<minTransferMinutes*60000,
     interNetwork:true,chained:true,transferKind:'local-then-through-then-local',timetableOnly:true,
     transferVerified:false,accessVerified:false,exactOrigin:false,exactDestination:false,
     serviceConfirmed:false,faresVerified:false,priceEUR:null,
     onDemand:!!(originCombo.legs.some(l=>l.onDemand)||through.onDemand||destinationCombo.legs.some(l=>l.onDemand))});
   }
  }
 }
 return {journeys:journeys.sort((a,b)=>Date.parse(a.departure)-Date.parse(b.departure)),searchTruncated,
  ...(options.debugDiagnostics===true?{diagnostics:{
   filterTrace,
   throughCount:throughJourneys.length,
   through:throughJourneys.map(t=>({tripId:t.tripId,departure:t.departure,arrival:t.arrival,from:t.from,to:t.to,originStop:t.originStop?.stopId,destinationStop:t.destinationStop?.stopId,originDistance:t.originStop?.distanceMeters,destinationDistance:t.destinationStop?.distanceMeters})),
   journeyCount:journeys.length,
   journeyLegs:journeys.slice(0,200).map(row=>({departure:row.departure,arrival:row.arrival,legs:(row.legs||[]).map(l=>({tripId:l.tripId,from:l.from,to:l.to,departure:l.departure,arrival:l.arrival,network:l.network}))}))
  }}:{})};
}
const api={crossNetworkTrips,crossNetworkTripsWithLocalTransfer,crossNetworkTripsChained,connectionServiceDates,bboxesNear};
if(typeof module==='object'&&module.exports)module.exports=api;
root.CPGTFSFederation=api;
})(typeof window!=='undefined'?window:globalThis);
