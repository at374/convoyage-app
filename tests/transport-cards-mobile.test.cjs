'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
const css=fs.readFileSync(path.join(root,'style.css'),'utf8');
const app=fs.readFileSync(path.join(root,'app.js'),'utf8');
const hub=fs.readFileSync(path.join(root,'transport-mission-hub.js'),'utf8');

test('fiche mission : moteur automatique raccordé et sans formulaire de recherche manuel',()=>{
 assert.match(html,/transport-mission-hub\.js\?v=/);
 assert.match(app,/window\.CPTransportHub/);
 assert.match(app,/view=\{\.\.\.view,flexCandidates:flexFor\(label\),frequencyWindows:frequencyFor\(label\)\}/);
 assert.match(app,/startTransportHub\(\)/);
});
test('cartes Android : styles chargés avec cache invalidé et prix mis en évidence',()=>{
 assert.match(html,/style\.css\?v=/);
 assert.match(css,/\.cp-hub-card \.cp-hub-price\{[^}]*font-size:1\.28em/);
 assert.match(css,/@media\(max-width:600px\)/);
 assert.match(css,/\.cp-hub-card \.cp-hub-map\{max-width:100%/);
});
test('cartes : prix inconnu et achat officiel sans prix inventé',()=>{
 assert.match(hub,/Prix à confirmer/);
 assert.match(hub,/ticketLinks\(j\)/);
 assert.match(hub,/noopener noreferrer/);
 assert.match(hub,/const feasible=reasons\.length===0/);
});

test('diagnostic intégré : mêmes ressources nationales que les fiches missions',()=>{
 const matches=[...app.matchAll(/nationalGTFSResources:\s*window\.CP_NATIONAL_GTFS_RESOURCES\s*\|\|\s*\{\}/g)];
 assert.ok(matches.length>=2,'ressources SNCF, BlaBlaCar Bus et FlixBus pour diagnostic et fiches');
});

test('BlaBlaCar : lien Bus distinct du covoiturage',()=>{
 const H=require('../transport-mission-hub.js');
 assert.equal(H.ticketLink('BlaBlaCar Bus').url,'https://www.blablacar.fr/bus');
 assert.equal(H.ticketLink('BlaBlaCar covoiturage').url,'https://www.blablacar.fr/');
 assert.equal(H.ticketLink('FlixBus').url,'https://www.flixbus.fr/');
});

test('inventaire : ne plus annoncer Léman Pass entièrement absent',()=>{
 const coverage=require('../transport-coverage.js');
 const leman=coverage.NETWORKS.find(x=>x.id==='lemanpass');
 const lex=coverage.NETWORKS.find(x=>x.id==='lex');
 const tpg=coverage.NETWORKS.find(x=>x.id==='tpg');
 assert.equal(leman.fareOk,true);
 assert.equal(lex.fareOk,true);
 assert.equal(tpg.fareOk,true);
 assert.match(leman.fare,/partielles/);
 assert.match(coverage.DETAILS.lemanpass.blocage,/autres zones/);
 assert.equal(coverage.DETAILS.lemanpass.tarif,'partiels');
});

test('aucune carte ouverte d\'office : le convoyeur ouvre celle qu\'il veut ; marches visibles dans la carte ouverte',()=>{
 assert.match(hub,/function card\(doc,j,labels,expanded=false,task=null\)/);
 assert.match(hub,/if\(expanded\)c\.open=true/);
 assert.match(hub,/if\(c\.open\)buildBody\(\)/);
 assert.match(hub,/const openInitial=false;/);
 // Bouton « Voir la marche N » sous la carte de chaque marche ; plus de bloc séparé ni de « Tarif à confirmer » sur une marche.
 assert.match(hub,/'🚶 Voir la marche '\+walkNo/);
 assert.doesNotMatch(hub,/Cartes des trajets piétons/);
 assert.doesNotMatch(hub,/Voir la marche '\+\(i\+1\)\+' sur la carte OpenStreetMap/);
});

test('missions multi-jours : onglets date pickup/livraison et aucun jour inventé',()=>{
 assert.match(app,/const transportDays=\{/);
 assert.match(app,/Aller:parisServiceDay\(pickupDate\)/);
 assert.match(app,/Retour:parisServiceDay\(deliveryDate\)/);
 assert.match(app,/availableTransportDays\.length>1/);
 assert.match(app,/button\.addEventListener\('click',\(\)=>selectDay\(day\)\)/);
 assert.match(app,/section\.hidden=transportDays\[direction\]!==day/);
 assert.match(css,/\.cp-transport-direction\[hidden\]\{display:none!important\}/);
 assert.match(css,/\.cp-transport-day-tab\[aria-pressed="true"\]/);
});

test('onglets des dates : libellés accessibles identifiant prise en charge, retour et jonction',()=>{
 assert.match(app,/const stages=Object\.entries\(transportDays\)/);
 assert.match(app,/direction\.startsWith\('Aller'\)\?'Prise en charge'/);
 assert.match(app,/direction\.startsWith\('Retour'\)\?'Retour après livraison':'Jonction'/);
 assert.match(app,/button\.setAttribute\('aria-label','Afficher les transports du '/);
});

test('jonction multi-jours : onglet calé sur la prochaine prise en charge',()=>{
 assert.match(app,/Jonction:next\?parisServiceDay\(next\.pickup_start\):null/);
 assert.doesNotMatch(app,/Jonction:next\?parisServiceDay\(deliveryDate\):null/);
});

test('cartes piétonnes : conserver les détails construits après rafraîchissement',()=>{
 assert.match(hub,/const node=card\(doc,j,labels,expandFirst\|\|\(key&&opened\.has\(key\)\),v\.task\)/);
 assert.match(hub,/if\(key\)node\.setAttribute\('data-journey-key',key\)/);
 assert.doesNotMatch(hub,/if\(opened\.has\(key\)\)node\.open=true/);
});

test('BlaBlaCar Bus et FlixBus : diagnostic uniquement si moteur consulté',()=>{
 assert.match(hub,/const coachNames=\['BlaBlaCar Bus GTFS','FlixBus GTFS'\]\.filter/);
 assert.match(hub,/Object\.prototype\.hasOwnProperty\.call\(v\.received\|\|\{\},name\)/);
 assert.match(hub,/Object\.prototype\.hasOwnProperty\.call\(v\.errors\|\|\{\},name\)/);
 assert.match(hub,/if\(coachRows\.length\)\{/);
 assert.match(hub,/entry\.name\.replace\(' GTFS',''\)/);
 assert.match(hub,/count===0\?'aucun horaire reçu'/);
 assert.match(hub,/entry\.visible\+' proposition\(s\) affichée\(s\) \/ '\+count\+' horaire\(s\) reçu\(s\)'/);
 assert.match(hub,/const visibleJourneys=/);
 assert.match(hub,/\.\.\.\(v\.others\|\|\[\]\)\]/);
 assert.match(hub,/BlaBlaCar Bus GTFS/);
 assert.match(hub,/FlixBus GTFS/);
 assert.match(hub,/Moteur non interrogé/);
 assert.match(hub,/Aucun horaire reçu pour ce trajet et cette date/);
 assert.match(hub,/prix non fournis par le GTFS/);
});

test('cars : horaires reçus mais aucune proposition retenue, diagnostic explicite',()=>{
 assert.match(hub,/entry\.visible===0&&\(v\.received\?\.\[entry\.name\]\|\|0\)>0/);
 assert.match(hub,/les horaires reçus ne constituent pas un trajet validé pour cette mission/);
});

test('liste unique : sélection limitée puis triée par heure de départ (Aller, Jonction, Retour)',()=>{
 // 26/12/2026 : le choix liste complète / repli est dans cartesDeLaListe (résultats enregistrés avant la fin des marches).
 assert.match(hub,/const tous=allBeforeDeadline\(v,next\);/);assert.match(hub,/return selectJourneyCards\(v,next\);/);
 // 28/11/2026 : la sélection de base (6 trajets) est désormais nommée coreTimeline — la liste réellement
 // affichée (timeline) y ajoute les trajets "avant/après" demandés par le convoyeur, voir boutons dédiés.
 // 06/12/2026 (Laurent : « afficher tous les trajets possibles qui arrivent avant l'heure de prise en
 // charge, sans les filtrer ») : pour une recherche à échéance (windowKind==='arrival'), coreTimeline
 // utilise désormais allBeforeDeadline(v,next) — liste complète et non plafonnée — plutôt que
 // selectJourneyCards (plafond de 6, classement par marge) ; selectJourneyCards reste le repli pour les
 // recherches sans échéance (windowKind==='departure').
 assert.match(hub,/const timeline=/);
 assert.match(hub,/ms\(x\.journey\.departure\)-ms\(y\.journey\.departure\)/);
 assert.match(hub,/const coreTimeline=dropNearDuplicates\(cartesDeLaListe\(v,next\),next\?\[next\]:\[\]\)/);
});

test('la liste « avant ouverture » respecte le plafond de marche paramétré, y compris le pool dédié',()=>{
 const api=require('../transport-mission-hub.js');
 const t0='2026-12-09T08:20:00+01:00',t1='2026-12-09T08:40:00+01:00';
 const make=(tripId,meters)=>({
  departure:t0,arrival:t1,mode:'Bus',provider:'TAC Annemasse',line:'T2',
  legs:[
   {kind:'transit',mode:'Bus',provider:'TAC Annemasse',line:'T2',departure:t0,arrival:t1,
    gtfsRaw:{tripId,networkId:'TAC',date:'2026-12-09'}},
   {kind:'walk',distanceMeters:meters,durationSeconds:Math.round(meters/1.2),
    departure:t1,arrival:'2026-12-09T08:45:00+01:00'}
  ],
  reasons:[]
 });
 const atLimit=make('T2-3000',3000),overLimit=make('T2-3001',3001);
 const view={
  task:{windowKind:'arrival',windowStartMs:Date.parse('2026-12-09T09:00:00+01:00'),walkMaxMeters:3000},
  picks:[],others:[],hiddenPool:[],alternatives:[],latePool:[],total:0,
  beforeDeadlinePool:[atLimit,overLimit]
 };
 const limited=api.enforceWalkingLimit(view,3);
 assert.deepEqual(limited.beforeDeadlinePool,[atLimit],
  'le pool « avant ouverture » retire aussi les marches de plus de 3 000 m');
 const shown=api.allBeforeDeadline(limited,null);
 assert.deepEqual(shown,[atLimit],
  'la liste affichée ne doit jamais réintroduire un trajet au-delà du réglage');
 const fallback=api.enforceWalkingLimit({...view,task:{...view.task,walkMaxMeters:undefined}},undefined);
 assert.deepEqual(fallback.beforeDeadlinePool,[atLimit],
  'le plafond de 3 km reste le repli lorsque le réglage de la fiche est absent');
});

test('boutons « Rechercher un autre trajet avant/après » : un par fiche (Aller, Jonction, Retour), placés avant la première carte et après la dernière',()=>{
 // 28/11/2026 (demande Laurent) : même fiche render() pour les 3 directions, donc une seule implémentation
 // sert les 3 — pas de code dupliqué par direction à auditer séparément.
 assert.match(hub,/function extraJourneysAtEdge\(view,next,excludeKeys,direction,boundaryMs,count\)/);
 assert.match(hub,/host\.__cpMore\?\.session===v\.extraSession/);
 assert.match(hub,/retained:new Map\(\),active:false/);
 const beforeBtnIdx=hub.indexOf("if(coreTimeline.length||timeline.length)host.appendChild(moreBtn('before'));");
 const cardsLoopIdx=hub.indexOf('for(const item of timeline)addCard(host,item.journey,item.labels);');
 const afterBtnIdx=hub.indexOf("if(coreTimeline.length||timeline.length)host.appendChild(moreBtn('after'));");
 const counterIdx=hub.indexOf("timeline.length+' trajets affichés sur '+v.total+' propositions comparées.'");
 assert.ok(beforeBtnIdx>0&&cardsLoopIdx>beforeBtnIdx&&afterBtnIdx>cardsLoopIdx&&counterIdx>afterBtnIdx,
  'ordre attendu : bouton avant < cartes < bouton après < compteur');
 // Le compteur « X trajets affichés » doit se baser sur timeline.length (qui inclut les ajouts), pas coreTimeline.length.
 assert.match(hub,/if\(v\.done&&v\.total>timeline\.length&&timeline\.length\)/);
});

test('mission sur plusieurs jours : un onglet par jour avec Aller et Retour cherchés ce jour-là',()=>{
 assert.match(app,/transportDays\['Aller@'\+d\]=d/);
 assert.match(app,/transportDays\['Retour@'\+d\]=d/);
 // 28/12/2026 : ouverture réelle de l’agence quand elle est connue, 9 h sinon.
 assert.match(app,/const site=window\.CPGeo\.creneauSite\(origT\.horaires\|\|m\.horaires,parisIso\(d,12,0\)\),ouvre=site\?site\.ouvre:540;/);
 assert.match(app,/const startIso=new Date\(Math\.max\(Date\.parse\(parisIso\(d,Math\.floor\(ouvre\/60\),ouvre%60\)\),first\?Date\.parse\(firstStart\):0\)\)\.toISOString\(\)/);
 assert.match(app,/const parisIso=\(day,hh,mm\)=>/);
});

test('OTP2 : deuxième essai après délai dépassé et ordre des sections Aller/Jonction/Retour',()=>{
 assert.match(hub,/response=await go\(Math\.min\(60000/);
 assert.match(hub,/const limitMs=Number\.isFinite\(providerTimeout\)/);
 assert.match(app,/Ordre d'affichage : Aller, Jonction, Retour/);
 assert.match(app,/window\.__cpOtpWarm/);
});

test('multi-jours : les onglets partent du début réel de la fenêtre, pas du jour planifié',()=>{
 assert.match(app,/const pPlan=parisServiceDay\(pickupDate\),dPlan=parisServiceDay\(deliveryDate\)/);
 assert.match(app,/label:d===pPlan\?'Aller':'Aller@'\+d/);
 assert.match(app,/label:d===dPlan\?'Retour':'Retour@'\+d/);
});

test('fluidité : mises à jour regroupées et sections cachées non dessinées',()=>{
 assert.match(hub,/emitIntervalMs\(label\)-\(now-\(lastEmit\[label\]\|\|0\)\)/);
 assert.match(app,/pendingViews\[label\]=view/);
 assert.match(app,/renderPending\(\);/);
});

test('adresse de rue : le point exact est cherché même quand la commune est connue (centre-ville)',()=>{
 assert.match(app,/rue\.length>3&&!!cle&&\(!cache\|\|!\['adresse','gps'\]\.includes\(cache\.precision\)\)&&\(c\.precision==='ville'\|\|c\.precision==='rue'\|\|c\.precision==='gps'\|\|centre\)/);
});

test('GPS plateforme = centre de commune : le point d’adresse officiel est préféré',()=>{
 const G=require('../geo.js');
 const m={origin_address:'25 route de la salle, 74960 Annecy, France',from_city:'Annecy',from_department:'74',origin:{lat:45.8992,lng:6.1294}};
 const v=G.trouverVille('Annecy','74');
 const centre=G.centreCommune({...m,origin:{lat:v.lat,lng:v.lng}},'origin',v.lat,v.lng);
 assert.equal(centre,true);
 G.POINTS[G.cleAdresse(m,'origin')]={lat:45.899618,lng:6.08768,precision:'adresse'};
 const c=G.coordonnees({...m,origin:{lat:v.lat,lng:v.lng}},'origin');
 assert.equal(c.precision,'adresse');assert.ok(Math.abs(c.lng-6.08768)<1e-6);
 delete G.POINTS[G.cleAdresse(m,'origin')];
});

test('fluidité : tuiles de carte chargées à l’affichage, cartes hors écran non dessinées',()=>{
 assert.match(hub,/IntersectionObserver/);
 assert.match(hub,/const loadTiles=\(\)=>/);
 assert.match(fs.readFileSync(path.join(__dirname,'..','style.css'),'utf8'),/\.cp-hub-card\{content-visibility:auto/);
});

test('parking P21 de Genève : la consigne ne s’affiche que sur la marche (sécurité, douane, contrat, pièce d’identité, taxi)',()=>{
 const H=require('../transport-mission-hub.js');
 assert.equal(H.nearP21({lat:46.237722,lon:6.117667}),true);
 assert.equal(H.nearP21({lat:46.2044,lon:6.1432}),false);
 assert.match(hub,/nearP21\(pt\(l\.toPoint\)\)\|\|nearP21\(pt\(l\.fromPoint\)\)/);
 assert.doesNotMatch(hub,/redirectP21/);
 assert.match(hub,/agent de sécurité puis la douane française/);
 assert.match(hub,/contrat de convoyage et une pièce d’identité/);
 assert.match(hub,/taxi devant l’aéroport/);
});

test('le bouton Train raté relance uniquement la jonction sans réinitialiser les autres directions',()=>{
 const click=app.slice(app.indexOf('missed.onclick='),app.indexOf("legacySources.Jonction.insertAdjacentElement"));
 assert.match(click,/startTransportHub\(true\)/);
 assert.doesNotMatch(click,/reopenTransport\(/);
 assert.match(app,/tasks\.splice\(0,tasks\.length,junction\)/);
 assert.match(app,/const resetLabels=tasks\.map\(t=>t\.label\)/);
 assert.match(app,/if\(onlyJonction\)\{junctionOverride=true;junctionHub\?\.dispose\(\)/);
});

test('recherche transport : progression et actualisation accessibles avant les cartes',()=>{
 assert.match(app,/hero\.after\(refreshTransport\)/);
 assert.match(app,/b\.bar=document\.createElement\('progress'\)/);
 assert.match(app,/Temps restant/);
 assert.match(app,/if\(!view\.done\)\{\s*afficherRecherche\(label,view\);/);
 assert.match(app,/performance\.now\(\)-dernierDefilement<250/);
});

test('navigation entre missions : réutilisation de la recherche active et remplacement du résultat enregistré',()=>{
 assert.match(app,/existingSearch\.attach\(panel,displayUpdate\)/);
 assert.match(app,/if\(!this\.pending\.size\)this\.dispose\(\)/);
 assert.ok(app.includes('const cachedViews=!onlyJonction&&stored?.views&&(!refresh||!!refreshLabel)?Object.fromEntries'));
 assert.match(app,/label!==refreshLabel/);
 assert.match(app,/search\.views\[label\]=\{\.\.\.view,savedAt\}/);
 assert.match(app,/02 · Jonction · Mission suivante/);
});

test('une grille déjà en cache ne masque pas l’actualisation de la jonction en cours',()=>{
 const {runInNewContext}=require('node:vm');
 const section=app.slice(app.indexOf('        const ownSearch=onlyJonction?null:'),
  app.indexOf('        for(const t of remainingTasks){',app.indexOf('        const ownSearch=onlyJonction?null:')));
 const updates=[];
 const panel={};
 const session={};
 const active={signature:'mission',session,updates:new Map(),createdAt:Date.now(),attach(owner,listener){
  assert.equal(owner,panel);
  listener('Jonction',{done:false,percent:40});
  this.listener=listener;
 }};
 const context={onlyJonction:false,refresh:false,signature:'mission',searchSignature:'mission',searchKey:'key',memoryKey:'key',
  transportSearches:new Map([['key',active]]),remainingTasks:[],attachedSearches:new Set(),transportHub:null,panel,
  activeDay:'2026-11-26',startDayLabels:day=>assert.equal(day,'2026-11-26'),
  bindCachedSearches:current=>assert.equal(current,session),
  displayUpdate:(label,view)=>updates.push({label,view})};
 assert.equal(runInNewContext('(function(){\n'+section+'\n})()',context),true);
 assert.equal(context.transportHub,session);
 assert.equal(context.attachedSearches.has(active),true);
 active.listener('Jonction',{done:true,percent:100});
 assert.deepEqual(updates,[
  {label:'Jonction',view:{done:false,percent:40}},
  {label:'Jonction',view:{done:true,percent:100}}
 ]);
});

// 30/11/2026 (Laurent : « rien ne s'affiche », fiche Annecy → Ambérieu-en-Bugey figée au clic sur
// « Visualisation des transports » jusqu'à recharger la page) : une recherche abandonnée en plein calcul
// (panel détruit pendant que des moteurs tournaient encore, ex. le rafraîchissement automatique du suivi
// GPS qui reconstruit toute la fiche) reste dans transportSearches sans jamais recevoir le moindre résultat
// (son attach() ne rejoue rien, updates est vide) ; elle ne doit donc plus être réutilisée telle quelle une
// fois trop ancienne (ici : vieille de plus de 3 min et toujours sans aucun résultat).
test('une recherche abandonnée (aucun résultat reçu, trop ancienne) n’est pas réutilisée telle quelle',()=>{
 const {runInNewContext}=require('node:vm');
 const section=app.slice(app.indexOf('        const ownSearch=onlyJonction?null:'),
  app.indexOf('        for(const t of remainingTasks){',app.indexOf('        const ownSearch=onlyJonction?null:')));
 const panel={};
 const session={};
 let attached=false;
 const stale={signature:'mission',session,updates:new Map(),createdAt:Date.now()-4*60000,
  attach(){attached=true;}};
 const context={onlyJonction:false,refresh:false,signature:'mission',searchSignature:'mission',searchKey:'key',memoryKey:'key',
  transportSearches:new Map([['key',stale]]),tasks:[],attachedSearches:new Set(),transportHub:null,panel,
  activeDay:'2026-11-26',startDayLabels:()=>{assert.fail('startDayLabels ne doit pas être appelé pour une recherche abandonnée');},
  displayUpdate:()=>{}};
 // tasks est vide ici (hors-sujet pour ce test) : le code retombe alors sur son propre
 // raccourci légitime « plus rien à chercher » (return true), qu'on ignore volontairement — seul compte
 // ici le fait que la recherche abandonnée n'a pas été ré-attachée (attach jamais appelé, attachedSearch
 // et transportHub restés à null).
 runInNewContext('(function(){\n'+section+'\n})()',context);
 assert.equal(attached,false);
 assert.equal(context.attachedSearches.size,0);
 assert.equal(context.transportHub,null);
});

 test('avant/après : le clic déclenche le recalcul ciblé des marches hors quota initial',()=>{
 assert.match(hub,/v\.searchExtra\(dir,boundary,\[\.\.\.moreState\.retained\.keys\(\)\],axis\)/);
 assert.match(hub,/await recalculateExtra\(label,extra,extraDeadline\)/);
 assert.match(hub,/relevant\(j\)&&!j\.computing/);
 assert.match(hub,/!j\.computing&&extraWalksComplete\(j,task\)/);
 assert.match(hub,/recalculateExtra:journey=>recalculateExtra\(label,journey\)/);
 assert.match(hub,/const result=await retryMissingWalks\(old,s\.task,bounded,fareFor,nearby\)/);
 assert.match(hub,/const pending=\{\.\.\.old,computing:true,feasible:false,scheduled:false\}/);
 });

 test('mission flexible sans début de livraison : retours estimatifs sur chaque jour possible',()=>{
 assert.match(app,/flexibleReturn&&deliveryStartFloor===null\?pDay0:dPlan/);
 assert.match(app,/const estimatedMs=pickupFloor\+\(knownDuration\?routeHours\*3600000:0\)\+2\*securityMarginMin\*60000/);
 assert.match(app,/convoyageSansPeageAVerifier:true,deadlineEstimated:true/);
 assert.match(app,/const deliveryLimit=Math.min\(Date.parse\(parisIso\(d,15,0\)\)/);
 });
test('un retour estimatif ciblé charge la durée routière de la mission',()=>{
 const from=app.indexOf('        const itineraireAller =');
 const to=app.indexOf('        const routes = panel.cpPickupRoutes',from);
 assert.ok(from>=0&&to>from);
 const calculate=new Function('scope','flexibleReturn','deliveryStartFloor',
  app.slice(from,to)+'return calculerDureeMission;');
 assert.equal(calculate('Retour@2026-12-03',true,null),true);
 assert.equal(calculate('Retour',true,null),true);
 assert.equal(calculate('Retour',true,Date.now()),false);
 assert.equal(calculate('Retour',false,null),false);
 assert.equal(calculate('Aller',false,null),true);
 assert.match(app,/calculerDureeMission && pickupDate/);
 assert.match(app,/attenteRoutes = \[calculerDureeMission \?/);
});

test('la recherche ciblée ne bascule pas vers un autre jour si le jour sélectionné est vide',()=>{
 const begin=app.indexOf('        if(scope&&!onlyJonction){');
 const end=app.indexOf('        if(!scope&&availableTransportDays',begin);
 assert.ok(begin>=0&&end>begin);
 const select=new Function('tasks','scope','onlyJonction','activeDay','transportDays',app.slice(begin,end)+'return tasks;');
 const days={Retour:'2026-12-04','Retour@2026-12-03':'2026-12-03'};
 const fourth={label:'Retour'}, third={label:'Retour@2026-12-03'};
 assert.deepEqual(select([fourth],'Retour',false,'2026-12-03',days),[]);
 assert.deepEqual(select([fourth,third],'Retour',false,'2026-12-03',days),[third]);
 assert.deepEqual(select([fourth,third],'Retour',false,null,days),[fourth]);
 assert.deepEqual(select([fourth,third],third.label,false,'2026-12-03',days),[third]);
});
test('une fiche flexible prépare Aller et Retour du jour choisi à l’ouverture',()=>{
 const begin=app.indexOf('        const chercherLesDeux =');
 const end=app.indexOf('        const individual=',begin);
 assert.ok(begin>=0&&end>begin);
 const scope=new Function('flexibleReturn','deliveryStartFloor','activeDay','apresPriseEnCharge','liveDelayPlan','onlyJonction','onlyLabel','refreshLabel','refresh','autoLabel',app.slice(begin,end)+'return scope;');
 assert.equal(scope(true,null,'2026-12-08',false,false,false,null,null,false,'Aller'),'');
 assert.equal(scope(true,null,'2026-12-08',false,false,false,'Retour',null,false,'Aller'),'Retour');
 assert.equal(scope(true,null,'2026-12-08',true,false,false,null,null,false,'Retour'),'Retour');
});
test('la sélection initiale garde un trajet du matin dans un créneau flexible',()=>{
 const H=require('../transport-mission-hub.js');
 const time=h=>'2026-12-08T'+h+':00+01:00';
 const ride=(i,dep,arr,slack)=>({departure:time(dep),arrival:time(arr),slackMinutes:slack,marginMinutes:5,durationMinutes:15,
  legs:[{kind:'bus',mode:'Bus',line:String(i),departure:time(dep),arrival:time(arr)}]});
 const morning=ride(1,'08:35','08:50',520);
 const afternoon=Array.from({length:8},(_,i)=>ride(i+2,'16:50','17:05',25));
 const selected=H.selectJourneyCards({task:{latestArrival:time('17:30'),windowKind:'arrival',windowStartMs:Date.parse(time('09:00'))},others:[...afternoon,morning]},null);
 assert.equal(selected.length,6);
 assert.ok(selected.includes(morning));
});

test('des cartes restaurées peuvent lancer Avant et Après sans recharger la liste',async()=>{
 const {createSession}=require('../transport-mission-hub.js');
 const calls=[];
 const session=createSession({
  tasks:[{label:'Aller',extraOnly:true,from:{lat:45.94,lon:6.07},to:{lat:45.90,lon:6.12},
   latestArrival:'2026-12-08T17:30:00+01:00',marginMinutes:5,serviceDay:'2026-12-08'}],
  providers:{bus:{name:'Bus',enabled:()=>true,run:async task=>{calls.push({arrival:task.latestArrival,departure:task.earliestDeparture});return [];}}}
 });
 try {
  session.start('Aller');
  assert.deepEqual(calls,[]);
  const view=session.view('Aller');
  const boundary=Date.parse('2026-12-08T15:00:00+01:00');
  await view.searchExtra('before',boundary,[]);
  await view.searchExtra('after',boundary,[]);
  await view.searchExtra('after',boundary+60*60*1000,['previous-journey']);
  await view.searchExtra('after',boundary+2*60*60*1000,['previous-journey','second-journey']);
  // Search earlier departures explicitly; the original mission constraints are evaluated on returned journeys.
  assert.deepEqual(calls,[{arrival:undefined,departure:'2026-12-08T12:59:59.999Z'},{arrival:undefined,departure:'2026-12-08T14:00:00.001Z'},{arrival:undefined,departure:'2026-12-08T15:00:00.001Z'},{arrival:undefined,departure:'2026-12-08T16:00:00.001Z'}]);
 } finally {session.dispose();}
});

 test('avant/après : conservation persistante de la liste étendue',()=>{
 assert.match(hub,/v\.onExtraRetained\?\.\(\[\.\.\.moreState\.retained\.values\(\)\]\)/);
 assert.match(hub,/Array\.isArray\(v\.extraRetained\)/);
 assert.match(app,/extraRetained:items/);
 assert.match(app,/saveTransportViews\(transportAccountKey,transportMissionKey,entry\)/);
 });

test('un car commun ne masque pas les trois correspondances TAC distinctes',()=>{
 const H=require('../transport-mission-hub.js');
 const time=h=>'2026-12-09T'+h+':00+01:00';
 const coach={kind:'transit',mode:'Bus',provider:'LEX',line:'LEX',departure:time('07:10'),arrival:time('08:10'),to:'Annemasse Gare',gtfsRaw:{tripId:'coach',networkId:'LEX'}};
 const make=(line,id,dep,arr,to)=>({legs:[coach,{kind:'transit',mode:'Bus',provider:'TAC',line,departure:time(dep),arrival:time(arr),to,gtfsRaw:{tripId:id,networkId:'TAC'}}]});
 const journeys=[make('T2','t2a','08:24','08:31','Résistance'),make('5','5a','08:25','08:33','Les Nants'),make('T2','t2b','08:36','08:43','Résistance')];
 assert.equal(new Set(journeys.map(H.boardingKey)).size,3);
 assert.equal(H.boardingKey(journeys[0]),H.boardingKey(JSON.parse(JSON.stringify(journeys[0]))));
});

// A prefetched panel can be CSS-hidden without its hidden attribute.
{
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname,'..','app.js'),'utf8');
  require('node:assert/strict').match(source,/if \(navigationVolontaire\) \{\s*existing\.style\.display = '';\s*existing\.scrollIntoView/);
}
