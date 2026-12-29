const test = require('node:test'), assert = require('node:assert');
const Sync = require('../transports-serveur.js');
function appareil(serveur, uid = 'a') {
  const local = {}, stock = {};
  const api = { session: { user_id: uid },
    async transportsListe() { return Object.entries(serveur[uid] ||= {}).map(([cle, v]) => ({ cle, updated_at: new Date(v.maj).toISOString() })); },
    async transportDonnees(cle) { return serveur[uid][cle]?.donnees ?? null; },
    async enregistrerTransport(cle, donnees, maj) { if (api.panne) throw new Error('réseau'); (serveur[uid] ||= {})[cle] = { donnees: JSON.parse(JSON.stringify(donnees)), maj }; },
    async effacerTransport(cle) { delete serveur[uid][cle]; } };
  const sync = Sync.creer({ api, lire: (k, d) => stock[k] ?? d, ecrire: (k, v) => { stock[k] = v; }, lireLocales: () => ({ ...local }),
    appliquer: (k, d) => { if (d == null) delete local[k]; else local[k] = d; }, attendre: 0 });
  const chercher = async (k, d) => { local[k] = d; sync.noter(k, d); await new Promise(r => setTimeout(r, 5)); };
  return { api, sync, local, chercher };
}
test('une recherche faite sur le site se retrouve dans l’application, pour le même convoyeur seulement', async () => {
  const serveur = {}, web = appareil(serveur), apk = appareil(serveur), autre = appareil(serveur, 'b');
  await web.chercher('vue:m1', { n: 1 });
  await apk.sync.synchroniser(); await autre.sync.synchroniser();
  assert.deepStrictEqual(apk.local, { 'vue:m1': { n: 1 } });
  assert.deepStrictEqual(autre.local, {});
});
test('les recherches déjà présentes sur l’appareil sont envoyées, un envoi raté repart ensuite', async () => {
  const serveur = {}, web = appareil(serveur);
  web.local['vue:ancienne'] = { n: 0 };
  web.api.panne = true; await web.chercher('multi:x', { n: 2 }); await web.sync.synchroniser();
  assert.deepStrictEqual(serveur.a, {});
  web.api.panne = false; await web.sync.synchroniser();
  assert.deepStrictEqual(Object.keys(serveur.a).sort(), ['multi:x', 'vue:ancienne']);
});
test('un effacement sur un appareil est repris par l’autre', async () => {
  const serveur = {}, web = appareil(serveur), apk = appareil(serveur);
  await web.chercher('plan:m1', '2026-12-28');
  await apk.sync.synchroniser();
  delete web.local['plan:m1']; web.sync.noter('plan:m1', null); await new Promise(r => setTimeout(r, 5));
  await apk.sync.synchroniser();
  assert.deepStrictEqual(serveur.a, {}); assert.deepStrictEqual(apk.local, {});
});

test('faute de place, rien n’est retéléchargé à chaque retour ; la recherche est reprise à l’ouverture', async () => {
  const serveur = { a: { 'vue:vieille': { donnees: { n: 1 }, maj: Date.now() - 2000 }, 'vue:recente': { donnees: { n: 2 }, maj: Date.now() - 1000 } } };
  const local = {}, stock = {}; let lectures = 0;
  const api = { session: { user_id: 'a' },
    async transportsListe() { return Object.entries(serveur.a).map(([cle, v]) => ({ cle, updated_at: new Date(v.maj).toISOString() })).sort((x, y) => y.updated_at.localeCompare(x.updated_at)); },
    async transportDonnees(cle) { lectures++; return serveur.a[cle].donnees; } };
  // L'appareil n'a de place que pour une recherche.
  const sync = Sync.creer({ api, lire: (k, d) => stock[k] ?? d, ecrire: (k, v) => { stock[k] = v; }, lireLocales: () => ({ ...local }),
    appliquer: (k, d) => { for (const x of Object.keys(local)) delete local[x]; if (d != null) local[k] = d; } });
  await sync.synchroniser();
  assert.deepStrictEqual(Object.keys(local), ['vue:recente']);
  await sync.synchroniser(); await sync.synchroniser();
  assert.equal(lectures, 2);
  assert.equal(await sync.recuperer('vue:vieille'), true);
  assert.deepStrictEqual(local, { 'vue:vieille': { n: 1 } });
  assert.equal(await sync.recuperer('vue:vieille'), false);
});
