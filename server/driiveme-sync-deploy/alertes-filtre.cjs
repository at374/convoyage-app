/* Évaluation des alertes "nouvelle mission" selon les filtres de Laurent (30/11/2026).
 *
 * Avant ce fichier, le déclencheur SQL `cp_missions_alertes()` créait une alerte "nouvelle_mission" pour
 * TOUTE mission disponible (dès lors que son prix dépassait son prix minimum des Réglages) — sur TOUTES les
 * plateformes, y compris celles trouvées très loin de sa zone de travail par la rotation nationale DriiveMe
 * (cf. driiveme-sync.cjs). Laurent veut maintenant que seules les missions qui correspondent aux filtres
 * qu'il a déjà choisis dans l'onglet Missions de l'application (lieu + rayon, distance depuis sa position ou
 * son domicile, et les "plus de filtres" client/véhicule/distance/durée) déclenchent une alerte.
 *
 * Ces filtres n'existaient jusqu'ici que sur le téléphone (localStorage du navigateur, clé "cp_preferences").
 * app.js les copie maintenant aussi dans la table `reglages` (colonnes filtre_*) à chaque changement. Ce
 * fichier relit ces colonnes et réutilise TEL QUEL le même moteur de correspondance géographique que
 * l'application (driiveme-vendor/geo.js, vendor à jour de ../../geo.js) et le même moteur de filtres "plus
 * de filtres" (driiveme-vendor/filtres.js, vendor de ../../filtres.js), pour ne jamais avoir une deuxième
 * logique de filtrage qui dérive de celle de l'app.
 *
 * Le déclencheur SQL ne crée donc plus d'alerte "nouvelle_mission" lui-même (migration 005) : il se contente
 * de laisser les lignes "disponible" s'insérer normalement. Ce programme, appelé à chaque passage du robot
 * driiveme-sync (Cloud Scheduler, ~5-10 min, pour TOUTES les plateformes puisqu'il ne lit ici que la base
 * Supabase et jamais driiveme.com), repère les missions disponibles pas encore évaluées
 * (`alerte_nouvelle_evaluee = false`), décide si elles correspondent aux filtres actuels, insère l'alerte le
 * cas échéant, puis marque la ligne comme évaluée pour ne jamais la réévaluer.
 *
 * Les autres types d'alerte (mission_acceptee, mission_annulee, mission_modifiee, hausse_prix) restent
 * inchangés, créés par le déclencheur SQL comme avant.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const CPGeo = require('./driiveme-vendor/geo.js');
const CPFiltres = require('./driiveme-vendor/filtres.js');
const CPCalc = require('./driiveme-vendor/calc.js');

// Chargé une seule fois par processus (le fichier fait ~1,5 Mo, inutile de le relire à chaque appel).
let communesChargees = null;
async function assurerCommunesChargees() {
  if (communesChargees) return communesChargees;
  communesChargees = CPGeo.chargerCommunesFrance(async (nomFichier) => {
    const p = path.join(__dirname, 'driiveme-vendor', path.basename(nomFichier));
    const texte = await fs.promises.readFile(p, 'utf8');
    return { ok: true, json: async () => JSON.parse(texte) };
  }).catch((e) => { console.error(`[alertes-filtre] chargement communes-france.json échoué : ${e.message}`); communesChargees = null; throw e; });
  return communesChargees;
}

const euros = (v) => v == null ? '' : (Math.round(Number(v) * 100) / 100).toFixed(2).replace('.', ',').replace(/,00$/, ',00') + ' €';
const lieu = (ville, dep) => (ville || '?') + (dep ? ` (${String(dep).toUpperCase()})` : '');
function quand(pickupStart, finLivraison) {
  const fmt = (iso) => { const t = Date.parse(iso || ''); if (!Number.isFinite(t)) return null; return new Date(t).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(' ', ' à '); };
  const d = fmt(pickupStart), a = fmt(finLivraison);
  if (!d && !a) return '';
  return ' — ' + [d ? 'départ ' + d : '', a ? 'arrivée ' + a : ''].filter(Boolean).join(', ');
}

// Reproduit pointRecherche()/kmDeMoi() de app.js : seule la distance depuis le DÉPART (origin) compte, et une
// mission dont le point de départ n'est connu qu'au niveau département (précision trop grossière) est GARDÉE
// (jamais exclue faute de certitude) — même logique, même valeur par défaut généreuse que côté application.
function kmDepuis(mission, point) {
  if (!point) return null;
  const c = CPGeo.coordonnees(mission, 'origin');
  if (!c || c.precision === 'departement') return null;
  return CPGeo.volOiseauKm(point, c);
}

function pointReference(reg) {
  if (reg.filtre_pos_source === 'position' && reg.filtre_position_lat != null && reg.filtre_position_lng != null) {
    return { lat: Number(reg.filtre_position_lat), lng: Number(reg.filtre_position_lng) };
  }
  if (reg.domicile_lat != null && reg.domicile_lng != null) return { lat: Number(reg.domicile_lat), lng: Number(reg.domicile_lng) };
  return null;
}

// Même décision que listeMissions() dans app.js pour les filtres actuellement actifs : zones+rayon (lieu),
// puis distance max depuis le point de référence (position ou domicile), puis "plus de filtres" (client,
// véhicule, distance, durée — ignorés tant qu'ils ne sont pas actifs, comme côté app).
function correspondAuxFiltres(mission, reg) {
  const zones = Array.isArray(reg.filtre_zones) ? reg.filtre_zones : [];
  if (zones.length && CPGeo.filtrer([mission], zones, Number(reg.filtre_rayon_km) || 0).length === 0) return false;
  const posMax = Number(reg.filtre_pos_max_km) || 0;
  if (posMax > 0) {
    const point = pointReference(reg);
    if (point) { const d = kmDepuis(mission, point); if (d != null && d > posMax) return false; }
  }
  const plus = reg.filtre_plus && typeof reg.filtre_plus === 'object' ? reg.filtre_plus : {};
  if (Object.keys(plus).some((k) => plus[k] != null && plus[k] !== '')) {
    if (CPFiltres.appliquer([mission], plus, m => CPCalc.dureeEstimee(m).heures).length === 0) return false;
  }
  return true;
}

async function supabaseFetch(url, key, chemin, options) {
  const r = await fetch(`${url}/rest/v1/${chemin}`, { ...options, headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(options && options.headers) } });
  if (!r.ok) throw new Error(`Supabase ${chemin} → HTTP ${r.status} : ${(await r.text()).slice(0, 300)}`);
  return r;
}

const MAX_PAR_PASSAGE = 300;   // plafond de missions évaluées par appel, pour rester rapide (prix d'un appel ~5-10 min).

async function evaluerAlertesFiltrees(SUPABASE_URL, SERVICE_KEY, USER_ID) {
  const rReg = await supabaseFetch(SUPABASE_URL, SERVICE_KEY, `reglages?user_id=eq.${USER_ID}&select=alertes_nouvelles,prix_minimum,domicile_lat,domicile_lng,filtre_zones,filtre_rayon_km,filtre_pos_max_km,filtre_pos_source,filtre_position_lat,filtre_position_lng,filtre_plus`, {});
  const reg = (await rReg.json())[0] || {};
  if (reg.alertes_nouvelles === false) {
    // Désactivé : on marque quand même les candidates comme évaluées (jamais d'alerte tant que c'est décoché),
    // pour ne pas accumuler un retard qui ferait une avalanche le jour où Laurent les réactive.
    await marquerEvaluees(SUPABASE_URL, SERVICE_KEY, USER_ID, null);
    return { nb_candidates: 0, nb_alertes: 0, desactive: true };
  }

  const rCand = await supabaseFetch(SUPABASE_URL, SERVICE_KEY, `missions?user_id=eq.${USER_ID}&kind=eq.disponible&status=eq.disponible&alerte_nouvelle_evaluee=eq.false&select=*&limit=${MAX_PAR_PASSAGE}`, {});
  const candidates = await rCand.json();
  if (!candidates.length) return { nb_candidates: 0, nb_alertes: 0 };

  // Pas d'avalanche à la toute première synchronisation d'un compte (même garde que l'ancien déclencheur SQL).
  const rAncien = await supabaseFetch(SUPABASE_URL, SERVICE_KEY, `missions?user_id=eq.${USER_ID}&first_seen_at=lt.${encodeURIComponent(new Date(Date.now() - 10 * 60000).toISOString())}&select=external_id&limit=1`, {});
  const dejaSynchronise = (await rAncien.json()).length > 0;

  await assurerCommunesChargees().catch(() => {});   // best-effort : une erreur de chargement dégrade juste la précision (repli département), ne bloque rien.

  const prixMin = Number(reg.prix_minimum) || 0;
  const alertes = [];
  const parPlatforme = new Map();
  for (const m of candidates) {
    (parPlatforme.get(m.platform) || parPlatforme.set(m.platform, []).get(m.platform)).push(m.external_id);
    if (!dejaSynchronise) continue;
    if ((Number(m.fee) || 0) < prixMin) continue;
    if (!correspondAuxFiltres(m, reg)) continue;
    const trajet = `${lieu(m.from_city, m.from_department)} → ${lieu(m.to_city, m.to_department)}`;
    alertes.push({ user_id: USER_ID, type: 'nouvelle_mission', platform: m.platform, external_id: m.external_id, message: `Nouvelle mission ${m.platform} : ${trajet}${m.fee != null ? ' — ' + euros(m.fee) : ''}${quand(m.pickup_start, m.delivery_end || m.delivery_start)}` });
  }

  if (alertes.length) await supabaseFetch(SUPABASE_URL, SERVICE_KEY, 'alertes', { method: 'POST', body: JSON.stringify(alertes), headers: { Prefer: 'return=minimal' } });
  await marquerEvaluees(SUPABASE_URL, SERVICE_KEY, USER_ID, parPlatforme);
  return { nb_candidates: candidates.length, nb_alertes: alertes.length, deja_synchronise: dejaSynchronise };
}

async function marquerEvaluees(SUPABASE_URL, SERVICE_KEY, USER_ID, parPlatforme) {
  if (!parPlatforme) {
    // Cas "alertes désactivées" : on marque tout ce qui est candidat, toutes plateformes confondues.
    await supabaseFetch(SUPABASE_URL, SERVICE_KEY, `missions?user_id=eq.${USER_ID}&kind=eq.disponible&status=eq.disponible&alerte_nouvelle_evaluee=eq.false`, { method: 'PATCH', body: JSON.stringify({ alerte_nouvelle_evaluee: true }), headers: { Prefer: 'return=minimal' } }).catch((e) => console.error(`[alertes-filtre] marquage évaluées échoué : ${e.message}`));
    return;
  }
  for (const [platform, ids] of parPlatforme) {
    if (!ids.length) continue;
    await supabaseFetch(SUPABASE_URL, SERVICE_KEY, `missions?user_id=eq.${USER_ID}&platform=eq.${encodeURIComponent(platform)}&kind=eq.disponible&external_id=in.(${ids.map(encodeURIComponent).join(',')})`, { method: 'PATCH', body: JSON.stringify({ alerte_nouvelle_evaluee: true }), headers: { Prefer: 'return=minimal' } }).catch((e) => console.error(`[alertes-filtre] marquage évaluées (${platform}) échoué : ${e.message}`));
  }
}

module.exports = { evaluerAlertesFiltrees, correspondAuxFiltres, kmDepuis };
