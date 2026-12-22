'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'server/driiveme-sync-deploy/driiveme-sync.cjs'), 'utf8');
const migration = fs.readFileSync(path.join(root, 'server/driiveme-sync-deploy/003_backoff.sql'), 'utf8');

// 29/11/2026 : un blocage Cloudflare (HTTP 429/403) était jusqu'ici simplement journalisé puis le lot
// abandonné — mais Cloud Scheduler rappelait quand même ~5 min plus tard, sans laisser le temps au blocage
// de se lever. On calcule maintenant une pause qui s'allonge à chaque échec consécutif, et on saute l'appel
// entier (aucune requête vers driiveme.com) tant qu'elle n'est pas écoulée.

test('calculerPauseMin() s’allonge à chaque échec consécutif, plafonnée à PAUSE_MAX_MIN', () => {
  // Extrait la vraie fonction du fichier source (plutôt que la réimplémenter) et la relance avec Math.random
  // figé à 0 et à 0.999 pour borner l'aléatoire (±20 %) de chaque côté, sans toucher au reste du module
  // (qui ouvre un serveur HTTP et importe playwright au chargement — inadapté à un simple test unitaire).
  const constantes = source.match(/const PAUSE_BASE_MIN = \d+, PAUSE_FACTEUR = \d+, PAUSE_MAX_MIN = \d+;/);
  const corps = source.match(/function calculerPauseMin\(echecsConsecutifs\) \{[\s\S]*?\n\}/);
  assert.ok(constantes && corps, 'calculerPauseMin ou ses constantes introuvables');
  const calculerPauseMin = new Function('Math', `'use strict'; ${constantes[0]} ${corps[0]} return calculerPauseMin;`)(Math);

  const sansAlea = (echecs, rnd) => { const vrai = Math.random; Math.random = () => rnd; try { return calculerPauseMin(echecs); } finally { Math.random = vrai; } };
  // rnd=0.5 → facteur 0.8+0.5*0.4=1.0 : valeur de base exacte.
  assert.equal(sansAlea(1, 0.5), 20);
  assert.equal(sansAlea(2, 0.5), 40);
  assert.equal(sansAlea(3, 0.5), 80);
  assert.equal(sansAlea(4, 0.5), 160);
  assert.equal(sansAlea(5, 0.5), 180, 'doit être plafonnée à 180 min, pas continuer à doubler (320)');
  assert.equal(sansAlea(10, 0.5), 180);
});

test('runSync() saute l’appel entier (sans RPC identifiants, sans navigateur) si une pause est encore en cours', () => {
  assert.match(source, /const etatPrecedent = await lireEtat\(SUPABASE_URL, SERVICE_KEY, USER_ID\)/);
  assert.match(source, /Date\.parse\(etatPrecedent\.prochain_essai\) > Date\.now\(\)/);
  assert.match(source, /return \{ statut: 'en_pause', prochain_essai: etatPrecedent\.prochain_essai \};/);
  // La vérification de pause doit précéder l'appel RPC qui lit les identifiants (et donc toute tentative
  // de connexion) : sinon on continuerait à solliciter DriiveMe pendant la pause.
  const idxPause = source.indexOf('const etatPrecedent = await lireEtat');
  const idxRpc = source.indexOf("lire_identifiant_plateforme");
  assert.ok(idxPause > 0 && idxRpc > idxPause, 'la vérification de pause doit précéder la lecture des identifiants');
});

test('un blocage Cloudflare incrémente echecs_consecutifs et fixe prochain_essai ; un appel sans blocage les remet à zéro', () => {
  assert.match(source, /cloudflareBloque = resultat\.cloudflareBloque/);
  // 30/11/2026 : la même pause progressive couvre aussi le blocage silencieux (cf.
  // tests/driiveme-blocage-silencieux.test.cjs) — le test ne porte ici que sur le cas Cloudflare explicite.
  assert.match(source, /if \(cloudflareBloque \|\| blocageSilencieux\) \{/);
  assert.match(source, /echecsConsecutifs = echecsPrecedents \+ 1;/);
  assert.match(source, /prochainEssai = new Date\(Date\.now\(\) \+ pauseMin \* 60000\)\.toISOString\(\);/);
  // Hors blocage, echecsConsecutifs et prochainEssai restent à leur valeur initiale (0 / null) : remise à zéro.
  assert.match(source, /let echecsConsecutifs = 0, prochainEssai = null/);
  assert.match(source, /echecs_consecutifs: echecsConsecutifs, prochain_essai: prochainEssai/);
});

test('ne compte que les échecs VRAIMENT consécutifs : repart de zéro si le dernier état n’était pas déjà bloqué', () => {
  assert.match(source, /etatPrecedent && etatPrecedent\.ok === false && Number\.isFinite\(etatPrecedent\.echecs_consecutifs\)/);
});

// 30/11/2026 (Laurent : « ca aurait deja du se debloquer tu dois trouver ») : bug réel découvert — `ok`
// était calculé comme `statut !== 'erreur'`, mais un blocage Cloudflare met toujours `statut` à 'partiel'
// (jamais 'erreur', cf. traiterLot), donc `ok` valait `true` MÊME pendant un blocage. Le test ci-dessus
// (« ne compte que les échecs VRAIMENT consécutifs ») ne pouvait pas détecter ça : il vérifie seulement que
// la condition `etatPrecedent.ok === false` existe, pas que `ok` est correctement écrit à `false` quand un
// blocage vient d'avoir lieu. Résultat réel observé en base : la pause restait bloquée à 20 min (« échec
// n°1 ») en boucle pendant plus de 24h au lieu de s'allonger (20 → 40 → 80 → 160), et le robot retentait
// trop souvent pour laisser le blocage Cloudflare se lever.
test('un blocage Cloudflare enregistre ok=false (sinon le prochain appel ne verra jamais le blocage précédent et la pause ne s’allongera jamais)', () => {
  // 30/11/2026 : `ok` reflète aussi le blocage silencieux (même raisonnement, cf.
  // tests/driiveme-blocage-silencieux.test.cjs).
  // 22/12/2026 : `ok` tolère désormais une couverture non confirmée quand ce n'est pas une vraie panne (cf.
  // seulementCouvertureNonConfirmee, tests/driiveme-rotation-purge.test.cjs), mais cloudflareBloque et
  // blocageSilencieux restent, comme avant, des blocages absolus qui empêchent toujours ok=true.
  assert.match(source, /const ok = !cloudflareBloque && !blocageSilencieux &&/);
  assert.match(source, /ok,\s*message: messageFinal/, 'le corps envoyé à sources_etat doit utiliser cette variable ok, pas un calcul inline équivalent à statut !== \'erreur\' seul');
});

test('migration 003_backoff : ajoute juste le compteur, sans toucher au reste de la table partagée sources_etat', () => {
  assert.match(migration, /alter table public\.sources_etat add column if not exists echecs_consecutifs integer not null default 0;/);
});
