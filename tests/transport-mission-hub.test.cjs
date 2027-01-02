const {test}=require('node:test');
const assert=require('node:assert/strict');
const H=require('../transport-mission-hub.js');
const R=require('../regional-routing.js');
const W=require('../transport-walking.js');
const mFixture=require('./fixtures/mobilites-m-grenoble-crolles-2026-10-30.json');
const valhallaFixture=require('./fixtures/valhalla-annecy-pedestrian-2026-10-30.json');

// Routeur piéton de test : chemin = 1,3 × distance, 1,2 m/s. Ne remplace jamais Valhalla en production.
function fakeRouter({factor=1.3,fail=false}={}){
 const calls=[];
 return {calls,route:async(a,b)=>{calls.push([a,b]);if(fail)return {status:'unavailable'};
  const d=H.meters(a,b)*factor;return {status:'calculated',distanceMeters:d,durationSeconds:Math.round(d/1.2),geometry:[a,b],from:a,to:b,endpointsMatched:true};}};
}
const at=(h,m,day='2026-11-16')=>new Date(day+'T'+String(h).padStart(2,'0')+':'+String(m).padStart(2,'0')+':00+01:00').toISOString();
function bus(dep,arr,from,to,extra={}){return {kind:'transit',mode:'Bus',line:extra.line||'1',provider:extra.provider||'Réseau test',from:extra.fromName||'A',to:extra.toName||'B',
 fromPoint:from,toPoint:to,departure:dep,arrival:arr,fare:extra.fare||null};}
const HOME={lat:45.9000,lon:6.1200},STOP1={lat:45.9020,lon:6.1200},STOP2={lat:45.9900,lon:6.1200},MISSION={lat:45.9920,lon:6.1200};

test('Mobilités M réel (fixture 30/10) : réseau M Réso, arrêts géolocalisés',()=>{
 const its=mFixture.response.plan.itineraries.map(it=>R.parseItinerary({...it,numberOfTransfers:it.transfers,legs:it.legs.map(l=>({...l,route:{shortName:l.routeShortName||''}}))}));
 const js=H.fromRegional(its);
 assert.ok(js.length>=3);
 const ride=js[0].legs.find(l=>l.kind!=='walk');
 assert.equal(ride.provider,'M Réso - Métropole Grenobloise');assert.ok(ride.fromPoint&&ride.toPoint);assert.equal(ride.line,'C1');
});

test('Valhalla réel (fixture 30/10) accepté comme marche calculée',async()=>{
 const [a,b]=valhallaFixture.request.locations;
 const route=W.validateValhalla(valhallaFixture.response,a,b);
 const j={source:'x',sources:['x'],legs:[{...bus(at(8,0),at(8,30),{lat:b.lat,lon:b.lon},STOP2),kind:'transit'}].map(l=>({...l,fromPoint:{lat:b.lat,lon:b.lon}}))};
 const router={route:async()=>route};
 const done=await H.completeWalks(j,{from:a,to:STOP2},router);
 assert.equal(done.legs[0].kind,'walk');assert.equal(done.legs[0].walkSource,'valhalla');assert.equal(done.legs[0].distanceMeters,260);
});

test('Suisse : sections walk retirées, bateaux exclus, retards conservés',()=>{
 const js=H.fromSwiss([
  {sections:[{mode:'WALK',from:'x',to:'Annemasse',walkSeconds:null},{mode:'S',category:'S',line:'2',from:'Annemasse',to:'Genève',fromPoint:{lat:46.199,lon:6.236},toPoint:{lat:46.210,lon:6.142},departure:'2026-11-16T07:40:00+0100',arrival:'2026-11-16T07:55:00+0100',delay:3,operator:'SBB'}]},
  {sections:[{mode:'BAT',from:'Genève',to:'Nyon',departure:'2026-11-16T08:00:00+0100',arrival:'2026-11-16T08:50:00+0100'}]}
 ]);
 assert.equal(js.length,1);assert.equal(js[0].legs.length,1);
 assert.equal(js[0].legs[0].mode,'Train');assert.equal(js[0].legs[0].delayMinutes,3);
 assert.equal(js[0].legs[0].departure,'2026-11-16T06:40:00.000Z');
});

test('marches d’approche et finale ajoutées ; Réalisable avec 15 min de marge',async()=>{
 const task={label:'Aller',from:HOME,to:MISSION,latestArrival:at(9,0)};
 const j={source:'GTFS',sources:['GTFS'],legs:[bus(at(8,0),at(8,30),STOP1,STOP2)]};
 const x=H.assess(await H.completeWalks(j,task,fakeRouter()),task);
 assert.equal(x.legs.length,3);assert.equal(x.legs[0].kind,'walk');assert.equal(x.legs[2].kind,'walk');
 assert.ok(x.slackMinutes>=15,'avance '+x.slackMinutes);assert.equal(x.feasible,true);assert.equal(x.status,'Réalisable');
});

test('marches calculées conservées si les raccordements GPS restent non confirmés',async()=>{
 const task={label:'Aller',from:HOME,to:MISSION,latestArrival:at(9,0),walkMaxMeters:3000};
 const j={source:'TER',sources:['TER'],legs:[bus(at(8,0),at(8,30),STOP1,STOP2)]};
 const router={route:async(a,b)=>{
  const d=H.meters(a,b)*1.3;
  return {status:'calculated',distanceMeters:d,durationSeconds:Math.round(d/1.2),geometry:[a,b],from:a,to:b,endpointsMatched:false};
 }};
 const result=H.assess(await H.completeWalks(j,task,router),task);
 assert.equal(result.legs.length,3,'les deux marches restent affichées autour du TER');
 assert.ok(result.walkMeters<=3000,'la marche cumulée doit rester sous 3 km');
 assert.equal(result.feasible,false,'un raccordement GPS non confirmé interdit le statut réalisable');
 assert.equal(result.status,'Transport non confirmé');
 assert.match(result.statusDetail,/positions GPS de marche non vérifiées/);
});

test('fenêtre de prise en charge : avance calculée depuis 09:00 et non depuis la fin 11:50',()=>{
 const task={label:'Aller',from:HOME,to:MISSION,windowKind:'arrival',windowStartMs:Date.parse(at(9,0)),windowEndMs:Date.parse(at(11,50)),latestArrival:at(11,50),marginMinutes:5};
 const journey={source:'TER',sources:['TER'],missing:[],legs:[bus(at(8,0),at(8,30),HOME,MISSION,{line:'TEST'})]};
 const result=H.assess(journey,task);
 assert.equal(result.slackMinutes,30,'30 minutes d’avance sur le début du créneau à 09:00');
 assert.equal(result.feasible,true);
});

test('marge insuffisante ou marche impossible => Transport non confirmé avec raison',async()=>{
 // 28/11/2026 : plancher abaissé de 15 à 5 min (marginFor) — écart resserré (~3 min de marge réelle une fois
 // la marche finale décomptée, toujours insuffisant) au lieu de ~6 min (qui serait désormais réalisable).
 const task={label:'Aller',from:HOME,to:MISSION,latestArrival:at(8,37)};
 const j={source:'GTFS',sources:['GTFS'],legs:[bus(at(8,0),at(8,30),STOP1,STOP2)]};
 const x=H.assess(await H.completeWalks(j,task,fakeRouter()),task);
 assert.equal(x.feasible,false);assert.match(x.statusDetail,/marge insuffisante/);
 const y=H.assess(await H.completeWalks(j,{...task,latestArrival:at(10,0)},fakeRouter({fail:true})),task);
 assert.equal(y.feasible,false);assert.match(y.statusDetail,/non calculée/);
});

test('marge plancher de 5 min pour toutes les missions (28/11/2026 : remplace le plancher de 15 min, qui ne descendait à 5 min que si GPS exact confirmé et autorisé)',()=>{
 assert.equal(H.marginFor({}),5);
 assert.equal(H.marginFor({exactTarget:true}),5);
 assert.equal(H.marginFor({exactTarget:true,allowShortMargin:true}),5);
 assert.equal(H.marginFor({marginMinutes:30}),30);
});

test('correspondance : marche réelle recalculée, trop courte signalée',async()=>{
 const S3={lat:45.9500,lon:6.1200},S4={lat:45.9540,lon:6.1200};// ~445 m
 const task={label:'Jonction',from:STOP1,to:MISSION,earliestDeparture:at(7,50),latestArrival:at(10,0)};
 const j={source:'t',sources:['t'],legs:[bus(at(8,0),at(8,20),STOP1,S3,{toName:'Gare'}),bus(at(8,22),at(8,40),S4,STOP2,{fromName:'Gare routière'})]};
 const x=H.assess(await H.completeWalks(j,task,fakeRouter()),task);
 assert.equal(x.feasible,false);assert.match(x.statusDetail,/correspondance trop courte/);
 assert.ok(x.legs.some(l=>l.kind==='walk'&&l.from==='Gare'));
});

test('trajet à pied : proposé ≤ 3 km de marche réelle, refusé si le chemin réel dépasse le seuil',async()=>{
 const near={lat:45.9200,lon:6.1200};// 2,2 km à vol d’oiseau
 const task={label:'Aller',from:HOME,to:near,latestArrival:at(9,0)};
 const ok=await H.walkOnly(task,fakeRouter({factor:1.2}),3);
 assert.ok(ok&&ok.walkOnly);const x=H.assess(ok,task);assert.equal(x.feasible,true);assert.equal(x.price.label,'Gratuit (à pied)');
 assert.equal(await H.walkOnly(task,fakeRouter({factor:1.5}),3),null,'3,3 km réels > 3 km');
 assert.equal(await H.walkOnly(task,fakeRouter(),2),null,'seuil configurable');
 const far=fakeRouter();assert.equal(await H.walkOnly({...task,to:STOP2},far,3),null);assert.equal(far.calls.length,0,'pas de requête inutile');
});

// 27/11/2026 (Laurent : « terminer tous les trajets de marche piétons devant le terminal de l'aéroport de
// Genève côté Suisse » — on ne peut pas marcher jusqu'au parking P21 en passant par la route douanière,
// réservée aux voitures) : toute marche (calculée directement, pas via un arrêt de transport) touchant le
// point GPS de P21 (secteur France) doit s'arrêter/démarrer devant le terminal, jamais au point GPS réel du
// parking.
const P21_GPS={lat:46.237722,lon:6.117667},TERMINAL_GENEVE={lat:46.230837,lon:6.109664};
const FERNEY={lat:46.2250,lon:6.1097};// adresse quelconque proche, hors zone P21 (~650 m du terminal)

test('walkOnly : marche vers/depuis P21 (secteur France) s’arrête devant le terminal, pas au parking',async()=>{
 const versP21=fakeRouter();
 const j1=await H.walkOnly({label:'Aller',from:FERNEY,to:P21_GPS,latestArrival:at(9,0)},versP21,3);
 assert.ok(j1,'marche calculée (distance réduite au terminal, pas au parking)');
 assert.deepEqual(versP21.calls[0][1],TERMINAL_GENEVE,'destination = terminal, jamais le point GPS du parking');
 const depuisP21=fakeRouter();
 const j2=await H.walkOnly({label:'Retour',from:P21_GPS,to:FERNEY,latestArrival:at(9,0)},depuisP21,3);
 assert.ok(j2);
 assert.deepEqual(depuisP21.calls[0][0],TERMINAL_GENEVE,'origine = terminal, jamais le point GPS du parking');
});

test('completeWalks : approche/sortie vers P21 s’arrêtent devant le terminal (jamais la voiture, qui n’est pas concernée)',async()=>{
 const STOP_ARRIVEE={lat:46.1800,lon:6.1000};
 const sortie=fakeRouter();
 const j1={source:'GTFS',sources:['GTFS'],legs:[bus(at(8,0),at(8,30),STOP1,STOP_ARRIVEE)]};
 const x1=await H.completeWalks(j1,{label:'Aller',from:HOME,to:P21_GPS,latestArrival:at(9,30)},sortie);
 const lastWalk=x1.legs.at(-1);
 assert.equal(lastWalk.kind,'walk');
 assert.deepEqual(sortie.calls.at(-1)[1],TERMINAL_GENEVE,'dernière marche arrêtée au terminal, pas au parking P21');
 const approche=fakeRouter();
 const j2={source:'GTFS',sources:['GTFS'],legs:[bus(at(8,0),at(8,30),STOP_ARRIVEE,STOP2)]};
 const x2=await H.completeWalks(j2,{label:'Retour',from:P21_GPS,to:MISSION,latestArrival:at(9,30)},approche);
 const firstWalk=x2.legs[0];
 assert.equal(firstWalk.kind,'walk');
 assert.deepEqual(approche.calls[0][0],TERMINAL_GENEVE,'première marche partie du terminal, pas du parking P21');
});

test('tarifs : EUR et CHF séparés, jamais convertis ; tarif manquant => Prix à confirmer + source',()=>{
 const mk=legs=>({legs});
 const p=H.priceOf(mk([{kind:'transit',provider:'TPG',fare:{amount:3,currency:'CHF',source:'tpg.ch'}},{kind:'transit',provider:'TAC',fare:{amount:1.6,currency:'EUR',source:'tac'}}]));
 assert.equal(p.status,'verified');assert.equal(p.label,'1,60 € + 3,00 CHF');
 const q=H.priceOf(mk([{kind:'transit',provider:'SNCF',line:'TER'}]));
 assert.equal(q.status,'unknown');assert.equal(q.label,'Prix à confirmer');assert.deepEqual(q.missingSources,['SNCF TER']);
 const r=H.priceOf(mk([{kind:'transit',provider:'X',fare:{amount:2,currency:'USD',source:'?'}}]));assert.equal(r.status,'unknown');
});

test('classement : moins cher / compromis / plus rapide, fusion des doublons entre moteurs',()=>{
 const base=(dep,arr,fare,src)=>H.assess({source:src,sources:[src],legs:[bus(dep,arr,STOP1,STOP2,{line:'X',fare})],missing:[]},{latestArrival:at(10,0)});
 const cheap=base(at(8,0),at(9,30),{amount:2,currency:'EUR',source:'grille'},'GTFS');
 const fast=base(at(8,0),at(8,30),null,'TripGo');
 const dupFast=base(at(8,0),at(8,30),null,'Suisse');
 const r=H.rank([cheap,fast,dupFast]);
 assert.equal(r.total,2);
 const labels=Object.fromEntries(r.picks.flatMap(p=>p.labels.map(l=>[l,p.journey])));
 assert.equal(labels['Moins cher'].price.label,'2,00 €');
 assert.equal(labels['Plus rapide'].durationMinutes,30);
 assert.deepEqual(labels['Plus rapide'].sources.sort(),['Suisse','TripGo']);
 assert.ok(labels['Meilleur compromis']);
});

test('session : moteurs en parallèle, ingestion GTFS, erreurs et moteurs ignorés visibles',async()=>{
 const updates=[];
 const providers={
  ok:{name:'Moteur A',enabled:()=>true,run:async()=>[{source:'A',sources:['A'],legs:[bus(at(8,0),at(8,30),STOP1,STOP2)]}]},
  ko:{name:'Moteur B',enabled:()=>true,run:async()=>{throw new Error('HTTP 503');}},
  off:{name:'TripGo',enabled:()=>false,disabledReason:'clé TripGo absente'}
 };
 const s=H.createSession({tasks:[{label:'Aller',from:HOME,to:MISSION,latestArrival:at(9,30)}],providers,router:fakeRouter(),onUpdate:(l,v)=>updates.push(v)});
 await s.ingest('Aller','GTFS',H.fromGTFS([{network:'Sibra',line:'5',departure:at(8,5),arrival:at(8,35),originStop:{name:'A',...STOP1},destinationStop:{name:'B',...STOP2}}]));
 await new Promise(r=>setTimeout(r,20));
 const v=s.view('Aller');
 assert.equal(v.done,true);assert.equal(v.total,2);
 assert.equal(v.errors['Moteur B'],'HTTP 503');assert.equal(v.skipped.TripGo,'clé TripGo absente');
 assert.ok(v.picks.length>=1&&v.picks.every(p=>p.journey.feasible));
 s.dispose();
});

test('fenêtres de requête : aller en heure d’arrivée (limite − marge), retour en heure de départ',()=>{
 // 28/11/2026 : plancher de marge abaissé de 15 à 5 min (marginFor).
 assert.deepEqual(H.queryWindow({latestArrival:at(9,0)}),{when:at(8,55),arriveBy:true});
 assert.deepEqual(H.queryWindow({earliestDeparture:at(17,0),latestArrival:at(19,0)}),{when:at(18,55),arriveBy:true});
 assert.equal(H.inSwissArea({lat:46.19,lon:6.23}),true,'Annemasse');
 assert.equal(H.inSwissArea({lat:45.76,lon:4.84}),false,'Lyon');
 assert.equal(H.inSwissArea({lat:45.90,lon:6.12}),false,'Annecy');
 assert.equal(H.inSwissArea({lat:46.106,lon:7.079}),true,'Martigny (Valais)');
 assert.equal(H.inSwissArea({lat:46.005,lon:8.951}),true,'Lugano (Tessin)');
 assert.equal(H.inSwissArea({lat:45.19,lon:5.72}),false,'Grenoble');
});

test('moteur trop lent : délai borné, les autres résultats restent affichés ; courses annulées écartées',async()=>{
 const providers={
  slow:{name:'Lent',enabled:()=>true,run:()=>new Promise(()=>{})},
  ok:{name:'Rapide',enabled:()=>true,run:async()=>[
   {source:'R',sources:['R'],legs:[bus(at(8,0),at(8,30),STOP1,STOP2)]},
   {source:'R',sources:['R'],legs:[{...bus(at(8,10),at(8,40),STOP1,STOP2,{line:'Z'}),cancelled:true}]}]}
 };
 const s=H.createSession({tasks:[{label:'Aller',from:HOME,to:MISSION,latestArrival:at(9,30)}],providers,router:fakeRouter(),timeoutMs:50});
 await new Promise(r=>setTimeout(r,120));
 const v=s.view('Aller');
 assert.equal(v.done,true);assert.match(v.errors.Lent,/délai fournisseur dépassé/);
 assert.equal(v.total,1);s.dispose();
});

test('23/12/2026 (Laurent : « je ne veux plus cliquer deux fois de suite sur rechercher ») : un moteur qui ne répond pas dans son délai est relancé automatiquement en arrière-plan, sans action de l’utilisateur, et son résultat finit par apparaître',async()=>{
 let calls=0;
 const providers={
  flaky:{name:'Flaky',enabled:()=>true,run:()=>{
   calls++;
   // Premier appel : ne répond jamais (déclenche le timeout de 50 ms) ; deuxième appel (relance auto),
   // quelques ms plus tard : répond avec succès — jamais sollicité par un second clic de l'utilisateur.
   if(calls===1)return new Promise(()=>{});
   return new Promise(resolve=>setTimeout(()=>resolve([{source:'R',sources:['R'],legs:[bus(at(8,0),at(8,30),STOP1,STOP2)]}]),10));
  }}
 };
 const s=H.createSession({tasks:[{label:'Aller',from:HOME,to:MISSION,latestArrival:at(9,30)}],providers,router:fakeRouter(),timeoutMs:50});
 // Juste après le premier timeout (~50 ms), avant que la relance (10 ms) n'ait eu le temps de répondre :
 // la relance vient d'être déclenchée toute seule, rien n'a encore été cliqué.
 await new Promise(r=>setTimeout(r,60));
 assert.equal(calls,2,'le moteur doit avoir été rappelé automatiquement une fois, sans second clic');
 assert.equal(s.view('Aller').done,false,'la relance en cours doit garder la recherche « en cours », pas en échec');
 // Laisser la relance se propager.
 await new Promise(r=>setTimeout(r,30));
 const v=s.view('Aller');
 assert.equal(v.done,true);
 assert.equal(v.total,1,'le trajet obtenu par la relance automatique doit apparaître, sans second appui sur Actualiser');
 assert.equal(v.errors.Flaky,undefined,'un échec résolu par la relance automatique ne doit pas rester affiché');
 s.dispose();
});

test('23/12/2026 : la relance automatique ne se déclenche qu’une seule fois par moteur (pas de boucle infinie si le second essai échoue aussi)',async()=>{
 let calls=0;
 const providers={flaky:{name:'Flaky',enabled:()=>true,run:()=>{calls++;return new Promise(()=>{});}}};
 const s=H.createSession({tasks:[{label:'Aller',from:HOME,to:MISSION,latestArrival:at(9,30)}],providers,router:fakeRouter(),timeoutMs:30});
 await new Promise(r=>setTimeout(r,150));
 assert.equal(calls,2,'exactement un essai initial + une relance, jamais plus');
 const v=s.view('Aller');
 assert.equal(v.done,true);
 assert.match(v.errors.Flaky,/délai fournisseur dépassé/);
 s.dispose();
});

test('23/12/2026 (Laurent, Sallanches 24/12 : « il y a des trains », « trouve la solution ») : plusieurs trains candidats arrivant à des heures différentes à la même gare partagent un seul calcul de bus local de substitution au lieu d’en déclencher un par train',async()=>{
 const FARSTOP={lat:45.9920,lon:6.1600};
 const trainTimes=[[4,54],[5,24],[5,54],[6,37],[7,9]];
 let localCalls=0;
 const providers={
  train:{name:'SNCF',enabled:()=>true,run:async()=>trainTimes.map(([h,m])=>({
   source:'SNCF',sources:['SNCF'],
   legs:[{...bus(at(Math.max(0,h-1),30),at(h,m),HOME,FARSTOP,{provider:'SNCF',line:'TER'}),mode:'Train'}]
  }))},
  local_test:{name:'Réseau local test',enabled:()=>true,run:async()=>{
   localCalls++;
   return trainTimes.map(([h,m])=>{
    const total=h*60+m+5,dHour=Math.floor(total/60),dMinute=total%60,
     arrTotal=total+20,aHour=Math.floor(arrTotal/60),aMinute=arrTotal%60;
    return {source:'Réseau local test',sources:['Réseau local test'],
     legs:[bus(at(dHour,dMinute),at(aHour,aMinute),FARSTOP,MISSION,{provider:'Réseau local test',line:'L'})]};
   });
  }}
 };
 const task={label:'Aller',from:HOME,to:MISSION,latestArrival:at(9,30),walkMaxMeters:3000};
 let finished;
 const done=new Promise(resolve=>{finished=resolve;});
 const s=H.createSession({tasks:[task],providers,router:fakeRouter({fail:true}),onUpdate:(label,view)=>{if(label==='Aller'&&view.done)finished();}});
 await Promise.race([done,new Promise((_,reject)=>setTimeout(()=>reject(Error('timeout substitution partagée')),5000))]);
 const v=s.view('Aller');
 assert.ok(v.total>=1,'au moins un trajet train doit avoir été reçu');
 assert.ok(localCalls<=2,
  'la fenêtre élargie (jour entier côté départ, échéance de toute la mission côté arrivée) doit permettre à anyLocalBus.run() de mettre en cache un seul calcul partagé pour les '+trainTimes.length+' trains de la même matinée, au lieu d’un calcul par train : '+localCalls+' appel(s) au moteur local');
 const withTrain=v.others.concat(v.picks.map(p=>p.journey)).filter(j=>j.legs.some(l=>l.mode==='Train'));
 assert.ok(withTrain.length>=1,'au moins un trajet basé sur un train doit rester présent, correspondance comprise, pas seulement les trains sans correspondance');
 assert.ok(withTrain.some(j=>j.legs.some(l=>l.provider==='Réseau local test')),'la correspondance en bus local doit avoir été effectivement rattachée à au moins un trajet train');
 s.dispose();
});

test('fenêtre large : Correspondances/national GTFS ne sont appelés qu’une fois par label, pas une fois par variante d’heure (23/11/2026 : « 4 ou 5 minutes » — ces moteurs parcourent déjà toute la fenêtre en un seul appel, contrairement aux moteurs classiques)',async()=>{
 const calls={ok:0,corr:0,sncf:0};
 const providers={
  ok:{name:'Classique',enabled:()=>true,run:async()=>{calls.ok++;return [];}},
  local_correspondances:{name:'Correspondances entre réseaux (GTFS)',enabled:()=>true,run:async()=>{calls.corr++;return [];}},
  national_sncf:{name:'SNCF GTFS',enabled:()=>true,run:async()=>{calls.sncf++;return [];}}
 };
 // Fenêtre d'arrivée large (7h00 → 19h30, arrivée au plus tard 20h00) : déclenche les 4 variantes
 // (tâche principale + avant-ouverture + 2 variantes de milieu de journée, voir launch()).
 const windowStartMs=Date.parse(at(7,0)),windowEndMs=Date.parse(at(19,30));
 const task={label:'Aller',from:HOME,to:MISSION,latestArrival:at(20,0),windowKind:'arrival',windowStartMs,windowEndMs};
 const s=H.createSession({tasks:[task],providers,router:fakeRouter()});
 await new Promise(r=>setTimeout(r,20));
 assert.equal(calls.ok,4,'le moteur classique doit être relancé pour chaque variante d’heure');
 assert.equal(calls.corr,1,'les correspondances ne doivent être calculées qu’une seule fois, pas une fois par variante');
 assert.equal(calls.sncf,1,'la recherche nationale SNCF ne doit être lancée qu’une seule fois, pas une fois par variante');
 s.dispose();
});

test('Annecy → Annemasse : une fenêtre 09:00–11:36 lance aussi la recherche avant ouverture pour conserver le TER 08:10',async()=>{
 const calls={targets:[],corr:0,sncf:0};
 const providers={
  ok:{name:'Moteur classique',enabled:()=>true,run:async task=>{calls.targets.push(task.latestArrival);return [];}},
  local_correspondances:{name:'Correspondances entre réseaux (GTFS)',enabled:()=>true,run:async()=>{calls.corr++;return [];}},
  national_sncf:{name:'SNCF GTFS',enabled:()=>true,run:async()=>{calls.sncf++;return [];}}
 };
 const windowStartMs=Date.parse(at(9,0)),windowEndMs=Date.parse(at(11,30));
 const task={label:'Aller',from:HOME,to:MISSION,latestArrival:at(11,36),windowKind:'arrival',windowStartMs,windowEndMs};
 const s=H.createSession({tasks:[task],providers,router:fakeRouter()});
 await new Promise(r=>setTimeout(r,30));
 assert.equal(calls.targets.length,2,'la recherche principale et la recherche avant ouverture doivent toutes deux être lancées');
 assert.ok(calls.targets.includes(at(9,0)),'le second appel doit chercher les arrivées avant 09:00, notamment le TER Annecy 07:10 → Annemasse 08:10');
 assert.equal(calls.corr,1,'le moteur GTFS fédéré ne doit pas être dupliqué');
 assert.equal(calls.sncf,1,'le moteur SNCF national ne doit pas être dupliqué');
 s.dispose();
});

test('tarif Y51 officiel appliqué via la grille du dépôt (zones prouvées) ; autre ligne => Prix à confirmer',()=>{
 globalThis.CPTY51Fares=require('../transport-y51-fares.js');
 const Grids=require('../transport-fare-grids.js');
 const data=require('./fixtures/y51-tariff-reference-2026-10-31.json');
 const pin=name=>{const s=data.stops.find(x=>x[4]===name);return {stopId:s[0],lat:s[1],lon:s[2],name:s[4]};};
 const a=pin('Gare Routiere'),b=pin('Ecole Saint-François');
 const raw={networkId:'oura-haute-savoie',line:'Y51',tripId:'t1',from:a.stopId,to:b.stopId,departure:'2026-11-16T10:00:00+01:00',arrival:'2026-11-16T11:30:00+01:00'};
 raw.fareScopePath={...raw,stops:[a,b]};
 const [j]=H.fromGTFS([{...raw,network:'Cars Région 74',originStop:{...a},destinationStop:{...b}}]);
 const p=H.priceOf(j,Grids.fareFor);
 assert.equal(p.status,'verified');assert.equal(p.amounts.EUR,8.9);assert.match(p.sources[0],/grille officielle AURA/);
 const [k]=H.fromGTFS([{...raw,line:'Y62',fareScopePath:{...raw.fareScopePath,line:'Y62'},originStop:{...a},destinationStop:{...b}}]);
 assert.equal(H.priceOf(k,Grids.fareFor).status,'unknown');
 delete globalThis.CPTY51Fares;
});

test('Sibra : 2,00 € officiel (CGV 01/07/2026), correspondance dans l’heure non repayée, hors période => à confirmer',()=>{
 const Grids=require('../transport-fare-grids.js');
 const sib=(dep,arr,line)=>({kind:'transit',mode:'Bus',provider:'Sibra',line,departure:dep,arrival:arr});
 const one=H.priceOf({legs:[sib(at(8,0),at(8,20),'1'),sib(at(8,30),at(8,50),'6')]},Grids.fareFor);
 assert.equal(one.status,'verified');assert.equal(one.label,'2,00 €');
 const two=H.priceOf({legs:[sib(at(8,0),at(8,50),'1'),sib(at(9,5),at(9,20),'6')]},Grids.fareFor);
 assert.equal(two.label,'4,00 €','nouvelle montée après 1 h');
 const old=H.priceOf({legs:[sib('2026-06-15T08:00:00.000Z','2026-06-15T08:20:00.000Z','1')]},Grids.fareFor);
 assert.equal(old.status,'unknown','avant le 01/07/2026 : pas de prix');
 assert.equal(H.priceOf({legs:[{...sib(at(8,0),at(8,20),'1'),provider:'Sibra Express Lyon'}]},Grids.fareFor).status,'unknown','nom exact requis');
 assert.equal(H.priceOf({legs:[{...sib(at(8,0),at(8,20),'1'),mode:'Train'}]},Grids.fareFor).status,'unknown','mode incompatible');
});

