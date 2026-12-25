const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const geo = require('../geo.js');
const fetcher = async url => ({ok:true,json:async()=>JSON.parse(await fs.readFile(path.join(__dirname,'..',url.split('?')[0]),'utf8'))});
(async()=>{
  await geo.chargerCommunesFrance(fetcher);
  for (const [city,dep,cp,country] of [['Milano','2A','20121','IT'],['Korntal-Münchingen','70','70825','DE']]) {
    const m={from_city:city,from_department:dep,origin:{postal_code:cp}};
    await geo.chargerPaysEuropeMission(m,'origin',fetcher);
    assert.equal(geo.paysMission(m,'origin'),country,city+' real postal reference');
    assert.equal(geo.departementMission(m,'origin'),null);
    await geo.chargerCommunesEurope(country,fetcher);
    await geo.chargerCodesPostauxEurope(country,fetcher);
    assert.equal(geo.verifierCodePostalEurope(city,country,cp),true,city+' real postal validation');
    const choices=geo.suggestions(city,{types:['ville'],max:20});
    assert.ok(choices.some(v=>v.pays===country),city+' European autocomplete');
    assert.ok(geo.correspond(m,{type:'ville',nom:city,pays:country},'depart',0));
    assert.equal(geo.correspond(m,{type:'departement',code:dep},'depart',0),false);
  }
  for (const city of ['Stuttgart','Stuttgart (70)']) {
    const m={from_city:city,from_department:'70'};
    // Le second libellé normalisé peut déjà bénéficier du pays chargé au premier passage.
    assert.ok(geo.paysMissionIncertain(m,'origin') || geo.paysMission(m,'origin')==='DE');
    await geo.chargerPaysEuropeMission(m,'origin',fetcher);
    assert.equal(geo.paysMission(m,'origin'),'DE');
    assert.equal(geo.departementMission(m,'origin'),null);
    assert.equal(geo.correspond(m,{type:'departement',code:'70'},'depart',0),false);
  }
  for (const city of ['Korntal-Münchingen','Korntal-Münchingen (70)']) {
    for (const cote of ['origin','destination']) {
      const pre=cote==='origin'?'from':'to';
      const m={[pre+'_city']:city,[pre+'_department']:'70'};
      await geo.chargerPaysEuropeMission(m,cote,fetcher);
      assert.equal(geo.paysMission(m,cote),'DE',city+' '+cote);
      assert.equal(geo.departementMission(m,cote),null);
    }
  }
  for (const city of ['Stuttgart','Korntal-Münchingen']) {
    const m={from_city:city,from_department:'70',origin:{postal_code:'70'}};
    await geo.chargerPaysEuropeMission(m,'origin',fetcher);
    assert.equal(geo.paysMission(m,'origin'),'DE',city+' truncated postcode');
    assert.equal(geo.departementMission(m,'origin'),null);
    assert.equal(geo.verifierCodePostalEurope(city,'DE','70'),null);
    assert.ok(geo.coordonnees(m,'origin'),city+' coordinates');
  }
  console.log('Real European postal references and mission filters verified');
})().catch(e=>{console.error(e);process.exitCode=1;});
