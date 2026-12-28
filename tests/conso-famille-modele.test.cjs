'use strict';
// 28/12/2026 (Laurent : « toujours consommation du modèle non calculé ») : Toyota Corolla Hatchback XII hybride.
// Noms de la base simulés : plusieurs carrosseries, aucune égale au nom donné par la plateforme.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const src=fs.readFileSync(require('node:path').join(__dirname,'../routes-ui.js'),'utf8');

test('plusieurs carrosseries pour un modèle : consommation calculée, sans le Cross ni le break', async () => {
  const store={}, demandes=[];
  global.CPAccount={storage:{getItem:k=>(k in store?store[k]:null),setItem:(k,v)=>{store[k]=String(v);},removeItem:k=>{delete store[k];}}};
  global.document={querySelectorAll:()=>[],getElementById:()=>null};
  global.window=global;
  const noms=['COROLLA BERLINE','COROLLA 5 PORTES','COROLLA TOURING SPORTS','COROLLA CROSS','YARIS'];
  global.fetch=async url=>{
    const u=decodeURIComponent(url); demandes.push(u);
    if(/select=Modèle&/.test(u)) return {ok:true,json:async()=>({results:noms.map(n=>({'Modèle':n}))})};
    const m=/Modèle:"([^"]+)"/.exec(u)[1];
    return {ok:true,json:async()=>({results:noms.includes(m)?[{Energie:'ESS+ELEC HNR',Conso_vitesse_mixte_Min:4.5,Conso_vitesse_mixte_Max:4.7,Puissance_maximale:72}]:[]})};
  };
  const corps='const euro = v => "€" + Number(v).toFixed(2);\n'+src.slice(src.indexOf('  const CONSO_DEF ='),src.indexOf('\n  const tagsSans ='))+'\nreturn {txtConso,ademeCharger,ademeLire,ademeCle};';
  const M=new Function(corps)();
  const V={en:'hybride',marque:'TOYOTA',mod:'COROLLA',mod2:'COROLLA HATCHBACK',nom:'COROLLA HATCHBACK XII E210 FACELIFT 2022',nrj:'HNR',ch:0,ev:false};
  window.__cpMix={veh:V};
  await M.ademeCharger(V);
  assert.equal(M.ademeLire()[M.ademeCle(V)].l,4.6);
  assert.equal(M.ademeLire()[M.ademeCle(V)].proche,'COROLLA BERLINE / COROLLA 5 PORTES');
  assert.match(M.txtConso(78,114),/⛽ ≈ [\d,]+ L/);
  assert.ok(!demandes.some(u=>/"COROLLA CROSS"|"COROLLA TOURING SPORTS"/.test(u)));
});
