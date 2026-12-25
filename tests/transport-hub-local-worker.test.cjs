// Le worker des réseaux locaux est branché (hors fil de l'écran) avec repli sur l'ancien calcul si le worker est indisponible.
const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('fs');
const hub=fs.readFileSync(__dirname+'/../transport-mission-hub.js','utf8'),w=fs.readFileSync(__dirname+'/../transport-hub-local-worker.js','utf8'),sw=fs.readFileSync(__dirname+'/../sw.js','utf8');
test('le hub calcule les réseaux locaux dans un Web Worker, avec repli',()=>{
 assert.match(hub,/new r\.Worker\('transport-hub-local-worker\.js(\?v=[^']+)?'\)/);
 assert.match(hub,/if\(rows===null\)\{/);
 assert.match(hub,/__cpHubWorkerOff/);
});
test('le worker charge les mêmes bibliothèques et est mis en cache hors ligne',()=>{
 // 21/11/2026 : le worker calcule aussi les correspondances (nearbyTransferTrips + crossNetworkTrips)
 // et la recherche nationale (SNCF/FlixBus/BlaBlaCar Bus), il lui faut donc transport-gtfs-time.js,
 // transport-gtfs-federation.js et transport-national-gtfs-journeys.js en plus des trajets directs.
 assert.match(w,/importScripts\('transport-catalogue\.js','transport-gtfs-index\.js(?:\?v=[^']+)?','transport-gtfs-time\.js','transport-gtfs-federation\.js(?:\?v=[^']+)?','transport-gtfs-loader\.js','transport-gtfs-fares\.js','transport-national-gtfs-journeys\.js(?:\?v=[^']+)?','transport-gtfs-flex-courses\.js(?:\?v=[^']+)?'\)/);
 assert.match(w,/nearbyDirectTrips/);
 assert.match(w,/nearbyTransferTrips/);
 assert.match(w,/CPGTFSFederation\.crossNetworkTrips/);
 assert.match(w,/CPNationalGTFSJourneys\.search\(/);
 assert.match(sw,/'transport-hub-local-worker\.js(\?v=[^']+)?'/);
 assert.ok(sw.includes('transport-gtfs-time.js'));
 assert.ok(sw.includes('transport-gtfs-federation.js'));
 const nationalScript=w.match(/'(transport-national-gtfs-journeys\.js(?:\?v=[^']+)?)'/)?.[1];
 assert.ok(nationalScript&&sw.includes("'"+nationalScript+"'"));
});
test('local_correspondances calcule aussi hors du fil de l’écran, avec repli',()=>{
 assert.match(hub,/workerCorrespondances/);
 assert.match(hub,/op:'correspondances'/);
});
test('la recherche nationale (SNCF/FlixBus/BlaBlaCar Bus) calcule aussi hors du fil de l’écran, avec repli',()=>{
 assert.match(hub,/workerNationalSearch/);
 assert.match(hub,/op:'national'/);
});
test('runCorrespondances rend la main entre deux paires de réseaux (23/11/2026 : « worker en échec » répété — un calcul de correspondances long bloquait le worker mono-thread et faisait expirer à 90 s toutes les autres demandes en attente, SNCF/FlixBus/BlaBlaCar Bus et trajets locaux compris)',()=>{
 assert.match(w,/yieldToOtherPendingRequests\s*=\s*\(\)\s*=>\s*new Promise\(resolve=>setTimeout\(resolve,0\)\)/);
 const body=w.slice(w.indexOf('const computeCorrespondances'),w.indexOf('const runNational'));
 const yields=(body.match(/await yieldToOtherPendingRequests\(\)/g)||[]).length;
 assert.ok(yields>=2,'au moins une cession après le traitement même-réseau et une après chaque paire inter-réseaux');
});
test('les URL versionnées du worker et de la fédération sont strictement alignées avec le cache service worker',()=>{
 const hubWorker=hub.split("new r.Worker('")[1]?.split("')")[0];
 const cachedWorker='transport-hub-local-worker.js?v='+(sw.split("'transport-hub-local-worker.js?v=")[1]||'').split("'")[0];
 assert.ok(hubWorker&&cachedWorker);assert.equal(hubWorker,cachedWorker);
 const workerFederation='transport-gtfs-federation.js?v='+(w.split("'transport-gtfs-federation.js?v=")[1]||'').split("'")[0];
 const cachedFederation='transport-gtfs-federation.js?v='+(sw.split("'transport-gtfs-federation.js?v=")[1]||'').split("'")[0];
 assert.ok(workerFederation&&cachedFederation);assert.equal(workerFederation,cachedFederation);
});
test('les paires de réseaux non adjacentes sont filtrées avant crossNetworkTrips, worker et repli sur le fil principal (23/11/2026 : « toutes les recherches sont trop longues »)',()=>{
 // bbox transmise au worker, pour que bboxesNear puisse filtrer les paires non pertinentes là-bas.
 assert.match(hub,/nets:nets\.map\(n=>\(\{id:n\[0\],name:n\[1\],urls:urlsFor\(n\[2\]\),bbox:n\[3\]\}\)\)/);
 // Filtre appliqué aussi dans le repli sur le fil principal, avant l'appel coûteux.
 assert.match(hub,/if\(!r\.CPGTFSFederation\.bboxesNear\(loaded\[i\]\.bbox,loaded\[j\]\.bbox\)\)continue;/);
 // Filtre appliqué dans le worker, avant crossNetworkTrips, avec repli sûr (true) si bbox absente.
 assert.match(w,/if\(!CPGTFSFederation\.bboxesNear\(loaded\[i\]\.__bbox,loaded\[j\]\.__bbox\)\)/);
});

