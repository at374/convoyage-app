const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const G=require('../geo.js');
const lire=async u=>{const t=fs.readFileSync(path.join(__dirname,'..',String(u).split('?')[0]),'utf8');return{ok:true,json:async()=>JSON.parse(t)};};
const m=(ville,cp)=>({platform:'Hiflow',from_city:ville,origin_address:'1 rue Exemple, '+cp+' '+ville,origin:{postal_code:cp}});
test('le code postal retrouve la commune mal écrite, allongée ou un quartier',async()=>{
  await G.chargerCommunesFrance(lire);
  for(const [ville,cp,dep] of [['Le Castellet','14540','14'],['Colombier','69124','69'],['Castelnau-Destrétefonds','31620','31'],
    ['Cergy Pontoise','95800','95'],['Colombier Saugnieu Saint Exupery','69125','69'],['La Plaine-Saint-Denis','93210','93'],['La Varenne-Saint-Hilaire','94210','94']]){
    const mission=m(ville,cp);
    assert.equal(G.communeMissionAmbigue(mission,'origin'),false,ville);
    assert.equal(G.departementMission(mission,'origin'),dep,ville);
    assert.equal(G.coordonnees(mission,'origin').precision,'ville',ville);
  }
  assert.equal(G.departementMission(m('Le Castellet','83330'),'origin'),'83');
});
test('à l’étranger le code postal départage les homonymes',async()=>{
  await G.chargerCommunesEurope('IT',lire);await G.chargerCodesPostauxEurope('IT',lire);
  const mission={platform:'DriiveMe',from_city:'Caselle',origin:{country_code:'IT',postal_code:'37066'}};
  assert.equal(G.verifierCodePostalEurope('Caselle','IT','37066'),true);
  const p=G.coordonnees(mission,'origin');
  assert.ok(p.lng>10&&p.lng<11.5,JSON.stringify(p));
});
test('une ville inconnue dont le code coïncide avec un code français reste non située',()=>{
  assert.equal(G.departementMission(m('Heidelberg','69125'),'origin'),null);
});
