/* Robot de synchronisation Hiflow -> Supabase, pour Cloud Run.
 *
 * Reprend la même logique, déjà éprouvée et conforme à la confidentialité (contrat Hiflow art. 12),
 * que le robot embarqué dans l'application Android (hiflow-robot.js / net-core.js / sync-core.js du
 * dépôt at374/convoyage-tel) : jamais de mot de passe tapé « à la main », capture des réponses JSON
 * que le site envoie déjà à son propre navigateur (getJourneysOpenToConveyorBooking, getBooking),
 * jamais de requête construite nous-mêmes vers une API interne.
 *
 * Seule différence avec le robot téléphone : ici personne n'est présent pour se reconnecter, donc
 * les identifiants sont lus (chiffrés) dans Supabase Vault juste avant de se connecter, avec un vrai
 * navigateur (Playwright) qui remplit le formulaire visible, exactement comme le ferait Laurent.
 *
 * 21/11/2026 : multi-convoyeurs — ce service ne sert plus un seul utilisateur figé (HIFLOW_USER_ID).
 * À chaque appel, il interroge Supabase pour la liste de TOUS les convoyeurs ayant un identifiant
 * Hiflow actif (plateforme_identifiants, platform='Hiflow', active=true), puis synchronise chacun
 * avec SES PROPRES identifiants (email + mot de passe), un par un, dans un navigateur neuf à chaque
 * fois (aucun cookie ni session partagée entre deux convoyeurs). Un convoyeur en échec (mauvais mot
 * de passe, compte bloqué...) n'empêche jamais la synchro des autres.
 *
 * Variables d'environnement requises :
 *   SUPABASE_URL              URL du projet Supabase
 *   SUPABASE_SERVICE_ROLE_KEY clé service_role (jamais exposée côté application/client)
 *   HIFLOW_SYNC_SECRET        secret partagé avec Cloud Scheduler (en-tête X-Sync-Secret)
 *   PORT                      port HTTP (fourni par Cloud Run)
 */
'use strict';
const http = require('node:http');
const { chromium } = require('playwright');
const CPNet = require('./hiflow-vendor/net-core.js');
const CPSync = require('./hiflow-vendor/sync-core.js');

const PLATFORM = 'Hiflow';
const BASE_URL = 'https://partenaire.expedicar.com';
const LOGIN_URL = BASE_URL + '/login';
const LIST_URL = BASE_URL + '/journey/list#journeys';
const BOOKING_URL = BASE_URL + '/booking';
const BILLING_URL = BASE_URL + '/billing';
const FACTURES_MIN_INTERVAL_MS = 6 * 3600000; // comme le téléphone : les factures changent rarement

// Régions de la liste déroulante « Ville de départ » du site (FR + Belgique).
const REGIONS = [
  'Auvergne-Rhône-Alpes', 'Bourgogne-Franche-Comté', 'Bretagne', 'Centre-Val de Loire',
  'Corse', 'DOM-TOM', 'Grand Est', 'Hauts-de-France', 'Ile-de-france', 'Normandie',
  'Nouvelle-Aquitaine', 'Occitanie', 'Pays de la loire', "Provence-Alpes-Côte d'Azur",
  'Wallonie', 'Flandre', 'Bruxelles-Capitale',
];

const REGION_DEPARTMENTS = {
  "Auvergne-Rhône-Alpes": [
    "01",
    "03",
    "07",
    "15",
    "26",
    "38",
    "42",
    "43",
    "63",
    "69",
    "73",
    "74"
  ],
  "Bourgogne-Franche-Comté": [
    "21",
    "25",
    "39",
    "58",
    "70",
    "71",
    "89",
    "90"
  ],
  "Bretagne": [
    "22",
    "29",
    "35",
    "56"
  ],
  "Centre-Val de Loire": [
    "18",
    "28",
    "36",
    "37",
    "41",
    "45"
  ],
  "Corse": [
    "2A",
    "2B"
  ],
  "Grand Est": [
    "08",
    "10",
    "51",
    "52",
    "54",
    "55",
    "57",
    "67",
    "68",
    "88"
  ],
  "Hauts-de-France": [
    "02",
    "59",
    "60",
    "62",
    "80"
  ],
  "Ile-de-france": [
    "75",
    "77",
    "78",
    "91",
    "92",
    "93",
    "94",
    "95"
  ],
  "Normandie": [
    "14",
    "27",
    "50",
    "61",
    "76"
  ],
  "Nouvelle-Aquitaine": [
    "16",
    "17",
    "19",
    "23",
    "24",
    "33",
    "40",
    "47",
    "64",
    "79",
    "86",
    "87"
  ],
  "Occitanie": [
    "09",
    "11",
    "12",
    "30",
    "31",
    "32",
    "34",
    "46",
    "48",
    "65",
    "66",
    "81",
    "82"
  ],
  "Pays de la loire": [
    "44",
    "49",
    "53",
    "72",
    "85"
  ],
  "Provence-Alpes-Côte d'Azur": [
    "04",
    "05",
    "06",
    "13",
    "83",
    "84"
  ]
};
async function reconcileRegion(url,key,userId,region,seen,startedAt) {
  const departments = REGION_DEPARTMENTS[region];
  if (!departments) return 0;
  const scope = {user_id:'eq.'+userId,platform:'eq.Hiflow',kind:'eq.disponible',status:'eq.disponible',from_department:'in.('+departments.join(',')+')',last_seen_at:'lt.'+startedAt};
  const missing=[];
  for(let offset=0;;offset+=500){
    const params=new URLSearchParams({...scope,select:'external_id',order:'external_id.asc',limit:'500',offset:String(offset)});
    const response=await fetch(url+'/rest/v1/missions?'+params,{headers:{apikey:key,Authorization:'Bearer '+key}});
    if(!response.ok) throw new Error('lecture régionale : '+response.status);
    const page=await response.json();
    for(const row of page) if(/^\d{5,10}$/.test(String(row.external_id))&&!seen.has(String(row.external_id))) missing.push(String(row.external_id));
    if(page.length<500) break;
  }
  for(let i=0;i<missing.length;i+=100){
    const params=new URLSearchParams({...scope,external_id:'in.('+missing.slice(i,i+100).join(',')+')'});
    await supabasePatch(url,key,'missions',params.toString(),{status:'plus_vue'});
  }
  return missing.length;
}

function env(name) {
  const v = process.env[name];
  if (!v) throw new Error("variable d'environnement manquante: " + name);
  return v;
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function jitter(base, spread) { return base + Math.floor(Math.random() * spread); }

async function supabaseRpc(url, key, fn, args) {
  const r = await fetch(`${url}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${key}` },
    body: JSON.stringify(args),
  });
  if (!r.ok) throw new Error(`rpc ${fn}: ${r.status} ${await r.text()}`);
  return r.json();
}
async function supabaseUpsert(url, key, table, rows, onConflict) {
  if (!rows.length) return;
  const r = await fetch(`${url}/rest/v1/${table}?on_conflict=${onConflict}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${key}`,
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify(rows),
  });
  if (!r.ok) throw new Error(`upsert ${table}: ${r.status} ${await r.text()}`);
}
async function supabasePatch(url, key, table, filterQuery, patch) {
  const r = await fetch(`${url}/rest/v1/${table}?${filterQuery}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${key}`,
      Prefer: 'return=minimal',
    },
    body: JSON.stringify(patch),
  });
  if (!r.ok) throw new Error(`patch ${table}: ${r.status} ${await r.text()}`);
}

async function loginHiflow(page, email, password) {
  await page.goto(LOGIN_URL, { waitUntil: 'domcontentloaded' });
  if (!/\/login/.test(page.url())) return; // déjà connecté (session réutilisée)
  await page.fill('#email', email);
  await page.fill('#password', password);
  await Promise.all([
    page.waitForURL(/\/schedule|\/journey/, { timeout: 20000 }).catch(() => {}),
    page.click('#button-login-submit'),
  ]);
  // 21/11/2026 : le texte exact compte — alerteConnexion (app.js) ne déclenche la grosse alerte rouge
  // « Reconnexion nécessaire » que si le message contient connect/identifi/session/login. « connexion
  // Hiflow refusée » ne matchait AUCUN de ces mots (ne contient pas « connect », juste « connexion » qui a
  // un x), donc une vraie déconnexion Hiflow (mot de passe changé, compte bloqué…) ne provoquait qu'un
  // changement de couleur discret de la pastille, jamais l'alerte visible — constaté en relisant le code
  // suite à une question de Laurent (« si déconnexion, je le saurai ? »).
  if (/\/login/.test(page.url())) throw new Error('identifiants Hiflow refusés (connexion impossible)');
}

