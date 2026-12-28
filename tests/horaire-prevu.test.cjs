'use strict';
// 28/12/2026 (Laurent, choix B) : sans temps réel pour seule réserve → « Horaire prévu ».
const {test}=require('node:test');
const assert=require('node:assert/strict');
const H=require('../transport-mission-hub.js');
const a={lat:45.90,lon:6.10}, b={lat:45.57,lon:5.95};
const bus={kind:'transit',mode:'Bus',line:'B',from:'A',to:'B',fromPoint:a,toPoint:b,departure:'2027-01-04T07:00:00Z',arrival:'2027-01-04T08:00:00Z'};
const task={label:'Aller',from:a,to:b,latestArrival:'2027-01-04T09:00:00Z'};
const gtfs='horaire GTFS local non confirmé en temps réel';

test('horaire sans temps réel et quai non vérifié : « Horaire prévu »', ()=>{
  const x=H.assess({legs:[bus],missing:[gtfs,'accès intérieur du quai à l’entrée publique de la gare de Annecy non vérifié']},task);
  assert.equal(x.status,'Horaire prévu');
});

test('réservation ou marche manquante : reste « non confirmé »', ()=>{
  for(const m of ['📞 à réserver','marche jusqu’à l’adresse exacte d’arrivée non calculée'])
    assert.equal(H.assess({legs:[bus],missing:[gtfs,m]},task).status,'Transport non confirmé');
});
