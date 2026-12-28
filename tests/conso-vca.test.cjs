'use strict';
// 28/12/2026 : fichier VCA fourni par Laurent, utilisé quand l'ADEME actuelle n'a pas le modèle.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../routes-ui.js'),'utf8');
const vca=require('../data/conso-vca.json');
const anciens=require('../data/conso-anciens.json');

async function calculer(marque, mod) {
  const store={};
  global.CPAccount={storage:{getItem:k=>k in store?store[k]:null,setItem:(k,v)=>{store[k]=String(v);}}};
  global.document={querySelectorAll:()=>[],getElementById:()=>null};
  global.window=global;
  global.fetch=async u=>({ok:true,json:async()=>String(u).includes('conso-vca')?vca:String(u).includes('conso-anciens')?anciens:{results:[]}});
  const bloc=src.slice(src.indexOf('  const CONSO_DEF ='),src.indexOf('\n  const tagsSans ='));
  const M=new Function('const euro = v => String(v);\n'+bloc+'\nreturn {txtConso, ademeCharger};')();
  const V={marque,mod,mod2:'',nom:mod,nrj:'',en:'',ch:0,ev:false};
  window.__cpMix={veh:V};
  await M.ademeCharger(V);
  return M.txtConso(100,0);
}

test('Corolla (vendue en hybride) et Golf : consommation VCA annoncée', async () => {
  for (const [m,n] of [['TOYOTA','COROLLA HATCHBACK XII'],['VOLKSWAGEN','GOLF VIII']]) {
    const t=await calculer(m,n);
    assert.match(t,/⛽ ≈ \d/);
    assert.match(t,/VCA/);
  }
});
test('modèle absent du fichier VCA : la fiche ADEME 2015 reste utilisée', async () => {
  assert.match(await calculer('RENAULT','LAGUNA'),/fiche ADEME|inconnue/);
});

test('« Renault Dacia » citadine manuelle : ou berline : Sandero, annoncée comme supposée ; rien pour un 4x4', () => {
  const vehicule = category => new Function('missionActive', 'document', 'MARQUES_', src.slice(src.indexOf('  const CONSO_DEF ='), src.indexOf('\n  const sgn =')) + '\nreturn vehiculeConso();')(
    () => ({ vehicle: { model: 'Renault Dacia', gearbox: 'Manuelle', category } }), { getElementById: () => null, querySelectorAll: () => [] });
  assert.equal(vehicule('Citadine').mod, 'SANDERO');
  assert.equal(vehicule('Citadine').suppose, 'Sandero');
  assert.equal(vehicule('Berline').mod, 'SANDERO');
  assert.notEqual(vehicule('4x4').mod, 'SANDERO');
});

test('écritures des plateformes : B.M.W., MG répété, modèle rangé dans la marque, Renault 5', () => {
  const lire = v => new Function('missionActive', 'document', src.slice(src.indexOf('  const CONSO_DEF ='), src.indexOf('\n  const sgn =')) + '\nreturn vehiculeConso();')(
    () => ({ vehicle: v }), { getElementById: () => null, querySelectorAll: () => [] });
  assert.equal(lire({ model: 'B.M.W. SERIE 1', energy: 'Thermique' }).marque, 'BMW');
  assert.equal(lire({ model: 'MG MG ZS' }).nom, 'ZS');
  assert.equal(lire({ brand: 'PEUGEOT 5008', energy: 'Thermique' }).mod, '5008');
  assert.equal(lire({ model: 'Renault r5' }).ev, true);
  assert.equal(lire({ model: 'Renault Clio' }).ev, false);
});
