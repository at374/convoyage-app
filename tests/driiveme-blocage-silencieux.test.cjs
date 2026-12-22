'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'server/driiveme-sync-deploy/driiveme-sync.cjs'), 'utf8');

// 30/11/2026 (Laurent : « ça donne quoi driveme il faut trouver comment relire les missions
// impérativement ») : constaté en base — le robot se terminait en ok=true, « 0 missions, lot X/202 » à
// chaque appel depuis la veille (29/11 ~07h13) sans jamais déclencher la détection Cloudflare 401/403/429
// existante (traiterLot ne lève une erreur « bloque »/« connexion » que sur un code HTTP explicite). DriiveMe
// peut répondre 200 avec une page qui ressemble à une liste vide normale (aucune carte « block-trajet »),
// sans jamais renvoyer de code d'erreur : un blocage SILENCIEUX. Un département isolé à 0 mission est
// normal ; un tour entier qui n'en voit STRICTEMENT AUCUNE sur un nombre significatif de lectures ne peut
// pas être un hasard (environ 270 missions vues en une seule journée en temps normal, le 28/11).

test('un tour avec 0 mission sur un nombre significatif de lectures est traité comme un blocage silencieux', () => {
  assert.match(source, /const SEUIL_PASSES_SILENCE = 30;/);
  assert.match(source, /let blocageSilencieux = false;/);
  assert.match(source, /if \(!connexion && !cloudflareBloque\) \{/);
  assert.match(source, /const passesTraiteesCycle = curseurSuivant > 0 \? curseurSuivant : passes\.length;/);
  assert.match(source, /if \(passesTraiteesCycle >= SEUIL_PASSES_SILENCE\) \{/);
  assert.match(source, /const debutFenetreSante = new Date\(Date\.now\(\) - 12 \* 3600000\)\.toISOString\(\);/);
  assert.match(source, /const vuesCycle = await compterMissionsVuesDepuis\(SUPABASE_URL, SERVICE_KEY, USER_ID, debutFenetreSante\)\.catch\(\(\) => null\);/);
  assert.match(source, /if \(vuesCycle === 0\) \{/);
});

test('la détection de blocage silencieux ne compte que les missions vues dans la fenêtre récente de santé (12h), pas tout le vieux cycle', () => {
  assert.match(source, /async function compterMissionsVuesDepuis\(url, key, userId, depuisIso\) \{/);
  assert.match(source, /last_seen_at: 'gte\.' \+ depuisIso/);
  assert.match(source, /debutFenetreSante = new Date\(Date\.now\(\) - 12 \* 3600000\)/);
});

// 30/11/2026 (suite, constaté en production) : la première version utilisait `Prefer: count=exact` +
// `Range: '0-0'`, mais PostgREST répond 416 (plage non satisfaisable) quand le total est justement 0 — le cas
// qu'on cherche à détecter — et `!r.ok` renvoyait alors `null` en silence au lieu de `0`, donc la détection ne
// se déclenchait JAMAIS tant qu'il n'y avait réellement aucune mission (lot 80/202, 0 mission, mais
// echecs_consecutifs resté à 0). On ne doit plus jamais redemander une Range explicite ici.
test('compterMissionsVuesDepuis ne demande pas de plage explicite (évite le 416 PostgREST quand le total est 0, précisément le cas à détecter)', () => {
  assert.doesNotMatch(source, /Range: '0-0'/);
  assert.doesNotMatch(source, /Prefer: 'count=exact'/);
  assert.match(source, /const rows = await r\.json\(\)\.catch\(\(\) => null\);/);
  assert.match(source, /return Array\.isArray\(rows\) \? rows\.length : null;/);
});

test('un blocage silencieux interdit la purge des missions existantes (cycleFailed forcé à true)', () => {
  // La détection doit avoir lieu AVANT le bloc de purge (qui teste `!cycleFailed`), pour couvrir aussi le
  // cas rare où curseurSuivant revient à 0 dans le même appel qui détecte le blocage.
  const idxDetection = source.indexOf('let blocageSilencieux = false;');
  // 04/12/2026 : marquerMissionsAbsentes n'est plus appelée (cf. tests/driiveme-rotation-purge.test.cjs), mais
  // le bloc qui teste `curseurSuivant === 0` reste présent pour le suivi de cycle (ecrireCycle) — la détection
  // du blocage doit toujours le précéder.
  const idxPurge = source.indexOf("if (curseurSuivant === 0 && !connexion)");
  assert.ok(idxDetection > 0 && idxPurge > idxDetection, 'la détection du blocage silencieux doit précéder le bloc de fin de cycle');
  assert.match(source, /blocageSilencieux = true;[\s\S]*?cycleFailed = true;/);
});

test('un blocage silencieux efface la session stockée pour forcer une reconnexion neuve', () => {
  assert.match(source, /async function supprimerSession\(url, key, userId\) \{/);
  assert.match(source, /method: 'DELETE'/);
  assert.match(source, /await supprimerSession\(SUPABASE_URL, SERVICE_KEY, USER_ID\)/);
});

test('un blocage silencieux déclenche la même pause progressive qu’un blocage Cloudflare explicite, avec un message distinct', () => {
  assert.match(source, /if \(cloudflareBloque \|\| blocageSilencieux\) \{/);
  assert.match(source, /messageFinal = cloudflareBloque[\s\S]*?\? `DriiveMe refuse les lectures/);
  assert.match(source, /: `DriiveMe répond mais 0 mission sur tout le tour en cours \(blocage silencieux probable\)/);
});

test('un blocage silencieux (comme un blocage Cloudflare) enregistre ok=false dans sources_etat', () => {
  // 22/12/2026 : `ok` tolère désormais une couverture non confirmée quand ce n'est pas une vraie panne (cf.
  // seulementCouvertureNonConfirmee), mais cloudflareBloque/blocageSilencieux restent des blocages absolus.
  assert.match(source, /const ok = !cloudflareBloque && !blocageSilencieux &&/);
  assert.match(source, /\(statut === 'ok' && depsOk === aLire\.length\) \|\| \(statut === 'partiel' && seulementCouvertureNonConfirmee\)/);
});


test('la purge de 12h est suspendue si la lecture DriiveMe est silencieusement bloquée ou non fiable', () => {
  const idx = source.indexOf('if (blocageSilencieux || cloudflareBloque || connexion)');
  const idxPurge = source.indexOf('marquerMissionsStagnantes(SUPABASE_URL, SERVICE_KEY, USER_ID, 12)');
  assert.ok(idx > 0 && idxPurge > idx, 'la purge doit être protégée par la garde anti-blocage');
  const guard = source.slice(idx, idxPurge);
  assert.match(guard, /blocageSilencieux \|\| cloudflareBloque \|\| connexion/);
});
