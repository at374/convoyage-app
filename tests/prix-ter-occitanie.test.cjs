const {test}=require('node:test');
const assert=require('node:assert/strict');
test('Occitanie : gares reconnues et plein tarif seul, rien pour une liaison non normale',async()=>{
 const O=await import('../supabase/functions/tarif-ter/occitanie.mjs');
 const B=await import('../supabase/functions/tarif-ter/bretagne.mjs');
 const g=O.garesOccitanie([{id:1,name:'Montpellier Saint-Roch'},{id:2,name:'Nîmes Centre'}]);
 assert.equal(g.get(B.cleGare('MONTPELLIER ST ROCH')),1);
 assert.equal(g.get(B.cleGare('Nîmes')),undefined);
 assert.deepEqual(O.prixOccitanie({od_type:'normal',single_full_price:'11.70',single_full_price_j:'5.50'}),[{via:'DIRECT',plein:11.7,carte:null,remise:null}]);
 assert.deepEqual(O.prixOccitanie({od_type:'autre',single_full_price:'1.00'}),[]);
 assert.deepEqual(O.prixOccitanie({}),[]);
});
