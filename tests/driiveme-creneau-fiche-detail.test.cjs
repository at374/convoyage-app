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
  assert.match(source, /const candidats = nouveauxPris\.concat\(rattrapagePris\);/);
});

// 06/12/2026 (Laurent : « on a toujours des heures non précisées et des véhicules non affichés alors que tu
// dois les avoir en regardant dans les fiches avec disponibilité ») : diagnostic en base — 419/419 missions
// disponibles sans véhicule ni créneau horaire exact, adresse_tentatives à 0 pour la quasi-totalité d'entre
// elles. Cause : `idsNouveaux.concat(idsARattraper).slice(0, DETAIL_MAX_PAR_APPEL)` donnait aux missions
// NEUVES une priorité absolue sur tout le quota ; avec ~60 à 140 missions revues par heure, un appel dépasse
// souvent 20 missions neuves à lui seul, affamant le rattrapage en continu — une mission neuve non retenue le
// jour de sa découverte n'était alors plus jamais retentée. Le quota est maintenant partagé : au moins la
// moitié réservée au rattrapage dès qu'il y a des candidats, et chaque côté récupère ce que l'autre laisse.
function extraireSelectionCandidats() {
  const start = source.indexOf('const RATTRAPAGE_RESERVE');
  const end = source.indexOf('for (const id of candidats) {');
  assert.ok(start >= 0 && end > start, 'bornes const RATTRAPAGE_RESERVE.../for (const id of candidats) introuvables dans driiveme-sync.cjs');
  const corps = source.slice(start, end);
  return new Function('idsNouveaux', 'idsARattraper', 'DETAIL_MAX_PAR_APPEL', corps + '\nreturn { candidats, nouveauxPris, rattrapagePris };');
}

test('le rattrapage reçoit toujours au moins la moitié du quota quand il a des candidats, même si les missions neuves dépassent le quota entier à elles seules', () => {
  const selection = extraireSelectionCandidats();
  const idsNouveaux = Array.from({ length: 50 }, (_, i) => 'neuf' + i);
  const idsARattraper = Array.from({ length: 50 }, (_, i) => 'rattrapage' + i);
  const { candidats, nouveauxPris, rattrapagePris } = selection(idsNouveaux, idsARattraper, 20);
  assert.equal(candidats.length, 20);
  assert.equal(nouveauxPris.length, 10);
  assert.equal(rattrapagePris.length, 10);
});

test('le neuf récupère ce que le rattrapage ne consomme pas quand il a moins de candidats que la réserve', () => {
  const selection = extraireSelectionCandidats();
  const idsNouveaux = Array.from({ length: 50 }, (_, i) => 'neuf' + i);
  const idsARattraper = ['rattrapage0', 'rattrapage1', 'rattrapage2'];
  const { candidats, nouveauxPris, rattrapagePris } = selection(idsNouveaux, idsARattraper, 20);
  assert.equal(candidats.length, 20);
  assert.equal(rattrapagePris.length, 3);
  assert.equal(nouveauxPris.length, 17);
});

test('le rattrapage récupère ce que le neuf ne consomme pas quand il n\'y a peu ou pas de missions neuves', () => {
  const selection = extraireSelectionCandidats();
  const { candidats, nouveauxPris, rattrapagePris } = selection([], Array.from({ length: 50 }, (_, i) => 'rattrapage' + i), 20);
  assert.equal(candidats.length, 20);
  assert.equal(nouveauxPris.length, 0);
  assert.equal(rattrapagePris.length, 20);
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
  // 10/12/2026 (drift constaté le 22/12/2026, Laurent : regex devenues obsolètes) : ces deux blocs mettent
  // désormais aussi à jour from/from_department (resp. to/to_department) quand la ville est connue — ajouté
  // depuis l'écriture initiale de ce test, sans toucher au comportement « jamais d'écrasement par un vide »
  // vérifié ici.
  assert.match(source, /if \(infos\.origin_address\) \{ m\.origin_address = infos\.origin_address; m\.origin = \{ \.\.\.\(m\.origin \|\| \{\}\), \.\.\.infos\.origin \}; if \(infos\.origin\.city\) \{ m\.from = infos\.origin\.city; m\.from_department = CPDriiveMe\.depLieu\(m\.origin\); \} adresseTrouvee = true; \}/);
  assert.match(source, /if \(infos\.destination_address\) \{ m\.destination_address = infos\.destination_address; m\.destination = \{ \.\.\.\(m\.destination \|\| \{\}\), \.\.\.infos\.destination \}; if \(infos\.destination\.city\) \{ m\.to = infos\.destination\.city; m\.to_department = CPDriiveMe\.depLieu\(m\.destination\); \} adresseTrouvee = true; \}/);
  assert.match(source, /if \(infos\.vehicle\) m\.vehicle = infos\.vehicle;/);
});