test('les recherches nationales simultanées puis répétées réutilisent le même index pour une date',async()=>{
 const vm=require('node:vm');
 const messages=[];
 const index={counts:{}};
 let loads=0;
 const self={
  postMessage:message=>messages.push(message),
  CPNationalGTFSJourneys:{search:options=>{
   assert.equal(options.index,index);
   return [options.radiusMeters];
  }}
 };
 vm.runInNewContext(w,{self,importScripts(){},CPGTFSLoader:{loadResource:async()=>{
  loads++;
  return {source:{},files:{},index};
 }}});
 const query=(id,date,radiusMeters)=>self.onmessage({data:{id,op:'national',operator:'sncf',
  resource:{url:'https://example.test/sncf.zip'},searchOptions:{date,radiusMeters}}});
 await Promise.all([query(1,'2026-11-25',3000),query(2,'2026-11-25',5000)]);
 await query(3,'2026-11-25',5000);
 assert.equal(loads,1);
 assert.deepEqual(messages.map(message=>message.result.journeys[0]),[3000,5000,5000]);
 await query(4,'2026-11-26',3000);
 assert.equal(loads,2);
});

test('local GTFS loader receives the worker budget rather than a fixed 30 seconds',async()=>{
 const vm=require('node:vm');const budgets=[];
 const context={self:{},importScripts(){},CPGTFSLoader:{loadResource:async(resource,options)=>{budgets.push(options.timeoutMs);return {files:{},index:{}};}}};
 vm.runInNewContext(w+"\nself.testFeed=feedFor;",context);
 await context.self.testFeed(['https://example.test/sibra.zip'],'2026-12-16',85000);
 assert.deepEqual(budgets,[85000]);
 assert.match(hub,/loadTimeoutMs:payload.loadTimeoutMs\?\?Math.max\(1000,timeoutMs-5000\)/);
});

