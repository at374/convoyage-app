const test=require('node:test'),assert=require('node:assert');
const G=require('../transport-fare-grids.js'),{construire}=require('../scripts/build-plafonds-sncf.cjs');
const leg=(o)=>({mode:'Train',line:'TGV INOUI',provider:'SNCF',from:'Paris Gare de Lyon Hall 1 - 2',to:'Lyon Part Dieu',departure:'2027-01-05T08:00:00+01:00',...o});
test('noms de gares des horaires et des grilles',()=>{
 for(const [a,b] of [['Metz','METZ VILLE'],['Paris Gare du Nord','PARIS NORD'],['Paris Bercy Bourg. Pays d\'Auv.','PARIS BERCY'],['Nîmes Centre','NIMES'],['Montélimar','MONTELIMAR GARE SNCF'],['Aéroport Charles de Gaulle 2 TGV','AEROPORT CDG2 TGV ROISSY']])assert.equal(G.cleGare(a),G.cleGare(b),a);
 assert.notEqual(G.cleGare('Paris Gare de Lyon Hall 1 - 2'),G.cleGare('Paris Nord'));
});
test('prix maximum TGV et Intercités',()=>{
 G.setPlafonds(construire([
  {transporteur:'TGV INOUI',gare_origine:'PARIS GARE DE LYON',gare_destination:'LYON PART DIEU',classe:'2',profil_tarifaire:'Tarif Normal',prix_maximum:120},
  {transporteur:'OUIGO',gare_origine:'PARIS GARE DE LYON',gare_destination:'LYON PART DIEU',classe:'2',profil_tarifaire:'Tarif Normal',prix_maximum:99}],
  [{origine:'AGEN',destination:'NARBONNE',classe:'2',profil_tarifaire:'Tarif Normal',prix_max:40}],{inoui:'2026-04-01',ouigo:'2026-01-02',intercites:'2027-01-02'}));
 assert.equal(G.fareFor(leg()).amount,120);
 assert.equal(G.fareFor(leg({line:'OUIGO'})).amount,99);
 assert.equal(G.fareFor(leg({line:'Intercités',from:'Narbonne',to:'Agen'})).amount,40);
 assert.equal(G.plafondSncf(leg({line:'Intercités',from:'Agen',to:'Narbonne',departure:'2026-12-31T08:00:00+01:00'})),null);
 assert.equal(G.plafondSncf(leg({line:'TER'})),null);
 assert.equal(G.plafondSncf(leg({to:'Dijon'})),null);
 G.setPlafonds(null);
});
