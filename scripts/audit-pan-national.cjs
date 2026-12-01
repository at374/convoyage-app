'use strict';
// Catalogue metadata audit only: unmatched does not mean missing coverage.
const fs=require('node:fs');
const {discover}=require('./otp-pan-discover.cjs');
const manifest=require('../data/gtfs/manifest.json');
const norm=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const urlKey=s=>{try{const u=new URL(s);return u.hostname+u.pathname.replace(/\/$/,'');}catch{return '';}};
const entries=Object.entries(manifest.networks||{});
function match(r){
 const keys=[r.url,r.datasetPage].map(urlKey).filter(Boolean);
 const id=String(r.resourceId||'');
 const exact=entries.filter(([k,v])=>keys.includes(urlKey(v.origin))&&urlKey(v.origin)||
   id&&urlKey(v.origin)==='transport.data.gouv.fr/resources/'+id);
 if(exact.length)return {status:'source-match',matches:exact.map(([k])=>k)};
 const label=norm(r.dataset), resource=norm(r.resource);
 const candidates=entries.filter(([k,v])=>[norm(v.network),norm(k)].some(n=>n.length>=8&&(label.includes(n)||resource.includes(n))));
 return {status:candidates.length?'possible-name-match':'unmatched',matches:candidates.map(([k])=>k)};
}
(async()=>{
 const resp=await fetch('https://transport.data.gouv.fr/api/datasets',{signal:AbortSignal.timeout(60000)});
 if(!resp.ok)throw Error('PAN HTTP '+resp.status);
 const raw=await resp.json();
 const rows=discover(raw,[],['GTFS']).map(r=>({...r,...match(r)}));
 if(!rows.length)throw Error('Empty PAN inventory');
 const counts={};for(const r of rows)counts[r.status]=(counts[r.status]||0)+1;
 const report={checkedAt:new Date().toISOString(),manifestEntries:entries.length,counts,rows};
 fs.mkdirSync('tmp',{recursive:true});
 fs.writeFileSync('tmp/audit-pan-national.json',JSON.stringify(report,null,2));
 console.log(JSON.stringify({manifestEntries:entries.length,counts},null,2));
 for(const r of rows.filter(r=>r.status==='unmatched'))console.log('A VERIFIER:',r.dataset,'|',r.resource,'|',r.datasetPage,'|',r.url);
})().catch(e=>{console.error(e);process.exitCode=1;});
