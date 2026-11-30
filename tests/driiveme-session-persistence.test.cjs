'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'server/driiveme-sync-deploy/driiveme-sync.cjs'), 'utf8');
const migration = fs.readFileSync(path.join(root, 'server/driiveme-sync-deploy/002_sessions.sql'), 'utf8');

// 29/11/2026 : avant ce commit, runSync() se reconnectait depuis zéro (navigateur neuf + formulaire rempli)
// à CHAQUE appel Cloud Run (~toutes les 5 min, 24h/24 → jusqu'à ~280 connexions/jour sur le même compte).
// Ce rythme a fini par faire bloquer le compte par l'anti-robot de DriiveMe (Cloudflare, HTTP 429). Le
// correctif : garder les cookies de connexion (Playwright storageState) d'un appel à l'autre, et ne se
// reconnecter que quand cette session restaurée s'avère vraiment expirée.

test('runSync() tente de réutiliser une session stockée avant de se reconnecter', () => {
  assert.match(source, /const sessionStockee = await lireSession\(SUPABASE_URL, SERVICE_KEY, USER_ID\)/);
  // 30/11/2026 : le contexte prend en plus des options anti-détection (user-agent, langue, fuseau —
  // cf. driiveme-backoff-cloudflare.test.cjs), mais la règle reste la même : storageState réutilisé quand
  // une session est stockée, jamais de reconnexion systématique.
  assert.match(source, /context = sessionStockee\s*\n\s*\? await browser\.newContext\(\{ \.\.\.optsContexte, storageState: sessionStockee \}\)/);
  assert.match(source, /if \(!sessionStockee\) \{ await loginDriiveMe\(page, cred\.email, cred\.password\); reconnecteCeTour = true; \}/);
});

test('ne se reconnecte qu’une seule fois par appel (jamais une boucle de reconnexions)', () => {
  assert.match(source, /if \(resultat\.connexionPerdue && !reconnecteCeTour\) \{/);
  assert.match(source, /reconnecteCeTour = true;\s*\n\s*resultat = await traiterLot\(page, aLire, villeCache\);/);
  // Pas de 3e tentative : après le bloc de reconnexion, le code continue directement vers l'écriture du résultat,
  // il ne boucle jamais indéfiniment sur traiterLot.
  const occurrences = [...source.matchAll(/await traiterLot\(page, aLire, villeCache\)/g)];
  assert.equal(occurrences.length, 2, 'traiterLot ne doit être appelé qu’au plus deux fois : premier essai + un seul réessai après reconnexion');
});

test('sauvegarde la session (cookies) à jour après chaque appel, succès ou échec', () => {
  assert.match(source, /if \(context\) await context\.storageState\(\)\.then\(\(state\) => ecrireSession\(SUPABASE_URL, SERVICE_KEY, USER_ID, state\)\)/);
  // La sauvegarde est dans le `finally`, donc elle s'exécute même si le `try` a levé une exception.
  const financement = source.slice(source.indexOf('} finally {', source.indexOf('async function runSync')), source.indexOf('await browser.close();'));
  assert.match(financement, /ecrireSession/);
});

test('lireSession/ecrireSession ciblent bien la table plateforme_sessions pour cet utilisateur et cette plateforme', () => {
  assert.match(source, /plateforme_sessions\?user_id=eq\.\$\{userId\}&platform=eq\.\$\{PLATFORM\}&select=state/);
  assert.match(source, /supabaseUpsert\(url, key, 'plateforme_sessions', \[\{ user_id: userId, platform: PLATFORM, state, updated_at: new Date\(\)\.toISOString\(\) \}\], 'user_id,platform'\)/);
});

test('migration plateforme_sessions : réservée au service_role, isolée par utilisateur, cookies en jsonb', () => {
  assert.match(migration, /primary key \(user_id, platform\)/i);
  assert.match(migration, /state jsonb not null/i);
  assert.match(migration, /enable row level security/i);
  assert.match(migration, /revoke all on public\.plateforme_sessions from anon, authenticated/i);
  assert.match(migration, /grant all on public\.plateforme_sessions to service_role/i);
});
