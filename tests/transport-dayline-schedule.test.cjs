'use strict';
// 21/11/2026 : bouton « tous les horaires de la ligne » généralisé à toute fiche mission (demande Laurent,
// qui n'existait jusqu'ici que pour Y51 Albertville). Deux volets testés ici :
//  A. Le câblage source (métadonnées posées sur chaque ligne GTFS locale, garde-fous du bouton dans card()).
//  B. Le vrai calcul (dayScheduleForLeg/gtfsTablesForDaySchedule) contre une archive GTFS réelle déjà
//     publiée par le pipeline serveur (data/gtfs/tao-orleans.zip), sans rien inventer côté test.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const hubSrc=fs.readFileSync(path.join(__dirname,'..','transport-mission-hub.js'),'utf8');

test('diagnostic rouge replié : moteurs, anomalies et explications sont dans le même volet',()=>{
 const css=fs.readFileSync(path.join(__dirname,'..','style.css'),'utf8');
 assert.match(hubSrc,/const diagnosticStart=host\.childNodes\.length/);
 assert.match(hubSrc,/el\(doc,'details','cp-hub-diagnostics'\)/);
 assert.match(hubSrc,/⚠ Diagnostic et anomalies/);
 assert.match(hubSrc,/while\(host\.childNodes\.length>diagnosticStart\)section\.appendChild\(host\.childNodes\[diagnosticStart\]\)/);
 assert.match(hubSrc,/host\.dataset\.cpDiagnosticsOpen==='true'/);
 assert.match(css,/\.cp-hub-diagnostics>summary\{[^}]*color:#e74c4c/);
});

test('source : chaque ligne locale GTFS porte networkId/networkUrls/serviceDate pour le bouton horaires du jour',()=>{
 assert.match(hubSrc,/networkId:id,networkUrls:urls,serviceDate:date/);
});
test('source : chaque étape motorisée a un bouton, même sans identifiants GTFS',()=>{
 assert.match(hubSrc,/scheduleSourceForLeg\(l\)/);
 assert.match(hubSrc,/\.catch\(showSource\)/);
 assert.match(hubSrc,/cp-hub-dayline/);
 assert.match(hubSrc,/dayScheduleForLeg\(raw\)/);
});
test('source : datedInterurbanRides de sibra-planner.js réutilisé (pas réinventé) pour la requête générique',()=>{
 assert.match(hubSrc,/pl\.datedInterurbanRides\(tables,raw\.serviceDate,String\(route\),String\(from\),String\(to\)\)/);
});
test('source : terminus absent côté fournisseur en direct complété via le GTFS local déjà utilisé par "Tous les horaires"',()=>{
 // 29/11/2026 : même logique que le repli SNCF existant (terminusForLeg) mais généralisée à tout
 // Bus/Train/Car, en réutilisant scheduleSourceForLeg/dayScheduleForLeg plutôt qu'une source dédiée.
 assert.match(hubSrc,/\}else if\(!direction&&\['Bus','Train','Car'\]\.includes\(l\.mode\)\)\{/);
 assert.match(hubSrc,/const raw=Number\.isFinite\(depMinute\)\?scheduleSourceForLeg\(l\):null;/);
 assert.match(hubSrc,/legTitle\.textContent=legTitle\.textContent\.replace\('terminus non renseigné','direction '\+ride\.terminus\);/);
});

const gtfsZip=path.join(__dirname,'..','data','gtfs','tao-orleans.zip');
test('réel : dayScheduleForLeg retrouve les vrais départs du jour (TAO Orléans, ligne A)',{skip:!fs.existsSync(gtfsZip)&&'archive TAO Orléans absente (data/gtfs non généré)'},async()=>{
 const previousFetch=globalThis.fetch,previousCPSibra=globalThis.CPSibraPlanner,previousCPIndex=globalThis.CPGTFSIndex,previousCPLoader=globalThis.CPGTFSLoader,previousCache=globalThis.caches;
 try{
  globalThis.CPGTFSIndex=require('../transport-gtfs-index.js');
  globalThis.CPGTFSLoader=require('../transport-gtfs-loader.js');
  globalThis.CPSibraPlanner=require('../sibra-planner.js');
  const bytes=fs.readFileSync(gtfsZip);
  let network=0,cacheReads=0;
  globalThis.fetch=async()=>{network++;throw Error('archive déjà en cache');};
  globalThis.caches={open:async name=>{
   assert.equal(name,'cp-gtfs-zips');
   return {match:async()=>{cacheReads++;return new Response(bytes,{headers:{'content-type':'application/zip','x-cp-saved':String(Date.now())}});}};
  }};
  delete require.cache[require.resolve('../transport-mission-hub.js')];
  const hub=require('../transport-mission-hub.js');
  // Arrêts et ligne réels de la ligne A. L'archive ne garde que les jours à venir : le dimanche testé et son
  // premier départ attendu sont relus directement dans trips.txt/stop_times.txt/calendar_dates.txt (30/11/2026).
  const from='ORLEANS:StopArea:THOPIT1',to='ORLEANS:StopArea:TFLORA1';
  const {files}=await globalThis.CPGTFSLoader.extractGTFS(new Uint8Array(bytes));
  const table=name=>globalThis.CPGTFSIndex.parseCSV(files[name]);
  const added=table('calendar_dates.txt').filter(r=>r.exception_type==='1');
  const day=added.map(r=>r.date).sort().find(d=>new Date(d.slice(0,4)+'-'+d.slice(4,6)+'-'+d.slice(6)+'T12:00:00Z').getUTCDay()===0);
  assert.ok(day,'au moins un dimanche dans l’archive');
  const services=new Set(added.filter(r=>r.date===day).map(r=>r.service_id));
  const trips=new Set(table('trips.txt').filter(r=>r.route_id==='ORLEANS:Line:A'&&services.has(r.service_id)).map(r=>r.trip_id));
  const calls=new Map();
  for(const r of table('stop_times.txt'))if(trips.has(r.trip_id)&&(r.stop_id===from||r.stop_id===to)){
   const c=calls.get(r.trip_id)||{};c[r.stop_id]=r;calls.set(r.trip_id,c);
  }
  const expected=[...calls.values()].filter(c=>c[from]&&c[to]&&Number(c[from].stop_sequence)<Number(c[to].stop_sequence))
   .map(c=>c[from].departure_time).sort()[0];
  const raw={networkUrls:['https://local.test/data/gtfs/tao-orleans.zip'],routeId:'ORLEANS:Line:A',
   from,to,serviceDate:day.slice(0,4)+'-'+day.slice(4,6)+'-'+day.slice(6)};
  const rows=await hub.dayScheduleForLeg(raw);
  assert.ok(rows.length>10,'plusieurs dizaines de départs attendus sur une ligne urbaine toute la journée, trouvé '+rows.length);
  assert.ok(rows.every(r=>Number.isFinite(r.departureSeconds)&&Number.isFinite(r.arrivalSeconds)&&r.arrivalSeconds>=r.departureSeconds));
  // Résultat trié par heure croissante, sans doublon (même trip_id + même heure de départ).
  for(let i=1;i<rows.length;i++)assert.ok(rows[i].departureSeconds>=rows[i-1].departureSeconds);
  assert.equal(hub.hmFromSeconds(rows[0].departureSeconds),expected.slice(0,5));
  // Rejoué : doit réutiliser le cache (réseau+jour), pas re-télécharger ni re-planter.
  const originalIndexer=globalThis.CPGTFSIndex;
  let repeatedScans=0;
  globalThis.CPGTFSIndex={...originalIndexer,directTrips(...args){
   repeatedScans++;
   return originalIndexer.directTrips(...args);
  }};
  const rows2=await hub.dayScheduleForLeg(raw);
  assert.equal(repeatedScans,0);
  const firstDeparture=rows2[0].departureSeconds;
  rows[0].departureSeconds=0;
  assert.equal((await hub.dayScheduleForLeg(raw))[0].departureSeconds,firstDeparture);
  rows[0].departureSeconds=firstDeparture;
  assert.deepEqual(rows2,rows);
  assert.equal(cacheReads,1);
  assert.equal(network,0);
  globalThis.CPGTFSIndex=null;
  const legacy=await hub.dayScheduleForLeg(raw);
  const slots=list=>list.map(({departureSeconds,arrivalSeconds})=>[departureSeconds,arrivalSeconds]);
  assert.deepEqual(slots(rows),slots(legacy));
  globalThis.CPGTFSIndex=require('../transport-gtfs-index.js');
  // Ligne/arrêts absents du flux (ou date hors calendrier) : aucune invention, liste vide.
  const absent=await hub.dayScheduleForLeg({...raw,routeId:'LIGNE-INEXISTANTE'});
  assert.deepEqual(absent,[]);
  // Métadonnées manquantes : la fonction ne tente aucune requête, renvoie immédiatement une liste vide.
  assert.deepEqual(await hub.dayScheduleForLeg(null),[]);
  assert.deepEqual(await hub.dayScheduleForLeg({routeId:'X'}),[]);
 } finally {
  globalThis.fetch=previousFetch;globalThis.CPSibraPlanner=previousCPSibra;
  globalThis.CPGTFSIndex=previousCPIndex;globalThis.CPGTFSLoader=previousCPLoader;globalThis.caches=previousCache;
  delete require.cache[require.resolve('../transport-mission-hub.js')];
 }
});

test('Voiron : horaires du bus 31 même sans identifiants GTFS dans la fiche',async()=>{
 const bytes=fs.readFileSync(path.join(__dirname,'..','data','gtfs','mreso-voironnais.zip'));
 const previous=[globalThis.fetch,globalThis.CPGTFSLoader,globalThis.CPSibraPlanner];
 try{
  globalThis.fetch=async()=>new Response(bytes);
  globalThis.CPGTFSLoader=require('../transport-gtfs-loader.js');
  globalThis.CPSibraPlanner=require('../sibra-planner.js');
  const hub=require('../transport-mission-hub.js');
  const source=hub.scheduleSourceForLeg({line:'31',departure:'2026-11-25T13:59:00+01:00',
   fromPoint:{lat:45.364034,lon:5.594959},toPoint:{lat:45.38283,lon:5.57852}});
  assert.ok(source?.networkUrls[0].endsWith('mreso-voironnais.zip'));
  const rows=await hub.dayScheduleForLeg(source);
  assert.ok(rows.length>1);
  assert.ok(rows.some(row=>hub.hmFromSeconds(row.departureSeconds)==='13:59'));
 }finally{
  [globalThis.fetch,globalThis.CPGTFSLoader,globalThis.CPSibraPlanner]=previous;
 }
});

test('Grenoble : deux réseaux M Réso qui se chevauchent (Grenoble/Grésivaudan) ne font plus abandonner la grille',async()=>{
 // 21/12/2026 (Laurent : « Tous les horaires » indisponible sur le Tram A alors que mreso-grenoble est bien
 // chargé) : ces deux points réels (Échirolles, Les Granges → Grenoble, Gares, cf. data/gtfs/mreso-grenoble.zip
 // stops.txt) tombent dans les bounds de mreso_grenoble ET mreso_gresivaudan (LOCAL_GTFS_NETWORKS), et le nom
 // d'agence réel du GTFS/OTP2 (« M Réso - Métropole grenobloise ») ne matche aucun des deux alias courts à
 // cause du mot « Métropole » intercalé — l'ancien code abandonnait (file=null) au lieu d'essayer les deux.
 const grenobleBytes=fs.readFileSync(path.join(__dirname,'..','data','gtfs','mreso-grenoble.zip'));
 const gresivaudanBytes=fs.readFileSync(path.join(__dirname,'..','data','gtfs','mreso-gresivaudan.zip'));
 const previous=[globalThis.fetch,globalThis.CPGTFSLoader,globalThis.CPSibraPlanner];
 try{
  globalThis.CPGTFSLoader=require('../transport-gtfs-loader.js');
  globalThis.CPSibraPlanner=require('../sibra-planner.js');
  const hub=require('../transport-mission-hub.js');
  const leg={line:'A',mode:'Tram',provider:'M Réso - Métropole grenobloise',departure:'2026-12-21T13:18:00+01:00',
   from:'Échirolles, Les Granges',to:'Grenoble, Gares',
   fromPoint:{lat:45.15719,lon:5.72799},toPoint:{lat:45.19021,lon:5.71517}};
  // D'autres réseaux (régionaux/nationaux) partagent aussi des bounds qui couvrent ce point ; seuls les deux
  // réseaux M Réso nous intéressent ici (le tri par bounds les plus petites les place tous les deux en tête).
  const candidates=hub.scheduleSourceCandidatesForLeg(leg,false);
  assert.ok(candidates.length>2);
  assert.ok(candidates.some(c=>c.networkUrls.some(u=>u.endsWith('mreso-grenoble.zip'))));
  assert.ok(candidates.some(c=>c.networkUrls.some(u=>u.endsWith('mreso-gresivaudan.zip'))));
  // Délibérément inversé entre les deux seuls réseaux pertinents, et en échec pour tous les autres
  // candidats (réseaux régionaux/nationaux sans rapport) : prouve que c'est bien la boucle d'essais — pas
  // un simple hasard d'ordre ou de contenu — qui retrouve la bonne grille.
  globalThis.fetch=async url=>{
   if(url.endsWith('mreso-grenoble.zip'))return new Response(gresivaudanBytes);
   if(url.endsWith('mreso-gresivaudan.zip'))return new Response(grenobleBytes);
   throw new Error('réseau hors test');
  };
  let rows=[];
  for(const candidate of candidates){
   const found=await hub.dayScheduleForLeg(candidate);
   if(found.length){rows=found;break;}
  }
  assert.ok(rows.length>1);
  assert.ok(rows.some(row=>hub.hmFromSeconds(row.departureSeconds)==='13:18'));
 }finally{
  [globalThis.fetch,globalThis.CPGTFSLoader,globalThis.CPSibraPlanner]=previous;
  delete require.cache[require.resolve('../transport-mission-hub.js')];
 }
});

test('Sibra : la fiche sans identifiants GTFS retrouve les 20 horaires entre Mairie Épagny et Hôpital',async()=>{
 const bytes=fs.readFileSync(path.join(__dirname,'..','data','gtfs','sibra-annecy.zip'));
 const previous=[globalThis.fetch,globalThis.CPGTFSLoader,globalThis.CPSibraPlanner];
 try{
  let downloads=0,scans=0;
  globalThis.fetch=async url=>{
   downloads++;
   assert.ok(url.endsWith('/sibra-annecy.zip'));
   return new Response(bytes);
  };
  globalThis.CPGTFSLoader=require('../transport-gtfs-loader.js');
  const planner=require('../sibra-planner.js');
  globalThis.CPSibraPlanner={...planner,datedInterurbanRides(...args){
   scans++;
   return planner.datedInterurbanRides(...args);
  }};
  const hub=require('../transport-mission-hub.js');
  const source=hub.scheduleSourceForLeg({provider:'SIBRA',line:'25',from:'Mairie Épagny',to:'Hôpital',
   // 22/12/2026 (Laurent, « 18 echec ») : sibra-annecy.zip est reconstruit par une tâche planifiée ; sa fenêtre de
   // calendrier (désormais 04/12/2026-07/02/2027) avance donc avec le temps et ne couvre plus 27/11/2026 (avant la
   // fenêtre actuelle). Date avancée à une journée bien à l'intérieur de la fenêtre ; horaires réels vérifiés
   // identiques (même ligne/arrêts, même motif hebdomadaire), aucune valeur inventée.
   departure:'2027-02-03T05:56:00+01:00'});
  const [rows,duplicate]=await Promise.all([hub.dayScheduleForLeg(source),hub.dayScheduleForLeg(source)]);
  assert.deepEqual(duplicate,rows);
  assert.equal(downloads,1);
  assert.ok(scans>0);
  const initialScans=scans;
  assert.deepEqual(await hub.dayScheduleForLeg(source),rows);
  assert.equal(scans,initialScans);
  const now=Date.now;
  try{
   const expired=now()+12*3600*1000;
   Date.now=()=>expired;
   assert.deepEqual(await hub.dayScheduleForLeg(source),rows);
   assert.equal(downloads,2);
   assert.equal(scans,2*initialScans);
  }finally{
   Date.now=now;
  }
  const clocks=rows.map(row=>[hub.hmFromSeconds(row.departureSeconds),hub.hmFromSeconds(row.arrivalSeconds)]);
  assert.equal(clocks.length,20);
  assert.deepEqual(clocks[0],['05:56','06:07']);
  assert.deepEqual(clocks.at(-1),['19:53','20:03']);
 }finally{
  [globalThis.fetch,globalThis.CPGTFSLoader,globalThis.CPSibraPlanner]=previous;
 }
});

test('le rendu rouvre les grilles par identité d’étape et non par position dans la carte',()=>{
 assert.match(hubSrc,/data-ride-key',signature\(\{legs:\[l\]\}\)/);
 assert.match(hubSrc,/\.cp-hub-dayline\[aria-expanded="true"\]/);
 assert.match(hubSrc,/expandedSchedules\.has\(button\.getAttribute\('data-ride-key'\)\)\)button\.click\(\)/);
});

const starZip=path.join(__dirname,'..','data','gtfs','start-thonon.zip');
test('réel : le bus C de la fiche Thonon affiche tous ses départs et leur terminus',
 {skip:!fs.existsSync(starZip)&&'archive Star’t absente'},async t=>{
  const previous={fetch:globalThis.fetch,caches:globalThis.caches,
   CPGTFSIndex:globalThis.CPGTFSIndex,CPGTFSLoader:globalThis.CPGTFSLoader};
  t.after(()=>Object.assign(globalThis,previous));
  globalThis.CPGTFSIndex=require('../transport-gtfs-index.js');
  globalThis.CPGTFSLoader=require('../transport-gtfs-loader.js');
  globalThis.caches=undefined;
  globalThis.fetch=async url=>{
   assert.match(String(url),/start-thonon\.zip$/);
   return new Response(fs.readFileSync(starZip),{headers:{'content-type':'application/zip'}});
  };
  const hub=require('../transport-mission-hub.js');
  const raw=hub.scheduleSourceForLeg({mode:'Bus',line:'B C (But)',provider:'tpg',
   from:'Thonon-les-Bains, Les Arts',to:'Thonon-les-Bains, Serres Mun.',
   departure:'2026-11-23T08:40:00+01:00'});
  assert.equal(raw.routeId,'C');
  assert.match(raw.sourceUrl,/www\.star-t\.fr/);
  const rows=await hub.dayScheduleForLeg(raw);
  assert.equal(rows.length,21);
  assert.equal(hub.hmFromSeconds(rows[0].departureSeconds),'06:10');
  assert.equal(hub.hmFromSeconds(rows.at(-1).departureSeconds),'19:26');
  const ride=rows.find(row=>hub.hmFromSeconds(row.departureSeconds)==='08:40');
  assert.equal(hub.hmFromSeconds(ride.arrivalSeconds),'08:57');
  assert.match(ride.terminus,/^Saint Disdille campings$/i);
 });

test('réel : la ligne C de Star’t Thonon est reconnue sur un autre couple d’arrêts que celui déjà câblé, et son terminus renseigné',
 {skip:!fs.existsSync(starZip)&&'archive Star’t absente'},async t=>{
  // 29/11/2026 (retour utilisateur, capture d'écran) : seul le couple Les Arts/Serres Mun. était reconnu
  // jusqu'ici (stop_id câblés en dur) ; un trajet réel Pinsons → Les Arts (16h52 → 17h05) tombait sur
  // "Grille complète indisponible" malgré un GTFS local complet, et le fallback de lien affichait "tpg" au
  // lieu de Star't (provider "But" capté à tort par ^but$ dans TICKET_LINKS). Les deux sont corrigés :
  // normalizeThononBus reconnaît désormais n'importe quel couple d'arrêts de la ligne C dans la zone Star't
  // Thonon (plus seulement le couple exact déjà câblé), et matchingStops accepte le nom d'arrêt sans le
  // préfixe ville ("Thonon-les-Bains, Pinsons" -> "Pinsons").
  const previous={fetch:globalThis.fetch,caches:globalThis.caches,
   CPGTFSIndex:globalThis.CPGTFSIndex,CPGTFSLoader:globalThis.CPGTFSLoader,CPSibraPlanner:globalThis.CPSibraPlanner};
  t.after(()=>Object.assign(globalThis,previous));
  globalThis.CPGTFSIndex=require('../transport-gtfs-index.js');
  globalThis.CPGTFSLoader=require('../transport-gtfs-loader.js');
  // Ce trajet n'a pas de stop_id exacts (pas de routeId/from/to) : dayScheduleForLeg passe par le repli
  // "tables" générique (dayScheduleFromTables), qui a besoin de sibra-planner.js (contrairement au test
  // ci-dessus, qui emprunte le chemin indexé via routeId/from/to et n'en a pas besoin).
  globalThis.CPSibraPlanner=require('../sibra-planner.js');
  globalThis.caches=undefined;
  globalThis.fetch=async url=>{
   assert.match(String(url),/start-thonon\.zip$/);
   return new Response(fs.readFileSync(starZip),{headers:{'content-type':'application/zip'}});
  };
  const hub=require('../transport-mission-hub.js');
  const leg={mode:'Bus',line:'B C (But)',provider:'But',
   from:'Thonon-les-Bains, Pinsons',to:'Thonon-les-Bains, Les Arts',
   fromPoint:{lat:46.361271,lon:6.449962},toPoint:{lat:46.370025,lon:6.480892},
   departure:'2026-11-23T16:52:00+01:00'};
  assert.equal(hub.ticketLink(leg.provider).label,'Oùra','"But" seul ne doit plus être pris pour tpg');
  const raw=hub.scheduleSourceForLeg(leg);
  assert.ok(raw,'un réseau GTFS local doit être résolu malgré le provider "But" et l’absence de stop_id exacts');
  assert.match(raw.networkUrls[0],/start-thonon\.zip$/);
  const rows=await hub.dayScheduleForLeg(raw);
  assert.equal(rows.length,21);
  const ride=rows.find(row=>hub.hmFromSeconds(row.departureSeconds)==='16:52');
  assert.ok(ride,'le départ réel de 16h52 doit être retrouvé');
  assert.equal(hub.hmFromSeconds(ride.arrivalSeconds),'17:05');
  assert.match(ride.terminus,/^Saint Disdille campings$/i);
 });

test('BlaBlaCar Bus regroupe tous les départs du segment même si les itinéraires complets diffèrent',async t=>{
 const previous={CPGTFSIndex:globalThis.CPGTFSIndex,CPGTFSLoader:globalThis.CPGTFSLoader};
 t.after(()=>Object.assign(globalThis,previous));
 const primary={agency_id:'0',route_short_name:'BlaBlaCar Bus',route_long_name:'Lyon > Aéroport > Grenoble'};
 const routeById=new Map([
  ['first',primary],['second',{...primary}],
  ['other-pattern',{...primary,route_long_name:'Lyon > Aéroport > Chambéry'}],
  ['other-agency',{...primary,agency_id:'1'}]
 ]);
 globalThis.CPGTFSLoader={loadResource:async()=>({files:{},index:{routeById}})};
 globalThis.CPGTFSIndex={directTrips:()=>[...routeById.keys()].map((routeId,i)=>({
  routeId,tripId:routeId,departure:(10+i)+':00:00',arrival:(10+i)+':30:00',
  terminus:'Grenoble'
 }))};
 const hub=require('../transport-mission-hub.js');
 const rows=await hub.dayScheduleForLeg({networkUrls:['https://local.test/coaches.zip'],
  routeId:'first',from:'XYL',to:'LYS',serviceDate:'2026-11-26'});
 assert.deepEqual(rows.map(row=>[hub.hmFromSeconds(row.departureSeconds),row.terminus]),
  [['10:00','Grenoble'],['11:00','Grenoble'],['12:00','Grenoble']]);
});
