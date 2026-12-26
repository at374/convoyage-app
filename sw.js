// Convoyage Ultra — service worker de l'application : met en cache l'interface (ouverture hors ligne).
// Les données des missions ne passent jamais par ce cache (elles sont gardées par l'application).
const CACHE = 'cp-app-position-20261226-v598';
// 23/12/2026 (Laurent : « tu te moques de moi. Aucun trajet avant 09h00 Sallanches » après un push déjà
// effectué) : le commit qui corrige transport-mission-hub.js (partage du calcul de bus local de
// substitution entre trains candidats) ne touchait PAS CACHE ni le suffixe « ?v=... » de
// transport-mission-hub.js ci-dessous — le service worker continuait donc à servir l'ancienne version mise
// en cache, malgré le fichier déjà à jour sur GitHub Pages. Toute correction de transport-mission-hub.js (ou
// de tout autre fichier listé ci-dessous) doit changer À LA FOIS CACHE (pour forcer la réinstallation
// complète) ET le suffixe « ?v=... » de ce fichier précis dans FICHIERS (et dans index.html, cf. la balise
// <script> correspondante) — sans quoi la correction reste invisible pour quiconque a déjà ouvert l'app.
// 22/12/2026 (Laurent : « certaines villes françaises et étrangères sont toujours à vérifier » — ex.
// Seynod/Annecy) : les 3 fichiers data/communes-*.json et adresses-communes-homonymes.json n'avaient aucun
// suffixe « ?v=... », contrairement à tous les autres fichiers ci-dessous — la règle de cache générique plus
// bas sert alors le cache AVANT le réseau pour ces URL, donc un téléphone qui les a déjà en cache ne revoit
// jamais une correction de ces données (nouvelle fusion de commune, nouvelle ville frontalière, etc.) tant
// qu'un AUTRE changement de code ne force pas la réinstallation complète du service worker. Ces suffixes
// doivent être mis à jour (comme les autres) à chaque régénération réelle du fichier correspondant.
const FICHIERS = ['messagerie.js?v=messagerie-20261129', './', 'index.html', 'account-storage.js', 'style.css?v=heures-transport-20261226', 'plaque-w.js?v=driiveme-plaque-w-20261205', 'mission-availability.js?v=horaires-jours-mission-20261209', 'app.js?v=sans-cloud-run-20261226', 'sncf-api.js?v=temps-reel-sncf-20261226', 'transports-serveur.js?v=enregistres-20261226', 'sncf-fallback.js?v=sncf-changements-20261226', 'api.js?v=transports-serveur-20261226', 'calc.js', 'edition.js', 'geo.js?v=villes-postal-20261225', 'data/communes-france.json?v=communes-20261222', 'data/adresses-communes-homonymes.json?v=communes-20261222', 'data/communes-aliases.json?v=communes-20261222', 'horaires-etablissements.js?v=20261202a', 'retours.js?v=feries-20261226', 'agenda.js', 'planning.js?v=solde-positif-20261226', 'filtres.js?v=deliverycar-complet-20261126', 'facturation.js?v=controle-seuil-hiflow-20261213', 'etat.js?v=account-20261125', 'config.js', 'plateformes.js?v=account-20261125', 'routes-pricing.js?v=sans-cloud-run-20261226', 'sanef-gps-protection.js', 'sibra-feed.js?v=325-json-timeout', 'sibra-planner.js', 'transport-blablacar-realtime.js?v=bus-relay-20261031', 'regional-routing.js?v=terminus-bus-20261125', 'swiss-transport-api.js?v=hub-20261113', 'transport-gtfs-worker-client.js', 'transport-gtfs-agenda.js?v=hub-20261120a', 'transport-walking.js?v=tolerancemarche20m-20261223', 'transport-gtfs-worker.js', 'transport-hub-local-worker.js?v=moteur-20261226', 'transport-gtfs-fares.js', 'transport-gtfs-time.js', 'transport-gtfs-federation.js?v=savoie-relais-20261213', 'transport-gtfs-loader.js', 'transport-gtfs-flex-courses.js?v=zones-20261213', 'transport-gtfs-index.js?v=rt-direction-20261213', 'transport-catalogue.js?v=horaire-suisse-2027-20261225', 'transport-fares.js?v=fares-leg-labels-20261102', 'transport-sibra-pass.js?v=sibra-pass-y51-20261031', 'transport-y51-fares.js?v=y51-fares-20261120', 'transport-ranking.js?v=ranking-marge-mission-20261128', 'transport-adapters.js?v=adapters-20261030', 'routes-ui.js?v=conso-master-20261226', 'admin.js?v=apk-download-20261208', 'manifest.webmanifest', 'icones/icone-192.png', 'icones/icone-512.png', 'icones/icone-masquable-512.png', 'transport-fare-grids.js?v=tarif2026-20261225', 'transport-ojp.js?v=ojp-20261115a', 'transport-otp-adapter.js?v=otp-gtfsid-horaires-20261123a', 'transport-otp-client.js?v=otp-fenetre-20261225', 'data/proximiti-460-461-official.js?v=20261214', 'transport-mission-hub.js?v=position-20261226', 'transport-moteur.js?v=moteur-20261226', 'transport-coverage.js?v=verif-nationale-20261224b', 'transport-national-gtfs-journeys.js?v=low-memory-20261204'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FICHIERS.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== CACHE && x.startsWith('cp-app-')).map(x => caches.delete(x)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // serveur de données : jamais mis en cache ici
  // Explicit SIBRA refresh must never silently fall back to an older
  // cached timetable: return a network error when offline.
  if (u.pathname.includes('/data/sibra/sibra-') && u.pathname.endsWith('.json') &&
      u.searchParams.has('refresh')) {
    e.respondWith(fetch(e.request, { cache: 'no-store' }));
    return;
  }
  // 14/12/2026 (Laurent : gels de plusieurs dizaines de secondes à l'ouverture — jusqu'à 35 s mesurés
  // en direct sur un onglet tout neuf, SANS aucune interaction) : ce gestionnaire forçait jusqu'ici un
  // re-téléchargement réseau COMPLET (cache:'no-cache') de CHAQUE fichier de l'appli à CHAQUE
  // chargement — y compris ceux déjà précachés juste au-dessus par 'install', ignorés en pure perte.
  // Sur la connexion de Laurent (0,06 à 1,7 Ko/s déjà documentée), retélécharger la soixantaine de
  // fichiers (JS + data/communes-france.json à ~1,5 Mo) à chaque ouverture suffit largement à expliquer
  // des gels de dizaines de secondes. Ces fichiers portent un nom versionné (« ?v=... ») qui change dès
  // que leur contenu change : une URL donnée a donc TOUJOURS exactement le même contenu, et peut être
  // servie instantanément depuis le cache déjà rempli par 'install', sans attendre le réseau — avec une
  // revalidation en arrière-plan pour rester à jour. Seuls index.html / « ./ » (sans version dans
  // l'URL, c'est leur contenu qui annonce une nouvelle version disponible) restent réseau-d'abord.
  if (e.request.mode === 'navigate' || u.pathname === '/' || u.pathname.endsWith('/index.html') || u.pathname.endsWith('index.html')) {
    e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { if (r.ok && r.type !== 'opaque') { const copie = r.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copie)).catch(() => {})); } return r; }).catch(() => caches.match(e.request).then(r => r || caches.match('index.html'))));
    return;
  }
  // 20/12/2026 (Laurent : « Index SNCF invalide » sur une recherche du lendemain, alors que le fichier
  // data/sncf/sncf-2026-12-21.json sur le dépôt est parfaitement valide et déjà cohérent avec
  // data/sncf/manifest.json) : data/sncf/manifest.json n'a PAS de suffixe « ?v=... » dans son URL — contrairement
  // aux fichiers de FICHIERS ci-dessus — car son contenu (sourceSha256, correspondance jour→fichier) change à
  // chaque régénération des données SNCF SANS que son URL change, exactement comme index.html. sncf-fallback.js
  // demande déjà cache:'no-cache' pour ce fichier précisément pour ne jamais lire une version périmée — mais la
  // branche générique ci-dessous servait jusqu'ici le cache AVANT le réseau pour toute URL, ignorant cette
  // intention : un manifest mis en cache juste avant une régénération des données pouvait rester servi tel quel
  // (revalidation seulement en arrière-plan, utile seulement à l'ouverture suivante), pointant vers un sha256
  // qui ne correspond plus au contenu courant du fichier du jour → rejeté par validateDay() côté app. On
  // respecte ici le mode cache:'no-cache'/'no-store' explicitement demandé par l'appelant : réseau d'abord,
  // cache uniquement en dernier recours hors-ligne — comme pour index.html ci-dessus.
  if (e.request.cache === 'no-store' || e.request.cache === 'no-cache') {
    e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { if (r.ok && r.type !== 'opaque') { const copie = r.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copie)).catch(() => {})); } return r; }).catch(() => caches.match(e.request).then(r => r || Response.error())));
    return;
  }
  e.respondWith(caches.match(e.request).then(cache => {
    const reseau = fetch(e.request, { cache: 'no-cache' }).then(r => { if (r.ok && r.type !== 'opaque') { const copie = r.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copie)).catch(() => {})); } return r; }).catch(() => cache || Response.error());
    return cache || reseau;
  }));
});
// V77 : notification reçue alors que l'application est fermée (message chiffré, déchiffré par le téléphone).
// V160 : son des notifications réglable (préférence écrite par la page dans le cache cp-prefs).
function lirePrefs() { return caches.open('cp-prefs').then(c => c.match(new URL('prefs-notif', self.registration.scope).href)).then(r => r ? r.json() : {}).catch(() => ({})); }
self.addEventListener('push', e => {
  e.waitUntil(lirePrefs().then(pr => {
    if (!pr.on) return;
    return self.registration.showNotification('Convoyage Ultra', {
      silent: pr.son === false, body: 'Ouvre Convoyage Ultra pour consulter tes alertes.',
      tag: 'cp', icon: 'icones/icone-192.png', data: { url: './index.html#alertes' }
    });
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close(); const dn = e.notification.data || {};
  const url = new URL(dn.url || './index.html#alertes', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(l => { const c = l.find(x => x.url.startsWith(self.registration.scope)); if (c) { c.navigate(url).catch(() => {}); return c.focus(); } return self.clients.openWindow(url); }));
});


