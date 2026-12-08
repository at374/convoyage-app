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
test('reject more than 3 km without network',async()=>{
 const router=createRouter({fetcher:async()=>{throw Error('unexpected network call');}});
 try{assert.equal((await router.route(from,{lat:46.23,lon:6.23})).status,'walk_limit_exceeded');assert.equal(router.stats().requests,0);}finally{router.dispose();}
});
