'use strict';
// Catalogue metadata audit only: unmatched does not mean missing coverage.
const fs=require('node:fs');
const {discover}=require('./otp-pan-discover.cjs');
const manifest=require('../data/gtfs/manifest.json');
const norm=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const urlKey=s=>{try{const u=new URL(s);const p=u.pathname.replace(/\/$/,'').replace(/^(\/resources\/\d+)\/download$/,'$1'); return u.hostname+p+(u.search?u.search:'');}catch{return '';}};
const entries=Object.entries(manifest.networks||{});
const aura=new Set('01 03 07 15 26 38 42 43 63 69 73 74'.split(' '));
const adjacent=new Set('04 05 18 19 23 30 39 46 48 58 71 84 12'.split(' '));
// Regional metadata is broad: classify by nearest part of the region, never as exact department coverage.
const regionRings={'84':0,'27':1,'24':1,'75':1,'76':1,'93':1,'11':2,'28':2,'32':2,'44':2,'52':2,'53':2,'94':2};
function priority(areas){
 const deps=new Set();
 const regions=[];
 for(const a of Array.isArray(areas)?areas:[]){
  const code=String(a.insee??a.code??'').trim();
  if(a.type==='commune'&&/^\d{5}$/.test(code))deps.add(code.slice(0,2));
  if(['departement','department'].includes(norm(a.type))&&/^\d{2}$/.test(code))deps.add(code);
  if(norm(a.type)==='region'&&Object.hasOwn(regionRings,code))regions.push(regionRings[code]);
 }
 const candidates=[...deps].map(d=>aura.has(d)?0:adjacent.has(d)?1:2).concat(regions);
 return {ring:candidates.length?Math.min(...candidates):null,departments:[...deps].sort(),basis:regions.length?'région PAN (priorité large)':deps.size?'territoires PAN':'territoire à préciser'};
}

