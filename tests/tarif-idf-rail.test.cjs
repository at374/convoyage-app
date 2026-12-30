const {test}=require('node:test');
const assert=require('node:assert/strict');
const G=require('../transport-fare-grids.js');
const H=require('../transport-mission-hub.js');
const leg=(from,to,o={})=>({kind:'transit',mode:'Train',from,to,line:'B',departure:'2026-12-31T09:00:00+01:00',gtfsRaw:{networkId:'transilien_idf'},...o});
test('Île-de-France : ticket unique, prix selon l’année, rien hors région ni en TER',()=>{
 assert.equal(G.fareFor(leg('Gare de Lyon','Melun')).amount,2.55);
 assert.equal(G.fareFor(leg('Gare de Lyon','Melun',{departure:'2027-01-04T09:00:00+01:00'})).amount,2.6);
 assert.equal(G.fareFor(leg('Gare du Nord','Creil')),null);
 assert.equal(G.fareFor(leg('Gare Montparnasse','Dreux')),null);
 assert.equal(G.fareFor(leg('Gare de Lyon','Melun',{line:'TER'})),null);
 assert.equal(G.fareFor(leg('Pont de Rungis Aéroport d\'Orly','Juvisy')).amount,2.55);
 assert.equal(G.fareFor(leg('Gare du Nord','Aéroport Charles de Gaulle 2 (Terminal 2)')).amount,14);
});
test('Île-de-France : une correspondance ne se repaie pas, l’aéroport donne un seul ticket',()=>{
 const metro=leg('Nation','Châtelet',{mode:'Métro',line:'1',gtfsRaw:{networkId:'idfm_paris'}});
 const rer=(to)=>leg('Châtelet',to,{departure:'2026-12-31T09:20:00+01:00'});
 assert.equal(H.priceOf({legs:[metro,rer('Melun')]},G.fareFor).amounts.EUR,2.55);
 assert.equal(H.priceOf({legs:[metro,rer('Aéroport CDG 1 (Terminal 3)')]},G.fareFor).amounts.EUR,14);
});
