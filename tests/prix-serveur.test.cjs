'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const lire = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const app = lire('app.js'), job = lire('server/prix-serveur/run.cjs'), flux = lire('.github/workflows/prix-transports-serveur.yml');

function fonctions({ liees = {}, home = { lat: 45.9, lng: 6.1 }, carte = 'illico_liberte', local = null } = {}) {
  const src = app.slice(app.indexOf('  const billetsTel = '), app.indexOf('  const etatBillet = '));
  return new Function('liees', 'domicileRenta', 'window', 'lireLocal', 'CLE_BILLETS', 'missionTiming', 'sigBillets', 'api', 'document', 'etat',
    src + '; return { billetsAuto, billetsDuServeur, serveurComplet, cacheBilletsSuffisant, charger: l => { prixServeur = new Map(l.map(v => [v.platform + "|" + v.external_id, v])); } };')(
    () => liees, () => home, { CP_CARTE_SNCF: () => carte }, () => (local ? { k: local } : {}), 'c', () => ({ key: 'k' }), () => 's', null, null, {});
}
const m = { platform: 'Hiflow', external_id: '1', kind: 'disponible', pickup_start: '2027-01-06T08:00:00+00:00', delivery_end: '2027-01-06T12:00:00+00:00' };
const ligne = () => ({ platform: 'Hiflow', external_id: '1', calcule_le: new Date().toISOString(),
  billets: { aller: { prix: 5 }, retour: null, cherche: ['aller', 'retour'], ref: { debut: m.pickup_start, fin: m.delivery_end, lat: 45.9, lng: 6.1, carte: 'illico_liberte' } } });

