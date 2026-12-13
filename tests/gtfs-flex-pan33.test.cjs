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

for(const [id,zone,stop,outbound,inbound] of [
 ['81648',{lat:49.284364,lon:2.271667},{lat:49.2901946812,lon:2.2004270742},'l_46','l_47'],
 ['81651',{lat:49.212461,lon:2.183235},{lat:49.23465212792,lon:2.13068838287},'l_20','l_25']
]){
 test('Zones Flex dans les deux sens · '+id,async()=>{
  const bytes=fs.readFileSync(path.join(__dirname,'../data/gtfs/flex',id+'.zip'));
  const seen=[];
  const provider=H.makeProviders({CPGTFSLoader:L,CPGTFSIndex:G,CPGTFSFlexCourses:F},{
   fetcher:async()=>new Response(bytes),onFlexCandidates:r=>seen.push(...r.candidates)
  })['local_flex_'+id];
  for(const [from,to,key,expected] of [[zone,stop,'from',outbound],[stop,zone,'to',inbound]]){
   seen.length=0;
   const task={label:'Aller',from,to,earliestDeparture:'2026-12-14T00:01:00+01:00',walkMaxMeters:100};
   assert.ok(provider.enabled(task));
   assert.deepEqual(await provider.run(task),[]);
   const c=seen.find(c=>c[key+'Zone']?.id===expected);
   assert.ok(c,expected);
   assert.deepEqual(c[key+'Stops'],[]);
   assert.equal(c.serviceConfirmed,false);
   assert.equal(c.priceStatus,'unknown');
  }
 });
}
test('Flex · les trous et les limites sont exclus même avec 3 km de marche',async()=>{
 const date='2026-12-14',bytes=fs.readFileSync(path.join(__dirname,'../data/gtfs/flex/81648.zip'));
 const feed=await L.loadResource({format:'GTFS',url:'https://www.data.gouv.fr/test.zip'},{fetcher:async()=>new Response(bytes),indexServiceDates:[date],retainSourceTables:false});
 const square=(a,b)=>[[a,a],[b,a],[b,b],[a,b],[a,a]];
 const files={...feed.files,'locations.geojson':JSON.stringify({type:'FeatureCollection',features:[
  {type:'Feature',id:'l_46',geometry:{type:'Polygon',coordinates:[square(1,4),square(2,3)]}}
 ]})};
 const hit=lon=>F.nearby({...feed,files},date,{lat:2.5,lon},{lat:49.2901946812,lon:2.2004270742},3000).some(c=>c.fromZone);
 assert.ok(hit(1.5));
 for(const x of [0.999,1,2.5,3,4.001])assert.equal(hit(x),false);
});
