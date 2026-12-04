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
const prefix='aprr-area-ouvert-';
const ids=[prefix+'scionzier',prefix+'bonneville-ouest',prefix+'bonneville-est',prefix+'cluses-centre','atmb-cluses-aval','atmb-cluses-plein'];
const b=BRETELLES_PEAGE.filter(x=>ids.includes(x.id));
assert.equal(b.length,6);
// OSM map API audit run 47411345768, 2026-12-04.
const routes=[
 [0,[[46.0683627,6.5529531],[46.0682356,6.5536972],[46.0681440,6.5544087]]],
 [0,[[46.0683366,6.5542164],[46.0683990,6.5537404],[46.0684511,6.5533876]]],
 [1,[[46.0731042,6.3820757],[46.0730513,6.3821413],[46.0730074,6.3821968]]],
 [1,[[46.0734244,6.3830306],[46.0734563,6.3829504],[46.0734880,6.3828737]]],
 [2,[[46.0699357,6.4243716],[46.0701298,6.4246072],[46.0703587,6.4248968]]],
 [2,[[46.0704327,6.4247614],[46.0701874,6.4244577],[46.0700017,6.4242253]]],
 [5,[[46.0467306,6.5979678],[46.0469502,6.5966093],[46.0471290,6.5958719]]],
 [5,[[46.0468376,6.5957596],[46.0466785,6.5964898],[46.0466215,6.5968060]]],
 [4,[[46.0482201,6.5892204],[46.0481876,6.5892970],[46.0481558,6.5893707]]],
 [4,[[46.0489104,6.5896493],[46.0489314,6.5895640],[46.0489507,6.5894853]]],
];
routes.forEach(([i,shape],n)=>test(ids[i]+' lane '+n+' both directions',()=>{
 for(const sh of [shape,[...shape].reverse()]) assert.deepEqual(barrieresTraversees({b},sh,0,sh.length-1).map(v=>v.id),[ids[i]]);
}));
test('coordinates match overlay and tariffs are preserved',()=>{
 const o=require('../peages-overlay.json');
 const prices=[[2.3,4.3],[1.3,2.3],[1.7,3.1],[2.5,4.3],[2.3,4.3],[4.8,8.6]];
 ids.forEach((id,i)=>{
  assert.deepEqual(o.barrieres.find(x=>x.id===id).points,b.find(x=>x.id===id).points);
  prices[i].forEach((a,c)=>assert.ok(o.tarifs.some(t=>t.b===id&&t.c===c+1&&t.a===a)));
 });
});
test('fixed-toll aliases cannot be counted by station proximity',()=>{
 const P={g:['SCIONZIER','BONNEVILLE OUEST','BONNEVILLE EST','CLUSES CENTRE'].map((n,i)=>[n,b.find(x=>x.id===ids[i]).points]),bretelles:BRETELLES_PEAGE};
 for(const g of P.g) assert.equal(gareProche(P,...g[1][0],0.4),-1);
});

test('Cluses Centre ramp geometry is distinct from the mainline booths',()=>{
 const shapes=[
 [[46.0470660,6.5971210],[46.0471507,6.5967070],[46.0472422,6.5963050]],
 [[46.0466808,6.5955347],[46.0465240,6.5963818],[46.0464670,6.5966651]]
 ];
 for(const shape of shapes) for(const sh of [shape,[...shape].reverse()]) {
  assert.deepEqual(barrieresTraversees({b},sh,0,sh.length-1).map(v=>v.id),[ids[3]]);
 }
});

test('mixed route refuses a missing fixed toll even when closed-system price is complete',async()=>{
 const make=(R,O,bar)=>new Function('dens','decode','calculPeage','chargerOverlay','barrieresTraversees',extract('prixTroncon')+'\nreturn prixTroncon;')(x=>x,x=>x,async()=>R,async()=>O,()=>bar);
 const R={x:{c1:10,c2:20,reste:0,ouv:['scionzier']},n:1,h:[]};
 const sh=[[46,6],[46.1,6.1]];
 const O={m:{trajet:(_p,c)=>({complet:true,total:c===1?2.3:4.3})}};
 assert.equal((await make(R,O,[])(sh)).x,null);
 assert.equal((await make(R,null,[])(sh)).x,null);
 assert.equal((await make(R,O,[{id:'aprr-area-ouvert-bonneville-est'}])(sh)).x,null);
 assert.deepEqual((await make(R,O,[{id:'aprr-area-ouvert-scionzier'}])(sh)).x,{c1:12.3,c2:24.3});
});

