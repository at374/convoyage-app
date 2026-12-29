const {test}=require('node:test');
const assert=require('node:assert/strict');
const M=require('../transport-moteur.js');
// Bons-en-Chablais (29/12/2026) : un trajet à marche cumulée trop longue masquait le trajet conforme.
const arret=(key,lat,lon)=>({key,name:key,lat,lon});
test('la limite de marche vaut pour le cumul départ + arrivée, sans masquer le trajet conforme',()=>{
  const depart={lat:45,lon:6},arrivee={lat:45,lon:6.5};
  const loin=arret('loin',45.018,6),pres=arret('pres',45.001,6),fin=arret('fin',45.012,6.5);
  const course=(id,a,dep,b,arr)=>({id,line:id,stops:[{...a,dep,arr:dep},{...b,dep:arr,arr}]});
  const r=M.preparer([{network:'T',trips:[course('A',loin,30000,fin,32000),course('B',pres,30100,fin,32600)]}]);
  const t=M.rechercher(r,depart,arrivee,{depart:27000,fin:40000,marcheMax:3500,trottinetteMax:0});
  assert.equal(t.length,1);
  assert.equal(t[0].etapes.find(e=>e.kind==='transit').id,'B');
  assert.ok(t[0].etapes.filter(e=>e.kind==='walk').reduce((s,e)=>s+e.metres,0)<=3500);
});
