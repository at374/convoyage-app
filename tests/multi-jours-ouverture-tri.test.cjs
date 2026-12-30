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
test('Multi Jours : tri prix, km, missions, nuits avec sens inversé au second appui',()=>{
 const m=n=>src.match(new RegExp('const '+n+' = [^\\n]*'))[0];
 const cmp=new Function(m('TRIS_MJ')+m('sensTri')+m('comparerTri')+';return comparerTri;')();
 const a={prix:200,km:10,missions:3,nuits:0},b={prix:300,km:40,missions:2,nuits:1};
 const tri=(o,i)=>[a,b].sort((x,y)=>cmp(o,i,x,y))[0];
 assert.equal(tri('prix',false),b);assert.equal(tri('prix',true),a);
 assert.equal(tri('km',false),a);assert.equal(tri('missions',false),a);assert.equal(tri('nuits',false),a);assert.equal(tri('nuits',true),b);
 assert.equal(cmp('reco',false,a,b),0);
});
