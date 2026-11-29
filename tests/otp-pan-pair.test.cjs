const {test}=require('node:test');
const assert=require('node:assert/strict');
const {pairResources}=require('../scripts/otp-pan-pair.cjs');
test('official IDs only, deduplication, no false live confirmation',()=>{
 const s=[{datasetId:1,url:'https://example.org/static'},{datasetId:2,url:'https://example.org/other'}];
 const r={datasetId:'1',format:'GTFS-RT',url:'https://example.org/live'};
 const result=pairResources(s,[r,r,{...r,datasetId:3},{...r,datasetId:null},{...r,url:null}]);
 assert.equal(result.pairs.length,1);
 assert.equal(result.pairs[0].scheduled.length,1);
 assert.equal(result.pairs[0].status,'unverified');
 assert.equal(result.unmatched.length,3);
});
