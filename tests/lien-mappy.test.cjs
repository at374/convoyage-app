const test=require('node:test'),assert=require('node:assert');
const H=require('../transport-mission-hub.js');
test('lien Mappy : gares de départ et d’arrivée remplies',()=>{
 assert.equal(H.mappyUrl('Annecy','Gare de Roanne'),'https://fr.mappy.com/itineraire#/train/Gare%20de%20Annecy/Gare%20de%20Roanne/train/feuille_de_route/11');
});
