const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const M=require('../transport-moteur.js');
const app=fs.readFileSync('app.js','utf8');
const extrait=app.slice(app.indexOf('const trotCochee ='),app.indexOf('const accesPossible ='));
const limites=(trottinette)=>new Function('etat','lireLocal',extrait+' return {limitesAcces,trotSession};')({reglages:{trottinette}},(k,d)=>d);
test('case non cochée : marche 3,5 km au plus, aucune trottinette',()=>{
  const x=limites(false);
  assert.deepEqual(x.limitesAcces(),{pied:3.5,trot:3.5});
  assert.equal(x.trotSession(),null);
  assert.equal(M.acces(4000,{marcheMax:3500,trottinetteMax:0}),null);
  assert.equal(M.acces(2000,{marcheMax:3500,trottinetteMax:0}).mode,'walk');
});
test('case cochée : trottinette au-delà de la marche',()=>{
  const x=limites(true);
  assert.deepEqual(x.limitesAcces(),{pied:3.5,trot:10});
  assert.equal(x.trotSession().enabled,true);
});
test('le réglage arrive jusqu’au moteur multimodal',()=>{
  assert.match(fs.readFileSync('transport-mission-hub.js','utf8'),/trottinetteMax:task\.trottinetteMaxMeters\|\|relais/);
  assert.match(fs.readFileSync('transport-hub-local-worker.js','utf8'),/marcheMax,trottinetteMax\}\),manquants/);
});
