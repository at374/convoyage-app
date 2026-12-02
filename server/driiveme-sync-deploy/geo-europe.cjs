// Read the same published reference shards as the web app. Never infer a country from postal prefix alone.
const ROOT = 'https://at374.github.io/convoyage-app/';
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[’'`\-_.]/g,' ').replace(/\bst\b/g,'saint').replace(/\bste\b/g,'sainte').replace(/\s+/g,' ').trim();
const commune = s => norm(String(s||'').replace(/\s*\(\s*(?:\d{2,5}|2[AB])\s*\)\s*$/,'').replace(/\\(?=['’])/g,'').replace(/œ/gi,'oe').replace(/æ/gi,'ae').replace(/\bFrance\s*$/i,'').replace(/\bCEDEX(?:\s*\d{1,2})?\s*$/i,'').trim());
const postal = s => String(s||'').toUpperCase().replace(/[\s-]/g,'');
function shard(cp) { let h=0; for(const c of postal(cp)) h=(h*31+c.codePointAt(0))&255; return h.toString(16).padStart(2,'0'); }
const cache = new Map();
const MAX_SHARDS = 32;
async function charge(path,fetchFn) {
  if(!cache.has(path)) cache.set(path,(async()=>{const r=await fetchFn(ROOT+path,{signal:AbortSignal.timeout(6000)});if(!r.ok)throw Error('reference '+r.status);return r.json();})().catch(e=>{cache.delete(path);throw e;}));
  const value = cache.get(path);
  const shards = [...cache.keys()].filter(k=>k.startsWith('data/pays-europe/'));
  while (shards.length > MAX_SHARDS) cache.delete(shards.shift());
  return value;
}
async function enrichir(missions,fetchFn=fetch) {
  const unknown=[];
  for(const m of Object.values(missions)) for(const [side,pre] of [['origin','from'],['destination','to']]){
    const p=m[side];if(!p||!p.city||!p.postal_code||p.country_code||p.country)continue;
    unknown.push({m,p,pre});
  }
  if(!unknown.length)return 0;
  const fr=await charge('data/communes-france.json',fetchFn);
  if(!Array.isArray(fr)||fr.length<30000)throw Error('reference France incomplete');
  const nomsFR=new Set(fr.map(row=>commune(row[1])));
  let n=0;
  // Bound reference downloads per sync; ambiguous and unavailable references remain unchanged.
  const groups=new Map();
  for(const x of unknown){if(nomsFR.has(commune(x.p.city)))continue;const key=shard(x.p.postal_code);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(x);}
  // Reuse cached shards first, then rotate uncached shards across cycles.
  const entries = [...groups];
  const loaded = entries.filter(([key])=>cache.has('data/pays-europe/'+key+'.json'));
  const pending = entries.filter(([key])=>!cache.has('data/pays-europe/'+key+'.json'));
  const offset = pending.length ? Math.floor(Date.now()/600000)%pending.length : 0;
  const selected = loaded.concat(pending.slice(offset).concat(pending.slice(0,offset)).slice(0,12));
  for(const [key,items] of selected){
    try{
      const data=await charge('data/pays-europe/'+key+'.json',fetchFn);
      if(!data||Array.isArray(data)||typeof data!=='object')continue;
      const idx=new Map();
      for(const [k,v] of Object.entries(data)){const i=k.indexOf('|');if(i<1||!Array.isArray(v))continue;const id=k.slice(0,i)+'|'+commune(k.slice(i+1));idx.set(id,[...new Set([...(idx.get(id)||[]),...v])]);}
      for(const {m,p,pre} of items){const v=idx.get(postal(p.postal_code)+'|'+commune(p.city));if(v?.length!==1||!/^[A-Z]{2}$/.test(v[0])||v[0]==='FR')continue;p.country_code=v[0];p.country=v[0];m[pre+'_department']=null;n++;}
    }catch(_){}
  }
  return n;
}
module.exports={enrichir,shard,commune};
