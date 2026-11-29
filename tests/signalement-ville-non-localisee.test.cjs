const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs');
// 29/11/2026 (Laurent : « c'est pas au convoyeur de le signaler ») : quand ni le géocodage précis ni le
// géocodage "ville seule" n'aboutissent pour une commune de mission, l'app le signale elle-même côté serveur
// (table villes_non_localisees / RPC signaler_ville_non_localisee), sans jamais demander au convoyeur de le faire.
const app=fs.readFileSync(require.resolve('../app.js'),'utf8');
const api=fs.readFileSync(require.resolve('../api.js'),'utf8');

test('api.js expose signalerVilleNonLocalisee (RPC, best-effort, jamais bloquant)', () => {
  assert.match(api, /signalerVilleNonLocalisee\(ville, departement\)/);
  assert.match(api, /rpc\/signaler_ville_non_localisee/);
  assert.match(api, /\.catch\(\(\) => \{\}\)/);
});

test('pointsMission signale une commune non géocodable (réponse du service, mais aucune trouvée), une seule fois par session', () => {
  assert.match(app, /villesDejaSignalees/);
  assert.match(app, /else if \(rv && api\?\.connecte && !villesDejaSignalees\.has\(cleV\)\) \{ villesDejaSignalees\.add\(cleV\); api\.signalerVilleNonLocalisee\(nomVille, dep\); \}/);
  // une panne réseau (catch) ne doit jamais être confondue avec une "ville introuvable" signalée au serveur
  const bloc = app.slice(app.indexOf('async function pointsMission'), app.indexOf('async function pointsMission') + 2200);
  const idxCatch = bloc.lastIndexOf('} catch (_)');
  assert.ok(idxCatch > bloc.indexOf('signalerVilleNonLocalisee'), 'le signalement doit être avant le catch, jamais dedans');
});