test('une mission déjà connue mais toujours sans adresse OU sans véhicule est retentée (rattrapage), pas seulement les missions neuves', () => {
  // 05/12/2026 (Laurent : véhicule et créneau horaire exact disparaissaient après une lecture pourtant
  // réussie de la fiche détail) : une mission dont l'adresse était déjà connue mais le véhicule toujours
  // absent n'était jamais resélectionnée pour une nouvelle visite — le véhicule compte désormais autant
  // que l'adresse dans l'éligibilité au rattrapage.
  assert.match(source, /select=external_id,origin,destination,origin_address,destination_address,adresse_tentatives,vehicle/);
  // 19/12/2026 (drift constaté le 22/12/2026, Laurent) : aRelire ne filtre plus que sur adresse/véhicule
  // manquants — le plafond MAX_TENTATIVES_ADRESSE qui vivait ici est maintenant appliqué séparément plus bas
  // (normales/epuisees), pour que les fiches ayant épuisé leurs tentatives soient quand même retentées de
  // temps en temps (par roulement, cf. epuisees/reprises) plutôt que plus jamais retentées du tout.
  assert.match(source, /aRelire = lignes\.filter\(\(x\) => \(!\(x\.origin && x\.origin\.street\) \|\| !\(x\.destination && x\.destination\.street\) \|\| !vehiculeComplet\(x\.vehicle\)\)\s*\);/);
  assert.match(source, /const normales = incompletes\.filter\(x => \(Number\(x\.adresse_tentatives\)\|\|0\) < MAX_TENTATIVES_ADRESSE\);/);
  // 06/12/2026 : le rattrapage n'est plus simplement concaténé après le neuf (voir plus bas, test dédié) —
  // il a désormais un quota réservé, garanti même quand les missions neuves saturent l'appel à elles seules.
  assert.match(source, /const rattrapagePris = idsARattraper\.slice\(0, DETAIL_MAX_PAR_APPEL - nouveauxPris\.length\);/);
});

test('le véhicule déjà connu de Supabase est reporté d’un tour à l’autre comme l’adresse, pour ne pas disparaître tant que la fiche détail n’est pas revisitée', () => {
  assert.match(source, /const vehiculeComplet = v => !!\(v && typeof v === 'object' && Object\.keys\(v\)\.length\);/);
  assert.match(source, /if \(x\.vehicle && vehiculeComplet\(x\.vehicle\) && !vehiculeComplet\(m\.vehicle\)\) m\.vehicle = x\.vehicle;/);
});

test('le rattrapage est plafonné par mission (adresse_tentatives) et ne retente plus au-delà de MAX_TENTATIVES_ADRESSE', () => {
  assert.match(source, /\(Number\(x\.adresse_tentatives\)\|\|0\) < MAX_TENTATIVES_ADRESSE/);
  // 19/12/2026 (drift constaté le 22/12/2026, Laurent) : le compteur est désormais lui-même plafonné à
  // MAX_TENTATIVES_ADRESSE (Math.min) — avant, rien n'empêchait adresse_tentatives de grimper indéfiniment
  // au-delà du seuil sur une fiche qui résiste.
  assert.match(source, /if \(!adresseTrouvee\) tentativesAJour\[id\] = Math\.min\(MAX_TENTATIVES_ADRESSE, \(tentativesExistantes\.get\(id\) \|\| 0\) \+ 1\);/);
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
  assert.match(source, /const nbStagnantes = await marquerMissionsStagnantes\(SUPABASE_URL, SERVICE_KEY, USER_ID, 12\);/);
});

