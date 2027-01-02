'use strict';
// Exécuté DANS la page (copie locale de l'application) : mêmes filtres et mêmes moteurs que le téléphone.
// Aucune clé secrète n'arrive ici : les appels au relais sont interceptés et faits par Node.

// Missions disponibles Hiflow / DriiveMe qui passent les filtres du convoyeur.
window.__prixFiltrer = async function ({ missions, reglages, home }) {
  const G = window.CPGeo, FI = window.CPFiltres, C = window.CPCalc;
  let l = FI.francais(missions);
  const zones = reglages.filtre_zones || [];
  if (zones.length) l = G.filtrer(l, zones, Number(reglages.filtre_rayon_km) || 0);
  const plus = reglages.filtre_plus || {};
  l = FI.appliquer(l, plus, m => C.dureeEstimee(m).heures);
  const max = Number(reglages.filtre_pos_max_km) || 0;
  if (max > 0) l = l.filter(m => { const c = G.coordonnees(m, 'origin'); return !c || c.precision === 'departement' || G.volOiseauKm(home, c) <= max; });
  return l.map(m => m.platform + '|' + m.external_id);
};

// Diagnostic reasons are fixed labels, never station names or addresses.
function mappyEligibility(j,Hub){
 const legs=j?.legs||[],price=j?.price;
 if(!legs.some(l=>Hub.isSncfLeg(l)))return {reason:legs.some(l=>l.mode==='Train')?'otherRail':'noRail',priority:0};
 if(!price)return {reason:'noPriceRecord',priority:0};
 if(['verified','free','plafond'].includes(price.status))return {reason:'alreadyPriced',priority:0};
 if(legs.some(l=>l.aChoisir))return {reason:'unresolvedLeg',priority:0};
 const fares=legs.map((_,i)=>price.legFares?.[i]||null);
 if(fares.some(f=>f?.aConfirmer))return {reason:'fareToConfirm',priority:0};
 if(Object.keys(price.amounts||{}).some(c=>c!=='EUR'))return {reason:'otherCurrency',priority:0};
 const missing=legs.map((l,i)=>i).filter(i=>!['walk','scooter'].includes(legs[i].kind)&&!fares[i]);
 const chains=[...Hub.terChains(legs,Hub.isSncfLeg).values()];
 const eligible=chains.filter(c=>c.indexes.every(i=>missing.includes(i)));
 if(!eligible.length)return {reason:'noCompleteUnpricedRailChain',priority:0};
 const complete=eligible.map(c=>Hub.mappyChainLeg(legs,c)).filter(Boolean);
 if(!complete.length)return {reason:'chainDiscontinuousOrUnordered',priority:0};
 const dated=complete.filter(l=>Hub.mappyQuoteKey(l));
 const valid=dated.filter(l=>!l.mappyObservationOnly||l.connections<=1);
 // Same-day through fares first; across Paris midnight search only valid,
 // distinct train tickets dated independently, never a fabricated through fare.
 if(valid.some(l=>l.connections===0&&!l.mappyObservationOnly))return {reason:'directEligible',priority:2};
 if(valid.some(l=>!l.mappyObservationOnly))return {reason:'connectionEligible',priority:1};
 if(eligible.some(c=>Hub.mappySplitLegs(legs,c)))return {reason:'splitEligible',priority:0.75};
 if(!dated.length)return {reason:'invalidRailIdentityOrTimes',priority:0};
 if(!valid.length&&eligible.some(c=>Hub.mappyCoachObservationLegs(legs,c).length))return {reason:'coachMultiLegObservationEligible',priority:0.25};
 if(!valid.length)return {reason:'coachMultiTransferUnsupported',priority:0};
 return {reason:'coachObservationEligible',priority:0.5};
}

