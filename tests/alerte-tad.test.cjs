'use strict';
const test=require('node:test'),assert=require('node:assert');
const H=require('../transport-mission-hub.js'),M=require('../transport-moteur.js');
test('TAD : alerte avec le numéro de réservation',()=>{
 assert.deepStrictEqual(H.alerteTad({missing:[H.bookingNote('Ginko')],legs:[]}),{telephone:'03 70 27 71 60'});
 assert.deepStrictEqual(H.alerteTad({missing:[H.bookingNote('Mobigo Yonne')],legs:[]}),{telephone:'03 80 11 29 29'});
 assert.deepStrictEqual(H.alerteTad({missing:[H.bookingNote('Haute-Savoie')],legs:[]}),{telephone:'04 8000 7000'});
 assert.strictEqual(H.alerteTad({missing:['horaire GTFS local non confirmé en temps réel'],legs:[{}]}),null);
});
test('le moteur garde les arrêts à la demande',()=>{
 const stops=[{stopId:'a',stopName:'A',arrival:'08:00:00',departure:'08:00:00',onDemand:true},{stopId:'b',stopName:'B',arrival:'08:20:00',departure:'08:20:00'}];
 const src=M.coursesGTFS({scheduledTrips:()=>[{tripId:'1',line:'9',routeType:'3',stops}]},{files:{},index:{stopById:new Map([['a',{stop_lat:'45.9',stop_lon:'6.1'}],['b',{stop_lat:'45.95',stop_lon:'6.15'}]])}},'2027-01-04','Réseau');
 assert.deepStrictEqual(M.preparer([src]).courses[0].demandes,['A']);
});
