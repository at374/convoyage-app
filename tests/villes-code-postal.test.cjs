const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const G=require('../geo.js');
const fetchFn=async u=>{const b=fs.readFileSync(path.join(__dirname,'..',u.split('?')[0]));return{ok:true,json:async()=>JSON.parse(b)};};
const mission=(ville,p,dep)=>({platform:'DriiveMe',from_city:ville,from_department:dep||'',origin:{city:ville,...p}});
async function charger(pays){await G.chargerCommunesFrance(fetchFn);await G.chargerAliasesCommunes(fetchFn);if(pays){await G.chargerCommunesEurope(pays,fetchFn);await G.chargerCodesPostauxEurope(pays,fetchFn);}}
for(const [pays,ville,cp,lat,lng] of [['DE','Kehl','77694',48.57,7.82],['DE','Langenfeld','40764',51.11,6.95],['IT','Bevera','18039',43.82,7.58]])
test(`${ville} ${cp} : le code postal départage les homonymes`,async()=>{
  await charger(pays);
  const c=G.coordonnees(mission(ville,{postal_code:cp,country_code:pays}),'origin');
  assert.ok(c&&Math.abs(c.lat-lat)<0.05&&Math.abs(c.lng-lng)<0.05,JSON.stringify(c));
});
for(const [pays,ville,cp] of [['LU','Luxembourg','1110'],['IT','Venezia','30010']])
test(`${ville} ${cp} : adresse d’aéroport reconnue`,async()=>{await charger(pays);assert.equal(G.verifierCodePostalEurope(ville,pays,cp),true);assert.ok(G.coordonnees(mission(ville,{postal_code:cp,country_code:pays}),'origin'));});
for(const [ville,cp,dep,lat] of [['St Martin','51520','51',48.99],['Saint-Aignan-de-Grand-Lieu','44860','44',47.13]])
test(`${ville} ${cp} : commune française désignée par le code postal`,async()=>{
  await charger();const m=mission(ville,{postal_code:cp},dep);
  assert.equal(G.communeMissionAmbigue(m,'origin'),false);
  const c=G.coordonnees(m,'origin');assert.equal(c.precision,'ville');assert.ok(Math.abs(c.lat-lat)<0.05);
});
