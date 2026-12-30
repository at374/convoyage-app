const test=require('node:test'),assert=require('node:assert/strict');
const F=require('../transport-fare-grids.js'),H=require('../transport-mission-hub.js');
const leg=(provider,line,mode,extra={})=>({kind:'transit',provider,line,mode,from:'A',to:'B',departure:'2027-01-05T09:00:00+01:00',arrival:'2027-01-05T09:30:00+01:00',...extra});
test('TAM Ambérieu garde son ticket, TaM Montpellier le sien',()=>{
 assert.equal(F.fareFor(leg('TAM Ambérieu','TAM 2','Bus')).amount,1.1);
 assert.equal(F.fareFor(leg('TAM Ambérieu-en-Bugey','TAM 2','Bus')).amount,1.1);
 assert.equal(F.fareFor(leg('TaM (Montpellier, urbain et suburbain)','6','Bus')).amount,2.1);
});
test('train TER reconnu même sans la mention TER ; TGV, Léman Express et car local exclus',()=>{
 const ter=l=>H.terChains([l]).size;
 assert.equal(ter(leg('SNCF','C21','Train')),1);
 assert.equal(ter(leg('SNCF','K1+','Car')),1);
 assert.equal(ter(leg('SNCF (TER, TGV)','K23','Train',{tripId:'OCESN1F1_F:TER:FR:Line::x'})),1);
 assert.equal(ter(leg('SNCF','L1','Train')),0);
 assert.equal(ter(leg('SNCF','041F','Train')),0);
 assert.equal(ter(leg('TGV INOUI','C21','Train')),0);
 assert.equal(ter(leg('Synchro Chambéry','C21','Bus')),0);
});
