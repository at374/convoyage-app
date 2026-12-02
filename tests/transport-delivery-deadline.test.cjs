'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {latestPickup} = require('../transport-delivery-deadline.js');
const winter = {day:'2026-12-03', roadSeconds:12600};
test('3h30 toll-free permits pickup at 11:30 Paris in winter',()=>assert.equal(latestPickup(winter),'2026-12-03T10:30:00.000Z'));
test('summer local time',()=>assert.equal(latestPickup({...winter,day:'2026-07-03'}),'2026-07-03T09:30:00.000Z'));
test('earlier platform delivery deadline',()=>assert.equal(latestPickup({...winter,deliveryEnd:'2026-12-03T14:00:00+01:00'}),'2026-12-03T09:30:00.000Z'));
test('pickup window remains binding',()=>assert.equal(latestPickup({...winter,pickupEnd:'2026-12-03T10:00:00+01:00'}),'2026-12-03T09:00:00.000Z'));
test('preparation and conservative minute rounding',()=>assert.equal(latestPickup({...winter,roadSeconds:12601,preparationMinutes:10}),'2026-12-03T10:19:00.000Z'));
test('fixed appointment preserved if feasible',()=>assert.equal(latestPickup({...winter,fixedPickup:'2026-12-03T09:00:00+01:00'}),'2026-12-03T08:00:00.000Z'));
test('fixed appointment incompatible with deadline',()=>assert.equal(latestPickup({...winter,fixedPickup:'2026-12-03T12:00:00+01:00'}),null));
test('no estimated road duration means no calculated deadline',()=>assert.equal(latestPickup({...winter,roadSeconds:null}),null));

const {tollFreeSeconds,requestTollFreeSeconds} = require('../transport-delivery-deadline.js');
const route = {trip:{summary:{time:12600,has_toll:false},legs:[{summary:{has_toll:false},maneuvers:[{}]}]}};
test('verified toll-free route duration',()=>assert.equal(tollFreeSeconds(route),12600));
test('reject toll road despite avoidance preference',()=>assert.equal(tollFreeSeconds({trip:{...route.trip,legs:[{summary:{has_toll:false},maneuvers:[{toll:true}]}]}}),null));
test('reject missing toll evidence',()=>assert.equal(tollFreeSeconds({trip:{summary:{time:12600},legs:[{maneuvers:[{}]}]}}),null));
test('route request uses toll avoidance and never falls back',async()=>{
 const point={lat:45.9,lng:6.1};
 let calls=0;
 const seconds=await requestTollFreeSeconds(point,point,async(url,opts)=>{
  calls++; assert.equal(JSON.parse(opts.body).costing_options.auto.use_tolls,0);
  return {ok:false};
 });
 assert.equal(calls,1);assert.equal(seconds,null);
});