test('connection fallback forwards the remaining shared load budget',async()=>{
 const vm=require('node:vm');const budgets=[];
 const start=hub.indexOf('const feedFor=(id,name,file,date,timeoutMs)=>');
 assert.ok(start>=0);
 const source=hub.slice(start,hub.indexOf('const pickFeeds=',start));
 const context={cache:new Map(),urlsFor:()=>['https://example.test/sibra.zip'],fetcher:()=>{},r:{CPGTFSLoader:{loadResource:async(resource,options)=>{budgets.push(options.timeoutMs);return {};}}}};
 vm.runInNewContext(source+';this.testFeed=feedFor;',context);
 await context.testFeed('sibra','Sibra','sibra.zip','2026-12-16',85000);
 await context.testFeed('cars','Cars','cars.zip','2026-12-16',12000);
 assert.deepEqual(budgets,[85000,12000]);
 assert.match(hub,/const remaining=loadDeadline-Date.now\(\);if\(remaining<=0\)break;/);
 assert.match(hub,/feedFor\(n\[0\],n\[1\],n\[2\],date,remaining\)/);
});

test('connection worker shares a single loading deadline across batches',()=>{
 const body=w.slice(w.indexOf('const computeCorrespondances'),w.indexOf('const runNational'));
 // 14/12/2026 : loadDeadline est désormais ancré sur callStart (Date.now() pris au tout début de l'appel),
 // pas sur un Date.now() lu à cet endroit précis du code — voir le correctif du bug d'empilement de budgets
 // (searchDeadline/totalBudgetMs plus bas, même raison) dans ce fichier.
 assert.match(body,/const callStart=Date\.now\(\)/);
 assert.match(body,/const loadDeadline=callStart\+\(data.loadTimeoutMs\?\?30000\)/);
 assert.match(body,/const remaining=loadDeadline-Date.now\(\)/);
 assert.match(body,/if\(remaining<=0\)return null/);
 // 25/12/2026 : feedFor() a gagné un 4e paramètre (maxArchiveBytes, dérogation ciblée amp-referentiel/
 // palmbus-cannes) — l'invariant vérifié ici (même `remaining` partagé) tient toujours, seule la forme
 // littérale de l'appel a changé.
 assert.match(body,/feedFor\(n\.urls,date,remaining,LARGE_LOCAL_FEED_ARCHIVE_BYTES\[n\.id\]\)/);
});

test('14/12/2026 (Laurent : « trouve la solution obligatoirement » — Epagny Metz-Tessy → Ville-la-Grand, « Aucun trajet trouvé » après 234 s au lieu de 90 s malgré le correctif maxProviderMs du jour même) : searchDeadline (recherche inter-réseaux) est ancré sur le même callStart que loadDeadline, pas sur un Date.now() pris après la fin du chargement des flux — sinon le temps de chargement s\'additionne au budget de recherche au lieu de l\'amputer, et l\'appelant (qui abandonne lui à budgetMs depuis callStart) abandonne systématiquement avant que ce calcul n\'ait fini, même quand il respecte scrupuleusement son propre budget interne',()=>{
 const body=w.slice(w.indexOf('const computeCorrespondances'),w.indexOf('const runNational'));
 assert.match(body,/const searchDeadline=callStart\+totalBudgetMs/);
});

