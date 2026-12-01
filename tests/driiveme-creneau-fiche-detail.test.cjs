'use strict';
// 30/11/2026 (Laurent : « dans les missions driveme il y a beaucoup d'heures non précisées alors qu'on a
// toujours un créneau entre heure et heure ») : parseListe() ne donne que le jour (créneau 00:00-23:59
// affiché « heure non précisée ») ; seule la fiche détail d'une mission (parseDetail, déjà présente dans
// driiveme.js mais jamais appelée jusqu'ici) donne le créneau horaire exact. Décision validée avec Laurent :
// visiter cette fiche détail une seule fois, uniquement pour les missions jamais encore vues (absentes de
// Supabase), jamais à chaque lecture (sinon le trafic vers DriiveMe serait multiplié par le nombre de
// missions vues par lot — le genre de volume qui a déjà causé un blocage Cloudflare).
// driiveme-sync.cjs démarre un serveur HTTP dès qu'il est chargé (effet de bord) : comme pour les autres
// tests de ce fichier, on vérifie le code source par motif plutôt que de le require()-er.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'server/driiveme-sync-deploy/driiveme-sync.cjs'), 'utf8');
const CPDriiveMe = require(path.join(root, 'server/driiveme-sync-deploy/driiveme-vendor/driiveme.js'));

