/* Moteur d'itinéraires multimodal de l'application : enchaîne bus, métro, tram, car et train sans serveur.
   Méthode : balayage des liaisons horaires dans l'ordre des départs (Connection Scan). Horaires publiés
   uniquement (GTFS, SNCF) ; la marche et la trottinette sont des estimations (vol d'oiseau × 1,25). */
(function(root){
'use strict';
const DETOUR=1.25,MARCHE=1.25,TROTTINETTE=15/3.6; // m/s
// 01/01/2027 : la même marge que l'application (5 min) ; à 2 min, le moteur proposait des correspondances ensuite écartées.
const CORRESPONDANCE=300; // secondes
const metres=(a,b)=>{const R=6371000,p=Math.PI/180,x=(b.lon-a.lon)*p*Math.cos((a.lat+b.lat)*p/2),y=(b.lat-a.lat)*p;return R*Math.hypot(x,y);};
function grille(points,pas){
 const g=new Map(),cle=(a,b)=>a+':'+b,lat=pas/111320,lon=pas/(111320*0.68);
 points.forEach((p,i)=>{const k=cle(Math.floor(p.lat/lat),Math.floor(p.lon/lon));(g.get(k)||g.set(k,[]).get(k)).push(i);});
 return (p,rayon)=>{const out=[],n=Math.ceil(rayon/pas)+1,a=Math.floor(p.lat/lat),b=Math.floor(p.lon/lon);
  for(let i=a-n;i<=a+n;i++)for(let j=b-n;j<=b+n;j++)for(const s of g.get(cle(i,j))||[]){const d=metres(p,points[s]);if(d<=rayon)out.push([s,d]);}
  return out;};
}
/* sources : [{network, trips:[{id,line,headsign,type,stops:[{key,name,lat,lon,arr,dep,pickup,drop}]}]}]
   arr/dep : secondes depuis le début du jour de service demandé. */
function preparer(sources,{correspondanceMetres=700}={}){
 const arrets=[],index=new Map(),courses=[],liaisons=[];
 for(const src of sources)for(const t of src.trips){
  let prec=null,precStop=null;const course=courses.length;courses.push({network:src.network,line:t.line,headsign:t.headsign,type:t.type,id:t.id,...(t.demandes?.length?{demandes:t.demandes}:{})});
  for(const s of t.stops){
   if(!Number.isFinite(s.lat)||!Number.isFinite(s.lon))continue;
   let i=index.get(s.key);
   if(i===undefined){i=arrets.length;index.set(s.key,i);arrets.push({name:s.name,lat:s.lat,lon:s.lon});}
   if(prec!==null&&Number.isFinite(precStop.dep)&&Number.isFinite(s.arr)&&s.arr>=precStop.dep)
    liaisons.push({de:prec,a:i,dep:precStop.dep,arr:s.arr,course,monte:precStop.pickup!==false,descend:s.drop!==false});
   prec=i;precStop=s;
  }
 }
 liaisons.sort((x,y)=>x.dep-y.dep||x.arr-y.arr);
 const proches=grille(arrets,500),pied=arrets.map((a,i)=>proches(a,correspondanceMetres).filter(([j])=>j!==i).map(([j,d])=>[j,d*DETOUR]));
 return {arrets,courses,liaisons,pied,proches};
}
function acces(metresVol,{marcheMax=3500,trottinetteMax=10000}={}){
 const m=metresVol*DETOUR;
 if(m<=marcheMax)return {mode:'walk',metres:Math.round(m),sec:Math.round(m/MARCHE)};
 if(m<=trottinetteMax)return {mode:'scooter',metres:Math.round(m),sec:Math.round(m/TROTTINETTE)+120};
 return null;
}
/* Arrivée au plus tôt en partant à `depart` (secondes). */
function balayer(r,origine,destination,depart,fin,{vehiculesMax=6,...limites}={}){
 const n=r.arrets.length,tot=new Float64Array(n).fill(Infinity),via=new Array(n),abord=new Map();
 const sortie=new Map();
 for(const [s,d] of r.proches(destination,8000)){const a=acces(d,limites);if(a)sortie.set(s,a);}
 // 29/12/2026 (Laurent, Bons-en-Chablais : aucun trajet après 9 h) : la limite de marche vaut pour le CUMUL
 // (départ + correspondances + arrivée). On réserve donc la marche d'arrivée la plus courte possible dès le départ,
 // puis on compte les mètres marchés tout au long du trajet.
 const marcheMax=limites.marcheMax??3500,aPied=a=>a.mode==='walk'?a.metres:0;
 const sortieMin=sortie.size?Math.min(...[...sortie.values()].map(aPied)):0;
 for(const [s,d] of r.proches(origine,8000)){const a=acces(d,limites);if(a&&aPied(a)+sortieMin<=marcheMax){tot[s]=depart+a.sec;via[s]={debut:a,nb:0,marche:aPied(a)};}}
 let best=Infinity,bestStop=-1;
 let lo=0,hi=r.liaisons.length;while(lo<hi){const m=(lo+hi)>>1;if(r.liaisons[m].dep<depart)lo=m+1;else hi=m;}
 for(let k=lo;k<r.liaisons.length;k++){
  const c=r.liaisons[k];
  if(c.dep>=best||c.dep>fin)break;
  let e=abord.get(c.course);
  if(c.monte&&tot[c.de]<Infinity){
   const v=via[c.de],marge=v.liaison?CORRESPONDANCE:0;
   if(tot[c.de]+marge<=c.dep&&v.nb<vehiculesMax&&(!e||v.nb+1<e.nb||(v.nb+1===e.nb&&v.marche<e.marche)))abord.set(c.course,e={montee:c,depuis:c.de,nb:v.nb+1,marche:v.marche});
  }
  if(!e||!c.descend||c.arr>=tot[c.a])continue;
  tot[c.a]=c.arr;via[c.a]={liaison:c,montee:e.montee,depuis:e.depuis,nb:e.nb,marche:e.marche};
  const fini=sortie.get(c.a);if(fini&&e.marche+aPied(fini)<=marcheMax&&c.arr+fini.sec<best){best=c.arr+fini.sec;bestStop=c.a;}
  for(const [j,m] of r.pied[c.a]){
   const h=c.arr+Math.max(CORRESPONDANCE,Math.round(m/MARCHE)+60);
   const marche=e.marche+Math.round(m);
   if(h<tot[j]&&marche+sortieMin<=marcheMax){tot[j]=h;via[j]={pied:{de:c.a,metres:Math.round(m),dep:c.arr},nb:e.nb,marche};
    const f=sortie.get(j);if(f&&marche+aPied(f)<=marcheMax&&h+f.sec<best){best=h+f.sec;bestStop=j;}}
  }
 }
 if(bestStop<0)return null;
 const etapes=[],fin_=sortie.get(bestStop);
 let s=bestStop,garde=0;
 while(garde++<40){
  const v=via[s];
  if(v.debut){etapes.unshift({kind:v.debut.mode,metres:v.debut.metres,sec:v.debut.sec,to:r.arrets[s]});break;}
  if(v.pied){etapes.unshift({kind:'walk',metres:v.pied.metres,dep:v.pied.dep,arr:tot[s],from:r.arrets[v.pied.de],to:r.arrets[s]});s=v.pied.de;continue;}
  const course=r.courses[v.liaison.course];
  etapes.unshift({kind:'transit',...course,dep:v.montee.dep,arr:v.liaison.arr,from:r.arrets[v.depuis],to:r.arrets[s]});s=v.depuis;
 }
 const premier=etapes.find(x=>x.kind==='transit'),tete=etapes[0];
 if(!premier)return null;
 // Partir le plus tard possible pour attraper le premier véhicule.
 let avant=0;for(const x of etapes){if(x===premier)break;avant+=x.sec!==undefined?x.sec:x.arr-x.dep;}
 let t=premier.dep-avant-120;if(t<depart)t=depart;
 tete.from=origine;tete.dep=t;tete.arr=t+tete.sec;
 for(let i=1;i<etapes.length&&etapes[i]!==premier;i++){const d=etapes[i].arr-etapes[i].dep;etapes[i].dep=etapes[i-1].arr;etapes[i].arr=etapes[i].dep+d;}
 const dernier=etapes[etapes.length-1];
 etapes.push({kind:fin_.mode,metres:fin_.metres,from:dernier.to,to:destination,dep:dernier.arr,arr:dernier.arr+fin_.sec});
 return {depart:t,arrivee:best,etapes,vehicules:etapes.filter(x=>x.kind==='transit').length,premier:premier.dep};
}
/* Plusieurs départs successifs ; un trajet dépassé par un autre (parti plus tard, arrivé aussi tôt) est retiré. */
function rechercher(r,origine,destination,{depart,fin=depart+12*3600,max=8,vehiculesMax=6,...limites}={}){
 const trouves=[];let t=depart;
 for(let i=0;i<max*4&&trouves.length<max*2;i++){
  const x=balayer(r,origine,destination,t,fin,{vehiculesMax,...limites});if(!x)break;
  trouves.push(x);t=Math.max(t,x.premier-(x.etapes[0].sec||0))+60;
 }
 return trouves.filter((x,i)=>!trouves.some((y,j)=>j!==i&&y.depart>=x.depart&&y.arrivee<=x.arrivee&&(y.depart>x.depart||y.arrivee<x.arrivee||y.vehicules<x.vehicules||(y.vehicules===x.vehicules&&j<i)))).slice(0,max);
}
/* Trajets « avec trottinette si besoin » et « à pied seulement », sans doublon. arriveeMax : on garde les départs les plus tardifs. */
function proposer(r,origine,destination,{depart,arriveeMax=null,marcheMax=3500,trottinetteMax=10000}={}){
 const fin=arriveeMax===null?depart+12*3600:arriveeMax,vus=new Map();
 for(const t of new Set([trottinetteMax,0])){
  let liste=rechercher(r,origine,destination,{depart,fin,max:arriveeMax===null?8:40,marcheMax,trottinetteMax:t});
  if(arriveeMax!==null)liste=liste.filter(x=>x.arrivee<=arriveeMax).slice(-8);
  for(const x of liste){const k=x.etapes.filter(e=>e.kind==='transit').map(e=>e.id+'@'+e.dep).join('>');if(!vus.has(k))vus.set(k,x);}
 }
 return [...vus.values()].sort((a,b)=>a.depart-b.depart||a.arrivee-b.arrivee);
}
/* Courses d'un réseau GTFS déjà lu, pour un jour de service. */
function coursesGTFS(I,feed,date,network){
 const sec=v=>{const a=String(v||'').split(':').map(Number);return a.length===3&&a.every(Number.isFinite)?a[0]*3600+a[1]*60+a[2]:NaN;};
 return {network,trips:I.scheduledTrips(feed.files,feed.index,date)
  // Pas de maritime.
  .filter(t=>{const n=Number(t.routeType);return !(n===4||(n>=1000&&n<1300&&n!==1100));})
  .map(t=>({id:network+':'+t.tripId,line:t.line,headsign:t.headsign,type:t.routeType,demandes:t.stops.filter(s=>s.onDemand).map(s=>s.stopName),stops:t.stops.map(s=>{const a=feed.index.stopById.get(s.stopId)||{};
   return {key:network+'|'+s.stopId,name:s.stopName,lat:a.stop_lat?Number(a.stop_lat):NaN,lon:a.stop_lon?Number(a.stop_lon):NaN,arr:sec(s.arrival),dep:sec(s.departure)};})}))};
}
function coursesSNCF(jour){
 return {network:'SNCF',trips:jour.trips.map(t=>({id:t[0],line:t[1],headsign:t[2],type:null,stops:t[3].map(x=>{const s=jour.stations[x[0]];
  return {key:s[0],name:s[1],lat:s[2],lon:s[3],arr:x[1],dep:x[2],pickup:x[3]!==1,drop:x[4]!==1};})}))};
}
const api={preparer,rechercher,proposer,coursesGTFS,coursesSNCF,acces,metres};
if(typeof module==='object'&&module.exports)module.exports=api;
root.CPMoteur=api;
})(typeof self!=='undefined'?self:globalThis);