test('14/12/2026 (suite, comportement réel) : quand le chargement des flux a déjà, à lui seul, dépassé le budget total de recherche, le calcul renvoie quand même les correspondances same-network déjà trouvées (jamais perdues) et saute directement la recherche inter-réseaux (paires) sans la tenter — au lieu de la lancer avec un budget déjà négatif puis de ne jamais revenir à temps pour l\'appelant',async()=>{
 const vm=require('node:vm');
 let sameNetworkCalls=0,crossNetworkCalls=0;
 const slowLoad=async()=>{await new Promise(resolve=>setTimeout(resolve,1100));return {source:{},files:{},index:{}};};
 const nets=[
  {id:'sibra',name:'Sibra',urls:['https://example.test/sibra.zip'],bbox:[45.8,5.9,45.95,6.15]},
  {id:'cars',name:'Cars',urls:['https://example.test/cars.zip'],bbox:[45.8,5.9,45.95,6.15]}
 ];
 const context={self:{postMessage(){}},importScripts(){},setTimeout,clearTimeout,Date,crypto,Request,Response,TextEncoder,
  CPGTFSLoader:{loadResource:slowLoad},
  CPGTFSIndex:{nearbyTransferTrips:()=>{sameNetworkCalls++;return {journeys:[{__marker:'same-network'}]};}},
  CPGTFSTime:{serviceWindow:()=>({}),datedTransferTrips:(files,index,journeys)=>journeys.map(j=>({...j,legs:[]}))},
  // bboxesNear renvoie true (emprises volontairement identiques ci-dessus) : si la recherche de paires
  // était tentée malgré un budget déjà épuisé, crossNetworkTrips serait appelé — ce test vérifie qu'il ne
  // l'est jamais dans ce cas, pas seulement qu'aucun réseau proche n'a été trouvé.
  CPGTFSFederation:{bboxesNear:()=>true,crossNetworkTripsChained:undefined,
   crossNetworkTrips:()=>{crossNetworkCalls++;return {journeys:[]};},crossNetworkTripsWithLocalTransfer:undefined}
 };
 vm.runInNewContext(w+';this.testCompute=computeCorrespondances;',context);
 const rows=await context.testCompute({date:'2026-12-16',from:{lat:45.9,lon:6.0},to:{lat:45.85,lon:6.05},
  window:{earliestDeparture:'2026-12-16T09:30:00+01:00',latestArrival:'2026-12-16T15:00:00+01:00',marginMinutes:5},
  sameNetworkRadius:150,crossNetworkRadius:2000,maxWaitMinutes:120,walkMaxMeters:3000,
  budgetMs:1000,loadTimeoutMs:5000,nets});
 assert.equal(sameNetworkCalls,2,'les correspondances same-network sont calculées pour les 2 réseaux malgré le chargement lent');
 assert.ok(rows.length>=1,'les correspondances same-network déjà trouvées sont bien renvoyées, pas perdues');
 assert.equal(crossNetworkCalls,0,'la recherche de paires inter-réseaux est sautée (budget déjà dépassé par le chargement), jamais tentée en vain');
});

test('les 8 réseaux d\'une recherche de correspondances restent en cache après le calcul (11/12/2026 : « worker de calcul en échec » répété, confirmé par Laurent sur bonne connexion — readyFeedLimit=2 évinçait aussitôt la plupart des 8 flux chargés par une seule recherche de correspondances (pickFeeds en charge jusqu\'à 8), forçant un redécodage CPU complet à chaque recherche suivante)',async()=>{
 const vm=require('node:vm');
 let loads=0;
 const context={self:{},importScripts(){},CPGTFSLoader:{loadResource:async(resource)=>{loads++;return {source:{},files:{},index:{},__url:resource.url};}}};
 vm.runInNewContext(w+"\nself.testFeedFor=feedFor;",context);
 const urlsFor=i=>['https://example.test/net'+i+'.zip'];
 // Charge successivement 8 réseaux distincts pour une même date, comme runCorrespondances() le fait
 // (pickFeeds peut en sélectionner jusqu'à 8) : aucun des 8 ne doit être redécodé une fois tous chargés.
 for(let i=0;i<8;i++)await context.self.testFeedFor(urlsFor(i),'2026-12-16');
 assert.equal(loads,8,'premier chargement de chacun des 8 réseaux');
 for(let i=0;i<8;i++)await context.self.testFeedFor(urlsFor(i),'2026-12-16');
 assert.equal(loads,8,'les 8 réseaux déjà décodés sont réutilisés, aucun redécodage');
 // Un 9e réseau distinct doit tout de même finir par évincer le moins récemment utilisé (plafond respecté).
 await context.self.testFeedFor(urlsFor(8),'2026-12-16');
 assert.equal(loads,9);
 await context.self.testFeedFor(urlsFor(0),'2026-12-16');
 assert.equal(loads,10,'le réseau 0 (le moins récemment utilisé) a bien été évincé par le 9e');
});

