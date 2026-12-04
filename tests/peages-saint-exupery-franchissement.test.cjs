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
const {BRETELLES_PEAGE,barrieresTraversees,gareProche}=new Function(['dist','gareProche','BRETELLES_PEAGE','toucheBretelle','barrieresTraversees'].map(extract).join('\n')+'\nreturn {BRETELLES_PEAGE,barrieresTraversees,gareProche};')();
const id='aprr-area-ouvert-saint-exupery';
const b=BRETELLES_PEAGE.find(x=>x.id===id);
// OSM map API audit run 47410331936, 2026-12-04.
const routes=[
 ['A432 booth northbound',[[45.6723347,5.0513832],[45.6726614,5.0516071],[45.6729123,5.0517740],[45.6730905,5.0518759]],1],
 ['A432 booth southbound',[[45.6730932,5.0514302],[45.6727889,5.0512264],[45.6725838,5.0510922]],1],
 ['former erroneous location on A432',[[45.6881753,5.0592899],[45.6871723,5.0581670],[45.6858558,5.0566981]],0],
 ['nearby A43 carriageway',[[45.6714870,5.0439805],[45.6669891,5.0549460]],0],
 ['nearby A43 opposite carriageway',[[45.6668182,5.0559336],[45.6715177,5.0444253]],0],
];
for(const [name,shape,count] of routes) test(name+' — both directions',()=>{
 for(const sh of [shape,[...shape].reverse()]) assert.equal(barrieresTraversees({b:[b]},sh,0,sh.length-1).length,count);
});
test('toll coordinates agree with overlay and prices remain unchanged',()=>{
 const o=require('../peages-overlay.json');
 assert.deepEqual(o.barrieres.find(x=>x.id===id).points,b.points);
 for(const [c,a] of [[1,2.3],[2,3.6]]) assert.ok(o.tarifs.some(t=>t.b===id&&t.c===c&&t.a===a));
});
test('obsolete station alias cannot produce a hit',()=>{
 const P={g:[['SAINT EXUPERY',[[45.68709,5.05809]]]],bretelles:BRETELLES_PEAGE};
 assert.equal(gareProche(P,45.68709,5.05809,0.4),-1);
});
