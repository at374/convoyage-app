const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const H=require('../transport-mission-hub.js');
const G=require('../transport-gtfs-index.js');
const L=require('../transport-gtfs-loader.js');
const F=require('../transport-gtfs-flex-courses.js');
for(const row of G.csvRows(fs.readFileSync(path.join(__dirname,'../docs/FLEX-33.csv'),'utf8'))){
 const id=row.PAN,date=row['Jour testé'];
 test('GTFS-Flex · '+row['Réseau'],async()=>{
  const bytes=fs.readFileSync(path.join(__dirname,'../data/gtfs/flex',id+'.zip'));
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),row['SHA-256']);
  const fetcher=async url=>{
   assert.ok(url.endsWith('/data/gtfs/flex/'+id+'.zip'));
   return new Response(bytes);
  };
  const feed=await L.loadResource({format:'GTFS',url:row.Source},{fetcher:async()=>new Response(bytes),indexServiceDates:[date],retainSourceTables:false});
  const candidates=F.extract(feed.files,feed.index,date);
  const c=candidates.find(x=>x.fromStops.some(o=>o.point)&&x.toStops.some(d=>d.point&&d.id!==x.fromStops[0].id));
  assert.ok(c);
  const a=c.fromStops.find(x=>x.point),b=c.toStops.find(x=>x.point&&x.id!==a.id);
  const task={label:'Aller',from:a.point,to:b.point,earliestDeparture:date+'T00:01:00+01:00',walkMaxMeters:3000};
  const seen=[];
  const provider=H.makeProviders({CPGTFSLoader:L,CPGTFSIndex:G,CPGTFSFlexCourses:F},{fetcher,onFlexCandidates:result=>seen.push(...result.candidates)})['local_flex_'+id];
  assert.ok(provider.enabled(task));
  assert.deepEqual(await provider.run(task),[]);
  assert.ok(seen.some(x=>x.tripId===c.tripId));
  assert.ok(seen.every(x=>!x.serviceConfirmed&&!x.flexBooking.reservationConfirmed&&x.priceStatus==='unknown'));
  assert.equal(provider.enabled({...task,to:{lat:45,lon:6}}),false);
  seen.length=0;
  await provider.run({...task,earliestDeparture:date+'T23:59:59+01:00'});
  assert.ok(seen.every(x=>x.pickupWindow.endSeconds>86399));
 });
}
