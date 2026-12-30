const test=require('node:test'),assert=require('node:assert'),fs=require('node:fs'),path=require('node:path');
const lire=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
test('A− / A+ agissent aussi sur les fiches et restent touchables',()=>{
  assert.ok(lire('app.js').includes("['#ecran', 'header.barre', '#feuilleContenu']"));
  assert.ok(lire('style.css').includes('header.barre button:not(#zoomMoins):not(#zoomPlus){pointer-events:none'));
});
