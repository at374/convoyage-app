const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createRouter,validateIGN}=require('../transport-walking.js');
const from={lat:46.19,lon:6.23},to={lat:46.191,lon:6.23};
const data={profile:'pedestrian',distanceUnit:'meter',timeUnit:'second',distance:111,duration:90,geometry:{type:'LineString',coordinates:[[6.23,46.19],[6.23,46.191]]}};
test('IGN fallback after HTTP 429',async()=>{
 const calls=[];
 const router=createRouter({intervalMs:0,fetcher:async url=>{
 calls.push(url);
 return url.includes('valhalla')?new Response('',{status:429,headers:{'retry-after':'60'}}):new Response(JSON.stringify(data));
 }});
 try{const result=await router.route(from,to);assert.equal(result.status,'calculated');assert.equal(result.provider,'IGN / BD TOPO');assert.equal(result.distanceMeters,111);assert.equal(calls.length,2);}finally{router.dispose();}
});
test('reject invalid IGN geometry and units',()=>{
 assert.throws(()=>validateIGN({...data,distanceUnit:'kilometer'},from,to));
 assert.throws(()=>validateIGN({...data,geometry:{type:'LineString',coordinates:[[0,0],[1,1]]}},from,to));
});
test('a route beyond 3 km is requested from both real-route providers before feasibility is decided',async()=>{
 const calls=[],router=createRouter({endpoint:'https://valhalla-long-walk.example/route',intervalMs:0,fetcher:async url=>{
  calls.push(url);throw Error('provider unavailable in this negative-path regression');
 }});
 try{
  assert.equal((await router.route(from,{lat:46.23,lon:6.23})).status,'unavailable');
  assert.equal(calls.length,2,'Valhalla and IGN should each be queried for the actual path');
  assert.equal(router.stats().requests,1);
  assert.equal(router.stats().ign.requests,1);
 }finally{router.dispose();}
});

test('IGN retries a Valhalla route with an unmatched destination',async()=>{
 function encode(points){let prev=[0,0],out='';for(const p of points){for(let i=0;i<2;i++){const n=Math.round(p[i]*1e6),d=n-prev[i];prev[i]=n;let v=d<0?-2*d-1:2*d;while(v>=32){out+=String.fromCharCode((v%32|32)+63);v=Math.floor(v/32);}out+=String.fromCharCode(v+63);}}return out;}
 const valhalla={trip:{status:0,units:'kilometers',summary:{time:90,length:0.111,has_ferry:false},legs:[{summary:{time:90,length:0.111,has_ferry:false},shape:encode([[46.19,6.23],[46.1908,6.23]]),maneuvers:[{travel_mode:'pedestrian',travel_type:'foot'}]}]}};
 const calls=[];const router=createRouter({endpoint:'https://valhalla-unmatched.example/route',intervalMs:0,fetcher:async url=>{calls.push(url);return new Response(JSON.stringify(url.includes('valhalla-unmatched')?valhalla:data));}});
 try{const result=await router.route(from,to);assert.equal(result.provider,'IGN / BD TOPO');assert.equal(result.endpointsMatched,true);assert.equal(calls.length,2);}finally{router.dispose();}
});
