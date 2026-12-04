'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const src=fs.readFileSync(require('node:path').join(__dirname,'../routes-ui.js'),'utf8');
function extract(n) {
  const start=src.indexOf('  const '+n+' =');
  assert.ok(start>=0,n);
  return src.slice(start,src.indexOf('\n  const ',start+1));
}
const compare=new Function(extract('dist')+'\n'+extract('toucheBretelle')+'\n'+extract('tracesPeageCompatibles')+'\nreturn tracesPeageCompatibles;')();
const A=[45.65,5.09], B=[45.65,5.10], C=[45.65,5.11];
test('identical geometry and extra intermediate vertices',()=>{
 assert.equal(compare([A,B,C],[A,B,C]),true);
 assert.equal(compare([A,C],[A,B,C]),true);
 assert.equal(compare([C,B,A],[C,A]),true);
});
test('same endpoints but diverging ramp in either direction',()=>{
 const ramp=[45.6505,5.10];
 assert.equal(compare([A,B,C],[A,ramp,C]),false);
 assert.equal(compare([C,B,A],[C,ramp,A]),false);
});
test('invalid, missing or reversed shape is not reused',()=>{
 assert.equal(compare([A,C],[C,A]),false);
 assert.equal(compare([A,C],[]),false);
 assert.equal(compare([A,C],[A,[NaN,5.10],C]),false);
});
test('toll route check is wired in and short tolls are not discarded',()=>{
 assert.match(src,/tracesPeageCompatibles\(A\.map/);
 const block=src.slice(src.indexOf('const estimerPeage ='),src.indexOf('const dens ='));
 assert.doesNotMatch(block,/if\s*\(km\s*<\s*1\)/);
 assert.match(block,/if\s*\(!tms\.length\)/);
});