test('national toll deduplication is independent of GPS sampling density',()=>{
 const barrier={id:'synthetic',points:[[46,6]],rampeKm:0.015};
 const count=sh=>barrieresTraversees({b:[barrier]},sh,0,sh.length-1).length;
 const dense=Array.from({length:201},(_,i)=>[46,6+(i-100)*0.000002]);
 assert.equal(count(dense),1);
 assert.equal(count([[46,5.999],[46,6.001]]),1);
 const loop=[[46,5.999],[46,6],[46,6.001],[46.001,6.001],[46.001,6],[46,6],[46,5.999]];
 assert.equal(count(loop),2);
 assert.equal(count([...loop].reverse()),2);
});
test('legacy toll radius also merges dense samples and retains distinct crossings',()=>{
 const barrier={id:'legacy',points:[[46,6]]};
 const count=sh=>barrieresTraversees({b:[barrier]},sh,0,sh.length-1).length;
 assert.equal(count(Array.from({length:401},(_,i)=>[46,6+(i-200)*0.00001])),1);
 assert.equal(count([[46,5.99],[46,6],[46,6.01],[46.01,6.01],[46.01,6],[46,6],[46,5.99]]),2);
});

test('Cluses tariff composition uses actual engine without adding a third full-route charge',()=>{
 const overlay=require('../peages-overlay.json');
 const engine=require('../peage-engine.js').creerMoteur({versions:overlay.tarifs.map(t=>({id:t.id,barrier_station_id:t.b||null,vehicle_class:t.c,amount_eur:t.a,status:t.s,effective_from:t.f,effective_to:t.t||null,tariff_context:t.k||null,source_url:t.u==null?null:overlay.u[t.u]}))});
 const cases=[[['aprr-area-ouvert-cluses-centre'],2.5,4.3],[['atmb-cluses-aval'],2.3,4.3],[['aprr-area-ouvert-cluses-centre','atmb-cluses-aval'],4.8,8.6],[['atmb-cluses-plein'],4.8,8.6]];
 for(const [ids,c1,c2] of cases) for(const order of [ids,[...ids].reverse()]) {
  const passages=order.map((id,k)=>({type:'barriere',station:id,group:id,passage:k}));
  for(const [c,expected] of [[1,c1],[2,c2]]) {
   const result=engine.trajet(passages,c,'2026-12-04');
   assert.equal(result.complet,true);
   assert.equal(result.total,expected);
  }
 }
});

test('closed-system twin matching excludes fixed toll aliases but retains ordinary twins',()=>{
 const source=extract('prixExact');
 const start=source.indexOf('const jum =');
 const end=source.indexOf('\n',start);
 assert.ok(start>=0&&end>start);
 const P={g:[['ORDINARY',[[46,6]]],['ORDINARY TWIN',[[46,6.0001]]],['SCIONZIER',[[46,6.0001]]],['FIXED ALIAS',[[46,6.0001]]]]};
 const dist=new Function(extract('dist')+'\nreturn dist;')();
 const jum=new Function('P','dist','OUV','bretelles','const jc = new Map();'+source.slice(start,end)+'\nreturn jum;')(P,dist,{SCIONZIER:[2.3,4.3]},[{id:'aprr-area-ouvert-fixed-alias'}]);
 assert.deepEqual(jum(0),[0,1]);
 assert.deepEqual(jum(1),[1,0]);
});

test('distinct toll groups on one GPS segment are not lost or repeated',()=>{
 const barriers=[{id:'first',points:[[46,6]],rampeKm:0.008},{id:'second',points:[[46,6.0008]],rampeKm:0.008}];
 const coarse=[[46,5.9998],[46,6.001]];
 const dense=Array.from({length:121},(_,i)=>[46,5.9998+i*0.00001]);
 for(const shape of [coarse,dense]) for(const sh of [shape,[...shape].reverse()]) {
  const hits=barrieresTraversees({b:barriers},sh,0,sh.length-1);
  assert.deepEqual(hits.map(x=>x.id).sort(),['first','second']);
 }
});

test('ambiguous simultaneous Cluses crossings refuse an exact mixed tariff',async()=>{
 const sh=[[46.0469502,6.5966093],[46.0471507,6.5967070]];
 const bar=barrieresTraversees({b},sh,0,sh.length-1);
 assert.equal(bar.ambiguous,true);
 const make=new Function('dens','decode','calculPeage','chargerOverlay','barrieresTraversees',extract('prixTroncon')+'\nreturn prixTroncon;');
 const price=make(x=>x,x=>x,async()=>({x:{c1:0,c2:0,reste:0},n:0,h:[]}),async()=>({b}),barrieresTraversees);
 assert.equal((await price(sh)).x,null);
});