test('parseDetail (créneau horaire exact) existe dans driiveme.js et est maintenant appelée depuis driiveme-sync.cjs', () => {
  assert.equal(typeof CPDriiveMe.parseDetail, 'function');
  assert.match(source, /CPDriiveMe\.parseDetail\(/);
});

test('une fonction dmDetail (fiche détail) existe et réutilise dmFetch', () => {
  assert.match(source, /async function dmDetail\(page, url\)\s*\{\s*return dmFetch\(page, url, \{\}\);\s*\}/);
});

test('la fiche détail n\'est visitée que pour les missions absentes de Supabase (kind=disponible), jamais pour celles déjà connues', () => {
  assert.match(source, /kind=eq\.disponible&external_id=in\.\(\$\{idsBucket\.map\(encodeURIComponent\)\.join\(','\)\}\)/);
  assert.match(source, /idsBucket\.filter\(\(id\) => !idsConnus\.has\(id\)\)/);
});

test('le nombre de fiches détail visitées par appel est plafonné (DETAIL_MAX_PAR_APPEL)', () => {
  assert.match(source, /const PAUSE_DETAIL_MS = 4000, DETAIL_MAX_PAR_APPEL = 20, MAX_TENTATIVES_ADRESSE = 8;/);
  assert.match(source, /\.slice\(0, DETAIL_MAX_PAR_APPEL\)/);
});

test('un blocage Cloudflare sur une fiche détail (403/429) arrête la boucle et déclenche la même pause progressive que pour la liste', () => {
  assert.match(source, /rd\.statut === 403 \|\| rd\.statut === 429/);
  assert.match(source, /if \(e && e\.bloque\) \{ cloudflareBloque = true; break; \}/);
});

test('le créneau détail est fusionné dans les dates de la mission (pickup_start/pickup_end/delivery_start/delivery_end), sans toucher le reste de la carte', () => {
  assert.match(source, /Object\.assign\(m\.dates, creneau\)/);
});

test('un échec de lecture de la fiche détail (HTTP non 2xx, ou créneau introuvable) ne bloque pas la mission : elle garde son créneau jour (parseListe)', () => {
  // Pas de `throw`/`continue` qui retirerait la mission du lot en cas d'échec de lecture détail -> elle
  // reste dans missionsBucket avec son créneau jour inchangé.
  assert.match(source, /else detailsEchoues\+\+;/);
});

test('la fiche détail est lue avec le même rythme anti-Cloudflare (pause avec gigue) que les autres lectures DriiveMe', () => {
  assert.match(source, /await sleepAvecGigue\(PAUSE_DETAIL_MS\);/);
});

test('parseDetail interprète correctement un créneau réel (jour + mois en toutes lettres + heure), avec l\'année ancrée sur la date de la carte', () => {
  const html = '<p>Départ entre le</p><span class="strong">26 novembre</span><br><span>08:00</span>' +
    '<span class="strong">26 novembre</span><br><span>10:00</span>' +
    '<p>Arrivée entre le</p><span class="strong">26 novembre</span><br><span>14:00</span>' +
    '<span class="strong">26 novembre</span><br><span>18:00</span>';
  const r = CPDriiveMe.parseDetail(html, '2026-11');
  assert.ok(r);
  assert.equal(r.pickup_start, '2026-11-26T07:00:00.000Z');
  assert.equal(r.pickup_end, '2026-11-26T09:00:00.000Z');
  assert.equal(r.delivery_start, '2026-11-26T13:00:00.000Z');
  assert.equal(r.delivery_end, '2026-11-26T17:00:00.000Z');
});

test('parseDetail renvoie null si le texte « Départ entre le » est absent (page inattendue) — jamais de créneau inventé', () => {
  assert.equal(CPDriiveMe.parseDetail('<p>Page de connexion</p>', '2026-11'), null);
});

// 30/11/2026 (Laurent : « Plus aucune adresse ne remonte de driiveme pour les nouvelles missions ») : régression
// causée par le commit convoyage-tel 2edbcb9 (« le téléphone ne lit plus DriiveMe en parallèle du robot Cloud
// Run ») — l'adresse précise et le véhicule n'étaient lus QUE par le téléphone (parseInfos), jamais par ce
// service ; une fois le téléphone désactivé sur DriiveMe, plus rien n'extrayait ces informations. parseInfos
// relit la MÊME page déjà récupérée pour le créneau (rd.texte) : aucune requête HTTP supplémentaire.
test('parseInfos (adresse précise + véhicule) est appelée sur la même fiche détail déjà récupérée pour le créneau, sans requête supplémentaire', () => {
  assert.equal(typeof CPDriiveMe.parseInfos, 'function');
  assert.match(source, /const infos = CPDriiveMe\.parseInfos\(rd\.texte\);/);
});

test('adresse et véhicule lus sont fusionnés dans la mission sans écraser un champ déjà présent par un vide', () => {
  assert.match(source, /if \(infos\.origin_address\) \{ m\.origin_address = infos\.origin_address; m\.origin = \{ \.\.\.\(m\.origin \|\| \{\}\), \.\.\.infos\.origin \}; adresseTrouvee = true; \}/);
  assert.match(source, /if \(infos\.destination_address\) \{ m\.destination_address = infos\.destination_address; m\.destination = \{ \.\.\.\(m\.destination \|\| \{\}\), \.\.\.infos\.destination \}; adresseTrouvee = true; \}/);
  assert.match(source, /if \(infos\.vehicle\) m\.vehicle = infos\.vehicle;/);
});

test('une mission déjà connue mais toujours sans adresse est retentée (rattrapage), pas seulement les missions neuves', () => {
  assert.match(source, /select=external_id,origin,destination,adresse_tentatives/);
  assert.match(source, /aRelire = lignes\.filter\(\(x\) => !\(x\.origin && x\.origin\.street\) && !\(x\.destination && x\.destination\.street\) && \(Number\(x\.adresse_tentatives\) \|\| 0\) < MAX_TENTATIVES_ADRESSE\)/);
  assert.match(source, /const candidats = idsNouveaux\.concat\(idsARattraper\)\.slice\(0, DETAIL_MAX_PAR_APPEL\);/);
});

test('le rattrapage est plafonné par mission (adresse_tentatives) et ne retente plus au-delà de MAX_TENTATIVES_ADRESSE', () => {
  assert.match(source, /\(Number\(x\.adresse_tentatives\) \|\| 0\) < MAX_TENTATIVES_ADRESSE/);
  assert.match(source, /if \(!adresseTrouvee\) tentativesAJour\[id\] = \(tentativesExistantes\.get\(id\) \|\| 0\) \+ 1;/);
});

test('adresse_tentatives est envoyée explicitement sur CHAQUE ligne de l\'upsert (jamais une clé absente sur certaines lignes du même envoi groupé)', () => {
  assert.match(source, /adresse_tentatives: Object\.prototype\.hasOwnProperty\.call\(tentativesAJour, r\.external_id\) \? tentativesAJour\[r\.external_id\] : 0,/);
  assert.match(source, /for \(const id of idsBucket\) if \(!\(id in tentativesAJour\)\) tentativesAJour\[id\] = tentativesExistantes\.get\(id\) \|\| 0;/);
});

test('les missions réservées (disparues de DriiveMe) sont purgées même quand le tour national de 202 lots reste incomplet', () => {
  // La purge historique exige un tour national entier sans le moindre accroc (cf. cycleFailed) — avec des
  // blocages Cloudflare réguliers, ce tour parfait n'arrive quasiment jamais, donc les fiches réservées
  // restaient affichées indéfiniment. Deux filets indépendants du tour national tournent à chaque appel :
  // la purge précise par zone (ci-dessous) et, en secours, un seuil large par ancienneté.
  assert.match(source, /async function marquerMissionsStagnantes\(url, key, userId, heures\)/);
  assert.match(source, /last_seen_at: 'lt\.' \+ seuil/);
  assert.match(source, /const nbStagnantes = await marquerMissionsStagnantes\(SUPABASE_URL, SERVICE_KEY, USER_ID, 48\);/);
});

test('une mission disparue est détectée dès que SA zone (département de départ ou d\'arrivée) est confirmée relue sans elle, sans attendre un tour complet', () => {
  // Plus précis qu'un seuil fixe en heures : on sait, zone par zone, quand chaque département/côté a été
  // relu pour la dernière fois (plateforme_passes_etat) — une mission disparaît dès que SA zone a été
  // reconfirmée après sa dernière apparition, au lieu d'attendre un délai estimé à l'aveugle.
  assert.match(source, /async function enregistrerPassesReussies\(url, key, userId, passesReussies\)/);
  assert.match(source, /async function marquerMissionsDisparuesPrecisement\(url, key, userId\)/);
  assert.match(source, /const vuDepart = m\.from_department && etat\.get\('depart\|' \+ m\.from_department\);/);
  assert.match(source, /const vuArrivee = m\.to_department && etat\.get\('arrivee\|' \+ m\.to_department\);/);
  assert.match(source, /return \(vuDepart && vuDepart > m\.last_seen_at\) \|\| \(vuArrivee && vuArrivee > m\.last_seen_at\);/);
  assert.match(source, /await enregistrerPassesReussies\(SUPABASE_URL, SERVICE_KEY, USER_ID, passesReussies\);/);
  assert.match(source, /const nbDisparues = await marquerMissionsDisparuesPrecisement\(SUPABASE_URL, SERVICE_KEY, USER_ID\);/);
});

test('seules les passes réellement complètes (x.complet) sont enregistrées comme relues, jamais une zone partiellement lue', () => {
  assert.match(source, /if \(x\.complet\) \{ depsOk\+\+; passesReussies\.push\(\{ cote: pas\.cote, dep: pas\.dep \}\); \}/);
  assert.match(source, /passesReussies = passesReussies\.concat\(resultatRegion\.passesReussies\);/);
});
