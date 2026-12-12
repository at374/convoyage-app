'use strict';
// Essai hors ligne sur les archives PAN. Aucun ajout automatique au moteur.
const fs=require('node:fs'),crypto=require('node:crypto'),path=require('node:path');
const loader=require('../transport-gtfs-loader.js'),gtfs=require('../transport-gtfs-index.js');
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
async function example(bytes,url,dates){
 const {index,files}=await loader.loadResource({format:'GTFS',url},{
  fetcher:async()=>new Response(bytes),indexServiceDates:dates,retainSourceTables:false
 });
 for(const date of dates){
  const active=gtfs.activeServices(files,date);
  let attempts=0;
  for(const [id,trip] of index.tripById){
   if(!active.has(trip.service_id))continue;
   const times=index.timesByTrip.get(id)||[];
   const from=times.find(t=>t.departure_time&&t.pickup_type!=='1');
   const to=times.findLast(t=>t.arrival_time&&t.drop_off_type!=='1');
   if(!from||!to||from.stop_id===to.stop_id)continue;
   if(++attempts>30)break;
   const run=gtfs.directTrips(files,index,date,from.stop_id,to.stop_id)
    .find(t=>t.tripId===id&&t.routeType!=='4'&&t.arrival!==t.departure);
   if(run)return {date,ligne:run.line,depart:index.stopById.get(run.from).stop_name,
    heure:run.departure,arrivee:index.stopById.get(run.to).stop_name,fin:run.arrival,surDemande:run.onDemand};
  }
 }
 return null;
}
async function main(){
 const root='audit/essai',catalog=JSON.parse(fs.readFileSync(root+'/sources.json'));
 const first=new Date(catalog.date).toLocaleDateString('sv-SE',{timeZone:'Europe/Paris'});
 const dates=Array.from({length:7},(_,i)=>new Date(Date.parse(first)+86400000*i).toISOString().slice(0,10));
 const local=new Map(),seen=new Map(),results=[];
 for(const file of fs.readdirSync('data/gtfs').filter(f=>f.endsWith('.zip')))
  local.set(digest(fs.readFileSync(path.join('data/gtfs',file))),file);
 const rings=new Map(JSON.parse(fs.readFileSync('data/gtfs/inventaire-escargot.json')).sources.map(r=>[r.url,r.couronne]));
 fs.mkdirSync(root+'/compact',{recursive:true});
 for(const r of catalog.sources.filter(x=>x.etat==='GTFS récupéré').sort((a,b)=>(rings.get(a.url)??99)-(rings.get(b.url)??99))){
  const row={id:r.id,nom:r.nom,url:r.url,couronne:rings.get(r.url)??null,tarifs:r.tarifs,sha256:r.sha256};
  results.push(row);
  try{
   if(!Number.isSafeInteger(r.id))throw Error('Identifiant invalide');
   const file=root+'/gtfs/'+r.id+'.zip',bytes=fs.readFileSync(file);
   if(digest(bytes)!==r.sha256)throw Error('Empreinte incorrecte');
   if(local.has(r.sha256)){row.local=local.get(r.sha256);continue;}
   if(seen.has(r.sha256)){row.doublon=seen.get(r.sha256);continue;}
   seen.set(r.sha256,r.id);
   row.exemple=await example(bytes,r.url,dates);
   if(!row.exemple)row.reprise='Aucun exemple sur la sélection de sept jours';
   else if(bytes.length<=2000000)fs.copyFileSync(file,root+'/compact/'+r.id+'.zip');
  }catch(e){row.reprise=String(e.message).slice(0,180);}
 }
 fs.writeFileSync(root+'/resultats.json',JSON.stringify({dates,results}));
 const passed=results.filter(x=>x.exemple).length;
 console.log({total:results.length,passed,local:results.filter(x=>x.local).length,duplicates:results.filter(x=>x.doublon).length});
 if(!results.length||(!passed&&seen.size))throw Error('Aucun nouvel exemple exploitable');
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
module.exports={example};
