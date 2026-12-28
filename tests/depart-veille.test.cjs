'use strict';
// 28/12/2026 (Laurent : « pas de transport ? ») : Epagny Metz-Tessy → Saint-Désir, prise en charge le 18/01 à 8 h 30.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path');
const G=require('../geo.js'), M=require('../transport-moteur.js');
const de={lat:45.935613,lon:6.092688}, a={lat:49.138838,lng:0.169488};

test('trop loin pour partir le matin même : départ la veille à 5 h', ()=>{
  const x=G.departVeille(de,a,'2027-01-18T08:30:00.000Z',5);
  assert.equal(x.earliestDeparture,'2027-01-17T04:00:00.000Z');
  assert.equal(x.multiDay,true);
  assert.deepEqual(G.departVeille(de,a,'2027-01-18T17:00:00.000Z',5),{});          // arrivée en soirée : le jour même
  assert.deepEqual(G.departVeille(de,{lat:45.764,lng:4.835},'2027-01-18T08:30:00.000Z',5),{});  // Lyon : le matin suffit
});

test('les horaires SNCF de la veille donnent bien un trajet Annecy → Lisieux', ()=>{
  const f=path.join(__dirname,'../data/sncf/sncf-2027-01-17.json');
  if(!fs.existsSync(f)) return;   // calendrier glissant : la date sort de la fenêtre publiée
  const r=M.preparer([M.coursesSNCF(JSON.parse(fs.readFileSync(f,'utf8')))]);
  assert.ok(M.proposer(r,de,{lat:49.138838,lon:0.169488},{depart:5*3600,arriveeMax:(24+9)*3600}).length>0);
});
