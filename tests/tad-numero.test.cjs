'use strict';
// 28/12/2026 (Laurent : « pas de numéro pour réserver ») : numéro publié dans la fiche de la ligne.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const H=require('../transport-mission-hub.js');

test('ligne A10 des Cars Région Ain : numéro affiché dans le bandeau TAD', ()=>{
  const note=H.bookingNote('Cars Région Ain|Cars Région Ain',['A10','K23']);
  assert.equal(H.alerteTad({missing:[note],legs:[]}).telephone,'04 8000 7000');
});

test('ligne inconnue : aucun numéro inventé', ()=>{
  assert.equal(H.alerteTad({missing:[H.bookingNote('Réseau inconnu',['Z9'])],legs:[]}).telephone,null);
});