// Plan across every direction, before spending any of the fare budget.
// Direct rail prices first, then through or split tickets, and only then
// diagnostic coach observations. Equal priorities alternate by direction.
function mappyCandidatePlan(groups,diagnostic){
 const plan=groups.flatMap((g,groupIndex)=>{
  const sorted=diagnostic?g.candidates.filter(x=>x.priority>0).sort((a,b)=>b.priority-a.priority):g.candidates;
  const rankByPriority=new Map();
  return sorted.slice(0,15).map(x=>{
   const rank=rankByPriority.get(x.priority)||0;
   rankByPriority.set(x.priority,rank+1);
   return {...x,cote:g.cote,groupIndex,rank};
  });
 });
 return diagnostic?plan.sort((a,b)=>b.priority-a.priority||a.rank-b.rank||a.groupIndex-b.groupIndex):plan;
}

// A new Mappy candidate must pass the real hub's itinerary checks before
// its exact rail ticket can enter a mission's profitability calculation.
function mappyRouteUsable(j,task,walkKm,Hub){
 if(!j||(!j.feasible&&!j.scheduled)||j.computing||j.latenessMinutes>0||task.approximateEndpoint||!['gps','adresse'].includes(task.fromPrecision)||!['gps','adresse'].includes(task.toPrecision))return false;
 const a=Hub.pt(j.legs?.[0]?.fromPoint),b=Hub.pt(j.legs?.at(-1)?.toPoint);
 if(!a||!b||Hub.meters(a,task.from)>1||Hub.meters(b,task.to)>1)return false;
 const limit=(Number.isFinite(Number(walkKm))&&walkKm!=null&&Number(walkKm)>=0?Number(walkKm):3)*1000;
 if(!Number.isFinite(j.walkMeters)||j.walkMeters<0||j.walkMeters>limit)return false;
 if((j.legs||[]).some(l=>l.kind==='walk'&&(!Number.isFinite(l.distanceMeters)||l.distanceMeters<0||l.gpsEndpointsMatched!==true||/vol d.oiseau/i.test(l.walkSource||''))))return false;
 const earliest=Date.parse(task.earliestDeparture||''),latest=Date.parse(task.latestArrival||'');
 if(!Number.isFinite(Date.parse(j.departure))||!Number.isFinite(Date.parse(j.arrival)))return false;
 if(Number.isFinite(earliest)&&Date.parse(j.departure)<earliest)return false;
 if(Number.isFinite(latest)&&Date.parse(j.arrival)+Math.max(0,Number(j.marginMinutes)||0,Number(task.marginMinutes)||0)*60000>latest)return false;
 return true;
}
// Aller (domicile → prise en charge) et retour (livraison → domicile) d'une mission, avec le moins cher des prix connus.
window.__prixChercher = async function ({ mission: m, nextMission, onlyJunction = false, home, carte, cartes, marche, trottinette, mappySeul = false, mappyRouteActif = false, missionBudgetMs=200000 }) {
  const G = window.CPGeo, C = window.CPCalc, Hub = window.CPTransportHub;
  // Return completed results before the worker's deadline. A shortened
  // read-only diagnostic slot must also respect its actual allocated time.
  const stopAt=Date.now()+Math.max(mappySeul?125000:185000,Math.min(345000,Number(missionBudgetMs)-15000||185000));
  const remaining=()=>Math.max(0,stopAt-Date.now());
  const within=async (work,cap)=>{
    const budget=Math.min(cap,remaining());if(budget<=0)return null;
    let timer;try{return await Promise.race([Promise.resolve().then(work).catch(()=>null),new Promise(resolve=>{timer=setTimeout(()=>resolve(null),budget);})]);}finally{clearTimeout(timer);}
  };
  window.CP_CARTE_SNCF = () => carte;
  window.CP_CARTES_SNCF = day => Hub.activeSncfCardCodes(cartes,day);
  let mappyUnavailable = false;
  const mappyDiag={};
  const countMappy=k=>{if(mappySeul)mappyDiag[k]=(mappyDiag[k]||0)+1;};
  const mappyQuotes=new Map(), mappyRequests=new Map(), mappyRailOffers=new Map(),mappyObservations=new Map(),pendingObservations=new Map();
  const recordObservation=(localKey,cote)=>{const o=pendingObservations.get(localKey);if(o&&['aller','retour','jonction'].includes(cote)&&mappyObservations.size<12)mappyObservations.set(cote+'|'+o.key,{...o,cote});};
  const railKey=leg=>{const key=Hub.mappyQuoteKey(leg);return key?JSON.stringify([key,Hub.pt(leg.fromPoint),Hub.pt(leg.toPoint),leg.mappyObservationOnly===true]):null;};
  const quoteMappyLeg = async (leg,coteObservation=null,quoteDeadline=stopAt) => {
    countMappy('quoteInvocations');
    const observationOnly=leg.mappyObservationOnly===true;
    if(observationOnly){if(![0,1].includes(leg.connections)||!Hub.isSncfLeg(leg)){countMappy('quoteNotRail');return null;}countMappy('quoteCoachObservation');}
    else if(leg.mode!=='Train'){countMappy('quoteNotRail');return null;}
    const parts = value => {
      const d=new Date(value);if(!Number.isFinite(d.getTime()))return null;
      const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(d).map(x=>[x.type,x.value]));
      return {date:p.year+'-'+p.month+'-'+p.day,time:p.hour+':'+p.minute};
    };
    const dep=parts(leg.departure),arr=parts(leg.arrival),key=Hub.mappyQuoteKey(leg);
    const session=window.CP_SESSION_RELAIS?.();
    if(!key||!leg.from||!leg.to){countMappy('quoteInvalidIdentity');return null;}
    if(!dep||!arr||dep.date!==arr.date){countMappy('quoteInvalidDate');return null;}
    if(!session?.url){countMappy('quoteNoRelay');return null;}
    // These are the rail leg's public station points, not task endpoints or
    // mission addresses. They stay inside the intercepted server relay.
    const originPoint=Hub.pt(leg.fromPoint),destinationPoint=Hub.pt(leg.toPoint);
    const localKey=railKey(leg);
    if(!observationOnly&&mappyQuotes.has(localKey)){countMappy('quoteCacheHits');return mappyQuotes.get(localKey);}
    if(mappyRequests.has(localKey)){countMappy('quoteDeduplicated');return mappyRequests.get(localKey).then(q=>{recordObservation(localKey,coteObservation);return q;});}
    const direct=mappyRailOffers.get(localKey),now=Date.now();
    if(!observationOnly&&Hub.validMappyQuote(direct)&&Number.isFinite(direct.observedAt)&&direct.observedAt<=now&&now-direct.observedAt<3*3600000){
      const record={key,cents:direct.cents,source:'mappy',cardCode:null,observedAt:direct.observedAt};
      countMappy('directQuoteUsed');mappyQuotes.set(localKey,record);return record;
    }
    if (mappyUnavailable){countMappy('relayUnavailable');return null;}
    const timeLeft=quoteDeadline-Date.now();
    if(timeLeft<1000){countMappy('quoteDeadlineReached');return null;}
    const budgetMs=timeLeft<25000?0:Math.min(90000,timeLeft);
    if(!budgetMs)countMappy('quoteCacheOnly');
    const promise=(async()=>{
      try{
        countMappy('quoteFetches');
        const response=await fetch(session.url+'/functions/v1/mappy-train',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({origin:leg.from,destination:leg.to,originPoint,destinationPoint,date:dep.date,time:dep.time,observationOnly,budgetMs,train:{departure:dep.date+'-'+dep.time.replace(':','-'),arrivalTime:arr.time,connections:Number.isSafeInteger(leg.connections)?leg.connections:0,via:leg.via||[]}})});
        if ([403,404,501].includes(response.status)) mappyUnavailable = true;
        const payload=response.ok?await response.json():{},quote=payload.quote,o=payload.observation;
        if(observationOnly||!Hub.validMappyQuote(quote)){
          if(o?.kind==='mappy_timetable_observation'&&o.priceVerified===false&&Number.isSafeInteger(o.observedCents)&&o.observedCents>0&&Number.isFinite(o.observedAt)&&o.observedAt<=Date.now()&&Date.now()-o.observedAt<3*3600000&&o.date===dep.date&&o.departure===dep.time&&o.arrival===arr.time&&['direct_timetable','correlated_unique','ambiguous'].includes(o.viaStatus)&&((o.viaStatus==='direct_timetable'&&observationOnly&&leg.connections===0&&o.requestedVia===null&&o.modeUnconfirmed===true)||(o.viaStatus!=='direct_timetable'&&leg.connections===1&&typeof o.requestedVia==='string'))&&mappyObservations.size<12){
            // Store separately; never insert into mappyQuotes or the fare total.
            const canonicalKey=Hub.mappyQuoteKey({...leg,from:o.origin,to:o.destination,via:o.viaStatus==='direct_timetable'?[]:[o.requestedVia]});
            if(canonicalKey&&pendingObservations.size<12)pendingObservations.set(localKey,{...o,key:canonicalKey});
            countMappy('quoteTimetableObservation');
          }
          countMappy('quoteNoMatch');return null;
        }
        countMappy('quoteVerified');
        const now=Date.now(),observedAt=Number.isFinite(quote.observedAt)?quote.observedAt:now;
        if(observedAt>now||now-observedAt>=3*3600000){countMappy('quoteExpired');return null;}
        // A generic station label (e.g. "Gare SNCF") is not a safe shared
        // fare key. Persist the canonical names only after UIC validation.
        const storedKey=quote.pointResolved?Hub.mappyQuoteKey({...leg,from:quote.canonicalOrigin,to:quote.canonicalDestination}):key;
        if(!storedKey){countMappy('quoteInvalidCanonicalKey');return null;}
        const record={key:storedKey,cents:quote.cents,source:'mappy',cardCode:null,observedAt,...(quote.pointResolved&&!quote.shareableCanonical?{localOnly:true}:{})};
        mappyQuotes.set(localKey,record);return record;
      }catch(_){countMappy('quoteFetchError');return null;}
    })();
    mappyRequests.set(localKey,promise);return promise.then(q=>{
      recordObservation(localKey,coteObservation);
      if(!budgetMs&&!q&&!pendingObservations.has(localKey)&&mappyRequests.get(localKey)===promise)mappyRequests.delete(localKey);
      return q;
    });
  };
  // Standalone bridge/phone-compatible entry; candidate work below passes a
  // scoped quote callback so late work cannot inherit another direction.
  window.CP_MAPPY_QUOTE = leg=>quoteMappyLeg(leg);
  for (const cote of ['origin', 'destination']) {
    try { const r = await G.chercherPoint(m, cote, u => fetch(u)); if (r && r.trouve) G.POINTS[r.cle] = r.point; } catch (_) { }
  }
  const o = G.coordonnees(m, 'origin'), d = G.coordonnees(m, 'destination');
  const pt = p => ({ lat: Number(p.lat), lon: Number(p.lon ?? p.lng) }), exact = p => ['gps', 'adresse'].includes(p?.precision);
  const sur = p => p && p.precision !== 'departement';
  const debut = Date.parse(m.pickup_start || ''), lieu = c => [m[c]?.street, m[c]?.city].filter(Boolean).join(', ') || (c === 'origin' ? m.from_city : m.to_city);
  const tasks = [], res = { cherche: [], ...(mappySeul?{mappyDiag}:{}) };
  const km = (a, b) => G.routeKm(a, b);
  if (!onlyJunction && sur(o)) {
    if (km(home, o) === 0 && exact(home) && exact(o)) { res.aller = { prix: 0, minutes: 0, lignes: ['sur place'], plafond: false, statutTarif: 'free', walkMeters: 0 }; res.cherche.push('aller'); }
    else tasks.push({ label: 'Aller', from: pt(home), to: pt(o), marginMinutes: 15, exactTarget: exact(o), approximateEndpoint: !exact(o), fromName: 'Domicile', toName: lieu('origin'),
      latestArrival: new Date(Date.parse(m.pickup_end || '') || debut).toISOString(),
      // Comme dans la fiche : créneau de prise en charge visé, et départ la veille quand le jour même ne suffit pas.
      ...(Date.parse(m.pickup_end || '') > debut ? { windowKind: 'arrival', windowStartMs: debut, windowEndMs: Date.parse(m.pickup_end) - 900000 } : {}),
      ...G.departVeille(pt(home), pt(o), new Date(Date.parse(m.pickup_end || '') || debut).toISOString(), 15) });
  }
  if (!onlyJunction && sur(d)) {
    if (km(d, home) === 0 && exact(home) && exact(d)) { res.retour = { prix: 0, minutes: 0, lignes: ['sur place'], plafond: false, statutTarif: 'free', walkMeters: 0 }; res.cherche.push('retour'); }
    else tasks.push({ label: 'Retour', from: pt(d), to: pt(home), marginMinutes: 5, approximateEndpoint: !exact(d), fromName: lieu('destination'), toName: 'Domicile',
      earliestDeparture: new Date(C.finMission(m)).toISOString() });
  }
  if (nextMission && sur(d)) {
    try {
      const r = await G.chercherPoint(nextMission, 'origin', u => fetch(u));
      if (r && r.trouve) G.POINTS[r.cle] = r.point;
    } catch (_) {}
    const target = G.coordonnees(nextMission, 'origin');
    const start = C.finMission(m), end = Date.parse(nextMission.pickup_end || nextMission.pickup_start || '');
    if (sur(target) && Number.isFinite(Number(start)) && Number.isFinite(end) && end - Number(start) >= 900000) {
      const jourParis = value => new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Paris'}).format(new Date(value));
      const multiDay = jourParis(start) !== jourParis(end);
      tasks.push({label:'Jonction',...(multiDay?{multiDay:true,maxEarlyArrivalMinutes:Math.ceil((end-Number(start))/60000)}:{}),from:pt(d),to:pt(target),marginMinutes:15,exactTarget:exact(target),approximateEndpoint:!exact(target),fromName:lieu('destination'),toName:[nextMission.origin?.street,nextMission.origin?.city].filter(Boolean).join(', ') || nextMission.from_city,earliestDeparture:new Date(start).toISOString(),latestArrival:new Date(end).toISOString()});
    }
  }
  if (!tasks.length){countMappy('noTask');return res;}
  if(mappySeul&&mappyRouteActif)for(const t of tasks){
    t.fromPrecision=t.label==='Aller'?home?.precision:d?.precision;
    t.toPrecision=t.label==='Aller'?o?.precision:t.label==='Retour'?home?.precision:G.coordonnees(nextMission,'origin')?.precision;
  }
  const vues = new Map();
  let router = null;
  try { router = Hub.cachedRouter(window.CPTransportWalking?.createRouter({ fetcher: fetch.bind(window), maxRequests: 60, intervalMs: 1100 }), {}); } catch (_) { }
  const lancer = liste => new Promise(fin => {
    if(!remaining()){fin();return;}
    let timer,fini=false;
    const finir=()=>{if(fini)return;fini=true;clearTimeout(timer);session.dispose();fin();};
    const providers=Hub.makeProviders(window,{fetcher:fetch.bind(window),regionalEndpoint:window.CP_REGIONAL_ROUTING_ENDPOINT,nationalGTFSResources:window.CP_NATIONAL_GTFS_RESOURCES||{}});
    // One bounded, public-station search per direction in this diagnostic.
    // The usual Hub enrichment/ranking still calculates actual walking,
    // validates all time margins and rejects excessive cumulative walking.
    const directStarted=new Set();
    if(mappySeul&&mappyRouteActif)providers.mappyRail={name:'SNCF · Mappy',timeoutMs:80000,
      enabled:t=>!!Hub.pt(t.from)&&!!Hub.pt(t.to),
      run:async(t,signal)=>{
        if(directStarted.has(t.label))return [];
        directStarted.add(t.label);
        const w=Hub.queryWindow(t),relay=window.CP_SESSION_RELAIS?.();
        if(!w||!relay?.url||signal?.aborted)return [];
        const budgetMs=Math.max(0,Math.min(75000,remaining()-14000));
        if(budgetMs<20000)return [];
        countMappy('directProviderRequests');
        try{
          const r=await fetch(relay.url+'/functions/v1/mappy-rail-search',{method:'POST',signal,headers:{'content-type':'application/json'},
            body:JSON.stringify({from:Hub.pt(t.from),to:Hub.pt(t.to),when:w.when,arriveBy:w.arriveBy,earliestDeparture:t.earliestDeparture,budgetMs})});
          if(!r.ok||signal?.aborted)return [];
          const payload=await r.json(),journeys=[];
          for(const row of Array.isArray(payload.candidates)?payload.candidates:[]){
            const j=row.journey,l=j?.legs?.length===1?j.legs[0]:null;
            const key=l?.mode==='Train'&&Hub.isSncfLeg(l)?railKey({...l,connections:0,via:[]}):null;
            if(!key||!Hub.validMappyQuote(row.quote)||!Number.isFinite(row.quote.observedAt))continue;
            mappyRailOffers.set(key,row.quote);
            countMappy('directProviderCandidates');journeys.push(j);
          }
          return journeys;
        }catch(_){countMappy('directProviderFetchError');return [];}
      }};
    const session = Hub.createSession({ tasks: liste, router, fareFor: leg => window.CPTransportFareGrids?.fareFor(leg) || null, walkMaxKm: Number.isFinite(Number(marche)) && marche != null && Number(marche) >= 0 ? Number(marche) : 3, scooter: trottinette || null, timeoutMs: 35000,
      providers,
      onUpdate: (label, v) => { vues.set(label, v); if (liste.every(t => vues.get(t.label)?.done)) setTimeout(finir, 0); } });
    timer=setTimeout(finir,Math.min(90000,remaining()));
    for (const t of liste) session.start(t.label);
  });
  await lancer(tasks);
  // Aller lointain sans aucun trajet le jour même : on cherche aussi un départ la veille.
  const aller = tasks.find(t => t.label === 'Aller');
  let veille = !!aller?.multiDay;
  if (remaining()>25000 && aller && !veille && km(home, o) > 150 && !Hub.trajetsEnregistres(vues.get('Aller') || {}).length) {
    // La veille à 05:00 (heure de Paris).
    const jour = new Date(Date.parse(aller.latestArrival) - 86400000);
    const d0 = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(jour);
    const midi = new Date(d0 + 'T12:00:00Z'), h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit' }).format(midi));
    vues.delete('Aller');
    await lancer([{ ...aller, earliestDeparture: new Date(midi.getTime() - (h - 5) * 3600000).toISOString(), multiDay: true, maxEarlyArrivalMinutes: 1800, siteCloseMinutes: undefined }]);
    veille = true;
  }
  const groups=[];
  for (const t of tasks) {
    const cote = t.label.toLowerCase(), v = vues.get(t.label), all = v ? Hub.trajetsEnregistres(v) : [];
    const trajets=all.filter(j=>{
      const direct=j.source==='SNCF · Mappy'||j.sources?.includes('SNCF · Mappy');
      if(!mappyRouteActif||!direct)return true;
      if(mappyRouteUsable(j,t,marche,Hub))return true;
      countMappy('directProviderRejected');return false;
    });
    const candidats=trajets.filter(j => j.price?.tarif2026 === true || !['verified', 'free', 'plafond'].includes(j.price?.status));
    const scores=new Map();
    if(mappySeul)for(const j of trajets){
      countMappy('journeys');
      if(j.source==='SNCF · Mappy'||j.sources?.includes('SNCF · Mappy'))countMappy('directProviderJourneyAccepted');
      const info=mappyEligibility(j,Hub);countMappy(info.reason);scores.set(j,info.priority);
    }
    groups.push({t,cote,v,trajets,candidates:candidats.map(j=>({j,priority:scores.get(j)||0}))});
  }
  for(const {j,cote,priority} of mappyCandidatePlan(groups,mappySeul)){
    if(remaining()<1000){countMappy('deadlineReached');res.tarifsIncomplets=true;break;}
    countMappy('candidateAttempts');
    countMappy('attempt_'+cote);
    const p=mappySeul?null:await within(()=>Hub.completeTerPrice(j),20000);
    if(p)j.price=p;
    if((!p||p.status==='unknown')&&(!mappyUnavailable||mappyRouteActif)&&Hub.completeMappyPrice){
      if(remaining()<1000){res.tarifsIncomplets=true;break;}
      // Diagnostic observations have a shorter slot than exact train fares.
      // Scope the deadline and side per candidate, even if a timed-out
      // asynchronous chain finishes after the next side has started.
      const cap=mappySeul&&priority<0.75?55000:95000;
      const deadline=Math.min(stopAt,Date.now()+cap-3000);
      const q=await within(()=>Hub.completeMappyPrice(j,l=>quoteMappyLeg(l,cote,deadline)),cap);
      if(q){countMappy('candidatePriceAdded');j.price=q;}
    }
    if(remaining()<1000)res.tarifsIncomplets=true;
  }
  for(const {t,cote,v,trajets} of groups){
    res[cote] = C.meilleurBillet(trajets); res.cherche.push(cote);
    // Le billet part la veille : la nuit sur place n'est pas comptée, on le dit.
    const b = res[cote];
    if (cote === 'aller' && veille && b?.depart && new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date(b.depart)) < new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date(t.latestArrival))) b.lignes = [...(b.lignes || []), 'départ la veille, nuit non comptée'];
    if (cote === 'jonction' && t.multiDay && b?.arrivee && new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Paris'}).format(new Date(b.arrivee)) < new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Paris'}).format(new Date(t.latestArrival))) b.lignes = [...(b.lignes || []), 'arrivée avant le jour de prise en charge, hébergement non chiffré'];
    // Comptes seulement : trajets trouvés et trajets avec un prix.
    (res.diag = res.diag || {})[cote] = { trajets: trajets.length, prix: trajets.filter(j => ['verified', 'free', 'plafond'].includes(j.price?.status)).length,
      // Réseaux des trajets restés sans prix (noms de lignes seulement, aucune adresse) : pour savoir quel tarif manque.
      sansPrix: [...new Set(trajets.filter(j => !['verified', 'free', 'plafond'].includes(j.price?.status)).slice(0, 8).flatMap(j => (j.legs || []).filter((l, i) => l.kind !== 'walk' && l.kind !== 'scooter' && !j.price?.legFares?.[i]).map(l => [l.mode, l.provider, l.line].filter(Boolean).join(' ').slice(0, 60))))].slice(0, 12),
      ter: [...new Set(trajets.map(j => j.terRaison).filter(Boolean).map(r => String(r).slice(0, 160)))].slice(0, 8),
      erreurs: Object.entries(v?.extraSession?.errors || {}).slice(0, 25).map(([k, e]) => k + ' : ' + String(e).slice(0, 80)),
      sources: [...new Set((v?.extraSession?.items || []).map(j => j.source || (j.sources || [])[0] || '?'))].slice(0, 10) };
  }
  const sharedQuotes=[...new Map([...mappyQuotes.values()].filter(q=>!q.localOnly).map(q=>[q.key,q])).values()];
  if(sharedQuotes.length)res.mappyQuotes=sharedQuotes;
  if(mappyObservations.size)res.mappyObservations=[...mappyObservations.values()];
  return res;
};