// Capture passive des réponses JSON, comme côté Android (HiflowPont / cerveau.js) : jamais de requête
// construite par nous. Chaque parseur de net-core.js vérifie lui-même la forme exacte attendue (clé de
// tableau différente : response.journeys sans booking, response.booking, response.quotations,
// response.bills, response.journeys AVEC booking) ; on les essaie donc tous, sans deviner par l'URL.
function armerCapture(page, missionsBucket, resaBucket, facturesBucket, attenteBucket, devisBucket, audit) {
  page.on('response', async (resp) => {
    const regionAudit = audit?.current?.active && /getJourneysOpenToConveyorBooking/i.test(resp.url()) && !/near/i.test(resp.url()) ? audit.current : null;
    if (regionAudit) regionAudit.pending++;
    try {
      const url = resp.url();
      if (/getJourneysOpenToConveyorBooking/i.test(url) && /near/i.test(url)) return; // V85 : jamais les trajets « à proximité »
      const ct = resp.headers()['content-type'] || '';
      if (!/json/i.test(ct)) return;
      const text = await resp.text();
      if (text.length > 2500000) { if (regionAudit) regionAudit.oversize++; return; }
      let json; try { json = JSON.parse(text); } catch (_) { if (regionAudit && /getJourneysOpenToConveyorBooking/i.test(url)) regionAudit.errors++; return; }
      if (regionAudit) {
        if (Array.isArray(json?.response?.journeys)) {
          regionAudit.responses++;
          regionAudit.raw += json.response.journeys.length;
        } else {
          regionAudit.errors++;
        }
      }
      const now = new Date().toISOString();

      // Handle quotation responses before generic journey parsers can consume them.
      if (Array.isArray(json?.response?.quotations)) {
        const devis = CPNet.devisHiflow(json);
        if (devis) for (const q of devis) if (q && q.id_quotation) devisBucket[q.id_quotation] = { ...(devisBucket[q.id_quotation] || {}), ...q };
        console.log('[hiflow-sync] réponse devis : '+json.response.quotations.length+' entrées, '+(devis?.length || 0)+' reconnues');
        return;
      }
      const resa = CPNet.reservationsHiflow(json);
      if (resa) {
        for (const m of resa) {
          const id = String(m.external_id || ''); if (!/^\d{5,10}$/.test(id)) continue;
          const sr = String(m.status_raw || '');
          const st = /annul/i.test(sr) ? 'annulee' : /effectu|termin/i.test(sr) ? 'terminee' : 'acceptee';
          resaBucket[id] = { ...(resaBucket[id] || {}), ...m, status: st, last_seen_at: now };
        }
        return;
      }
      const dispo = CPNet.trajetsHiflow(json);
      if (dispo) {
        // 30/12/2026 (Laurent : prix immédiat disparu) : on note ce que Hiflow envoie pour chaque trajet (drapeau et
        // montants seulement) afin de distinguer un retrait par le site d'une lecture contradictoire.
        noterImmediat(json, missionsBucket);
        if (regionAudit) regionAudit.parsed += dispo.length;
        if (regionAudit && dispo.length) {
          const signature = dispo.map(m => String(m.external_id || '')).sort().join(',');
          if (regionAudit.pages.has(signature)) regionAudit.repeated++;
          regionAudit.pages.add(signature);
        }
        for (const m of dispo) {
          const id = String(m.external_id || ''); if (!/^\d{5,10}$/.test(id) || !m.from || !m.to) { if (regionAudit) regionAudit.rejected++; continue; }
          if (regionAudit) regionAudit.ids.add(id);
          const prev = missionsBucket[id] || {};
          missionsBucket[id] = { ...prev, ...m, ...garderImmediat(prev, m), platform: 'Hiflow', first_seen_at: prev.first_seen_at || now, last_seen_at: now };
        }
        return;
      }
      const factures = CPNet.facturesHiflow(json);
      if (factures) {
        for (const f of factures) if (f && f.id) facturesBucket[f.id] = { ...(facturesBucket[f.id] || {}), ...f };
        return;
      }
      const attente = CPNet.attenteHiflow(json);
      if (attente) {
        for (const t of attente) if (t && t.id_booking) attenteBucket[t.id_booking] = { ...(attenteBucket[t.id_booking] || {}), ...t };
        return;
      }
    } catch (_) { if (regionAudit && /getJourneysOpenToConveyorBooking/i.test(resp.url())) regionAudit.errors++; }
    finally { if (regionAudit) regionAudit.pending--; }
  });
}

async function choisirRegion(page, region, audit) {
  // Diagnostic du 20/11/2026 (régions à 0/17, « located to hidden <select id="start_region"> ») : le site a
  // habillé ce <select> natif d'un composant stylé, le rendant visuellement caché en permanence sans rien
  // changer à son fonctionnement — attendre sa visibilité ne peut plus aboutir. On attend seulement sa
  // présence dans le DOM et on force la sélection (selectOption déclenche quand même les événements
  // input/change attendus par le site).
  await page.waitForSelector('#start_region', { state: 'attached', timeout: 15000 });
  await page.selectOption('#end_region', '', { force: true }).catch(() => {});
  if (audit?.current) audit.current.active = true;
  const response = page.waitForResponse(r => /getJourneysOpenToConveyorBooking/i.test(r.url()) && !/near/i.test(r.url()) && r.ok(), { timeout: 15000 }).catch(() => null);
  await page.selectOption('#start_region', region, { force: true });
  const selected = await response;
  if (!selected) throw new Error('sélection région : aucune réponse de missions confirmée');
  const payload = await selected.json();
  const parsed = CPNet.trajetsHiflow(payload);
  if (!Array.isArray(payload?.response?.journeys) || !parsed || parsed.length !== payload.response.journeys.length) throw new Error('sélection région : réponse invalide');
  await sleep(1500);
  return parsed.map(m=>String(m.external_id||'')).sort().join(',');
}

async function tournerLesPages(page, initialSignature) {
  let clicks = 0;
  let confirmedResponses = 1; // la réponse initiale de choisirRegion est déjà validée
  let lastSignature = initialSignature;
  let repeatedConsecutively = 0;
  let terminalRepeat = false;
  for (let i = 0; i < 60; i++) {
    await sleep(jitter(3500, 1800));
    if (page.url().includes('/login')) throw new Error('déconnecté en cours de lecture');
    const pag = await page.$('.pagination-tableJourneyList');
    if (!pag) break;
    const next = await pag.$('[data-action="next"]');
    if (!next) break;
    const disabled = await next.evaluate((n) => n.disabled || n.getAttribute('aria-disabled') === 'true' || /disabled/i.test(n.className || ''));
    if (disabled) break;

    // Une page répétée est tout de même une réponse HTTP valide. On la consomme et
    // vérifie l'état réel du bouton suivant : Hiflow peut répondre avec la dernière
    // page avant de désactiver la pagination. L'ancienne attente rejetait cette réponse
    // par signature et laissait expirer 15 s, ce qui faisait échouer toute la région.
    let responseSignature = null;
    const response = page.waitForResponse(async r => {
      if (!/getJourneysOpenToConveyorBooking/i.test(r.url()) || /near/i.test(r.url()) || !r.ok()) return false;
      try {
        const j = await r.json();
        if (!Array.isArray(j?.response?.journeys)) return false;
        const parsed = CPNet.trajetsHiflow(j);
        if (!parsed || parsed.length !== j.response.journeys.length) return false;
        responseSignature = parsed.map(m => String(m.external_id || '')).sort().join(',');
        return true;
      } catch (_) { return false; }
    }, { timeout: 15000 }).catch(() => null);
    await next.click();
    clicks++;
    if (!await response) throw new Error('pagination : aucune réponse de missions confirmée après clic');
    confirmedResponses++;

    if (responseSignature === lastSignature) {
      repeatedConsecutively++;
      await sleep(250);
      const refreshed = await page.$('.pagination-tableJourneyList');
      const refreshedNext = refreshed && await refreshed.$('[data-action="next"]');
      const ended = !refreshedNext || await refreshedNext.evaluate(n =>
        n.disabled || n.getAttribute('aria-disabled') === 'true' || /disabled/i.test(n.className || '')
      ).catch(() => true);
      if (ended) { terminalRepeat = true; break; }
      if (repeatedConsecutively >= 2) {
        throw new Error('pagination : page répétée alors que Hiflow annonce encore une page suivante');
      }
    } else {
      lastSignature = responseSignature;
      repeatedConsecutively = 0;
    }
  }
  return { clicks, capped: clicks === 60, confirmedResponses, terminalRepeat };
}

// 30/12/2026 : dans un même passage, Hiflow renvoie certains trajets deux fois, avec puis sans réservation
// immédiate. La réponse qui l'annonce prime, quel que soit l'ordre d'arrivée (le passage suivant repart de zéro).
function garderImmediat(prev, m) {
  return prev?.fees?.prix_reservation_immediate != null && m?.fees?.prix_reservation_immediate == null
    ? { fee: prev.fee, fees: prev.fees } : {};
}
const relevesImmediat = new WeakMap();
function noterImmediat(json, bucket) {
  let vus = relevesImmediat.get(bucket);
  if (!vus) relevesImmediat.set(bucket, vus = new Map());
  for (const j of json?.response?.journeys || []) {
    const id = String(j?.id_journey || ''); if (!/^\d{5,10}$/.test(id)) continue;
    const p = j.pricing || {}, n = v => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : '-');
    const releve = `${String(j.is_instant_booking_activated)}/${n(p.instant_booking_cost)}/${n(p.conveyor_price)}`;
    if (!vus.has(id)) vus.set(id, new Set());
    vus.get(id).add(releve);
  }
}
function bilanImmediat(bucket) {
  const vus = relevesImmediat.get(bucket) || new Map();
  const tous = [...vus.entries()];
  const actif = s => [...s].some(r => r.startsWith('true/')), inactif = s => [...s].some(r => !r.startsWith('true/'));
  const contradictoires = tous.filter(([, s]) => actif(s) && inactif(s));
  return `prix immédiat : ${tous.filter(([, s]) => actif(s)).length} actifs / ${tous.length} trajets · contradictoires dans ce passage : ${contradictoires.length}`
    + contradictoires.slice(0, 3).map(([id, s]) => ` · ${id}=[${[...s].join(' ; ')}]`).join('')
    + tous.filter(([id]) => id === '1316451').map(([id, s]) => ` · suivi ${id}=[${[...s].join(' ; ')}]`).join('');
}

