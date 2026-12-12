'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
globalThis.CP_PROXIMITI_460_461=require('../data/proximiti-460-461-official.js');
const H=require('../transport-mission-hub.js');
const providers=H.makeProviders(globalThis,{});
function task(date,latest='12:00'){
 return {from:{lat:46.077887,lon:6.41667},to:{lat:45.90651,lon:6.41931},
  earliestDeparture:Date.parse(date+'T07:00:00+01:00'),latestArrival:Date.parse(date+'T'+latest+':00+01:00'),walkMaxMeters:3000,marginMinutes:0};
}
test('Proxim iTi 461: horaires officiels actifs le 14 décembre et calendrier saisonnier',async()=>{
 const t=task('2026-12-14');
 assert.equal(globalThis.CP_PROXIMITI_460_461.calendar['2026-12-14'],'green');
 assert.equal(Object.keys(globalThis.CP_PROXIMITI_460_461.calendar).length,193);
 const journeys=await providers.proximiti461.run(t);
 const morning=journeys.filter(j=>['07:35','08:10'].includes(j.legs[0].agilePublishedDeparture));
 assert.deepEqual(morning.map(j=>j.legs[0].agilePublishedDeparture),['07:35','08:10']);
 assert.deepEqual(morning.map(j=>new Date(j.legs[0].arrival).toISOString()),['2026-12-14T08:00:00.000Z','2026-12-14T08:35:00.000Z']);
 assert.ok(morning.every(j=>j.legs[0].to==='La Clusaz Gare routière'));
});
test('Proxim iTi 460: départs d’automne/hiver chargés avec le calendrier orange',async()=>{
 const t={...task('2026-12-19','13:00'),from:{lat:46.064648,lon:6.364054},earliestDeparture:Date.parse('2026-12-19T11:00:00+01:00')};
 assert.equal(globalThis.CP_PROXIMITI_460_461.calendar['2026-12-19'],'orange');
 const journeys=await providers.proximiti460.run(t);
 assert.ok(journeys.some(j=>j.legs[0].from==='St-Pierre-en-F. Collège Karine Ruby'&&j.legs[0].agilePublishedDeparture==='11:28'));
});

test('Proxim iTi: heure d’été appliquée et marche cumulée bornée à 3 km',async()=>{
 const t={...task('2027-07-10','12:00'),earliestDeparture:Date.parse('2027-07-10T07:00:00+02:00'),latestArrival:Date.parse('2027-07-10T12:00:00+02:00')};
 assert.equal(globalThis.CP_PROXIMITI_460_461.calendar['2027-07-10'],'orange');
 const journeys=await providers.proximiti461.run(t);
 const first=journeys.find(j=>j.legs[0].agilePublishedDeparture==='07:35');
 assert.ok(first);
 assert.equal(new Date(first.legs[0].arrival).toISOString(),'2027-07-10T07:00:00.000Z');
 const over={...t,from:{lat:46.0923,lon:6.41667},to:{lat:45.90651,lon:6.4400}};
 assert.equal(providers.proximiti461.enabled(over),false);
});
