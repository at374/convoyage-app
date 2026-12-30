/* Robot de synchronisation DriiveMe -> Supabase, pour Cloud Run.
 *
 * Même esprit que hiflow-sync.cjs (voir ce fichier pour le contexte général) : jamais de mot de passe
 * tapé « à la main » ici au sens d'improvisé — les identifiants sont lus (chiffrés) dans Supabase Vault
 * juste avant de se connecter, avec un vrai navigateur (Playwright) qui remplit le formulaire visible de
 * driiveme.com, exactement comme le ferait Laurent. Les réponses lues sont celles que le site envoie déjà
 * à son propre navigateur (fragment HTML « component/transport-list »), jamais une requête interne
 * reconstruite par nous.
 *
 * Différence majeure avec Hiflow : DriiveMe se lit par département (~101) et par « côté » (départ / arrivée),
 * soit environ 200 recherches — trop long pour un seul appel. Comme le fait déjà le téléphone (cerveau.js),
 * ce service tourne par LOT (quelques départements à la fois) à chaque appel, et garde sa position (curseur)
 * dans la table Supabase « plateforme_curseurs » pour reprendre où il s'était arrêté à l'appel suivant.
 * Cloud Scheduler doit donc appeler /sync toutes les ~5 minutes pour couvrir la France en continu.
 *
 * Anti-blocage (29/11/2026, suite à un vrai blocage Cloudflare HTTP 429 « trop de lectures ») :
 *  - La session de connexion (cookies) est gardée d'un appel à l'autre (table plateforme_sessions) —
 *    on ne se reconnecte que lorsqu'elle s'avère vraiment expirée, jamais systématiquement.
 *  - Un blocage Cloudflare déclenche une pause qui s'allonge à chaque échec consécutif (20 → 40 → 80 →
 *    160 min, plafonnée à 180 min) ; tant qu'elle n'est pas écoulée (prochain_essai, table sources_etat),
 *    l'appel entier est sauté sans la moindre requête vers driiveme.com.
 *
 * LIMITE CONNUE (V1 de ce service, volontairement simple pour démarrer) :
 *  - Pas encore de lecture des fiches détail (créneaux horaires exacts, adresse précise, véhicule) :
 *    seules les informations de la liste (ville, département, prix, dates du jour, distance) sont envoyées.
 *  - Pas encore de lecture de « Mes réservations » DriiveMe (missions acceptées) ni de purge des missions
 *    disparues (« plus_vue ») : tant que la rotation complète n'est pas bouclée, on ne sait pas qu'une
 *    mission a vraiment disparu plutôt que simplement pas encore relue. Seuls des ajouts / mises à jour
 *    sont envoyés pour l'instant — jamais de suppression hâtive.
 *
 * Variables d'environnement requises :
 *   SUPABASE_URL              URL du projet Supabase
 *   SUPABASE_SERVICE_ROLE_KEY clé service_role (jamais exposée côté application/client)
 *   DRIIVEME_SYNC_SECRET      secret partagé avec Cloud Scheduler (en-tête X-Sync-Secret)
 *   DRIIVEME_USER_ID          uuid Supabase (auth.users.id) pour qui on synchronise
 *   PORT                      port HTTP (fourni par Cloud Run)
 *   DRIIVEME_LOT              (optionnel) nombre de départements (x2 côtés) lus par appel — défaut 4
 *   DRIIVEME_REGION_PRIORITAIRE (optionnel) code région de REPLI (CPGeo.REGIONS, ex. "ARA") relu en boucle
 *                              rapide (voir LOT_REGION) EN PLUS de la rotation nationale ci-dessus ; vide/
 *                              absent = désactivé, aucun changement de comportement. 30/11/2026 (Laurent : sa
 *                              région, Auvergne-Rhône-Alpes, doit se rafraîchir toutes les 30 min plutôt que
 *                              d'attendre le tour national complet, ~8h) — demande volontairement limitée à
 *                              SA région (et espacée de 30 min, pas à chaque appel) après l'avoir chiffré avec
 *                              lui : toute la relire à chaque appel (10 min) aurait multiplié le trafic par 6
 *                              en continu, soit le genre de volume qui a déclenché le blocage Cloudflare
 *                              corrigé plus tôt ce jour. DEPUIS : piloté depuis les Réglages de l'app
 *                              (reglages.region_prioritaire, menu déroulant — jamais de texte libre), qui ont
 *                              toujours priorité sur cette variable ; elle ne sert plus que de valeur de repli
 *                              (ligne absente en base) ou pour un déploiement sans interface de réglage.
 *   DRIIVEME_LOT_REGION        (optionnel) nombre de départements régionaux (x2 côtés) lus par appel — défaut 8
 *                              (avec 12 départements ARA = 24 passes, 8/appel boucle la région en 3 appels,
 *                              donc ~30 min au rythme Cloud Scheduler de ~10 min/appel)
 */
'use strict';
const http = require('node:http');
const { chromium } = require('playwright');
const CPGeo = require('./driiveme-vendor/geo.js');
const GeoEurope = require('./geo-europe.cjs');
const CPVillesEtranger = require('./driiveme-vendor/geo-villes-etranger.js');
const CPDriiveMe = require('./driiveme-vendor/driiveme.js');
const CPSync = require('./driiveme-vendor/sync-core.js');
const { evaluerAlertesFiltrees } = require('./alertes-filtre.cjs');

const PLATFORM = 'DriiveMe';
const BASE_URL = 'https://www.driiveme.com';
const LOGIN_URL = BASE_URL + '/fr-FR/connexion.html';
const PAUSE_VILLE_MS = 7000, PAUSE_PAGE_MS = 3000, MAX_PAGES = 22, TAILLE_PAGE = CPDriiveMe.TAILLE_PAGE;
// 30/11/2026 (Laurent : « beaucoup d'heures non précisées alors qu'on a toujours un créneau entre heure et
// heure ») : la liste (parseListe) ne donne que le jour ; seule la fiche détail de chaque mission
// (parseDetail) donne le créneau horaire exact. La visiter pour TOUTES les missions à CHAQUE lecture
// multiplierait le trafic vers DriiveMe par le nombre de missions vues par lot — le genre de volume qui a
// déjà causé un blocage Cloudflare. DETAIL_MAX_PAR_APPEL plafonne le nombre de fiches détail visitées en
// plus par appel (une rafale inhabituelle de nouvelles missions ne doit pas, à elle seule, démultiplier le
// trafic d'un coup) ; les missions non traitées cette fois faute de place gardent leur créneau jour tant
// qu'une place ne se libère pas.
//
// 30/11/2026 (suite) : les missions neuves restent prioritaires sur ce quota. Mais une mission déjà connue
// de Supabase dont la fiche détail n'a encore jamais pu être lue avec succès (adresse/véhicule absents, cf.
// colonne adresse_tentatives) reste éligible au budget restant, jusqu'à MAX_TENTATIVES_ADRESSE essais —
// sinon une rafale dépassant le quota d'un coup (scan national) laissait ces missions sans adresse pour
// toujours (« déjà connue » = jamais retentée, constaté : 482 missions disponibles sans adresse en base).
// Au-delà de MAX_TENTATIVES_ADRESSE échecs, on arrête de la retenter : soit la page ne donne vraiment pas
// l'adresse pour cette mission, soit elle a disparu — pas la peine de continuer à payer le quota pour elle.
const PAUSE_DETAIL_MS = 4000, DETAIL_MAX_PAR_APPEL = 20, MAX_TENTATIVES_ADRESSE = 8;
// 30/11/2026 (Laurent : région de résidence relue plus souvent que le reste de la France, choisie dans les
// Réglages de l'app — cf. lireRegionPrioritaire ci-dessous) : en plus de la rotation nationale normale
// (listePassesNationale, un tour complet ~8h), on relit en boucle les départements d'UNE région prioritaire
// à un rythme indépendant et bien plus rapide — 30 min pour boucler toute la région, au lieu d'attendre le
// tour national complet. Désactivé par défaut (aucun réglage et variable d'environnement absente) pour ne
// rien changer tant que ce n'est pas explicitement configuré ; LOT_REGION est dimensionné pour qu'une région
// de 12 départements (24 passes départ + arrivée) boucle en 3 appels (~10 min chacun) = ~30 min.
const REGION_PRIORITAIRE_DEFAUT = (process.env.DRIIVEME_REGION_PRIORITAIRE || '').trim();
const LOT_REGION = Math.max(1, Number(process.env.DRIIVEME_LOT_REGION) || 8);
// 05/12/2026 (Laurent : « on peut maintenant intégrer les missions à l'étranger car certains convoyeurs les
// font », puis « on va lire toute l'Europe driiveme mais en sécurisant la lecture pour ne pas se faire
// bloquer, prend le mieux pour ne pas se faire bloquer », puis « les filtres pays seront intégrés à
// Convoyage Ultra ») : rotation supplémentaire, indépendante de la rotation nationale (départements français)
// ci-dessus, sur les villes-pivots de geo-villes-etranger.js (CPVillesEtranger) — DÉSACTIVÉE par défaut
// (reglages.pays_actifs vide tant que Laurent n'a rien coché dans les Réglages de l'app). LOT_ETRANGER est
// volontairement petit (bien plus petit que LOT/LOT_REGION) : contrairement aux départements français, une
// ville-pivot étrangère n'est jamais recoupée par un chef-lieu voisin proche — priorité donnée à « ne pas se
// faire bloquer » sur la vitesse de la rotation, conformément à la demande explicite de prudence.
const LOT_ETRANGER = Math.max(1, Number(process.env.DRIIVEME_LOT_ETRANGER) || 2);

