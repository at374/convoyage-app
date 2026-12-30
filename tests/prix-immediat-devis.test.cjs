const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const app=fs.readFileSync(require.resolve('../app.js'),'utf8');
const core=fs.readFileSync(require.resolve('../server/hiflow-sync-deploy/hiflow-vendor/sync-core.js'),'utf8');
test('un devis envoyé garde le prix immédiat et l’affiche au-dessus du prix proposé',()=>{
  assert.match(core,/prix_reservation_immediate: immediat \} : \{\}\), devis_numero/);
  const blocPrix=new Function('prixImmediat',app.match(/const blocPrix = [^\n]+/)[0]+';return blocPrix;')(()=>'[I]');
  assert.equal(blocPrix({fees:{devis_numero:1}},'[60]'),'[I][60]');
  assert.equal(blocPrix({fees:{}},'[60]'),'[60][I]');
});