test('les prix du serveur servent pour la même mission, le même domicile et la même carte', () => {
  const f = fonctions(); f.charger([ligne()]);
  assert.equal(f.billetsAuto(m).aller.prix, 5);
  assert.equal(f.billetsAuto({ ...m, pickup_start: '2027-01-07T08:00:00+00:00' }), null);
  assert.equal(f.billetsAuto({ ...m, platform: 'Otoqi' }), null);
});
test('jamais quand le domicile, la carte ou les missions liées diffèrent', () => {
  for (const o of [{ home: { lat: 45.1, lng: 5.7 } }, { carte: null }, { liees: { avant: { external_id: '9' } } }]) {
    const f = fonctions(o); f.charger([ligne()]); assert.equal(f.billetsAuto(m), null);
  }
});
test('le téléphone complète sans effacer ce que le serveur a trouvé', () => {
  const f = fonctions({ local: { sig: 's', le: Date.now(), aller: null, retour: { prix: 7 }, cherche: ['retour'] } }); f.charger([ligne()]);
  const v = f.billetsAuto(m);
  assert.equal(v.aller.prix, 5); assert.equal(v.retour.prix, 7);
});
test('un prix serveur vérifié remplace une estimation locale mais pas un prix local vérifié', () => {
  const row=ligne(); row.billets.aller={prix:34.9,statutTarif:'verified'};
  for(const [local,expected] of [[{prix:20},34.9],[{prix:20,statutTarif:'verified',aConfirmer:true},34.9],[{prix:25,statutTarif:'verified'},25]]){
    const f=fonctions({local:{sig:'s',le:Date.now(),aller:local,retour:null,cherche:['aller']}});
    f.charger([row]); assert.equal(f.billetsAuto(m).aller.prix,expected);
  }
});
test('journaux publics : la tâche serveur n’affiche que des nombres, la clé reste hors du navigateur', () => {
  const sorties = job.match(/console\.\w+\([^\n]*/g);
  assert.equal(sorties.length, 3);
  assert.ok(!/page\.evaluate\([^\n]*CLE/.test(job) && !/CLE/.test(lire('server/prix-serveur/page.js')));
  assert.match(flux, /workflow_run/);
  // La page est en https : un relais en http serait bloqué par le navigateur.
  assert.match(job, /FAUX_RELAIS = 'https:/);
});
test('le téléphone cherche encore tant que le serveur n’a pas tous les prix', () => {
  assert.match(app, /cacheBilletsSuffisant\(m\) \|\| serveurComplet\(m\)/);
  const f=fonctions(), row=ligne();
  f.charger([row]); assert.equal(f.serveurComplet(m),false);
  row.billets.aller={prix:5,statutTarif:'verified'};
  row.billets.retour={prix:0,statutTarif:'free'};
  f.charger([row]); assert.equal(f.serveurComplet(m),true);
  row.billets.retour.aConfirmer=true;
  f.charger([row]); assert.equal(f.serveurComplet(m),false);
});

test('partial local cache retries after fifteen minutes but verified fares stay cached',()=>{
 const verified={prix:12,statutTarif:'verified'};
 for(const [age,retour,expected] of [[5,null,true],[16,null,false],[16,{prix:0,statutTarif:'free'},true],[16,{prix:7},false]]){
   const f=fonctions({local:{sig:'s',le:Date.now()-age*60000,aller:verified,retour,cherche:['aller','retour']}});
   assert.equal(f.cacheBilletsSuffisant(m),expected);
 }
});
test('mission deadline: keep completed fares and stop launching requests once time runs out',async()=>{
 const source=lire('server/prix-serveur/page.js');
 const start=source.indexOf('  const remaining='),end=source.indexOf('  window.CP_CARTE_SNCF',start);
 assert.ok(start>=0&&end>start);
 const within=new Function('stopAt',source.slice(start,end)+';return within;')(Date.now()+80);
 assert.equal(await within(()=>Promise.resolve(25.5),50),25.5);
 assert.equal(await within(()=>new Promise(()=>{}),10),null);
 const expired=new Function('stopAt',source.slice(start,end)+';return within;')(Date.now()-1);
 let called=false;assert.equal(await expired(()=>{called=true;return 5;},50),null);assert.equal(called,false);
 assert.match(source,/res\.tarifsIncomplets=true/);
});
test('mission with incomplete fare budget is eligible for retry after three hours',()=>{
 const start=job.indexOf('function aRefaire('),end=job.indexOf('let prochainTrace',start);
 const retry=new Function('junctionTicket',job.slice(start,end)+';return aRefaire;')(require('../server/prix-serveur/junction-ticket.cjs').junctionTicket);
 const now=Date.now(),row={signature:'same',calcule_le:new Date(now-4*3600000).toISOString(),billets:{cherche:['aller','retour'],aller:{prix:12},retour:{prix:15}}};
 assert.equal(retry(row,'same',now),false);
 assert.equal(retry(row,'same',now,true),true);
 const verified={...row,billets:{cherche:['aller','retour'],aller:{prix:12,statutTarif:'verified'},retour:{prix:0,statutTarif:'free'}}};
 assert.equal(retry(verified,'same',now,true),true);
 for(const [hours,minutes] of [[1,15],[12,30],[36,60],[72,180]]){
  const fresh={...verified,billets:{...verified.billets,ref:{debut:new Date(now+hours*3600000).toISOString()}}};
  assert.equal(retry({...fresh,calcule_le:new Date(now-(minutes*60000-1)).toISOString()},'same',now,true),false);
  assert.equal(retry({...fresh,calcule_le:new Date(now-minutes*60000).toISOString()},'same',now,true),true);
 }
 assert.equal(retry({...row,calcule_le:new Date(now-2*3600000).toISOString()},'same',now,true),false);
 assert.equal(retry({...row,billets:{...row.billets,tarifsIncomplets:true}},'same',now),true);
});

test('diagnostic Mappy réel : lecture seule, SNCF direct et comparateur TER désactivés',()=>{
 const workflow=lire('.github/workflows/test-live-junctions.yml'),source=lire('server/prix-serveur/page.js');
 assert.match(workflow,/PRIX_LECTURE_SEULE: '1'/);
 assert.match(workflow,/PRIX_MAPPY_ACTIF: '1'/);
 assert.match(workflow,/PRIX_MAPPY_SEUL: '1'/);
 assert.match(job,/mappySeul&&\(!lectureSeule\|\|process\.env\.PRIX_MAPPY_ACTIF!=='1'\)/);
 const block=job.indexOf("if(mappySeul&&['/functions/v1/sncf-relais','/functions/v1/tarif-ter'].includes(chemin))");
 assert.ok(block>=0&&block<job.indexOf('const x = await fetch(URL_BASE + chemin'));
 assert.match(source,/const p=mappySeul\?null:await within\(\(\)=>Hub\.completeTerPrice/);
 assert.match(job,/bilan\.mappy\.quotesMissions/);
 assert.match(job,/bilan\.mappy\.quotesJonctions/);
});

test('diagnostic Mappy : classe les trajets SNCF réellement tarifables avant le plafond de temps',()=>{
 const source=lire('server/prix-serveur/page.js'), start=source.indexOf('function mappyEligibility('),end=source.indexOf('// Aller (domicile',start);
 assert.ok(start>=0&&end>start);
 const eligibility=new Function(source.slice(start,end)+';return mappyEligibility;')(),H=require('../transport-mission-hub.js');
 const train={kind:'transit',mode:'Train',provider:'SNCF',line:'TER',from:'Annecy',to:'Lyon Part Dieu',departure:'2027-01-02T05:52:00Z',arrival:'2027-01-02T07:53:00Z'};
 const journey={legs:[train],price:{status:'unknown',amounts:{},legFares:[null]}};
 assert.deepEqual(eligibility(journey,H),{reason:'directEligible',priority:2});
 assert.equal(eligibility({...journey,legs:[{...train,provider:'CFF',line:'RE'}]},H).reason,'otherRail');
 assert.equal(eligibility({...journey,legs:[{kind:'transit',mode:'Bus'}]},H).reason,'noRail');
 assert.equal(eligibility({...journey,price:{status:'verified'}},H).reason,'alreadyPriced');
 assert.equal(eligibility({...journey,legs:[{...train,aChoisir:true}]},H).reason,'unresolvedLeg');
 assert.equal(eligibility({...journey,price:{status:'unknown',amounts:{CHF:2}}},H).reason,'otherCurrency');
 assert.equal(eligibility({...journey,price:{status:'unknown',amounts:{},legFares:[{aConfirmer:true}]}},H).reason,'fareToConfirm');
 const first={...train,to:'Aix-les-Bains',arrival:'2027-01-02T06:24:00Z'};
 const last={...train,from:'Aix-les-Bains',departure:'2027-01-02T06:41:00Z'};
 assert.deepEqual(eligibility({legs:[first,last],price:{status:'unknown',amounts:{}}},H),{reason:'connectionEligible',priority:1});
 const coach={...train,mode:'Car',line:'K21'};
 assert.deepEqual(eligibility({...journey,legs:[coach]},H),{reason:'coachObservationEligible',priority:0.5});
 assert.equal(eligibility({...journey,legs:[{...train,arrival:'2027-01-03T07:53:00Z'}]},H).reason,'invalidRailIdentityOrTimes');
 assert.equal(eligibility({legs:[first,{...last,from:'Chambéry'}],price:{status:'unknown',amounts:{}}},H).reason,'chainDiscontinuousOrUnordered');
 const nightFirst={...first,departure:'2027-01-02T21:15:00Z',arrival:'2027-01-02T22:24:00Z'};
 const nightLast={...last,departure:'2027-01-02T23:41:00Z',arrival:'2027-01-03T00:55:00Z'};
 assert.deepEqual(eligibility({legs:[nightFirst,nightLast],price:{status:'unknown',amounts:{}}},H),{reason:'splitEligible',priority:0.75});
 assert.equal(eligibility({legs:[nightFirst,{...nightLast,mode:'Car',line:'K23'}],price:{status:'unknown',amounts:{}}},H).reason,'invalidRailIdentityOrTimes');
 const mid={...last,to:'Culoz',arrival:'2027-01-02T07:00:00Z'};
 const lastCoach={...last,mode:'Car',line:'K23',from:'Culoz',departure:'2027-01-02T07:12:00Z'};
 assert.deepEqual(eligibility({legs:[first,mid,lastCoach],price:{status:'unknown',amounts:{}}},H),{reason:'coachMultiLegObservationEligible',priority:0.25});
});


test('le classement serveur conserve les alternatives bus, car et tram face au train Mappy',()=>{
 const calc=lire('calc.js');
 const start=calc.indexOf('  function meilleurBillet('),end=calc.indexOf('  // r : résultat de rentabiliteComplete',start);
 assert.ok(start>=0&&end>start);
 const best=new Function(calc.slice(start,end)+';return meilleurBillet;')();
 const now=Date.parse('2027-01-02T05:00:00Z');
 const journey=(mode,prix,extra={})=>({source:mode==='Train'?'SNCF · Mappy':'Réseau local',price:{status:'verified',amounts:{EUR:prix}},departure:'2027-01-02T06:00:00Z',arrival:'2027-01-02T07:00:00Z',durationMinutes:60,feasible:true,walkMeters:500,legs:[{mode}],...extra});
 const train=journey('Train',25),bus=journey('Bus',8),tram=journey('Tram',2);
 assert.equal(best([train,bus],now).prix,8);
 assert.equal(best([train,bus,tram],now).prix,2);
 assert.equal(best([train,{...bus,latenessMinutes:1}],now).prix,25);
 assert.equal(best([train,{...bus,departure:'2027-01-02T04:00:00Z'}],now).prix,25);
 assert.equal(best([{...train,price:{status:'unknown'}},bus],now).prix,8);
 const mix=journey('Train',12,{legs:[{mode:'Bus'},{mode:'Train'},{mode:'Tram'}]});
 assert.deepEqual(best([train,mix],now).lignes,['Bus','Train','Tram']);
});

test('budget du diagnostic : prix directs des deux côtés avant correspondances et observations',()=>{
 const source=lire('server/prix-serveur/page.js'), start=source.indexOf('function mappyCandidatePlan('),end=source.indexOf('// A new Mappy candidate',start);
 assert.ok(start>=0&&end>start);
 const plan=new Function(source.slice(start,end)+';return mappyCandidatePlan;')();
 const c=(id,priority)=>({j:{id},priority});
 const groups=[{cote:'aller',candidates:[c('car-A',.25),c('train-A1',2),c('train-A2',2),c('via-A',1)]},
  {cote:'retour',candidates:[c('train-R1',2),c('ineligible',0),c('via-R',1),c('car-R',.5)]}];
 assert.deepEqual(plan(groups,true).map(x=>[x.cote,x.j.id]),[
  ['aller','train-A1'],['retour','train-R1'],['aller','train-A2'],['aller','via-A'],['retour','via-R'],['retour','car-R'],['aller','car-A']
 ]);
 assert.deepEqual(plan(groups,false).map(x=>x.j.id),['car-A','train-A1','train-A2','via-A','train-R1','ineligible','via-R','car-R']);
 assert.equal(plan([{cote:'jonction',candidates:Array.from({length:20},(_,i)=>c(i,2))}],true).length,15);
 assert.match(source,/Hub\.completeMappyPrice\(j,l=>quoteMappyLeg\(l,cote,deadline\)\)/);
 assert.ok(!source.includes('activeCote'));
 assert.match(source,/budgetMs=timeLeft<25000\?0/);
 assert.match(job,/limiteMission<140000/);
 assert.match(job,/missionBudgetMs:limiteMission/);
});