async function scrapeRegion(page, region, missionsBucket, resaBucket, audit) {
  await page.goto(LIST_URL, { waitUntil: 'domcontentloaded' });
  const onglet = await page.$('a[href="#journeys"]');
  if (onglet) await onglet.click().catch(() => {});
  const initialSignature = await choisirRegion(page, region, audit);
  return await tournerLesPages(page, initialSignature);
}

async function lireMesTrajets(page, resaBucket) {
  await page.goto(BOOKING_URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000); // la liste arrive via la réponse JSON capturée passivement
}

// 23/11/2026 : onglet « Mes devis » — URL confirmée par Laurent (LIST_URL + #quotations, comme #journeys
// pour « Missions disponibles »). Pagination éventuelle non confirmée pour cet onglet précis : on tente
// d'abord le même composant que « Missions disponibles » (pagination-tableJourneyList), puis un sélecteur
// générique par préfixe de classe, sans jamais bloquer si aucun des deux n'existe (quelques devis tiennent
// peut-être sur une seule page, sans pagination visible).
// 28/12/2026 (Laurent : « les premières pages suffisent ») : Hiflow classe les devis du plus récent au plus ancien.
// Une page est « ancienne » quand aucun devis n'y a bougé depuis 30 jours et qu'aucun n'est en attente.
function pageDevisAncienne(liste, maintenant = Date.now()) {
  const limite = maintenant - 30 * 86400000;
  return liste.length > 0 && liste.every(q => !/^(pending|sent|submitted|waiting|en attente)$/i.test(q.statut) && Date.parse(q.maj) < limite);
}
// Passage courant : arrêt après deux pages anciennes d'affilée, et seulement une fois atteint le plus ancien
// devis enregistré sur une mission encore proposée (cible). cible null = inconnue : on ne s'arrête pas.
function arretDevisPermis(anciennes, plusPetitNumero, cible) {
  return anciennes >= 2 && cible != null && plusPetitNumero <= cible;
}
async function devisPlusAncienUtile(url, key, userId, idsOuverts) {
  const ids = idsOuverts.filter(id => /^\d{5,10}$/.test(id));
  if (!ids.length) return null;
  let cible = Infinity;
  for (let i = 0; i < ids.length; i += 100) {
    const params = new URLSearchParams({ user_id: 'eq.' + userId, platform: 'eq.Hiflow', kind: 'eq.disponible', external_id: 'in.(' + ids.slice(i, i + 100).join(',') + ')', select: 'fees', 'fees->>devis_numero': 'not.is.null' });
    const r = await fetch(url + '/rest/v1/missions?' + params, { headers: { apikey: key, Authorization: 'Bearer ' + key } });
    if (!r.ok) return null;
    for (const row of await r.json()) if (row.fees && !row.fees.devis_refuse && Number(row.fees.devis_numero) > 0) cible = Math.min(cible, Number(row.fees.devis_numero));
  }
  return cible;
}

async function lireMesDevis(page, devisBucket) {
  // Arm before navigating: a successful click alone is not proof that quotations were read.
  const responseDevis = page.waitForResponse(resp => /getConveyorJourneyQuotation/i.test(resp.url()) && resp.ok(), {timeout:25000}).catch(()=>null);
  await page.goto(LIST_URL.replace('#journeys', '#quotations'), { waitUntil: 'domcontentloaded' });
  // 23/11/2026 (diagnostic : premier déploiement sans effet visible, mission n°1290066 toujours sans
  // devis_numero après une synchro « ok ») : on ne sait pas encore si #quotations est un vrai onglet cliquable
  // (comme #journeys) ou juste une ancre d'URL ignorée par le site tant qu'aucun clic réel n'a eu lieu — un
  // changement d'URL par goto() seul ne déclenche pas forcément le JS de l'appli (SPA) qui va chercher les
  // données. On essaie plusieurs sélecteurs plausibles et on log clairement lequel (s'il y en a un) a marché,
  // visible dans les logs Cloud Run, pour ne plus avoir à deviner à l'aveugle au prochain essai.
  const SELECTEURS_ONGLET = ['a[href="#quotations"]', '[data-target="#quotations"]', 'a[href*="quotations"]', '[href="#quotations"]'];
  let cliqueSur = null;
  for (const sel of SELECTEURS_ONGLET) {
    const onglet = await page.$(sel).catch(() => null);
    if (onglet) { try { await onglet.click({timeout:5000}); cliqueSur = sel; break; } catch (_) {} }
  }
  if (!cliqueSur) {
    try { await page.getByText(/^Mes devis$/i).first().click({timeout:5000}); cliqueSur = 'Mes devis'; } catch (_) {}
  }
  console.log(`[hiflow-sync] onglet devis : ${cliqueSur ? 'cliqué (' + cliqueSur + ')' : 'AUCUN sélecteur trouvé — page restée sur l’onglet par défaut'}`);
  const response = await responseDevis;
  if (!response) throw new Error('Mes devis : aucune réponse Hiflow confirmée');
  const payload = await response.json();
  if (!Array.isArray(payload?.response?.quotations)) throw new Error('Mes devis : format de réponse non reconnu');
  const parsed = CPNet.devisHiflow(payload) || [];
  for (const q of parsed) if (q?.id_quotation) devisBucket[q.id_quotation] = {...(devisBucket[q.id_quotation] || {}),...q};
  if (payload.response.quotations.length && !parsed.length) throw new Error('Mes devis : entrées reçues mais aucune reconnue');
  await sleep(4000);
  // 28/11/2026 (Laurent) : hiflow-sync-10min échoue en continu (HTTP 504 / DEADLINE_EXCEEDED, ~9 min de
  // délai scheduler, ~15 min de timeout Cloud Run) depuis ce matin, avec un seul compte connecté — donc pas
  // un problème de volume de convoyeurs. Cette boucle (jusqu'à 60 clics, 3,5 à 5,3 s chacun, soit jusqu'à
  // ~5,3 min) n'a jamais eu de garde-fou de temps, et sa pagination n'a jamais été confirmée sur cet onglet
  // précis (voir commentaire au-dessus) : si le bouton « désactivé » n'est jamais détecté comme tel ici, la
  // boucle consomme ses 60 itérations à chaque passage, à elle seule capable de dépasser le délai du
  // scheduler. Plafond d'itérations réduit à 20 et budget de temps global ajouté (90 s), en plus du plafond
  // d'itérations : large marge pour une pagination réelle, sans pouvoir à elle seule menacer le cycle.
  const debutPagination = Date.now();
  // 27/12/2026 (Laurent : « toujours une lecture partielle ») : 90 s s'arrêtaient vers 270 devis. Le workflow
  // accorde plus à un passage « complet » toutes les 2 h ; les autres restent courts pour ne pas retarder les missions.
  const reglage = nom => typeof process === 'object' ? Number(process.env[nom]) || 0 : 0;
  const pagesMax = reglage('HIFLOW_DEVIS_PAGES') || 20, dureeMax = reglage('HIFLOW_DEVIS_MS') || 90000;
  const signatures = new Set([JSON.stringify(parsed.map(q=>String(q.id_quotation)).sort())]);
  const quoteIds = new Set(parsed.map(q=>String(q.id_quotation)));
  const total = payload.response.total_quotations == null ? NaN : Number(payload.response.total_quotations);
  // Résumé anonyme d'une page (états, dates, numéros) : sert à vérifier le classement des devis.
  const resumePage = (rang, liste) => {
    const etats = {}; for (const q of liste) etats[q.statut || '?'] = (etats[q.statut || '?'] || 0) + 1;
    const dates = liste.map(q => String(q.maj || '').slice(0, 10)).filter(Boolean).sort(), nums = liste.map(q => Number(q.id_quotation)).sort((a, b) => a - b);
    console.log(`[hiflow-sync] devis page ${rang} : ${JSON.stringify(etats)} · n° ${nums[0]}-${nums[nums.length - 1]} · maj ${dates[0] || '?'} à ${dates[dates.length - 1] || '?'}`);
  };
  resumePage(1, parsed);
  const complet = typeof process === 'object' && process.env.HIFLOW_DEVIS_COMPLET === '1';
  let anciennes = pageDevisAncienne(parsed) ? 1 : 0;
  for (let i = 0; i <= pagesMax; i++) {
    if (/\/login/.test(page.url())) throw new Error('déconnecté en cours de lecture');
    
    const next = page.locator('.pagination-tableJourneyList:visible [data-action="next"]:visible, [class*="pagination-table"]:visible [data-action="next"]:visible').first();
    if (!(await next.count())) { console.log('[hiflow-sync] devis : aucune pagination suivante visible'); break; }
    const disabled = await next.evaluate(n => n.disabled || n.getAttribute('aria-disabled') === 'true' || !!n.closest('.disabled,[aria-disabled="true"]'));
    if (disabled) break;
    if (!(await next.isVisible())) { console.log('[hiflow-sync] devis : pagination masquée avant clic'); break; }
    if (i === pagesMax || Date.now() - debutPagination > dureeMax) console.log(`[hiflow-sync] devis : arrêt à ${quoteIds.size} sur ${Number.isFinite(total) ? total : 'total inconnu'}`);
    if (i === pagesMax || Date.now() - debutPagination > dureeMax) throw new Error('pagination devis : budget atteint, couverture partielle');
    const nextResponse = page.waitForResponse(resp => /getConveyorJourneyQuotation/i.test(resp.url()) && resp.ok(), { timeout: 15000 }).catch(() => null);
    await next.click({timeout:5000});
    const pageResponse = await nextResponse;
    if (!pageResponse) throw new Error('pagination devis : aucune nouvelle réponse Hiflow confirmée après clic');
    // Only log pagination-shaped numeric parameters, never credentials, headers or full URLs.
    try {
      const req = pageResponse.request();
      const fields = {};
      const collect = (obj) => {
        for (const [k,v] of Object.entries(obj || {})) {
          if (/^(page|pageNumber|pageIndex|currentPage|offset|limit|start|length|perPage|pageSize)$/i.test(k) && /^\d{1,8}$/.test(String(v))) fields[k] = Number(v);
        }
      };
      collect(Object.fromEntries(new URL(req.url()).searchParams));
      try { collect(req.postDataJSON()); } catch (_) {}
      console.log('[hiflow-sync] devis pagination paramètres numériques : '+JSON.stringify(fields));
    } catch (_) {}
    const pagePayload = await pageResponse.json();
    if (!Array.isArray(pagePayload?.response?.quotations)) throw new Error('pagination devis : format de réponse non reconnu');
    const pageQuotes = CPNet.devisHiflow(pagePayload) || [];
    const signature = JSON.stringify(pageQuotes.map(q=>String(q.id_quotation)).sort());
    if (signatures.has(signature)) throw new Error('pagination devis : page répétée');
    signatures.add(signature);
    resumePage(i + 2, pageQuotes);
    anciennes = pageDevisAncienne(pageQuotes) ? anciennes + 1 : 0;
    for (const q of pageQuotes) quoteIds.add(String(q.id_quotation));
    for (const q of pageQuotes) if (q?.id_quotation) devisBucket[q.id_quotation] = { ...(devisBucket[q.id_quotation] || {}), ...q };
    if (pagePayload.response.quotations.length && !pageQuotes.length) throw new Error('pagination devis : entrées reçues mais aucune reconnue');
    if (!complet && arretDevisPermis(anciennes, Math.min(...pageQuotes.map(q => Number(q.id_quotation))), page.cpDevisCible)) {
      console.log(`[hiflow-sync] devis : ${quoteIds.size} récents lus sur ${Number.isFinite(total) ? total : 'total inconnu'}, les suivants sont anciens`);
      return;
    }
  }
  console.log(`[hiflow-sync] devis : ${quoteIds.size} lus sur ${Number.isFinite(total) ? total : 'total inconnu'}`);
  if (Number.isFinite(total) && quoteIds.size < total) throw new Error(`pagination devis : ${quoteIds.size}/${total} devis confirmés`);
  console.log(`[hiflow-sync] fin lecture devis : ${Object.keys(devisBucket).length} devis captés`);
}

