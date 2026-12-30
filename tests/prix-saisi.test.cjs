const test=require('node:test'),assert=require('node:assert');
const H=require('../transport-mission-hub.js');
const trajet=(o={})=>({legs:[{mode:'Train',line:'TER',provider:'SNCF TER',from:'Annecy',to:'Lyon Part Dieu',departure:'2027-01-05T08:00:00+01:00',arrival:'2027-01-05T10:00:00+01:00',...o}]});
const saisie={de_cle:'ANNECY',vers_cle:'LYON PART DIEU',date_voyage:'2027-01-03',heure:'09:00',carte:'aucune',prix:31.5};
test('le prix saisi compte dans le total',()=>{
 H.setMesPrix([saisie]);
 const p=H.priceOf(trajet(),()=>null);
 assert.equal(p.status,'verified');assert.equal(p.amounts.EUR,31.5);
 assert.equal(H.priceOf(trajet({departure:'2028-01-05T08:00:00+01:00'}),()=>null).status,'unknown');
 assert.equal(H.priceOf(trajet({line:'TGV INOUI',provider:'SNCF'}),()=>null).status,'unknown');
 H.setMesPrix([]);
 assert.equal(H.priceOf(trajet(),()=>null).status,'unknown');
});
