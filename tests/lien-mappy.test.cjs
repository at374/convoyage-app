const test=require('node:test'),assert=require('node:assert');
const H=require('../transport-mission-hub.js');
test('lien Mappy : gares de départ et d’arrivée remplies',()=>{
 assert.equal(H.mappyUrl('Annecy','Gare de Roanne'),"https://fr.mappy.com/itineraire#/train/Gare%20d'Annecy/Gare%20de%20Roanne/train/feuille_de_route/11");
});
test('bouton Mappy : tout trajet SNCF sans prix exact, même sans la mention TER',()=>{
 const src=require('node:fs').readFileSync(require.resolve('../transport-mission-hub.js'),'utf8');
 assert.match(src,/if\(sncfByStart\.has\(legIndex\)&&\(!j\.price\?\.legFares\?\.\[legIndex\]\|\|j\.price\.legFares\[legIndex\]\.plafond\)\)li\.appendChild\(mappyLien/);
});
