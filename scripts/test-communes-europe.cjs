const assert = require('node:assert/strict');
const geo = require('../geo.js');
(async () => {
  const france = require('../data/communes-france.json');
  await geo.chargerCommunesFrance(async()=>({ok:true,json:async()=>france}));
  const mission = (city,dep,cp) => ({from_city:city,from_department:dep,origin:{postal_code:cp}});
  for (const city of ['München','Munich','Muenchen','München (85)']) {
    const m=mission(city,'85','85356');
    m.platform='DriiveMe'; m.origin_address='Terminalstraße Mitte, 85356 München';
    assert.equal(geo.paysMission(m,'origin'),'DE',city);
    assert.equal(geo.paysMissionIncertain(m,'origin'),false);
    assert.equal(geo.departementMission(m,'origin'),null);
  }
  const italy = mission('Milano','2A','20121');
  const germany = mission('Korntal-Münchingen','70','70825');
  const ambiguous = mission('Ville homonyme fictive','01','11111');
  const data = {'20121|milano':['IT'],'70825|korntal munchingen':['DE'],'11111|ville homonyme fictive':['BE','DE']};
  const namesByCity = {
    milano:['IT'],
    'korntal munchingen':['DE'],
    'ville homonyme fictive':['BE','DE']
  };
  const fetcher = async url => {
    if(url.startsWith('data/pays-europe-noms/')) return {ok:true,json:async()=>namesByCity};
    assert.match(url,/^data\/pays-europe\/[a-f0-9]{2}\.json$/);
    return {ok:true,json:async()=>data};
  };
  for (const m of [italy,germany,ambiguous]) {
    assert.equal(geo.paysMissionIncertain(m,'origin'),true);
    assert.equal(geo.departementMission(m,'origin'),null);
    assert.equal(geo.coordonnees(m,'origin'),null);
  }
  for (const [m,pays] of [[italy,'IT'],[germany,'DE'],[ambiguous,null]]) {
    await geo.chargerPaysEuropeMission(m,'origin',fetcher);
    assert.equal(geo.paysMission(m,'origin'),pays,m.from_city);
    if(pays) assert.equal(geo.departementMission(m,'origin'),null);
  }
  assert.equal(geo.paysMissionIncertain(ambiguous,'origin'),true);
  assert.equal(geo.departementMission(ambiguous,'origin'),null);
  assert.equal(geo.paysMission({from_department:'DE',origin:{country:'Italie'}},'origin'),'IT');
  assert.equal(geo.paysMission({from_department:'DE',origin_address:'Milano, Italia'},'origin'),'IT');
  assert.equal(geo.paysMission({from_city:'Annecy',from_department:'74',origin:{country_code:'FR'}},'origin'),'FR');
  const ligature = mission('Localite Coeur fictive','01','9999');
  await geo.chargerPaysEuropeMission(ligature,'origin',async()=>({ok:true,json:async()=>({'9999|localite cœur fictive':['CH']})}));
  assert.equal(geo.paysMission(ligature,'origin'),'CH');
  const collision = mission('Localite Lacoeur fictive','01','8888');
  await geo.chargerPaysEuropeMission(collision,'origin',async()=>({ok:true,json:async()=>({'8888|localite lacœur fictive':['CH'],'8888|localite lacoeur fictive':['BE']})}));
  assert.equal(geo.paysMission(collision,'origin'),null);
  assert.equal(geo.paysMissionIncertain(collision,'origin'),true);
  // Le CP peut être inclus dans le nom brut Otoqi, avec un faux département français.
  const suisse = mission('Le Grand-Saconnex (1218)','12',null);
  await geo.chargerPaysEuropeMission(suisse,'origin',async()=>({ok:true,json:async()=>({'1218|le grand saconnex':['CH']})}));
  assert.equal(geo.paysMission(suisse,'origin'),'CH');
  assert.equal(geo.departementMission(suisse,'origin'),null);
  await geo.chargerCommunesEurope('CH',async()=>({ok:true,json:async()=>require('../data/communes-europe/CH.json')}));
  await geo.chargerCodesPostauxEurope('CH',async()=>({ok:true,json:async()=>require('../data/codes-postaux-europe/CH.json')}));
  assert.equal(geo.verifierCodePostalEurope('Le Grand-Saconnex (CH)','CH','1218'),true);
  assert.equal(geo.verifierCodePostalEurope('Le Grand-Saconnex','CH','1215'),true);
  assert.equal(geo.verifierCodePostalEurope('Grand-Saconnex','CH','1215'),true);
  assert.equal(geo.verifierCodePostalEurope('Le Grand-Saconnex (CH)','CH','1215'),true);
  const airport = {platform:'Otoqi',from_city:'Le Grand-Saconnex',origin:{postal_code:'1215',country_code:'CH'}};
  assert.equal(geo.coordonnees(airport,'origin').precision,'ville');
  assert.equal(geo.verifierCodePostalEurope('Le Grand-Saconnex','CH','9999'),false);
  assert.notEqual(geo.verifierCodePostalEurope('Le Grand-Saconnex','DE','1215'),true);
  assert.equal(geo.verifierCodePostalEurope('Le Grand-Saconnex (CH)','CH','9999'),false);
  assert.equal(geo.verifierGpsEurope('Le Grand-Saconnex (CH)','CH',46.23188,6.12091),true);
  assert.equal(geo.verifierGpsEurope('Le Grand-Saconnex (CH)','CH',48.8566,2.3522),false);
  assert.equal(geo.trouverVilleEurope(suisse.from_city,'CH').nom,'Le Grand-Saconnex');
  assert.equal(geo.coordonnees(suisse,'origin').precision,'ville');
  for (const city of ['Le Grand-Saconnex (CH)', 'Le Grand-Saconnex (ch)']) {
    const m = mission(city,'CH',null);
    assert.equal(geo.paysMission(m,'origin'),'CH');
    assert.equal(geo.paysMissionIncertain(m,'origin'),false);
    assert.equal(geo.trouverVilleEurope(city,'CH').nom,'Le Grand-Saconnex');
    assert.equal(geo.coordonnees(m,'origin').precision,'ville');
    assert.equal(geo.paysMission({from_city:city},'origin'),'CH');
  }
  // All supported European countries: use the actual national name index,
  // not a hardcoded exception for the city reported by the user.
  const realNames = async url => ({ok:true,json:async()=>require('../'+url)});
  for (const [city,pays] of [['Cuneo','IT'],['Stuttgart','DE'],['Le Grand-Saconnex','CH']]) {
    const m = mission(city+' (12)','12',null);
    m.platform='DriiveMe';
    await geo.chargerPaysEuropeMission(m,'origin',realNames);
    assert.equal(geo.paysMission(m,'origin'),pays,city);
    assert.equal(geo.departementMission(m,'origin'),null,city);
  }
  for (const pays of 'AL AD AT BE BA BG BY CH CY CZ DE DK EE ES FI GB GR HR HU IE IS IT LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS RU SE SI SK SM TR UA VA XK'.split(' ')) {
    const m = {from_city:'Localite test ('+pays+')',to_city:'Localite test ('+pays+')'};
    assert.equal(geo.paysMission(m,'origin'),pays);
    assert.equal(geo.paysMission(m,'destination'),pays);
    assert.equal(geo.departementMission(m,'origin'),null);
    assert.equal(geo.departementMission(m,'destination'),null);
  }
  await geo.chargerVillesFrontalieres(async()=>({ok:true,json:async()=>[
    ['Heers','BE',50.7538,5.3021],
    ['Bruxelles','BE',50.85,4.35],
    ['Localite frontaliere fictive','BE',50,4],
    ['Localite frontaliere fictive','DE',49,7]
  ]}));
  assert.equal(geo.paysMission({from_city:'Heers'},'origin'),'BE');
  assert.equal(geo.paysMission({from_city:'Bruxelles'},'origin'),'BE');
  assert.equal(geo.paysMission({from_city:'Localite frontaliere fictive'},'origin'),null);
  // Test actual production display helper, without starting the browser app.
  const app = require('node:fs').readFileSync(require('node:path').join(__dirname,'..','app.js'),'utf8');
  const start = app.indexOf('  const nomsPaysAffichage =');
  const end = app.indexOf('  const libelleCommuneMission =',start);
  assert.ok(start >= 0 && end > start);
  const display = require('node:vm').runInNewContext(app.slice(start,end)+'\n({libelleVilleEtrangere,nomPaysAffichage,nomsPaysAffichage})');
  for (const [raw,pays,expected] of [
    ['Cuneo (12)','IT','Cuneo (Italie)'],
    ['Milano (2A)','IT','Milano (Italie)'],
    ['Le Grand-Saconnex (CH)','CH','Le Grand-Saconnex (Suisse)'],
    ['Le Grand-Saconnex (Suisse)','CH','Le Grand-Saconnex (Suisse)'],
    ['Stuttgart (70)','DE','Stuttgart (Allemagne)'],
    ['München (85)','DE','München (Allemagne)'],
    ['Bruxelles','BE','Bruxelles (Belgique)']
  ]) assert.equal(display.libelleVilleEtrangere(raw,pays),expected);
  for (const [code,name] of Object.entries(display.nomsPaysAffichage)) {
    if(code==='FR') continue;
    assert.notEqual(name,code);
    assert.equal(display.libelleVilleEtrangere('Ville ('+code+')',code),'Ville ('+name+')');
    assert.equal(display.libelleVilleEtrangere('Ville ('+name+')',code),'Ville ('+name+')');
  }
  console.log('European country resolution tests passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
