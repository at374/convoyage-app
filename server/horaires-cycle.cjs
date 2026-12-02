'use strict';
const H=require('../horaires-etablissements.js');
const catalogue=require('../data/horaires-etablissements-sources.json');
const {cycle,createCache}=require('./horaires-cache.cjs');
const {registreDepuisCatalogue}=require('./horaires-registre.cjs');
function restClient(base,secret,fetcher=globalThis.fetch){
  const u=new URL(base);
  if(u.protocol!=='https:'||!u.hostname.endsWith('.supabase.co')||u.username||u.password||u.port)throw new Error('URL Supabase invalide');
  if(!secret)throw new Error('Clé serveur manquante');
  return {from(table){
    if(!['missions','horaires_recherches','horaires_etablissements'].includes(table))throw new Error('Table interdite');
    const params=new URLSearchParams(),orders=[];
    let method='GET',body;
    const q={
      select(v){params.set('select',v);return q;},
      in(k,v){params.set(k,'in.('+v.map(x=>'"'+String(x).replace(/\\/g,'\\\\').replace(/"/g,'\\"')+'"').join(',')+')');return q;},
      gt(k,v){params.set(k,'gt.'+v);return q;},
      eq(k,v){params.set(k,'eq.'+v);return q;},
      order(k){orders.push(k+'.asc');return q;},
      range(a,b){params.set('offset',String(a));params.set('limit',String(b-a+1));return q;},
      upsert(rows,opts){method='POST';body=JSON.stringify(rows);params.set('on_conflict',opts.onConflict);return q;},
      then(resolve,reject){
        if(orders.length)params.set('order',orders.join(','));
        return (async()=>{
          const response=await fetcher(u.origin+'/rest/v1/'+table+'?'+params,{method,headers:{apikey:secret,Authorization:'Bearer '+secret,'Content-Type':'application/json',Prefer:'resolution=merge-duplicates,return=minimal'},body,redirect:'error',signal:AbortSignal.timeout(20000)});
          if(!response.ok)return {data:null,error:{status:response.status}};
          return {data:method==='GET'?await response.json():null,error:null};
        })().then(resolve,reject);
      }
    };
    return q;
  }};
}
async function run({db,execute=false,now=Date.now(),max=20,overpassEndpoint}){
  const registre=registreDepuisCatalogue();
  const allowed=new Set(registre.map(x=>x.key));
  const missions=[];
  for(let offset=0;;offset+=500){
    const {data,error}=await db.from('missions').select('platform,external_id,kind,status,origin,destination,from_city,to_city,pickup_start,pickup_end,delivery_start,delivery_end').eq('kind','disponible').order('platform').order('external_id').range(offset,offset+499);
    if(error)throw new Error('Lecture des missions impossible');
    missions.push(...(data||[]));
    if(!data||data.length<500)break;
  }
  if(execute)return cycle({db,missions,registre,overpassEndpoint,max,now});
  const cache=createCache(db);
  const verified=await cache.lire([...allowed],now);
  const recent=await cache.recherchesRecentes([...allowed],now);
  const file=H.recherches(missions,verified,now,catalogue);
  const admissibles=file.filter(x=>allowed.has(x.key)&&x.besoins.some(b=>!recent.has(JSON.stringify([x.key,b.service,b.date]))));
  return {simulation:true,missions:missions.length,registre:allowed.size,etablissementsEnAttente:file.length,admissibles:admissibles.length,cycleMax:Math.min(max,admissibles.length)};
}
if(require.main===module){
  const execute=process.argv.includes('--execute');
  const max=Number(process.env.HORAIRES_MAX||20);
  if(!Number.isInteger(max)||max<1||max>100){console.error('HORAIRES_MAX invalide');process.exitCode=1;}
  else Promise.resolve().then(()=>run({db:restClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY),execute,max,overpassEndpoint:process.env.HORAIRES_OVERPASS_URL})).then(x=>console.log(JSON.stringify(x))).catch(()=>{console.error('Cycle horaires interrompu');process.exitCode=1;});
}
module.exports={run,restClient};
