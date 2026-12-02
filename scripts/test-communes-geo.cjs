const assert = require('node:assert/strict');
const geo = require('../geo.js');
const rows = require('../data/communes-aliases.json');
(async () => {
  await geo.chargerAliasesCommunes(async () => ({ok:true,json:async()=>rows}));
  for (const [name,dep,code] of [['Seynod','74','74010'],['Cran-Gevrier','74','74010'],['Annecy-le-Vieux','74','74010'],['Chéméré','44','44005'],['Tripleville','41','41173'],['Velaine-en-Haye','54','54557']]) {
    assert.equal(geo.aliasCommune(name,dep)?.parentCode,code,name);
  }
  await geo.chargerAliasesCommunes(async()=>({ok:true,json:async()=>[
    ['Ancien','01','01001','Actuel','01','01003'],
    ['Ancien','01','01002','Actuel','01','01003'],
    ['Ambigu','01','01004','Nord','01','01005'],
    ['Ambigu','01','01004','Sud','01','01006']
  ]}));
  assert.equal(geo.aliasCommune('Ancien','01')?.parentCode,'01003');
  assert.equal(geo.aliasCommune('Ambigu','01'),null);
  await geo.chargerAliasesCommunes(async()=>({ok:true,json:async()=>rows}));
  const france = require('../data/communes-france.json');
  await geo.chargerCommunesFrance(async()=>({ok:true,json:async()=>france}));
  for (const [name,dep,expected] of [['Longvic CEDEX','21','Longvic'],['St Cannat France','13','Saint-Cannat'],['Saint-Priest','69','Saint-Priest'],['Ambérieu-en-Bugey','01','Ambérieu-en-Bugey'],['Rosoy-le-Vieil','45','Rozoy-le-Vieil'],['Quincieux','69','Quincieux']]) {
    assert.equal(geo.norm(geo.trouverVille(name,dep)?.nom),geo.norm(expected),name);
  }
  assert.equal(geo.trouverVille('Rosoy-le-Vieil','45')?.codeInsee,'45265');
  assert.equal(geo.trouverVille('Seynod','74')?.codeInsee,'74010');
  // Every official commune must be represented by its current name, even if a historical alias shares it.
  // Group by exact normalized name to avoid testing the UI's seven-result limit.
  const groups = new Map();
  for (const [code,nom,dep] of france) {
    const key = geo.norm(nom);
    if(key.length<3) continue;
    const list=groups.get(key)||[];
    list.push({nom,dep}); groups.set(key,list);
  }
  for(const [key,list] of groups) {
    if (!list.some(v=>geo.aliasCommune(v.nom,v.dep))) continue;
    const suggestions=geo.suggestions(key,{types:['ville'],max:500});
    for(const v of list) assert.ok(suggestions.some(x=>geo.norm(x.nom)===key&&x.dep===v.dep),v.nom+' ('+v.dep+') missing');
  }
  for (const [code,nom,dep] of france.filter(row=>row[1].length<3)) {
    assert.ok(geo.suggestions(nom,{types:['ville'],max:500}).some(v=>v.nom===nom&&v.dep===dep),nom+' ('+dep+') missing');
  }
  const annecy = geo.suggestions('Annecy').filter(v=>v.type==='ville'&&v.nom==='Annecy'&&v.dep==='74');
  assert.equal(annecy.length,1,'Annecy must remain selectable after loading historical aliases');
  assert.equal(annecy[0].codeInsee,'74010');
  assert.equal(geo.suggestions('Seynod').some(v=>v.nom==='Seynod'&&v.dep==='74'),false);
  console.log('INSEE alias and national locality integration tests passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
