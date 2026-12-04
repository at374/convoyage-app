const {test}=require('node:test');
const assert=require('node:assert/strict');
const H=require('../transport-mission-hub.js');
const a={lat:45.7,lon:4.8},b={lat:45.71,lon:4.81},wrong={lat:45.7101,lon:4.81};
const dep='2026-12-07T08:00:00+01:00',arr='2026-12-07T08:20:00+01:00';
const task={from:a,to:b,fromPrecision:'adresse',toPrecision:'adresse',latestArrival:'2026-12-07T09:00:00+01:00',marginMinutes:15,walkMaxMeters:3000};
test('nearby wrong address is not a validated endpoint',()=>{
 const j={legs:[{kind:'transit',fromPoint:a,toPoint:wrong,departure:dep,arrival:arr,provider:'Test',mode:'Bus'}],missing:[]};
 assert.equal(H.extraWalksComplete(j,task),false);
 const result=H.assess(j,task);
 assert.equal(result.feasible,false);
 assert.ok(result.reasons.some(r=>r.includes('point GPS exact')));
});
test('corrected final walking leg recalculates arrival and margin',async()=>{
 const j={legs:[{kind:'transit',fromPoint:a,toPoint:wrong,departure:dep,arrival:arr,provider:'Test',mode:'Bus'}],missing:[]};
 const calls=[];
 const completed=await H.completeWalks(j,task,{route:async(x,y)=>{calls.push([x,y]);return {status:'calculated',durationSeconds:120,distanceMeters:100};}});
 assert.deepEqual(calls,[[wrong,b]]);
 assert.deepEqual(completed.legs.at(-1).toPoint,b);
 const result=H.assess(completed,task);
 assert.equal(result.walkMeters,100);
 assert.equal(result.slackMinutes,38);
});
test('walking cache never rounds or merges nearby endpoints',async()=>{
 const calls=[];
 const cache=H.cachedRouter({route:async(x,y)=>{calls.push([x,y]);return {status:'calculated',durationSeconds:60,distanceMeters:50};}});
 const c={lat:45.71001,lon:4.81001};
 await cache.route(a,b);await cache.route(a,c);await cache.route(a,b);
 assert.deepEqual(calls,[[a,b],[a,c]]);
});
