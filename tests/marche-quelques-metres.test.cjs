'use strict';
// 28/12/2026 (Laurent : « marche non calculée ») : arrêt à moins de 30 m de l’adresse.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const H=require('../transport-mission-hub.js');
const depart={lat:45.9000,lon:6.1000}, stop={lat:45.57340,lon:5.95060}, adresse={lat:45.57355,lon:5.95060};
const bus={kind:'transit',mode:'Bus',line:'B',from:'A',to:'Quinquin',fromPoint:depart,toPoint:stop,departure:'2027-01-04T07:00:00Z',arrival:'2027-01-04T07:30:00Z'};
const task={label:'Aller',from:depart,to:adresse,fromPrecision:'adresse',toPrecision:'adresse',toName:'151 avenue de Chambéry',latestArrival:'2027-01-04T09:00:00Z'};

test('arrêt devant l’adresse : service piéton muet, marche courte ajoutée', async()=>{
  let appels=0;
  const x=H.assess(await H.completeWalks({source:'x',legs:[{...bus}]},task,{route:async()=>{appels++;return null;}}),task);
  assert.equal(x.legs.at(-1).kind,'walk');
  assert.ok(x.legs.at(-1).distanceMeters<=30);
  assert.ok(!/marche|positions GPS/.test(x.statusDetail||''),x.statusDetail);
});
