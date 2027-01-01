const test=require('node:test'),a=require('node:assert/strict');
const H=require('../transport-mission-hub.js');
const train={kind:'transit',mode:'Train',provider:'SNCF',line:'TGV',from:'Annecy',to:'Lyon Part Dieu',departure:'2027-01-02T05:52:00Z',arrival:'2027-01-02T07:53:00Z'};
test('complete exact public quote without losing bus fare',async()=>{
 global.CP_MAPPY_QUOTE=async l=>{a.equal(l.from,'Annecy');return {cents:3490};};
 try{
 const j={legs:[train,{kind:'transit',mode:'Bus'}],price:{status:'partial',amounts:{EUR:2},legFares:[null,{amount:2,currency:'EUR'}]}};
 const p=await H.completeMappyPrice(j);a.equal(p.amounts.EUR,36.9);a.equal(p.legFares[1].amount,2);
 global.CP_MAPPY_QUOTE=async()=>null;a.equal(await H.completeMappyPrice(j),null);
 a.equal(await H.completeMappyPrice({...j,legs:[train,train],price:{status:'partial',amounts:{EUR:0}}}),null);
 }finally{delete global.CP_MAPPY_QUOTE;}
});