test('chaîne Suisse complète : plan() au format documenté (x = lat, y = lon, +0100) → hub → marches → Réalisable',async()=>{
 const S=require('../swiss-transport-api.js');
 const st=(name,lat,lon)=>({name,coordinate:{type:'WGS84',x:lat,y:lon}});
 const body={connections:[{from:{departure:'2026-11-16T07:40:00+0100',station:st('Annemasse',46.1993,6.2366)},to:{arrival:'2026-11-16T07:55:00+0100',station:st('Genève-Eaux-Vives',46.2003,6.1662)},
  sections:[{walk:{duration:null},departure:{station:null,location:{coordinate:{x:46.1980,y:6.2390}}},arrival:{station:st('Annemasse',46.1993,6.2366)}},
   {journey:{category:'SL',number:'2',operator:'SNCF'},departure:{station:st('Annemasse',46.1993,6.2366),departure:'2026-11-16T07:40:00+0100',delay:2},arrival:{station:st('Genève-Eaux-Vives',46.2003,6.1662),arrival:'2026-11-16T07:55:00+0100'}}]}]};
 let url='';const res=await S.plan({from:{lat:46.1980,lon:6.2390},to:{lat:46.2010,lon:6.1640},when:'2026-11-16T07:30:00+01:00',fetcher:async u=>{url=u;return {ok:true,json:async()=>body};}});
 assert.match(url,/from=46\.198%2C6\.239/);
 const [j]=H.fromSwiss(res);
 assert.equal(j.legs.length,1);assert.deepEqual(j.legs[0].fromPoint,{lat:46.1993,lon:6.2366});assert.equal(j.legs[0].delayMinutes,2);
 assert.equal(j.legs[0].line,'SL 2');
 const task={label:'Aller',from:{lat:46.1980,lon:6.2390},to:{lat:46.2010,lon:6.1640},latestArrival:at(8,30)};
 const x=H.assess(await H.completeWalks(j,task,fakeRouter()),task);
 assert.equal(x.legs[0].kind,'walk');assert.equal(x.legs.at(-1).kind,'walk');
 assert.equal(x.feasible,true,x.statusDetail);assert.equal(x.price.status,'unknown');assert.match(x.price.missingSources[0],/SNCF/);
});

test('M réso : 2,00 € officiel au 01/09/2026, une seule fois dans l’heure, sur les vrais noms Mobilités M et GTFS',()=>{
 const Grids=require('../transport-fare-grids.js');
 const its=mFixture.response.plan.itineraries.map(it=>R.parseItinerary({...it,numberOfTransfers:it.transfers,legs:it.legs.map(l=>({...l,route:{shortName:l.routeShortName||''}}))}));
 // La réponse réelle date du 30/10/2026 : après le 01/09/2026, donc prix applicable.
 const js=H.fromRegional(its);
 const p=H.priceOf(js[0],Grids.fareFor);
 assert.equal(js[0].legs.filter(l=>l.kind!=='walk').length,2,'C1 puis 80');
 assert.equal(p.status,'verified');assert.equal(p.label,'2,00 €','correspondance C1 → 80 dans l’heure : un seul titre');
 for(const name of ['M Réso — Métropole grenobloise','M Réso — Grésivaudan','M réso'])
  assert.equal(Grids.fareFor({kind:'transit',mode:'Bus',provider:name,departure:'2026-11-16T08:00:00.000Z'}).amount,2);
 assert.equal(Grids.fareFor({kind:'transit',mode:'Bus',provider:'M Réso — Métropole grenobloise',departure:'2026-08-15T08:00:00.000Z'}),null,'avant la grille');
 assert.equal(Grids.fareFor({kind:'transit',mode:'Train',provider:'M réso',departure:'2026-11-16T08:00:00.000Z'}),null,'TER exclu');
});

test('Ondéa : 1,70 € au 01/07/2026 sur les lignes régulières, lignes de car ≥ 100 exclues',()=>{
 const Grids=require('../transport-fare-grids.js');
 const leg=(line,day='2026-11-16')=>({kind:'transit',mode:'Bus',provider:'Ondéa Aix-les-Bains',line,departure:day+'T08:00:00.000Z'});
 assert.equal(Grids.fareFor(leg('2')).amount,1.7);
 assert.equal(Grids.fareFor(leg('DIM')).amount,1.7);
 assert.equal(Grids.fareFor(leg('104')),null,'ligne de proximité exclue');
 assert.equal(Grids.fareFor(leg('205')),null);
 assert.equal(Grids.fareFor(leg('2','2026-06-15')),null,'avant la grille 2026');
});

test('performance : doublons entre moteurs et trajets hors délai sans calcul de marche ; quota compté en couples d’arrêts ; affichage progressif',async()=>{
 const router=fakeRouter();const updates=[];
 const mk=(h,m,line='X')=>({source:'A',sources:['A'],legs:[bus(at(h,m),at(h,m+20),STOP1,STOP2,{line})]});
 const many=[];for(let i=0;i<12;i++)many.push(mk(7,i*2,'L'+i));// 12 trajets distincts, tous à l'heure
 const late=mk(9,10,'TARD');// arrive 9:30 > 9:30-15
 const providers={
  a:{name:'A',enabled:()=>true,run:async()=>[...many,{...mk(7,0,'L0'),source:'A2',sources:['A2']},late]},
  b:{name:'B',enabled:()=>true,run:async()=>new Promise(r=>setTimeout(()=>r([{...mk(7,0,'L0'),source:'B',sources:['B']}]),30))}
 };
 const s=H.createSession({tasks:[{label:'Aller',from:HOME,to:MISSION,latestArrival:at(9,30)}],providers,router:H.cachedRouter(router),onUpdate:(l,v)=>updates.push(v.total)});
 await new Promise(r=>setTimeout(r,150));
 const v=s.view('Aller');
 assert.equal(v.done,true);assert.equal(v.total,13,'12 + tardif (doublon B fusionné ; marge insuffisante mais toujours affiché)');
 // Arrêts identiques : avec le cache de marches (comme dans l'application), 12 trajets ne coûtent que 2 requêtes réelles.
 assert.ok(router.calls.length<=3,'appels marche réels : '+router.calls.length);
 const all=[...v.picks.map(p=>p.journey),...v.others];
 assert.ok(all.some(j=>j.sources.includes('A')&&j.sources.includes('A2')&&j.sources.includes('B')),'doublons fusionnés avec les trois sources');
 // 14/11/2026 : les 12 trajets partagent les deux mêmes arrêts → tous reçoivent leurs marches (2 couples de points).
 assert.ok(!all.some(j=>/quota/.test(j.statusDetail)),'mêmes arrêts : aucun trajet laissé sans marche');
 assert.ok(all.some(j=>j.legs[0].line==='TARD'&&/marge insuffisante|arrivée après/.test(j.statusDetail)));
 assert.ok(updates.length>=2,'mises à jour progressives (regroupées par 350 ms) : '+updates.length);
 s.dispose();
});

test('détour manifestement excessif écarté ; détour ferroviaire normal et GPS absent conservés',()=>{
 const task={from:{lat:45.9017,lon:6.1219},to:{lat:46.2102,lon:6.1424}}; // Annecy → Genève, 35 km directs
 const leg=(a,b)=>({mode:'Car',fromPoint:a,toPoint:b});
 const ANNECY={lat:45.9017,lon:6.1219},GENEVE={lat:46.2102,lon:6.1424},STE={lat:45.4434,lon:4.3997},ROCHE={lat:46.0667,lon:6.3117};
 assert.equal(H.excessiveDetour({legs:[leg(ANNECY,STE),leg(STE,GENEVE)]},task),true,'Annecy → Saint-Étienne → Genève');
 assert.equal(H.excessiveDetour({legs:[leg(ANNECY,ROCHE),leg(ROCHE,GENEVE)]},task),false,'par La Roche-sur-Foron');
 assert.equal(H.excessiveDetour({legs:[leg(ANNECY,GENEVE)]},task),false);
 assert.equal(H.excessiveDetour({legs:[{mode:'Car'}]},task),false,'sans GPS : conservé');
});

test('trois niveaux : horaire GTFS complet = « Horaire programmé », jamais « Réalisable » ni confondu avec un trajet incomplet',()=>{
 const task={from:STOP1,to:STOP2,latestArrival:at(9,30)};
 const ok={source:'A',sources:['A'],legs:[bus(at(7,0),at(7,20),STOP1,STOP2,{line:'L'})]};
 const sched=H.assess({...ok,missing:['horaire GTFS local non confirmé en temps réel']},task,null);
 assert.equal(sched.feasible,false);assert.equal(sched.scheduled,true);assert.match(sched.status,/Horaire prévu/);assert.doesNotMatch(sched.status,/Réalisable/);
 const national=H.assess({...ok,missing:['horaire GTFS non confirmé en temps réel','prix commercial et disponibilité non vérifiés']},task,null);
 assert.equal(national.scheduled,true);
 const broken=H.assess({...ok,missing:['horaire GTFS local non confirmé en temps réel','marche jusqu’à l’adresse exacte d’arrivée non calculée']},task,null);
 assert.equal(broken.scheduled,false);assert.equal(broken.status,'Transport non confirmé');
 // 28/11/2026 : plancher de marge abaissé de 15 à 5 min (marginFor) — arrivée resserrée à 9h26 (4 min de marge,
 // toujours insuffisant) au lieu de 9h25 (5 min, qui serait désormais tout juste suffisant).
 const late=H.assess({...ok,legs:[bus(at(9,10),at(9,26),STOP1,STOP2,{line:'L'})],missing:['horaire GTFS local non confirmé en temps réel']},task,null);
 assert.equal(late.scheduled,false,'marge insuffisante : non confirmé');
 const full=H.assess({...ok,missing:[]},task,null);assert.equal(full.feasible,true);assert.equal(full.scheduled,false);
 const r=H.rank([broken,sched,full]);assert.equal(r.picks[0].journey.feasible,true);
 const r2=H.rank([broken,sched]);assert.equal(r2.picks.find(p=>p.labels.includes('Plus rapide')).journey.scheduled,true,'programmé classé avant non confirmé');
});

test('correspondance GTFS : ≥ 10 min programmées = réserve à confirmer ; plus courte = bloquante',()=>{
 const A={stop_name:'A',lat:45.90,lon:6.12},T={stop_name:'T',lat:45.80,lon:6.00},B={stop_name:'B',lat:45.76,lon:4.86};
 const row=(arr1,dep2)=>({operator:'sncf',date:'2026-11-16',originStop:A,destinationStop:B,transferStop:T,departure:'08:00',arrival:'10:00',
  legs:[{line:'K1',departure:'08:00',arrival:arr1},{line:'K2',departure:dep2,arrival:'10:00'}]});
 const long=H.fromNationalGTFS([row('08:40','08:55')],'sncf')[0],short=H.fromNationalGTFS([row('08:40','08:44')],'sncf')[0];
 assert.ok(long.missing.includes('correspondance programmée non confirmée en temps réel'));
 assert.ok(short.missing.includes('correspondance GTFS non confirmée'));
 const task={from:{lat:A.lat,lon:A.lon},to:{lat:B.lat,lon:B.lon},earliestDeparture:'2026-11-16T06:00:00Z'};
 assert.equal(H.assess(long,task,null).scheduled,true);assert.equal(H.assess(short,task,null).scheduled,false);
});

test('classement : un horaire programmé plus rapide passe devant un réalisable plus lent ; à égalité le réalisable gagne',()=>{
 const task={from:STOP1,to:STOP2,latestArrival:at(9,30)};
 const slow=H.assess({source:'A',sources:['A'],legs:[bus(at(7,0),at(7,40),STOP1,STOP2,{line:'LENT'})],missing:[]},task,null);
 const fast=H.assess({source:'B',sources:['B'],legs:[bus(at(7,5),at(7,17),STOP1,STOP2,{line:'RAPIDE'})],missing:['horaire GTFS local non confirmé en temps réel']},task,null);
 const same=H.assess({source:'C',sources:['C'],legs:[bus(at(7,10),at(7,50),STOP1,STOP2,{line:'EGAL'})],missing:['horaire GTFS local non confirmé en temps réel']},task,null);
 const broken=H.assess({source:'D',sources:['D'],legs:[bus(at(7,0),at(7,5),STOP1,STOP2,{line:'KO'})],missing:['marche jusqu’à l’adresse exacte d’arrivée non calculée']},task,null);
 assert.equal(slow.feasible,true);assert.equal(fast.scheduled,true);
 const pick=(list,label)=>H.rank(list).picks.find(p=>p.labels.includes(label)).journey.legs[0].line;
 assert.equal(pick([slow,fast,broken],'Plus rapide'),'RAPIDE');
 assert.equal(pick([slow,same,broken],'Plus rapide'),'LENT','durée égale : le réalisable passe devant');
 assert.equal(pick([broken,same],'Plus rapide'),'EGAL','un trajet incomplet ne passe jamais devant');
});

test('titre combiné officiel : 272 Parcours + zone 10 compté une fois, tram genevois non repayé',()=>{
 const G=require('../transport-fare-grids.js'),id=(c,z)=>'FR:'+c+':ZE:'+z+':HAUTExSAVOIE';
 const car={kind:'ride',mode:'Bus',provider:'Cars Région Haute-Savoie',line:'272',departure:'2027-01-15T08:00:00+01:00',arrival:'2027-01-15T09:00:00+01:00',gtfsRaw:{from:id('74010','57539'),to:id('6628','58921')}};
 const tram={kind:'ride',mode:'Tram',provider:'TPG',line:'T 12',from:'Lancy-Bachet, gare',to:'Genève, Bel-Air',departure:'2027-01-15T09:05:00+01:00',arrival:'2027-01-15T09:20:00+01:00'};
 const alone=H.priceOf({legs:[car]},G.fareFor);assert.deepEqual(alone.amounts,{EUR:11.30});
 const both=H.priceOf({legs:[car,tram]},G.fareFor);assert.equal(both.status,'verified');assert.deepEqual(both.amounts,{EUR:14.60});
 const b80={kind:'ride',mode:'Bus',provider:'TPG',line:'B 80',from:'Saint-Julien, centre',to:'Lancy-Bachet, gare',departure:'2027-01-15T08:30:00+01:00',arrival:'2027-01-15T08:50:00+01:00'};
 assert.deepEqual(H.priceOf({legs:[b80,tram]},G.fareFor).amounts,{EUR:4.90});
 assert.deepEqual(H.priceOf({legs:[tram]},G.fareFor).amounts,{CHF:3});
});

test('marches : tous les candidats sont traités même après le quota initial',async()=>{
 const router={calls:0,route:async()=>{router.calls++;return {status:'unavailable'};}}; // rien de réalisable → recherche complémentaire incluse
 const js=[];for(let i=0;i<12;i++)js.push({source:'A',sources:['A'],legs:[bus(at(7,i*2),at(7,i*2+20),{lat:STOP1.lat+i*0.001,lon:STOP1.lon},{lat:STOP2.lat+i*0.001,lon:STOP2.lon},{line:'D'+i})]});
 const s=H.createSession({tasks:[{label:'Aller',from:HOME,to:MISSION,latestArrival:at(9,30)}],providers:{a:{name:'A',enabled:()=>true,run:async()=>js}},router});
 await new Promise(r=>setTimeout(r,100));
 const v=s.view('Aller'),all=[...v.picks.map(p=>p.journey),...v.others];
 assert.equal(all.filter(j=>/quota/.test(j.statusDetail)).length,0);
 assert.equal(all.length,12);
 assert.ok(all.every(j=>!j.computing&&!j.feasible));
 // Le traitement initial peut être suivi de 40 nouveaux appels de rattrapage.
 assert.ok(router.calls>=24&&router.calls<=36+40,'appels marche : '+router.calls);
 s.dispose();
});

test('recherche complémentaire : si les 8 premiers ne sont pas réalisables, 8 de plus sont complétés ; aucune carte ne reste « en cours »',async()=>{
 // Les 8 premiers ont une marche impossible (arrêt inaccessible) ; les suivants sont réalisables.
 const BAD={lat:45.9500,lon:6.1300};
 const router={calls:0,route:async(a,b)=>{router.calls++;if(Math.abs(a.lat-BAD.lat)<1e-6||Math.abs(b.lat-BAD.lat)<1e-6)return {status:'unavailable'};
  const d=H.meters(a,b)*1.3;return {status:'calculated',distanceMeters:d,durationSeconds:Math.round(d/1.2),geometry:[a,b],endpointsMatched:true};}};
 const js=[];for(let i=0;i<8;i++)js.push({source:'A',sources:['A'],legs:[bus(at(7,i),at(7,i+20),BAD,STOP2,{line:'K'+i})]});
 for(let i=0;i<6;i++)js.push({source:'A',sources:['A'],legs:[bus(at(7,30+i),at(7,50+i),STOP1,STOP2,{line:'G'+i})]});
 const s=H.createSession({tasks:[{label:'Aller',from:HOME,to:MISSION,latestArrival:at(9,30)}],providers:{a:{name:'A',enabled:()=>true,run:async()=>js}},router});
 await new Promise(r=>setTimeout(r,100));
 const v=s.view('Aller'),all=[...v.picks.map(p=>p.journey),...v.others];
 assert.ok(all.some(j=>j.feasible),'une solution réalisable trouvée par la recherche complémentaire');
 assert.ok(!all.some(j=>j.computing&&/en cours/.test(j.statusDetail)),'aucune carte bloquée « en cours »');
 s.dispose();
});

test('cache des marches : partagé et persistant (stockage du téléphone), clés exactes sans fusion de points voisins',async()=>{
 const store=new Map(),storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)};
 const base=fakeRouter();const r1=H.cachedRouter(base,{storage});
 await r1.route(STOP1,STOP2);await r1.route({lat:STOP1.lat+0.00002,lon:STOP1.lon},STOP2);// point distinct à 2 m près
 assert.equal(base.calls.length,2,'deux points distincts nécessitent deux appels Valhalla');
 await r1.route(STOP1,STOP2);assert.equal(base.calls.length,2,'le même point exact réutilise le cache');
 const base2=fakeRouter();const r2=H.cachedRouter(base2,{storage});// nouvelle fiche
 const x=await r2.route(STOP1,STOP2);
 assert.equal(base2.calls.length,0,'réutilisé depuis le stockage');assert.equal(x.status,'calculated');assert.equal(x.cached,true);
 const failing={route:async()=>({status:'unavailable'})};const r3=H.cachedRouter(failing,{storage:null});
 await r3.route(HOME,MISSION);assert.equal((await r3.route(HOME,MISSION)).status,'unavailable','un échec n’est pas mis en cache définitif');
});

test('transport à la demande : information affichée seulement dans le secteur concerné',()=>{
 assert.deepEqual(H.tadFor({from:{lat:45.5711,lon:5.9196},to:{lat:45.60,lon:5.95}}).map(t=>t.name),['Flexi (Synchro mobilités, Grand Chambéry)']);
 assert.deepEqual(H.tadFor({from:{lat:45.688,lon:5.909},to:{lat:45.70,lon:5.92}}).map(t=>t.name),['Mobéa (Ondéa Grand Lac)']);
 assert.equal(H.tadFor({from:HOME,to:MISSION}).length,0,'Annecy : aucun');
});

test('prix inconnu : lien officiel d’achat par opérateur, jamais pour une portion déjà tarifée',()=>{
 const hub=require('../transport-mission-hub.js');
 assert.equal(hub.ticketLink('SNCF').url,'https://www.sncf-connect.com/');
 assert.equal(hub.ticketLink('FlixBus').label,'FlixBus');
 assert.equal(hub.ticketLink('BlaBlaCar Bus').url,'https://www.blablacar.fr/bus');
 assert.equal(hub.ticketLink('Cars Région Haute-Savoie').url,'https://www.laregionvoustransporte.fr/');
 assert.equal(hub.ticketLink('Star Roanne').label,'Star Roanne');
 assert.equal(hub.ticketLink("Star't Thonon").label,"Star't");
 // 29/11/2026 : "But" est le provider brut renvoyé par le fournisseur pour la ligne C de Star't Thonon
 // (voir normalizeThononBus) — ^but$ a été retiré de la regex tpg pour cette raison, ne doit plus matcher tpg.
 assert.notEqual(hub.ticketLink('But').label,'tpg');
 assert.equal(hub.ticketLink('Citéa (Valence Romans Mobilités)').url,'https://www.citea.fr/');
 assert.equal(hub.ticketLink('STAS (Saint-Étienne Métropole)').url,'https://www.reseau-stas.fr/');
 assert.equal(hub.ticketLink('T2C (Clermont Auvergne Métropole)').url,'https://www.t2c.fr/');
 assert.equal(hub.ticketLink('Réseau inconnu').url,'https://www.oura.com/');
 assert.equal(hub.ticketLink(''),null);
 const j={legs:[{kind:'transit',provider:'TCL'},{kind:'walk'},{kind:'transit',provider:'SNCF'},{kind:'transit',provider:'SNCF'}],
  price:{status:'unknown',legFares:[{amount:2.1},null,null,null]}};
 assert.deepEqual(hub.ticketLinks(j).map(t=>t.label),['SNCF Connect']);
});

test('prise en charge : priorité à l’arrivée avec marge même si départ minimal connu',()=>{
 // 28/11/2026 : plancher de marge abaissé de 15 à 5 min (marginFor).
 const task={earliestDeparture:at(7,30),latestArrival:at(9,0)};
 assert.deepEqual(H.queryWindow(task),{when:at(8,55),arriveBy:true});
});
test('jonction : départ minimal seul reste une recherche après livraison',()=>{
 const task={earliestDeparture:at(14,10)};
 assert.deepEqual(H.queryWindow(task),{when:at(14,10),arriveBy:false});
});
test('prise en charge : marge paramétrée de 30 minutes respectée',()=>{
 const task={earliestDeparture:at(7,30),latestArrival:at(9,0),marginMinutes:30};
 assert.deepEqual(H.queryWindow(task),{when:at(8,30),arriveBy:true});
});

test('jonction impossible : aucune recherche si la livraison dépasse la limite avec marge',()=>{
 // 28/11/2026 : plancher de marge abaissé de 15 à 5 min (marginFor) — le départ minimal doit maintenant
 // dépasser 8h55 (au lieu de 8h45) pour que la fenêtre soit jugée impossible.
 assert.equal(H.queryWindow({earliestDeparture:at(8,57),latestArrival:at(9,0)}),null);
 assert.equal(H.queryWindow({earliestDeparture:at(8,45),latestArrival:at(9,0)}).arriveBy,true);
});
test('jonction multi-jours : ne pas rejeter un départ la veille si la marge reste possible',()=>{
 const w=H.queryWindow({earliestDeparture:at(18,0,'2026-11-16'),latestArrival:at(9,0,'2026-11-17')});
 assert.ok(w);assert.equal(w.arriveBy,true);assert.equal(w.when,at(8,55,'2026-11-17'));
});

test('jonction impossible : aucune requête fournisseur ni routage piéton',async()=>{
 // 28/11/2026 : plancher de marge abaissé de 15 à 5 min (marginFor) — départ minimal resserré à 8h57 (au lieu
 // de 8h50) pour que la fenêtre reste impossible.
 let providersCalled=0,walksCalled=0;
 const provider={name:'Réseau test',enabled:()=>true,run:async()=>{providersCalled++;return [];}};
 const router={route:async()=>{walksCalled++;return {status:'unavailable'};}};
 const session=H.createSession({
  tasks:[{label:'Jonction',from:HOME,to:MISSION,earliestDeparture:at(8,57),latestArrival:at(9,0)}],
  providers:{test:provider},router
 });
 await new Promise(resolve=>setImmediate(resolve));
 const view=session.view('Jonction');
 assert.equal(providersCalled,0);
 assert.equal(walksCalled,0);
 assert.equal(view.done,true);
 assert.match(view.errors.horaires,/créneau impossible/);
 session.dispose();
});

test('jonction à pied : départ calculé pour arriver exactement avec la marge requise',async()=>{
 // 28/11/2026 : plancher de marge abaissé de 15 à 5 min (marginFor).
 const router={route:async()=>({status:'calculated',distanceMeters:900,durationSeconds:600,geometry:[HOME,MISSION],endpointsMatched:true})};
 const task={from:HOME,to:STOP1,earliestDeparture:at(8,0),latestArrival:at(9,0)};
 const walk=await H.walkOnly(task,router,3);
 assert.ok(walk);
 assert.equal(walk.legs[0].departure,at(8,45));
 assert.equal(walk.legs[0].arrival,at(8,55));
 assert.equal(H.assess(walk,task).feasible,true);
});
test('jonction à pied : rejeter la marche si la livraison est trop tardive',async()=>{
 // 28/11/2026 : plancher de marge abaissé de 15 à 5 min (marginFor) — départ minimal resserré à 8h50 (au lieu
 // de 8h40) pour rester après le départ calculé (8h45).
 const router={route:async()=>({status:'calculated',distanceMeters:900,durationSeconds:600,geometry:[HOME,MISSION]})};
 const task={from:HOME,to:STOP1,earliestDeparture:at(8,50),latestArrival:at(9,0)};
 assert.equal(await H.walkOnly(task,router,3),null);
});

test('cars longue distance : FlixBus et BlaBlaCar Bus visibles dans les propositions principales',()=>{
 const task={latestArrival:at(12,0)};
 const candidate=(source,dep,arr,line)=>H.assess({
  source,sources:[source],legs:[bus(at(dep,0),at(arr,0),STOP1,STOP2,{provider:source,line})],missing:[]
 },task);
 const regional=candidate('TER',9,10,'TER1');
 const flix=candidate('FlixBus',9,11,'F123');
 const blabla=candidate('BlaBlaCar Bus',8,10,'B456');
 const ranked=H.rank([regional,flix,blabla],task);
 const names=ranked.picks.flatMap(p=>p.labels);
 assert.ok(names.includes('FlixBus'));
 assert.ok(names.includes('BlaBlaCar Bus'));
 assert.ok(ranked.picks.some(p=>p.journey.sources.includes('FlixBus')));
 assert.ok(ranked.picks.some(p=>p.journey.sources.includes('BlaBlaCar Bus')));
});

