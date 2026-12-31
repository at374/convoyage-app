const test=require('node:test'),assert=require('node:assert/strict');
const F=require('../transport-fare-grids.js');
const leg=(provider,line,day,extra={})=>({kind:'transit',provider,line,mode:'Bus',from:'A',to:'B',departure:day+'T09:00:00+01:00',...extra});
test('cars Région Savoie : 4 € en 2027, sauf lignes saisonnières',()=>{
 assert.equal(F.fareFor(leg('Cars Région Savoie','S01','2027-01-05')).amount,4);
 for(const l of ['S10','S53','S66','S82'])assert.notEqual(F.fareFor(leg('Cars Région Savoie',l,'2027-01-05'))?.amount,4);
});
test('« TPG Genève » : billet de zone 10 et multizones Saint-Julien',()=>{
 assert.equal(F.fareFor(leg('TPG Genève','80','2027-01-04',{from:'Saint-Julien, gare',to:'Plan-les-Ouates, Galaise'})).amount,4.9);
 assert.equal(F.fareFor(leg('TPG Genève','14','2027-01-04',{from:'Genève, Bel-Air',to:'Carouge GE, Marché'})).currency,'CHF');
});
test('Rhônexpress avant et après le 4 janvier',()=>{
 assert.equal(F.fareFor(leg('TCL Lyon','Rhônexpress','2027-01-02')).amount,16.3);
 const f=F.fareFor(leg('TCL Lyon','Rhônexpress','2027-01-05'));assert.equal(f.amount,16);assert.equal(f.aConfirmer,true);
});
test("Star't : tarif 2026 gardé début 2027 et signalé à confirmer",()=>{
 const l=leg("Star’t Thonon",'L','2027-01-06',{from:'Les Arts',to:'Mairie'});
 const f=F.fareFor(l);assert.equal(f.amount,2.2);assert.equal(f.aConfirmer,true);
 assert.equal(F.fareFor({...l,departure:'2027-04-02T09:00:00+02:00'}),null);
});
test('grille expirée : dernier prix gardé 90 jours avec la date, jamais comme prix vérifié',()=>{
 const g=[{network:'Essai',operatorPattern:'^Essai$',modes:['Bus'],amount:1.5,currency:'EUR',product:'ticket',source:'https://example.org',checkedAt:'2026-12-28',validFrom:'2026-12-15',validUntil:'2027-01-31',flat:true,validityMinutes:60}];
 const f=F.fareFor(leg('Essai','1','2027-02-10'),g);assert.equal(f.amount,1.5);assert.equal(f.aConfirmer,true);assert.match(f.mention,/31\/01\/2027/);
 assert.equal(F.fareFor(leg('Essai','1','2027-06-10'),g),null);
});
test('ligne 272 (flux Alpbus) : prix par les noms d’arrêts vérifiés, rien pour un arrêt non recoupé',()=>{
 const p='Alpbus Fournier (ligne 272 Annecy↔Genève)';
 const f=F.fareFor(leg(p,'272','2027-01-04',{from:'Plan-les-Ouates, Galaise',to:'Annecy, Pringy Gare'}));
 assert.equal(f.amount,8.6);assert.equal(f.combined.amount,11.9);
 assert.notEqual(F.fareFor(leg(p,'272','2027-01-04',{from:'Fillière, Burgaz',to:'Annecy, Pringy Gare'}))?.amount,8.6);
});
test('ligne 66 côté français : billet zone 250, jamais pour un arrêt suisse',()=>{
 const f=F.fareFor(leg('TPG Genève','66','2027-01-05',{from:'Saint-Genis, Schuman',to:'Prévessin, CERN'}));
 assert.equal(f.amount,1.6);assert.equal(f.aConfirmer,true);
 assert.notEqual(F.fareFor(leg('TPG Genève','66','2027-01-05',{from:'Saint-Genis, Schuman',to:'Meyrin, CERN'}))?.amount,1.6);
});