test('la purge précise par zone (enregistrerPassesReussies/marquerMissionsDisparuesPrecisement) reste définie mais n\'est plus appelée pour purger', () => {
  // 04/12/2026 — URGENCE PRODUCTION : cette purge repose sur une hypothèse fausse (cf. commentaire au site
  // d'appel dans runSync()) — dmVille()/dmPages() ne couvrent qu'UNE SEULE ville par département (chef-lieu
  // ou alternative), jamais tout le département, donc « la zone a été relue sans cette mission » ne prouve
  // rien. Les fonctions restent dans le code (bookkeeping / chantier futur), mais seul enregistrerPassesReussies
  // est encore appelé — jamais marquerMissionsDisparuesPrecisement, qui ne doit plus purger quoi que ce soit.
  assert.match(source, /async function enregistrerPassesReussies\(url, key, userId, passesReussies\)/);
  assert.match(source, /async function marquerMissionsDisparuesPrecisement\(url, key, userId, passesReussies, idsVus\)/);
  assert.match(source, /await enregistrerPassesReussies\(SUPABASE_URL, SERVICE_KEY, USER_ID, passesReussies\);/);
  assert.doesNotMatch(source, /const nbDisparues = .*marquerMissionsDisparuesPrecisement/);
  assert.doesNotMatch(source, /await marquerMissionsDisparuesPrecisement\(SUPABASE_URL/);
  // Seule purge active : le filet de secours par ancienneté.
  assert.match(source, /const nbStagnantes = await marquerMissionsStagnantes\(SUPABASE_URL, SERVICE_KEY, USER_ID, 12\);/);
});

test('seules les passes réellement complètes (x.complet, couverture confirmée) sont enregistrées comme relues, jamais une zone partiellement lue ou une ville alternative non confirmée', () => {
  assert.match(source, /if \(x\.complet && v\.couvertureConfirmee === true\) \{/);
  assert.match(source, /depsOk\+\+; passesReussies\.push\(\{ cote: pas\.cote, dep: pas\.dep, debut \}\);/);
  assert.match(source, /passesReussies = passesReussies\.concat\(resultatRegion\.passesReussies\);/);
});

// 05/12/2026 (Laurent : « tu pourras récupérer aussi en cliquant sur disponibilités, les heures de départ et
// d'arrivée qu'il manque à chaque fois quand les missions sont sur plusieurs jours sur driiveme ») : les
// tableaux « Horaires départ »/« Horaires arrivée » (par jour de la semaine) sont présents dans la MÊME page
// détail déjà récupérée pour le créneau/adresse/véhicule — aucune requête supplémentaire.
test('parseHoraires existe et extrait les horaires hebdomadaires départ/arrivée (par jour, « fermée », remise 24h/24, jours fériés)', () => {
  assert.equal(typeof CPDriiveMe.parseHoraires, 'function');
  const html = `
    <span class="grayLight">Horaires départ</span>
    <div><table id="h1" class="table"><tbody>
      <tr><td><span class="small thin gray">lundi</span></td><td><span class="small">09:00 - 12:00<br/>13:00 - 17:00<b</span></td></tr>
      <tr><td><span class="small thin gray">mardi</span></td><td><span class="small">09:00 - 12:00<br/>14:00 - 17:00<b</span></td></tr>
      <tr><td><span class="small thin gray">samedi</span></td><td><span class="small"><span class="small grayLight">fermée</span></span></td></tr>
      <tr><td><span class="small thin gray">dimanche</span></td><td><span class="small"><span class="small grayLight">fermée</span></span></td></tr>
    </tbody></table></div>
    <i class="fa fa-clock fa-xs grayLight"></i> <span class="gray xsmall">Remise 24h/24</span>
    <span class="grayLight">Horaires arrivée</span>
    <div><table id="h2" class="table"><tbody>
      <tr><td><span class="small thin gray">lundi</span></td><td><span class="small">08:00 - 18:30<b</span></td></tr>
    </tbody></table></div>
    <i class="fa fa-check-circle green xsmall"></i> <span class="gray xsmall">Ouvert jours fériés</span> <i class="fa fa-clock fa-xs grayLight"></i> <span class="gray xsmall">Remise 24h/24</span>
  `;
  const r = CPDriiveMe.parseHoraires(html);
  assert.ok(r);
  assert.deepEqual(r.depart.jours.lundi, ['09:00-12:00', '13:00-17:00']);
  assert.deepEqual(r.depart.jours.mardi, ['09:00-12:00', '14:00-17:00']);
  assert.equal(r.depart.jours.samedi, null);
  assert.equal(r.depart.jours.dimanche, null);
  assert.equal(r.depart.remise_24h, true);
  assert.deepEqual(r.arrivee.jours.lundi, ['08:00-18:30']);
  assert.equal(r.arrivee.ouvert_feries, true);
});

test('parseHoraires renvoie null si aucune des deux rubriques « Horaires départ »/« Horaires arrivée » n\'est présente', () => {
  assert.equal(CPDriiveMe.parseHoraires('<p>Page de connexion</p>'), null);
});

test('parseHoraires est appelé sur la même fiche détail déjà récupérée (rd.texte), sans requête supplémentaire, et le résultat est stocké sur la mission', () => {
  assert.match(source, /const horaires = CPDriiveMe\.parseHoraires\(rd\.texte\);/);
  assert.match(source, /if \(horaires\) m\.horaires = horaires;/);
});

// 06/12/2026 (Laurent : « a chaque vérification toutes les fiches doivent avoir des horaires et le véhicule
// affiché, c'est pas normal ») : diagnostic en base — 1988/1989 fiches sans véhicule n'avaient JAMAIS été
// retentées (adresse_tentatives=0), dont 1986 depuis plus d'un jour, alors que 131 d'entre elles avaient
// pourtant last_seen_at rafraîchi dans les 30 minutes précédentes. Cause : ce rafraîchissement venait du
// recontrôle borné des anciennes fiches (missions sorties de idsBucket depuis plus d'une heure) — lui visite
// bel et bien la fiche détail (mêmes données que le bloc adresse/véhicule/horaires principal), mais ne s'en
// servait que pour vérifier 404/410/réservée, jetant le HTML sans jamais appeler parseInfos/parseHoraires ni
// faire progresser adresse_tentatives : une fiche sortie de la rotation nationale/régionale pour plus d'une
// heure ne pouvait alors plus JAMAIS gagner vehicle/horaires, quel que soit le nombre de fois où elle était
// revisitée par ce recontrôle. vehiculeComplet est remontée en haut de runSync() pour être partagée par les
// deux blocs (elle n'existait auparavant que dans le bloc principal).
test('vehiculeComplet est définie une seule fois, au niveau de runSync(), partagée par le bloc principal et le recontrôle des anciennes fiches', () => {
  const occurrences = source.match(/const vehiculeComplet = v => !!\(v && typeof v === 'object' && Object\.keys\(v\)\.length\);/g) || [];
  assert.equal(occurrences.length, 1);
});

test('le recontrôle des anciennes fiches lit désormais adresse/véhicule/horaires existants pour pouvoir les compléter', () => {
  const start = source.indexOf('Recontrôle borné des anciennes fiches');
  assert.ok(start >= 0, 'bloc de recontrôle introuvable');
  const bloc = source.slice(start, start + 6500);
  // 19/12/2026 (drift constaté le 22/12/2026, Laurent) : pickup_start ajouté à la sélection, utilisé pour
  // ancrer parseDetail sur le bon mois (comme le bloc principal utilise m.dates.pickup_start).
  assert.match(bloc, /select:'external_id,detail_url,last_seen_at,pickup_start,origin,destination,origin_address,destination_address,vehicle,horaires,adresse_tentatives'/);
});

test('le recontrôle des anciennes fiches extrait désormais adresse/véhicule/horaires de la page déjà récupérée (parseInfos/parseHoraires), au lieu de la jeter', () => {
  const start = source.indexOf('Recontrôle borné des anciennes fiches');
  const bloc = source.slice(start, start + 6500);
  assert.match(bloc, /const infos = CPDriiveMe\.parseInfos\(rd\.texte\);/);
  assert.match(bloc, /const horaires = CPDriiveMe\.parseHoraires\(rd\.texte\);/);
});

test('le recontrôle des anciennes fiches fait progresser adresse_tentatives (plafonné à MAX_TENTATIVES_ADRESSE) quand la fiche reste incomplète, comme le bloc principal', () => {
  const start = source.indexOf('Recontrôle borné des anciennes fiches');
  const bloc = source.slice(start, start + 6500);
  assert.match(bloc, /patchBody\.adresse_tentatives = Math\.min\(MAX_TENTATIVES_ADRESSE, \(Number\(m\.adresse_tentatives\) \|\| 0\) \+ 1\);/);
});

test('le recontrôle des anciennes fiches n\'écrase jamais un champ déjà présent par un vide (origin/destination/vehicle/horaires)', () => {
  const start = source.indexOf('Recontrôle borné des anciennes fiches');
  const bloc = source.slice(start, start + 6500);
  // 19/12/2026 (drift constaté le 22/12/2026, Laurent) : la garde n'est plus « pas déjà présent » mais
  // « parseInfos a bien trouvé une ville » (infos.origin?.city) — toujours une fusion (patchBody.origin =
  // {...(m.origin||{}), ...infos.origin}), jamais un remplacement par du vide : seule change la condition qui
  // déclenche le rafraîchissement, pour permettre de corriger une adresse déjà présente mais incomplète.
  assert.match(bloc, /if \(infos\.origin_address && infos\.origin\?\.city\) \{ patchBody\.origin_address = infos\.origin_address; patchBody\.origin = \{ \.\.\.\(m\.origin \|\| \{\}\), \.\.\.infos\.origin \};/);
  assert.match(bloc, /if \(infos\.destination_address && infos\.destination\?\.city\) \{ patchBody\.destination_address = infos\.destination_address; patchBody\.destination = \{ \.\.\.\(m\.destination \|\| \{\}\), \.\.\.infos\.destination \};/);
  assert.match(bloc, /if \(infos\.vehicle && !vehiculeComplet\(m\.vehicle\)\) patchBody\.vehicle = infos\.vehicle;/);
  assert.match(bloc, /if \(horaires && !\(m\.horaires && typeof m\.horaires === 'object' && Object\.keys\(m\.horaires\)\.length\)\) patchBody\.horaires = horaires;/);
});

test('les horaires déjà connus de Supabase sont reportés d\'un tour à l\'autre comme le véhicule, tant que la fiche détail n\'est pas revisitée', () => {
  assert.match(source, /select=external_id,origin,destination,origin_address,destination_address,adresse_tentatives,vehicle,horaires/);
  assert.match(source, /if \(x\.horaires && typeof x\.horaires === 'object' && Object\.keys\(x\.horaires\)\.length && !\(m\.horaires && typeof m\.horaires === 'object' && Object\.keys\(m\.horaires\)\.length\)\) m\.horaires = x\.horaires;/);
});

test('l\'absence d\'horaires (mission sur un seul jour) ne déclenche pas de rattrapage supplémentaire : seuls adresse et véhicule restent les critères de aRelire', () => {
  assert.match(source, /aRelire = lignes\.filter\(\(x\) => \(!\(x\.origin && x\.origin\.street\) \|\| !\(x\.destination && x\.destination\.street\) \|\| !vehiculeComplet\(x\.vehicle\)\)\s*\);/);
});

test('la colonne horaires est envoyée à Supabase (sanitizer sync-core + COLUMNS) et survit à la construction de la ligne', () => {
  const CPSync = require(path.join(root, 'server/driiveme-sync-deploy/driiveme-vendor/sync-core.js'));
  assert.ok(CPSync.COLUMNS.includes('horaires'));
  const store = { cp70_missions_autres: { DriiveMe: { '123': {
    external_id: '123', from: 'Annecy', to: 'Ferney-Voltaire', from_department: '74', to_department: '01',
    dates: { pickup_start: '2026-12-08T08:30:00.000Z' }, last_seen_at: '2026-12-05T10:00:00.000Z',
    horaires: { depart: { jours: { lundi: ['09:00-12:00', '13:00-17:00'], samedi: null }, remise_24h: true }, arrivee: { jours: { lundi: ['08:00-18:30'] }, ouvert_feries: true } },
  } } }, cp72_acceptees: {}, cp50_hiflow_missions: {}, cp96_factures: {}, cp95_devis: {}, cp98_attente: {} };
  const rows = CPSync.buildRows(store, 'user-1', { plateformes: ['DriiveMe'] });
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].horaires, { depart: { jours: { lundi: ['09:00-12:00', '13:00-17:00'], samedi: null }, remise_24h: true }, arrivee: { jours: { lundi: ['08:00-18:30'] }, ouvert_feries: true } });
});

test('la colonne horaires reste absente (null) pour une mission qui n\'en a jamais eu (mission sur un seul jour)', () => {
  const CPSync = require(path.join(root, 'server/driiveme-sync-deploy/driiveme-vendor/sync-core.js'));
  const store = { cp70_missions_autres: { DriiveMe: { '456': {
    external_id: '456', from: 'Lyon', to: 'Grenoble', from_department: '69', to_department: '38',
    dates: { pickup_start: '2026-12-08T08:30:00.000Z' }, last_seen_at: '2026-12-05T10:00:00.000Z',
  } } }, cp72_acceptees: {}, cp50_hiflow_missions: {}, cp96_factures: {}, cp95_devis: {}, cp98_attente: {} };
  const rows = CPSync.buildRows(store, 'user-1', { plateformes: ['DriiveMe'] });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].horaires, null);
});

