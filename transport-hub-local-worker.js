/* Réseaux locaux des fiches mission : téléchargement, lecture du ZIP, indexation et recherche des trajets directs
   se font ICI, hors du fil de l'écran (l'application ne se fige plus pendant le calcul). Résultat identique au calcul
   sur le fil principal : mêmes fonctions (transport-gtfs-loader / -index / -fares). */
'use strict';
importScripts('transport-catalogue.js','transport-gtfs-index.js?v=tad-20261227','transport-gtfs-time.js','transport-gtfs-federation.js?v=savoie-relais-20261213','transport-gtfs-loader.js','transport-gtfs-fares.js','transport-national-gtfs-journeys.js?v=low-memory-20261204','transport-gtfs-flex-courses.js?v=zones-20261213');
importScripts('transport-moteur.js?v=marche-20261229');
const feeds=new Map();
// 11/12/2026 (Laurent : « worker de calcul en échec » répété, confirmé sur bonne connexion — donc pas un
// problème réseau comme supposé jusqu'ici, mais le décodage CPU d'un flux GTFS qui recommence à chaque
// recherche) : runCorrespondances() charge jusqu'à 8 réseaux pour une seule paire origine/destination
// (pickFeeds, transport-mission-hub.js), mais cette limite ne gardait que les 2 derniers flux DÉCODÉS en
// mémoire — les autres étaient aussitôt évincés, même si cette même recherche (ou un simple « Actualiser »
// juste après) en avait justement besoin de 8. Chaque recherche suivante devait donc redécoder depuis zéro
// (dézip + lecture CSV, coûteux en CPU) jusqu'à 6 des 8 flux, au lieu de les réutiliser — ce qui explique
// des échecs systématiques (délai dépassé) même sans aucun souci réseau. Le pic mémoire réel (jusqu'à 8
// flux chargés simultanément pendant le calcul) n'augmente pas : on ne fait que les garder un peu plus
// longtemps en cache au lieu de les jeter aussitôt après. Mode mémoire réduite : 3 au lieu de 1, pour un
// gain partiel sans revenir au pic de 8.
// 14/12/2026 (Laurent : Epagny Metz-Tessy → Valloire, recherche identique à chaque rafraîchissement — y
// compris après fermeture complète de l'appli — malgré un vrai trajet existant (car S40 à 10h15)) : la
// limite fixe de 3 ci-dessus restait bien plus basse que les 8 flux que pickFeeds() peut réellement
// charger pour UNE recherche longue distance multi-réseaux (ex. bus local Annecy + SNCF + bus local
// Maurienne). Sur un appareil en mode mémoire réduite, chaque recherche de ce type évinçait donc encore
// jusqu'à 5 flux fraîchement décodés avant même la fin de son propre calcul, forçant un redécodage complet
// dès le rafraîchissement suivant (ou même dans la même recherche, si une paire ultérieure redemandait un
// flux déjà évincé) — un cycle qui ne se termine jamais dans le budget imparti. La limite suit désormais le
// nombre de flux réellement demandés par la recherche en cours (plafond 8, identique au pic déjà atteint
// pendant le calcul : aucune hausse de la mémoire de pointe), avec un plancher de 3 conservé pour les
// recherches courtes/locales classiques.
let readyFeedLimit=8;
const downloads=new Map();
const cacheFetch=async(url,init)=>{
 if(!self.caches||!/\/data\/gtfs\/[^/?]+\.zip(\?|$)/.test(String(url)))return fetch(url,init);
 let cache;
 try{cache=await caches.open('cp-gtfs-zips');}catch(_){return fetch(url,init);}
 const key=String(url);
 let pending=downloads.get(key);
 if(!pending){
  pending=(async()=>{
   const hit=await cache.match(url).catch(()=>null);
   if(hit){
    const at=Number(hit.headers.get('x-cp-saved'));
    if(Number.isFinite(at)&&Date.now()-at<12*3600*1000)return hit;
   }
   const response=await fetch(url,init);
   if(response.ok){
    const copy=response.clone();
    const headers=new Headers(copy.headers);
    headers.set('x-cp-saved',String(Date.now()));
    await cache.put(url,new Response(copy.body,{status:copy.status,headers})).catch(()=>{});
   }
   return response;
  })();
  downloads.set(key,pending);
 }
 try{return (await pending).clone();}
 finally{if(downloads.get(key)===pending)downloads.delete(key);}
};
function attachFares(feed,rows){
 const F=self.CPGTFSFares;
 if(!Array.isArray(rows)||!F||typeof F.prepare!=='function'||typeof F.legFare!=='function')return rows;
 if(feed.preparedFares===undefined){try{feed.preparedFares=F.prepare(feed.files);}catch(_){feed.preparedFares=null;}}
 if(!feed.preparedFares)return rows;
 const one=l=>{try{return F.legFare(feed.preparedFares,feed.index,l);}catch(_){return null;}};
 return rows.map(row=>!row?row:Array.isArray(row.legs)&&row.legs.length?{...row,legs:row.legs.map(l=>({...l,gtfsFare:l.gtfsFare||one(l)}))}:{...row,gtfsFare:row.gtfsFare||one(row)});
}
const feedFor=async(urls,date,timeoutMs=30000)=>{
 const key=urls[0]+'|'+date;
 let entry=feeds.get(key);
 if(entry){
  feeds.delete(key);feeds.set(key,entry);
 }else{
  entry={done:false};
  entry.promise=CPGTFSLoader.loadResource({format:'GTFS',url:urls[0],fallbackUrls:urls.slice(1)},
   {fetcher:cacheFetch,indexServiceDates:[date],retainSourceTables:false,timeoutMs}).then(feed=>{
    entry.done=true;
    const ready=[...feeds].filter(([,value])=>value.done);
    while(ready.length>readyFeedLimit)feeds.delete(ready.shift()[0]);
    return feed;
   }).catch(error=>{feeds.delete(key);throw error;});
  feeds.set(key,entry);
 }
 return entry.promise;
};

