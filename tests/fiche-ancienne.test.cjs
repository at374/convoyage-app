const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const app=fs.readFileSync('app.js','utf8');
const debut=app.indexOf('const vieille = m =>');
const vieille=new Function('devisAccepte', app.slice(debut, app.indexOf('\n',debut))+' return vieille;')(m=>!!m.devis);
const fiche=(h,x={})=>({platform:'DriiveMe',kind:'disponible',status:'disponible',last_seen_at:new Date(Date.now()-h*3600000).toISOString(),...x});
test('une fiche DriiveMe pas revue depuis plus de 2 h est signalée',()=>{
  assert.match(vieille(fiche(5.5)),/Pas revue depuis 5 h/);
  assert.equal(vieille(fiche(1)),'');
  assert.equal(vieille(fiche(5,{platform:'Hiflow'})),'');
  assert.equal(vieille(fiche(5,{kind:'acceptee'})),'');
  assert.equal(vieille(fiche(5,{devis:true})),'');
});
test('le recontrôle commence par la région prioritaire sans ouvrir plus de pages',()=>{
  const s=fs.readFileSync('server/driiveme-sync-deploy/driiveme-sync.cjs','utf8');
  assert.ok(s.indexOf('await lire(qRegion)')<s.indexOf('...await lire(q)]'));
  assert.match(s,/await lireAnciennes\(q, headers\)[\s\S]{0,600}\}\)\.slice\(0,3\);/);
});