// 05/12/2026 (Laurent : « 1982 trajets disponibles sur DriiveMe mais 582/574 affichés sur Convoyage Ultra,
// toujours 574 même filtres retirés ») : diagnostic — 5023 missions DriiveMe « disponible » en base avaient une
// échéance (livraison, sinon prise en charge) déjà passée de plus de 24h, invisibles côté app.js
// (estSuiviDisponible) mais jamais purgées côté serveur car TOUS les filets existants (absentes, précise par
// zone, stagnantes) ne regardent que la fraîcheur de `last_seen_at`, jamais l'échéance propre de la mission —
// un `last_seen_at` redevenu récent sans revérification réelle (ex. une restauration manuelle en base) les
// rend invisibles à ces filets indéfiniment. Nouveau filet, indépendant de `last_seen_at` : purge directe via
// la fonction serveur cp_purger_missions_echeance_passee (migration 006_purge_echeance_passee.sql).
test('un filet de purge par échéance (indépendant de last_seen_at) appelle la fonction serveur cp_purger_missions_echeance_passee à chaque cycle', () => {
  assert.match(source, /async function purgerMissionsEcheancePassee\(url, key, userId, graceHeures\)/);
  assert.match(source, /\/rest\/v1\/rpc\/cp_purger_missions_echeance_passee/);
  assert.match(source, /const nbEcheance = await purgerMissionsEcheancePassee\(SUPABASE_URL, SERVICE_KEY, USER_ID, 24\);/);
});

test('un échec du filet par échéance est journalisé et bascule le statut en « partiel », sans faire planter le cycle', () => {
  assert.match(source, /detail = \[detail, 'purge par échéance échouée : ' \+ e\.message\]\.filter\(Boolean\)\.join\(' · '\);/);
});

test('la migration 006 définit cp_purger_missions_echeance_passee : purge uniquement les missions disponibles dont delivery_end/delivery_start/pickup_start est passé de plus de p_grace_heures', () => {
  const sql = fs.readFileSync(path.join(root, 'server/driiveme-sync-deploy/006_purge_echeance_passee.sql'), 'utf8');
  assert.match(sql, /create or replace function public\.cp_purger_missions_echeance_passee\(p_user_id uuid, p_platform text, p_grace_heures int default 24\)/);
  assert.match(sql, /coalesce\(delivery_end, delivery_start, pickup_start\) < now\(\) - make_interval\(hours => greatest\(p_grace_heures, 0\)\)/);
  assert.match(sql, /set status = 'plus_vue'/);
  assert.match(sql, /and status = 'disponible'/);
});
