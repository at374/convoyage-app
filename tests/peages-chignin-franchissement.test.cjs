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
const id='aprr-area-ouvert-chignin-bretelle';
const b=BRETELLES_PEAGE.find(x=>x.id===id);
// Source: OSM map API audit GitHub Actions run 47409226352 (2026-12-04).
const routes=[
 ['bretelle Myans',[[45.5131701,6.0032304],[45.5133239,6.0028004],[45.5134172,6.0025862]],1],
 ['bretelle Porte-de-Savoie',[[45.5091910,6.0064005],[45.5092056,6.0063453],[45.5092201,6.0062910]],1],
 ['A43 voie nord',[[45.5128487,6.0030520],[45.5130574,6.0025523],[45.5131303,6.0023784]],0],
 ['A43 voie sud',[[45.5127672,6.0016251],[45.5125638,6.0020995],[45.5124464,6.0024029]],0],
 ['A43 voie additionnelle',[[45.5124435,6.0018979],[45.5124114,6.0019757],[45.5123748,6.0020643]],0],
 ['Les Marches voie 1',[[45.5090015,6.0061710],[45.5089850,6.0062316],[45.5089706,6.0062795]],0],
 ['Les Marches voie 2',[[45.5090553,6.0063260],[45.5090694,6.0062773],[45.5090846,6.0062166]],0],
];
for(const [name,shape,count] of routes) test(name+' — both directions',()=>{
 for(const sh of [shape,[...shape].reverse()]) {
  assert.equal(barrieresTraversees({b:[b]},sh,0,sh.length-1).length,count);
 }
});
test('fixed-toll alias cannot mask the main station',()=>{
 const p=[45.513,6.003];
 const P={g:[['CHIGNIN BRETELLE',[p]],['CHIGNIN BARRIERE',[p]]],bretelles:BRETELLES_PEAGE};
 assert.equal(gareProche(P,...p,0.4),1);
});
test('official tariffs unchanged',()=>{
 const o=require('../peages-overlay.json');
 for(const [c,a] of [[1,1],[2,1.6]]) assert.ok(o.tarifs.some(t=>t.b===id&&t.c===c&&t.a===a));
});
