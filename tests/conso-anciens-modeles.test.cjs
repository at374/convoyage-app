'use strict';
// 28/12/2026 (Laurent : « récupérer tous les modèles sur internet ») : repli sur les fiches ADEME 2012-2015.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../routes-ui.js'),'utf8');
const anciens=require('../data/conso-anciens.json');

function module_() {
  const bloc=src.slice(src.indexOf('  const CONSO_DEF ='),src.indexOf('\n  const tagsSans ='));
  return new Function('const euro = v => String(v);\n'+bloc+'\nreturn {txtConso, ademeCharger};')();
}
async function calculer(V, ademe) {
  const store={};
  global.CPAccount={storage:{getItem:k=>k in store?store[k]:null,setItem:(k,v)=>{store[k]=String(v);}}};
  global.document={querySelectorAll:()=>[],getElementById:()=>null};
  global.window=global;
  global.fetch=async u=>({ok:true,json:async()=>String(u).includes('conso-anciens')?anciens:{results:ademe}});
  window.__cpMix={veh:V};
  const M=module_();
  await M.ademeCharger(V);
  return M.txtConso(100,0);
}
const V=(marque,mod,nrj='')=>({marque,mod,mod2:'',nom:mod,nrj,en:'',ch:0,ev:false});

test('5008 absente de la base actuelle : la fiche 2015 du même modèle est utilisée et annoncée', async () => {
  const t=await calculer(V('PEUGEOT','5008'),[]);
  assert.match(t,/⛽ ≈ \d/);
  assert.match(t,/fiche ADEME 201[45]/);
});
test('énergie inconnue : un hybride rechargeable seul ne donne pas la consommation', async () => {
  const t=await calculer(V('PEUGEOT','5008'),[{Energie:'ELEC+ESSENC HR',Conso_vitesse_mixte_Min:1.4,Conso_vitesse_mixte_Max:1.6}]);
  assert.match(t,/fiche ADEME/);
});
test('modèle absent de toutes les bases : rien n’est inventé', async () => {
  assert.match(await calculer(V('TOYOTA','COROLLA'),[]),/inconnue/);
});
