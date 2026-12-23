const {test}=require('node:test');
const assert=require('node:assert/strict');
const G=require('../server/driiveme-sync-deploy/geo-europe.cjs');
const AppGeo=require('../geo.js');
test('European postal references correct unique foreign matches and preserve ambiguous or French names',async()=>{
 const rows=Array.from({length:30000},(_,i)=>[String(i),'Commune fictive '+i,'01',0,0]);rows.push(['67482','Strasbourg','67',48,7]);
 const fixtures=[['Korntal-Münchingen','70825',['DE']],['Milano','20121',['IT']],['Bruxelles','1000',['BE']],['Genève','1201',['CH']],['Ville ambiguë','12345',['DE','IT']],['Strasbourg','67000',['DE']]];
 const shards={};for(const [city,cp,countries] of fixtures){const key=G.shard(cp);(shards[key]??={})[cp+'|'+G.commune(city)]=countries;}
 const missions=Object.fromEntries(fixtures.map(([city,cp],i)=>[i,{origin:{city,postal_code:cp},from_department:cp.slice(0,2)}]));
 const fetchFn=async url=>({ok:true,json:async()=>url.endsWith('communes-france.json')?rows:shards[url.split('/').pop().replace('.json','')]||{}});
 assert.equal(await G.enrichir(missions,fetchFn),4);
 for(const [i,p] of ['DE','IT','BE','CH'].entries()){assert.equal(missions[i].origin.country_code,p);assert.equal(missions[i].from_department,null);}
 assert.equal(missions[4].origin.country_code,undefined);
 assert.equal(missions[5].from_department,'67');
});

test('Munich Airport postal code 85356 matches its municipal address in the European geography check',async()=>{
 await AppGeo.chargerCodesPostauxEurope('DE',async()=>({ok:true,json:async()=>[['85356','Freising','BY','091','09178']]}));
 assert.equal(AppGeo.verifierCodePostalEurope('München','DE','85356'),true);
 assert.equal(AppGeo.verifierCodePostalEurope('Munich','DE','85356'),true);
 assert.equal(AppGeo.verifierCodePostalEurope('Muenchen','DE','85356'),true);
 assert.equal(AppGeo.verifierCodePostalEurope('München','DE','85354'),false);
});

test('23/12/2026 (Laurent : « il y a encore milano ») : aéroport Milan-Malpensa (ville « Milano », code postal 21010) reconnu italien malgré from_department=21 coïncidant avec un département français et un code postal réel rattaché à Ferno, pas Milano',async()=>{
 const mission={platform:'DriiveMe',from_department:'21',from_city:'Milano',origin:{city:'Milano',street:'Malpensa Aeroporto',postal_code:'21010'}};
 assert.equal(AppGeo.paysMission(mission,'origin'),'IT');
 assert.equal(AppGeo.paysMissionIncertain(mission,'origin'),false);
 await AppGeo.chargerCodesPostauxEurope('IT',async()=>({ok:true,json:async()=>[['21010','Ferno','LOM','VA','012133']]}));
 assert.equal(AppGeo.verifierCodePostalEurope('Milano','IT','21010'),true);
 assert.equal(AppGeo.verifierCodePostalEurope('Milan','IT','21010'),true);
 // Une véritable incohérence (ex. mauvais code postal pour Milano) reste détectée.
 assert.equal(AppGeo.verifierCodePostalEurope('Milano','IT','99999'),false);
});