test('quota piéton : FlixBus et BlaBlaCar Bus prioritaires avant les bus locaux',()=>{
 const fs=require('node:fs');
 const hubSource=fs.readFileSync(require.resolve('../transport-mission-hub.js'),'utf8');
 assert.match(hubSource,/const coachPriority=t=>/);
 assert.match(hubSource,/toWalk\.sort\(\(a,b\)=>coachPriority\(a\)-coachPriority\(b\)/);
 assert.match(hubSource,/flixbus\|blablacar/);
});

test('quotas cars : réserver quatre couples piétons par opérateur indépendamment du quota local',()=>{
 const fs=require('node:fs');
 const source=fs.readFileSync(require.resolve('../transport-mission-hub.js'),'utf8');
 assert.match(source,/coachWalkPairs:\{flixbus:0,blablacarBus:0,alsa:0\}/);
 assert.match(source,/selectWithinBudget\(toWalk\.filter\(t=>!railDone\.has\(t\)\),coachSource\?4:8\)/);
 assert.match(source,/s\.walkPairs\.size-before/);
 assert.match(source,/coachKey\?s\.coachWalkPairs\[coachKey\]:s\.regularWalkPairs/);
});

test('échec du routage piéton : aucune carte ne reste bloquée en calcul',async()=>{
 const task={label:'Aller',from:HOME,to:MISSION,latestArrival:at(9,30)};
 const brokenRouter={route:async()=>{throw Error('routing unavailable');}};
 const providers={coach:{name:'FlixBus GTFS',enabled:()=>true,run:async()=>[{
  source:'FlixBus',sources:['FlixBus'],legs:[bus(at(8,0),at(8,30),STOP1,STOP2,{provider:'FlixBus'})]
 }]}};
 let finished;
 const done=new Promise(resolve=>{finished=resolve;});
 const session=H.createSession({tasks:[task],providers,router:brokenRouter,
  onUpdate:(label,view)=>{if(label==='Aller'&&view.done)finished();}});
 await Promise.race([done,new Promise((_,reject)=>setTimeout(()=>reject(Error('timeout coach test')),3000))]);
 const view=session.view('Aller');
 assert.equal(view.pending,0);
 assert.ok(view.total>=1);
 assert.ok([...view.picks.map(p=>p.journey),...view.others].every(j=>!j.computing));
 session.dispose();
});

test('cars : deuxième lot piéton même si un TER est déjà réalisable',()=>{
 const fs=require('node:fs');
 const source=fs.readFileSync(require.resolve('../transport-mission-hub.js'),'utf8');
 assert.match(source,/if\(!disposed&&rest\.length\)/);
 assert.match(source,/select\(list,Math\.max\(0,limit-used\)\)/);
 assert.match(source,/selectWithinBudget\(rest,coachSource\?8:16\)/);
 assert.match(source,/s\.regularWalkPairs\+=added/);
});

test('TER : réserve piétonne indépendante des cars et du quota local',()=>{
 const source=require('node:fs').readFileSync(require.resolve('../transport-mission-hub.js'),'utf8');
 assert.match(source,/railCandidates=coachSource\?\[\]:toWalk\.filter\(rail\)/);
 assert.match(source,/16-\(s\.railWalkPairs\|\|0\)/);
 assert.match(source,/s\.railWalkPairs=\(s\.railWalkPairs\|\|0\)\+s\.walkPairs\.size-before/);
});

test('doublons Annemasse : même séquence de cars fusionnée entre fournisseurs, horaires et arrêts distincts conservés',()=>{
 const task={latestArrival:at(10,0)};
 const a=H.assess({source:'GTFS A',sources:['GTFS A'],legs:[bus(at(8,0),at(8,30),STOP1,STOP2,{line:'T1',provider:'Flux A'})]},task);
 const b=H.assess({source:'GTFS B',sources:['GTFS B'],legs:[bus(at(8,0),at(8,30),{lat:STOP1.lat+0.0001,lon:STOP1.lon},STOP2,{line:'T1',provider:'Flux B'})]},task);
 const later=H.assess({source:'GTFS C',sources:['GTFS C'],legs:[bus(at(8,5),at(8,35),STOP1,STOP2,{line:'T1',provider:'Flux C'})]},task);
 const other=H.assess({source:'GTFS D',sources:['GTFS D'],legs:[bus(at(8,0),at(8,30),STOP1,STOP2,{line:'T2',provider:'Flux D'})]},task);
 const ranked=H.rank([a,b,later,other],task);
 assert.equal(ranked.total,3);
 const journeys=[...ranked.picks.map(p=>p.journey),...ranked.others];
 assert.ok(journeys.some(j=>j.sources.includes('GTFS A')&&j.sources.includes('GTFS B')));
 assert.ok(journeys.some(j=>j.sources.includes('GTFS C')));
 assert.ok(journeys.some(j=>j.sources.includes('GTFS D')));
});

test('Annemasse : prise en charge à 09:00 impose une arrivée finale au plus tard à 08:55',()=>{
 const task={latestArrival:at(9,0),marginMinutes:5};
 const onTime=H.assess({source:'Car TER',sources:['Car TER'],legs:[bus(at(7,10),at(8,10),STOP1,STOP2)]},task);
 const tooLate=H.assess({source:'TAC tardif',sources:['TAC tardif'],legs:[bus(at(8,0),at(8,56),STOP1,STOP2,{line:'T2',provider:'TAC'})]},task);
 assert.equal(onTime.feasible,true);
 assert.equal(tooLate.feasible,false);
 assert.ok(tooLate.reasons.some(r=>/marge insuffisante|arrivée après l’heure de mission/.test(r)));
});

test('fusion doublons : faisabilité prioritaire sur prix connu',()=>{
 const fs=require('node:fs');
 const source=fs.readFileSync(require.resolve('../transport-mission-hub.js'),'utf8');
 assert.match(source,/const quality=x=>\[Number\(!!x\.feasible\),Number\(!!x\.scheduled\)/);
 assert.match(source,/const firstDifference=qj\.findIndex/);
 assert.match(source,/qj\[firstDifference\]>qo\[firstDifference\]/);
});

test('doublons : la signature distingue les compagnies de cars',()=>{
 const fs=require('node:fs');
 const source=fs.readFileSync(require.resolve('../transport-mission-hub.js'),'utf8');
 const signature=source.slice(source.indexOf('function signature('),source.indexOf('function rank('));
 assert.match(signature,/String\(l\.provider\|\|''\)/);
 assert.match(signature,/String\(l\.line\|\|''\)/);
});

test('doublons : les variantes typographiques fusionnent et les arrêts distincts restent séparés',()=>{
 const base=H.assess({source:'A',sources:['A'],legs:[bus(at(8,0),at(8,30),STOP1,STOP2)]},{latestArrival:at(10,0)});
 const trip=(source,from)=>({...base,source,sources:[source],legs:[{...base.legs[0],from}]});
 const ranked=H.rank([trip('A','Gare d’Épagny'),trip('B',"Gare d'Epagny"),trip('C','Mairie')]);
 assert.equal(ranked.total,2);
 assert.ok([...ranked.picks.map(p=>p.journey),...ranked.others].some(j=>j.sources.includes('A')&&j.sources.includes('B')));
});

test('doublons : les marches distinctes ne partagent plus une clé unique',()=>{
 const fs=require('node:fs');
 const source=fs.readFileSync(require.resolve('../transport-mission-hub.js'),'utf8');
 const rankSource=source.slice(source.indexOf('function rank('),source.indexOf('/* ---------- Requêtes par direction ---------- */'));
 assert.match(rankSource,/const k=walkingJourney\?\[/);
 assert.match(rankSource,/String\(j\.legs\?\.\[0\]\?\.from\|\|''\)/);
 assert.match(rankSource,/Math\.round\(ms\(j\.departure\)\/60000\)/);
 assert.doesNotMatch(rankSource,/j\.walkOnly\?'walk':signature\(j\)/);
});

test('doublons piétons : les coordonnées GPS différencient les points homonymes',()=>{
 const fs=require('node:fs');
 const source=fs.readFileSync(require.resolve('../transport-mission-hub.js'),'utf8');
 const rankSource=source.slice(source.indexOf('function rank('),source.indexOf('/* ---------- Requêtes par direction ---------- */'));
 assert.match(rankSource,/j\.legs\?\.\[0\]\?\.fromPoint\?\.lat/);
 assert.match(rankSource,/j\.legs\?\.\[0\]\?\.fromPoint\?\.lon/);
 assert.match(rankSource,/toPoint\?\.lat/);
 assert.match(rankSource,/toPoint\?\.lon/);
});

test('doublons cars et trains : la signature contient les coordonnées GPS des arrêts',()=>{
 const fs=require('node:fs');
 const source=fs.readFileSync(require.resolve('../transport-mission-hub.js'),'utf8');
 const signature=source.slice(source.indexOf('function signature('),source.indexOf('function rank('));
 assert.match(signature,/l\.fromPoint\?\.lat,l\.fromPoint\?\.lon/);
 assert.match(signature,/l\.toPoint\?\.lat,l\.toPoint\?\.lon/);
});

test('classement réel : deux arrêts GPS distincts ne sont pas fusionnés',()=>{
 const task={latestArrival:at(12,0)};
 const first=H.assess({source:'FlixBus',sources:['FlixBus'],missing:[],
  legs:[bus(at(8,0),at(9,0),STOP1,STOP2,{line:'F1',provider:'FlixBus'})]},task);
 const shifted={lat:STOP1.lat+0.001,lon:STOP1.lon};
 const second=H.assess({source:'FlixBus',sources:['FlixBus'],missing:[],
  legs:[bus(at(8,0),at(9,0),shifted,STOP2,{line:'F1',provider:'FlixBus'})]},task);
 assert.equal(H.rank([first,second],task).total,2);
});

test('classement réel : un doublon non réalisable avec tarif ne remplace pas le trajet réalisable',()=>{
 const task={latestArrival:at(9,0)};
 const legs=[bus(at(8,0),at(8,30),STOP1,STOP2,{line:'F2',provider:'FlixBus'})];
 const valid=H.assess({source:'Horaire',sources:['Horaire'],missing:[],legs},task);
 const invalid=H.assess({source:'Tarif isolé',sources:['Tarif isolé'],
  missing:['correspondance non confirmée'],legs:legs.map(l=>({...l,fare:{amount:4,currency:'EUR',source:'grille'}}))},task);
 assert.equal(valid.feasible,true);
 assert.equal(invalid.feasible,false);
 const ranked=H.rank([valid,invalid],task);
 assert.equal(ranked.total,1);
 const kept=[...ranked.picks.map(p=>p.journey),...ranked.others][0];
 assert.equal(kept.feasible,true);
 assert.deepEqual([...kept.sources].sort(),['Horaire','Tarif isolé']);
});

test('cars : privilégier le tarif vérifié le moins cher à faisabilité égale',()=>{
 const task={latestArrival:at(9,0)};
 const make=(dep,arr,amount)=>H.assess({source:'FlixBus',sources:['FlixBus'],missing:[],
  legs:[bus(dep,arr,STOP1,STOP2,{provider:'FlixBus',line:'FX',
   fare:amount===null?null:{amount,currency:'EUR',source:'tarif vérifié'}})]},task);
 const close=make(at(8,0),at(8,40),25);
 const cheap=make(at(7,45),at(8,20),9);
 const unknown=make(at(8,10),at(8,30),null);
 const ranked=H.rank([close,cheap,unknown],task);
 const coach=ranked.picks.find(p=>p.labels.includes('FlixBus'));
 assert.ok(coach);
 assert.equal(coach.journey.price.label,'9,00 €');
});

test('moins cher : un trajet tarifé mais trop tardif ne reçoit pas cette recommandation',()=>{
 // 28/11/2026 : plancher de marge abaissé de 15 à 5 min (marginFor) — arrivée resserrée à 8h56 (4 min de marge,
 // toujours insuffisant) au lieu de 8h55 (5 min, qui serait désormais tout juste suffisant).
 const task={latestArrival:at(9,0)};
 const late=H.assess({source:'Tarif tardif',sources:['Tarif tardif'],missing:[],
  legs:[bus(at(8,30),at(8,56),STOP1,STOP2,{line:'L',
   fare:{amount:1,currency:'EUR',source:'grille'}})]},task);
 const onTime=H.assess({source:'Tarif exploitable',sources:['Tarif exploitable'],missing:[],
  legs:[bus(at(8,0),at(8,30),STOP1,STOP2,{line:'M',
   fare:{amount:5,currency:'EUR',source:'grille'}})]},task);
 assert.equal(late.feasible,false);
 assert.equal(onTime.feasible,true);
 const ranked=H.rank([late,onTime],task);
 const cheapest=ranked.picks.find(p=>p.labels.includes('Moins cher'));
 assert.ok(cheapest);
 assert.equal(cheapest.journey.source,'Tarif exploitable');
 const onlyLate=H.rank([late],task);
 assert.equal(onlyLate.picks.some(p=>p.labels.includes('Moins cher')),false);
});

test('France–Suisse : aucune recommandation moins cher entre EUR et CHF sans conversion',()=>{
 const task={latestArrival:at(9,0)};
 const offer=(currency,amount,line)=>H.assess({source:line,sources:[line],missing:[],
  legs:[bus(at(8,0),at(8,30),STOP1,STOP2,{line,
   fare:{amount,currency,source:'grille vérifiée'}})]},task);
 const euro=offer('EUR',10,'EUR');
 const franc=offer('CHF',8,'CHF');
 const ranked=H.rank([euro,franc],task);
 assert.equal(ranked.total,2);
 assert.equal(ranked.picks.some(p=>p.labels.includes('Moins cher')),false);
 const euroOnly=H.rank([euro,offer('EUR',5,'EUR2')],task);
 assert.equal(euroOnly.picks.find(p=>p.labels.includes('Moins cher')).journey.price.label,'5,00 €');
});

test('cars transfrontaliers : EUR et CHF non comparables, départage par horaire',()=>{
 const task={latestArrival:at(9,0)};
 const offer=(currency,amount,departure,arrival,line)=>H.assess({
  source:'FlixBus',sources:['FlixBus'],missing:[],
  legs:[bus(departure,arrival,STOP1,STOP2,{provider:'FlixBus',line,
   fare:{amount,currency,source:'tarif vérifié'}})]},task);
 const eur=offer('EUR',5,at(7,45),at(8,15),'E');
 const chf=offer('CHF',4,at(8,0),at(8,40),'C');
 const ranked=H.rank([eur,chf],task);
 const coach=ranked.picks.find(p=>p.labels.includes('FlixBus'));
 assert.ok(coach);
 assert.equal(coach.journey.legs[0].line,'C','les prix de devises différentes ne départagent pas les horaires');
 assert.equal(ranked.picks.some(p=>p.labels.includes('Moins cher')),false);
});

test('cars : classement stable pour trois offres EUR/CHF mélangées',()=>{
 const task={latestArrival:at(9,0)};
 const offer=(currency,amount,line,dep,arr)=>H.assess({source:'FlixBus',sources:['FlixBus'],missing:[],
  legs:[bus(dep,arr,STOP1,STOP2,{provider:'FlixBus',line,
   fare:{amount,currency,source:'tarif de test'}})]},task);
 const rows=[
  offer('EUR',5,'EUR5',at(7,40),at(8,10)),
  offer('CHF',1,'CHF1',at(8,0),at(8,40)),
  offer('EUR',2,'EUR2',at(7,50),at(8,20))
 ];
 const winner=items=>H.rank(items,task).picks.find(p=>p.labels.includes('FlixBus')).journey.legs[0].line;
 assert.equal(winner(rows),'CHF1');
 assert.equal(winner([rows[2],rows[0],rows[1]]),'CHF1');
 assert.equal(winner([rows[1],rows[2],rows[0]]),'CHF1');
});

test('plus rapide : ordre stable avec des prix EUR CHF mélangés',()=>{
 const task={latestArrival:at(9,0)};
 const make=(line,currency,amount)=>H.assess({source:line,sources:[line],missing:[],
  legs:[bus(at(8,0),at(8,30),STOP1,STOP2,{line,provider:'Réseau test',
   fare:{currency,amount,source:'tarif de test'}})]},task);
 const rows=[make('EUR5','EUR',5),make('CHF1','CHF',1),make('EUR2','EUR',2)];
 const fastest=items=>H.rank(items,task).picks.find(p=>p.labels.includes('Plus rapide')).journey.legs[0].line;
 assert.equal(fastest(rows),'EUR5');
 assert.equal(fastest([rows[2],rows[0],rows[1]]),'EUR2');
 // À durée et marche égales, le prix ne sert plus de départage :
 // le résultat reste la première proposition, sans conversion implicite.
});

test('marche fournie par un moteur : deux itinéraires sans walkOnly restent distincts',()=>{
 const task={latestArrival:at(9,0)};
 const make=(line,fromPoint)=>H.assess({source:line,sources:[line],missing:[],
  legs:[{kind:'walk',mode:'Marche',from:'Départ',to:'Arrivée',
   fromPoint,toPoint:STOP2,departure:at(8,0),arrival:at(8,30),
   distanceMeters:1800,durationSeconds:1800}]},task);
 const first=make('Moteur A',STOP1);
 const second=make('Moteur B',{lat:STOP1.lat+0.001,lon:STOP1.lon});
 assert.equal(first.walkOnly,undefined);
 assert.equal(second.walkOnly,undefined);
 assert.equal(H.rank([first,second],task).total,2);
});

test('marche fournie par un moteur : prix gratuit sans drapeau walkOnly',()=>{
 const task={latestArrival:at(9,0)};
 const walking=H.assess({source:'Piéton externe',sources:['Piéton externe'],missing:[],
  legs:[{kind:'walk',mode:'Marche',from:'Départ',to:'Arrivée',
   fromPoint:STOP1,toPoint:STOP2,departure:at(8,0),arrival:at(8,30),
   distanceMeters:1800,durationSeconds:1800}]},task);
 assert.equal(walking.walkOnly,undefined);
 assert.equal(walking.price.status,'free');
 assert.equal(walking.price.label,'Gratuit (à pied)');
});

test('fromSNCF : correspondance serrée (< 10 min) signalée par une alerte',()=>{
 const answer={itineraries:[{legs:[
  {tripId:'L2',line:'L2',from:'Pringy',to:'La Roche-sur-Foron',fromPoint:STOP1,toPoint:STOP2,departure:'2026-11-23T05:50:00.000Z',arrival:'2026-11-23T06:19:00.000Z'},
  {tripId:'C44',line:'C44',from:'La Roche-sur-Foron',to:'Bonneville',fromPoint:STOP2,toPoint:STOP1,departure:'2026-11-23T06:24:00.000Z',arrival:'2026-11-23T06:36:00.000Z'}
 ]}]};
 const [j]=H.fromSNCF(answer);
 assert.equal(j.alerts.length,1);
 assert.match(j.alerts[0],/Correspondance serrée.*La Roche-sur-Foron.*5 min/);
});

test('fromSNCF : correspondance large (>= 10 min) sans alerte',()=>{
 const answer={itineraries:[{legs:[
  {tripId:'L2',line:'L2',from:'Pringy',to:'La Roche-sur-Foron',fromPoint:STOP1,toPoint:STOP2,departure:'2026-11-23T05:50:00.000Z',arrival:'2026-11-23T06:19:00.000Z'},
  {tripId:'C43',line:'C43',from:'La Roche-sur-Foron',to:'Bonneville',fromPoint:STOP2,toPoint:STOP1,departure:'2026-11-23T07:24:00.000Z',arrival:'2026-11-23T07:36:00.000Z'}
 ]}]};
 const [j]=H.fromSNCF(answer);
 assert.equal(j.alerts.length,0);
});

test('session : pourcentage d\'avancée et temps restant estimé dans view()',async()=>{
 let resolveSlow;
 const providers={
  rapide:{name:'Rapide',enabled:()=>true,run:async()=>[]},
  lent:{name:'Lent',enabled:()=>true,run:()=>new Promise(r=>{resolveSlow=r;})}
 };
 const s=H.createSession({tasks:[{label:'Aller',from:HOME,to:MISSION,latestArrival:at(9,30)}],providers,router:fakeRouter(),timeoutMs:5000});
 // 3 recherches async attendues au départ : Rapide, Lent, et la marche pure (walkOnly) toujours lancée.
 let v=s.view('Aller');
 assert.equal(v.done,false);
 assert.ok(v.percent>=0&&v.percent<100,'pourcentage initial entre 0 et 100 : '+v.percent);
 assert.ok(v.remainingMs>0,'temps restant positif tant qu\'un moteur borné par timeout est en attente');
 await new Promise(r=>setTimeout(r,20));// laisse Rapide et la marche se terminer
 v=s.view('Aller');
 assert.equal(v.done,false,'Lent ne s\'est pas encore résolu');
 assert.ok(v.percent>0,'le pourcentage doit avoir progressé : '+v.percent);
 resolveSlow([]);
 await new Promise(r=>setTimeout(r,20));
 v=s.view('Aller');
 assert.equal(v.done,true);assert.equal(v.percent,100);assert.equal(v.remainingMs,0);
 s.dispose();
});

test('GTFS-Flex : préavis absent, dépassé et réservation non confirmée bloquent Réalisable',()=>{
 const now=at(8,0);
 const base={requestedPickup:at(10,0),noticeMinutes:60};
 assert.match(H.flexBookingCheck({...base,noticeMinutes:null},now).reason,/inconnu/);
 assert.match(H.flexBookingCheck({...base,noticeMinutes:180},now).reason,/dépassé/);
 assert.match(H.flexBookingCheck(base,now).reason,/non confirmées/);
 assert.equal(H.flexBookingCheck({...base,reservationConfirmed:true,pickupTimeConfirmed:true},now).reason,null);
 const j={source:'TAD',sources:['TAD'],legs:[bus(at(8,30),at(9,0),STOP1,STOP2)],
  flexBooking:base};
 const task={latestArrival:at(10,0),now};
 const checked=H.assess(j,task);
 assert.equal(checked.feasible,false);
 assert.equal(checked.scheduled,false);
 assert.equal(checked.status,'Transport non confirmé');
 assert.match(checked.statusDetail,/réservation et heure/);
});

test('GTFS local conserve le préavis Flex après normalisation et bloque la fausse faisabilité',()=>{
 const rows=[{
  network:'TAD exemple',tripId:'FLEX-1',
  originStop:{name:'A',...STOP1},destinationStop:{name:'B',...STOP2},
  departure:at(8,30),arrival:at(9,0),
  flexBooking:{noticeMinutes:60,requestedPickup:at(8,30),
   reservationConfirmed:false,pickupTimeConfirmed:false}
 }];
 const [j]=H.fromGTFS(rows,'TAD exemple');
 assert.equal(j.flexBooking.noticeMinutes,60);
 assert.equal(j.flexBooking.reservationConfirmed,false);
 const assessed=H.assess(j,{latestArrival:at(10,0),now:at(8,0)});
 assert.equal(assessed.feasible,false);
 assert.equal(assessed.scheduled,false);
 assert.match(assessed.statusDetail,/transport à la demande/);
});

test('GTFS-Flex signalé sans métadonnées de réservation reste non confirmé',()=>{
 const [j]=H.fromGTFS([{
  network:'TAD exemple',isFlex:true,tripId:'FLEX-2',
  originStop:{name:'A',...STOP1},destinationStop:{name:'B',...STOP2},
  departure:at(8,30),arrival:at(9,0)
 }],'TAD exemple');
 assert.equal(j.flexBooking.noticeMinutes,null);
 const x=H.assess(j,{latestArrival:at(10,0),now:at(8,0)});
 assert.equal(x.feasible,false);
 assert.equal(x.scheduled,false);
 assert.match(x.statusDetail,/préavis de réservation inconnu/);
});

test('TAD réservé : expiration du préavis ne révoque pas une réservation confirmée',()=>{
 const now=at(8,0);
 const booking={requestedPickup:at(8,30),noticeMinutes:60,
  reservationConfirmed:true,pickupTimeConfirmed:true};
 const checked=H.flexBookingCheck(booking,now);
 assert.equal(checked.noticeMet,false);
 assert.equal(checked.confirmed,true);
 assert.equal(checked.reason,null);
 const pending=H.flexBookingCheck({...booking,reservationConfirmed:false},now);
 assert.match(pending.reason,/délai de réservation dépassé/);
 const j={source:'TAD',sources:['TAD'],legs:[bus(at(8,30),at(9,0),STOP1,STOP2)],flexBooking:booking};
 const assessed=H.assess(j,{latestArrival:at(10,0),now});
 assert.equal(assessed.feasible,true);
});

test('TAD PIPA : A10 Ambérieu et A11 Meximieux proposés selon les lieux, avec réservation obligatoire',()=>{
 const a10=H.tadFor({from:{city:'Ambérieu-en-Bugey',lat:45.95,lon:5.34},to:{address:'PIPA, Saint-Vulbas'}});
 assert.equal(a10.length,1);assert.match(a10[0].name,/A10/);assert.equal(a10[0].phone,'04 8000 7000');
 assert.match(a10[0].note,/veille avant 12 h/);assert.match(a10[0].status,/non confirmés/);
 const a11=H.tadFor({from:{city:'Meximieux'},to:{city:'PIPA'}});
 assert.equal(a11.length,1);assert.match(a11[0].name,/A11/);
 const reverse=H.tadFor({from:{city:'PIPA'},to:{city:'Ambérieu-en-Bugey'}});
 assert.equal(reverse.length,1);assert.match(reverse[0].name,/A10/);
});

test('le fournisseur SNCF charge le TER K21 avec la limite des fiches mission',async()=>{
 const fallback=require('../sncf-fallback.js');
 const fixture=require('./fixtures/sncf-annecy-grenoble-2026-11-02.json');
 const {sncf}=H.makeProviders({CPSncfFallback:fallback},{
  fetcher:async url=>new Response(JSON.stringify(String(url).includes('manifest')?fixture.manifest:fixture.day))
 });
 const journeys=await sncf.run({
  fromName:'Annecy',fromCity:'Annecy',toName:'Grenoble',toCity:'Grenoble',
  from:{lat:45.902047,lon:6.121826},to:{lat:45.1914,lon:5.7143},
  latestArrival:'2026-11-02T16:00:00+01:00',marginMinutes:15
 });
 const direct=journeys.find(j=>j.legs.some(l=>l.line==='K21'&&l.from==='Annecy'&&l.to==='Grenoble'));
 assert.ok(direct);
 const assessed=H.assess(direct,{latestArrival:'2026-11-02T16:00:00+01:00',marginMinutes:15});
 assert.equal(assessed.feasible,false);
 assert.ok(assessed.reasons.includes('horaire GTFS non confirmé en temps réel'));
});

test('le fournisseur SNCF : une mission hors de la fenêtre de ~8 jours publiée (« Calendrier SNCF non publié ») ne lève pas d\'erreur — un trajet trouvé par ailleurs ne doit pas afficher cette anomalie structurelle', async()=>{
 // 22/12/2026 (Laurent : « ❌ SNCF : Calendrier SNCF non publié pour 2027-01-11 » affiché comme anomalie
 // alors qu'un trajet avait quand même été trouvé pour cette mission par un autre moyen) : sncf-fallback.js
 // ne publie qu'une fenêtre glissante d'environ 8 jours (refresh_sncf_fallback.py) — une mission au-delà
 // déclenche ce message pour TOUTE mission suffisamment lointaine, structurellement, jamais une vraie panne
 // réseau/parsing. run() doit renvoyer [] (silencieux, comme un moteur hors zone) plutôt que de lever cette
 // erreur précise, pour que le panneau diagnostic ne la remonte plus comme anomalie.
 const fallback=require('../sncf-fallback.js');
 const manifest={schemaVersion:1,sourceSha256:'a'.repeat(64),dates:{},sourceVersion:'test',licenseUrl:'https://example.test'};
 const {sncf}=H.makeProviders({CPSncfFallback:fallback},{
  fetcher:async url=>new Response(JSON.stringify(String(url).includes('manifest')?manifest:{}))
 });
 const journeys=await sncf.run({
  fromName:'Epagny Metz-Tessy',fromCity:'Epagny Metz-Tessy',toName:'Seynod',toCity:'Seynod',
  from:{lat:45.9243,lon:6.0820},to:{lat:45.8857,lon:6.1183},
  latestArrival:'2027-01-11T16:00:00+01:00',marginMinutes:15
 });
 assert.deepEqual(journeys,[]);
});

test('le fournisseur SNCF : une vraie panne (réseau, catalogue invalide…) reste bien remontée comme anomalie', async()=>{
 const fallback=require('../sncf-fallback.js');
 const {sncf}=H.makeProviders({CPSncfFallback:fallback},{
  fetcher:async()=>{throw new Error('panne réseau simulée');}
 });
 await assert.rejects(sncf.run({
  fromName:'Epagny Metz-Tessy',fromCity:'Epagny Metz-Tessy',toName:'Seynod',toCity:'Seynod',
  from:{lat:45.9243,lon:6.0820},to:{lat:45.8857,lon:6.1183},
  latestArrival:'2027-01-11T16:00:00+01:00',marginMinutes:15
 }), /panne réseau simulée/);
});

test('les budgets locaux GTFS tiennent compte du poids de chaque archive',()=>{
 const feedSizes=new Map([['mreso-gresivaudan.zip',239*1024],['mreso-grenoble.zip',6*1024*1024]]);
 const providers=H.makeProviders({CPGTFSLoader:{loadResource(){}},CPGTFSIndex:{nearbyDirectTrips(){}}},{feedSizes});
 // 21/12/2026 : palier ≤512 Ko porté de 25000 à 30000, et 512 Ko-2 Mo de 35000 à 60000 (worker en échec
 // répété à 35 s pour un flux proche de ce seuil, cf. transport-mission-hub.js).
 assert.equal(providers.local_mreso_gresivaudan.timeoutMs,30000);
 // 06/12/2026 : palier 2-8 Mo porté de 65000 à 90000 (décodage CPU, cf. transport-mission-hub.js).
 assert.equal(providers.local_mreso_grenoble.timeoutMs,90000);
 assert.equal(providers.local_mreso_voironnais.timeoutMs,undefined);
});

test('un trajet local est disponible pendant le calcul du moteur lent',async()=>{
 let finishSlow;
 const finished=new Promise(resolve=>{finishSlow=resolve;});
 let showPartial;
 const partial=new Promise(resolve=>{showPartial=resolve;});
 const providers={
  local:{name:'Local',enabled:()=>true,run:async()=>[{source:'Local',legs:[bus(at(8,0),at(8,25),STOP1,STOP2)]}]},
  long:{name:'Long',enabled:()=>true,run:()=>finished}
 };
 const session=H.createSession({
  tasks:[{label:'Aller',from:HOME,to:MISSION,latestArrival:at(9,0)}],providers,
  router:fakeRouter(),timeoutMs:1000,
  onUpdate:(_,view)=>{if(view.total>0)showPartial(view);}
 });
 try{
  const view=await partial;
  assert.ok(view.picks.length||view.others.length);
  assert.equal(view.done,false);
 }finally{
  finishSlow([]);session.dispose();
 }
});

test('le GTFS régional évite un téléchargement hors zone et accepte une gare en bordure',async()=>{
 let calls=0;
 const app={CPNationalGTFSJourneys:{loadAndSearch:async()=>{calls++;return {journeys:[]};}}};
 const resource={url:'https://example.org/region.zip',bounds:[44,3.6,46.7,7.4]};
 const provider=H.makeProviders(app,{nationalGTFSResources:{sncf:resource},nationalStopFallback:false}).national_sncf;
 const task={from:{lat:45.9,lon:6.12},to:{lat:48.86,lon:2.35},latestArrival:at(12,0)};
 assert.equal(provider.enabled(task),false);
 await provider.run(task);
 assert.equal(calls,0);
 const borderTrip={...task,to:{lat:46.72,lon:6.9}};
 assert.equal(provider.enabled(borderTrip),true);
 await provider.run(borderTrip);
 assert.equal(calls,1);
});

test('jonction à 11 h : un bus d’approche trop tôt ne masque pas le train de 11 h 22',async()=>{
 const from={lat:45.6635,lon:6.3895},station={lat:45.672977,lon:6.383167};
 const to={lat:45.364034,lon:5.594959};
 const train={source:'SNCF',legs:[{...bus(at(11,22),at(13,44),station,to,{line:'P41'}),mode:'Train'}]};
 const earlyBus={enabled:()=>true,run:async window=>{
  assert.equal(window.earliestDeparture,at(11,0));
  return [{legs:[bus(at(10,43),at(11,10),from,station,{line:'T'})]}];
 }};
 const task={from,to,earliestDeparture:at(11,0),latestArrival:at(15,0)};
 const result=await H.completeWalks(train,task,fakeRouter({factor:1}),null,earlyBus);
 assert.deepEqual(result.legs.map(l=>[l.kind,l.line]),[['walk',null],['transit','P41']]);
 assert.ok(H.ms(result.legs[0].departure)>=H.ms(task.earliestDeparture));
});

test('à Voiron, une marche vers le centre est recalculée depuis Louis Néel vers la prise en charge',async()=>{
 const gare={lat:45.364034,lon:5.594959},arret={lat:45.380,lon:5.580};
 const centre={lat:45.36715,lon:5.59166},rue={lat:45.381682,lon:5.579257};
 const trajet={source:'GTFS',legs:[
  bus(at(13,59),at(14,9),gare,arret,{line:'31',toName:'Louis Néel'}),
  {...bus(at(14,9),at(14,25),arret,centre),kind:'walk',mode:'Marche'}
 ]};
 const router=fakeRouter();
 const result=await H.completeWalks(trajet,{from:gare,to:rue,toName:'Rue Louis Armand',toPrecision:'rue'},router);
 assert.deepEqual(router.calls,[[arret,rue]]);
 assert.deepEqual(result.legs.at(-1).toPoint,rue);
 assert.equal(result.legs.at(-1).to,'Rue Louis Armand');
});

test('un routeur piéton muet laisse le trajet visible et termine la recherche',async()=>{
 const never=new Promise(()=>{});
 const providers={local:{name:'Local',enabled:()=>true,run:async()=>[{
  source:'Local',legs:[bus(at(8,0),at(8,25),STOP1,STOP2)]
 }]}};
 let finished;
 const final=new Promise(resolve=>{finished=resolve;});
 const session=H.createSession({
  tasks:[{label:'Aller',from:HOME,to:MISSION,latestArrival:at(9,30)}],
  providers,router:{route:()=>never},enrichmentMs:35,
  onUpdate:(_,view)=>{if(view.done)finished(view);}
 });
 const timer=setTimeout(()=>finished(null),1000);
 try{
  const view=await final;
  assert.ok(view?.done);
  const journeys=[...view.picks.map(p=>p.journey),...view.others];
  assert.ok(journeys.length);
  assert.ok(journeys.every(j=>!j.computing&&!j.feasible),JSON.stringify(journeys.map(j=>[j.computing,j.feasible,j.missing,j.reasons])));
 }finally{clearTimeout(timer);session.dispose();}
});

test('le délai maximum annule un fournisseur muet et conserve les propositions déjà reçues',async()=>{
 let signal,finish;
 const final=new Promise(resolve=>{finish=resolve;});
 const providers={
  quick:{name:'Rapide',enabled:()=>true,run:async()=>[{source:'Rapide',legs:[bus(at(8,0),at(8,25),STOP1,STOP2)]}]},
  slow:{name:'Lent',enabled:()=>true,timeoutMs:1000,run:(_,s)=>{signal=s;return new Promise(()=>{});}}
 };
 const session=H.createSession({
  tasks:[{label:'Aller',from:HOME,to:MISSION,latestArrival:at(9,30)}],
  providers,router:fakeRouter(),maxProviderMs:35,
  onUpdate:(_,view)=>{if(view.done)finish(view);}
 });
 const timer=setTimeout(()=>finish(null),1000);
 try{
  const view=await final;
  assert.ok(view?.done&&view.total>0);
  assert.equal(signal.aborted,true);
  assert.match(view.errors.Lent,/délai fournisseur dépassé/);
 }finally{clearTimeout(timer);session.dispose();}
});

test('une marche trop longue est écartée même des alternatives',async()=>{
 const task={label:'Aller',from:HOME,to:MISSION,earliestDeparture:at(7,55),latestArrival:at(9,30),maxEarlyArrivalMinutes:30};
 const router={route:async()=>({status:'calculated',distanceMeters:4000,durationSeconds:300})};
 const providers={test:{name:'Réseau',enabled:()=>true,run:async()=>[
  {source:'Réseau',legs:[bus(at(8,10),at(8,25),STOP1,STOP2)]},
  {source:'Réseau',legs:[bus(at(7,15),at(8,35),STOP1,STOP2)]}
 ]}};
 let complete;
 const done=new Promise(resolve=>{complete=resolve;});
 const session=H.createSession({tasks:[task],providers,router,onUpdate:(_,v)=>{if(v.done)complete(v);}});
 try{
  const v=await done;
  assert.equal(v.total,0);
  assert.equal(v.alternatives.length,0);
  assert.equal(v.hiddenPool.length,0);
  assert.equal(v.others.length,0);
 }finally{session.dispose();}
});

test('jonction : changement de GPS final conserve le train de 11 h 22 sans la marche précédente',()=>{
 const newTask={label:'Jonction',fromCity:'Albertville',toCity:'Voiron',from:HOME,to:MISSION,
  earliestDeparture:at(11,0),latestArrival:at(15,0),toPrecision:'adresse',exactTarget:true};
 const train={...bus(at(11,22),at(13,58),STOP1,STOP2,{fromName:'Albertville',toName:'Voiron'}),mode:'Train'};
 const prior={task:{...newTask,to:STOP2,toPrecision:'ville',approximateTo:true,walkMaxMeters:3000},
  picks:[{journey:{legs:[train,{kind:'walk',mode:'Marche'}]}}]};
 const saved=H.previousArrivalJourneys(newTask,prior);
 assert.equal(saved.length,1);
 assert.equal(saved[0].length,1);
 assert.equal(saved[0][0].departure,at(11,22));
 assert.equal(H.previousArrivalJourneys({...newTask,earliestDeparture:at(11,30)},prior).length,1);
 assert.deepEqual(H.previousArrivalJourneys({...newTask,latestArrival:at(14,30)},prior),[]);
 assert.equal(H.previousOnly(saved,{others:[{legs:[train],computing:true}]}).length,1);
 assert.equal(H.previousOnly(saved,{others:[{legs:[train]}]}).length,0);
 assert.equal(H.previousOnly(saved,{others:[]}).length,1);
});

test('train raté : le premier départ futur est visible même s’il arrive après la mission',()=>{
 const task={label:'Jonction',afterMissedTransport:true,from:HOME,to:MISSION,
  earliestDeparture:at(11,23),latestArrival:at(15,0)};
 const journey=(h,m,end)=>H.assess({source:'TER',legs:[bus(at(h,m),end,HOME,MISSION)]},task);
 const missed=journey(11,22,at(13,20)),late=journey(11,45,at(15,5));
 const first=journey(12,0,at(14,0)),second=journey(12,30,at(14,25));
 assert.ok(missed.reasons.includes('départ avant la relance'));
 assert.equal(H.nextDepartureAfterMiss({task,others:[second,late,first,missed]},Date.parse(at(11,23))),late);
 assert.equal(H.nextDepartureAfterMiss({task,others:[first,second]},Date.parse(at(12,15))),second);
 assert.equal(H.nextDepartureAfterMiss({task,others:[missed]},Date.parse(at(11,23))),null);
});

test('relance après la limite : le moteur cherche en départ et la fiche conserve le retard',async()=>{
 const task={label:'Jonction',afterMissedTransport:true,from:HOME,to:MISSION,
  earliestDeparture:at(15,5),latestArrival:at(15,0)};
 let query,finish;
 const done=new Promise(resolve=>{finish=resolve;});
 const session=H.createSession({tasks:[task],providers:{test:{name:'Test',enabled:()=>true,run:async t=>{
  query=H.queryWindow(t);
  return [{source:'Test',legs:[bus(at(15,15),at(16,0),HOME,MISSION)]}];
 }}},onUpdate:(_,v)=>{if(v.done)finish(v);}});
 try{
  const v=await done;
  assert.equal(query.arriveBy,false);
  const next=H.nextDepartureAfterMiss(v,Date.parse(at(15,5)));
  assert.equal(next.slackMinutes,-60);
  assert.equal(next.feasible,false);
 }finally{session.dispose();}
});

test('en relance un départ après fermeture reste visible avec un avertissement',()=>{
 const task={label:'Jonction',afterMissedTransport:true,from:HOME,to:MISSION,
  earliestDeparture:at(17,15),latestArrival:at(17,0),siteCloseMinutes:17*60+30};
 const journey=H.assess({source:'TER',legs:[bus(at(17,35),at(18,40),HOME,MISSION)]},task);
 assert.ok(journey.reasons.some(r=>r.includes('fermeture prévue du site')));
 assert.ok(!journey.reasons.includes('trajet hors plage de jour ou date de mission'));
 assert.equal(journey.feasible,false);
 assert.equal(H.nextDepartureAfterMiss({task,others:[journey]},Date.parse(at(17,15))),journey);
});

test('les marches distinguent l’adresse de mission du repère d’un arrêt',()=>{
 const task={from:HOME,to:MISSION,fromName:'Albertville, 73',fromAddress:'12 rue de la Livraison, Albertville',
  toName:'Voiron, 38',toAddress:'10 rue Louis Armand, Voiron',approximateFrom:true};
 const approach={kind:'walk',from:'Albertville, 73',to:'École Saint-François',fromPoint:HOME,toPoint:STOP1};
 assert.equal(H.walkingEndpoint(approach,task,'from').address,task.fromAddress);
 assert.equal(H.walkingEndpoint(approach,task,'from').approximate,true);
 assert.equal(H.walkingEndpoint(approach,task,'to').address,'');
 assert.equal(H.walkingEndpoint(approach,task,'to').name,'École Saint-François');
 const last={kind:'walk',fromPoint:STOP2,toPoint:MISSION};
 assert.equal(H.walkingEndpoint(last,task,'to').address,task.toAddress);
});

test('Voiron ligne 31 : afficher Leprince Ringuet de la gare à Louis Néel, sans modifier le sens inverse',()=>{
 const gare={lat:45.363,lon:5.592},neel={lat:45.381,lon:5.579};
 const leg=bus(at(13,59),at(14,9),gare,neel,{line:'31',fromName:'Voiron, SNCF',toName:'Louis Néel'});
 assert.equal(H.directionForLeg({...leg,headsign:'Voiron'}),'Leprince Ringuet');
 assert.equal(H.directionForLeg({...leg,headsign:'Voiron, LEPRINCE RINGUET'}),'Leprince Ringuet');
 assert.equal(H.directionForLeg({...leg,from:leg.to,to:leg.from,headsign:'Paviot'}),'Paviot');
 assert.equal(H.directionForLeg({...leg,line:'32',headsign:'Voiron'}),'');
 assert.equal(H.directionForLeg({...leg,line:'32',headsign:'Voiron',terminus:'Mairie'}),'Mairie');
});

test('ligne 31 : variantes Gare de Voiron et coordonnées absentes dans une fiche enregistrée',()=>{
 const task={toCity:'Voiron'};
 const leg={mode:'Bus',line:'Bus 31',headsign:'Voiron (38)',from:'Gare SNCF de Voiron',to:'Voiron - Louis Néel'};
 assert.equal(H.directionForLeg(leg,task),'Leprince Ringuet');
 assert.equal(H.directionForLeg({...leg,from:'Gare SNCF - Voiron'},task),'Leprince Ringuet');
 assert.equal(H.directionForLeg({...leg,from:'Voiron Gare Routière Nord'},task),'Leprince Ringuet');
 assert.equal(H.directionForLeg({...leg,from:leg.to,to:leg.from},task),'');
 assert.equal(H.directionForLeg({...leg,headsign:'Voiron, Paviot'},task),'Voiron, Paviot');
});

test('GTFS national : chaque portion conserve son propre terminus',()=>{
 const row={operator:'sncf',date:'2026-11-30',originStop:{name:'Ambérieu'},destinationStop:{name:'Annecy'},transferStop:{name:'Aix'},
  legs:[{line:'K23',headsign:'17984',terminus:'Aix-les-Bains le Revard',departure:'16:33:00',arrival:'17:18:00'},
   {line:'K21',headsign:'17580',terminus:'Annecy',departure:'17:33:00',arrival:'18:15:00'}]};
 const result=H.fromNationalGTFS([row],'sncf')[0];
 assert.deepEqual(result.legs.map(l=>H.directionForLeg(l)),['Aix-les-Bains le Revard','Annecy']);
});

test('un trajet arrêt à arrêt distingue les deux marches manquantes',()=>{
 const task={from:HOME,to:MISSION};
 const ride=bus(at(8,0),at(8,25),STOP1,STOP2);
 assert.deepEqual(H.missingWalkLabels({legs:[ride]},task),['Approche à pied non calculée','Marche finale non calculée']);
 assert.deepEqual(H.missingWalkLabels({legs:[{kind:'walk',fromPoint:HOME,toPoint:STOP1},ride]},task),['Marche finale non calculée']);
 assert.deepEqual(H.missingWalkLabels({legs:[ride]},{from:STOP1,to:STOP2}),[]);
});

test('le résumé distingue le quota piéton d’une erreur du moteur',()=>{
 const labels=['Marche finale non calculée'];
 assert.equal(H.walkStatusLabel({computing:true},labels),'Marches en cours de calcul');
 assert.match(H.walkStatusLabel({missing:['marches non calculées (quota de la fiche)']},labels),/itinéraire non vérifié/);
 assert.match(H.walkStatusLabel({missing:['marche non calculée (erreur du moteur piéton)']},labels),/erreur du moteur piéton/);
 assert.equal(H.walkStatusLabel({},labels),labels[0]);
});

test('une relance piétonne calcule les approches ignorées par quota',async()=>{
 const task={from:HOME,to:MISSION,latestArrival:at(9,30)};
 const ride=bus(at(8,0),at(8,25),STOP1,STOP2);
 const original=H.assess({source:'Test',sources:['Test'],legs:[ride],missing:['marches non calculées (quota de la fiche)']},task);
 const result=await H.retryMissingWalks(original,task,fakeRouter());
 assert.deepEqual(result.legs.map(l=>l.kind),['walk','transit','walk']);
 assert.equal(result.missing.length,0);
 assert.equal(result.price,original.price);
});

test('la sélection de six trajets privilégie le créneau et réserve une place au départ de secours',()=>{
 const task={from:HOME,to:MISSION,latestArrival:at(15,0)};
 const others=Array.from({length:12},(_,i)=>({feasible:true,slackMinutes:15+i*20,marginMinutes:15,
  durationMinutes:25,legs:[bus(at(8,i),at(8,25+i),HOME,MISSION)]})).reverse();
 assert.equal(H.selectJourneyCards({task,others}).length,6);
 assert.equal(H.selectJourneyCards({task,others})[0].slackMinutes,15);
 assert.equal(H.selectJourneyCards({task,others},others[0]).length,5);
});

test('deux marches ou correspondances pour le même premier bus ne prennent qu’une place',()=>{
 const task={from:HOME,to:MISSION,latestArrival:at(15,0)};
 const first=bus(at(8,0),at(8,25),HOME,STOP2);
 const candidate=(ride,walk,slack)=>({feasible:true,slackMinutes:slack,marginMinutes:15,durationMinutes:25,legs:[ride,walk]});
 const walk={kind:'walk',fromPoint:STOP2,toPoint:MISSION};
 const best=candidate(first,walk,15),duplicate=candidate(first,{...walk,durationSeconds:420},45);
 const next=candidate({...first,departure:at(9,0),arrival:at(9,25)},walk,20);
 assert.deepEqual(H.selectJourneyCards({task,others:[duplicate,next,best]}),[best,next]);
 assert.deepEqual(H.selectJourneyCards({task,others:[duplicate,next,best]},best),[next]);
});

test('une même course GTFS depuis deux arrêts ne masque pas une autre course',()=>{
 const task={from:HOME,to:MISSION,latestArrival:at(15,0)};
 const candidate=(mode,from,minute,tripId,feasible)=>({feasible,slackMinutes:30,marginMinutes:15,durationMinutes:25,
  legs:[{...bus(at(8,minute),at(8,25),HOME,MISSION,{fromName:from}),mode,gtfsRaw:{tripId,network:'Test',date:'2026-11-16'}}]});
 for(const mode of ['Bus','Train']){
  const first=candidate(mode,'Gare',0,'A',false),second=candidate(mode,'Mairie',5,'A',true);
  const other=candidate(mode,'Gare',0,'B',true);
  assert.equal(H.boardingKey(first),H.boardingKey(second),mode);
  assert.deepEqual(H.selectJourneyCards({task,others:[first,second,other]}),[second,other],mode);
 }
});

test('la recherche termine automatiquement les marches du trajet proposé après un premier échec',async()=>{
 const actual=fakeRouter();
 let tries=0,finish;
 const final=new Promise(resolve=>{finish=resolve;});
 const ride=bus(at(8,0),at(8,25),STOP1,STOP2);
 const session=H.createSession({
  tasks:[{label:'Aller',from:HOME,to:MISSION,latestArrival:at(9,30)}],
  providers:{local:{name:'Local',enabled:()=>true,run:async()=>[{source:'Local',legs:[ride]}]}},
  router:{route:(a,b)=>++tries<=2?Promise.resolve(null):actual.route(a,b)},
  onUpdate:(_,view)=>{if(view.done)finish(view);}
 });
 try{
  const v=await final;
  const [proposal]=H.selectJourneyCards(v,null);
  assert.ok(proposal);
  assert.deepEqual(H.missingWalkLabels(proposal,v.task),[]);
  assert.ok(proposal.legs.some(leg=>leg.kind==='walk'));
 }finally{session.dispose();}
});

test('trois moteurs terminent leurs candidats sans valider les marches indisponibles',async()=>{
 let finish,calls=0;
 const final=new Promise(resolve=>{finish=resolve;});
 const providers=Object.fromEntries(['A','B','C'].map((name,group)=>[name,{
  name,enabled:()=>true,run:async()=>Array.from({length:12},(_,i)=>({
   source:name,legs:[bus(at(7,i*2),at(7,20+i*2),
    {lat:STOP1.lat+(i+12*group)*0.0002,lon:STOP1.lon},
    {lat:STOP2.lat+(i+12*group)*0.0002,lon:STOP2.lon},{line:name+i})]
  }))
 }]));
 const session=H.createSession({
  tasks:[{label:'Aller',from:HOME,to:MISSION,latestArrival:at(9,30)}],providers,
  router:{route:async()=>{calls++;return {status:'unavailable'};}},
  onUpdate:(_,view)=>{if(view.done)finish(view);}
 });
 try{
  const v=await final;
  assert.ok(H.selectJourneyCards(v,null).length>0);
  assert.ok(calls>=72&&calls<=108+40,'appels marche : '+calls);
  assert.ok([...v.picks.map(p=>p.journey),...v.others].every(j=>!j.computing&&!j.feasible));
 }finally{session.dispose();}
});

test('la fiche horaire survit à un doublon reçu pendant le calcul des marches',async()=>{
 const ride=bus(at(8,0),at(8,25),STOP1,STOP2);
 const raw={routeId:'R1',from:'S1',to:'S2',serviceDate:'2026-11-16',networkUrls:['https://example.org/gtfs.zip']};
 const router=fakeRouter();
 let release;
 const gate=new Promise(resolve=>{release=resolve;});
 let started;
 const routing=new Promise(resolve=>{started=resolve;});
 const session=H.createSession({
  tasks:[{label:'Aller',from:HOME,to:MISSION,latestArrival:at(9,30)}],providers:{},
  router:{route:async(a,b)=>{started();await gate;return router.route(a,b);}}
 });
 try{
  const first=session.ingest('Aller','A',[{source:'A',legs:[{...ride,gtfsRaw:{routeId:'autre-flux',from:'ancien-arrêt'}}]}]);
  await routing;
  await session.ingest('Aller','B',[{source:'B',legs:[
   {kind:'walk',mode:'Marche',fromPoint:HOME,toPoint:STOP1,departure:at(7,55),arrival:at(8,0)},
   {...ride,gtfsRaw:raw,terminus:'Gare centrale'}
  ]}]);
  release();
  await first;
  const view=session.view('Aller');
  const [trip]=H.selectJourneyCards(view,null);
  assert.deepEqual(H.scheduleSourceForLeg(trip.legs.find(l=>l.line===ride.line)),raw);
  assert.equal(trip.legs.find(l=>l.line===ride.line).terminus,'Gare centrale');
 }finally{release();session.dispose();}
});

test('une nouvelle fiche horaire invalide le rendu même si le trajet reste identique',()=>{
 const stopRender=new Error('début du rendu');
 const host={childNodes:[{}],querySelectorAll(){throw stopRender;}};
 const ride=bus(at(8,0),at(8,25),STOP1,STOP2);
 const view={others:[{legs:[ride]}]};
 const redraw=()=>assert.throws(()=>H.render(host,view),error=>error===stopRender);
 redraw();
 assert.doesNotThrow(()=>H.render(host,view));
 ride.gtfsRaw={routeId:'R1',from:'S1',to:'S2',serviceDate:'2026-11-16',networkUrls:['https://example.org/gtfs.zip']};
 redraw();
 assert.doesNotThrow(()=>H.render(host,view));
});

test('jonction : le temps restant inclut la marche directe après la fin des moteurs',async()=>{
 let resolveWalk,finish;
 const done=new Promise(resolve=>{finish=resolve;});
 const session=H.createSession({
  tasks:[{label:'Jonction',from:HOME,to:STOP1,earliestDeparture:at(8,30),latestArrival:at(9,30)}],
  providers:{rapide:{name:'Rapide',enabled:()=>true,run:async()=>[]}},
  router:{route:()=>new Promise(resolve=>{resolveWalk=resolve;})},
  enrichmentMs:5000,
  onUpdate:(label,view)=>{if(label==='Jonction'&&view.done)finish(view);}
 });
 try{
  await new Promise(resolve=>setImmediate(resolve));
  const pending=session.view('Jonction');
  assert.equal(pending.pending,1);
  assert.equal(pending.percent,50);
  assert.ok(pending.remainingMs>0&&pending.remainingMs<=5000);
  resolveWalk(null);
  const complete=await done;
  assert.equal(complete.percent,100);
  assert.equal(complete.remainingMs,0);
 }finally{session.dispose();}
});
test('la durée réelle de chaque moteur (succès et échec) est mesurée et exposée dans view() (23/11/2026 : « cherche encore, optimise » — distinguer où va le temps sans deviner)',async()=>{
 const providers={
  rapide:{name:'Rapide',enabled:()=>true,run:async()=>{await new Promise(r=>setTimeout(r,5));return [];}},
  lent:{name:'Lent',enabled:()=>true,run:()=>new Promise(()=>{})}
 };
 // Attendre la fin via onUpdate (pas un délai fixe) : un délai fixe devient incertain sous charge CPU
 // (centaines d'autres tests du fichier exécutés juste avant), rendant ce test parfois faussement en échec.
 // Marge généreuse (5 ms / 200 ms) pour la même raison : sous charge, quelques dizaines de ms de gigue sur
 // un minuteur ne doivent pas faire basculer le moteur rapide dans le délai du moteur lent.
 let finish;
 const done=new Promise(resolve=>{finish=resolve;});
 const s=H.createSession({tasks:[{label:'Aller',from:HOME,to:MISSION,latestArrival:at(9,30)}],providers,router:fakeRouter(),timeoutMs:200,
  onUpdate:(label,view)=>{if(label==='Aller'&&view.done)finish(view);}});
 const v=await done;
 assert.equal(v.done,true);
 // Node timers may fire slightly before the nominal delay; elapsed time is rounded by Date.now().
 assert.ok(Number.isFinite(v.durationsMs.Rapide)&&v.durationsMs.Rapide>=0,'durée mesurée pour le moteur rapide');
 assert.ok(!v.errors.Rapide,'le moteur rapide doit réussir');
 assert.ok(v.durationsMs.Rapide<v.durationsMs.Lent,'le moteur rapide doit finir avant le moteur expiré');
 assert.ok(Number.isFinite(v.durationsMs.Lent)&&v.durationsMs.Lent>=150,'durée mesurée aussi pour le moteur qui expire');
 assert.match(v.errors.Lent,/délai fournisseur dépassé/);
 s.dispose();
});
test('la durée réelle de chaque moteur est affichée dans le détail par moteur, succès et échec',()=>{
 const hub=require('fs').readFileSync(__dirname+'/../transport-mission-hub.js','utf8');
 assert.match(hub,/const dureeTxt=n=>\{const ms=v\.durationsMs&&v\.durationsMs\[n\];/);
 assert.match(hub,/'❌ '\+n\+' : '\+e\+dureeTxt\(n\)/);
 assert.match(hub,/'✅ '\+n\+' : '\+count\+.*detail\+dureeTxt\(n\)/);
});

test('TeMo’b : retard affichable uniquement pour une course, un arrêt et une heure concordants',async()=>{
 const varint=value=>{const bytes=[];let left=BigInt(value);while(left>127n){bytes.push(Number(left&127n)|128);left>>=7n;}return [...bytes,Number(left)];};
 const number=(field,value)=>[field*8,...varint(value)];
 const block=(field,payload)=>[field*8+2,...varint(payload.length),...payload];
 const str=(field,value)=>block(field,[...Buffer.from(value)]);
 const planned='2026-11-29T15:50:00Z';
 const now=Date.parse('2026-11-29T15:46:49Z');
 const trip=[...str(1,'t1'),...str(3,'20261129'),...str(5,'D25')];
 const event=[...number(1,90),...number(2,Date.parse(planned)/1000+90)];
 const stop=[...str(4,'stop1'),...block(3,event)];
 const update=[...block(1,trip),...block(2,stop)];
 const message=new Uint8Array([...block(1,number(3,now/1000)),...block(2,block(3,update))]);
 const row={tripId:'t1',routeId:'D25',from:'stop1',serviceDate:'2026-11-29',departure:planned};
 const feed=H.gtfsRealtimeDepartures(message,now);
 assert.deepEqual(H.gtfsBoardingUpdate(row,feed),{minutes:2,timestamp:now});
 const selective=await H.gtfsRealtimeDepartures(message,now,true);
 const lines=await H.gtfsRealtimeDepartures(message,now,true,false,true);
 assert.deepEqual(await lines.select(new Set(['D25'])),feed);
 assert.equal((await lines.select(new Set(['D26']))).departures.size,0);
 const selection=await selective.select(new Set(['t1']));
 assert.deepEqual(selection,feed);
 assert.equal((await selective.select(new Set(['t2']))).departures.size,0);
 assert.equal(await selective.select(new Set(['t1']),{aborted:true}),null);
 assert.deepEqual(await selective.select(new Set(['t1'])),feed);
 assert.throws(()=>H.gtfsRealtimeDepartures(new Uint8Array(512*1024+1),now));
 assert.throws(()=>H.gtfsRealtimeDepartures(new Uint8Array(3*1024*1024+1),now,true));
 assert.equal(H.gtfsBoardingUpdate({...row,from:'stop2'},feed),null);
 assert.equal(H.gtfsBoardingUpdate({...row,routeId:'D24'},feed),null);
 assert.equal(H.gtfsBoardingUpdate({...row,departure:'2026-11-29T16:30:00Z'},feed),null);
 assert.equal(H.gtfsBoardingUpdate({...row,serviceDate:'2026-11-30'},feed),null);
 const duplicate=H.gtfsRealtimeDepartures(new Uint8Array([...message,...block(2,block(3,update))]),now);
 assert.equal(H.gtfsBoardingUpdate(row,duplicate),null);
 assert.equal(H.gtfsRealtimeDepartures(message,now-61000).departures.size,0);
 assert.equal(H.gtfsRealtimeDepartures(message,now+301000).departures.size,0);
 assert.throws(()=>H.gtfsRealtimeDepartures(message.subarray(0,-1),now));
 const prediction=block(3,number(2,Date.parse(planned)/1000+90));
 const forecastStop=block(2,[...str(4,'stop1'),...prediction]);
 const raw=new Uint8Array([...block(1,number(3,now/1000)),...block(2,block(3,[...block(1,trip),...forecastStop]))]);
 const forecast=H.gtfsRealtimeDepartures(raw,now);
 const unique={...row,uniqueBoarding:true};
 assert.equal(H.gtfsBoardingUpdate(unique,forecast),null);
 const estimate=r=>H.gtfsBoardingUpdate(r,forecast,undefined,true);
 assert.deepEqual(estimate(unique),{minutes:2,timestamp:now,estimated:true});
 for(const change of [{uniqueBoarding:false},{routeId:'D24'},{frequencyBased:true},
   {serviceDate:'2026-11-30'},{departure:'2026-11-29T14:40:00Z'},{departure:'2026-11-29T15:52:00Z'}]){
  assert.equal(estimate({...unique,...change}),null);
 }
 const updates=forecast.departures.get(JSON.stringify(['t1','stop1']));
 updates.push(updates[0]);
 assert.equal(estimate(unique),null);
});

test('Retour GPS à 18 h 21 : écarte les trajets partis, même pendant le calcul et au-delà de la fermeture du site',async()=>{
 const earliestDeparture=at(18,21);
 const times=[at(16,48),at(18,20),at(18,25)];
 let finish;
 const final=new Promise(resolve=>{finish=resolve;});
 const session=H.createSession({
  tasks:[{label:'Retour',from:STOP1,to:STOP2,earliestDeparture,liveGps:true}],
  providers:{test:{name:'Horaires test',enabled:()=>true,run:async task=>{
   assert.deepEqual(task.from,STOP1);
   assert.equal(H.queryWindow(task).when,earliestDeparture);
   return times.map((departure,i)=>({source:'Horaires test',legs:[bus(departure,at(20,46),STOP1,STOP2,{line:String(i)})]}));
  }}},
  onUpdate:(_,view)=>{
   for(const journey of [...view.picks.map(p=>p.journey),...view.others,...view.hiddenPool]){
    assert.ok(Date.parse(journey.departure)>=Date.parse(earliestDeparture));
   }
   if(view.done)finish(view);
  }
 });
 try{
  const result=await final;
  assert.deepEqual(H.selectJourneyCards(result,null).map(j=>j.departure),[times[2]]);
 }finally{session.dispose();}
});

test('mission reading: defer background list refresh until the sheet closes',()=>{
 const src=require('node:fs').readFileSync(require.resolve('../app.js'),'utf8');
 const start=src.indexOf('  let rafraichissementLectureTimer =');
 const end=src.indexOf('  function afficher()',start);
 assert.ok(start>=0&&end>start);
 const feuille={hidden:false}, liste={querySelector:()=>null}, etat={onglet:'missions',alertes:[],missions:[]};
 let observer, renders=0, counters=0, restores=0;
 class Observer{constructor(cb){observer=cb;}observe(){}}
 const run=new Function('$','etat','MutationObserver','performance','dernierDefilement','ancreLectureMissions','restaurerLectureMissions','majPastille','seulesNouvelles','document','listeMissions','afficher','estDisponible','FI','deliveryCarSource','alertesVisibles',src.slice(start,end)+';return rafraichirLectureMissions;');
 const refresh=run(k=>k==='feuille'?feuille:k==='liste'?liste:null,etat,Observer,{now:()=>1000},0,()=>[],()=>restores++,()=>counters++,a=>a,{querySelectorAll:()=>[]},()=>renders++,()=>renders++,()=>true,{deliveryCarNonRevue:()=>false},()=>null,()=>etat.alertes);
 refresh(true);refresh(false);refresh(true);
 assert.equal(renders,0);assert.equal(counters,0);
 feuille.hidden=true;observer();
 assert.equal(renders,1);assert.equal(counters,1);assert.equal(restores,1);
 observer();assert.equal(renders,1);
});
test('automatic transport prefetch cannot trigger explicit scrolling',()=>{
 const src=require('node:fs').readFileSync(require.resolve('../app.js'),'utf8');
 assert.match(src,/const navigationVolontaire = event\?\.isTrusted === true/);
 assert.match(src,/if \(navigationVolontaire\) \{\s*existing\.style\.display = '';\s*existing\.scrollIntoView/);
 assert.match(src,/if \(navigationVolontaire\) panel\.scrollIntoView/);
});

test('TCL complete daily grid combines exact platform and equivalent stop departures',async()=>{
 const src=require('node:fs').readFileSync(require.resolve('../transport-mission-hub.js'),'utf8');
 const start=src.indexOf('async function dayScheduleForLeg(raw){');
 const end=src.indexOf(' if(!raw?.networkUrls?.length',start);
 const dedupStart=src.indexOf('function uniqueDayScheduleRows(rows){');
 const dedupEnd=src.indexOf('function hmFromSeconds',dedupStart);
 assert.ok(start>=0&&end>start&&dedupStart>=0&&dedupEnd>dedupStart);
 const row=(d,a,t)=>({departureSeconds:d,arrivalSeconds:a,terminus:t});
 const first=row(28800,29400,'Terminus A'),second=row(29400,30000,'Terminus A');
 const calls=[];
 const run=new Function('tclLineSource','readFeed',src.slice(dedupStart,dedupEnd)+src.slice(start,end)+' return readFeed(raw); } return dayScheduleForLeg;');
 const raw={tclLine:true,line:'C1',routeId:'route1',from:'a1',to:'b1',fromName:'Départ',toName:'Arrivée',serviceDate:'2026-12-03'};
 const schedule=run(async r=>({...r,tclLine:false,networkUrls:['full.zip']}),async r=>{calls.push(r);return r.routeId?[first]:[second,first];});
 assert.deepEqual(await schedule(raw),[first,second]);
 assert.equal(calls.length,2);
 assert.equal(calls[1].routeId,null);
 assert.equal(calls[1].serviceDate,raw.serviceDate);
 assert.equal(calls[1].line,raw.line);
 assert.equal(calls[1].fromName,raw.fromName);
 assert.equal(calls[1].toName,raw.toName);
});

test('TCL C1 real archived timetable: both directions match independent GTFS stop sequence and calendar enumeration',async()=>{
 const fs=require('node:fs'),path=require('node:path');
 const manifest=require('../data/tcl-lines/manifest.json');
 const line=manifest.lines.C1;
 const loader=require('../transport-gtfs-loader.js');
 const planner=require('../sibra-planner.js');
 const index=require('../transport-gtfs-index.js');
 const file=fs.readFileSync(path.join(__dirname,'../data/tcl-lines',line.file));
 // A rolling archive no longer necessarily contains the original audit day.
 const raw=await loader.loadResource({format:'GTFS',url:'https://example.invalid/'+line.file},{fetcher:async()=>new Response(file,{headers:{'content-type':'application/zip'}}),retainSourceTables:true});
 assert.ok(raw);
 const calendar=planner.parseGtfsCsv(raw.files['calendar.txt']||'');
 const exceptions=planner.parseGtfsCsv(raw.files['calendar_dates.txt']||'');
 const routeTrips=planner.parseGtfsCsv(raw.files['trips.txt']||'');
 const used=new Set(routeTrips.map(t=>t.service_id));
 const weekdays=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
 const dates=new Set();
 const toDate=k=>new Date(k.slice(0,4)+'-'+k.slice(4,6)+'-'+k.slice(6,8)+'T00:00:00Z');
 for(const c of calendar.filter(c=>used.has(c.service_id))){
   for(let d=toDate(c.start_date),end=toDate(c.end_date),i=0;d<=end&&i<3700;d.setUTCDate(d.getUTCDate()+1),i++){
     if(c[weekdays[d.getUTCDay()]]==='1')dates.add(d.toISOString().slice(0,10));
   }
 }
 for(const x of exceptions)if(x.exception_type==='1'&&used.has(x.service_id))dates.add(toDate(x.date).toISOString().slice(0,10));
 const activeOn=day=>{
   const key=day.replaceAll('-',''), weekday=weekdays[new Date(day+'T00:00:00Z').getUTCDay()];
   const services=new Set(calendar.filter(x=>x.start_date<=key&&x.end_date>=key&&x[weekday]==='1').map(x=>x.service_id));
   for(const x of exceptions.filter(x=>x.date===key)){if(x.exception_type==='1')services.add(x.service_id);else if(x.exception_type==='2')services.delete(x.service_id);}
   return routeTrips.some(t=>services.has(t.service_id));
 };
 const valid=[...dates].sort().filter(activeOn);
 assert.ok(valid.length,'C1 archive must contain at least one active service day');
 const today=new Date().toISOString().slice(0,10);
 const day=valid.find(d=>d>=today)||valid.at(-1);
 const feed=await loader.loadResource({format:'GTFS',url:'https://example.invalid/'+line.file},{fetcher:async()=>new Response(file,{headers:{'content-type':'application/zip'}}),retainSourceTables:true,indexServiceDates:[day]});
 assert.ok(feed);
 const table=n=>planner.parseGtfsCsv(feed.files[n+'.txt']||'');
 const tables={stops:table('stops'),routes:table('routes'),trips:table('trips'),stop_times:table('stop_times'),calendar:table('calendar'),calendar_dates:table('calendar_dates')};
 const key=day.replaceAll('-',''), services=new Set(tables.calendar.filter(x=>x.start_date<=key&&x.end_date>=key&&x[weekdays[new Date(day+'T00:00:00Z').getUTCDay()]]==='1').map(x=>x.service_id));
 for(const x of tables.calendar_dates.filter(x=>x.date===key)){if(x.exception_type==='1')services.add(x.service_id);else if(x.exception_type==='2')services.delete(x.service_id);}
 const trips=new Map(tables.trips.filter(t=>services.has(t.service_id)).map(t=>[t.trip_id,t]));
 const grouped=new Map();
 for(const x of tables.stop_times){if(!trips.has(x.trip_id))continue;if(!grouped.has(x.trip_id))grouped.set(x.trip_id,[]);grouped.get(x.trip_id).push(x);}
 const pairs=new Map();
 for(const [id,stops] of grouped){stops.sort((a,b)=>Number(a.stop_sequence)-Number(b.stop_sequence));for(let i=0;i<stops.length-1;i++){const a=stops[i],b=stops[i+1];if(a.stop_id===b.stop_id||a.pickup_type==='1'||b.drop_off_type==='1')continue;const k=JSON.stringify([trips.get(id).route_id,a.stop_id,b.stop_id]);if(!pairs.has(k))pairs.set(k,new Set());pairs.get(k).add(id);}}
 assert.ok(pairs.size>0,'C1 archive must contain active departures on the audited day');
 const chosen=[...pairs].sort((a,b)=>b[1].size-a[1].size).slice(0,12);
 for(const [k,expected] of chosen){const [route,from,to]=JSON.parse(k);const rides=index.directTrips(feed.files,feed.index,day,from,to).filter(x=>String(x.routeId)===route);const actual=new Set(rides.map(x=>x.tripId));for(const id of expected)assert.ok(actual.has(id),'Missing C1 trip '+id+' for '+k);}
});

test('SNCF searches wider stations when only indirect journeys are found',async()=>{
 const radii=[];
 const app={CPNationalGTFSJourneys:{loadAndSearch:async p=>{radii.push(p.radiusMeters);return {journeys:p.radiusMeters===3000?[{legs:[{},{}]}]:[]};}}};
 const resource={url:'https://example.org/region.zip',bounds:[44,3.6,46.7,7.4]};
 const provider=H.makeProviders(app,{nationalGTFSResources:{sncf:resource}}).national_sncf;
 await provider.run({from:{lat:45.9,lon:6.12},to:{lat:45.76,lon:4.85},latestArrival:at(12,0)});
 assert.deepEqual(radii,[3000,5000]);
});

test('SNCF does not search wider when a direct train is already available',async()=>{
 const radii=[];
 const app={CPNationalGTFSJourneys:{loadAndSearch:async p=>{radii.push(p.radiusMeters);return {journeys:[{operator:'sncf',date:'2026-12-03',departure:'08:00:00',arrival:'10:00:00',originStop:{name:'Annecy',lat:45.9,lon:6.12},destinationStop:{name:'Lyon',lat:45.76,lon:4.85},tripId:'test-direct'}]};}}};
 const provider=H.makeProviders(app,{nationalGTFSResources:{sncf:{url:'https://example.org/region.zip',bounds:[44,3.6,46.7,7.4]}}}).national_sncf;
 await provider.run({from:{lat:45.9,lon:6.12},to:{lat:45.76,lon:4.85},latestArrival:at(12,0)});
 assert.deepEqual(radii,[3000]);
});

test('rail ranking retains distinct connections but merges exact duplicates',()=>{
 const task={latestArrival:at(12,0)};
 const ride=(dep,arr,from,to,id)=>({...bus(dep,arr,from,to,{line:id,provider:'SNCF'}),mode:'Train',gtfsRaw:{network:'SNCF',tripId:id,date:'2026-11-16'}});
 const first=ride(at(8,0),at(8,30),HOME,STOP1,'T1');
 const make=(id,minute)=>H.assess({source:'SNCF',sources:['SNCF'],missing:[],legs:[first,ride(at(9,minute),at(10,minute),STOP1,MISSION,id)]},task);
 const a=make('T2',0),b=make('T3',20);
 assert.equal(H.rank([a,b,{...a}],task).total,2);
 const ranked=H.rank([a,b,{...a}],task);
 const cards=H.selectJourneyCards({task,picks:ranked.picks,others:ranked.others},null);
 assert.equal(cards.length,2,'both rail connections must survive display selection');
});

test('mission search after uses departure time and includes late arrivals',()=>{
 const local=h=>'2026-12-03T'+h+':00+01:00';
 const trip=(departure,arrival)=>({departure:local(departure),arrival:local(arrival)});
 const arrivingEarlier=trip('08:10','08:45');
 const arrivingLater=trip('07:40','08:58');
 const pastDeadline=trip('08:05','09:20');
 const view={task:{latestArrival:local('09:00')},others:[arrivingEarlier,arrivingLater],latePool:[pastDeadline]};
 const find=(view,direction,time)=>H.extraJourneysAtEdge(view,null,[],direction,Date.parse(local(time)),3).map(x=>x.journey);
 assert.deepEqual(find(view,'after','07:54'),[pastDeadline,arrivingEarlier]);
 const longWalk={...trip('07:50','08:59'),reasons:['marche trop longue (15,8 km)']};
 assert.deepEqual(find({...view,hiddenPool:[longWalk]},'after','07:39'),[arrivingLater,pastDeadline,arrivingEarlier]);
 assert.deepEqual(find({...view,task:{...view.task,latestArrival:local('09:04'),pickupWindowImpossible:false}},'after','07:54'),[pastDeadline,arrivingEarlier]);
 assert.deepEqual(find({...view,task:{}},'after','07:54'),[arrivingEarlier]);
 assert.deepEqual(find(view,'before','07:54'),[arrivingLater]);
});

test('pickup opens the window and the no-toll drive sets its latest usable time',()=>{
 const fs=require('node:fs'),vm=require('node:vm');
 const src=fs.readFileSync(require.resolve('../app.js'),'utf8');
 const a=src.indexOf('  function limitePriseEnChargeSansPeage(');
 const b=src.indexOf('  async function actualiserAvantsSansPeage(',a);
 const limit=vm.runInNewContext(src.slice(a,b)+';limitePriseEnChargeSansPeage');
 const ts=t=>'2026-12-09T'+t+':00+01:00';
 const mission={delivery_end:ts('15:00')};
 const result=limit(mission,ts('09:00'),2.5);
 assert.equal(result.iso,new Date(ts('12:30')).toISOString());
 assert.equal(limit({...mission,pickup_end:ts('10:00')},ts('09:00'),2.5).iso,new Date(ts('10:00')).toISOString());
 assert.equal(limit(mission,ts('09:00'),null).dureeAConfirmer,true);
 assert.equal(limit({...mission,delivery_end:ts('10:00')},ts('09:00'),2.5).impossible,true);
 const journey=arrival=>({legs:[{kind:'ride',mode:'Bus',departure:ts('08:50'),arrival:ts(arrival)}]});
 assert.ok(!H.assess(journey('09:20'),{latestArrival:result.iso}).reasons.some(r=>/après l’heure|marge insuffisante/.test(r)));
 assert.ok(H.assess(journey('12:31'),{latestArrival:result.iso}).reasons.some(r=>/après l’heure/.test(r)));
});

test('long provider walks can use a scooter only within its separate distance limit',async()=>{
 const time=t=>'2026-12-03T'+t+':00+01:00';
 const a={lat:45.70,lon:5.30},b={lat:45.71,lon:5.31},c={lat:45.75,lon:5.34};
 const trip={legs:[{kind:'bus',mode:'Bus',from:'A',to:'B',fromPoint:a,toPoint:b,departure:time('12:00'),arrival:time('12:07')},
  {kind:'walk',mode:'Marche',from:'B',to:'C',fromPoint:b,toPoint:c,departure:time('12:07'),arrival:time('15:17'),distanceMeters:15822,durationSeconds:11400}]};
 const task={from:a,to:c,latestArrival:time('16:00'),walkMaxMeters:3000};
 const router={route:async()=>({status:'calculated',distanceMeters:6000,durationSeconds:1440})};
 const options={enabled:true,maxKm:8,speedKmh:15,router};
 assert.equal((await H.completeWalks(trip,task,null,options)).legs.at(-1).kind,'scooter');
 const overLimit=await H.completeWalks(trip,task,null,{...options,maxKm:5});
 assert.equal(overLimit.legs.at(-1).kind,'walk');
 assert.ok(H.assess(overLimit,task).reasons.some(r=>r.startsWith('marche trop longue')));
});

test('cached transport views apply cumulative walking limits in every mission direction',()=>{
 const walk=distanceMeters=>({kind:'walk',mode:'Marche',distanceMeters});
 const excessive={legs:[walk(15000)],feasible:true};
 const cumulative={legs:[walk(1500),walk(1501)],feasible:true};
 const valid={legs:[walk(1500),walk(1500)],feasible:true};
 const scooter={legs:[{kind:'scooter',distanceMeters:4000}],feasible:true};
 for(const label of ['Aller','Jonction','Retour']){
  const view={task:{label,walkMaxMeters:20000},cpCachedPreview:true,total:3,picks:[{journey:excessive}],others:[valid,scooter],alternatives:[excessive],hiddenPool:[excessive],latePool:[excessive],extraRetained:[{journey:cumulative},{journey:valid}]};
  const result=H.enforceWalkingLimit(view,3);
  assert.equal(result.task.walkMaxMeters,3000);
  assert.equal(result.total,2);
  assert.deepEqual(result.picks,[]);
  assert.deepEqual(result.others,[valid,scooter]);
  assert.deepEqual(result.extraRetained,[{journey:valid}]);
  for(const key of ['alternatives','hiddenPool','latePool'])assert.deepEqual(result[key],[]);
  assert.equal(view.picks.length,1,'original cached view remains unchanged');
 }
});


test('additional-search buttons query providers and retain previous cards on successive clicks',async()=>{
 const fs=require('node:fs'),vm=require('node:vm');
 const src=fs.readFileSync(require.resolve('../transport-mission-hub.js'),'utf8');
 const start=src.indexOf(' const moreBtn=(dir)=>{');
 const end=src.indexOf('\n moreState.latestView=v;',start);
 assert.ok(start>=0&&end>start);
 const calls=[],moreState={retained:new Map(),active:false};
 const timeline=[{journey:{departure:100,arrival:300}},{journey:{departure:200,arrival:400}}];
 const answers=[[{departure:250,arrival:500}],[{departure:350,arrival:600}],[{departure:50,arrival:150}],[],[{departure:30,arrival:130},{departure:20,arrival:120}]];
 const v={task:{},searchExtra:async(...args)=>{calls.push(JSON.parse(JSON.stringify(args)));return answers.shift();}};
 const host={__cpMore:moreState};
 const context={v,timeline,moreState,host,render:()=>{},doc:{},el:()=>({}),extraKey:j=>j.departure,extraTime:(j,t,d,axis)=>j[axis]};
 const button=vm.runInNewContext(src.slice(start,end)+';moreBtn',context);
 await button('after').onclick();
 assert.deepEqual(calls[0],['after',200,[100,200],'departure']);
 assert.equal(moreState.retained.size,3);
 timeline.splice(0,timeline.length,...moreState.retained.values());
 await button('after').onclick();
 assert.deepEqual(calls[1],['after',250,[100,200,250],'departure']);
 assert.equal(moreState.retained.size,4);
 timeline.splice(0,timeline.length,...moreState.retained.values());
 await button('before').onclick();
 assert.deepEqual(calls[2],['before',100,[100,200,250,350],'departure']);
 assert.equal(moreState.retained.size,5);
 timeline.splice(0,timeline.length,...moreState.retained.values());
 await button('before').onclick();
 assert.deepEqual(calls[3],['before',50,[100,200,250,350,50],'departure']);
 assert.equal(moreState.retained.size,5);
 assert.match(moreState.notice,/Aucun nouveau trajet/);
 assert.equal(button('before').disabled,false,'empty response does not prove exhaustion');
 await button('before').onclick();
 assert.deepEqual(calls[4],['before',50,[100,200,250,350,50],'departure']);
 assert.equal(moreState.retained.size,7);
 host.__cpSort={key:'arrival',desc:false};
 await button('after').onclick();
 assert.deepEqual(calls[5],['after',600,[100,200,250,350,50,30,20],'arrival']);
 v.extraSearching=true;
 assert.equal(button('after').disabled,true);
});

test('local GTFS preserves official rail and cable transport modes',()=>{
 const cases=[[2,'Train'],[100,'Train'],[0,'Tram'],[1,'Métro'],[6,'Téléphérique'],[7,'Funiculaire'],[200,'Car'],[3,'Bus']];
 for(const [routeType,mode] of cases){
  const [j]=H.fromGTFS([{network:'Réseau test',routeType,line:'1',departure:at(8,5),arrival:at(8,35),originStop:{name:'A',...STOP1},destinationStop:{name:'B',...STOP2}}]);
  assert.equal(j.legs[0].mode,mode,String(routeType));
 }
});


test('local GTFS excludes maritime routes including mixed journeys',()=>{
 const row={network:'Réseau test',line:'1',departure:at(8,5),arrival:at(8,35),originStop:{name:'A',...STOP1},destinationStop:{name:'B',...STOP2}};
 for(const routeType of [4,1000,1010,1200])assert.equal(H.fromGTFS([{...row,routeType}]).length,0);
 assert.equal(H.fromGTFS([{...row,legs:[{...row,routeType:3},{...row,routeType:4}]}]).length,0);
 for(const routeType of [0,2,3,6,7,1300,1400])assert.equal(H.fromGTFS([{...row,routeType}]).length,1);
});


test('local GTFS missing route types never become trams',()=>{
 const row={network:'Réseau test',line:'1',departure:at(8,5),arrival:at(8,35),originStop:{name:'A',...STOP1},destinationStop:{name:'B',...STOP2}};
 for(const routeType of [undefined,null,'',' ', 'invalid'])assert.equal(H.fromGTFS([{...row,routeType}])[0].legs[0].mode,'Bus');
 for(const routeType of [0,'0'])assert.equal(H.fromGTFS([{...row,routeType}])[0].legs[0].mode,'Tram');
});


test('overlapping local and regional bus feeds merge only matching complete rides',()=>{
 const make=(provider,from=STOP1,dep=at(8,0),line='1',fare=null)=>H.assess({source:provider,sources:[provider],legs:[bus(dep,at(8,30),from,STOP2,{provider,line,fare})]},{latestArrival:at(10,0)});
 const local=make("Mont'en Bus Monteux",STOP1,at(8,0),'1',{amount:2,currency:'EUR',source:'official'});
 const regional=make('ZOU Proximité (cars régionaux PACA)',{lat:STOP1.lat+0.0001,lon:STOP1.lon});
 const merged=H.rank([local,regional]);
 assert.equal(merged.total,1);
 assert.equal(merged.picks[0].journey.price.label,'2,00 €');
 assert.equal(merged.picks[0].journey.sources.length,2);
 assert.equal(H.rank([local,make('ZOU Proximité',STOP1,at(8,1))]).total,2);
 assert.equal(H.rank([local,make('ZOU Proximité',STOP1,at(8,0),'2')]).total,2);
 assert.equal(H.rank([local,make('ZOU Proximité',{lat:STOP1.lat+0.002,lon:STOP1.lon})]).total,2);
});


test('Mont en Bus and Sorg en Bus share the official 60 minute ticket',()=>{
 const mk=(provider,h,m,line='1')=>bus(at(h,m),at(h,m+5),STOP1,STOP2,{provider,line});
 const a=mk("Mont'en Bus Monteux",8,0),b=mk("Sorg'en Bus Sorgues",8,45),c=mk("Sorg'en Bus Sorgues",9,5);
 assert.equal(H.priceOf({legs:[a]}).label,'0,60 €');
 assert.equal(H.priceOf({legs:[a,b]}).label,'0,60 €');
 assert.equal(H.priceOf({legs:[a,c]}).label,'1,20 €');
 assert.equal(H.priceOf({legs:[mk("Sorg'en Bus Sorgues",8,0,'Scolaire')]}).status,'unknown');
});


test('PLM and Grenoble Bastille use documented adult single fares',()=>{
 const plm=bus(at(8,0),at(8,10),STOP1,STOP2,{provider:'PLM Paray-le-Monial'});
 const cable={...bus(at(8,0),at(8,10),STOP1,STOP2,{provider:'Téléphérique de la Bastille Grenoble'}),mode:'Téléphérique'};
 assert.equal(H.priceOf({legs:[plm]}).label,'1,00 €');
 assert.equal(H.priceOf({legs:[cable]}).label,'6,60 €');
 assert.equal(H.priceOf({legs:[{...cable,departure:at(8,0,'2027-01-02')}]}).status,'unknown');
 assert.equal(H.priceOf({legs:[{...plm,fare:{amount:1.5,currency:'EUR',source:'official GTFS'}}]}).label,'1,50 €');
});


test('UGGO official free fares are limited to documented lines and dates',()=>{
 const mk=(line,day='2026-12-07')=>bus(at(8,0,day),at(8,30,day),STOP1,STOP2,{provider:'UGGO Gard rhodanien',line});
 for(const line of ['18','19','31'])assert.equal(H.priceOf({legs:[mk(line)]}).label,'0,00 €');
 for(const line of ['118','18 scolaire','30','121'])assert.equal(H.priceOf({legs:[mk(line)]}).status,'unknown');
 assert.equal(H.priceOf({legs:[mk('18','2026-08-31')]}).status,'unknown');
 assert.equal(H.priceOf({legs:[mk('18','2027-01-02')]}).status,'unknown');
});

test('Annecy–Annemasse : le train arrivant à 08:10 reste classé pour une prise en charge à 09:00',()=>{
 const task={label:'Aller',from:HOME,to:MISSION,windowKind:'arrival',
  windowStartMs:Date.parse(at(9,0)),windowEndMs:Date.parse(at(11,30)),
  latestArrival:at(11,30),marginMinutes:5};
 const journey={source:'SNCF',sources:['SNCF'],legs:[{
  ...bus(at(7,25),at(8,10),HOME,MISSION,{provider:'SNCF',line:'TER'}),
  mode:'Train',provider:'SNCF'
 }]};
 const assessed=H.assess(journey,task);
 assert.equal(assessed.slackMinutes,50,'50 minutes avant le début du rendez-vous à 09:00');
 assert.equal(assessed.feasible,true);
 const ranked=H.rank([assessed],task);
 assert.equal(ranked.total,1,'le TER 08:10 ne doit pas être éliminé du classement');
 assert.equal(ranked.picks[0].journey.arrival,at(8,10));
});

test('les horaires départ–arrivée sont visibles dans les cartes compactes pour chaque segment de transport, sans heure sur les marches',()=>{
 const hub=require('fs').readFileSync(require('path').join(__dirname,'../transport-mission-hub.js'),'utf8');
 assert.match(hub,/groupSameLine\(j\.legs,task\)\.map\(g=>[^\n]*\.map\(l=>\{const icon=ICON\[l\.mode\]\|\|'🚏';if\(l\.kind==='walk'\)return icon\+' '\+durationText/);
 assert.match(hub,/Number\.isFinite\(ms\(l\.departure\)\)&&Number\.isFinite\(ms\(l\.arrival\)\)/);
 assert.match(hub,/clock\(l\.departure\)\+'–'\+clock\(l\.arrival\)/);
});


test('shared feeder bus preserves distinct TER and TAC onward connections',()=>{
 const task={latestArrival:at(12,0)};
 const ride=(dep,arr,from,to,id,provider,mode)=>({...bus(dep,arr,from,to,{line:id,provider}),mode,gtfsRaw:{network:provider,tripId:id,date:'2026-11-16'}});
 const first=ride(at(6,0),at(6,30),HOME,STOP1,'SIBRA10','Sibra','Bus');
 const ter=ride(at(7,10),at(8,10),STOP1,STOP1,'LEX L2','SNCF','Car');
 const make=(id,minute)=>H.assess({source:'GTFS',sources:['GTFS'],missing:[],legs:[first,ter,ride(at(8,minute),at(9,minute),STOP1,MISSION,id,'TAC','Bus')]},task);
 const a=make('TAC1',20),b=make('TAC2',30);
 const ranked=H.rank([a,b,{...a}],task);
 assert.equal(ranked.total,2);
 assert.equal(H.selectJourneyCards({task,picks:ranked.picks,others:ranked.others},null).length,2);
});

test('GTFS national : cars TER et trains SNCF distingués sans dépendre de la ville',()=>{
 const row={operator:'sncf',date:'2026-11-30',originStop:{name:'A',lat:45.9,lon:6.1},destinationStop:{name:'B',lat:46.2,lon:6.2},departure:'07:10',arrival:'08:10'};
 for(const routeType of [3,200,201,700,702])
  assert.equal(H.fromNationalGTFS([{...row,routeType}],'sncf')[0].legs[0].mode,'Car');
 assert.equal(H.fromNationalGTFS([{...row,originStop:{...row.originStop,id:'StopPoint:OCECar TER-87746008'}}],'sncf')[0].legs[0].mode,'Car');
 for(const routeType of [2,100,109,undefined])
  assert.equal(H.fromNationalGTFS([{...row,routeType}],'sncf')[0].legs[0].mode,'Train');
});

test('GTFS national : directions techniques masquées, directions officielles conservées',()=>{
 const row={operator:'sncf',date:'2026-11-30',originStop:{name:'Annecy Gare routière',lat:45.9,lon:6.1},destinationStop:{name:'Annemasse Gare routière',lat:46.2,lon:6.2},departure:'07:10',arrival:'08:10',routeType:3};
 const read=(headsign,terminus)=>H.fromNationalGTFS([{...row,headsign,terminus}],'sncf')[0].legs[0];
 const technical=read('StopPoint:OCECar TER-87746008','Quay:1234');
 assert.equal(technical.headsign,null);
 assert.equal(technical.terminus,null);
 assert.equal(technical.to,'Annemasse Gare routière');
 assert.equal(technical.mode,'Car');
 const official=read('Annemasse Gare routière','Saint-Julien-en-Genevois');
 assert.equal(official.headsign,'Annemasse Gare routière');
 assert.equal(official.terminus,'Saint-Julien-en-Genevois');
 assert.equal(official.arrival,technical.arrival);
 assert.deepEqual(official.toPoint,technical.toPoint);
});


test('official GTFS course dedup tolerates coordinate variants but preserves distinct onward courses',()=>{
 const task={latestArrival:at(9,0),marginMinutes:5};
 const ride=(dep,arr,from,to,id)=>({...bus(dep,arr,from,to,{line:'TER',provider:'SNCF'}),mode:'Train',gtfsRaw:{network:'SNCF',routeId:'R1',tripId:id,serviceDate:'2026-11-16',from:'A',to:'B'}});
 const first=ride(at(7,0),at(8,10),HOME,STOP1,'TER1');
 const onward=ride(at(8,20),at(8,40),STOP1,MISSION,'TAC1');
 const make=(legs,source)=>H.assess({source,sources:[source],missing:[],legs},task);
 const a=make([first,onward],'A');
 const b=make([{...first,fromPoint:{...HOME,lat:HOME.lat+0.00001}},onward],'B');
 const c=make([first,{...onward,gtfsRaw:{...onward.gtfsRaw,tripId:'TAC2'}}],'C');
 assert.equal(H.rank([a,b,c],task).total,2);
});

test('partial journeys with missing walks remain visible only as unconfirmed diagnostics',()=>{
 const base={durationMinutes:60,departure:at(7,0),arrival:at(8,0),walkMeters:500,transfers:0,
  price:{status:'unknown',amounts:{}},legs:[{kind:'transit',mode:'Train',line:'TER',fromPoint:HOME,toPoint:MISSION}],
  reasons:[],feasible:false,scheduled:true};
 const incomplete=[
  {...base,legs:[{...base.legs[0],line:'TER-A'}],reasons:['marche depuis l’adresse exacte de départ non calculée']},
  {...base,legs:[{...base.legs[0],line:'TER-B'}],reasons:['marche jusqu’à l’adresse exacte d’arrivée non calculée']},
  {...base,legs:[{...base.legs[0],line:'TER-C'}],reasons:['marche de correspondance à Gare non calculée']},
  {...base,legs:[{...base.legs[0],line:'TER-D'}],reasons:['positions GPS de marche non vérifiées : arrêt → adresse']}
 ];
 const result=H.rank([...incomplete.map(j=>({...j,feasible:false,scheduled:false})),{...base,source:'complete'}]);
 assert.equal(result.total,5,'les propositions incomplètes restent visibles pour expliquer le diagnostic');
});
test('same first GTFS vehicle prefers the shorter final walking connection over a later alighting stop',()=>{
 const make=(walkMeters,arrival)=>({durationMinutes:60,departure:at(7,0),arrival,walkMeters,transfers:0,
  price:{status:'unknown',amounts:{}},feasible:true,scheduled:true,reasons:[],source:'GTFS',
  legs:[{kind:'transit',mode:'Bus',provider:'Cars Région',line:'T',fromPoint:HOME,toPoint:{...MISSION,lat:MISSION.lat+(walkMeters/100000)},departure:at(7,0),
   gtfsRaw:{network:'Cars Région Savoie',tripId:'same-bus-trip',date:'2026-12-09'}},
   {kind:'walk',fromPoint:MISSION,toPoint:MISSION,distanceMeters:walkMeters}]});
 const result=H.rank([make(1400,at(8,0)),make(650,at(8,5))]);
 assert.equal(result.total,1);
 assert.equal(result.picks[0].journey.walkMeters,650);
});

test('same TER plus same connecting bus course prefers the alighting stop with shorter verified walk',()=>{
 const make=(walkMeters,arrival,stop)=>({durationMinutes:60,departure:at(7,0),arrival,walkMeters,transfers:1,
  price:{status:'unknown',amounts:{}},feasible:true,scheduled:true,reasons:[],source:'GTFS',
  legs:[
   {kind:'transit',mode:'Train',provider:'SNCF TER',line:'TER',fromPoint:HOME,toPoint:STOP1,
    departure:at(7,0),arrival:at(7,40),gtfsRaw:{network:'SNCF',tripId:'same-ter',date:'2026-12-09',from:'Annecy',to:'Annemasse'}},
   {kind:'transit',mode:'Bus',provider:'TAC',line:'5',fromPoint:STOP1,toPoint:{...MISSION,lat:MISSION.lat+walkMeters/100000},
    departure:at(7,45),arrival,gtfsRaw:{network:'TAC',tripId:'same-tac-bus',date:'2026-12-09',from:'Annemasse Gare',to:stop}},
   {kind:'walk',fromPoint:{...MISSION,lat:MISSION.lat+walkMeters/100000},toPoint:MISSION,distanceMeters:walkMeters,durationSeconds:Math.round(walkMeters/1.2)}
  ]});
 const result=H.rank([make(1400,at(8,0),'Les Nants'),make(650,at(8,5),'Arrêt précédent')]);
 assert.equal(result.total,1);
 assert.equal(result.picks[0].journey.walkMeters,650);
});


test("Annemasse 57 route de Thonon : l'arrêt Centre de Transfusion (avant Les Nants sur le trajet du matin) est retenu si sa marche calculée est plus courte",()=>{
 const destination={lat:46.194003,lon:6.256708};
 // Coordonnées issues des arrêts TAC GTFS relevés par le test réel.
 // Les deux quais possibles sont conservés pour chaque arrêt.
 const centreTransfusion={lat:46.191175,lon:6.252184};
 const lesNants={lat:46.190948,lon:6.257622};
 const make=(stop,point,walkMeters,arrival)=>({
  durationMinutes:60,departure:at(7,10,'2026-12-09'),arrival,walkMeters,transfers:1,
  price:{status:'unknown',amounts:{}},feasible:true,scheduled:true,reasons:[],source:'GTFS',
  legs:[
   {kind:'transit',mode:'Train',provider:'SNCF TER',line:'LEX',fromPoint:HOME,toPoint:STOP1,
    departure:at(7,10,'2026-12-09'),arrival:at(8,10,'2026-12-09'),
    gtfsRaw:{network:'SNCF',tripId:'LEX-0710',date:'2026-12-09',from:'Annecy',to:'Annemasse'}},
   {kind:'transit',mode:'Bus',provider:'TAC',line:'TAC',from:'Annemasse Gare',to:stop,
    fromPoint:STOP1,toPoint:point,departure:at(8,25,'2026-12-09'),arrival,
    gtfsRaw:{network:'TAC',tripId:'TAC-course-unique',date:'2026-12-09',from:'Annemasse Gare',to:stop}},
   {kind:'walk',mode:'Marche',from:stop,to:'57 route de Thonon',fromPoint:point,toPoint:destination,
    distanceMeters:walkMeters,durationSeconds:Math.round(walkMeters/1.2)}
  ]
 });
 // Distances synthétiques injectées : ce test valide uniquement la règle de classement ; les distances de marche réelles sont mesurées dans le smoke IGN.
 const result=H.rank([
  make('Les Nants',lesNants,480,at(8,33,'2026-12-09')),
  make('Centre de Transfusion',centreTransfusion,310,at(8,32,'2026-12-09'))
 ]);
 assert.equal(result.total,1);
 assert.equal(result.picks[0].journey.legs[1].to,'Centre de Transfusion');
 assert.equal(result.picks[0].journey.walkMeters,310);
});


test('same GTFS course prefers measured walking over missing walking distance',()=>{
 const make=(walkMeters,arrival,offset)=>({durationMinutes:60,departure:at(7,0),arrival,walkMeters,transfers:0,
  price:{status:'unknown',amounts:{}},feasible:false,scheduled:false,reasons:[],source:'GTFS',
  legs:[{kind:'transit',mode:'Bus',provider:'TAC',line:'5',fromPoint:HOME,toPoint:{...MISSION,lat:MISSION.lat+offset},departure:at(7,0),
   gtfsRaw:{network:'TAC',tripId:'same-bus-trip',date:'2026-12-09'}},
   {kind:'walk',fromPoint:{...MISSION,lat:MISSION.lat+offset},toPoint:MISSION,distanceMeters:walkMeters}]});
 const unknown=make(undefined,at(8,0),0.01),measured=make(618,at(8,5),0.02);
 for(const rows of [[unknown,measured],[measured,unknown]]){
  const result=H.rank(rows);
  assert.equal(result.total,1);
  assert.equal(result.picks[0].journey.walkMeters,618);
 }
});


test('mission proche : la marche directe démarre avant les fournisseurs et reste visible pendant leur recherche',async()=>{
 const order=[];
 const task={label:'Aller',from:HOME,to:STOP1,latestArrival:at(9,0),marginMinutes:5};
 const base=fakeRouter();
 const router={route:(a,b)=>{order.push('walk');return base.route(a,b);}};
 const providers={slow:{name:'Lent',enabled:()=>true,run:()=>{order.push('provider');return new Promise(()=>{});}}};
 const session=H.createSession({tasks:[task],providers,router,timeoutMs:1000});
 try{
  await new Promise(resolve=>setTimeout(resolve,30));
  assert.deepEqual(order.slice(0,2),['walk','provider']);
  const v=session.view('Aller');
  const all=[...v.picks.map(p=>p.journey),...v.others];
  assert.ok(all.some(j=>j.walkOnly&&j.feasible&&j.walkMeters<=3000&&Date.parse(j.arrival)<=Date.parse(at(8,55))));
 }finally{session.dispose();}
});


test('liste avant prise en charge : marge, marche cumulée et distances renseignées',()=>{
 const task={label:'Aller',from:HOME,to:STOP1,windowKind:'arrival',windowStartMs:Date.parse(at(9,0)),marginMinutes:5,walkMaxMeters:3000};
 const make=(arrival,distances)=>({arrival:at(8,arrival),departure:at(8,0),feasible:true,reasons:[],legs:distances.map((d,i)=>({kind:'walk',fromPoint:i?STOP1:HOME,toPoint:STOP1,distanceMeters:d,durationSeconds:120}))});
 const valid=make(55,[400]),late=make(56,[400]),long=make(54,[1600,1500]),unknown=make(53,[undefined]);
 const missedTransfer={...make(52,[400]),feasible:false,reasons:['correspondance trop courte à la gare (5 min minimum)']};
 assert.deepEqual(H.allBeforeDeadline({task,others:[late,long,unknown,missedTransfer,valid]},null),[valid]);
});

test('GTFS TER coach Annecy uses the mapped Gare Routière Rue de l’Industrie access',()=>{
 const rows=[{network:'SNCF',routeType:3,tripId:'LEX-0710',date:'2026-12-10',
  departure:'2026-12-10T07:10:00+01:00',arrival:'2026-12-10T08:10:00+01:00',
  originStop:{stop_id:'OCECar TER-87746008',stop_name:'Annecy Gare Routière',lat:45.902047,lon:6.121826},
  destinationStop:{stop_id:'OCECar TER-87745497',stop_name:'Annemasse Gare Routière',lat:46.199245,lon:6.236431}}];
 const [journey]=H.fromGTFS(rows,'SNCF');
 assert.ok(journey);
 assert.deepEqual(journey.legs[0].fromPoint,{lat:45.9017891,lon:6.1212859});
 assert.equal(journey.legs[0].mode,'Car');
});

test('GTFS train station walks use surveyed public entrances and keep indoor platform access unconfirmed',()=>{
 const rows=[{network:'SNCF',routeType:2,tripId:'LEX-0710',date:'2026-12-09',
  departure:'2026-12-09T07:10:00+01:00',arrival:'2026-12-09T08:10:00+01:00',
  originStop:{stop_id:'87746008',stop_name:'Annecy',lat:45.902047,lon:6.121826},
  destinationStop:{stop_id:'87745497',stop_name:'Annemasse',lat:46.199245,lon:6.236431}}];
 const [journey]=H.fromGTFS(rows,'SNCF');
 assert.ok(journey);
 assert.deepEqual(journey.legs[0].fromPoint,{lat:45.9017891,lon:6.1212859});
 assert.deepEqual(journey.legs[0].toPoint,{lat:46.1994766,lon:6.236761});
 assert.equal(journey.legs[0].fromStationAccess.osmNode,'2618944678');
 assert.equal(journey.legs[0].toStationAccess.osmNode,'7176313278');
 assert.ok(journey.missing.some(x=>/accès intérieur.*Annecy/.test(x)));
 assert.ok(journey.missing.some(x=>/accès intérieur.*Annemasse/.test(x)));
});

test('extra search recovers two already received journeys when provider returns nothing',async()=>{
 let calls=0;
 const rows=[0,10,20].map(m=>({source:'A',sources:['A'],legs:[bus(at(8,m),at(8,30+m),STOP1,STOP2)]}));
 const session=H.createSession({tasks:[{label:'Aller',from:HOME,to:MISSION,latestArrival:at(10,0)}],
  providers:{a:{name:'A',enabled:()=>true,run:async()=>++calls===1?rows:[]}},router:fakeRouter()});
 try{
  for(let i=0;i<100&&!session.view('Aller').done;i++)await new Promise(r=>setTimeout(r,10));
  const v=session.view('Aller');
  assert.equal(v.done,true);
  const extra=await v.searchExtra('after',Date.parse(at(7,0)),[]);
  assert.equal(extra.length,2);
  assert.notEqual(H.boardingKey(extra[0]),H.boardingKey(extra[1]));
  assert.ok(calls>=2);
 }finally{session.dispose();}
});

test('extra departure search includes departures less than one minute after the visible edge',async()=>{
 const boundary=Date.parse(at(8,0));
 const departures=[15,45].map(seconds=>new Date(boundary+seconds*1000).toISOString());
 const rows=departures.map((dep,i)=>({source:'A',legs:[bus(dep,at(8,20+i),HOME,MISSION,{line:'L'+i})]}));
 const session=H.createSession({tasks:[{label:'Retour',from:HOME,to:MISSION,latestArrival:at(10,0)}],
  providers:{a:{name:'A',enabled:()=>true,run:async task=>task.latestArrival?[]:rows.filter(row=>Date.parse(row.legs[0].departure)>=Date.parse(task.earliestDeparture))}},router:fakeRouter()});
 try{
  for(let i=0;i<100&&!session.view('Retour').done;i++)await new Promise(r=>setTimeout(r,10));
  const extra=await session.view('Retour').searchExtra('after',boundary,[],'departure');
  assert.deepEqual(extra.map(j=>j.departure),departures);
 }finally{session.dispose();}
});

test('« avant » sans résultat jusqu au premier départ possible : recherche terminée (bouton grisé)',async()=>{
 const session=H.createSession({tasks:[{label:'Retour',from:HOME,to:MISSION,earliestDeparture:at(14,0)}],
  providers:{a:{name:'A',enabled:()=>true,run:async()=>[]}},router:fakeRouter()});
 try{
  for(let i=0;i<100&&!session.view('Retour').done;i++)await new Promise(r=>setTimeout(r,10));
  const clic=()=>session.view('Retour').searchExtra('before',Date.parse(at(15,10)),[],'departure');
  assert.notEqual((await clic()).exhausted,true);
  assert.equal((await clic()).exhausted,true);
 }finally{session.dispose();}
});

test('GTFS incomplete stop metadata does not hide valid segment coordinates',async()=>{
 const [j]=H.fromGTFS([{originStop:{name:'FIER'},destinationStop:{name:'Jet d Eau'},legs:[{line:'T4',routeType:0,fromPoint:STOP1,toPoint:STOP2,departure:at(7,0),arrival:at(8,0)}]}]);
 assert.deepEqual(j.legs[0].fromPoint,STOP1);
 assert.deepEqual(j.legs[0].toPoint,STOP2);
 const task={from:HOME,to:MISSION,fromPrecision:'gps',toPrecision:'gps',latestArrival:at(9,0),walkMaxMeters:3000};
 const router=fakeRouter();
 const result=await H.completeWalks(j,task,router);
 assert.equal(result.legs[0].kind,'walk');
 assert.equal(result.legs.at(-1).kind,'walk');
 assert.equal(router.calls.length,2);
 assert.deepEqual(H.missingWalkLabels(result,task),[]);
});


test('completion des marches : plus de douze raccordements distincts, plafond de quarante',async()=>{
 const fs=require('node:fs'),vm=require('node:vm');
 const source=fs.readFileSync(require.resolve('../transport-mission-hub.js'),'utf8');
 const start=source.indexOf(' const finishVisibleWalks=');
 const end=source.indexOf(' const emit=label=>',start);
 assert.ok(start>=0&&end>start);
 const items=Array.from({length:20},(_,i)=>({id:i,computing:true}));
 const s={items,task:{},pending:0,total:0,bySignature:new Map()};
 let calls=0,resolveDone;
 const done=new Promise(resolve=>{resolveDone=resolve;});
 const context={router:{route:async()=>{calls++;return {status:'calculated'};}},disposed:false,enrichmentMs:1000,
 visibleWithMissingWalks:(_label,attempted)=>s.items.filter(j=>j.computing&&!attempted.has(j)),
 until:p=>p,emitNow:()=>{},emit:()=>resolveDone(),fareFor:null,
 anyLocalBus:{enabled:()=>false,run:async()=>[]},
 retryMissingWalks:async(j,_task,primary)=>{
  const a={lat:45+j.id/1000,lon:6},b={lat:46,lon:6};
  const first=await primary.route(a,b);
  const second=await primary.route(b,a);
  return {...j,computing:false,completed:!!first&&!!second};
 }};
 const finish=vm.runInNewContext(source.slice(start,end)+'\nfinishVisibleWalks;',context);
 assert.equal(finish('Aller',s),true);
 await done;
 assert.equal(calls,40);
 assert.equal(s.items.filter(j=>j.completed).length,20);
 assert.equal(s.pending,0);
});

test('GTFS direct trip compares two distinct stop pairs after walking routes are measured',async()=>{
 const near={id:'near',name:'Quai proche',...STOP1},far={id:'far',name:'Quai accessible',lat:STOP1.lat+0.001,lon:STOP1.lon};
 const destinationStop={id:'destination',name:'Destination',...STOP2};
 const trip={network:'TCL',routeType:0,line:'T4',tripId:'trip-1',date:'2026-11-16',departure:at(8,10),arrival:at(8,35),destinationStop,egressDistanceMeters:20};
 const make=(originStop,accessDistanceMeters)=>({...trip,originStop,accessDistanceMeters});
 const journeys=H.fromGTFS([make(near,20),make(near,25),make(far,80)]);
 assert.deepEqual(journeys.map(j=>j.legs[0].from),[near.name,far.name]);
 const task={label:'Aller',from:HOME,to:MISSION,latestArrival:at(9,0),windowKind:'arrival',windowStartMs:Date.parse(at(9,0)),marginMinutes:5,walkMaxMeters:3000};
 const verified=fakeRouter();
 const router={route:(a,b)=>b.lat===near.lat&&b.lon===near.lon?Promise.resolve({status:'unavailable'}):verified.route(a,b)};
 const assessed=await Promise.all(journeys.map(async j=>H.assess(await H.completeWalks(j,task,router),task)));
 const shown=H.allBeforeDeadline({task,others:assessed});
 assert.equal(shown.length,1);
 assert.ok(shown[0].legs.some(l=>l.mode==='Tram'&&l.from===far.name));
});

test('doublons de résultat : même train/bus suivant et mêmes horaires globaux, seul le premier bus local diffère => une seule carte',()=>{
 // 23/12/2026 (Laurent, mission Sallanches 24/12 : « enlève les doublons ») : deux trajets « Bus 21 » et
 // « Bus 2 » mènent tous deux au même train L2/L3 puis au même bus Y83, avec un départ/arrivée global et une
 // durée totale rigoureusement identiques — seul le bus local pris en premier diffère. allBeforeDeadline()
 // ne doit en garder qu'un (outcomeKey(), cf. transport-mission-hub.js) ; un troisième trajet dont la SUITE
 // diffère réellement (bus d'arrivée différent, arrivée différente) doit lui rester affiché séparément.
 // Un seul point GPS réutilisé pour chaque extrémité : ce test porte uniquement sur la déduplication par
 // identité GTFS (outcomeKey), pas sur la continuité géographique des correspondances (missingWalkLabels).
 const task={label:'Aller',from:HOME,to:HOME,windowKind:'arrival',windowStartMs:Date.parse(at(9,0)),marginMinutes:5,walkMaxMeters:3000};
 const ride=(tripId,dep,arr,extra={})=>({kind:'transit',mode:extra.mode||'Bus',provider:extra.provider||'Sibra',line:extra.line||'21',
  fromPoint:HOME,toPoint:HOME,departure:dep,arrival:arr,gtfsRaw:{network:extra.network||'Sibra',tripId,date:'2026-12-24'}});
 const base={durationMinutes:160,departure:at(5,51),arrival:at(8,23),feasible:false,scheduled:true,reasons:[],missing:[],source:'GTFS'};
 const viaBus21={...base,legs:[ride('bus-21-trip',at(5,51),at(6,25)),ride('train-l2-trip',at(6,49),at(7,18),{mode:'Train',network:'SNCF',line:'L2'}),ride('train-l3-trip',at(7,23),at(8,9),{mode:'Train',network:'SNCF',line:'L3'}),ride('bus-y83-trip',at(8,16),at(8,23),{network:'CarsHauteSavoie',line:'Y83'})]};
 const viaBus2={...base,legs:[ride('bus-2-trip',at(5,51),at(6,27),{line:'2'}),ride('train-l2-trip',at(6,49),at(7,18),{mode:'Train',network:'SNCF',line:'L2'}),ride('train-l3-trip',at(7,23),at(8,9),{mode:'Train',network:'SNCF',line:'L3'}),ride('bus-y83-trip',at(8,16),at(8,23),{network:'CarsHauteSavoie',line:'Y83'})]};
 const trulyDifferent={...base,arrival:at(8,38),legs:[ride('bus-21-trip',at(5,51),at(6,25)),ride('train-l2-trip',at(6,49),at(7,18),{mode:'Train',network:'SNCF',line:'L2'}),ride('train-l3-trip',at(7,23),at(8,9),{mode:'Train',network:'SNCF',line:'L3'}),ride('bus-y84-trip',at(8,30),at(8,38),{network:'CarsHauteSavoie',line:'Y84'})]};
 const shown=H.allBeforeDeadline({task,others:[viaBus21,viaBus2,trulyDifferent]},null);
 assert.equal(shown.length,2,'le doublon Bus 21/Bus 2 doit fusionner, le trajet réellement différent (Y84) reste');
 assert.ok(shown.some(j=>j.arrival===at(8,38)),'le trajet avec un bus final différent reste affiché');
 assert.equal(shown.filter(j=>j.arrival===at(8,23)).length,1,'une seule carte pour l’arrivée 08:23');
});

test('doublons de résultat : embarquement interchangeable au MILIEU de la chaîne (pas seulement le premier) => une seule carte',()=>{
 // 23/12/2026 (Laurent, mission Sallanches 24/12, vérification en direct après déploiement) : le cas réellement
 // rencontré n'avait PAS le premier bus qui différait, mais le DEUXIÈME — marche puis « Bus 25 » identique dans
 // les deux options, puis correspondance « Bus 21 06:07–06:25 » contre « Bus 2 06:24–06:27 », puis exactement le
 // même train L2/L3 et le même bus Y85 jusqu'à l'arrivée. rideOutcomeSignature()/isOutcomeDuplicate() doivent
 // fusionner ce cas aussi (un seul embarquement diffère, à n'importe quelle position), pas seulement quand c'est
 // le premier.
 const task={label:'Aller',from:HOME,to:HOME,windowKind:'arrival',windowStartMs:Date.parse(at(9,0)),marginMinutes:5,walkMaxMeters:3000};
 const ride=(tripId,dep,arr,extra={})=>({kind:'transit',mode:extra.mode||'Bus',provider:extra.provider||'Sibra',line:extra.line||'25',
  fromPoint:HOME,toPoint:HOME,departure:dep,arrival:arr,gtfsRaw:{network:extra.network||'Sibra',tripId,date:'2026-12-24'}});
 const base={durationMinutes:152,departure:at(5,51),arrival:at(8,23),feasible:false,scheduled:true,reasons:[],missing:[],source:'GTFS'};
 const viaBus21={...base,legs:[ride('bus-25-trip',at(5,56),at(5,57)),ride('bus-21-trip',at(6,7),at(6,25),{line:'21'}),ride('train-l2-trip',at(6,49),at(7,18),{mode:'Train',network:'SNCF',line:'L2'}),ride('train-l3-trip',at(7,23),at(8,9),{mode:'Train',network:'SNCF',line:'L3'}),ride('bus-y85-trip',at(8,16),at(8,23),{network:'CarsHauteSavoie',line:'Y85'})]};
 const viaBus2={...base,legs:[ride('bus-25-trip',at(5,56),at(6,7)),ride('bus-2-trip',at(6,24),at(6,27),{line:'2'}),ride('train-l2-trip',at(6,49),at(7,18),{mode:'Train',network:'SNCF',line:'L2'}),ride('train-l3-trip',at(7,23),at(8,9),{mode:'Train',network:'SNCF',line:'L3'}),ride('bus-y85-trip',at(8,16),at(8,23),{network:'CarsHauteSavoie',line:'Y85'})]};
 const shown=H.allBeforeDeadline({task,others:[viaBus21,viaBus2]},null);
 assert.equal(shown.length,1,'les deux options ne diffèrent que par la correspondance du milieu (Bus 21 / Bus 2) : une seule carte');
});

test('doublons de résultat : un embarquement réel strictement superflu (sans bénéfice) => ne garder que la version la plus simple',()=>{
 // 24/12/2026 (Laurent, mission Sallanches 24/12, vérification en direct : « là il y a un réel problème ») :
 // deux trajets affichés avec la MÊME arrivée et la MÊME durée globale (09:58 → 12:23 · 2h25), tous deux
 // attrapant le même train L2 à 10:49 — mais l'un ajoute un détour « Bus 25 10:32–10:33 » (direction Epagny
 // Metz-Tessy, le point de DÉPART) qui ne fait gagner ni arriver plus tôt, juste un embarquement réel en plus
 // pour rien (trySubstituteLongWalk() propose cette substitution de marche par bus sans jamais vérifier si le
 // résultat final est réellement meilleur). outcomeHasRedundantExtra() doit repérer ce cas (même résultat
 // global, UN SEUL embarquement réel de plus, qui disparaît sans rien changer d'autre à la chaîne) et ne garder
 // que la version la plus simple (ici sans le Bus 25). Un troisième trajet dont la suite diffère réellement
 // (train L2 différent) doit lui rester affiché séparément.
 const task={label:'Aller',from:HOME,to:HOME,windowKind:'arrival',windowStartMs:Date.parse(at(13,0)),marginMinutes:5,walkMaxMeters:3000};
 const ride=(tripId,dep,arr,extra={})=>({kind:'transit',mode:extra.mode||'Bus',provider:extra.provider||'Sibra',line:extra.line||'21',
  fromPoint:HOME,toPoint:HOME,departure:dep,arrival:arr,gtfsRaw:{network:extra.network||'Sibra',tripId,date:'2026-12-24'}});
 const base={departure:at(9,58),arrival:at(12,23),durationMinutes:145,feasible:false,scheduled:true,reasons:[],missing:[],source:'GTFS'};
 const simple={...base,legs:[ride('bus-21-trip',at(10,4),at(10,22)),ride('train-l2-trip',at(10,49),at(11,19),{mode:'Train',network:'SNCF',line:'L2'}),ride('train-l3-trip',at(11,24),at(12,9),{mode:'Train',network:'SNCF',line:'L3'}),ride('bus-y85-trip',at(12,16),at(12,20),{network:'CarsHauteSavoie',line:'Y85'})]};
 const withUselessDetour={...base,legs:[ride('bus-21-trip',at(10,4),at(10,21)),ride('bus-25-trip',at(10,32),at(10,33),{line:'25'}),ride('train-l2-trip',at(10,49),at(11,19),{mode:'Train',network:'SNCF',line:'L2'}),ride('train-l3-trip',at(11,24),at(12,9),{mode:'Train',network:'SNCF',line:'L3'}),ride('bus-y85-trip',at(12,16),at(12,20),{network:'CarsHauteSavoie',line:'Y85'})]};
 const trulyDifferent={...base,arrival:at(12,40),legs:[ride('bus-21-trip',at(10,4),at(10,22)),ride('train-l2-autre-trip',at(10,55),at(11,25),{mode:'Train',network:'SNCF',line:'L2'}),ride('train-l3-trip',at(11,30),at(12,15),{mode:'Train',network:'SNCF',line:'L3'}),ride('bus-y85-trip',at(12,22),at(12,26),{network:'CarsHauteSavoie',line:'Y85'})]};
 const shown=H.allBeforeDeadline({task,others:[withUselessDetour,simple,trulyDifferent]},null);
 assert.equal(shown.length,2,'le détour Bus 25 inutile doit fusionner avec la version simple, le trajet réellement différent reste');
 assert.ok(shown.some(j=>j.arrival===at(12,40)),'le trajet avec un train différent reste affiché');
 const merged=shown.find(j=>j.arrival===at(12,23));
 assert.ok(merged,'une carte pour l’arrivée 12:23 reste affichée');
 assert.ok(!merged.legs.some(l=>l.gtfsRaw?.tripId==='bus-25-trip'),'la version retenue est la plus simple, sans le détour Bus 25 superflu');
});

test('un départ GPS dans la minute précédant la relance reste exclu',()=>{
 const earliestDeparture=at(18,21);
 const departure=new Date(Date.parse(earliestDeparture)-30000).toISOString();
 const task={label:'Retour',from:STOP1,to:STOP2,earliestDeparture};
 const journey={legs:[bus(departure,at(18,45),STOP1,STOP2)]};
 assert.ok(H.assess(journey,{...task,liveGps:true}).reasons.includes('départ avant la relance'));
 assert.ok(!H.assess(journey,task).reasons.some(reason=>reason.startsWith('départ avant')));
});


test('une liaison initiale éloignée compare le bus local avant toute requête de marche',async()=>{
 const farStop={lat:HOME.lat+0.04,lon:HOME.lon};
 const destination=MISSION;
 const vehicle=bus(at(7,50),at(8,20),farStop,destination,{provider:'SNCF',line:'TER'});
 vehicle.mode='Train';
 const local=bus(at(7,0),at(7,40),HOME,farStop,{provider:'SIBRA',line:'Ligne locale'});
 const order=[];
 const router={route:async()=>{order.push('walk');return {status:'unavailable'};}};
 const regional={enabled:()=>true,run:async()=>{order.push('regional');return [{source:'SIBRA',legs:[local]}];}};
 const task={label:'Aller',from:HOME,to:destination,latestArrival:at(9,0),walkMaxMeters:3000};
 const completed=await H.completeWalks({source:'SNCF',legs:[vehicle],missing:[]},task,router,null,regional);
 assert.deepEqual(order,['regional'],'le réseau local est consulté avant le routeur piéton');
 assert.equal(completed.legs[0].line,'Ligne locale');
 assert.equal(completed.legs.some(l=>l.kind==='walk'),false);
 assert.deepEqual(H.missingWalkLabels(completed,task),[]);
});

test('substitution bus local sans résultat : la fiche reste courte, sans le détail par moteur (console uniquement)',async()=>{
 // 22/12/2026 (Laurent, capture d'écran : un pavé « moteurs : local_zou-transdev-rail=non concerné,
 // local_eau-dolle-express=non concerné, … » listant des dizaines de réseaux hors zone s'affichait
 // directement dans la fiche de mission) : seul un résumé court doit atterrir dans `missing` (affiché
 // directement) ; le détail par moteur part en console.debug, jamais dans la fiche.
 const farStop={lat:HOME.lat+0.04,lon:HOME.lon};
 const destination=MISSION;
 const vehicle=bus(at(7,50),at(8,20),farStop,destination,{provider:'SNCF',line:'TER'});
 vehicle.mode='Train';
 const router={route:async()=>({status:'unavailable'})};
 const regional={enabled:()=>true,run:async()=>[]};
 const task={label:'Aller',from:HOME,to:destination,latestArrival:at(9,0),walkMaxMeters:3000};
 const completed=await H.completeWalks({source:'SNCF',legs:[vehicle],missing:[]},task,router,null,regional);
 // completed.missing alimente directement j.statusDetail (affiché tel quel dans la fiche, cf.
 // '⚠️ Non confirmé : '+j.statusDetail) — c'est ce tableau, pas missingWalkLabels() (qui catégorise et
 // reformule), qu'il faut vérifier pour s'assurer que rien de verbeux n'atteint la fiche.
 const sub=(completed.missing||[]).find(l=>l.includes('substitution bus local sans résultat exploitable'));
 assert.ok(sub,'la raison courte doit être présente');
 assert.ok(!sub.includes('moteurs'),'le détail par moteur ne doit pas apparaître dans la fiche');
 assert.ok(!sub.includes('requête'),'le détail de requête ne doit pas apparaître dans la fiche');
});

test('Rémi · les départements partagent une requête par flux et gardent les horaires si le flux échoue',async t=>{
 const now=Date.parse('2026-12-12T08:00:00Z');
 t.mock.method(Date,'now',()=>now);
 const from={lat:47.1,lon:2.4},to={lat:47.2,lon:2.5};
 const root={CPGTFSLoader:{loadResource:async()=>({files:{},index:{}})},
  CPGTFSIndex:{nearbyDirectTrips:()=>[{tripId:'demo',routeId:'REMI45:Line:3',line:'1',from:'a',to:'b',
   fromPoint:from,toPoint:to,departure:'10:00:00',arrival:'10:30:00',accessDistanceMeters:0,egressDistanceMeters:0}]}};
 const requests=[];
 const providers=H.makeProviders(root,{fetcher:async url=>{requests.push(url);throw new Error('hors ligne')}});
 const run=when=>Promise.all([18,28,36,37,45].map(d=>providers['local_jvmalin-remi-'+d].run({from,to,earliestDeparture:when})));
 await run('2026-12-13T08:00:00Z');
 assert.equal(requests.length,0);
 const results=await run(new Date(now).toISOString());
 assert.equal(requests.length,2);
 assert.equal(new Set(requests).size,2);
 assert.ok(requests.some(url=>url.endsWith('ddccec19-1f3d-4201-86a7-0d22b40a2d49')));
 assert.ok(requests.some(url=>url.endsWith('3c060a5c-aa75-45a5-b8c2-d2067086399e')));
 for(const rows of results){
  assert.equal(rows.length,1);
  assert.equal(Date.parse(rows[0].legs[0].departure),Date.parse('2026-12-12T09:00:00Z'));
  assert.equal(rows[0].legs[0].gtfsBoardingUpdate,undefined);
 }
});

test('GTFS-RT · les identifiants locaux sont adaptés uniquement sur le réseau prévu',()=>{
 const departure='2026-12-12T08:30:00Z',planned=Date.parse(departure);
 for(const [format,tripId,from,routeId,trip,stop] of [
  ['RIOM','RIOM:ServiceJourney:34649x0:LOC','FR:63300:ZE:32271:RIOM','RIOM:Line:1:LOC','34649_0','RIOEMIP1'],
  ['VICHY','VICHY:ServiceJourney:759:LOC','FR:03001:ZE:97630:VICHY','VICHY:Line:1:LOC','759','ABRBIE1'],
  ['BLOIS','BLOIS:VehicleJourney:42','BLOIS:Quay:ABC','BLOIS:Line:1','42','ABC'],
  ['ALEOP','ALEOP:VehicleJourney:42','ALEOP:Quay:ABC','ALEOP:Line:1','42','ABC'],
  ['AXEOBUS','AXEOBUS:42','AXEOBUS:ABC','AXEOBUS:1','42','ABC']
 ]){
  const row={departure,serviceDate:'2026-12-12',tripId,from,routeId,originStop:{stopCode:stop}};
  const event={route:'1',date:'20261212',planned,seconds:73};
  const feed={timestamp:planned,departures:new Map([[JSON.stringify([trip,stop]),[event]]])};
  assert.equal(H.gtfsBoardingUpdate(row,feed,format)?.minutes,2);
  assert.equal(H.gtfsBoardingUpdate(row,feed),null);
  assert.equal(H.gtfsBoardingUpdate(row,feed,format==='RIOM'?'VICHY':'RIOM'),null);
  assert.equal(H.gtfsBoardingUpdate({...row,from:'autre'},feed,format),null);
  if(format==='RIOM'||format==='VICHY')assert.equal(H.gtfsBoardingUpdate({...row,originStop:{}},feed,format),null);
  event.route='';
  assert.equal(H.gtfsBoardingUpdate(row,feed,format),null);
 }
});

test('Prévision sans date de service · même jour à Paris et horizon de trois heures',()=>{
 const departure='2026-12-12T15:00:00Z',planned=Date.parse(departure);
 const row={tripId:'t',from:'a',routeId:'T2',serviceDate:'2026-12-12',departure,uniqueBoarding:true};
 const x={route:'T2',date:'',forecast:planned+90000};
 const feed={timestamp:planned-60000,departures:new Map([[JSON.stringify(['t','a']),[x]]])};
 const estimate=patch=>H.gtfsBoardingUpdate({...row,...patch},feed,undefined,'sameDay');
 assert.equal(H.gtfsBoardingUpdate(row,feed,undefined,true),null);
 assert.deepEqual(estimate(),{minutes:2,timestamp:feed.timestamp,estimated:true});
 for(const patch of [{serviceDate:'2026-12-11'},{routeId:'T1'},{uniqueBoarding:false},{from:'b'},{frequencyBased:true}]){
  assert.equal(estimate(patch),null);
 }
 feed.timestamp=x.forecast-10800000;
 assert.equal(estimate()?.minutes,2);
 feed.timestamp-=1;
 assert.equal(estimate(),null);
 feed.timestamp=x.forecast+1;
 assert.equal(estimate(),null);
 feed.timestamp=Date.parse('2026-12-12T22:54:00Z');
 x.forecast=Date.parse('2026-12-12T23:01:00Z');
 assert.equal(estimate({departure:'2026-12-12T22:59:00Z'}),null);
 feed.timestamp=Date.parse('2026-12-12T23:00:00Z');
 assert.equal(estimate({departure:'2026-12-12T23:00:00Z',serviceDate:'2026-12-13'})?.minutes,1);
});

test('ZOU · arrêter un flux sans taille annoncée dépassant 3 Mio et conserver les horaires',async t=>{
 const now=Date.parse('2026-12-12T08:00:00Z');
 t.mock.method(Date,'now',()=>now);
 const from={lat:43.7,lon:7.25},to={lat:43.77,lon:7.5};
 const root={CPGTFSLoader:{loadResource:async()=>({files:{},index:{}})},
  CPGTFSIndex:{nearbyDirectTrips:()=>[{tripId:'demo',routeId:'1',line:'1',from:'a',to:'b',
   fromPoint:from,toPoint:to,departure:'10:00:00',arrival:'10:30:00',accessDistanceMeters:0,egressDistanceMeters:0}]}};
 let cancelled=false,calls=0,notices=0;
 const providers=H.makeProviders(root,{fetcher:async url=>{
  if(url.endsWith('/3b8461aa-1ba1-4bc2-b2a4-66d00d1bb816')){
   notices++;
   return new Response(new Uint8Array([255]));
  }
  calls++;
  return new Response(new ReadableStream({
   start(c){c.enqueue(new Uint8Array(3*1024*1024));c.enqueue(new Uint8Array(1));},
   cancel(){cancelled=true}
  }));
 }});
 const task={from,to,earliestDeparture:new Date(now).toISOString()};
 const sets=await Promise.all([providers.local_zou_proximite_nice_menton.run(task),providers['local_zou-proximite-paca'].run(task)]);
 assert.equal(calls,1);
 assert.equal(notices,1);
 assert.equal(cancelled,true);
 for(const rows of sets){
  assert.equal(rows.length,1);
  assert.equal(rows[0].legs[0].gtfsBoardingUpdate,undefined);
 }
});

test('TBM · prévision par code de course et de journée sans remplacer le tripId local',()=>{
 const departure='2026-12-12T08:30:00Z',planned=Date.parse(departure);
 const row={departure,serviceDate:'2026-12-12',tripId:'tbm1',tbmTripId:'b_268436737_12',from:'2623',routeId:'15'};
 const feed={timestamp:planned,departures:new Map([[JSON.stringify([row.tbmTripId,row.from]),[{route:'15',date:'20261212',planned,seconds:50}]]])};
 assert.equal(H.gtfsBoardingUpdate(row,feed,'TBM')?.minutes,1);
 assert.equal(H.gtfsBoardingUpdate(row,feed),null);
 for(const edit of [{tbmTripId:'b_268436737_13'},{tbmTripId:undefined},{tripId:'tis1'},{routeId:'16'}]){
  assert.equal(H.gtfsBoardingUpdate({...row,...edit},feed,'TBM'),null);
 }
 assert.equal(row.tripId,'tbm1');
});

test('Mouvéo et RespiRé · distinguer avance, ponctualité et retard simulé',()=>{
 const departure='2026-12-12T14:11:00Z',planned=Date.parse(departure);
 for(const [tripId,from,routeId,date] of [
  ['15024226','naygars3','10',''],
  ['4920939541168128:6','zenbus:StopPoint:SP:331080011:LOC','zenbus:Line:359830013:LOC','20261212']
 ]){
  const row={tripId,from,routeId,departure,serviceDate:'2026-12-12',uniqueBoarding:true};
  const event={route:routeId,date,forecast:planned};
  const feed={timestamp:planned-60000,departures:new Map([[JSON.stringify([tripId,from]),[event]]])};
  const update=()=>H.gtfsBoardingUpdate(row,feed,undefined,'sameDay');
  assert.equal(update(),null);
  event.forecast=planned-28000;
  assert.equal(update(),null);
  event.forecast=planned+120000;
  assert.deepEqual(update(),{minutes:2,timestamp:feed.timestamp,estimated:true});
 }
});

test('Rubis · contrôler la course, la ligne, le quai et l’heure avant de retenir un retard',()=>{
 const departure='2026-12-12T13:56:00Z',planned=Date.parse(departure);
 const row={departure,serviceDate:'2026-12-12',tripId:'RUBIS:ServiceJourney:40710:LOC',
  rubisCourse:'78729',from:'FR:01053:ZE:53337:RUBIS',originStop:{stopCode:'GIRO2'},routeId:'RUBIS:Line:6:LOC'};
 const event={route:'49878',date:'',planned,seconds:52};
 const feed={timestamp:planned,departures:new Map([[JSON.stringify(['78729','1709181']),[event]]])};
 const read=patch=>H.gtfsBoardingUpdate({...row,...patch},feed,'RUBIS');
 assert.equal(read()?.minutes,1);
 for(const patch of [{originStop:{}},{originStop:{stopCode:'inconnu'}},{rubisCourse:'78730'},
  {routeId:'RUBIS:Line:7:LOC'},{routeId:'RUBIS:Line:11:LOC'},{from:'FR:01053:ZE:53337:RIOM'},
  {departure:'2026-12-12T13:58:00Z'}])assert.equal(read(patch),null);
 assert.equal(H.gtfsBoardingUpdate(row,feed),null);
});

test('ÉVA’D · écart seul limité au départ signalé et à une minute du relevé',()=>{
 const varint=value=>{const bytes=[];let left=BigInt(value);while(left>127n){bytes.push(Number(left&127n)|128);left>>=7n;}return [...bytes,Number(left)];};
 const number=(field,value)=>[field*8,...varint(value)];
 const block=(field,payload)=>[field*8+2,...varint(payload.length),...payload];
 const str=(field,value)=>block(field,[...Buffer.from(value)]);
 const now=Date.parse('2026-12-12T14:09:50Z');
 const row={tripId:'t1',routeId:'02-254',from:'55LCH2',serviceDate:'2026-12-12',departure:'2026-12-12T14:07:00Z',uniqueBoarding:true};
 const trip=[...str(1,row.tripId),...str(5,row.routeId)];
 const bytes=seconds=>{
  const stop=[...str(4,row.from),...block(3,number(1,seconds))];
  const update=[...block(1,trip),...block(2,stop)];
  return new Uint8Array([...block(1,number(3,now/1000)),...block(2,block(3,update))]);
 };
 const feed=H.gtfsRealtimeDepartures(bytes(168),now,false,true);
 assert.equal(H.gtfsBoardingUpdate(row,feed)?.minutes,3);
 assert.equal(H.gtfsBoardingUpdate(row,H.gtfsRealtimeDepartures(bytes(168),now)),null);
 for(const seconds of [0,109,231,4294967295]){
  assert.equal(H.gtfsBoardingUpdate(row,H.gtfsRealtimeDepartures(bytes(seconds),now,false,true)),null);
 }
 for(const change of [{uniqueBoarding:false},{frequencyBased:true},{routeId:'01-254'},{from:'autre'},{serviceDate:'2026-12-13'}]){
  assert.equal(H.gtfsBoardingUpdate({...row,...change},feed),null);
 }
});

test('Chamonix et Artis · exiger quatre arrêts ordonnés et une seule prévision compatible',()=>{
 const departure='2026-12-12T14:00:00Z',planned=Date.parse(departure);
 for(const [format,routeId,route] of [['CHAMONIX','01','1001'],['ARTIS','CIT2-26','CIT2-26']]){
  const boardingPattern=['a','b','c','d'].map((stop,i)=>[stop,i*60000]);
  const row={tripId:'local',from:'a',routeId,departure,serviceDate:'2026-12-12',uniqueBoarding:true,boardingPattern};
  const check=(trips,patch={})=>{
   const departures=new Map();
   for(const [id,stops] of trips.entries())for(const [i,s] of [...stops].entries()){
    departures.set(JSON.stringify([String(id),s]),[{route,date:'20261212',forecast:planned+(i+2)*60000}]);
   }
   return H.gtfsBoardingUpdate({...row,...patch},{departures,timestamp:planned},format);
  };
  assert.equal(check(['abcd'])?.minutes,2);
  for(const trips of [['abcd','abcd'],['abc'],['acbd'],['abce']])assert.equal(check(trips),null);
  for(const patch of [{uniqueBoarding:false},{boardingPattern:undefined},{serviceDate:'2026-12-13'},{routeId:'99'}])assert.equal(check(['abcd'],patch),null);
 }
});

test('Citéa · limiter le rapprochement sam2_ à la course et à la ligne prévues',()=>{
 const departure='2026-12-12T14:00:00Z',planned=Date.parse(departure);
 const row={tripId:'sam2_3873958',from:'0:_ELBA',routeId:'12',departure,serviceDate:'2026-12-12',uniqueBoarding:true};
 const feed={timestamp:planned,departures:new Map([[JSON.stringify(['sam_3873958',row.from]),[{route:'12',date:'',forecast:planned+120000}]]])};
 assert.equal(H.gtfsBoardingUpdate(row,feed,'CITEA','sameDay')?.minutes,2);
 assert.equal(H.gtfsBoardingUpdate(row,feed,undefined,'sameDay'),null);
 assert.equal(H.gtfsBoardingUpdate({...row,routeId:'11'},feed,'CITEA','sameDay'),null);
});

test('Tisséo, Naolib et Zest · contrôler les quatre horaires théoriques et la date locale',()=>{
 const departure='2026-12-12T14:30:00Z',planned=Date.parse(departure);
 const boardingPattern=['a','b','c','d'].map((stop,i)=>[stop,i*60000]);
 const row={tripId:'local',from:'a',routeId:'12',departure,serviceDate:'2026-12-12',uniqueBoarding:true,boardingPattern};
 function check(offset,seconds,timestamp=planned){
  const departures=new Map(boardingPattern.map(([stop,dt],i)=>[JSON.stringify(['live',stop]),[
   {route:'12',date:'',planned:planned+dt+(i===3?offset:0),seconds}
  ]]));
  return H.gtfsBoardingUpdate(row,{timestamp,departures},'PLANNED4');
 }
 assert.equal(check(0,90)?.minutes,2);
 assert.equal(check(2000,90),null);
 assert.equal(check(0,0),null);
 assert.equal(check(0,-5),null);
 assert.equal(check(0,90,planned+91000),null);
 assert.equal(check(0,90,planned-86400000),null);
});

test('LiA · conserver le zéro de la ligne et rejeter un départ déjà écoulé',()=>{
 const departure='2026-12-12T14:30:00Z',planned=Date.parse(departure);
 const row={departure,tripId:'t1',routeId:'8-09',from:'4537',serviceDate:'2026-12-12',uniqueBoarding:true};
 const feed={timestamp:planned,departures:new Map([[JSON.stringify(['t1','4537']),[{planned,route:'09',date:'',seconds:109}]]])};
 assert.equal(H.gtfsBoardingUpdate(row,feed,'LIA')?.minutes,2);
 assert.equal(H.gtfsBoardingUpdate({...row,routeId:'8-9'},feed,'LIA'),null);
 assert.equal(H.gtfsBoardingUpdate(row,{...feed,timestamp:planned+110000},'LIA'),null);
});

test('TAO · estimation sans date uniquement le jour du relevé et dans les trois heures',()=>{
 const departure='2026-12-12T14:30:00Z',planned=Date.parse(departure);
 const boardingPattern=['a','b','c','d'].map((stop,i)=>[stop,i*60000]);
 const row={tripId:'local',from:'a',routeId:'4',departure,serviceDate:'2026-12-12',uniqueBoarding:true,boardingPattern};
 const departures=new Map(boardingPattern.map(([stop,dt])=>[JSON.stringify(['live',stop]),[
  {route:'4',date:'',forecast:planned+dt+75000}
 ]]));
 const check=timestamp=>H.gtfsBoardingUpdate(row,{timestamp,departures},'TAO');
 assert.equal(check(planned)?.minutes,2);
 assert.equal(check(planned-10800000),null);
 assert.equal(check(planned-86400000),null);
});

test('Ruban · associer ligne, course et quai du même réseau sans décaler un autre arrêt',()=>{
 const departure='2026-12-12T04:00:00Z',planned=Date.parse(departure);
 const row={departure,serviceDate:'2026-12-12',uniqueBoarding:true,
  tripId:'BOURGOINxJALLIEU:ServiceJourney:1202x37064:LOC',routeId:'BOURGOINxJALLIEU:Line:7:LOC',
  from:'FR:38553:ZE:41914:BOURGOINxJALLIEU'};
 const event={route:'7',date:'20261212',forecast:planned+120000};
 const feed={timestamp:planned,departures:new Map([[JSON.stringify(['1202-37064','VFSTBC5']),[event]]])};
 const read=change=>H.gtfsBoardingUpdate({...row,...change},feed,'RUBAN',true);
 assert.equal(read()?.minutes,2);
 for(const change of [{from:'FR:38553:ZE:41904:BOURGOINxJALLIEU'},{routeId:'BOURGOINxJALLIEU:Line:6:LOC'},
  {tripId:'BOURGOINxJALLIEU:ServiceJourney:1202x37065:LOC'},{uniqueBoarding:false}])assert.equal(read(change),null);
 event.forecast=planned+901000;
 assert.equal(read(),null);
});

test('MOVE, Nosbus, illyGO, Brévibus et Réso · conserver les préfixes locaux et refuser les prévisions passées',()=>{
 const departure='2026-12-12T14:13:00Z',planned=Date.parse(departure);
 for(const format of ['VENDOME','NOGENT','ILLYGO','BREVIBUS','SABLE_SUR_SARTHE']){
  const row={departure,serviceDate:'2026-12-12',uniqueBoarding:true,tripId:format+':VehicleJourney:38',routeId:format+':Line:942',from:format+':Quay:1573'};
  const x={route:'942',date:'20261212',forecast:planned};
  const feed={timestamp:planned,departures:new Map([[JSON.stringify(['38','1573']),[x]]])};
  const read=()=>H.gtfsBoardingUpdate(row,feed,format,true);
  assert.equal(read(),null);
  x.forecast+=90000;
  assert.equal(read()?.minutes,2);
  assert.equal(H.gtfsBoardingUpdate({...row,from:'OTHER:Quay:1573'},feed,format,true),null);
  feed.timestamp=x.forecast+1;
  assert.equal(read(),null);
  feed.timestamp=planned;
  x.date='20261213';
  assert.equal(read(),null);
 }
});

test('Tout’enbus · les séquences 8 à 10 absentes ne récupèrent pas la prévision du quai 11',()=>{
 const row={serviceDate:'2026-12-12',departure:'2026-12-12T14:07:00Z',uniqueBoarding:true,
  tripId:'AUBENAS:ServiceJourney:40316:LOC',routeId:'AUBENAS:Line:4403:LOC',from:'FR:07116:ZE:15980:AUBENAS'};
 const event={route:'4403',date:'20261212',forecast:1797084589000};
 const feed={timestamp:1797084580000,departures:new Map([[JSON.stringify(['4403|26505251:T7|14:47:00','44044']),[event]]])};
 const read=change=>H.gtfsBoardingUpdate({...row,...change},feed,'AUBENAS',true);
 assert.equal(read()?.minutes,3);
 for(const id of ['16003','15950','16100'])assert.equal(read({from:'FR:07019:ZE:'+id+':AUBENAS'}),null);
 assert.equal(read({routeId:'AUBENAS:Line:4402:LOC'}),null);
 assert.equal(read({tripId:'AUBENAS:ServiceJourney:40317:LOC'}),null);
});

test('MOCA · quatre quais consécutifs de la même ligne et du même réseau',()=>{
 const departure='2026-12-12T14:30:00Z',planned=Date.parse(departure);
 const stops=['30030','30029','30038','30037'];
 const boardingPattern=stops.map((s,i)=>['FR:76495:ZE:'+s+':ATOUMOD041',i*60000]);
 const row={serviceDate:'2026-12-12',departure,uniqueBoarding:true,tripId:'local',
  routeId:'ATOUMOD041:Line:1:LOC',from:boardingPattern[0][0],boardingPattern};
 const departures=new Map(stops.map((s,i)=>[JSON.stringify(['51',s]),[{route:'1',date:'20261212',forecast:planned+(i+1)*60000}]]));
 const read=()=>H.gtfsBoardingUpdate(row,{timestamp:planned,departures},'MOCA',true);
 assert.equal(read()?.minutes,1);
 boardingPattern[2][0]='FR:76495:ZE:30038:ATOUMOD014';
 assert.equal(read(),null);
});

test('Avis GTFS-RT · langue, ligne, période semi-ouverte et portée de la perturbation',()=>{
 const field=(n,p)=>[8*n+2,p.length,...p],str=(n,t)=>field(n,[...Buffer.from(t)]);
 const now=Date.parse('2026-12-12T10:00:00Z'),sec=now/1000;
 const num=(n,v)=>{const a=[8*n];while(v>127){a.push(128+v%128);v=Math.floor(v/128);}return [...a,v];};
 const translation=(lang,text)=>field(1,[...str(1,text),...str(2,lang)]);
 const target=str(2,'04'),title=field(10,[...translation('de','Umleitung'),...translation('fr','Déviation')]);
 const alert=extra=>field(5,[...field(1,[...num(1,sec),...num(2,sec+60)]),...field(5,[...target,...extra]),...title]);
 const bytes=(extra=[],deleted=false)=>new Uint8Array([...field(1,num(3,sec)),...field(2,[...num(2,+deleted),...alert(extra)])]);
 const snapshot=H.gtfsLineNotices(bytes(),now);
 const read=(feed,departure=now,routeId='04')=>H.noticesAtDeparture(feed,{routeId,departure});
 assert.deepEqual(read(snapshot),['Déviation']);
 assert.deepEqual(read(snapshot,now-1),[]);
 assert.deepEqual(read(snapshot,now+60000),[]);
 assert.deepEqual(read(snapshot,now,'4'),[]);
 for(const extra of [str(5,'quai'),num(6,0),str(1,'autre')])assert.deepEqual(read(H.gtfsLineNotices(bytes(extra),now)),[]);
 assert.deepEqual(read(H.gtfsLineNotices(bytes(str(1,'TAC')),now,'TAC')),['Déviation']);
 assert.deepEqual(read(H.gtfsLineNotices(bytes([],true),now)),[]);
 assert.equal(H.gtfsLineNotices(bytes(),now+301000),null);
 assert.throws(()=>H.gtfsLineNotices(bytes().slice(0,-1),now));
});

test('Flux commun · avis à la montée et retard décodés dans le même message',async()=>{
 const field=(n,p)=>[8*n+2,p.length,...p],str=(n,t)=>field(n,[...Buffer.from(t)]);
 const now=Date.parse('2026-12-12T10:00:00Z'),sec=now/1000;
 const num=(n,v)=>{const a=[8*n];while(v>127){a.push(128+v%128);v=Math.floor(v/128);}return [...a,v];};
 const trip=field(1,[...str(1,'course'),...str(5,'04')]);
 const stop=field(2,[...str(4,'quai'),...field(3,[...num(1,90),...num(2,sec+90)])]);
 const header=field(1,num(3,sec)),update=field(2,field(3,[...trip,...stop]));
 const target=field(5,[...str(1,'ag'),...str(2,'04'),...str(5,'quai')]);
 const title=field(10,field(1,str(1,'<h1>Travaux</h1> &amp; déviation')));
 const bytes=new Uint8Array([...header,...update,...field(2,field(5,[...target,...title]))]);
 const {snapshot,notices}=await H.combinedSnapshot(bytes,{selective:true,byRoute:true},'ag',now);
 const row={from:'quai',routeId:'04',tripId:'course',serviceDate:'2026-12-12',departure:now};
 assert.equal(H.gtfsBoardingUpdate(row,await snapshot.select(new Set(['04'])))?.minutes,2);
 assert.deepEqual(H.noticesAtDeparture(notices,row),['Travaux & déviation']);
 assert.deepEqual(H.noticesAtDeparture(notices,{...row,from:'autre'}),[]);
 const malformed=new Uint8Array([...header,...update,...field(2,field(5,[255]))]);
 const result=await H.combinedSnapshot(malformed,{},'ag',now);
 assert.equal(result.notices,null);
 assert.equal(H.gtfsBoardingUpdate(row,result.snapshot)?.minutes,2);
});

test('Les codes de ligne des avis restent propres au réseau',()=>{
 assert.equal(H.noticeRoute('04','CHAMONIX'),'1004');
 assert.equal(H.noticeRoute('04','autre'),'04');
 assert.equal(H.noticeRoute('NOGENT:Line:288','NOGENT'),'288');
 assert.equal(H.noticeRoute('NOGENT:Line:288','ILLYGO'),null);
});

test('Lot 26 · retard à la montée uniquement sur correspondance exacte et unique',()=>{
 const planned=Date.parse('2026-12-13T10:00:00Z');
 const row={serviceDate:'2026-12-13',tripId:'t',routeId:'r',from:'a',uniqueBoarding:true,departure:planned};
 const event={route:'r',date:'20261213',planned,seconds:121};
 const check=(events,changes={})=>H.gtfsBoardingUpdate({...row,...changes},{
  timestamp:planned-60000,departures:new Map([[JSON.stringify(['t','a']),events]])},'EXACT');
 assert.equal(check([event]).minutes,3);
 for(const delta of [{planned:planned+1000},{date:'20261214'},{seconds:0},{seconds:4000},{route:'R'}])
  assert.equal(check([{...event,...delta}]),null);
 assert.equal(check([event,event]),null);
 assert.equal(check([event],{uniqueBoarding:false}),null);
 assert.equal(check([event],{from:'b'}),null);
});

test('Avis Rémi et Aléop · conserver le département et isoler les préfixes des réseaux',()=>{
 assert.equal(H.noticeRoute('REMI45:Line:3','REMI_NOTICE'),'REMI45:Line:3:LOC');
 assert.equal(H.noticeRoute('REMI37:Line:3','REMI_NOTICE'),'REMI37:Line:3:LOC');
 assert.equal(H.noticeRoute('REMI45:Line:3:LOC','REMI_NOTICE'),null);
 assert.equal(H.noticeRoute('ALEOP:Line:212_S','ALEOP_NOTICE'),'212_S');
 assert.equal(H.noticeRoute('REMI45:Line:3','ALEOP_NOTICE'),null);
 assert.equal(H.noticeRoute('ALEOP:Line:3','REMI_NOTICE'),null);
});

test('Avis VIB et Impulsyon · ne pas confondre deux lignes portant le même numéro',()=>{
 const vib='VIERZON:Line:1',imp='LA_ROCHE_SUR_YON:Line:1';
 assert.equal(H.noticeRoute(vib,'VIB_NOTICE'),'1');
 assert.equal(H.noticeRoute(imp,'IMPULSYON_NOTICE'),'1');
 assert.equal(H.noticeRoute(imp,'VIB_NOTICE'),null);
 assert.equal(H.noticeRoute(vib,'IMPULSYON_NOTICE'),null);
 assert.equal(H.noticeRoute('1','VIB_NOTICE'),null);
 assert.equal(H.noticeRoute('LA_ROCHE_SUR_YON:Line:1:LOC','IMPULSYON_NOTICE'),null);
});

test('Avis sans ligne · quai exact, opérateur, doublons et périmètre',()=>{
 const field=(n,p)=>[8*n+2,p.length,...p],str=(n,t)=>field(n,[...Buffer.from(t)]);
 const now=Date.parse('2026-12-12T10:00:00Z');
 const num=(n,v)=>{const a=[8*n];while(v>127){a.push(128+v%128);v=Math.floor(v/128);}return [...a,v];};
 const stop=str(5,'quai-A'),title=field(10,field(1,str(1,'Quai fermé')));
 const snapshot=(...targets)=>H.gtfsLineNotices(new Uint8Array([
  ...field(1,num(3,now/1000)),...field(2,field(5,[...targets.flatMap(t=>field(5,t)),...title]))]),now,'A');
 const read=(feed,from='quai-A',routeId='12')=>H.noticesAtDeparture(feed,{routeId,from,departure:now});
 const feed=snapshot(stop,[...stop,...str(2,'12')]);
 assert.deepEqual(read(feed),['Quai fermé']);
 assert.deepEqual(read(feed,'quai-A','13'),['Quai fermé']);
 assert.deepEqual(read(feed,'quai-B'),[]);
 assert.deepEqual(read(snapshot([...stop,...str(1,'A')])),['Quai fermé']);
 for(const extra of [str(1,'B'),str(2,''),num(6,1),field(4,[])])
  assert.deepEqual(read(snapshot([...stop,...extra])),[]);
 assert.deepEqual(read(snapshot(str(1,'A'))),[]);
});

test('Avis par sens · distinguer zéro, un, sens absent et opérateur',()=>{
 const field=(n,p)=>[8*n+2,p.length,...p],str=(n,t)=>field(n,[...Buffer.from(t)]);
 const now=Date.parse('2026-12-13T10:00:00Z');
 const num=(n,v)=>{const a=[8*n];while(v>127){a.push(128+v%128);v=Math.floor(v/128);}return [...a,v];};
 const feed=(dir,route=true)=>H.gtfsLineNotices(new Uint8Array([
  ...field(1,num(3,now/1000)),...field(2,field(5,[
   ...field(5,[...str(1,'TCAR'),...(route?str(2,'07'):[]),...str(5,'X'),...num(6,dir)]),
   ...field(10,field(1,str(1,'Travaux')))]))]),now,['TCAR','TAE']);
 const read=(snapshot,directionId,agencyId='TCAR',from='X')=>H.noticesAtDeparture(snapshot,{routeId:'07',departure:now,directionId,agencyId,from});
 for(const direction of [0,1]){
  const snapshot=feed(direction);
  assert.deepEqual(read(snapshot,String(direction)),['Travaux']);
  assert.deepEqual(read(snapshot,String(1-direction)),[]);
  assert.deepEqual(read(snapshot,undefined),[]);
  assert.deepEqual(read(snapshot,String(direction),'TAE'),[]);
  assert.deepEqual(read(snapshot,String(direction),'TCAR','Y'),[]);
 }
 assert.deepEqual(read(feed(2),'2'),[]);
 assert.deepEqual(read(feed(0,false),'0'),[]);
});

test('Avis de course · suppression limitée à la course, au sens, au quai et à la période',()=>{
 const field=(n,p)=>[8*n+2,p.length,...p],str=(n,t)=>field(n,[...Buffer.from(t)]);
 const now=Date.parse('2026-12-13T10:00:00Z'),sec=now/1000;
 const num=(n,v)=>{const a=[8*n];while(v>127){a.push(128+v%128);v=Math.floor(v/128);}return [...a,v];};
 const feed=(stop,extra=[],effect=1)=>H.gtfsLineNotices(new Uint8Array([
  ...field(1,num(3,sec)),...field(2,field(5,[
   ...field(1,[...num(1,sec),...num(2,sec+60)]),...num(7,effect),
   ...field(5,[...str(2,'R'),...field(4,[...str(1,'T'),...str(5,'R'),...num(6,0),...extra]),...(stop?str(5,stop):[])]),
   ...field(10,field(1,str(1,'Avis')))]))]),now);
 const row={routeId:'R',from:'A',tripId:'T',directionId:'0',departure:now};
 const read=(snapshot,delta)=>H.departureNotices(snapshot,{...row,...delta});
 const a=feed('A');
 assert.equal(read(a).unavailable,true);
 assert.equal(read(feed(),{from:'B'}).unavailable,true);
 for(const change of [{tripId:'U'},{tripId:undefined},{directionId:'1'},{from:'B'},{routeId:'S'},{frequencyBased:true},{departure:now+60000}])
  assert.deepEqual(read(a,change),{messages:[],unavailable:false});
 assert.equal(read(feed('A',str(3,'20261212'))).unavailable,false);
 assert.deepEqual(read(feed('A',[],4)),{messages:['Avis'],unavailable:false});
});
for(const x of require('./fixtures/pan36.json'))test('PAN 36 · '+x.network,()=>{
 const varint=value=>{const bytes=[];let left=BigInt(value);while(left>127n){bytes.push(Number(left&127n)|128);left>>=7n;}return [...bytes,Number(left)];};
 const number=(field,value)=>[field*8,...varint(value)];
 const block=(field,payload)=>[field*8+2,...varint(payload.length),...payload];
 const str=(field,value)=>block(field,[...Buffer.from(value)]);
 const tilt=x.id===465,raw=v=>tilt?v.slice(5):v;
 const trip=[...str(1,raw(x.trip)),...str(3,x.date),...str(5,raw(x.route))];
 const event=[...(x.delay===null?[]:number(1,x.delay)),...number(2,x.forecast)];
 const stop=[...str(4,raw(x.stop)),...block(3,event)];
 const update=[...block(1,trip),...block(2,stop)];
 const bytes=new Uint8Array([...block(1,number(3,x.stamp)),...block(2,block(3,update))]);
 const row={tripId:x.trip,routeId:x.route,from:x.stop,serviceDate:x.serviceDate,departure:x.serviceDate+'T'+x.clock+'+01:00',uniqueBoarding:true};
 const format=tilt?'TILT':x.id===453?undefined:x.delay===null?'ZENBUS':'EXACT';
 const check=(r,age=0)=>H.gtfsBoardingUpdate(r,H.gtfsRealtimeDepartures(bytes,x.stamp*1000+age),format,tilt?'sameDay':x.delay===null);
 assert.equal(check(row)?.minutes,x.minutes);
 assert.equal(check(row,301000),null);
 for(const change of [{routeId:'wrong'},{from:'wrong'},{tripId:'wrong'},{frequencyBased:true},{uniqueBoarding:false},{serviceDate:'2026-12-10'}])
  assert.equal(check({...row,...change}),null);
 if(tilt)assert.equal(check({...row,from:raw(x.stop)}),null);
});

const pan37=id=>require('node:fs').readFileSync(require('node:path').join(__dirname,'fixtures/pan37',id+'.pb'));
test('Léo Auxerre · alias limités aux deux courses appariées du dimanche',()=>{
 const feed=H.gtfsRealtimeDepartures(pan37(119),1797169688000);
 for(const [id,routeId,from,time,minutes] of [['13046','DIM2_2','AUXFOUN2','14:47',3],['13055','DIM1_2','AUXCHAM2','14:48',1]]){
  const tripId=id+'{'+routeId+'}-25U_PSC_LMCJVSDF_01_DF';
  const row={tripId,routeId,from,departure:'2026-12-13T'+time+':00+01:00',serviceDate:'2026-12-13',uniqueBoarding:true};
  const get=change=>H.gtfsBoardingUpdate({...row,...change},feed,'LEO37');
  assert.equal(get({}).minutes,minutes);
  for(const change of [{routeId:'DIM3_2'},{from:'AUTRE'},{tripId:tripId.replace('25U','24U')},{serviceDate:'2026-12-14'},{uniqueBoarding:false},{departure:'2026-12-13T14:46:00+01:00'}])assert.equal(get(change),null);
 }
});
test('Fil Bus et Sankéo · avis bornés limités à l’agence, sans suppression',()=>{
 for(const [id,stamp,agency,local,count] of [[288,1797169766,'FilBus','FilBus',1],[370,1797169773,'Sankeo','Sankéo',2]]){
  const feed=H.gtfsLineNotices(pan37(id),stamp*1000,agency,local);
  const read=(agencyId,departure=stamp*1000)=>H.departureNotices(feed,{agencyId,departure,routeId:'X'});
  assert.equal(read(local).messages.length,count);
  assert.equal(read(local).unavailable,false);
  assert.equal(read(local+'_scol').messages.length,0);
  assert.equal(read(local,Date.parse('2028-01-01')).messages.length,0);
  assert.equal(H.gtfsLineNotices(pan37(id),stamp*1000+301000,agency,local),null);
 }
});
test('SEMO · deux lignes ciblées, relevé périmé ignoré',()=>{
 const bytes=pan37(368),now=1796915120000,agency='ATOUMOD006:Network:006:LOC';
 const feed=H.gtfsLineNotices(bytes,now,agency);
 assert.equal(feed.routes.size,2);
 assert.equal(H.noticesAtDeparture(feed,{routeId:'ATOUMOD006:Line:E1:LOC',departure:now}).length,1);
 assert.equal(H.noticesAtDeparture(feed,{routeId:'ATOUMOD006:Line:99:LOC',departure:now}).length,0);
 assert.equal(H.gtfsLineNotices(bytes,1797169688000,agency),null);
});

test('Valloire · ouverture à 10 h, repli sur l\'heure minimale quand la conduite hors autoroute est inconnue',async()=>{
 const fs=require('node:fs'),vm=require('node:vm');
 const src=fs.readFileSync(require.resolve('../app.js'),'utf8');
 const block=src.slice(src.indexOf('  async function avantRouteSansPeage('),src.indexOf('  async function actualiserAvantsSansPeage('));
 const ts=t=>'2026-12-16T'+t+':00+01:00';
 const mission={pickup_start:ts('10:00'),delivery_end:ts('15:00')};
 const simulate=async motorway=>{
  const ctx={G:{coordonnees:()=>({lat:45,lng:6,precision:'gps'})},avantRoutes:new Map(),AbortController,setTimeout,clearTimeout,
   fetch:async(url,request)=>{
    const auto=JSON.parse(request.body).costing_options.auto;
    assert.equal(auto.exclude_highways,true);
    assert.equal(auto.exclude_tolls,true);
    return {ok:true,json:async()=>({trip:{summary:{has_toll:false,has_highway:motorway,time:14400},legs:[{maneuvers:[]}]}})};
   }};
  const {route,limit}=vm.runInNewContext(block+';({route:avantRouteSansPeage,limit:limitePriseEnChargeSansPeage})',ctx);
  return limit(mission,mission.pickup_start,await route(mission));
 };
 const valid=await simulate(false),unknown=await simulate(true);
 assert.equal(Date.parse(valid.iso),Date.parse(ts('10:45')));
 assert.equal(unknown.dureeAConfirmer,true);
 // 20/12/2026 (Laurent, confirmé explicitement : la prise en charge annoncée est une heure MINIMALE ; un
 // départ retardé n'est permis que si le temps de trajet sans autoroute, une fois réellement calculé, confirme
 // qu'on peut encore livrer à temps. Tant que ce calcul échoue — comme ici, motorway:true — il n'y a aucune
 // base pour autoriser un départ retardé : on reste sur l'heure de prise en charge minimale, jamais sur la
 // date limite de livraison brute comme si le trajet était instantané) : repli sur pickup_start (10:00), plus
 // sur delivery_end (15:00).
 assert.equal(Date.parse(unknown.iso),Date.parse(ts('10:00')));
 const j={legs:[{kind:'ride',mode:'Bus',departure:ts('08:55'),arrival:ts('10:15')}]};
 assert.equal(H.assess(j,{latestArrival:unknown.iso,convoyageSansPeageAVerifier:true}).feasible,false);
});

test('S40 · recherche Annecy – Valloire dans les deux sens avec deux changements',async()=>{
 const fs=require('node:fs'),path=require('node:path');
 const L=require('../transport-gtfs-loader.js'),G=require('../transport-gtfs-index.js');
 // 22/12/2026 (Laurent, « 18 echec ») : national-sncf-aura.zip est reconstruit par une tâche planifiée ; sa
 // fenêtre de calendrier (désormais 21/12/2026-31/05/2027) avance avec le temps et ne couvrait plus 16/12/2026
 // (avant la fenêtre actuelle). Date avancée à une journée dans la fenêtre actuelle de tous les flux utilisés
 // ici ; horaires réels vérifiés identiques (mêmes lignes K21/P31/S40, mêmes heures), aucune valeur inventée.
 // 25/12/2026 : même raison (la fenêtre SNCF republiée ce matin commence après le 23/12) ; mêmes lignes et mêmes
 // heures vérifiées du 28/12/2026 au 20/01/2027.
 const date='2027-01-20',A={lat:45.902047,lon:6.121826},V={lat:45.164081,lon:6.427617};
 const fetcher=async url=>{
  const file=url.split('/').pop();
  if(!['national-sncf-aura.zip','savoie-s40.zip'].includes(file))return new Response(null,{status:404});
  return new Response(fs.readFileSync(path.join(__dirname,'../data/gtfs',file)));
 };
 const provider=H.makeProviders({CPGTFSLoader:L,CPGTFSIndex:G,CPGTFSTime:require('../transport-gtfs-time.js'),CPGTFSFederation:require('../transport-gtfs-federation.js')},{fetcher}).local_correspondances;
 const search=(from,to,h)=>provider.run({label:'Aller',from,to,walkMaxMeters:3000,latestArrival:date+'T'+h+':00+01:00',marginMinutes:5});
 const ts=t=>Date.parse(date+'T'+t+':00+01:00');
 assert.equal((await search(A,V,'10:00')).length,0);
 const routes=await search(A,V,'10:45');
 const match=routes.filter(j=>Date.parse(j.legs[0].departure)===ts('05:48')&&Date.parse(j.legs.at(-1).arrival)===ts('10:15'));
 assert.equal(match.length,1);
 assert.deepEqual(match[0].legs.map(l=>l.line),['K21','P31','S40']);
 assert.match(match[0].legs[0].to,/Chambéry/);
 assert.match(match[0].legs[1].to,/Saint-Michel/);
 assert.equal(match[0].legs[2].to,'Centre');
 assert.ok(match[0].legs.every(l=>l.fromPoint&&l.toPoint));
 assert.ok((await search(V,A,'22:00')).some(j=>j.legs[0].from==='Centre'&&j.legs.at(-1).to==='Annecy'));
});

test('Retrait flexible · accepter 10 h 15 après ouverture, conserver la marge avant la limite',()=>{
 const task={label:'Aller',from:HOME,to:MISSION,windowKind:'arrival',windowStartMs:Date.parse(at(10,0)),
  windowEndMs:Date.parse(at(10,40)),latestArrival:at(10,45),marginMinutes:5};
 const check=(h,m,extra={})=>H.assess({source:'S40',legs:[bus(at(8,55),at(h,m),HOME,MISSION)]},{...task,...extra});
 assert.equal(check(10,15).feasible,true);
 assert.equal(check(10,40).feasible,true);
 assert.equal(check(10,41).feasible,false);
 assert.equal(check(10,15,{plannedArrivalDeadline:at(10,0)}).feasible,false);
 assert.equal(check(10,15,{convoyageSansPeageAVerifier:true}).feasible,false);
});

test('Seynod Périaz – Valloire · SIBRA, deux TER et S40 via la gare de vallée',async()=>{
 const fs=require('node:fs'),path=require('node:path');
 const L=require('../transport-gtfs-loader.js'),F=require('../transport-gtfs-federation.js');
 // 22/12/2026 (Laurent, « 18 echec ») : même raison que le test précédent (fenêtre de calendrier
 // national-sncf-aura.zip avancée) ; horaires réels vérifiés identiques à la date d'origine.
 const date='2027-01-20',A={lat:45.8745496,lon:6.084798},V={lat:45.164081,lon:6.427617};
 const feeds=await Promise.all([['sibra','sibra-annecy'],['sncf_ter','national-sncf-aura'],['savoie_s40','savoie-s40']].map(([datasetId,network])=>
  L.loadResource({format:'GTFS',datasetId,network,url:'https://www.data.gouv.fr/'+network+'.zip'},
   {fetcher:async()=>new Response(fs.readFileSync(path.join(__dirname,'../data/gtfs',network+'.zip'))),indexServiceDates:[date],retainSourceTables:false})));
 const search=(from,to,nets,limit)=>F.crossNetworkTripsChained(nets,date,from,to,
  {latestArrival:date+'T'+limit+':00+01:00',marginMinutes:5},{radiusMeters:2000,transferRadiusMeters:1000,maxWaitMinutes:30,stationMaxWaitMinutes:90,timeBudgetMs:15000}).journeys;
 const journeys=search(A,V,feeds,'10:45');
 const route=journeys.find(j=>j.originStop.name==='SEYNOD PERIAZ'&&j.destinationStop.name==='Centre'&&j.legs.length===4);
 assert.ok(route);
 assert.equal(route.serviceConfirmed,false);
 const [j]=H.fromGTFS([route]);
 assert.deepEqual(j.legs.map(l=>l.line),['2','K21','P31','S40']);
 assert.equal(j.legs[0].to,'GARE QUAI SUD');
 assert.ok(j.legs.every(l=>l.fromPoint&&l.toPoint));
 assert.equal(Date.parse(j.legs[0].departure),Date.parse(date+'T05:20:00+01:00'));
 assert.equal(Date.parse(j.legs[3].arrival),Date.parse(date+'T10:15:00+01:00'));
 const task={from:A,to:V,walkMaxMeters:3000,latestArrival:date+'T11:00:00+01:00',marginMinutes:5};
 const checked=await H.completeWalks(j,task,{route:async()=>({status:'calculated',durationSeconds:120,distanceMeters:120,endpointsMatched:true})});
 assert.equal(checked.legs.filter(l=>l.kind==='walk').length,2);
 assert.deepEqual(H.missingWalkLabels(checked,task),[]);
 assert.ok(checked.missing.some(m=>m.includes('accès intérieur du quai à la gare de Saint-Michel–Valloire non vérifié')), 'A successful external walking route must not confirm an unknown railway platform access');
 const tooLong=await H.completeWalks(j,task,{route:async()=>({status:'calculated',durationSeconds:600,distanceMeters:600,endpointsMatched:true})});
 assert.ok(tooLong.missing.some(m=>m.includes('correspondance trop courte')));
 if(process.env.VALLOIRE_LIVE_WALKS==='1'){
  const router=W.createRouter({timeoutMs:12000});
  try{
   const live=await H.completeWalks(j,task,router);
   const walks=live.legs.filter(l=>l.kind==='walk').map(l=>({from:l.from,to:l.to,meters:l.distanceMeters,seconds:l.durationSeconds,matched:l.gpsEndpointsMatched,source:l.walkSource}));
   console.log('VALLOIRE TRANSFERTS',JSON.stringify({walks,missing:live.missing}));
   // A calculated route is useful diagnostics, but it does not certify the station
   // entrance or platform coordinates. Keep the missing-access warnings and never
   // promote this itinerary to a confirmed door-to-door journey.
   if(walks.length!==2||walks.some(w=>!Number.isFinite(w.meters)||w.meters<=0)||
      !live.missing.some(reason=>/accès intérieur du quai à la gare de Saint-Michel/.test(reason))||
      !live.missing.some(reason=>/positions GPS de marche non vérifiées/.test(reason)))
    throw new Error('Diagnostic Valloire incomplet : marches absentes ou réserves d’accès non conservées');
  }finally{router.dispose();}
 }
 assert.equal(search(A,V,feeds,'10:00').length,0);
 const back=search(V,A,[...feeds].reverse(),'14:00');
 assert.ok(back.some(j=>j.originStop.name==='Centre'&&j.destinationStop.name==='SEYNOD PERIAZ'&&j.legs.length===4));
});

test('Official departmental GTFS agency aliases preserve fare dates and exceptions',()=>{
 const G=require('../transport-fare-grids.js');
 const fare=(provider,line,date='2026-12-16',from='Centre',to='Mairie')=>G.fareFor({kind:'transit',mode:'Bus',provider,line,departure:date+'T09:21:00+01:00',from,to});
 assert.equal(fare('REGION - cars Région Ain','A71').amount,2.3);
 assert.equal(fare('REGION - cars Région Ain','A32'),null);
 assert.equal(fare('REGION - cars Région Ain','A71','2026-12-16','Lyon'),null);
 assert.equal(fare('REGION - cars Région Ain','A71','2027-01-01').amount,4); // tarif officiel 2027 de la Région
 const H=require('../transport-mission-hub.js');
 const p=H.priceOf({legs:[{kind:'transit',mode:'Bus',provider:'Synchro Bus',line:'4',departure:'2027-01-05T09:00:00+01:00'}]},G.fareFor);
 assert.equal(p.status,'a_confirmer');assert.match(p.label,/1,40 € · tarif 2026, à confirmer/); // jamais « verified »
 assert.equal(fare('REGION - cars Région Loire','L12').amount,2.3);
 assert.equal(fare('REGION - cars Région Loire','L12','2027-01-01').amount,4);
 assert.equal(fare('REGION - cars Région Loire','L17'),null);
 assert.equal(fare('REGION - cars Région Haute-Savoie','Y13').amount,1.7);
 assert.equal(fare('REGION - cars Région Haute-Savoie','Y99'),null);
});

test('dernier tronçon trop long à pied : les trains restent proposés au lieu d’un écran vide (Nice → Epagny, 25/12)',async()=>{
 const FIN={lat:46.0400,lon:6.1200}; // environ 5,5 km après le dernier arrêt
 const js=[{source:'SNCF',sources:['SNCF'],legs:[{...bus(at(15,12),at(22,11),HOME,STOP2,{line:'TER'}),mode:'Train'}]}];
 const s=H.createSession({tasks:[{label:'Retour',from:HOME,to:FIN,earliestDeparture:at(12,45)}],providers:{a:{name:'SNCF',enabled:()=>true,run:async()=>js}},router:fakeRouter()});
 s.start('Retour');await new Promise(r=>setTimeout(r,150));
 const v=s.view('Retour');
 assert.equal(v.picks.length+v.others.length+v.alternatives.length,0);
 assert.equal(v.longWalkFallback.length,1);
 assert.ok(v.longWalkFallback[0].reasons.some(r=>r.startsWith('marche trop longue')));
 s.dispose();
});

test('même ligne : deux courses consécutives forment un seul bloc (Tram A Grenoble, 25/12)',()=>{
 const src=require('fs').readFileSync(require('path').join(__dirname,'../transport-mission-hub.js'),'utf8');
 const part=src.slice(src.indexOf('function sameLineContinuation'),src.indexOf('function card('));
 const group=new Function('directionForLeg',part+'return groupSameLine;')(l=>l.direction||'');
 const leg=(line,from,to)=>({kind:'ride',mode:'Tram',provider:'M Réso',line,from,to,direction:'Pont-de-Claix'});
 assert.deepEqual(group([leg('A','Les Granges','Surieux'),leg('A','Surieux','Marie Curie')]).map(g=>g.length),[2]);
 assert.deepEqual(group([leg('A','Les Granges','Surieux'),leg('E','Surieux','Marie Curie')]).map(g=>g.length),[1,1]);
 assert.deepEqual(group([leg('A','Les Granges','Surieux'),{kind:'walk'},leg('A','Surieux','Marie Curie')]).map(g=>g.length),[1,1,1]);
});

test('doublons : deux trajets aux heures très rapprochées n’en font qu’un à l’écran (25/12)',()=>{
 const src=require('fs').readFileSync(require('path').join(__dirname,'../transport-mission-hub.js'),'utf8');
 const part=src.slice(src.indexOf('const NEAR_DUPLICATE_MS'),src.indexOf('function card('));
 const drop=new Function('ms','isFoot',part+'return dropNearDuplicates;')(Date.parse,l=>l.kind==='walk');
 const j=(dep,arr,n,scheduled=true)=>({departure:at(...dep),arrival:at(...arr),durationMinutes:60,scheduled,legs:Array.from({length:n},()=>({kind:'ride'}))});
 const a=j([7,0],[9,0],3),b=j([7,5],[9,4],2),c=j([8,0],[10,0],2);
 assert.deepEqual(drop([a,b,c]),[b,c]);
 assert.deepEqual(drop([a],[b]),[]);
});

test('étape multi jours : un départ la veille du rendez-vous reste proposé', () => {
  const j = () => ({ source: 'SNCF', legs: [{ kind: 'train', mode: 'TRAIN', from: 'A', to: 'B', departure: '2026-12-27T15:52:00+01:00', arrival: '2026-12-27T16:54:00+01:00' }], departure: '2026-12-27T15:52:00+01:00', arrival: '2026-12-27T16:54:00+01:00' });
  const task = { from: { lat: 45.9, lon: 6.1 }, to: { lat: 45.8, lon: 5.7 }, earliestDeparture: '2026-12-27T07:00:00+01:00', latestArrival: '2026-12-28T08:00:00+01:00', maxEarlyArrivalMinutes: 1440 };
  const hors = t => (H.assess(j(), t).reasons || []).includes('trajet hors plage de jour ou date de mission');
  assert.equal(hors(task), true);
  assert.equal(hors({ ...task, multiDay: true }), false);
});

test('étape multi jours : la SNCF cherche aussi les départs de la veille en journée', async () => {
  const appels = [];
  const P = H.makeProviders({ CPSncfFallback: { plan: async o => { appels.push(o); return { itineraries: [] }; } } }, {});
  const base = { from: { lat: 43.8, lon: 4.36 }, to: { lat: 45.83, lon: 5.29 }, fromCity: 'Nîmes', toCity: 'Saint-Vulbas', earliestDeparture: '2026-12-28T07:00:00+01:00', latestArrival: '2026-12-29T08:00:00+01:00' };
  await P.sncf.run(base); assert.equal(appels.filter(a => a.arriveBy === false).length, 0);
  appels.length = 0; await P.sncf.run({ ...base, multiDay: true });
  const veille = appels.filter(a => a.arriveBy === false);
  assert.equal(veille.length, 1); assert.equal(veille[0].when, '2026-12-28T06:00:00.000Z'); assert.ok(veille[0].latestArrival);
});

test('25/12/2026 : un centre-ville approximatif rend le trajet « à vérifier », jamais confirmé ; une arrivée trop tard reste écartée',()=>{
 const task={approximateTo:true,approximateEndpoint:true,marginMinutes:30,maxEarlyArrivalMinutes:1440,latestArrival:at(18,0),earliestDeparture:at(8,0)};
 const j={source:'x',legs:[{kind:'transit',mode:'Bus',line:'1',departure:at(9,0),arrival:at(10,0),from:'A',to:'B'}],missing:[]};
 const ok=H.assess(j,task);
 assert.equal(ok.feasible,false);assert.equal(ok.scheduled,false);assert.equal(ok.toVerify,true);
 assert.equal(H.assess(j,{...task,latestArrival:at(10,10)}).toVerify,false);
});

test('02/01/2027 (bouton Kombo) : un prix de car relevé sur Kombo compte dans le total, au départ exact seulement',()=>{
 const l={kind:'transit',mode:'Car',provider:'ALSA',line:'X',from:'Paris Bercy',to:'Lyon Perrache',departure:'2027-01-05T07:05:00+01:00',arrival:'2027-01-05T12:05:00+01:00'};
 assert.equal(H.isCarLongueDistance(l),true);
 assert.equal(H.isCarLongueDistance({...l,provider:'TCL'}),false);
 H.setMesPrix([{de_cle:'CAR PARIS BERCY',vers_cle:'CAR LYON PERRACHE',date_voyage:'2027-01-05',heure:'07:05',carte:'aucune',prix:19.99}]);
 const p=H.priceOf({legs:[l]},()=>null);
 assert.equal(p.amounts.EUR,19.99);
 assert.match(p.sources.join(' '),/Kombo/);
 assert.equal(H.monPrixCar({...l,departure:'2027-01-05T09:05:00+01:00'}),null);
 H.setMesPrix([]);
});
