'use strict';
// Diagnostic d'un péage « inconnu » : refait le calcul de l'application entre deux centres de communes (données
// publiques seulement) et imprime les réponses des services de tracé, compressées, pour les rejouer en test.
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
const { chromium } = require('playwright');
const RACINE = path.resolve(__dirname, '..', '..'), SITE = 'https://at374.github.io/convoyage-app/';
const TYPES = { '.js': 'text/javascript', '.html': 'text/html', '.json': 'application/json', '.css': 'text/css' };
const point = s => { const [lat, lng] = String(s).split(',').map(Number); if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new Error('point illisible'); return { lat, lng }; };
(async () => {
  const o = point(process.env.DE), d = point(process.env.VERS);
  const b = await chromium.launch(), c = await b.newContext({ serviceWorkers: 'block', timezoneId: 'Europe/Paris', locale: 'fr-FR' });
  await c.route(SITE + '**', async route => {
    const f = path.join(RACINE, decodeURIComponent(new URL(route.request().url()).pathname).replace(/^\/convoyage-app\//, '') || 'index.html');
    if (!f.startsWith(RACINE + path.sep) || /[\\/](server|supabase|tests|\.git|\.github)[\\/]/.test(f)) return route.fulfill({ status: 404, body: '' });
    try { return await route.fulfill({ status: 200, contentType: TYPES[path.extname(f)] || 'application/octet-stream', body: await fs.promises.readFile(f) }); }
    catch (_) { return route.fulfill({ status: 404, body: '' }); }
  });
  const reponses = [];
  c.on('response', async x => { const u = x.url(); if (/valhalla|router\.project-osrm|routing\.openstreetmap/.test(u)) reponses.push({ u, corps: x.request().postData(), etat: x.status(), r: await x.text().catch(() => '') }); });
  const p = await c.newPage();
  await p.goto(SITE, { waitUntil: 'load', timeout: 90000 });
  await p.waitForFunction(() => window.CPRoutesMission && window.CPRoutes, null, { timeout: 60000 });
  const res = await p.evaluate(async ([o, d]) => {
    const r = await window.CPRoutes.estimate({ origin: o, destination: d, mode: 'voiture' });
    const m = await window.CPRoutesMission(o, d, null, 1);
    return { km: r.distanceKm, peage: r.toll, source: r.source, mission: m };
  }, [o, d]);
  console.log('RESULTAT', JSON.stringify(res));
  await new Promise(s => setTimeout(s, 3000));
  console.log('TRACES', zlib.gzipSync(JSON.stringify(reponses)).toString('base64'));
  await b.close();
})().catch(e => { console.error('Échec :', String(e.message).split('\n')[0]); process.exit(1); });
