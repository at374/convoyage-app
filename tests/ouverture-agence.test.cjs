'use strict';
// 28/12/2026 (Laurent : « pourquoi 9 h alors que la prise en charge commence à 8 h »).
const {test}=require('node:test');
const assert=require('node:assert/strict');
const G=require('../geo.js');
const horaires={depart:{jours:{lundi:['08:00-12:00','14:00-18:00'],dimanche:null}}};

test('lundi : ouverture 8 h, fermeture 18 h', ()=>{
  assert.deepEqual(G.creneauSite(horaires,'2027-01-04T11:00:00Z'),{ouvre:480,ferme:1080});
});
test('jour fermé ou horaires absents : rien de supposé', ()=>{
  assert.equal(G.creneauSite(horaires,'2027-01-03T11:00:00Z'),null);
  assert.equal(G.creneauSite(null,'2027-01-04T11:00:00Z'),null);
});