// Explicit cross-references reviewed against the manifest; these do not certify active service.
const aliases={
 'reseau-interurbain-cars-region-cantal-15':['cars-region-cantal'],
 'reseau-interurbain-cars-region-puy-de-dome-63':['cars-region-puy-de-dome'],
 'reseau-interurbain-cars-region-savoie-73':['cars-region-savoie'],
 'mobivals-horaires-theoriques-du-reseau-de-transport-urbain-de-valserhone':['mobivals-valserhone'],
 'gtfs-les-2alpes-saison-hiver-2026-2027':['les-deux-alpes-express'],
 'navette-colette-savoie-les-saisies':['colette-saisies'],
 'meribus-ete':['meribus-tarentaise'],
 'telecabine-eau-dolle-express-allemond-oz':['eau-dolle-express'],
 'horaires-theoriques-du-telepherique-de-la-bastille':['grenoble-bastille'],
 'navettes-tignes':['navettes-tignes'],
 'navettes-val-disere':['navettes-val-disere'],
 'horaires-theoriques-et-temps-reel-des-navettes-hivernales-de-lalpe-dhuez-gtfs-gtfs-rt':['alpe-huez-navettes'],
 'arrets-horaires-et-parcours-theoriques-des-reseaux-naq-cor-nva-m-1':['cars-region-correze'],
 'arrets-horaires-et-parcours-theoriques-des-reseaux-naq-cre-nva-m-1':['cars-region-creuse'],
 'agglobus-offre-theorique-mobilite-reseau-urbain-de-bourges':['agglobus-bourges','jvmalin-agglobus-bourges'],
 'horaires-theoriques-des-lignes-urbaines-et-interurbaines-sur-le-reseau-alesy-gtfs':['alesy-ales'],
 'reseau-urbain-villefranche-de-rouergue':['bastibus-villefranche']
};
function match(r){
 const keys=[r.url,r.originalUrl].map(urlKey).filter(Boolean);
 const id=String(r.resourceId||'');
 const exact=entries.filter(([k,v])=>keys.includes(urlKey(v.origin))&&urlKey(v.origin)||
   id&&urlKey(v.origin)==='transport.data.gouv.fr/resources/'+id);
 if(exact.length)return {status:'source-match',matches:exact.map(([k])=>k)};
 const slug=urlKey(r.datasetPage).replace(/^transport\.data\.gouv\.fr\/datasets\//,'');
 if(slug==='agregat-oura'&&manifest.oura?.source){return {status:'reviewed-reference',matches:entries.filter(([k,v])=>v.origin==='agrégat Oùra').map(([k])=>k)};}
 // Match individual Mobigo departmental resources, not the entire multi-resource dataset.
 const mobigoResources={
 '5c995d2c-8e79-4e40-b4a6-c0583c647201':'mobigo-bfc-yonne',
 '6f4787d8-30d8-4a75-845a-1e1dfb71c15a':'mobigo-bfc-nievre',
 '4001fba7-6078-4345-8859-f424b787c3a7':'mobigo-bfc-jura',
 '2ccfe3e5-8e1d-47a6-9d68-a2e3d16f63b1':'mobigo-bfc-saone-et-loire'
 };
 const resourceUuid=urlKey(r.url).split('/').pop();
 const mobigo=slug==='reseau-de-transport-interurbain-mobigo-en-bourgogne-franche-comte'&&mobigoResources[resourceUuid];
 if(mobigo&&Object.hasOwn(manifest.networks||{},mobigo))return {status:'reviewed-reference',matches:[mobigo]};
 // Aggregate sources overlap existing slices but may contain additional lines.
 const aggregatePrefixes={
 'arrets-itineraires-et-horaires-theoriques-des-reseaux-de-transport-des-membres-de-jvmalin':'jvmalin-',
 'remi-offre-theorique-mobilite-reseau-interurbain-regional':'jvmalin-remi-',
 'lignes-des-reseaux-transport-zou-provence-alpes-cote-d-azur-proximite-3-3':'zou-proximite-',
 'lignes-des-reseaux-transport-zou-provence-alpes-cote-d-azur-express-3-3':'zou-express-'
 };
 const prefix=aggregatePrefixes[slug];
 if(prefix){const matches=entries.filter(([k])=>k.startsWith(prefix)).map(([k])=>k);
 if(matches.length)return {status:'aggregate-partial-match',matches};}
 const known=(aliases[slug]||[]).filter(k=>Object.hasOwn(manifest.networks||{},k));
 if(known.length)return {status:'reviewed-reference',matches:known};
 const label=norm(r.dataset), resource=norm(r.resource);
 const candidates=entries.filter(([k,v])=>[norm(v.network),norm(k)].some(n=>n.length>=8&&(label.includes(n)||resource.includes(n))));
 return {status:candidates.length?'possible-name-match':'unmatched',matches:candidates.map(([k])=>k)};
}
(async()=>{
 const resp=await fetch('https://transport.data.gouv.fr/api/datasets',{signal:AbortSignal.timeout(60000)});
 if(!resp.ok)throw Error('PAN HTTP '+resp.status);
 const raw=await resp.json();
 const byId=new Map(raw.map(d=>[String(d.id),d]));
 const rows=discover(raw,[],['GTFS']).map(r=>({...r,...match(r),...priority(byId.get(String(r.datasetId))?.covered_area)}))
   .sort((a,b)=>(a.ring??99)-(b.ring??99)||a.status.localeCompare(b.status)||String(a.dataset).localeCompare(String(b.dataset),'fr'));
 if(!rows.length)throw Error('Empty PAN inventory');
 const counts={};for(const r of rows)counts[r.status]=(counts[r.status]||0)+1;
 const rings={};for(const r of rows){const k=r.ring===null?'unknown':String(r.ring);rings[k]??={};rings[k][r.status]=(rings[k][r.status]||0)+1;}
 const report={checkedAt:new Date().toISOString(),manifestEntries:entries.length,counts,rings,rows};
 fs.mkdirSync('tmp',{recursive:true});
 fs.writeFileSync('tmp/audit-pan-national.json',JSON.stringify(report,null,2));
 console.log(JSON.stringify({manifestEntries:entries.length,counts,rings},null,2));
 for(const r of rows.filter(r=>r.status==='unmatched'))console.log('A VERIFIER:',r.ring??'?', '|',r.dataset,'|',r.resource,'|',r.datasetPage,'|',r.url);
})().catch(e=>{console.error(e);process.exitCode=1;});
