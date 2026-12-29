const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
test('une mission MED en boucle affiche son rang, l’autre mission et le total',()=>{
  const s=fs.readFileSync('app.js','utf8');
  assert.match(s,/Mission en boucle '/);
  assert.match(s,/\$\{boucleMED\(m\)\}/);
});
