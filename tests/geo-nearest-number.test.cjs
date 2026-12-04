const {test}=require('node:test');
const assert=require('node:assert/strict');
const G=require('../geo.js');
const m={to_city:'Saint-Genis-Laval',to_department:'69',destination_address:'25 chemin de la Mouche, 69230 Saint-Genis-Laval'};
const feature=(num,city='Saint-Genis-Laval',street='Chemin de la Mouche',postcode='69230')=>({geometry:{coordinates:[4.8+Number(num)/10000,45.69]},properties:{type:'housenumber',housenumber:String(num),city,street,postcode,score:.9}});
test('nearest verified neighboring number, not an exact address',async()=>{
 const fetch=async u=>{const type=new URL(u).searchParams.get('type');return {ok:true,json:async()=>({features:type==='housenumber'?[feature(30),feature(23),feature(24,'Lyon'),feature(25,'Saint-Genis-Laval','Rue Exemple')]:[]})};};
 const r=await G.chercherPoint(m,'destination',fetch);
 assert.equal(r.trouve,true);assert.equal(r.point.precision,'rue');assert.equal(r.point.lng,4.8023);
 assert.equal(G.adresseDe(m,'destination').a,m.destination_address);
});
test('street fallback stays approximate when no number is found',async()=>{
 const fetch=async u=>({ok:true,json:async()=>({features:new URL(u).searchParams.get('type')==='street'?[{geometry:{coordinates:[4.81,45.69]},properties:{type:'street',name:'Chemin de la Mouche',street:'Chemin de la Mouche',city:'Saint-Genis-Laval',postcode:'69230',score:.9}}]:[]})});
 const r=await G.chercherPoint(m,'destination',fetch);
 assert.equal(r.trouve,true);assert.equal(r.point.precision,'rue');
});
