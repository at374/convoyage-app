const {test}=require('node:test');
const assert=require('node:assert/strict');
const G=require('../transport-fare-grids.js');
const prix=date=>G.fareFor({kind:'transit',mode:'Bus',provider:'Cars Région Ain',line:'A71',departure:date+'T09:00:00+01:00',from:'Centre',to:'Mairie'}).amount;
test('illico LIBERTÉ : 2,80 € en semaine, 2 € week-end et fériés sur les cars Région 2027',()=>{
 assert.equal(prix('2027-01-05'),4);
 globalThis.CP_CARTE_SNCF=()=>'illico_liberte';
 try{assert.equal(prix('2027-01-05'),2.8);assert.equal(prix('2027-01-09'),2);assert.equal(prix('2027-05-17'),2);assert.equal(prix('2027-03-29'),2);}
 finally{delete globalThis.CP_CARTE_SNCF;}
});
test('jours fériés mobiles 2027',()=>{for(const d of ['2027-03-29','2027-05-06','2027-05-17'])assert.ok(G.weekendOuFerie(d),d);assert.ok(!G.weekendOuFerie('2027-05-18'));});
