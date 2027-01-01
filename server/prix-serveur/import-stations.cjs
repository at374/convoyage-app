'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
async function loadStations(){
 const rows=[];let total;
 for(let offset=0;offset<(total??1);offset+=100){
 const u='https://data.sncf.com/api/explore/v2.1/catalog/datasets/gares-de-voyageurs/records?limit=100&order_by=id&offset='+offset;
 const r=await fetch(u,{signal:AbortSignal.timeout(30000)});
 if(!r.ok)throw Error('Station API '+r.status);
 const j=await r.json();
 if(total!==undefined&&total!==j.total_count)throw Error('Registry changed during import');
 total=j.total_count;
 if(!Number.isInteger(total)||total<2000||!j.results?.length)throw Error('Incomplete station registry');
 rows.push(...j.results);
 }
 if(rows.length!==total||new Set(rows.map(r=>r.id)).size!==total)throw Error('Incomplete or duplicate records');
 return rows.map(r=>({id:r.id,name:r.nom,trigram:r.libellecourt,uic:r.codes_uic,point:r.position_geographique,insee:r.codeinsee}));
}
async function main(){
 const rows=await loadStations();
 const out=path.join(__dirname,'stations-sncf.json');
 await fs.writeFile(out+'.tmp',JSON.stringify(rows));
 await fs.rename(out+'.tmp',out);
 console.log('Imported stations:',rows.length);
 for(const r of rows.filter(r=>/^(Annecy|Lyon Part.Dieu)$/i.test(r.name)))console.log(r);
}
module.exports={loadStations};
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
