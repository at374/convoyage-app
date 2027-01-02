'use strict';
const {createMappyCache}=require('./mappy-cache.cjs');
const {createMappyRailSearch}=require('./mappy-rail.cjs');
const {matchRequestedMappyFare}=require('./mappy-quote.cjs');
const {junctionTicket}=require('./junction-ticket.cjs');
const mappyCache=createMappyCache();
const mappyRailSearch=createMappyRailSearch();
const observeGtfs=require('./mappy-gtfs.cjs').createGtfsObservation();
// 31/12/2026 (Laurent : « oui on ne cherche que celles des filtres ») : prix des transports des missions Hiflow et DriiveMe
// calculés sur le serveur. Les journaux sont publics : uniquement des nombres, jamais d'adresse, de compte ni de mission.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { chromium } = require('playwright');

const RACINE = path.resolve(__dirname, '../..');
const URL_BASE = String(process.env.SUPABASE_URL || '').replace(/\/(rest\/v1)?\/?$/, ''), CLE = process.env.SUPABASE_SERVICE_ROLE_KEY;
const lectureSeule = process.env.PRIX_LECTURE_SEULE === '1';
const mappySeul = process.env.PRIX_MAPPY_SEUL === '1';
const mappyRouteActif = process.env.PRIX_MAPPY_ROUTE_ACTIF === '1';
const mappyMissionLimit=Math.max(1,Math.min(8,Number(process.env.PRIX_MAPPY_MISSIONS)||3));
const missionBudgetMs=lectureSeule&&mappySeul?Math.max(200000,Math.min(360000,Number(process.env.PRIX_MAPPY_MISSION_BUDGET_MS)||200000)):200000;
const DUREE_MAX = Number(process.env.PRIX_DUREE_MS) || 20 * 60000, PARALLELE = mappySeul ? 1 : 5, PARTS = Number(process.env.PRIX_PARTS) || 1, PART = Number(process.env.PRIX_PART) || 0,
  maPart = m => crypto.createHash('sha1').update(m.platform + '|' + m.external_id).digest()[0] % PARTS === PART, FAUX_RELAIS = 'https://relais.invalid';
if (!URL_BASE || !CLE || (mappySeul&&(!lectureSeule||process.env.PRIX_MAPPY_ACTIF!=='1')) || (mappyRouteActif&&(!lectureSeule||!mappySeul))) { console.error('Configuration absente ou diagnostic Mappy non autorisé.'); process.exit(1); }
const entetes = { apikey: CLE, authorization: 'Bearer ' + CLE, 'content-type': 'application/json' };

