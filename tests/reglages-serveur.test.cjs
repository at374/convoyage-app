'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const bloc = src.slice(src.indexOf('  const CLES_REGLAGES = '), src.indexOf("\n  window.CP_BUS_ACTIF = lireLocal('cp_bus_actif', false) === true;"));

function monter(local = {}) {
  const envois = [], lireLocal = (k, d) => k in local ? local[k] : d, ecrireLocal = (k, v) => { local[k] = v; };
  const api = { connecte: true, enregistrerReglages: async v => { envois.push(v); } };
  const sync = new Function('lireLocal', 'ecrireLocal', 'api', 'window', bloc + '\nreturn synchroniserReglages;')(lireLocal, ecrireLocal, api, {});
  return { local, envois, sync };
}

test('premier démarrage : les réglages initiaux sont gardés et envoyés au serveur', async () => {
  const m = monter(); m.sync(null); await new Promise(r => setImmediate(r));
  assert.equal(m.local.cp_marche_max_km, 3.5);
  assert.equal(m.local.cp_trot_max_km, 10);
  assert.equal(m.envois[0].reglages_appareil.cp_trot_max_km, 10);
});

test('les réglages du serveur remplacent ceux de l’appareil', () => {
  const m = monter({ cp_marche_max_km: 2 }); m.sync({ reglages_appareil: { cp_marche_max_km: 4 } });
  assert.equal(m.local.cp_marche_max_km, 4);
});

test('une modification restée non envoyée n’est pas écrasée', async () => {
  const m = monter({ cp_marche_max_km: 2, cp_reglages_a_envoyer: true }); m.sync({ reglages_appareil: { cp_marche_max_km: 4 } }); await new Promise(r => setImmediate(r));
  assert.equal(m.local.cp_marche_max_km, 2);
  assert.equal(m.envois[0].reglages_appareil.cp_marche_max_km, 2);
});

test('appareil neuf : les valeurs écrites avant la lecture du serveur ne l’écrasent pas', () => {
  assert.match(bloc, /reglagesLus \|\| lireLocal\('cp_reglages_lus', false\) === true\) ecrireLocal\('cp_reglages_a_envoyer', true\)/);
});

test('les filtres reçus du serveur sont signalés pour être appliqués à l’écran', () => {
  const m = monter();
  assert.equal(m.sync({ reglages_appareil: { cp_preferences: { zones: [{ nom: 'Annecy' }] } } }), true);
  assert.match(src, /if \(synchroniserReglages\(reglagesServeur\)\) \{\s*Object\.assign\(etat, lireLocal\('cp_preferences', \{\}\)\)/);
  assert.match(src, /function syncFiltresAlertes\(\) \{\s*if \(!api \|\| !reglagesLus\) return;/);
});