function env(name) {
  const v = process.env[name];
  if (!v) throw new Error("variable d'environnement manquante: " + name);
  return v;
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
// Variation symétrique autour de la base (70 % à 130 %) plutôt qu'un simple étirement vers le haut :
// un rythme vraiment varié (parfois plus court, parfois plus long) sans ralentir la rotation en
// moyenne (la moyenne reste la base), pour éviter un trafic trop mécanique vers DriiveMe.
function sleepAvecGigue(baseMs) { return sleep(Math.round(baseMs * (0.7 + Math.random() * 0.6))); }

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

// ---------- Curseur de rotation (table plateforme_curseurs, V322) ----------
// `cle` permet de garder, sous la même table, un curseur INDÉPENDANT pour la rotation régionale prioritaire
// (30/11/2026) sans toucher au curseur national ni à la table — une simple valeur de `platform` différente.
// Fiche refusée (401) alors que les listes répondent vides sans erreur : session morte. On se reconnecte au
// plus une fois toutes les 6 h (les reconnexions répétées ont déjà fait bloquer le compte).
async function reconnexionPermise(url, key, userId) {
  const minute = Math.floor(Date.now() / 60000);
  const derniere = await lireCurseur(url, key, userId, 'DriiveMe:reconnexion').catch(() => minute);
  if (derniere && minute - derniere < 360) return false;
  await ecrireCurseur(url, key, userId, minute, 'DriiveMe:reconnexion');
  console.log('[driiveme-sync] session refusée (401) : reconnexion, le lot sera relu au prochain passage');
  return true;
}
async function lireCurseur(url, key, userId, cle = PLATFORM) {
  const r = await fetch(`${url}/rest/v1/plateforme_curseurs?user_id=eq.${userId}&platform=eq.${encodeURIComponent(cle)}&select=position`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  if (!r.ok) return 0;
  const rows = await r.json();
  return (rows && rows[0] && Number.isFinite(rows[0].position)) ? rows[0].position : 0;
}
async function ecrireCurseur(url, key, userId, position, cle = PLATFORM) {
  await supabaseUpsert(url, key, 'plateforme_curseurs', [{ user_id: userId, platform: cle, position, updated_at: new Date().toISOString() }], 'user_id,platform');
}
// ---------- Session persistante (table plateforme_sessions, 29/11/2026) ----------
// Avant ce commit, runSync() se reconnectait TOUJOURS depuis zéro (navigateur neuf + formulaire de connexion
// rempli) à CHAQUE appel — soit jusqu'à ~280 connexions/jour (Cloud Scheduler toutes les ~5 min, 24h/24). Ce
// rythme de reconnexion a fini par faire bloquer le compte par l'anti-robot de DriiveMe (Cloudflare, HTTP 429
// « trop de lectures », constaté le 29/11/2026). On garde maintenant les cookies de connexion (Playwright
// storageState) d'un appel à l'autre, et on ne se reconnecte que quand cette session restaurée s'avère
// vraiment expirée — au lieu de le faire systématiquement.
async function lireSession(url, key, userId) {
  const r = await fetch(`${url}/rest/v1/plateforme_sessions?user_id=eq.${userId}&platform=eq.${PLATFORM}&select=state`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  if (!r.ok) return null;
  const rows = await r.json();
  return (rows && rows[0] && rows[0].state) || null;
}
async function ecrireSession(url, key, userId, state) {
  await supabaseUpsert(url, key, 'plateforme_sessions', [{ user_id: userId, platform: PLATFORM, state, updated_at: new Date().toISOString() }], 'user_id,platform');
}
async function lireCycle(url, key, userId) {
  const q = new URLSearchParams({ user_id: 'eq.' + userId, platform: 'eq.' + PLATFORM, select: 'cycle_started_at,failed' });
  const r = await fetch(url + '/rest/v1/plateforme_sync_cycles?' + q.toString(), { headers: { apikey: key, Authorization: 'Bearer ' + key } });
  if (!r.ok) throw new Error('lecture plateforme_sync_cycles: ' + r.status + ' ' + await r.text());
  const rows = await r.json(); return rows && rows[0] ? rows[0] : null;
}
async function ecrireCycle(url, key, userId, cycleStartedAt, failed) {
  await supabaseUpsert(url, key, 'plateforme_sync_cycles', [{ user_id: userId, platform: PLATFORM, cycle_started_at: cycleStartedAt, failed: !!failed, updated_at: new Date().toISOString() }], 'user_id,platform');
}
async function marquerMissionsAbsentes(url, key, userId, cycleStartedAt) {
  const q = new URLSearchParams({ user_id: 'eq.' + userId, platform: 'eq.' + PLATFORM, kind: 'eq.disponible', status: 'eq.disponible', last_seen_at: 'lt.' + cycleStartedAt });
  const r = await fetch(url + '/rest/v1/missions?' + q.toString(), { method: 'PATCH', headers: { 'Content-Type': 'application/json', apikey: key, Authorization: 'Bearer ' + key, Prefer: 'return=minimal' }, body: JSON.stringify({ status: 'plus_vue' }) });
  if (!r.ok) throw new Error('marquage missions DriiveMe absentes: ' + r.status + ' ' + await r.text());
}
// 01/12/2026 (Laurent : des fiches réservées sur DriiveMe — donc disparues du site — restaient affichées
// « disponible » dans l'app avec un « vérifié le » vieux de 2-3 jours) : la purge ci-dessus exige un tour
// national ENTIER sans le moindre accroc (cf. `cycleFailed`) — avec ~202 lots et des blocages Cloudflare
// réguliers (pauses de 20 à 180 min), un tour parfaitement propre de bout en bout est rarissime, donc cette
// purge ne se déclenche quasiment jamais en pratique et les fiches réservées restent indéfiniment.
//
// Purge PRÉCISE (remplace le seuil fixe en heures testé plus tôt dans la journée) : on sait exactement,
// département par département et par côté (départ/arrivée), quand chaque zone a été relue avec succès pour
// la dernière fois (table plateforme_passes_etat, alimentée à chaque passe réussie). Une mission est marquée
// disparue dès que LA zone où elle vit (son département de départ, côté « depart », OU son département
// d'arrivée, côté « arrivee ») a été relue APRÈS sa dernière apparition sans qu'elle y réapparaisse — preuve
// certaine, pas une estimation de durée. Beaucoup plus réactif qu'un seuil fixe pour les zones lues souvent,
// et sans le risque de retirer à tort une mission dont la zone n'a tout simplement pas encore été relue.
function dedupliquerPassesReussies(passes) {
  const uniques = new Map();
  for (const p of passes) {
    const k = p.cote + '|' + p.dep;
    const precedent = uniques.get(k);
    if (!precedent || Date.parse(p.debut) > Date.parse(precedent.debut)) uniques.set(k, p);
  }
  return [...uniques.values()];
}
async function enregistrerPassesReussies(url, key, userId, passesReussies) {
  if (!passesReussies.length) return;
  // Horodatage du début de la passe, jamais de sa fin.
  const lignes = dedupliquerPassesReussies(passesReussies).map((p) => ({ user_id: userId, platform: PLATFORM, cote: p.cote, dep: p.dep, lu_le: p.debut }));
  await supabaseUpsert(url, key, 'plateforme_passes_etat', lignes, 'user_id,platform,cote,dep');
}
async function marquerMissionsDisparuesPrecisement(url, key, userId, passesReussies, idsVus) {
  const [rEtat, rMissions] = await Promise.all([
    fetch(`${url}/rest/v1/plateforme_passes_etat?user_id=eq.${userId}&platform=eq.${PLATFORM}&select=cote,dep,lu_le`, { headers: { apikey: key, Authorization: `Bearer ${key}` } }),
    fetch(`${url}/rest/v1/missions?user_id=eq.${userId}&platform=eq.${PLATFORM}&kind=eq.disponible&status=eq.disponible&select=external_id,from_department,to_department,last_seen_at`, { headers: { apikey: key, Authorization: `Bearer ${key}` } }),
  ]);
  if (!rEtat.ok) throw new Error('lecture plateforme_passes_etat: ' + rEtat.status + ' ' + await rEtat.text());
  if (!rMissions.ok) throw new Error('lecture missions (purge précise): ' + rMissions.status + ' ' + await rMissions.text());
  // Ne pas réutiliser les anciens horodatages potentiellement erronés.
  const etat = new Map(dedupliquerPassesReussies(passesReussies).map((x) => [x.cote + '|' + x.dep, x.debut]));
  const missions = await rMissions.json();
  const idsDisparus = missions.filter((m) => {
    const vuDepart = m.from_department && etat.get('depart|' + m.from_department);
    const vuArrivee = m.to_department && etat.get('arrivee|' + m.to_department);
    if (idsVus.has(String(m.external_id))) return false;
    const vu = Date.parse(m.last_seen_at);
    return (vuDepart && Date.parse(vuDepart) > vu) || (vuArrivee && Date.parse(vuArrivee) > vu);
  }).map((m) => m.external_id);
  if (!idsDisparus.length) return 0;
  const q = new URLSearchParams({ user_id: 'eq.' + userId, platform: 'eq.' + PLATFORM, kind: 'eq.disponible', status: 'eq.disponible', external_id: 'in.(' + idsDisparus.map(encodeURIComponent).join(',') + ')' });
  const r = await fetch(url + '/rest/v1/missions?' + q.toString(), { method: 'PATCH', headers: { 'Content-Type': 'application/json', apikey: key, Authorization: 'Bearer ' + key, Prefer: 'return=minimal' }, body: JSON.stringify({ status: 'plus_vue' }) });
  if (!r.ok) throw new Error('marquage missions DriiveMe disparues (précis): ' + r.status + ' ' + await r.text());
  return idsDisparus.length;
}
// Filet de secours (seuil large, 48h) pour les cas que la purge précise ci-dessus ne couvre pas : missions
// sans département connu (ex. export étranger), ou avant que plateforme_passes_etat ne soit assez rempli
// (premier déploiement). Tourne lui aussi à chaque appel, indépendamment du tour national.
// 20/12/2026 (Laurent : « si la fiche est inscrite réservée elle n'est plus disponible donc elle doit
// disparaître tout de suite » puis « réservé ou inaccessible veut dire qu'elles ne sont pas disponibles ») :
// jusqu'ici, `estReservee` et le 404/410 n'étaient vérifiés que dans le recontrôle borné des anciennes fiches
// (3 par tour, cf. plus bas) — la boucle qui lit la fiche détail des missions NEUVES et du rattrapage
// adresse/véhicule (jusqu'à 20 par tour) récupérait pourtant la MÊME page et ignorait totalement ces deux
// signaux, se contentant d'essayer d'en extraire adresse/véhicule. Une mission réservée ou retirée entre son
// apparition dans la liste et la lecture de sa fiche détail (quelques minutes plus tard, vu la pause de 4 s
// entre chaque fiche) restait donc « disponible » jusqu'à ce que le recontrôle lent (3/tour) ou le filet de
// 12h la rattrape. Appelée désormais aussi depuis cette boucle (réservée OU introuvable) pour couper court dès
// la première détection, sur n'importe quelle lecture de fiche détail, pas seulement le recontrôle dédié.
async function marquerMissionReservee(url, key, userId, externalId) {
  const q = new URLSearchParams({ user_id: 'eq.' + userId, platform: 'eq.' + PLATFORM, kind: 'eq.disponible', status: 'eq.disponible', external_id: 'eq.' + externalId });
  const r = await fetch(url + '/rest/v1/missions?' + q.toString(), { method: 'PATCH', headers: { 'Content-Type': 'application/json', apikey: key, Authorization: 'Bearer ' + key, Prefer: 'return=minimal' }, body: JSON.stringify({ status: 'plus_vue' }) });
  if (!r.ok) throw new Error('marquage mission DriiveMe réservée: ' + r.status + ' ' + await r.text());
}
async function marquerMissionsStagnantes(url, key, userId, heures) {
  const seuil = new Date(Date.now() - heures * 3600 * 1000).toISOString();
  const q = new URLSearchParams({ user_id: 'eq.' + userId, platform: 'eq.' + PLATFORM, kind: 'eq.disponible', status: 'eq.disponible', last_seen_at: 'lt.' + seuil, select: 'external_id' });
  const r = await fetch(url + '/rest/v1/missions?' + q.toString(), { method: 'PATCH', headers: { 'Content-Type': 'application/json', apikey: key, Authorization: 'Bearer ' + key, Prefer: 'return=representation' }, body: JSON.stringify({ status: 'plus_vue' }) });
  if (!r.ok) throw new Error('marquage missions DriiveMe stagnantes: ' + r.status + ' ' + await r.text());
  return (await r.json()).length;
}
// 05/12/2026 (Laurent : « pourquoi il est écrit 1982 trajets disponibles et qu'il n'en affiche que 582/574 sur
// Convoyage Ultra ») : TOUS les filets ci-dessus (absentes, précise par zone, stagnantes) ne sélectionnent leurs
// candidats que par fraîcheur de `last_seen_at` — jamais par l'échéance propre de la mission. Une mission dont
// `last_seen_at` redevient récent pour une raison quelconque sans avoir été réellement revérifiée (ex. une
// restauration manuelle en base, comme celle du 04/12/2026, cf. commentaire « URGENCE PRODUCTION » plus haut)
// échappe alors à tous ces filets indéfiniment, alors même que sa fenêtre de livraison (ou à défaut de prise en
// charge) est déjà passée — ce qui ne peut arriver pour une mission réellement encore disponible. Purge directe
// en base (fonction cp_purger_missions_echeance_passee, migration 006), sans requête vers le site donc sans
// limite de nombre ni risque Cloudflare, et sans dépendre de `last_seen_at`.
async function purgerMissionsEcheancePassee(url, key, userId, graceHeures) {
  const r = await fetch(url + '/rest/v1/rpc/cp_purger_missions_echeance_passee', { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: key, Authorization: 'Bearer ' + key }, body: JSON.stringify({ p_user_id: userId, p_platform: PLATFORM, p_grace_heures: graceHeures }) });
  if (!r.ok) throw new Error('purge missions DriiveMe par échéance: ' + r.status + ' ' + await r.text());
  return await r.json();
}
// 30/11/2026 (Laurent : « il faut trouver comment relire les missions impérativement ») : compte les missions
// DriiveMe réellement vues (ajoutées ou rafraîchies) depuis le début du tour en cours — sert à détecter un
// blocage SILENCIEUX (voir plus bas, juste après l'upsert des missions dans runSync()).
// 30/11/2026 (suite) : PAS de `Prefer: count=exact` + `Range: 0-0` ici — PostgREST répond 416 (plage non
// satisfaisable) quand le total est justement 0, c'est-à-dire exactement le cas qu'on cherche à détecter ;
// `!r.ok` renvoyait alors `null` en silence (jamais `0`), donc la détection ne se déclenchait JAMAIS tant
// qu'il n'y avait réellement aucune mission (confirmé en production : lot 80/202, toujours 0 mission, mais
// `echecs_consecutifs` resté à 0). On lit simplement les lignes elles-mêmes (volume toujours modeste : quelques
// centaines au plus) et on compte la longueur du tableau renvoyé — aucune plage demandée, donc pas de 416 possible.
async function compterMissionsVuesDepuis(url, key, userId, depuisIso) {
  const q = new URLSearchParams({ user_id: 'eq.' + userId, platform: 'eq.' + PLATFORM, last_seen_at: 'gte.' + depuisIso, select: 'external_id' });
  const r = await fetch(`${url}/rest/v1/missions?${q.toString()}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  if (!r.ok) return null;
  const rows = await r.json().catch(() => null);
  return Array.isArray(rows) ? rows.length : null;
}
// Efface la session stockée (cookies) pour forcer une reconnexion neuve au prochain appel, quand on soupçonne
// que la session réutilisée (plutôt que l'IP elle-même) est en cause dans un blocage silencieux.
async function supprimerSession(url, key, userId) {
  await fetch(`${url}/rest/v1/plateforme_sessions?user_id=eq.${userId}&platform=eq.${PLATFORM}`, {
    method: 'DELETE', headers: { apikey: key, Authorization: `Bearer ${key}`, Prefer: 'return=minimal' },
  });
}

// ---------- Connexion ----------
// V2 : premier test réel (20/11/2026) en timeout sur #email après 15 s — probablement un bandeau cookies
// (jamais vu pendant la reconnaissance faite dans un vrai Chrome déjà « consenti ») ou un rendu plus lent
// en tête froide Cloud Run. On tente de fermer un bandeau cookies courant, on laisse plus de temps, et en
// cas d'échec on journalise titre/URL de la page pour diagnostiquer sans avoir besoin d'un navigateur live.
async function fermerBandeauCookies(page) {
  const textes = ['Tout accepter', 'Accepter', 'J’accepte', "J'accepte", 'Accept all', 'Accept'];
  for (const t of textes) {
    try {
      const bouton = page.getByRole('button', { name: t, exact: false }).first();
      if (await bouton.isVisible({ timeout: 1000 })) { await bouton.click({ timeout: 2000 }); await sleep(300); return true; }
    } catch (_) {}
  }
  return false;
}
async function loginDriiveMe(page, email, password) {
  await page.goto(LOGIN_URL, { waitUntil: 'domcontentloaded' });
  await fermerBandeauCookies(page).catch(() => {});
  try {
    await page.waitForSelector('#email', { state: 'visible', timeout: 30000 });
  } catch (e) {
    const titre = await page.title().catch(() => '?');
    // V3 : diagnostic — vérifié le 20/11/2026 dans un vrai Chrome que #email existe bel et bien et est
    // visible sans aucune action (pas de bandeau à fermer). Donc si ça échoue ici en tête sans interaction,
    // c'est soit une détection anti-robot (Cloudflare distingue souvent Chromium headless), soit un souci de
    // rendu propre à ce conteneur — on journalise de quoi distinguer les deux sans avoir besoin d'un navigateur live.
    const diag = await page.evaluate(() => ({
      presentDansLeDom: !!document.querySelector('#email'),
      aperçuTexte: (document.body && document.body.innerText || '').slice(0, 400),
      estHeadlessDetecte: navigator.webdriver === true,
    })).catch((err) => ({ erreurDiag: err.message }));
    throw new Error(`formulaire de connexion introuvable (titre page : « ${titre} », url : ${page.url()}) — ${e.message} — diagnostic : ${JSON.stringify(diag)}`);
  }
  await page.fill('#email', email);
  await page.fill('#password', password);
  await Promise.all([
    page.waitForLoadState('domcontentloaded').catch(() => {}),
    page.click('button.bt-login-submit'),
  ]);
  await sleep(2500);
  const encoreConnexion = await page.$('#password').then((h) => !!h).catch(() => false);
  if (encoreConnexion) throw new Error('connexion DriiveMe refusée (formulaire encore affiché)');
}

// ---------- Appels same-origin depuis la page (comme le téléphone, jamais de requête hors site) ----------
async function dmFetch(page, chemin, opts) {
  const post = !!(opts && opts.method === 'POST');
  const res = await page.evaluate(async ({ chemin, post, body }) => {
    try {
      const r = await fetch(chemin, {
        method: post ? 'POST' : 'GET',
        headers: post ? { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Requested-With': 'XMLHttpRequest' } : { 'X-Requested-With': 'XMLHttpRequest' },
        body: post ? body : undefined,
        redirect: 'manual',
      });
      const texte = await r.text().catch(() => '');
      return { ok: true, statut: r.status, redirige: r.type === 'opaqueredirect' || (r.status >= 300 && r.status < 400), url: r.url, texte };
    } catch (e) { return { ok: false, erreur: String((e && e.message) || e) }; }
  }, { chemin, post, body: post ? String((opts && opts.body) || '') : '' });
  if (!res.ok) throw new Error('page DriiveMe injoignable (' + res.erreur + ')');
  return res;
}
// Fiche détail d'une mission (page complète, pas un fragment) : mêmes codes d'erreur que les autres lectures.
async function dmDetail(page, url) {
  return dmFetch(page, url, {});
}
async function dmVille(page, codeDep, cache) {
  if (cache[codeDep]) return cache[codeDep];
  const d = CPGeo.DEPARTEMENTS[codeDep]; if (!d) return null;
  const alternatives = { '91': ['Évry', 'Corbeil-Essonnes', 'Massy'], '976': ['Dzaoudzi', 'Koungou'] };
  const noms = [...new Set([d.chefLieu, ...(alternatives[codeDep] || [])])];
  for (const nom of noms) {
  const r = await dmFetch(page, '/fr-FR/search/cities', { method: 'POST', body: 'query=' + encodeURIComponent(nom) });
  // 29/11/2026 : avant ce commit, un HTTP 401/403/429 ici (session expirée ou blocage anti-robot) tombait
  // dans l'erreur générique ci-dessous — traitée comme un simple échec « partiel » de ce département, sans
  // jamais déclencher la reconnexion (401) ni la pause progressive anti-Cloudflare (403/429) ; le lot
  // suivant (10 min plus tard) retentait donc aussitôt, exactement le rythme qui avait causé le blocage de
  // ce matin, en boucle, puisque dmVille() est le PREMIER appel de chaque département (dmPages() — qui gère
  // déjà ces codes — n'est jamais atteint tant que dmVille() échoue). Mêmes codes, même traitement que dans
  // dmPages() : reconnexion unique si session expirée, pause progressive si blocage.
  if (r.statut === 401) { const e = new Error('non connecté à DriiveMe'); e.connexion = true; throw e; }
  if (r.statut === 403 || r.statut === 429) { const e = new Error('DriiveMe refuse les lectures (HTTP ' + r.statut + ', recherche de la ville ' + nom + ') : pause avant le prochain essai'); e.bloque = true; throw e; }
  if (r.statut < 200 || r.statut >= 300) throw new Error('HTTP ' + r.statut + ' (recherche de la ville ' + nom + ')');
  let j = null; try { j = JSON.parse(r.texte); } catch (_) { throw new Error('réponse illisible (recherche de la ville ' + nom + ')'); }
  const v = CPDriiveMe.villeDuDepartement(CPDriiveMe.villes(j), codeDep, nom, CPGeo.norm);
  if (!v) continue;
  cache[codeDep] = { id: v.id, nom: v.nom, couvertureConfirmee: CPGeo.norm(v.nom) === CPGeo.norm(d.chefLieu) && nom === d.chefLieu };
  return cache[codeDep];
  }
  return null;
}
// 05/12/2026 : même principe que dmVille() ci-dessus, pour une ville-pivot HORS FRANCE (CPVillesEtranger) —
// pas de département ici, la ville elle-même est le pivot (villeDuPays filtre par drapeau pays plutôt que
// par chefLieu de département). Mêmes codes HTTP traités de la même façon (401 → reconnexion, 403/429 →
// pause progressive anti-Cloudflare).
// DriiveMe ne connaît pas toujours le nom français d'une ville étrangère : on essaie aussi son nom sur place.
const NOMS_LOCAUX = {
  'Bâle': ['Basel'], 'Bienne': ['Biel'], 'Sarrebruck': ['Saarbrücken'], 'Bade-Bade': ['Baden-Baden'],
  'Fribourg-en-Brisgau': ['Freiburg'], 'Turin': ['Torino'], 'Aoste': ['Aosta'], 'Vintimille': ['Ventimiglia'],
  'Coni': ['Cuneo'], 'Suse': ['Susa'], 'Gérone': ['Girona'], 'Saint-Sébastien': ['San Sebastian'],
  'Figueras': ['Figueres'], 'Pampelune': ['Pamplona'], 'Andorre-la-Vieille': ['Andorra la Vella'],
};
async function dmVilleEtranger(page, codePays, nomVille, cache) {
  const cle = codePays + ':' + nomVille;
  if (cache[cle]) return cache[cle];
  const propositions = [];
  for (const [i, nom] of [nomVille, ...(NOMS_LOCAUX[nomVille] || [])].entries()) {
    if (i) await sleepAvecGigue(PAUSE_PAGE_MS);
    const v = await chercherVilleEtrangere(page, codePays, nom, propositions);
    if (v) { cache[cle] = { id: v.id, nom: v.nom }; return cache[cle]; }
  }
  console.log(`[driiveme-sync] ville inconnue de DriiveMe : ${nomVille} (${codePays}), non lue · propositions : ${propositions.slice(0, 5).join(', ') || 'aucune'}`);
  return null;
}
async function chercherVilleEtrangere(page, codePays, nomVille, propositions) {
  const r = await dmFetch(page, '/fr-FR/search/cities', { method: 'POST', body: 'query=' + encodeURIComponent(nomVille) });
  if (r.statut === 401) { const e = new Error('non connecté à DriiveMe'); e.connexion = true; throw e; }
  if (r.statut === 403 || r.statut === 429) { const e = new Error('DriiveMe refuse les lectures (HTTP ' + r.statut + ', recherche de la ville ' + nomVille + ') : pause avant le prochain essai'); e.bloque = true; throw e; }
  if (r.statut < 200 || r.statut >= 300) throw new Error('HTTP ' + r.statut + ' (recherche de la ville ' + nomVille + ')');
  let j = null; try { j = JSON.parse(r.texte); } catch (_) { throw new Error('réponse illisible (recherche de la ville ' + nomVille + ')'); }
  const liste = CPDriiveMe.villes(j);
  for (const x of liste.slice(0, 3)) propositions.push(x.nom + ' [' + (x.pays || '?') + ']');
  return CPDriiveMe.villeDuPays(liste, codePays, nomVille, CPGeo.norm);
}
async function dmPages(page, cote, idVille) {
  const url = env('SUPABASE_URL'), key = env('SUPABASE_SERVICE_ROLE_KEY'), userId = env('DRIIVEME_USER_ID');
  const cle = 'DriiveMe-page:' + cote + ':' + idVille;
  const debutPage = Math.max(1, await lireCurseur(url, key, userId, cle));
  const out = new Map(), cartesVues = new Set(); let pages = 0, retente = false, complet = false, repetee = false;
  for (let p = debutPage; p < debutPage + MAX_PAGES; p++) {
    if (p > 1) await sleepAvecGigue(PAUSE_PAGE_MS);
    const q = (cote === 'arrivee' ? 'departureCityId=&arrivalCityId=' + idVille : 'departureCityId=' + idVille + '&arrivalCityId=') + '&minDate=&vehicleType=0&driverType=&page=' + p;
    const r = await dmFetch(page, '/fr-FR/component/transport-list?' + q, {});
    if ((r.statut === 401 || (r.redirige && !/component\/transport-list/.test(r.url))) && !retente) { retente = true; await sleep(4000); p--; continue; }
    if (r.statut === 401 || (r.redirige && !/component\/transport-list/.test(r.url))) { const e = new Error('non connecté à DriiveMe'); e.connexion = true; throw e; }
    if (r.statut === 403 || r.statut === 429) { const e = new Error('DriiveMe refuse les lectures (HTTP ' + r.statut + ') : pause avant le prochain essai'); e.bloque = true; throw e; }
    if (r.statut < 200 || r.statut >= 300) throw new Error('HTTP ' + r.statut);
    const x = CPDriiveMe.parseListe(r.texte); pages++;
    // V1.77 côté téléphone : une liste faite seulement de trajets à 1 € (« locations ») = session expirée.
    if (x.missions.length >= 5 && x.missions.every((m) => m.fee != null && Number(m.fee) <= 1.01)) {
      if (!retente) { retente = true; await sleep(4000); p--; continue; }
      const e = new Error('non connecté à DriiveMe (liste de trajets à 1 € seulement : session expirée)'); e.connexion = true; throw e;
    }
    let nouveaux = 0; for (const m of x.missions) if (!out.has(m.external_id)) { out.set(m.external_id, m); nouveaux++; }
    // Les cartes « réservées » ou « location à 1 € » ne donnent aucune mission mais prouvent que la page a changé.
    let cartesNouvelles = 0; for (const s of x.signatures || []) if (!cartesVues.has(s)) { cartesVues.add(s); cartesNouvelles++; }
    if (x.cartes < TAILLE_PAGE) { complet = true; break; }
    // Une page pleine sans nouvel identifiant indique une pagination répétée ou bloquée :
    // arrêter immédiatement sans la déclarer complète, pour ne pas valider une couverture fictive.
    if (nouveaux === 0 && cartesNouvelles === 0) { repetee = true; break; }
  }
  // A resumed segment never proves complete coverage of the entire search.
  const suivante = complet || repetee ? 1 : debutPage + MAX_PAGES;
  if (!complet || debutPage > 1) console.log(`[driiveme-sync] liste ${cote} ${idVille} non complète : départ page ${debutPage}, ${pages} page(s) lue(s), ${out.size} missions, ${repetee ? 'page pleine sans nouveauté' : complet ? 'reprise en cours de liste' : 'limite de pages'}`);
  await ecrireCurseur(url, key, userId, suivante, cle);
  return { missions: [...out.values()], pages, complet: complet && debutPage === 1 };
}

// Traite un lot de départements/côtés sur une page déjà connectée. Isolé de runSync() pour pouvoir le
// rejouer une seule fois après reconnexion, quand la session restaurée (storageState) s'avère expirée.
async function traiterLot(page, aLire, villeCache) {
  const missionsBucket = {};
  let statut = 'ok', detail = null, depsOk = 0, connexionPerdue = false, cloudflareBloque = false;
  // 22/12/2026 (Laurent : « je veux que tout soit au vert quand il n'y a pas de problème particulier ») :
  // distingue, parmi les causes de statut='partiel' ci-dessous, celles qui ne sont PAS une vraie panne — liste
  // incomplète (plafond de pages) ou ville alternative non confirmée (cf. commentaires ci-dessus et plus bas
  // sur `couvertureConfirmee`/la purge, volontairement conservateurs pour NE JAMAIS purger à tort) — des
  // vraies pannes (ville introuvable, exception réseau/HTTP, blocage). Reste à `true` tant que seules les
  // premières se sont produites ; sert uniquement à l'indicateur affiché (sources_etat.ok), jamais à
  // cycleFailed/depsOk/couvertureConfirmee/la purge, qui restent exactement aussi stricts qu'avant.
  let seulementCouvertureNonConfirmee = true;
  // 01/12/2026 : chaque passe réussie (x.complet) ici est enregistrée par l'appelant (table
  // plateforme_passes_etat) pour la purge précise par zone — cf. marquerMissionsDisparuesPrecisement.
  const passesReussies = [];
  for (const pas of aLire) {
    try {
      const v = await dmVille(page, pas.dep, villeCache);
      if (!v) { statut = 'partiel'; detail = 'ville introuvable pour le département ' + pas.dep; seulementCouvertureNonConfirmee = false; continue; }
      const debut = new Date().toISOString();
      const x = await dmPages(page, pas.cote, v.id);
      if (x.complet && v.couvertureConfirmee === true) {
        depsOk++; passesReussies.push({ cote: pas.cote, dep: pas.dep, debut });
      } else {
        statut = 'partiel';
        detail = (pas.cote === 'arrivee' ? 'arrivée' : 'départ') + ' ' + pas.dep + (x.complet ? ' : ville alternative, couverture départementale non confirmée (purge exclue)' : ' : liste incomplète');
      }
      for (const m of x.missions) {
        const prev = missionsBucket[m.external_id] || {};
        missionsBucket[m.external_id] = { ...prev, ...m, platform: 'DriiveMe', first_seen_at: prev.first_seen_at || new Date().toISOString(), last_seen_at: new Date().toISOString() };
      }
    } catch (e) {
      statut = e && e.connexion ? 'erreur' : 'partiel';
      detail = (pas.cote === 'arrivee' ? 'arrivée' : 'départ') + ' ' + pas.dep + ' : ' + e.message;
      console.error(`[driiveme-sync] ${detail}`);
      seulementCouvertureNonConfirmee = false;
      if (e && e.connexion) { connexionPerdue = true; break; }
      if (e && e.bloque) { cloudflareBloque = true; break; } // Cloudflare : on arrête ce passage, le curseur reprendra plus loin au prochain appel.
    }
    await sleepAvecGigue(PAUSE_VILLE_MS);
  }
  return { missionsBucket, statut, detail, depsOk, connexionPerdue, cloudflareBloque, passesReussies, seulementCouvertureNonConfirmee };
}

// 05/12/2026 : même principe que traiterLot() ci-dessus, pour les passes étrangères (pas, dep) → (pas, pays,
// ville). Pas de plateforme_passes_etat ici (la purge précise par zone, de toute façon désactivée pour les
// départements français — cf. commentaire plus bas — n'a pas de sens pour une simple ville-pivot étrangère
// sans notion de « couverture confirmée » d'un territoire) : les missions étrangères restent couvertes par
// les mêmes filets de secours (ancienneté, échéance) que toutes les autres.
async function traiterLotEtranger(page, aLire, villeCache) {
  const missionsBucket = {};
  let statut = 'ok', detail = null, depsOk = 0, connexionPerdue = false, cloudflareBloque = false;
  // cf. commentaire équivalent dans traiterLot() ci-dessus (même principe, même portée limitée à l'indicateur affiché).
  let seulementCouvertureNonConfirmee = true;
  for (const pas of aLire) {
    try {
      const v = await dmVilleEtranger(page, pas.pays, pas.ville, villeCache);
      // Une ville que DriiveMe ne propose pas n'a rien à lire : ce n'est pas une lecture ratée.
      if (!v) { depsOk++; continue; }
      const x = await dmPages(page, pas.cote, v.id);
      if (x.complet) depsOk++;
      else { statut = 'partiel'; detail = (pas.cote === 'arrivee' ? 'arrivée' : 'départ') + ' ' + pas.ville + ' (' + pas.pays + ') : liste incomplète'; }
      for (const m of x.missions) {
        const prev = missionsBucket[m.external_id] || {};
        missionsBucket[m.external_id] = { ...prev, ...m, platform: 'DriiveMe', first_seen_at: prev.first_seen_at || new Date().toISOString(), last_seen_at: new Date().toISOString() };
      }
    } catch (e) {
      statut = e && e.connexion ? 'erreur' : 'partiel';
      detail = (pas.cote === 'arrivee' ? 'arrivée' : 'départ') + ' ' + pas.ville + ' (' + pas.pays + ') : ' + e.message;
      console.error(`[driiveme-sync] ${detail}`);
      seulementCouvertureNonConfirmee = false;
      if (e && e.connexion) { connexionPerdue = true; break; }
      if (e && e.bloque) { cloudflareBloque = true; break; }
    }
    await sleepAvecGigue(PAUSE_VILLE_MS);
  }
  return { missionsBucket, statut, detail, depsOk, connexionPerdue, cloudflareBloque, seulementCouvertureNonConfirmee };
}

// ---------- Pause progressive anti-Cloudflare (colonnes prochain_essai / echecs_consecutifs, 29/11/2026) ----------
// Avant ce commit, un blocage Cloudflare (HTTP 429/403) était simplement journalisé et le lot abandonné —
// mais Cloud Scheduler rappelait quand même 5 min plus tard, retentant une connexion/lecture immédiatement,
// ce qui ne laisse jamais le temps au blocage de se lever et peut même l'aggraver. On calcule maintenant une
// pause qui s'allonge à chaque échec consécutif (20 → 40 → 80 → 160, plafonnée à 180 min, avec un peu
// d'aléatoire pour ne pas re-essayer pile à la même seconde que d'autres appels), et on saute l'appel entier
// (aucune requête vers driiveme.com, pas même une connexion) tant qu'elle n'est pas écoulée.
const PAUSE_BASE_MIN = 20, PAUSE_FACTEUR = 2, PAUSE_MAX_MIN = 180;
// Un département isolé à 0 mission est normal (zone rurale, heure creuse) ; un tour qui n'en voit STRICTEMENT
// AUCUNE sur au moins ce nombre de lectures (15 départements des deux côtés) ne peut raisonnablement pas être
// un hasard, vu les ~270 missions vues en moyenne par jour en temps normal (constaté le 28/11/2026).
const SEUIL_PASSES_SILENCE = 30;
function calculerPauseMin(echecsConsecutifs) {
  const base = Math.min(PAUSE_BASE_MIN * Math.pow(PAUSE_FACTEUR, Math.max(0, echecsConsecutifs - 1)), PAUSE_MAX_MIN);
  return Math.round(base * (0.8 + Math.random() * 0.4));
}
async function lireEtat(url, key, userId) {
  const r = await fetch(`${url}/rest/v1/sources_etat?user_id=eq.${userId}&platform=eq.${PLATFORM}&select=ok,prochain_essai,echecs_consecutifs`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  if (!r.ok) return null;
  const rows = await r.json();
  return (rows && rows[0]) || null;
}
// 30/11/2026 (Laurent : « une case dans les Réglages où chaque convoyeur rentre sa région », synchronisée
// plutôt que fixée une fois pour toutes par variable d'environnement) : lue à CHAQUE appel — un changement
// fait dans l'app prend effet au prochain appel (~10 min), jamais besoin de redéployer. `region_prioritaire`
// est un code CPGeo.REGIONS (ex. 'ARA'), choisi dans un menu déroulant côté app (jamais de texte libre) et
// contraint côté base (004_region_prioritaire.sql) : aucune valeur invalide possible ici. Repli sur la
// variable d'environnement DRIIVEME_REGION_PRIORITAIRE si la ligne n'existe pas encore ou que le réglage est
// vide, pour ne rien casser tant que la colonne n'est pas migrée sur un éventuel autre déploiement.
async function lireRegionPrioritaire(url, key, userId) {
  const r = await fetch(`${url}/rest/v1/reglages?user_id=eq.${userId}&select=region_prioritaire`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  if (!r.ok) return null;
  const rows = await r.json().catch(() => null);
  return (rows && rows[0] && rows[0].region_prioritaire) || null;
}
// 05/12/2026 (Laurent : « les filtres pays seront intégrés à Convoyage Ultra ») : même principe que
// lireRegionPrioritaire ci-dessus, pour les pays étrangers activés dans les Réglages (reglages.pays_actifs,
// tableau de codes ISO2). Repli sur liste vide (sweep étranger désactivé) si la colonne n'existe pas encore,
// si la ligne est absente, ou si un code inconnu/invalide s'y trouve (jamais de texte libre, filtré ici
// contre CPVillesEtranger.paysSupportes() par sécurité supplémentaire même si l'app contraint déjà la saisie).
async function lireActifsPays(url, key, userId) {
  const r = await fetch(`${url}/rest/v1/reglages?user_id=eq.${userId}&select=pays_actifs`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  if (!r.ok) return [];
  const rows = await r.json().catch(() => null);
  const v = rows && rows[0] && rows[0].pays_actifs;
  if (!Array.isArray(v)) return [];
  const supportes = new Set(CPVillesEtranger.paysSupportes());
  return v.filter((c) => supportes.has(c));
}

function listePassesNationale() {
  // Côté départ ET arrivée, pour tous les départements (geo.js) : couverture nationale complète, par rotation.
  const codes = Object.keys(CPGeo.DEPARTEMENTS).sort();
  const passes = [];
  for (const c of codes) passes.push({ cote: 'depart', dep: c });
  for (const c of codes) passes.push({ cote: 'arrivee', dep: c });
  return passes;
}
// 30/11/2026 : mêmes passes que listePassesNationale(), mais restreintes aux départements d'UNE région
// (code CPGeo.REGIONS, ex. 'ARA' pour Auvergne-Rhône-Alpes) — pour la rotation prioritaire plus rapide.
// Code région inconnu ou vide → liste vide (la priorité régionale reste simplement désactivée).
function listePassesRegion(codeRegion) {
  if (!codeRegion) return [];
  const codes = Object.keys(CPGeo.DEPARTEMENTS).filter((c) => CPGeo.DEPARTEMENTS[c].region === codeRegion).sort();
  const passes = [];
  for (const c of codes) passes.push({ cote: 'depart', dep: c });
  for (const c of codes) passes.push({ cote: 'arrivee', dep: c });
  return passes;
}
// 05/12/2026 : passes {cote, pays, ville} pour la rotation étrangère — une passe par ville-pivot (pas de
// département hors France), côté départ ET arrivée, pour chaque pays activé dans paysActifs (reglages.
// pays_actifs, cf. lireActifsPays). Liste vide si paysActifs est vide (sweep désactivé par défaut).
function listePassesEtranger(paysActifs) {
  const passes = [];
  for (const pays of paysActifs || []) {
    for (const ville of CPVillesEtranger.villesDuPays(pays)) {
      passes.push({ cote: 'depart', pays, ville });
      passes.push({ cote: 'arrivee', pays, ville });
    }
  }
  return passes;
}

async function runSync() {
  const SUPABASE_URL = env('SUPABASE_URL');
  const SERVICE_KEY = env('SUPABASE_SERVICE_ROLE_KEY');
  const USER_ID = env('DRIIVEME_USER_ID');
  const LOT = Math.max(1, Number(process.env.DRIIVEME_LOT) || 4);
  // Remonté ici (06/12/2026) pour être partagé par le recontrôle des anciennes fiches ci-dessous, qui en a
  // désormais besoin lui aussi (cf. commentaire sur ce recontrôle, plus bas).
  const vehiculeComplet = v => !!(v && typeof v === 'object' && Object.keys(v).length);

  // Toujours en pause (blocage Cloudflare précédent) ? On saute l'appel entier — aucune requête vers
  // driiveme.com, pas même une tentative de connexion — tant que `prochain_essai` n'est pas atteint.
  const etatPrecedent = await lireEtat(SUPABASE_URL, SERVICE_KEY, USER_ID).catch(() => null);
  if (etatPrecedent && etatPrecedent.prochain_essai && Date.parse(etatPrecedent.prochain_essai) > Date.now()) {
    console.log(`[driiveme-sync] toujours en pause anti-Cloudflare jusqu'à ${etatPrecedent.prochain_essai}, appel ignoré`);
    return { statut: 'en_pause', prochain_essai: etatPrecedent.prochain_essai };
  }

  const [cred] = await supabaseRpc(SUPABASE_URL, SERVICE_KEY, 'lire_identifiant_plateforme', { p_user_id: USER_ID, p_platform: PLATFORM });
  if (!cred || !cred.email || !cred.password) throw new Error('aucun identifiant DriiveMe enregistré pour cet utilisateur');

  const passes = listePassesNationale();
  const cur0 = (await lireCurseur(SUPABASE_URL, SERVICE_KEY, USER_ID)) % passes.length;
  const cyclePrecedent = await lireCycle(SUPABASE_URL, SERVICE_KEY, USER_ID);
  const cycleStartedAt = cur0 === 0 ? new Date().toISOString() : (cyclePrecedent?.cycle_started_at || null);
  // Après installation/migration en milieu de rotation, le premier tour est volontairement non purgeable.
  let cycleFailed = cur0 === 0 ? false : (!cyclePrecedent?.cycle_started_at || !!cyclePrecedent.failed);
  // Ne jamais chevaucher la fin du tour : le dernier lot peut être plus petit (ex. 2 sur 4).
  const aLire = passes.slice(cur0, Math.min(cur0 + LOT, passes.length));

  // Rotation régionale prioritaire (30/11/2026) : curseur indépendant, sous une autre clé de la même table,
  // pour ne jamais interférer avec le curseur/cycle national (purge, détection de blocage) ci-dessus. Le
  // réglage choisi dans l'app (reglages.region_prioritaire) a toujours priorité ; DRIIVEME_REGION_PRIORITAIRE
  // ne sert plus que de repli si la ligne n'existe pas encore ou que le réglage est vide.
  const REGION_PRIORITAIRE = (await lireRegionPrioritaire(SUPABASE_URL, SERVICE_KEY, USER_ID).catch(() => null)) || REGION_PRIORITAIRE_DEFAUT;
  const CLE_CURSEUR_REGION = PLATFORM + ':region:' + REGION_PRIORITAIRE;
  const passesRegion = listePassesRegion(REGION_PRIORITAIRE);
  const curRegion0 = passesRegion.length ? (await lireCurseur(SUPABASE_URL, SERVICE_KEY, USER_ID, CLE_CURSEUR_REGION)) % passesRegion.length : 0;
  const aRegion = passesRegion.slice(curRegion0, Math.min(curRegion0 + LOT_REGION, passesRegion.length));

  // Rotation étrangère (05/12/2026) : même principe que la rotation régionale ci-dessus, curseur indépendant,
  // activable pays par pays (reglages.pays_actifs). Liste vide tant qu'aucun pays n'est coché dans les
  // Réglages de l'app — aucun changement de comportement pour les convoyeurs qui n'activent rien.
  const CLE_CURSEUR_ETRANGER = PLATFORM + ':etranger';
  const paysActifs = await lireActifsPays(SUPABASE_URL, SERVICE_KEY, USER_ID).catch(() => []);
  const passesEtranger = listePassesEtranger(paysActifs);
  const curEtranger0 = passesEtranger.length ? (await lireCurseur(SUPABASE_URL, SERVICE_KEY, USER_ID, CLE_CURSEUR_ETRANGER)) % passesEtranger.length : 0;
  const aEtranger = passesEtranger.slice(curEtranger0, Math.min(curEtranger0 + LOT_ETRANGER, passesEtranger.length));

  const sessionStockee = await lireSession(SUPABASE_URL, SERVICE_KEY, USER_ID).catch(() => null);
  // 30/11/2026 (Laurent : « il faut trouver la parade pour que le robot passe ») : jusqu'ici le contexte
  // Playwright n'avait aucun habillage — pas de user-agent explicite, pas de langue/fuseau, et surtout
  // navigator.webdriver resté à `true` (signal classique que Cloudflare utilise pour repérer un navigateur
  // piloté). --disable-blink-features=AutomationControlled retire le bandeau « Chrome est contrôlé par un
  // logiciel de test automatisé » et quelques signaux d'automatisation ; le script d'init masque
  // navigator.webdriver avant que la moindre page de driiveme.com ne s'exécute. Ça ne garantit pas de
  // passer un blocage déjà posé (seule la pause progressive ci-dessus peut le laisser se lever), mais ça
  // réduit le risque d'en déclencher un nouveau.
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-blink-features=AutomationControlled'] });
  let missionsBucket = {}, villeCache = {};
  let statut = 'ok', detail = null, depsOk = 0, connexion = false, cloudflareBloque = false;
  let statutAutres = 'ok'; // région prioritaire et étranger : affiché, mais sans effet sur le cycle national
  // 22/12/2026 : cf. commentaire dans traiterLot() — fusionné (ET logique) avec les lots région/étranger et
  // mis à `false` par les mêmes genres de vraies pannes que `statut='erreur'/'partiel'` ailleurs dans cette
  // fonction (échec général, purge par échéance/ancienneté échouée) ; n'affecte que sources_etat.ok ci-dessous.
  let seulementCouvertureNonConfirmee = true;
  let passesReussies = []; // (cote, dep) relus avec succès ce tour-ci, pour la purge précise par zone
  let depsOkRegion = 0; // uniquement pour le journal ; n'influence jamais cycleFailed/purge (logique nationale)
  let tentativesAJour = {}; // adresse_tentatives à écrire pour les missions de rattrapage encore sans adresse
  let context = null;
  try {
    const optsContexte = {
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      viewport: { width: 1280, height: 800 },
      locale: 'fr-FR',
      timezoneId: 'Europe/Paris',
      extraHTTPHeaders: { 'Accept-Language': 'fr-FR,fr;q=0.9' },
    };
    // Réutilise la session de l'appel précédent si on en a une (pas de reconnexion = pas de formulaire
    // de connexion rempli = beaucoup moins visible pour l'anti-robot) ; sinon, contexte neuf + connexion.
    context = sessionStockee
      ? await browser.newContext({ ...optsContexte, storageState: sessionStockee }).catch(() => browser.newContext(optsContexte))
      : await browser.newContext(optsContexte);
    await context.addInitScript(() => { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }); });
    const page = await context.newPage();
    let reconnecteCeTour = false;
    if (!sessionStockee) { await loginDriiveMe(page, cred.email, cred.password); reconnecteCeTour = true; }
    else {
      // 29/11/2026 : avec une session restaurée, on ne passe jamais par loginDriiveMe() (qui fait le seul
      // page.goto() du fichier) — la page neuve reste donc sur about:blank, où les fetch() à chemin relatif
      // de dmFetch() échouent (« Failed to parse URL from /fr-FR/... », pas d'origine valide pour résoudre
      // le chemin). Il faut quand même naviguer vers le site (les cookies restaurés s'appliquent) avant tout
      // appel à dmFetch/dmVille/dmPages, sans remplir le formulaire de connexion.
      await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    }

    // Diagnostic opt-in : une seule page sans filtre, sans modifier les missions ni la purge.
    if (process.env.DRIIVEME_NATIONAL_PROBE === '1') {
      const probe = await dmFetch(page, '/fr-FR/component/transport-list?departureCityId=&arrivalCityId=&minDate=&vehicleType=0&driverType=&page=1', {});
      if (probe.statut === 403 || probe.statut === 429) {
        const e = new Error('DriiveMe refuse le diagnostic national (HTTP ' + probe.statut + ')');
        e.bloque = true;
        cloudflareBloque = true; // déclenche la pause progressive existante après le catch général
        throw e;
      }
      if (probe.statut >= 200 && probe.statut < 300 && !probe.redirige) {
        const parsed = CPDriiveMe.parseListe(probe.texte);
        console.log('[driiveme-sync] diagnostic national : cartes=' + parsed.cartes + ' missions=' + parsed.missions.length + ' locations=' + parsed.locations + ' indisponibles=' + parsed.indisponibles + ' cartes non reconnues=' + (parsed.cartes - parsed.missions.length - parsed.locations - parsed.indisponibles) + ' tarifs > 1 EUR=' + parsed.missions.filter(m => Number(m.fee) > 1.01).length);
      } else {
        console.log('[driiveme-sync] diagnostic national non concluant : HTTP ' + probe.statut);
      }
    }

    let resultat = await traiterLot(page, aLire, villeCache);
    if (resultat.connexionPerdue && !reconnecteCeTour) {
      // La session restaurée (cookies d'un appel précédent) est expirée : une seule reconnexion, puis on
      // rejoue ce même lot — jamais deux reconnexions dans le même appel (pour ne pas reproduire le rythme
      // qui a causé le blocage).
      console.log('[driiveme-sync] session restaurée expirée, reconnexion puis nouvel essai du lot');
      await loginDriiveMe(page, cred.email, cred.password);
      reconnecteCeTour = true;
      resultat = await traiterLot(page, aLire, villeCache);
    }
    ({ missionsBucket, statut, detail, depsOk, passesReussies } = resultat);
    connexion = resultat.connexionPerdue;
    cloudflareBloque = resultat.cloudflareBloque;
    seulementCouvertureNonConfirmee = resultat.seulementCouvertureNonConfirmee;
    console.log(`[driiveme-sync] lot ${cur0}-${(cur0 + aLire.length - 1) % passes.length} (sur ${passes.length}) : ${depsOk}/${aLire.length} ok · missions en mémoire : ${Object.keys(missionsBucket).length}`);

    // 30/11/2026 : lot régional prioritaire, sur la même session déjà connectée — seulement si la rotation
    // nationale ci-dessus s'est bien déroulée (pas de déconnexion ni de blocage détecté). Son résultat
    // (missions, statut) se fond avec celui du lot national, mais ni cycleFailed ni la purge nationale n'en
    // dépendent jamais : un souci régional n'empêche pas le tour national de se terminer proprement.
    if (aRegion.length && !connexion && !cloudflareBloque) {
      const resultatRegion = await traiterLot(page, aRegion, villeCache);
      Object.assign(missionsBucket, resultatRegion.missionsBucket);
      depsOkRegion = resultatRegion.depsOk;
      passesReussies = passesReussies.concat(resultatRegion.passesReussies);
      if (resultatRegion.cloudflareBloque) cloudflareBloque = true;
      if (resultatRegion.connexionPerdue) connexion = true;
      if (resultatRegion.statut !== 'ok') statutAutres = 'partiel';
      if (!resultatRegion.seulementCouvertureNonConfirmee) seulementCouvertureNonConfirmee = false;
      console.log(`[driiveme-sync] lot région ${REGION_PRIORITAIRE} ${curRegion0}-${(curRegion0 + aRegion.length - 1) % passesRegion.length} (sur ${passesRegion.length}) : ${depsOkRegion}/${aRegion.length} ok · missions en mémoire : ${Object.keys(missionsBucket).length}`);
    }

    // 05/12/2026 : lot étranger prioritaire, sur la même session déjà connectée — seulement si tout ce qui
    // précède (national + région) s'est bien déroulé, et seulement si au moins un pays est activé. Mêmes
    // garanties que le lot région : son résultat se fond dans missionsBucket, mais ni cycleFailed ni la purge
    // nationale n'en dépendent jamais — un souci à l'étranger n'empêche pas le tour national de se terminer.
    // GeoEurope.enrichir() (appelé plus bas, avant buildRows) confirme/complète automatiquement le pays de
    // chaque mission étrangère via le référentiel publié — pas besoin de le faire ici.
    if (aEtranger.length && !connexion && !cloudflareBloque) {
      const resultatEtranger = await traiterLotEtranger(page, aEtranger, villeCache);
      Object.assign(missionsBucket, resultatEtranger.missionsBucket);
      if (resultatEtranger.cloudflareBloque) cloudflareBloque = true;
      if (resultatEtranger.connexionPerdue) connexion = true;
      if (resultatEtranger.statut !== 'ok') statutAutres = 'partiel';
      if (!resultatEtranger.seulementCouvertureNonConfirmee) seulementCouvertureNonConfirmee = false;
      console.log(`[driiveme-sync] lot étranger ${curEtranger0}-${(curEtranger0 + aEtranger.length - 1) % passesEtranger.length} (sur ${passesEtranger.length}, pays actifs : ${paysActifs.join(',') || 'aucun'}) : ${resultatEtranger.depsOk}/${aEtranger.length} ok · missions en mémoire : ${Object.keys(missionsBucket).length}`);
    }

    // Créneau horaire exact + adresse/véhicule (fiche détail) : missions jamais encore vues (prioritaires),
    // et missions déjà connues de Supabase mais toujours sans adresse (rattrapage, cf. constantes ci-dessus).
    const idsBucket = Object.keys(missionsBucket);
    // Lecture de l'existant (déjà connu ? adresse déjà là ? combien de tentatives ?) faite inconditionnellement
    // (même en cas de blocage) : sert aussi à remplir adresse_tentatives sans trou pour TOUTES les missions du
    // lot avant l'upsert plus bas, pas seulement celles effectivement relues cette fois-ci.
    let idsConnus = new Set(), tentativesExistantes = new Map(), aRelire = [];
    if (idsBucket.length) {
      try {
        const rc = await fetch(`${SUPABASE_URL}/rest/v1/missions?user_id=eq.${USER_ID}&platform=eq.DriiveMe&kind=eq.disponible&external_id=in.(${idsBucket.map(encodeURIComponent).join(',')})&select=external_id,origin,destination,origin_address,destination_address,adresse_tentatives,vehicle,horaires`, {
          headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
        });
        if (rc.ok) {
          const lignes = await rc.json();
          idsConnus = new Set(lignes.map((x) => x.external_id));
          for (const x of lignes) {
            const m = missionsBucket[x.external_id];
            if (!m) continue;
            for (const cote of ['origin', 'destination']) {
              if (x[cote] && x[cote].street && !(m[cote] && m[cote].street)) {
                m[cote] = { ...(m[cote] || {}), ...x[cote] };
                if (x[cote + '_address']) m[cote + '_address'] = x[cote + '_address'];
              }
            }
            // 05/12/2026 (Laurent : véhicule et créneau horaire exact disparaissaient après la lecture
            // réussie de la fiche détail) : la liste (parseListe), relue à chaque tour, ne connaît NI le
            // véhicule NI le créneau horaire exact — seule la fiche détail (ci-dessous) les donne. Une
            // mission déjà « complète » (adresse ET véhicule) n'était plus jamais resélectionnée pour une
            // nouvelle visite de fiche détail (cf. aRelire plus bas, qui ne regardait que l'adresse), et
            // rien ne reportait vers le tour suivant le véhicule déjà connu — contrairement à l'adresse
            // ci-dessus, reconstruite à chaque tour avec le seul niveau « jour » tant que la fiche détail
            // n'était pas revisitée. Reporté ici au même titre que l'adresse, en attendant que la fiche
            // détail soit revisitée (voir aRelire) pour rafraîchir aussi le créneau horaire exact.
            if (x.vehicle && vehiculeComplet(x.vehicle) && !vehiculeComplet(m.vehicle)) m.vehicle = x.vehicle;
            // 05/12/2026 (Laurent) : horaires hebdomadaires d'ouverture (départ/arrivée), utiles sur les missions
            // à plusieurs jours — reportés d'un tour à l'autre au même titre que le véhicule ci-dessus, tant que
            // la fiche détail n'est pas revisitée (une mission sur un seul jour n'en a simplement jamais besoin).
            if (x.horaires && typeof x.horaires === 'object' && Object.keys(x.horaires).length && !(m.horaires && typeof m.horaires === 'object' && Object.keys(m.horaires).length)) m.horaires = x.horaires;
          }
          tentativesExistantes = new Map(lignes.map((x) => [x.external_id, Number(x.adresse_tentatives) || 0]));
          aRelire = lignes.filter((x) => (!(x.origin && x.origin.street) || !(x.destination && x.destination.street) || !vehiculeComplet(x.vehicle)) );
        }
      } catch (e) { console.error(`[driiveme-sync] vérification des missions déjà connues échouée (créneau jour conservé pour ce tour) : ${e.message}`); }
    }
    if (idsBucket.length && !connexion && !cloudflareBloque) {
      const idsNouveaux = idsBucket.filter((id) => !idsConnus.has(id));
      // Rotate exhausted candidates using ten-minute time slots; reserve at most two retry slots.
      const incompletes = aRelire.filter(x => missionsBucket[x.external_id]);
      const normales = incompletes.filter(x => (Number(x.adresse_tentatives)||0) < MAX_TENTATIVES_ADRESSE);
      const epuisees = incompletes.filter(x => (Number(x.adresse_tentatives)||0) >= MAX_TENTATIVES_ADRESSE).sort((a,b)=>String(a.external_id).localeCompare(String(b.external_id)));
      const offset = epuisees.length ? Math.floor(Date.now()/600000) % epuisees.length : 0;
      const reprises = epuisees.slice(offset).concat(epuisees.slice(0,offset)).slice(0,2);
      const idsARattraper = reprises.concat(normales).map(x=>x.external_id);
      // 06/12/2026 (Laurent : « on a toujours des heures non précisées et des véhicules non affichés ») :
      // `idsNouveaux.concat(idsARattraper).slice(0, DETAIL_MAX_PAR_APPEL)` donnait aux missions NEUVES une
      // priorité ABSOLUE sur tout le quota, le rattrapage ne recevant que ce qu'il en restait — en pratique
      // jamais rien : confirmé en base (06/12/2026), 419/419 missions disponibles sans véhicule ni créneau
      // horaire exact, et adresse_tentatives à 0 pour la quasi-totalité d'entre elles (une seule mission avait
      // atteint MAX_TENTATIVES_ADRESSE), preuve que le rattrapage n'était quasiment jamais exécuté — pas que la
      // fiche détail échouait systématiquement. Avec ~60 à 140 missions revues par heure (plusieurs par appel,
      // largement de quoi dépasser 20 missions neuves certains appels), le rattrapage pouvait rester affamé
      // indéfiniment : une mission neuve non retenue le jour de sa découverte n'était alors plus JAMAIS
      // retentée. Quota désormais partagé : au moins la moitié (RATTRAPAGE_RESERVE) réservée au rattrapage dès
      // qu'il y a des candidats, le reste au neuf — et inversement, le neuf récupère ce que le rattrapage ne
      // consomme pas s'il y a moins de candidats que la réserve.
      const RATTRAPAGE_RESERVE = Math.ceil(DETAIL_MAX_PAR_APPEL / 2);
      const nouveauxPris = idsNouveaux.slice(0, Math.max(0, DETAIL_MAX_PAR_APPEL - Math.min(idsARattraper.length, RATTRAPAGE_RESERVE)));
      const rattrapagePris = idsARattraper.slice(0, DETAIL_MAX_PAR_APPEL - nouveauxPris.length);
      const candidats = nouveauxPris.concat(rattrapagePris);
      let detailsLus = 0, detailsEchoues = 0, adressesTrouvees = 0, adressesEchouees = 0, reserveesDetectees = 0;
      for (const id of candidats) {
        const m = missionsBucket[id]; if (!m || !m.detail_url) continue;
        const estRattrapage = tentativesExistantes.has(id);
        let adresseTrouvee = false, indisponibleRaison = null;
        try {
          const rd = await dmDetail(page, m.detail_url);
          if (rd.statut === 403 || rd.statut === 429) { const e = new Error('DriiveMe refuse la lecture de la fiche détail (HTTP ' + rd.statut + ')'); e.bloque = true; throw e; }
          // 20/12/2026 (Laurent : « réservé ou inaccessible veut dire qu'elles ne sont pas disponibles » —
          // suite à « si la fiche est inscrite réservée elle n'est plus disponible donc elle doit disparaître
          // tout de suite ») : un 404/410 explicite (fiche introuvable) est un signal tout aussi fiable qu'une
          // page « réservée » — déjà traités de façon identique par le recontrôle dédié plus bas (« seuls
          // signaux non ambigus »). Vérifié ici en premier, avant d'essayer d'extraire quoi que ce soit d'une
          // page qui ne décrit de toute façon plus une mission disponible — sur CETTE MÊME lecture de fiche
          // détail, qu'elle vienne d'une mission neuve ou du rattrapage adresse/véhicule, et plus seulement du
          // recontrôle dédié des anciennes fiches (3 par tour, bien plus lent).
          if (rd.statut === 404 || rd.statut === 410) {
            indisponibleRaison = 'introuvable (HTTP ' + rd.statut + ')';
          } else if (rd.statut >= 200 && rd.statut < 300) {
            if (CPDriiveMe.estReservee(rd.texte)) {
              indisponibleRaison = 'réservée';
            } else {
            const base = m.dates && m.dates.pickup_start ? m.dates.pickup_start.slice(0, 7) : null;
            const creneau = CPDriiveMe.parseDetail(rd.texte, base);
            if (creneau) { Object.assign(m.dates, creneau); detailsLus++; } else detailsEchoues++;
            // 30/11/2026 : depuis que le téléphone ne lit plus DriiveMe en parallèle (commit convoyage-tel
            // 2edbcb9), plus rien n'extrayait l'adresse précise et le véhicule (lus jusqu'ici uniquement par
            // le téléphone, via la même fiche détail) — adresse/véhicule manquaient sur toute mission nouvelle
            // depuis. parseInfos lit la MÊME page déjà récupérée ci-dessus : aucune requête supplémentaire.
            const infos = CPDriiveMe.parseInfos(rd.texte);
            if (infos) {
              if (infos.origin_address) { m.origin_address = infos.origin_address; m.origin = { ...(m.origin || {}), ...infos.origin }; if (infos.origin.city) { m.from = infos.origin.city; m.from_department = CPDriiveMe.depLieu(m.origin); } adresseTrouvee = true; }
              if (infos.destination_address) { m.destination_address = infos.destination_address; m.destination = { ...(m.destination || {}), ...infos.destination }; if (infos.destination.city) { m.to = infos.destination.city; m.to_department = CPDriiveMe.depLieu(m.destination); } adresseTrouvee = true; }
              if (infos.vehicle) m.vehicle = infos.vehicle;
            }
            // 05/12/2026 (Laurent) : horaires hebdomadaires d'ouverture départ/arrivée ("Disponibilité"), lus sur
            // la MÊME page détail déjà récupérée ci-dessus — aucune requête supplémentaire. Utile pour les
            // missions sur plusieurs jours, qui ne précisent sinon qu'une date de part et d'autre sans heure.
            const horaires = CPDriiveMe.parseHoraires(rd.texte);
            if (horaires) m.horaires = horaires;
            }
          } else detailsEchoues++;
        } catch (e) {
          if (e && e.bloque) { cloudflareBloque = true; break; } // un blocage doit arrêter tout de suite, comme pour la liste.
          detailsEchoues++;
        }
        if (indisponibleRaison) {
          // Jamais réécrite en « disponible » par l'upsert de ce tour (retirée du lot) ; si elle existait déjà
          // en base (rattrapage), on la fait disparaître tout de suite au lieu d'attendre le recontrôle lent.
          delete missionsBucket[id];
          reserveesDetectees++;
          if (estRattrapage) {
            try { await marquerMissionReservee(SUPABASE_URL, SERVICE_KEY, USER_ID, id); }
            catch (e) { console.error(`[driiveme-sync] marquage indisponible (lecture fiche) échoué pour ${id} : ${e.message}`); }
          }
          console.log(`[driiveme-sync] fiche ${indisponibleRaison} détectée pendant la lecture (${estRattrapage ? 'rattrapage' : 'neuve'}) : ${id}`);
          await sleepAvecGigue(PAUSE_DETAIL_MS);
          continue;
        }
        // Compte une tentative de plus pour toute fiche relue (nouvelle ou rattrapage) qui reste sans
        // adresse OU sans véhicule à l'issue de cet essai (05/12/2026 : le véhicule compte désormais autant
        // que l'adresse, cf. aRelire ci-dessus) — sert uniquement à plafonner les essais sur une fiche qui
        // résiste (succès = plus besoin de retenter, compteur sans importance). Explicite pour CHAQUE
        // candidat (même valeur inchangée) afin que la ligne envoyée à l'upsert ait toujours la même forme.
        adresseTrouvee = Boolean(m.origin && m.origin.street && m.destination && m.destination.street && m.vehicle && typeof m.vehicle === 'object' && Object.keys(m.vehicle).length);
        if (estRattrapage) {
          if (adresseTrouvee) adressesTrouvees++; else adressesEchouees++;
        }
        if (!adresseTrouvee) tentativesAJour[id] = Math.min(MAX_TENTATIVES_ADRESSE, (tentativesExistantes.get(id) || 0) + 1);
        await sleepAvecGigue(PAUSE_DETAIL_MS);
      }
      if (adressesTrouvees || adressesEchouees) console.log(`[driiveme-sync] rattrapage adresse/véhicule (missions déjà connues) : ${adressesTrouvees} récupérée(s), ${adressesEchouees} toujours sans adresse`);
      if (detailsLus || detailsEchoues) console.log(`[driiveme-sync] fiches détail (créneau horaire exact) : ${detailsLus}/${candidats.length} fiche(s) lue(s) (${nouveauxPris.length}/${idsNouveaux.length} nouvelle(s) retenue(s), ${rattrapagePris.length}/${idsARattraper.length} rattrapage(s) retenu(s)), ${detailsEchoues} échec(s) (créneau jour conservé)`);
      if (reserveesDetectees) console.log(`[driiveme-sync] ${reserveesDetectees} fiche(s) réservée(s) ou introuvable(s) détectée(s) pendant la lecture (lot courant, hors recontrôle dédié)`);
    }
    // 29/12/2026 (Laurent) : les fiches anciennes de la région prioritaire sont revérifiées d'abord, puis le
    // reste de la France ; le nombre de pages ouvertes sur DriiveMe (3 au plus) ne change pas.
    const lireAnciennes = async (q, headers) => {
      const lire = async (params) => {
        const rr = await fetch(SUPABASE_URL+'/rest/v1/missions?'+params, {headers});
        if (!rr.ok) throw new Error('lecture anciennes missions HTTP '+rr.status);
        return rr.json();
      };
      const depsRegion = [...new Set(passesRegion.map(p => p.dep))];
      const qRegion = new URLSearchParams(q);
      if (depsRegion.length) qRegion.set('or', `(from_department.in.(${depsRegion}),to_department.in.(${depsRegion}))`);
      return [...(depsRegion.length ? await lire(qRegion) : []), ...await lire(q)];
    };
    // Recontrôle borné des anciennes fiches, même hors des départements actuellement balayés.
    // Ne jamais réécrire une mission depuis une réponse ambiguë, ni supprimer sur la seule ancienneté.
    // 06/12/2026 (Laurent : « toutes les fiches doivent avoir des horaires et le véhicule affiché, c'est pas
    // normal ») : une fiche qui sort de la rotation nationale/régionale pendant plus d'une heure (gros volume,
    // département non prioritaire…) n'était JAMAIS revue par le bloc adresse/véhicule/horaires ci-dessus (lui
    // ne regarde que idsBucket, c'est-à-dire les fiches listées CE tour-ci) — elle ne pouvait donc plus jamais
    // gagner adresse_tentatives, vehicle ni horaires, même si elle restait indéfiniment "disponible". Ce
    // recontrôle-ci la relit bel et bien (même page détail), mais jetait jusqu'ici le HTML après avoir
    // seulement vérifié 404/410/réservée — confirmé en base (06/12/2026) : des fiches avec last_seen_at
    // rafraîchi il y a moins de 30 min restaient malgré tout à adresse_tentatives=0 et vehicle=null. On
    // applique maintenant EXACTEMENT la même extraction (parseInfos/parseHoraires) que le bloc ci-dessus, sur
    // la même page déjà récupérée (aucune requête supplémentaire), et on fait progresser adresse_tentatives
    // de la même façon (plafonné à MAX_TENTATIVES_ADRESSE) pour que ces fiches finissent par rejoindre le
    // même sort que les autres plutôt que de rester éternellement "vues" mais jamais enrichies.
    if (!connexion && !cloudflareBloque && depsOk > 0) {
      try {
        const q = new URLSearchParams({user_id:'eq.'+USER_ID,platform:'eq.'+PLATFORM,kind:'eq.disponible',status:'eq.disponible',last_seen_at:'lt.'+new Date(Date.now()-60*60000).toISOString(),select:'external_id,detail_url,last_seen_at,pickup_start,origin,destination,origin_address,destination_address,vehicle,horaires,adresse_tentatives',order:'last_seen_at.asc',limit:'30'});
        const headers = {apikey:SERVICE_KEY,Authorization:'Bearer '+SERVICE_KEY};
        const candidates = [...new Map((await lireAnciennes(q, headers)).map(m => [m.external_id, m])).values()].filter(m => !missionsBucket[m.external_id] && /^\d+$/.test(String(m.external_id))).filter(m => {
          try { const u = new URL(m.detail_url,'https://www.driiveme.com'); return u.origin === 'https://www.driiveme.com' && u.pathname.startsWith('/fr-FR/mission/') && u.pathname.endsWith('-details-'+m.external_id+'.html'); } catch (_) { return false; }
        }).slice(0,3);
        for (const m of candidates) {
          await sleepAvecGigue(PAUSE_DETAIL_MS);
          const rd = await dmDetail(page,m.detail_url);
          if (rd.statut === 403 || rd.statut === 429) { cloudflareBloque=true; break; }
          // 26/12/2026 : une fiche redirigée (retirée, expirée…) n'est PAS une déconnexion. La prendre pour telle,
          // sans rien journaliser, a figé le curseur et empêché la détection du blocage silencieux depuis le 24/12.
          if (rd.statut === 401) {
            if (!reconnecteCeTour && !Object.keys(missionsBucket).length && await reconnexionPermise(SUPABASE_URL, SERVICE_KEY, USER_ID)) { await loginDriiveMe(page, cred.email, cred.password); reconnecteCeTour = true; connexion = true; break; }
            continue;
          }
          if (rd.redirige) { console.log('[driiveme-sync] fiche ancienne redirigée, ignorée : '+m.external_id); continue; }
          // 404/410 explicites, ou fiche « réservée » par un autre convoyeur (05/12/2026, Laurent) : seuls
          // signaux non ambigus. Un HTML 200 sans l'un ni l'autre peut être une page de connexion ou une erreur.
          const disparue = rd.statut === 404 || rd.statut === 410;
          const reservee = rd.statut === 200 && CPDriiveMe.estReservee(rd.texte);
          const disponible = rd.statut === 200 && !reservee && CPDriiveMe.statutFiche(rd.texte) === 'disponible';
          if (!disparue && !reservee && !disponible) continue;
          let patchBody;
          if (disparue || reservee) {
            patchBody = { status: 'plus_vue' };
          } else {
            patchBody = { last_seen_at: new Date().toISOString() };
            // Reuse the already fetched detail page; keep existing windows on parse failure.
            const creneau = CPDriiveMe.parseDetail(rd.texte, m.pickup_start ? String(m.pickup_start).slice(0, 7) : null);
            if (creneau) Object.assign(patchBody, creneau);
            const infos = CPDriiveMe.parseInfos(rd.texte);
            if (infos) {
              if (infos.origin_address && infos.origin?.city) { patchBody.origin_address = infos.origin_address; patchBody.origin = { ...(m.origin || {}), ...infos.origin }; patchBody.from_city = infos.origin.city; patchBody.from_department = CPDriiveMe.depLieu(patchBody.origin); }
              if (infos.destination_address && infos.destination?.city) { patchBody.destination_address = infos.destination_address; patchBody.destination = { ...(m.destination || {}), ...infos.destination }; patchBody.to_city = infos.destination.city; patchBody.to_department = CPDriiveMe.depLieu(patchBody.destination); }
              if (infos.vehicle && !vehiculeComplet(m.vehicle)) patchBody.vehicle = infos.vehicle;
            }
            const horaires = CPDriiveMe.parseHoraires(rd.texte);
            if (horaires && !(m.horaires && typeof m.horaires === 'object' && Object.keys(m.horaires).length)) patchBody.horaires = horaires;
            const complete = Boolean((patchBody.origin || m.origin || {}).street && (patchBody.destination || m.destination || {}).street && vehiculeComplet(patchBody.vehicle || m.vehicle));
            if (!complete) patchBody.adresse_tentatives = Math.min(MAX_TENTATIVES_ADRESSE, (Number(m.adresse_tentatives) || 0) + 1);
          }
          const filtre = new URLSearchParams({user_id:'eq.'+USER_ID,platform:'eq.'+PLATFORM,kind:'eq.disponible',status:'eq.disponible',external_id:'eq.'+m.external_id,last_seen_at:'eq.'+m.last_seen_at});
          const patch = await fetch(SUPABASE_URL+'/rest/v1/missions?'+filtre,{method:'PATCH',headers:{...headers,'Content-Type':'application/json',Prefer:'return=minimal'},body:JSON.stringify(patchBody)});
          if (!patch.ok) throw new Error('mise à jour fiche vérifiée HTTP '+patch.status);
          console.log('[driiveme-sync] fiche ancienne '+(disparue?'introuvable':reservee?'réservée par un autre convoyeur':'disponible confirmée')+' : '+m.external_id);
        }
      } catch(e) { console.warn('[driiveme-sync] recontrôle fiches anciennes : '+e.message); }
    }

    // adresse_tentatives explicite pour CHAQUE mission du lot (pas seulement les candidats relus), pour que
    // toutes les lignes envoyées à l'upsert ci-dessous aient la même forme de clés JSON : inchangé pour les
    // missions déjà connues non retentées ce tour-ci (valeur lue plus haut), 0 pour les missions vraiment
    // nouvelles jamais encore vues (valeur par défaut de la colonne, explicite pour la même raison).
    for (const id of idsBucket) if (!(id in tentativesAJour)) tentativesAJour[id] = tentativesExistantes.get(id) || 0;
  } catch (e) {
    statut = 'erreur'; detail = e.message; seulementCouvertureNonConfirmee = false;
    console.error(`[driiveme-sync] échec général : ${e.message}`);
  } finally {
    // Sauve les cookies à jour même en cas d'échec partiel (une page peut avoir rafraîchi un jeton de
    // session) ; en cas d'échec total avant toute connexion réussie, storageState() reste bénin (pas de
    // cookies) et sera simplement remplacé par le prochain appel.
    if (context) await context.storageState().then((state) => ecrireSession(SUPABASE_URL, SERVICE_KEY, USER_ID, state)).catch((e) => console.error(`[driiveme-sync] sauvegarde session échouée : ${e.message}`));
    await browser.close();
  }

  // Le curseur avance toujours (même en cas d'échec partiel), pour ne jamais rester bloqué sur le même
  // département en panne ; en cas de déconnexion franche, on ne fait pas avancer le curseur (on retentera
  // le même lot une fois reconnecté, pour ne pas sauter des départements pendant la coupure).
  const curseurSuivant = connexion ? cur0 : (cur0 + aLire.length) % passes.length;
  if (!connexion) await ecrireCurseur(SUPABASE_URL, SERVICE_KEY, USER_ID, curseurSuivant);
  // Seul le tour national décide si le cycle est purgeable : un souci en région prioritaire ou à l'étranger ne l'annule pas.
  if (depsOk !== aLire.length || statut !== 'ok') cycleFailed = true;
  if (statutAutres !== 'ok' && statut === 'ok') statut = 'partiel';

  // Curseur régional : avance uniquement si on a effectivement pu le lire ce tour-ci (jamais si la session
  // a sauté avant ou pendant, ni s'il n'y a aucun département dans cette région — code inconnu ou désactivée).
  if (aRegion.length && !connexion) {
    const curseurRegionSuivant = (curRegion0 + aRegion.length) % passesRegion.length;
    await ecrireCurseur(SUPABASE_URL, SERVICE_KEY, USER_ID, curseurRegionSuivant, CLE_CURSEUR_REGION);
  }

  // Curseur étranger : même principe que le curseur régional ci-dessus (avance uniquement si effectivement
  // lu ce tour-ci, jamais si aucun pays n'est activé).
  if (aEtranger.length && !connexion) {
    const curseurEtrangerSuivant = (curEtranger0 + aEtranger.length) % passesEtranger.length;
    await ecrireCurseur(SUPABASE_URL, SERVICE_KEY, USER_ID, curseurEtrangerSuivant, CLE_CURSEUR_ETRANGER);
  }

  try {
    const n = await GeoEurope.enrichir(missionsBucket);
    if (n) console.log('[driiveme-sync] pays étrangers confirmés par référentiel : '+n);
  } catch (e) { console.warn('[driiveme-sync] référentiel européen indisponible : '+e.message); }
  const store = { cp70_missions_autres: { DriiveMe: missionsBucket }, cp72_acceptees: {}, cp50_hiflow_missions: {}, cp96_factures: {}, cp95_devis: {}, cp98_attente: {} };
  const rows = CPSync.buildRows(store, USER_ID, { plateformes: ['DriiveMe'] }).map((r) => ({
    ...r, first_seen_at: undefined,
    // adresse_tentatives explicite sur CHAQUE ligne (jamais une clé seulement sur certaines lignes de ce même
    // envoi groupé : PostgREST construit l'upsert à partir de l'union des clés JSON du lot, une clé absente
    // sur une ligne donnée repartirait comme NULL, pas comme « inchangé » — ce qui violerait la contrainte
    // NOT NULL de la colonne et casserait l'upsert en entier). Valeur inchangée pour les missions non
    // retentées ce tour-ci, incrémentée pour celles relues et toujours sans adresse (cf. boucle plus haut).
    adresse_tentatives: Object.prototype.hasOwnProperty.call(tentativesAJour, r.external_id) ? tentativesAJour[r.external_id] : 0,
  }));
  await supabaseUpsert(SUPABASE_URL, SERVICE_KEY, 'missions', rows, 'user_id,platform,external_id,kind');

  // 30/11/2026 (Laurent : « il faut trouver comment relire les missions impérativement » — plus une seule
  // mission vue depuis la veille alors que chaque appel se termine en ok=true, « 0 missions, lot X/202 »,
  // sans jamais déclencher la détection Cloudflare 401/403/429 ci-dessus) : cette détection ne voit que les
  // blocages EXPLICITES (code HTTP). Or DriiveMe peut tout aussi bien répondre 200 avec une page qui ressemble
  // à une liste vide normale (aucune carte « block-trajet »), sans jamais renvoyer un code d'erreur — un
  // blocage SILENCIEUX, indétectable par codes HTTP seuls (observé : 0 mission sur 72 lectures consécutives
  // du tour commencé ce matin, alors que ~270 avaient été vues en une seule journée le 28/11). On traite donc
  // ce cas comme un blocage (même pause progressive ci-dessous, qui remet aussi cycleFailed à true pour ne
  // jamais purger les missions existantes sur la foi d'un tour qui n'a en réalité rien vu), et on efface la
  // session stockée pour forcer une reconnexion neuve au prochain essai (si la session est en cause plutôt
  // que l'IP elle-même).
  let blocageSilencieux = false;
  if (!connexion && !cloudflareBloque) {
    const passesTraiteesCycle = curseurSuivant > 0 ? curseurSuivant : passes.length;
    if (passesTraiteesCycle >= SEUIL_PASSES_SILENCE) {
      const debutFenetreSante = new Date(Date.now() - 12 * 3600000).toISOString();
      const vuesCycle = await compterMissionsVuesDepuis(SUPABASE_URL, SERVICE_KEY, USER_ID, debutFenetreSante).catch(() => null);
      if (vuesCycle === 0) {
        blocageSilencieux = true;
        cycleFailed = true;
        console.warn(`[driiveme-sync] 0 mission vue sur ${passesTraiteesCycle} lectures de ce tour (depuis ${cycleStartedAt}) : blocage silencieux probable, session effacée.`);
        await supprimerSession(SUPABASE_URL, SERVICE_KEY, USER_ID).catch((e) => console.error(`[driiveme-sync] suppression session échouée : ${e.message}`));
      }
    }
  }

  // 04/12/2026 — URGENCE PRODUCTION (suite) : marquerMissionsAbsentes() DÉSACTIVÉE. Même défaut structurel que
  // la purge précise par zone (cf. commentaire juste en dessous) : un « tour national complet sans erreur »
  // ne prouve toujours que « chaque chef-lieu de département a été interrogé avec succès », jamais que CHAQUE
  // mission du pays a réellement été revue — une mission dont la commune est loin du chef-lieu peut rester
  // invisible à CE tour comme à tous les précédents, sans jamais être réellement indisponible. Quand les
  // conditions réseau sont bonnes (peu/pas de blocages Cloudflare, ce qui arrive en heures creuses), les tours
  // complets s'enchaînent vite et ce mécanisme purge alors en masse et en boucle — observé en production la
  // nuit du 04 au 05/12/2026, juste après la désactivation de la purge précise par zone : plusieurs milliers
  // de missions encore bien disponibles repurgées en quelques minutes à chaque tour complet. On garde la trace
  // du cycle (ecrireCycle) pour le diagnostic, mais on ne purge plus jamais sur cette seule base.
  if (curseurSuivant === 0 && !connexion) {
    console.warn('[driiveme-sync] tour national complet : purge par tour désactivée (défaut structurel, cf. commentaire) — seul le filet de secours par ancienneté purge');
    await ecrireCycle(SUPABASE_URL, SERVICE_KEY, USER_ID, null, false);
  } else if (!connexion) { await ecrireCycle(SUPABASE_URL, SERVICE_KEY, USER_ID, cycleStartedAt, cycleFailed); }
  // 04/12/2026 — URGENCE PRODUCTION (Laurent : « je n'ai plus que 128 missions », puis « 1430 missions » après
  // une restauration manuelle en base aussitôt reconsommée par CETTE MÊME purge) : la purge précise par zone
  // est DÉSACTIVÉE. Au-delà des correctifs apportés ici même (horodatage de début de passe, déduplication,
  // exclusion des villes alternatives non confirmées pour l'Essonne/Mayotte, idsVus pour ne pas purger une
  // mission tout juste revue dans CE tour), le principe reste faux pour TOUT département, confirmé ou non :
  // dmVille() résout UNE SEULE ville (son chef-lieu, ou une alternative), et dmPages() interroge DriiveMe pour
  // CETTE ville précise (departureCityId/arrivalCityId) — avec un rayon de recherche propre à DriiveMe qu'on
  // ne maîtrise pas. `x.complet` (et même `couvertureConfirmee`) ne prouvent que « cette recherche-ville est
  // épuisée », jamais « tout le département a été vu ». Une mission dont la commune réelle est seulement
  // éloignée du chef-lieu peut rester disponible sans jamais réapparaître dans cette recherche — aucun nombre
  // de correctifs sur le NOM de la ville cherchée ne corrige un rayon de recherche trop court. Conséquence
  // observée en prod : plusieurs milliers de missions DriiveMe bien disponibles marquées `plus_vue` à tort en
  // quelques jours, à chaque nouveau déploiement de cette purge. enregistrerPassesReussies/
  // marquerMissionsDisparuesPrecisement restent dans le code (utile si une purge par zone fiable devient un
  // jour possible, p. ex. si DriiveMe expose une recherche par département plutôt que par ville), mais ne sont
  // plus appelés. On enregistre quand même les passes réussies (bookkeeping, aucun effet de purge) pour garder
  // l'historique si ce chantier reprend.
  try {
    await enregistrerPassesReussies(SUPABASE_URL, SERVICE_KEY, USER_ID, passesReussies);
  } catch (e) {
    console.error(`[driiveme-sync] enregistrement des passes réussies échoué (sans effet sur la purge) : ${e.message}`);
  }
  // Seule purge active : filet de secours par ancienneté, qui ne fait aucune hypothèse sur la couverture
  // géographique d'une recherche — seulement qu'une mission encore disponible aurait dû réapparaître dans AU
  // MOINS une recherche en 12h, tous départements confondus.
  // 05/12/2026 (Laurent : « le delai à 12h00 au lieu de 48h qui est trop long ») : passé de 48h à 12h. Le
  // recontrôle borné par fiche individuelle (ci-dessous, « recontrôle des anciennes fiches ») reste la
  // vérification la plus sûre (404/410 explicite = vraiment disparue) : ce filet par ancienneté n'est qu'un
  // dernier recours pour les missions que ce recontrôle n'a pas encore eu le temps d'atteindre.
  if (blocageSilencieux || cloudflareBloque || connexion) {
    console.warn('[driiveme-sync] purge 12h suspendue : lecture non fiable (blocage, session ou connexion)');
  } else if (!Object.keys(missionsBucket).length) {
    // Un passage sans aucune mission ne prouve pas que les autres ont disparu.
    console.log('[driiveme-sync] purge 12h suspendue : aucune mission lue ce passage');
  } else {
    try {
      const nbStagnantes = await marquerMissionsStagnantes(SUPABASE_URL, SERVICE_KEY, USER_ID, 12);
      if (nbStagnantes) console.log(`[driiveme-sync] ${nbStagnantes} mission(s) non revue(s) depuis 12h marquée(s) plus_vue (filet de secours)`);
    } catch (e) {
      if (statut === 'ok') statut = 'partiel';
      seulementCouvertureNonConfirmee = false;
      detail = [detail, 'purge par ancienneté échouée : ' + e.message].filter(Boolean).join(' · ');
      console.error(`[driiveme-sync] purge par ancienneté échouée : ${e.message}`);
    }
  }
  // Filet supplémentaire, indépendant de `last_seen_at` : cf. commentaire au-dessus de purgerMissionsEcheancePassee.
  try {
    const nbEcheance = await purgerMissionsEcheancePassee(SUPABASE_URL, SERVICE_KEY, USER_ID, 24);
    if (nbEcheance) console.log(`[driiveme-sync] ${nbEcheance} mission(s) à échéance déjà passée (>24h) marquée(s) plus_vue (filet par échéance)`);
  } catch (e) {
    if (statut === 'ok') statut = 'partiel';
    seulementCouvertureNonConfirmee = false;
    detail = [detail, 'purge par échéance échouée : ' + e.message].filter(Boolean).join(' · ');
    console.error(`[driiveme-sync] purge par échéance échouée : ${e.message}`);
  }
  // Pause progressive : s'allonge à chaque blocage Cloudflare consécutif, se remet à zéro dès qu'un appel
  // repasse sans blocage (même si ce même appel a par ailleurs un souci sans rapport, ex. ville introuvable).
  let echecsConsecutifs = 0, prochainEssai = null, messageFinal = detail || `${rows.length} missions, lot ${cur0}/${passes.length}`;
  if (cloudflareBloque || blocageSilencieux) {
    const echecsPrecedents = (etatPrecedent && etatPrecedent.ok === false && Number.isFinite(etatPrecedent.echecs_consecutifs)) ? etatPrecedent.echecs_consecutifs : 0;
    echecsConsecutifs = echecsPrecedents + 1;
    const pauseMin = calculerPauseMin(echecsConsecutifs);
    prochainEssai = new Date(Date.now() + pauseMin * 60000).toISOString();
    messageFinal = cloudflareBloque
      ? `DriiveMe refuse les lectures (HTTP 429/403, Cloudflare) ; pause de ${pauseMin} min (échec consécutif n°${echecsConsecutifs})`
      : `DriiveMe répond mais 0 mission sur tout le tour en cours (blocage silencieux probable) ; pause de ${pauseMin} min, session effacée (échec consécutif n°${echecsConsecutifs})`;
  }
  // 30/11/2026 (Laurent : « ca aurait deja du se debloquer tu dois trouver ») : bug trouvé dans le correctif
  // de la veille — `ok` était calculé comme `statut !== 'erreur'`, mais un blocage Cloudflare met `statut` à
  // 'partiel' (jamais 'erreur', cf. traiterLot ci-dessus), donc `ok` était enregistré à `true` MÊME pendant un
  // blocage. Au passage suivant, lireEtat() voyait `etatPrecedent.ok === true` et la condition de la ligne
  // ci-dessus (`etatPrecedent.ok === false`) remettait `echecsPrecedents` à 0 à chaque fois : la pause restait
  // bloquée à 20 min (échec « n°1 ») en boucle pendant plus de 24h, au lieu de s'allonger (20 → 40 → 80 → 160),
  // et le robot retentait trop souvent pour laisser le blocage se lever. `ok` doit refléter le blocage.
  // 22/12/2026 (Laurent : « je veux que tout soit au vert quand il n'y a pas de problème particulier ») :
  // `depsOk === aLire.length` exigeait jusqu'ici une couverture départementale confirmée à 100 % sur CE lot
  // précis pour afficher vert — or une ville alternative non confirmée, ou une pagination qui atteint son
  // plafond (cf. traiterLot), ne sont pas des pannes : les missions de ce lot sont quand même bien lues
  // (purge exclue pour ces zones, cf. commentaires plus haut — aucun changement de ce côté-là). `ok` compte
  // donc aussi comme vert quand depsOk<aLire.length MAIS que seulementCouvertureNonConfirmee est resté `true`
  // (aucune vraie panne rencontrée) ; cloudflareBloque/blocageSilencieux restent des blocages absolus, comme avant.
  const ok = !cloudflareBloque && !blocageSilencieux &&
    ((statut === 'ok' && depsOk === aLire.length) || (statut === 'partiel' && seulementCouvertureNonConfirmee));
  const etatResp = await fetch(`${SUPABASE_URL}/rest/v1/sources_etat?on_conflict=user_id,platform`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify([{ user_id: USER_ID, platform: PLATFORM, lu_le: new Date().toISOString(), maj_le: new Date().toISOString(), ok, message: messageFinal, echecs_consecutifs: echecsConsecutifs, prochain_essai: prochainEssai }]),
  }).catch((e) => { console.error(`[driiveme-sync] écriture sources_etat échouée : ${e.message}`); return null; });
  if (etatResp && !etatResp.ok) console.error(`[driiveme-sync] sources_etat refusé (${etatResp.status}) : ${(await etatResp.text()).slice(0, 300)}`);

  // V322 : date/statut affichés dans Réglages (bloc « Lecture automatique DriiveMe »).
  await fetch(`${SUPABASE_URL}/rest/v1/plateforme_identifiants?user_id=eq.${USER_ID}&platform=eq.${PLATFORM}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, Prefer: 'return=minimal' },
    body: JSON.stringify({ derniere_sync_at: new Date().toISOString(), derniere_sync_statut: statut }),
  }).catch(() => {});

  console.log(`[driiveme-sync] résumé : statut=${statut} · ${rows.length} missions · lot ${depsOk}/${aLire.length}` + (detail ? ` · ${detail}` : ''));
  return { statut, nb_missions: rows.length, lot_ok: depsOk, lot_total: aLire.length, curseur_suivant: curseurSuivant, total_passes: passes.length, detail };
}

// Protège aussi l'évaluation des alertes : une seconde requête ne doit pas
// relancer la lecture ni les notifications pendant un cycle actif.
function creerVerrouSynchronisation() {
  let actif = false;
  return async function executer(operation) {
    if (actif) return { statut: 'deja_en_cours' };
    actif = true;
    try { return await operation(); }
    finally { actif = false; }
  };
}
const executerSynchronisation = creerVerrouSynchronisation();

const server = http.createServer(async (req, res) => {
  if (req.url === '/health') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ status: 'ok' })); return; }
  if (req.method !== 'POST' || req.url !== '/sync') { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'not_found' })); return; }
  const expected = process.env.DRIIVEME_SYNC_SECRET;
  if (expected && req.headers['x-sync-secret'] !== expected) { res.writeHead(401, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'unauthorized' })); return; }
  try {
    const result = await executerSynchronisation(async () => {
      const result = await runSync();
    // 30/11/2026 : évaluation des alertes "nouvelle mission" selon les filtres de Laurent (toutes plateformes,
    // puisqu'elle ne lit/écrit que Supabase) — indépendante de la synchro DriiveMe elle-même : une erreur ici
    // (ou un blocage Cloudflare DriiveMe) ne doit jamais empêcher cette réponse de refléter la synchro DriiveMe.
    try {
      const SUPABASE_URL = env('SUPABASE_URL'), SERVICE_KEY = env('SUPABASE_SERVICE_ROLE_KEY'), USER_ID = env('DRIIVEME_USER_ID');
      result.alertes_filtrees = await evaluerAlertesFiltrees(SUPABASE_URL, SERVICE_KEY, USER_ID);
    } catch (e) { console.error(`[driiveme-sync] évaluation des alertes filtrées échouée : ${e.message}`); }
      return result;
    });
    if (result.statut === 'deja_en_cours') console.log('[driiveme-sync] synchronisation déjà en cours : appel ignoré');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(result));
  } catch (e) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: e.message }));
  }
});

const PORT = process.env.PORT || 8080;
server.listen(PORT, () => console.log(`driiveme-sync à l'écoute sur ${PORT}`));

module.exports = { runSync, listePassesNationale, listePassesEtranger };
