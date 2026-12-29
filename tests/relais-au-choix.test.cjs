const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const H=require('../transport-mission-hub.js');
const leg=(x)=>({kind:'transit',mode:'Bus',distanceMeters:null,...x});
const aPied={legs:[leg({kind:'walk',mode:'Marche',distanceMeters:800}),leg({})]};
const relais={legs:[leg({kind:'scooter',mode:'Relais',aChoisir:true,distanceMeters:6000}),leg({})]};
const vue=others=>({task:{},picks:[],others,total:others.length});
test('le trajet au choix apparaît seulement si aucun trajet ne se fait à pied',()=>{
  assert.equal(H.enforceWalkingLimit(vue([relais]),3.5).others.length,1);
  assert.deepEqual(H.enforceWalkingLimit(vue([relais,aPied]),3.5).others,[aPied]);
});
test('le moteur ne cherche une portion plus longue que sans résultat et sans trottinette',()=>{
  const s=fs.readFileSync('transport-mission-hub.js','utf8');
  assert.match(s,/!res\.trajets\.length&&!\(task\.trottinetteMaxMeters>0\)/);
  assert.match(s,/choixRelais\(doc,l\)/);
  assert.doesNotMatch(s.slice(s.indexOf('function choixRelais'),s.indexOf('function clock(v)')),/€/);
});
test('l’alerte retour domicile a sa couleur',()=>{
  assert.match(fs.readFileSync('app.js','utf8'),/' retourDom'/);
  assert.match(fs.readFileSync('style.css','utf8'),/\.carte\.alerte\.retourDom/);
});