test('le mode mémoire réduite garde quand même 3 flux en cache (au lieu de 1) pour un gain partiel',async()=>{
 const vm=require('node:vm');
 let loads=0;
 const context={self:{postMessage(){}},importScripts(){},CPGTFSLoader:{loadResource:async(resource)=>{loads++;return {source:{},files:{},index:{}};}}};
 vm.runInNewContext(w+"\nself.testFeedFor=feedFor;",context);
 const urlsFor=i=>['https://example.test/net'+i+'.zip'];
 await context.self.onmessage({data:{id:0,lowMemory:true,op:'national',operator:'x',resource:{url:'https://example.test/noop.zip'},searchOptions:{date:'2026-12-16'}}});
 for(let i=0;i<3;i++)await context.self.testFeedFor(urlsFor(i),'2026-12-16');
 assert.equal(loads,4,'1 flux pour activer lowMemory + 3 flux distincts');
 for(let i=0;i<3;i++)await context.self.testFeedFor(urlsFor(i),'2026-12-16');
 assert.equal(loads,4,'les 3 flux restent en cache en mode mémoire réduite');
});

test('14/12/2026 (Laurent : Epagny Metz-Tessy → Valloire, toujours bloqué « 1 moteur répondu · 14 en attente » des dizaines de minutes malgré le correctif readyFeedLimit du jour même) : readyFeedLimit ne redescend plus jamais une fois élargi, même quand un message ultérieur (trajet direct, un seul réseau, voire aucun champ nets) n\'en a besoin que de 3 — sinon chaque message direct intercalé avec une recherche de correspondances évince les gros flux à peine chargés par celle-ci, qui doit alors les redécoder depuis zéro en boucle tant que des messages directs continuent d\'arriver',async()=>{
 const vm=require('node:vm');
 let loads=0;
 const context={self:{postMessage(){}},importScripts(){},
  CPGTFSLoader:{loadResource:async(resource)=>{loads++;return {source:{},files:{},index:{},__url:resource.url};}}};
 vm.runInNewContext(w+"\nself.testFeedFor=feedFor;",context);
 const urlsFor=i=>['https://example.test/net'+i+'.zip'];
 // Une recherche de correspondances élargit la limite à 8 (comme pickFeeds peut en sélectionner jusqu'à 8).
 for(let i=0;i<8;i++)await context.self.testFeedFor(urlsFor(i),'2026-12-16');
 assert.equal(loads,8,'premier chargement des 8 réseaux');
 // Un message « trajet direct » typique (lowMemory, mais sans champ nets — un seul réseau visé via `urls`)
 // ne doit plus faire redescendre la limite à 3 ni évincer les flux déjà chargés.
 await context.self.onmessage({data:{id:1,lowMemory:true,urls:urlsFor(0),date:'2026-12-16',from:{lat:45.9,lon:6.1},to:{lat:45.9,lon:6.1},radius:3000,clock:'10:00:00'}}).catch(()=>{});
 for(let i=0;i<8;i++)await context.self.testFeedFor(urlsFor(i),'2026-12-16');
 assert.equal(loads,8,'les 8 réseaux restent tous en cache malgré le message direct intercalé — aucun redécodage');
});

