'use strict';
const test=require('node:test'),assert=require('node:assert'),fs=require('node:fs');
const s=fs.readFileSync(require.resolve('../transport-mission-hub.js'),'utf8');
const gardePosition=new Function(s.slice(s.indexOf('function gardePosition'),s.indexOf('function render(host,v,walkMaxKm){'))+'return gardePosition;')();
// Liste factice : son haut (dans le contenu) et sa hauteur ; l'écran commence à 0.
function liste(debut,hauteur,defilement){
 const boite={scrollTop:defilement,style:{},getBoundingClientRect:()=>({top:0})};
 const host={h:hauteur,style:{},ownerDocument:{},closest:()=>boite,querySelectorAll:()=>[],
  getBoundingClientRect(){return {top:debut-boite.scrollTop,bottom:debut-boite.scrollTop+this.h,height:this.h};}};
 return {host,boite};
}
test('une liste sous l’écran qui change ne déplace pas la page',()=>{
 const {host,boite}=liste(1000,800,100),fin=gardePosition(host,true);host.h=100;fin();
 assert.strictEqual(boite.scrollTop,100);
});
test('une liste au-dessus de l’écran qui grandit est compensée',()=>{
 const {host,boite}=liste(100,500,900),fin=gardePosition(host,true);host.h=800;fin();
 assert.strictEqual(boite.scrollTop,1200);
});
test('le défilement fait pendant la recherche est respecté au redessin suivant',()=>{
 const {host,boite}=liste(1000,800,100);gardePosition(host,true)();boite.scrollTop=400;
 const fin=gardePosition(host,true);host.h=900;fin();
 assert.strictEqual(boite.scrollTop,400);
});
