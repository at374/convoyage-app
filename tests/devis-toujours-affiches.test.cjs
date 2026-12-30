const {test}=require('node:test');
const assert=require('node:assert/strict');
const src=require('node:fs').readFileSync(require('node:path').join(__dirname,'../app.js'),'utf8');
test('les vues Devis envoyés et Acceptées ignorent les filtres',()=>{
 assert.match(src,/const suivies = etat\.filtre === 'devis' \|\| etat\.filtre === 'acceptees';\s*if \(!suivies\) l = appliquerFiltresMissions\(l, q\);\s*if \(!suivies && etat\.avecRetour\)/);
});
