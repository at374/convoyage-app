'use strict';
// 28/12/2026 (Laurent : « ça devrait être vérifié ») : « 60549 Frankfurt » est à Francfort-sur-le-Main.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path');
const G=require('../geo.js');
const ff=async u=>{const p=path.join(__dirname,'..',u.split('?')[0]);return fs.existsSync(p)?{ok:true,json:async()=>JSON.parse(fs.readFileSync(p,'utf8'))}:{ok:false};};

test('Frankfurt 60549 : Allemagne confirmée, sans incohérence géographique', async()=>{
  await G.chargerCommunesFrance(ff);
  const m={platform:'DriiveMe',from_city:'Frankfurt',from_department:'60',origin:{city:'Frankfurt',postal_code:'60549'},origin_address:'Avis Station Frankfurt Airport Terminal 1, 60549 Frankfurt'};
  await G.chargerPaysEuropeMission(m,'origin',ff);
  assert.equal(G.paysMission(m,'origin'),'DE');
  assert.equal(G.paysMissionIncertain(m,'origin'),false);
  await G.chargerCodesPostauxEurope('DE',ff);
  assert.equal(G.verifierCodePostalEurope('Frankfurt','DE','60549'),true);
  assert.equal(G.verifierCodePostalEurope('Berlin','DE','60549'),false);
});
