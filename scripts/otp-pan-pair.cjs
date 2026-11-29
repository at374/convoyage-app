'use strict';
// Match only by official dataset ID. A match is a candidate, not a validated live feed.
function pairResources(scheduled,realtime){
 const groups=new Map();
 for(const r of scheduled){
  if(r.datasetId==null||!r.url)continue;
  const k=String(r.datasetId);
  if(!groups.has(k))groups.set(k,[]);
  groups.get(k).push(r);
 }
 const seen=new Set(), pairs=[], unmatched=[];
 for(const r of realtime){
  const k=r.datasetId==null?null:String(r.datasetId);
  const key=JSON.stringify([k,r.format,r.url,r.resourceId]);
  if(seen.has(key))continue;
  seen.add(key);
  const candidates=k===null?[]:groups.get(k)||[];
  if(!r.url||!candidates.length){unmatched.push(r);continue;}
  pairs.push({datasetId:k,realtime:r,scheduled:candidates,status:'unverified'});
 }
 return {pairs,unmatched};
}
module.exports={pairResources};
if(require.main===module){
 const fs=require('node:fs');
 const read=p=>JSON.parse(fs.readFileSync(p,'utf8')).resources;
 process.stdout.write(JSON.stringify(pairResources(read(process.argv[2]),read(process.argv[3])),null,2)+'\n');
}
