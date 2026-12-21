const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const app = fs.readFileSync(require.resolve('../app.js'), 'utf8');

test('GPS convoyage : position enregistrée pendant le déplacement, à cadence de 10 minutes', () => {
  assert.match(app, /SUIVI_CONVOYAGE_INTERVALLE_MS = 10 \* 60000/);
  assert.match(app, /function suiviConvoyageEnregistrer\(m, t, pos, ts\)/);
  assert.match(app, /suiviConvoyageEnregistrer\(m,t,pos,ts\)/);
  assert.match(app, /state\.status = 'en_route'/);
  assert.match(app, /state\.samples = .*slice\(-36\)/);
});

test('GPS convoyage : ETA routière toutes les 5 minutes et déclenchement à 15 minutes', () => {
  assert.match(app, /SUIVI_CONVOYAGE_ETA_INTERVALLE_MS = 5 \* 60000/);
  assert.match(app, /routes\.estimate\(/);
  assert.match(app, /minutes <= 15/);
  assert.match(app, /cp-livraison-approche/);
  assert.match(app, /etaDepartureAt/);
  assert.match(app, /function suiviConvoyageEtaMaj\(\)/);
  assert.match(app, /setTimeout\(suiviConvoyageEtaMaj,SUIVI_CONVOYAGE_ETA_INTERVALLE_MS\)/);
  assert.match(app, /Recalcule l'ETA avec la dernière position connue sans réveiller le GPS/);
});

test('Pont Android : service natif démarré, points et arrivées récupérés, arrêt explicite', () => {
  assert.match(app, /window\.CPNatif\.demarrerSuiviGps\(/);
  assert.match(app, /window\.CPNatif\.prendrePointsSuiviGps\(\)/);
  assert.match(app, /window\.CPNatif\.prendreArriveesSuiviGps\(\)/);
  assert.match(app, /window\.CPNatif\.arreterSuiviGps\(\)/);
});

test('Pré-calcul des transports : seuil T-15, panneau conservé masqué et minuteur nettoyé', () => {
  assert.match(app, /const transportPrefetchTimers = new Map\(\)/);
  assert.match(app, /!arriveeGps\(key\)&&!lireLocal\(SUIVI_CONVOYAGE_KEY,\{\}\)\[key\]\?\.approcheDeclencheeAt/);
  assert.match(app, /setInterval\(tickPrefetch, 30000\)/);
  assert.match(app, /prefetchPanel\.dataset\.cpPrefetched = 'true'/);
  assert.match(app, /prefetchPanel\.style\.display = 'none'/);
});

test('Actualisation indépendante : chaque section dispose de son bouton et ne relance que sa tâche', () => {
  assert.match(app, /Actualiser '\+key/);
  assert.match(app, /transportRefreshLabel=key/);
  assert.match(app, /startTransportHub\(false,key\)/);
  assert.match(app, /onlyLabel\|\|refreshLabel\|\|\(refresh\|\|chercherLesDeux\?'':autoLabel\)/);
  assert.match(app, /const cachedViews=!onlyJonction&&stored\?\.views&&\(!refresh\|\|!!refreshLabel\)/);
  assert.match(app, /const resetLabels=tasks\.map\(t=>t\.label\)/);
  assert.ok(app.includes('existingSearch.signature===searchSignature'));
});

test('Cache indépendant : les signatures Aller, Jonction et Retour sont persistées séparément', () => {
  assert.match(app, /const taskSignatures=Object\.fromEntries\(allTasks/);
  assert.match(app, /stored\.partSignatures\?\.\[label\]===taskSignatures\[label\]/);
  assert.ok(app.includes('partSignatures:{...latest?.partSignatures,'));
  assert.ok(app.includes('filter(k=>!search.views[k].cpCachedPreview)'));
  assert.ok(app.includes('map(k=>[k,taskSignatures[k]])'));
  assert.ok(app.includes('search.views[label]={...previous,cpCachedPreview:true}'));
  assert.ok(app.includes('!stored.views[label]?.cpCachedPreview'));
});


test('GPS T-15 : la recherche complète des transports se déclenche même après fermeture de la fiche', () => {
  assert.match(app, /document\.addEventListener\('cp-livraison-approche'/);
  assert.match(app, /function lancerPrefetchLivraison\(key\)/);
  assert.match(app, /missionTiming\(m\)\.key === key/);
  assert.match(app, /button\.click\(\)/);
  assert.match(app, /panel\.dataset\.cpPrefetched = 'true'/);
  assert.match(app, /\$\('feuille'\)\.hidden = true/);
  assert.match(app, /setInterval\(viderPrefetchLivraison, 30000\)/);
});


test('GPS convoyage : aucun réveil permanent hors mission, reprise à la prochaine fenêtre et cadence espacée', () => {
  assert.match(app, /function delaiAvantProchainSuivi\(now = Date\.now\(\)\)/);
  assert.match(app, /function actualiserSuiviApresSynchro\(\)/);
  assert.match(app, /actualiserSuiviApresSynchro\(\);/);
  assert.match(app, /if \(!echantillonDu \|\| suiviLectureEnCours\) return/);
  assert.match(app, /enableHighAccuracy: false, maximumAge: 0, timeout: 25000/);
  assert.match(app, /const echantillonDu = suiviDerniereLectureAt === 0 \|\| elapsed >= SUIVI_CONVOYAGE_INTERVALLE_MS/);
  assert.match(app, /missions\.length \? \(echantillonDu \? SUIVI_CONVOYAGE_INTERVALLE_MS : Math\.max\(1000,[\s\S]*: delaiAvantProchainSuivi\(\)/);
  assert.match(app, /SUIVI_CONVOYAGE_INTERVALLE_MS = 10 \* 60000/);
  assert.doesNotMatch(app, /navigator\.geolocation\.watchPosition/);
  assert.match(app, /!\['annulee','terminee','cancelled','canceled','completed'\]/);
});

test('Recherche sélective : l’heure dépassée seule ne termine jamais l’Aller', () => {
  const {runInNewContext}=require('node:vm');
  const start=app.indexOf("        const convoyage=lireLocal(SUIVI_CONVOYAGE_KEY,{})[missionKey];");
  const end=app.indexOf("        const individual=",start);
  assert.ok(start>0&&end>start);
  const select=overrides=>runInNewContext('(function(){'+app.slice(start,end)+';return scope;})()',{
    lireLocal:()=>({}), SUIVI_CONVOYAGE_KEY:'gps', missionKey:'m', m:{status:'acceptee',pickup_start:'2026-01-01'},
    arriveeGps:()=>null,next:null,liveDelayPlan:null,onlyJonction:false,onlyLabel:null,refresh:false,refreshLabel:null,
    flexibleReturn:false,deliveryStartFloor:null,activeDay:'2026-12-08',
    ...overrides
  });
  assert.equal(select({}), 'Aller');
  assert.equal(select({flexibleReturn:true}), '');
  assert.equal(select({flexibleReturn:true,onlyLabel:'Retour'}), 'Retour');
  assert.equal(select({lireLocal:()=>({m:{status:'prise_en_charge'}})}), 'Aller');
  assert.equal(select({lireLocal:()=>({m:{status:'en_route'}})}), 'Retour');
  assert.equal(select({lireLocal:()=>({m:{status:'en_route'}}),next:{}}), 'Jonction');
  assert.equal(select({arriveeGps:()=>({arrivee:'2026-12-01'}),next:{}}), 'Jonction');
  assert.equal(select({m:{status:'terminee'}}), 'Retour');
  assert.equal(select({refresh:true}), '');
  assert.equal(select({onlyLabel:'Retour',next:{}}), 'Retour');
  assert.equal(select({onlyJonction:true}), 'Jonction');
  assert.equal(select({liveDelayPlan:{},next:{}}), 'Jonction décalée');
});

test('Actualiser Retour utilise le GPS le jour de la mission même avant la livraison prévue',async()=>{
  const {runInNewContext}=require('node:vm');
  const from=app.indexOf('        const fetchLivePosition=async triggerButton=>{');
  const to=app.indexOf('        section.appendChild(refreshDirection);',from);
  assert.ok(from>=0&&to>from);
  const simulate=async(deliveryDate,hasGps=true,key='Retour',state='en_cours',next={},detected=null,kind='acceptee',selectedDay=deliveryDate.slice(0,10))=>{
    const calls=[];
    const button={dataset:{},disabled:false};
    const route=key==='Aller'?'Domicile → Adresse de prise en charge'
      :key==='Jonction'?(next?'Adresse de livraison → Adresse de la mission suivante':'Aucune prochaine mission prévue')
      :'Adresse de livraison → Domicile';
    const context={
      refreshDirection:button,panel:{isConnected:true},Date,deliveryDate,route,
      parisServiceDay:value=>value.slice(0,10),activeDay:selectedDay,key,next,m:{status:'acceptee',kind},
      deliveryStartFloor:Date.parse(deliveryDate),missionTiming:()=>({key:'mission',deadline:new Date(Date.parse(deliveryDate)+3600000).toISOString()}),to:'Adresse de livraison',
      missionEnCours:()=>null,missionForPlanning:m=>m,window:{CPAgenda:{etat:()=>state}},
      junctionOverride:false,junctionHub:null,from:'Adresse de prise en charge',nextOrigin:'Adresse de la mission suivante',
      arriveeGps:()=>detected?{arrivee:detected}:null,transportMissionKey:'mission',transportDestinations:{[key]:{}},
      hubHosts:{[key]:{remove:()=>calls.push('cache masqué')}},
      pendingViews:{},lastViews:{},masquerRecherche:()=>{},path:{},home:'Domicile',livePositions:{},bt:button,
      livePositionFor:()=>null,pickupDate:deliveryDate,lireLocal:()=>({}),SUIVI_CONVOYAGE_KEY:'suivi',
      liveReroutePosition:null,liveDelayPlan:null,liveRerouteStatus:null,
      navigator:hasGps?{geolocation:{getCurrentPosition:(success,error,options)=>{
        assert.equal(options.maximumAge,0);
        assert.equal(options.timeout,15000);
        calls.push('GPS');
        success({coords:{latitude:46.37,longitude:6.48,accuracy:10}});
      }}}:{},
      origineTransportManque:async(lat,lon)=>({lat,lon,address:'Position réelle',city:''}),
      $:()=>({hidden:false}),startTransportHub:(...args)=>calls.push(args)
    };
    runInNewContext(app.slice(from,to),context);
    const pressedAt=Date.now();
    await button.onclick();
    return {calls,context,pressedAt};
  };
  const live=await simulate(new Date(Date.now()-60000).toISOString());
  assert.deepEqual(live.calls,['GPS','cache masqué',[false,'Retour']]);
  assert.equal(live.context.livePositions.Retour.lat,46.37);
  assert.ok(Date.parse(live.context.livePositions.Retour.earliest)>=live.pressedAt);
  assert.match(live.context.path.textContent,/Position réelle → Domicile/);
  const future=await simulate(new Date(Date.now()+86400000).toISOString());
  assert.deepEqual(future.calls,[[false,'Retour']]);
  assert.equal(future.context.livePositions.Retour,undefined);
  assert.equal(future.context.path.textContent,'Adresse de livraison → Domicile');
  // 21/12/2026 (Laurent, confirmé) : un GPS indisponible pendant la fenêtre de livraison ne bloque plus
  // la recherche — elle relance quand même depuis l'adresse prévue, avec un message explicite.
  const noGps=await simulate(new Date(Date.now()-60000).toISOString(),false);
  assert.deepEqual(noGps.calls,[[false,'Retour']]);
  assert.equal(noGps.context.livePositions.Retour,undefined);
  assert.match(noGps.context.path.textContent,/GPS indisponible/);
  assert.match(noGps.context.path.textContent,/Adresse de livraison → Domicile/);
  // 21/12/2026 : hors de la fenêtre de livraison (trop tôt ou trop tard), Retour ne doit plus
  // jamais déclencher le GPS sans arrivée détectée, quel que soit l'onglet (activeDay) affiché.
  const past=await simulate(new Date(Date.now()-7200000).toISOString());
  assert.deepEqual(past.calls,[[false,'Retour']]);
  assert.equal(past.context.livePositions.Retour,undefined);
  const early=await simulate(new Date(Date.now()+3600000).toISOString());
  assert.deepEqual(early.calls,[[false,'Retour']]);
  assert.equal(early.context.livePositions.Retour,undefined);
  const detected=await simulate(new Date(Date.now()-7200000).toISOString(),true,'Retour','en_cours',{},new Date(Date.now()-1000).toISOString());
  assert.deepEqual(detected.calls,['GPS','cache masqué',[false,'Retour']]);
  const deliveredEarly=await simulate(new Date(Date.now()+86400000).toISOString(),true,'Retour','terminee',{},new Date().toISOString());
  assert.deepEqual(deliveredEarly.calls,['GPS','cache masqué',[false,'Retour']]);
  assert.ok(Date.parse(deliveredEarly.context.livePositions.Retour.earliest)>=deliveredEarly.pressedAt);
  const available=await simulate(new Date(Date.now()-60000).toISOString(),true,'Retour','en_cours',{},null,'disponible');
  assert.deepEqual(available.calls,[[false,'Retour']]);
  for(const [key,destination] of [['Aller','Adresse de prise en charge'],['Jonction','Adresse de la mission suivante']]){
    const during=await simulate(new Date(Date.now()+3600000).toISOString(),true,key);
    assert.deepEqual(during.calls,['GPS','cache masqué',[false,key]]);
    assert.equal(during.context.livePositions[key].lat,46.37);
    assert.equal(during.context.path.textContent,'Position réelle → '+destination);
    const upcoming=await simulate(new Date(Date.now()+86400000).toISOString(),true,key,'a_venir');
    assert.deepEqual(upcoming.calls,[[false,key]]);
  }
  const tomorrow=new Date(Date.now()+86400000).toISOString().slice(0,10);
  const nextDay=await simulate(new Date().toISOString(),true,'Jonction','terminee',{},null,'acceptee',tomorrow);
  assert.deepEqual(nextDay.calls,['GPS','cache masqué',[false,'Jonction']]);
  const noNext=await simulate(new Date(Date.now()+3600000).toISOString(),true,'Jonction','en_cours',null);
  assert.deepEqual(noNext.calls,[]);
});


test('Transport panel: manual reopening recreates a stopped session but preserves active prefetch',()=>{
  const {runInNewContext}=require('node:vm');
  const start=app.indexOf('      const navigationVolontaire = event?.isTrusted === true;');
  const end=app.indexOf("      const panel = document.createElement('section');",start);
  assert.ok(start>=0&&end>start);
  const simulate=(trusted,stopped)=>{
    const calls=[];
    const existing={hidden:false,dataset:{cpSessionStopped:String(stopped)},style:{display:'none'},scrollIntoView:()=>calls.push('scroll'),remove:()=>calls.push('remove')};
    runInNewContext('(function(){'+app.slice(start,end)+';calls.push("recreate");})()', {event:{isTrusted:trusted},$:()=>existing,stopGTFSTransports:()=>calls.push('stop'),calls});
    return calls;
  };
  assert.deepEqual(simulate(true,true),['stop','remove','recreate']);
  assert.deepEqual(simulate(true,false),['scroll']);
  assert.deepEqual(simulate(false,true),[]);
  assert.match(app,/panel\.dataset\.cpSessionStopped = 'true';/);
});

test('Live GPS tasks discard planned windows but preserve future junction deadline',()=>{
  const {runInNewContext}=require('node:vm');
  const start=app.indexOf('        for(const [label,position] of Object.entries(livePositions)){');
  const end=app.indexOf('        const allTasks=tasks.slice();',start);
  assert.ok(start>=0&&end>start);
  const now='2026-12-10T09:00:00Z', deadline='2026-12-10T15:00:00Z';
  const base={label:'Jonction',latestArrival:deadline,windowKind:'arrival',windowStartMs:Date.parse(deadline)-60000,windowEndMs:Date.parse(deadline),approximateTo:false};
  const tasks=[base];
  runInNewContext(app.slice(start,end),{tasks,livePositions:{Jonction:{lat:48.7,lon:2.4,earliest:now}},onlyJonction:false});
  assert.equal(tasks[0].earliestDeparture,now);
  assert.equal(tasks[0].latestArrival,deadline);
  assert.equal(tasks[0].from.lat,48.7);
  assert.equal(tasks[0].liveGps,true);
  for(const key of ['windowKind','windowStartMs','windowEndMs'])assert.equal(key in tasks[0],false);
});

test('Reverse geocoding preserves city without a street and keeps measured GPS',async()=>{
  const {runInNewContext}=require('node:vm');
  const start=app.indexOf('      const origineTransportManque=async(lat,lon)=>{');
  const end=app.indexOf('      const requestLiveReroute=',start);
  assert.ok(start>=0&&end>start);
  for(const point of [{type:'municipality',city:'Nanterre',label:'Nanterre'},{type:'street',city:'Nanterre',label:'Rue test'},null]){
    const resolve=runInNewContext(app.slice(start,end)+'\norigineTransportManque',{AbortSignal,fetch:async()=>({ok:true,json:async()=>({features:point?[{properties:point}]:[]})})});
    const p=await resolve(48.89,2.2);
    assert.equal(p.lat,48.89);assert.equal(p.lon,2.2);
    assert.equal(p.city,point?.city||'');
    assert.match(p.address,point?.type==='street'?/Rue test/:/^GPS /);
  }
});

test('Prise en charge : nouvelle position, échec temporaire et limite de livraison', async () => {
  const {runInNewContext}=require('node:vm');
  let now=0, calls=0;
  const mission={origin:{lat:45,lng:6,precision:'ville'},destination:{lat:46,lng:5,precision:'gps'},
    pickup_end:'2026-01-05T11:00:00Z',delivery_end:'2026-01-05T16:00:00Z'};
  const ctx={G:{coordonnees:(m,side)=>m[side]},Date:class extends Date {static now(){return now}},
    avantRouteSansPeage:async()=>{if(++calls<3)throw Error('offline');return 5.5}};
  runInNewContext(app.slice(app.indexOf('function preparerRoutePriseEnCharge('),
    app.indexOf('async function actualiserAvantsSansPeage(')),ctx);
  const routes=new Map();
  const refresh=async()=>{
    ctx.preparerRoutePriseEnCharge(routes,mission);
    await routes.get(mission).promise;
    return ctx.limitePriseEnChargeSansPeage(mission,'2026-01-05T10:00:00Z',routes.get(mission).valeur);
  };
  assert.equal((await refresh()).dureeAConfirmer,true);
  await refresh();
  assert.equal(calls,1);
  mission.origin.precision='gps';
  await refresh();
  assert.equal(calls,2);
  now=60001;
  assert.equal((await refresh()).iso,'2026-01-05T10:30:00.000Z');
  await refresh();
  assert.equal(calls,3);
  mission.destination.lng=5.1;
  await refresh();
  assert.equal(calls,4);
});
