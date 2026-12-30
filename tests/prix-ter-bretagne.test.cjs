const {test}=require('node:test');
const assert=require('node:assert/strict');
const bloc=(t,p)=>`<div class="resultBlock__wrapper"><div class="resultBlock__title">${t}</div><div class="resultBlock__price"><span class="resultBlock__price__value">${p}</span></div></div>`;
test('Bretagne : seul le billet à l’unité est lu, jamais le pack ni le samedi',async()=>{
 const B=await import('../supabase/functions/tarif-ter/bretagne.mjs');
 const html=bloc('Pack 10 voyages Unipass <span class="resultBlock__recommended">Recommandé</span>','17,00 €')+bloc('Voyage TER BreizhGo du samedi','15,00 €')+bloc('Voyage TER BreizhGo <span class="resultBlock__recommended">Recommandé</span>','30,00&nbsp;€');
 assert.deepEqual(B.prixBretagne(html),[{via:'DIRECT',plein:30,carte:null,remise:null}]);
 assert.deepEqual(B.prixBretagne('<p>rien</p>'),[]);
});
test('Bretagne : gares et jeton lus sur la page d’accueil',async()=>{
 const B=await import('../supabase/functions/tarif-ter/bretagne.mjs');
 const html='<input type="hidden" name="_token" value="abc"><select><option value=""></option><option value="135">RENNES</option><option value="7">ST BRIEUC</option></select>';
 assert.equal(B.garesBretagne(html).get(B.cleGare('Saint-Brieuc')),'7');
 assert.equal(B.jeton(html),'abc');
});
