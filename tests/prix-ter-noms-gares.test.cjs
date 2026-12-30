const {test}=require('node:test');
const assert=require('node:assert/strict');
test('TER AURA : une gare est retrouvée même écrite autrement, jamais au hasard',async()=>{
 const P=await import('../supabase/functions/tarif-ter/parse.mjs');
 const liste=P.gares(['ST ETIENNE CHATEAUCREUX','ANNECY','CLUSES 74','TAIN','MACON VILLE','ST SAUVES','BOURG ST MAURICE'].map(v=>'<option value="'+v+'">').join(''));
 const t=n=>P.trouverGare(liste,n);
 assert.equal(t('Saint-Étienne Châteaucreux'),'ST ETIENNE CHATEAUCREUX');
 assert.equal(t('Bourg-Saint-Maurice'),'BOURG ST MAURICE');
 assert.equal(t("Gare d'Annecy"),'ANNECY');
 assert.equal(t('Cluses'),'CLUSES 74');
 assert.equal(t("Tain-l'Hermitage - Tournon"),'TAIN');
 assert.equal(t('Mâcon'),'MACON VILLE');
 assert.equal(t('Saint-Étienne'),undefined);
 assert.equal(t('Neulise'),undefined);
});
