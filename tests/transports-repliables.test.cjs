const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const app=fs.readFileSync('app.js','utf8');
test('le titre replie puis déplie la direction sans rien effacer',()=>{
  const code=app.slice(app.indexOf('  function pliable('),app.indexOf('  function pliable(')+700);
  const pliable=new Function(code.slice(0,code.indexOf('\n  }\n')+5)+'return pliable;')();
  const classes=new Set(),attrs={};
  const section={classList:{toggle:c=>classes.has(c)?(classes.delete(c),false):(classes.add(c),true)}};
  const titre={setAttribute:(k,v)=>{attrs[k]=v;}};
  pliable(section,titre);
  titre.onclick(); assert.ok(classes.has('replie')); assert.equal(attrs['aria-expanded'],'false');
  titre.onclick(); assert.equal(classes.has('replie'),false); assert.equal(attrs['aria-expanded'],'true');
});
test('Aller, Jonction, Retour et les jours ajoutés sont repliables',()=>{
  assert.equal(app.split('pliable(section,heading);').length-1,3);
});
