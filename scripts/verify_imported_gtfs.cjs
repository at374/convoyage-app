#!/usr/bin/env node
'use strict';
// Verifies every GTFS feed imported by scripts/import_pan_static_gtfs.py using the app's real indexer.
const fs=require('fs'),path=require('path'),os=require('os'),cp=require('child_process');
const GTFS=require('../transport-gtfs-index.js');
const root=path.join(__dirname,'..');
const manifest=JSON.parse(fs.readFileSync(path.join(root,'data/gtfs/manifest.json'),'utf8'));
const entries=Object.entries(manifest.networks).filter(([,e])=>e.importedAt);
const results=[];
function iso(d){return d.toISOString().slice(0,10);}
function directSample(files,index,date,tripId,trip){
 const times=index.timesByTrip.get(tripId)||[];
 if(times.length<2)return null;
 const pairs=[];
 if(times[0].stop_id!==times[times.length-1].stop_id)pairs.push([times[0],times[times.length-1]]);
 for(let i=0;i<times.length-1&&pairs.length<12;i++){
  if(times[i].stop_id!==times[i+1].stop_id)pairs.push([times[i],times[i+1]]);
 }
 for(const [a,b] of pairs){
  const found=GTFS.directTrips(files,index,date,a.stop_id,b.stop_id);
  const hit=found.find(j=>j.tripId===tripId);
  if(hit)return {date,tripId,routeId:hit.routeId,from:a.stop_id,to:b.stop_id,departure:hit.departure,arrival:hit.arrival};
 }
 return null;
}
// The winter service is split between three official timetable extracts
// and the shared Val d'Isère route. Never count the expired file as active.
function winterCoverage(index,files,today){
 const last=GTFS.parseCSV(files['calendar.txt']||'').map(r=>r.end_date).sort().pop();
 if(last!=='20261211'||iso(today)<='2026-12-11'||iso(today)>'2027-05-02')return null;
 const routes=new Map([
  ['1550',['tignes-1550-hiver','1550']],
  ['1800',['tignes-1800-hiver','1800']],
  ['2100',['tignes-2100-hiver','2100']],
  ['Navette liaison',['navettes-val-disere','zenbus:Line:851340005:LOC']]
 ]);
 const samples=[];
 for(const route of index.routeById.values()){
  const key=route.route_short_name;
  if(!routes.has(key))throw new Error('Ligne sans relais hiver : '+key);
  const [id,routeId]=routes.get(key);
  if(key==='Navette liaison'&&route.route_id!==routeId)throw new Error('Liaison Tignes non reconnue');
  const replacement=verify(id,manifest.networks[id],routeId,today);
  samples.push({id,file:replacement.file,...replacement.sample});
  routes.delete(key);
 }
 if(routes.size)throw new Error('Circuits de référence manquants : '+[...routes.keys()]);
 return {lastServiceDate:last,samples};
}
function verify(id,entry,requiredRoute=null,today=new Date()){
 const zip=path.join(root,'data','gtfs',entry.file);
 const bounds=entry.bounds;
 if(!Array.isArray(bounds)||bounds.length!==4||!bounds.every(Number.isFinite)||bounds[0]<-90||bounds[2]>90||bounds[1]<-180||bounds[3]>180||bounds[0]>bounds[2]||bounds[1]>bounds[3])throw new Error('emprise cartographique absente ou invalide dans le manifeste');
 if(!fs.existsSync(zip))throw new Error('ZIP absent du dépôt');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'gtfs-import-check-'));
 try{
  cp.execFileSync('unzip',['-q','-o',zip,'-d',dir]);
  const files={};
  for(const name of fs.readdirSync(dir))if(name.endsWith('.txt'))files[name]=fs.readFileSync(path.join(dir,name),'utf8');
  const index=GTFS.buildIndex(files);
  if(!index.tripById.size||!index.stopById.size||!index.routeById.size)throw new Error('index vide (courses/arrêts/lignes)');
  const waterRoutes=[...index.routeById.values()].filter(route=>{
   const type=Number(route.route_type);
   return type===4||(type>=4000&&type<5000);
  });
  if(waterRoutes.length)throw new Error('routes maritimes/ferries interdites: '+waterRoutes.map(r=>r.route_id).slice(0,10).join(', '));
  let found=null,activeDate=null;
  for(let offset=0;offset<60&&!found;offset++){
   const d=new Date(Date.UTC(today.getUTCFullYear(),today.getUTCMonth(),today.getUTCDate()+offset));
   const date=iso(d),active=GTFS.activeServices(files,date);
   if(!active.size)continue;
   activeDate=date;
   for(const [tripId,trip] of index.tripById){
    if((requiredRoute&&trip.route_id!==requiredRoute)||!active.has(trip.service_id))continue;
    found=directSample(files,index,date,tripId,trip);
    if(found)break;
   }
   if(!found&&index.frequencyTemplates?.size){
    for(const [tripId,{trip,times}] of index.frequencyTemplates){
     if((requiredRoute&&trip.route_id!==requiredRoute)||!active.has(trip.service_id)||times.length<2||times[0].stop_id===times[times.length-1].stop_id)continue;
     const windows=GTFS.frequencyWindows(files,index,date,times[0].stop_id,times[times.length-1].stop_id);
     const hit=windows.find(w=>w.tripId===tripId);
     if(hit){found={date,tripId,routeId:hit.routeId,from:hit.from,to:hit.to,frequency:true};break;}
    }
   }
  }
  if(!found&&!activeDate&&id==='navettes-saisonnieres-tignes'){
   const coverage=winterCoverage(index,files,today);
   if(coverage)return {id,network:entry.network,file:entry.file,status:'EXPIRÉ — RELAIS VÉRIFIÉS',...coverage};
  }
  if(!found)throw new Error(activeDate?'aucune course retrouvée par l’indexeur sur 60 jours':'aucun service actif sur 60 jours');
  return {id,network:entry.network,file:entry.file,trips:index.tripById.size,stops:index.stopById.size,routes:index.routeById.size,status:'OK',routes:index.routeById.size,waterRoutes:waterRoutes.length,sample:found};
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
for(const [id,entry] of entries){
 try{results.push(verify(id,entry));}
 catch(e){results.push({id,network:entry.network,file:entry.file,status:'ÉCHEC',error:String(e.message||e).slice(0,300)});}
}
const ok=results.filter(r=>r.status==='OK').length;
const covered=results.filter(r=>r.status==='EXPIRÉ — RELAIS VÉRIFIÉS').length;
const failed=results.length-ok-covered;
const out={checkedAt:new Date().toISOString(),manifestNetworks:Object.keys(manifest.networks).length,importedNetworks:entries.length,verified:ok,covered,failed,results};
const dest=path.join(root,'audit','imported-gtfs-verification.json');
fs.mkdirSync(path.dirname(dest),{recursive:true});
fs.writeFileSync(dest,JSON.stringify(out,null,2)+'\n');
console.log(JSON.stringify({manifestNetworks:out.manifestNetworks,importedNetworks:out.importedNetworks,verified:ok,covered,failed},null,2));
for(const r of results){
 if(r.status==='ÉCHEC')console.log('FAIL',r.id,r.network,r.error);
 if(r.status==='EXPIRÉ — RELAIS VÉRIFIÉS')console.log(r.status,r.id,r.samples);
}
if(failed)process.exitCode=1;
