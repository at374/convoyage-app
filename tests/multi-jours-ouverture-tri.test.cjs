const {test}=require('node:test');
const assert=require('node:assert/strict');
const src=require('node:fs').readFileSync(require('node:path').join(__dirname,'../app.js'),'utf8');
test('Multi Jours : ouverture gardée, rien d’ouvert d’office, recherche seulement si ouvert',()=>{
 assert.ok(!src.includes("ip === 0 ? ' open'")&&!src.includes('if (lanceurs[0]) lanceurs[0]();'));
 assert.match(src,/planOuverts\.has\(signaturePlan\(pl\)\) \? ' open' : ''/);
 assert.match(src,/if \(carte\.open\) lancer\(\);/);
});
test('Multi Jours : km entre missions sans les trajets du domicile',()=>{
 const km=new Function(src.match(/const kmEntreMissions = [^\n]*/)[0]+';return kmEntreMissions;')();
 const t=(a,b,k)=>({de:{cle:a},vers:{cle:b},km:k});
 assert.equal(km({trajets:[t('domicile','m1',30),t('m1','m2',12.4),t('m2','m3',5),t('m3','domicile',80)]}),17);
});