async function lire(chemin) {
  const tout = [];
  for (let de = 0; ; de += 1000) {
    const r = await fetch(URL_BASE + '/rest/v1/' + chemin + (chemin.includes('?') ? '&' : '?') + 'limit=1000&offset=' + de, { headers: entetes });
    if (!r.ok) throw new Error('lecture ' + chemin.split('?')[0] + ' : ' + r.status);
    const l = await r.json(); tout.push(...l); if (l.length < 1000) return tout;
  }
}
async function ecrire(ligne) {
  if (lectureSeule) return;
  const r = await fetch(URL_BASE + '/rest/v1/prix_transports_missions?on_conflict=user_id,platform,external_id', { method: 'POST',
    headers: { ...entetes, prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(ligne) });
  if (!r.ok) throw new Error('écriture : ' + r.status);
}
const TYPES = { '.js': 'text/javascript', '.html': 'text/html', '.json': 'application/json', '.css': 'text/css' };
// La copie de l'application est présentée sous sa vraie adresse : les services de transport la reconnaissent comme le téléphone.
const SITE = 'https://at374.github.io/convoyage-app/';
async function servir(route) {
  const chemin = decodeURIComponent(new URL(route.request().url()).pathname).replace(/^\/convoyage-app\//, '') || 'index.html';
  const f = path.join(RACINE, chemin);
  if (!f.startsWith(RACINE + path.sep) || /[\\/](server|supabase|tests|\.git|\.github|node_modules)[\\/]/.test(f)) return route.fulfill({ status: 404, body: '' });
  try { return await route.fulfill({ status: 200, contentType: TYPES[path.extname(f)] || 'application/octet-stream', body: await fs.promises.readFile(f) }); }
  catch (_) { return route.fulfill({ status: 404, body: '' }); }
}
const signature = (m, home, carte, marche, cartes, trottinette) => crypto.createHash('sha1').update(JSON.stringify(['v8', m.pickup_start, m.pickup_end, m.delivery_start, m.delivery_end, m.origin, m.destination, m.origin_address, m.destination_address, home.lat, home.lng, carte, marche, cartes, trottinette])).digest('hex');
// À refaire : jamais calculée, mission ou domicile changés, plus de 24 h, ou un côté sans prix depuis plus de 3 h.
function aRefaire(ligne, sig, maintenant, modeMappy = false) {
  if (!ligne || ligne.signature !== sig) return true;
  const age = maintenant - Date.parse(ligne.calcule_le), b = ligne.billets || {};
  if (b.refJonction && age >= 3 * 3600000) return true;
  if (!Number.isFinite(age) || age < 0 || (b.cherche != null && !Array.isArray(b.cherche))) return true;
  if (modeMappy) {
    const depart = Date.parse(b.ref?.debut);
    const heures = (depart - maintenant) / 3600000;
    const minutes = Number.isFinite(heures) && heures >= 0 ? (heures < 2 ? 15 : heures < 24 ? 30 : heures < 48 ? 60 : 180) : 180;
    if (age >= minutes * 60000) return true;
  }
  if (modeMappy && age > 3 * 3600000 && ['aller','retour'].some(c => !junctionTicket(b[c]).verified)) return true;
  return age > 24 * 3600000 || (age > 3 * 3600000 && ((Array.isArray(b.cherche) ? b.cherche : []).some(c => !b[c]) || (b.mappyQuotes || []).length > 0 || b.tarifsIncomplets===true));
}

let prochainTrace = 0;
async function main() {
  const debut = Date.now();
  const champsReglages = 'reglages?select=user_id,domicile_exact,domicile_lat,domicile_lng,filtre_zones,filtre_rayon_km,filtre_pos_max_km,filtre_pos_source,filtre_plus,plateformes_choisies,carte_sncf,trottinette,reglages_appareil';
  const reglages = await lire(champsReglages + ',cartes_sncf').catch(() => lire(champsReglages));
  const navigateur = await chromium.launch();
  const bilan = { comptes: 0, filtrees: 0, aCalculer: 0, calculees: 0, avecPrix: 0, erreurs: 0, relais: {}, services: {}, cotes: {}, mappySeul, mappyRouteActif, mappyEligibility:{missions:{},jonctions:{}}, mappy:{requests:0,searches:0,cacheHits:0,reusedOffers:0,queueExpired:0,budgetTooShort:0,deadlineExpired:0,searchErrors:0,invalidTarget:0,stationAttempts:0,stationAttemptErrors:0,noPublicOffers:0,otherStations:0,exactStationOffers:0,matched:0,unmatched:0,relayErrors:0,blockedSncf:0,blockedTer:0,quotesMissions:0,quotesJonctions:0} };
  const collectMappy=(bucket,b)=>{if(!mappySeul)return;const d=bilan.mappyEligibility[bucket];for(const [k,v] of Object.entries(b?.mappyDiag||{}))if(Number.isSafeInteger(v)&&v>=0)d[k]=(d[k]||0)+v;};
  try {
    for (const [indexCompte, r] of reglages.entries()) {
      // Preserve the subscription gate for trusted server-side provider calls; fail closed.
      const autorisation = await fetch(URL_BASE + '/rest/v1/rpc/abonnement_valide', {method:'POST',headers:entetes,body:JSON.stringify({uid:r.user_id})}).catch(()=>null);
      if (!autorisation?.ok || await autorisation.json().catch(()=>false) !== true) {
        bilan.comptesNonAutorises=(bilan.comptesNonAutorises||0)+1;
        continue;
      }
      const limiteCompte = Date.now() + Math.max(0, DUREE_MAX - (Date.now() - debut)) / (reglages.length - indexCompte);
      const e = r.domicile_exact, lat = Number(e?.lat ?? r.domicile_lat), lng = Number(e?.lon ?? r.domicile_lng);
      // Sans domicile ou sans aucun filtre de lieu, rien n'est cherché.
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || !lat || !((r.filtre_zones || []).length || Number(r.filtre_pos_max_km) > 0)) continue;
      const home = { lat, lng, precision: e ? 'adresse' : 'ville' }, carte = r.carte_sncf || null;
      const cartes = Array.isArray(r.cartes_sncf) ? r.cartes_sncf : null;
      const plateformes = ['Hiflow', 'DriiveMe', 'Otoqi', 'PopValet', 'DeliveryCar', 'MyExpress'].filter(p => !r.plateformes_choisies || r.plateformes_choisies.includes(p));
      if (!plateformes.length) continue;
      // Filtre « depuis ma position » : le serveur ne connaît pas la position du téléphone, il ne l'applique pas.
      if (r.filtre_pos_source !== 'domicile') { if (!(r.filtre_zones || []).length) continue; r.filtre_pos_max_km = 0; }
      const a = r.reglages_appareil || {}, marche = a.cp_marche_max_km != null && a.cp_marche_max_km !== '' && Number.isFinite(Number(a.cp_marche_max_km)) && Number(a.cp_marche_max_km) >= 0 ? Number(a.cp_marche_max_km) : 3;
      const trottinette = r.trottinette ? { enabled: true, maxKm: Number(a.cp_trot_max_km) || 10, speedKmh: Number(a.cp_trot_vitesse_kmh) || 15 } : null;
      const u = 'user_id=eq.' + r.user_id;
      const missions = await lire('missions?' + u + '&platform=in.(' + plateformes.join(',') + ')&kind=eq.disponible&status=eq.disponible&pickup_start=gt.' + new Date().toISOString() +
        '&select=platform,external_id,kind,status,from_city,to_city,from_department,to_department,origin,destination,origin_address,destination_address,pickup_start,pickup_end,delivery_start,delivery_end,fee,fees,vehicle,distance_km,duree_h,client,first_seen_at');
      if (!missions.length) continue;
      bilan.comptes++;
      const mesPrix = await lire('prix_releves?' + u + '&select=de_cle,vers_cle,date_voyage,heure,carte,prix,releve_le&order=releve_le.desc').catch(() => []);
      const connues = new Map((await lire('prix_transports_missions?' + u + '&select=platform,external_id,signature,billets,calcule_le')).map(l => [l.platform + '|' + l.external_id, l]));
      const contexte = await navigateur.newContext({ serviceWorkers: 'block', timezoneId: 'Europe/Paris', locale: 'fr-FR' });
      await contexte.route(FAUX_RELAIS + '/**', async route => {
        const q = route.request(), cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS' };
        if (q.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
        const chemin = new URL(q.url()).pathname;
        if (chemin === '/rest/v1/prix_releves') return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(mesPrix) });
        // Experimental rail provider: all mission coordinates remain in
        // this intercepted relay. Mappy receives public station names only.
        if (chemin === '/functions/v1/mappy-rail-search' && q.method() === 'POST' && mappyRouteActif && mappySeul && lectureSeule) {
          bilan.mappy.directRequests=(bilan.mappy.directRequests||0)+1;
          try {
            const a=JSON.parse(q.postData()||'{}');
            const candidates=await mappyRailSearch(navigateur,a,bilan.mappy);
            return route.fulfill({status:200,headers:cors,contentType:'application/json',body:JSON.stringify({candidates})});
          } catch (_) {
            bilan.mappy.directRelayErrors=(bilan.mappy.directRelayErrors||0)+1;
            return route.fulfill({status:502,headers:cors,contentType:'application/json',body:'{"candidates":[]}'});
          }
        }
        if (chemin === '/functions/v1/mappy-train' && q.method() === 'POST' && process.env.PRIX_MAPPY_ACTIF === '1') {
          bilan.mappy.requests++;
          try {
            const a = JSON.parse(q.postData() || '{}');
            if (![a.origin,a.destination].every(x => typeof x === 'string' && x.length > 0 && x.length <= 160)) throw Error('Invalid stations');
            const offers = await mappyCache.get(navigateur, a, bilan.mappy);
            if (a.train) {
              const quote=a.observationOnly===true?null:matchRequestedMappyFare(offers,a);
              bilan.mappy[quote?'matched':'unmatched']++;
              const observation=quote?null:await observeGtfs(offers,a).catch(()=>null);
              if(observation)bilan.mappy.gtfsObservations=(bilan.mappy.gtfsObservations||0)+1;
              return route.fulfill({status:200,headers:cors,contentType:'application/json',body:JSON.stringify({quote,observation})});
            }
            return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ offers }) });
          } catch (_) {
            bilan.mappy.relayErrors++;
            return route.fulfill({ status: 502, headers: cors, contentType: 'application/json', body: '{"offers":[]}' });
          }
        }
        if (!['/functions/v1/tarif-ter','/functions/v1/sncf-relais','/functions/v1/ojp-relais'].includes(chemin)) return route.fulfill({ status: 404, headers: cors, body: '' });
        if(mappySeul&&['/functions/v1/sncf-relais','/functions/v1/tarif-ter'].includes(chemin)){
          bilan.mappy[chemin.endsWith('/sncf-relais')?'blockedSncf':'blockedTer']++;
          return route.fulfill({status:503,headers:cors,contentType:'application/json',body:'{"erreur":"Diagnostic Mappy uniquement"}'});
        }
        const x = await fetch(URL_BASE + chemin, { method: 'POST', headers: { ...entetes, 'content-type': chemin.endsWith('/ojp-relais') ? 'application/xml' : 'application/json' }, body: q.postData() }).catch(() => null);
        const code = x ? x.status : 502; bilan.relais[code] = (bilan.relais[code] || 0) + 1;
        const nomRelais=chemin.split('/').pop();
        const stats=(bilan.relaisParFonction ||= {});
        const codes=(stats[nomRelais] ||= {});
        codes[code]=(codes[code]||0)+1;
        const corps=x?await x.text():'{}';
        if (lectureSeule && nomRelais==='sncf-relais' && code===503) {
          let motif='autre';
          try { const erreur=JSON.parse(corps).erreur; if(erreur==='Relais SNCF non configuré (secret SNCF_API_TOKEN absent)') motif='secret_absent'; else if(erreur==='Clé SNCF refusée') motif='cle_refusee'; } catch (_) {}
          const motifs=(bilan.sncf503 ||= {}); motifs[motif]=(motifs[motif]||0)+1;
        }
        return route.fulfill({ status: code, headers: cors, contentType: x?.headers.get('content-type') || 'application/json', body: corps });
      });
      await contexte.route(SITE + '**', servir);
      // Serveur de tracé gratuit : une demande par seconde au plus, toutes les pages confondues.
      await contexte.route('https://valhalla1.openstreetmap.de/**', async route => {
        const attente = Math.max(0, prochainTrace - Date.now());
        prochainTrace = Date.now() + attente + 1000 * PARTS;
        if (attente) await new Promise(r => setTimeout(r, attente));
        await route.continue().catch(() => {});
      });
      // Comptes par service public : aucune adresse complète.
      const noter = (u, etat) => { const h = new URL(u).hostname; if (h === 'relais.invalid' || h === 'at374.github.io') return; const c = bilan.services[h] = bilan.services[h] || {}; c[etat] = (c[etat] || 0) + 1; };
      contexte.on('response', x => noter(x.url(), x.status()));
      contexte.on('requestfailed', x => noter(x.url(), 'echec'));
      const ouvrir = async () => {
        const page = await contexte.newPage();
        await page.goto(SITE, { waitUntil: 'load', timeout: 90000 });
        await page.waitForFunction(() => window.CPTransportHub && window.CPGeo && window.CPCalc && window.CPFiltres, null, { timeout: 60000 });
        await page.addScriptTag({ path: path.join(__dirname, 'page.js') });
        await page.evaluate(([url, lignes, modeMappy]) => { window.CP_SESSION_RELAIS = () => ({ url, cle: 'serveur', accessToken: 'serveur' }); window.CPTransportHub.setMesPrix(lignes); if(modeMappy)window.CPSncfApi=undefined; }, [FAUX_RELAIS, mesPrix, mappySeul]);
        return page;
      };
      const premiere = await ouvrir();
      const gardees = new Set(await premiere.evaluate(a => window.__prixFiltrer(a), { missions, reglages: r, home }));
      const prioriteMappy = m => {
        const h = (Date.parse(m.pickup_start) - Date.now()) / 3600000;
        return !Number.isFinite(h) || h < 0 ? 4 : h < 2 ? 0 : h < 24 ? 1 : h < 48 ? 2 : 3;
      };
      const fileCandidates = missions.filter(m => gardees.has(m.platform + '|' + m.external_id) && maPart(m))
        .map(m => ({ m, sig: signature(m, home, carte, marche, cartes, trottinette), l: connues.get(m.platform + '|' + m.external_id) }))
        .filter(x => (mappySeul && lectureSeule) || aRefaire(x.l, x.sig, Date.now(), mappySeul))
        // Jamais calculées d'abord, puis les calculs les plus anciens pour éviter la famine.
        .sort((a, b) => (mappySeul ? prioriteMappy(a.m) - prioriteMappy(b.m) : 0) || Number(!!a.l) - Number(!!b.l) || (Date.parse(a.l?.calcule_le) || 0) - (Date.parse(b.l?.calcule_le) || 0) || Date.parse(b.m.first_seen_at) - Date.parse(a.m.first_seen_at))
        ;
      // Diagnostic only: diversify dates instead of repeatedly selecting the same imminent pickups.
      let file=fileCandidates;
      if(mappySeul){
        if(process.env.PRIX_MAPPY_SAMPLE_SPREAD==='1'){
          const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'}),seen=new Set(),picked=[];
          for(const x of fileCandidates){const date=new Date(x.m.pickup_start);if(!Number.isFinite(date.getTime())||date.getTime()<=Date.now())continue;const key=day.format(date);if(seen.has(key))continue;seen.add(key);picked.push(x);if(picked.length>=mappyMissionLimit)break;}
          const chosen=new Set(picked);file=[...picked,...fileCandidates.filter(x=>!chosen.has(x))].slice(0,mappyMissionLimit);
          bilan.mappySampleDays=(bilan.mappySampleDays||0)+seen.size;
        }else file=fileCandidates.slice(0,mappyMissionLimit);
      }
      bilan.filtrees += gardees.size; bilan.aCalculer += file.length;
      const jonctionsActives = process.env.PRIX_JONCTIONS_ACTIF === '1';
      const reserveJonctions = jonctionsActives ? Math.min(600000, Math.floor(Math.max(0, limiteCompte - Date.now()) / 2)) : 0;
      const ouvrier = async page => {
        while (file.length && Date.now() < (jonctionsActives ? limiteCompte - reserveJonctions - missionBudgetMs : debut + DUREE_MAX)) {
          // A diagnostic must not start a full new mission past the account
          // budget. Keep a last useful shortened slot or leave it untested.
          const limiteMission=mappySeul?Math.min(missionBudgetMs,Math.floor(limiteCompte-Date.now()-reserveJonctions-10000)):missionBudgetMs;
          if(mappySeul&&limiteMission<140000){bilan.missionsSansTemps=(bilan.missionsSansTemps||0)+file.length;break;}
          const { m, sig } = file.shift();
          try {
            let chrono;
            const billets = await Promise.race([page.evaluate(a => window.__prixChercher(a), { mission: m, home, carte, cartes, marche, trottinette, mappySeul, mappyRouteActif, missionBudgetMs:limiteMission }),
              new Promise((_, ko) => {chrono=setTimeout(() => ko(new Error('trop long')), limiteMission).unref();})]).finally(()=>clearTimeout(chrono));
            for (const [c, d] of Object.entries(billets.diag || {})) { const k = bilan.cotes[c] = bilan.cotes[c] || { cherches: 0, sansTrajet: 0, sansPrix: 0, avecPrix: 0 }; k.cherches++; k[!d.trajets ? 'sansTrajet' : !d.prix ? 'sansPrix' : 'avecPrix']++; }
            if (lectureSeule) {
              const counts=bilan.reseauxSansPrix||(bilan.reseauxSansPrix={});
              for(const d of Object.values(billets.diag||{})) for(const label of d.sansPrix||[]){
                // Only known transport mode prefixes; never emit line labels, addresses or provider errors.
                const mode=String(label).toLowerCase().split(/\s+/)[0];
                const key=['train','bus','tram','metro','subway','rail','coach','ferry','rer','ter'].includes(mode)?mode:'autre';
                counts[key]=(counts[key]||0)+1;
              }
            }
            // Le détail (moteurs muets) reste dans la base privée, jamais dans les journaux.
            // Repères que l'application compare avant d'utiliser ces prix.
            billets.ref = { debut: m.pickup_start, fin: m.delivery_end || m.delivery_start || null, lat: home.lat, lng: home.lng, carte, cartes, marche, trottinette };
            await ecrire({ user_id: r.user_id, platform: m.platform, external_id: String(m.external_id), signature: sig, billets, calcule_le: new Date().toISOString() });
            connues.set(m.platform+'|'+m.external_id,{signature:sig,billets,calcule_le:new Date().toISOString()});
            collectMappy('missions',billets);
            bilan.mappy.quotesMissions+=(billets.mappyQuotes||[]).length;
            bilan.mappy.observationsMissions=(bilan.mappy.observationsMissions||0)+(billets.mappyObservations||[]).length;
            bilan.calculees++; if (billets.aller || billets.retour) bilan.avecPrix++;
            const {junctionTicket: normaliserBillet}=require('./junction-ticket.cjs');
            const allerVerifie=normaliserBillet(billets.aller).verified, retourVerifie=normaliserBillet(billets.retour).verified;
            bilan.missionsAvecPrixVerifie=(bilan.missionsAvecPrixVerifie||0)+Number(allerVerifie||retourVerifie);
            bilan.missionsDeuxPrixVerifies=(bilan.missionsDeuxPrixVerifies||0)+Number(allerVerifie&&retourVerifie);
          } catch (err) {
            bilan.erreurs++;
            await page.close().catch(() => {}); page = await ouvrir();
          }
        }
      };
      const pages = [premiere]; while (pages.length < Math.min(PARALLELE, file.length)) pages.push(await ouvrir());
      await Promise.all(pages.map(ouvrier));
      // Experimental junction pass, after ordinary mission prices, opt-in only.
      if (jonctionsActives && Date.now() >= limiteCompte-missionBudgetMs) bilan.jonctionsSansTemps = (bilan.jonctionsSansTemps || 0) + 1;
      if (jonctionsActives && Date.now() < limiteCompte-missionBudgetMs) {
        bilan.phasesJonctions = (bilan.phasesJonctions || 0) + 1;
        const {junctionCandidates}=require('./junction-candidates.cjs');
        const limiteDemandee=Number(process.env.PRIX_JONCTIONS_CANDIDATS || 5);
        const limiteCandidats=Number.isSafeInteger(limiteDemandee) ? Math.max(1,Math.min(30,limiteDemandee)) : 5;
        bilan.limiteCandidatsJonctions=limiteCandidats;
        const {junctionKey}=require('./junction-key.cjs');
        const {junctionTicket}=require('./junction-ticket.cjs');
        const eligible=missions.filter(m=>gardees.has(m.platform+'|'+m.external_id));
        let jp=await ouvrir();
        try {
          const known=await lire('prix_transports_jonctions?'+u+'&select=first_platform,first_external_id,second_platform,second_external_id,signature,billets,calcule_le');
          const pair=(a,b)=>JSON.stringify([a.platform,String(a.external_id),b.platform,String(b.external_id)]);
          const cache=new Map(known.map(x=>[JSON.stringify([x.first_platform,x.first_external_id,x.second_platform,x.second_external_id]),x]));
          outer: for(const m of eligible.filter(maPart)){
            const finish=await jp.evaluate(m=>{const f=window.CPCalc.finMission(m);return f==null||f===''?null:Number(f);},m);
            if(!Number.isFinite(finish)||finish<=0){bilan.jonctionsFinInvalide=(bilan.jonctionsFinInvalide||0)+1;continue;}
            for(const next of junctionCandidates(m,eligible,{finish,limit:limiteCandidats})){
              if(Date.now()>limiteCompte-missionBudgetMs)break outer;
              bilan.candidatsJonctions = (bilan.candidatsJonctions || 0) + 1;
              const sig=junctionKey({userId:r.user_id,first:m,second:next,cards:cartes|| (carte?[{code:carte}]:[]),walkMaxKm:marche,scooter:trottinette,earliestDeparture:new Date(finish).toISOString(),latestArrival:next.pickup_end||next.pickup_start});
              if(!sig){bilan.jonctionsSignatureInvalide=(bilan.jonctionsSignatureInvalide||0)+1;continue;}
              const previous=cache.get(pair(m,next));
              if(!mappySeul && !aRefaire(previous,sig,Date.now()) && previous?.billets?.comparaisonTransport?.version===3){bilan.jonctionsCache=(bilan.jonctionsCache||0)+1;continue;}
              bilan.jonctionsRecherchees=(bilan.jonctionsRecherchees||0)+1;
              try {
                let timer; const billets=await Promise.race([jp.evaluate(a=>window.__prixChercher(a),{mission:m,nextMission:next,onlyJunction:true,home,carte,cartes,marche,trottinette,mappySeul,mappyRouteActif,missionBudgetMs}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('junction timeout')),missionBudgetMs);})]).finally(()=>clearTimeout(timer));
                const fresh=m=>{const x=connues.get(m.platform+'|'+m.external_id);return x&&!aRefaire(x,signature(m,home,carte,marche,cartes,trottinette),Date.now(),mappySeul)?x.billets:{};};
                const a=fresh(m),b=fresh(next);
                const direct=[a.aller,billets.jonction,b.retour].map(junctionTicket);
                const viaHome=[a.aller,a.retour,b.aller,b.retour].map(junctionTicket);
                const total=legs=>{if(!legs.every(l=>l.verified))return null;const cents=legs.reduce((s,l)=>s+l.cents,0);return Number.isSafeInteger(cents)?cents:null;};
                const walk=legs=>legs.every(l=>l.walkMeters!==null)?legs.reduce((s,l)=>s+l.walkMeters,0):null;
                const dc=total(direct),hc=total(viaHome),dw=walk(direct),hw=walk(viaHome);
                billets.refJonction={first:{platform:m.platform,external_id:String(m.external_id),destination:m.destination??null,destination_address:m.destination_address??null,pickup_start:m.pickup_start??null,pickup_end:m.pickup_end??null,delivery_start:m.delivery_start??null,delivery_end:m.delivery_end??null},second:{platform:next.platform,external_id:String(next.external_id),origin:next.origin??null,origin_address:next.origin_address??null,pickup_start:next.pickup_start??null,pickup_end:next.pickup_end??null},home:{lat:home.lat,lng:home.lng},carte,cartes,marche,trottinette};
                billets.comparaisonTransport={version:3,directCents:dc,viaHomeCents:hc,directWalkMeters:dw,viaHomeWalkMeters:hw,economieTransportCents:dc!==null&&hc!==null?hc-dc:null,walkMaxMeters:marche*1000,directWalkEligible:dw===null?null:dw<=marche*1000,viaHomeWalkEligible:hw===null?null:hw<=marche*1000,horsNuitees:true,horsFraisMission:true};
                if (lectureSeule) {
                  bilan.jonctionsTarifVerifie=(bilan.jonctionsTarifVerifie||0)+Number(junctionTicket(billets.jonction).verified);
                  bilan.jonctionsComparables=(bilan.jonctionsComparables||0)+Number(dc!==null&&hc!==null&&dw!==null&&hw!==null&&dw<=marche*1000&&hw<=marche*1000);
                  bilan.jonctionsMarcheInconnue=(bilan.jonctionsMarcheInconnue||0)+Number(dw===null||hw===null);
                }
                const response=lectureSeule?{ok:true}:await fetch(URL_BASE+'/rest/v1/prix_transports_jonctions?on_conflict=user_id,first_platform,first_external_id,second_platform,second_external_id',{method:'POST',headers:{...entetes,prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify({user_id:r.user_id,first_platform:m.platform,first_external_id:String(m.external_id),second_platform:next.platform,second_external_id:String(next.external_id),signature:sig,billets,calcule_le:new Date().toISOString()})});
                if(!response.ok)throw Error('junction write '+response.status);
                collectMappy('jonctions',billets);
                bilan.mappy.quotesJonctions+=(billets.mappyQuotes||[]).length;
                bilan.mappy.observationsJonctions=(bilan.mappy.observationsJonctions||0)+(billets.mappyObservations||[]).length;
                bilan.jonctions=(bilan.jonctions||0)+1;
              } catch (_) {bilan.erreursJonctions=(bilan.erreursJonctions||0)+1;await jp.close().catch(()=>{});if(Date.now()>limiteCompte-missionBudgetMs)break outer;jp=await ouvrir();}
            }
          }
        } finally {await jp.close().catch(()=>{});}
      }
      await contexte.close();
    }
    // Ménage : les prix des missions passées depuis longtemps ne servent plus.
    if (!lectureSeule) await fetch(URL_BASE + '/rest/v1/prix_transports_missions?calcule_le=lt.' + new Date(Date.now() - 30 * 86400000).toISOString(), { method: 'DELETE', headers: entetes });
  } finally {
    await navigateur.close();
    console.log('Bilan', JSON.stringify({ ...bilan, lectureSeule, secondes: Math.round((Date.now() - debut) / 1000) }));
  }
}
main().then(() => process.exit(0), e => { console.error('Échec :', String(e.message).split('\n')[0].replace(/https?:\/\/\S+/g, '…')); process.exit(1); });
