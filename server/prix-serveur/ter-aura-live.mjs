import {gares,trouverGare,prix,CARTES} from '../../supabase/functions/tarif-ter/parse.mjs';
import assert from 'node:assert/strict';
const site='https://ter-aura.concept-image.fr';
const mode=process.argv[2]||'public';
const from='Lyon Perrache',to='Grenoble';
const cards=[['aucune',{profile:'3',card:''}],...Object.entries(CARTES)];
const checked=rows=>Array.isArray(rows)&&rows.some(r=>Number.isFinite(r.plein)&&r.plein>0||Number.isFinite(r.carte)&&r.carte>0);
async function get(path){const r=await fetch(site+path,{signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error('Comparateur HTTP '+r.status);return r.text();}
if(mode==='public'){
 const stations=gares(await get('/')),depart=trouverGare(stations,from),arrivee=trouverGare(stations,to);
 console.log('STATIONS',JSON.stringify({depart,arrivee,lyon:[...stations.values()].filter(s=>/LYON/i.test(s)),grenoble:[...stations.values()].filter(s=>/GRENOBLE/i.test(s))}));
 assert.ok(depart&&arrivee,'Requested stations absent');
 const result=[];
 for(const period of ['1','2'])for(const [code,card] of cards){
  const q=new URLSearchParams({depart,arrivee,profile:card.profile,frequency:'3',class:'2',period,...(card.card?{card:card.card}:{})});
  const rows=prix(await get('/listing?'+q));result.push({period,code,rows});console.log('PUBLIC',JSON.stringify(result.at(-1)));
 }
 assert.ok(result.some(r=>r.code==='aucune'&&checked(r.rows)),'No normal fare returned');
 assert.ok(result.some(r=>r.code==='illico_liberte'&&r.rows.some(p=>p.carte>0)),'No illico LIBERTE fare returned');
}else if(mode==='relay'){
 const base=process.env.SUPABASE_URL?.replace(/\/$/,''),key=process.env.SUPABASE_SERVICE_ROLE_KEY;
 if(!base||!key)throw Error('Supabase secrets unavailable');
 const results=[];
 for(const weekend of [false,true])for(const [code] of cards){
  const r=await fetch(base+'/functions/v1/tarif-ter',{method:'POST',headers:{apikey:key,authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify({de:from,vers:to,weekend,carte:code==='aucune'?'':code,dePoint:{lat:45.748476,lon:4.825733},versPoint:{lat:45.191493,lon:5.714584}}),signal:AbortSignal.timeout(30000)});
  const body=await r.json().catch(()=>({}));const rows=(Array.isArray(body.prix)?body.prix:[]).map(p=>({via:String(p.via||'').slice(0,120),plein:p.plein,carte:p.carte,remise:p.remise}));
  const row={weekend,code,status:r.status,tarif2026:body.tarif2026===true,rows};results.push(row);console.log('RELAY',JSON.stringify(row));
 }
 assert.ok(results.some(r=>r.code==='aucune'&&r.status===200&&checked(r.rows)),'Relay did not return normal fare');
 assert.ok(results.some(r=>r.code==='illico_liberte'&&r.status===200&&r.rows.some(p=>p.carte>0)),'Relay did not return illico LIBERTE fare');
}else throw Error('Invalid diagnostic mode');