// Comme le téléphone (hf_factures_at) : « Mes factures » change rarement, on ne la relit pas à chaque passage.
// 21/11/2026 (multi-convoyeurs) : filtré par user_id désormais — sans ça, la lecture récente des factures
// d'UN convoyeur aurait fait sauter celle des autres pendant 6h, alors que chacun a ses propres factures.
async function fauteDeFacturesRecentes(url, key, userId) {
  try {
    const r = await fetch(`${url}/rest/v1/factures?user_id=eq.${userId}&platform=eq.${PLATFORM}&select=maj_le&order=maj_le.desc&limit=1`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    });
    if (!r.ok) return true;
    const rows = await r.json();
    const dernier = rows && rows[0] && rows[0].maj_le ? Date.parse(rows[0].maj_le) : 0;
    return !dernier || Date.now() - dernier > FACTURES_MIN_INTERVAL_MS;
  } catch (_) { return true; }
}

async function lireMesFactures(page) {
  await page.goto(BILLING_URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
}

// 21/11/2026 : liste tous les convoyeurs ayant un identifiant Hiflow actif enregistré — chacun ne
// sera synchronisé qu'avec SON PROPRE email/mot de passe, lu séparément via lire_identifiant_plateforme.
async function listerUtilisateursHiflowActifs(url, key) {
  const r = await fetch(`${url}/rest/v1/plateforme_identifiants?platform=eq.${PLATFORM}&active=eq.true&select=user_id`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  if (!r.ok) throw new Error(`lister identifiants Hiflow actifs: ${r.status} ${await r.text()}`);
  const rows = await r.json();
  return [...new Set(rows.map((row) => row.user_id))];
}

// 22/12/2026 (Laurent : « peux tu inclure les pays étrangers avec hiflow et rajoutant aussi les filtres
// modifiables ») : contrairement à DriiveMe (pays_actifs, sweep étranger désactivé par défaut), Hiflow
// balaie déjà ces 4 régions à chaque cycle sans réglage — le défaut en base (migration 007) est donc la
// liste COMPLÈTE, pour ne rien changer tant que Laurent n'a rien décoché dans les Réglages. Repli sur la
// liste complète (comportement historique, aucune région ignorée) si la colonne n'existe pas encore, si la
// ligne est absente, ou si la valeur lue n'est pas un tableau exploitable.
const REGIONS_ETRANGERES_HIFLOW = ['DOM-TOM', 'Wallonie', 'Flandre', 'Bruxelles-Capitale'];
async function lireRegionsEtrangeresActives(url, key, userId) {
  const r = await fetch(`${url}/rest/v1/reglages?user_id=eq.${userId}&select=hiflow_regions_etrangeres`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  if (!r.ok) return REGIONS_ETRANGERES_HIFLOW;
  const rows = await r.json().catch(() => null);
  const v = rows && rows[0] && rows[0].hiflow_regions_etrangeres;
  if (!Array.isArray(v)) return REGIONS_ETRANGERES_HIFLOW;
  const connues = new Set(REGIONS_ETRANGERES_HIFLOW);
  return v.filter((r2) => connues.has(r2));
}

async function syncUnUtilisateur(SUPABASE_URL, SERVICE_KEY, USER_ID) {
  const [cred] = await supabaseRpc(SUPABASE_URL, SERVICE_KEY, 'lire_identifiant_plateforme', { p_user_id: USER_ID, p_platform: PLATFORM });
  if (!cred || !cred.email || !cred.password) throw new Error('aucun identifiant Hiflow enregistré pour cet utilisateur');

  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const missionsBucket = {}, resaBucket = {}, facturesBucket = {}, attenteBucket = {}, devisBucket = {};
  const audit = { current: null };
  const confirmedRegions = new Map();
  const regionResults = [];
  let statut = 'ok', detail = null, regionsOk = 0, facturesLues = false;
  let offsetCurseurHoraires = 0, horairesTraitees = 0, totalHorairesCurseur = 0;
  try {
    const page = await browser.newPage();
    armerCapture(page, missionsBucket, resaBucket, facturesBucket, attenteBucket, devisBucket, audit);
    await loginHiflow(page, cred.email, cred.password);
    await lireMesTrajets(page, resaBucket);
    const regionsEtrangeresActives = await lireRegionsEtrangeresActives(SUPABASE_URL, SERVICE_KEY, USER_ID).catch(() => REGIONS_ETRANGERES_HIFLOW);
    for (const region of REGIONS) {
      // 22/12/2026 : région étrangère décochée dans les Réglages — ignorée ce cycle, sans compter comme un
      // échec (regionsOk++ : rien n'a été tenté, donc rien n'a pu échouer). Le nettoyage régional
      // (reconcileRegion) ne s'applique de toute façon qu'aux régions présentes dans REGION_DEPARTMENTS,
      // qui ne contient aucune des régions étrangères : les ignorer ici ne change rien à cette logique.
      if (REGIONS_ETRANGERES_HIFLOW.includes(region) && !regionsEtrangeresActives.includes(region)) {
        regionsOk++;
        regionResults.push(`${region}: désactivée (réglages)`);
        console.log(`[hiflow-sync] région ${region} désactivée dans les réglages — scan ignoré ce cycle`);
        continue;
      }
      const regionStartedAt = new Date().toISOString();
      audit.current = { responses: 0, raw: 0, parsed: 0, oversize: 0, rejected: 0, errors: 0, pending: 0, repeated: 0, pages: new Set(), ids: new Set() };
      try {
        const pagination = await scrapeRegion(page, region, missionsBucket, resaBucket, audit);
        audit.current.clicks = pagination.clicks;
        audit.current.capped = pagination.capped;
        const deadline = Date.now() + 10000;
        while (audit.current.pending > 0 && Date.now() < deadline) await sleep(100);
        if (audit.current.pending > 0) throw new Error('réponses encore en cours de traitement');
        if (pagination.capped || pagination.confirmedResponses < pagination.clicks + 1 || audit.current.oversize > 0 || audit.current.raw > audit.current.parsed || audit.current.rejected > 0 || audit.current.errors > 0 ) {
          throw new Error('couverture non confirmée : pagination, réponse absente/trop volumineuse ou missions rejetées');
        }
        regionsOk++;
        audit.current.coverageOk = true;
        // The successful regional selection is the completeness proof. Do not gate cleanup
        // on parsed postal-code departments: one missing/invalid postcode must not block
        // reconciliation of every other mission in this region.
        const ids = audit.current.ids;
        if (REGION_DEPARTMENTS[region]) {
          confirmedRegions.set(region, new Set(ids));
          try {
            const count = await reconcileRegion(SUPABASE_URL,SERVICE_KEY,USER_ID,region,ids,regionStartedAt);
            audit.current.removed = count;
            console.log('[hiflow-sync] nettoyage régional confirmé '+region+' : '+count+' mission(s) retirée(s)');
          } catch(e) {
            statut='partiel'; detail='nettoyage '+region+': '+e.message;
            audit.current.failure = e.message;
            console.error('[hiflow-sync] '+detail);
          }
        } else {
          console.log('[hiflow-sync] nettoyage régional non configuré pour '+region+' — aucune suppression');
        }
      } catch (e) {
        statut = 'partiel';
        detail = `${region}: ${e.message}`;
        audit.current.failure = e.message;
        // Visible dans les logs Cloud Run (le détail précédent n'était gardé qu'en mémoire et écrasé à
        // chaque région suivante) : signalé le 20/11/2026, plusieurs régions manquantes sans diagnostic possible.
        console.error(`[hiflow-sync] région en échec : ${region} — ${e.message}`);
      } finally {
        const a = audit.current;
        regionResults.push(`${region}: ${a.coverageOk ? 'lecture OK' : 'lecture non confirmée'}, ${a.ids.size} vues, ${a.removed ?? 'non effectué'} retirées, réponses=${a.responses}, rejetées=${a.rejected}, erreurs=${a.errors}, répétées=${a.repeated}, plafond=${a.capped ?? false}${a.failure ? ' (' + a.failure + ')' : ''}`);
        audit.current = null;
        console.log(`[hiflow-sync] audit région ${region} : réponses=${a.responses} entrées=${a.raw} reconnues=${a.parsed} uniques=${a.ids.size} réponses trop grandes=${a.oversize} rejetées=${a.rejected} erreurs lecture=${a.errors} réponses identiques=${a.repeated} clics pagination=${a.clicks ?? 0} plafond atteint=${a.capped ?? false}`);
      }
    }
    console.log(`[hiflow-sync] régions : ${regionsOk}/${REGIONS.length} ok · missions en mémoire : ${Object.keys(missionsBucket).length}`);
    console.log('[hiflow-sync] ' + bilanImmediat(missionsBucket));
    // 23/11/2026 : « Mes devis » lu à chaque passage (pas de mise en cache comme les factures) — c'est
    // justement ce qui détermine si une mission disponible garde son badge « Devis envoyé » ou disparaît.
    try { page.cpDevisCible = await devisPlusAncienUtile(SUPABASE_URL, SERVICE_KEY, USER_ID, Object.keys(missionsBucket)); } catch (_) { page.cpDevisCible = null; }
    try { await lireMesDevis(page, devisBucket); } catch (e) { statut = 'partiel'; detail = `devis: ${e.message}`; }
    console.log(`[hiflow-sync] devis captés : ${Object.keys(devisBucket).length}`);
    if (await fauteDeFacturesRecentes(SUPABASE_URL, SERVICE_KEY, USER_ID)) {
      try { await lireMesFactures(page); facturesLues = true; } catch (e) { statut = 'partiel'; detail = `factures: ${e.message}`; }
    }
    // Lecture ciblée des fiches de devis actifs, sans clic sur une action commerciale.
    const actifs = Object.values(devisBucket).filter(q => /^(pending|sent|submitted|waiting|en attente)$/i.test(q.statut) && /^\d{6,9}$/.test(String(q.id_journey)) && !(q.competences || []).some(x => /^(Plaque W|Plaque W garage obligatoire)$/i.test(x)));
    const candidats = [...new Set([...actifs.map(q => String(q.id_journey)), ...Object.values(missionsBucket).filter(m => /^\d{6,9}$/.test(String(m.external_id)) && !(m.vehicle?.competences || []).some(x => /^(Plaque W|Plaque W garage obligatoire)$/i.test(x))).map(m => String(m.external_id))])];
    // Rotation déterministe : ne pas relire systématiquement les mêmes fiches.
    // 14/12/2026 (Laurent : 426 missions disponibles encore sans badge Plaque W vérifié, rotation à 5
    // par cycle de 10 min bien trop lente pour un volume pareil) : pas alignée sur le nouveau quota de
    // fiches par cycle (voir plus bas), pour couvrir le lot deux fois plus vite.
    candidats.sort((a,b)=>a.localeCompare(b,'en',{numeric:true}));
    const debut = candidats.length ? Math.floor(Date.now()/600000)*10 % candidats.length : 0;
    // Priorité aux devis dont les données véhicule sont absentes : la liste ouverte
    // ne suffit pas à enrichir ces missions (ex. devis 1302204).
    const devisIncomplets = [...new Set(actifs.filter(q => {
      const v = missionsBucket[String(q.id_journey)]?.vehicle || q.mission?.vehicle;
      return !v?.brand || !v?.model;
    }).map(q => String(q.id_journey)))].sort((a,b)=>a.localeCompare(b,'en',{numeric:true}));
    const offsetDevis = devisIncomplets.length ? Math.floor(Date.now()/600000)*6 % devisIncomplets.length : 0;
    const prioritaires = devisIncomplets.slice(offsetDevis).concat(devisIncomplets.slice(0,offsetDevis)).slice(0,6);
    // Diagnostic ciblé uniquement si la mission est déjà visible pour ce compte.
    const diagnosticId = String(process.env.HIFLOW_W_DIAGNOSTIC_JOURNEY || '1302204');
    const diagnosticVisible = Object.values(devisBucket).some(q => String(q.id_journey) === diagnosticId && !/^(rejected|deleted|refused|cancelled|expired|draft)$/i.test(q.statut)) || Object.values(missionsBucket).some(m => String(m.external_id) === diagnosticId);
    const diagnostic = /^\d{6,9}$/.test(diagnosticId) && diagnosticVisible ? [diagnosticId] : [];
    const horairesIncomplets = Object.values(missionsBucket).filter(m => /^\d{6,9}$/.test(String(m.external_id)) &&
      ['pickup_start','pickup_end','delivery_start','delivery_end'].some(k=>!m.dates?.[k]&&!m.reseau?.dates?.[k]))
      .map(m=>String(m.external_id)).sort((a,b)=>a.localeCompare(b,'en',{numeric:true}));
    totalHorairesCurseur = horairesIncomplets.length;
    // Persistent per-user cursor: resume where the previous successful cycle stopped.
    let offsetHoraires = 0;
    if (horairesIncomplets.length) {
      const cursorUrl = SUPABASE_URL + '/rest/v1/plateforme_curseurs?user_id=eq.' + encodeURIComponent(USER_ID) +
        '&platform=eq.' + encodeURIComponent('Hiflow-details') + '&select=position&limit=1';
      const cursorResponse = await fetch(cursorUrl, { headers:{ apikey:SERVICE_KEY, Authorization:'Bearer '+SERVICE_KEY } });
      if (!cursorResponse.ok) throw new Error('lecture curseur fiches Hiflow: '+cursorResponse.status);
      const cursorRows = await cursorResponse.json();
      offsetHoraires = Math.max(0, Number(cursorRows[0]?.position) || 0) % horairesIncomplets.length;
      offsetCurseurHoraires = offsetHoraires;
    }
    const prioritairesHoraires = horairesIncomplets.slice(offsetHoraires).concat(horairesIncomplets.slice(0,offsetHoraires)).slice(0,8);
    // Les créneaux sont prioritaires : traiter huit missions incomplètes par cycle,
    // puis réserver les places restantes au diagnostic W et aux fiches véhicule.
    // 14/12/2026 (Laurent : 426 missions disponibles encore sans badge Plaque W vérifié — à 6
    // fiches/cycle, la rotation complète prendrait des dizaines d'heures) : quota doublé à 12 fiches
    // par cycle, avec un budget de temps étendu en conséquence (voir limite ci-dessous), pour rattraper
    // le retard sans dépasser un cycle de synchro raisonnable.
    const ids = [...new Set([...prioritairesHoraires,...diagnostic,...prioritaires,...candidats.slice(debut).concat(candidats.slice(0,debut))])].slice(0,12);
    console.log('[hiflow-sync] fiches horaires incomplètes : '+horairesIncomplets.length+' · ciblées : '+ids.filter(id=>horairesIncomplets.includes(id)).length);
    console.log('[hiflow-sync] option W diagnostic : '+(diagnosticVisible?'mission ciblée présente':'mission ciblée absente des données lues'));
    const limite = Date.now() + 55000;
    let confirms = 0, redirections = 0, nonConfirmes = 0, tentatives = 0;
    const noterTentativeHoraire = id => { if (horairesIncomplets.includes(id)) horairesTraitees++; };
    for (const id of ids) {
      const restant = limite - Date.now();
      if (restant <= 0) break;
      tentatives++;
      try {
        const captured = [];
        const capture = response => {
          try {
            if (!response.ok() || new URL(response.url()).origin !== BASE_URL || CPNet.skipUrl(response.url()) ||
                !/json/i.test(response.headers()['content-type'] || '')) return;
            if (captured.length < 50) captured.push(response.json().then(p=>CPNet.creneauxFicheHiflow(p,id)).catch(()=>({})));
          } catch (_) {}
        };
        page.on('response',capture);
        try {
          await page.goto(BASE_URL + '/transfer/' + id + '/quotation', {waitUntil:'domcontentloaded', timeout:Math.min(6000,restant)});
          await sleep(Math.max(0,Math.min(1500,limite-Date.now())));
        } finally { page.off('response',capture); }
        const windows = await Promise.race([Promise.all(captured),sleep(Math.max(0,Math.min(1800,limite-Date.now()))).then(()=>[])]);
        if (missionsBucket[id] && new URL(page.url()).origin===BASE_URL && new URL(page.url()).pathname==='/transfer/'+id+'/quotation') {
          const dates = {};
          for (const p of ['pickup','delivery']) {
            const a=p+'_start',b=p+'_end';
            const starts=[...new Set(windows.map(w=>w[a]).filter(Boolean))];
            const ends=[...new Set(windows.map(w=>w[b]).filter(Boolean))];
            if(starts.length>1 || ends.length>1) continue;
            const existing=missionsBucket[id].dates || {};
            const start=starts[0] || existing[a], end=ends[0] || existing[b];
            if(start && end && Date.parse(start)>Date.parse(end)) continue;
            if(starts.length) dates[a]=starts[0];
            if(ends.length) dates[b]=ends[0];
          }
          if(Object.keys(dates).length) {
            const m=missionsBucket[id];
            m.dates={...m.dates,...dates};
            m.reseau={...m.reseau,dates:{...m.reseau?.dates,...dates}};
            console.log('[hiflow-sync] créneaux fiche '+id+' : '+Object.keys(dates).join(','));
          }
        }
        const destination = new URL(page.url());
        if (destination.origin !== BASE_URL || destination.pathname !== '/transfer/'+id+'/quotation') { redirections++; if (id===diagnosticId) console.log('[hiflow-sync] option W diagnostic : redirection'); noterTentativeHoraire(id); continue; }
        // Read weekly opening hours from both address details without confusing them with appointment slots.
        try {
          const links = page.getByText(/^Voir le détail$/i);
          const n = await links.count().catch(() => 0);
          const details = [];
          // Both address cards must be present: a lone link cannot safely be classified by index.
          if (n === 2) {
            for (let i = 0; i < 2; i++) {
              try {
                await links.nth(i).click({ timeout: 1800 });
                await page.getByText(/^Horaires$/i).last().waitFor({ state: 'visible', timeout: 1800 });
                details.push(await page.locator('body').innerText({ timeout: 1500 }));
                await page.keyboard.press('Escape').catch(() => {});
              } catch (_) {
                details.push('');
                await page.keyboard.press('Escape').catch(() => {});
              }
            }
          } else if (n === 1) {
            console.log('[hiflow-sync] horaires mission ' + id + ' : une seule fiche adresse visible, sens non déduit');
          }
          const hours = CPNet.horairesAdressesHiflow(details);
          if (Object.keys(hours).length && missionsBucket[id]) {
            missionsBucket[id].horaires = { ...(missionsBucket[id].horaires || {}), ...hours };
          }
        } catch (_) { /* Weekly hours never block the Option W check. */ }
        // Match the exact service words even when an icon or nested span shares the label.
        const option = page.getByText(/\bOption\s+w\s*[-‐‑–]\s*garage\b/i).and(page.locator(':visible')).first();
        await option.waitFor({state:'visible', timeout:Math.max(1,Math.min(id===diagnosticId?8000:3500,limite-Date.now()))});
        if (id===diagnosticId) console.log('[hiflow-sync] option W diagnostic : service visible confirmé');
        for (const q of Object.values(devisBucket).filter(q => String(q.id_journey) === id && !/^(rejected|deleted|refused|cancelled|expired|draft)$/i.test(q.statut))) q.competences = ['Plaque W'];
        if (missionsBucket[id]) { const m = missionsBucket[id]; m.vehicle = {...(m.vehicle || {}), competences:[...new Set([...(m.vehicle?.competences || []).filter(x=>x !== 'Plaque W non obligatoire'),'Plaque W'])]}; }
        confirms++;
        noterTentativeHoraire(id);
      } catch (e) {
        nonConfirmes++;
        const path = (() => { try { const u = new URL(page.url()); return u.origin === BASE_URL ? u.pathname : 'redirection-externe'; } catch (_) { return 'url-indisponible'; } })();
        console.log('[hiflow-sync] option W fiche '+id+' non confirmée · '+String(e?.message || e).slice(0,180)+' · page='+path);
        if (id===diagnosticId) {
          const rubrique = await page.getByText(/Services complémentaires/i).and(page.locator(':visible')).count().catch(()=>0);
          console.log('[hiflow-sync] option W diagnostic : service non confirmé · rubrique visible='+Boolean(rubrique));
        }
        noterTentativeHoraire(id);
      }
    }
    console.log('[hiflow-sync] option W fiches ciblées : '+confirms+' confirmées / '+ids.length+' ciblées · '+tentatives+' tentatives · '+redirections+' redirections · '+nonConfirmes+' sans confirmation');

  } catch (e) {
    statut = 'erreur';
    detail = e.message;
    console.error(`[hiflow-sync] échec général : ${e.message}`);
  } finally {
    await browser.close();
  }

  // A later detail or unfiltered response cannot revive an absent regional mission.
  for (const [id, mission] of Object.entries(missionsBucket)) {
    const department = String(mission.from_department || '').toUpperCase();
    for (const [region, ids] of confirmedRegions) {
      if (REGION_DEPARTMENTS[region].includes(department) && !ids.has(id)) {
        delete missionsBucket[id];
        break;
      }
    }
  }
  const store = {
    cp50_hiflow_missions: missionsBucket,
    cp72_acceptees: { Hiflow: resaBucket },
    cp70_missions_autres: {},
    cp96_factures: facturesBucket,
    cp95_devis: devisBucket,
    cp98_attente: attenteBucket,
  };
  // 01/01/2027 : relever les consignes de carburant des devis (codes courts, aucune donnée personnelle).
  console.log('[hiflow-sync] consignes carburant des devis : ' + JSON.stringify([...new Set(Object.values(devisBucket).map(q => q.remise_a_niveau).filter(Boolean))]));
  const rows = CPSync.buildRows(store, USER_ID, { plateformes: ['Hiflow'] }).map((r) => ({ ...r, first_seen_at: undefined }));

  // Mesurer la couverture sans confondre une date limite générique avec un créneau complet.
  const availableRows = rows.filter(r => r.kind === 'disponible' && r.status === 'disponible');
  const missingPickup = availableRows.filter(r => !r.pickup_start || !r.pickup_end).length;
  const missingDelivery = availableRows.filter(r => !r.delivery_start || !r.delivery_end).length;
  const completeWindows = availableRows.filter(r => r.pickup_start && r.pickup_end && r.delivery_start && r.delivery_end).length;
  console.log('[hiflow-sync] couverture créneaux avant fusion : '+JSON.stringify({total:availableRows.length,complete:completeWindows,missingPickup,missingDelivery}));

  // Un trajet avec devis, sorti de la liste ouverte, garde le dernier prix immédiat que Hiflow a annoncé.
  const sortis = rows.filter(r => r.kind === 'disponible' && r.status !== 'disponible' && r.fees?.devis_numero && r.fees.prix_reservation_immediate == null);
  for (let i=0;i<sortis.length;i+=100) {
    const ids = sortis.slice(i,i+100).map(r => String(r.external_id)).filter(id => /^\d{5,10}$/.test(id));
    if (!ids.length) continue;
    const params = new URLSearchParams({user_id:'eq.'+USER_ID,platform:'eq.Hiflow',kind:'eq.disponible',external_id:'in.('+ids.join(',')+')',select:'external_id,fees','fees->>prix_reservation_immediate':'not.is.null'});
    const response = await fetch(SUPABASE_URL+'/rest/v1/missions?'+params, {headers:{apikey:SERVICE_KEY,Authorization:'Bearer '+SERVICE_KEY}});
    if (!response.ok) throw new Error('lecture des prix immédiats précédents impossible : '+response.status);
    const previous = new Map((await response.json()).map(r=>[String(r.external_id),r.fees?.prix_reservation_immediate]));
    for (const row of sortis.slice(i,i+100)) {
      const prix = previous.get(String(row.external_id));
      if (prix != null) row.fees = {...row.fees, prix_reservation_immediate: prix};
    }
  }

  // Preserve previously confirmed quotation metadata when this scan has no evidence
  // about that journey. Never revive a quotation explicitly rejected by Hiflow.
  const observedJourneys = new Set(Object.values(devisBucket).map(q => String(q.id_journey || '')).filter(Boolean));
  const unknown = rows.filter(r => r.kind === 'disponible' && !observedJourneys.has(String(r.external_id)) && !r.fees?.devis_numero);
  for (let i=0;i<unknown.length;i+=100) {
    const batch = unknown.slice(i,i+100);
    const ids = batch.map(r => String(r.external_id)).filter(id => /^\d{5,10}$/.test(id));
    if (!ids.length) continue;
    const params = new URLSearchParams({user_id:'eq.'+USER_ID,platform:'eq.Hiflow',kind:'eq.disponible',external_id:'in.('+ids.join(',')+')',select:'external_id,fees','fees->>devis_numero':'not.is.null'});
    const response = await fetch(SUPABASE_URL+'/rest/v1/missions?'+params, {headers:{apikey:SERVICE_KEY,Authorization:'Bearer '+SERVICE_KEY}});
    if (!response.ok) throw new Error('lecture des devis précédents impossible : '+response.status);
    const previous = new Map((await response.json()).map(r=>[String(r.external_id),r.fees]));
    for (const row of batch) {
      const fees = previous.get(String(row.external_id));
      if (!fees?.devis_numero) continue;
      const metadata = Object.fromEntries(Object.entries(fees).filter(([k])=>k.startsWith('devis_')));
      row.fees = {...(row.fees || {}),...metadata};
    }
  }

  // Absence de compétence dans une réponse partielle ≠ retrait explicite de l'exigence.
  // 05/12/2026 (Laurent : logo Plaque W absent sur une mission tout juste acceptée) : extrait en fonction
  // réutilisable pour pouvoir l'appliquer à une fiche d'ORIGINE différente de la ligne elle-même (voir
  // plus bas) — fusionne, sans jamais écraser une donnée déjà connue, les caractéristiques véhicule et la
  // compétence Plaque W d'une ancienne fiche (« old ») dans la ligne courante.
  const fusionnerVehiculeConnu = (row, old) => {
    if (!old) return;
    // Un devis partiel ne doit jamais effacer les caractéristiques connues du même trajet.
    if (row.fees?.devis_numero) {
      const merged = {...(row.vehicle || {})};
      for (const k of ['brand','model','energy','category','gearbox']) {
        if ((!merged[k] || /^(inconnu[e]?|unknown)$/i.test(merged[k])) &&
            typeof old[k]==='string' && old[k].trim() && !/^(inconnu[e]?|unknown)$/i.test(old[k])) merged[k]=old[k];
      }
      if (Object.keys(merged).length) row.vehicle=merged;
    }
    const w=(Array.isArray(old?.competences)?old.competences:[]).filter(x=>typeof x==='string'&&/^(Plaque W|Plaque W garage obligatoire|Plaque W non obligatoire)$/i.test(x));
    // Le libellé de service confirmé (Plaque W canonique) prime sur le
    // marqueur négatif synthétique issu de la seule rubrique compétences.
    const current = row.vehicle?.competences || [];
    if(w.includes('Plaque W')) row.vehicle={...(row.vehicle||{}),competences:[...new Set([...current.filter(x=>x!=='Plaque W non obligatoire'),'Plaque W'])]};
    else if(!current.length && w.length) row.vehicle={...(row.vehicle||{}),competences:w};
  };
  for(const kind of ['disponible','acceptee']){
    const missing=rows.filter(r=>r.kind===kind&&/^\d{5,10}$/.test(String(r.external_id))&&(
      !(r.vehicle?.competences||[]).some(x=>/^(Plaque W|Plaque W garage obligatoire)$/i.test(x)) ||
      (r.fees?.devis_numero && ['brand','model','energy','category','gearbox'].some(k=>!r.vehicle?.[k]||/^(inconnu[e]?|unknown)$/i.test(r.vehicle[k])))
    ));
    for(let i=0;i<missing.length;i+=100){
      const batch=missing.slice(i,i+100);
      const params=new URLSearchParams({user_id:'eq.'+USER_ID,platform:'eq.Hiflow',kind:'eq.'+kind,external_id:'in.('+batch.map(r=>r.external_id).join(',')+')',select:'external_id,vehicle'});
      const response=await fetch(SUPABASE_URL+'/rest/v1/missions?'+params,{headers:{apikey:SERVICE_KEY,Authorization:'Bearer '+SERVICE_KEY}});
      if(!response.ok)throw new Error('lecture des compétences précédentes impossible : '+response.status);
      const previous=new Map((await response.json()).map(r=>[String(r.external_id),r.vehicle]));
      for(const row of batch) fusionnerVehiculeConnu(row, previous.get(String(row.external_id)));
    }
  }
  // 05/12/2026 (suite) : une mission qui passe « disponible » → « acceptee » change de n° (n° de
  // réservation, plus n° de trajet), donc la recherche ci-dessus (même kind + même external_id) ne peut
  // rien trouver au premier cycle où elle apparaît acceptée — la compétence Plaque W, pourtant déjà
  // confirmée pendant qu'elle était encore ouverte, restait donc invisible sur la fiche acceptée tant
  // qu'aucun cycle ultérieur n'avait, lui, déjà vu cette même réservation. On cherche donc ici, pour les
  // lignes acceptées encore sans exigence connue, l'ancienne fiche « disponible » du MÊME trajet — via le
  // n° de trajet lu sur la réservation (resaBucket), et non le n° de réservation.
  {
    const encoreManquantes = rows.filter(r=>r.kind==='acceptee'&&!(r.vehicle?.competences||[]).some(x=>/^(Plaque W|Plaque W garage obligatoire)$/i.test(x)));
    for (let i=0;i<encoreManquantes.length;i+=100) {
      const batch = encoreManquantes.slice(i,i+100);
      const parTrajet = new Map(batch.map(r => {
        const idj = String(resaBucket[String(r.external_id)]?.ids?.id_journey || '');
        return /^\d{5,10}$/.test(idj) ? [idj, r] : null;
      }).filter(Boolean));
      const ids = [...parTrajet.keys()];
      if (!ids.length) continue;
      const params=new URLSearchParams({user_id:'eq.'+USER_ID,platform:'eq.Hiflow',kind:'eq.disponible',external_id:'in.('+ids.join(',')+')',select:'external_id,vehicle'});
      const response=await fetch(SUPABASE_URL+'/rest/v1/missions?'+params,{headers:{apikey:SERVICE_KEY,Authorization:'Bearer '+SERVICE_KEY}});
      if(!response.ok)throw new Error('lecture des compétences du trajet d’origine impossible : '+response.status);
      for (const r of await response.json()) {
        const row = parTrajet.get(String(r.external_id));
        if (row) fusionnerVehiculeConnu(row, r.vehicle);
      }
    }
  }

  // Preserve a previously complete window only when the current known bound agrees.
  // Never combine bounds from two different appointments.
  for (const kind of ['disponible','acceptee']) {
    const incomplete = rows.filter(r=>r.kind===kind && /^\d{5,10}$/.test(String(r.external_id)) &&
      ((Boolean(r.pickup_start) !== Boolean(r.pickup_end)) || (Boolean(r.delivery_start) !== Boolean(r.delivery_end))));
    for(let i=0;i<incomplete.length;i+=100){
      const batch=incomplete.slice(i,i+100);
      const params=new URLSearchParams({user_id:'eq.'+USER_ID,platform:'eq.Hiflow',kind:'eq.'+kind,external_id:'in.('+batch.map(r=>r.external_id).join(',')+')',select:'external_id,pickup_start,pickup_end,delivery_start,delivery_end'});
      const response=await fetch(SUPABASE_URL+'/rest/v1/missions?'+params,{headers:{apikey:SERVICE_KEY,Authorization:'Bearer '+SERVICE_KEY}});
      if(!response.ok) throw new Error('lecture des créneaux précédents impossible : '+response.status);
      const previous=new Map((await response.json()).map(r=>[String(r.external_id),r]));
      for(const row of batch){
        const prior=previous.get(String(row.external_id));
        if(!prior) continue;
        for(const prefix of ['pickup','delivery']){
          const a=prefix+'_start', b=prefix+'_end';
          if(row[a] && row[b]) continue;
          if(!prior[a] || !prior[b] || Date.parse(prior[a])>Date.parse(prior[b])) continue;
          if(!row[a] && !row[b]) continue;
          if(row[a] && Date.parse(row[a])!==Date.parse(prior[a])) continue;
          if(row[b] && Date.parse(row[b])!==Date.parse(prior[b])) continue;
          row[a]=row[a] || prior[a]; row[b]=row[b] || prior[b];
        }
      }
    }
  }
  { const currentAvailable = rows.filter(r=>r.kind==='disponible'&&r.status==='disponible');
    console.log('[hiflow-sync] couverture après fusion : '+JSON.stringify({total:currentAvailable.length,complete:currentAvailable.filter(r=>r.pickup_start&&r.pickup_end&&r.delivery_start&&r.delivery_end).length})); }

  await supabaseUpsert(SUPABASE_URL, SERVICE_KEY, 'missions', rows, 'user_id,platform,external_id,kind');

  // Persist the detail cursor only after the mission rows containing fetched appointment slots are durable.
  if (horairesTraitees > 0) {
    const totalHoraires = Math.max(1, totalHorairesCurseur);
    const position = (offsetCurseurHoraires + horairesTraitees) % totalHoraires;
    await supabaseUpsert(SUPABASE_URL, SERVICE_KEY, 'plateforme_curseurs',
      [{ user_id:USER_ID, platform:'Hiflow-details', position, updated_at:new Date().toISOString() }],
      'user_id,platform');
    console.log('[hiflow-sync] curseur fiches horaires enregistré après sauvegarde des missions : '+position+'/'+totalHoraires);
  }

  // Sécurité (comme purgerApresLecture côté téléphone) : ne JAMAIS marquer « plus_vue » sur une lecture
  // incomplète (une région en échec = ses missions, pourtant peut-être toujours bien disponibles, seraient
  // sinon effacées à tort). On ne fait ce ménage que quand les 17 régions ont été lues avec succès.
  // National fallback remains for departments not mapped to a confirmed region.
  if (regionsOk === REGIONS.length) {
    // Compare stored available IDs in bounded pages, then patch only absent IDs.
    const seen = new Set(rows.filter(r => r.platform === PLATFORM && r.kind === 'disponible' && r.status === 'disponible').map(r => String(r.external_id)));
    const missing = [];
    const scope = {user_id:'eq.'+USER_ID,platform:'eq.'+PLATFORM,kind:'eq.disponible',status:'eq.disponible'};
    for (let offset = 0;; offset += 500) {
      const params = new URLSearchParams({...scope,select:'external_id',order:'external_id.asc',limit:'500',offset:String(offset)});
      const response = await fetch(SUPABASE_URL+'/rest/v1/missions?'+params,{headers:{apikey:SERVICE_KEY,Authorization:'Bearer '+SERVICE_KEY}});
      if (!response.ok) throw new Error('lecture missions disponibles : '+response.status);
      const page = await response.json();
      for (const row of page) if (/^[\w-]{1,64}$/.test(String(row.external_id)) && !seen.has(String(row.external_id))) missing.push(String(row.external_id));
      if (page.length < 500) break;
    }
    // Preserve the existing empty-scan safeguard pending explicit empty-list validation.
    if (seen.size) {
      for (let i=0;i<missing.length;i+=100) {
        const params = new URLSearchParams({...scope,external_id:'in.('+missing.slice(i,i+100).join(',')+')'});
        await supabasePatch(SUPABASE_URL,SERVICE_KEY,'missions',params.toString(),{status:'plus_vue'});
      }
      console.log('[hiflow-sync] missions disparues : '+missing.length);
    }
  }

  // Update quotations for journeys no longer in the available list, using only
  // existing mission rows belonging to this conveyor; never invent an itinerary.
  const currentIds = new Set(rows.filter(r=>r.kind==='disponible').map(r=>String(r.external_id)));
  const archivedIds = [...observedJourneys].filter(id=>/^\d{5,10}$/.test(id)&&!currentIds.has(id));
  for (let i=0;i<archivedIds.length;i+=100) {
    const ids=archivedIds.slice(i,i+100);
    const params=new URLSearchParams({user_id:'eq.'+USER_ID,platform:'eq.Hiflow',kind:'eq.disponible',external_id:'in.('+ids.join(',')+')',select:'external_id,fee,fees,vehicle'});
    const response=await fetch(SUPABASE_URL+'/rest/v1/missions?'+params,{headers:{apikey:SERVICE_KEY,Authorization:'Bearer '+SERVICE_KEY}});
    if(!response.ok) throw new Error('lecture historique devis : '+response.status);
    for(const row of await response.json()){
      const q=CPSync.devisPour(row,'disponible',devisBucket);
      if(q && /^(pending|sent|submitted|waiting|en attente|accepted)$/i.test(q.statut)){
        const updated=CPSync.appliquerDevis({...row},q);
        await supabasePatch(SUPABASE_URL,SERVICE_KEY,'missions',new URLSearchParams({user_id:'eq.'+USER_ID,platform:'eq.Hiflow',kind:'eq.disponible',external_id:'eq.'+row.external_id}).toString(),{fee:updated.fee,fees:updated.fees,...(updated.vehicle ? {vehicle:updated.vehicle} : {})});
      } else {
        const previous=devisBucket[String(row.fees?.devis_numero)];
        if(previous && String(previous.id_journey)===String(row.external_id) && /^(rejected|deleted|refused|cancel)/i.test(previous.statut)){
          await supabasePatch(SUPABASE_URL,SERVICE_KEY,'missions',new URLSearchParams({user_id:'eq.'+USER_ID,platform:'eq.Hiflow',kind:'eq.disponible',external_id:'eq.'+row.external_id}).toString(),{fees:{...row.fees,devis_refuse:1}});
        }
      }
    }
  }

  if (facturesLues) {
    const factureRows = CPSync.buildFactures(store, USER_ID);
    if (factureRows.length) await supabaseUpsert(SUPABASE_URL, SERVICE_KEY, 'factures', factureRows, 'user_id,platform,external_id');
  }

  // 12/12/2026 (Laurent : « pourquoi on voit encore ça » — le pavé région par région, ajouté par lui-même
  // le 09/12/2026 pour du diagnostic, s'affichait à CHAQUE synchronisation dans Alertes) : la lecture des
  // devis s'arrête volontairement au bout d'un budget de temps/pages (cf. pagination devis ci-dessus,
  // « budget atteint, couverture partielle ») — ce n'est pas une panne, mais ça marque quand même
  // statut='partiel', donc ok=false ci-dessous, et comme ce plafond est quasiment toujours atteint le
  // message complet (dont le détail de chacune des 17 régions) ressortait en continu dans l'écran
  // Alertes de l'utilisateur. Quand ce plafond devis est la SEULE chose à signaler (toutes les régions
  // ont bien lu, aucune autre erreur) on n'écrit plus que le résumé court ; dès qu'une région échoue
  // réellement ou qu'autre chose cloche, le détail complet reste affiché comme avant.
  const seulementPlafondDevis = regionsOk === REGIONS.length && typeof detail === 'string' && detail.startsWith('devis: pagination devis : budget atteint');
  const messageEtat = seulementPlafondDevis
    ? `${rows.length} missions, ${regionsOk}/${REGIONS.length} régions · devis : couverture partielle (plafond habituel)`
    : [`${rows.length} missions, ${regionsOk}/${REGIONS.length} régions`, detail, ...regionResults].filter(Boolean).join(' · ');
  const etatResp = await fetch(`${SUPABASE_URL}/rest/v1/sources_etat?on_conflict=user_id,platform`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, Prefer: 'resolution=merge-duplicates,return=minimal' },
    // 22/12/2026 (Laurent : « je veux que tout soit au vert quand il n'y a pas de problème particulier ») :
    // le plafond devis (seulementPlafondDevis ci-dessus) marquait statut='partiel' même quand ce n'était que
    // lui et que toutes les régions avaient bien lu — ok restait donc toujours à false (jamais vert) pour une
    // situation déjà reconnue comme non problématique (cf. commentaire plus haut, « plafond habituel »).
    body: JSON.stringify([{ user_id: USER_ID, platform: PLATFORM, lu_le: new Date().toISOString(), maj_le: new Date().toISOString(), ok: (statut === 'ok' || seulementPlafondDevis) && regionsOk === REGIONS.length, message: messageEtat }]),
  }).catch((e) => { console.error(`[hiflow-sync] écriture sources_etat échouée : ${e.message}`); return null; });
  if (etatResp && !etatResp.ok) console.error(`[hiflow-sync] sources_etat refusé (${etatResp.status}) : ${(await etatResp.text()).slice(0, 300)}`);

  // 21/11/2026 : corrige un bug constaté en réel (Laurent) — le robot synchronisait avec succès depuis le
  // 19/11 (confirmé par sources_etat et par le nombre de missions à jour), mais ne mettait jamais à jour
  // plateforme_identifiants.derniere_sync_at/derniere_sync_statut, la SEULE chose que l'écran Réglages lit
  // (majStatutAuto, plateformes.js) : l'app affichait donc « Pas encore de synchro » indéfiniment malgré un
  // robot parfaitement fonctionnel. sources_etat et plateforme_identifiants sont deux tables distinctes,
  // jamais synchronisées entre elles jusqu'ici.
  try {
    await supabasePatch(SUPABASE_URL, SERVICE_KEY, 'plateforme_identifiants',
      `user_id=eq.${USER_ID}&platform=eq.${PLATFORM}`,
      { derniere_sync_at: new Date().toISOString(), derniere_sync_statut: statut });
  } catch (e) { console.error(`[hiflow-sync] écriture plateforme_identifiants échouée : ${e.message}`); }

  console.log(`[hiflow-sync] [${USER_ID}] résumé : statut=${statut} · ${rows.length} missions · régions ${regionsOk}/${REGIONS.length}` + (detail ? ` · ${detail}` : ''));
  return { statut, nb_missions: rows.length, regions_ok: regionsOk, regions_total: REGIONS.length, detail };
}

// 21/11/2026 : point d'entrée multi-convoyeurs — remplace l'ancien runSync() mono-utilisateur
// (qui lisait HIFLOW_USER_ID dans l'environnement). Chaque convoyeur est traité l'un après l'autre
// (jamais en parallèle : un seul navigateur Chromium à la fois, mémoire Cloud Run limitée) et avec
// ses propres identifiants Hiflow ; l'échec d'un convoyeur (login refusé, panne réseau...) est
// consigné et n'empêche jamais la synchro des suivants.
async function runSync() {
  const SUPABASE_URL = env('SUPABASE_URL');
  const SERVICE_KEY = env('SUPABASE_SERVICE_ROLE_KEY');

  const userIds = await listerUtilisateursHiflowActifs(SUPABASE_URL, SERVICE_KEY);
  if (!userIds.length) {
    console.log('[hiflow-sync] aucun convoyeur avec identifiant Hiflow actif à synchroniser');
    return { utilisateurs: 0, resultats: [] };
  }

  const resultats = [];
  for (const userId of userIds) {
    try {
      const resultat = await syncUnUtilisateur(SUPABASE_URL, SERVICE_KEY, userId);
      resultats.push({ user_id: userId, ...resultat });
    } catch (e) {
      console.error(`[hiflow-sync] [${userId}] échec complet : ${e.message}`);
      // Même en cas d'échec total avant toute lecture (ex : identifiant Hiflow introuvable/invalide dans
      // Vault), on remonte le statut dans sources_etat et plateforme_identifiants pour que la pastille et
      // l'alerte de l'utilisateur concerné réagissent — sans ça, seuls les logs Cloud Run le sauraient.
      try {
        await fetch(`${SUPABASE_URL}/rest/v1/sources_etat?on_conflict=user_id,platform`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, Prefer: 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify([{ user_id: userId, platform: PLATFORM, lu_le: new Date().toISOString(), maj_le: new Date().toISOString(), ok: false, message: e.message }]),
        });
        await supabasePatch(SUPABASE_URL, SERVICE_KEY, 'plateforme_identifiants', `user_id=eq.${userId}&platform=eq.${PLATFORM}`, { derniere_sync_at: new Date().toISOString(), derniere_sync_statut: 'erreur' });
      } catch (e2) { console.error(`[hiflow-sync] [${userId}] écriture du statut d'échec impossible : ${e2.message}`); }
      resultats.push({ user_id: userId, statut: 'erreur', detail: e.message });
    }
  }
  console.log(`[hiflow-sync] terminé : ${resultats.length} convoyeur(s) traité(s)`);
  return { utilisateurs: resultats.length, resultats };
}

const server = http.createServer(async (req, res) => {
  if (req.url === '/health') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ status: 'ok' })); return; }
  if (req.method !== 'POST' || req.url !== '/sync') { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'not_found' })); return; }
  // Preserve the application authentication guard until Cloud Run IAM is verified.
  const expected = process.env.HIFLOW_SYNC_SECRET;
  if (!expected || req.headers['x-sync-secret'] !== expected) { res.writeHead(401, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'unauthorized' })); return; }
  try {
    const result = await runSync();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(result));
  } catch (e) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: e.message }));
  }
});

const PORT = process.env.PORT || 8080;
server.listen(PORT, () => console.log(`hiflow-sync à l'écoute sur ${PORT}`));

module.exports = { runSync };
