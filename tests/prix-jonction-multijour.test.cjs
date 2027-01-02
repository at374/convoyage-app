'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const source=fs.readFileSync(require.resolve('../server/prix-serveur/page.js'),'utf8');
test('Jonction entre deux jours: la recherche couvre toute la fenêtre et garde 15 min',async()=>{
 const tasks=[];
 const point={lat:45.7,lng:4.8,precision:'adresse'};
 const m={destination:{city:'Lyon'}},next={origin:{city:'Grenoble'},pickup_start:'2027-01-05T08:30:00+01:00'};
 const Hub={activeSncfCardCodes:()=>[],makeProviders:()=>({}),createSession:({tasks:ts,onUpdate})=>{tasks.push(...ts);return {start:label=>onUpdate(label,{done:true}),dispose(){}};},trajetsEnregistres:()=>[]};
 const window={CPGeo:{chercherPoint:async()=>null,coordonnees:()=>point,routeKm:()=>1},CPCalc:{finMission:()=>Date.parse('2027-01-04T15:00:00+01:00'),meilleurBillet:()=>null},CPTransportHub:Hub};
 vm.runInNewContext(source,{window,fetch:()=>{},setTimeout,clearTimeout,Date,Intl,Math,Number,console});
 await window.__prixChercher({mission:m,nextMission:next,onlyJunction:true,home:point,marche:2});
 assert.equal(tasks.length,1);const t=tasks[0];
 assert.equal(t.label,'Jonction');assert.equal(t.multiDay,true);
 assert.equal(t.marginMinutes,15);assert.equal(t.maxEarlyArrivalMinutes,1050);
 assert.equal(t.earliestDeparture,'2027-01-04T14:00:00.000Z');assert.equal(t.latestArrival,'2027-01-05T07:30:00.000Z');
});
