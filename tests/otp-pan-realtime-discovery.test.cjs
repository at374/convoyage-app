const test=require('node:test');
const assert=require('node:assert/strict');
const {discover}=require('../scripts/otp-pan-discover.cjs');
test('national realtime discovery supports all three formats without changing GTFS defaults',()=>{
 const datasets=[{title:'Réseau test',resources:['GTFS','gtfs-rt','SIRI','SIRI Lite','PDF'].map(format=>({format,url:'https://example.org/feed'}))}];
 assert.equal(discover(datasets,[],['GTFS-RT','SIRI','SIRI Lite']).length,3);
 assert.equal(discover(datasets,['test']).length,1);
 assert.equal(discover(datasets,['absent'],['SIRI']).length,0);
});