// 21/11/2026 (Laurent : « l'écran se fige pendant la recherche ») : la recherche de correspondances (même
// réseau via nearbyTransferTrips, et entre réseaux via CPGTFSFederation.crossNetworkTrips) tournait sur le
// fil principal, dans local_correspondances (transport-mission-hub.js) — potentiellement jusqu'à 28 paires
// de réseaux, chacune examinant jusqu'à 100 000 combinaisons d'horaires. C'est le calcul le plus lourd de
// toute la recherche de transport, et il bloquait l'affichage/le défilement pendant qu'il tournait. Il est
// désormais fait ICI, hors du fil de l'écran, comme les trajets directs (local_<id>) le sont déjà.
// 23/11/2026 (Laurent : « worker en échec », 148 fois de suite, SNCF/FlixBus/BlaBlaCar Bus et les trajets
// locaux en erreur en même temps sur une mission longue distance) : runCorrespondances peut examiner
// jusqu'à 28 paires de réseaux, chacune jusqu'à 100 000 combinaisons d'horaires (cf. commentaire ci-dessous)
// — entièrement en code synchrone, sans jamais rendre la main. Un worker JS est mono-thread : tant que ce
// calcul tourne, AUCUN autre message en attente dans la même file (recherche nationale, trajet direct local,
// même une autre mission) ne peut être traité, et expire donc à son propre délai de 90 s (workerCall,
// transport-mission-hub.js) même si son propre calcul est rapide — ce qui correspond exactement au symptôme
// observé (toutes les sources en échec ensemble, répété à chaque rafraîchissement). On rend la main entre
// deux paires de réseaux pour que le worker reste disponible pour les autres demandes en attente ; cela
// n'allonge pas le calcul lui-même (juste un passage par la file d'événements, pas une pause), seulement
// l'ordre dans lequel le worker traite les demandes en attente.
const yieldToOtherPendingRequests=()=>new Promise(resolve=>setTimeout(resolve,0));
// Même calcul que nearTransportBounds (transport-mission-hub.js) : distance du point au rectangle le plus
// proche de l'emprise [south,west,north,east], clampée dans le rectangle puis mesurée en haversine — pas une
// simple superposition de rectangles (bboxesNear, pensée pour comparer deux emprises entre elles, pas un
// point précis à une emprise).
function bboxDistanceMeters(point,bounds){
 if(!point||!Array.isArray(bounds)||bounds.length!==4||!bounds.every(Number.isFinite))return 0;
 const [south,west,north,east]=bounds;
 if(south>north||west>east)return 0;
 const clamped={lat:Math.min(north,Math.max(south,point.lat)),lon:Math.min(east,Math.max(west,point.lon))};
 const rad=Math.PI/180,dLat=(clamped.lat-point.lat)*rad,dLon=(clamped.lon-point.lon)*rad;
 const h=Math.sin(dLat/2)**2+Math.cos(point.lat*rad)*Math.cos(clamped.lat*rad)*Math.sin(dLon/2)**2;
 return 12742000*Math.asin(Math.min(1,Math.sqrt(h)));
}
function nearBbox(point,bounds,radiusMeters){
 if(!point||!Array.isArray(bounds)||bounds.length!==4||!bounds.every(Number.isFinite))return !!point;
 const [south,west,north,east]=bounds;
 if(south>north||west>east)return true;
 return bboxDistanceMeters(point,bounds)<=radiusMeters;
}
// 14/12/2026 (Laurent : « il faut trouver la solution fiable », plusieurs semaines de recherches qui
// traînent) : même une fois le plafond de budget corrigé (cf. transport-mission-hub.js/app.js), le calcul
// de correspondances reste le plus lourd de toute la recherche transport, et « Actualiser » le relance
// INTÉGRALEMENT depuis zéro à chaque fois, même pour une mission déjà cherchée quelques minutes plus tôt
// avec exactement les mêmes paramètres. Les flux GTFS décodés restent en mémoire (readyFeedLimit,
// commentaire plus haut), mais pas le RÉSULTAT du calcul de correspondances lui-même (crossNetworkTrips/
// crossNetworkTripsChained, jusqu'à 28 paires × 2 rayons) — recalculé en entier à chaque fois. On met donc
// en cache (Cache Storage, déjà utilisé pour les flux GTFS bruts ci-dessus — persiste même après fermeture
// complète de l'appli, contrairement à readyFeedLimit qui ne survit pas à un rechargement du worker) le
// résultat complet de runCorrespondances(), par empreinte exacte de tous ses paramètres (réseaux, date,
// origine, destination, fenêtre, rayons) : une « Actualiser » répétée sur la MÊME mission dans les 3 heures
// devient quasi instantanée, et toute mission différente (adresses différentes, jour différent, fenêtre
// différente) recalcule normalement — aucun résultat n'est jamais réutilisé pour une mission qu'il ne
// concerne pas réellement. 3 h : assez pour couvrir plusieurs « Actualiser » rapprochés d'une même mission
// encore en attente, assez court pour qu'une mise à jour GTFS (« Carte des transports : mise à jour
// automatique », plusieurs fois par jour) ne reste jamais invisible plus d'une poignée d'heures.
const CORRESPONDANCES_CACHE_TTL_MS=3*3600*1000;
const correspondancesCacheKey=data=>{
 const nets=Array.isArray(data.nets)?[...data.nets].map(n=>[String(n.id||''),(Array.isArray(n.urls)?n.urls:[]).join('|')]).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0):[];
 const p=point=>point&&Number.isFinite(point.lat)&&Number.isFinite(point.lon)?[point.lat,point.lon]:null;
 return JSON.stringify([nets,data.date||null,p(data.from),p(data.to),data.window||null,data.realWindow||null,
  data.sameNetworkRadius||null,data.crossNetworkRadius||null,data.maxWaitMinutes||null,data.walkMaxMeters||null]);
};
const correspondancesCacheRequest=async data=>{
 if(!self.caches)return null;
 try{
  const enc=new TextEncoder().encode(correspondancesCacheKey(data));
  const digest=await crypto.subtle.digest('SHA-256',enc);
  const hex=[...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('');
  return new Request('https://cp-correspondances-cache.internal/v1?k='+hex);
 }catch(_){return null;}
};
const computeCorrespondances=async data=>{
 // 22/11/2026 : « window » ici est la fenêtre de SCAN (peut être bornée à quelques heures par l'appelant,
 // voir transport-mission-hub.js) ; « realWindow » (repli sur window si absent, compat anciens appels) est la
 // vraie fenêtre de mission, utilisée uniquement pour datedTransferTrips (marge affichée) afin de ne jamais
 // faire croire à une heure limite artificielle qui ne serait due qu'à la borne de scan.
 const {nets,date,from,to,window,realWindow,sameNetworkRadius,crossNetworkRadius,maxWaitMinutes,walkMaxMeters}=data;
 // 06/12/2026 : même ajustement que sameNetworkRadius ci-dessus — l'arrêt de descente local réel (ex. « Chablais
 // Parc ») peut être à plus de 1000 m de l'adresse réelle de destination (mesuré : ~1670 m dans un cas réel),
 // toujours bien en-deçà de walkMaxMeters (3000 m par défaut). transferRadiusMeters (crossNetworkTripsChained)
 // suit donc désormais walkMaxMeters au lieu de son défaut interne figé.
 const chainedTransferRadius=Math.max(1000,Number.isFinite(walkMaxMeters)&&walkMaxMeters>0?walkMaxMeters:1000);
 const marginWindow=realWindow||window;
 // 14/12/2026 (Laurent : « trouve la solution obligatoirement » — Epagny Metz-Tessy → Ville-la-Grand, encore
 // « Aucun trajet trouvé » malgré le correctif du jour sur maxProviderMs, cette fois en échouant à 234 s au
 // lieu de 90 s : reproduit en direct dans le vrai navigateur déployé, Diagnostic et anomalies à l'appui)
 // : BUG D'EMPILEMENT DE BUDGETS trouvé par lecture directe du code, confirmé par le calcul ci-dessous.
 // searchDeadline (recherche inter-réseaux, paires + chaînage) était calculé à partir de Date.now() PRIS
 // APRÈS la fin du chargement des flux (loadDeadline, lignes suivantes), pas depuis le tout début de l'appel
 // — alors que l'appelant (workerCall, transport-mission-hub.js) abandonne, lui, à budgetMs millisecondes
 // depuis le tout début (callStart ci-dessous), et ne tue jamais le worker à ce moment (cf. commentaire du
 // 12/12/2026 dans makeWorker) : le calcul continue en tâche de fond mais son résultat n'arrive jamais à
 // temps à l'appelant, qui a déjà abandonné. Avec loadTimeoutMs valant quasi tout le budget par défaut
 // (budgetMs-5000, cf. workerCall) et searchDeadline qui rajoute ENCORE budgetMs-8000 après le chargement,
 // le temps total réel pouvait friser 2× budgetMs — l'appelant abandonnait systématiquement avant que ce
 // calcul n'ait la moindre chance de revenir proprement avec son échéance interne respectée, sauf si le
 // chargement des flux prenait par pur hasard moins de ~8 s (quasiment jamais avec plusieurs réseaux fédérés
 // lourds). On ancre désormais loadDeadline ET searchDeadline sur le MÊME point de départ (callStart, pris
 // au tout début de l'appel) : le chargement ampute directement le budget de recherche au lieu de s'y
 // ajouter, garantissant que la fonction entière (chargement + recherche + dédoublonnage) se termine et
 // renvoie ce qu'elle a déjà trouvé — same-network au minimum, souvent plus — bien avant que l'appelant
 // n'abandonne, plutôt que de risquer un « délai dépassé » sans le moindre résultat quel que soit le budget
 // accordé.
 const callStart=Date.now();
 const loadDeadline=callStart+(data.loadTimeoutMs??30000);
 const loadNetwork=async n=>{
  try{
   const remaining=loadDeadline-Date.now();
   if(remaining<=0)return null;
   const feed=await feedFor(n.urls,date,remaining);
   // 21/11/2026 : datasetId doit être propagé dans source (CPGTFSFederation.crossNetworkTrips exige des
   // identifiants distincts par réseau), et networkUrls/serviceDate sont attachés à chaque trajet/correspondance
   // ci-dessous pour que le bouton « Tous les horaires » fonctionne aussi sur les résultats de correspondance (Y22).
   return {...feed,source:{...feed.source,network:n.name,datasetId:n.id},__urls:n.urls,__bbox:n.bbox};
  }catch(_){return null;}
 };
 // On modest devices, avoid inflating every archive concurrently. All networks
 // and pairs are still examined; only the loading order changes.
 const loaded=[];
 const parallelism=data.lowMemory===true?1:2;
 for(let i=0;i<nets.length;i+=parallelism){
  loaded.push(...(await Promise.all(nets.slice(i,i+parallelism).map(loadNetwork))).filter(Boolean));
  await yieldToOtherPendingRequests();
 }
 if(loaded.length<1)return [];
 const rows=[];
 // 13/12/2026 (Laurent : correspondances toujours écartées entre 10h50 et 14h43 sur Epagny Metz-Tessy →
 // Cran-Gevrier, alors que « Correspondances entre réseaux (GTFS) » finit systématiquement en délai dépassé
 // sur cette mission — diagnostic console confirmé : __cpHubEarlyDebug ne contient AUCUN trajet avant midi,
 // pas même écarté, preuve qu'aucun n'est jamais produit) : reproduit en direct hors navigateur avec les
 // mêmes coordonnées et la même date — nearbyTransferTrips() SEULE (correspondances bus→bus au sein du seul
 // réseau Sibra Annecy) trouve 1413 trajets valides en 66 ms, dont plusieurs arrivant précisément dans ce
 // créneau (ex. 10:10→11:22). Le calcul rapide qui réussit n'est donc pas en cause : AVANT ce correctif, la
 // boucle ci-dessous mélangeait, réseau par réseau, ce calcul rapide ET la recherche inter-réseaux bien plus
 // lourde (crossNetworkTrips/crossNetworkTripsChained, jusqu'à 28 paires à 100 000 combinaisons chacune) —
 // runCorrespondances() ne renvoie son résultat qu'une seule fois, à la toute fin, après avoir traité TOUTES
 // les paires. Si l'appelant abandonne avant (délai de 90-150 s dépassé, cf. workerCall), les correspondances
 // same-network déjà calculées en quelques dizaines de ms sont perdues avec tout le reste, alors qu'elles
 // étaient prêtes depuis le début. On sépare maintenant les deux : toutes les correspondances same-network
 // (rapides) sont calculées D'ABORD pour tous les réseaux chargés, puis la recherche inter-réseaux (lente)
 // ne démarre qu'ensuite, avec sa propre échéance (budgetMs transmis par l'appelant, marge de 8 s réservée
 // pour le retour) — au-delà, elle s'arrête proprement et renvoie ce qu'elle a déjà trouvé, au lieu de tout
 // perdre avec l'appelant qui abandonne sans rien recevoir.
 for(let i=0;i<loaded.length;i++){
  try{
   const bounds=CPGTFSTime.serviceWindow(loaded[i].files,date,window);
   const t=CPGTFSIndex.nearbyTransferTrips(loaded[i].files,loaded[i].index,date,from,to,sameNetworkRadius,{...bounds,maxWaitMinutes});
   const dated=CPGTFSTime.datedTransferTrips(loaded[i].files,loaded[i].index,t.journeys,marginWindow);
   rows.push(...dated.map(x=>({...x,network:loaded[i].source.network,
    legs:x.legs?.map(l=>({...l,network:loaded[i].source.network,networkUrls:loaded[i].__urls,serviceDate:l.date||date}))})));
  }catch(_){}
  await yieldToOtherPendingRequests();
 }
 const totalBudgetMs=Math.max(1000,(Number(data.budgetMs)||90000)-8000);
 // 14/12/2026 : ancré sur callStart (voir commentaire ci-dessus), pas sur Date.now() ici — c'était la fuite de
 // budget. Si le chargement a déjà pris du temps, searchDeadline peut même être déjà dépassée : la boucle de
 // paires (crossNetworkPairs) et le chaînage (chained) ci-dessous le détectent dès leur première itération
 // (Date.now()>pairsDeadline / >searchDeadline) et rendent la main immédiatement, renvoyant alors les
 // correspondances same-network déjà calculées au lieu de tenter une recherche qu'ils n'auraient plus le
 // temps de finir proprement.
 const searchDeadline=callStart+totalBudgetMs;
 // 14/12/2026 (Laurent : Epagny Metz-Tessy → Valloire, « Aucun trajet trouvé » malgré un car réel à 10h15
 // sur le réseau S40 déjà chargé) : pour un trajet longue distance comme celui-ci, seule la recherche de
 // chaînage à 3 réseaux ci-dessous (local départ → SNCF → local arrivée) peut relier les deux bouts ; la
 // boucle de paires à 2 réseaux qui la précède (jusqu'à 28 paires, 100 000 combinaisons chacune — bus→bus
 // direct entre réseaux déjà peu probable sur ce genre de distance) épuisait systématiquement tout le
 // budget avant que le chaînage n'ait eu la moindre chance de s'exécuter, qui renvoyait alors purement et
 // simplement aucun résultat. On réserve désormais, quand le chaînage est possible (flux SNCF/Haute-Savoie
 // chargé), une part garantie du budget qui lui revient quoi qu'il arrive dans la boucle de paires.
 // 14/12/2026 (bis, reproduction réelle Epagny Metz-Tessy → Voiron en conditions de production, via
 // window.CPTransportHub.createSession directement dans le navigateur, avec le vrai Worker patché en
 // mémoire — PAS juste un test isolé) : à 40 %, le provider « Correspondances entre réseaux » épuise
 // quand même les 90 s complètes et finit en erreur « délai dépassé » sans résultat (les ~45 trajets
 // affichés proviennent uniquement des 8 autres moteurs). Porter la réserve à 70 % a été testé en direct
 // de la même façon : AUCUNE amélioration (toujours « délai dépassé » à 90 s) et une régression nette
 // (total de trajets utiles divisé par 10, les moteurs à 2 réseaux ayant eu trop peu de temps). Le goulot
 // n'est donc pas la répartition interne du budget mais la contention CPU en amont (chargement/décodage
 // des flux, cf. LOCAL_WORKER_POOL_SIZE) — on revient donc à 40 %, qui restait la meilleure valeur mesurée.
 const chainApplicable=!!CPGTFSFederation.crossNetworkTripsChained&&loaded.some(feed=>['sncf_ter','cars_haute_savoie'].includes(feed.source.datasetId));
 const chainedReserveMs=chainApplicable?Math.min(90000,Math.round(totalBudgetMs*0.4)):0;
 const pairsDeadline=searchDeadline-chainedReserveMs;
 crossNetworkPairs: for(let i=0;i<loaded.length;i++){
  for(let j=i+1;j<loaded.length;j++){
   if(Date.now()>pairsDeadline)break crossNetworkPairs;
   // 23/11/2026 (Laurent : « toutes les recherches sont trop longues ») : deux réseaux dont les emprises ne se
   // touchent nulle part ne peuvent produire aucune correspondance à transferRadiusMeters (150 m par défaut) —
   // voir le commentaire de bboxesNear (transport-gtfs-federation.js). On évite alors le calcul (jusqu'à 1,2 s,
   // budget de temps propre à crossNetworkTrips) pour cette paire.
   if(!CPGTFSFederation.bboxesNear(loaded[i].__bbox,loaded[j].__bbox)){await yieldToOtherPendingRequests();continue;}
   try{
    const c=CPGTFSFederation.crossNetworkTrips([loaded[i],loaded[j]],date,from,to,window,{radiusMeters:crossNetworkRadius,maxWaitMinutes});
    rows.push(...c.journeys.map(x=>({...x,legs:x.legs.map(l=>({...l,
     networkUrls:(l.networkId===loaded[j].source.datasetId?loaded[j].__urls:loaded[i].__urls),
     serviceDate:l.date||date}))})));
   }catch(_){}
   // 06/12/2026 (Laurent : « toutes les correspondances entre moyens de transport doit être possible et
   // recherché » — Epagny Metz-Tessy, aucune ligne locale directe vers la gare : il fallait 2 trajets internes
   // au réseau local AVANT la correspondance vers le réseau national) : en plus de la correspondance directe
   // ci-dessus, on cherche aussi celles qui passent par un saut purement local (bus→bus) avant/après la
   // correspondance entre réseaux. Additif : ne remplace ni ne modifie le calcul existant.
   if(CPGTFSFederation.crossNetworkTripsWithLocalTransfer){
    try{
     const urlsFor=id=>(id===loaded[j].source.datasetId?loaded[j].__urls:(id===loaded[i].source.datasetId?loaded[i].__urls:[]));
     const c2=CPGTFSFederation.crossNetworkTripsWithLocalTransfer([loaded[i],loaded[j]],date,from,to,window,{radiusMeters:crossNetworkRadius,maxWaitMinutes,stationMaxWaitMinutes:90});
     rows.push(...c2.journeys.map(x=>({...x,legs:x.legs.map(l=>({...l,networkUrls:urlsFor(l.networkId),serviceDate:l.date||date}))})));
    }catch(_){}
   }
   await yieldToOtherPendingRequests();
  }
 }
 // 06/12/2026 (Laurent : « Veux-tu que j'étende la fonctionnalité pour gérer ce chaînage à 3 réseaux (local
 // départ → nationale → local arrivée), au lieu d'un seul côté comme actuellement ? » — oui) : même ajout
 // additif que transport-mission-hub.js (secours sans worker) — crossNetworkTripsWithLocalTransfer ci-dessus
 // ne sait ajouter un saut purement local que D'UN SEUL côté ; ici on tente aussi un saut local DE CHAQUE
 // côté (deux réseaux locaux potentiellement différents), reliés par le flux national (SNCF, seul « réseau
 // traversant » chargé — même identifiant littéral que sncfFeed[0] dans transport-mission-hub.js). Bornée
 // aux réseaux locaux effectivement chargés ET à ceux dont l'emprise touche réellement from OU to.
 // Même échéance que la boucle inter-réseaux ci-dessus : ce chaînage à 3 réseaux est le calcul le plus
 // lourd (boucle triple, plusieurs rayons par paire) ; il ne doit jamais, à lui seul, retarder le retour des
 // correspondances same-network et inter-réseaux déjà trouvées au-delà de l'échéance de l'appelant.
 if(CPGTFSFederation.crossNetworkTripsChained&&Date.now()<=searchDeadline){
  chained: for(const sncfLoaded of loaded.filter(feed=>['sncf_ter','cars_haute_savoie'].includes(feed.source.datasetId))){
   const locals=loaded.filter(feed=>feed!==sncfLoaded);
   // 14/12/2026 (Laurent : Epagny Metz-Tessy → Voiron, « Aucun trajet trouvé » alors qu'une correspondance
   // réelle Sibra → SNCF → M Réso Pays Voironnais existe, arrêt « Louis Néel » à 182 m à pied de l'adresse —
   // reproduit en local avec les vrais flux : crossNetworkTripsChained() LA TROUVE dès le rayon de 1000 m,
   // en moins de 5 s. Ce qui manque n'est donc pas la donnée ni le calcul, mais l'ORDRE d'essai ci-dessous :
   // nearFrom/nearTo gardaient l'ordre d'arrivée des flux déjà chargés (sans rapport avec la pertinence), si
   // bien qu'un réseau local réellement collé à la destination (comme le Voironnais ici) pouvait être essayé
   // en dernier et ne jamais l'être avant que searchDeadline (budget déjà sous tension, cf. correctifs du jour
   // sur readyFeedLimit et le rayon large) ne soit atteint. On trie maintenant chaque liste par distance réelle
   // au point de recherche (le plus proche d'abord), pour que la paire la plus probable soit toujours essayée
   // avant que le budget ne s'épuise, quel que soit l'ordre dans lequel les flux ont fini de charger.
   const byDistanceTo=point=>(a,b)=>bboxDistanceMeters(point,a.__bbox)-bboxDistanceMeters(point,b.__bbox);
   const nearFrom=locals.filter(feed=>nearBbox(from,feed.__bbox,crossNetworkRadius)).sort(byDistanceTo(from));
   const nearTo=locals.filter(feed=>nearBbox(to,feed.__bbox,crossNetworkRadius)).sort(byDistanceTo(to));
   for(const lo of nearFrom){
    for(const ld of nearTo){
     if(Date.now()>searchDeadline)break chained;
     if(lo===ld)continue;
     try{
      const urlsFor3=id=>(id===lo.source.datasetId?lo.__urls:(id===ld.source.datasetId?ld.__urls:(id===sncfLoaded.source.datasetId?sncfLoaded.__urls:[])));
      const pointFor3=(networkId,stopId)=>{const feed=loaded.find(x=>x.source.datasetId===networkId);const stop=feed?.index?.stopById?.get(String(stopId||''));if(!stop)return null;const lat=Number(stop.stop_lat),lon=Number(stop.stop_lon);return Number.isFinite(lat)&&Number.isFinite(lon)?{lat,lon,name:stop.stop_name||String(stopId),stopId:String(stopId)}:null;};
      // 14/12/2026 (Laurent, suite — Epagny Metz-Tessy → Valloire, « 1 moteur répondu · 14 en attente »
      // inchangé des dizaines de minutes malgré les deux correctifs précédents du jour même) : reproduit en
      // local avec les vrais flux (sibra-annecy + SNCF AURA + savoie_s40), UN SEUL appel à
      // crossNetworkTripsChained avec transferRadiusMeters=5000 (walkMaxMeters large) prend 10,4 s — sans
      // aucun timeBudgetMs transmis ici, la fonction retombe sur son défaut interne (6 s) qu'elle dépasse
      // déjà elle-même. Avec plusieurs paires de réseaux retenues (chacune essayant les DEUX rayons
      // ci-dessous), ce coût s'additionne au point de geler le worker plusieurs minutes, empêchant les
      // 14 autres recherches (trajets directs) de répondre tant qu'il tourne. Rayon 1000 m seul trouve déjà
      // les mêmes trajets utiles en ~1,2 s (vérifié : 76 trajets contre 112 à 5000 m, soit 7x plus lent pour
      // 47 % de trajets en plus, souvent redondants). On n'essaie donc le rayon plus large QUE si le rayon
      // étroit n'a rien trouvé, et on transmet désormais un budget explicite par appel (au lieu de rien) pour
      // qu'un cas imprévu reste borné au lieu de retomber sur un défaut interne déjà dépassé en pratique.
      // 14/12/2026 (ter, reproduction réelle Epagny Metz-Tessy → Voiron, en direct dans le navigateur avec le
      // vrai Worker : même après le tri par distance ci-dessus, le provider épuise encore les 90 s complètes)
      // : les 8000 ms ci-dessus étaient un plafond FIXE par appel, sans rapport avec le temps qu'il restait
      // réellement avant searchDeadline — avec plusieurs paires non productives essayées avant la bonne (sur
      // de vraies coordonnées, le tri par distance seul ne garantit pas que la toute première paire soit la
      // bonne), chacune pouvait consommer jusqu'à 8 s × 2 rayons avant que la vérification de date en tête de
      // boucle ne reprenne la main. On borne désormais chaque appel au temps RÉELLEMENT restant (jamais plus
      // de 8 s, mais moins si le budget global touche à sa fin), pour qu'aucun appel ne puisse à lui seul
      // dépasser ce qu'il reste — et que le chaînage s'arrête proprement avec ce qu'il a déjà trouvé plutôt
      // que de laisser le provider entier expirer sans rien renvoyer.
      // 20/12/2026 : Epagny Metz-Tessy → Saint-Baldoph, arrêt Synchro réel à 409 m de la gare non trouvé —
      // 8 s calibrés sur de petits réseaux, insuffisant pour un grand réseau urbain (Synchro, 1257 arrêts).
      // Porté à 20 s (toujours borné au temps réellement restant avant searchDeadline, cf. 14/12 ci-dessus).
      let foundAtNarrowRadius=false;
      for(const radius of new Set([1000,chainedTransferRadius])){
      if(radius!==1000&&foundAtNarrowRadius)break;
      if(Date.now()>searchDeadline)break chained;
      const c3=CPGTFSFederation.crossNetworkTripsChained([lo,sncfLoaded,ld],date,from,to,window,{radiusMeters:crossNetworkRadius,maxWaitMinutes,stationMaxWaitMinutes:90,transferRadiusMeters:radius,debugDiagnostics:data.debugDiagnostics===true,timeBudgetMs:Math.max(300,Math.min(20000,searchDeadline-Date.now()))});
      if(radius===1000&&c3.journeys.length)foundAtNarrowRadius=true;
      if(data.debugDiagnostics===true)rows.push({__diagnostic:'crossNetworkTripsChained',radius,networks:[lo.source.datasetId,sncfLoaded.source.datasetId,ld.source.datasetId],diagnostics:c3.diagnostics||{journeyCount:c3.journeys?.length||0,searchTruncated:c3.searchTruncated}});
      rows.push(...c3.journeys.map(x=>({...x,legs:x.legs.map(l=>({...l,fromPoint:l.fromPoint||pointFor3(l.networkId,l.from),toPoint:l.toPoint||pointFor3(l.networkId,l.to),networkUrls:urlsFor3(l.networkId),serviceDate:l.date||date}))})));
      }
     }catch(_){}
     await yieldToOtherPendingRequests();
    }
   }
  }
 }
 // Identical vehicle/stop/time chains can be returned by multiple search radii.
 const unique=new Map();
 for(const row of rows){
  const legs=row.legs||[];
  const key=JSON.stringify(legs.map(l=>[l.networkId||l.network,l.tripId,l.from,l.to,l.departure,l.arrival]));
  if(!legs.length){unique.set(Symbol(),row);continue;}
  const previous=unique.get(key);
  if(!previous||legs.filter(l=>l.fromPoint&&l.toPoint).length>(previous.legs||[]).filter(l=>l.fromPoint&&l.toPoint).length)unique.set(key,row);
 }
 return [...unique.values()];
};
const runCorrespondances=async data=>{
 // Les appels de diagnostic (Détail par moteur → diagnostics bruts) veulent toujours un calcul frais et
 // complet, jamais un résultat mis en cache pour un appel antérieur sans ce drapeau (qui n'aurait jamais
 // produit les entrées __diagnostic attendues) : on ne met en cache, et on ne lit le cache, que pour les
 // appels normaux.
 if(data?.debugDiagnostics===true)return computeCorrespondances(data);
 const request=await correspondancesCacheRequest(data);
 if(request){
  try{
   const cache=await caches.open('cp-correspondances-results');
   const hit=await cache.match(request);
   if(hit){
    const at=Number(hit.headers.get('x-cp-saved'));
    if(Number.isFinite(at)&&Date.now()-at<CORRESPONDANCES_CACHE_TTL_MS)return await hit.json();
   }
  }catch(_){}
 }
 const rows=await computeCorrespondances(data);
 if(request&&Array.isArray(rows)){
  try{
   const cache=await caches.open('cp-correspondances-results');
   await cache.put(request,new Response(JSON.stringify(rows),{headers:{'content-type':'application/json','x-cp-saved':String(Date.now())}}));
  }catch(_){}
 }
 return rows;
};
// 21/11/2026 (Laurent : « ça bloque toujours ») : SNCF (TER/TGV), FlixBus et BlaBlaCar Bus (national_sncf,
// national_blablacarBus, national_flixbus dans transport-mission-hub.js) appelaient CPNationalGTFSJourneys.
// loadAndSearch() directement sur le fil principal — jusqu'à 4 recherches par mission (fenêtre normale,
// élargie à 5 km, nuit, ancrage) sur le plus gros flux de tous (SNCF national). Fait ICI désormais ; en cas
// d'échec du worker, ancien calcul sur le fil principal (même résultat).
const runNational=async data=>{
 const {operator,resource,searchOptions}=data;
 const feed=await feedFor([resource.url,...(resource.fallbackUrls||[])],searchOptions.date);
 return {source:feed.source,counts:feed.index.counts,journeys:self.CPNationalGTFSJourneys.search({
  ...searchOptions,operator,files:feed.files,index:feed.index
 })};
};
// Moteur multimodal : tous les réseaux demandés et la SNCF du jour, réunis puis balayés ensemble.
let reseauPrepare=null;
async function runMoteur({feeds:nets,date,from,to,depart,arriveeMax,marcheMax,trottinetteMax=0,loadTimeoutMs}){
 const cle=date+'|'+nets.map(n=>n.network).join(',');
 if(!reseauPrepare||reseauPrepare.cle!==cle){
  reseauPrepare=null;
  const manquants=[],sources=[];
  for(const n of nets){
   try{sources.push(CPMoteur.coursesGTFS(CPGTFSIndex,await feedFor(n.urls,date,loadTimeoutMs),date,n.network));}
   catch(_){manquants.push(n.network);}
  }
  try{const res=await fetch('data/sncf/sncf-'+date+'.json');if(!res.ok)throw new Error(String(res.status));sources.push(CPMoteur.coursesSNCF(await res.json()));}
  catch(_){manquants.push('SNCF');}
  if(!sources.length)throw new Error('aucun horaire disponible');
  reseauPrepare={cle,r:CPMoteur.preparer(sources),manquants};
 }
 const out={trajets:CPMoteur.proposer(reseauPrepare.r,from,to,{depart,arriveeMax,marcheMax,trottinetteMax}),manquants:reseauPrepare.manquants};
 // Un réseau manquant : on recharge au prochain essai.
 if(out.manquants.length)reseauPrepare=null;
 return out;
}
self.onmessage=async({data})=>{
 const {id,op}=data||{};
 if(data?.lowMemory===true){
  self.__cpGtfsLowMemory=true;
  // 14/12/2026 (Laurent, suite — Epagny Metz-Tessy → Valloire, toujours bloqué « 1 moteur répondu ·
  // 14 en attente » des dizaines de minutes malgré le correctif du jour même) : readyFeedLimit est une
  // SEULE variable partagée par tous les messages du worker, pas une par appel. Le fixer d'après
  // data.nets.length du message COURANT (ci-dessous, avant correctif) le fait redescendre à 3 à chaque
  // message « trajet direct » (un seul réseau dans data.nets, voire aucun champ nets du tout) — alors que
  // ces messages directs arrivent par dizaines, intercalés avec LA recherche de correspondances qui, elle,
  // a besoin de 8 flux en même temps. Résultat : chaque message direct évince jusqu'à 5 flux fraîchement
  // décodés (dont les plus gros, ex. sibra-annecy) avant même que la recherche de correspondances ait fini
  // de tous les charger — qui doit alors les redécoder depuis zéro, encore et encore, tant que des messages
  // directs continuent d'arriver. On ne fait désormais QUE monter la limite (jamais redescendre pendant la
  // vie du worker) : une fois élargie pour une recherche à 8 flux, elle reste à 8 pour tous les messages
  // suivants, y compris les simples trajets directs — aucune hausse du pic de mémoire déjà atteint, mais
  // plus aucune éviction prématurée d'un flux encore utile.
  const needed=Array.isArray(data?.nets)?data.nets.length:0;
  readyFeedLimit=Math.max(readyFeedLimit,3,Math.min(8,needed||3));
  const ready=[...feeds].filter(([,entry])=>entry.done);
  while(ready.length>readyFeedLimit)feeds.delete(ready.shift()[0]);
 }
 if(op==='correspondances'){
  try{self.postMessage({id,rows:await runCorrespondances(data)});}
  catch(e){self.postMessage({id,error:String(e&&e.message||e)});}
  return;
 }
 if(op==='moteur'){
  try{self.postMessage({id,result:await runMoteur(data)});}
  catch(e){self.postMessage({id,error:String(e&&e.message||e)});}
  return;
 }
 if(op==='national'){
  try{self.postMessage({id,result:await runNational(data)});}
  catch(e){self.postMessage({id,error:String(e&&e.message||e)});}
  return;
 }
 const {urls,date,from,to,radius,clock,arriveBy,directMeters,includeFlex}=data||{};
 try{
  const feed=await feedFor(urls,date,data.loadTimeoutMs);
  // Pré-sélection (même règle que le fil principal) : un seul passage par véhicule (le plus proche à pied), avant d'envoyer le résultat à l'écran.
  const sec=t=>{const a=String(t||'').split(':').map(Number);return a.length===3&&a.every(Number.isFinite)?a[0]*3600+a[1]*60+a[2]:NaN;};
  const all=CPGTFSIndex.nearbyDirectTrips(feed.files,feed.index,date,from,to,radius||3000),best=new Map();
  for(const x of all){
   if(!(arriveBy?sec(x.arrival)<=sec(clock):sec(x.departure)>=sec(clock)))continue;
   const k=String(x.tripId||'')+'|'+date,a=Number(x.accessDistanceMeters),e=Number(x.egressDistanceMeters);
   if(!k||!Number.isFinite(a)||!Number.isFinite(e))continue;
   const score=a+e,prev=best.get(k);
   if(directMeters>0&&score>=directMeters)continue;
   if(!prev||score<prev.score)best.set(k,{x,score});
  }
  const rows=attachFares(feed,[...best.values()].map(v=>v.x));
  if(data.boardingPatterns)CPGTFSIndex.boardingPatterns(feed.files,feed.index,date,rows);
  let candidates=[];
  if(includeFlex){
   try{candidates=CPGTFSFlexCourses.nearby(feed,date,from,to,radius||3000);}catch(_){/* Keep scheduled results. */}
  }
  // Frequency windows are separate from scheduled journeys and Flex bookings.
  // Never synthesize a confirmed departure from an approximate headway.
  let frequencyWindows=[];
  if(typeof CPGTFSIndex.nearbyFrequencyWindows==='function'){
   const cutoff=sec(clock);
   frequencyWindows=CPGTFSIndex.nearbyFrequencyWindows(feed.files,feed.index,date,from,to,radius||3000)
    .filter(x=>!Number.isFinite(cutoff)||(arriveBy?sec(x.windowStart)+x.estimatedRideSeconds<=cutoff:sec(x.windowEndExclusive)>cutoff))
    .filter(x=>!(directMeters>0)||x.accessDistanceMeters+x.egressDistanceMeters<directMeters)
    .slice(0,100);
  }
  self.postMessage({id,rows,candidates,frequencyWindows});
 }catch(e){self.postMessage({id,error:String(e&&e.message||e)});}
};