test('14/12/2026 (Laurent, suite — Epagny Metz-Tessy → Valloire, « 1 moteur répondu · 14 en attente » inchangé malgré les deux correctifs précédents du jour même) : le chaînage à 3 réseaux n\'essaie le rayon de correspondance large que si le rayon étroit (1000 m) n\'a rien trouvé, et transmet toujours un budget de temps explicite — reproduit en local avec les vrais flux GTFS (sibra-annecy + SNCF AURA + savoie_s40), un seul appel à transferRadiusMeters=5000 sans budget explicite prenait plus de 10 s pour seulement 47% de trajets en plus par rapport au rayon de 1000 m (1,2 s) ; avec plusieurs paires de réseaux essayant systématiquement les deux rayons, ce coût gelait le worker plusieurs minutes',()=>{
 for(const body of [
  w.slice(w.indexOf('chained: for(const sncfLoaded'),w.indexOf('// Identical vehicle/stop/time chains')),
  hub.slice(hub.indexOf("if(r.CPGTFSFederation.crossNetworkTripsChained){\n        for(const sncfLoaded"),hub.indexOf("if(r.CPGTFSFederation.crossNetworkTripsChained){\n        for(const sncfLoaded")+2500)
 ]){
  assert.match(body,/let foundAtNarrowRadius=false;/);
  assert.match(body,/if\(radius!==1000&&foundAtNarrowRadius\)break;/);
  // 14/12/2026 (ter) : le worker borne désormais chaque appel au temps réellement restant avant
  // searchDeadline (jamais plus que le plafond ci-dessous, moins si le budget touche à sa fin) plutôt
  // qu'un plafond fixe — le secours sans worker, qui n'a pas de searchDeadline équivalent, garde lui le
  // plafond fixe.
  // 20/12/2026 (Laurent : Epagny Metz-Tessy → Saint-Baldoph, « Aucun trajet trouvé » malgré un arrêt
  // Synchro réel à 409 m de la gare de Chambéry, reproduit deux fois de suite hors connexion lente) :
  // 8000 ms était calibré sur de petits réseaux locaux (Voironnais, Valloire) et insuffisant pour un
  // grand réseau urbain dense (Synchro Chambéry, 1257 arrêts) ; plafond porté à 20000 ms.
  assert.match(body,/timeBudgetMs:(20000|Math\.max\(300,Math\.min\(20000,searchDeadline-Date\.now\(\)\)\))/);
  assert.match(body,/if\(radius===1000&&c3\.journeys\.length\)foundAtNarrowRadius=true;/);
 }
});
test('14/12/2026 (Laurent : Epagny Metz-Tessy → Voiron, « Aucun trajet trouvé » alors qu\'une correspondance réelle Sibra → SNCF → M Réso Pays Voironnais existe, arrêt à 182 m à pied de l\'adresse — reproduit en local avec les vrais flux : crossNetworkTripsChained() LA TROUVE dès le rayon de 1000 m) : nearFrom/nearTo gardaient l\'ordre d\'arrivée des flux déjà chargés, sans rapport avec la pertinence — un réseau local réellement collé à la destination pouvait donc être essayé en dernier et ne jamais l\'être avant searchDeadline (budget déjà sous tension). On trie désormais chaque liste par distance réelle au point recherché (le plus proche d\'abord)',async()=>{
 const vm=require('node:vm');
 const calls=[];
 const to={lat:45.381682,lon:5.579257}, from={lat:45.935613,lon:6.092688}; // coordonnées réelles Epagny/Voiron
 const nets=[
  {id:'sncf_ter',name:'SNCF',urls:['https://example.test/sncf.zip'],bbox:[44.0,3.6,46.7,7.4]},
  {id:'local_depart',name:'Depart',urls:['https://example.test/depart.zip'],bbox:[45.7,5.9,46.1,6.5]}, // englobe « from »
  // Ordre volontairement « arbitraire » : le réseau qui englobe vraiment la destination (local_pres) est
  // chargé EN DERNIER — exactement le cas qui faisait échouer Voiron si le budget venait à manquer avant.
  {id:'local_loin',name:'Loin',urls:['https://example.test/loin.zip'],bbox:[45.30,5.50,45.37,5.65]}, // proche de « to » mais ne l'englobe pas (~1,3 km)
  {id:'local_pres',name:'Pres',urls:['https://example.test/pres.zip'],bbox:[45.30,5.50,45.45,5.65]} // englobe « to », comme le Voironnais réel
 ];
 const byUrl=new Map(nets.map(n=>[n.urls[0],n]));
 const context={self:{postMessage(){}},importScripts(){},setTimeout,clearTimeout,Date,
  CPGTFSLoader:{loadResource:async(resource)=>({source:{datasetId:byUrl.get(resource.url).id},files:{},index:{}})},
  CPGTFSFederation:{
   bboxesNear:()=>false, // neutralise la boucle à 2 réseaux, non concernée par ce correctif
   crossNetworkTripsChained:(feeds)=>{calls.push(feeds[2].source.datasetId);return {journeys:[]};} // feeds=[lo,sncfLoaded,ld]
  }
 };
 vm.runInNewContext(w,context);
 await context.self.onmessage({data:{id:1,op:'correspondances',date:'2026-12-16',from,to,
  window:{earliestDeparture:'2026-12-16T09:30:00+01:00',latestArrival:'2026-12-16T15:00:00+01:00',marginMinutes:5},
  sameNetworkRadius:150,crossNetworkRadius:2000,maxWaitMinutes:120,walkMaxMeters:3000,budgetMs:90000,nets}});
 assert.deepEqual([...new Set(calls)],['local_pres','local_loin'],'le réseau qui englobe vraiment la destination doit être essayé EN PREMIER, quel que soit son ordre de chargement');
});
test('14/12/2026 (Laurent : « il faut trouver la solution fiable », plusieurs semaines de recherches qui traînent) : runCorrespondances met en cache (Cache Storage) le résultat complet d\'une recherche, par empreinte exacte de ses paramètres — une « Actualiser » répétée sur la même mission dans les 3 heures ne relance plus le calcul (le plus lourd de toute la recherche transport), mais une mission différente (destination différente) recalcule normalement',async()=>{
 const vm=require('node:vm');
 let computeCalls=0;
 const store=new Map();
 const caches={
  open:async()=>({
   match:async request=>store.get(request.url),
   put:async(request,response)=>{store.set(request.url,response);}
  })
 };
 const to={lat:45.381682,lon:5.579257}, from={lat:45.935613,lon:6.092688};
 const nets=[{id:'sncf_ter',name:'SNCF',urls:['https://example.test/sncf.zip'],bbox:[44.0,3.6,46.7,7.4]}];
 const context={self:{postMessage(){},caches},importScripts(){},setTimeout,clearTimeout,Date,crypto,Request,Response,TextEncoder,caches,
  CPGTFSLoader:{loadResource:async()=>({source:{datasetId:'sncf_ter'},files:{},index:{}})},
  // crossNetworkTripsChained absent ici (un seul réseau chargé, hors de propos pour ce test) : c'est
  // CPGTFSIndex.nearbyTransferTrips (calcul même-réseau, toujours exécuté) qui sert de marqueur du calcul
  // réel — jamais ré-exécuté quand le résultat complet est servi depuis le cache.
  CPGTFSIndex:{nearbyTransferTrips:()=>{computeCalls++;return {journeys:[]};}},
  CPGTFSTime:{serviceWindow:()=>({}),datedTransferTrips:()=>[]},
  CPGTFSFederation:{bboxesNear:()=>false,crossNetworkTripsChained:undefined,
   crossNetworkTrips:()=>({journeys:[]}),crossNetworkTripsWithLocalTransfer:undefined}
 };
 vm.runInNewContext(w+';this.testRunCorrespondances=runCorrespondances;',context);
 const baseMsg={date:'2026-12-16',window:{earliestDeparture:'2026-12-16T09:30:00+01:00',latestArrival:'2026-12-16T15:00:00+01:00',marginMinutes:5},
  sameNetworkRadius:150,crossNetworkRadius:2000,maxWaitMinutes:120,walkMaxMeters:3000,budgetMs:5000,nets};
 await context.testRunCorrespondances({id:1,op:'correspondances',from,to,...baseMsg});
 assert.equal(computeCalls,1,'premier appel : calcul réel');
 await context.testRunCorrespondances({id:2,op:'correspondances',from,to,...baseMsg});
 assert.equal(computeCalls,1,'second appel, mêmes paramètres exacts : servi depuis le cache, aucun recalcul');
 const to2={lat:45.5,lon:5.9};
 await context.testRunCorrespondances({id:3,op:'correspondances',from,to:to2,...baseMsg});
 assert.equal(computeCalls,2,'destination différente : empreinte différente, calcul réel relancé');
});
