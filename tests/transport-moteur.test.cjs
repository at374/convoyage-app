'use strict';
const test=require('node:test'),assert=require('node:assert');
const M=require('../transport-moteur.js');
const p=(key,name,lat,lon,arr,dep=arr,extra={})=>({key,name,lat,lon,arr,dep,...extra});
const h=(a,b=0)=>a*3600+b*60;
const depart={lat:45,lon:5},arrivee={lat:45.3,lon:5};
const reseau=(extra=[])=>M.preparer([
 {network:'Bus',trips:[{id:'b1',line:'1',stops:[p('a','A',45.001,5,h(8)),p('b','B',45.1,5,h(8,20))]}]},
 {network:'Métro',trips:[{id:'m1',line:'M',stops:[p('c','C',45.1005,5,h(8,30)),p('d','D',45.2,5,h(8,45))]}]},
 {network:'Car',trips:[{id:'c1',line:'X',stops:[p('e','E',45.2003,5,h(9)),p('f','F',45.299,5,h(9,40))]},...extra]}]);
test('enchaîne trois réseaux avec des marches de correspondance',()=>{
 const [x]=M.rechercher(reseau(),depart,arrivee,{depart:h(7)});
 assert.deepStrictEqual(x.etapes.filter(e=>e.kind==='transit').map(e=>e.line),['1','M','X']);
 assert.ok(x.arrivee>h(9,40)&&x.arrivee<h(9,45));
 assert.ok(x.depart<h(8)&&x.depart>h(7,45),'part au plus tard');
 for(let i=1;i<x.etapes.length;i++)assert.ok(x.etapes[i].dep>=x.etapes[i-1].arr,'étapes dans l’ordre');
});
test('correspondance impossible ignorée, montée interdite respectée',()=>{
 const tard=M.preparer([{network:'N',trips:[{id:'1',line:'1',stops:[p('a','A',45.001,5,h(8)),p('b','B',45.1,5,h(8,20))]},
  {id:'2',line:'2',stops:[p('b','B',45.1,5,h(8,21)),p('f','F',45.299,5,h(9))]}]}]);
 assert.strictEqual(M.rechercher(tard,depart,arrivee,{depart:h(7)}).length,0);
 const interdit=M.preparer([{network:'N',trips:[{id:'1',line:'1',stops:[p('a','A',45.001,5,h(8),h(8),{pickup:false}),p('f','F',45.299,5,h(9))]}]}]);
 assert.strictEqual(M.rechercher(interdit,depart,arrivee,{depart:h(7)}).length,0);
});
test('arrivée limite : rien après l’heure demandée',()=>{
 const r=reseau();
 assert.strictEqual(M.proposer(r,depart,arrivee,{depart:h(6),arriveeMax:h(9,30)}).length,0);
 assert.strictEqual(M.proposer(r,depart,arrivee,{depart:h(6),arriveeMax:h(10)}).length,1);
});
test('marche jusqu’à 3,5 km, trottinette jusqu’à 10 km, rien au-delà',()=>{
 assert.strictEqual(M.acces(2000).mode,'walk');assert.strictEqual(M.acces(5000).mode,'scooter');assert.strictEqual(M.acces(9000),null);
});
