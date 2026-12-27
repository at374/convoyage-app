/* GTFS static CSV index. Requires already extracted, trusted text files. */
(function(root){
'use strict';
function* csvRows(text){
 if(typeof text!=='string')throw new TypeError('CSV text required');
 let names=null,row=[],field='',quoted=false;
 const record=values=>{
  if(!names){names=values.map((h,i)=>i===0?h.replace(/^\uFEFF/,''):h);return null;}
  if(!values.some(value=>value!==''))return null;
  const item={};
  for(let i=0;i<names.length;i++){
   const name=names[i],value=values[i]??'';
   if(name==='__proto__')Object.defineProperty(item,name,{value,writable:true,enumerable:true,configurable:true});
   else item[name]=value;
  }
  return item;
 };
 for(let i=0;i<text.length;i++){
  const c=text[i];
  if(quoted){
   if(c==='"'&&text[i+1]==='"'){field+='"';i++;}
   else if(c==='"')quoted=false;
   else field+=c;
  }else if(c==='"')quoted=true;
  else if(c===','){row.push(field);field='';}
  else if(c==='\n'){row.push(field.replace(/\r$/,''));const item=record(row);if(item)yield item;row=[];field='';}
  else field+=c;
 }
 if(quoted)throw new Error('Unclosed CSV quote');
 if(field||row.length){row.push(field.replace(/\r$/,''));const item=record(row);if(item)yield item;}
}
function parseCSV(text){return Array.from(csvRows(text));}
const serviceCalendars=new WeakMap();
function servicesForDate(files,date){
 const calendar=files['calendar.txt']||'',exceptions=files['calendar_dates.txt']||'';
 let entry=serviceCalendars.get(files);
 if(!entry||entry.calendar!==calendar||entry.exceptions!==exceptions){
  entry={calendar,exceptions,days:new Map()};
  serviceCalendars.set(files,entry);
 }
 if(entry.days.has(date))return entry.days.get(date);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date+'T00:00:00Z'))||
   new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date)
   throw new Error('Invalid service date');
 const compact=date.replace(/-/g,'');
 const weekday=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'][
   new Date(date+'T00:00:00Z').getUTCDay()];
 const active=new Set();
 for(const row of csvRows(calendar)){
  if(row.service_id&&row.start_date<=compact&&compact<=row.end_date&&row[weekday]==='1')
   active.add(row.service_id);
 }
 for(const row of csvRows(exceptions)){
  if(row.date!==compact||!row.service_id)continue;
  if(row.exception_type==='1')active.add(row.service_id);
  else if(row.exception_type==='2')active.delete(row.service_id);
 }
 entry.days.set(date,active);
 if(entry.days.size>7)entry.days.delete(entry.days.keys().next().value);
 return active;
}
function activeServices(files,date){
 return new Set(servicesForDate(files,date));
}
function scheduledTrips(files,index,date){
 const services=servicesForDate(files,date);
 const results=[];
 for(const [tripId,trip] of index.tripById){
  if(!services.has(trip.service_id))continue;
  const times=index.timesByTrip.get(tripId)||[];
  if(times.length<2)continue;
  const route=index.routeById.get(trip.route_id);
  if(!route)continue;
  results.push({
   tripId,serviceId:trip.service_id,routeId:trip.route_id,routeType:route.route_type,
   line:route.route_short_name||route.route_long_name||'',headsign:headsignOf(index,trip,times),terminus:terminusOf(index,times),
   stops:times.map(t=>({
    stopId:t.stop_id,stopName:officialStopName(index,t.stop_id),
    arrival:t.arrival_time,departure:t.departure_time,sequence:Number(t.stop_sequence),
    ...(demandAccess(t.pickup_type)||demandAccess(t.drop_off_type)?{onDemand:true}:{})
   })),
   serviceScheduled:true,serviceConfirmed:false
  });
 }
 return results;
}
// Traverse the active trips once, without copying every stop of every trip for
// each origin/destination pair. A loop may visit the origin more than once.
// V305 : pickup_type / drop_off_type 2 ou 3 = « téléphoner pour réserver » (le petit téléphone des fiches horaires : transport à la demande).
// Ces passages sont gardés mais marqués onDemand ; 1 (aucune montée / descente) reste écarté.
// Direction affichée : trip_headsign du flux, sinon nom du dernier arrêt de la course (terminus). Jamais inventé.
function officialStopName(index,id){
 const seen=new Set();
 while(id&&!seen.has(id)){
  seen.add(id);
  const stop=index.stopById.get(id);
  if(!stop)return '';
  const name=String(stop.stop_name||'').trim();
  if(name&&name!==String(stop.stop_id)&&!/^(?:StopPoint|StopArea|Quay|ScheduledStopPoint|JourneyPattern|Route|Trip|Direction|Line|NSR|OCE):/i.test(name)&&!/^\d+$/.test(name)&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(name))return name;
  id=stop.parent_station;
 }
 return '';
}
function headsignOf(index,trip,times){
 const h=String(trip&&trip.trip_headsign||'').trim();
 const resolved=officialStopName(index,h);
 if(resolved)return resolved;
 if(h&&!/^(?:StopPoint|StopArea|Quay|ScheduledStopPoint|JourneyPattern|Route|Trip|Direction|Line|NSR|OCE):/i.test(h)&&!/^\d+$/.test(h)&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(h))return h;
 return terminusOf(index,times);
}
function terminusOf(index,times){
 const last=times&&times.length?times[times.length-1]:null;
 return last?officialStopName(index,last.stop_id):'';
}
function regularAccess(value){return value===undefined||value===''||value==='0'||value==='2'||value==='3';}
function demandAccess(value){return value==='2'||value==='3';}
function directCandidates(files,index,date,origins,destinations){
 const services=servicesForDate(files,date),journeys=[];
 if(!origins.size||!destinations.size)return journeys;
 for(const [tripId,trip] of tripsAtStops(index,origins.keys())){
  if(!services.has(trip.service_id))continue;
  const route=index.routeById.get(trip.route_id);
  if(!route)continue;
  const times=index.timesByTrip.get(tripId)||[];
  for(let i=0;i<times.length;i++){
   const start=times[i],from=origins.get(start.stop_id);
   if(!from||!regularAccess(start.pickup_type)||minutes(start.departure_time)===null)continue;
   const found=new Set();
   for(let j=i+1;j<times.length;j++){
    const end=times[j],to=destinations.get(end.stop_id);
    if(!to||end.stop_id===start.stop_id||found.has(end.stop_id)||
       !(Number(end.stop_sequence)>Number(start.stop_sequence)))continue;
    found.add(end.stop_id);
    const arrival=minutes(end.arrival_time);
    if(arrival===null||arrival<minutes(start.departure_time)||!regularAccess(end.drop_off_type))continue;
    journeys.push({tripId,routeId:trip.route_id,routeType:route.route_type,line:route.route_short_name||route.route_long_name||'',headsign:headsignOf(index,trip,times),terminus:terminusOf(index,times),date,
     from:start.stop_id,to:end.stop_id,departure:start.departure_time,arrival:end.arrival_time,
     serviceScheduled:true,serviceConfirmed:false,onDemand:demandAccess(start.pickup_type)||demandAccess(end.drop_off_type),
     exactOrigin:false,exactDestination:false,accessVerified:false,priceEUR:null});
   }
  }
 }
 return journeys.sort((a,b)=>minutes(a.departure)-minutes(b.departure));
}
function directTrips(files,index,date,originStopId,destinationStopId){
 if(!index.stopById.has(originStopId)||!index.stopById.has(destinationStopId)||
     originStopId===destinationStopId)return [];
 return directCandidates(files,index,date,new Map([[originStopId,true]]),new Map([[destinationStopId,true]]));
}
const clockMinutes=new Map();
function minutes(time){
 if(clockMinutes.has(time))return clockMinutes.get(time);
 if(!/^\d{1,3}:[0-5]\d:[0-5]\d$/.test(time||''))return null;
 const [h,m,sec]=time.split(':').map(Number);
 const value=h*60+m+sec/60;
 if(clockMinutes.size<20000)clockMinutes.set(time,value);
 return value;
}
const stopLocations=new WeakMap();
function locationsFor(index){
 let locations=stopLocations.get(index);
 if(locations)return locations;
 locations=[];
 for(const stop of index.stopById.values()){
  const lat=Number(stop.stop_lat),lon=Number(stop.stop_lon);
  if(!stop.stop_lat||!stop.stop_lon||!Number.isFinite(lat)||!Number.isFinite(lon)||
   Math.abs(lat)>90||Math.abs(lon)>180)continue;
  locations.push({stop,lat,lon,order:locations.length});
 }
 locations.sort((a,b)=>a.lat-b.lat);
 stopLocations.set(index,locations);
 return locations;
}
const nearbyStopsCache=new WeakMap();
function nearbyStops(index,lat,lon,radiusMeters=700){
 if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||
   Math.abs(lon)>180||!Number.isFinite(radiusMeters)||radiusMeters<=0)return [];
 let cache=nearbyStopsCache.get(index);
 if(!cache){cache=new Map();nearbyStopsCache.set(index,cache);}
 const key=JSON.stringify([lat,lon,radiusMeters]);
 const saved=cache.get(key);
 if(saved)return saved.map(stop=>({...stop}));
 const rad=Math.PI/180,earth=6371000,results=[];
 const span=radiusMeters/earth/rad+1e-9;
 const south=lat-span,north=lat+span,locations=locationsFor(index);
 let start=0,end=locations.length;
 while(start<end){
  const middle=Math.floor((start+end)/2);
  if(locations[middle].lat<south)start=middle+1;
  else end=middle;
 }
 const cosLat=Math.cos(lat*rad);
 for(let i=start;i<locations.length&&locations[i].lat<=north;i++){
  const {stop,lat:a,lon:b,order}=locations[i];
  const dLat=(a-lat)*rad,dLon=(b-lon)*rad;
  const h=Math.sin(dLat/2)**2+cosLat*Math.cos(a*rad)*Math.sin(dLon/2)**2;
  const distanceMeters=2*earth*Math.asin(Math.min(1,Math.sqrt(h)));
  if(distanceMeters<=radiusMeters)results.push({
    stopId:stop.stop_id,name:officialStopName(index,stop.stop_id),lat:a,lon:b,description:stop.stop_desc||null,
    distanceMeters:Math.round(distanceMeters),accessVerified:false,order
  });
 }
 const stops=results.sort((a,b)=>a.distanceMeters-b.distanceMeters||a.order-b.order).map(({order,...stop})=>stop);
 if(stops.length<=128){
  cache.set(key,stops);
  if(cache.size>256)cache.delete(cache.keys().next().value);
 }
 return stops.map(stop=>({...stop}));
}
// Un même arrêt peut être desservi plusieurs fois pendant une boucle.
const repeatedBoardings=new WeakMap();
function uniqueBoarding(times,stopId){
 if(!times)return false;
 let repeated=repeatedBoardings.get(times);
 if(!repeated){
  const seen=new Set();
  repeated=new Set();
  for(const t of times){
   if(!regularAccess(t.pickup_type))continue;
   if(seen.has(t.stop_id))repeated.add(t.stop_id);
   seen.add(t.stop_id);
  }
  repeatedBoardings.set(times,repeated);
 }
 return !repeated.has(stopId);
}
// 12/12/2026 (Laurent : Sibra Annecy GTFS à 205 s dans le diagnostic, « départs retenus » listés deux fois
// à l'identique) : launch() (transport-mission-hub.js) appelle CE moteur plusieurs fois pour la MÊME
// mission — une fois par « variante » de fenêtre horaire (milieu de journée, avant ouverture…) — et cette
// fonction ne dépend QUE de (index, date, origin, destination, radiusMeters), jamais de la fenêtre horaire
// elle-même (le filtrage par heure a lieu en aval, variante par variante) : deux variantes avec les mêmes
// points et la même date recalculaient donc deux fois, pour rien, tout le balayage des horaires (dont le
// double listage observé n'est qu'un symptôme visible). nearbyStops() ci-dessous a déjà son propre cache
// (nearbyStopsCache), mais pas directCandidates() juste en dessous, qui fait le vrai travail coûteux
// (parcours des horaires). Même principe de cache que nearbyStopsCache, par flux (WeakMap sur `index`,
// jamais partagé entre deux flux différents ni entre deux sessions).
const nearbyDirectTripsCache=new WeakMap();
function nearbyDirectTrips(files,index,date,origin,destination,radiusMeters=700){
 if(!origin||!destination)return [];
 let cache=nearbyDirectTripsCache.get(index);
 if(!cache){cache=new Map();nearbyDirectTripsCache.set(index,cache);}
 const key=JSON.stringify([date,origin.lat,origin.lon,destination.lat,destination.lon,radiusMeters]);
 const saved=cache.get(key);
 if(saved)return saved.map(trip=>({...trip}));
 const origins=new Map(nearbyStops(index,origin.lat,origin.lon,radiusMeters).map(stop=>[stop.stopId,stop]));
 const destinations=new Map(nearbyStops(index,destination.lat,destination.lon,radiusMeters).map(stop=>[stop.stopId,stop]));
 const result=directCandidates(files,index,date,origins,destinations).map(trip=>{
  const from=origins.get(trip.from),to=destinations.get(trip.to);
  const raw=/^tbm[0-9]+$/.test(trip.tripId)&&index.tripById.get(trip.tripId);
  const ineo=raw&&/^\d+$/.test(raw.ineo_id_course)&&/^\d+$/.test(raw.ineo_id_jour)
   ?{tbmTripId:'b_'+raw.ineo_id_course+'_'+raw.ineo_id_jour}:{};
  const rubis=trip.tripId.startsWith('RUBIS:ServiceJourney:')?{rubisCourse:index.tripById.get(trip.tripId)?.trip_short_name}:{};
  const directionId=index.tripById.get(trip.tripId)?.direction_id;
  return {...trip,...rubis,...ineo,directionId,agencyId:index.routeById.get(trip.routeId)?.agency_id,uniqueBoarding:uniqueBoarding(index.timesByTrip.get(trip.tripId),trip.from),originStop:{...from,...(/:(RIOM|VICHY|RUBIS)$/.test(trip.from)?{stopCode:index.stopById.get(trip.from)?.stop_code}:{})},destinationStop:{...to},
   accessDistanceMeters:from.distanceMeters,egressDistanceMeters:to.distanceMeters};
 });
 if(result.length<=2000){
  cache.set(key,result);
  if(cache.size>64)cache.delete(cache.keys().next().value);
 }
 return result.map(trip=>({...trip}));
}
const tripsServingStops=new WeakMap();
function tripsAtStops(index,...stopGroups){
 let lookup=tripsServingStops.get(index);
 if(!lookup){
  const trips=[...index.tripById],byStop=new Map();
  for(let position=0;position<trips.length;position++){
   const [tripId]=trips[position];
   for(const {stop_id} of index.timesByTrip.get(tripId)||[]){
    let positions=byStop.get(stop_id);
    if(!positions){positions=[];byStop.set(stop_id,positions);}
    if(positions.at(-1)!==position)positions.push(position);
   }
  }
  lookup={trips,byStop};tripsServingStops.set(index,lookup);
 }
 const positions=new Set();
 for(const stopIds of stopGroups)for(const stopId of stopIds)
  for(const position of lookup.byStop.get(stopId)||[])positions.add(position);
 return [...positions].sort((a,b)=>a-b).map(position=>lookup.trips[position]);
}
function boundaryLegs(files,index,date,origins,destinations,{maxLegs=50000,minDepartureSeconds=-Infinity,maxArrivalSeconds=Infinity,timeBudgetMs}={}){
 if(!Number.isSafeInteger(maxLegs)||maxLegs<1)throw new Error('Invalid transfer budget');
 if([minDepartureSeconds,maxArrivalSeconds].some(n=>typeof n!=='number'||Number.isNaN(n)))throw new Error('Invalid transfer time bounds');
 const services=servicesForDate(files,date),firstByStop=new Map(),secondByStop=new Map();
 if(!origins.size&&!destinations.size)return {firstByStop,secondByStop,searchTruncated:false};
 let legCount=0,searchTruncated=false;
 const trips=tripsAtStops(index,origins.keys(),destinations.keys());
 const startedAt=Date.now(),budgetMs=Number.isFinite(timeBudgetMs)&&timeBudgetMs>0?timeBudgetMs:1200;let tripsSeen=0;
 const add=(map,leg)=>{
  if(legCount>=maxLegs){searchTruncated=true;return false;}
  if(!map.has(leg.toTransfer))map.set(leg.toTransfer,[]);
  map.get(leg.toTransfer).push(leg);legCount++;return true;
 };
 // Keep only legs starting near the origin or ending near the destination.
 trips: for(const [tripId,trip] of trips){
  if(++tripsSeen%2000===0&&Date.now()-startedAt>budgetMs){searchTruncated=true;break trips;}
  if(!services.has(trip.service_id))continue;
  const route=index.routeById.get(trip.route_id);if(!route)continue;
  const times=index.timesByTrip.get(tripId)||[];
  const targets=times.flatMap((time,position)=>destinations.has(time.stop_id)?[position]:[]);
  for(let i=0;i<times.length;i++){
   const start=times[i],fromOrigin=origins.has(start.stop_id);
   if(i+1>=times.length||!fromOrigin&&!(targets.at(-1)>i))continue;
   const departureMinutes=minutes(start.departure_time);
   if(departureMinutes===null||Math.round(departureMinutes*60)<minDepartureSeconds||!regularAccess(start.pickup_type))continue;
   const endCount=fromOrigin?times.length:targets.length;
   for(let k=fromOrigin?i+1:0;k<endCount;k++){
    const j=fromOrigin?k:targets[k];
    if(j<=i)continue;
    const end=times[j];
    const arrivalMinutes=minutes(end.arrival_time);
    if(arrivalMinutes===null||Math.round(arrivalMinutes*60)>maxArrivalSeconds||arrivalMinutes<departureMinutes||
       !(Number(end.stop_sequence)>Number(start.stop_sequence))||!regularAccess(end.drop_off_type)||start.stop_id===end.stop_id)continue;
    const leg={tripId,routeId:trip.route_id,routeType:route.route_type,line:route.route_short_name||route.route_long_name||'',headsign:headsignOf(index,trip,times),terminus:terminusOf(index,times),
     from:start.stop_id,to:end.stop_id,departure:start.departure_time,arrival:end.arrival_time,
     departureMinutes,arrivalMinutes,serviceConfirmed:false,onDemand:demandAccess(start.pickup_type)||demandAccess(end.drop_off_type)};
    if(fromOrigin&&!add(firstByStop,{...leg,toTransfer:end.stop_id}))break trips;
    if(destinations.has(end.stop_id)&&!add(secondByStop,{...leg,toTransfer:start.stop_id}))break trips;
   }
  }
 }
 return {firstByStop,secondByStop,searchTruncated};
}
const transferRulesByIndex=new WeakMap();
function transferRulesFor(index,text){
 let entry=transferRulesByIndex.get(index);
 if(!entry||entry.text!==text){
  entry={text,rules:parseCSV(text),byStop:new Map()};
  transferRulesByIndex.set(index,entry);
 }
 return stopId=>{
  if(!entry.byStop.has(stopId)){
   const parent=index.stopById.get(stopId)?.parent_station;
   const applies=ruleStop=>!ruleStop||ruleStop===stopId||ruleStop===parent;
   entry.byStop.set(stopId,entry.rules.filter(rule=>applies(rule.from_stop_id)&&applies(rule.to_stop_id)));
  }
  return entry.byStop.get(stopId);
 };
}
function transferCandidates(files,index,date,origins,destinations,{
 minTransferMinutes=5,maxWaitMinutes=120,maxLegs=50000,maxCandidates=5000,maxExaminedPairs=100000,
 minDepartureSeconds=-Infinity,maxArrivalSeconds=Infinity,timeBudgetMs
}={}){
 if(!Number.isFinite(minTransferMinutes)||minTransferMinutes<0||
    !Number.isFinite(maxWaitMinutes)||maxWaitMinutes<minTransferMinutes)throw new Error('Invalid transfer interval');
 for(const limit of [maxLegs,maxCandidates,maxExaminedPairs])if(!Number.isSafeInteger(limit)||limit<1)throw new Error('Invalid transfer budget');
 // A transfer within one feed needs both ends. Federation still uses
 // boundaryLegs directly to assemble trips across different feeds.
 if(!origins.size||!destinations.size){
  if([minDepartureSeconds,maxArrivalSeconds].some(n=>typeof n!=='number'||Number.isNaN(n)))throw new Error('Invalid transfer time bounds');
  servicesForDate(files,date);
  return {journeys:[],searchTruncated:false};
 }
 const {firstByStop,secondByStop,searchTruncated:legTruncated}=boundaryLegs(files,index,date,origins,destinations,{maxLegs,minDepartureSeconds,maxArrivalSeconds});
 const rulesForStop=transferRulesFor(index,files['transfers.txt']||'');
 let searchTruncated=legTruncated,examined=0;
 // 22/11/2026 (Laurent : « ça bloque toujours », blocage prolongé au défilement pendant la recherche) : les
 // plafonds existants (maxExaminedPairs, etc.) bornent le NOMBRE de combinaisons, mais pas le TEMPS — sur un
 // réseau dense (beaucoup d'arrêts proches, beaucoup de passages), une seule recherche pouvait rester bien en
 // dessous de ces plafonds tout en prenant plusieurs secondes d'affilée sur le fil principal. On ajoute un
 // budget de temps réel (par défaut 1,2 s) : au-delà, on arrête proprement (searchTruncated=true) comme pour
 // les autres plafonds, plutôt que de laisser l'écran figé jusqu'à la fin du calcul.
 const startedAt=Date.now(),budgetMs=Number.isFinite(timeBudgetMs)&&timeBudgetMs>0?timeBudgetMs:1200;
 const required=(stopId,a,b)=>{
  let seconds=minTransferMinutes*60;
  for(const rule of rulesForStop(stopId)){
   if((rule.from_trip_id&&rule.from_trip_id!==a.tripId)||(rule.to_trip_id&&rule.to_trip_id!==b.tripId)||
      (rule.from_route_id&&rule.from_route_id!==a.routeId)||(rule.to_route_id&&rule.to_route_id!==b.routeId))continue;
   const type=rule.transfer_type||'0';
   // Apply all applicable prohibitions/minima conservatively. Linked vehicle
   // continuations (4/5), conditional access and cross-stop walking are excluded.
   if(!['0','1','2'].includes(type))return null;
   if(type==='2'){
    if(!/^\d+$/.test(rule.min_transfer_time||''))return null;
    seconds=Math.max(seconds,Number(rule.min_transfer_time));
   }
  }
  return seconds;
 };
 const stopInfo=id=>{const stop=index.stopById.get(id);return {stopId:id,name:officialStopName(index,id),
  lat:stop?.stop_lat?Number(stop.stop_lat):null,lon:stop?.stop_lon?Number(stop.stop_lon):null,
  description:stop?.stop_desc||null,accessVerified:false};};
 const journeys=[];
 pairs: for(const [stopId,first] of firstByStop){
  const second=(secondByStop.get(stopId)||[]).sort((a,b)=>a.departureMinutes-b.departureMinutes);
  for(const a of first){
   let low=0,high=second.length;
   const earliest=Math.round(a.arrivalMinutes*60)+minTransferMinutes*60;
   while(low<high){const mid=(low+high)>>>1;if(Math.round(second[mid].departureMinutes*60)<earliest)low=mid+1;else high=mid;}
   for(let i=low;i<second.length;i++){
    const b=second[i],waitSeconds=Math.round(b.departureMinutes*60)-Math.round(a.arrivalMinutes*60),waitMinutes=waitSeconds/60;
    if(waitSeconds>maxWaitMinutes*60)break;
    if(++examined>maxExaminedPairs||(examined%500===0&&Date.now()-startedAt>budgetMs)){searchTruncated=true;break pairs;}
    if(a.tripId===b.tripId||a.from===b.to)continue;
    const seconds=required(stopId,a,b);
    if(seconds===null||waitSeconds<seconds)continue;
    if(journeys.length>=maxCandidates){searchTruncated=true;break pairs;}
    const from=origins.get(a.from),to=destinations.get(b.to);
    const clean=leg=>{const {toTransfer,...value}=leg;return value;};
    journeys.push({tripId:JSON.stringify([a.tripId,b.tripId]),date,from:a.from,to:b.to,
     legs:[clean(a),clean(b)],line:[a.line,b.line].join(' → '),transferStopId:stopId,
     transferStop:stopInfo(stopId),transferMinutes:waitMinutes,minTransferSeconds:seconds,
     departure:a.departure,arrival:b.arrival,originStop:typeof from==='object'?{...from}:stopInfo(a.from),
     destinationStop:typeof to==='object'?{...to}:stopInfo(b.to),
     accessDistanceMeters:from?.distanceMeters??null,egressDistanceMeters:to?.distanceMeters??null,
     serviceScheduled:true,serviceConfirmed:false,priceEUR:null,onDemand:!!(a.onDemand||b.onDemand),
     exactOrigin:false,exactDestination:false,accessVerified:false,transferVerified:false});
   }
  }
 }
 return {journeys:journeys.sort((a,b)=>minutes(a.departure)-minutes(b.departure)),searchTruncated};
}
function transferTrips(files,index,date,originStopId,destinationStopId,minTransferMinutes=5){
 if(!Number.isFinite(minTransferMinutes)||minTransferMinutes<0)return [];
 return transferCandidates(files,index,date,new Map([[originStopId,true]]),new Map([[destinationStopId,true]]),{minTransferMinutes}).journeys;
}
function nearbyTransferTrips(files,index,date,origin,destination,radiusMeters=700,options={}){
 if(!origin||!destination)return {journeys:[],searchTruncated:false};
 const origins=new Map(nearbyStops(index,origin.lat,origin.lon,radiusMeters).map(stop=>[stop.stopId,stop]));
 const destinations=new Map(nearbyStops(index,destination.lat,destination.lon,radiusMeters).map(stop=>[stop.stopId,stop]));
 return transferCandidates(files,index,date,origins,destinations,options);
}
function buildIndex(files,options){
 const builder=startIndex(files,options);
 builder.addRows(csvRows(files['stop_times.txt']||''));
 return builder.finish();
}
function startIndex(files,{serviceIds=null}={}){
 if(!files||typeof files!=='object')throw new TypeError('GTFS files required');
 const stopById=new Map(),routeById=new Map(),tripById=new Map(),inactiveTrips=new Set();
 if(serviceIds!==null&&!(serviceIds instanceof Set))throw new TypeError('GTFS service IDs must be a Set');
 for(const stop of csvRows(files['stops.txt']||''))if(stop.stop_id)stopById.set(stop.stop_id,stop);
 for(const route of csvRows(files['routes.txt']||''))if(route.route_id)routeById.set(route.route_id,route);
 for(const trip of csvRows(files['trips.txt']||''))if(trip.trip_id){
  if(serviceIds===null||serviceIds.has(trip.service_id))tripById.set(trip.trip_id,trip);
  else inactiveTrips.add(trip.trip_id);
 }
 const timesByTrip=new Map(),clockValues=new Map(),sequenceValues=new Map();let stopTimes=0,skippedStopTimes=0;
 const intern=(map,value)=>{
  if(map.has(value))return map.get(value);
  if(map.size<100000)map.set(value,value);
  return value;
 };
 return {addRows,finish};
 function addRows(rows){
 for(const time of rows){
  stopTimes++;
  const trip=tripById.get(time.trip_id),stop=stopById.get(time.stop_id);
  if(!trip&&inactiveTrips.has(time.trip_id)&&stop){skippedStopTimes++;continue;}
  if(!trip||!stop)continue;
  time.trip_id=trip.trip_id;time.stop_id=stop.stop_id;
  for(const column of ['arrival_time','departure_time'])if(typeof time[column]==='string')time[column]=intern(clockValues,time[column]);
  if(typeof time.stop_sequence==='string')time.stop_sequence=intern(sequenceValues,time.stop_sequence);
  if(!timesByTrip.has(time.trip_id))timesByTrip.set(time.trip_id,[]);
  timesByTrip.get(time.trip_id).push(time);
 }
 }
 function finish(){
 for(const list of timesByTrip.values())list.sort((a,b)=>Number(a.stop_sequence)-Number(b.stop_sequence));
 // Frequency templates are relative stop offsets, not published departures.
 // Keep them separately until frequency-aware routing can handle them safely.
 const frequencyTemplates=new Map();
 for(const row of csvRows(files['frequencies.txt']||'')){
  const trip=tripById.get(row.trip_id)||frequencyTemplates.get(row.trip_id)?.trip;
  if(!trip)continue;
  if(!frequencyTemplates.has(row.trip_id)){
   const times=timesByTrip.get(row.trip_id)||[];
   frequencyTemplates.set(row.trip_id,{trip,times,frequencies:[]});
   tripById.delete(row.trip_id);
   timesByTrip.delete(row.trip_id);
   skippedStopTimes+=times.length;
  }
  const start=minutes(row.start_time),end=minutes(row.end_time),headway=Number(row.headway_secs);
  if(start!==null&&end!==null&&end>start&&Number.isSafeInteger(headway)&&headway>0)
   frequencyTemplates.get(row.trip_id).frequencies.push({...row,headwaySeconds:headway,exactTimes:row.exact_times==='1'});
 }
 // Expand only explicitly scheduled frequencies. Non-exact services remain separate.
 const sourceTrips=tripById.size+inactiveTrips.size+frequencyTemplates.size;
 const formatClock=seconds=>{
  const h=Math.floor(seconds/3600),m=Math.floor(seconds/60)%60,sec=seconds%60;
  return [h,m,sec].map(v=>String(v).padStart(2,'0')).join(':');
 };
 let expandedFrequencyTrips=0,expandedFrequencyStopTimes=0;
 for(const [id,{trip,times,frequencies}] of frequencyTemplates){
  if(times.length<2)continue;
  const base=minutes(times[0].departure_time);
  if(base===null||times.some(t=>minutes(t.arrival_time)===null||minutes(t.departure_time)===null))continue;
  const offsets=times.map(t=>[Math.round((minutes(t.arrival_time)-base)*60),Math.round((minutes(t.departure_time)-base)*60)]);
  const exact=frequencies.filter(f=>f.exactTimes);
  const count=exact.reduce((n,f)=>n+Math.ceil((minutes(f.end_time)-minutes(f.start_time))*60/f.headwaySeconds),0);
  // Reject pathological feeds rather than silently truncating the timetable.
  if(count>2000||expandedFrequencyTrips+count>20000||expandedFrequencyStopTimes+count*times.length>500000)continue;
  const starts=new Set();
  for(const f of exact){
   const start=Math.round(minutes(f.start_time)*60),end=Math.round(minutes(f.end_time)*60);
   for(let sec=start;sec<end;sec+=f.headwaySeconds){
    if(starts.has(sec)||offsets.some(([a,d])=>sec+a<0||sec+d<0))continue;
    starts.add(sec);
    let key=id+'#frequency#'+sec;
    while(tripById.has(key)||frequencyTemplates.has(key))key+='#';
    tripById.set(key,{...trip,trip_id:key});
    timesByTrip.set(key,times.map((t,i)=>({...t,trip_id:key,arrival_time:formatClock(sec+offsets[i][0]),departure_time:formatClock(sec+offsets[i][1])})));
    expandedFrequencyTrips++;expandedFrequencyStopTimes+=times.length;
   }
  }
 }
 return {stopById,routeById,tripById,timesByTrip,frequencyTemplates,expandedFrequencyTrips,expandedFrequencyStopTimes,skippedStopTimes,sourceTrips,
   counts:{stops:stopById.size,routes:routeById.size,trips:tripById.size,stopTimes},
   serviceConfirmed:false};
}
}
// Non-exact frequencies describe service windows, never fixed departures.
function frequencyWindows(files,index,date,originStopId,destinationStopId){
 const active=servicesForDate(files,date),results=[];
 const clock=sec=>[Math.floor(sec/3600),Math.floor(sec/60)%60,sec%60].map(v=>String(v).padStart(2,'0')).join(':');
 for(const [tripId,{trip,times,frequencies}] of index.frequencyTemplates||[]){
  if(!active.has(trip.service_id)||!times.length||originStopId===destinationStopId)continue;
  const route=index.routeById.get(trip.route_id),base=minutes(times[0].departure_time);
  if(!route||base===null)continue;
  for(let i=0;i<times.length;i++){
   const a=times[i],dep=minutes(a.departure_time);
   if(a.stop_id!==originStopId||dep===null||!regularAccess(a.pickup_type))continue;
   for(let j=i+1;j<times.length;j++){
    const b=times[j],arr=minutes(b.arrival_time);
    if(b.stop_id!==destinationStopId||arr===null||arr<dep||!regularAccess(b.drop_off_type))continue;
    for(const f of frequencies){
     if(f.exactTimes)continue;
     const start=Math.round((minutes(f.start_time)+dep-base)*60),end=Math.round((minutes(f.end_time)+dep-base)*60);
     if(start<0||end<=start)continue;
     results.push({tripId,routeId:trip.route_id,routeType:route.route_type,line:route.route_short_name||route.route_long_name||'',headsign:headsignOf(index,trip,times),terminus:terminusOf(index,times),date,from:a.stop_id,to:b.stop_id,windowStart:clock(start),windowEndExclusive:clock(end),headwaySeconds:f.headwaySeconds,estimatedRideSeconds:Math.round((arr-dep)*60),frequencyBased:true,serviceScheduled:false,serviceConfirmed:false,accessVerified:false,onDemand:demandAccess(a.pickup_type)||demandAccess(b.drop_off_type)});
    }
   }
  }
 }
 return results;
}
function nearbyFrequencyWindows(files,index,date,origin,destination,radiusMeters=700){
 if(!origin||!destination||!index.frequencyTemplates?.size)return [];
 const origins=nearbyStops(index,origin.lat,origin.lon,radiusMeters);
 const destinations=nearbyStops(index,destination.lat,destination.lon,radiusMeters);
 const results=[];
 for(const a of origins)for(const b of destinations){
  for(const window of frequencyWindows(files,index,date,a.stopId,b.stopId)){
   results.push({...window,originStop:a,destinationStop:b,accessDistanceMeters:a.distanceMeters,egressDistanceMeters:b.distanceMeters});
  }
 }
 return results.sort((a,b)=>a.accessDistanceMeters+a.egressDistanceMeters-b.accessDistanceMeters-b.egressDistanceMeters||a.windowStart.localeCompare(b.windowStart));
}
// Ne retenir que les départs isolés sur cette ligne et ce quai dans tout le service du jour.
function boardingPatterns(files,index,date,rows){
 if(!rows.length)return;
 const active=servicesForDate(files,date),slots=new Map();
 for(const row of rows){
  if(!slots.has(row.routeId))slots.set(row.routeId,new Map());
  slots.get(row.routeId).set(row.from,[]);
 }
 for(const [id,t] of index.tripById){
  const requested=slots.get(t.route_id);
  if(!requested||!active.has(t.service_id))continue;
  for(const stop of index.timesByTrip.get(id)||[]){
   requested.get(stop.stop_id)?.push(minutes(stop.departure_time));
  }
 }
 for(const row of rows){
  if(!row.uniqueBoarding||row.frequencyBased)continue;
  const times=index.timesByTrip.get(row.tripId)||[],i=times.findIndex(t=>t.stop_id===row.from);
  if(i<0||i+4>times.length)continue;
  const part=times.slice(i,i+4),start=minutes(part[0].departure_time);
  if(start===null||part.some(t=>minutes(t.departure_time)===null)||new Set(part.map(t=>t.stop_id)).size!==4)continue;
  const group=slots.get(row.routeId).get(row.from);
  if(group.filter(m=>m===null||Math.abs(m-start)<=10).length!==1)continue;
  row.boardingPattern=part.map(t=>[t.stop_id,Math.round((minutes(t.departure_time)-start)*60000)]);
 }
}
const api={boardingPatterns,parseCSV,csvRows,activeServices,buildIndex,startIndex,frequencyWindows,nearbyFrequencyWindows,scheduledTrips,directTrips,transferTrips,nearbyStops,nearbyDirectTrips,nearbyTransferTrips,boundaryLegs,directCandidates,transferCandidates};
if(typeof module==='object'&&module.exports)module.exports=api;
root.CPGTFSIndex=api;
})(typeof window!=='undefined'?window:globalThis);
