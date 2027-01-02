// Convoyage Ultra — application téléphone (Android, iPhone, ordinateur). Lecture seule des missions
// synchronisées par l'extension ; aucune action n'est faite sur les plateformes.
(() => {
  'use strict';
  const dureeHM = min => { min = Math.round(min); return min >= 60 ? Math.floor(min / 60) + ' h ' + String(min % 60).padStart(2, '0') + ' min' : min + ' min'; };
  const regionalFetch = (...args) => window.fetch(...args);
  const transportFeedSizes = new Map();
  // Charger les tailles une fois, en parallèle du démarrage de l’application.
  regionalFetch('data/gtfs/manifest.json')
    .then(response => response.ok ? response.json() : null)
    .then(manifest => {
      for (const feed of Object.values(manifest?.networks || {})) {
        if (feed.file && Number.isFinite(feed.bytes) && feed.bytes > 0) transportFeedSizes.set(feed.file, feed.bytes);
      }
    }).catch(() => {});

  // Arrêts de chaque réseau : évite de télécharger et lire des réseaux sans arrêt près du trajet.
  const transportStopGrid = new Map();
  regionalFetch('data/grille-arrets.json')
    .then(response => response.ok ? response.json() : null)
    .then(grille => { for (const [file, entree] of Object.entries(grille || {})) transportStopGrid.set(file, entree); })
    .catch(() => {});

  // Les estimations et résultats de transport sont conservés sur cet appareil.
  const transportReturnPlans = new Map();
  const transportViewCache = new Map();
  const transportSearches = new Map();
  const transportSaveTimers = new Map();
  // Pré-calcul automatique Retour/Jonction avant livraison estimée.
  const transportPrefetchTimers = new Map();
  const transportSelectedDays = new Map();
  // Only evict persisted, inactive views. Pending writes and running searches
  // keep their entries until the normal save/cleanup path completes.
  function limiterVuesTransport(protegee) {
    const maxVues = appareilMemoireReduite()?2:4;
    for (const key of transportViewCache.keys()) {
      if (transportViewCache.size <= maxVues) break;
      if (key === protegee || transportSaveTimers.has(key)) continue;
      if ([...transportSearches.keys()].some(k => k.startsWith(key+'|'))) continue;
      transportViewCache.delete(key);
    }
    while (transportSelectedDays.size > 32) transportSelectedDays.delete(transportSelectedDays.keys().next().value);
  }
  if (typeof window !== 'undefined') window.addEventListener?.('convoyage-memory-pressure',()=>limiterVuesTransport(null));
  const transportCacheKey = () => api?.session?.user_id ? 'cp_transport_views_v2:' + api.session.user_id : '';
  // A stale journey must never be shown as a fallback for changed GPS endpoints.
  const sameTransportEndpoints = (view,task) => {
    if(!view?.task || !task)return false;
    return ['from','to'].every(side=>{
      const a=view.task[side], b=task[side];
      const valid=(v,min,max)=>v!=null&&String(v).trim()!==''&&Number.isFinite(Number(v))&&Number(v)>=min&&Number(v)<=max;
      const alon=a?.lon??a?.lng, blon=b?.lon??b?.lng;
      return !!(a&&b&&valid(a.lat,-90,90)&&valid(b.lat,-90,90)&&valid(alon,-180,180)&&valid(blon,-180,180)&&
        !(Number(a.lat)===0&&Number(alon)===0)&&!(Number(b.lat)===0&&Number(blon)===0)&&
        Number(a.lat)===Number(b.lat)&&Number(alon)===Number(blon));
    });
  };
  function saveTransportViews(key, missionKey, entry) {
    if (!key) return;
    const saved = lireLocal(key, {});
    const oldEntry = saved[missionKey];
    delete saved[missionKey];
    if(entry?.views){
      // Les états de session restent en mémoire. Le cache disque contient seulement les résultats.
      const compacter=globalThis.CPTransportHub?.compacterVue||(v=>v);
      const snapshot=complet=>{const {extraSession,searchExtra,recalculateExtra,extraCandidates,onExtraRetained,...view}=compacter(complet);return view;};
      saved[missionKey]={...entry,views:Object.fromEntries(Object.entries(entry.views).map(([label,view])=>[label,snapshot(view)]))};
      if(entry.olderJonction)saved[missionKey].olderJonction=snapshot(entry.olderJonction);
      // Archive superseded endpoint results separately; never use as a route fallback.
      const history = {...oldEntry?.endpointHistory};
      for (const [label, prior] of Object.entries(oldEntry?.views || {})) {
        const current = entry.views[label];
        if (prior?.total > 0 && current?.task && !sameTransportEndpoints(prior,current.task)) {
          history[label] = [{...snapshot(prior),cpCachedPreview:true,cpObsoleteAddress:true},...(history[label] || [])].slice(0,2);
        }
      }
      if(Object.keys(history).length) saved[missionKey].endpointHistory = history;
    }else if(entry) saved[missionKey] = entry;
    const missions = Object.keys(saved);
    while (JSON.stringify(saved).length > 1500000 && missions.length > 1) delete saved[missions.shift()];
    ecrireRecherches(key, saved);
    if (typeof noterTransport === 'function') noterTransport(key, missionKey, saved[missionKey] ?? null);
    if (typeof majRentaFiche === 'function' && typeof document !== 'undefined') majRentaFiche(missionKey);
  }
  // 29/12/2026 (Laurent : « les anciennes recherches non visibles si on redémarre ») : quand la mémoire du téléphone
  // est pleine, l'écriture était refusée sans rien dire et l'ancien contenu restait. On retire les recherches les plus
  // anciennes jusqu'à ce que la nouvelle soit réellement gardée. Renvoie false si rien n'a pu être écrit.
  function ecrireRecherches(key, tout) {
    const cles = Object.keys(tout);
    for (;;) {
      try { const st = globalThis.CPAccount?.storage; if (!st) { ecrireLocal(key, tout); return true; } st.setItem(key, JSON.stringify(tout)); return true; }
      catch (_) { if (cles.length <= 1) return false; delete tout[cles.shift()]; }
    }
  }
  let gtfsAgendaSession = null;
  // 29/12/2026 (Laurent) : Aller, Jonction et Retour se replient et se déplient en touchant leur titre. Seul
  // l'affichage change : les recherches continuent et restent enregistrées (appareil et serveur).
  function pliable(section, heading) {
    const basculer = () => heading.setAttribute('aria-expanded', String(!section.classList.toggle('replie')));
    heading.setAttribute('role', 'button'); heading.setAttribute('tabindex', '0'); heading.setAttribute('aria-expanded', 'true');
    heading.onclick = basculer;
    heading.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); basculer(); } };
  }
  // Copie serveur des transports déjà recherchés (transports-serveur.js) : même résultats sur le site et dans l'APK.
  let syncTransports = null;
  const cleMultiTransports = () => api?.session?.user_id ? 'cp_transport_multi:' + api.session.user_id : '';
  function transportsSync() {
    if (syncTransports || !window.CPTransportsSync) return syncTransports;
    syncTransports = window.CPTransportsSync.creer({ api, lire: lireLocal, ecrire: ecrireLocal,
      lireLocales: () => {
        const vues = transportCacheKey(), tout = {};
        if (!vues) return tout;
        for (const [prefixe, cle] of [['vue:', vues], ['plan:', vues + ':plans'], ['multi:', cleMultiTransports()]]) {
          for (const [k, v] of Object.entries(lireLocal(cle, {}))) if (v != null) tout[prefixe + k] = v;
        }
        return tout;
      },
      appliquer: (cleServeur, donnees) => {
        const i = cleServeur.indexOf(':'), type = cleServeur.slice(0, i), k = cleServeur.slice(i + 1), vues = transportCacheKey();
        const cle = type === 'vue' ? vues : type === 'plan' ? vues + ':plans' : type === 'multi' ? cleMultiTransports() : '';
        if (!cle || !vues) return;
        const tout = lireLocal(cle, {});
        delete tout[k]; if (donnees != null) tout[k] = donnees;
        while (JSON.stringify(tout).length > 1500000 && Object.keys(tout).length > 1) delete tout[Object.keys(tout)[0]];
        const garde = ecrireRecherches(cle, tout);
        if (type === 'vue') transportViewCache.delete(vues + '|' + k);
        // Plus aucune place sur l'appareil : la copie reprise du serveur reste affichable tant que l'application est ouverte.
        if (type === 'vue' && !garde && donnees != null) { transportViewCache.set(vues + '|' + k, donnees); limiterVuesTransport(vues + '|' + k); }
        if (type === 'plan') transportReturnPlans.delete(k);
      } });
    return syncTransports;
  }
  function noterTransport(key, missionKey, valeur) {
    const vues = transportCacheKey();
    const prefixe = key === vues ? 'vue:' : key === vues + ':plans' ? 'plan:' : '';
    if (vues && prefixe) transportsSync()?.noter(prefixe + missionKey, valeur);
  }
  let syncRetour = null;
  // Retour dans l'application : reprendre les recherches faites ailleurs ; départ : envoyer celles en attente.
  if (typeof document.addEventListener === 'function') document.addEventListener('visibilitychange', () => {
    const s = transportsSync(); if (!s) return;
    clearTimeout(syncRetour);
    const lancer = () => (document.hidden ? s.vider() : s.synchroniser()).catch(e => console.warn('Transports enregistrés indisponibles', e.message));
    // Au retour, on laisse d'abord l'écran répondre au doigt.
    if (document.hidden) lancer(); else syncRetour = setTimeout(lancer, 4000);
  });
  // Session du convoyeur pour les relais du serveur, utilisée par tous les écrans de transports.
  globalThis.CP_SESSION_RELAIS = () => api?.connecte ? { url: api.url, cle: api.cle, accessToken: api.session.access_token } : null;
  function stopGTFSTransports() { gtfsAgendaSession?.dispose(); gtfsAgendaSession = null; }
  function transportParisDate(value) {
    if (!/^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
    const format = date => {
      const p = Object.fromEntries(new Intl.DateTimeFormat('sv-SE', {
        timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit',
        hour:'2-digit',minute:'2-digit',hourCycle:'h23'
      }).formatToParts(date).map(part => [part.type,part.value]));
      return p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute;
    };
    const matches = ['+01:00','+02:00'].map(offset => new Date(value+':00'+offset))
      .filter(date => Number.isFinite(date.getTime()) && format(date) === value);
    return matches.length === 1 ? matches[0].toISOString() : null;
  }

  const transportAddressPoint = point => !!point &&
    ['gps', 'adresse'].includes(point.precision) &&
    point.lat != null && point.lng != null && point.lat !== '' && point.lng !== '' &&
    Number.isFinite(Number(point.lat)) && Number.isFinite(Number(point.lng)) &&
    Math.abs(Number(point.lat)) <= 90 && Math.abs(Number(point.lng)) <= 180 &&
    !(Number(point.lat) === 0 && Number(point.lng) === 0);

  const $ = id => document.getElementById(id);
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const euros = v => Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
  const PLATS = { Hiflow: 'Hiflow', DriiveMe: 'DriiveMe', Otoqi: 'Otoqi', PopValet: 'Pop Valet', DeliveryCar: 'Delivery Car', MyExpress: 'MED' };
  const clsPlat = p => ' plat-' + String(p || '').replace(/[^A-Za-z]/g, '');   // V122 : couleur de fond et de police propres à chaque plateforme
  // V83 : édition (une par plateforme, ou personnelle) : seules ses plateformes sont affichées.
  const EDITION = window.CP_EDITION || { code: 'personnelle', nom: 'Convoyage Ultra', plateformes: Object.keys(PLATS) };
  // V139 : missions que TOI as retirées de l'Agenda (« pas acceptée ») : mémorisées sur ce téléphone, jamais effacées du serveur.
  const masquees = () => new Set(lireLocal('cp_masquees', []) || []);
  // V276 : une mission DriiveMe « disponible » qui n'a plus été vue depuis plus de 90 min alors que l'APK a lu DriiveMe depuis (autres missions plus récentes) n'est plus sur le site : on la retire.
  // Normalise les adresses structurées reçues de Supabase, sans inventer de rue.
  // Certaines annonces arrivent avec une apostrophe échappée (« Castelnau-D\'Estrétefonds ») : barre retirée à l'affichage et à la recherche.
  const sansEchappement = v => typeof v === 'string' && v.includes('\\') ? v.replace(/\\+(?=['’])/g, '') : v;
  const normaliserAdresses = missions => (missions || []).map(brute => {
    const m = brute && [brute.from_city, brute.to_city].some(v => sansEchappement(v) !== v) ? { ...brute, from_city: sansEchappement(brute.from_city), to_city: sansEchappement(brute.to_city) } : brute;
    if (!m || !['Hiflow', 'DriiveMe'].includes(m.platform)) return m;
    const copie = { ...m };
    for (const cote of ['origin', 'destination']) {
      const p = m[cote] || {}, cle = cote + '_address';
      const rue = typeof p.street === 'string' ? p.street.trim() : '';
      if (!rue || String(m[cle] || '').trim()) continue;
      const ville = p.city || (cote === 'origin' ? m.from_city : m.to_city);
      const localite = [p.postal_code, ville].filter(Boolean).join(' ');
      copie[cle] = [rue, localite].filter(Boolean).join(', ');
    }
    return copie;
  });
  function plateformesVisibles() { return window.CPPlateformes?.choisies?.() || EDITION.plateformes; }
  function plateformeVisible(p) { const cle = x => String(x || '').toLowerCase().replace(/[^a-z]/g, ''); return plateformesVisibles().some(x => cle(x) === cle(p)); }
  const deLEdition = l => { const mq = masquees(), annulations = lireLocal('cp_annul', {}) || {}, clePlateforme = x => String(x || '').toLowerCase().replace(/[^a-z]/g, ''), visibles = new Set(plateformesVisibles().map(clePlateforme)); return (l || []).filter(m => visibles.has(clePlateforme(m.platform)) && !(m.kind === 'acceptee' && m.status !== 'annulee' && !annulations[m.platform + '|' + m.external_id] && mq.has(m.platform + '|' + m.external_id))); };   // Les missions acceptées annulées restent dans l'agenda et la facturation; la disponibilité est filtrée séparément.
  // V90 : lien direct vers la page de devis Hiflow d'une mission disponible (le devis se fait et s'envoie sur Hiflow, par toi).
  const lienDevis = m => m && m.platform === 'Hiflow' && m.kind !== 'acceptee' && /^\d{6,9}$/.test(String(m.external_id || '')) ? (/^https:\/\/partenaire\.expedicar\.com\/transfer\/\d+\/quotation/.test(m.detail_url || '') ? m.detail_url : 'https://partenaire.expedicar.com/transfer/' + m.external_id + '/quotation') : null;
  // V93 : sur le téléphone, les devis Hiflow se font dans l'APPLICATION « Hiflow Partner » (pas sur le site) :
  // Android → ouverture de l'application (com.expedicar.conveyor.app, sinon sa page Google Play) ; iPhone → sa page App Store
  // (bouton « Ouvrir »). Le n° de la mission est copié pour la retrouver dans l'application.
  const HIFLOW_APPLI = { android: 'com.expedicar.conveyor.app', play: 'https://play.google.com/store/apps/details?id=com.expedicar.conveyor.app', ios: 'https://apps.apple.com/fr/app/hiflow-partner/id1267308976' };
  function lienAppliHiflow(ua) {
    ua = ua == null ? (navigator.userAgent || '') : ua;
    if (/Android/i.test(ua)) return 'intent:#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package=' + HIFLOW_APPLI.android + ';S.browser_fallback_url=' + encodeURIComponent(HIFLOW_APPLI.play) + ';end';
    if (/iPhone|iPad|iPod/i.test(ua)) return HIFLOW_APPLI.ios;
    return null;
  }
  window.__cpLienAppliHiflow = lienAppliHiflow;
  // V146 : DriiveMe / Pop Valet / Otoqi → ouvre leur APPLICATION via « Convoyage Tel » (application Android de ce projet : elle retrouve l'appli installée) ; sans elle, le site s'ouvre.
  function lienAppliAutre(plat, site, ua) {
    ua = ua == null ? (navigator.userAgent || '') : ua;
    if (!/Android/i.test(ua) || !/^(DriiveMe|PopValet|Otoqi|MyExpress)$/.test(plat)) return null;
    return 'intent://ouvrir/' + plat.toLowerCase() + '#Intent;scheme=convoyagetel;package=fr.convoyagepro.tel;S.browser_fallback_url=' + encodeURIComponent(site) + ';end';
  }
  const VERSION_APP = 'V429 (2.0.142)';

  // V278 : style commun des étapes de trajet (bande colorée selon la ligne, gris pour marche/attente) — mise en forme seule, texte inchangé.
  window.CPEtapeStyle = (el, nom) => { try { const n = String(nom || 'Transport'); const marche = /marche|attente|correspondance/i.test(n); let h = 7; for (const c of n) h = (h * 31 + c.charCodeAt(0)) % 997; el.classList.add('etapeC'); if (marche) el.classList.add('marche'); else el.style.setProperty('--lh', String((h * 137) % 360)); } catch (_) {} };
  // V279 : un trajet de transport déplié se replie d'un clic sur une zone vide (hors liens, boutons, cartes et guidage).
  document.addEventListener('click', e => { try { const t = e.target; if (!t || !t.closest) return; const card = t.closest('details.cp-hub-card[open]'); if (!card) return; if (t.closest('a,button,summary,input,select,textarea,label,[role="button"],iframe,canvas,img,.leaflet-container,.cp-hub-walk-map,.cp-hub-map,details.cp-hub-steps')) return; if (window.getSelection && String(window.getSelection())) return; card.open = false; } catch (_) {} });
  // V279 : couleur propre à chaque ligne pour les étapes des trajets de transport (la couleur suit la palette via style.css).
  { const teinte = () => { try { document.querySelectorAll('.cp-hub-legs>li.ride:not([data-lh])').forEach(li => { const n = String(((li.querySelector('strong') || {}).textContent || 'Transport').split('→')[0]).replace(/[^A-Za-z0-9]/g, ''); let h = 7; for (const c of n) h = (h * 31 + c.charCodeAt(0)) % 997; li.dataset.lh = '1'; li.style.setProperty('--lh', String((h * 137) % 360)); }); } catch (_) {} }; new MutationObserver(teinte).observe(document.documentElement, { childList: true, subtree: true }); }
  const versionApk = () => { try { const n = window.CPNatif && typeof window.CPNatif.versionApp === 'function' ? String(window.CPNatif.versionApp() || '').replace(/[^0-9.]/g, '') : ''; return n ? ' · APK ' + n : ''; } catch (_) { return ''; } };   // V242 : version de l'APK installé (dans l'application Android)   // affichée dans l'en-tête et les Réglages
  // V154 : taille du texte de toute l'application (A− / A+), mémorisée.
  (function () {
    const lire = () => { try { return Math.min(150, Math.max(80, Number(globalThis.CPAccount?.storage?.getItem('cp_zoom')) || 100)); } catch (_) { return 100; } };
    const poser = p => { try { globalThis.CPAccount?.storage?.setItem('cp_zoom', String(p)); } catch (_) {} document.body.style.zoom = ''; for (const sel of ['#ecran', 'header.barre', '#feuilleContenu']) { const el = document.querySelector(sel); if (el) el.style.zoom = p / 100; } };   // le zoom ne touche pas la barre du bas (sinon elle sort de l'écran)
    const monter = () => { const ref = document.getElementById('policeBtn'); if (!ref || document.getElementById('zoomMoins')) return; const mk = (id, txt, delta, titre) => { const b = document.createElement('button'); b.id = id; b.className = 'icone'; b.textContent = txt; b.title = titre; b.setAttribute('aria-label', titre); b.onclick = () => poser(Math.min(150, Math.max(80, lire() + delta))); return b; }; ref.parentNode.insertBefore(mk('zoomMoins', 'A−', -10, 'Réduire le texte'), ref); ref.parentNode.insertBefore(mk('zoomPlus', 'A+', 10, 'Agrandir le texte'), ref); };
    // 30/12/2026 (Laurent, choix A) : A− / A+ agissent aussi sur les fiches et les transports ; la feuille s'arrête sous l'en-tête.
    const mesurer = () => { const h = document.querySelector('header.barre'); if (!h || typeof ResizeObserver !== 'function') return; new ResizeObserver(() => document.documentElement.style.setProperty('--hbarre', Math.ceil(h.getBoundingClientRect().height) + 'px')).observe(h); };
    const demarrer = () => { poser(lire()); monter(); mesurer(); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', demarrer); else demarrer();
  })();
  // V154 : bandeau (application Android seulement) si les notifications ou la batterie « sans restriction » ne sont pas autorisées.
  (function () {
    const maj = () => {
      try {
        const N = window.CPNatif; if (!N || !N.autorisations) return;
        const a = JSON.parse(N.autorisations()); let b = document.getElementById('bandeauAut');
        if (a.batterie && a.notifs && a.accessibilite !== false) { if (b) b.remove(); return; }
        if (!b) { b = document.createElement('div'); b.id = 'bandeauAut'; b.className = 'bandeauAut'; document.body.prepend(b); }
        b.innerHTML = (a.notifs && a.batterie ? '' : '⚠ Pour les pop-ups de nouvelles missions et la lecture écran éteint : ') + (a.notifs ? '' : '<button id="autN">Autoriser les notifications</button> ') + (a.batterie ? '' : '<button id="autB">Batterie : sans restriction</button> ') + (a.accessibilite === false ? '<br>⚠ Autorisation de lecture Otoqi / Pop Valet inactive : <button id="autA">Ouvrir les réglages Android</button>' : '');
        const n = document.getElementById('autN'); if (n) n.onclick = () => N.autoriserNotifications();
        const bb = document.getElementById('autB'); if (bb) bb.onclick = () => N.autoriserBatterie();
        const ba = document.getElementById('autA');
        if (ba) ba.onclick = () => {
          if (JSON.parse(N.autorisations()).accessibilite !== false) { maj(); return; }
          N.ouvrirAccessibilite();
        };
      } catch (_) {}
    };
    window.addEventListener('focus', maj);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) maj(); });
    setTimeout(maj, 2500); setInterval(maj, 20000);
  })();
  const LIENS = { Hiflow: 'https://partenaire.expedicar.com/', DriiveMe: 'https://www.driiveme.com/', Otoqi: 'https://drivers.otoqi.com/', PopValet: 'https://www.popvalet.com/', MyExpress: 'https://play.google.com/store/apps/details?id=dev.myexpressdriver.app' };
  const FRAIS = { hebergement: 'hébergement', exceptionnels: 'frais exceptionnels', peages: 'péages', train: 'train', taxi: 'taxi', toll: 'péage', peage: 'péage', fuel: 'carburant', carburant: 'carburant', gas: 'carburant', parking: 'parking', wash: 'lavage', lavage: 'lavage', bus: 'bus', ticket: 'billet', transport: 'transport' };
  document.addEventListener('change', e => { const c = e.target && e.target.closest && e.target.closest('input[data-verif]'); if (!c) return; const t = lireLocal('cp_verif', {}) || {}; if (c.checked) t[c.dataset.verif] = new Date().toISOString(); else delete t[c.dataset.verif]; ecrireLocal('cp_verif', t); const l = c.closest('label'); if (l) { l.classList.toggle('ok', c.checked); l.lastChild.textContent = c.checked ? ' ✓ Vérifié par toi le ' + new Date().toLocaleDateString('fr-FR') + ' (horaires et prix valables le jour de la mission)' : ' Je coche quand j’ai vérifié que ce transport circule et son prix le jour de la mission'; } });
  // Dernier défilement (doigt ou molette) : les mises à jour des transports attendent l'arrêt du défilement pour ne pas saccader.
  let dernierDefilement = -Infinity;
  if (typeof document.addEventListener === 'function') { const marque = () => { dernierDefilement = performance.now(); }; document.addEventListener('scroll', marque, { capture: true, passive: true }); document.addEventListener('touchmove', marque, { capture: true, passive: true }); }
  const lireLocal = (k, d) => { try { return JSON.parse(globalThis.CPAccount?.storage?.getItem(k) || 'null') ?? d; } catch (_) { return d; } };
  // V301 : la copie locale (cp_cache) est plafonnée à ~1,2 Mo : des milliers de missions remplissaient les 5 Mo du téléphone et bloquaient tout enregistrement (choix des plateformes compris).
const ecrireLocal = (k, v) => { if (CLES_REGLAGES.includes(k)) planifierEnvoiReglages(); const ess = x => { try { globalThis.CPAccount?.storage?.setItem(k, JSON.stringify(x)); return true; } catch (_) { return false; } }; try { if (k === 'cp_cache' && v && Array.isArray(v.missions)) { let ms = v.missions; { const now = Date.now(), vivante = x => { const d = Date.parse((x && (x.delivery_end || x.delivery_start || x.pickup_start)) || ''); const active = !Number.isFinite(d) || d >= now; return x?.kind === 'acceptee' && x.status !== 'annulee' && x.status !== 'terminee' && active ? 0 : active ? 1 : 2; }; ms = ms.map((x, i) => [x, i]).sort((a, b) => vivante(a[0]) - vivante(b[0]) || a[1] - b[1]).map(a => a[0]); } let s = JSON.stringify({ ...v, missions: ms }); while (s.length > 1200000 && ms.length > 50) { ms = ms.slice(0, Math.floor(ms.length / 2)); s = JSON.stringify({ ...v, missions: ms }); } if (ess({ ...v, missions: ms })) return; for (const m of [400, 150, 50]) if (ess({ ...v, missions: ms.slice(0, m) })) return; return; } ess(v); } catch (_) {} };
  // 26/12/2026 (Laurent : « les réglages initiaux doivent être sauvegardés systématiquement, sur le serveur, pour la
  // seule session du convoyeur, web comme application ») : copie locale + colonne reglages.reglages_appareil
  // (une ligne par convoyeur, protégée par RLS). Le serveur fait foi au chargement, sauf envoi resté en échec.
  const CLES_REGLAGES = ['cp_depuis', 'cp_marche_max_km', 'cp_trot_max_km', 'cp_trot_vitesse_kmh', 'cp_bus_actif', 'cp_transport', 'cp_marge_courte_gps', 'cp_pause', 'cp_notif', 'cp_preferences'];
  const REGLAGES_INITIAUX = { cp_marche_max_km: 3, cp_trot_max_km: 10, cp_trot_vitesse_kmh: 15, cp_bus_actif: false, cp_transport: 'moyenne', cp_marge_courte_gps: false };
  let reglagesLus = false, envoiPrevu = null;
  function planifierEnvoiReglages() { clearTimeout(envoiPrevu); envoiPrevu = setTimeout(() => envoyerReglagesAppareil(), 800); }
  const reglagesAppareil = () => Object.fromEntries(CLES_REGLAGES.map(k => [k, lireLocal(k, null)]).filter(([, v]) => v !== null));
  async function envoyerReglagesAppareil() {
    // 29/12/2026 (Laurent : réglages non repris sur internet) : sur un appareil qui n'a encore jamais lu le serveur,
    // les valeurs par défaut écrites au démarrage ne doivent pas passer pour des modifications à envoyer.
    if (!reglagesLus || !api?.connecte) { if (reglagesLus || lireLocal('cp_reglages_lus', false) === true) ecrireLocal('cp_reglages_a_envoyer', true); return; }
    try { await api.enregistrerReglages({ reglages_appareil: reglagesAppareil() }); ecrireLocal('cp_reglages_a_envoyer', false); }
    catch (_) { ecrireLocal('cp_reglages_a_envoyer', true); }
  }
  function synchroniserReglages(serveur) {
    const distants = serveur?.reglages_appareil || {}, aEnvoyer = lireLocal('cp_reglages_a_envoyer', false) === true;
    let manque = aEnvoyer, prefsRecues = false;
    for (const k of CLES_REGLAGES) {
      const local = lireLocal(k, null), distant = distants[k] ?? null;
      if (distant !== null && !(aEnvoyer && local !== null)) { if (JSON.stringify(local) !== JSON.stringify(distant)) { ecrireLocal(k, distant); if (k === 'cp_preferences') prefsRecues = true; } }
      else { if (local === null && k in REGLAGES_INITIAUX) ecrireLocal(k, REGLAGES_INITIAUX[k]); if (lireLocal(k, null) !== null) manque = true; }
    }
    reglagesLus = true; ecrireLocal('cp_reglages_lus', true);
    window.CP_BUS_ACTIF = lireLocal('cp_bus_actif', false) === true; window.CP_TRANSPORT_CHOISI = lireLocal('cp_transport', 'moyenne');
    if (manque) envoyerReglagesAppareil();
    return prefsRecues;   // filtres et tri reçus du serveur : à appliquer à l'écran
  }
  window.CP_BUS_ACTIF = lireLocal('cp_bus_actif', false) === true;   // V131 : bus locaux comptés dans les liaisons seulement si tu le demandes (réglage sur cet appareil)

  // ---------- Configuration du serveur ----------
  const cfgFichier = window.CP_CONFIG || {};
  let cfg = cfgFichier.url && cfgFichier.anonKey ? cfgFichier : lireLocal('cp_config', null);
  let api = cfg ? new window.CPApi(cfg.url, cfg.anonKey) : null;

  // V138 : l'onglet Alertes ne montre que les NOUVELLES missions (ni missions acceptées, ni hausses de prix, ni modifications ou annulations).
  const seulesNouvelles = l => (l || []).filter(a => !['mission_acceptee', 'hausse_prix', 'mission_modifiee', 'mission_annulee'].includes(a.type) && (!a.platform || plateformeVisible(a.platform)));   // V232 : seulement les plateformes choisies
  const etat = { onglet: 'missions', missions: [], alertes: [], reglages: null, filtre: 'toutes', recherche: '', tri: 'recent', zones: [], cote: 'tous', rayon: 0, chargeLe: null, erreur: '', plus: {}, factures: [], facturesServeur: true, sources: undefined };
  const G = window.CPGeo, RT = window.CPRetours, CALC = window.CPCalc;
  { const mq = document.getElementById('marque'); if (mq && !document.getElementById('versionApp')) { const v = document.createElement('span'); v.id = 'versionApp'; v.className = 'version'; v.textContent = VERSION_APP + versionApk(); mq.appendChild(v); } }
  Object.assign(etat, lireLocal('cp_preferences', {}));
  window.CP_TRANSPORT_CHOISI = lireLocal('cp_transport', 'moyenne');   // V137 : transport choisi pour l'aller et le retour (gardé sur ce téléphone)
  etat.pos = lireLocal('cp_position', null); etat.posMax = Number(etat.posMax) || 0;   // V137 : position du téléphone, prise seulement sur demande, gardée sur ce téléphone
  if (!lireLocal('cp_tri_v144', null)) { etat.tri = 'date'; ecrireLocal('cp_tri_v144', 1); }   // V146 : tri par date de départ (la plus proche en haut), plateformes mélangées — par défaut une seule fois, ton choix est gardé ensuite
  // Données gardées sur l'appareil : consultables hors connexion.
  // Carte de réduction du réglage, lue par les grilles de tarifs.
  window.CP_CARTE_SNCF = () => etat.reglages?.carte_sncf || null;
  window.CP_CARTES_SNCF = day => window.CPTransportHub?.activeSncfCardCodes(etat.reglages?.cartes_sncf,day) ?? null;
  const cache = lireLocal('cp_cache', null); if (cache) { etat.factures = cache.factures || []; etat.missions = normaliserAdresses(window.CPFiltres.francais(deLEdition(cache.missions))); etat.alertes = seulesNouvelles(cache.alertes); etat.reglages = cache.reglages || null; etat.chargeLe = cache.chargeLe; }

  function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 3500); }
  const fmtDate = s => { const d = new Date(s); return isNaN(d) ? '' : d.toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }) + ' ' + d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }); };
  const heure = s => { const d = new Date(s); return isNaN(d) ? '' : d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }); };
  const jourCourt = s => { const d = new Date(s); return isNaN(d) ? '' : d.toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Paris' }); };
  // V122 : période de plusieurs jours (DriiveMe) → « du ven. 09/10 au lun. 12/10 » ; même jour → heures comme avant.
  // V139 : dates et heures de mission en GROS et en couleur : rouge < 24 h, orange < 3 jours, vert au-delà, gris si dépassée.
  // V139 : villes de départ (vert) et d'arrivée (rouge) en gros ; adresses, km, durée et loueur lisibles.
  // V212 : commune non trouvée précisément (position connue seulement au niveau du département) → mention d'alerte sous le nom de la ville concernée.
  const villeIncertaine = (m, cote) => {
    const p = m[cote] || {}, pre = cote === 'origin' ? 'from' : 'to';
    const nom = m[pre + '_city'] || p.city;
    const pays = G.paysMission(m, cote);
    const c = G.coordonnees(m, cote);
    const foreign = pays && pays !== 'FR';
    const postal = foreign ? G.verifierCodePostalEurope(nom, pays, p.postal_code) : null;
    const gps = foreign ? G.verifierGpsEurope(nom, pays, p.lat, p.lng) : null;
    if (G.paysMissionIncertain(m,cote)) return '<div class="villeIncertaine">⚠️ Attention ville à vérifier — pays non confirmé</div>';
    if (!foreign && G.communeMissionAmbigue?.(m,cote)) return '<div class="villeIncertaine">⚠️ Attention ville à vérifier — commune ambiguë</div>';
    // 29/12/2026 : une position exacte (GPS ou adresse) ou un des deux contrôles réussi suffit à situer la ville.
    const exact = ['gps', 'adresse', 'rue'].includes(c?.precision);
    if ((gps === false && postal !== true) || (postal === false && gps !== true && !exact)) return '<div class="villeIncertaine">⚠️ Attention ville à vérifier — incohérence géographique</div>';
    return !c || c.precision === 'departement' ? '<div class="villeIncertaine">⚠️ Attention ville à vérifier</div>' : '';
  };
  const chargementsEurope = new Map();
  function chargerPaysMission(pays) {
    if (!pays || pays === 'FR' || chargementsEurope.has(pays)) return;
    const job = Promise.allSettled([
      G.chargerCommunesEurope(pays, u => fetch(u)),
      G.chargerCodesPostauxEurope(pays, u => fetch(u))
    ]).then(results => {
      if (results.some(r => r.status === 'fulfilled')) try { rafraichirLectureMissions(); } catch (_) {}
    });
    chargementsEurope.set(pays, job);
  }
  const paysEuropeRecherches = new Map();
  function rechercherPaysEurope(m,cote) {
    const pre = cote === 'origin' ? 'from' : 'to';
    const key = JSON.stringify([m[pre+'_city'],m[pre+'_department'],m[pre+'_postal_code'],m[cote+'_address'],m[cote]?.city,m[cote]?.postal_code,m[cote]?.address]);
    if (paysEuropeRecherches.has(key)) return;
    paysEuropeRecherches.set(key,true);
    G.chargerPaysEuropeMission(m,cote,u=>fetch(u)).then(changed=>{
      if (changed) try { rafraichirLectureMissions(); } catch (_) {}
      else paysEuropeRecherches.delete(key);
    }).catch(()=>{setTimeout(()=>paysEuropeRecherches.delete(key),60000);});
  }
  const nomsPaysAffichage = Object.freeze({"FR":"France","AL":"Albanie","AD":"Andorre","AT":"Autriche","BE":"Belgique","BA":"Bosnie-Herzégovine","BG":"Bulgarie","BY":"Biélorussie","CH":"Suisse","CY":"Chypre","CZ":"Tchéquie","DE":"Allemagne","DK":"Danemark","EE":"Estonie","ES":"Espagne","FI":"Finlande","GB":"Royaume-Uni","GR":"Grèce","HR":"Croatie","HU":"Hongrie","IE":"Irlande","IS":"Islande","IT":"Italie","LI":"Liechtenstein","LT":"Lituanie","LU":"Luxembourg","LV":"Lettonie","MC":"Monaco","MD":"Moldavie","ME":"Monténégro","MK":"Macédoine du Nord","MT":"Malte","NL":"Pays-Bas","NO":"Norvège","PL":"Pologne","PT":"Portugal","RO":"Roumanie","RS":"Serbie","RU":"Russie","SE":"Suède","SI":"Slovénie","SK":"Slovaquie","SM":"Saint-Marin","TR":"Turquie","UA":"Ukraine","VA":"Vatican","XK":"Kosovo"});
  const nomPaysAffichage = code => nomsPaysAffichage[code] || code;
  function libelleVilleEtrangere(raw, pays) {
    const label = String(raw || '').trim();
    const name = nomPaysAffichage(pays);
    const suffix = label.match(/\s*\(([^()]*)\)\s*$/);
    const token = suffix?.[1]?.trim();
    const strip = token && (token.toUpperCase() === pays || token.toLowerCase() === name.toLowerCase() || /^(?:\d{2,5}|2[AB])$/i.test(token));
    return (strip ? label.slice(0,suffix.index).trim() : label) + ' (' + name + ')';
  }
  const libelleCommuneMission = (m, cote, original) => {
    const pre = cote === 'origin' ? 'from' : 'to';
    const nom = m[pre + '_city'] || m[cote]?.city;
    const pays = G.paysMission(m, cote);
    if (!pays) rechercherPaysEurope(m,cote);
    if (G.paysMissionIncertain(m,cote)) return nom || original;
    if (pays && pays !== 'FR') {
      chargerPaysMission(pays);
      const ville = G.trouverVilleEurope(nom, pays);
      return libelleVilleEtrangere(ville?.nom || nom || original, pays);
    }
    const dep = G.departementMission(m, cote);
    const alias = G.aliasCommune(nom, dep);
    if (alias && alias.actuel === 'Annecy' && alias.ancien === 'Annecy' && String(alias.parentDep) === '74' && String(alias.dep) === '74') return 'Annecy (74)';
    if (alias) return alias.actuel + ' (' + alias.parentDep + ') – ' + alias.ancien + ' (' + alias.dep + ')';
    const ville = G.trouverVille(nom, dep);
    return ville && ville.dep ? ville.nom + ' (' + ville.dep + ')' : original;
  };
  const trajetHtml = m => { const t = String(trajet(m)), i = t.indexOf(' → '); return i < 0 ? esc(t) : `<span class="vD"><span class="fg fgD">⚑</span>${esc(libelleCommuneMission(m, 'origin', t.slice(0, i)))}</span>${villeIncertaine(m, 'origin')} <span class="fl">→</span> <span class="vA"><span class="fg">🏁</span>${esc(libelleCommuneMission(m, 'destination', t.slice(i + 3)))}</span>${villeIncertaine(m, 'destination')}`; };
  // L'icône 🗺️ d'une carte de mission ouvre la visualisation du trajet SANS ouvrir la fiche.
  document.addEventListener('click', ev => { const ic = ev.target && ev.target.closest && ev.target.closest('[data-carte]'); if (!ic) return; ev.preventDefault(); ev.stopPropagation(); const m = etat.missions.find(x => x.platform + '|' + x.external_id === ic.dataset.carte); if (m) popupVol(m); }, true);
  const classeQuand = m => { const t = Date.parse(m.pickup_start || ''); if (!Number.isFinite(t)) return 'q-inconnu'; const f = Date.parse(m.pickup_end || m.delivery_end || '') || t; if (f < Date.now()) return 'q-passee'; const h = (t - Date.now()) / 3600000; return h < 24 ? 'q-urgent' : h < 72 ? 'q-proche' : 'q-ok'; };
  // Créer un format de date à chaque comparaison du tri bloquait l'écran plusieurs secondes : un seul format, résultats gardés.
  const FORMAT_JOUR = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }), joursParis = new Map();
  const jourParisMemo = x => { const t = +new Date(x), cle = Math.floor(t / 60000); let j = joursParis.get(cle); if (j === undefined) { if (joursParis.size > 5000) joursParis.clear(); j = FORMAT_JOUR.format(t); joursParis.set(cle, j); } return j; };
  const jusquauHtml = m => { const d = Date.parse(m.pickup_start || ''), f = Date.parse(m.pickup_end || m.delivery_end || ''); 
    if (!(Number.isFinite(d) && f >= Date.now() && jourParisMemo(d) < jourParisMemo(f))) return '';
    const ouverte = d < Date.now() && jourParisMemo(d) < jourParisMemo(Date.now());
    const jl = x => new Date(x).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long' });
    return '<div class="ouverte">Disponible jusqu’au ' + esc(jl(f)) + ' <span>· ' + (ouverte ? 'ouverte depuis le ' : 'à partir du ') + esc(jl(d)) + '</span></div>'; };
  const quandHtml = (m, ico) => `<span class="quand ${classeQuand(m)}">${ico || '📅'} ${esc(quand(m))}</span>`;
  // V154 : créneau exact (heure de Paris). Jamais 00:00–23:59 : si l'heure n'est pas précisée, on l'écrit.
  const heureP = s => { const d = new Date(s); return isNaN(d) ? '' : d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }); };
  // 05/12/2026 (Laurent) : jour de semaine ('lundi'…'dimanche', mêmes clés que celles stockées dans m.horaires
  // par le robot DriiveMe) d'une date — sert à retrouver, pour une mission à heure non précisée, les horaires
  // d'ouverture réels du dépôt ce jour-là plutôt que d'afficher un vague « heure non précisée ».
  const jourSemaine = s => { const d = new Date(s); return isNaN(d) ? '' : d.toLocaleDateString('fr-FR', { weekday: 'long', timeZone: 'Europe/Paris' }); };
  const creneauxTxt = slots => Array.isArray(slots) && slots.length ? slots.join(', ') : (slots === null ? 'fermé' : '');
  const quand = m => {
    if (!m.pickup_start) return m.pickup_text || 'Date non fournie';
    const hd = heureP(m.pickup_start), hf = m.pickup_end ? heureP(m.pickup_end) : '';
    const j0 = jourCourt(m.pickup_start), j1 = m.pickup_end ? jourCourt(m.pickup_end) : '';
    const journee = hd === '00:00' && (!m.pickup_end || hf === '23:59' || hf === '00:00');
    const multi = j1 && j1 !== j0;
    const type = m.horaireType === 'arrivee' ? 'arrivee' : 'depart';
    const lib = type === 'arrivee' ? 'livraison' : 'retrait';
    if (multi && window.CPDisponibilites) {
      const hebdo = window.CPDisponibilites.texteHebdomadaire(m.horaires, type, m.pickup_start, m.pickup_end);
      if (hebdo) return (journee ? 'du ' + j0 + ' au ' + j1 : j0 + ' ' + hd + ' → ' + j1 + ' ' + hf) + ' · horaires ' + lib + ' : ' + hebdo;
    }
    if (journee) {
      const periode = multi ? 'du ' + j0 + ' au ' + j1 : j0;
      if (multi) {
        // Affiche les horaires du jour de retrait ET du jour de livraison, même
        // lorsque le helper hebdomadaire n'est pas chargé (ex. PWA hors cache).
        const depart = creneauxTxt(m.horaires?.depart?.jours?.[jourSemaine(m.pickup_start)]);
        const arrivee = creneauxTxt(m.horaires?.arrivee?.jours?.[jourSemaine(m.pickup_end)]);
        const details = [];
        if (depart) details.push('retrait ' + depart);
        if (arrivee) details.push('livraison ' + arrivee);
        if (details.length) return periode + ' · ' + details.join(' · ');
      }
      const cd = creneauxTxt(m.horaires?.[type]?.jours?.[jourSemaine(m.pickup_start)]);
      if (cd && !multi) return periode + ' · ' + lib + ' ' + cd;
      return periode + ' · heure non précisée';
    }
    if (multi) return j0 + ' ' + hd + ' → ' + j1 + ' ' + hf;
    if (!hf || Date.parse(m.pickup_end) <= Date.parse(m.pickup_start)) return j0 + ' · ' + hd;
    return j0 + ' · ' + hd + '–' + hf;
  };

  // V157 : arrivée affichée avec le départ (créneau d'arrivée de la plateforme, sinon départ + durée estimée si l'heure de départ est connue).
  // 06/12/2026 (Laurent : « livraison 23h59 ne devrait plus s'afficher si on a les heures d'ouverture et de
  // fermeture ») : quand delivery_start est absent, delivery_end seul ne peut être que le repli générique de
  // fin de journée posé par parseListe (jamais une heure précise — parseDetail fixe toujours delivery_start ET
  // delivery_end ensemble quand la fiche donne un créneau d'arrivée exact). L'afficher tel quel (« 23:59 »)
  // laisse croire à une heure précise qui n'existe pas. Même repli que pour le retrait (m.horaires.arrivee),
  // sinon « heure non précisée » plutôt qu'un « 23:59 » trompeur.
  const arriveeTxt = m => {
    const a = m.delivery_start, b = m.delivery_end;
    if (a && b) return quand({ pickup_start: a, pickup_end: b, pickup_text: '', horaires: m.horaires, horaireType: 'arrivee' });
    if (!a && b) {
      const j0 = jourCourt(b);
      if (typeof window !== 'undefined' && window.CPDisponibilites) {
        const hebdo = window.CPDisponibilites.texteHebdomadaire(m.horaires, 'arrivee', b, b);
        if (hebdo) return 'Au plus tard le ' + j0 + ' · horaires livraison : ' + hebdo;
      }
      if (m.horaires && m.horaires.arrivee && m.horaires.arrivee.jours) {
        const ca = creneauxTxt(m.horaires.arrivee.jours[jourSemaine(b)]);
        if (ca) return j0 + ' · livraison ' + ca;
      }
      if (m.platform === 'Hiflow' && heureP(b) && !['00:00','23:59'].includes(heureP(b))) return 'Au plus tard le ' + j0 + ' à ' + heureP(b);
      return j0 + ' · heure non précisée';
    }
    if (a) return quand({ pickup_start: a, pickup_text: '', horaires: m.horaires, horaireType: 'arrivee' });
    const h = Number(m.duree_h);
    if (m.pickup_start && Number.isFinite(h) && h > 0 && heureP(m.pickup_start) !== '00:00') return '≈ ' + quand({ pickup_start: new Date(Date.parse(m.pickup_start) + h * 3600000).toISOString() }) + ' (estimée)';
    return '';
  };
  const arriveeHtml = m => { const t = arriveeTxt(m); return t ? '<span class="quand q-ok">🏁 Arrivée : ' + esc(t) + '</span>' : ''; };

  // ---------- Écrans d'accès ----------
  function ecranConfiguration() {
    $('onglets').hidden = true; $('actualiser').hidden = true; $('pastille').hidden = true; $('sousTitre').textContent = 'Première configuration';
    $('ecran').innerHTML = `<div class="carte"><h2>Relier l’application à ton compte</h2>
      <p class="doux">Renseigne l’adresse de ton serveur Convoyage Ultra et sa clé publique (Supabase → Project Settings → API). Ces informations sont les mêmes que dans l’extension.</p>
      <label for="cUrl">Adresse du serveur</label><input id="cUrl" type="url" placeholder="https://xxxx.supabase.co" autocomplete="off">
      <label for="cCle">Clé publique (anon)</label><input id="cCle" autocomplete="off" placeholder="eyJ…">
      <div class="erreur" id="cErr" hidden></div><button id="cOk" style="width:100%;margin-top:14px">Continuer</button></div>`;
    $('cOk').onclick = () => {
      const url = normaliserServeur($('cUrl').value), cle = $('cCle').value.trim();
      if (!/^https:\/\/[a-z0-9-]{3,63}\.supabase\.co$/i.test(url) || cle.length < 20) { $('cErr').textContent = 'Adresse (https://xxxx.supabase.co) ou clé invalide.'; $('cErr').hidden = false; return; }
      cfg = { url, anonKey: cle }; ecrireLocal('cp_config', cfg); api = new window.CPApi(url, cle); demarrer();
    };
  }
  function ecranConnexion(msg) {
    transportReturnPlans.clear();
    $('onglets').hidden = true; $('actualiser').hidden = true; $('pastille').hidden = true; $('sousTitre').textContent = 'Connexion';
    $('ecran').innerHTML = `<div class="carte"><h2>Connexion à Convoyage Ultra</h2>
      <p class="doux">Utilise le même compte que dans l’extension de ton ordinateur. Ce n’est pas ton compte Hiflow, DriiveMe, Otoqi ou Pop Valet.</p>
      <label for="lEmail">E-mail</label><input id="lEmail" type="email" autocomplete="username" inputmode="email">
      <label for="lMdp">Mot de passe</label><input id="lMdp" type="password" autocomplete="current-password">
      <div class="erreur" id="lErr" ${msg ? '' : 'hidden'}>${esc(msg || '')}</div>
      <button id="lOk" style="width:100%;margin-top:14px">Se connecter</button>
      <button id="lCree" class="second" style="width:100%;margin-top:8px">Créer un compte</button>
      <button id="lOubli" class="second" style="width:100%;margin-top:8px">Mot de passe oublié ?</button>
      ${cfgFichier.url ? '' : '<p class="doux" style="margin-top:14px"><a href="#" id="lServeur">Changer de serveur</a></p>'}</div>`;
    const go = async creer => {
      const e = $('lEmail').value.trim(), p = $('lMdp').value; const err = $('lErr');
      if (!e.includes('@') || p.length < 8) { err.textContent = 'E-mail valide et mot de passe de 8 caractères minimum.'; err.hidden = false; return; }
      $('lOk').disabled = $('lCree').disabled = true;
      try {
        if (creer) { const r = await api.creerCompte(e, p); if (r === 'confirmation') { $('lMdp').value = ''; err.textContent = 'Compte créé : confirme ton e-mail avec le lien reçu, puis connecte-toi.'; err.hidden = false; return; } }
        else await api.connexion(e, p);
        $('lMdp').value = ''; location.reload();
      } catch (x) { err.textContent = String(x.message || x); err.hidden = false; }
      finally { const a = $('lOk'), b = $('lCree'); if (a) a.disabled = false; if (b) b.disabled = false; }
    };
    $('lOk').onclick = () => go(false); $('lCree').onclick = () => go(true);
    // V242 : mot de passe oublié → mail de réinitialisation (le lien ramène ici sur l'écran « Choisissez votre mot de passe »).
    $('lOubli').onclick = async () => {
      const e = $('lEmail').value.trim(), err = $('lErr');
      if (!e.includes('@')) { err.textContent = 'Écrivez d’abord votre e-mail dans la case ci-dessus.'; err.hidden = false; return; }
      $('lOubli').disabled = true;
      try {
        const r = await fetch(api.url + '/auth/v1/recover', { method: 'POST', headers: { apikey: api.cle, 'content-type': 'application/json' }, body: JSON.stringify({ email: e }) });
        if (!r.ok) { let j = null; try { j = await r.json(); } catch (_) {} throw new Error((j && (j.msg || j.message || j.error_description)) || ('Erreur ' + r.status)); }
        err.textContent = 'Si ce compte existe, un e-mail vient d’être envoyé (pensez à regarder les indésirables). Appuyez sur le lien qu’il contient.'; err.hidden = false;
      } catch (x) { err.textContent = String(x.message || x); err.hidden = false; }
      finally { const b = $('lOubli'); if (b) b.disabled = false; }
    };
    const s = $('lServeur'); if (s) s.onclick = ev => { ev.preventDefault(); globalThis.CPAccount?.storage?.removeItem('cp_config'); cfg = null; api = null; ecranConfiguration(); };
  }

  // V88 : « https://xxxx.supabase.co/rest/v1/ » ou adresse sans « https:// » → https://xxxx.supabase.co
  function normaliserServeur(u) {
    const t = String(u || '').trim(); if (!t) return '';
    try { const x = new URL(/^[a-z]+:\/\//i.test(t) ? t : 'https://' + t); if (/^[a-z0-9-]{3,63}\.supabase\.co$/i.test(x.hostname)) return 'https://' + x.hostname.toLowerCase(); } catch (_) {}
    return t.replace(/\/+$/, '');
  }
  window.__cpNormaliserServeur = normaliserServeur;
  // ---------- Données ----------
  // ---------- V146 : heures de désactivation (nuit) : le convoyeur choisit, rien n'est imposé ----------
  const minutesDe = t => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || '')); return m ? Math.min(23, +m[1]) * 60 + Math.min(59, +m[2]) : 0; };
  const lirePause = () => { const p = lireLocal('cp_pause', null) || {}; return { choix: p.choix === 'oui' || p.choix === 'non' ? p.choix : null, debut: p.debut || '19:00', fin: p.fin || '07:00' }; };
  function pauseActive(date) {
    const p = lirePause(); if (p.choix !== 'oui') return false;
    const h = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Europe/Paris' }).format(date || new Date());
    const now = minutesDe(h.replace('h', ':').replace(/^24/, '00')), d = minutesDe(p.debut), f = minutesDe(p.fin);
    if (d === f) return false; return d < f ? now >= d && now < f : now >= d || now < f;
  }
  function enregistrerPause(choix, debut, fin) {
    const p = { choix, debut: /^\d{1,2}:\d{2}$/.test(debut) ? debut : '19:00', fin: /^\d{1,2}:\d{2}$/.test(fin) ? fin : '07:00' }; ecrireLocal('cp_pause', p);
    try { if (window.CPNatif && window.CPNatif.reglerPause) window.CPNatif.reglerPause(JSON.stringify(p)); } catch (_) {}   // l'application Android arrête/reprend sa lecture
    return p;
  }
  // V149 : à chaque ouverture, le choix « heures de désactivation » enregistré est renvoyé à l'application Android (sinon elle garde 07h–20h par défaut et Hiflow ne se lit pas la nuit).
  setTimeout(() => { try { const p = lirePause(); if (p.choix) enregistrerPause(p.choix, p.debut, p.fin); } catch (_) {} }, 3000);
  function questionPause() {
    if (lirePause().choix || !$('feuille') || !api?.connecte) return;
    $('feuilleContenu').innerHTML = `<h3 style="margin:0 0 6px">Heures de désactivation la nuit ?</h3>
      <p class="doux">Pendant ces heures, la lecture des plateformes, la mise à jour des missions et l’envoi des alertes sont arrêtés. Tu pourras changer ce choix à tout moment dans Réglages.</p>
      <label for="pDeb">Arrêt à</label><input id="pDeb" type="time" value="19:00"><label for="pFin">Reprise à</label><input id="pFin" type="time" value="07:00">
      <div class="boutons" style="margin-top:12px"><button id="pOui">Oui, désactiver la nuit</button><button id="pNon" class="second">Non, toujours actif</button></div>`;
    $('feuille').hidden = false;
    $('pOui').onclick = () => { enregistrerPause('oui', $('pDeb').value, $('pFin').value); $('feuille').hidden = true; toast('Désactivation la nuit : activée'); };
    $('pNon').onclick = () => { enregistrerPause('non', '19:00', '07:00'); $('feuille').hidden = true; toast('Toujours actif'); };
  }

  // Les anciennes saisies locales ne remplacent jamais une ligne distante, même retirée.
  let revisionAnnulations = 0;
  async function synchroniserAnnulations(generation, revision) {
    const valide = () => api.connecte && generation === generationChargementMissions && revision === revisionAnnulations;
    let rows = await api.annulationsConvoyeur();
    if (!valide()) return;
    const local = lireLocal('cp_annul', {}) || {};
    const connus = new Set(rows.map(x => x.platform + '|' + x.external_id));
    let migration = false;
    for (const [cle, valeur] of Object.entries(local)) {
      if (!valide()) return;
      if (connus.has(cle) || !valeur) continue;
      const i = cle.indexOf('|');
      if (i <= 0 || i === cle.length - 1) continue;
      await api.enregistrerAnnulationConvoyeur(cle.slice(0,i), cle.slice(i+1), valeur, true);
      migration = true;
    }
    if (migration) rows = await api.annulationsConvoyeur();
    if (!valide()) return;
    const partage = {};
    for (const x of rows) if (x.active) partage[x.platform + '|' + x.external_id] = { at: x.annulee_le, pen: x.penalite };
    ecrireLocal('cp_annul', partage);
  }
  let generationChargementMissions = 0;
  // 27/12/2026 (Laurent : « la page bloque toujours quand on change de tâche ») : une relecture silencieuse qui ne
  // rapporte rien de neuf ne redessine plus la liste (au plus une fois toutes les 10 min pour les délais affichés).
  let missionsDessinees = '', suiteDessinee = '', dessineLe = 0;
  const empreinte = v => JSON.stringify(v, (k, x) => (k === 'last_seen_at' || k === 'updated_at' ? undefined : x));
  async function charger(silencieux, ouvertureAgenda = false) {
    if (!api?.connecte) return;
    if (silencieux && !ouvertureAgenda && pauseActive()) return;   // V146 : heures de désactivation
    const generation = ++generationChargementMissions;
    let preferencesRecues = false;
    try {
      // Start independent requests together, but never gate mission rendering on secondary data.
      const secondaires = Promise.allSettled([api.alertes(), api.reglages(), api.factures()]);
      let lectureComplete = false;
      if (ouvertureAgenda && typeof api.missionsPrioritaires === 'function') {
        api.missionsPrioritaires().then(rows => {
          if (lectureComplete || !api.connecte || generation !== generationChargementMissions || !rows.length) return;
          // Une lecture partielle ne supprime jamais les missions absentes de cette réponse.
          const cle = m => JSON.stringify([m.platform, String(m.external_id), m.kind]);
          const fusion = new Map(etat.missions.map(m => [cle(m), m]));
          for (const m of rows) fusion.set(cle(m), m);
          etat.missions = normaliserAdresses(window.CPFiltres.francais(deLEdition([...fusion.values()])));
          rafraichirLectureMissions(true, true);
          ouvrirMissionDemandee();
        }).catch(e => console.warn('Lecture prioritaire indisponible', e.message));
      }
      const missions = await api.missions();
      lectureComplete = true;
      if (!api.connecte || generation !== generationChargementMissions) return;
      const lu = empreinte(missions);
      const pareil = !!silencieux && !etat.erreur && lu === missionsDessinees && Date.now() - dessineLe < 600000;
      // Render and persist missions as soon as the core response is available; geography and diagnostics follow.
      etat.missions = normaliserAdresses(window.CPFiltres.francais(deLEdition(missions)));
      etat.chargeLe = new Date().toISOString();
      etat.erreur = '';
      if (!pareil) {
        ecrireLocal('cp_cache', { missions: etat.missions, alertes: etat.alertes, reglages: etat.reglages, chargeLe: etat.chargeLe, factures: etat.factures });
        rafraichirLectureMissions(true, !silencieux);
      }
      ouvrirMissionDemandee();
      const [a,r,f] = await secondaires;
      if (!api.connecte || generation !== generationChargementMissions) return;
      const alertes = a.status === 'fulfilled' ? a.value : etat.alertes;
      const reglagesServeur = r.status === 'fulfilled' ? r.value : null;
      if (r.status === 'fulfilled') {
        if (synchroniserReglages(reglagesServeur)) {
          Object.assign(etat, lireLocal('cp_preferences', {})); etat.posMax = Number(etat.posMax) || 0;
          suiteDessinee = ''; missionsDessinees = '';
          preferencesRecues = true;
        }
        // Seulement si cet appareil a des filtres (les siens ou ceux du compte) : sinon on effacerait ceux du serveur.
        if (lireLocal('cp_preferences', null)) syncFiltresAlertes();
      }
      transportsSync()?.synchroniser().catch(e => console.warn('Transports enregistrés indisponibles', e.message));
      // Preserve the exact home address from this device when an older/incomplete server row omits it.
      // An explicit local clear removes cp_domicile_exact, so it cannot resurrect a deleted address.
      const domicileExactLocal = lireLocal('cp_domicile_exact', null);
      const reglages = reglagesServeur
        ? { ...reglagesServeur, domicile_exact: reglagesServeur.domicile_exact || domicileExactLocal || null }
        : (etat.reglages ? { ...etat.reglages, domicile_exact: etat.reglages.domicile_exact || domicileExactLocal || null } : null);
      const factures = f.status === 'fulfilled' ? f.value : null;
      etat.facturesServeur = factures !== null; if (factures) etat.factures = factures;
      let sources = null;
      try { sources = await api.sourcesEtat(); } catch (_) {}   // V114
      if (!api.connecte || generation !== generationChargementMissions) return;
      etat.sources = sources;
      try { await synchroniserAnnulations(generation, revisionAnnulations); } catch (e) { console.warn('Synchronisation annulations indisponible', e.message); }
      if (!api.connecte || generation !== generationChargementMissions) return;
      const alertesNouv = seulesNouvelles(alertes);
      const avant = new Set(etat.alertes.map(a => a.id));
      const nouvelles = alertesNouv.filter(a => !a.lue && !avant.has(a.id));
      Object.assign(etat, { missions: normaliserAdresses(window.CPFiltres.francais(deLEdition(missions))), alertes: alertesNouv, reglages, chargeLe: new Date().toISOString(), erreur: '' });
      // Resolve countries for alerts before their first rendering or local notification.
      await Promise.allSettled([
        G.chargerCommunesFrance(u=>fetch(u)),
        G.chargerAliasesCommunes(u=>fetch(u)),
        G.chargerAdressesHomonymes?.(u=>fetch(u))
      ]);
      if (!api.connecte || generation !== generationChargementMissions) return;
      const alertMissions = [...new Set(alertesNouv.map(a=>missionDeAlerte(a) || missionDepuisTexteAlerte(a.message)?.mission).filter(Boolean))];
      await Promise.allSettled(alertMissions.flatMap(m=>['origin','destination'].map(cote=>G.chargerPaysEuropeMission(m,cote,u=>fetch(u)))));
      // 28/12/2026 (Laurent : « ça devrait être vérifié ») : pays des villes étrangères résolu avant le premier affichage.
      await Promise.allSettled((etat.missions || []).flatMap(m=>['origin','destination'].filter(cote=>G.paysMissionIncertain?.(m,cote)).map(cote=>G.chargerPaysEuropeMission(m,cote,u=>fetch(u)))));
      if (!api.connecte || generation !== generationChargementMissions) return;
      actualiserSuiviApresSynchro();
      const suite = empreinte([etat.alertes, etat.reglages, etat.factures]);
      const identique = pareil && suite === suiteDessinee && !preferencesRecues;
      if (!identique) ecrireLocal('cp_cache', { missions: etat.missions, alertes: etat.alertes, reglages: etat.reglages, chargeLe: etat.chargeLe, factures: etat.factures });
      if (etat.chargeLeDejaVu && nouvelles.length && !pauseActive()) notifier(alertesVisibles(nouvelles));
      // V233 : à chaque ouverture / retour au premier plan, on réexamine les alertes non lues de moins de 6 h (une alerte arrivée écran éteint n'était montrée qu'en petite notification)
      if (!pauseActive()) alerteRetour(alertesVisibles(alertesNouv).filter(a => { if (a.lue) return false; const d = Date.parse(a.created_at || a.cree_le || a.date || ''); return !Number.isFinite(d) || Date.now() - d < 6 * 3600000; }));
      etat.chargeLeDejaVu = true;
      if (!silencieux) toast('Missions à jour');
      missionsDessinees = lu; suiteDessinee = suite;
      if (identique) { majPastille(); return; }
      dessineLe = Date.now();
      if (preferencesRecues) afficher();
    } catch (e) {
      if (generation !== generationChargementMissions) return;
      etat.erreur = String(e.message || e); majPastille();
      if (!api.connecte) return verrouillerEcran();
      if (!silencieux) toast('Hors connexion : dernières données affichées');
    }
    rafraichirLectureMissions(true, !silencieux); ouvrirMissionDemandee();
  }
  // Notification tant que l'application est ouverte ou en arrière-plan récent. Les notifications
  // application fermée demandent l'envoi « push » (étape suivante, côté serveur).
  // V160 : réglages « notifications » et « son » de cet appareil (aussi transmis à l'application Android et au service de notifications).
  function prefNotif() { const l = lireLocal('cp_notif', null) || {}; return { on: l.on !== false, son: l.son !== false }; }
  function appliquerPrefsNotif(p) {
    ecrireLocal('cp_notif', p);
    try { if (window.CPNatif && window.CPNatif.reglerNotifs) window.CPNatif.reglerNotifs(JSON.stringify(p)); } catch (_) {}
    try { if ('caches' in window) caches.open('cp-prefs').then(c => c.put(new URL('prefs-notif', document.baseURI).href, new Response(JSON.stringify(p)))).catch(() => {}); } catch (_) {}
  }
  function brancherPrefsNotif() {
    const a = $('nPrefOn'), s = $('nPrefSon'); if (!a || !s) return; const p = prefNotif(); a.checked = p.on; s.checked = p.son; s.disabled = !p.on; appliquerPrefsNotif(p);
    a.onchange = async () => {
      const q = { on: a.checked, son: s.checked }; appliquerPrefsNotif(q); s.disabled = !q.on;
      if (!q.on) { try { const reg = await navigator.serviceWorker?.getRegistration(); const sub = reg && await reg.pushManager.getSubscription(); if (sub) { await api.desabonnerPush(sub.endpoint); await sub.unsubscribe(); } } catch (_) {} toast('Notifications coupées sur cet appareil'); etatNotifications(); }
      else { toast('Notifications activées'); try { await activerNotifications(); } catch (_) {} }
    };
    s.onchange = () => { appliquerPrefsNotif({ on: a.checked, son: s.checked }); toast(s.checked ? 'Son et vibration activés' : 'Notifications sans son ni vibration'); };
  }
  // V229 : GROSSE ALERTE quand une nouvelle mission te ramène vers ton domicile pendant une mission commencée (règles de l'onglet Retours).
  const missionEnCours = () => {
    const suivi=lireLocal(SUIVI_CONVOYAGE_KEY,{});
    return etat.missions.find(m=>{
      if(m.kind!=='acceptee'||['annulee','terminee','cancelled','canceled','completed'].includes(m.status))return false;
      const key=missionTiming(m).key;
      return suivi[key]?.status==='en_route'&&!arriveeGps(key);
    })||null;
  };
  const retourVus = new Set(lireLocal('cp_retour_vus', []));   // V233 : mémorisé, pour ne jamais perdre ni répéter une alerte de retour
  const memoRetourVus = () => ecrireLocal('cp_retour_vus', [...retourVus].slice(-200));
  function alerteRetour(nouvelles) {
    try {
      const src = missionEnCours(); if (!src || !RT.domicile(etat.reglages)) return;
      const acceptees = planningMissions().filter(x => x.kind === 'acceptee'), jP = ms => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' }).format(new Date(ms));
      const trouves = [];
      for (const al of nouvelles) {
        const c = missionDeAlerte(al); if (!c || c.kind === 'acceptee' || retourVus.has(RT.cle(c))) continue;
        const res = avecLiaisons(()=>RT.retours(missionAvecHoraires(missionForPlanning(src)), [missionAvecHoraires(c)], etat.reglages, { acceptees }));
        const z = res.compatibles.find(x => RT.cle(x.mission) === RT.cle(c) && Number.isFinite(x.rapprocheKm) && x.rapprocheKm > 0 && !(res.finSource && x.arrivee != null && jP(x.arrivee) !== jP(res.finSource.t)));
        if (z) trouves.push({ c, z });
      }
      if (!trouves.length) return;
      trouves.sort((a, b) => b.z.rapprocheKm - a.z.rapprocheKm);
      for (const x of trouves) retourVus.add(RT.cle(x.c));
      memoRetourVus();
      grosseAlerteRetour(trouves);
    } catch (_) {}
  }
  function grosseAlerteRetour(liste) {
    const ancien = document.getElementById('cpRetourAlerte'); if (ancien) ancien.remove();
    const d = document.createElement('div'); d.id = 'cpRetourAlerte'; d.setAttribute('role', 'alertdialog');
    const carte = (e, k) => { const c = e.c, z = e.z, nom = PLATS[c.platform] || c.platform;
      const lien = c.detail_url && /^https:\/\//.test(c.detail_url) ? c.detail_url : LIENS[c.platform];
      const href = lienAppliAutre(c.platform, lien) || lien || '#';
      const net = ''; // Pas de net affiché sans coût total des transports vérifié.
      return '<div class="rcCarte" style="' + (k ? 'border-top:3px dashed #16a34a;margin-top:14px;padding-top:12px' : '') + '"><div class="rcPlat">' + esc(nom) + '</div><div class="rcTrajet">' + esc(c.from_city || '?') + ' → ' + esc(c.to_city || '?') + '</div><div class="rcPrix">' + (c.fee !== null && c.fee !== undefined ? esc(euros(c.fee)) : '—') + (net ? ' · ' + esc(net) : '') + '</div><div class="rcInfo">Te rapproche de ' + Math.round(z.rapprocheKm) + ' km · il resterait ' + Math.round(z.retourDomicileKm || 0) + ' km jusqu’à chez toi</div><button class="rcVoir" data-k="' + k + '">👁️ Voir la mission</button><a class="rcLien" href="' + esc(href) + '" target="_blank" rel="noopener"><button class="rcPf">➡️ Aller sur ' + esc(nom) + '</button></a></div>'; };
    d.innerHTML = '<div class="rcBoite" style="max-height:94vh;overflow-y:auto"><div class="rcTitre">🏠 RETOUR VERS TON DOMICILE</div><div class="rcSous">' + (liste.length > 1 ? liste.length + ' nouvelles missions' : 'Nouvelle mission') + ' pendant ta mission en cours</div>' + liste.map(carte).join('') + '<button class="rcFermer" id="rcFermer">Ignorer</button></div>';
    document.body.appendChild(d);
    const fermer = () => { try { d.remove(); } catch (_) {} };
    for (const b of d.querySelectorAll('.rcVoir')) b.onclick = () => { fermer(); try { detail(liste[Number(b.dataset.k)].c); } catch (_) {} };
    document.getElementById('rcFermer').onclick = fermer;
    try { if (navigator.vibrate) navigator.vibrate([500, 200, 500, 200, 900]); } catch (_) {}
    try { const ac = new (window.AudioContext || window.webkitAudioContext)(); [0, 0.35, 0.7].forEach(s => { const o = ac.createOscillator(), g = ac.createGain(); o.connect(g); g.connect(ac.destination); o.frequency.value = 880; g.gain.value = 0.2; o.start(ac.currentTime + s); o.stop(ac.currentTime + s + 0.2); }); } catch (_) {}
    try { if (prefNotif().on && 'Notification' in window && Notification.permission === 'granted' && navigator.serviceWorker) navigator.serviceWorker.getRegistration().then(reg => { if (reg) reg.showNotification('🏠 Retour vers ton domicile', { body: liste.map(e => trajet(e.c)).join(' | '), icon: 'icones/icone-192.png', tag: 'retour-domicile', requireInteraction: true, vibrate: [500, 200, 500, 200, 900] }); }); } catch (_) {}
  }
  async function notifier(liste) {
    if (!liste.length) return;
    toast(messageAlerte(liste[0]));
    try {
      if (!prefNotif().on || !('Notification' in window) || Notification.permission !== 'granted') return;
      const reg = await navigator.serviceWorker?.getRegistration();
      for (const a of liste.slice(0, 3)) {
        const titre = ({ hausse_prix: 'Hausse de prix', mission_acceptee: 'Mission acceptée', mission_modifiee: 'Mission modifiée', mission_annulee: 'Mission annulée ?' })[a.type] || 'Nouvelle mission';
        if (reg) reg.showNotification(titre, { body: messageAlerte(a), icon: 'icones/icone-192.png', tag: 'cp-' + a.id, silent: !prefNotif().son }); else new Notification(titre, { body: messageAlerte(a), silent: !prefNotif().son });
      }
    } catch (_) {}
  }

  // ---------- V114 : pastille verte / orange / rouge en haut ----------

  function etatPlateformes() {
    if (pauseActive()) return { couleur: 'gris', resume: 'En pause : heures de désactivation (reprise à ' + lirePause().fin.replace(':', 'h') + ')', details: [] };   // V146 : la nuit choisie, pas une panne
    return window.CPEtat.etat(etat.sources, Date.now(), { horsConnexion: !!etat.erreur, plateformes: plateformesVisibles() });
  }
  // V152 : fenêtre d'alerte bien visible quand il faut se reconnecter manuellement sur le téléphone
  // (Otoqi, Pop Valet). V327 (29/11/2026) : DriiveMe puis Hiflow exclus — les deux ont désormais leur
  // propre robot Cloud Run et leur lecture native a été coupée (cf. PLATEFORMES_LECTURE_NATIVE_SUSPENDUES
  // dans plateformes.js), mais le téléphone continue d'écrire périodiquement un statut « pas connecté »
  // dans sources_etat sans rapport avec le vrai état du robot ; cette alerte poussait donc à tort à se
  // reconnecter manuellement depuis le téléphone, ce qui relancerait un second lecteur en parallèle du
  // robot (cause du blocage Cloudflare du 29/11/2026 sur DriiveMe). Retirer 'hiflow'/'conduisez' ou
  // 'driiveme' d'ici si on revient un jour à une lecture native pour l'une de ces plateformes.
  function alerteConnexion() {
    try {
      const lignes = (etat.sources || []).filter(s => plateformeVisible(s.platform) && /pop ?valet|otoqi/i.test(String(s.platform)) && s.ok === false && /connect|identifi|session|login/i.test(String(s.message || '')) && !/internet|réseau|reseau|serveur/i.test(String(s.message || '')));
      const ancienne = document.getElementById('alerteCo');
      if (!lignes.length || pauseActive()) { if (ancienne) ancienne.remove(); return; }
      if (ancienne || (window.__coSnooze && Date.now() < window.__coSnooze)) return;
      const noms = [...new Set(lignes.map(s => (/hiflow/i.test(String(s.platform)) ? 'Hiflow' : /otoqi/i.test(String(s.platform)) ? 'Otoqi' : /pop ?valet/i.test(String(s.platform)) ? 'Pop Valet' : 'DriiveMe')))];
      const d = document.createElement('div'); d.id = 'alerteCo';
      d.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.78);display:flex;align-items:center;justify-content:center;padding:16px';
      d.innerHTML = '<div style="background:#fff;color:#111;border:4px solid #d32f2f;border-radius:16px;padding:20px;max-width:420px;width:100%;box-shadow:0 10px 40px rgba(0,0,0,.5)">' +
        '<div style="font-size:26px;font-weight:800;color:#d32f2f;margin-bottom:8px">⚠ Reconnexion nécessaire</div>' +
        '<p style="font-size:17px;line-height:1.4;margin:0 0 14px">' + noms.map(n => '<b>' + n + '</b>').join(' et ') + (noms.length > 1 ? ' ne sont plus connectés' : ' n’est plus connecté') + ' : <b>aucune mission n’est lue</b> tant que tu ne te reconnectes pas.</p>' +
        noms.map(n => (n === 'Otoqi' || n === 'Pop Valet') ? '<p style="font-size:16px;margin:0 0 10px;padding:12px;border-radius:12px;background:#fdecea">Ouvre l’application <b>' + n + '</b> sur le téléphone et reconnecte-toi.</p>' : '<button type="button" data-co="' + n + '" style="display:block;width:100%;margin:0 0 10px;padding:16px;font-size:18px;font-weight:700;border:0;border-radius:12px;background:#d32f2f;color:#fff">Me reconnecter à ' + n + '</button>').join('') +
        '<button type="button" id="coPlusTard" style="display:block;width:100%;padding:12px;font-size:15px;border:1px solid #999;border-radius:12px;background:#fff;color:#333">Plus tard (rappel dans 10 min)</button></div>';
      document.body.appendChild(d);
      try { if (navigator.vibrate) navigator.vibrate([300, 150, 300]); } catch (_) {}
      d.querySelectorAll('[data-co]').forEach(b => b.addEventListener('click', () => {
        const n = b.getAttribute('data-co'); let ok = false;
        try { if (window.CPNatif && window.CPNatif.ouvrirConnexion) ok = window.CPNatif.ouvrirConnexion(n) === 'ok'; } catch (_) {}
        if (!ok) window.open(n === 'Hiflow' ? 'https://www.hiflow.com' : 'https://www.driiveme.com', '_blank');
        window.__coSnooze = Date.now() + 3 * 60000; d.remove();
      }));
      d.querySelector('#coPlusTard').addEventListener('click', () => { window.__coSnooze = Date.now() + 10 * 60000; d.remove(); });
    } catch (_) {}
  }
  setInterval(() => { try { alerteConnexion(); } catch (_) {} }, 60000);
  function majPastille() {
    const b = $('pastille'); if (!b) return; const e = etatPlateformes();
    b.hidden = false; b.className = 'pastille ' + e.couleur; b.setAttribute('aria-label', 'État des plateformes : ' + e.resume); b.title = e.resume; alerteConnexion();
  }
  function feuilleEtat() {
    const e = etatPlateformes();
    $('feuilleContenu').innerHTML = `<h3 style="margin:0 0 6px">État des plateformes</h3><div class="ligneEtat" style="border:0"><span class="pt ${e.couleur}"></span><div><b>${esc(e.resume)}</b></div></div>` +
      e.details.map(d => `<div class="ligneEtat"><span class="pt ${d.couleur}"></span><div><b>${esc(PLATS[d.platform] || d.platform)}</b><div class="doux">${esc(d.texte)}</div></div></div>`).join('') +
      `<p class="doux" style="margin-top:10px">Vert : lecture récente. Orange : lecture ralentie ou en pause. Rouge : pas de lecture depuis longtemps ou extension éteinte. Gris : état inconnu.</p>`;
    $('feuille').hidden = false; $('feuille').querySelector('.feuilleBoite').scrollTop = 0;
  }
  // ---------- Affichage ----------
  // Preserve the visible mission by stable identity, not its changing list index.
  function ancreLectureMissions() {
    if (etat.onglet !== 'missions' || !$('liste')) return [];
    // Sticky header and fixed navigation hide part of the viewport.
    const header = typeof document !== 'undefined' ? document.querySelector('.barre') : null;
    const nav = $('onglets');
    const top = Math.max(0, header?.getBoundingClientRect().bottom || 0);
    const navTop = nav && !nav.hidden ? nav.getBoundingClientRect().top : window.innerHeight;
    const bottom = navTop > top ? Math.min(window.innerHeight, navTop) : window.innerHeight;
    return Array.from($('liste').querySelectorAll('.mission[data-i]')).map(el => {
      const m = listeAffichee[Number(el.dataset.i)], rect = el.getBoundingClientRect();
      return m && m.external_id != null && rect.height > 0 && rect.bottom > top && rect.top < bottom
        ? {key: JSON.stringify([m.platform,m.external_id,m.kind]), top:rect.top} : null;
    }).filter(Boolean);
  }
  function restaurerLectureMissions(ancres) {
    if (!ancres.length || !$('liste') || etat.onglet !== 'missions') return;
    const cartes = new Map(Array.from($('liste').querySelectorAll('.mission[data-i]')).map(el => {
      const m = listeAffichee[Number(el.dataset.i)];
      return m && m.external_id != null ? [JSON.stringify([m.platform,m.external_id,m.kind]),el] : ['',el];
    }));
    for (const a of ancres) {
      const el = cartes.get(a.key);
      if (!el || !el.getBoundingClientRect().height) continue;
      const delta = el.getBoundingClientRect().top - a.top;
      if (Math.abs(delta) > 0.5) window.scrollBy({top:delta,behavior:'instant'});
      break;
    }
  }
  // One path for every background list refresh, including asynchronous geography.
  let rafraichissementLectureTimer = null, rafraichissementLectureComplet = false;
  let rafraichissementLectureDiffere = false, rafraichissementLectureManuel = false;
  const DELAI_LECTURE_APRES_DEFILEMENT = 10000;
  const reprendreLectureApresFermeture = () => {
    if (!rafraichissementLectureDiffere || $('feuille')?.hidden === false) return;
    rafraichissementLectureDiffere = false;
    rafraichirLectureMissions(rafraichissementLectureComplet);
  };
  if (typeof MutationObserver === 'function' && $('feuille')) new MutationObserver(reprendreLectureApresFermeture).observe($('feuille'), {attributes:true,attributeFilter:['hidden']});
  function rafraichirLectureMissions(complet = false, manuel = false) {
    rafraichissementLectureComplet ||= complet;
    rafraichissementLectureManuel ||= manuel;
    if ($('feuille')?.hidden === false) { rafraichissementLectureDiffere = true; return; }
    if (etat.onglet !== 'missions' || !$('liste')) { const entier = rafraichissementLectureComplet; rafraichissementLectureComplet = false; rafraichissementLectureManuel = false; if (entier) afficher(); return; }
    if (rafraichissementLectureTimer !== null) clearTimeout(rafraichissementLectureTimer);
    const executer = () => {
      rafraichissementLectureTimer = null;
      if (etat.onglet !== 'missions' || !$('liste')) { rafraichissementLectureComplet = false; rafraichissementLectureManuel = false; return; }
      if ($('feuille')?.hidden === false) { rafraichissementLectureDiffere = true; return; }
      const delai = rafraichissementLectureManuel || !$('liste').querySelector('.mission')
        ? 250 : DELAI_LECTURE_APRES_DEFILEMENT;
      const attente = delai - (performance.now() - dernierDefilement);
      if (attente > 0) {
        rafraichissementLectureTimer = setTimeout(executer, attente); return;
      }
      const ancres = ancreLectureMissions(), entier = rafraichissementLectureComplet;
      rafraichissementLectureComplet = false;
      rafraichissementLectureManuel = false;
      if (entier) {
        // Refresh counters without replacing the entire mission screen or its filters.
        majPastille();
        const nonLues = alertesVisibles().filter(a => !a.lue).length;
        const badge = $('badge');
        if (badge) { badge.hidden = !nonLues; badge.textContent = nonLues > 99 ? '99+' : nonLues; }
        const titre = $('sousTitre');
        if (titre) titre.textContent = 'Missions disponibles' + (etat.chargeLe ? ' · mis à jour ' + heure(etat.chargeLe) : '');
        const dispo = etat.missions.filter(estDisponible).filter(m => !FI.deliveryCarNonRevue(m,deliveryCarSource()));
        for (const bouton of document.querySelectorAll('[data-filtre]')) {
          const p = bouton.dataset.filtre;
          const label = p === 'acceptees' ? '✅ Acceptées ' + listeDevis('acceptees').length : p === 'devis' ? '📝 Devis envoyés ' + listeDevis('devis').length : (p === 'toutes' ? 'Toutes' : (PLATS[p] || p)) + ' ' + (p === 'toutes' ? dispo.length : dispo.filter(m => m.platform === p).length);
          if (bouton.textContent !== label) bouton.textContent = label;
        }
      }
      listeMissions(true);
      restaurerLectureMissions(ancres);
    };
    executer();
  }
  function afficher() {
    if (window.CPPh) window.CPPh('affichage de l’onglet ' + etat.onglet);
    // Native browser anchoring must not compete with our stable mission identity anchor.
    document.documentElement.style.overflowAnchor = etat.onglet === 'missions' ? 'none' : '';
    $('onglets').hidden = false; $('actualiser').hidden = false; majPastille();
    const nonLues = alertesVisibles().filter(a => !a.lue).length; const b = $('badge'); b.hidden = !nonLues; b.textContent = nonLues > 99 ? '99+' : nonLues;
    for (const x of document.querySelectorAll('#onglets button')) x.classList.toggle('actif', x.dataset.onglet === etat.onglet);
    const titres = { missions: 'Missions disponibles', agenda: 'Agenda — missions acceptées', planning: 'Multi Jours', factures: 'Factures validées et bénéfice', alertes: 'Alertes', reglages: 'Réglages' };
    $('sousTitre').textContent = titres[etat.onglet] + (etat.chargeLe ? ' · mis à jour ' + heure(etat.chargeLe) : '');
    $('ecran').dataset.vue = etat.onglet;   // V122 : habillage propre à chaque écran (couleurs de fond, polices)
    ({ missions: vueMissions, agenda: vueAgenda, planning: vuePlanning, factures: vueFactures, alertes: vueAlertes, reglages: vueReglages })[etat.onglet]();
  }
  // V89 : la ville est TOUJOURS suivie de son département : « Valence (26) » (département de la plateforme, sinon code postal, sinon ville connue).
  function lieu(m, cote) {
    const pre = cote === 'origin' ? 'from' : 'to';
    const raw = m[pre + '_city'] || m[cote]?.city;
    if (!raw) return '?';
    const pays = G.paysMission(m, cote);
    if (pays && pays !== 'FR') return libelleVilleEtrangere(G.trouverVilleEurope(raw,pays)?.nom || raw,pays);
    const d = G.departementMission(m, cote);
    const v = String(raw).replace(/\s*\((?:\d{2,3}|2[AB]|[A-Z]{2})\)\s*$/i, '').trim();
    return d ? v + ' (' + d + ')' : v;
  }
  const trajet = m => lieu(m, 'origin') + ' → ' + lieu(m, 'destination');
  // V75 : mode confidentiel Hiflow → l'adresse exacte est volontairement restée sur l'ordinateur.
  const LOCAL = 'Adresse exacte sur ton ordinateur (mode confidentiel Hiflow)';
  // V138 : cherche (une seule fois par adresse) le point GPS des adresses connues ; échec → on réessaie dans 1 jour ; sans point exact, la ville (puis le département) sert de repère, marqué « approximatif ».
  const gpsMem = lireLocal('cp_gps', {}) || {}; Object.assign(G.POINTS, gpsMem.pts || {}); gpsMem.pts = gpsMem.pts || {}; gpsMem.rate = gpsMem.rate || {};
  let gpsOccupe = false, gpsTimer = null;
  function planifierGps() { if (gpsTimer || gpsOccupe) return; gpsTimer = setTimeout(async () => { gpsTimer = null; gpsOccupe = true; let n = 0, nb = 0;
    try { for (const m of etat.missions.slice(0, 400)) for (const cote of ['origin', 'destination']) { if (nb >= 25) break; const cle = G.cleAdresse(m, cote); if (!cle || G.POINTS[cle] || (gpsMem.rate[cle] && Date.now() - gpsMem.rate[cle] < 864e5)) continue; const c0 = m[cote]; if (c0 && Number.isFinite(Number(c0.lat)) && Number(c0.lat) !== 0) continue; nb++;
      try { const r = await G.chercherPoint(m, cote, u => fetch(u)); if (r && r.trouve) { const resolvedKey = r.cle || cle;
          G.POINTS[resolvedKey] = r.point; gpsMem.pts[resolvedKey] = r.point; n++; } else gpsMem.rate[cle] = Date.now(); } catch (_) { gpsMem.rate[cle] = Date.now(); } }
    } finally { gpsOccupe = false; ecrireLocal('cp_gps', gpsMem); if (n) rafraichirLectureMissions(); } }, 1500); }
  const mentionGps = (m, cote) => { const c = G.coordonnees(m, cote); const t = !c ? ['⚠️', 'aucun point GPS (lieu inconnu)'] : c.precision === 'gps' ? ['📍', 'point GPS exact (donné par la plateforme)'] : c.precision === 'adresse' ? ['📍', 'point GPS de l’adresse (vérifié)'] : c.precision === 'rue' ? ['📍', 'point GPS de la rue (vérifié)'] : c.precision === 'ville' ? ['📌', 'approximatif : centre de la ville'] : ['📌', 'approximatif : centre du département']; return `<span class="doux gpsInfo">${t[0]} ${esc(t[1])}</span>`; };
  // V138 : fenêtre « trajet à vol d'oiseau » : schéma départ → arrivée (sans fond de carte, rien n'est téléchargé), distance à vol d'oiseau et route estimée.
  // Lieu envoyé au calcul d'itinéraire : le point GPS ; à défaut, l'adresse AVEC code postal ou département.
  // Un nom de commune seul est ambigu (« La Terrasse » existe aussi hors d'Isère).
  function lieuRoute(m, cote, p) {
    if (p && p.precision !== 'departement') return { lat: p.lat, lng: p.lng };
    const x = m[cote] || {}, pre = cote === 'origin' ? 'from' : 'to', ville = m[pre + '_city'] || x.city || '';
    const cp = x.postal_code || x.postcode, dep = m[pre + '_department'];
    return [x.street || x.address || m[cote + '_address'], [cp, ville].filter(Boolean).join(' ') + (!cp && dep ? ' (' + dep + ')' : ''), 'France'].filter(Boolean).join(', ');
  }
  function popupVol(m) {
    const tP = performance.now();
    const ancien = document.getElementById('popVol'); if (ancien) ancien.remove();
    const d = document.createElement('div'); d.id = 'popVol'; d.className = 'popVol'; d.setAttribute('role', 'dialog');
    document.body.appendChild(d); d.onclick = ev => { if (ev.target === d || ev.target.id === 'popVolX') d.remove(); };
    const W = 320, H = 260, px = (p, z) => { const n = 256 * 2 ** z, r = p.lat * Math.PI / 180; return [(p.lng + 180) / 360 * n, (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n]; };
    const ap = p => p.precision === 'gps' || p.precision === 'adresse' || p.precision === 'rue' ? 'point précis' : p.precision === 'ville' ? 'centre de la commune (approximatif)' : 'centre du département (approximatif)';
    // Carte OpenStreetMap (gratuite) : vignettes 256 px calculées ici, sans bibliothèque ; le zoom est choisi pour que tout le tracé tienne.
    const dessiner = (a, b, routes) => {
      if (window.CPPh) window.CPPh('dessin de la carte');
      const maigre = c => { const n = c.length, p = Math.ceil(n / 400); return p > 1 ? c.filter((_, i) => i % p === 0 || i === n - 1) : c; };
      const lignes = routes.filter(r => r.coords && r.coords.length > 1).map(r => Object.assign({}, r, { coords: maigre(r.coords) })), pts = lignes.length ? [].concat(...lignes.map(r => r.coords)) : [[a.lng, a.lat], [b.lng, b.lat]];
      let z = 14; for (; z > 2; z--) { const P = pts.map(q => px({ lng: q[0], lat: q[1] }, z)), xs = P.map(q => q[0]), ys = P.map(q => q[1]); if (Math.max(...xs) - Math.min(...xs) <= W * 0.8 && Math.max(...ys) - Math.min(...ys) <= H * 0.8) break; }
      const P = pts.map(q => px({ lng: q[0], lat: q[1] }, z)), xs = P.map(q => q[0]), ys = P.map(q => q[1]), ox = (Math.min(...xs) + Math.max(...xs)) / 2 - W / 2, oy = (Math.min(...ys) + Math.max(...ys)) / 2 - H / 2, N = 2 ** z;
      let tuiles = ''; for (let tx = Math.floor(ox / 256); tx <= Math.floor((ox + W) / 256); tx++) for (let ty = Math.floor(oy / 256); ty <= Math.floor((oy + H) / 256); ty++) if (ty >= 0 && ty < N) tuiles += `<img alt="" decoding="async" loading="lazy" referrerpolicy="origin" src="https://tile.openstreetmap.org/${z}/${((tx % N) + N) % N}/${ty}.png" style="position:absolute;left:${Math.round(tx * 256 - ox)}px;top:${Math.round(ty * 256 - oy)}px;width:256px;height:256px">`;
      const A = px(a, z), B = px(b, z), pl = (co, coul, dash, ep) => `<polyline points="${co.map(q => { const t = px({ lng: q[0], lat: q[1] }, z); return (t[0] - ox).toFixed(1) + ',' + (t[1] - oy).toFixed(1); }).join(' ')}" fill="none" stroke="${coul}" stroke-width="${ep}" stroke-linejoin="round" stroke-linecap="round"${dash ? ' stroke-dasharray="9 6"' : ''}/>`;
      const traces = lignes.length ? lignes.map(r => pl(r.coords, r.couleur, r.pointille, r.ep)).join('') : pl([[a.lng, a.lat], [b.lng, b.lat]], '#1d4ed8', true, 4);
      return `<div class="carteVol" style="position:relative;width:${W}px;max-width:100%;height:${H}px;overflow:hidden;border-radius:10px;background:var(--accentDoux);margin:0 auto">${tuiles}<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="position:absolute;left:0;top:0" role="img" aria-label="Trajet">${traces}<circle cx="${A[0] - ox}" cy="${A[1] - oy}" r="8" fill="#16a34a" stroke="#fff" stroke-width="2"/><circle cx="${B[0] - ox}" cy="${B[1] - oy}" r="8" fill="#dc2626" stroke="#fff" stroke-width="2"/></svg><span style="position:absolute;right:3px;bottom:2px;font-size:10px;background:rgba(255,255,255,.8);color:#333;padding:0 4px;border-radius:3px">© OpenStreetMap</span></div>`;
    };
    // Itinéraires gratuits (OpenStreetMap) : Valhalla (FOSSGIS) sait éviter les péages (use_tolls 0) ou les accepter (1) ; OSRM sert de secours pour le trajet « avec péages ».
    const decoder = (enc, prec) => { const out = []; let i = 0, lat = 0, lng = 0; while (i < enc.length) { for (const k of [0, 1]) { let r = 0, sh = 0, c; do { c = enc.charCodeAt(i++) - 63; r |= (c & 31) << sh; sh += 5; } while (c >= 32); const v = (r & 1) ? ~(r >> 1) : (r >> 1); if (k === 0) lat += v; else lng += v; } out.push([lng / 10 ** prec, lat / 10 ** prec]); } return out; };
    const fetchT = (u, o) => { const c = new AbortController(), t = setTimeout(() => c.abort(), 20000); return fetch(u, Object.assign({}, o, { signal: c.signal })).finally(() => clearTimeout(t)); };
    const valhalla = async (a, b, peages) => { let fin = null; if (peages) { const ck = [a.lat, a.lng, b.lat, b.lng].map(n => Number(n).toFixed(3)).join('|'); (window.CPValP = window.CPValP || {})[ck] = new Promise(o => { fin = o; }); setTimeout(() => { if (fin) fin(null); }, 30000); } try { const r = await fetchT('https://valhalla1.openstreetmap.de/route', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ locations: [{ lat: a.lat, lon: a.lng }, { lat: b.lat, lon: b.lng }], costing: 'auto', costing_options: { auto: { use_tolls: peages ? 1 : 0 } }, directions_options: { units: 'kilometers' } }) }); const j = r.ok ? await r.json() : null, t = j && j.trip; if (fin) fin(j); return t && t.legs && t.legs[0] && t.legs[0].shape ? { coords: decoder(t.legs[0].shape, 6), km: t.summary.length, h: t.summary.time / 3600, peageKm: Array.isArray(t.legs[0].maneuvers) ? t.legs[0].maneuvers.reduce((s, x) => s + (x && x.toll ? Number(x.length) || 0 : 0), 0) : null } : null; } catch (_) { if (fin) fin(null); return null; } };
    const osrm = async (a, b) => { try { const r = await fetchT('https://router.project-osrm.org/route/v1/driving/' + a.lng + ',' + a.lat + ';' + b.lng + ',' + b.lat + '?overview=simplified&geometries=geojson'); const j = r.ok ? await r.json() : null, rt = j && j.code === 'Ok' && j.routes && j.routes[0]; return rt && rt.geometry && rt.geometry.coordinates.length > 1 ? { coords: rt.geometry.coordinates, km: rt.distance / 1000, h: rt.duration / 3600 } : null; } catch (_) { return null; } };
    const itineraire = async (a, b, sansPeage) => sansPeage ? valhalla(a, b, false) : ((await valhalla(a, b, true)) || (await osrm(a, b)));
    const rendre = async () => {
      if (window.CPT) window.CPT('points GPS', tP);
      const a = G.coordonnees(m, 'origin'), b = G.coordonnees(m, 'destination');
      const cadre = (carte, bas) => `<div class="popVolBoite"><button class="icone" id="popVolX" aria-label="Fermer">✕</button><h3>🗺️ Visualisation trajet estimé</h3>${carte}<p class="doux">🟢 ${esc(m.from_city || 'Départ')} → 🔴 ${esc(m.to_city || 'Arrivée')}</p>${bas}</div>`;
      if (!a || !b) { d.innerHTML = '<div class="popVolBoite"><button class="icone" id="popVolX" aria-label="Fermer">✕</button><h3>🗺️ Visualisation trajet estimé</h3><p>Départ ou arrivée non localisable : pas de carte possible.</p></div>'; return; }
      d.dataset.pts = [a.lat, a.lng, b.lat, b.lng].join(',');
      d.dataset.lieux = JSON.stringify([lieuRoute(m, 'origin', a), lieuRoute(m, 'destination', b)]);
      if (m.vehicle) d.dataset.veh = JSON.stringify(m.vehicle);   // V249 : points du trajet pour le calcul automatique du péage
      const pts = `<p class="doux">🟢 Départ : ${esc(ap(a))} · 🔴 Arrivée : ${esc(ap(b))}.</p>`;
      d.innerHTML = cadre(dessiner(a, b, []), '<p>Calcul des deux trajets en cours…</p>' + pts);
      if (window.CPPh) window.CPPh('attente des itinéraires');
      const tI = performance.now();
      const [avec, sans] = await Promise.all([itineraire(a, b, false), itineraire(a, b, true)]);
      if (window.CPT) window.CPT('itinéraires', tI);
      if (window.CPPh) window.CPPh('affichage des résultats');
      if (!document.getElementById('popVol')) return;
      const meme = avec && sans && Math.abs(avec.km - sans.km) < 1;
      const ligne = (ico, nom, r) => r ? `<p>${ico} <b>${nom} : ≈ ${esc(Math.round(r.km))} km</b> · ≈ ${esc(duree(r.h))} en voiture, sans pause</p>` : `<p>${ico} ${nom} : indisponible : le service gratuit de calcul n’a pas répondu depuis ce téléphone</p>`;
      let bas;
      if (meme) bas = ligne('🛣️', 'Trajet (aucun péage sur le parcours le plus rapide)', avec);
      else bas = ligne('🛣️', 'Avec péages (autoroutes autorisées)', avec) + ligne('🟢', 'Sans péage', sans);
      // V142 : péage estimé, par catégorie de véhicule (kilomètres à péage lus dans l'itinéraire « avec péages »).
      const kmP = avec && !meme ? avec.peageKm : (meme ? 0 : null);
      const calcP = typeof CALC !== 'undefined' ? CALC : (typeof window !== 'undefined' ? window.CPCalc : null), tarifs = kmP != null && calcP && calcP.estimerPeage ? calcP.estimerPeage(kmP < 1 ? 0 : kmP) : null;
      if (tarifs) bas += kmP < 1 ? '<p>💶 <b>Péage : aucun</b> sur ce trajet.</p>' : '<p>💶 <b>Péage : oui</b> · le prix exact (tarifs officiels) s’affiche dans le bloc « Péage » ci-dessous.</p>';
      else bas += '<p class="doux">💶 Péage : prix exact non disponible pour ce trajet.</p>';
      bas += (m.distance_km ? `<p class="doux">Distance donnée par la plateforme : ${esc(m.distance_km)} km.</p>` : '') + '<p class="doux" id="popCommunes">Communes sur le trajet : recherche…</p>' + pts + '<p class="doux">Les durées sont des estimations de conduite normale. <a href="https://fr.mappy.com/itineraire" target="_blank" rel="noopener">Comparer sur Mappy</a></p>';
      d.innerHTML = cadre(dessiner(a, b, meme ? [{ coords: avec.coords, couleur: '#1d4ed8', ep: 4 }] : [sans && { coords: sans.coords, couleur: '#16a34a', ep: 4, pointille: true }, avec && { coords: avec.coords, couleur: '#1d4ed8', ep: 4 }].filter(Boolean)), bas + (meme || !(avec && sans) ? '' : '<p class="doux">Bleu : avec péages · Vert pointillé : sans péage.</p>'));
      const base = avec || sans; if (!base) { const el0 = document.getElementById('popCommunes'); if (el0) el0.textContent = ''; return; }
      const route = base.coords, communes = [], idx = [0.2, 0.4, 0.6, 0.8].map(f => route[Math.min(route.length - 1, Math.round(f * (route.length - 1)))]);
      for (const q of idx) { try { const r = await fetch('https://data.geopf.fr/geocodage/reverse?limit=1&lon=' + q[0] + '&lat=' + q[1]); const j = r.ok ? await r.json() : null, f = j && j.features && j.features[0]; if (f && f.properties && f.properties.city && !communes.includes(f.properties.city)) communes.push(f.properties.city); } catch (_) {} }
      const el = document.getElementById('popCommunes'); if (el) el.textContent = communes.length ? 'Communes sur le trajet (repères) : ' + [m.from_city].concat(communes, [m.to_city]).filter(Boolean).join(' → ') : '';
    };
    pointsMission(m).catch(() => { }).finally(() => rendre().catch(() => { const x = document.getElementById('popVol'); const p = x && Array.from(x.querySelectorAll('p')).find(q => /Calcul des deux/.test(q.textContent)); if (p) p.textContent = 'Le calcul du trajet a échoué sur ce téléphone. Referme et réessaie.'; }));
  }
  // Cherche tout de suite (sans attendre la liste) les points GPS des deux bouts d'UNE mission ; renvoie vrai si un nouveau point a été trouvé.
  const transportPointRequests = new Map();
  const transportPointRetryAt = new Map();
  const villesDejaSignalees = new Set();   // V250 : un seul signalement par ville non localisée, par session (évite de spammer le serveur à chaque rendu)
  async function pointsMission(m, onPoint) {
    let n = 0;
    await Promise.all(['origin', 'destination'].map(async cote => {
      const cle = G.cleAdresse(m, cote);
      const cached = G.POINTS[cle];
      const address = G.adresseDe?.(m, cote)?.a || '';
      const retry = !!cached && !['adresse','gps'].includes(cached.precision) && address.length > 3;
      if (!cle || (cached && !retry)) return;
      if (retry && !transportPointRequests.has(cle) && Date.now() - (transportPointRetryAt.get(cle) || 0) < 300000) return;
      try {
        if (!transportPointRequests.has(cle)) {
          if (retry) transportPointRetryAt.set(cle, Date.now());
          const request = Promise.resolve().then(() => G.chercherPoint(m, cote, u => fetch(u)))
            .finally(() => transportPointRequests.delete(cle));
          transportPointRequests.set(cle, request);
        }
        const r = await transportPointRequests.get(cle);
        const current = G.POINTS[cle];
        const rank = p => ({departement:0,ville:1,rue:2,gps:3,adresse:4})[p?.precision] ?? -1;
        if (r && r.trouve && (!current || rank(r.point) > rank(current))) {
          G.POINTS[cle] = r.point; gpsMem.pts[cle] = r.point; n++;
          ecrireLocal('cp_gps', gpsMem);
          if (onPoint) onPoint(cote);
        } else if (r?.trouve && current && current.lat === r.point.lat && current.lng === r.point.lng && current.precision === r.point.precision) {
          // Concurrent callers sharing this successful lookup each receive its completion.
          n++; if (onPoint) onPoint(cote);
        }
      } catch (_) { /* One missing address cannot block the other endpoint. */ }
      // 29/11/2026 (Laurent : « on cherchera plutôt l'adresse geocodée de ville à ville sans adresse pour qu'on
      // soit sûr ») : l'adresse de rue précise peut rester introuvable (ou pas encore tentée) alors que la
      // commune elle-même, elle, se géocode très simplement et de façon fiable. Sans ce filet, une commune
      // absente de la liste statique VILLES (ex. Cluses, Publier) retombait sur le centre du DÉPARTEMENT — bien
      // trop grossier (cf. Cluses/Annecy). On géocode la commune seule (une fois, mise en cache) dès que ni la
      // liste statique ni une adresse précise ne l'ont déjà résolue.
      const pre = cote === 'origin' ? 'from' : 'to', p0 = m[cote] || {};
      const nomVille = m[pre + '_city'] || p0.city; if (!nomVille) return;
      const paysVille = G.paysMission(m,cote);
      if ((paysVille && paysVille !== 'FR') || G.paysMissionIncertain(m,cote)) return; // aucun géocodage IGN sans pays fiable
      const dep = G.departementMission(m, cote);
      if (G.trouverVille(nomVille, dep)) return;   // déjà couverte par la liste statique
      const cleV = G.cleVille(nomVille, dep); if (!cleV || G.POINTS[cleV]) return;
      try {
        if (!transportPointRequests.has(cleV)) {
          const requeteV = Promise.resolve().then(() => G.chercherVille(nomVille, dep, u => fetch(u)))
            .finally(() => transportPointRequests.delete(cleV));
          transportPointRequests.set(cleV, requeteV);
        }
        const rv = await transportPointRequests.get(cleV);
        if (rv && rv.trouve) { G.POINTS[cleV] = rv.point; gpsMem.pts[cleV] = rv.point; n++; ecrireLocal('cp_gps', gpsMem); if (onPoint) onPoint(cote); }
        // V250 (demande de Laurent : « c'est pas au convoyeur de le signaler ») : le service a répondu, mais sans
        // trouver cette commune (nom inhabituel, orthographe de la plateforme...) → signalé tout seul, pour un
        // ajout à la liste de secours statique lors d'un prochain passage, sans que le convoyeur n'ait à le faire.
        // (Une panne réseau/service — capturée plus bas — n'est PAS une « ville introuvable » : on ne la signale pas.)
        else if (rv && api?.connecte && !villesDejaSignalees.has(cleV)) { villesDejaSignalees.add(cleV); api.signalerVilleNonLocalisee(nomVille, dep); }
      } catch (_) { /* Une commune non géocodable ne doit pas bloquer l'autre bout. */ }
    }));
    return n > 0;
  }
  // 20/11/2026 : certaines adresses de plateforme commencent par un identifiant (suite de lettres et chiffres) : on ne l'affiche plus.
  function adrNet(a) { return typeof a === 'string' ? a.replace(/\\+(?=['’"])/g, '').replace(/\b[0-9a-f]{16,}\b/gi, '').replace(/^[\s,;:\-–]+/, '').replace(/\n\s*\n+/g, '\n').trim() : a; }
  function adresse(m, cote) {
    // 22/11/2026 (Laurent : « point GPS de la rue (vérifié) » affiché dans LIEUX, mais seule la ville apparaît
    // au-dessus) : la géolocalisation (geo.js, adresseDe) utilise m[côté].address / m[côté].street en repli de
    // m[côté+'_address'], et c'est bien ce qui donnait une précision « rue » — mais l'affichage ici ne regardait
    // que m[côté+'_address'], jamais ces champs, donc retombait sur la ville seule alors qu'une rue était connue.
    const p = m[cote] || {}, ville = cote === 'origin' ? m.from_city : m.to_city, dep = m[(cote === 'origin' ? 'from' : 'to') + '_department'];
    const rue = adrNet(p.address || p.street);
    const a = adrNet(m[cote + '_address']) || (rue && (rue + (ville && !new RegExp(ville.replace(/[.*+?^${}()|[\]\\]/i, '\\$&'), 'i').test(rue) ? ', ' + ville : '') + (dep && !rue.includes(dep) ? ' (' + dep + ')' : ''))) ||
     (m.mail_info && m.mail_info[cote === 'origin' ? 'depart' : 'arrivee'] && m.mail_info[cote === 'origin' ? 'depart' : 'arrivee'].adresse);
    const adresseRue = G.adresseDe(m,cote).a;
    if (adresseRue && (!a || !G.norm(a).includes(G.norm(adresseRue)))) return adrNet(adresseRue);
    if (a) return a;
    if (m.adresses_locales) return ville ? ville + (dep ? ' (' + dep + ')' : '') + ' — ' + LOCAL : LOCAL;
    // V88 : ville connue → affichée ; l'adresse exacte d'une mission acceptée arrive quand « Mes trajets » Hiflow est ouvert sur l'ordinateur.
    if (ville) return ville + (dep ? ' (' + dep + ')' : '') + (m.kind === 'acceptee' && m.platform === 'Hiflow' ? ' — adresse exacte : ouvre « Mes trajets » Hiflow sur l’ordinateur' : '');
    return cote === 'origin' ? 'Adresse de départ non encore connue' : 'Adresse d’arrivée non encore connue';
  }
  // V78 : rentabilité complète — approche depuis le domicile et retour au domicile (ville), estimés.
  function renta(m, depuis) {
    const dom = RT.domicile(etat.reglages), o = G.coordonnees(m, 'origin'), d = G.coordonnees(m, 'destination');
    return CALC.rentabiliteComplete(m, etat.reglages, { approcheKm: depuis ? G.routeKm(depuis, o) : (dom && o ? G.routeKm(dom, o) : null), retourKm: dom && d ? G.routeKm(d, dom) : null });
  }
  // V150 : mission Hiflow ACCEPTÉE → dates et heures exactes du devis (prise en charge / livraison), comme « Mes devis » sur le site.
  // V151 : e-mail de confirmation Hiflow (lu par le script Google) : adresses exactes, heures, contacts, consignes.
  const dMail = m => { const i = m.mail_info; return i && i.pickup && i.delivery ? { pk: i.pickup, liv: i.delivery } : null; };
  const hfDates = m => m.kind === 'acceptee' && m.platform === 'Hiflow' && !!(dMail(m) || (m.pickup_start && m.delivery_end));
  const hfPk = m => (dMail(m) || { pk: m.pickup_start }).pk, hfLiv = m => (dMail(m) || { liv: m.delivery_end }).liv;
  // Suivi d'arrivée par GPS (missions de l'agenda) : voir suiviArrivee* plus bas. Données gardées sur ce téléphone uniquement.
  const MARGE_ARRIVEE_MIN = 15, RAYON_ARRIVEE_M = 400, RAYON_ARRIVEE_VILLE_M = 800, DUREE_PRESENCE_MS = 30000;   // V304 : 400 m / 30 s (étaient 300 m / 60 s : l'arrivée à Taninges n'avait rien déclenché)
  const arriveeGps = key => { try { const a = (JSON.parse(globalThis.CPAccount?.storage?.getItem('cp_arrivees') || 'null') || {})[key]; return a && Number.isFinite(Date.parse(a.arrivee)) ? a : null; } catch (_) { return null; } };
  function missionTiming(m) {
    const original = m._cpTimingOriginal || m;
    const pickup = hfDates(original) ? hfPk(original) : original.pickup_start;
    const deadline = original.delivery_end || null;
    const key = JSON.stringify([original.platform, original.external_id]);
    const planKey=transportCacheKey();
    const local = original.platform && original.external_id != null ? (transportReturnPlans.get(key)||(planKey?lireLocal(planKey+':plans',{})[key]:null)) : null;
    // Arrivée détectée par le GPS du téléphone : livraison réelle + marge de 15 min (démarches), prioritaire sur l'estimation de la plateforme.
    const gps = original.kind === 'acceptee' && original.platform && original.external_id != null ? arriveeGps(key) : null;
    const gpsPlanned = gps ? new Date(Date.parse(gps.arrivee) + MARGE_ARRIVEE_MIN * 60000).toISOString() : null;
    const confirmation = original.kind === 'acceptee' && original.platform === 'Hiflow' ? dMail(original)?.liv : null;
    const candidate = local || gpsPlanned || (confirmation && Date.parse(confirmation) !== Date.parse(deadline || '') ? confirmation : null);
    const planned = candidate && Number.isFinite(Date.parse(candidate)) &&
      Number.isFinite(Date.parse(pickup || '')) && Date.parse(candidate) >= Date.parse(pickup) &&
      (candidate === gpsPlanned && !local || !deadline || !Number.isFinite(Date.parse(deadline)) || Date.parse(candidate) <= Date.parse(deadline)) ? candidate : null;
    return {original,pickup,deadline,planned,key,gps:planned && planned === gpsPlanned && !local ? gps : null};
  }
  function missionForPlanning(m) {
    if (m.kind !== 'acceptee') return m;
    const timing = missionTiming(m);
    const copy = {...timing.original, pickup_start:timing.pickup, delivery_end:timing.planned,
      // Sans arrivée réelle connue, le début du créneau de livraison reste l'heure la plus tôt possible.
      delivery_start:timing.planned?null:timing.original.delivery_start||null};
    Object.defineProperty(copy,'_cpTimingOriginal',{value:timing.original});
    return copy;
  }
  // Retrouver la mission acceptée qui précède réellement la mission affichée.
  // Une mission terminée peut servir de contexte ; une mission annulée/refusée ne le peut pas.
  function previousAcceptedMission(current, rows) {
    const start = Date.parse(current?.pickup_start || '');
    if (!Number.isFinite(start)) return null;
    return (Array.isArray(rows) ? rows : [])
      .filter(x => x && RT.cle(x) !== RT.cle(current) &&
        (x.kind === 'acceptee' || x.status === 'acceptee') &&
        !['annulee','cancelled','canceled','refusee'].includes(String(x.status || '').toLowerCase()))
      .map(mission => ({ mission, finish: RT.fin(missionForPlanning(mission)) }))
      .filter(x => Number.isFinite(Number(x.finish?.t)) && Number(x.finish.t) <= start)
      .sort((a,b) => Number(b.finish.t) - Number(a.finish.t))[0]?.mission || null;
  }
  // V281 : une réservation Otoqi qui n'est plus dans « Réservées » et qui est revenue dans « Disponibles » (vue plus récemment) n'est plus une mission acceptée : elle ne doit pas rester dans l'Agenda.
  const planningMissions = () => {
    const l = deLEdition(etat.missions), vues = new Map();
    l.forEach(m => { if (m.kind === 'disponible' && m.status === 'disponible' && m.last_seen_at) vues.set(m.platform + '|' + m.external_id, Date.parse(m.last_seen_at)); });
    return l.filter(m => !(m.kind === 'acceptee' && m.platform === 'Otoqi' && m.status !== 'terminee' && vues.has(m.platform + '|' + m.external_id) && vues.get(m.platform + '|' + m.external_id) > Date.parse(m.last_seen_at || m.updated_at || 0))).map(missionForPlanning);
  };
  function agendaDateBlocks(m, plannedEnd, plannedStart) {
    const timing = missionTiming(m);
    const finish = plannedEnd || RT.fin(missionForPlanning(m));
    const delivery = plannedEnd ? new Date(plannedEnd.t).toISOString() :
      timing.planned || (finish && new Date(finish.t).toISOString());
    return bk('bkD1','PRISE EN CHARGE',esc(fmtDate(plannedStart == null ? timing.pickup : new Date(plannedStart).toISOString()))) +
      bk('bkD2','LIVRAISON PRÉVUE',delivery ? esc(fmtDate(delivery)) +
        (timing.gps ? ' (arrivée détectée par GPS à ' + esc(heureP(Date.parse(timing.gps.arrivee))) + ' + 15 min)' : !timing.planned || finish?.estimee ? ' (estimée, à confirmer)' : '') : 'À renseigner') +
      (timing.deadline ? bk('bkD2','DATE LIMITE DE LIVRAISON',esc(fmtDate(timing.deadline))) : '');
  }
  function mailBloc(m) {
    const i = m.mail_info; if (!i) return '';
    const c = (t, x) => x && (x.contact || x.telephone || x.horaires) ? `<p class="doux"><b>${t}</b> ${esc([x.contact, x.telephone].filter(Boolean).join(' · '))}${x.horaires ? '<br>Horaires : ' + esc(x.horaires) : ''}</p>` : '';
    const cons = (i.consignes || []).length ? `<div class="carte"><b>📋 Consignes</b>${i.consignes.map(s => `<p>${esc(s)}</p>`).join('')}</div>` : '';
    return `<div class="carte"><b>📞 Contacts et horaires (e-mail Hiflow)</b>${c('Départ', i.depart)}${c('Arrivée', i.arrivee)}</div>${cons}`;
  }
  // V154 : « Disponible (vérifié le JJ/MM à HH:MM) » = dernière lecture de la plateforme ; véhicule et énergie avec symboles.
  const cleP = x => String(x || '').toLowerCase().replace(/[^a-z]/g, '');
  const verifLe = m => { if (m.platform === 'DriiveMe') { const t0 = Date.parse(m.last_seen_at || ''); if (Number.isFinite(t0)) return 'Disponible (vérifié le ' + new Date(t0).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Paris' }) + ' à ' + heureP(t0) + ')'; } const s = (etat.sources || []).find(x => cleP(x.platform) === cleP(m.platform)); const t = s ? Date.parse(s.lu_le || '') : NaN; if (!Number.isFinite(t)) return 'Disponible'; const d = new Date(t); return 'Disponible (vérifié le ' + d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Paris' }) + ' à ' + heureP(t) + ')'; };
  // V273 : pastille « Disponible (vérifié le … à …) » sur TOUTES les fiches et cartes ; mission acceptée (agenda) : « Mission acceptée vérifiée le … à … » (une annulation reste possible)
  const verifPast = m => { const s = verifLe(m); const dev = typeof devisAccepte === 'function' && devisAccepte(m); if (m.kind !== 'acceptee' && !dev) return s; const r = /\(vérifié le (.*)\)$/.exec(s); return dev ? (r ? 'Devis accepté vérifié le ' + r[1] : 'Devis accepté') : (r ? 'Mission acceptée vérifiée le ' + r[1] : 'Mission acceptée'); };
  // V272 : date et heure de la dernière vérification de CETTE mission (DriiveMe : dernière fois vue dans la liste) dans la fiche
  const verifFiche = m => { let t = m.platform === 'DriiveMe' ? Date.parse(m.last_seen_at || '') : NaN; if (!Number.isFinite(t)) { const s = (etat.sources || []).find(x => cleP(x.platform) === cleP(m.platform)); t = s ? Date.parse(s.lu_le || '') : NaN; } if (!Number.isFinite(t)) t = Date.parse(m.last_seen_at || ''); if (!Number.isFinite(t)) return ''; const age = Math.max(0, Math.round((Date.now() - t) / 60000)); const ago = age < 60 ? 'il y a ' + age + ' min' : 'il y a ' + Math.floor(age / 60) + ' h' + (age % 60 ? ' ' + String(age % 60).padStart(2, '0') : ''); return 'dernière vérification le ' + new Date(t).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Paris' }) + ' à ' + heureP(t) + ' (' + ago + ')' + (m.platform === 'DriiveMe' && age > 90 ? ' ⚠️ ancienne : vérifie sur le site' : ''); };
  // 29/12/2026 (Laurent : « fiche non mise à jour récemment ») : DriiveMe freine les lectures (anti-robot) ; une fiche
  // pas revue depuis plus de 2 h est signalée sur la carte.
  const vieille = m => { if (m.platform !== 'DriiveMe' || m.kind !== 'disponible' || m.status !== 'disponible' || (typeof devisAccepte === 'function' && devisAccepte(m))) return ''; const h = (Date.now() - Date.parse(m.last_seen_at || '')) / 3600000; return h > 2 ? '<span class="vieille">⚠ Pas revue depuis ' + Math.floor(h) + ' h — peut-être plus disponible</span>' : ''; };
  const vehObj = m => { let v = m.vehicle; if (typeof v === 'string' && v.trim().charAt(0) === '{') { try { v = JSON.parse(v); } catch (_) {} } return v; };
  const vehInfo = m => { const v = vehObj(m); if (v && typeof v === 'object') return { type: [v.category || v.type, v.model, v.gearbox].filter(Boolean).map(x => String(x).trim()).join(' · '), en: String(v.energy || '').trim() }; return { type: typeof v === 'string' ? v.trim() : '', en: '' }; };
  // V206 : suites possibles lues sur la fiche DriiveMe, affichées juste sous l'étiquette de la mission (stockées dans vehicle.suites)
  // V212 : rubriques en blocs colorés, titre en étiquette (modèle C)
  const bk = (cls, titre, h) => '<div class="bk bkC ' + cls + '"><div class="bkt">' + titre + '</div>' + h + '</div>';
  // 29/12/2026 : Otoqi, adresses et heures d'ouverture lues dans la fiche de la mission.
  const ouvert = (m, k) => m.fees && m.fees[k] ? ' <b>(ouvert ' + esc(m.fees[k]) + ')</b>' : '';
  const adrHtml = m => ((['DriiveMe', 'Hiflow', 'PopValet', 'MyExpress'].includes(m.platform) || (m.fees && m.fees.otoqi_fiche)) && (m.origin_address || m.destination_address)) ? bk('bkLieu', 'LIEUX', (m.origin_address ? '<div>📍 <b>Départ</b> : ' + esc(adrNet(m.origin_address)) + ouvert(m, 'ouverture_depart') + '</div>' : '') + (m.destination_address ? (m.origin_address ? '<div class="adrSep">&nbsp;</div>' : '') + '<div>🏁 <b>Arrivée</b> : ' + esc(adrNet(m.destination_address)) + ouvert(m, 'ouverture_arrivee') + '</div>' : '') + (m.fees && m.fees.distance_max_km ? '<div>📏 Distance maximale autorisée : ' + esc(String(m.fees.distance_max_km)) + ' km</div>' : '') + (m.fees && m.fees.carburant_texte ? '<div>⛽ Carburant : ' + esc(m.fees.carburant_texte) + '</div>' : '')) : '';
  const sugTexte = z => { const p = String(z.t || '').split(/\s*\|\s*/).map(s => s.trim()).filter(Boolean); if (p.length >= 3) { const dm = p[0].match(/^(.+?\(\s*\d+\s*km\s*\))\s*(.+)$/); const tete = dm ? 'Départ : <b>' + esc(dm[1]) + '</b><br>Arrivée : <b>' + esc(dm[2]) + '</b>' : '<b>' + esc(p[0]) + '</b>'; return tete + '<br>' + esc(p.slice(1, -1).join(' · ')) + ' · <b>' + esc(p[p.length - 1].replace(/\s+,/, ',')) + '</b>'; } return esc(p.join(' · ')); };
  const plaqueW = m => globalThis.CPPlaqueW ? globalThis.CPPlaqueW.render(m) : '';
  const compHtml = m => { try { const v = vehObj(m); const c = v && typeof v === 'object' && Array.isArray(v.competences) ? v.competences.filter(Boolean) : []; return c.length ? '<div class="carte"><b>🧩 Compétences requises</b>' + c.map(s => '<p>' + esc(s) + '</p>').join('') + '</div>' : ''; } catch (_) { return ''; } };
  const prixKm = (m, r) => { const km = Number(m.distance_km), f = Number(m.fee); if (!Number.isFinite(km) || km <= 0 || !Number.isFinite(f) || m.fee === null) return ''; return '<div class="prixKm">' + (f / km).toFixed(2).replace('.', ',') + ' € /km</div>'; };
  const sugListe = m => Array.isArray(m.suites) && m.suites.length ? m.suites : (vehObj(m) && typeof vehObj(m) === 'object' && Array.isArray(vehObj(m).suites) ? vehObj(m).suites : []);
  // V227 : on ne garde que les suites possibles LE MÊME JOUR, après la mission (celles des jours d'après sont dans « Multi Jours »).
  const sugFiltrees = m => { const L = sugListe(m); const fin = Date.parse(m.delivery_end || m.delivery_start || ''); if (!L.length || !Number.isFinite(fin)) return L;
    const jourP = t => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' }).format(new Date(t)), jf = jourP(fin);
    const dureeMs = (z, x) => { const hx = Number(x && x.duree_h); if (Number.isFinite(hx) && hx > 0) return hx * 3600000; const s = String(z.t || '').split('|').map(q => q.trim()).find(q => /\d\s*(h|min)/i.test(q) && !/km/i.test(q)) || ''; const h = s.match(/(\d+)\s*h/i), mi = s.match(/(\d+)\s*min/i), h2 = s.match(/\bh\s*(\d+)/i); if (!h && !mi) return -1; return ((h ? +h[1] : 0) * 60 + (mi ? +mi[1] : (h2 ? +h2[1] : 0))) * 60000; };
    return L.filter(z => { const x = etat.missions.find(y => y.platform === m.platform && String(y.external_id) === String(z.id)); if (!estDisponible(x)) return false;
      const a = Date.parse(x.pickup_start || ''), b = Date.parse(x.pickup_end || x.pickup_start || ''); if (!Number.isFinite(a)) return false;
      if (jourP(a) > jf || (Number.isFinite(b) && jourP(b) < jf)) return false;
      const d = dureeMs(z, x), debut = Math.max(fin, a); if (d < 0) return jourP(a) === jf && jourP(debut) === jf; return jourP(debut + d) === jf; }); };
  const sugHtml = m => { const L = sugFiltrees(m); if (!L.length) return ''; return bk('bkSuite', '↪ SUITES POSSIBLES (' + L.length + ')', L.slice(0, 4).map(z => '<div class="bkL">' + sugTexte(z) + '</div>').join('') + (L.length > 4 ? '<div class="bkL">+ ' + (L.length - 4) + ' autre(s) dans la fiche</div>' : '')); };
  const sugDetail = m => { const L = sugFiltrees(m); if (!L.length) return ''; return bk('bkSuite', '↪ SUITES POSSIBLES (' + L.length + ')', L.map(z => { const ok = etat.missions.some(x => x.platform === m.platform && String(x.external_id) === String(z.id)); return '<button type="button" class="sugBtn" data-suite="' + esc(String(z.id)) + '">' + sugTexte(z) + (ok ? ' <b>▸</b>' : '<div class="petit">(fiche pas encore lue)</div>') + '</button>'; }).join('')); };
  const bkDates = (m, lv) => { const pk = hfDates(m) ? fmtDate(hfPk(m)) : quand(m); return (pk ? bk('bkD1', 'PRISE EN CHARGE', '🚩 ' + esc(pk)) : '') + (lv ? bk('bkD2', 'LIVRAISON', '🏁 ' + esc(lv)) : ''); };
  // V250 (demande de Laurent) : la distance à vol d'oiseau doit s'afficher sur TOUTES les fiches dès qu'elle est
  // calculable (plus seulement quand le filtre « distance max » est actif) — kmVolOiseau() refuse déjà, de son
  // côté, tout repli trop grossier (chef-lieu du département) : elle n'est donc montrée que si elle repose sur
  // une adresse/ville réellement géocodée, jamais sur une approximation.
  const blocKm = (m, avecVol) => { const p = []; if (m.distance_km) p.push('🛣 <b>' + esc(m.distance_km) + ' km</b>' + (m.duree_h ? ' · <b>' + esc(duree(m.duree_h)) + '</b>' : '')); if (m.client) p.push('🏢 <b>' + esc(m.client) + '</b>'); const vol = avecVol && kmVolOiseau(m) != null ? '<div>✈️ ≈ ' + esc(kmVolOiseau(m)) + ' km à vol d’oiseau de ' + (sourceRecherche() === 'domicile' ? 'ton domicile' : 'ta position') + ' jusqu’au départ</div>' : ''; if (!p.length && !vol) return ''; return bk('bkKm', 'TRAJET · PRESTATAIRE', (p.length ? '<div>' + p.join(' · ') + '</div>' : '') + vol); };
  // V270 : « Livraison & Reprise » DriiveMe = 2 étapes (A→B puis B→C) et 2 véhicules ; la 2e étape est lue sur la fiche (vehicle.reprise)
  const repriseHtml = m => { try { const v = vehObj(m); const r = v && typeof v === 'object' && v.reprise; if (!r) return ''; const vv = r.vehicle || {}; const t = [vv.category, vv.model, vv.gearbox].filter(Boolean).join(' · '); return bk('bkLieu', 'ÉTAPE 2 · REPRISE', (r.origin_address ? '<div>📍 <b>Départ</b> : ' + esc(adrNet(r.origin_address)) + '</div>' : '') + (r.destination_address ? '<div>🏁 <b>Arrivée</b> : ' + esc(adrNet(r.destination_address)) + '</div>' : '') + (t ? '<div>🚗 Véhicule repris : ' + esc(t) + '</div>' : '') + (r.total_km ? '<div>🛣 Total de la mission : <b>' + esc(r.total_km) + ' km</b>' + (r.total_duree ? ' · ' + esc(r.total_duree) : '') + '</div>' : '')); } catch (_) { return ''; } };
  const titreVeh = m => { try { const v = vehObj(m); return v && typeof v === 'object' && v.reprise ? 'VÉHICULE À LIVRER' : 'VÉHICULE'; } catch (_) { return 'VÉHICULE'; } };
  const vehHtml = m => {
    const { type, en } = vehInfo(m); const n = en.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); let ic = '⛽', cl = 'inc';
    if (/hybrid/.test(n)) { ic = '🔌'; cl = 'hyb'; } else if (/elec/.test(n)) { ic = '🔋'; cl = 'ele'; } else if (/ther|essence|diesel|gazole|gasoil|gasoline|petrol|fuel/.test(n)) { ic = '⛽'; cl = 'the'; }
    return bk('bkVeh', titreVeh(m), '<div>🚗 ' + esc(type || 'inconnu') + '</div><div class="ve ' + cl + '">' + ic + ' Énergie : ' + esc(en || 'inconnue') + '</div>' + plaqueW(m));
  };
  // Prix : on mémorise le dernier prix vu de chaque mission ; s'il change, flèche et ancien prix.
  const prixVar = m => {
    try {
      if (m.fee == null || m.kind === 'acceptee') return '';
      const k = m.platform + '|' + m.external_id; let mem = {}; try { mem = JSON.parse(globalThis.CPAccount?.storage?.getItem('cp_prix') || '{}'); } catch (_) {}
      const e = mem[k]; const fee = Number(m.fee); let x = e;
      if (!e) x = { fee }; else if (e.fee !== fee) x = { fee, avant: e.fee, at: Date.now() };
      if (JSON.stringify(x) !== JSON.stringify(e)) { mem[k] = x; const cles = Object.keys(mem); if (cles.length > 3000) for (const c of cles.slice(0, cles.length - 3000)) delete mem[c]; try { globalThis.CPAccount?.storage?.setItem('cp_prix', JSON.stringify(mem)); } catch (_) {} }
      if (x.avant == null) return '';
      return '<div class="pvar ' + (fee > x.avant ? 'up' : 'down') + '">' + (fee > x.avant ? '↑' : '↓') + ' avant ' + esc(euros(x.avant)) + '</div>';
    } catch (_) { return ''; }
  };
  // 22/12/2026 (Laurent : « rajouter à côté du prix immédiatement quand on peut valider immédiatement le
  // prix », couleur différente du bleu utilisé par l'app partenaire Hiflow pour le cas NON immédiat) :
  // réservation immédiate Hiflow (is_instant_booking_activated), prix fixé sans devis à attendre — signal
  // propagé depuis net-core.js (trajetsHiflow) dans fees.prix_reservation_immediate, jusqu'ici calculé puis
  // perdu (fees restait toujours {}). Concept propre à Hiflow (DriiveMe n'a pas de système de devis/réservation
  // immédiate) : badge réservé aux missions disponibles Hiflow qui ont ce prix fixé.
  const prixImmediat = m => (m.platform === 'Hiflow' && m.kind !== 'acceptee' && m.fees && m.fees.prix_reservation_immediate != null)
    ? '<span class="immediat" title="Réservation immédiate Hiflow : ce prix est validable tout de suite, sans devis à attendre">⚡ Immédiat ' + esc(euros(m.fees.prix_reservation_immediate)) + '</span>' : '';
  // 30/12/2026 (Laurent) : sur un devis envoyé, le prix immédiat s'inscrit au-dessus du prix proposé, qui reste visible.
  const blocPrix = (m, prix) => m.fees && m.fees.devis_numero ? prixImmediat(m) + prix : prix + prixImmediat(m);
  // 27/12/2026 (Laurent, style D) : bandeau « avant / après / retour » en haut des étiquettes. La carte réserve un
  // emplacement ; les comptes sont calculés ensuite par petits lots, sans bloquer l'écran ni déplacer la lecture.
  const liaisonsAFaire = new Map(), liaisonsConnues = new Map();
  let liaisonsTimer = null;
  const cleLiaisons = m => [m.platform, m.external_id, m.kind].map(x => String(x ?? '')).join('|').replace(/[^\w|.-]/g, '_');
  function bandeauLiaisons(m) {
    if (m.status === 'annulee' || m.status === 'terminee' || (m.kind === 'acceptee' && missionPassee(m))) return '';
    const k = cleLiaisons(m);
    liaisonsAFaire.set(k, m);
    if (liaisonsTimer === null) liaisonsTimer = setTimeout(remplirBandeaux, 60);
    return '<div class="bandeauL" data-bl="' + k + '"></div>';
  }
  function htmlBandeau(c) {
    return (c.avant ? '<span class="blAvant">← <b>' + c.avant + '</b> avant</span>' : '') +
      (c.apres ? '<span class="blApres"><b>' + c.apres + '</b> après →</span>' : '') +
      (c.retour ? '<span class="blRetour">🏠 RETOUR DOMICILE POSSIBLE (<b>' + c.retour + '</b>)</span>' : '');
  }
  function remplirBandeaux() {
    liaisonsTimer = null;
    const debut = Date.now(), poses = [];
    let dispo = null, acceptees = null, signature = null;
    for (const [k, m] of liaisonsAFaire) {
      const places = document.querySelectorAll('[data-bl="' + k + '"]');
      if (places.length) {
        if (!dispo) {
          acceptees = planningMissions().filter(x => x.kind === 'acceptee');
          dispo = etat.missions.filter(estDisponible).map(missionAvecHoraires);
          signature = [etat.chargeLe, dispo.length, acceptees.length, JSON.stringify(etat.reglages || {})].join('#');
        }
        let c = liaisonsConnues.get(k);
        if (!c || c.signature !== signature || Date.now() - c.le > 120000) {
          try { c = { signature, le: Date.now(), html: htmlBandeau(avecLiaisons(()=>RT.compterLiaisons(missionAvecHoraires(missionForPlanning(m)), dispo, etat.reglages, acceptees))) }; }
          catch (_) { c = { signature, le: Date.now(), html: '' }; }
          liaisonsConnues.set(k, c);
        }
        poses.push([places, c.html]);
      }
      liaisonsAFaire.delete(k);
      if (Date.now() - debut > 25) break;
    }
    const changes = poses.filter(([places, html]) => Array.from(places).some(p => p.innerHTML !== html));
    if (changes.length) {
      const ancres = ancreLectureMissions();
      for (const [places, html] of changes) for (const p of places) p.innerHTML = html;
      restaurerLectureMissions(ancres);
    }
    if (liaisonsAFaire.size) liaisonsTimer = setTimeout(remplirBandeaux, 30);
  }
  // 27/12/2026 : bouton « Avec retour » — comptage de toutes les missions disponibles, par petits paquets.
  let retoursListe = { signature: '', cles: new Set(), fini: false, timer: null };
  const libelleAvecRetour = () => '🏠 Avec retour (' + (retoursListe.fini ? retoursListe.cles.size : '…') + ')';
  function calculerRetoursListe() {
    if (!RT.domicile(etat.reglages)) return;
    const liste = etat.missions.filter(estDisponible), acceptees = planningMissions().filter(x => x.kind === 'acceptee');
    const signature = [etat.chargeLe, liste.length, acceptees.length, JSON.stringify(etat.reglages || {})].join('#');
    if (signature === retoursListe.signature) return;
    clearTimeout(retoursListe.timer);
    const suivi = retoursListe = { signature, cles: retoursListe.cles, fini: retoursListe.fini, timer: null }, cles = new Set();
    let candidats = null, i = 0;
    const paquet = () => {
      if (suivi !== retoursListe) return;
      const debut = Date.now();
      if (!candidats) candidats = avecLiaisons(()=>RT.candidatsRetour(liste.map(missionAvecHoraires), etat.reglages));
      while (i < liste.length && Date.now() - debut < 25) {
        const m = liste[i++];
        try { if (candidats.length && avecLiaisons(()=>RT.nbRetours(missionAvecHoraires(missionForPlanning(m)), candidats, etat.reglages, acceptees)) > 0) cles.add(cleLiaisons(m)); } catch (_) {}
      }
      if (i < liste.length) { suivi.timer = setTimeout(paquet, 30); return; }
      const change = !suivi.fini || cles.size !== suivi.cles.size || [...cles].some(k => !suivi.cles.has(k));
      suivi.cles = cles; suivi.fini = true;
      const b = document.getElementById('avecRetour'); if (b) b.textContent = libelleAvecRetour();
      if (change && etat.avecRetour && $('liste')) listeMissions(true);
    };
    suivi.timer = setTimeout(paquet, 200);
  }
  // 28/12/2026 : MED affiche « Remboursé » quand le carburant est remboursé (montant non indiqué).
  const carburantRembourse = m => m && m.fees && Number(m.fees.devis_carburant_rembourse) === 1 ? '<div style="background:#c9f2cf;color:#173;border-radius:8px;padding:4px 8px;margin:4px 0;font-weight:600">⛽ Carburant remboursé</div>' : '';
  // 29/12/2026 : MED « mission en boucle » : deux missions distinctes à prendre ensemble.
  const boucleMED = m => m && m.fees && m.fees.boucle_ordre ? '<div style="background:#dbe9ff;color:#0b3a75;border-radius:8px;padding:4px 8px;margin:4px 0;font-weight:600">🔁 Mission en boucle ' + esc(m.fees.boucle_ordre + '/' + m.fees.boucle_nombre) + ' · à enchaîner avec ' + esc(m.fees.boucle_avec) + ' · total ' + esc(euros(m.fees.boucle_total)) + '</div>' : '';
  function carteMission(m, i, extra, datesHtml) {
    const r = renta(m), reste = m.kind === 'acceptee' ? null : heuresRestantes(m);
    return `<button class="mission${clsPlat(m.platform)}${estPassee(m) ? ' passe' : ''}${reste != null && reste > 0 && reste < SEUIL_URGENT_H && !estPassee(m) ? ' urgent' : ''}" data-i="${i}">${typeof bandeauLiaisons === 'function' ? bandeauLiaisons(m) : ''}
      <div class="haut"><span><span class="etiq">${esc(PLATS[m.platform] || m.platform)}</span>${' <span class="verif">' + esc(verifPast(m)) + '</span>' + vieille(m)}</span>
      <span>${blocPrix(m, `<div class="prix">${m.fee != null ? esc(euros(m.fee)) : '—'}</div>`)}${prixVar(m)}${prixKm(m, r)}</span></div>
      ${reste != null && reste > 0 && reste < SEUIL_URGENT_H && !estPassee(m) ? `<div class="urgence">⏳ Plus que ${esc(reste < 1 ? Math.max(1, Math.round(reste * 60)) + ' min' : Math.round(reste) + ' h')} pour la faire</div>` : ''}${jusquauHtml(m)}<div class="trajet">${trajetHtml(m)}</div>${adrHtml(m)}
      <div class="meta">${datesHtml || bkDates(m, hfDates(m) ? fmtDate(hfLiv(m)) : arriveeTxt(m))}
      ${devisAccepte(m) ? '<div style="background:#c9f2cf;color:#173;border-radius:8px;padding:4px 8px;margin:4px 0;font-weight:600">✅ Devis accepté</div>' : ''}${m.fees && m.fees.devis_numero && m.kind !== 'acceptee' && m.fees.devis_accepte !== 1 ? '<div style="background:#ffe8a3;color:#222;border-radius:8px;padding:4px 8px;margin:4px 0;font-weight:600">📝 Devis envoyé</div>' : ''}${boucleMED(m)}${carburantRembourse(m)}${vehHtml(m)}${blocKm(m, true)}${sugHtml(m)}</div>${extra || ''}
      ${typeof tuilesRenta === 'function' && !estPassee(m) ? '<span data-renta="' + esc(missionTiming(m).key) + '" style="display:contents">' + tuilesRenta(rentaReelle(m, r), m, r) + '</span>' : ''}</button>`;
  }
  // V137 : mission dont il reste peu de temps (moins de 24 h avant la fin de la période ou l'heure de livraison) → cadre rouge qui clignote.
  const SEUIL_URGENT_H = 24;
  function heuresRestantes(m) {
    const t = [m.delivery_end, m.delivery_start, m.pickup_end, m.pickup_start].map(x => Date.parse(x || '')).find(Number.isFinite);
    return t == null ? null : (t - Date.now()) / 3600000;
  }
  let listeAffichee = [];
  const COTES = { tous: 'Départ ou arrivée', depart: 'Départ', arrivee: 'Arrivée' };
  // V211 : plus de plaques d'immatriculation dans les villes proposées ; les communes sont cherchées sur internet (API officielle geo.api.gouv.fr) dès 3 lettres.
  const NET = [], netVu = new Set(), netReq = new Set();
  const plaqueRE = /^[A-Z]{1,2}-?\d{2,4}-?[A-Z]{1,2}\s+/i;
  const villesConnues = () => G.villesDesMissions(etat.missions).map(v => { const nom = String(v.nom).replace(plaqueRE, '').trim(); return Object.assign({}, v, { nom, n: G.norm(nom) }); }).filter(v => v.nom && !/\d/.test(v.nom)).concat(NET);
  function chargerVillesNet(texte, apres) {
    const k = G.norm(texte); if (k.length < 3 || netReq.has(k)) return; netReq.add(k);
    try { fetch('https://geo.api.gouv.fr/communes?nom=' + encodeURIComponent(String(texte).trim()) + '&fields=nom,codeDepartement,centre&boost=population&limit=10').then(r => r.ok ? r.json() : []).then(L => { let n = 0; for (const c of L || []) { if (!c || !c.nom || !c.centre || !c.centre.coordinates) continue; const key = G.norm(c.nom) + '|' + c.codeDepartement; if (netVu.has(key)) continue; netVu.add(key); NET.push({ nom: c.nom, dep: c.codeDepartement, lat: c.centre.coordinates[1], lng: c.centre.coordinates[0], n: G.norm(c.nom), source: 'internet' }); n++; } if (n && apres) apres(); }).catch(() => {}); } catch (_) {}
  }
  // V96 : filtres par client (société), véhicule, distance et durée.
  const FI = window.CPFiltres;
  function blocPlusFiltres(dispo) {
    const o = FI.options(dispo), f = etat.plus || {}, nb = FI.actifs({ ...f, dateDeb: '', dateFin: '' });
    const liste = (id, lib, l, v) => `<label>${lib}<select id="${id}"><option value="">Tous</option>${l.map(x => `<option value="${esc(x)}"${x === v ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></label>`;
    const nombre = (id, lib, v, pas) => `<label>${lib}<input id="${id}" type="number" min="0" step="${pas}" inputmode="decimal" value="${esc(v == null ? '' : v)}"></label>`;
    return `<details class="plusFiltres" id="plusFiltres"${nb || etat.plusOuvert ? ' open' : ''}><summary>Plus de filtres : client, véhicule, distance, durée${nb ? ' · <b>' + nb + ' actif' + (nb > 1 ? 's' : '') + '</b>' : ''}</summary>
      <div class="grilleFiltres">${liste('fClient', 'Client', o.clients, f.client)}${liste('fType', 'Type de véhicule', o.types, f.type)}${liste('fEnergie', 'Motorisation', o.energies, f.energie)}${liste('fMarque', 'Marque', o.marques, f.marque)}
      ${nombre('fKmMin', 'Longueur mission min (km)', f.kmMin, 10)}${nombre('fKmMax', 'Longueur mission max (km)', f.kmMax, 10)}${nombre('fDuree', 'Durée max (h)', f.dureeMax, 0.5)}</div>
      ${o.clients.length ? '' : '<p class="doux">Clients : aucun nom de société reçu pour l’instant. Il faut l’extension V96 ou plus sur l’ordinateur, le fichier supabase/maj_V96.sql exécuté dans Supabase, puis une relecture de Hiflow.</p>'}
      ${nb ? '<button id="fEffacer" class="second">Effacer ces filtres</button>' : ''}</details>`;
  }
  function brancherPlusFiltres() {
    const d = $('plusFiltres'); if (!d) return;
    d.ontoggle = () => { etat.plusOuvert = d.open; };
    const lire = () => { etat.plus = { ...etat.plus, client: $('fClient').value, type: $('fType').value, energie: $('fEnergie').value, marque: $('fMarque').value, kmMin: $('fKmMin').value, kmMax: $('fKmMax').value, dureeMax: $('fDuree').value }; etat.plusOuvert = true; memoriser(); };
    for (const id of ['fClient', 'fType', 'fEnergie', 'fMarque']) $(id).onchange = () => { lire(); afficher(); };
    for (const id of ['fKmMin', 'fKmMax', 'fDuree']) $(id).onchange = () => { lire(); listeMissions(); };
    const e = $('fEffacer'); if (e) e.onclick = () => { etat.plus = {}; memoriser(); afficher(); };
  }
  // V96 : factures VALIDÉES par la plateforme (dont payées) : totaux par mois et bénéfice ; date de paiement indiquée.
  function vueFactures() {
    const taux = (etat.reglages && etat.reglages.taux_cotisations) ?? 21.2;
    const mois = FI.parMois(etat.factures.filter(f => !f.platform || plateformeVisible(f.platform)), taux, etat.missions.filter(m => plateformeVisible(m.platform))), annees = FI.parAnnee(mois);
    if (!etat.facturesServeur) { $('ecran').innerHTML = '<div class="vide">Factures indisponibles : le serveur n’a pas encore été mis à jour. Dans Supabase → SQL Editor, exécute le fichier <b>supabase/maj_V96.sql</b>, puis ouvre « Mes factures » sur Hiflow (ordinateur).</div>'; return; }
    const nomMois = k => { if (k === 'inconnu') return 'Date inconnue'; const d = new Date(k + '-15T12:00:00Z'); const t = d.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric', timeZone: 'Europe/Paris' }); return t.charAt(0).toUpperCase() + t.slice(1); };
    const jour = iso => iso ? new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Paris' }) : '?';
    // V141 : chaque rubrique de facturation a sa couleur (classe fr-…)
    const ligne = (a, b) => { const t = String(a); const c = /non pay/i.test(t) ? 'att' : /^Pay/i.test(t) ? 'pay' : /B[ée]n[ée]fice/i.test(t) ? 'ben' : /^Total/i.test(t) ? 'tot' : /Cotisations|^−/.test(t) ? 'neg' : /Frais/i.test(t) ? 'fra' : /Prestation|effectu/i.test(t) ? 'pre' : /annul/i.test(t) ? 'ann' : 'aut'; return `<tr class="fr-${c}"><td>${a}</td><td>${b}</td></tr>`; };
    const nbM = x => (x || 0) + ' mission' + (x > 1 ? 's' : '');
    // V97 : missions effectuées ou annulées pas encore reprises dans une facture validée (annulation tardive = payée).
    const attente = FI.aFacturer(etat.missions.filter(m => m.platform === 'Hiflow'));
    const blocAttente = attente.length ? `<div class="carte" id="aFacturer"><h2>À facturer — pas encore dans une facture validée</h2>` + attente.map(g => `<h3>${esc(nomMois(g.mois))}</h3><table class="tableau">
        ${ligne('Missions effectuées — prestations', esc(euros(g.prestation)))}${g.frais ? ligne('Frais à rembourser', esc(euros(g.frais))) : ''}${g.annulees ? ligne(g.annulees + ' mission' + (g.annulees > 1 ? 's' : '') + ' annulée' + (g.annulees > 1 ? 's' : '') + ' — montant prévu', esc(euros(g.prestationAnnulees))) : ''}${ligne('Total', esc(euros(g.prestation + g.frais + g.prestationAnnulees)))}</table>
        ${g.lignes.map(x => `<div class="factureLigne" data-afacturer="${esc(x.mission.external_id)}"><span><b>${esc(lieu(x.mission, 'origin'))} → ${esc(lieu(x.mission, 'destination'))}</b> · ${x.date != null ? esc(jour(new Date(x.date).toISOString())) : 'date ?'}</span><span>${x.mission.annulee_par_moi ? '' : esc(euros(x.prestation))} <span class="etiq ${x.annulee ? 'ko' : 'nv'}">${x.annulee ? (x.mission.annulee_par_moi ? 'annulée par toi — pénalité possible : ' + (x.mission.penalite_plateforme != null ? esc(euros(x.mission.penalite_plateforme)) : 'montant à confirmer') : x.confirme ? 'annulée — payée' : 'annulée — payée si annulation tardive') : 'effectuée'}</span>${x.etat === 1 ? ' <span class="etiq nv">à valider sur Hiflow</span>' : x.etat === 2 ? ' <span class="etiq ok">facture en préparation</span>' : ''}</span></div>`).join('')}`).join('') +
      '<p class="doux">Ces montants ne sont pas comptés dans les totaux ni dans le bénéfice tant que Hiflow n’a pas validé la facture. « annulée — payée » : montant réellement dû, lu dans « Mes factures » de Hiflow (il compte dans les prestations ci-dessus). « payée si annulation tardive » : montant prévu, pas encore confirmé par Hiflow.</p></div>' : '';
    if (!mois.length) { $('ecran').innerHTML = blocAttente + '<div class="vide">Aucune facture reçue. Ouvre « Mes factures » sur Hiflow (ordinateur), onglets « Factures en cours de paiement » et « Factures payées » : elles arrivent ici automatiquement.</div>'; return; }
    $('ecran').innerHTML = blocAttente + annees.map(a => `<div class="carte" data-annee="${esc(a.annee)}"><h2>Année ${esc(a.annee)} — ${a.nb} facture${a.nb > 1 ? 's' : ''} validée${a.nb > 1 ? 's' : ''}</h2><table class="tableau">
        ${ligne('Prestations facturées (HT)', esc(euros(a.prestation)))}${ligne('Frais remboursés', esc(euros(a.frais)))}${ligne('Total facturé', '<b>' + esc(euros(a.total)) + '</b>')}
        ${ligne('Payées — ' + esc(nbM(a.trajetsPayes)), esc(euros(a.paye)))}${ligne('Facturées, non payées — ' + esc(nbM(a.trajetsEnAttente)), esc(euros(a.enAttente)))}
        ${ligne('− Cotisations estimées (' + String(taux).replace('.', ',') + ' %)', '− ' + esc(euros(a.cotisations)))}${a.penalites ? ligne('− Pénalités d’annulation', '− ' + esc(euros(a.penalites))) : ''}${ligne('= Bénéfice estimé', '<b>' + esc(euros(a.benefice)) + '</b>')}</table></div>`).join('') +
      mois.map(g => `<div class="carte mois" data-mois="${esc(g.mois)}"><h2>${esc(nomMois(g.mois))}</h2><table class="tableau">
        ${ligne('Prestations (HT)', esc(euros(g.prestation)))}${ligne('Frais remboursés', esc(euros(g.frais)))}${ligne('Total facturé', '<b>' + esc(euros(g.total)) + '</b>')}
        ${ligne('Missions facturées', esc(nbM(g.trajets)))}${ligne('Payées — ' + esc(nbM(g.trajetsPayes)), '<b>' + esc(euros(g.paye)) + '</b>')}${ligne('Facturées, non payées — ' + esc(nbM(g.trajetsEnAttente)), '<b>' + esc(euros(g.enAttente)) + '</b>')}${g.penalites ? ligne('− Pénalités d’annulation', '− ' + esc(euros(g.penalites))) : ''}${ligne('= Bénéfice estimé', '<b>' + esc(euros(g.benefice)) + '</b>')}</table>
        ${g.factures.map(f => `<div class="factureLigne" data-fact="${esc(f.external_id)}"><span><b>Facture n° ${esc(f.numero || f.external_id)}</b> · ${esc(jour(f.emise_le))} · ${esc(f.nb_trajets || 0)} trajet${f.nb_trajets > 1 ? 's' : ''}</span><span>${esc(euros(f.total))} <span class="etiq ${f.statut === 'payee' ? 'ok' : 'nv'}">${f.statut === 'payee' ? 'payée' + (f.payee_le ? ' le ' + esc(jour(f.payee_le)) : '') : 'validée, en attente'}</span></span></div>`).join('')}</div>`).join('') +
      '<p class="doux">Seules les factures validées par Hiflow sont comptées en recettes. Les pénalités saisies sont comptées séparément en dépenses. Bénéfice estimé = prestations − cotisations (taux des Réglages) − pénalités d’annulation saisies ; les frais sont avancés puis remboursés. Estimation à vérifier selon ta situation.</p>';
    if (window.CPFact) window.CPFact.monter({ ecran: $('ecran'), factures: etat.factures, missions: etat.missions, feuille: $('feuille'), contenu: $('feuilleContenu'), toast, rafraichir: vueFactures });   // V224
  }
  // V99 : mission réellement disponible = statut disponible, date non dépassée depuis plus d'un jour, pas une ligne de « Mes trajets » (plaque devant la ville).
  const PLAQUE_VILLE = /^\s*[A-Z]{1,2}-?\d{3}-?[A-Z]{2}\b/;
  // V122 : « passée » = la FIN de la période est dépassée (une mission DriiveMe ouverte du 05/10 au 15/10 reste claire jusqu'au 15/10).
  const estPassee = m => { const t = Date.parse((m.platform === 'DriiveMe' ? (m.delivery_end || m.pickup_end || m.pickup_start) : m.pickup_start) || ''); return Number.isFinite(t) && t < Date.now() - (m.platform === 'DriiveMe' ? 0 : 86400000); };
  // V240 : un devis Hiflow accepté devient une mission de l'Agenda : il ne reste plus dans la liste des missions disponibles.
  let _accRef = null, _accSet = new Set(), _devRef = null, _devSet = new Set();
  const clesAcceptees = () => { if (_accRef !== etat.missions) { _accRef = etat.missions; _accSet = new Set(etat.missions.filter(x => x && x.kind === 'acceptee' && !(x.platform === 'Hiflow' && x.status === 'annulee')).map(x => x.platform + '|' + x.external_id)); } return _accSet; };
  const clesDevis = () => { if (_devRef !== etat.missions) { _devRef = etat.missions; _devSet = new Set(etat.missions.filter(x => x && x.kind === 'disponible' && x.fees && x.fees.devis_numero).map(x => x.platform + '|' + x.external_id)); } return _devSet; };
  const devisAccepte = m => !!m && m.platform === 'Hiflow' && (m.kind === 'acceptee' || !!(m.fees && m.fees.devis_accepte === 1));   // V241 : toute mission Hiflow de l'Agenda vient d'un devis accepté
  const estDisponible = m => !!m && m.status === 'disponible' && estSuiviDisponible(m);
  const estSuiviDisponible = m => { if (!m || m.kind !== 'disponible' || (m.status !== 'disponible' && !(m.status === 'plus_vue' && m.platform === 'Hiflow' && m.fees && m.fees.devis_numero))) return false;
    if (clesAcceptees().has(m.platform + '|' + m.external_id) || (m.fees && m.fees.devis_accepte === 1)) return false;
    if (m.platform === 'Hiflow' && m.fees && Number(m.fees.devis_refuse) === 1) return false;   // devis refusé / expiré / annulé (marqué par le téléphone, APK 2.33)
    if (PLAQUE_VILLE.test(String(m.from_city || '')) || PLAQUE_VILLE.test(String(m.to_city || ''))) return false;
    const d = Date.parse(m.delivery_end || m.delivery_start || m.pickup_start || (m.pickup_text ? String(m.pickup_text).replace(' ', 'T') : '') || ''); return !(Number.isFinite(d) && d < Date.now()); };   // V123 : plus aucune marge — une mission dont l'heure est dépassée disparaît toute seule   // V122 : une mission DriiveMe dont la période est finie (ex. « ven. 09/10 00:00-23:59 » vue le 10/10) n'est plus disponible
  // V278 : filtre « Devis / acceptées » : missions disponibles avec devis envoyé + missions acceptées à venir
  const listeDevis = (mode) => deLEdition(etat.missions).filter(m => { if (!m) return false; if (m.kind === 'disponible') return mode !== 'acceptees' && estSuiviDisponible(m) && !!(m.fees && m.fees.devis_numero); if (m.kind === 'acceptee') { if (mode === 'devis') return false; if (m.status === 'annulee' || m.status === 'terminee') return false; const d = Date.parse(m.delivery_end || m.delivery_start || m.pickup_start || ''); return !(Number.isFinite(d) && d < Date.now()); } return false; });
  const deliveryCarSource = () => (etat.sources || []).find(s => plateformeVisible(s.platform) && s.platform === 'DeliveryCar');
  function vueMissions() {
    const dispo = etat.missions.filter(estDisponible);
    const source = deliveryCarSource(), revues = dispo.filter(m => !FI.deliveryCarNonRevue(m, source));
    const puces = (plateformesVisibles().length > 1 ? ['toutes'].concat(plateformesVisibles()) : []).map(p => `<button class="puce${etat.filtre === p ? ' actif' : ''}" data-filtre="${p}">${p === 'toutes' ? 'Toutes' : esc(PLATS[p])} ${p === 'toutes' ? revues.length : revues.filter(m => m.platform === p).length}</button>`).join('');
    const aVille = etat.zones.some(z => z.type === 'ville');
    const rapAct = (etat.recherche ? 1 : 0) + (etat.tri && etat.tri !== 'recent' ? 1 : 0) + (['acceptees', 'devis'].includes(etat.filtre) ? 1 : 0) + ((etat.plus || {}).dateDeb ? 1 : 0) + ((etat.plus || {}).dateFin ? 1 : 0) + (etat.cote && etat.cote !== 'tous' ? 1 : 0) + (etat.rayon > 0 ? 1 : 0) + (etat.posMax > 0 ? 1 : 0);
    $('ecran').innerHTML = `<div class="puces" role="group" aria-label="Plateformes">${puces}</div>
      ${RT.domicile(etat.reglages) ? `<button id="avecRetour" type="button" class="puce puceRetour${etat.avecRetour ? ' actif' : ''}" aria-pressed="${!!etat.avecRetour}">${libelleAvecRetour()}</button>` : ''}
      <details class="plusFiltres" id="filtresRapides"${etat.rapidesOuvert ? ' open' : ''}><summary>Filtres : recherche, tri, acceptées, devis, dates, lieu, distance, position${rapAct ? ' · <b>' + rapAct + ' actif' + (rapAct > 1 ? 's' : '') + '</b>' : ''}</summary>
      <div class="filtres" style="display:block"><div class="recherche" style="width:100%;margin:6px 0"><input id="recherche" style="width:100%;box-sizing:border-box" type="search" placeholder="Ville, département ou région (3 lettres)" value="${esc(etat.recherche)}" aria-label="Rechercher un lieu" autocomplete="off" aria-autocomplete="list" aria-controls="sugg">
      <div id="sugg" class="sugg" role="listbox" hidden></div></div>
      <select id="tri" aria-label="Trier" style="width:100%;box-sizing:border-box;margin:0 0 6px"><option value="recent">Plus récentes</option><option value="date">Date de départ</option><option value="prix">Prix</option><option value="heure">€/heure</option><option value="proche">Les plus proches de moi</option></select></div>
      <div style="display:flex;gap:6px;margin:6px 0"><button class="puce${etat.filtre === 'acceptees' ? ' actif' : ''}" data-filtre="acceptees" style="flex:1">✅ Acceptées ${listeDevis('acceptees').length}</button><button class="puce${etat.filtre === 'devis' ? ' actif' : ''}" data-filtre="devis" style="flex:1">📝 Devis envoyés ${listeDevis('devis').length}</button></div>
      <div class="ligneFiltres"><label>Date début<input id="fDateDeb" type="date" value="${esc((etat.plus || {}).dateDeb || '')}"></label><label>Date fin<input id="fDateFin" type="date" value="${esc((etat.plus || {}).dateFin || '')}"></label></div>
      <div class="ligneFiltres"><select id="cote" aria-label="Lieu cherché">${Object.entries(COTES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
      <select id="rayon" aria-label="Autour de la ville"${aVille ? '' : ' disabled'}><option value="0">Ville exacte</option><option value="20">Max 20 km de la ville</option><option value="50">Max 50 km de la ville</option><option value="100">Max 100 km de la ville</option></select></div>
      <div class="lignePos"><select id="posSource" aria-label="Chercher depuis"><option value="position">Depuis ma position GPS</option><option value="domicile">Depuis mon domicile</option></select><button id="btnPos" class="second" type="button">📍 Ma position</button><select id="posMax" aria-label="Distance maximale depuis ma position"><option value="0">Distance max à vol d’oiseau : sans limite</option>${[20, 50, 100, 150, 200, 300].map(k => `<option value="${k}">Max ${k} km à vol d’oiseau</option>`).join('')}</select><span class="doux" id="posInfo"></span></div>
      </details>
      ${blocPlusFiltres(dispo)}
      <div class="zones" id="zones"></div>
      ${etat.erreur ? `<p class="erreur">${esc(etat.erreur)}</p>` : ''}<div id="liste"></div>`;
    $('tri').value = etat.tri; $('cote').value = etat.cote; $('rayon').value = String(etat.rayon);
    { const dr = $('filtresRapides'); if (dr) dr.ontoggle = () => { etat.rapidesOuvert = dr.open; }; }
    { const br = $('avecRetour'); if (br) br.onclick = () => { etat.avecRetour = !etat.avecRetour; afficher(); }; }
    calculerRetoursListe();
    // 30/12/2026 (Laurent) : « Acceptées » et « Devis envoyés » se désactivent en les touchant une seconde fois.
    for (const b of document.querySelectorAll('[data-filtre]')) b.onclick = () => { const v = b.dataset.filtre; etat.filtre = (v === 'devis' || v === 'acceptees') && etat.filtre === v ? 'toutes' : v; memoriser(); afficher(); };
    for (const b of document.querySelectorAll('[data-zone]')) b.onclick = () => { etat.zones.splice(Number(b.dataset.zone), 1); memoriser(); afficher(); };
    $('tri').onchange = ev => { etat.tri = ev.target.value; memoriser(); listeMissions(); };
    $('cote').onchange = ev => { etat.cote = ev.target.value; memoriser(); };
    for (const id of ['fDateDeb', 'fDateFin']) $(id).onchange = () => { etat.plus = { ...etat.plus, dateDeb: $('fDateDeb').value, dateFin: $('fDateFin').value }; memoriser(); listeMissions(); };
    $('rayon').onchange = ev => { etat.rayon = Number(ev.target.value); memoriser(); listeMissions(); };
    $('posMax').value = String(etat.posMax); $('posSource').value = sourceRecherche(); $('posSource').onchange = ev => { ecrireLocal('cp_depuis', ev.target.value); if (ev.target.value === 'domicile' && !RT.domicile(etat.reglages)) toast('Renseigne ton domicile dans les Réglages'); listeMissions(); }; infoPosition();
    $('btnPos').onclick = () => localiser(true);
    $('posMax').onchange = ev => { etat.posMax = Number(ev.target.value); memoriser(); if (etat.posMax > 0 && sourceRecherche() === 'position' && !positionRecente(60)) localiser(false); else listeMissions(); };
    brancherPlusFiltres();
    const champ = $('recherche');
    champ.oninput = () => { etat.recherche = champ.value; memoriser(); montrerSuggestions(); clearTimeout(vueMissions.t); vueMissions.t = setTimeout(listeMissions, 250); };
    champ.onkeydown = ev => { if (ev.key === 'Enter') { const p = document.querySelector('#sugg button'); if (p && !$('sugg').hidden) { ev.preventDefault(); p.click(); } } else if (ev.key === 'Escape') $('sugg').hidden = true; };
    listeMissions();
  }
  // V137 : position du téléphone (service de localisation de Google sur Android), demandée UNE FOIS quand on touche « Ma position » ou qu'on choisit une distance — jamais en continu. Gardée seulement sur ce téléphone (jamais envoyée au serveur).
  // V138 : on cherche depuis « ma position » (GPS) ou depuis le domicile habituel (réglages) — au choix, gardé sur ce téléphone.
  const sourceRecherche = () => lireLocal('cp_depuis', 'position') === 'domicile' ? 'domicile' : 'position';
  // 29/11/2026 (Laurent : « il faut que cette vérification soit faite entre les deux adresses geocodées des deux
  // villes [...], pas une ville eloignée ») : pointRecherche() ne regardait que la ville du domicile (réglages,
  // synchronisés), jamais l'adresse exacte saisie dans Paramètres (cp_domicile_exact, gardée sur ce téléphone) —
  // alors que cette adresse précise est déjà prioritaire ailleurs dans l'app (recherche de transports). On
  // l'utilise ici aussi en priorité quand elle est renseignée et géolocalisée.
  const domicilePrecis = () => { const a = (etat.reglages?.domicile_exact || lireLocal('cp_domicile_exact', null)); return a && Number.isFinite(a.lat) && Number.isFinite(a.lon) ? { lat: a.lat, lng: a.lon, precision: a.precision === 'adresse' ? 'adresse' : 'rue' } : null; };
  const pointRecherche = () => sourceRecherche() === 'domicile' ? (domicilePrecis() || RT.domicile(etat.reglages)) : etat.pos;
  // Un repli au niveau « departement » (chef-lieu, ex. Annecy pour toute la Haute-Savoie) peut tomber par pure
  // coïncidence tout près du domicile ou très loin de la vraie commune : jamais assez fiable pour un affichage
  // en kilomètres qui se veut une vérification entre deux adresses géocodées. On n'affiche rien plutôt qu'un
  // chiffre trompeusement précis dans ce cas (la carte masque alors simplement la ligne « à vol d'oiseau »).
  const kmVolOiseau = m => { const p = pointRecherche(), c = p ? G.coordonnees(m, 'origin') : null; return c && c.precision !== 'departement' ? Math.round(G.volOiseauKm(p, c)) : null; };
  const positionRecente = minutes => !!(etat.pos && Date.now() - etat.pos.at < minutes * 60000);
  function infoPosition() {
    const i = $('posInfo'); if (!i) return;
    i.textContent = etat.pos ? 'Position prise il y a ' + (Math.max(1, Math.round((Date.now() - etat.pos.at) / 60000)) < 60 ? Math.max(1, Math.round((Date.now() - etat.pos.at) / 60000)) + ' min' : Math.round((Date.now() - etat.pos.at) / 3600000) + ' h') : (etat.posMax > 0 ? 'Position inconnue : touche « Ma position ».' : '');
  }
  function localiser(manuel) {
    if (!navigator.geolocation) { if (manuel) toast('Ce téléphone ne permet pas la localisation'); return; }
    if (manuel) toast('Localisation…');
    navigator.geolocation.getCurrentPosition(p => {
      etat.pos = { lat: Math.round(p.coords.latitude * 1000) / 1000, lng: Math.round(p.coords.longitude * 1000) / 1000, at: Date.now() };
      ecrireLocal('cp_position', etat.pos); infoPosition(); if ($('liste')) rafraichirLectureMissions(); if (manuel) toast('Position mise à jour'); syncFiltresAlertes();
    }, e => { if (manuel || etat.posMax > 0) toast(e && e.code === 1 ? 'Localisation refusée : autorise-la pour Convoyage (réglages du téléphone ou du site)' : 'Position introuvable pour l’instant'); },
    { enableHighAccuracy: false, timeout: 20000, maximumAge: 5 * 60000 });   // une seule lecture, position récente (≤ 5 min) réutilisée
  }
  // Suivi d'arrivée à la livraison (missions acceptées de l'agenda) : le GPS n'est lu que pendant la fenêtre de la mission et tant que l'application est ouverte.
  // Arrivée = présence de 60 s dans 300 m de l'adresse de livraison (800 m si seule la ville est connue). Les transports retour / jonction partent alors de arrivée + 15 min.
  // GPS basse consommation : une lecture ponctuelle toutes les 10 minutes, jamais un watchPosition continu.
  let suiviTimer = null, suiviRefus = false, suiviReprise = false, suiviLectureEnCours = false; const suiviDedans = new Map();
  function missionsASuivre(quand) {
    const now = Number.isFinite(quand) ? quand : Date.now();
    return (etat.missions || []).filter(m => m.kind === 'acceptee' && !['annulee','terminee','cancelled','canceled','completed'].includes(String(m.status || '').toLowerCase()) && m.platform && m.external_id != null).map(m => ({ m, t: missionTiming(m) })).filter(({ m, t }) => {
      if (arriveeGps(t.key)) return false;
      const p = Date.parse(t.pickup || ''); if (!Number.isFinite(p)) return false;
      const fin = Date.parse(t.deadline || ''); const limite = (Number.isFinite(fin) ? fin : p + 48 * 3600000) + 6 * 3600000;
      const d = G.coordonnees(m, 'destination');
      return now >= p - 3600000 && now <= limite && !!d && d.precision !== 'departement';
    });
  }
  function delaiAvantProchainSuivi(now = Date.now()) {
    let prochain = Infinity;
    for (const m of etat.missions || []) {
      if (m.kind !== 'acceptee' || ['annulee','terminee','cancelled','canceled','completed'].includes(String(m.status || '').toLowerCase()) || !m.platform || m.external_id == null) continue;
      const t = missionTiming(m), p = Date.parse(t.pickup || '');
      if (!Number.isFinite(p) || arriveeGps(t.key)) continue;
      const d = G.coordonnees(m, 'destination');
      if (!d || d.precision === 'departement') continue;
      const start = p - 3600000;
      if (start > now && start < prochain) prochain = start;
    }
    return Number.isFinite(prochain) ? Math.max(1000, prochain - now) : null;
  }
  let suiviSignatureMissions = null, suiviDerniereLectureAt = 0;
  function actualiserSuiviApresSynchro() {
    const signature = JSON.stringify((etat.missions || []).filter(m => m.kind === 'acceptee' && m.platform && m.external_id != null)
      .map(m => { const t = missionTiming(m); return [m.platform,m.external_id,m.status,t.pickup,t.deadline]; })
      .sort((a,b) => String(a[0]+'|'+a[1]).localeCompare(String(b[0]+'|'+b[1]))));
    if (signature === suiviSignatureMissions) return;
    suiviSignatureMissions = signature;
    if (suiviTimer) { clearTimeout(suiviTimer); suiviTimer = null; }
    suiviMaj();
  }
  // Suivi du convoyage : départ constaté au point GPS de prise en charge,
  // puis un relevé persistant toutes les 10 minutes jusqu'à la livraison.
  const SUIVI_CONVOYAGE_KEY = 'cp_suivi_convoyage_v1';
  const SUIVI_CONVOYAGE_INTERVALLE_MS = 10 * 60000;
  // L'itinéraire voiture vers la livraison est réestimé toutes les 5 min,
  // indépendamment des relevés GPS persistés toutes les 10 min : le seuil
  // « arrivée dans 15 min » ne dépend donc pas uniquement d'un relevé sur deux.
  const SUIVI_CONVOYAGE_ETA_INTERVALLE_MS = 5 * 60000;
  const suiviConvoyageEtaEnCours = new Set();
  let suiviConvoyageEtaTimer = null;
  function suiviConvoyageEtaMaj() {
    clearTimeout(suiviConvoyageEtaTimer); suiviConvoyageEtaTimer = null;
    if (suiviRefus || document.hidden) return;
    const missions = missionsASuivre(), store = Object.assign({}, lireLocal(SUIVI_CONVOYAGE_KEY, {}));
    const now = Date.now(); let trajetActif = false;
    for (const {m,t} of missions) {
      const state = store[t.key], last = state?.lastPosition;
      if (state?.status !== 'en_route' || !last) continue;
      const lat = Number(last.lat), lng = Number(last.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      trajetActif = true;
      // Recalcule l'ETA avec la dernière position connue sans réveiller le GPS.
      suiviConvoyageEstimerArrivee(m,t,{lat,lng},now,state);
    }
    ecrireLocal(SUIVI_CONVOYAGE_KEY,store);
    if (trajetActif) suiviConvoyageEtaTimer = setTimeout(suiviConvoyageEtaMaj,SUIVI_CONVOYAGE_ETA_INTERVALLE_MS);
  }
  function suiviConvoyageEnregistrer(m, t, pos, ts) {
    const accuracy = Number(pos.coords.accuracy);
    if (!Number.isFinite(accuracy) || accuracy > 100) return;
    const here = {lat:Number(pos.coords.latitude),lng:Number(pos.coords.longitude)};
    const origin = G.coordonnees(m, 'origin'), destination = G.coordonnees(m, 'destination');
    if (!transportAddressPoint(origin) || !transportAddressPoint(destination)) return;
    const distance = (a,b) => G.volOiseauKm(a,b) * 1000;
    const store = Object.assign({}, lireLocal(SUIVI_CONVOYAGE_KEY, {}));
    let state = store[t.key];
    if (!state) {
      if (distance(here, origin) > 300) return;
      state = {status:'prise_en_charge',pickupDetectedAt:new Date(ts).toISOString(),origin:{lat:origin.lat,lng:origin.lng},destination:{lat:destination.lat,lng:destination.lng},samples:[]};
      store[t.key] = state; ecrireLocal(SUIVI_CONVOYAGE_KEY, store); return;
    }
    if (state.status === 'prise_en_charge') {
      const away = distance(here, origin), speed = Number(pos.coords.speed);
      if (away < 500 || (Number.isFinite(speed) && speed < 1.5 && away < 800)) return;
      state.status = 'en_route'; state.departedAt = new Date(ts).toISOString(); state.lastSampleAt = 0;
    }
    if (state.status !== 'en_route') return;
    // Le suivi de position reste à 10 min, mais l'ETA est actualisée à 5 min
    // pour déclencher le préchargement au plus près du seuil de 15 min.
    suiviConvoyageEstimerArrivee(m,t,here,ts,state);
    store[t.key] = state;
    ecrireLocal(SUIVI_CONVOYAGE_KEY, store);
    if (ts - Number(state.lastSampleAt || 0) < SUIVI_CONVOYAGE_INTERVALLE_MS) return;
    const sample = {at:new Date(ts).toISOString(),lat:here.lat,lng:here.lng,accuracy,speed:Number.isFinite(Number(pos.coords.speed))?Number(pos.coords.speed):null};
    state.samples = (Array.isArray(state.samples)?state.samples:[]).concat(sample).slice(-36);
    state.lastSampleAt = ts; state.lastPosition = sample; store[t.key] = state;
    const keys = Object.keys(store); while (keys.length > 40) delete store[keys.shift()];
    ecrireLocal(SUIVI_CONVOYAGE_KEY, store);
    // L'estimation a déjà été tentée une fois au début de cette acquisition GPS.
    // Ne pas rappeler l'API une seconde fois après l'enregistrement de l'échantillon.
  }
  async function suiviConvoyageEstimerArrivee(m,t,here,ts,state) {
    if (suiviConvoyageEtaEnCours.has(t.key) || state.approcheDeclencheeAt) return;
    const lastAttempt = Date.parse(state.etaAttemptAt || state.etaCheckedAt || '');
    if (Number.isFinite(lastAttempt) && ts - lastAttempt < SUIVI_CONVOYAGE_ETA_INTERVALLE_MS) return;
    // Persister le dernier essai même en cas d'erreur réseau pour éviter de solliciter
    // l'API à chaque position GPS fournie par Android.
    if (state.status !== 'en_route') return;
    state.etaAttemptAt = new Date(ts).toISOString();
    const routes = window.CPRoutes, auth = window.CPAuthenticatedApi, session = auth?.connecte ? auth.session : null;
    let config = window.CP_CONFIG?.anonKey ? window.CP_CONFIG : window.CP_CONFIG_ACTIVE?.anonKey ? window.CP_CONFIG_ACTIVE : null;
    try { if (!config && window.CPNatif?.configuration) config = JSON.parse(window.CPNatif.configuration() || '{}'); } catch (_) {}
    try { if (!config) config = JSON.parse(globalThis.CPAccount?.storage?.getItem('cp_config') || 'null'); } catch (_) {}
    const endpoint = '' /* plus de serveur : routes-pricing.js */;
    if (!routes?.estimate || !session?.access_token || !config?.url || !config?.anonKey) return;
    suiviConvoyageEtaEnCours.add(t.key);
    try {
      const destination = G.coordonnees(m,'destination');
      const route = await routes.estimate({endpoint,accessToken:session.access_token,refreshToken:session.refresh_token,expiresAt:session.expires_at,supabaseUrl:config.url,supabaseApiKey:config.anonKey,origin:here,destination:{lat:Number(destination.lat),lng:Number(destination.lng)},mode:'voiture'});
      const minutes = Number(route?.durationMinutes); if (!Number.isFinite(minutes) || minutes < 0) return;
      const saved = Object.assign({},lireLocal(SUIVI_CONVOYAGE_KEY,{})), current = saved[t.key];
      if (!current || current.status !== 'en_route' || current.approcheDeclencheeAt) return;
      current.etaMinutes = minutes; current.etaCheckedAt = new Date(ts).toISOString();
      current.etaArrivalAt = new Date(ts + minutes * 60000).toISOString();
      let approcheEvent = null;
      if (minutes <= 15) {
        current.etaDepartureAt = new Date(ts + (minutes + MARGE_ARRIVEE_MIN) * 60000).toISOString();
        current.approcheDeclencheeAt = new Date(ts).toISOString();
        transportReturnPlans.set(t.key,current.etaDepartureAt);
        if (transportCacheKey()) saveTransportViews(transportCacheKey()+':plans',t.key,current.etaDepartureAt);
        const clePreparation = t.key + '|' + String(t.pickup).slice(0,10);
        preparees.delete(clePreparation);
        const preparationsEnCache = lireLocal(PREPARATION_TRANSPORTS_KEY,{});
        delete preparationsEnCache[clePreparation];
        ecrireLocal(PREPARATION_TRANSPORTS_KEY,preparationsEnCache);
        approcheEvent = {key:t.key,etaMinutes:minutes,at:current.approcheDeclencheeAt,estimatedArrival:current.etaArrivalAt,transportDeparture:current.etaDepartureAt};
      }
      saved[t.key] = current; ecrireLocal(SUIVI_CONVOYAGE_KEY,saved);
      if (approcheEvent) {
        document.dispatchEvent(new CustomEvent('cp-livraison-approche',{detail:approcheEvent}));
        setTimeout(() => { if (preparationEnCours) setTimeout(preparerTransports,5000); else preparerTransports(); }, 1000);
      }
    } catch (_) { /* indisponibilité du calcul routier : le suivi GPS continue */ }
    finally { suiviConvoyageEtaEnCours.delete(t.key); }
  }
  function suiviTraiter(pos) {
    const acc = Number(pos.coords.accuracy); if (Number.isFinite(acc) && acc > 250) return;
    const vit = pos.coords.speed; // le suivi du convoyage doit aussi enregistrer les positions en roulant
    const here = { lat: pos.coords.latitude, lng: pos.coords.longitude }, ts = Number(pos.timestamp) || Date.now();
    for (const {m,t} of missionsASuivre()) suiviConvoyageEnregistrer(m,t,pos,ts);
    if (typeof vit === 'number' && vit > 3) return; // en roulement : pas de détection d'arrivée, mais le convoyage reste suivi
    for (const { m, t } of missionsASuivre()) {
      const d = G.coordonnees(m, 'destination'), rayon = d.precision === 'ville' ? RAYON_ARRIVEE_VILLE_M : RAYON_ARRIVEE_M;
      const dist = G.volOiseauKm(here, d) * 1000;
      if (dist > rayon) { suiviDedans.delete(t.key); continue; }
      if (!suiviDedans.has(t.key)) suiviDedans.set(t.key, ts);
      // Retour au premier plan (Waze / Google Maps étaient ouverts) : on est déjà sur place, pas besoin d'attendre 60 s ; l'heure retenue est celle du retour dans l'application.
      if (suiviReprise || ts - suiviDedans.get(t.key) >= DUREE_PRESENCE_MS) suiviDemander(m, t, suiviDedans.get(t.key), 'gps');
    }
  }
  // Application Android (APK 2.34+) : Google Maps et Waze annoncent l'arrivée (ou la fin du guidage) ; l'heure est celle de la notification, même application en arrière-plan.
  // L'événement n'est retenu que si la position connue à cet instant (moins de 15 min) est à moins de 500 m de l'adresse de livraison.
  function suiviNavigation() {
    try {
      const N = window.CPNatif; if (!N || typeof N.prendreNavigation !== 'function' || !(etat.missions || []).length) return;
      const evs = JSON.parse(N.prendreNavigation() || '[]'); if (!Array.isArray(evs)) return;
      for (const ev of evs) {
        const at = Number(ev.at); if (!Number.isFinite(at) || Date.now() - at > 24 * 3600000) continue;
        const lat = Number(ev.lat), lng = Number(ev.lng), locAt = Number(ev.loc_at);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(locAt) || Math.abs(at - locAt) > 15 * 60000) continue;
        for (const { m, t } of missionsASuivre(at)) {
          const d = G.coordonnees(m, 'destination'), rayon = d.precision === 'ville' ? 1200 : 500;
          if (G.volOiseauKm({ lat, lng }, d) * 1000 <= rayon) { suiviDemander(m, t, at, 'nav'); break; }
        }
      }
    } catch (_) {}
  }
  // Confirmation d'arrivée : le téléphone DEMANDE « Êtes-vous bien arrivé ? » avant de mettre à jour les transports retour.
  // Déclenché par le GPS / Waze / Google Maps, ou en secours (GPS muet) quand l'heure de livraison estimée est passée.
  const suiviReporte = new Map();
  function suiviDemander(m, t, ts, source) {
    if (arriveeGps(t.key)) return;
    // 20/11/2026 : plus aucune question « Êtes-vous bien arrivé ? ». Dès que le GPS (ou Waze / Google Maps) constate la présence sur place,
    // l'arrivée est enregistrée tout de suite avec l'heure réelle constatée. L'ancien secours (heure prévue dépassée) ne demandait rien de fiable : supprimé.
    if (source !== 'secours') { suiviArrivee(m, t, ts); return; }
    return;
    if ((suiviReporte.get(t.key) || 0) > Date.now()) return;
    if (document.getElementById('cpArrivee')) return;
    suiviReporte.set(t.key, Date.now() + 10 * 60000);
    const d = G.coordonnees(m, 'destination') || {}, lieu = m.to_city || d.ville || m.destination_address || 'la livraison';
    const bar = document.createElement('div'); bar.id = 'cpArrivee'; bar.setAttribute('role', 'alertdialog');
    bar.style.cssText = 'position:fixed;left:8px;right:8px;bottom:70px;z-index:9999;background:#14210f;border:2px solid #4caf50;border-radius:12px;padding:12px;color:#fff;box-shadow:0 4px 18px rgba(0,0,0,.6)';
    bar.innerHTML = '<b>📍 Êtes-vous bien arrivé à ' + esc(lieu) + ' ?</b><div class="doux" style="margin:4px 0 8px">' + (source === 'secours' ? 'L’heure de livraison prévue est passée.' : 'Position détectée à ' + esc(heureP(ts)) + '.') + ' Les transports retour seront recalculés à partir de l’arrivée + 15 min.</div><div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" id="cpArrOui">Oui, arrivé</button><button type="button" id="cpArrNon" class="second">Pas encore</button></div>';
    document.body.appendChild(bar);
    try { detail(m); } catch (_) { }   // la fiche de la mission s'ouvre toute seule à l'approche du point GPS
    $('cpArrOui').onclick = () => { bar.remove(); suiviArrivee(m, t, source === 'secours' ? Date.now() : ts); };
    $('cpArrNon').onclick = () => { bar.remove(); suiviDedans.delete(t.key); suiviReporte.set(t.key, Date.now() + 30 * 60000); };
  }
  function suiviSecours() {
    if (document.hidden || document.getElementById('cpArrivee')) return;
    for (const { m, t } of missionsASuivre()) {
      let f = null; try { f = RT.fin(missionForPlanning(m)); } catch (_) {}
      const prevu = f && Number.isFinite(f.t) ? f.t : Date.parse(t.deadline || '');
      if (Number.isFinite(prevu) && Date.now() >= prevu) { suiviDemander(m, t, Date.now(), 'secours'); break; }
    }
  }
  function suiviArrivee(m, t, ts) {
    const tous = Object.assign({}, lireLocal('cp_arrivees', {})), cles = Object.keys(tous);
    if (cles.length > 40) delete tous[cles[0]];
    tous[t.key] = { arrivee: new Date(ts).toISOString(), detecte: new Date().toISOString() }; ecrireLocal('cp_arrivees', tous);
    suiviDedans.delete(t.key); transportReturnPlans.delete(t.key); if(transportCacheKey())saveTransportViews(transportCacheKey()+':plans',t.key,null); transportViewCache.delete(transportCacheKey()+'|'+t.key); saveTransportViews(transportCacheKey(),t.key,null); etat.planResultat = null;
    toast('📍 Arrivée détectée à ' + heureP(ts) + ' : retour calculé à partir de ' + heureP(ts + MARGE_ARRIVEE_MIN * 60000) + ' (marge 15 min)');
    try { if (etat.onglet === 'agenda') vueAgenda(); } catch (_) {}
    document.dispatchEvent(new CustomEvent('cp-arrivee', { detail: { key: t.key } }));
    suiviMaj();
  }
  function suiviMaj() {
    clearTimeout(suiviTimer); suiviTimer = null;
    const missions = missionsASuivre();
    const suiviStore = Object.assign({}, lireLocal(SUIVI_CONVOYAGE_KEY, {}));
    const trajetActif = missions.some(({t}) => suiviStore[t.key]?.status === 'en_route' && !!suiviStore[t.key]?.lastPosition);
    if (!suiviRefus && !document.hidden && trajetActif) { if (!suiviConvoyageEtaTimer) suiviConvoyageEtaTimer = setTimeout(suiviConvoyageEtaMaj,SUIVI_CONVOYAGE_ETA_INTERVALLE_MS); }
    else { clearTimeout(suiviConvoyageEtaTimer); suiviConvoyageEtaTimer = null; }
    const natif = window.CPNatif && typeof window.CPNatif.demarrerSuiviGps === 'function';
    const actif = !suiviRefus && !document.hidden && (natif || !!navigator.geolocation) && missions.length > 0;
    // GPS ponctuel toutes les 10 min uniquement pendant la fenêtre d'une mission acceptée.
    // Hors mission, un réveil unique est posé à T-1 h de la prochaine prise en charge, sans demander la position.
    const gpsDisponible = natif || !!navigator.geolocation;
    const now = Date.now(), elapsed = suiviDerniereLectureAt > 0 ? Math.max(0, now - suiviDerniereLectureAt) : SUIVI_CONVOYAGE_INTERVALLE_MS;
    const echantillonDu = suiviDerniereLectureAt === 0 || elapsed >= SUIVI_CONVOYAGE_INTERVALLE_MS;
    if (!suiviRefus && !document.hidden && gpsDisponible) {
      const delay = missions.length ? (echantillonDu ? SUIVI_CONVOYAGE_INTERVALLE_MS : Math.max(1000, SUIVI_CONVOYAGE_INTERVALLE_MS - elapsed)) : delaiAvantProchainSuivi();
      if (delay !== null) suiviTimer = setTimeout(() => { suiviTimer = null; suiviMaj(); }, delay);
    }
    // Le point officiel de livraison est résolu en tâche de fond, sans maintenir le GPS allumé.
    for (const { m } of missions) { try { pointsMission(m).catch(() => { }); } catch (_) { } }
    suiviNavigation(); suiviSecours();
    // Android : le service natif continue écran éteint ; les points sont mis en file locale puis traités au retour dans l'application.
    if (natif) {
      try {
        if (missions.length && !suiviRefus) {
          if (echantillonDu) suiviDerniereLectureAt = now;
          const cible = missions.slice().sort((a, b) => Date.parse(a.t.pickup || '') - Date.parse(b.t.pickup || ''))[0];
          const origine = G.coordonnees(cible.m, 'origin');
          const dest = G.coordonnees(cible.m, 'destination');
          if (dest && Number.isFinite(Number(dest.lat)) && Number.isFinite(Number(dest.lng))) {
            const rayon = dest.precision === 'ville' ? RAYON_ARRIVEE_VILLE_M : RAYON_ARRIVEE_M;
            const plat = origine && Number.isFinite(Number(origine.lat)) ? Number(origine.lat) : NaN;
            const plng = origine && Number.isFinite(Number(origine.lng)) ? Number(origine.lng) : NaN;
            window.CPNatif.demarrerSuiviGps(plat, plng, Number(dest.lat), Number(dest.lng), cible.t.key, rayon);
          }
        } else window.CPNatif.arreterSuiviGps();
        const raw = window.CPNatif.prendrePointsSuiviGps();
        const points = JSON.parse(raw || '[]');
        if (Array.isArray(points)) for (const p of points) {
          const lat = Number(p.lat), lng = Number(p.lng), accuracy = Number(p.accuracy), timestamp = Number(p.timestamp);
          if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(timestamp)) continue;
          suiviTraiter({ timestamp, coords: { latitude: lat, longitude: lng, accuracy: Number.isFinite(accuracy) ? accuracy : 9999, speed: null } });
        }
        const arrivRaw = window.CPNatif.prendreArriveesSuiviGps();
        const arriv = JSON.parse(arrivRaw || '[]');
        if (Array.isArray(arriv)) for (const ev of arriv) {
          const cible = missions.find(x => x.t.key === ev.missionKey);
          const ts = Number(ev.timestamp);
          if (cible && Number.isFinite(ts) && !arriveeGps(cible.t.key)) suiviArrivee(cible.m, cible.t, ts);
        }
      } catch (_) { }
      if (!actif) suiviDedans.clear();
      return;
    }
    if (!actif) { suiviDedans.clear(); return; }
    // Web : une lecture unique espacée d'au moins 10 min, jamais watchPosition.
    if (!echantillonDu || suiviLectureEnCours) return;
    if (!suiviLectureEnCours) {
      suiviLectureEnCours = true; suiviDerniereLectureAt = Date.now();
      navigator.geolocation.getCurrentPosition(pos => {
        suiviLectureEnCours = false;
        if (!document.hidden) suiviTraiter(pos);
      }, e => {
        suiviLectureEnCours = false;
        if (e && e.code === 1) { suiviRefus = true; clearTimeout(suiviTimer); suiviTimer = null; toast('Suivi d’arrivée impossible : localisation refusée (réglages du téléphone)'); }
      }, { enableHighAccuracy: false, maximumAge: 0, timeout: 25000 });
    }
  }
  if (typeof document.addEventListener === 'function') document.addEventListener('visibilitychange', () => {
    if (document.hidden) { clearTimeout(suiviTimer); suiviTimer = null; suiviDedans.clear(); }
    else { suiviReprise = true; setTimeout(() => { suiviReprise = false; }, 20000); suiviMaj(); }
  });
  if (typeof navigator !== 'undefined' && navigator.geolocation) setTimeout(suiviMaj, 3000);
  // Préparation à l'avance (application ouverte) : de 12 h à 0 h avant la prise en charge d'une mission ACCEPTÉE de l'agenda, les fichiers d'horaires utiles
  // (aller, jonction, retour) sont téléchargés d'avance (sans être lus, pour ne pas figer l'écran) et gardés sur le téléphone : « Visualisation des transports » démarre sans attente réseau.
  const preparees = new Set(); let preparationEnCours = false;
  const appareilMemoireReduite = () => { try { return window.CPNatif?.modeMemoireReduite?.() === true || (Number(navigator.deviceMemory)>0 && Number(navigator.deviceMemory)<=3); } catch (_) { return false; } };
  async function preparerTransports() {
    // Le préchargement spéculatif n'est pas nécessaire sur un appareil modeste.
    // Le pré-calcul GPS à 15 minutes de la livraison est indépendant et conservé.
    if (preparationEnCours || document.hidden || appareilMemoireReduite()) return;
    const Hub = window.CPTransportHub; if (!Hub || !Hub.makeProviders) return;
    preparationEnCours = true;
    let P;
    try {
      const now = Date.now(), reg = etat.reglages || {};
      const hl = reg.domicile_lat, hn = reg.domicile_lng;
      const home = hl != null && hn != null && hl !== '' && hn !== '' && Number.isFinite(Number(hl)) && Number.isFinite(Number(hn)) ? { lat: Number(hl), lon: Number(hn) } : null;
      const liste = (etat.missions || []).filter(m => m.kind === 'acceptee' && m.platform && m.external_id != null && m.status !== 'annulee' && m.status !== 'terminee')
        .map(m => ({ m, t: missionTiming(m) })).filter(x => Number.isFinite(Date.parse(x.t.pickup || ''))).sort((a, b) => Date.parse(a.t.pickup) - Date.parse(b.t.pickup));
      // 14/12/2026 (Laurent : « BlaBlaCar Bus : erreur », « FlixBus : erreur » — délai fournisseur
      // dépassé sur chaque recherche réelle) : ce préchargement ne fournissait jamais nationalGTFSResources,
      // donc Hub.makeProviders() ne créait même pas les moteurs national_* (cf. transport-mission-hub.js,
      // le bloc national_ est sauté sans flux fourni) — ils n'étaient donc jamais préchargés, contrairement
      // aux réseaux locaux juste en dessous. Fourni désormais, comme le fait déjà chaque recherche réelle.
      P = Hub.makeProviders(window, { nationalGTFSResources: window.CP_NATIONAL_GTFS_RESOURCES || {} });
      const pt = g => { const c = g && Number.isFinite(Number(g.lat)) && Number.isFinite(Number(g.lng)) ? g : null; return c ? { lat: Number(c.lat), lon: Number(c.lng) } : null; };
      for (let i = 0; i < liste.length; i++) {
        const { m, t } = liste[i], debut = Date.parse(t.pickup);
        if (debut - now > 12 * 3600000 || debut - now < -6 * 3600000) continue;
        const cle = t.key + '|' + String(t.pickup).slice(0, 10);
        if (preparees.has(cle)) continue;
        preparees.add(cle);
        while(preparees.size>128)preparees.delete(preparees.values().next().value);
        const suivante = liste[i + 1] ? liste[i + 1].m : null;
        try { await pointsMission(m); if (suivante) await pointsMission(suivante); } catch (_) { }
        const fin = t.planned || t.deadline;
        const o = pt(G.coordonnees(m, 'origin')), d = pt(G.coordonnees(m, 'destination'));
        const taches = [];
        if (home && o) taches.push({ label: 'Aller', from: home, to: o, latestArrival: t.pickup, marginMinutes: 15 });
        if (home && d && fin) taches.push({ label: 'Retour', from: d, to: home, earliestDeparture: fin });
        if (suivante && d && fin && suivante.pickup_start) { const so = pt(G.coordonnees(suivante, 'origin')); if (so) taches.push({ label: 'Jonction', from: d, to: so, earliestDeparture: fin, latestArrival: suivante.pickup_start, marginMinutes: 15 }); }
        for (const tache of taches) {
          // 14/12/2026 : élargi de local_* seul à local_*/national_* — SNCF/FlixBus/BlaBlaCar Bus
          // (national_*) ont désormais eux aussi un prefetch (cf. transport-mission-hub.js) et doivent
          // en profiter ici, sinon ils restent à télécharger en direct pendant la recherche réelle.
          for (const [k, prov] of Object.entries(P)) {
            if (!/^(local_|national_)/.test(k)) continue;
            // 21/12/2026 (Laurent : « blocage 20-30s au retour sur l'app après quelques secondes ») :
            // supprimer `cle` ici faisait reprendre cette mission DEPUIS LE DÉBUT (réseaux déjà précalculés
            // compris) dès le prochain retour au premier plan, au lieu de simplement laisser pour plus tard
            // les réseaux pas encore précalculés. Un aller-retour rapide (quitter l'app puis y revenir)
            // redéclenchait donc le même téléchargement/analyse GTFS coûteux (hors Worker, cf. fil principal)
            // à chaque fois, sans jamais finir. Ce préchargement est purement spéculatif (la vraie recherche
            // retélécharge au besoin si un réseau manque) : on ne retente plus cette mission ce cycle-ci.
            if (document.hidden) return;
            // 14/12/2026 : tache transmis à prefetch() — local_correspondances (ajouté ci-dessous dans
            // transport-mission-hub.js) a besoin du trajet pour savoir quels réseaux précharger
            // (pickFeeds(task)) ; les autres prefetch (local_*/national_*) l'ignorent sans risque.
            try { if (prov.prefetch && prov.enabled(tache)) await prov.prefetch(tache); } catch (_) { }
            await new Promise(r => setTimeout(r, 50));   // laisse l'écran respirer
          }
        }
      }
    } finally { try { P?.dispose?.(); } finally { preparationEnCours = false; } }
  }
  setTimeout(preparerTransports, 8000); setInterval(preparerTransports, 15 * 60000);
  // 21/12/2026 (Laurent : « blocage 20-30s au retour sur l'app après quelques secondes ») : un aller-retour
  // bref (quelques secondes, ex. notification consultée puis retour) relançait ce préchargement spéculatif
  // 3 s après chaque retour au premier plan, avec le risque qu'une mission reste « en cours » (cf. ci-dessus)
  // et redéclenche un téléchargement/analyse GTFS coûteux à répétition. Un délai plus long laisse les
  // allers-retours brefs tranquilles ; seule une absence réellement significative relance le préchargement.
  if (typeof document.addEventListener === 'function') document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(preparerTransports, 30000); });
  // Suggestions dès 3 lettres (ou un numéro de département) : villes, départements, régions.
  function montrerSuggestions() {
    const box = $('sugg'); if (!box) return;
    const l = G.suggestions(etat.recherche, { villes: villesConnues(), max: 7 }); chargerVillesNet(etat.recherche, montrerSuggestions);
    if (!l.length) { box.hidden = true; box.innerHTML = ''; return; }
    box.innerHTML = l.map((s, i) => `<button role="option" data-sugg="${i}">${esc(s.libelle)}<small>${esc(s.detail)}</small></button>`).join('');
    box.hidden = false;
    for (const b of box.querySelectorAll('[data-sugg]')) b.onclick = () => {
      const s = l[Number(b.dataset.sugg)];
      const z = s.type === 'ville' ? { type: 'ville', nom: s.nom, dep: s.dep, pays: s.pays || null, geonamesId: s.geonamesId || null, codeInsee: s.codeInsee || null, lat: s.lat, lng: s.lng } : { type: s.type, code: s.code };
      z.cote = etat.cote;
      if (!etat.zones.some(x => x.type === z.type && x.cote === z.cote && (x.code || [x.nom,x.dep,x.pays,x.geonamesId,x.codeInsee].join('|')) === (z.code || [z.nom,z.dep,z.pays,z.geonamesId,z.codeInsee].join('|')))) etat.zones.push(z);
      etat.recherche = ''; memoriser(); afficher();
    };
  }
  // V274 : lignes des filtres appliqués au-dessus de la liste, avec une croix pour retirer chaque filtre
  function puces(q) {
    const P = [], plus = etat.plus || {};
    const add = (cle, txt) => P.push('<button type="button" class="puceFiltre" data-rm="' + esc(cle) + '" aria-label="Retirer ce filtre" style="font-size:.85rem;padding:3px 10px;border-radius:14px;border:1px solid #c9a227;background:#2a2108;color:#f5d26b;cursor:pointer">' + esc(txt) + ' <b>✕</b></button>');
    if (etat.filtre !== 'toutes') add('plateforme', etat.filtre === 'devis' ? 'Filtre : devis envoyés (en attente d’acceptation)' : etat.filtre === 'acceptees' ? 'Filtre : missions acceptées' : 'Plateforme : ' + etat.filtre);
    { const grp = {}; etat.zones.forEach((z, i) => { const c = z.cote || 'tous'; (grp[c] = grp[c] || []).push([i, G.libelleZone(z)]); });   // V279 : une seule ligne par côté (départ / arrivée / les deux), villes à la suite
      Object.keys(grp).forEach(c => P.push('<span class="puceFiltre" style="font-size:.85rem;padding:3px 10px;border-radius:14px;border:1px solid #c9a227;background:#2a2108;color:#f5d26b">' + esc(COTES[c] || 'Lieu') + ' : ' + grp[c].map(([i, t]) => '<span data-rm="zone:' + i + '" role="button" aria-label="Retirer ' + esc(t) + '" style="cursor:pointer;white-space:nowrap">' + esc(t) + ' <b>✕</b></span>').join(', ') + '</span>')); }
    if (etat.zones.length && etat.rayon > 0) add('rayon', 'Max ' + etat.rayon + ' km de la ville');
    if (etat.posMax > 0) add('posMax', 'Max ' + etat.posMax + ' km à vol d’oiseau depuis ' + (sourceRecherche() === 'domicile' ? 'mon domicile' : 'ma position'));
    if (q) add('recherche', 'Recherche : ' + etat.recherche);
    const dj = s => { const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(String(s || '')); return m ? m[3] + '/' + m[2] : String(s); };
    [['client', 'Client : ', ''], ['type', 'Véhicule : ', ''], ['energie', 'Motorisation : ', ''], ['marque', 'Marque : ', ''], ['kmMin', 'Longueur min : ', ' km'], ['kmMax', 'Longueur max : ', ' km'], ['dureeMax', 'Durée max : ', ' h'], ['dateDeb', 'Départ à partir du ', ''], ['dateFin', 'Livraison jusqu’au ', '']].forEach(([k, pre, suf]) => { const v = plus[k]; if (v !== null && v !== undefined && v !== '') add('plus:' + k, pre + (k === 'dateDeb' || k === 'dateFin' ? dj(v) : v) + suf); });
    return { n: P.length, h: P.join('') };
  }
  const retirerPuce = cle => { if (cle === 'plateforme') etat.filtre = 'toutes'; else if (cle === 'rayon') etat.rayon = 0; else if (cle === 'posMax') etat.posMax = 0; else if (cle === 'recherche') etat.recherche = ''; else if (cle.startsWith('zone:')) etat.zones.splice(Number(cle.slice(5)), 1); else if (cle.startsWith('plus:')) { etat.plus = Object.assign({}, etat.plus); delete etat.plus[cle.slice(5)]; } memoriser(); afficher(); };
  function normaliserRechercheMission(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
  function kmDeMoi(m) { const p = pointRecherche(), c = p ? G.coordonnees(m, 'origin') : null; return c && c.precision !== 'departement' ? G.volOiseauKm(p, c) : null; }
  function appliquerFiltresMissions(l, q, plus = etat.plus) {
    l = G.filtrer(l, etat.zones, etat.rayon);
    l = FI.appliquer(l, plus, m => CALC.dureeEstimee(m).heures);   // V96 : client, véhicule, distance, durée
    // V137/V138 : distance maximale DEPUIS MA POSITION, comptée À VOL D'OISEAU ; départ de position inconnue → gardé.
    // V250 : un point de repli « departement » (chef-lieu, faute de ville géocodée) est trop grossier pour filtrer
    // ou trier par distance — une ville peut être très proche OU très loin de son chef-lieu. On le traite comme
    // une distance inconnue (gardé par le filtre, en fin de tri), cohérent avec l'affichage (kmVolOiseau ci-dessous).
    if (etat.posMax > 0 && pointRecherche()) l = l.filter(m => { const d = kmDeMoi(m); return d == null || d <= etat.posMax; });
    // Texte libre (sans choisir de suggestion) : recherche simple, comme avant.
    if (q) l = l.filter(m => q.split(/[\s,]+/).filter(Boolean).some(t => [m.from_city, m.to_city, G.departementMission(m, 'origin'), G.departementMission(m, 'destination'), m.origin_address, m.destination_address].some(v => normaliserRechercheMission(v).includes(t))));
    return l;
  }
  function alertesVisibles(alertes = etat.alertes) {
    const l = seulesNouvelles(alertes);
    const q = normaliserRechercheMission(etat.recherche);
    const filtre = etat.filtre;
    if (filtre === 'devis' || filtre === 'acceptees') return [];
    const filtreActif = (filtre && filtre !== 'toutes') || q || etat.zones.length ||
      (etat.posMax > 0 && pointRecherche()) || FI.actifs(etat.plus || {});
    if (!filtreActif) return l;
    const cle = m => JSON.stringify([m.platform, String(m.external_id)]);
    const cibles = new Set(l.filter(a => a.external_id != null).map(cle));
    const missions = etat.missions.filter(m => estDisponible(m) && cibles.has(cle(m)) &&
      (filtre === 'toutes' || !filtre || m.platform === filtre));
    const correspondantes = new Set(appliquerFiltresMissions(missions, q).map(cle));
    // L'alerte retour reçue pendant une mission ignore le filtre de date (le retour se fait le jour même).
    const sansDate = new Set(appliquerFiltresMissions(missions, q, { ...(etat.plus || {}), dateDeb: '', dateFin: '' }).map(cle));
    const pendantMission = a => String(a.message || '').startsWith('🏠 Retour vers ton domicile');
    return l.filter(a => a.external_id != null && (pendantMission(a) ? sansDate : correspondantes).has(cle(a)));
  }
  function listeMissions(conserverPage = false) {
    if (window.CPPh) window.CPPh('rendu de la liste des missions');
    planifierGps();
    const zoneListe = $('liste'); if (!zoneListe) return;
    const memoireReduite = appareilMemoireReduite();
    const taillePage = memoireReduite ? 40 : 80;
    if (conserverPage !== true) zoneListe.__cpMissionLimit = taillePage;
    const limite = zoneListe.__cpMissionLimit || taillePage;
    const q = normaliserRechercheMission(etat.recherche);
    let l = etat.missions.filter(estDisponible);
    const total = l.length;
    if (etat.filtre === 'devis' || etat.filtre === 'acceptees') l = listeDevis(etat.filtre); else if (etat.filtre !== 'toutes') l = l.filter(m => m.platform === etat.filtre);
    // 30/12/2026 (Laurent : « ça doit toujours s'afficher ») : devis envoyés et acceptées ignorent tous les filtres.
    const suivies = etat.filtre === 'devis' || etat.filtre === 'acceptees';
    if (!suivies) l = appliquerFiltresMissions(l, q);
    if (!suivies && etat.avecRetour) l = l.filter(m => retoursListe.cles.has(cleLiaisons(m)));
    const cache = new Map(), ph = m => { if (!cache.has(m)) cache.set(m, renta(m)); return cache.get(m); };
    // Une mission commencée les jours précédents et encore ouverte est rangée à la date du jour.
    const jourParisDe = jourParisMemo;
    const dateListe = m => { const d = Date.parse(m.pickup_start || ''), f = Date.parse(m.pickup_end || m.delivery_end || ''); return d < Date.now() && f >= Date.now() && jourParisDe(d) < jourParisDe(Date.now()) ? Date.now() : d; };
    const jourListe = m => { const d = dateListe(m); return Number.isFinite(d) ? jourParisDe(d) : '9999'; };
    if (etat.tri === 'prix') l.sort((a, b) => (b.fee || 0) - (a.fee || 0));
    else if (etat.tri === 'heure') l.sort((a, b) => (ph(b).parHeure || 0) - (ph(a).parHeure || 0));
    else if (etat.tri === 'proche' && pointRecherche()) l.sort((a, b) => (kmDeMoi(a) ?? 1e9) - (kmDeMoi(b) ?? 1e9));
    else if (etat.tri === 'date') { const t = m => { const d = Date.parse(m.pickup_start || ''); return Number.isFinite(d) ? d : Infinity; }; l.sort((a, b) => { const x = t(a), y = t(b), jx = jourListe(a), jy = jourListe(b); return jx !== jy ? (jx < jy ? -1 : 1) : x === y ? 0 : x < y ? -1 : 1; }); }   // V146 : date ET heure de départ (la plus proche en haut), toutes plateformes mélangées ; sans date → en bas
    else l.sort((a, b) => String(b.first_seen_at || '').localeCompare(String(a.first_seen_at || '')) || String(a.pickup_start || '9').localeCompare(String(b.pickup_start || '9')));   // V99 : les plus récemment parues en haut
    const source = deliveryCarSource();
    const anciennes = l.filter(m => FI.deliveryCarNonRevue(m, source));
    l = l.filter(m => !FI.deliveryCarNonRevue(m, source));
    listeAffichee = l.concat(anciennes);
    const nonRevues = anciennes.length ? `<details class="plusFiltres"><summary>Delivery Car · ${anciennes.length} offre(s) non revue(s) au dernier balayage</summary><p class="doux">Disponibilité à vérifier dans Delivery Car.</p>${anciennes.map((m, i) => carteMission(m, l.length + i)).join('')}</details>` : '';
    const lesPuces = puces(q);
    const htmlListe = `${suivies ? `<p class="doux" id="compte">${l.length} mission(s) · toutes affichées, vos filtres ne s’appliquent pas ici</p>` : lesPuces.n ? `<details id="puces" class="filtresActifs"><summary>${lesPuces.n} filtre${lesPuces.n > 1 ? 's' : ''} actif${lesPuces.n > 1 ? 's' : ''}</summary><div>${lesPuces.h}</div></details><p class="doux" id="compte">${l.length} mission(s) sur ${total} correspondent à tes filtres <button id="toutVoir" class="lienBouton">Tout afficher</button></p>` : ''}` +
      (l.length ? (() => { let jr = ''; return l.slice(0,limite).map((m, i) => { let h = ''; { const d = dateListe(m); const j = Number.isFinite(d) ? new Date(d).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : 'Date à préciser'; if (j !== jr) { h = '<div class="jour">' + esc(j) + '</div>'; jr = j; } } return h + carteMission(m, i); }).join(''); })() : `<div class="vide">${total ? 'Aucune mission ne correspond à tes filtres.' : 'Aucune mission reçue pour l’instant. Vérifie que l’extension de ton ordinateur est connectée à ton compte (Sources → Application téléphone).'}</div>`) + (l.length > limite ? `<p class="doux">${limite} missions affichées sur ${l.length}</p><button id="cpMissionsPlus" class="second" type="button">Afficher les ${Math.min(taillePage,l.length-limite)} missions suivantes</button>` : '') + nonRevues;
    // Identical refresh: keep existing cards, focus, expanded details and scroll.
    if (zoneListe.__cpRenderedHtml === htmlListe) return;
    zoneListe.innerHTML = htmlListe;
    zoneListe.__cpRenderedHtml = htmlListe;
    // Filtres actifs repliés ; l'état ouvert est gardé quand la liste se redessine (ex. après le retrait d'un filtre).
    const actifs = zoneListe.querySelector?.('#puces');
    if (actifs) { actifs.open = zoneListe.__cpPucesOuvert === true; actifs.ontoggle = () => { zoneListe.__cpPucesOuvert = actifs.open; }; }
    for (const b of zoneListe.querySelectorAll('.mission')) b.onclick = () => detail(listeAffichee[Number(b.dataset.i)]);
    for (const b of zoneListe.querySelectorAll('[data-rm]')) b.onclick = ev => { ev.stopPropagation(); retirerPuce(b.dataset.rm); };
    const plus = $('cpMissionsPlus');
    if (plus) plus.onclick = () => { const ancres = ancreLectureMissions(); zoneListe.__cpMissionLimit = limite + taillePage; listeMissions(true); restaurerLectureMissions(ancres); const suivante = zoneListe.querySelector('.mission[data-i="'+limite+'"]'); suivante?.scrollIntoView?.({block:'nearest'}); };
    const tv = $('toutVoir'); if (tv) tv.onclick = () => { etat.zones = []; etat.recherche = ''; etat.plus = {}; etat.filtre = 'toutes'; etat.avecRetour = false; memoriser(); afficher(); };   // V99 : retirer tous les filtres d'un coup
  }
  // V79 : Agenda complet — états (à venir, en cours, passée, annulée ?, terminée), conflits horaires, modifications.
  const ETATS = { en_cours: ['en cours', 'ok'], annulee: ['annulée', 'ko'], terminee: ['terminée', ''], passee: ['passée', ''], date_inconnue: ['date à préciser', 'nv'] };
  // Une annulation tardive est une prestation prévue, pas un encaissement confirmé.
  function mentionAnnulation(m) {
    if (m.status !== 'annulee') return '';
    if (m.annulee_par_moi) {
      const o = (lireLocal('cp_annul', {}) || {})[m.platform+'|'+m.external_id] || {};
      const at = Date.parse(o.at || ''), pickup = Date.parse(m.pickup_start || '');
      const hours = (pickup-at)/3600000;
      const delay = Number.isFinite(hours) ? (hours < 0 ? 'après la prise en charge' : Math.floor(hours)+' h '+Math.floor((hours%1)*60)+' min avant la prise en charge') : 'date d’annulation à préciser';
      return 'Annulée par toi — '+delay+' — '+(o.pen != null ? 'pénalité : '+euros(Number(o.pen)) : Number.isFinite(hours)&&hours>72 ? 'pénalité selon conditions de la plateforme' : 'pénalité à confirmer par la plateforme');
    }
    const annulation = (m.modifications || []).filter(z => z.champ === 'statut' && z.a === 'annulee').map(z => Date.parse(z.le || '')).filter(Number.isFinite).sort((a,b)=>b-a)[0];
    const depart = Date.parse(m.pickup_start || '');
    const montant = Number(m.fee);
    const tardive = Number.isFinite(annulation) && Number.isFinite(depart) && annulation >= depart;
    return 'Annulée par la plateforme' + (m.client ? ' · ' + m.client : '') +
      (tardive && m.fee != null && Number.isFinite(montant) && montant > 0 ? ' — prestation prévue à 100 % : ' + euros(montant) + ' (à confirmer sur facture)' : '');
  }
  function vueAgenda() {
    const agendaMissions = planningMissions();
    const A = window.CPAgenda.analyser(agendaMissions, etat.reglages);
    const items = A.items.filter(x => etat.agendaTout || !((x.etat === 'passee' || x.etat === 'terminee') && (x.fin ? x.fin.t : x.debut) != null && Date.now() - (x.fin ? x.fin.t : x.debut) > 7 * 86400000));
    const debutAff = x => { try { if (hfDates(x.mission)) { const t = Date.parse(hfPk(x.mission)); if (Number.isFinite(t)) return t; } } catch (_) {} return x.debut; };   // V241 : la date du groupe = la date de prise en charge affichée sur la fiche
    items.sort((x, y) => (debutAff(y) ?? -1) - (debutAff(x) ?? -1));   // V90 : les plus récentes (dates les plus lointaines) en haut ; date inconnue en bas
    const caches = A.items.length - items.length;
    listeAffichee = items.map(x => x.mission);
    if (!A.items.length) { $('ecran').innerHTML = '<div class="vide">Aucune mission acceptée. Elles arrivent automatiquement depuis « Mes trajets » (Hiflow), « Mes réservations » (DriiveMe), « Missions réservées » (Otoqi) et « Propositions réservées » (Pop Valet), ou d’un e-mail de confirmation Hiflow collé dans l’extension.</div>'; return; }
    const resume = RT.resumeAgenda(agendaMissions.map(missionAvecHoraires), etat.reglages);
    // V139 : plus de bandeau « N conflits » dans l'Agenda (les estimations produisaient des dizaines de faux conflits).
    let html = false && A.conflits.length ? `<div class="carte conflit" id="conflits"><h2>⚠️ ${A.conflits.length} conflit${A.conflits.length > 1 ? 's' : ''} dans ton agenda</h2>${A.conflits.map(c => `<p>${esc(window.CPAgenda.libelleConflit(c))}</p>`).join('')}<p class="doux">Estimation (durées et liaisons approximatives) : vérifie sur les plateformes.</p></div>` : '';
    let jour = '';
    items.forEach((x, i) => {
      const m = x.mission, te = debutAff(x), d = te != null ? new Date(te) : null;
      const j = d ? d.toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : 'Date à préciser';
      if (j !== jour) { html += `<div class="jour">${esc(j)}</div>`; jour = j; }
      const nb = (x.etat === 'a_venir' || x.etat === 'en_cours') ? resume[x.cle] : 0;
      const e = x.etat === 'annulee' && m.annulee_par_moi ? ['annulée par toi', 'ko'] : ETATS[x.etat];
      const modifs = (m.modifications || []).filter(z => z.champ !== 'statut').slice(-2);
      const extra = (e ? `<div><span class="etiq ${e[1]}">${esc(x.etat === 'annulee' ? mentionAnnulation(m) : e[0])}</span></div>` : '') +
        modifs.map(z => `<div class="modifLigne">✏️ ${esc(window.CPAgenda.libelleModification(z))}</div>`).join('') +
        (nb ? `<div class="retoursBadge">🔁 ${nb} retour${nb > 1 ? 's' : ''} possible${nb > 1 ? 's' : ''} après cette mission</div>` : '');
      html += carteMission(m, i, extra, agendaDateBlocks(m,x.fin)).replace('class="mission', `class="mission etat-${x.etat}${''}`);
    });
    if (caches || etat.agendaTout) html += `<button id="agTout" class="second" style="width:100%;margin-top:10px">${etat.agendaTout ? 'Masquer les missions passées' : 'Afficher les ' + caches + ' mission(s) passée(s) de plus de 7 jours'}</button>`;
    $('ecran').innerHTML = html;
    for (const b of document.querySelectorAll('.mission')) b.onclick = () => { const item = items[Number(b.dataset.i)]; if (item) detail(item.mission); };
    const t = $('agTout'); if (t) t.onclick = () => { etat.agendaTout = !etat.agendaTout; afficher(); };
  }
  // ---------- V80 : planning sur plusieurs jours ----------
  const PL = window.CPPlanning;
  const demainParis = () => { const d = new Date(Date.now() + 86400000); return d.toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' }); };
  function vuePlanning() {
    const p = etat.plan = { date: demainParis(), heure: '06:00', fin: '22:00', jours: 3, nuits: 2, hotel: 60, hotelOn: false, seuil: 150, zones: [], rayon: 50, acc: true, tri: 'net', ...(etat.plan || {}) };
    if (!p.date || p.date < new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' })) p.date = demainParis();
    const opt = (l, v, f) => l.map(x => `<option value="${x}"${String(x) === String(v) ? ' selected' : ''}>${f(x)}</option>`).join('');
    const dom = RT.domicile(etat.reglages);
    $('ecran').innerHTML = `<div class="carte plusFiltres"><h2>🗺️ Préparer plusieurs jours</h2>
      ${dom ? `<p class="doux">Départ et retour : ${esc(etat.reglages.domicile_ville)} (Réglages). Liaisons, marge et attente maximale : tes réglages.</p>` : '<p class="erreur">Renseigne d’abord la ville de ton domicile dans Réglages → « Approche, retours et liaisons ».</p>'}
      <div class="mjBloc"><h3>📅 Quand</h3><div class="grilleFiltres"><div><label for="pDate">Départ le</label><input id="pDate" type="date" value="${esc(p.date)}"></div>
      <div><label for="pJours">Durée</label><select id="pJours">${opt([1, 2, 3, 4, 5, 6, 7], p.jours, x => x + ' jour' + (x > 1 ? 's' : ''))}</select></div>
      <div><label for="pHeure">Journée à partir de</label><input id="pHeure" type="time" value="${esc(p.heure)}"></div>
      <div><label for="pFin">Fini au plus tard à</label><input id="pFin" type="time" value="${esc(p.fin)}"></div></div><p class="doux">Heures valables chaque jour, trajets compris.</p></div>
      <div class="mjBloc"><h3>🌙 Nuits et priorité</h3><div class="grilleFiltres"><div><label for="pNuits">Nuits dehors (max)</label><select id="pNuits">${opt([0, 1, 2, 3, 4, 5, 6], p.nuits, x => x ? x + ' nuit' + (x > 1 ? 's' : '') : 'aucune')}</select></div>
      <div><label for="pTri">Priorité</label><select id="pTri"><option value="net"${p.tri === 'net' ? ' selected' : ''}>Gagner le plus</option><option value="jour"${p.tri === 'jour' ? ' selected' : ''}>Meilleur € par jour</option><option value="heure"${p.tri === 'heure' ? ' selected' : ''}>Meilleur €/heure</option></select></div></div></div>
      <details class="mjBloc" id="pOptions"${etat.planOptions ? ' open' : ''}><summary>⚙️ Hôtel, domicile et zones${p.zones.length ? ' · ' + p.zones.length + ' zone' + (p.zones.length > 1 ? 's' : '') : ''}${p.hotelOn ? ' · hôtel ' + esc(p.hotel) + ' €' : ''}</summary>
      <div class="grilleFiltres"><div><label for="pHotelOn">Frais d’hôtel</label><label style="margin:0;display:flex;align-items:center;gap:8px;min-height:44px;color:var(--texte)"><input id="pHotelOn" type="checkbox" style="width:auto;min-height:0"${p.hotelOn ? ' checked' : ''}> à compter</label></div>
      <div><label for="pHotel">Budget par nuit (€)</label><input id="pHotel" type="number" min="0" max="500" step="5" inputmode="numeric" value="${esc(p.hotel)}"${p.hotelOn ? '' : ' disabled'}></div></div>
      <label for="pSeuil">Rentrer dormir chez toi si le départ suivant est à moins de (km)</label><input id="pSeuil" type="number" min="0" max="2000" value="${esc(p.seuil != null ? p.seuil : 150)}">
      <label for="pZone">Zones de travail (vide = toute la France)</label>
      <div class="recherche"><input id="pZone" autocomplete="off" placeholder="Région, département ou ville (3 lettres)" aria-controls="pSugg"><div id="pSugg" class="sugg" role="listbox" hidden></div></div>
      <div class="zones" id="pZones">${p.zones.map((z, i) => `<button class="zone" data-pzone="${i}" aria-label="Retirer cette zone">${esc(G.libelleZone(z))} ✕</button>`).join('')}</div></details>
      <label class="mjCoche"><input id="pAcc" type="checkbox" style="width:auto;min-height:0"${p.acc ? ' checked' : ''}> Inclure mes missions déjà acceptées</label>
      <button id="pGo" style="width:100%;margin-top:12px"${dom ? '' : ' disabled'}>Calculer les meilleurs enchaînements</button></div>
      <div id="pRes"></div>`;
    const lire = () => Object.assign(p, { date: $('pDate').value, heure: $('pHeure').value || '06:00', fin: $('pFin').value || '22:00', jours: Number($('pJours').value), nuits: Number($('pNuits').value), hotel: Math.max(0, Math.min(500, Number($('pHotel').value) || 0)), hotelOn: $('pHotelOn').checked, seuil: Math.max(0, Math.min(2000, Number($('pSeuil').value) || 150)), acc: $('pAcc').checked, tri: $('pTri').value });
    for (const id of ['pDate', 'pHeure', 'pFin', 'pJours', 'pNuits', 'pHotel', 'pSeuil', 'pAcc', 'pTri']) $(id).onchange = () => { lire(); memoriser(); };
    $('pHotelOn').onchange = () => { lire(); memoriser(); $('pHotel').disabled = !p.hotelOn; };   // frais d'hôtel en option (coche)
    for (const b of document.querySelectorAll('[data-pzone]')) b.onclick = () => { lire(); p.zones.splice(Number(b.dataset.pzone), 1); memoriser(); afficher(); };
    $('pZone').oninput = () => {
      const box = $('pSugg'), l = G.suggestions($('pZone').value, { villes: villesConnues(), max: 6 }); chargerVillesNet($('pZone').value, () => { if ($('pZone')) $('pZone').oninput(); });
      box.innerHTML = l.map((x, i) => `<button role="option" data-pz="${i}">${esc(x.libelle)}<small>${esc(x.detail)}</small></button>`).join(''); box.hidden = !l.length;
      for (const b of box.querySelectorAll('[data-pz]')) b.onclick = () => { const x = l[Number(b.dataset.pz)]; lire(); p.zones.push(x.type === 'ville' ? { type: 'ville', nom: x.nom, dep: x.dep, pays: x.pays || null, geonamesId: x.geonamesId || null, codeInsee: x.codeInsee || null, lat: x.lat, lng: x.lng } : { type: x.type, code: x.code }); memoriser(); afficher(); };
    };
    $('pOptions').ontoggle = () => { etat.planOptions = $('pOptions').open; };
    $('pGo').onclick = () => { lire(); memoriser(); p.interdits = []; p.retraits = []; verifOk.clear(); calculerPlanning(); };
    if (etat.planResultat) afficherPlans(etat.planResultat);
  }
  function calculerPlanning() {
    const p = etat.plan, debut = PL.parisVersMs(p.date, p.heure);
    if (debut == null) return toast('Date ou heure invalide');
    const mn = x => { const q = String(x || '').split(':').map(Number); return q[0] * 60 + (q[1] || 0); };
    const dom = domicilePrecis() || RT.domicile(etat.reglages);
    const res = PL.planifier(planningMissions().map(m => m.kind === 'acceptee' ? m : missionAvecHoraires(m)), etat.reglages, { debut, domicile: dom && { ...dom, nom: etat.reglages?.domicile_ville || 'domicile' }, jours: p.jours, heureFin: mn(p.fin || '22:00'), nuits_max: p.nuits, budget_hotel: p.hotelOn ? p.hotel : 0, seuil_dom: p.seuil, zones: p.zones, rayon: p.rayon, inclureAcceptees: p.acc, tri: p.tri, tous: true, kmMax: etat.planKmEntre || 25, interdits: p.interdits || [] });
    etat.planResultat = res; afficherPlans(res);
    const r = $('pRes'); if (r) r.scrollIntoView({ block: 'start' });
  }
  // 30/12/2026 (Laurent) : les propositions ouvertes le restent quand l’écran est redessiné ; rien n’est ouvert
  // d’office, les transports ne sont cherchés que pour ce qu’il ouvre ; tri par prix ou par km entre missions.
  // Tri Multi Jours (style C choisi par Laurent le 30/12/2026) : sens naturel au 1er appui, inverse au 2e, conseillé au 3e.
  const TRIS_MJ = { prix: ['€ Prix', -1], km: ['📏 Km', 1], missions: ['🚗 Missions', -1], nuits: ['🌙 Nuits', 1] };
  const sensTri = (ordre, inverse) => TRIS_MJ[ordre] ? TRIS_MJ[ordre][1] * (inverse ? -1 : 1) : 0;
  const comparerTri = (ordre, inverse, a, b) => TRIS_MJ[ordre] ? sensTri(ordre, inverse) * (a[ordre] - b[ordre]) || b.prix - a.prix : 0;
  const signaturePlan = pl => pl.etapes.map(e => e.mission.platform + '|' + e.mission.external_id).join('>');
  const kmEntreMissions = pl => Math.round(pl.trajets.reduce((a, t) => a + (t.de.cle !== 'domicile' && t.vers.cle !== 'domicile' ? Number(t.km) || 0 : 0), 0));
  const planOuverts = new Set();
  function suivreOuverture(details, cle) { details.addEventListener('toggle', () => { if (details.open) planOuverts.add(cle); else planOuverts.delete(cle); }); }
  function scorePlanConseil(pl) {
      const f = fraisDuPlan(pl), x = netAffiche(pl);
      const impossible = pl.trajets.some(t => t.verif?.etat === 'aucun');
      const sans = f?.sans;
      const horairesSans = pl.etapes.length > 0 && pl.etapes.every(e => {
        const minutes = routesDe(e.mission)?.sans?.minutes;
        return Number.isFinite(minutes) && minutes >= 0 && Number.isFinite(e.debut) && Number.isFinite(e.fin) && e.fin >= e.debut && minutes * 60000 <= e.fin - e.debut;
      });
      const complet = !!sans && sans.borne === 'exact' && horairesSans && x.exact && pl.trajets.every(t => t.verif?.etat === 'ok');
      return { niveau: impossible ? 2 : complet ? 0 : 1, net: sans ? sans.net : x.net };
  }
  function comparerPlansConseilles(pa, pb) {
    const a = scorePlanConseil(pa), b = scorePlanConseil(pb);
    return a.niveau - b.niveau || (a.niveau === 0 ? b.net - a.net : 0);
  }
  let rafraichirRangsPlans = () => {};
  function afficherPlans(res) {
    const box = $('pRes'); if (!box) return;
    rafraichirRangsPlans = () => {};
    arreterVerifPlans();
    if (res.erreurs.includes('domicile')) { box.innerHTML = ''; return; }
    if (res.erreurs.includes('heures')) { box.innerHTML = '<div class="carte"><p class="erreur">L’heure de fin de journée doit être au moins une heure après l’heure de départ.</p></div>'; return; }
    const reposFeries = (res.feries || []).length ? '<div class="carte"><p>🎌 Jour férié, pas de travail : ' + esc(res.feries.map(f => new Date(f.date + 'T12:00:00Z').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Paris' }) + ' (' + f.nom + ')').join(', ')) + '.</p></div>' : '';
    const e = res.ecartees, ecartes = [[e.horsPeriode, 'hors période'], [e.horsZone, 'hors zones'], [e.sansDate, 'sans horaire'], [e.sansLieu, 'lieu inconnu'], [e.horaires, 'dépôt fermé ou livraison impossible dans tes heures'], [e.sansPrix, 'sans prix']].filter(([k]) => k).map(([k, t]) => k + ' ' + t).join(', ');
    if (!res.plans.length) {
      box.innerHTML = reposFeries + (etat.plan?.retraits?.length ? '<div class="carte"><p>♻️ Aucun transport trouvé pour ' + esc(etat.plan.retraits.join(', ')) + '.</p></div>' : '') + `<div class="carte" id="pAucun"><h2>Aucun enchaînement possible</h2><p>${res.erreurs.includes('acceptees_incompatibles') ? 'Tes missions déjà acceptées ne peuvent pas être toutes enchaînées dans cette période avec ces contraintes (nuits, retour au domicile). Allonge la période, autorise plus de nuits ou décoche l’inclusion des missions acceptées.' : 'Essaie une période plus longue, plus de nuits, une fin de journée plus tardive ou des zones plus larges.'}</p><p class="doux">${res.candidates || 0} mission(s) utilisable(s)${ecartes ? ' · écartées : ' + esc(ecartes) : ''}.</p></div>`;
      return;
    }
    const duree = h => { const t = Math.round(h * 60); return t < 60 ? t + ' min' : Math.floor(t / 60) + ' h' + (t % 60 ? String(t % 60).padStart(2, '0') : ''); };
    const hm = t => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
    const domNom = (etat.reglages && etat.reglages.domicile_ville) || 'domicile';
    const ville = v => esc(v || '?');
    const ligne = (h, cls, corps) => `<li class="mjL ${cls}"><time>${h || ''}</time><div class="mjC">${corps}</div></li>`;
    const rond = v => Math.round(v).toLocaleString('fr-FR') + ' €';
    let cartePlan = null;
    const retraits = etat.plan?.retraits || [], avis = retraits.length ? '<div class="carte"><p>♻️ Planning recalculé : aucun transport trouvé pour ' + esc(retraits.join(', ')) + '. Ces liaisons sont écartées.</p></div>' : '';
    res.nbPlans = res.nbPlans || res.plans.length;
    if (etat.ouvrirPremier) { etat.ouvrirPremier = false; planOuverts.add(signaturePlan(res.plans[0])); }
    const ordre = etat.plan?.ordre || 'reco';
    const rangs = res.plans.slice(0, res.nbPlans).map((pl, i) => i);
    const inverse = !!etat.plan?.inverse, valeurs = pl => ({ prix: pl.net, km: kmEntreMissions(pl), missions: pl.etapes.length, nuits: pl.nuits });
    rangs.sort((a, b) => ordre === 'reco' ? comparerPlansConseilles(res.plans[a], res.plans[b]) || a - b : comparerTri(ordre, inverse, valeurs(res.plans[a]), valeurs(res.plans[b])));
    cartePlan = (pl, ip) => {
      const etapesVilles = [domNom]; for (const e of pl.etapes) for (const v of [e.mission.from_city, e.mission.to_city]) if (v && v !== etapesVilles[etapesVilles.length - 1]) etapesVilles.push(v); if (etapesVilles[etapesVilles.length - 1] !== domNom) etapesVilles.push(domNom);
      const jours = PL.parJour(pl).map((j, ij) => {
        const lignes = j.lignes.map(l => {
          if (l.type === 'depart') return ligne('<span data-mj-depart="' + ip + '">' + heureDepart(pl, l.t) + '</span>', 'mjDom', '<b>Départ de ' + ville(domNom) + '</b>');
          if (l.type === 'retour') return ligne(hm(l.t), 'mjDom', '<b>Retour à ' + ville(domNom) + '</b>');
          if (l.type === 'nuit') return ligne('', 'mjNuit', '<span data-mj-nuit="' + ip + '-' + pl.evenements.indexOf(l) + '">' + nuitHtml(pl, l) + '</span>');
          if (l.type === 'trajet') { const t = l.trajet, k = pl.trajets.indexOf(t); 
            return ligne(t.de.cle === 'domicile' && k === 0 ? '<span data-mj-depart="' + ip + '">' + heureDepart(pl, t.depart) + '</span>' : hm(t.depart), 'mjTrajet', '<div data-verif-trajet="' + ip + '-' + k + '">' + verifTrajetHtml(t) + '</div>'); }
          const et = l.etape, m = et.mission, ie = pl.etapes.indexOf(et), autreJour = PL.jourParis(et.fin) !== PL.jourParis(et.debut), lim = Date.parse(m.delivery_end || '');
          return ligne(hm(et.debut), 'mjMission', `<button class="mission${clsPlat(m.platform)}" data-plan="${ip}" data-etape="${ie}"><span class="mjHaut"><span><span class="etiq">${esc(PLATS[m.platform] || m.platform)}</span>${et.acceptee ? ' <span class="etiq ok">acceptée</span>' : ''}</span><b class="mjPrix">${m.fee != null ? esc(euros(m.fee)) : '—'}</b></span>
            <b class="mjVilles">${ville(m.from_city)} → ${ville(m.to_city)}</b><span class="mjInfo"><span>🏁 Livraison ≈ ${autreJour ? esc(new Date(et.fin).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', timeZone: 'Europe/Paris' })) + ' ' : ''}${hm(et.fin)}</span></span>${Number.isFinite(lim) && !et.acceptee ? '<span class="mjLim">À livrer avant : ' + esc(fmtDate(m.delivery_end)) + '</span>' : ''}${et.horairesInconnus ? '<span class="mjAlerte">⚠️ Horaires du dépôt à vérifier</span>' : ''}</button>`);
        }).join('');
        return `<h3 class="mjJour"><span>Jour ${ij + 1}</span> ${esc(new Date(j.t).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Paris' }))}${(res.feries || []).some(f => f.date === new Date(j.t).toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' })) ? ' · 🎌 férié, repos' : ''}</h3><ol class="mjFrise">${lignes}</ol>`;
      }).join('');
      const tuile = (v, t) => `<div><b>${v}</b><span>${t}</span></div>`;
      return `<details class="carte mjPlan" id="plan${ip}"${planOuverts.has(signaturePlan(pl)) ? ' open' : ''}><summary><span class="mjRang">${rangs.includes(ip) && ordre === 'reco' && ip === rangs[0] && scorePlanConseil(pl).niveau === 0 && scorePlanConseil(pl).net > 0 ? '⭐ Recommandée' : 'Proposition ' + (rangs.includes(ip) ? rangs.indexOf(ip) + 1 : ip + 1)}</span><span class="mjNet" data-net-plan="${ip}">${netEnTete(pl)}</span><span class="mjRoute">${etapesVilles.map(esc).join(' → ')}<br><small>${kmEntreMissions(pl)} km entre missions</small></span>
        <span class="mjTuiles">${tuile(pl.etapes.length, 'mission' + (pl.etapes.length > 1 ? 's' : ''))}${tuile(pl.nuits, 'nuit' + (pl.nuits > 1 ? 's' : '') + ' dehors')}<span class="mjRapports" data-rapports="${ip}">${rapportsPlan(pl)}</span></span></summary>
        ${pl.trajets.length ? `<button class="second mjVerif" type="button" data-verif-plan="${ip}">🔎 Vérifier les transports réels</button><div data-verif-bilan="${ip}">${verifBilanHtml(pl)}</div>` : ''}
        ${jours}
        <details class="mjCalcul"><summary>💶 Détail du calcul</summary><div data-ticket="${ip}">${ticketPlan(pl)}</div></details></details>`;
    };
    const boutonTri = v => '<button type="button" class="puce' + (ordre === v ? ' actif' : '') + '" data-mjtri="' + v + '" aria-pressed="' + (ordre === v) + '">' + TRIS_MJ[v][0] + (ordre === v ? (sensTri(v, inverse) > 0 ? ' ↑' : ' ↓') : '') + '</button>';
    box.innerHTML = reposFeries + avis + `<h2 class="mjTitre">${res.nbPlans > 1 ? 'Tes ' + res.nbPlans + ' meilleures propositions' : 'Ta meilleure proposition'}</h2>` + '<div class="puces" role="group" aria-label="Trier">' + Object.keys(TRIS_MJ).map(boutonTri).join('') + '</div><p class="doux">' + (ordre === 'reco' || !TRIS_MJ[ordre] ? '⭐ Ordre conseillé.' : '2e appui : sens inverse · 3e appui : retour à l’ordre conseillé.') + '</p>' + rangs.map(i => cartePlan(res.plans[i], i)).join('') + `<p class="doux">Estimation (distances à vol d’oiseau × 1,25, durées approximatives)${ecartes ? ' · écartées : ' + esc(ecartes) : ''}. Rien n’est réservé : prends chaque mission sur sa plateforme, en commençant par la plus proche.</p>`;
    for (const b of box.querySelectorAll('[data-verif-plan]')) b.onclick = () => verifierPlan(res, Number(b.dataset.verifPlan), b);
    brancherVerifPlans(res);
    for (const b of box.querySelectorAll('[data-mjtri]')) b.onclick = () => {
      const v = b.dataset.mjtri;
      if (etat.plan.ordre !== v) { etat.plan.ordre = v; etat.plan.inverse = false; } else if (!etat.plan.inverse) etat.plan.inverse = true; else { etat.plan.ordre = 'reco'; etat.plan.inverse = false; }
      memoriser(); afficherPlans(res);
    };
    for (const b of box.querySelectorAll('[data-plan]')) b.onclick = () => { const pl = res.plans[Number(b.dataset.plan)], i = Number(b.dataset.etape); detail(pl.etapes[i].mission, i > 0 ? G.coordonnees(pl.etapes[i - 1].mission, 'destination') : null); };
    // Les vrais horaires de transport se cherchent seulement quand un planning est ouvert.
    const autoVerif = (carte, ip) => {
      const lancer = () => { const b = carte.querySelector('[data-verif-plan]'); if (b && !b.disabled && carte.open && res.plans[ip].trajets.some(t => !t.verif || !['ok', 'aucun'].includes(t.verif.etat))) verifierPlan(res, ip, b); };
      carte.addEventListener('toggle', lancer); return lancer;
    };
    for (const carte of box.querySelectorAll('.mjPlan')) {
      const ip = Number(carte.id.slice(4)), lancer = autoVerif(carte, ip);
      suivreOuverture(carte, signaturePlan(res.plans[ip]));
      if (carte.open) lancer();
    }
    rafraichirRangsPlans = () => {
      if ((etat.plan?.ordre || 'reco') !== 'reco') return;
      const cartes = rangs.map(i => box.querySelector('#plan' + i));
      if (!cartes.length || cartes.some(c => !c || c.parentElement !== box)) return;
      const ancre = cartes[cartes.length - 1].nextSibling;
      const avant = rangs.join(',');
      rangs.sort((a,b) => comparerPlansConseilles(res.plans[a],res.plans[b]) || a-b);
      const change = avant !== rangs.join(',');
      rangs.forEach((ip, n) => {
        const c = box.querySelector('#plan' + ip);
        if (change) box.insertBefore(c, ancre);
        const score = scorePlanConseil(res.plans[ip]);
        c.querySelector('.mjRang').textContent = n === 0 && score.niveau === 0 && score.net > 0 ? '⭐ Recommandée' : 'Proposition ' + (n + 1);
      });
    };
    afficherTousPlannings(res, box, cartePlan, autoVerif);
  }
  // 25/12/2026 : transports réels d'une proposition (mêmes moteurs, horaires et tarifs que la fiche mission).
  // Lancé à la demande, une proposition à la fois : la recherche est lourde pour un téléphone.
  let verifPlanSession = null;
  // 26/12/2026 (Laurent : « toutes les missions multi jours doivent être réalisables ») : les trajets déjà trouvés sont
  // gardés d'un recalcul à l'autre ; une liaison sans aucun transport est retirée de la proposition recommandée.
  const verifOk = new Map(), cleTrajet = t => [t.de.cle, t.vers.cle, t.plusTot, t.plusTard].join('|');
  // 26/12/2026 : un trajet déjà trouvé est enregistré (appareil + serveur) et repris tant qu'il reste à venir, avec les
  // mêmes réglages d'accès et depuis moins de 24 h (les horaires publiés changent chaque jour).
  const reglagesRecherche = () => JSON.stringify([limitesAcces(), Number(lireLocal('cp_trot_vitesse_kmh', 15)), lireLocal('cp_bus_actif', false)]);
  function reprendreVerif(t) {
    const x = lireLocal(cleMultiTransports(), {})[cleTrajet(t)];
    return x && x.reglages === reglagesRecherche() && Date.now() - x.le < 86400000 && Date.parse(x.verif?.journey?.departure) > Date.now() ? x.verif : null;
  }
  function garderVerif(t, verif) {
    verifOk.set(cleTrajet(t), verif);
    const cle = cleMultiTransports(); if (!cle) return;
    const tout = lireLocal(cle, {});
    for (const [k, v] of Object.entries(tout)) if (!(Date.now() - v.le < 86400000)) { delete tout[k]; transportsSync()?.noter('multi:' + k, null); }
    const x = { le: Date.now(), reglages: reglagesRecherche(), verif };
    tout[cleTrajet(t)] = x;
    ecrireLocal(cle, tout);
    transportsSync()?.noter('multi:' + cleTrajet(t), x);
  }
  function retirerSansTransport(pl) {
    const ko = pl.trajets.filter(t => t.verif?.etat === 'aucun' && !t.verif.delai), p = etat.plan;
    // Tous les trajets vides : panne de réseau ou des moteurs, on ne retire rien.
    if (!ko.length || ko.length === pl.trajets.length || (p.retraits || []).length >= 12) return false;
    p.interdits = [...new Set([...(p.interdits || []), ...ko.map(t => t.de.cle + '>' + t.vers.cle)])];
    p.retraits = [...new Set([...(p.retraits || []), ...ko.map(t => t.de.nom + ' → ' + t.vers.nom)])];
    etat.ouvrirPremier = planOuverts.has(signaturePlan(pl));
    calculerPlanning(); return true;
  }
  function arreterVerifPlans() { if (verifPlanSession) { const s = verifPlanSession; verifPlanSession = null; s.dispose(); } }
  const euroVerifie = j => { if (j?.price?.tarif2026 || /à confirmer/i.test(j?.price?.label || '')) return null; if (j?.price?.status === 'free') return 0; const a = j?.price?.status === 'verified' ? j.price.amounts : null; return a && Object.keys(a).length === 1 && Number.isFinite(a.EUR) && a.EUR >= 0 ? a.EUR : null; };
  // 25/12/2026 (Laurent : « un visuel sur les transports qui peuvent relier les missions entre elles ») : bande
  // départ → véhicules → arrivée. En pointillés tant qu'aucun transport réel n'a été trouvé : rien n'est inventé.
  const MODES_FRISE = { Train: ['🚆', 'train'], Car: ['🚌', 'car'], Bus: ['🚌', 'bus'], Tram: ['🚊', 'tram'], 'Métro': ['🚇', 'metro'], walk: ['🚶', 'pied'], scooter: ['🛴', 'pied'] };
  function friseTransport(t, legs, etat) {
    const heure = d => { const x = Date.parse(d || ''); return Number.isFinite(x) ? new Date(x).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }) : ''; };
    const nom = x => esc(x?.nom || '?');
    const pastilles = legs && legs.length ? legs.map(l => {
      const [icone, classe] = MODES_FRISE[l.kind === 'walk' || l.kind === 'scooter' ? l.kind : l.mode] || ['🚏', 'bus'];
      const min = Math.max(1, Math.round((l.durationSeconds || (Date.parse(l.arrival) - Date.parse(l.departure)) / 1000 || 0) / 60));
      return '<span class="friseLeg frise-' + classe + '">' + icone + ' ' + (classe === 'pied' ? min + ' min' : esc(l.line || l.mode) + '<small>' + heure(l.departure) + '–' + heure(l.arrival) + '</small>') + '</span>';
    }).join('<i></i>') : '<span class="friseLeg frise-vide">' + etat + '</span>';
    return '<div class="friseTransport' + (legs && legs.length ? '' : ' friseVide') + '"><b class="friseVille">' + nom(t.de) + '</b><i></i>' + pastilles + '<i></i><b class="friseVille">' + nom(t.vers) + '</b></div>';
  }
  // 25/12/2026 (Laurent : « synthétique, avec appui sur un bouton pour le détail ; une seule heure de transport »,
  // présentation « style C avec les villes » choisie : heure et ville aux deux bouts, durée et km au milieu).
  // 26/12/2026 (Laurent : « dans tout le trajet ») : chaque marche d'au moins 1 km (départ, correspondance ou arrivée)
  // est annoncée avec sa distance, et la trottinette est proposée en alternative (durée estimée à sa vitesse).
  // 26/12/2026 (Laurent : « 10 km en trottinette et 3,5 km comme dans les paramètres ») : en multi jours, les réglages
  // de l'appareil, sinon 3,5 km à pied et 10 km en trottinette. Au-delà, le trajet n'est pas retenu.
  // 29/12/2026 (Laurent : « pourquoi des trajets en trottinette si on n'a pas coché ») : sans la case, marche seulement.
  const trotCochee = () => (etat.reglages || {}).trottinette === true;
  const limitesAcces = () => { const km = Number(lireLocal('cp_marche_max_km', 3)); const pied = Number.isFinite(km) && km >= 0 && km <= 10 ? km : 3.5; return { pied, trot: trotCochee() ? Number(lireLocal('cp_trot_max_km', 10)) || 10 : pied }; };
  const trotSession = () => (trotCochee() ? { enabled: true, maxKm: limitesAcces().trot, speedKmh: Number(lireLocal('cp_trot_vitesse_kmh', 15)) || 15 } : null);
  const accesPossible = j => (j?.legs || []).every(l => l.kind !== 'walk' || !(Number(l.distanceMeters) > limitesAcces().trot * 1000));
  // 31/12/2026 (contrôle) : la limite à pied vaut pour l'ensemble du trajet, comme dans la vue des transports.
  const marcheTotale = j => (j?.legs || []).reduce((a, l) => a + (l.kind === 'walk' ? Number(l.distanceMeters) || 0 : 0), 0);
  const tropDeMarche = j => !trotCochee() && marcheTotale(j) > limitesAcces().pied * 1000;
  function marcheHtml(j) {
    const vit = Number(lireLocal('cp_trot_vitesse_kmh', 15)) || 15, max = limitesAcces().trot;
    const km = m => (m / 1000).toFixed(1).replace('.', ','), nom = x => x?.name || (typeof x === 'string' ? x : '');
    const ligne = (m, s, ou, env) => '<span class="mjMarche">🚶 <b>' + (env ? '≈ ' : '') + km(m) + ' km à pied</b> (≈ ' + Math.round((s > 0 ? s : m / 1.25) / 60) + ' min)' + (ou ? ' · ' + esc(ou) : '') +
      (trotCochee() ? '<br>🛴 ou ≈ ' + Math.max(1, Math.round(m / 1000 / vit * 60)) + ' min en trottinette' + (m > max * 1000 ? ' (au-delà de ta distance réglée, ' + max + ' km)' : '') : '') + '</span>';
    const marches = (j?.legs || []).filter(l => l.kind === 'walk' && Number(l.distanceMeters) >= 1000);
    const total = tropDeMarche(j) ? '<span class="mjMarche">⚠️ Marche totale ' + km(marcheTotale(j)) + ' km, au-delà de ' + String(limitesAcces().pied).replace('.', ',') + ' km : taxi ou VTC à prévoir</span>' : '';
    if (marches.length) return marches.map(l => ligne(Number(l.distanceMeters), Number(l.durationSeconds), [nom(l.from), nom(l.to)].filter(Boolean).join(' → '), l.estimated)).join('') + total;
    return total || (Number(j?.walkMeters) >= 1000 ? ligne(Number(j.walkMeters), 0, 'au total sur le trajet') : '');
  }
  // 26/12/2026 : quand le transport trouvé ne part que le lendemain de la livraison, la nuit se passe au point de départ.
  const jourDepartNuit = x => new Date(x).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', timeZone: 'Europe/Paris' });
  const partPlusTard = (t, jour) => !!t.verif?.journey && Number.isFinite(t.plusTot) && PL.jourParis(t.plusTot) <= jour && PL.jourParis(Date.parse(t.verif.journey.departure)) > jour;
  // L'heure de départ de chez soi suit le transport trouvé (et non l'estimation en voiture du planning).
  function heureDepart(pl, prevu) {
    const t = pl.trajets[0], j = t && t.de.cle === 'domicile' ? t.verif?.journey : null;
    return new Date(j ? Date.parse(j.departure) : prevu).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
  }
  function nuitHtml(pl, l) {
    const attente = l.domicile ? null : pl.trajets.find(t => partPlusTard(t, PL.jourParis(l.t)));
    const lieu = attente ? attente.de.nom : l.lieu;
    return (l.domicile ? '<b>Nuit chez toi</b>' : lieu === 'en route' ? '<b>Nuit en route</b><small>Étape sur deux jours. Avec un véhicule de mission, vérifie que la plateforme l’accepte.</small>' : '<b>Nuit à ' + esc(lieu || '?') + '</b>') +
      (attente ? '<small>Le transport trouvé part le lendemain.</small>' : '') +
      (!l.domicile && pl.coutHotel > 0 ? '<small>Hôtel ≈ ' + esc(euros(pl.coutHotel / pl.nuits)) + '</small>' : '');
  }
  function verifTrajetHtml(t) {
    const v = t.verif, j = v?.journey;
    const h = x => new Date(x).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
    const depart = j ? j.departure : t.depart, arrivee = j ? j.arrival : t.arrivee, prix = j ? euroVerifie(j) : null;
    const lendemain = PL.jourParis(new Date(depart).getTime()) !== PL.jourParis(new Date(arrivee).getTime());
    const duree = x => { const n = Math.round(x * 60); return n < 60 ? n + ' min' : Math.floor(n / 60) + ' h' + (n % 60 ? ' ' + String(n % 60).padStart(2, '0') : ''); };
    const heures = j ? (Date.parse(j.arrival) - Date.parse(j.departure)) / 3600000 : t.heures;
    const modes = [...new Set((j?.legs || []).filter(l => l.kind !== 'walk' && l.mode !== 'walk').map(l => (MODES_FRISE[l.kind === 'scooter' ? l.kind : l.mode] || ['🚏'])[0]))].join(' ');
    const note = j ? (modes ? modes + ' · ' : '') + (prix != null ? (prix === 0 ? 'Gratuit' : euros(prix)) + (j.price?.tarif2026 ? ' (tarif 2026)' : '') : ['a_confirmer', 'plafond'].includes(j.price?.status) ? j.price.label : 'prix à confirmer') + (j.feasible ? '' : j.toVerify ? ' · ⚠️ à vérifier' : ' · horaire à confirmer')
      : !v ? 'Horaire estimé, à vérifier' : v.etat === 'aucun' ? 'Horaire estimé' : v.etat === 'recherche' ? '⏳ recherche…' : '⏳ en attente';
    const autreJour = !!j && Number.isFinite(t.plusTot) && partPlusTard(t, PL.jourParis(t.plusTot));
    const bloc = (autreJour ? '<span class="mjMarche">🌙 <b>Départ le lendemain, ' + esc(jourDepartNuit(depart)) + '</b> (nuit à ' + esc(t.de?.nom || '?') + ')</span>' : '') +
      '<span class="mjBouts"><b>' + esc(h(depart) + ' ' + (t.de?.nom || '?')) + '</b><b>' + esc(h(arrivee) + (lendemain ? ' (+1 j)' : '') + ' ' + (t.vers?.nom || '?')) + '</b></span>' +
      '<span class="mjLigne"><span class="mjPastille">' + esc(duree(heures) + ' · ' + Math.round(t.km) + ' km') + '</span></span>' +
      marcheHtml(j) +
      (j && v?.etat === 'recherche' ? '<span class="mjMarche">⏳ recherche d’une meilleure option…</span>' : '') +
      '<span class="mjPied"><span>' + esc(note) + '</span>' + (j ? '<span class="mjBouton">Détail</span>' : '') + '</span>';
    if (!j) return '<div class="mjTrC">' + bloc + '</div>' + (v ? verifTexteHtml(t) : '');
    const autres = v.autres || [];
    return '<details class="mjTrPlus"><summary class="mjTrC">' + bloc + '</summary><p class="mjTr">' + horaireTransport(j) + '</p>' + friseTransport(t, j.legs || [], '') + arretsTransport(j) + motifsTransport(j) +
      (autres.length ? '<p class="doux">' + autres.length + ' autre' + (autres.length > 1 ? 's' : '') + ' horaire' + (autres.length > 1 ? 's' : '') + ' :</p>' : '') +
      autres.map(a => '<div class="mjAutre"><p class="mjTr">' + horaireTransport(a) + '</p>' + friseTransport(t, a.legs || [], '') + arretsTransport(a) + motifsTransport(a) + '</div>').join('') + '</details>' + (v.etat === 'recherche' ? '<p class="doux">Recherche d’autres horaires…</p>' : '');
  }
  function horaireTransport(j) {
    const p = euroVerifie(j), am = j.price?.status === 'verified' ? Object.entries(j.price.amounts || {}).map(([c, x]) => x + ' ' + c).join(' + ') : ['a_confirmer', 'plafond'].includes(j.price?.status) ? j.price.label : '';
    const h = x => new Date(x).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }), jour = x => new Date(x).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', timeZone: 'Europe/Paris' });
    return (j.feasible ? '✅' : j.toVerify ? '⚠️' : '🕒') + ' <b>' + esc(jour(j.departure) + ' ' + h(j.departure) + ' → ' + (jour(j.arrival) !== jour(j.departure) ? jour(j.arrival) + ' ' : '') + h(j.arrival)) + '</b>' + (p != null || am ? ' · ' + esc(p != null ? (p === 0 ? 'Gratuit' : euros(p)) : am) + (j.price?.tarif2026 ? ' (tarif 2026)' : '') : ' · prix à confirmer') + (j.feasible ? '' : ' · à confirmer');
  }
  function arretsTransport(j) {
    return (j.legs || []).map(l => '<div class="doux">' + esc([l.mode, l.line, (l.from?.name || l.from || '') + ' → ' + (l.to?.name || l.to || '')].filter(Boolean).join(' · ')) + '</div>').join('');
  }
  const motifsTransport = j => j.toVerify ? (j.reasons || []).filter(r => !/non confirmé en temps réel$/.test(r)).map(r => '<div class="doux">⚠️ ' + esc(r) + '</div>').join('') : '';
  function verifTexteHtml(t) {
    const v = t.verif;
    if (v.etat === 'attente') return '<p class="doux">En attente de vérification…</p>';
    if (v.etat === 'recherche') return '<p class="doux">Recherche des transports réels…</p>';
    if (v.etat === 'aucun') return '<p class="erreur">Aucun transport trouvé dans ce créneau.</p><button type="button" class="second" data-sans-trajet="' + esc(t.de.cle + '>' + t.vers.cle) + '">Recalculer sans ce trajet</button>';
    return '';
  }
  // 30/12/2026 (Laurent : « 1 ») : quand tous les prix des transports sont connus, ils remplacent la moyenne dans le
  // net de la proposition ; sinon la moyenne reste, marquée « estimé ».
  function netReel(pl) {
    const l = pl.trajets; if (!l.length || !l.every(t => t.verif?.etat === 'ok')) return null;
    const prix = l.map(t => euroVerifie(t.verif.journey));
    if (!prix.every((x, i) => x != null && (l[i].deduit || l[i].cout === x))) return null;
    return pl.net + l.reduce((a, t, i) => a + (t.deduit ? t.cout - prix[i] : 0), 0);
  }
  // 31/12/2026 (Laurent : « A + B ») : sans tous les billets, aucun prix moyen dans le net affiché ; seul un
  // maximum (« au mieux ») est donné. La moyenne sert encore à classer les propositions.
  function netAffiche(pl) {
    const reel = netReel(pl); if (reel != null) return { net: reel, exact: true, manquants: 0 };
    let net = pl.net, manquants = 0;
    for (const t of pl.trajets) {
      const prix = t.verif?.etat === 'ok' ? euroVerifie(t.verif.journey) : null;
      if (prix == null) manquants++;
      net += t.deduit ? t.cout - (prix || 0) : (t.partNonCouverte || 0);
    }
    return { net: Math.round(net * 100) / 100, exact: false, manquants };
  }
  // 31/12/2026 : quand les routes de toutes les missions sont connues, l'en-tête donne le net « tous frais déduits »
  // (le même que dans le détail) ; sinon l'ancien net, présenté comme « après remboursements ».
  const optsFrais = pl => {
    const prix = pl.trajets.map(t => t.verif?.etat === 'ok' ? euroVerifie(t.verif.journey) : null);
    return { prestation: pl.prestations, hotel: pl.coutHotel || 0,
      cotisations: Math.round(pl.etapes.reduce((q, e) => q + (CALC.rentabilite(e.mission, etat.reglages).cotisations || 0), 0) * 100) / 100,
      transports: Math.round(prix.reduce((q, p) => q + (p || 0), 0) * 100) / 100, transportsIncomplets: prix.some(p => p == null) };
  };
  const fraisDuPlan = pl => { const routes = routesFrais(pl.etapes.map(e => e.mission)); return routes.some(r => !r) ? null : CALC.fraisComplets(optsFrais(pl), routes); };
  const netEnTete = pl => {
    const f = fraisDuPlan(pl), e = v => esc(Math.round(v).toLocaleString('fr-FR') + ' €');
    if (f?.sans) return e(f.sans.net) + ' <small>' + (f.sans.borne === 'mieux' ? 'au mieux, ' : '') + 'tous frais, sans péage · ' + e(f.avec.net) + ' avec' + (f.avec.borne === 'mieux' ? ' (au mieux)' : '') + '</small>';
    if (f) return e(f.avec.net) + ' <small>' + (f.avec.borne === 'mieux' ? 'au mieux, ' : '') + 'tous frais, avec péage · sans péage à vérifier</small>';
    const x = netAffiche(pl); return esc(Math.round(x.net).toLocaleString('fr-FR') + ' €') + ' <small>' + (x.exact ? 'après remboursements' : 'au mieux, après remboursements') + '</small>'; };
  function ticketPlan(pl) {
    const x = netAffiche(pl), domNom = (etat.reglages && etat.reglages.domicile_ville) || 'domicile';
    const row = (a, b, c) => '<div class="rd' + (c ? ' ' + c : '') + '"><span>' + a + '</span><span>' + b + '</span></div>';
    const L = pl.etapes.map(e => row(esc((e.mission.from_city || '?') + ' → ' + (e.mission.to_city || '?')), esc(euros(Number(e.mission.fee) || 0))));
    let transports = 0;
    for (const t of pl.trajets) {
      const prix = t.verif?.etat === 'ok' ? euroVerifie(t.verif.journey) : null, paye = t.deduit || t.partNonCouverte > 0;
      if (paye && prix != null) transports += prix;
      L.push(row('<small>🚌 ' + esc((t.de.cle === 'domicile' ? domNom : t.de.nom) + ' → ' + (t.vers.cle === 'domicile' ? domNom : t.vers.nom)) + '</small>',
        prix != null ? (paye ? '− ' : '') + esc(euros(prix)) + (paye ? '' : ' <span class="petit">remboursé</span>') : '<span class="rentaManque">à vérifier</span>', 'sub'));
    }
    const estimes = pl.trajets.reduce((q, t) => q + (t.deduit ? t.cout : (t.partNonCouverte || 0)), 0);
    const charges = Math.round((pl.prestations - (pl.coutHotel || 0) - pl.net - estimes) * 100) / 100;
    // La somme des lignes doit donner le net : un remboursement partiel est rendu sur sa propre ligne.
    const rendu = Math.round((x.net - (pl.prestations - charges - (pl.coutHotel || 0) - transports)) * 100) / 100;
    L.push(row('− Cotisations et péages', '− ' + esc(euros(charges))));
    if (pl.coutHotel > 0) L.push(row('− Hôtel', '− ' + esc(euros(pl.coutHotel))));
    if (rendu >= 0.01) L.push(row('+ Transports remboursés', '+ ' + esc(euros(rendu))));
    L.push(row(x.exact ? 'Net' : 'Net au mieux', esc(euros(x.net)), 'gras gros'));
    if (pl.heures) L.push(row('Par heure', (x.exact ? '' : 'au mieux ') + esc(euros(Math.round(x.net / pl.heures * 100) / 100)) + '/h', 'gras'));
    if (x.manquants) L.push('<div class="rentaNote">Il manque le prix de ' + x.manquants + ' trajet' + (x.manquants > 1 ? 's' : '') + ' : touche « Vérifier les transports réels ».</div>');
    const cotis = Math.round(pl.etapes.reduce((q, e) => q + (CALC.rentabilite(e.mission, etat.reglages).cotisations || 0), 0) * 100) / 100;
    const rents = pl.etapes.map(e => CALC.rentabilite(e.mission, etat.reglages));
    L.push(row('Frais non remboursés', esc(CALC.fraisNonRembourses([['transports', x.manquants ? (transports || null) : transports],
      ['péages', rents.some(q => q.peageAbsent) ? null : Math.max(0, Math.round((charges - cotis) * 100) / 100)],
      ['hôtel', pl.coutHotel || 0], ['carburant', pl.etapes.some(e => CALC.carburantACharge(e.mission)) ? null : 0]]).texte), 'gras'));
    L.push(blocFrais('plan|' + pl.etapes.map(e => missionTiming(e.mission).key).join('|'), pl.etapes.map(e => e.mission), { ...optsFrais(pl), plan: pl }));
    for (const regle of new Set(pl.etapes.map(e => CALC.reglesFrais(e.mission)))) L.push('<div class="rentaNote rentaRegle">ℹ️ ' + esc(regle) + '</div>');
    return bk('bkRen', 'RENTABILITÉ', L.join(''));
  }
  function rapportsPlan(pl) {
    const f = fraisDuPlan(pl), x = f ? { net: f.avec.net, exact: f.avec.borne !== 'mieux' } : netAffiche(pl), pre = x.exact ? '' : ' au mieux', v = n => Math.round(n).toLocaleString('fr-FR') + ' €';
    const tuile = (n, t) => '<div><b>' + esc(n) + '</b><span>' + t + '</span></div>';
    return tuile(pl.jours ? v(x.net / pl.jours) : '—', 'par jour' + pre) + tuile(pl.heures ? v(x.net / pl.heures) : '—', 'par heure' + pre);
  }
  function verifBilanHtml(pl) {
    const l = pl.trajets, faits = l.filter(t => t.verif && ['ok', 'aucun'].includes(t.verif.etat)); if (!l.some(t => t.verif)) return '';
    if (faits.length < l.length) return '<p class="doux">Transports vérifiés : ' + faits.length + ' / ' + l.length + '</p>';
    const ko = l.filter(t => t.verif.etat === 'aucun').length; if (ko) return '<p class="erreur">' + ko + ' trajet' + (ko > 1 ? 's' : '') + ' sans transport trouvé : cette proposition n’est pas confirmée.</p>';
    const prix = l.map(t => euroVerifie(t.verif.journey)), connus = prix.every(x => x != null), reel = netReel(pl);
    const nv = l.filter(t => t.verif.journey?.toVerify).length;
    return '<p>' + (nv ? '⚠️ Tous les transports ont été trouvés, dont ' + nv + ' à vérifier (voir le détail).' : '✅ Tous les transports ont été trouvés.') + (connus ? ' Prix réel total des transports : <b>' + esc(euros(prix.reduce((a, b) => a + b, 0))) + '</b>.' : '') + (reel != null ? ' Net recalculé ≈ <b>' + esc(euros(reel)) + '</b>.' : '') + '</p>';
  }
  function brancherVerifPlans(res) {
    for (const b of document.querySelectorAll('#pRes [data-sans-trajet]')) b.onclick = () => { etat.plan.interdits = [...new Set([...(etat.plan.interdits || []), b.dataset.sansTrajet])]; calculerPlanning(); };
  }
  function afficherTousPlannings(res, box, cartePlan, autoVerif) {
    const T = res.tous; if (!T) return;
    const zone = document.createElement('div'); zone.id = 'mjTous'; box.appendChild(zone);
    zone.innerHTML = '<h2 class="mjTitre">Tous les plannings possibles</h2><label for="pKmEntre">Kilomètres maximum entre deux missions</label><select id="pKmEntre">' +
      [10, 25, 50, 100, 200].map(k => '<option value="' + k + '"' + (k === T.kmMax ? ' selected' : '') + '>' + k + ' km</option>').join('') + '</select>' +
      '<p class="doux">' + T.liste.length.toLocaleString('fr-FR') + ' planning' + (T.liste.length > 1 ? 's' : '') + ' d’au moins 2 missions, classés ' + ({ prix: 'par prix', km: 'par kilomètres entre les missions', missions: 'par nombre de missions', nuits: 'par nuits dehors' }[etat.plan?.ordre] ? { prix: 'par prix', km: 'par kilomètres entre les missions', missions: 'par nombre de missions', nuits: 'par nuits dehors' }[etat.plan.ordre] + (sensTri(etat.plan.ordre, etat.plan.inverse) > 0 ? ', du plus petit au plus grand.' : ', du plus grand au plus petit.') : 'par kilomètres entre les missions.') +
      (T.tronque ? ' <b>Liste incomplète</b> : trop de combinaisons ; complète seulement jusqu’à ' + T.completJusqua + ' mission' + (T.completJusqua > 1 ? 's' : '') + '. Réduis la distance ou la période.' : '') + '</p><div data-liste></div><button type="button" class="second" data-suite></button>';
    const liste = zone.querySelector('[data-liste]'), bouton = zone.querySelector('[data-suite]');
    const valeursTous = x => ({ prix: x.net, km: x.kmEntre, missions: x.etapes.length, nuits: x.nuits });
    const classes = TRIS_MJ[etat.plan?.ordre] ? [...T.liste].sort((a, b) => comparerTri(etat.plan.ordre, etat.plan.inverse, valeursTous(a), valeursTous(b))) : T.liste;
    const cleTous = x => 'tous:' + x.etapes.map(m => m.platform + '|' + m.external_id).join('>');
    let n = 0;
    const plus = () => {
      for (const x of classes.slice(n, n + 20)) {
        const d = document.createElement('details'); d.className = 'carte misDetail';
        const villes = x.etapes.map(m => esc(m.from_city || '?') + ' → ' + esc(m.to_city || '?')).join(' · ');
        d.innerHTML = '<summary><b>' + x.kmEntre + ' km entre missions</b> · ' + x.etapes.length + ' missions · net ≈ ' + esc(euros(x.net)) + (x.nuits ? ' · ' + x.nuits + ' nuit' + (x.nuits > 1 ? 's' : '') : '') + '<br><small>' + villes + '</small></summary><div></div>';
        d.addEventListener('toggle', () => {
          const corps = d.lastElementChild; if (!d.open || corps.firstChild) return;
          const ip = res.plans.push(x.detail()) - 1;
          corps.innerHTML = cartePlan(res.plans[ip], ip);
          const carte = corps.querySelector('.mjPlan');
          carte.querySelector('[data-verif-plan]')?.addEventListener('click', e => verifierPlan(res, ip, e.currentTarget));
          brancherVerifPlans(res);
          for (const b of carte.querySelectorAll('[data-plan]')) b.onclick = () => { const pl = res.plans[ip], i = Number(b.dataset.etape); detail(pl.etapes[i].mission, i > 0 ? G.coordonnees(pl.etapes[i - 1].mission, 'destination') : null); };
          const lancer = autoVerif(carte, ip); carte.open = true; lancer();
        });
        suivreOuverture(d, cleTous(x));
        liste.appendChild(d);
        if (planOuverts.has(cleTous(x))) d.open = true;
      }
      n = Math.min(T.liste.length, n + 20);
      bouton.hidden = n >= T.liste.length; bouton.textContent = 'Voir plus (' + (T.liste.length - n).toLocaleString('fr-FR') + ' restants)';
    };
    bouton.onclick = plus; plus();
    zone.querySelector('#pKmEntre').onchange = e => { etat.planKmEntre = Number(e.target.value); $('pGo')?.click(); };
  }
  function verifierPlan(res, ip, bouton) {
    const Hub = window.CPTransportHub, pl = res.plans[ip], box = $('pRes'); if (!Hub || !pl || !box) return toast('Module Transports indisponible');
    arreterVerifPlans();
    for (const q of res.plans) for (const t of q.trajets) if (t.verif && !['ok', 'aucun'].includes(t.verif.etat)) t.verif = null;
    const maj = () => { res.plans.forEach((q, i) => { q.trajets.forEach((t, k) => { const h = box.querySelector('[data-verif-trajet="' + i + '-' + k + '"]'); if (h) { const ouvert = h.querySelector('.mjTrPlus')?.open; h.innerHTML = verifTrajetHtml(t); if (ouvert) { const d = h.querySelector('.mjTrPlus'); if (d) d.open = true; } } }); const h = box.querySelector('[data-verif-bilan="' + i + '"]'); if (h) h.innerHTML = verifBilanHtml(q); const t = box.querySelector('[data-ticket="' + i + '"]'); if (t) t.innerHTML = ticketPlan(q); const r = box.querySelector('[data-rapports="' + i + '"]'); if (r) r.innerHTML = rapportsPlan(q); const net = box.querySelector('[data-net-plan="' + i + '"]'); if (net) net.innerHTML = netEnTete(q); q.evenements.forEach((l, n) => { const x = box.querySelector('[data-mj-nuit="' + i + '-' + n + '"]'); if (x) x.innerHTML = nuitHtml(q, l); }); for (const x of box.querySelectorAll('[data-mj-depart="' + i + '"]')) x.textContent = heureDepart(q, q.depart); }); brancherVerifPlans(res); rafraichirRangsPlans(); };
    const exact = p => ['gps', 'adresse'].includes(p.precision), iso = t => new Date(t).toISOString();
    // 25/12/2026 (Laurent : « 8 trajets sans transport ») : quand la mission suivante n'est que le lendemain, la recherche
    // « arriver avant demain matin » rate les trains du jour. On cherche d'abord jusqu'à 23 h le jour du départ, puis,
    // seulement si rien n'est trouvé, sur tout le créneau.
    const finJour = t => { const [h, m] = new Date(t.plusTot).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Paris' }).split(':').map(Number); const fin = t.plusTot + (23 * 60 - h * 60 - m) * 60000; return t.vers.cle !== 'domicile' && fin - t.plusTot >= 3 * 3600000 && t.plusTard > fin ? fin : null; };
    const complets = pl.trajets.map((t, k) => { t.verif = { etat: 'attente' }; return { label: 'Étape ' + k, from: { lat: Number(t.de.lat), lon: Number(t.de.lng) }, to: { lat: Number(t.vers.lat), lon: Number(t.vers.lng) }, fromName: t.de.nom, toName: t.vers.nom, fromCity: t.de.nom, toCity: t.vers.nom,
      earliestDeparture: iso(t.plusTot), ...(t.vers.cle === 'domicile' ? {} : { latestArrival: iso(t.plusTard) }), marginMinutes: t.margeMin, exactTarget: exact(t.vers), approximateFrom: !exact(t.de), approximateTo: !exact(t.vers), approximateEndpoint: !exact(t.de) || !exact(t.vers), maxEarlyArrivalMinutes: 1440, multiDay: true, lazy: true }; });
    const secours = new Set(), tasks = complets.flatMap((x, k) => { const fin = finJour(pl.trajets[k]); if (!fin) return [x]; secours.add(k); return [{ ...x, latestArrival: iso(fin) }, { ...x, label: 'Étape ' + k + ' bis' }]; });
    const connus = new Set(); pl.trajets.forEach((t, k) => { const v = verifOk.get(cleTrajet(t)) || reprendreVerif(t); if (v) { t.verif = v; connus.add(k); } });
    // Trajets déjà connus : leur prix TER est complété aussi (après l'affichage).
    queueMicrotask(() => { for (const k of connus) prixTer(pl.trajets[k]); });
    let router = null; try { router = Hub.cachedRouter(window.CPTransportWalking?.createRouter({ fetcher: regionalFetch, maxRequests: 100, intervalMs: 1100 }), { storage: window.CPAccount?.storage }); } catch (_) {}
    // 26/12/2026 (Laurent : « il faut améliorer la vitesse de la recherche ») : les trains SNCF (calcul local, quelques
    // secondes) s'affichent d'abord pour tous les trajets ; puis les moteurs tournent sur 2 trajets à la fois, avec une
    // session par trajet qu'on arrête dès qu'elle a assez attendu (12 s après le premier résultat, 50 s au plus).
    const PARALLELE = 2, ATTENTE_MAX = 50000, APRES_RESULTAT = 12000;
    const finis = new Set(connus), trains = new Map(), replis = new Map(), actifs = new Map();
    let suivant = 0, arrete = false, providers = null;
    const controle = { dispose: () => { if (arrete) return; arrete = true; for (const a of actifs.values()) fermer(a); actifs.clear(); providers?.dispose?.(); router?.dispose?.(); } };
    const vivant = () => !arrete && verifPlanSession === controle;
    const fermer = a => { clearTimeout(a.max); clearTimeout(a.grace); a.session?.dispose(); };
    // 25/12/2026 (Laurent : « oui ») : sans rien d'autre, un trajet réel écarté seulement pour sa marche est montré,
    // marqué « à vérifier » avec la distance calculée, au lieu de « Aucun transport ».
    const dansCreneau = (x, t) => { const d = Date.parse(x?.departure), a = Date.parse(x?.arrival); return Number.isFinite(d) && Number.isFinite(a) && d >= t.plusTot && a + t.margeMin * 60000 <= t.plusTard; };
    const repliMarche = (v, t) => (v.longWalkFallback || []).filter(x => dansCreneau(x, t) && accesPossible(x)).map(x => ({ ...x, feasible: false, scheduled: false, toVerify: true }));
    // 26/12/2026 (Laurent : « oui ») : trains nationaux avec autant de changements que nécessaire, puis marche (ou
    // trottinette) jusqu'aux gares (distances estimées, signalées « ≈ »).
    async function chercherTrain(t) {
      if (t.km < 15) return null;
      try {
        const x = await window.CPSncfFallback.chaine({ from: { lat: Number(t.de.lat), lon: Number(t.de.lng) }, to: { lat: Number(t.vers.lat), lon: Number(t.vers.lng) }, fromName: t.de.nom, toName: t.vers.nom,
          earliest: t.plusTot, latest: t.plusTard - t.margeMin * 60000, speedKmh: Number(lireLocal('cp_trot_vitesse_kmh', 15)) || 15, maxKm: limitesAcces().trot, marcheKm: limitesAcces().pied, fetcher: regionalFetch });
        return x && { ...x, feasible: false, scheduled: false, toVerify: true, source: 'SNCF GTFS', price: { status: 'a_confirmer', label: 'prix à confirmer' },
          reasons: ['horaires théoriques SNCF, ' + x.changes + ' changement' + (x.changes > 1 ? 's' : ''), 'distances jusqu’aux gares estimées à vol d’oiseau × 1,25', 'au-delà de ' + String(limitesAcces().pied).replace('.', ',') + ' km, départ calculé en trottinette'] };
      } catch (_) { return null; }
    }
    function prixTer(t) {
      const j = t.verif?.journey; if (!j) return;
      Hub.completeSncfPrice?.(j).then(p => { if (!p) return; j.price = p; garderVerif(t, t.verif); if (box.isConnected) maj(); }).catch(() => {});
    }
    function conclure(k, delai) {
      if (!vivant() || finis.has(k)) return;
      const t = pl.trajets[k], a = actifs.get(k); finis.add(k); actifs.delete(k); if (a) queueMicrotask(() => fermer(a));
      if (t.verif?.journey && !t.verif.provisoire) t.verif = { ...t.verif, etat: 'ok' };
      else {
        const r = (replis.get(k) || []).sort((x, y) => x.walkMeters - y.walkMeters || (Date.parse(x.arrival) - Date.parse(x.departure)) - (Date.parse(y.arrival) - Date.parse(y.departure))), train = trains.get(k);
        if (train && (!r[0] || train.walkMeters < r[0].walkMeters)) r.unshift(train);
        t.verif = r[0] ? { etat: 'ok', journey: r[0], autres: [] } : { etat: 'aucun', delai };
      }
      if (t.verif.etat === 'ok') garderVerif(t, t.verif);
      maj(); lancer(); prixTer(t);
    }
    function recevoir(k, label, v) {
      if (!vivant() || finis.has(k)) return;
      if (!box.isConnected) { arreterVerifPlans(); return; }
      const t = pl.trajets[k], a = actifs.get(k); if (!a) return;
      const ok = [...(v.picks || []).map(p => p.journey), ...(v.others || [])].filter(x => (x?.feasible || x?.scheduled || x?.toVerify) && dansCreneau(x, t) && accesPossible(x));
      // Trajet confirmé d'abord, puis le moins cher au prix prouvé, puis le plus court.
      ok.sort((x, y) => tropDeMarche(x) - tropDeMarche(y) || (y.feasible ? 1 : 0) - (x.feasible ? 1 : 0) || (x.toVerify ? 1 : 0) - (y.toVerify ? 1 : 0) || (euroVerifie(x) ?? 1e6) - (euroVerifie(y) ?? 1e6) || (Date.parse(x.arrival) - Date.parse(x.departure)) - (Date.parse(y.arrival) - Date.parse(y.departure)));
      const vus = new Set(), distincts = ok.filter(x => { const c = Math.round(Date.parse(x.departure) / 300000) + '|' + Math.round(Date.parse(x.arrival) / 300000); if (vus.has(c)) return false; vus.add(c); return true; });
      if (ok[0]) { t.verif = { etat: 'recherche', journey: ok[0], autres: distincts.slice(1) }; if (!a.grace) a.grace = setTimeout(() => conclure(k), APRES_RESULTAT); maj(); }
      if (!v.done) return;
      if (ok[0]) return conclure(k);
      replis.set(k, [...(replis.get(k) || []), ...repliMarche(v, t)]);
      // Un train le jour même suffit : pas de seconde recherche jusqu'au lendemain.
      const train = trains.get(k), fin = finJour(t);
      if (secours.has(k) && !label.endsWith(' bis') && !(train && fin && Date.parse(train.arrival) <= fin)) { queueMicrotask(() => { if (vivant() && !finis.has(k)) a.session.start(label + ' bis'); }); return; }
      conclure(k);
    }
    function lancer() {
      if (!vivant()) return;
      while (actifs.size < PARALLELE && suivant < pl.trajets.length) {
        const k = suivant++; if (finis.has(k)) continue;
        const t = pl.trajets[k], a = {}; actifs.set(k, a);
        if (!t.verif?.journey) t.verif = { etat: 'recherche' };
        a.session = Hub.createSession({ tasks: tasks.filter(x => Number(x.label.split(' ')[1]) === k), router: router && { ...router, dispose: () => {} }, providers: { ...providers },
          fareFor: leg => window.CPTransportFareGrids?.fareFor(leg) || null, walkMaxKm: limitesAcces().pied, scooter: trotSession(), timeoutMs: 25000, onUpdate: (label, v) => recevoir(k, label, v) });
        a.max = setTimeout(() => conclure(k, true), ATTENTE_MAX);
        a.session.start('Étape ' + k); maj();
      }
      if (!actifs.size && finis.size >= pl.trajets.length) {
        arreterVerifPlans(); if (ip === 0 && retirerSansTransport(pl)) return;
        if (bouton.isConnected) { bouton.disabled = false; bouton.textContent = '🔎 Vérifier à nouveau les transports'; }
      }
    }
    verifPlanSession = controle; bouton.disabled = true; bouton.textContent = 'Vérification en cours…'; maj();
    (async () => {
      if (window.CPSncfFallback?.chaine) for (let k = 0; k < pl.trajets.length; k++) {
        if (finis.has(k)) continue;
        const x = await chercherTrain(pl.trajets[k]); if (!vivant()) return;
        if (x) { trains.set(k, x); pl.trajets[k].verif = { etat: 'recherche', journey: x, autres: [], provisoire: true }; maj(); }
      }
      providers = Hub.makeProviders(window, { fetcher: regionalFetch, regionalEndpoint: window.CP_REGIONAL_ROUTING_ENDPOINT, nationalGTFSResources: window.CP_NATIONAL_GTFS_RESOURCES || {}, lyonCoachAccess: true, allowOTP: !!window.CP_OTP_ENDPOINT && !!window.CPOTPClient?.buildQuery, otpEndpoint: window.CP_OTP_ENDPOINT, otpQuery: window.CPOTPClient?.buildQuery });
      lancer();
    })();
  }
  // V90 : alerte → sa mission (fiche avec « Faire le devis »).
  const missionDeAlerte = a => a && a.external_id ? etat.missions.find(m => m.platform === a.platform && String(m.external_id) === String(a.external_id) && (a.type === 'mission_acceptee' || a.type === 'mission_modifiee' || a.type === 'mission_annulee' ? m.kind === 'acceptee' : m.kind !== 'acceptee')) || null : null;
  function missionDepuisTexteAlerte(message) {
    const match = String(message || '').match(/^([^:]+:\s*)(.*?)(\s+→\s+)(.*?)(\s+[—–]\s+.*)$/s);
    return match ? {match, mission:{from_city:match[2].trim(),to_city:match[4].trim()}} : null;
  }
  function messageAlerte(a) {
    const message = String(a.message || '');
    const parsed = missionDepuisTexteAlerte(message);
    if (!parsed) return message;
    const m = missionDeAlerte(a);
    if (m) return parsed.match[1] + trajet(m) + parsed.match[5];
    // Historical alerts may outlive their mission. Only replace confirmed foreign cities.
    const format = (raw,cote) => {
      const pays = G.paysMission(parsed.mission,cote);
      return pays && pays !== 'FR' ? libelleVilleEtrangere(G.trouverVilleEurope(raw,pays)?.nom || raw,pays) : raw;
    };
    return parsed.match[1] + format(parsed.match[2],'origin') + parsed.match[3] + format(parsed.match[4],'destination') + parsed.match[5];
  }
  function vueAlertes() {
    const l = alertesVisibles();
    $('ecran').innerHTML = (l.some(a => !a.lue) ? '<button id="toutLu" class="second" style="width:100%">Tout marquer comme lu</button>' : '') +
      (l.length ? l.map(a => `<div class="carte alerte${String(a.message || '').startsWith('🏠') ? ' retourDom' : ''}${clsPlat(a.platform)}${a.lue ? '' : ' nonlue'}${missionDeAlerte(a) ? ' cliquable' : ''}" data-alerte="${esc(a.id)}"><span>${({ hausse_prix: '📈', mission_acceptee: '✅', mission_modifiee: '✏️', mission_annulee: '❌' })[a.type] || (String(a.message || '').startsWith('🏠') ? '🏠' : '🆕')}</span><div><div class="msg">${a.lue ? '' : '<span class="etiq nv pNouveau">NOUVEAU</span> '}${esc(messageAlerte(a))}</div><div class="doux">${esc(fmtDate(a.created_at))}${a.lue ? ' · ✓ déjà lue' : ''}</div></div></div>`).join('')
        : '<div class="vide">Aucune alerte. Tu seras prévenu des nouvelles missions.</div>');
    // V142 : toucher une alerte (nouvelle mission…) la marque aussitôt comme lue : couleur atténuée, étiquette « NOUVEAU » retirée, compteur mis à jour, et enregistré sur le compte.
    const lireAlerte = (el, a) => {
      if (!a || a.lue) return; a.lue = true; el.classList.remove('nonlue'); const e = el.querySelector('.pNouveau'); if (e) e.remove();
      const d = el.querySelector('.doux'); if (d && !/déjà lue/.test(d.textContent)) d.textContent += ' · ✓ déjà lue';
      const nb = alertesVisibles().filter(x => !x.lue).length, bd = $('badge'); if (bd) { bd.hidden = !nb; bd.textContent = nb > 99 ? '99+' : nb; }
      if (!nb) { const t = $('toutLu'); if (t) t.remove(); }
      try { const r = api.marquerLue && api.marquerLue(a.id); if (r && r.catch) r.catch(() => { a.lue = false; }); } catch (_) {}
    };
    for (const el of document.querySelectorAll('[data-alerte]')) { const a = l.find(x => String(x.id) === el.dataset.alerte), m = missionDeAlerte(a); el.onclick = () => { lireAlerte(el, a); if (m) detail(m); }; }
    const b = $('toutLu'); if (b) b.onclick = async () => { try { await api.marquerLues(); etat.alertes.forEach(a => { a.lue = true; }); afficher(); } catch (e) { toast(e.message); } };
  }
  // V243 : mise à jour des péages (fichiers peages-aprr.json + peages-overlay.json), avec indicateur d'avancement
  // (nombre de barrières/gares traitées) et déclenchement automatique quand une nouvelle grille tarifaire entre
  // en vigueur (chaque 1er février), sans attendre que Laurent clique lui-même sur le bouton des Réglages.
  async function executerMajPeages(onProgress) {
    const [r1, r2] = await Promise.all([fetch('peages-aprr.json', { cache: 'reload' }), fetch('peages-overlay.json', { cache: 'reload' })]);
    const [j1, j2] = await Promise.all([r1.json(), r2.json()]);
    if (!j1 || !j1.p || !j1.g) throw new Error('peages-aprr.json vide ou invalide');
    if (!j2 || !j2.paires) throw new Error('peages-overlay.json vide ou invalide');
    // Vérification des tarifs : un même couple de gares normalisé ne doit pas
    // présenter deux montants contradictoires. Les noms complets et abrégés
    // sont rapprochés sans modifier les données sources.
    const normaliserGarePeage = nom => String(nom || '')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toUpperCase().replace(/\s+N°\d+/g, '')
      .replace(/\s*\(PEAGE[^)]*\)/g, '')
      .replace(/\s*\(A\d+\)/g, '')
      .replace(/[^A-Z0-9]/g, '');
    const tarifsParRelation = new Map();
    const contradictions = [];
    for (const paire of j2.paires) {
      if (!Array.isArray(paire) || paire.length < 4 ||
          !Number.isFinite(paire[2]) || !Number.isFinite(paire[3])) {
        throw new Error('relation péage invalide dans peages-overlay.json');
      }
      const cle = normaliserGarePeage(paire[0]) + '|' + normaliserGarePeage(paire[1]);
      const precedent = tarifsParRelation.get(cle);
      if (precedent && (precedent[2] !== paire[2] || precedent[3] !== paire[3])) {
        contradictions.push(cle);
      } else if (!precedent) {
        tarifsParRelation.set(cle, paire);
      }
    }
    if (contradictions.length) {
      throw new Error('Mise à jour péages non validée : ' + contradictions.length +
        ' relations à tarifs contradictoires (ex. ' + contradictions[0] + ')');
    }
    try {
      const ks = await caches.keys();
      for (const k of ks) {
        const c = await caches.open(k);
        for (const nom of ['peages-aprr.json', 'peages-overlay.json']) { await c.delete(nom); await c.delete(new URL(nom, location.href).href); }
      }
    } catch (_) {}
    // Parcours réel de toutes les barrières/gares des deux fichiers (pas une simple barre animée) : chaque entrée
    // traitée fait avancer le compteur affiché, par lots pour laisser l'écran se rafraîchir.
    const points = (j1.g || []).concat(j2.barrieres || [], j2.gares || []);
    const total = points.length;
    let fait = 0;
    for (let i = 0; i < total; i += 40) {
      fait = Math.min(total, i + 40);
      for (let k = i; k < fait; k++) if (!points[k]) throw new Error('entrée péage invalide (#' + k + ')');
      if (onProgress) onProgress(fait, total);
      if (i + 40 < total) await new Promise(ok => setTimeout(ok, 0));
    }
    const versions = [j1.v, j2.v].filter(Boolean).join(' · ');
    const resultat = { total, versions, le: new Date().toISOString() };
    try { globalThis.CPAccount?.storage?.setItem('cp_peages_maj', resultat.le); } catch (_) {}
    ecrireLocal('cp_peages_maj_detail', resultat);   // persisté (pas qu'en mémoire) : reste affiché après un rechargement ou un redémarrage de l'appli
    return resultat;
  }
  // Déclenchement automatique : dès qu'une nouvelle grille (1er février) est détectée ET qu'elle n'a pas déjà
  // été appliquée automatiquement pour cette revalorisation, on lance la mise à jour sans intervention de Laurent.
  async function autoMajPeagesSiNecessaire() {
    try {
      const r = await fetch('peages-aprr.json'); const j = await r.json();
      const ms = (String(j.v || '').match(/\d{4}-\d{2}/g) || []).sort(); if (!ms.length) return;
      const [a, m] = ms[0].split('-').map(Number);
      const n = new Date(); let an = n.getFullYear(); if (n.getMonth() < 1) an -= 1;
      if (a * 12 + (m - 1) >= an * 12 + 1) return;   // déjà à jour pour la revalorisation en cours
      const cle = 'cp_peages_maj_auto_' + an; if (lireLocal(cle, false)) return;   // déjà tenté/réussi cette année
      const res = await executerMajPeages(null);
      ecrireLocal(cle, true);
      toast('Péages mis à jour automatiquement : ' + res.total + ' barrières/gares (' + res.versions.slice(0, 70) + ')');
    } catch (_) { /* pas de connexion ou fichier indisponible : on retentera au prochain démarrage */ }
  }
  function vueReglages() {
    const r = { statut: 'micro', taux_cotisations: 21.2, cout_km: 0, prix_minimum: 0, alertes_nouvelles: true, alertes_prix: true, domicile_ville: null, domicile_lat: null, domicile_lng: null, cout_transport_km: 0.12, vitesse_liaison: 60, marge_minutes: 60, rayon_retour_km: 60, attente_max_h: 24, carte_sncf: 'aucune', trottinette: false, region_prioritaire: '', hiflow_regions_etrangeres: ['DOM-TOM', 'Wallonie', 'Flandre', 'Bruxelles-Capitale'], pays_actifs: [], ...(etat.reglages || {}) };
    // 05/12/2026 (Laurent : « on peut maintenant intégrer les missions à l'étranger car certains convoyeurs
    // les font », « les filtres pays seront intégrés à Convoyage Ultra ») : mêmes 8 pays que la liste de
    // villes-pivots côté robot (server/driiveme-sync-deploy/driiveme-vendor/geo-villes-etranger.js) et que la
    // contrainte SQL (reglages.pays_actifs) — à tenir synchronisés si cette liste est étendue un jour.
    const PAYS_DRIIVEME = { CH: 'Suisse', BE: 'Belgique', LU: 'Luxembourg', DE: 'Allemagne (zone frontalière)', IT: 'Italie (zone frontalière)', ES: 'Espagne (zone frontalière)', MC: 'Monaco', AD: 'Andorre' };
    // 22/12/2026 (Laurent : « peux tu inclure les pays étrangers avec hiflow et rajoutant aussi les filtres
    // modifiables », défaut confirmé « tout reste actif », granularité confirmée « une case par région ») :
    // contrairement à PAYS_DRIIVEME ci-dessus (désactivé par défaut), Hiflow balaie déjà ces 4 régions à
    // chaque cycle sans réglage — décocher une case ici l'exclut du prochain cycle, cocher ne change rien
    // (comportement historique). À tenir synchronisé avec REGIONS_ETRANGERES_HIFLOW côté
    // server/hiflow-sync-deploy/hiflow-sync.cjs et la contrainte SQL (reglages.hiflow_regions_etrangeres,
    // migration 007_regions_etrangeres.sql) si cette liste est étendue un jour.
    const HIFLOW_REGIONS_ETRANGERES = { 'Wallonie': 'Wallonie (Belgique)', 'Flandre': 'Flandre (Belgique)', 'Bruxelles-Capitale': 'Bruxelles-Capitale (Belgique)', 'DOM-TOM': 'DOM-TOM' };
    $('ecran').innerHTML = `<div class="carte plusFiltres"><h2>Rentabilité</h2>
      <label for="rStatut">Statut</label><select id="rStatut"><option value="micro">Micro-entrepreneur</option><option value="autre">Autre statut</option></select>
      <label for="rTaux">Taux de cotisations (%)</label><input id="rTaux" type="number" step="0.1" min="0" max="60" inputmode="decimal">
      <p class="doux">Valeur de travail à vérifier selon ta situation : ce taux n’est pas une valeur légale fixe.</p>
      <label for="rKm">Coût à ta charge par km (€/km, 0 si remboursé)</label><input id="rKm" type="number" step="0.01" min="0" max="5" inputmode="decimal">
      <label for="rMin">Prix minimum pour être alerté (€)</label><input id="rMin" type="number" step="1" min="0" inputmode="numeric">
      <label><input id="rNv" type="checkbox" style="width:auto;min-height:0"> Alerte nouvelles missions</label>
      <h2 style="margin-top:16px">Approche, retours et liaisons</h2>
      <label for="rAdr">Adresse de ton domicile (numéro, rue, code postal, ville) : point de départ et de retour</label><input id="rAdr" autocomplete="street-address" placeholder="ex. 12 rue de la Gare 74000 Annecy">
      <p class="doux" id="rAdrEtat">L’adresse complète est enregistrée dans tes réglages privés et synchronisée entre tes appareils pour calculer les départs et retours depuis ta porte. Le service public d’adresses (IGN / Géoplateforme) reçoit l’adresse pour la localiser.</p>
      <label for="rRegion">Ta région (relue en priorité sur DriiveMe)</label><select id="rRegion"><option value="">Aucune — rotation nationale normale (DriiveMe met jusqu’à ~8h à tout relire)</option>${Object.entries(G.REGIONS).map(([code, nom]) => `<option value="${code}">${esc(nom)}</option>`).join('')}</select>
      <p class="doux">DriiveMe relit toute la France en tournant département par département (~8h pour un tour complet) : en choisissant ta région, elle est relue en boucle toutes les ~30 min en plus de cette rotation normale, sans y toucher. Hiflow n’est pas concerné par cette rotation : il relit déjà toutes les régions françaises à chaque passage.</p>
      <label>Missions DriiveMe à l’étranger (pays à relire en plus de la France)</label>
      <div id="rPaysBox">${Object.entries(PAYS_DRIIVEME).map(([code, nom]) => `<label><input type="checkbox" class="rPays" value="${code}" style="width:auto;min-height:0"> ${esc(nom)}</label>`).join('')}</div>
      <p class="doux">Désactivé par défaut (aucune case cochée). Chaque pays coché est relu en boucle, séparément de la rotation nationale, sur quelques villes-pivots proches de la frontière française — à un rythme volontairement prudent pour ne pas se faire bloquer par DriiveMe.</p>
      <label>Missions Hiflow à l’étranger (régions relues à chaque passage, comme le reste de la France)</label>
      <div id="rHiflowRegionsBox">${Object.entries(HIFLOW_REGIONS_ETRANGERES).map(([code, nom]) => `<label><input type="checkbox" class="hRegion" value="${code}" style="width:auto;min-height:0"> ${esc(nom)}</label>`).join('')}</div>
      <p class="doux">Activé par défaut (toutes les cases cochées) : rien ne change tant que tu ne décoches rien. Décoche une région pour que Hiflow arrête de la relire à chaque cycle de 10 minutes.</p>
      <label for="rTr">Coût des transports de liaison (€/km : train, car, covoiturage)</label><input id="rTr" type="number" step="0.01" min="0" max="2" inputmode="decimal">
      <label for="rVit">Vitesse moyenne porte à porte de ces liaisons (km/h)</label><input id="rVit" type="number" step="1" min="10" max="300" inputmode="numeric">
      <label for="rMarge">Marge de sécurité entre deux missions (minutes)</label><input id="rMarge" type="number" step="5" min="0" max="600" inputmode="numeric">
      <label for="rRayon">Chercher les retours jusqu’à (km du lieu de livraison)</label><input id="rRayon" type="number" step="5" min="1" max="500" inputmode="numeric">
      <label for="rAtt">Attente maximale avant le retour (heures)</label><input id="rAtt" type="number" step="1" min="1" max="96" inputmode="numeric">
      <label>Cartes de réduction SNCF</label><div id="rSncf">${Object.entries({...CALC.CARTES_SNCF, ...Object.fromEntries(Object.entries({"hdf_ter":"Ma carte TER Hauts-de-France","hdf_ter_moins26":"Ma carte TER HDF -26 ans","fluo":"Fluo","fluo_jeune":"Fluo Jeune","aleop_50":"Aléop -50 % / Mezzo","aleop_jeune_50":"Aléop Jeune -50 % / Mezzo -26","tempo":"Tempo","remi_liberte":"Rémi Liberté","carte_plus":"Carte+ Nouvelle-Aquitaine","na_solidaire":"Solidaire Nouvelle-Aquitaine","mobigo_plus":"Mobigo+","zou_malin":"ZOU! Malin","zou_solidaire":"ZOU! Solidaire","zou_solidaire_plus":"ZOU! Solidaire+"}).map(([k, nom]) => [k, {nom}]))}).filter(([k]) => k !== 'aucune').map(([k, v]) => `<label><input type="checkbox" class="rCarteSncf" value="${k}"> ${esc(v.nom)}</label>`).join('')}</div><p class="doux">Coche toutes tes cartes. Aucune case cochée : plein tarif.</p>
      ${(lireLocal('cp_masquees', []) || []).length ? `<p class="doux">${(lireLocal('cp_masquees', []) || []).length} mission(s) retirée(s) de l’Agenda : <button id="remettre" class="lienBouton" type="button">Tout remettre</button></p>` : ''}
      <label for="rTransport">Transport pour l’aller et le retour (le prix et la durée sont calculés avec ce moyen)</label><select id="rTransport"><option value="moyenne">Moyenne des moyens (train avec ta carte, BlaBlaCar, BlaBlaCar Daily, Flixbus…)</option><option value="general">Estimation générale (coût au km ci-dessous)</option><option value="moins_cher">Le moins cher disponible</option><option value="covoiturage">Covoiturage BlaBlaCar</option><option value="blablacar_daily">BlaBlaCar Daily (trajets du quotidien)</option><option value="flixbus">Flixbus / car longue distance</option><option value="train">Train (avec ta carte de réduction)</option><option value="bus">Bus</option><option value="taxi">Taxi / VTC</option><option value="trottinette">Trottinette (courts trajets)</option></select>
      <label><input id="rBus" type="checkbox" style="width:auto;min-height:0"> Compter les bus dans les liaisons (les bus de villes et villages changent souvent d’horaires et de jours : à cocher seulement si tu as vérifié la ligne)</label>
      <label for="rMarcheMax">Marche maximale (km) : appliquée à chaque marche (départ, correspondance, arrivée) et aux trajets entièrement à pied</label><input id="rMarcheMax" type="number" step="0.5" min="0" max="10" inputmode="decimal">
      <label><input id="rMargeCourte" type="checkbox" style="width:auto;min-height:0"> Accepter 5 min de marge (au lieu de 15) quand le point GPS exact de la mission est confirmé</label>
      <details id="rCouverture" class="cp-cov-box"><summary>🧪 Couverture et diagnostic des transports (AURA–Suisse)</summary><div id="rCouvInv"></div>
      <p class="doux">Le diagnostic interroge les vrais moteurs sur 8 axes (départs lundi prochain à 8 h). Il peut durer plusieurs minutes et n’envoie aucune adresse personnelle (points de gare).</p>
      <button id="rDiagLancer" type="button" class="second">Lancer le diagnostic réel</button> <button id="rDiagCopier" type="button" class="second">Copier le rapport</button><pre id="rDiagOut" style="white-space:pre-wrap;font-size:.85em"></pre></details>
      <label><input id="rTrot" type="checkbox" style="width:auto;min-height:0"> J’ai une trottinette électrique (gratuite : un trajet « Trottinette » est calculé en plus des transports)</label>
      <label for="rTrotVit">Vitesse moyenne de ma trottinette (km/h)</label><input id="rTrotVit" type="number" step="1" min="5" max="30" inputmode="numeric">
      <label for="rTrotMax">Distance maximale en trottinette (km)</label><input id="rTrotMax" type="number" step="0.5" min="1" max="30" inputmode="decimal">
      <p class="doux">Les retours choisissent le moyen le moins cher qui arrive à temps ; prix et horaires estimés (réduction SNCF ≈ −30 % sur le train), pas des tarifs réels.</p>
      <p class="doux">Valeurs de travail : distances à vol d’oiseau × 1,25 et durées estimées, à ajuster à ton expérience.</p>
      <button id="rOk" style="width:100%;margin-top:12px">Enregistrer</button></div>
      <div class="carte plusFiltres" id="cartePause"><h2>Heures de désactivation</h2><p class="doux">La nuit, la lecture des plateformes, la mise à jour et les alertes peuvent s’arrêter.</p>
        <label><input id="pzOn" type="checkbox" style="width:auto;min-height:0"> Désactiver la nuit</label>
        <label for="pzDeb">Arrêt à</label><input id="pzDeb" type="time"><label for="pzFin">Reprise à</label><input id="pzFin" type="time"></div>
      <div class="carte plusFiltres" id="carteNotif"><h2>Notifications</h2><label><input id="nPrefOn" type="checkbox" style="width:auto;min-height:0"> Recevoir les notifications</label><label><input id="nPrefSon" type="checkbox" style="width:auto;min-height:0"> Son et vibration des notifications</label><p class="doux" id="notifEtat">Vérification…</p><div id="notifBoutons" class="boutons"></div></div>
      <div class="carte plusFiltres"><h2>Compte</h2><p class="doux">${esc(api?.session?.email || '')}</p>
      <div class="boutons"><button id="dOk" class="second">Se déconnecter</button><button id="eOk" class="danger">Effacer mes données</button></div></div>
      <p class="doux" style="text-align:center">Convoyage Ultra · outil d’aide à la décision : aucune mission n’est acceptée à ta place.</p>`;
    $('rStatut').value = r.statut; $('rTaux').value = r.taux_cotisations; $('rKm').value = r.cout_km; $('rMin').value = r.prix_minimum; $('rNv').checked = !!r.alertes_nouvelles; $('rRegion').value = r.region_prioritaire || '';
    { const actifs = new Set(Array.isArray(r.pays_actifs) ? r.pays_actifs : []); document.querySelectorAll('.rPays').forEach((c) => { c.checked = actifs.has(c.value); }); }
    { const actifs = new Set(Array.isArray(r.hiflow_regions_etrangeres) ? r.hiflow_regions_etrangeres : Object.keys(HIFLOW_REGIONS_ETRANGERES)); document.querySelectorAll('.hRegion').forEach((c) => { c.checked = actifs.has(c.value); }); }
    { const C = window.CPTransportCoverage, H = window.CPTransportHub, inv = $('rCouvInv');
      if (C && inv) { C.renderInventory(inv, C.inventory(window.CPAccount?.storage));
        try { const last = JSON.parse(globalThis.CPAccount?.storage?.getItem(C.STORE) || '{}').lastReport; if (last) $('rDiagOut').textContent = C.reportText(last, C.inventory(window.CPAccount?.storage)); } catch (_) {}
        $('rDiagCopier').onclick = () => { try { navigator.clipboard.writeText($('rDiagOut').textContent || ''); toast('Rapport copié'); } catch (_) { toast('Copie impossible'); } };
        $('rDiagLancer').onclick = async () => {
          if (!H) return toast('Hub transports indisponible');
          const b = $('rDiagLancer'); b.disabled = true; const out = $('rDiagOut'); out.textContent = 'Diagnostic en cours…';
          try {
            const fetcher = (...a) => window.fetch(...a);
            const router = H.cachedRouter(window.CPTransportWalking?.createRouter({ fetcher, maxRequests: 200, intervalMs: 1100 }), { storage: window.CPAccount?.storage });
            const report = await C.runDiagnostic({ hub: H, router, storage: window.CPAccount?.storage, host: $('rCouverture'),
              providers: H.makeProviders(window, { fetcher, regionalEndpoint: window.CP_REGIONAL_ROUTING_ENDPOINT, nationalGTFSResources: window.CP_NATIONAL_GTFS_RESOURCES || {} }),
              fareFor: leg => { try { return window.CPTransportFareGrids?.fareFor(leg) || null; } catch (_) { return null; } },
              gtfsAgenda: window.CPGTFSAgenda && window.CPGTFSWorker ? window.CPGTFSAgenda : null,
              onProgress: (axis, v) => { out.textContent = 'Diagnostic : ' + axis.name + ' — ' + v.total + ' trajet(s)…'; } });
            const invNow = C.inventory(window.CPAccount?.storage); C.renderInventory(inv, invNow); out.textContent = C.reportText(report, invNow);
          } catch (e) { out.textContent = 'Diagnostic interrompu : ' + (e && e.message || e); }
          b.disabled = false;
        };
      } }
    $('rBus').checked = window.CP_BUS_ACTIF === true; $('rMarcheMax').value = lireLocal('cp_marche_max_km', 3); $('rTrotVit').value = lireLocal('cp_trot_vitesse_kmh', 15); $('rTrotMax').value = lireLocal('cp_trot_max_km', 10); $('rMargeCourte').checked = lireLocal('cp_marge_courte_gps', false) === true; $('rTransport').value = window.CP_TRANSPORT_CHOISI || 'general';
    { const a = (etat.reglages?.domicile_exact || lireLocal('cp_domicile_exact', null)); $('rAdr').value = (a && a.texte) || r.domicile_ville || ''; if (a && a.texte) $('rAdrEtat').textContent = '✅ Adresse localisée (' + (a.precision === 'adresse' ? 'numéro exact' : 'rue') + ') : ' + a.libelle + '. L’adresse exacte est enregistrée dans tes réglages privés.'; } $('rTr').value = r.cout_transport_km; $('rVit').value = r.vitesse_liaison; $('rMarge').value = r.marge_minutes; $('rRayon').value = r.rayon_retour_km; $('rAtt').value = r.attente_max_h; for (const c of document.querySelectorAll('.rCarteSncf')) c.checked = Array.isArray(r.cartes_sncf) ? r.cartes_sncf.some(x => x && x.code === c.value && x.enabled !== false) : r.carte_sncf === c.value; $('rTrot').checked = r.trottinette === true;
    $('rOk').onclick = async () => {
      const v = { statut: $('rStatut').value, taux_cotisations: Number($('rTaux').value), cout_km: Number($('rKm').value), prix_minimum: Number($('rMin').value), alertes_nouvelles: $('rNv').checked, alertes_prix: false,
        cout_transport_km: Number($('rTr').value), vitesse_liaison: Number($('rVit').value), marge_minutes: Math.round(Number($('rMarge').value)), rayon_retour_km: Math.round(Number($('rRayon').value)), attente_max_h: Math.round(Number($('rAtt').value)), carte_sncf: [...document.querySelectorAll('.rCarteSncf:checked')].find(c => Object.prototype.hasOwnProperty.call(CALC.CARTES_SNCF,c.value))?.value || 'aucune', cartes_sncf: [...document.querySelectorAll('.rCarteSncf:checked')].map(c => ({ ...(r.cartes_sncf || []).find(x => x && x.code === c.value), code: c.value, enabled: true })), trottinette: $('rTrot').checked,
        region_prioritaire: $('rRegion').value || null,
        hiflow_regions_etrangeres: [...document.querySelectorAll('.hRegion')].filter((c) => c.checked).map((c) => c.value),
        pays_actifs: [...document.querySelectorAll('.rPays')].filter((c) => c.checked).map((c) => c.value) };
      if (!(v.taux_cotisations >= 0 && v.taux_cotisations <= 60) || !(v.cout_km >= 0 && v.cout_km <= 5) || !(v.prix_minimum >= 0)) return toast('Valeurs hors limites');
      if (!(v.cout_transport_km >= 0 && v.cout_transport_km <= 2) || !(v.vitesse_liaison >= 10 && v.vitesse_liaison <= 300) || !(v.marge_minutes >= 0 && v.marge_minutes <= 600) || !(v.rayon_retour_km >= 1 && v.rayon_retour_km <= 500) || !(v.attente_max_h >= 1 && v.attente_max_h <= 96)) return toast('Valeurs de liaison hors limites');
      { const t = $('rAdr').value.trim();
        if (!t) { Object.assign(v, { domicile_ville: null, domicile_lat: null, domicile_lng: null, domicile_exact: null }); ecrireLocal('cp_domicile_exact', null); }
        else {
          const ancien = (etat.reglages?.domicile_exact || lireLocal('cp_domicile_exact', null));
          if (ancien && ancien.texte === t) { v.domicile_exact = { ...ancien, precision: ['adresse','housenumber'].includes(ancien.precision) ? 'adresse' : 'rue' }; }
          else {
            let f = null;
            try { const rr = await fetch('https://data.geopf.fr/geocodage/search?limit=1&q=' + encodeURIComponent(t)); if (rr.ok) { const j = await rr.json(); f = j && j.features && j.features[0]; } } catch (_) {}
            const pr = f && f.properties, ok = f && f.geometry && pr && pr.score >= 0.5;
            if (!ok) return toast('Adresse non localisée : indique au moins une ville de France (idéalement avec numéro, rue et code postal)');
            const [lng, lat] = f.geometry.coordinates, precis = ['housenumber', 'street'].includes(pr.type), dep = G.departementDuCodePostal(pr.postcode || '');
            // V250 (demande de Laurent) : un seul champ adresse. Seule la VILLE (dérivée de l'adresse géocodée)
            // est synchronisée avec le serveur ; le numéro et la rue restent uniquement sur ce téléphone.
            let ville = G.trouverVille(pr.city, dep);
            if (!ville) { try { const rv = await G.chercherVille(pr.city, dep, u => fetch(u)); if (rv.trouve) ville = { nom: pr.city, lat: rv.point.lat, lng: rv.point.lng }; } catch (_) {} }
            if (!ville) ville = { nom: pr.city, lat, lng };
            Object.assign(v, { domicile_ville: ville.nom, domicile_lat: Math.round(ville.lat * 1e5) / 1e5, domicile_lng: Math.round(ville.lng * 1e5) / 1e5 });
            v.domicile_exact = precis ? { texte: t, lat, lon: lng, libelle: pr.label, precision: pr.type === 'housenumber' ? 'adresse' : 'rue' } : null;
            ecrireLocal('cp_domicile_exact', v.domicile_exact);
          }
        }
      }
      { const km = Number($('rMarcheMax').value); if (!(km >= 0 && km <= 10)) return toast('Distance de marche hors limites (0 à 10 km)'); { const tv = Number($('rTrotVit').value), tm = Number($('rTrotMax').value); if (!(tv >= 5 && tv <= 30)) return toast('Vitesse de trottinette hors limites (5 à 30 km/h)'); if (!(tm >= 1 && tm <= 30)) return toast('Distance de trottinette hors limites (1 à 30 km)'); ecrireLocal('cp_trot_vitesse_kmh', tv); ecrireLocal('cp_trot_max_km', tm); } ecrireLocal('cp_marche_max_km', km); ecrireLocal('cp_marge_courte_gps', $('rMargeCourte').checked); }
      window.CP_BUS_ACTIF = $('rBus').checked; ecrireLocal('cp_bus_actif', window.CP_BUS_ACTIF); window.CP_TRANSPORT_CHOISI = $('rTransport').value; ecrireLocal('cp_transport', window.CP_TRANSPORT_CHOISI);
      try { await api.enregistrerReglages(v); etat.reglages = { ...r, ...v }; ecrireLocal('cp_cache', { missions: etat.missions, alertes: etat.alertes, reglages: etat.reglages, chargeLe: etat.chargeLe }); toast('Réglages enregistrés'); } catch (e) { toast(e.message); }
    };
    etatNotifications(); brancherPrefsNotif();
    { const p = lirePause(); $('pzOn').checked = p.choix === 'oui'; $('pzDeb').value = p.debut; $('pzFin').value = p.fin;
      const maj = () => { enregistrerPause($('pzOn').checked ? 'oui' : 'non', $('pzDeb').value, $('pzFin').value); toast($('pzOn').checked ? 'Désactivation la nuit : activée' : 'Toujours actif'); };
      $('pzOn').onchange = maj; $('pzDeb').onchange = $('pzFin').onchange = () => { if ($('pzOn').checked) maj(); }; }
    { const bloc = document.createElement('div'); bloc.className = 'doux'; bloc.style.textAlign = 'center'; bloc.style.margin = '12px 0';
      let der = null; try { der = globalThis.CPAccount?.storage?.getItem('cp_peages_maj'); if (!der) { der = new Date().toISOString(); globalThis.CPAccount?.storage?.setItem('cp_peages_maj', der); } } catch (_) { der = null; }
      const jours = der ? Math.floor((Date.now() - Date.parse(der)) / 86400000) : 0;
      const info = document.createElement('p'); info.id = 'infoPeages'; info.textContent = 'Péages : dernière mise à jour il y a ' + jours + ' jour(s)' + (jours >= 183 ? ' — mise à jour conseillée (tous les 6 mois).' : '.'); if (jours >= 183) info.style.color = '#b45309';
      fetch('peages-aprr.json').then(r => r.json()).then(j => { const ms = (String(j.v || '').match(/\d{4}-\d{2}/g) || []).sort(); if (!ms.length) return; const [a, m] = ms[0].split('-').map(Number); const n = new Date(); let an = n.getFullYear(); if (n.getMonth() < 1) an -= 1; const mois = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']; if (a * 12 + (m - 1) < an * 12 + 1) { info.textContent = 'Nouveaux tarifs de péage en vigueur depuis le 1er février ' + an + ' : mise à jour à faire.'; info.style.color = '#b45309'; } else { info.textContent = 'Péages à jour (tarifs de ' + mois[m - 1] + ' ' + a + '). Prochaine revalorisation prévue le 1er février ' + (an + 1) + '.'; info.style.color = ''; } }).catch(() => { });
      const bt = document.createElement('button'); bt.type = 'button'; bt.id = 'majPeages'; bt.textContent = 'Mettre à jour les péages';
      const prog = document.createElement('div'); prog.id = 'majPeagesProgression'; prog.hidden = true; prog.style.margin = '8px 0';
      const barre = document.createElement('progress'); barre.id = 'majPeagesBarre'; barre.style.width = '100%'; barre.max = 1;
      const texteProg = document.createElement('p'); texteProg.className = 'doux'; texteProg.id = 'majPeagesTexte';
      prog.appendChild(barre); prog.appendChild(texteProg);
      const detailInfo = document.createElement('p'); detailInfo.className = 'doux'; detailInfo.id = 'infoPeagesDetail';
      const d = lireLocal('cp_peages_maj_detail', null);
      if (d) { detailInfo.textContent = d.total + ' barrières/gares mises à jour le ' + new Date(d.le).toLocaleString('fr-FR') + (d.versions ? ' · sources : ' + d.versions : '') + '.'; }
      bt.onclick = async () => {
        bt.disabled = true; prog.hidden = false; barre.removeAttribute('value'); texteProg.textContent = 'Mise à jour en cours…';
        try {
          const res = await executerMajPeages((fait, total) => { barre.max = total; barre.value = fait; texteProg.textContent = fait + ' / ' + total + ' barrières de péage mises à jour'; });
          texteProg.textContent = res.total + ' / ' + res.total + ' barrières de péage mises à jour';
          toast('Péages à jour : ' + res.total + ' barrières/gares (' + res.versions.slice(0, 70) + ')');
          setTimeout(() => location.reload(), 1500);
        } catch (e) { toast('Mise à jour impossible : ' + e.message); bt.disabled = false; prog.hidden = true; }
      };
      bloc.appendChild(info); bloc.appendChild(detailInfo); bloc.appendChild(prog); bloc.appendChild(bt); $('ecran').appendChild(bloc); }
    { const p = document.createElement('p'); p.className = 'doux'; p.id = 'versionReglages'; p.style.textAlign = 'center'; p.textContent = 'Convoyage Ultra — version ' + VERSION_APP + versionApk(); $('ecran').appendChild(p); }
    { const bm = $('remettre'); if (bm) bm.onclick = () => { ecrireLocal('cp_masquees', []); toast('Missions remises : actualisation…'); charger(); }; }
    $('dOk').onclick = deconnecter;
    $('eOk').onclick = async () => {
      if (!confirm('Effacer définitivement toutes tes missions, alertes et réglages du serveur ? L’extension renverra les missions à sa prochaine synchronisation si elle reste connectée.')) return;
      try { ++generationChargementMissions; ++revisionAnnulations; await api.effacerMesDonnees(); ++generationChargementMissions; ++revisionAnnulations; globalThis.CPAccount?.storage?.removeItem('cp_cache'); globalThis.CPAccount?.storage?.removeItem('cp_annul'); Object.assign(etat, { missions: [], alertes: [], reglages: null, factures: [] }); actualiserSuiviApresSynchro(); toast('Données effacées'); afficher(); } catch (e) { toast(e.message); }
    };
  }
  const duree = h => { const t = Math.round(h * 60); return t < 60 ? t + ' min' : Math.floor(t / 60) + ' h' + (t % 60 ? String(t % 60).padStart(2, '0') : ''); };
  // V129 : liens « transports » prêts à cliquer (rien n'est lu ni réservé) : Google Maps (bus, train, tram dans la ville) et Rome2rio (train, car, covoiturage… avec prix réels sur leurs sites).
  const lieuTr = (ville, dep) => String(ville || '').trim() + (dep ? ' ' + dep : '') + ', France';
  // V130 : pages « trajet » des opérateurs (adresses relevées sur leurs sites : SNCF Connect /train/horaires/A/B, Flixbus /voyages-car/A-B, BlaBlaCar /ride-sharing/A/B). Elles affichent les horaires et prix À JOUR ;
  // si la ligne n'existe pas ou plus, le site le dit (l'appli ne peut pas le vérifier elle-même). Cars Région / TER / bus d'Auvergne-Rhône-Alpes : calculateur OùRA, seulement si les deux bouts sont dans la région.
  const slugVille = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const DEP_ARA = ['01', '03', '07', '15', '26', '38', '42', '43', '63', '69', '73', '74'];
  const RESEAUX_VILLES = [
    { slugs: ['lyon', 'villeurbanne', 'venissieux', 'vaulx-en-velin', 'bron', 'caluire-et-cuire', 'saint-fons'], dep: '69', liens: [['🚇 TCL (Lyon)', 'https://www.tcl.fr/'], ['🏙️ Citymapper', 'https://citymapper.com/']] },
    { slugs: ['grenoble', 'echirolles', 'saint-martin-d-heres', 'fontaine', 'meylan'], dep: '38', liens: [['🚋 M réso (Grenoble)', 'https://www.reso-m.fr/']] },
    { slugs: ['annecy', 'seynod', 'cran-gevrier', 'meythet', 'annecy-le-vieux', 'pringy'], dep: '74', liens: [['🚌 Sibra (Annecy)', 'https://www.sibra.fr/']] },
    { slugs: ['chambery', 'la-motte-servolex', 'cognin', 'bassens', 'barberaz'], dep: '73', liens: [['🚌 Synchro (Chambéry)', 'https://www.synchro-bus.fr/']] },
    { slugs: ['amberieu-en-bugey'], dep: '01', liens: [['🚌 Moovit (Ambérieu-en-Bugey)', 'https://moovitapp.com/']] },
    { slugs: ['geneve', 'carouge', 'lancy', 'meyrin', 'vernier', 'onex', 'annemasse', 'ferney-voltaire', 'saint-julien-en-genevois', 'gaillard', 'thonex'], dep: '', liens: [['🚌 tpg (Genève et alentours)', 'https://www.tpg.ch/']] },
    { slugs: ['paris'], dep: '75', liens: [['🏙️ Citymapper (Paris)', 'https://citymapper.com/']] },
    { slugs: ['marseille'], dep: '13', liens: [['🏙️ Citymapper (Marseille)', 'https://citymapper.com/']] },
    { slugs: ['toulouse'], dep: '31', liens: [['🏙️ Citymapper (Toulouse)', 'https://citymapper.com/']] }];
  // V137 : réseau régional (cars + trains) de la région de chaque bout, d'après la liste donnée par Laurent (liens des sites officiels).
  const RESEAUX_REGION = {
    ARA: ['🚍 La Région vous transporte (Cars Région)', 'https://www.laregionvoustransporte.fr/'], BFC: ['🚍 Mobigo (Bourgogne-Franche-Comté)', 'https://www.viamobigo.fr/'],
    BRE: ['🚍 BreizhGo (Bretagne)', 'https://www.breizhgo.bzh/'], CVL: ['🚍 Rémi (Centre-Val de Loire)', 'https://www.remi-centrevaldeloire.fr/'],
    GES: ['🚍 Fluo (Grand Est)', 'https://www.fluo.grandest.fr/'], HDF: ['🚍 Transports Hauts-de-France', 'https://transports.hautsdefrance.fr/'],
    IDF: ['🚍 Île-de-France Mobilités', 'https://www.iledefrance-mobilites.fr/'], NOR: ['🚍 Nomad (Normandie)', 'https://nomad.normandie.fr/'],
    NAQ: ['🚍 Transports Nouvelle-Aquitaine', 'https://transports.nouvelle-aquitaine.fr/'], OCC: ['🚍 liO (Occitanie)', 'https://www.lio-occitanie.fr/'],
    PDL: ['🚍 Aléop (Pays de la Loire)', 'https://aleop.paysdelaloire.fr/'], PAC: ['🚍 ZOU ! (Provence-Alpes-Côte d’Azur)', 'https://zou.maregionsud.fr/'],
    COR: ['🚍 Transports de Corse', 'https://www.isula.corsica/']
  };
  const reseauRegion = dep => { const d = G.DEPARTEMENTS && G.DEPARTEMENTS[String(dep || '')]; return d && RESEAUX_REGION[d.region] ? [RESEAUX_REGION[d.region]] : []; };
  const reseauxLocaux = (ville, dep) => { const sl = slugVille(ville), d = String(dep || ''); const r = RESEAUX_VILLES.find(x => x.slugs.includes(sl) && (!d || x.dep === d)); return r ? r.liens : []; };
  function liensTransports(deVille, deDep, versVille, versDep, cleVerif) {
    if (!deVille || !versVille) return '';
    const a = slugVille(deVille), b = slugVille(versVille); if (!a || !b || a === b) return '';
    const gm = 'https://www.google.com/maps/dir/?api=1&origin=' + encodeURIComponent(lieuTr(deVille, deDep)) + '&destination=' + encodeURIComponent(lieuTr(versVille, versDep)) + '&travelmode=transit';
    const r2 = 'https://www.rome2rio.com/map/' + encodeURIComponent(String(deVille).trim()) + '/' + encodeURIComponent(String(versVille).trim());
    const L = [['🚆 SNCF Connect', 'https://www.sncf-connect.com/billet-train'], ['🚌 Flixbus', 'https://www.flixbus.fr/voyages-car/' + a + '-' + b], ['🚗 BlaBlaCar', 'https://www.blablacar.fr/ride-sharing/' + a + '/' + b], ['🚙 BlaBlaCar Daily', 'https://www.blablacar.fr/blablacar-daily']];
    if (DEP_ARA.includes(String(deDep || '')) || DEP_ARA.includes(String(versDep || ''))) L.push(['🚍 Cars Région / TER (OùRA)', 'https://www.oura.com/']);
    // V137 : OùRA dès qu'un des deux bouts est dans la région (voir plus haut) ; réseaux de la ville de départ ou d'arrivée (bus, tram, métro de la ville) + Citymapper dans les grandes villes.
    for (const x of reseauxLocaux(deVille, deDep).concat(reseauxLocaux(versVille, versDep), reseauRegion(deDep), reseauRegion(versDep))) if (!L.some(y => y[1] === x[1]) && !(/laregionvoustransporte/.test(x[1]) && L.some(y => /oura\.com/.test(y[1])))) L.push(x);
    L.unshift(['🚆 Rome2rio', r2]); L.push(['🗺️ Maps bus/train', gm]);
    const v = cleVerif ? (lireLocal('cp_verif', {}) || {})[cleVerif] : null;
    const caseV = cleVerif ? `<label class="liensVerif${v ? ' ok' : ''}"><input type="checkbox" data-verif="${esc(cleVerif)}"${v ? ' checked' : ''}> ${v ? '✓ Vérifié par toi le ' + esc(new Date(v).toLocaleDateString('fr-FR')) + ' (horaires et prix valables le jour de la mission)' : 'Je coche quand j’ai vérifié que ce transport circule et son prix le jour de la mission'}</label>` : '';
    return `<span class="liensTr">${L.map(([t, u]) => `<a href="${esc(u)}">${t}</a>`).join('')}</span><span class="doux liensNote">⚠ Horaires et prix NON vérifiés par l’application : ouvre le site, contrôle-les pour le jour de la mission (le bouton retour te ramène ici).</span>${caseV}`;
  }
  // V215 : exposé à la fenêtre « Trajet réel » (onglet Transports) : Rome2rio en premier, sites de transport seulement, sans les outils d'itinéraire routier.
  window.CPLiensTr = (a, ad, b, bd) => { const h = liensTransports(a, ad, b, bd, ''); return h ? h.replace(/<a href="[^"]*travelmode=transit[^"]*">[^<]*<\/a>/, '') : ''; };
  // V78 : retours possibles après cette mission (toutes plateformes), estimés.
  // 25/12/2026 (Laurent : « missions possibles avant, après et retour domicile : le visuel doit être bien amélioré ») :
  // en un coup d'œil, le trajet de liaison (en pointillés : estimé) puis trois repères. Le détail est replié.
  const ICONES_LIAISON = { covoiturage: ['🚗', 'car'], bus: ['🚌', 'bus'], car: ['🚌', 'car'], train: ['🚆', 'train'], taxi: ['🚕', 'pied'] };
  function friseLiaison(de, vers, lia) {
    const [ico, classe] = ICONES_LIAISON[lia.mode] || ['🚆', 'train'];
    return '<div class="friseTransport friseVide"><b class="friseVille">' + esc(de) + '</b><i></i><span class="friseLeg frise-' + classe + '">' + ico + ' ' + esc(lia.mode || 'liaison') + '<small>≈ ' + esc(duree(lia.heures)) + ' · ' + esc(lia.km) + ' km</small></span><i></i><b class="friseVille">' + esc(vers) + '</b></div>';
  }
  // Sans billet cherché, seul un maximum est sûr : le transport estimé à la moyenne n'est pas déduit.
  function netSansMoyenne(rr) {
    const net = Math.round((rr.net + (rr.transportNonCouvert || 0)) * 100) / 100;
    return { net, libelle: rr.transportRembourse ? 'net' : 'net au mieux', parHeure: rr.heures ? Math.round(net / rr.heures * 100) / 100 : null };
  }
  function tuilesMission(rr, rapprocheKm, retourKm, depuis) {
    const tuile = (v, t, cls) => '<span class="misTuile' + (cls ? ' ' + cls : '') + '"><b>' + esc(v) + '</b><small>' + esc(t) + '</small></span>';
    const t = [];
    if (rr && rr.connu) { const x = netSansMoyenne(rr); t.push(tuile(euros(x.net), x.libelle, x.net > 0 ? (rr.transportRembourse ? 'ok' : 'attente') : 'ko')); if (x.parHeure != null) t.push(tuile('≈ ' + euros(x.parHeure) + '/h', 'par heure')); }
    else t.push(tuile('?', 'prix inconnu'));
    if (rapprocheKm != null && Math.abs(rapprocheKm) >= 1) {
      // Les deux distances comparées sont écrites : domicile depuis l'arrivée de cette mission, et depuis la précédente.
      const compare = retourKm != null && depuis ? ' : ' + Math.round(retourKm) + ' km au lieu de ' + Math.round(retourKm + rapprocheKm) + ' km depuis ' + depuis : '';
      t.push(rapprocheKm > 0 ? tuile('🏠 ' + Math.round(rapprocheKm) + ' km', 'plus près de chez toi' + compare, 'ok') : tuile('↗ ' + Math.round(-rapprocheKm) + ' km', 'plus loin de chez toi' + compare, 'ko'));
    }
    return '<div class="misTuiles">' + t.join('') + '</div>';
  }
  const detailReplie = corps => '<details class="misDetail"><summary>Détails du transport et du gain</summary>' + corps + '</details>';
  // Les 6 meilleures sont visibles, toutes les autres restent accessibles en un appui.
  function toutesMissions(cartes) {
    const reste = cartes.slice(6);
    return cartes.slice(0, 6).join('') + (reste.length ? '<details class="misDetail misPlus"><summary>Voir les ' + reste.length + ' autre' + (reste.length > 1 ? 's' : '') + ' mission' + (reste.length > 1 ? 's' : '') + '</summary>' + reste.join('') + '</details>' : '');
  }
  // 27/12/2026 (Laurent, style D, mêmes couleurs que le bandeau des étiquettes) : grands titres de section.
  function titreSection(type, texte, nombre) {
    const icone = { avant: '←', apres: '→', retour: '🏠' }[type];
    const combien = nombre ? nombre + (nombre > 1 ? ' missions' : ' mission') : 'aucune mission';
    return '<h2 class="titreSection ts-' + type + '"><i aria-hidden="true">' + icone + '</i><span>' + texte + '<small>' + combien + '</small></span></h2>';
  }
  function blocRetours(m) {
    const acceptees = planningMissions().filter(x => x.kind === 'acceptee');
    const res = avecLiaisons(()=>RT.retours(missionAvecHoraires(missionForPlanning(m)), etat.missions.filter(estDisponible).map(missionAvecHoraires), etat.reglages, { acceptees: m.kind === 'acceptee' ? acceptees : acceptees.concat([m]) }));
    // V223 : une mission « à la suite » doit pouvoir démarrer le MÊME JOUR que la fin de la mission précédente ; les jours suivants relèvent du Planning sur plusieurs jours
    const jP = ms => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' }).format(new Date(ms));
    const jSrc = (res.finSource && res.finSource.t) ? jP(res.finSource.t) : (Number.isFinite(Date.parse(m.delivery_end || m.delivery_start || '')) ? jP(Date.parse(m.delivery_end || m.delivery_start)) : '');
    const dansFenetre = (z, jour) => { const a=Date.parse(z.pickup_start||z.pickup_end||z.delivery_start||''), b=Date.parse(z.pickup_end||z.pickup_start||z.delivery_start||''); return Number.isFinite(a)&&Number.isFinite(b)&&jour>=jP(a)&&jour<=jP(b); };
    const memeJour = (r0, x) => { if (!jSrc) return true; if (x.arrivee != null && jP(x.arrivee) !== jSrc) return false; return dansFenetre(x.mission||{},jSrc); };   // V231 : sans preuve du même jour -> retiré (étapes 2 et 3 comprises) ; le reste va dans Planning sur plusieurs jours
    res.compatibles = res.compatibles.filter(x => memeJour(res, x));
    res.dateInconnue = jSrc ? [] : (res.dateInconnue || []);   // V231 : sans horaire on ne peut pas prouver que c'est le même jour -> on les retire
    detail.retours = res.compatibles.concat(res.dateInconnue);
    detail.finRetours = res.finSource;   // heure de livraison retenue pour proposer les suites : la jonction part de la même
    detail.htmlDomicile = '';
    const sugIds = new Set(m.platform === 'DriiveMe' ? sugListe(m).map(z => String(z.id)) : []);
    const estSug = x => sugIds.has(String(x.mission.external_id)) && x.mission.platform === m.platform;
    res.compatibles.concat(res.dateInconnue).forEach(x => { if (estSug(x)) x.sug = true; });
    const extras = [];
    if (false && sugIds.size && res.arriveeSource) {   // V223 : les suites DriiveMe hors critères (autre jour, trop loin) ne sont plus ajoutées : même règle que les autres missions
      const dejaC = new Set(res.compatibles.concat(res.dateInconnue).map(x => RT.cle(x.mission)));
      const rg = etat.reglages || {}, dom = (rg.domicile_lat != null && rg.domicile_lat !== '' && rg.domicile_lng != null && rg.domicile_lng !== '' && Number.isFinite(Number(rg.domicile_lat)) && Number.isFinite(Number(rg.domicile_lng))) ? { lat: Number(rg.domicile_lat), lng: Number(rg.domicile_lng) } : null;
      for (const c of etat.missions) {
        if (c.platform !== m.platform || !sugIds.has(String(c.external_id)) || dejaC.has(RT.cle(c)) || c.kind === 'acceptee' || RT.cle(c) === RT.cle(m)) continue;
        try {
          const o = G.coordonnees(c, 'origin'); if (!o) continue;
          const km = G.routeKm(res.arriveeSource, o), cd = G.coordonnees(c, 'destination'), lien = CALC.liaisonMoinsChere(km, rg); if (!lien) continue;
          const dk = dom ? G.routeKm(res.arriveeSource, dom) : null, rk = dom && cd ? G.routeKm(cd, dom) : null;
          const rr = CALC.rentabiliteComplete(c, rg, { approcheKm: km, retourKm: rk, approcheLiaison: lien });
          extras.push({ mission: c, liaison: lien, rentabilite: rr, rapprocheKm: dk != null && rk != null ? dk - rk : null, retourDomicileKm: rk, estimations: [], sug: true, horsCriteres: true });
        } catch (_) {}
      }
    }
    const baseIdx = detail.retours.length; detail.retours = detail.retours.concat(extras);
    const estProche = x => x.retourDomicileKm != null && x.retourDomicileKm <= 50;   // V221 : « retour vers le domicile » = la mission arrive à 50 km ou moins du domicile
    if (res.raison === 'lieu_arrivee_inconnu' || !(res.compatibles.length || extras.length || res.dateInconnue.length)) return '';
    // V159 : chaînage — pour chaque retour proposé, les suites possibles après lui (2 niveaux), avec distance et durée de liaison.
    const dispoR = etat.missions.filter(estDisponible);
    const suites = (src, deja, prof) => {
      if (prof > 2) return [];
      let r2; try { r2 = avecLiaisons(()=>RT.retours(missionAvecHoraires(src), dispoR.map(missionAvecHoraires), etat.reglages, { acceptees: acceptees.concat(deja) })); } catch (_) { return []; }
      return r2.compatibles.filter(z => memeJour(r2, z) && !deja.some(d => RT.cle(d) === RT.cle(z.mission))).slice(0, 2).map(z => ({ x: z, src, suite: suites(z.mission, deja.concat([z.mission]), prof + 1) }));
    };
    // V179 : étiquettes titrées, sections encadrées (Quand / Transport / Rentabilité), une carte par suggestion.
    const ICO = { covoiturage: '🚗', bus: '🚌', train: '🚆', taxi: '🚕' };
    const ligne = (l, v, c) => '<div class="rd' + (c ? ' ' + c : '') + '"><span>' + l + '</span><b>' + v + '</b></div>';
    const puces = (x, c, p) => {
      const lia = x.liaison, rr = x.rentabilite, ic = ICO[lia.mode] || '🚆';
      const tr = bk('bkTr', ic + ' TRANSPORT POUR Y ALLER', ligne('Moyen', esc(lia.mode || 'liaison')) + ligne('De → À', esc(p.to_city || 'arrivée') + ' → ' + esc(c.from_city || 'départ')) + ligne('Distance', '≈ ' + esc(lia.km) + ' km') + ligne('Durée', esc(duree(lia.heures))) + ligne('Coût', esc(euros(lia.cout))));
      const n = [];
      if (rr && rr.connu) { const x = netSansMoyenne(rr); n.push(ligne(rr.transportRembourse ? 'Net' : 'Net au mieux (transport non chiffré)', esc(euros(x.net)), 'gras')); if (x.parHeure != null) n.push(ligne('Par heure', '≈ ' + esc(euros(x.parHeure)) + '/h')); } else n.push(ligne('Net', 'prix inconnu'));
      if (x.rapprocheKm != null) n.push(Math.abs(x.rapprocheKm) < 1 ? ligne('Position', 'même distance de chez toi') : x.rapprocheKm > 0 ? ligne('Position', 'te rapproche de ≈ ' + esc(x.rapprocheKm) + ' km', 'ok') : ligne('Position', 't’éloigne de ≈ ' + esc(-x.rapprocheKm) + ' km', 'ko'));
      // 25/12/2026 (Laurent) : net et position affichés, présentés comme des estimations.
      return { resume: friseLiaison(p.to_city || 'arrivée', c.from_city || 'départ', lia) + tuilesMission(rr, x.rapprocheKm, x.retourDomicileKm, p.to_city), detail: detailReplie(tr + bk('bkTr', '💶 RENTABILITÉ — ESTIMATION', n.join('') + fraisPropose('apres', c, rr) + (rr && rr.connu ? ligne('Frais non remboursés', esc(CALC.fraisNonRembourses([['jonction estimée', rr.transportRembourse ? 0 : lia.cout], ['péage', rr.peageAbsent ? null : rr.peageCharge || 0], ['carburant', CALC.carburantACharge(c) ? null : 0]]).texte)) : '') + '<div class="rentaNote rentaRegle">ℹ️ ' + esc(CALC.reglesFrais(c)) + '</div>')) };
    };
    const quand = (c, z) => bkDates(c, arriveeTxt(c)) + (z.attenteH ? bk('bkTr', '⏱ ATTENTE', '≈ ' + esc(duree(z.attenteH))) : '');
    const tete = c => '<div class="haut"><span><span class="etiq">' + esc(PLATS[c.platform] || c.platform) + '</span></span><span>' + blocPrix(c, '<div class="prix">' + (c.fee != null ? esc(euros(c.fee)) : '?') + '</div>') + '</span></div><div class="trajet">' + trajetHtml(c) + '</div>';
    const suiteHtml = (s, prof) => { const z = s.x, c = z.mission, p = s.src; return '<div class="retour retourSuite' + clsPlat(c.platform) + '" style="margin-left:' + (prof * 8) + 'px"><div class="suiteT2">↪ ÉTAPE ' + (prof + 1) + ' : APRÈS ' + esc(String(p.to_city || 'la précédente').toUpperCase()) + '</div>' + tete(c) + quand(c, z) + puces(z, c, p).resume + puces(z, c, p).detail + '</div>' + s.suite.map(u => suiteHtml(u, prof + 1)).join(''); };
    // Meilleure chaîne (2 ou 3 missions) : celle dont le total net est le plus élevé.
    const meilleureChaine = (x, arbre) => {
      let best = null;
      const visiter = (chemin, fils) => {
        for (const s of fils) {
          const c2 = chemin.concat([s.x]), t = RT.totalChaine(c2, etat.reglages);
          if (t && (!best || t.net > best.net)) best = { ...t, etapes: c2 };
          visiter(c2, s.suite);
        }
      };
      visiter([x], arbre);
      if (!best) return '';
      return bk('bkTr', '🔗 TOTAL DE LA CHAÎNE — ESTIMATION', ligne('Missions enchaînées', esc(best.nombre)) + ligne('Trajet', best.etapes.map(e => esc(e.mission.to_city || '?')).join(' → ')) + ligne('Net total', '≈ ' + esc(euros(best.net)), 'gras') + ligne('Compté', 'liaisons' + (best.retourCompris ? ' et retour au domicile' : ', retour au domicile inconnu')));
    };
    const chaine = (x, c, i) => { if (!(i < 4 && x.statut === 'compatible')) return ''; const arbre = suites(c, [m, c], 1); // 27/12/2026 (Laurent : « il n'y en a qu'une et c'est indiqué 2 ») : la chaîne est repliée, les missions du titre se suivent.
      return arbre.length ? '<details class="misDetail misChaine"><summary><span>Cliquez pour enchaîner<br>d’autres missions après ' + esc(c.to_city || 'celle-ci') + '</span></summary>' + meilleureChaine(x, arbre) + arbre.map(s => suiteHtml(s, 1)).join('') + '</details>' : ''; };
    const dernLiens = (() => { let k = -1; res.compatibles.slice(0, 6).forEach((z, q) => { if (z.liaison && z.liaison.km >= 2) k = q; }); return k; })();   // V211 : sites de transport une seule fois, sous la dernière étiquette
    // V271 : logo W et bandeau « Devis envoyé » aussi sur les cartes Retour / Suite possible
    const devisProp = c => (c && c.fees && c.fees.devis_numero && c.kind !== 'acceptee' && c.fees.devis_accepte !== 1) ? '<div style="background:#ffe8a3;color:#222;border-radius:8px;padding:4px 8px;margin:4px 0;font-weight:600">📝 Devis envoyé</div>' : '';
    // 28/12/2026 (Laurent, présentation C) : sur chaque mission « Retour domicile », la recherche de jonction entre
    // la livraison de la mission ouverte et la prise en charge de la mission retour. Seuls les horaires connus sont écrits.
    const mH = missionAvecHoraires(missionForPlanning(m));
    const jourCourt = t => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit' }).format(new Date(t));
    const heureJ = (debut, fin) => {
      const h = v => { const t = Date.parse(v || ''); return Number.isFinite(t) ? new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(new Date(t)) : ''; };
      const d = h(debut), f = h(fin);
      if (d && f && jourCourt(Date.parse(debut)) !== jourCourt(Date.parse(fin))) return 'dès le ' + jourCourt(Date.parse(debut)) + ' à ' + d;
      return d && f && d !== f ? d + '–' + f : d || f || 'horaire non fourni';
    };
    const blocJonction = c => '<div class="blocJonction" data-jonction-bloc="' + esc(RT.cle(c)) + '"><div>Livraison à <b>' + esc(m.to_city || 'l’arrivée') + '</b> : <b>' + esc(heureJ(mH.delivery_start, mH.delivery_end)) + '</b>' + (res.finSource && res.finSource.t && jourCourt(Date.parse(mH.delivery_start || mH.delivery_end || '') || res.finSource.t) !== jourCourt(Date.parse(mH.delivery_end || '') || res.finSource.t) ? '<br><small>Jonction cherchée avec la livraison du ' + esc(jourCourt(res.finSource.t)) + ' à ' + esc(heureJ(new Date(res.finSource.t).toISOString())) + '</small>' : '') + '</div><div>Prise en charge à <b>' + esc(c.from_city || 'le départ') + '</b> : <b>' + esc(heureJ(c.pickup_start, c.pickup_end)) + '</b></div><button type="button" class="btnJonction" data-jonction="' + esc(RT.cle(c)) + '">🔎 Rechercher la jonction</button></div>';
    const item = (x, i, domicile) => { const c = x.mission; return '<div class="retourBloc"><button class="retour' + clsPlat(c.platform) + '" data-retour="' + i + '">' + (x.sug ? bk('bkSuite', '↪ SUITE PROPOSÉE PAR DRIIVEME', 'Cette mission figure dans les suites de la fiche DriiveMe' + (x.horsCriteres ? ' (hors des critères de l’application : distance, jour ou délai).' : '.')) : '') + plaqueW(c) + tete(c) + '<div class="verifLigne"><span class="verif">' + esc(verifPast(c)) + '</span>' + vieille(c) + '</div>' + devisProp(c) + quand(c, x) + puces(x, c, m).resume + '</button>' + (domicile ? blocJonction(c) : '') + puces(x, c, m).detail + (x.estimations.length ? '<p class="doux">Estimation : ' + esc(x.estimations.join(', ')) + '</p>' : '') + (i === dernLiens && x.liaison && x.liaison.km >= 2 ? liensTransports(m.to_city, m.to_department, c.from_city, c.from_department, 'r|' + (m.id || m.external_id) + '|' + (c.id || c.external_id)) : '') + chaine(x, c, i) + '</div>'; };
    const dP = Date.parse(m.pickup_start || ''), dF = Date.parse(m.delivery_end || m.delivery_start || ''), multi = Number.isFinite(dP) && Number.isFinite(dF) && new Date(dP).toDateString() !== new Date(dF).toDateString();
    const n = res.compatibles.length, r = etat.reglages || {};
    const ecartes = [[res.autreJour, 'un autre jour'], [res.tropTot, 'partent trop tôt'], [res.conflits, 'chevauchent ton agenda'], [res.horsZone, 'trop loin'], [res.tropTard, 'attente trop longue'], [res.passees, 'déjà passées']].filter(([k]) => k).map(([k, t]) => k + ' ' + t).join(', ');
    return `<div class="carte" id="retours">
      <p class="doux">Départ à moins de ${esc(r.rayon_retour_km ?? 60)} km de ${esc(m.to_city ? lieu(m, 'destination') : 'l’arrivée')}, même jour que l’arrivée, moyen de transport le moins cher qui arrive à temps (covoiturage, bus, train…, estimations), marge de sécurité ${esc(r.marge_minutes ?? 60)} min${res.finSource && res.finSource.estimee ? ', heure de livraison estimée' : ''}. Toutes plateformes.</p>
      ${(n || extras.length) ? (() => { const L = res.compatibles.map((x, i) => [x, i]).concat(extras.map((x, k) => [x, baseIdx + k])), prox = L.filter(([x]) => estProche(x)), rappr = L.filter(([x]) => !estProche(x) && x.rapprocheKm >= 50), suite = L.filter(([x]) => !estProche(x) && !(x.rapprocheKm >= 50)), T = (s, type, nb) => titreSection(type, s, nb); detail.htmlDomicile = prox.length ? '<div class="carte" id="retourDomicile">' + T('Retour domicile', 'retour', prox.length) + toutesMissions(prox.map(([x, i]) => item(x, i, true))) + '</div>' : ''; return (rappr.length ? T('Te rapproche de chez toi', 'apres', rappr.length) + toutesMissions(rappr.map(([x, i]) => item(x, i))) : '') + (suite.length ? T('Mission à la suite possible', 'apres', suite.length) + toutesMissions(suite.map(([x, i]) => item(x, i))) : ''); })() : '<p>Aucun retour compatible pour l’instant.</p>'}
      ${res.dateInconnue.length ? `<p class="doux">À vérifier (horaire non fourni) :</p>${toutesMissions(res.dateInconnue.map((x, i) => item(x, n + i)))}` : ''}
      ${ecartes ? `<p class="doux">Écartées : ${esc(ecartes)}.</p>` : ''}
      <p class="doux">Rien n’est réservé : ouvre la mission sur sa plateforme pour la prendre.</p></div>`;
  }
  function rechercherJonction(cle) {
    const bt = $('btnTransportsMission'); if (!bt) return;
    bt.dataset.jonctionVers = cle;
    const ouvert = $('cpTransportMissionDetails');
    if (!ouvert || (ouvert.dataset.jonctionVers || '') !== cle || ouvert.hidden || ouvert.dataset.cpSessionStopped === 'true') bt.click();
    const panel = $('cpTransportMissionDetails'); if (!panel) return;
    panel.style.display = '';
    bt.cpRefreshHub?.(false, 'Jonction');
    panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  // Missions rémunérées avant la mission sélectionnée : ne jamais présenter une estimation comme un transport confirmé.
  const avantRoutes=new Map();
  async function avantRouteSansPeage(m) {
    const a=G.coordonnees(m,'origin'),b=G.coordonnees(m,'destination');
    if(!a||!b||![a,b].every(p=>['gps','adresse'].includes(p.precision)))return null;
    const key=[a.lat,a.lng,b.lat,b.lng].join('|');
    const cached=avantRoutes.get(key);if(cached&&Date.now()-cached.at<3600000)return cached.promise;
    const promise=(async()=>{const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),15000);
      try {
        const response=await fetch('https://valhalla1.openstreetmap.de/route',{method:'POST',headers:{'Content-Type':'application/json'},signal:ctrl.signal,body:JSON.stringify({locations:[{lat:a.lat,lon:a.lng},{lat:b.lat,lon:b.lng}],costing:'auto',costing_options:{auto:{use_tolls:0,use_highways:0,exclude_highways:true,exclude_tolls:true}},directions_options:{units:'kilometers'}})});
        if(!response.ok)return null;
        const trip=(await response.json()).trip;
        if(!trip||!Array.isArray(trip.legs)||!trip.legs.length||trip.summary?.has_toll!==false&&trip.legs.some(l=>!Array.isArray(l.maneuvers)||l.maneuvers.some(x=>x.toll)))return null;
        if(trip.summary?.has_toll===true||trip.legs.some(l=>l.maneuvers?.some(x=>x.toll)))return null;
        if(trip.summary?.has_highway===true||trip.legs.some(l=>l.summary?.has_highway===true||l.maneuvers?.some(x=>x.highway)))return null;
        const seconds=Number(trip.summary?.time);
        // 06/12/2026 (Laurent : Jonction Epagny Metz-Tessy → La Balme-de-Sillingy signalée « impossible » à
        // tort — conduite réelle sans péage mesurée à 10 min pour une fenêtre de 30 min, largement tenable).
        // La marge fixe de +30 min ajoutée ici à CHAQUE calcul, quelle que soit la distance, rendait
        // structurellement « impossible » tout enchaînement court (quelques km) dès que sa fenêtre de prise en
        // charge est elle-même courte, même quand le trajet réel ne prend que quelques minutes. Réduite à
        // +15 min (confirmé avec Laurent) : marge de sécurité réaliste pour les aléas (stationnement, feux,
        // circulation) sans pénaliser à priori les enchaînements courts.
        return Number.isFinite(seconds)&&seconds>0?seconds/3600+0.25:null;
      }catch(_){return null;}finally{clearTimeout(timer);}
    })();
    avantRoutes.set(key,{at:Date.now(),promise});
    if(avantRoutes.size>100)avantRoutes.delete(avantRoutes.keys().next().value);
    promise.then(v=>{if(v==null&&avantRoutes.get(key)?.promise===promise)avantRoutes.delete(key);});
    return promise;
  }
  function preparerRoutePriseEnCharge(routes, mission) {
    const cle = JSON.stringify(['origin','destination'].map(cote => {
      const p = G.coordonnees(mission,cote);
      return p ? [p.lat,p.lng,p.precision] : null;
    }));
    const precedente = routes.get(mission);
    // Le redémarrage du panneau après résolution ne doit pas reboucler sur un échec.
    if (precedente?.cle === cle && (precedente.promise || Date.now() < precedente.expire)) return;
    const entree = {cle, promise:null, valeur:null};
    routes.set(mission,entree);
    entree.promise = avantRouteSansPeage(mission).catch(() => null).then(h => {
      entree.valeur = h;
      entree.expire = Date.now() + (h == null ? 60000 : 3600000);
      entree.promise = null;
    });
  }
  function limitePriseEnChargeSansPeage(m, ouverture, dureeH) {
    const debut = Date.parse(ouverture || ''), livraison = Date.parse(m.delivery_end || '');
    const fin = Date.parse(m.pickup_end || '');
    const finPriseEnCharge = fin > debut ? fin : Infinity;
    const calculee = Number.isFinite(livraison) && Number.isFinite(dureeH) && dureeH > 0;
    // 20/12/2026 (Laurent : mission Ville-la-Grand→Échirolles, prise en charge 09:00, livraison max 16:00,
    // Aller proposant des trajets arrivant à 11:57 et 14:57 — bien après 09:00) : la prise en charge annoncée
    // est une heure MINIMALE ; un départ retardé est possible, mais seulement si le temps de trajet sans
    // autoroute (dureeH), une fois réellement calculé, confirme qu'on peut encore livrer avant l'heure limite.
    // Quand ce calcul échoue (dureeH inconnu), cette branche retombait directement sur la date limite de
    // livraison SANS rien soustraire — comme si le trajet prenait 0 minute — et autorisait donc n'importe
    // quel départ jusqu'à la livraison, au lieu de la seule heure réellement confirmée (09:00). Tant que la
    // durée n'est pas confirmée, on ne relâche plus que sur la base d'une donnée déjà communiquée par la
    // plateforme (pickup_end, un vrai créneau annoncé) ; à défaut, on reste sur l'heure de prise en charge —
    // jamais une date limite de livraison utilisée comme si le trajet était instantané.
    const limite = calculee ? Math.min(finPriseEnCharge, livraison - dureeH * 3600000)
      : Number.isFinite(finPriseEnCharge) ? finPriseEnCharge : debut;
    return {
      iso: Number.isFinite(limite) ? new Date(limite).toISOString() : ouverture,
      impossible: calculee && limite < debut,
      dureeAConfirmer: Number.isFinite(livraison) && !calculee
    };
  }
  async function actualiserAvantsSansPeage(m) {
    const box=document.getElementById('missionsAvant');if(!box)return;
    const [,h]=await Promise.all([chargerCatalogueHoraires(),avantRouteSansPeage(m)]);
    if(!box.isConnected)return;
    if(h==null){rechercherJonctionsAvant(m);return;}
    box.outerHTML=blocAvants(m,h);
    brancherAvants();
    const current=document.getElementById('missionsAvant');
    const candidates=(detail.avants||[]).slice(0,6);   // même charge de routage qu’avant : les suivantes gardent la durée estimée
    const dureesAvant=Object.create(null);
    // Deux requêtes routières simultanées au maximum ; abandon si la fiche a changé.
    for(let i=0;i<candidates.length;i+=2){
      if(!current?.isConnected)return;
      await Promise.all(candidates.slice(i,i+2).map(async x=>{
        const duration=await avantRouteSansPeage(x.mission);
        if(duration!=null)dureesAvant[RT.cle(x.mission)]=duration;
      }));
    }
    if(!current?.isConnected)return;
    current.outerHTML=blocAvants(m,h,dureesAvant);
    brancherAvants();
    rechercherJonctionsAvant(m);
  }
  let avantSession=null;
  function arreterJonctionsAvant(){if(avantSession){avantSession.dispose();avantSession=null;}for(const session of avantJourSessions)session.dispose();avantJourSessions.clear();}
  const avantJourSessions=new Set();
  function verifierJourneeAvant(m,x,check,host,jonctionConfirmee){
    if(!host.isConnected)return;
    const Hub=window.CPTransportHub,home=domicilePrecis()||RT.domicile(etat.reglages);
    const origin=G.coordonnees(x.mission,'origin'),dest=G.coordonnees(m,'destination');
    const exact=p=>p&&['gps','adresse'].includes(p.precision);
    if(!Hub||!home||!origin||!dest){host.textContent='Journée complète non confirmée : domicile ou adresse manquant.';return;}
    const pt=p=>({lat:Number(p.lat),lon:Number(p.lng)});
    const start=x.pickupAvant??Date.parse(x.mission.pickup_start||'');
    if(!Number.isFinite(start))return;
    const day=t=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris'}).format(new Date(t));
    const tasks=[{label:'Approche',from:pt(home),to:pt(origin),latestArrival:new Date(start).toISOString(),marginMinutes:5,exactTarget:exact(origin),approximateEndpoint:!exact(home)||!exact(origin),fromName:'Domicile',toName:adresse(x.mission,'origin')},
      {label:'Retour domicile',from:pt(dest),to:pt(home),earliestDeparture:new Date(check.delivery).toISOString(),marginMinutes:5,approximateEndpoint:!exact(dest)||!exact(home),fromName:adresse(m,'destination'),toName:'Domicile'}];
    let router=null;try{router=Hub.cachedRouter(window.CPTransportWalking?.createRouter({fetcher:regionalFetch,maxRequests:50,intervalMs:1100}),{storage:window.CPAccount?.storage});}catch(_){}
    const views=new Map();
    host.textContent='Vérification approche et retour au domicile…';
    let session;
    session=Hub.createSession({tasks,router,walkMaxKm:Number(lireLocal('cp_marche_max_km', 3)),scooter:trotSession(),timeoutMs:35000,
      providers:Hub.makeProviders(window,{fetcher:regionalFetch,regionalEndpoint:window.CP_REGIONAL_ROUTING_ENDPOINT,nationalGTFSResources:window.CP_NATIONAL_GTFS_RESOURCES||{}}),
      onUpdate:(label,v)=>{
        if(!host.isConnected){session?.dispose();avantJourSessions.delete(session);return;}
        views.set(label,v);
        const best={};
        host.textContent='';
        for(const t of tasks){
          const q=views.get(t.label);
          const options=[...(q?.picks||[]).map(p=>p.journey),...(q?.others||[])].filter(j=>{
            const dep=Date.parse(j.departure),arr=Date.parse(j.arrival);
            return (j.feasible||j.scheduled)&&Number.isFinite(dep)&&Number.isFinite(arr)&&day(dep)===day(start)&&day(arr)===day(start)&&
              (t.label==='Approche'?arr+5*60000<=start:dep>=check.delivery);
          });
          const j=options.find(j=>j.feasible)||options[0];
          best[t.label]=j;
          const p=document.createElement('p');
          p.textContent=t.label+' : '+(j?fmtDate(j.departure)+' → '+fmtDate(j.arrival)+(j.feasible?'':' · Horaire prévu'):q?.done?'Transport non confirmé':'Recherche…');
          host.appendChild(p);
        }
        const status=document.createElement('strong');
        const compatibleJour=RT.verifierJourneeAvant(missionForPlanning(m),x,check,best.Approche,best['Retour domicile'],planningMissions().filter(z=>z.kind==='acceptee'),5);
        status.textContent=compatibleJour&&check.horairesConfirmes===true&&jonctionConfirmee&&best.Approche?.feasible&&best['Retour domicile']?.feasible?'Journée réalisable selon les trajets calculés — aucune réservation effectuée':(check.horairesConfirmes?'Journée complète non confirmée':'Journée non confirmée — Horaires d’ouverture à vérifier');
        host.appendChild(status);
        if(tasks.every(t=>views.get(t.label)?.done)){session?.dispose();avantJourSessions.delete(session);}
      }});
    avantJourSessions.add(session);
  }
  function boutonJourneeAvant(m,x,check,host,confirmed){
    const button=document.createElement('button');button.type='button';button.className='second';button.textContent='Vérifier la journée complète depuis le domicile';
    button.onclick=()=>{button.disabled=true;const panel=document.createElement('div');host.appendChild(panel);verifierJourneeAvant(m,x,check,panel,confirmed);};
    host.appendChild(button);
  }
  function rechercherJonctionsAvant(m){
    arreterJonctionsAvant();
    const Hub=window.CPTransportHub,box=document.getElementById('missionsAvant');
    if(!Hub||!box)return;
    const cible=G.coordonnees(m,'origin'),exact=p=>p&&['gps','adresse'].includes(p.precision);
    if(!cible)return;
    const candidates=(detail.avants||[]).slice(),tasks=[];
    candidates.forEach((x,i)=>{
      const d=G.coordonnees(x.mission,'destination');
      if(!d)return;
      const label='Avant '+i,host=box.querySelector('[data-avant-transport="'+i+'"]');
      if(!host)return;
      // Même point GPS exact : pas de transport à rechercher, ni de billet à payer.
      // Une simple proximité (même à quelques mètres) garde le contrôle de la marche.
      if(d.precision==='gps'&&cible.precision==='gps'&&Number(d.lat)===Number(cible.lat)&&Number(d.lng)===Number(cible.lng)){
        const check=RT.verifierJonctionAvant(missionAvecHoraires(missionForPlanning(m)),x,x.finMission,planningMissions().filter(z=>z.kind==='acceptee'));
        if(!check){host.textContent='Jonction incompatible : délai de livraison ou conflit Agenda.';return;}
        const pickup=check.pickup;
        const compatible=check.horairesConfirmes===true&&x.dureeAvantConfirmee&&x.dureeCibleConfirmee;
        host.textContent='Même point GPS · Aucun transport nécessaire · 0 € · Marge '+x.margeMinutes+' min · Prise en charge '+fmtDate(new Date(pickup).toISOString())+' · Livraison prévue '+fmtDate(new Date(check.delivery).toISOString())+' · '+(compatible?'Jonction compatible (hors approche domicile et retour)':'À vérifier — enchaînement non confirmé')+(check.horairesConfirmes?'':' · Horaires d’ouverture à vérifier');
        boutonJourneeAvant(m,x,check,host,compatible);
        return;
      }
      host.textContent='Recherche des transports réels…';
      tasks.push({label,from:{lat:d.lat,lon:d.lng},to:{lat:cible.lat,lon:cible.lng},
        fromName:adresse(x.mission,'destination'),toName:adresse(m,'origin'),
        fromCity:x.mission.to_city,toCity:m.from_city,
        earliestDeparture:new Date(x.finMission).toISOString(),latestArrival:new Date(x.pickupLimite).toISOString(),
        marginMinutes:x.margeMinutes,exactTarget:exact(cible),
        approximateFrom:!exact(d),approximateTo:!exact(cible),approximateEndpoint:!exact(d)||!exact(cible),
        maxEarlyArrivalMinutes:1440,lazy:true});
    });
    if(!tasks.length)return;
    let router=null;try{router=Hub.cachedRouter(window.CPTransportWalking?.createRouter({fetcher:regionalFetch,maxRequests:100,intervalMs:1100}),{storage:window.CPAccount?.storage});}catch(_){}
    let next=0,active=0;const done=new Set();
    let limite=tasks.filter(t=>Number(t.label.split(' ')[1])<6).length;
    // 27/12/2026 (Laurent : « ça bloque légèrement et ça saccade ») : une recherche à la fois, et aucun
    // affichage pendant que la fiche défile.
    let dernierGeste=0,minuterieAffichage=null;const attente=new Map();
    box.closest?.('.feuilleBoite')?.addEventListener('scroll',()=>{dernierGeste=Date.now();},{passive:true});
    const pump=()=>{while(box.isConnected&&active<1&&next<limite){const task=tasks[next++];active++;session.start(task.label);}};
    const plus=box.querySelector('details.misPlus');
    if(plus)plus.addEventListener('toggle',()=>{if(plus.open){limite=tasks.length;pump();}});
    const session=Hub.createSession({tasks,router,fareFor:leg=>window.CPTransportFareGrids?.fareFor(leg)||null,walkMaxKm:Number(lireLocal('cp_marche_max_km', 3)),scooter:trotSession(),timeoutMs:35000,
      providers:Hub.makeProviders(window,{fetcher:regionalFetch,regionalEndpoint:window.CP_REGIONAL_ROUTING_ENDPOINT,nationalGTFSResources:window.CP_NATIONAL_GTFS_RESOURCES||{},allowOTP:!!window.CP_OTP_ENDPOINT&&!!window.CPOTPClient?.buildQuery,otpEndpoint:window.CP_OTP_ENDPOINT,otpQuery:window.CPOTPClient?.buildQuery}),
      onUpdate:(label,v)=>{
        if(!box.isConnected){session.dispose();return;}
        attente.set(label,v);
        const afficherQuandCalme=()=>{
          minuterieAffichage=null;
          if(Date.now()-dernierGeste<400){minuterieAffichage=setTimeout(afficherQuandCalme,400);return;}
          for(const [l,vue] of attente){attente.delete(l);dessinerJonction(l,vue);}
        };
        if(!minuterieAffichage)afficherQuandCalme();
      }});
    const dessinerJonction=(label,v)=>{
        if(!box.isConnected){session.dispose();return;}
        const i=Number(label.split(' ')[1]),host=box.querySelector('[data-avant-transport="'+i+'"]');
        if(!host)return;
        const x=candidates[i];
        const rows=(v.picks||[]).filter(p=>p.journey?.feasible||p.journey?.scheduled);
        let dayChoice=null;
        host.textContent='';
        for(const p of rows){
          const j=p.journey,line=document.createElement('p');
          const start=Date.parse(j.departure),end=Date.parse(j.arrival);
          if(!Number.isFinite(start)||!Number.isFinite(end)||start<x.finMission||end+v.task.marginMinutes*60000>x.pickupLimite)continue;
          const check=RT.verifierJonctionAvant(missionAvecHoraires(missionForPlanning(m)),x,end,planningMissions().filter(z=>z.kind==='acceptee'));
          if(!check)continue;
          const pickup=check.pickup;
          const confirmed=check.horairesConfirmes===true&&j.feasible&&x.dureeAvantConfirmee&&x.dureeCibleConfirmee;
          const price=j.price?.status==='free'?' · Gratuit':j.price?.status==='verified'? ' · '+Object.entries(j.price.amounts||{}).map(([c,n])=>n+' '+c).join(' + ')+(j.price.tarif2026?' (tarif 2026)':''):['a_confirmer','plafond'].includes(j.price?.status)?' · '+j.price.label:' · Prix à confirmer';
          line.textContent=p.labels.join(' / ')+' : '+fmtDate(j.departure)+' → '+fmtDate(j.arrival)+price+' · Prise en charge '+fmtDate(new Date(pickup).toISOString())+' · Livraison prévue '+fmtDate(new Date(check.delivery).toISOString())+' · '+(confirmed?'Jonction compatible (hors approche domicile et retour)': 'À vérifier — enchaînement non confirmé')+(check.horairesConfirmes?'':' · Horaires d’ouverture à vérifier');
          host.appendChild(line);
          if(!dayChoice||confirmed&&!dayChoice.confirmed)dayChoice={check,confirmed};
          for(const [i,l] of (j.legs||[]).entries()){const leg=document.createElement('div');leg.className='doux';leg.textContent=[l.mode,l.line,l.from+' → '+l.to,fmtDate(l.departure)+' – '+fmtDate(l.arrival)].filter(Boolean).join(' · ');host.appendChild(leg);const f=j.price?.legFares?.[i];if(f&&Number.isFinite(f.amount)&&f.source){const row=document.createElement('div');row.className='doux';row.textContent='Tarif : '+f.amount.toFixed(2).replace('.',',')+(f.currency==='EUR'?' €':' '+f.currency)+' · '+f.source;host.appendChild(row);}}
        }
        if(v.done&&dayChoice)boutonJourneeAvant(m,x,dayChoice.check,host,dayChoice.confirmed);
        if(!host.childNodes.length)host.textContent=v.done?'Transport non confirmé : aucun trajet compatible trouvé.':'Recherche des transports réels…';
        if(v.done&&!done.has(label)){done.add(label);active--;pump();}
    };
    avantSession=session;
    // La recherche ne démarre que lorsque la section arrive à l'écran.
    if(typeof IntersectionObserver==='function'){
      const veille=new IntersectionObserver(vues=>{if(vues.some(e=>e.isIntersecting)){veille.disconnect();if(avantSession===session)pump();}});
      veille.observe(box);
    }else pump();
  }
  function brancherAvants(){
    const precedents=detail.avants||[];
    for(const b of document.querySelectorAll('#feuilleContenu [data-avant]'))b.onclick=()=>{const x=precedents[Number(b.dataset.avant)];if(x)detail(x.mission);};
  }
  let catalogueHoraires=null,chargementCatalogueHoraires=null;
  chargerCatalogueHoraires();
  function chargerCatalogueHoraires(){
    if(catalogueHoraires)return Promise.resolve(catalogueHoraires);
    if(!chargementCatalogueHoraires)chargementCatalogueHoraires=fetch('data/horaires-etablissements-sources.json',{cache:'no-cache'})
      .then(r=>r.ok?r.json():null)
      .then(r=>{if(r?.schema===1&&Array.isArray(r.etablissements))catalogueHoraires=r;return catalogueHoraires;})
      .catch(()=>null).finally(()=>{chargementCatalogueHoraires=null;});
    return chargementCatalogueHoraires;
  }
  // 28/12/2026 (lenteur) : missions avec horaires et points GPS gardés 5 s, le temps d'un lot de calculs.
  let memoLiaisons=null;
  function contexteLiaisons(){
    if(!memoLiaisons||Date.now()-memoLiaisons.le>5000||memoLiaisons.ref!==catalogueHoraires)
      memoLiaisons={le:Date.now(),ref:catalogueHoraires,horaires:lireLocal('cp_horaires_etablissements_v1',{}),missions:new WeakMap(),points:new WeakMap()};
    return memoLiaisons;
  }
  function avecLiaisons(fn){
    return window.CPGeo?.avecMemo?window.CPGeo.avecMemo(contexteLiaisons().points,fn):fn();
  }
  function missionAvecHoraires(m){
    const H=window.CPHorairesEtablissements,ctx=contexteLiaisons();
    let v=ctx.missions.get(m);
    if(!v){
      v=H?.enrichCatalogue?H.enrichCatalogue(m,ctx.horaires,catalogueHoraires):H?H.enrich(m,ctx.horaires): {...m,horaires_ouverture:{}};
      ctx.missions.set(m,v);
    }
    return v;
  }
  function ecartesAvant(e) {
    const t=[[e?.autreJour,'un autre jour'],[e?.horsZone,'trop loin'],[e?.tropTard,'ne finissent pas à temps'],[e?.conflits,'chevauchent ton agenda'],[e?.nonLocalisees,'lieu imprécis']].filter(([k])=>k).map(([k,l])=>k+' '+l).join(', ');
    return t?'<p class="doux">Écartées : '+esc(t)+'.</p>':'';
  }
  function blocAvants(m, dureeSansPeageH, dureesAvant) {
    const candidates=avecLiaisons(()=>RT.avants(missionAvecHoraires(missionForPlanning(m)),etat.missions.filter(estDisponible).map(missionAvecHoraires),etat.reglages,{acceptees:planningMissions().filter(x=>x.kind==='acceptee'),dureeSansPeageH,dureesAvant}));
    detail.avants=candidates;
    const ligne=(l,v)=>'<div class="rd"><span>'+esc(l)+'</span><b>'+esc(v)+'</b></div>';
    // 27/12/2026 (Laurent) : rien à proposer → pas de bloc (le repère reste, caché, pour la mise à jour suivante).
    if(!detail.avants.length)return '<div id="missionsAvant" hidden></div>';
    return '<div class="carte" id="missionsAvant">'+titreSection('avant','Mission possible avant',detail.avants.length)+'<p class="doux">Livraison dans la fenêtre de disponibilité de la mission sélectionnée, à moins de '+esc(etat.reglages?.rayon_retour_km??60)+' km du départ, jonction et marge comprises, classées par gain horaire estimé. Toutes plateformes activées. Présélection estimative : horaires et prix des transports à confirmer.</p>'+
      (detail.avants.length?toutesMissions(detail.avants.map((x,i)=>{
        const c=x.mission,l=x.liaison;
        return '<div class="retourBloc"><button type="button" class="retour'+clsPlat(c.platform)+'" data-avant="'+i+'">'+plaqueW(c)+
          '<div class="haut"><span class="etiq">'+esc(PLATS[c.platform]||c.platform)+'</span><span>'+blocPrix(c,'<div class="prix">'+(c.fee!=null?esc(euros(c.fee)):'?')+'</div>')+'</span></div><div class="trajet">'+trajetHtml(c)+'</div><div class="verifLigne"><span class="verif">'+esc(verifPast(c))+'</span>'+vieille(c)+'</div>'+
          bkDates(c,arriveeTxt(c))+friseLiaison(c.to_city||'arrivée',m.from_city||'départ',l)+tuilesMission(x.rentabilite,null)+'</button>'+detailReplie(bk('bkTr','💶 RENTABILITÉ — ESTIMATION',x.rentabilite?.connu?ligne(x.rentabilite.transportRembourse?'Net':'Net au mieux (jonction non chiffrée)',euros(netSansMoyenne(x.rentabilite).net))+(netSansMoyenne(x.rentabilite).parHeure!=null?ligne('Par heure','≈ '+euros(netSansMoyenne(x.rentabilite).parHeure)+'/h'):'')+ligne('Non compris','trajet depuis chez toi')+fraisPropose('avant',c,x.rentabilite)+ligne('Frais non remboursés',esc(CALC.fraisNonRembourses([['jonction estimée',x.rentabilite.transportRembourse?0:l.cout],['péage',x.rentabilite.peageAbsent?null:x.rentabilite.peageCharge||0],['carburant',CALC.carburantACharge(c)?null:0]]).texte))+'<div class="rentaNote rentaRegle">ℹ️ '+esc(CALC.reglesFrais(c))+'</div>':ligne('Net','prix inconnu'))+bk('bkTr','TRANSPORT DE JONCTION — ESTIMATION',ligne('De → À',(c.to_city||'arrivée')+' → '+(m.from_city||'départ'))+ligne('Moyen',l.mode||'transport')+ligne('Distance','≈ '+l.km+' km')+ligne('Durée',duree(l.heures))+ligne('Coût estimé',euros(l.cout))+ligne(x.dureeAvantConfirmee?'Livraison précédente (sans péage + remise)':'Livraison précédente estimée',fmtDate(new Date(x.finMission).toISOString()))+ligne('Horaires des quatre établissements',x.horairesConfirmes?'Vérifiés':'Horaires d’ouverture à vérifier')+ligne('Première prise en charge proposée',fmtDate(new Date(x.pickupAvant).toISOString()))+ligne('Marge de sécurité',x.margeMinutes+' min')+ligne('Prêt après marge (estimé)',fmtDate(new Date(x.arrivee).toISOString()))+ligne('Prise en charge proposée',fmtDate(new Date(x.pickupPropose).toISOString()))+ligne('Prise en charge au plus tard'+(x.dureeCibleConfirmee?' (sans péage + remise)':' (estimation)'),fmtDate(new Date(x.pickupLimite).toISOString())))+
          bk('bkTr','TRANSPORT NON CONFIRMÉ','Horaires réels, adresse exacte et durée du convoyage à vérifier.'))+'<div class="bk bkTr" data-avant-transport="'+i+'">Transports réels à rechercher</div>'+liensTransports(c.to_city,c.to_department,m.from_city,m.from_department,'')+'</div>';
      })):'<p>Aucune mission avant compatible trouvée avec les horaires renseignés.</p>')+ecartesAvant(candidates.ecartes)+'</div>';
  }
  function blocHistorique(m) {
    const A = window.CPAgenda.analyser(etat.missions, etat.reglages), x = A.parCle[RT.cle(m)] || { conflits: [], etat: '' };
    // V138 : journal lisible — mêmes changements répétés regroupés, 5 plus récents visibles, le reste dans « Voir les N autres ».
    const toutes = (m.modifications || []).slice().reverse(), vues = new Set(), mods = toutes.filter(z => { const k = [z.champ, z.de, z.a].join('|'); if (vues.has(k)) return false; vues.add(k); return true; });
    const kAn = m.platform + '|' + m.external_id, ovA = (lireLocal('cp_annul', {}) || {})[kAn];
    const e = ovA ? null : ETATS[x.etat];
    const manu = m.status === 'terminee' ? '' : ovA ? `<p><span class="etiq ko">${esc(mentionAnnulation(m))}</span> Pénalité possible de la plateforme : montant à confirmer par toi si elle est retenue.<br><input id="inPenAnn" type="number" inputmode="decimal" min="0" step="0.01" placeholder="Montant (€)" value="${ovA.pen != null ? esc(String(ovA.pen)) : ''}" style="width:120px"> <button id="btnPenAnn" class="second" type="button">Enregistrer</button> <button id="btnAnnRetire" class="second" type="button">Annuler l’annulation</button></p>` : (m.status === 'annulee' ? '' : '<p><button id="btnAnnMoi" class="second" type="button">❌ J’ai annulé cette mission</button></p>');
    if (!mods.length && !e && !manu) return '';
    return `<div class="carte" id="historique"><h2>📋 Suivi de la mission</h2>${manu}
      ${e ? `<p><span class="etiq ${e[1]}">${esc(x.etat === 'annulee' ? mentionAnnulation(m) : e[0])}</span>${x.etat === 'annulee' ? ' Cette mission reste dans l’historique ; elle ne bloque plus le planning.' : ''}</p>` : ''}
      ${mods.length ? '<p class="doux">Modifications relevées :</p>' + (l => l(mods.slice(0, 5)) + (mods.length > 5 ? `<details><summary class="doux">Voir les ${mods.length - 5} autres</summary>${l(mods.slice(5))}</details>` : ''))(zs => zs.map(z => `<div class="modifLigne">✏️ ${esc(window.CPAgenda.libelleModification(z))}${z.le ? ' <span class="doux">(' + esc(fmtDate(z.le)) + ')</span>' : ''}</div>`).join('')) + (toutes.length > mods.length ? `<p class="doux">${toutes.length - mods.length} répétition(s) du même changement masquée(s).</p>` : '') : ''}</div>`;
  }
  // V95 : mission acceptée déjà livrée (fin passée) → plus de retours proposés.
  const missionPassee = m => { const f = Date.parse(m.delivery_end || m.delivery_start || ''), d = Date.parse(m.pickup_start || ''); return Number.isFinite(f) ? f < Date.now() : (Number.isFinite(d) ? d + 12 * 3600000 < Date.now() : false); };
  // 31/12/2026 (Laurent : « A + B ») : grosses tuiles dans la liste, ticket détaillé dans la fiche. Les prix viennent
  // des recherches Aller et Retour enregistrées pour la mission ; rien n'est remplacé par une moyenne.
  let vuesRentaBrut = null, vuesRentaLues = {};
  function vuesMission(m) {
    const cle = transportCacheKey(); if (!cle) return null;
    const k = missionTiming(m).key, memoire = transportViewCache.get(cle + '|' + k);
    if (memoire) return memoire.views;
    const st = globalThis.CPAccount?.storage; if (!st) return lireLocal(cle, {})[k]?.views || null;
    const brut = st.getItem(cle);
    if (brut !== vuesRentaBrut) { vuesRentaBrut = brut; try { vuesRentaLues = JSON.parse(brut || '{}') || {}; } catch (_) { vuesRentaLues = {}; } }
    return vuesRentaLues[k]?.views || null;
  }
  // Liste gardée 2 s : elle sert à chaque étiquette de la liste.
  let memoAcceptees = null;
  const missionsAcceptees = () => memoAcceptees?.src === etat.missions && Date.now() - memoAcceptees.le < 2000 ? memoAcceptees.liste
    : (memoAcceptees = { src: etat.missions, le: Date.now(), liste: (etat.missions || []).filter(z => z && z.status !== 'annulee' && (z.kind === 'acceptee' || Number(z.fees?.devis_accepte) === 1)) }).liste;
  const liees = m => { const dom = domicileRenta(); return CALC.missionsLiees(m, missionsAcceptees(), (z, c) => G.coordonnees(z, c), dom && { lat: Number(dom.lat), lng: Number(dom.lon ?? dom.lng) }, G.routeKm); };
  const nomLiee = z => 'mission n° ' + z.external_id;
  const acceptee = m => missionsAcceptees().some(z => z.platform === m.platform && String(z.external_id) === String(m.external_id));
  // Liaison déjà réglée sans recherche : sur place, ou comptée sur la mission précédente (les deux acceptées).
  function billetLie(m, cote, l) {
    const z = cote === 'aller' ? l.avant : l.apres; if (!z) return null;
    const nul = texte => ({ prix: 0, minutes: 0, lignes: [texte], plafond: false, liaison: z });
    if (cote === 'aller' && acceptee(m)) { const p = liees(z).apres; if (p && p.external_id === m.external_id) return nul('compté sur la ' + nomLiee(z)); }
    const a = G.coordonnees(z, cote === 'aller' ? 'destination' : 'origin'), b = G.coordonnees(m, cote === 'aller' ? 'origin' : 'destination');
    return a && b && G.routeKm(a, b) < 1 ? nul('sur place') : null;
  }
  function billetsMission(m, r, depuis) {
    const Hub = globalThis.CPTransportHub, vues = Hub?.trajetsEnregistres ? vuesMission(m) : null;
    const billet = (cote, label, lieu, bout) => {
      if (r[cote] && r[cote].km < 2) return { prix: 0, minutes: 0, lignes: ['sur place'], plafond: false };
      const vue = vues && vues[label]; if (!vue || (cote === 'approche' && depuis)) return null;
      // Une recherche faite pour une autre adresse (mission ou domicile changés) ne compte pas.
      const p = vue.task && vue.task[bout];
      if (p && lieu && G.routeKm(lieu, { lat: Number(p.lat), lon: Number(p.lon ?? p.lng) }) > 3) return null;
      try { return CALC.meilleurBillet(Hub.trajetsEnregistres(vue)); } catch (e) { console.warn('Rentabilité : recherche illisible', e.message); return null; }
    };
    const auto = billetsAuto(m), futur = b => b && Date.parse(b.depart) > Date.now() ? b : null;
    // Avec une mission acceptée avant ou après, les recherches faites depuis / vers le domicile ne comptent plus.
    const l = liees(m), lie = (b, z) => b && { ...b, liaison: z };
    return { aller: !depuis && l.avant ? billetLie(m, 'aller', l) || lie(futur(auto?.aller), l.avant) : billet('approche', 'Aller', G.coordonnees(m, 'origin'), 'to') || (depuis ? null : futur(auto?.aller)),
      retour: l.apres ? billetLie(m, 'retour', l) || lie(futur(auto?.retour), l.apres) : billet('retour', 'Retour', G.coordonnees(m, 'destination'), 'from') || futur(auto?.retour) };
  }
  // 31/12/2026 (Laurent : « il faut absolument inclure le prix de tous les transports ») : à l'ouverture d'une mission,
  // l'aller et le retour sans prix sont cherchés tout seuls. Aucun prix inventé : sans tarif trouvé, la ligne le dit.
  const CLE_BILLETS = 'cp_renta_billets';
  let billetsSession = null;
  const domicileRenta = () => domicilePrecis() || RT.domicile(etat.reglages);
  const refLiaisonBillets = z => z ? [z.platform,z.external_id,z.pickup_start,z.pickup_end,z.delivery_start,z.delivery_end,adresse(z,'origin'),adresse(z,'destination')] : null;
  const sigBillets = m => [m.pickup_start, m.pickup_end, m.delivery_end || m.delivery_start, adresse(m, 'origin'), adresse(m, 'destination'), domicileRenta()?.lat, domicileRenta()?.lon ?? domicileRenta()?.lng, JSON.stringify(refLiaisonBillets(liees(m).avant)), JSON.stringify(refLiaisonBillets(liees(m).apres)), window.CP_CARTE_SNCF?.(), JSON.stringify(etat.reglages?.cartes_sncf??null), limitesAcces().pied, JSON.stringify(trotSession()), 'sncf2027-v3'].join('|');
  const billetsTel = m => { const v = (lireLocal(CLE_BILLETS, {}) || {})[missionTiming(m).key]; return v && v.sig === sigBillets(m) && Date.now() - v.le < 3 * 3600000 ? v : null; };
  // 31/12/2026 (Laurent : « oui on ne cherche que celles des filtres ») : pour Hiflow et DriiveMe, le serveur cherche les
  // prix (table prix_transports_missions). Ils ne valent que pour la même mission, le même domicile et la même carte, et
  // jamais quand une mission acceptée précède ou suit (le trajet ne part alors pas du domicile).
  let prixServeur = null, prixServeurLu = 0, prixServeurCompte = null;
  const comptePrix = () => api?.session?.user_id || null;
  window.CP_MAPPY_QUOTE = async leg => {
    const H=window.CPTransportHub, compte=comptePrix();
    if(!compte||!H?.mappyQuoteKey)return null;
    await lirePrixServeur();
    if(comptePrix()!==compte||prixServeurCompte!==compte)return null;
    return H.cachedMappyQuote(prixServeur?.values()||[],H.mappyQuoteKey(leg));
  };
  const auServeur = m => ['Hiflow', 'DriiveMe', 'Otoqi', 'PopValet', 'DeliveryCar', 'MyExpress'].includes(m.platform) && (m.kind === 'disponible' || acceptee(m)) && !liees(m).avant && !liees(m).apres;
  function billetsDuServeur(m) {
    if(comptePrix()!==prixServeurCompte)return null;
    const v = prixServeur?.get(m.platform + '|' + m.external_id), b = v?.billets, x = b?.ref, home = domicileRenta();
    if (!x || !home || !auServeur(m) || !(Date.now() - Date.parse(v.calcule_le) < 30 * 3600000)) return null;
    const t = s => Date.parse(s || '') || 0;
    if (t(x.debut) !== t(m.pickup_start) || t(x.fin) !== t(m.delivery_end || m.delivery_start)) return null;
    if (Math.abs(x.lat - home.lat) > 0.005 || Math.abs(x.lng - (home.lon ?? home.lng)) > 0.005) return null;
    if ((x.carte || null) !== (window.CP_CARTE_SNCF?.() || null)) return null;
    const cartes=Array.isArray(etat.reglages?.cartes_sncf)?etat.reglages.cartes_sncf:null;
    if(JSON.stringify(x.cartes??null)!==JSON.stringify(cartes))return null;
    if(x.marche!=null&&x.marche!==limitesAcces().pied)return null;
    if(Object.hasOwn(x,'trottinette')&&JSON.stringify(x.trottinette)!==JSON.stringify(trotSession()))return null;
    if(b.mappyQuotes?.length&&Date.now()-Date.parse(v.calcule_le)>=3*3600000)return null;
    return b;
  }
  // Le téléphone cherche tant que le serveur n'a pas un prix pour chaque côté qu'il a cherché.
  const serveurComplet = m => { const s = billetsDuServeur(m); return !!s && ['aller','retour'].every(c => { const b=s[c]; return b && typeof b.prix==='number' && Number.isFinite(b.prix) && b.prix>=0 && ['verified','free'].includes(b.statutTarif) && (b.statutTarif!=='free'||b.prix===0) && !b.plafond && !b.tarif2026 && !b.aConfirmer && !b.trajetAConfirmer; }); };
  async function lirePrixServeur() {
    const compte=comptePrix();
    if(!api?.connecte||!api.requete||!compte)return;
    if(prixServeurCompte!==compte){prixServeur=null;prixServeurLu=0;prixServeurCompte=compte;}
    if(Date.now()-prixServeurLu<180000)return;
    prixServeurLu = Date.now();
    try {
      const l = await api.requete('prix_transports_missions?select=platform,external_id,billets,calcule_le&order=calcule_le.desc&limit=1000');
      if (!Array.isArray(l)||comptePrix()!==compte) return;
      prixServeur = new Map(l.map(v => [v.platform + '|' + v.external_id, v]));
      document.querySelectorAll('[data-renta]').forEach(z => { const m = [...(etat.missions || []), ...planningMissions()].find(x => missionTiming(x).key === z.dataset.renta); if (m && billetsDuServeur(m)) z.innerHTML = tuilesRenta(rentaReelle(m, renta(m)), m, renta(m)); });
      const fiche = majRentaFiche.args?.[0];
      if (fiche && billetsDuServeur(fiche)) majRentaFiche(missionTiming(fiche).key);
    } catch (e) { prixServeurLu = Date.now() - 120000; }
  }
  async function lireJonctionServeur(first,second) {
    const compte=comptePrix(); if(!compte||!api?.connecte||!first||!second)return null;
    const eq=v=>encodeURIComponent('eq.'+String(v));
    const q='prix_transports_jonctions?select=billets,calcule_le&first_platform='+eq(first.platform)+'&first_external_id='+eq(first.external_id)+'&second_platform='+eq(second.platform)+'&second_external_id='+eq(second.external_id)+'&limit=1';
    try {
      const rows=await api.requete(q); if(comptePrix()!==compte||!Array.isArray(rows))return null;
      const row=rows[0], b=row?.billets, r=b?.refJonction, c=b?.comparaisonTransport;
      if(!r||c?.version!==3||!(Date.now()-Date.parse(row.calcule_le)<3*3600000))return null;
      const same=(a,b)=>JSON.stringify(a??null)===JSON.stringify(b??null);
      if(!Object.entries(r.first).every(([k,v])=>k==='external_id'?String(first[k])===v:same(first[k],v))||!Object.entries(r.second).every(([k,v])=>k==='external_id'?String(second[k])===v:same(second[k],v)))return null;
      const h=domicileRenta(); if(!h||!Number.isFinite(h.lat)||Math.abs(h.lat-r.home.lat)>0.005||Math.abs((h.lon??h.lng)-r.home.lng)>0.005)return null;
      if(!same(r.carte,window.CP_CARTE_SNCF?.())||!same(r.cartes,Array.isArray(etat.reglages?.cartes_sncf)?etat.reglages.cartes_sncf:null)||r.marche!==limitesAcces().pied||!same(r.trottinette,trotSession()))return null;
      return {...c,mappyObservations:(b.mappyObservations||[]).filter(o=>o.cote==='jonction')};
    } catch (_) {return null;}
  }
  // Ce que le téléphone a cherché passe devant, le serveur complète les côtés qu'il n'a pas.
  const billetsAuto = m => {
    const t = billetsTel(m), s = billetsDuServeur(m);
    const verifie = b => b && typeof b.prix==='number' && Number.isFinite(b.prix) && b.prix>=0 && ['verified','free'].includes(b.statutTarif) && (b.statutTarif!=='free'||b.prix===0) && !b.plafond && !b.tarif2026 && !b.aConfirmer && !b.trajetAConfirmer;
    const choisir = (local, serveur) => verifie(local) ? local : verifie(serveur) ? serveur : local || serveur;
    return t && s ? { ...t, aller: choisir(t.aller,s.aller), retour: choisir(t.retour,s.retour), cherche: [...new Set([...(t.cherche || []), ...(s.cherche || [])])] } : t || s;
  };
  const cacheBilletsSuffisant = m => { const t=billetsTel(m); return !!t && (Date.now()-t.le<900000 || ['aller','retour'].every(c=>{const b=t[c];return b && typeof b.prix==='number' && Number.isFinite(b.prix) && b.prix>=0 && ['verified','free'].includes(b.statutTarif) && (b.statutTarif!=='free'||b.prix===0) && !b.plafond && !b.tarif2026 && !b.aConfirmer && !b.trajetAConfirmer;})); };
  const etatBillet = (m, cote) => billetsSession?.cle === missionTiming(m).key && billetsSession.cotes.includes(cote) ? 'recherche en cours…' : billetsTel(m)?.cherche?.includes(cote) ? 'prix non disponible' : 'à chercher';
  function arreterBillets() { const s = billetsSession; billetsSession = null; if (!s) return; clearTimeout(s.max); s.session?.dispose(); }
  // 31/12/2026 (Laurent : « oui ») : les prix des transports des missions affichées sont cherchés tout seuls, une mission
  // à la fois, seulement quand l'application est à l'écran, qu'aucune fiche n'est ouverte et que la liste ne défile pas.
  const billetsEssayes = new Map();
  function billetsDeLaListe() {
    if (document.hidden) return;
    lirePrixServeur();
    if (billetsSession || $('feuille')?.hidden === false || performance.now() - dernierDefilement < 1500) return;
    const maintenant = Date.now();
    const cles = [...document.querySelectorAll('[data-renta]')].slice(0, 30).map(z => z.dataset.renta).filter(c => !(maintenant - billetsEssayes.get(c) < 900000));
    for (const cle of cles) {
      const m = [...(etat.missions || []), ...planningMissions()].find(x => missionTiming(x).key === cle);
      billetsEssayes.set(cle, maintenant);
      if (!m || !(Date.parse(m.pickup_start || '') > maintenant) || cacheBilletsSuffisant(m) || serveurComplet(m) || CALC.devisHiflow(m)?.transports != null) continue;
      chercherBillets(m).catch(e => console.warn('Rentabilité : recherche de la liste', e.message));
      return;
    }
  }
  if (typeof window !== 'undefined' && typeof window.setInterval === 'function' && typeof document.querySelectorAll === 'function') window.setInterval(billetsDeLaListe, 5000);
  async function chercherBillets(m, depuis) {
    const cle = missionTiming(m).key, Hub = window.CPTransportHub;
    if (billetsSession?.cle === cle || !Hub?.createSession || cacheBilletsSuffisant(m) || serveurComplet(m) || (!depuis && CALC.devisHiflow(m)?.transports != null)) return;
    arreterBillets();
    const debut = Date.parse(m.pickup_start || ''), home = domicileRenta();
    if (!home || !(debut > Date.now())) return;
    const mien = billetsSession = { cle, cotes: [] };
    await pointsMission(m).catch(() => { });
    if (billetsSession !== mien) return;
    const o = G.coordonnees(m, 'origin'), d = G.coordonnees(m, 'destination'), connus = billetsMission(m, renta(m, depuis), depuis);
    const pt = p => ({ lat: Number(p.lat), lon: Number(p.lon ?? p.lng) }), exact = p => ['gps', 'adresse'].includes(p?.precision);
    const fin = CALC.finMission(m), l = depuis ? { avant: null, apres: liees(m).apres } : liees(m);
    for (const z of [l.avant, l.apres]) if (z) await pointsMission(z).catch(() => { });
    if (billetsSession !== mien) return;
    const tasks = [];
    const billetVerifie = b => b && typeof b.prix==='number' && Number.isFinite(b.prix) && b.prix>=0 && ['verified','free'].includes(b.statutTarif) && (b.statutTarif!=='free'||b.prix===0) && !b.plafond && !b.tarif2026 && !b.aConfirmer && !b.trajetAConfirmer;
    const fiche = (label, z, cz, p, a) => { // trajet de liaison entre la mission acceptée et celle-ci
      const q = G.coordonnees(z, cz); if (!q || !p) return null;
      return { label, from: pt(a ? q : p), to: pt(a ? p : q), marginMinutes: 15, exactTarget: exact(a ? p : q), approximateEndpoint: !exact(p) || !exact(q),
        fromName: adresse(a ? z : m, 'destination'), toName: adresse(a ? m : z, 'origin') }; };
    if (!billetVerifie(connus.aller) && !depuis && o) {
      const t = l.avant ? fiche('Aller', l.avant, 'destination', o, true) : { label: 'Aller', from: pt(home), to: pt(o), marginMinutes: 15, exactTarget: exact(o), approximateEndpoint: !exact(home) || !exact(o), fromName: 'Domicile', toName: adresse(m, 'origin') };
      const limite = new Date(Date.parse(m.pickup_end || '') || debut).toISOString();
      // Comme dans la fiche : créneau de prise en charge visé, et départ la veille quand le jour même ne suffit pas.
      if (t) tasks.push({ ...t, latestArrival: limite, ...(Date.parse(m.pickup_end || '') > debut ? { windowKind: 'arrival', windowStartMs: debut, windowEndMs: Date.parse(m.pickup_end) - 900000 } : {}),
        ...(l.avant ? { earliestDeparture: new Date(CALC.finMission(l.avant)).toISOString() } : G.departVeille(pt(home), pt(o), limite, 15)) });
    }
    if (!billetVerifie(connus.retour) && d) {
      const t = l.apres ? fiche('Retour', l.apres, 'origin', d, false) : { label: 'Retour', from: pt(d), to: pt(home), marginMinutes: 15, approximateEndpoint: !exact(d) || !exact(home), fromName: adresse(m, 'destination'), toName: 'Domicile' };
      if (t) tasks.push({ ...t, earliestDeparture: new Date(fin).toISOString(), ...(l.apres ? { latestArrival: new Date(Date.parse(l.apres.pickup_end || l.apres.pickup_start)).toISOString() } : {}) });
    }
    // Les jonctions avec une mission acceptée peuvent commencer la veille ou plus tôt.
    const jourParisBillet = value => new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Paris'}).format(new Date(value));
    for (const t of tasks) {
      const debutLiaison=Date.parse(t.earliestDeparture), finLiaison=Date.parse(t.latestArrival);
      if(Number.isFinite(debutLiaison)&&Number.isFinite(finLiaison)&&finLiaison-debutLiaison>=900000&&jourParisBillet(debutLiaison)!==jourParisBillet(finLiaison)){
        t.multiDay=true;t.maxEarlyArrivalMinutes=Math.ceil((finLiaison-debutLiaison)/60000);
      }
    }
    if (!tasks.length) { billetsSession = null; return; }
    mien.cotes = tasks.map(t => t.label.toLowerCase());
    const vues = new Map();
    const garder = billets => {
      const tout = Object.entries(lireLocal(CLE_BILLETS, {}) || {}).filter(([, v]) => Date.now() - v.le < 6 * 3600000).slice(-200);
      const precedent = billetsTel(m) || {};
      const fusion = { ...precedent, ...billets, cherche: [...new Set([...(precedent.cherche || []), ...(billets.cherche || [])])] };
      for (const c of ['aller','retour']) if (!fusion[c] && precedent[c]) fusion[c]=precedent[c];
      ecrireLocal(CLE_BILLETS, { ...Object.fromEntries(tout), [cle]: { ...fusion, sig: sigBillets(m), le: Date.now() } });
    };
    const conclure = async () => {
      if (billetsSession !== mien || mien.fini) return;
      mien.fini = true;
      const res = { cherche: [] };
      for (const t of tasks) {
        const cote = t.label.toLowerCase(), v = vues.get(t.label), trajets = v ? Hub.trajetsEnregistres(v) : [];
        // Les TER sans prix en grille sont demandés au comparateur officiel (les quinze premiers trajets).
        for (const j of trajets.filter(j => j.price?.tarif2026 || !['verified', 'free', 'plafond'].includes(j.price?.status)).slice(0, 15)) { const p = await Hub.completeSncfPrice?.(j).catch(() => null); if (p) j.price = p; }
        res[cote] = CALC.meilleurBillet(trajets); res.cherche.push(cote);
        const b=res[cote];if(t.multiDay&&b?.arrivee&&jourParisBillet(b.arrivee)<jourParisBillet(t.latestArrival)) b.lignes=[...(b.lignes||[]),'arrivée avant le jour de prise en charge, hébergement non chiffré'];
      }
      if (billetsSession !== mien) return;
      garder(res); arreterBillets(); majRentaFiche(cle);
      document.querySelectorAll('[data-renta]').forEach(z => { if (z.dataset.renta === cle) z.innerHTML = tuilesRenta(rentaReelle(m, renta(m)), m, renta(m)); });
    };
    let router = null; try { router = Hub.cachedRouter(window.CPTransportWalking?.createRouter({ fetcher: regionalFetch, maxRequests: 60, intervalMs: 1100 }), { storage: window.CPAccount?.storage }); } catch (_) { }
    try {
      mien.session = Hub.createSession({ tasks, router, fareFor: leg => window.CPTransportFareGrids?.fareFor(leg) || null, walkMaxKm: Number(lireLocal('cp_marche_max_km', 3)), scooter: trotSession(), timeoutMs: 35000,
        providers: Hub.makeProviders(window, { fetcher: regionalFetch, regionalEndpoint: window.CP_REGIONAL_ROUTING_ENDPOINT, nationalGTFSResources: window.CP_NATIONAL_GTFS_RESOURCES || {} }),
        onUpdate: (label, v) => { if (billetsSession !== mien) return; vues.set(label, v); if (tasks.every(t => vues.get(t.label)?.done)) queueMicrotask(conclure); } });
      mien.max = setTimeout(conclure, 150000);
      for (const t of tasks) mien.session.start?.(t.label);
      majRentaFiche(cle);
    } catch (e) { billetsSession = null; console.warn('Rentabilité : recherche des transports impossible', e.message); }
  }
  const rentaReelle = (m, r, depuis) => CALC.rentabiliteReelle(r, r.connu ? { ...billetsMission(m, r, depuis), devis: CALC.devisHiflow(m) } : {});
  const PREFIXE_NET = { exact: '', mieux: 'au mieux ', moins: 'au moins ' };
  const NOM_MANQUANT = { aller: 'le prix de l’aller', retour: 'le prix du retour', peage: 'le péage', carburant: 'le carburant' };
  const rentableOk = x => x.net > 0 && (!x.parHeure || x.parHeure >= 15);
  function manqueTexte(x) {
    if (!x.manquants.length) return '';
    return 'Il manque ' + x.manquants.map(k => NOM_MANQUANT[k]).join(', ') + '.';
  }
  // Routes et péage de chaque mission ouverte, gardés 30 jours.
  const CLE_ROUTES = 'cp_routes_missions', routesEnCours = new Set();
  const sigRoutes = m => [adresse(m, 'origin'), adresse(m, 'destination'), CALC.classePeage(m.vehicle).classe, 'frais-complets-2'].join('|');
  const routesDe = m => { const v = (lireLocal(CLE_ROUTES, {}) || {})[missionTiming(m).key]; if (!(v && v.sig === sigRoutes(m) && Date.now() - v.le < 30 * 86400000)) return null;
    if (!CALC.sansRemiseCarburant(m)) return v;
    const zero = c => c && { ...c, carburant: 0, carburantMin: 0 };
    return { ...v, avec: zero(v.avec), sans: zero(v.sans) }; };
  const netsMission = (m, r, x) => CALC.netsSelonPeage(m, r, x, routesDe(m), etat.reglages?.cout_km);
  async function chercherRoutes(m) {
    const cle = missionTiming(m).key;
    if (routesDe(m) || routesEnCours.has(cle) || !window.CPRoutesMission) return;
    routesEnCours.add(cle);
    try {
      await pointsMission(m).catch(() => { });
      const a = G.coordonnees(m, 'origin'), b = G.coordonnees(m, 'destination');
      if (!a || !b) return;
      const res = await window.CPRoutesMission(lieuRoute(m, 'origin', a), lieuRoute(m, 'destination', b), m.vehicle, CALC.classePeage(m.vehicle).classe);
      // Un péage non trouvé est redemandé à la prochaine ouverture.
      const tout = Object.entries(lireLocal(CLE_ROUTES, {}) || {}).filter(([, v]) => Date.now() - v.le < 30 * 86400000).slice(-200);
      ecrireLocal(CLE_ROUTES, { ...Object.fromEntries(tout), [cle]: { ...res, sig: sigRoutes(m), le: res.avec.peage == null || (m.vehicle && res.avec.carburant == null) ? Date.now() - 30 * 86400000 + 600000 : Date.now() } });
      majRentaFiche(cle); majFrais(); rafraichirRangsPlans();
      document.querySelectorAll('[data-renta]').forEach(z => { if (z.dataset.renta !== cle) return; z.innerHTML = tuilesRenta(rentaReelle(m, renta(m)), m, renta(m)); });
    } catch (e) { console.warn('Rentabilité : routes indisponibles', e.message); }
    finally { routesEnCours.delete(cle); }
  }
  // Sans les deux routes calculées : transports trouvés, péage et carburant connus ou signalés.
  // 31/12/2026 : même calcul « tous frais déduits » pour le Multi Jours et les propositions. Les routes ne sont
  // calculées que pour les blocs ouverts, l'une après l'autre.
  // 31/12/2026 (Laurent : « plus de couleur », présentations A et B) : barre de répartition, cases par poste, net en bandeau.
  // postes : [{ type, nom, v (null = inconnu), texte, note }] ; net : { valeur, borne, parHeure }.
  function carteRoute(titre, sousTitre, prestation, postes, net, interdit) {
    const somme = postes.reduce((s, p) => s + (p.v || 0), 0), total = Math.max(prestation, somme) || 1, reste = Math.max(0, prestation - somme);
    const part = (type, v) => v > 0 ? '<i class="rc-' + type + '" style="width:' + (v / total * 100).toFixed(1) + '%"></i>' : '';
    const cls = net.valeur <= 0 || interdit ? 'ko' : net.borne === 'mieux' ? 'moyen' : net.parHeure == null || net.parHeure >= 15 ? 'ok' : 'moyen';
    return '<div class="rentaRoute"><div class="rentaRouteTitre rt-' + (titre.startsWith('Sans') ? 'sans' : 'avec') + '">' + titre + (sousTitre ? ' <small>' + sousTitre + '</small>' : '') + '</div>' +
      '<div class="rentaBarre" aria-hidden="true">' + postes.map(p => part(p.type, p.v)).join('') + part('net', reste) + '</div>' +
      '<div class="rentaCases">' + postes.map(p => '<div class="rc-' + p.type + '"><span>' + p.nom + '</span><b>' + esc(p.texte) + '</b><small>' + esc(p.note) + '</small></div>').join('') + '</div>' +
      '<div class="rentaNet ' + cls + '"><span>Net estimé</span><b>' + esc((PREFIXE_NET[net.borne] + euros(net.valeur)).trim()) + '</b>' + (net.parHeure != null ? '<small>' + esc(euros(net.parHeure)) + '/h</small>' : '') + '</div></div>';
  }
  const blocsFrais = new Map();
  // Devis Hiflow accepté : ses montants de carburant et de péage remplacent l'estimation de la route.
  function routesFrais(missions) {
    return missions.map(m => { const r = routesDe(m), d = CALC.devisHiflow(m); if (!r || !d || CALC.sansRemiseCarburant(m)) return r;
      const avec = c => c && { ...c, ...(d.carburant != null ? { carburant: d.carburant } : {}) };
      return { avec: avec({ ...r.avec, ...(d.peage != null ? { peage: d.peage } : {}) }), sans: r.sans }; });
  }
  function contenuFrais(cle) {
    const b = blocsFrais.get(cle); if (!b) return '';
    const routes = routesFrais(b.missions);
    const trous = b.opts.transportsIncomplets ? '<div class="rentaNote">Transports non chiffrés ou incomplets : net au mieux.</div>' : '';
    const res = CALC.fraisComplets(b.opts, routes);
    if (routes.some(r => !r)) return '<div class="doux">Tous frais déduits : calcul des routes…</div>';
    const o = b.opts, carte = (titre, c) => {
      if (!c) return '';
      const postes = [
        { type: 'transports', nom: 'Transports', v: c.transports, texte: euros(c.transports), note: o.transportsIncomplets ? 'incomplet' : 'trouvés' },
        { type: 'peage', nom: 'Péage', v: c.peage, texte: c.peage == null ? 'inconnu' : euros(c.peage), note: titre === 'Sans péage' ? 'aucun' : 'estimé' },
        { type: 'carburant', nom: 'Carburant', v: c.carburant, texte: c.carburant == null ? 'inconnu' : '≈ ' + euros(c.carburant), note: 'estimé' },
        { type: 'cotisations', nom: 'Cotisations', v: o.cotisations, texte: euros(o.cotisations), note: 'à ta charge' }];
      if (o.hotel > 0) postes.push({ type: 'autres', nom: 'Hôtel', v: o.hotel, texte: euros(o.hotel), note: 'à ta charge' });
      return carteRoute(titre, '', o.prestation, postes, { valeur: c.net, borne: c.borne, parHeure: o.plan?.heures > 0 ? Math.round(c.net / o.plan.heures * 100) / 100 : null }, false);
    };
    return carte('Sans péage', res.sans) + carte('Avec péage', res.avec) + trous;
  }
  function blocFrais(cle, missions, opts) { blocsFrais.set(cle, { missions, opts }); return '<div data-frais="' + esc(cle) + '">' + contenuFrais(cle) + '</div>'; }
  const majFrais = () => document.querySelectorAll('[data-frais]').forEach(z => {
    z.innerHTML = contenuFrais(z.dataset.frais);
    const pl = blocsFrais.get(z.dataset.frais)?.opts.plan, carte = pl && z.closest('.mjPlan');
    if (!carte) return;
    const net = carte.querySelector('.mjNet'), r = carte.querySelector('.mjRapports');
    if (net) net.innerHTML = netEnTete(pl);
    if (r) r.innerHTML = rapportsPlan(pl);
  });
  function fraisPropose(prefixe, c, rr) {
    if (!rr || !rr.connu) return '';
    return blocFrais(prefixe + '|' + missionTiming(c).key, [c], { prestation: rr.prestation, cotisations: rr.cotisations, transportsIncomplets: true });
  }
  let fileFrais = Promise.resolve();
  if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('toggle', e => {
    if (!e.target?.open || !e.target.querySelectorAll) return;
    for (const z of e.target.querySelectorAll('[data-frais]')) {
      if (z.closest('details:not([open]):not(.mjCalcul)')) continue;
      for (const m of blocsFrais.get(z.dataset.frais)?.missions || []) fileFrais = fileFrais.then(() => chercherRoutes(m)).catch(() => { });
    }
  }, true);
  function nonRembourseSimple(r, x) {
    const manque = !x.rembourse && x.manquants.some(k => k === 'aller' || k === 'retour');
    return CALC.fraisNonRembourses([['transports', manque ? (x.nonCouvert || null) : x.nonCouvert || 0],
      ['péage', r.peageAbsent ? null : r.peageCharge || 0], ['carburant', r.carburantACharge ? null : 0]]);
  }
  // A timetable observation is a displayed alternative, never a priced ticket or a net input.
  function mappyObservationRows(billets, now=Date.now()) {
    const seen=new Set(), out=[];
    for(const o of Array.isArray(billets?.mappyObservations)?billets.mappyObservations:[]){
      if(o?.kind!=='mappy_timetable_observation'||o.priceVerified!==false||!Number.isSafeInteger(o.observedCents)||o.observedCents<=0||
         !Number.isFinite(o.observedAt)||o.observedAt>now||now-o.observedAt>=3*3600000||
         !['direct_timetable','correlated_unique','ambiguous'].includes(o.viaStatus)||!['aller','retour','jonction',undefined].includes(o.cote)||
         !/^\d{4}-\d{2}-\d{2}$/.test(o.date||'')||![o.departure,o.arrival].every(t=>/^([01]\d|2[0-3]):[0-5]\d$/.test(t||''))||o.departure>=o.arrival||
         ![o.origin,o.destination].every(s=>typeof s==='string'&&s.trim()&&s.length<=160)||
         !Array.isArray(o.candidateStations)||o.candidateStations.length>30||
         !o.candidateStations.every(s=>typeof s==='string'&&s.trim()&&s.length<=160))continue;
      if(o.viaStatus==='direct_timetable'){if(o.modeUnconfirmed!==true||o.requestedVia!==null||o.candidateStations.length)continue;}
      else if(typeof o.requestedVia!=='string'||!o.candidateStations.includes(o.requestedVia))continue;
      if(o.viaStatus==='correlated_unique'&&o.candidateStations.length!==1)continue;
      if(o.viaStatus==='ambiguous'&&o.candidateStations.length<2)continue;
      const k=JSON.stringify([o.cote,o.origin,o.destination,o.date,o.departure,o.arrival,o.requestedVia,o.observedCents]);
      if(seen.has(k))continue;seen.add(k);
      out.push(o);if(out.length>=12)break;
    }
    return out;
  }
  function mappyObservationsHtml(billets, compact=false, now=Date.now()){
    const rows=mappyObservationRows(billets,now);
    if(!rows.length)return '';
    const tag=compact?'span':'div';
    const direction={aller:'Aller',retour:'Retour',jonction:'Jonction'};
    return '<'+tag+' class="rentaNote rentaManque">💶 Offres Mappy observées · plein tarif · non confirmées, hors calcul du net</'+tag+'>'+
      rows.slice(0,compact?2:12).map(o=>{
        const date=o.date.slice(8,10)+'/'+o.date.slice(5,7)+'/'+o.date.slice(0,4);
        const label=(direction[o.cote]?direction[o.cote]+' · ':'')+o.origin+' → '+o.destination+' · '+date+' '+o.departure+'–'+o.arrival+' · '+euros(o.observedCents/100)+' · '+(o.viaStatus==='direct_timetable'?'Horaire direct recoupé':o.viaStatus==='ambiguous'?'Correspondances possibles : '+o.candidateStations.join(', '):'Horaire recoupé via '+o.requestedVia)+(o.modeUnconfirmed===true?' · mode train/car à confirmer':'')+' (billet à confirmer)';
        return '<'+tag+' class="rentaNote">'+esc(label)+'</'+tag+'>';
      }).join('')+(compact&&rows.length>2?'<span class="rentaNote doux">Autres offres dans la fiche.</span>':'');
  }
  function tuilesRenta(x, m, r) {
    const observations=m?mappyObservationsHtml(billetsDuServeur(m),true):'';
    if (!x.connu) return observations;
    const nets = m ? netsMission(m, r, x) : null;
    const noteIndicative = x.tarifsIndicatifs ? '<span class="rentaNote rentaManque">Net indicatif : tarif transport à confirmer.</span>' : '';
    if (nets) {
      const cols = [['avec péage', nets.avec], ['sans péage', nets.sans]].filter(([, c]) => c);
      const t = (c, nom) => { const e = c.estime; return '<span class="misTuile ' + (e.net <= 0 || c.interdit ? 'ko' : e.borne === 'mieux' ? 'attente' : rentableOk(e) ? 'ok' : 'ko') + '"><b>' + esc(euros(e.net)) + '</b><small>' + esc((PREFIXE_NET[e.borne] + nom).trim()) + (e.parHeure != null ? ' · ' + esc(euros(e.parHeure)) + '/h' : '') + '</small></span>'; };
      const liste = f => cols.map(([nom, c]) => nom + ' ' + f(c)).join(' · ');
      const trous = [nets.avec.estime.transportsIncomplets && 'transports', nets.avec.estime.peage == null && 'péage', nets.avec.estime.carburant == null && 'carburant'].filter(Boolean);
      return observations + noteIndicative + '<span class="rentaNote doux">Tous frais déduits : ' + esc(liste(c => euros(c.estime.total))) + '</span><span class="misTuiles">' + cols.map(([nom, c]) => t(c, c.interdit ? '⚠️ sans péage non toléré' : nom)).join('') + '</span>' +
        (nets.avec.estime.recettes != null ? '' : '<span class="rentaNote doux">Après remboursements : ' + esc(liste(c => euros(c.net))) + '</span>') + (m && (liees(m).avant || liees(m).apres) ? '<span class="rentaNote doux">🔗 Transport réduit : liaison avec une mission acceptée.</span>' : '') + (trous.length ? '<span class="rentaNote">Non chiffré : ' + esc(trous.join(', ')) + '.</span>' : '');
    }
    const cls = x.net <= 0 ? 'ko' : x.borne === 'mieux' ? 'attente' : rentableOk(x) ? 'ok' : 'ko';
    const tuile = (v, t) => '<span class="misTuile ' + cls + '"><b>' + esc(v) + '</b><small>' + esc(t) + '</small></span>';
    const t = [tuile(euros(x.net), ('net ' + PREFIXE_NET[x.borne]).trim())];
    if (x.parHeure != null) t.push(tuile(euros(x.parHeure) + '/h', PREFIXE_NET[x.parHeureBorne] + 'par heure'));
    const note = x.rembourse && x.manquants.some(k => !['peage', 'carburant'].includes(k)) ? 'Transports remboursés par Hiflow' : x.manquants.length ? manqueTexte(x)
      : x.rembourse ? 'Transports remboursés par Hiflow' : (x.devis?.transports != null ? 'Transports du devis : ' : 'Transports au prix trouvé : ') + euros(x.transports);
    return observations + noteIndicative + (r ? '<span class="rentaNote doux">Non remboursé : ' + esc(nonRembourseSimple(r, x).texte) + '</span>' : '') + '<span class="misTuiles">' + t.join('') + '</span><span class="rentaNote' + (x.manquants.length && !x.rembourse ? '' : ' doux') + '">' + esc(note) + '</span>';
  }
  function blocRenta(m, r, frais, dv, depuis) {
    const observations=depuis?'':mappyObservationsHtml(billetsDuServeur(m));
    if (!r.connu) return '<div id="rentaFiche">' + bk('bkRen', 'RENTABILITÉ', '<div class="doux">Prix non connu.</div>'+observations) + '</div>';
    const x = rentaReelle(m, r, depuis);
    const row = (a, b, c) => '<div class="rd' + (c ? ' ' + c : '') + '"><span>' + a + '</span><span>' + b + '</span></div>';
    const L = [];
    if(x.tarifsIndicatifs) L.push('<div class="rentaNote rentaManque">Net indicatif : tarif transport à confirmer.</div>');
    if(observations)L.push(observations);
    // 31/12/2026 (Laurent, captures « Résumé de votre devis ») : devis accepté repris ligne par ligne, comme sur Hiflow.
    const detaille = x.devis?.complet ? x.devis : null;
    if (dv) L.push('<div class="petit">📄 Montants de ton devis Hiflow n° ' + esc(dv.n) + ' (' + (dv.accepte ? 'accepté' : 'envoyé, en attente') + ')' + (dv.total != null ? ' — total ' + esc(euros(dv.total)) : '') + '</div>');
    L.push(row(detaille ? 'Prestation (HT)' : 'Prestation', esc(euros(r.prestation)), 'gras'));
    if (detaille) { detaille.lignes.forEach(([nom, v]) => L.push(row(esc(nom), esc(euros(v))))); L.push(row('Total du devis (HT)', esc(euros(detaille.total)), 'gras')); }
    else if (frais.length) { L.push(row(dv ? '+ Frais remboursés (devis)' : '+ Remboursements prévus', esc(frais.map(([k, v]) => (FRAIS[k.toLowerCase()] || k) + ' ' + euros(v)).join(' · ')))); L.push(row('− Frais avancés (remboursés après)', '− ' + esc(euros(r.fraisAvances)))); }
    if (m.kind === 'acceptee' && m.platform === 'Hiflow' && !dv) L.push(row('Frais du devis Hiflow', '<span class="doux">montant du devis non lu</span>'));
    const nets = netsMission(m, r, x);
    if (!nets) { if (r.peageCharge > 0) L.push(row('− Péage à ta charge', '− ' + esc(euros(r.peageCharge)))); else if (r.peageAbsent) L.push(row('− Péage à ta charge', '<span class="rentaManque">en calcul</span>')); }
    const transport = (nom, b, cote) => {
      const z = cote === 'aller' ? (depuis ? null : liees(m).avant) : liees(m).apres;
      if (z) nom = (cote === 'aller' ? 'Liaison depuis la ' : 'Liaison vers la ') + nomLiee(z) + ' acceptée';
      if (!b) return row(nom, '<span class="rentaManque">' + (cote === 'aller' && depuis ? 'voir la jonction' : etatBillet(m, cote)) + '</span>');
      const detail = [b.lignes.slice(0, 3).join(' + '), b.depart ? fmtDate(b.depart) : ''].filter(Boolean).join(' · ');
      return row(nom + (detail ? '<br><small class="doux">' + esc(detail) + '</small>' : ''), (x.rembourse && !netsMission(m, r, x) ? '' : '− ') + (b.plafond ? 'au plus ' : '') + esc(euros(b.prix)) + (b.aConfirmer ? ' <span class="petit">à confirmer</span>' : '') + (b.tarif2026 ? ' <span class="petit rentaManque">Attention : tarif 2026</span>' : '') + (b.trajetAConfirmer ? ' <span class="petit rentaManque">trajet à confirmer</span>' : '') + (x.rembourse ? ' <span class="petit">remboursé</span>' : ''));
    };
    if (x.devis?.transports != null) {
      // Missions enchaînées : au même endroit, aucun transport à prévoir entre les deux.
      const surPlace = [['Aller', x.aller], ['Retour', x.retour]].filter(([, b]) => b?.liaison && b.prix === 0).map(([c, b]) => c + ' : sur place, aucun transport avec la ' + nomLiee(b.liaison));
      if (!detaille) L.push(row('Transports (devis)', '− ' + esc(euros(x.devis.transports))));
      if (surPlace.length) L.push('<div class="rentaNote">✅ ' + esc(surPlace.join(' · ')) + '</div>');
    } else L.push(transport('Aller', x.aller, 'aller'), transport('Retour', x.retour, 'retour'));
    if (!detaille && !x.rembourse && r.rembTransport && x.transports) L.push(row('↳ Couvert par le remboursement prévu', '+ ' + esc(euros(Math.min(r.rembTransport, x.transports))), 'sub'));
    L.push(row('− Cotisations (' + String(r.taux).replace('.', ',') + ' %)', '− ' + esc(euros(r.cotisations))));
    let couleur = x.net <= 0 ? 'ko' : x.borne === 'mieux' ? '' : rentableOk(x) ? 'ok' : 'ko';
    if (nets) {
      couleur = '';
      // 31/12/2026 (Laurent : présentation 2, « sépare avec péages et sans péage ») : un encadré par route.
      // Devis accepté avec péage à 0 € : la route sans péage est celle prévue, elle passe en premier.
      const prevuSans = !!(detaille && !(detaille.peage > 0) && nets.sans);
      const ordre = [['Avec péage', nets.avec], ['Sans péage', nets.sans]];
      for (const [titre, c] of prevuSans ? ordre.reverse() : ordre) {
        if (!c) continue;
        const e = c.estime, sans = titre === 'Sans péage';
        const carbDu = CALC.carburantACharge(m) || m.platform === 'DeliveryCar';
        const postes = [
          { type: 'transports', nom: 'Transports', v: e.transports, texte: e.transports == null ? etatBillet(m, 'aller') : euros(e.transports), note: (x.devis?.transports != null ? 'devis' : x.rembourse ? 'remboursé' : 'à ta charge') + (e.transportsIncomplets ? ' · incomplet' : '') },
          { type: 'peage', nom: 'Péage', v: e.peage, texte: e.peage == null ? 'inconnu' : euros(e.peage), note: sans ? 'aucun' : x.devis?.peage != null ? 'devis' : c.peage === 0 ? 'remboursé' : 'à ta charge' },
          { type: 'carburant', nom: 'Carburant', v: e.carburant, texte: e.carburant == null ? 'inconnu' : (x.devis?.carburant != null ? '' : '≈ ') + (e.carburantMin != null ? euros(e.carburantMin) + ' à ' : '') + euros(e.carburant), note: x.devis?.carburant != null ? 'devis' : carbDu ? 'à ta charge' : 'remboursé' },
          { type: 'cotisations', nom: 'Cotisations', v: r.cotisations, texte: euros(r.cotisations), note: 'à ta charge' }];
        const recettes = e.recettes ?? r.prestation, autres = Math.round((recettes - r.cotisations - e.total - e.net) * 100) / 100;
        if (autres > 0.01) postes.push({ type: 'autres', nom: 'Coût au km', v: autres, texte: euros(autres), note: 'à ta charge' });
        L.push(carteRoute(titre, (sans && prevuSans ? 'prévu au devis (péage 0 €) · ' : '') + Math.round(c.km) + ' km · ' + esc(duree(c.minutes / 60)), recettes, postes, { valeur: e.net, borne: e.borne, parHeure: e.parHeure }, c.interdit) +
          (e.recettes != null ? '' : '<div class="rentaApres">Après remboursements : ' + esc((PREFIXE_NET[c.borne] + euros(c.net)).trim()) + '</div>') +
          (c.interdit ? '<div class="rentaNote rentaManque">⚠️ MED n’accepte pas cette route sans péage (plus longue ou plus lente) : pénalités possibles.</div>' : ''));
      }
      L.push('<div class="rentaNote doux">Péage au tarif classe ' + CALC.classePeage(m.vehicle).classe + (CALC.classePeage(m.vehicle).incertain ? ' (taille de l’utilitaire non précisée)' : '') + '.' + (nets.sans ? '' : ' Route sans péage non trouvée.') + '</div>');
    } else L.push(row(x.borne === 'exact' ? 'Net' : 'Net ' + PREFIXE_NET[x.borne].trim(), esc(euros(x.net)), 'gras gros ' + couleur));
    if (!nets) L.push(row('Par heure', x.parHeure != null ? PREFIXE_NET[x.parHeureBorne] + esc(euros(x.parHeure)) + '/h <span class="petit">(' + (r.dureeEstimee ? '≈ ' : '') + esc(duree(x.heures)) + (x.dureesConnues ? ', trajets compris' : ', hors trajets') + ')</span>' : 'durée inconnue', 'gras ' + couleur));
    if (x.manquants.some(k => !['peage', 'carburant'].includes(k))) L.push('<div class="rentaNote">' + (x.rembourse && !nets ? 'Le net ne change pas : Hiflow rembourse les transports.' : esc(manqueTexte({ manquants: x.manquants.filter(k => !['peage', 'carburant'].includes(k)) })) + ' Touche « Visualisation des transports » pour chercher.') + '</div>');
    if (!nets) L.push(row('Frais non remboursés', esc(nonRembourseSimple(r, x).texte), 'gras'));
    L.push('<div class="rentaNote rentaRegle">ℹ️ ' + esc(CALC.reglesFrais(m)) + '</div>');
    return '<div id="rentaFiche">' + bk('bkRen ' + (couleur === 'ok' ? 'bkRenOk' : couleur === 'ko' ? 'bkRenKo' : ''), 'RENTABILITÉ', L.join('')) + '</div>';
  }
  // La fiche reste ouverte pendant la recherche : le ticket suit les prix trouvés.
  function majRentaFiche(missionKey) {
    const zone = document.getElementById('rentaFiche'), a = majRentaFiche.args;
    if (!zone || !a || missionTiming(a[0]).key !== missionKey) return;
    zone.outerHTML = blocRenta(...a);
  }
  function detail(m, depuis) {
    if (!m) return;
    arreterJonctionsAvant();
    stopGTFSTransports();
    const r = renta(m, depuis);
    const itin = a => a ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(a)}` : '';
    const frais = window.CPCalc.fraisRembourses(m);
    const dv = m.fees && m.fees.devis_numero ? { n: m.fees.devis_numero, total: m.fees.devis_total, accepte: m.fees.devis_accepte === 1 } : null;   // V95 : montants du devis Hiflow
    const lien = m.detail_url && /^https:\/\//.test(m.detail_url) ? m.detail_url : LIENS[m.platform];
    const ligne = (a, b) => { const t = String(a); const c = /^= /.test(t) ? 'net' : /^Rentabilit/.test(t) ? 'horaire' : /^[−-] /.test(t) ? 'neg' : /^(Prestation|\+)/.test(t) ? 'pos' : ''; return `<tr${c ? ' class="r-' + c + '"' : ''}><td>${esc(a)}</td><td>${b}</td></tr>`; };   // V146 : rangées colorées dans « Rentabilité estimée »
    $('feuilleContenu').innerHTML = `<div class="doux"><span class="etiq">${esc(PLATS[m.platform])}</span> <span class="verif">${esc(verifPast(m))}</span> n° ${esc(m.external_id)}${m.validation === 'non_validee' ? ' · lecture non validée : vérifie sur le site' : ''}${verifFiche(m) ? '<br>🕒 ' + esc(verifFiche(m)) : ''}</div>
      <h2 id="feuilleTitre" class="trajet" style="font-size:20px">${esc(trajet(m))}</h2>
      <div class="ficheprix">${blocPrix(m, m.fee != null ? '<b>' + esc(euros(m.fee)) + '</b> ' : '')}</div>${jusquauHtml(m)}${carburantRembourse(m)}
      ${(m.price_history || []).length ? bk('bkKm', 'PRIX', 'Premier prix : <b>' + esc(euros(m.price_history[0].de)) + '</b> · dernier prix : <b>' + esc(euros(m.price_history[m.price_history.length - 1].a)) + '</b>') : ''}
      ${devisAccepte(m) ? '<div style="background:#c9f2cf;color:#173;border-radius:8px;padding:6px 10px;margin:6px 0;font-weight:600">✅ Devis accepté</div>' : dv && !dv.accepte && m.kind !== 'acceptee' ? `<div style="background:#ffe8a3;color:#222;border-radius:8px;padding:6px 10px;margin:6px 0;font-weight:600">📝 Devis envoyé · n° ${esc(dv.n)} (envoyé, en attente)${dv.total != null ? ' · total ' + esc(euros(dv.total)) : ''}</div>` : ''}
      ${m.kind === 'acceptee' && m.status !== 'annulee' ? '<button id="btnRetirer" class="second" type="button">Masquer de l’Agenda</button>' : ''}
      ${lienDevis(m) ? `<a href="${esc(lienAppliHiflow() || lienDevis(m))}"${lienAppliHiflow() ? '' : ' target="_blank" rel="noopener"'} id="lienDevis" data-numero="${esc(m.external_id)}"><button style="width:100%;margin:4px 0 2px">📱 Faire le devis dans l’application Hiflow</button></a><p class="doux" style="margin:0 0 8px">Mission n° <b>${esc(m.external_id)}</b> (copié en touchant le bouton) · ${esc(trajet(m))}</p>` : ''}
      ${bk('bkLieu', 'LIEUX', `<div>📍 <b>Départ</b> : ${esc(adresse(m, 'origin'))}</div><div id="gpsO">${mentionGps(m, 'origin')}</div>${(m.origin_address || m.from_city) ? `<a href="${esc(itin(adrNet(m.origin_address) || m.from_city + (G.departementMission(m, 'origin') ? ' ' + G.departementMission(m, 'origin') : '')))}" target="_blank" rel="noopener">Itinéraire vers le départ${m.origin_address ? '' : ' (ville)'}</a>` : ''}<div style="margin-top:1.5em">🏁 <b>Arrivée</b> : ${esc(adresse(m, 'destination'))}</div><div id="gpsD">${mentionGps(m, 'destination')}</div>${(m.destination_address || m.to_city) ? `<a href="${esc(itin(adrNet(m.destination_address) || m.to_city + (G.departementMission(m, 'destination') ? ' ' + G.departementMission(m, 'destination') : '')))}" target="_blank" rel="noopener">Itinéraire vers l’arrivée${m.destination_address ? '' : ' (ville)'}</a>` : ''}`)}
      ${m.kind === 'acceptee' ? agendaDateBlocks(m) : bkDates(m, arriveeTxt(m))}
      ${vehHtml(m)}${repriseHtml(m)}${compHtml(m)}
      ${blocKm(m, false)}
      <button id="btnVol" class="btnVert" type="button" aria-label="Visualisation trajet voiture">🚗 Visualisation trajet voiture</button>
      <button id="btnTransportsMission" class="second" type="button" style="width:100%;margin-top:8px;background:#cdeaff;color:#123d72;border:1px solid #70b7eb;font-weight:600" aria-label="Visualisation des transports aller, jonction mission et retour">🚌 Visualisation des transports<span style="display:block;font-size:.9em;font-weight:500;margin-top:3px">Aller / Jonction mission / Retour</span></button>
      ${mailBloc(m)}
      ${(majRentaFiche.args = [m, r, frais, dv, depuis], chercherRoutes(m), setTimeout(() => chercherBillets(m, depuis), 0), blocRenta(m, r, frais, dv, depuis))}
      ${m.kind === 'acceptee' ? blocHistorique(m) : ''}
      ${m.status === 'annulee' || m.status === 'terminee' || (m.kind === 'acceptee' && missionPassee(m)) ? '' : (() => { const suites = blocRetours(m); return (suites ? detail.htmlDomicile : '') + blocAvants(m) + suites; })()}
      ${m.vehicle && /[ée]lectri|\bev\b|\bbev\b/i.test(String(m.vehicle.energy || '')) ? `<div class="carte"><b>🔌 Véhicule électrique : calculer la charge</b><p class="doux" style="margin:4px 0">Le prix et le temps de charge dépendent de la voiture, de la borne et de l’itinéraire : ces sites les calculent (l’appli ne les connaît pas).</p><span class="liensTr"><a href="https://abetterrouteplanner.com/">⚡ A Better Routeplanner</a><a href="https://fr.chargemap.com/">🗺️ Chargemap (bornes et prix)</a>${(m.origin_address || m.from_city) && (m.destination_address || m.to_city) ? `<a href="${esc('https://www.google.com/maps/dir/?api=1&origin=' + encodeURIComponent(m.origin_address || m.from_city + ' ' + (m.from_department || '')) + '&destination=' + encodeURIComponent(m.destination_address || m.to_city + ' ' + (m.to_department || '')))}">📍 Itinéraire Google Maps</a>` : ''}</span></div>` : ''}
      ${m.platform === 'Hiflow' && lienAppliHiflow() ? `<a href="${esc(lienAppliHiflow())}" class="lienAppli" data-numero="${esc(m.external_id)}"><button style="width:100%;margin-top:6px">📱 Ouvrir l’application Hiflow</button></a>` : (lienAppliAutre(m.platform, lien) ? `<a href="${esc(lienAppliAutre(m.platform, lien))}"><button style="width:100%;margin-top:6px">📱 Ouvrir l’application ${esc(PLATS[m.platform])}</button></a>` : `<a href="${esc(lien)}" target="_blank" rel="noopener"><button style="width:100%;margin-top:6px">Ouvrir sur ${esc(PLATS[m.platform])}</button></a>`)}`;
    for (const a of document.querySelectorAll('#feuilleContenu [data-numero]')) a.addEventListener('click', () => { try { navigator.clipboard && navigator.clipboard.writeText(a.dataset.numero).then(() => toast('N° ' + a.dataset.numero + ' copié : colle-le dans la recherche de l’application Hiflow'), () => {}); } catch (_) {} });
    for (const b of document.querySelectorAll('#feuilleContenu [data-suite]')) b.addEventListener('click', () => { const z = etat.missions.find(x => x.platform === m.platform && String(x.external_id) === b.dataset.suite); if (z) detail(z); });
    $('feuille').hidden = false;
    const lectureBoite = $('feuille').querySelector('.feuilleBoite');
    // La liste utilise son propre ancrage ; la fiche garde l'ancrage natif du navigateur.
    lectureBoite.style.overflowAnchor = 'auto';
    lectureBoite.scrollTop = 0;
    brancherAvants();
    if(document.getElementById('missionsAvant'))actualiserAvantsSansPeage(m).catch(()=>{});
    const suivants = detail.retours || [], dest = G.coordonnees(m, 'destination');
    for (const b of document.querySelectorAll('[data-retour]')) b.onclick = () => detail(suivants[Number(b.dataset.retour)].mission, dest);
    for (const b of document.querySelectorAll('[data-jonction]')) b.onclick = () => rechercherJonction(b.dataset.jonction);
    { const bv = $('btnVol'); if (bv) bv.onclick = () => { try { const g = document.querySelector('[data-rmode="voiture"]'); if (g) { g.scrollIntoView({ block: 'center' }); g.click(); return; } } catch (_) {} popupVol(m); }; }
    { const bt = $('btnTransportsMission'); if (bt) bt.onclick = (event) => {
      // 28/12/2026 : appui sur le grand bouton = fiche transport habituelle ; un panneau qui vise une autre jonction est reconstruit.
      if (event?.isTrusted === true) delete bt.dataset.jonctionVers;
      const autreCible = $('cpTransportMissionDetails');
      if (autreCible && (autreCible.dataset.jonctionVers || '') !== (bt.dataset.jonctionVers || '')) {
        stopGTFSTransports();
        autreCible.remove();
        bt.cpRefreshHub = null;
        delete bt.dataset.transportRefreshAt; delete bt.dataset.transportRefreshLabel; delete bt.dataset.transportMissedAt;
      }
      const navigationVolontaire = event?.isTrusted === true;
      const existing = $('cpTransportMissionDetails');
      if (existing) {
        if (!existing.hidden && !(navigationVolontaire && existing.dataset.cpSessionStopped === 'true')) {
          if (navigationVolontaire) {
            existing.style.display = '';
            existing.scrollIntoView({behavior:'smooth',block:'start'});
          }
          return;
        }
        stopGTFSTransports();
        existing.remove();
      }
      const panel = document.createElement('section');
      panel.id = 'cpTransportMissionDetails';
      // 28/12/2026 : jonction demandée depuis une carte « Retour domicile » (résultats sous la carte, rien d'autre).
      const cibleJonction = bt.dataset.jonctionVers ? (detail.retours || []).map(x => x.mission).find(c => RT.cle(c) === bt.dataset.jonctionVers) || null : null;
      if (cibleJonction) panel.dataset.jonctionVers = bt.dataset.jonctionVers;
      panel.className = 'bk bkC bkTr' + (cibleJonction ? ' cp-jonction-seule' : '');
      panel.style.marginTop = '10px';
      panel.setAttribute('role', 'region');
      panel.setAttribute('aria-label', 'Détails des transports de la mission');
      panel.innerHTML = '<div class="bkt">🚌 TRANSPORTS DE LA MISSION</div><p class="doux" role="status">Chargement des informations de transport…</p>';
      // Compact comparison cards for regional options; keep existing detailed legs below.
      const showRegionalChoices = (host, ranked, heading) => {
        if (!ranked.length) return;
        host.setAttribute('data-transport-cards','true');
        const evidence=document.createElement('details');evidence.className='cp-transport-evidence';
        const evidenceTitle=document.createElement('summary');evidenceTitle.textContent='Informations de la source';evidence.appendChild(evidenceTitle);
        for(const node of Array.from(host.childNodes))evidence.appendChild(node);
        const title = document.createElement('h4');
        title.textContent = heading;
        host.appendChild(title);
        const grid = document.createElement('div');
        grid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:10px;margin:10px 0';
        for (const choice of ranked.slice(0, 3)) {
          const journey = choice.journey || {};
          const card = document.createElement('details');
          card.style.cssText = 'padding:12px;border:1px solid #94a3b8;border-radius:12px;line-height:1.5;min-width:0';
          const summary = document.createElement('summary');
          summary.style.cursor = 'pointer';
          const name = document.createElement('strong');
          name.style.display = 'block';
          name.textContent = choice.label === 'Moins cher' && !Number.isFinite(journey.priceEUR) ? 'Tarif inconnu' : choice.label;
          const facts = document.createElement('span');
          facts.textContent = (Number.isFinite(journey.durationMinutes) ? dureeHM(journey.durationMinutes) : 'Durée inconnue') + ' · ' +
            (Number.isFinite(journey.priceEUR) ? journey.priceEUR.toFixed(2).replace('.', ',') + ' €' : 'Tarif non vérifié');
          const times = document.createElement('span');
          times.style.display = 'block';
          const clock = value => {
            const ms = typeof value === 'number' ? value : Date.parse(value);
            return Number.isFinite(ms) ? new Intl.DateTimeFormat('fr-FR', {hour:'2-digit',minute:'2-digit',timeZone:'Europe/Paris'}).format(new Date(ms)) : null;
          };
          const departure = clock(journey.departure), arrival = clock(journey.arrival);
          times.textContent = departure && arrival ? departure + ' → ' + arrival : 'Horaires non disponibles';
          const legs = document.createElement('small');
          legs.style.display = 'block';
          legs.textContent = Array.isArray(journey.legs) && journey.legs.length ?
            journey.legs.map(leg => [leg.line || leg.provider, leg.from && leg.to ? leg.from + ' → ' + leg.to : ''].filter(Boolean).join(' ')).join(' · ') :
            'Étapes non disponibles';
          const warning = document.createElement('small');
          warning.style.display = 'block';
          warning.textContent = 'Transport non confirmé';
          summary.append(name, times, facts, legs, warning);
          card.appendChild(summary);
          const detail = document.createElement('div');
          const intro = document.createElement('p');
          intro.textContent = 'Étapes théoriques · horaires et circulation à vérifier avant de partir.';
          detail.appendChild(intro);
          const steps = Array.isArray(journey.legs) ? journey.legs : [];
          if (steps.length) {
            const list = document.createElement('ol');
            for (const leg of steps) {
              const step = document.createElement('li');
              window.CPEtapeStyle && window.CPEtapeStyle(step, leg.line || leg.provider);
              const line = document.createElement('strong');
              line.textContent = [leg.line || leg.provider || 'Transport', leg.from && leg.to ? leg.from + ' → ' + leg.to : ''].filter(Boolean).join(' · ');
              step.appendChild(line);
              const fromTime = clock(leg.departure), toTime = clock(leg.arrival);
              if (fromTime || toTime) {
                const schedule = document.createElement('div');
                schedule.textContent = (fromTime || '?') + ' → ' + (toTime || '?');
                step.appendChild(schedule);
              }
              for (const stop of [leg.from, leg.to]) {
                if (typeof stop !== 'string' || !stop.trim()) continue;
                const link = document.createElement('a');
                link.href = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(stop);
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                link.textContent = '📍 Rechercher arrêt : ' + stop;
                link.style.display = 'block';
                step.appendChild(link);
              }
              list.appendChild(step);
            }
            detail.appendChild(list);
          } else {
            const missing = document.createElement('p');
            missing.textContent = 'Détail des arrêts indisponible pour cet itinéraire.';
            detail.appendChild(missing);
          }
          const caution = document.createElement('small');
          caution.textContent = 'Les liens cartographiques recherchent le nom de l’arrêt : position exacte non vérifiée.';
          detail.appendChild(caution);
          card.appendChild(detail);
          grid.appendChild(card);
        }
        host.appendChild(grid);
        host.appendChild(evidence);
      };
      const ancre = cibleJonction && [...document.querySelectorAll('[data-jonction-bloc]')].find(x => x.dataset.jonctionBloc === bt.dataset.jonctionVers);
      bt.insertAdjacentElement('afterend', panel);
      if (ancre) ancre.insertAdjacentElement('afterend', panel);   // jonction : résultats sous la carte choisie
      bt.setAttribute('aria-controls', panel.id);
      bt.setAttribute('aria-expanded', 'true');
      try {
      // Use the same confirmed Hiflow schedule as the mission header; read only.
      const timing = missionTiming(m);
      const transportPickup = timing.pickup;
      const transportPlanKey = timing.key;
      const transportPlannedReturn = timing.planned;
      const transportFinish = RT.fin(missionForPlanning(m));
      // Heure annoncée sur un seul jour : on part de la fin du créneau (prudent). Créneau sans heure (journée entière) ou sur
      // plusieurs jours : de l'heure retenue pour la proposition, sinon la jonction partirait de 23:59 (28/12/2026).
      const jourDeParis = t => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' }).format(new Date(t));
      const livraisonRetour = bt.dataset.jonctionVers && detail.finRetours?.t && transportFinish && (detail.finRetours.estimee || jourDeParis(detail.finRetours.t) !== jourDeParis(transportFinish.t)) ? new Date(detail.finRetours.t).toISOString() : null;
      const transportDelivery = transportPlannedReturn || livraisonRetour ||
        (transportFinish ? new Date(transportFinish.t).toISOString() : null);
      const home = etat.reglages && (etat.reglages.domicile_adresse ||
        etat.reglages.adresse_domicile || etat.reglages.domicile_ville);
      const locationText = (address, city, department) => {
        const a = String(address || '').replace(/\\+(?=['’])/g, '').trim(), c = String(city || '').trim();
        if (!a) return [c, department].filter(Boolean).join(', ');
        return c && !a.toLocaleLowerCase('fr').includes(c.toLocaleLowerCase('fr')) ?
          [a, c, department].filter(Boolean).join(', ') : a;
      };
      const from = locationText(m.origin_address || m.from_address, m.from_city, G.departementMission(m, 'origin'));
      const to = locationText(m.destination_address || m.to_address, m.to_city, G.departementMission(m, 'destination'));
      const directions = (a, b, when) => {
        if (!a || !b) return '<span class="doux">Adresse manquante — trajet non calculable.</span>';
        const base = 'https://www.google.com/maps/dir/?api=1&origin=' +
          encodeURIComponent(a) + '&destination=' + encodeURIComponent(b);
        const link = (mode, label) => '<a href="' + esc(base + '&travelmode=' + mode) +
          '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
        const transitExtra = '<a href="' + esc('https://www.sncf-connect.com/app/home/search' ) +
          '" target="_blank" rel="noopener noreferrer">🚆 SNCF Connect</a>' +
          '<a href="https://www.flixbus.fr/" target="_blank" rel="noopener noreferrer">🚌 FlixBus</a>' +
          (Date.now() < Date.parse('2027-01-07T00:00:00+01:00') ? '<a href="https://www.blablacar.fr/bus" target="_blank" rel="noopener noreferrer">🚌 BlaBlaCar Bus</a>' : '');
        return '<div class="liensTr">' +
          link('transit', '🚌 Bus / train') +
          transitExtra +
          link('walking', '🚶 Marche') +
          link('bicycling', '🚲 Vélo (repère trottinette, à vérifier)') +
          '</div>' +
          (when ? '<div class="doux">Heure de référence : ' + esc(formatParis(when)) +
          ' · sélectionner la date et l’heure exactes dans le calculateur externe.</div>' : '');
      };
      // Moteur régional : coordonnées et fournisseur existant, ou endpoint explicitement configuré.
      // Ne jamais transformer une recherche externe en trajet prétendument confirmé.
      const regionalEngineReady = !!(window.CPRegionalRouting &&
        typeof window.CPRegionalRouting.plan === 'function');
      // A configured endpoint has priority; the public M provider is geographically gated.
      const regionalEndpointConfigured = !!(window.CP_REGIONAL_ROUTING_ENDPOINT &&
        /^https:\/\/[^\s/]+/i.test(String(window.CP_REGIONAL_ROUTING_ENDPOINT)));
      const regionalPointsReady = (from,to) => regionalEndpointConfigured ||
        !!(window.CPRegionalRouting?.supportsPublic && window.CPRegionalRouting.supportsPublic(from,to));
      const regionalProviderReady = regionalEndpointConfigured ||
        typeof window.CPRegionalRouting?.supportsPublic === 'function';
      const y51FeedStatus = 'Source horaire Y51 non chargée dans cette fiche : départs non confirmés.';
      const y51ServiceDay = (() => {
        const d = new Date(transportDelivery || m.delivery_start || '');
        if (!Number.isFinite(d.getTime())) return '';
        const parts = new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit'
        }).formatToParts(d);
        const val = type => parts.find(x => x.type === type)?.value || '';
        return val('year') + '-' + val('month') + '-' + val('day');
      })();
      const y51WorksWarning = y51ServiceDay >= '2026-09-14' && y51ServiceDay <= '2026-12-18' ?
        '⚠️ Travaux rive est du lac du 14 septembre au 18 décembre 2026 : certains départs matinaux Y51 sont avancés de 15 min (05h40, 06h10 et 06h20 au départ d’Albertville notamment). Les autres horaires, dont un éventuel 11h48 à École Saint-François, ne doivent pas être déduits de cette mesure. Vérifier la fiche officielle et le suivi temps réel.' :
        'Vérifier la fiche horaire officielle en vigueur et les éventuelles perturbations.';
      const y51OfficialPdf = 'https://www.mobilites-arlysere.fr/wp-content/uploads/2026/07/FHY51-sept-dec-2026.pdf';
      const y51DayOfWeek = y51ServiceDay ?
        new Date(y51ServiceDay + 'T12:00:00Z').getUTCDay() : -1;
      const y51Weekday = y51DayOfWeek >= 1 && y51DayOfWeek <= 5;
      // Les jours fériés français ne peuvent pas être assimilés aux services du lundi au vendredi.
      const y51FrenchHolidays = new Set(['2026-11-01', '2026-11-11', '2026-12-25']);
      const y51Holiday = y51FrenchHolidays.has(y51ServiceDay);
      const y51ScheduleApplies = y51ServiceDay >= '2026-09-01' &&
        y51ServiceDay <= '2026-12-31' && y51Weekday && !y51Holiday;
      const y51Indicative = y51ScheduleApplies ?
        'Grille officielle septembre–décembre 2026, page 2 : École Saint-François, direction Annecy, 11 h 48 (lundi à vendredi). ' +
        'Se présenter au moins 5 min avant, soit 11 h 43. Horaires théoriques : perturbations possibles, marche et circulation non vérifiées.' :
        (y51Holiday ? 'Jour férié : le service du lundi au vendredi ne peut pas être présumé. ' : '') +
        'Le service de 11 h 48 à École Saint-François n’est pas validé pour cette date et ce type de jour. Vérifier la grille applicable.';
      const y51WalkingWindow = (() => {
        if (!y51ScheduleApplies) return '';
        const end = new Date(transportDelivery || '');
        if (!Number.isFinite(end.getTime())) return 'Heure de fin de livraison absente : temps d’approche impossible à calculer.';
        const parts = new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
        }).formatToParts(end);
        const minute = type => Number(parts.find(x => x.type === type)?.value || 0);
        const available = 11 * 60 + 43 - (minute('hour') * 60 + minute('minute'));
        return available <= 0 ?
          '⚠️ Arrivée recommandée à l’arrêt (11 h 43) déjà dépassée à la livraison.' :
          'Temps théorique entre livraison et arrivée recommandée à l’arrêt (11 h 43) : ' +
          available + ' min. Durée de marche exacte non mesurée ; transport non confirmé — vérifiez vous-même.';
      })();
      const y51SummerReference = y51ServiceDay >= '2026-07-04' && y51ServiceDay <= '2026-08-31' ?
        'Grille officielle été 2026 : École Saint-François → Annecy à 11 h 47 du lundi au vendredi (hors jours fériés). ' +
        'Horaire théorique historique de cette période uniquement ; aucune confirmation temps réel.' :
        'La grille été 2026 ne doit pas être utilisée pour cette date : consulter la grille 2026–2027.';
      const y51CheckDate = y51ServiceDay ?
        'Date de service à vérifier : ' + y51ServiceDay + ' (heure locale Europe/Paris).' :
        'Date de livraison absente : impossible de choisir le bon calendrier de circulation.';
      const endTime = Date.parse(transportDelivery || ''); // Une heure de début de livraison n'est pas une heure de fin.
      const missionsPlanifiees = planningMissions();
      const previousMission = previousAcceptedMission(m, missionsPlanifiees);
      const previousFinish = previousMission ? RT.fin(missionForPlanning(previousMission)) : null;
      const next = cibleJonction ? missionForPlanning(cibleJonction) : Number.isFinite(endTime) ? missionsPlanifiees
        .filter(x => x && RT.cle(x) !== RT.cle(m) && (x.kind === 'acceptee' || x.status === 'acceptee') &&
          !['annulee', 'cancelled', 'canceled', 'refusee', 'terminee', 'completed'].includes(String(x.status || '').toLowerCase()) &&
          Number.isFinite(Date.parse(x.pickup_start || '')) &&
          Date.parse(x.pickup_start) > endTime)
        .sort((a,b) => Date.parse(a.pickup_start) - Date.parse(b.pickup_start))[0] : null;
      const formatParis = value => {
        if (value === null || value === undefined || value === '') return 'heure non renseignée';
        const date = new Date(value);
        return Number.isFinite(date.getTime()) ?
          new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris',
            day: '2-digit', month: '2-digit', year: 'numeric',
            hour: '2-digit', minute: '2-digit' }).format(date) : 'heure non renseignée';
      };
      const nextGapMin = next ? Math.floor((Date.parse(next.pickup_start) - endTime) / 60000) : null;
      // 28/11/2026 (Laurent : « pour la marge on peut mettre 5 minutes avant le début de mission au lieu de 15,
      // sur toutes les missions ») : plancher général abaissé de 15 à 5 min (voir aussi marginFor() dans
      // transport-mission-hub.js, qui applique désormais ce même plancher de 5 min sans condition).
      const securityMarginMin = 5;
      // Suivi GPS : les départs ne peuvent pas être antérieurs à l'heure actuelle (arrondie aux 5 min) une fois l'arrivée détectée.
      const suiviPlancherMs = timing.gps ? Math.ceil(Date.now() / 300000) * 300000 : 0;
      const plancher = iso => suiviPlancherMs && iso && Date.parse(iso) < suiviPlancherMs ? new Date(suiviPlancherMs).toISOString() : iso;
      const pickupDate = Number.isFinite(Date.parse(transportPickup || '')) ? transportPickup : null;
      const deliveryDate = Number.isFinite(Date.parse(transportDelivery || '')) ?
        transportDelivery : null;
      // Fenêtres de la mission : prise en charge (début–fin) et livraison (début–fin) ; marge de sécurité ajoutée.
      const orig = (timing && timing.original) || m, okT = v => Number.isFinite(Date.parse(v || ''));
      // Début de livraison cohérent : on ne peut pas livrer avant la prise en charge (plus la durée du trajet si elle est connue) ;
      // une plateforme qui annonce une arrivée « dès » une date antérieure au départ est ramenée au départ.
      const deliveryStartFloor = (() => { const d = Date.parse(orig.delivery_start || ''), p = Date.parse(orig.pickup_start || ''); if (!Number.isFinite(d)) return null;
        if (!Number.isFinite(p)) return d; const h = Number(orig.duree_h || m.duree_h); const floor = p + (Number.isFinite(h) && h > 0 && h < 24 ? h * 3600000 : 0); return Math.max(d, floor); })();
      const deliveryStartIso = !transportPlannedReturn && deliveryStartFloor !== null && okT(orig.delivery_end) && Date.parse(orig.delivery_end) > deliveryStartFloor ? new Date(deliveryStartFloor + securityMarginMin * 60000).toISOString() : null;
      const deliveryEndMs = deliveryStartIso ? Date.parse(orig.delivery_end) + securityMarginMin * 60000 : null;
      const connectionBudgetMin = nextGapMin == null ? null : nextGapMin - securityMarginMin;
      const connectionStatus = nextGapMin == null ? '' :
        connectionBudgetMin < 0 ?
          '⚠️ Jonction non réalisable avec une marge minimale de 5 min, même sans trajet d’approche.' :
          'Temps maximum théorique pour transport et approche : ' +
          connectionBudgetMin + ' min, après réservation d’une marge minimale de 5 min. ' +
          'Transport non confirmé — vérifiez vous-même.';
      const nextOrigin = next && locationText(next.origin_address || next.from_address,
        next.from_city, G.departementMission(next, 'origin'));
      panel.innerHTML = '<div class="bkt">🚌 TRANSPORTS DE LA MISSION</div>' +
        '<details id="cpSibraFareReference" class="doux" style="margin:8px 0"><summary>Tarifs et abonnement SIBRA — secteur Annecy</summary>' +
        '<p>Repères consultés le 31/10/2026 : 1 voyage à 2,50 € à bord ou 2,00 € en achat digital / rechargement (support éventuel en supplément). ' +
        'Ce sont des prix de titres, pas le prix total de cet itinéraire. ' +
        '<a href="https://www.sibra.fr/voyages-occasionnels/" target="_blank" rel="noopener noreferrer">Titres et conditions actuels</a> · ' +
        '<a href="https://www.sibra.fr/app/uploads/2026/07/Reglement_BUS_CARS_CGV_01072026_3.pdf" target="_blank" rel="noopener noreferrer">Barème officiel, pages 4 et 6</a>.</p>' +
        '<p>Un abonnement SIBRA personnel valide évite un billet supplémentaire sur les portions éligibles. ' +
        'Les lignes régionales Y21, Y22, Y51, Y62, Y63 et 272 acceptent les titres SIBRA pour les trajets dans le Grand Annecy (hors SMS). ' +
        'Des arrêts supplémentaires Y21/Y22 sont précisés dans le règlement. Ne pas étendre cette couverture à toute la ligne. ' +
        '<a href="https://www.sibra.fr/voyages-reguliers/" target="_blank" rel="noopener noreferrer">Périmètre et abonnements</a>. ' +
        'Renseignez les dates de votre abonnement ci-dessous. Sur Y51, seules les portions reconnues d’Annecy à Duingt Église peuvent être incluses ; les autres portions régionales restent à vérifier.</p></details>' +
        // Anciens blocs de recherche manuelle (liens Google Maps, SNCF Connect, FlixBus, BlaBlaCar, texte « moteur régional ») supprimés :
        // les cartes classées du hub donnent les trajets automatiquement. Seuls restent les tarifs/abonnement SIBRA et le champ « Livraison prévue ».
        '';
      let sibraPassControls = null;
      if (window.CPSibraPass?.mountControls) {
        let passStorage = null;
        try { passStorage = window.CPAccount?.storage; } catch (_) {}
        sibraPassControls = window.CPSibraPass.mountControls(panel.querySelector('#cpSibraFareReference'), {
          storage: passStorage, onChange: () => gtfsAgendaSession?.refreshFares?.()
        });
      }
      const planningBox = document.createElement('div');
      planningBox.className = 'doux';
      planningBox.style.marginTop = '10px';
      const planningLabel = document.createElement('label');
      planningLabel.textContent = 'Livraison prévue pour préparer le retour (heure de Paris)';
      const planningInput = document.createElement('input');
      planningInput.type = 'datetime-local';
      planningInput.required = true;
      planningInput.id = 'cpTransportPlannedReturn';
      planningLabel.htmlFor = planningInput.id;
      const planningButton = document.createElement('button');
      planningButton.type = 'button';
      planningButton.className = 'second';
      planningButton.textContent = 'Calculer avec cette livraison prévue';
      const planningStatus = document.createElement('p');
      planningStatus.setAttribute('role','status');
      planningStatus.setAttribute('aria-live','polite');
      planningStatus.dataset.planningFeedback = 'true';
      planningStatus.textContent = timing.gps ?
        '📍 Arrivée détectée par GPS à ' + formatParis(timing.gps.arrivee) + ' : retour et jonction calculés à partir de ' + formatParis(transportPlannedReturn) + ' (marge de 15 min pour les démarches). Mise à jour automatique avec l’heure qui passe.' : transportPlannedReturn ?
        'Livraison prévue prise en compte : ' + formatParis(transportPlannedReturn) +
        '. Agenda et recherches utilisent cet horaire. Les résultats disponibles apparaissent ci-dessous ; un trajet non raccordé ne peut pas être calculé.' :
        'Indique la date et l’heure prévues de livraison pour recalculer. La date limite reste inchangée. Ce choix est conservé sur cet appareil.';
      planningBox.appendChild(planningLabel);
      planningBox.appendChild(planningInput);
      planningBox.appendChild(planningButton);
      planningBox.appendChild(planningStatus);
      // V303 : si le GPS n'a rien détecté (iPhone, application fermée, GPS coupé…), on peut annoncer soi-même l'arrivée : même effet que la détection GPS (retour recalculé à partir de maintenant + 15 min).
      if (!timing.gps && m && m.kind === 'acceptee' && m.platform && m.external_id != null && typeof suiviArrivee === 'function') {
        const bArr = document.createElement('button'); bArr.type = 'button'; bArr.className = 'btn'; bArr.dataset.arriveeManuelle = 'true'; bArr.textContent = '📍 Je suis arrivé à la livraison';
        bArr.onclick = () => suiviArrivee(m, { key: transportPlanKey }, Date.now());
        planningBox.appendChild(bArr);
      }
      refreshPlanValue();
      function refreshPlanValue() {
        if (!transportPlannedReturn) return;
        const p = Object.fromEntries(new Intl.DateTimeFormat('sv-SE', {
          timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit',
          hour:'2-digit',minute:'2-digit',hourCycle:'h23'
        }).formatToParts(new Date(transportPlannedReturn)).map(part => [part.type,part.value]));
        planningInput.value = p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute;
      }
      const planningError = message => {
        planningStatus.textContent = message;
        planningStatus.setAttribute('role','alert');
        planningInput.focus();
        planningStatus.scrollIntoView({behavior:'smooth',block:'nearest'});
      };
      planningButton.onclick = () => {
        const chosen = transportParisDate(planningInput.value);
        if (!chosen || !m.platform || m.external_id == null ||
            !Number.isFinite(Date.parse(transportPickup || '')) ||
            Date.parse(chosen) < Date.parse(transportPickup)) {
          planningError('Indiquer une date et une heure valides après la prise en charge. Une heure ambiguë au changement d’heure doit être évitée.');
          return;
        }
        if (timing.deadline && Number.isFinite(Date.parse(timing.deadline)) &&
            Date.parse(chosen) > Date.parse(timing.deadline)) {
          planningError('Cette livraison prévue dépasse la date limite de la plateforme.');
          return;
        }
        if (transportReturnPlans.size >= 64) transportReturnPlans.delete(transportReturnPlans.keys().next().value);
        transportReturnPlans.set(transportPlanKey,chosen);
        if(transportCacheKey())saveTransportViews(transportCacheKey()+':plans',transportPlanKey,chosen);
        etat.planResultat = null;
        planningButton.disabled = true;
        planningStatus.textContent = 'Livraison prévue prise en compte. Actualisation des informations…';
        try {
          if (etat.onglet === 'agenda') vueAgenda();
          // Rebuild the visible mission header too, rather than clicking its old button.
          detail(timing.original, depuis);
          const updatedButton = $('btnTransportsMission');
          if (!updatedButton) throw new Error('Bouton transports indisponible');
          updatedButton.dataset.transportRefreshAt = String(Date.now());
          updatedButton.dataset.transportRefreshLabel=next?'Jonction':'Retour';
          updatedButton.click();
          const feedback = $('cpTransportMissionDetails')?.querySelector('[data-planning-feedback]');
          if (feedback) feedback.scrollIntoView({behavior:'smooth',block:'center'});
          toast('Livraison prévue prise en compte : ' + formatParis(chosen));
        } catch (_) {
          planningButton.disabled = false;
          planningError('Livraison prévue retenue, mais affichage non actualisé. Ferme puis rouvre la fiche pour réessayer.');
          toast('Affichage des transports non actualisé. Ferme puis rouvre la fiche.');
        }
      };
      panel.appendChild(planningBox);
      // Contexte chronologique : afficher les missions qui encadrent la mission ouverte.
      // Seule la mission suivante alimente la jonction automatique ; la précédente reste informative.
      if (previousMission || next) {
        const neighbours = document.createElement('div');
        neighbours.className = 'doux cp-transport-neighbours';
        neighbours.setAttribute('aria-label', 'Missions précédente et suivante');
        const neighbourLine = (label, mission, when, estimated) => {
          if (!mission) return;
          const line = document.createElement('p');
          const originText = locationText(mission.origin_address || mission.from_address, mission.from_city, G.departementMission(mission, 'origin'));
          const destinationText = locationText(mission.destination_address || mission.to_address, mission.to_city, G.departementMission(mission, 'destination'));
          line.textContent = label + ' · ' + (originText || 'Départ non renseigné') + ' → ' + (destinationText || 'Arrivée non renseignée') +
            ' · ' + (when ? formatParis(when) : 'horaire non renseigné') + (estimated ? ' (estimée)' : '');
          neighbours.appendChild(line);
        };
        neighbourLine('Mission précédente', previousMission, previousFinish?.t, previousFinish?.estimee);
        neighbourLine(cibleJonction ? 'Mission retour domicile' : 'Mission suivante', next, next?.pickup_start, false);
        panel.appendChild(neighbours);
      }
      // Suivi GPS : à l'arrivée détectée, puis toutes les 10 min, les transports sont recalculés à partir de l'heure réelle (les départs passés disparaissent).
      {
        const suivreHorloge = () => {
          if (!panel.isConnected) return false;
          etat.planResultat = null;
          try {
            if (etat.onglet === 'agenda') vueAgenda();
            detail(timing.original, depuis);
            const b = $('btnTransportsMission');
            if (b) { b.dataset.transportRefreshAt = String(Date.now()); b.dataset.transportRefreshLabel=next?'Jonction':'Retour'; b.click(); }
          } catch (_) {}
          return true;
        };
        const surArrivee = ev => { if (!panel.isConnected) { document.removeEventListener('cp-arrivee', surArrivee); return; } if (ev.detail && ev.detail.key === transportPlanKey) { document.removeEventListener('cp-arrivee', surArrivee); suivreHorloge(); } };
        if (typeof document.addEventListener === 'function') document.addEventListener('cp-arrivee', surArrivee);
        // Mission en cours (de 2 h avant la prise en charge jusqu'à 6 h après la livraison prévue) ou arrivée détectée : le parcours est actualisé toutes les 10 min (trajet aller, jonction, retour).
        // 22/11/2026 (Laurent : « Y51 après 13h01 s'affiche puis se fige puis disparaît ») : ce rafraîchissement
        // relance un rendu complet de la fiche (detail()) PUIS toute la recherche transport (clic simulé sur
        // btnTransportsMission) — un recalcul lourd, pas un simple filtrage des départs passés. Avec la fenêtre
        // large (2 h avant → 6 h après livraison + 48 h de marge), cela se déclenchait pour toute mission du jour
        // simplement consultée, même sans suivi GPS réel : blocage visible, et une deuxième recherche qui peut
        // légitimement retrouver un résultat différent de la première (ordre/état async non garanti identique).
        // Restreint maintenant au suivi GPS réellement actif (timing.gps) — cas où « retirer les départs déjà
        // passés » a un sens concret — et non à une simple consultation de mission à venir.
        {
          const enCours = () => !!timing.gps;
          if (enCours()) {
            const iv = setInterval(() => {
              if (!panel.isConnected) { clearInterval(iv); return; }
              if (document.hidden || !enCours()) return;
              const a = document.activeElement; if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;   // ne pas interrompre une saisie
              clearInterval(iv); suivreHorloge();
            }, 10 * 60000);
          }
        }
      }
      // Allow an explicit fresh check when mobile connectivity has recovered.
      // Reopen the existing transport panel so all date-scoped searches are rerun.
      const refreshTransport = document.createElement('button');
      refreshTransport.type = 'button';
      refreshTransport.className = 'second';
      refreshTransport.textContent = '🔄 Actualiser maintenant';
      refreshTransport.setAttribute('aria-label', 'Actualiser maintenant les transports de cette mission');
      refreshTransport.classList.add('cp-transport-refresh');
      const reopenTransport = () => {
        if (!panel.isConnected) return;
        // Explicit user refresh must bypass browser HTTP caches for day JSON.
        // The timestamp is scoped to this panel only; mission sync is untouched.
        bt.dataset.transportRefreshAt = String(Date.now());
        stopGTFSTransports();
        panel.remove();
        bt.setAttribute('aria-expanded', 'false');
        bt.removeAttribute('aria-controls');
        bt.click();
      };
      refreshTransport.onclick = () => {
        if(!panel.isConnected)return;
        const now=Date.now();
        const today=parisServiceDay(new Date(now).toISOString());
        if(m.kind==='acceptee'&&(!activeDay||activeDay===today)){
          const convoyage=lireLocal(SUIVI_CONVOYAGE_KEY,{})[transportMissionKey];
          const delivered=!!arriveeGps(transportMissionKey)||m.status==='terminee';
          const pickedUp=delivered||convoyage?.status==='en_route';
          const deliveryBegin=deliveryStartFloor ?? Date.parse(deliveryDate||'');
          const deliveryLimit=Date.parse(missionTiming(m).deadline||deliveryDate||'');
          const deliveryWindow=Number.isFinite(deliveryBegin)&&Number.isFinite(deliveryLimit)&&now>=deliveryBegin&&now<=deliveryLimit;
          if(delivered||deliveryWindow||pickedUp){
            const direction=next?'Jonction':'Retour';
            const button=transportDestinations[direction]?.querySelector('.cp-transport-refresh');
            if(button){button.click();return;}
          }
          if(!pickedUp&&(livePositions.Aller||parisServiceDay(pickupDate)===today)){
            const button=transportDestinations.Aller?.querySelector('.cp-transport-refresh');
            if(button){button.click();return;}
          }
        }
        reopenTransport();
      };
      panel.appendChild(refreshTransport);
      if (bt.dataset.transportRefreshAt) {
        const refreshed = document.createElement('p');
        refreshed.className = 'doux';
        refreshed.setAttribute('role', 'status');
        refreshed.textContent = 'Actualisation réseau demandée : si les données sont indisponibles, aucun horaire récent ne sera confirmé.';
        panel.appendChild(refreshed);
      }
      // The mobile workspace shows journeys first; setup and source documents stay secondary.
      const sourcePanel=document.createElement('details');sourcePanel.className='cp-transport-settings';
      sourcePanel.id='cpTransportSettings';
      const sourceTitle=document.createElement('summary');sourceTitle.textContent='Réglages, abonnements et autres recherches';
      sourcePanel.appendChild(sourceTitle);
      for(const child of Array.from(panel.childNodes))sourcePanel.appendChild(child);
      // 28/11/2026 (demande Laurent : retirer ce bandeau de toutes les fiches transport) : le nœud `hero`
      // reste créé, vide et sans classe (donc sans fond/bordure/marge visibles), uniquement parce que
      // `hero.insertAdjacentElement`/`hero.after` plus bas s'en servent comme point d'ancrage pour insérer
      // les onglets et le bouton d'actualisation au même endroit dans la fiche.
      const hero=document.createElement('header');panel.appendChild(hero);
      const transportDestinations={},legacySources={},refreshButtons={};
      const livePositions={};
      const livePositionFor=label=>livePositions[label.split('@')[0]];
      for(const [key,label,route] of [['Aller','01 · Aller',home+' → '+from],['Jonction',cibleJonction?'Jonction · Mission retour domicile':'02 · Jonction · Mission suivante',next?to+' → '+nextOrigin:'Aucune prochaine mission prévue'],['Retour','03 · Retour',to+' → '+home]]){
        const section=document.createElement('section');section.className='cp-transport-direction';section.dataset.transportDirection=key;
        const heading=document.createElement('h3');heading.textContent=label;
        const path=document.createElement('p');path.className='cp-transport-route';path.textContent=route;
        section.append(heading,path);transportDestinations[key]=section;panel.appendChild(section);
        if(key==='Jonction'&&next){
          const compte=comptePrix();
          lireJonctionServeur(m,cibleJonction||next).then(c=>{
            if(!c||!section.isConnected||comptePrix()!==compte)return;
            const p=document.createElement('p');p.className='cp-transport-route';
            const euros=n=>Number.isSafeInteger(n)?(n/100).toLocaleString('fr-FR',{style:'currency',currency:'EUR'}):'non confirmé';
            p.textContent='Comparaison serveur : direct '+euros(c.directCents)+' · via domicile '+euros(c.viaHomeCents)+' · économie '+euros(c.economieTransportCents)+' · marche '+(c.directWalkMeters??'inconnue')+' m'+(c.directWalkEligible===false?' (plafond dépassé)':'')+' · hors nuitées et frais de mission';
            path.after(p);
            const observations=mappyObservationsHtml(c);
            if(observations)p.insertAdjacentHTML('afterend',observations);
          });
        }
        if(typeof pliable==='function')pliable(section,heading);
        const refreshDirection=document.createElement('button');
        refreshDirection.type='button';refreshDirection.className='second cp-transport-refresh';
        refreshDirection.textContent='🔄 Actualiser '+key;
        refreshDirection.setAttribute('aria-label','Actualiser uniquement le trajet '+key);
        // 21/12/2026 (Laurent : « on devrait rajouter un bouton recherche depuis votre position qu'on pourra
        // éventuellement cliquer ») : extrait pour être partagé par le rafraîchissement automatique (gated par
        // manualLive/inProgress ci-dessous) et par le nouveau bouton explicite, toujours disponible sur demande.
        const fetchLivePosition=async triggerButton=>{
          triggerButton.disabled=true;
          // Ne supprimer les horaires précédents qu'après obtention d'un GPS valide.
          path.textContent='Recherche du GPS actuel…';
          try{
            const coords=await new Promise((resolve,reject)=>{
              if(!navigator.geolocation){reject(new Error('GPS indisponible'));return;}
              navigator.geolocation.getCurrentPosition(position=>resolve(position.coords),reject,
                {enableHighAccuracy:true,maximumAge:0,timeout:15000});
            });
            const lat=Number(coords.latitude),lon=Number(coords.longitude),accuracy=Number(coords.accuracy);
            if(!Number.isFinite(lat)||!Number.isFinite(lon)||!Number.isFinite(accuracy)||accuracy>150||
               Math.abs(lat)>90||Math.abs(lon)>180||(lat===0&&lon===0))throw Error('GPS imprécis');
            const position=await origineTransportManque(lat,lon);
            if(!panel.isConnected||$('feuille').hidden)return false;
            if(key==='Jonction'){
              junctionOverride=false;
              junctionHub?.dispose();
              junctionHub=null;
            }
            for(const label of Object.keys(transportDestinations)){
              if(label!==key&&!label.startsWith(key+'@'))continue;
              hubHosts[label]?.remove();
              delete pendingViews[label];
              delete lastViews[label];
              masquerRecherche(label);
            }
            livePositions[key]={...position,earliest:new Date(Date.now()).toISOString()};
            if(key==='Aller'){liveReroutePosition=null;liveDelayPlan=null;if(liveRerouteStatus?.isConnected)liveRerouteStatus.remove();}
            path.textContent=position.address+' → '+{Aller:from,Jonction:nextOrigin,Retour:home}[key];
            return true;
          }catch(_){
            path.textContent=(key==='Retour'?to+' → '+home:'Trajet précédent')+' · GPS indisponible ou imprécis ; horaires précédents conservés.';
            return false;
          }finally{triggerButton.disabled=false;}
        };
        refreshDirection.onclick=async()=>{
          if(!panel.isConnected)return;
          if(key==='Jonction'&&!next)return;
          const tracked=key==='Retour'?null:missionEnCours();
          const inProgress=key!=='Retour'&&m.kind==='acceptee'&&((key==='Aller'&&(!!livePositionFor(key)||(!activeDay||activeDay===parisServiceDay(new Date().toISOString()))&&parisServiceDay(pickupDate)===parisServiceDay(new Date().toISOString())&&!arriveeGps(transportMissionKey)&&lireLocal(SUIVI_CONVOYAGE_KEY,{})[transportMissionKey]?.status!=='en_route'))||window.CPAgenda.etat(missionForPlanning(m),Date.now())==='en_cours'||
            (tracked&&missionTiming(tracked).key===transportMissionKey));
          // Avant la livraison, le retour est une prévision depuis le lieu de livraison.
          // GPS uniquement pour la mission acceptée pendant sa fenêtre de livraison,
          // ou après une arrivée réellement détectée le même jour (trajet retour).
          const now=Date.now(), currentTiming=missionTiming(m);
          const deliveryBegin=deliveryStartFloor ?? Date.parse(deliveryDate||'');
          const deliveryLimit=Date.parse(currentTiming.deadline||deliveryDate||'');
          const detectedAt=Date.parse(arriveeGps(currentTiming.key)?.arrivee||'');
          const sameDay=(a,b)=>Number.isFinite(a)&&new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris'}).format(a)===new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris'}).format(b);
          // Explicit refresh of a current accepted mission must not depend on its planned delivery window.
          const today=parisServiceDay(new Date(now).toISOString());
          // 21/12/2026 (Laurent : « je ne suis pas encore arrivée à la livraison, pourquoi retour calcule mon
          // point GPS actuel ») : pour Retour, le statut local « en_route » (posé dès la prise en charge, donc
          // valable pendant tout l'Aller) et « pickupDate/deliveryDate === aujourd'hui » (vrai toute la journée
          // de la mission) déclenchaient le GPS bien avant d'être arrivé — contraire au commentaire ci-dessus.
          // Retour n'utilise désormais le GPS que si une arrivée est détectée, ou si l'heure actuelle est
          // réellement dans la fenêtre de livraison (deliveryBegin–deliveryLimit) ; Jonction est inchangé.
          const manualLive=(key==='Retour'||key==='Jonction')&&m.kind==='acceptee'&&!/^(annulee|cancelled|canceled)$/i.test(String(m.status||''))&&
            (sameDay(detectedAt,now)||(key==='Retour'
              ?(Number.isFinite(deliveryBegin)&&Number.isFinite(deliveryLimit)&&now>=deliveryBegin&&now<=deliveryLimit)
              :((key==='Jonction'||!activeDay||activeDay===today)&&
               (parisServiceDay(pickupDate)===today||parisServiceDay(deliveryDate)===today||lireLocal(SUIVI_CONVOYAGE_KEY,{})[transportMissionKey]?.status==='en_route'))));
          const returnLive=key==='Retour'&&manualLive;
          if(key==='Retour'&&!returnLive){
            delete livePositions.Retour;
            path.textContent=to+' → '+home;
          }
          if(manualLive||inProgress){
            // 21/12/2026 (Laurent, confirmé) : auparavant, un GPS indisponible/imprécis bloquait
            // silencieusement toute recherche (aucune requête réseau, résultats précédents affichés sans
            // dire qu'ils datent potentiellement d'avant le début du trajet). On relance désormais quand
            // même la recherche, depuis l'adresse prévue (plus fiable qu'un résultat potentiellement périmé),
            // avec un message explicite indiquant que ce n'est pas la position réelle.
            if(!await fetchLivePosition(refreshDirection)){
              delete livePositions[key];
              path.textContent=route+' · GPS indisponible : recherche relancée depuis l’adresse prévue (position réelle non confirmée).';
            }
          }
          bt.dataset.transportRefreshAt=String(Date.now());
          bt.dataset.transportRefreshLabel=key;
          panel.cpRefreshStarted=false;
          startTransportHub(false,key);
        };
        section.appendChild(refreshDirection);
        refreshButtons[key]=refreshDirection;
        // 21/12/2026 (Laurent : « bouton recherche depuis votre position qu'on pourra éventuellement cliquer »,
        // puis « autre bouton aussi dans aller et jonction ») : disponible en permanence sur les 3 trajets,
        // sans dépendre de manualLive/inProgress — toujours utilisable si besoin, même hors fenêtre de livraison.
        const liveButton=document.createElement('button');
        liveButton.type='button';liveButton.className='second cp-transport-live';
        liveButton.textContent='📍 Chercher depuis ma position actuelle';
        liveButton.setAttribute('aria-label','Rechercher le trajet '+key+' depuis ma position GPS actuelle');
        liveButton.onclick=async()=>{
          if(!panel.isConnected)return;
          if(key==='Jonction'&&!next)return;
          if(!await fetchLivePosition(liveButton))return;
          bt.dataset.transportRefreshAt=String(Date.now());
          bt.dataset.transportRefreshLabel=key;
          panel.cpRefreshStarted=false;
          startTransportHub(false,key);
        };
        section.appendChild(liveButton);
        // Ancien conteneur conservé pour les écritures des moteurs historiques,
        // mais jamais affiché : leurs informations utiles sont déjà réunies
        // dans « Diagnostic et anomalies » du hub.
        const legacy=document.createElement('details');legacy.className='cp-transport-sources';legacy.dataset.transportSources=key;
        legacy.hidden=true;
        section.appendChild(legacy);legacySources[key]=legacy;
      }
      let missedAt=Number(bt.dataset.transportMissedAt)||0;
      // Détecter une correspondance réellement dépassée sur l'aller et repartir d'une position GPS fraîche.
      // La position n'est gardée qu'en mémoire pendant cette fiche, sans suivi continu ni écriture dans l'agenda.
      let liveRerouteAttempted=false,liveRerouteRunning=false,liveReroutePosition=null,liveRerouteAt=0,liveDelayPlan=null,liveRerouteStatus=null;
      let delayedReturnQueued=false;
      let missedConnectionTimer=null,missedConnectionCandidate=null;
      const missedLegTime=value=>{
        if(typeof value==='string'){
          const parsed=Date.parse(value);
          if(Number.isFinite(parsed))return parsed;
        }
        if(typeof value==='number'&&Number.isFinite(value)&&value>0)return value<1e11?value*1000:value;
        return NaN;
      };
      const missedConnectionDeparture=view=>{
        const now=Date.now();
        const journeys=[...(Array.isArray(view?.picks)?view.picks.map(item=>item?.journey):[]),
          ...(Array.isArray(view?.others)?view.others:[])].filter(Boolean);
        for(const journey of journeys){
          const legs=(journey.legs||[]).map(leg=>{
            if(!leg||typeof leg!=='object')return null;
            const mode=String(leg.kind||leg.mode||leg.type||'').toLowerCase();
            if(mode==='walk'||mode==='walking'||mode==='foot'||mode==='marche')return null;
            const departure=missedLegTime(leg.departure??leg.startTime??leg.start_time??leg.departureTime??leg.departure_time);
            const arrival=missedLegTime(leg.arrival??leg.endTime??leg.end_time??leg.arrivalTime??leg.arrival_time);
            return Number.isFinite(departure)&&Number.isFinite(arrival)?{departure,arrival,raw:leg}:null;
          }).filter(Boolean);
          for(let i=1;i<legs.length;i++){
            const prior=legs[i-1].arrival,depart=legs[i].departure;
            if(prior>depart)continue;
            if(depart>now&&depart-now<=90*60000){
              const candidate=String(depart);
              if(missedConnectionCandidate!==candidate){
                clearTimeout(missedConnectionTimer);missedConnectionCandidate=candidate;
                missedConnectionTimer=setTimeout(()=>{
                  missedConnectionCandidate=null;missedConnectionTimer=null;
                  maybeStartLiveReroute('Aller',view);
                },depart-now+1000);
              }
              continue;
            }
            if(depart<=now&&depart>=now-45*60000)return new Date(depart).toISOString();
          }
        }
        return null;
      };
      // A missed connection always starts at the measured point, even offline.
      const origineTransportManque=async(lat,lon)=>{
        let address='GPS '+lat.toFixed(6)+', '+lon.toFixed(6),city='';
        try{
          const response=await fetch('https://data.geopf.fr/geocodage/reverse?limit=1&lon='+encodeURIComponent(lon)+'&lat='+encodeURIComponent(lat),{signal:AbortSignal.timeout(3500)});
          const result=response.ok?await response.json():null;
          const point=result?.features?.[0]?.properties;
          city=point?.city||'';
          if(point?.label&&['housenumber','street'].includes(point.type)){
            address='À proximité : '+point.label;
          }
        }catch(_){}
        return {lat,lon,address,city};
      };
      const requestLiveReroute=()=>{
        if(liveRerouteRunning||!panel.isConnected)return;
        liveRerouteRunning=true;liveRerouteAttempted=true;liveRerouteAt=Date.now();
        const section=transportDestinations.Aller;
        if(!liveRerouteStatus&&section){
          liveRerouteStatus=document.createElement('p');liveRerouteStatus.className='doux cp-live-reroute-status cp-missed-connection-banner';
          liveRerouteStatus.setAttribute('role','alert');liveRerouteStatus.setAttribute('aria-live','assertive');liveRerouteStatus.style.cssText='border:2px solid #e04444;background:#351311;color:#fff;padding:10px;border-radius:10px;font-weight:700;margin:8px 0';
          panel.insertBefore(liveRerouteStatus,transportDestinations.Aller||null);
        }
        const status=liveRerouteStatus;
        if(status){status.textContent='Correspondance manquée. Recherche d’une position GPS récente…';status.querySelector('button')?.remove();}
        const fail=message=>{
          liveRerouteRunning=false;
          if(!status||!status.isConnected)return;
          status.textContent=message+' Le trajet précédent reste affiché. ';
          const retry=document.createElement('button');retry.type='button';retry.className='second';
          retry.textContent='Réessayer avec le GPS';retry.onclick=requestLiveReroute;status.appendChild(retry);
        };
        if(!navigator.geolocation){fail('Position GPS inaccessible.');return;}
        navigator.geolocation.getCurrentPosition(async position=>{
          const c=position?.coords,lat=Number(c?.latitude),lon=Number(c?.longitude),accuracy=Number(c?.accuracy);
          if(!Number.isFinite(lat)||!Number.isFinite(lon)||!Number.isFinite(accuracy)||accuracy>150||
             Math.abs(lat)>90||Math.abs(lon)>180||(lat===0&&lon===0)){
            fail('La position GPS reçue est trop imprécise pour recalculer.');return;
          }
          liveReroutePosition=await origineTransportManque(lat,lon);liveRerouteRunning=false;
          if(!panel.isConnected)return;
          if(status?.isConnected)status.textContent='Position GPS précise reçue. Recherche des prochains transports…';
          const route=transportDestinations.Aller?.querySelector('.cp-transport-route');
          if(route)route.textContent='Position GPS actuelle → adresse de prise en charge';
          liveRerouteAt=Date.now();
          livePositions.Aller={...liveReroutePosition,earliest:new Date(liveRerouteAt).toISOString()};
          for(const label of Object.keys(transportDestinations)){
            if(label!=='Aller'&&!label.startsWith('Aller@'))continue;
            hubHosts[label]?.remove();delete pendingViews[label];delete lastViews[label];masquerRecherche(label);
          }
          bt.dataset.transportRefreshAt=String(liveRerouteAt);
          bt.dataset.transportRefreshLabel='Aller';panel.cpRefreshStarted=false;
          startTransportHub(false,'Aller');
        },()=>fail('Position GPS indisponible ou autorisation refusée.'),{
          enableHighAccuracy:true,maximumAge:15000,timeout:15000
        });
      };
      const maybeStartLiveReroute=(label,view)=>{
        if(label!=='Aller'||liveRerouteAttempted||liveRerouteRunning)return;
        const departure=missedConnectionDeparture(view);
        if(!departure)return;
        liveRerouteStatus ||= document.createElement('p');
        if(!liveRerouteStatus.isConnected){
          liveRerouteStatus.className='doux cp-live-reroute-status cp-missed-connection-banner';
          liveRerouteStatus.setAttribute('role','alert');liveRerouteStatus.setAttribute('aria-live','assertive');liveRerouteStatus.style.cssText='border:2px solid #e04444;background:#351311;color:#fff;padding:10px;border-radius:10px;font-weight:700;margin:8px 0';
          panel.insertBefore(liveRerouteStatus,transportDestinations.Aller||null);
        }
        liveRerouteStatus.textContent='Correspondance manquée (départ '+new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',hour:'2-digit',minute:'2-digit'}).format(new Date(departure))+'). Actualisation depuis votre position…';
        toast('⚠ Correspondance manquée : recherche d’un trajet actualisé depuis ta position.');
        requestLiveReroute();
      };
      const maybeShiftMissionAfterLatePickup=(label,view)=>{
        if(label!=='Aller'||!liveReroutePosition||!view?.done||liveDelayPlan)return false;
        // 30/11/2026 (Laurent : « pourquoi il me propose une prise en charge à 09h12 alors qu'il y a un trajet
        // qui arrive avant ») : ce filtre ne retenait que les trajets marqués delayEligible (en retard par
        // rapport à l'heure de mission d'origine), en écartant tout trajet réalisable (feasible) pourtant à
        // l'heure, trouvé par la même recherche depuis la position GPS actuelle — alors que view.picks contient
        // les deux (« Plus rapide »/« Meilleur compromis »/« Moins cher » sont calculés sur TOUS les trajets ;
        // le trajet « en retard » n'est ajouté qu'EN PLUS, pour task.afterMissedTransport). Un trajet réalisable
        // à l'heure prime donc toujours sur un trajet seulement « en retard sous justificatif », puisqu'il
        // arrive forcément plus tôt. La prise en charge se calcule désormais pour tout trajet exploitable
        // (feasible ou delayEligible), pas seulement ceux déjà en retard.
        const candidate=(view.picks||[]).map(item=>item.journey).filter(j=>j&&(j.feasible||j.delayEligible)&&Number.isFinite(Date.parse(j.arrival||'')))
          .sort((a,b)=>Date.parse(a.arrival)-Date.parse(b.arrival))[0];
        const pickupAt=candidate?Date.parse(candidate.arrival)+(Number(candidate.marginMinutes)||0)*60000:NaN;
        const duration=Date.parse(transportDelivery||'')-Date.parse(transportPickup||'');
        if(!Number.isFinite(pickupAt)||!Number.isFinite(duration)||duration<=0)return false;
        liveDelayPlan={pickupAt:new Date(pickupAt).toISOString(),deliveryAt:new Date(pickupAt+duration).toISOString()};
        if(liveRerouteStatus?.isConnected)liveRerouteStatus.textContent='Retard estimé : prise en charge proposée à '+fmtDate(liveDelayPlan.pickupAt)+', livraison estimée à '+fmtDate(liveDelayPlan.deliveryAt)+'. Recalcul du retour et de la mission suivante…';
        queueMicrotask(()=>{if(panel.isConnected&&!$('feuille').hidden)startTransportHub();});
      };
      let missedJunctionPosition=null;
      if(next&&deliveryDate&&next.pickup_start){
        const missed=document.createElement('button');
        missed.type='button';missed.className='second';
        // 06/12/2026 (Laurent : « mettre l'icône transport raté chercher le suivant au lieu de train raté »)
        // ce bouton s'applique à tout moyen de transport manqué (bus, car, correspondance…), pas seulement
        // un train : libellé généralisé pour ne plus présumer qu'il s'agit toujours d'un train.
        missed.textContent='Transport raté · chercher le suivant';
        missed.onclick=async()=>{
          if(!navigator.geolocation){toast('Position GPS inaccessible.');return;}
          if(missed.disabled)return;
          missed.disabled=true;
          try{
            const coords=await new Promise((resolve,reject)=>navigator.geolocation.getCurrentPosition(
              position=>resolve(position.coords),reject,{enableHighAccuracy:true,maximumAge:15000,timeout:15000}));
            const lat=Number(coords.latitude),lon=Number(coords.longitude),accuracy=Number(coords.accuracy);
            if(!Number.isFinite(lat)||!Number.isFinite(lon)||!Number.isFinite(accuracy)||accuracy>150||
               Math.abs(lat)>90||Math.abs(lon)>180||(lat===0&&lon===0))throw Error('Position GPS trop imprécise.');
            missedJunctionPosition=await origineTransportManque(lat,lon);
            if(!panel.isConnected||$('feuille').hidden)return;
            missedAt=Date.now();
            bt.dataset.transportMissedAt=String(missedAt);
            afficherRecherche('Jonction');
            startTransportHub(true);
          }catch(_){toast('Position GPS indisponible ou trop imprécise. Le trajet précédent reste visible.');}
          finally{missed.disabled=false;}
        };
        legacySources.Jonction.insertAdjacentElement('beforebegin',missed);
      }
      // Missions sur plusieurs jours : afficher les transports par date réelle
      // de prise en charge, de livraison ou de prochaine mission. Ne pas inventer
      // d'horaire de transport pour les jours intermédiaires.
      const parisServiceDay=value=>{
        const t=Date.parse(value||'');
        if(!Number.isFinite(t))return null;
        const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'})
          .formatToParts(new Date(t));
        const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));
        return p.year+'-'+p.month+'-'+p.day;
      };
      const transportDays={
        Aller:parisServiceDay(pickupDate),
        // La recherche de jonction vise l'arrivée avant la prochaine prise en charge.
        // L'onglet suit cette date cible (et non la livraison précédente).
        Jonction:next?parisServiceDay(next.pickup_start):null,
        Retour:parisServiceDay(deliveryDate)
      };
      // Heure de Paris (hiver/été) pour un jour AAAA-MM-JJ et une heure HH:MM.
      const parisIso=(day,hh,mm)=>{
        const guess=Date.parse(day+'T'+String(hh).padStart(2,'0')+':'+String(mm).padStart(2,'0')+':00Z');
        const f=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Paris',hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).formatToParts(new Date(guess));
        const q=Object.fromEntries(f.map(x=>[x.type,x.value]));
        const asUtc=Date.UTC(+q.year,+q.month-1,+q.day,+q.hour,+q.minute);
        return new Date(guess-(asUtc-guess)).toISOString();
      };
      const dayAfter=day=>new Date(Date.parse(day+'T12:00:00Z')+86400000).toISOString().slice(0,10);
      // Mission flexible sur plusieurs jours : un onglet par jour, avec Aller et Retour cherchés ce jour-là.
      const origT=(timing&&timing.original)||m;
      // Planifié = jour retenu par le planning ; la fenêtre réelle de la mission (début → fin) peut commencer plus tôt (ex. 18/11 alors que le plan dit 19/11).
      const pPlan=parisServiceDay(pickupDate),dPlan=parisServiceDay(deliveryDate);
      const pDay0=(pPlan&&parisServiceDay(origT.pickup_start)&&parisServiceDay(origT.pickup_start)<pPlan?parisServiceDay(origT.pickup_start):pPlan),pDay1=parisServiceDay(origT.pickup_end)||pPlan;
      const flexibleReturn=!transportPlannedReturn&&origT.kind!=='acceptee'&&origT.status!=='acceptee'&&pDay0&&pDay1&&pDay1>pDay0&&!!dPlan;
      const dDay0=(dPlan&&deliveryStartFloor!==null&&parisServiceDay(new Date(deliveryStartFloor).toISOString())<dPlan?parisServiceDay(new Date(deliveryStartFloor).toISOString()):flexibleReturn&&deliveryStartFloor===null?pDay0:dPlan),dDay1=parisServiceDay(origT.delivery_end)||dPlan;
      const multiAller=[],multiRetour=[];
      if(origT.kind!=='acceptee'&&origT.status!=='acceptee'&&pDay0&&pDay1&&pDay1>pDay0){for(let d=pDay0,n=0;d<=pDay1&&n<10;d=dayAfter(d),n++)multiAller.push(d);}
      if(dDay0&&dDay1&&dDay1>dDay0){for(let d=dDay0,n=0;d<=dDay1&&n<10;d=dayAfter(d),n++)multiRetour.push(d);}
      for(const d of multiAller)if(d!==pPlan)transportDays['Aller@'+d]=d;
      for(const d of multiRetour)if(d!==dPlan)transportDays['Retour@'+d]=d;
      for(const key of Object.keys(transportDays)){
        if(transportDestinations[key])continue;
        const [dir,d]=key.split('@');
        const section=document.createElement('section');section.className='cp-transport-direction';section.dataset.transportDirection=key;
        const heading=document.createElement('h3');heading.textContent=(dir==='Aller'?'01 · Aller':'03 · Retour')+' · '+new Intl.DateTimeFormat('fr-FR',{timeZone:'UTC',weekday:'short',day:'2-digit',month:'short'}).format(new Date(d+'T12:00:00Z'));
        const path=document.createElement('p');path.className='cp-transport-route';path.textContent=dir==='Aller'?home+' → '+from:to+' → '+home;
        section.append(heading,path);transportDestinations[key]=section;panel.appendChild(section);
        if(typeof pliable==='function')pliable(section,heading);
        const refreshDirection=document.createElement('button');
        refreshDirection.type='button';refreshDirection.className='second cp-transport-refresh';
        refreshDirection.textContent='🔄 Actualiser '+dir;
        refreshDirection.setAttribute('aria-label','Actualiser uniquement le trajet '+dir+' du jour affiché');
        refreshDirection.onclick=()=>{
          if(!panel.isConnected||activeDay!==d)return;
          bt.dataset.transportRefreshAt=String(Date.now());
          bt.dataset.transportRefreshLabel=key;
          panel.cpRefreshStarted=false;
          startTransportHub(false,key);
        };
        section.appendChild(refreshDirection);
        refreshButtons[key]=refreshDirection;
      }
      // Ordre d'affichage : Aller, Jonction, Retour (les sections de jours supplémentaires ne passent plus en dessous).
      {const rank=k=>k.startsWith('Aller')?0:k.startsWith('Jonction')?1:2;
        Object.keys(transportDestinations).sort((a,b)=>rank(a)-rank(b)||a.localeCompare(b)).forEach(k=>panel.appendChild(transportDestinations[k]));}
      const transportMissionKey=missionTiming(m).key;
      bt.dataset.transportMissionKey=transportMissionKey;
      const transportAccountKey=transportCacheKey();
      // Résultats rangés à part pour une jonction « Retour domicile » : ils ne remplacent pas ceux de la mission suivante.
      const cleVues=transportMissionKey+(cibleJonction?'|j:'+RT.cle(cibleJonction):'');
      const transportMemoryKey=transportAccountKey+'|'+cleVues;
      const availableTransportDays=[...new Set(Object.values(transportDays).filter(Boolean))].sort();
      let updateDayTabs=()=>{};const labelState={};const pendingViews={};let renderPending=()=>{};let activeDay=null;let transportHub=null,junctionHub=null,junctionOverride=false;
      const attachedSearches=new Set();
      const lastViews={};
      const hubFor=label=>label==='Jonction'&&junctionOverride?junctionHub:transportHub;
      const startDayLabels=day=>{try{for(const [l,d] of Object.entries(transportDays))if(d===day){hubFor(l)?.start(l);}}catch(_){}};
      if(availableTransportDays.length>1){
        const tabs=document.createElement('nav');
        tabs.className='cp-transport-day-tabs';
        tabs.setAttribute('aria-label','Jour des transports de la mission');
        const buttons=[];
        // 23/12/2026 (Laurent : « quand je clique sur 24 décembre pourquoi il actualise l'aller et le
        // retour en même temps » / « il ne devrait rien faire si je ne clique pas ») : quand Aller et
        // Retour (ou Jonction) tombent le même jour, startDayLabels(day) débloquait et lançait leurs deux
        // recherches « lazy » d'un coup au clic sur l'onglet — l'onglet ne devait pourtant « ne pas saturer
        // le téléphone » qu'en affichant un jour à la fois (voir le commentaire d'origine sur `lazy` dans
        // transport-mission-hub.js), pas en lançant plusieurs directions à la fois dès qu'elles partagent
        // une date. Un clic sur l'onglet n'affiche désormais que ce qui est déjà en mémoire pour ce jour
        // (renderPending), sans rien relancer : chaque direction garde son propre bouton « 🔄 Actualiser »
        // pour une recherche explicite. Seul le tout premier jour affiché à l'ouverture de la fiche (isInitial)
        // garde son lancement automatique existant, non concerné par cette demande.
        const selectDay=(day,isInitial=false)=>{
          activeDay=day;
          transportSelectedDays.set(transportMemoryKey,day);
          for(const [direction,section] of Object.entries(transportDestinations)){
            section.hidden=transportDays[direction]!==day;
          }
          for(const button of buttons){
            const active=button.dataset.day===day;
            button.setAttribute('aria-pressed',String(active));
            button.classList.toggle('active',active);
          }
          renderPending();
          if(isInitial){
            startDayLabels(day);
            if(bt.cpRefreshHub)bt.cpRefreshHub();
          }
        };
        for(const day of availableTransportDays){
          const button=document.createElement('button');
          button.type='button';button.className='cp-transport-day-tab second';
          button.dataset.day=day;
          button.textContent=new Intl.DateTimeFormat('fr-FR',{timeZone:'UTC',weekday:'short',day:'2-digit',month:'short'})
            .format(new Date(day+'T12:00:00Z'));
          const stages=Object.entries(transportDays).filter(([,d])=>d===day).map(([direction])=>direction.startsWith('Aller')?'Prise en charge':direction.startsWith('Retour')?'Retour après livraison':'Jonction');
          button.setAttribute('aria-label','Afficher les transports du '+day+' : '+stages.join(', '));
          button.title=stages.join(' · ')+' · '+day;
          button.addEventListener('click',()=>selectDay(day));
          tabs.appendChild(button);buttons.push(button);
        }
        hero.insertAdjacentElement('afterend',tabs);
        {const today=parisServiceDay(new Date().toISOString());selectDay(((cibleJonction||missedAt)&&transportDays.Jonction)||availableTransportDays.find(d=>d===transportSelectedDays.get(transportMemoryKey))||availableTransportDays.find(d=>d>=today)||transportDays.Aller||availableTransportDays[0],true);}
        // Un onglet de jour n'apparaît que si au moins un transport compatible avec le créneau existe (ou si la recherche est en cours).
        updateDayTabs=()=>{
          const empty=day=>{const ls=Object.entries(transportDays).filter(([,d])=>d===day).map(([l])=>l);
            // Seul un jour réservé à la jonction (mission suivante) disparaît s'il n'a aucun transport ; les jours de la fenêtre de la mission restent visibles avec leur diagnostic.
            return ls.length>0&&ls.every(l=>l.startsWith('Jonction')&&labelState[l]&&labelState[l].done&&!labelState[l].total);};
          let active=null;for(const b of buttons){if(b.classList.contains('active'))active=b.dataset.day;}
          for(const b of buttons)b.hidden=empty(b.dataset.day)&&b.dataset.day!==active;
          if(active&&empty(active)&&!(missedAt&&active===transportDays.Jonction)){const alt=buttons.find(b=>!b.hidden&&b.dataset.day!==active);if(alt)selectDay(alt.dataset.day);}
          tabs.hidden=buttons.filter(b=>!b.hidden).length<2;
        };
      }else if(!next){
        // Sans prochaine mission, ne pas présenter une jonction fictive.
        transportDestinations.Jonction.hidden=true;
      }
      panel.appendChild(sourcePanel);
      // Actualisation accessible avant les résultats de chaque direction.
      hero.after(refreshTransport);
      // 21/11/2026 (Laurent : « ça se fige toujours ») : malgré le calcul hors fil et les rendus regroupés,
      // le blocage persiste et n'est pas reproduit ici — on affiche directement la mesure des blocages
      // réels du téléphone (déjà utilisée pour « Voiture et péages ») dans l'onglet Transports lui-même,
      // pour savoir enfin QUAND et COMBIEN de temps ça bloque, au lieu de continuer à deviner.
      // 22/11/2026 : posé par erreur DANS sourcePanel, un <details> replié par défaut — invisible sans
      // le déplier. Posé directement dans panel (juste après), visible sans rien ouvrir.
      {
        const diag=document.createElement('p');diag.className='doux';diag.style.fontSize='.68rem';diag.style.margin='4px 0 0';
        panel.insertBefore(diag,sourcePanel.nextSibling);
        const majDiag=()=>{if(!diag.isConnected)return;
         const g=window.__cpGaps||[];
         diag.textContent='🩺 '+(g.length?'blocages mesurés sur ce téléphone : '+g.slice(-6).join(' | '):'aucun blocage mesuré pour l’instant');
        };
        const iv=setInterval(()=>{if(!diag.isConnected){clearInterval(iv);return;}majDiag();},1000);
        majDiag();
      }
      const localCards={};
      // Hub transports : Suisse, Mobilités M, SNCF et GTFS local réunis et classés automatiquement.
      const hubHosts={};
      // La progression reste indépendante du rendu des cartes.
      const rechercheBadges={};
      // 05/12/2026 (Laurent : « Actualiser Retour » pas en haut comme « Actualiser Aller ») : cet ancrage
      // dépendait de legacySources[label].isConnected, qui peut redevenir faux après certains rebuilds
      // (reroutage GPS du retour notamment), faisant alors retomber sur `.cp-transport-route` — inséré
      // AVANT le bouton Actualiser dans le DOM, donc le hub (trajets, boutons de recherche) apparaissait
      // avant lui au lieu d'après. Le bouton Actualiser lui-même est un ancrage stable : on le préfère
      // toujours quand il existe encore dans le document.
      const pointInsertion=label=>{const sec=transportDestinations[label];if(!sec)return null;
        if(refreshButtons[label]&&refreshButtons[label].isConnected)return refreshButtons[label];
        return legacySources[label]&&legacySources[label].isConnected?legacySources[label]:(sec.querySelector('.cp-transport-route')||sec.firstChild);};
      const mettreAJourProgression=badge=>{
        if(badge.parentElement.hidden)return;
        const seconds=Math.max(0,Math.ceil((badge.deadline-Date.now())/1000));
        const text=badge.percent===100?'Recherche terminée · 100 %':
          'Recherche en cours… '+badge.percent+' % · Temps restant : '+(seconds?seconds+' s au plus':'finalisation');
        if(badge.label.textContent!==text)badge.label.textContent=text;
      };
      const afficherRecherche=(label,view)=>{
        const sec=transportDestinations[label];if(!sec)return;
        let b=rechercheBadges[label];
        if(!b||!b.isConnected){
          b=document.createElement('div');b.className='cp-hub-recherche';
          b.label=document.createElement('span');b.label.setAttribute('role','status');
          b.bar=document.createElement('progress');b.bar.max=100;
          b.bar.setAttribute('aria-label','Progression de la recherche · '+label.replace('@',' · '));
          b.append(b.label,b.bar);
          rechercheBadges[label]=b;
          const apres=pointInsertion(label);
          if(apres)apres.insertAdjacentElement('afterend',b);else sec.appendChild(b);
        }
        b.percent=Math.min(99,Math.max(0,view?.percent||0));
        b.deadline=Date.now()+(view?.remainingMs||0);
        b.bar.value=b.percent;
        mettreAJourProgression(b);
      };
      const progressTimer=setInterval(()=>{
        for(const b of Object.values(rechercheBadges))if(b.isConnected)mettreAJourProgression(b);
      },1000);
      const masquerRecherche=label=>{
        const b=rechercheBadges[label];if(b&&b.isConnected)b.remove();
        const host=hubHosts[label];if(host)host.hidden=false;
      };
      renderPending=()=>{
        const Hub=window.CPTransportHub;if(!Hub)return;
        window.CPPh?.('transports:rendu');
        for(const [label,view] of Object.entries(pendingViews)){
          const sec=transportDestinations[label];if(!sec||sec.hidden)continue;
          let host=hubHosts[label];
          if(!host||!host.isConnected){host=document.createElement('div');host.className='cp-hub';hubHosts[label]=host;
            // Le conteneur historique est invisible ; les cartes restent dans le hub.
            const after=rechercheBadges[label]?.isConnected?rechercheBadges[label]:pointInsertion(label);
            after.insertAdjacentElement('afterend',host);}
          if(view.done&&!view.cpCachedPreview)masquerRecherche(label);else host.hidden=false;
          if(view.cpCachedPreview){
            host.dataset.cpCachedPreview='1';
          }else delete host.dataset.cpCachedPreview;
          try{
            const cached=transportViewCache.get(transportMemoryKey)||(transportAccountKey?lireLocal(transportAccountKey,{})[transportMissionKey]:null);
            const prior=cached?.views?.[label];
            const extraRetained=!view.task?.liveGps&&sameTransportEndpoints(prior,view.task)&&JSON.stringify(prior.task)===JSON.stringify(view.task)?prior.extraRetained:undefined;
            Hub.render(host,{...view,extraRetained:extraRetained||view.extraRetained,onExtraRetained:items=>{
              const latest=transportViewCache.get(transportMemoryKey)||(transportAccountKey?lireLocal(transportAccountKey,{})[transportMissionKey]:null);
              const previous=latest?.views?.[label];
              if(view.task?.liveGps||!previous||!sameTransportEndpoints(previous,view.task)||JSON.stringify(previous.task)!==JSON.stringify(view.task))return;
              const entry={...latest,views:{...latest.views,[label]:{...previous,extraRetained:items}}};
              transportViewCache.set(transportMemoryKey,entry);
              saveTransportViews(transportAccountKey,transportMissionKey,entry);
              if(transportAccountKey)limiterVuesTransport(transportMemoryKey);
            }},Number(lireLocal('cp_marche_max_km', 3)));
            if(view.cpCachedPreview||view.cpPartialPreview){
              host.querySelector('.cp-transport-preview-note')?.remove();
              const note=document.createElement('p');note.className='doux cp-transport-preview-note';note.setAttribute('role','status');
              note.textContent=view.cpPartialPreview?'Résultats provisoires — recherche en cours':'Résultats précédents — non revalidés'+(view.savedAt?' · '+fmtDate(new Date(view.savedAt).toISOString()):'');
              host.prepend(note);
            }
          }catch(_){}
          delete pendingViews[label];
        }
        try{updateDayTabs?.();}catch(_){}
        // 22/11/2026 : l'étiquette de diagnostic restait « collée » à la dernière phase connue (ex.
        // « transports:rendu ») même longtemps après la fin du rendu, attribuant à tort tout blocage
        // ultérieur (sans rapport) au rendu — ce qui a fait perdre du temps à chercher au mauvais endroit.
        // Remise à « idle » juste après : un blocage étiqueté « idle » n'est PAS pendant un rendu.
        window.CPPh?.('transports:idle');
      };
      const startTransportHub=(onlyJonction=false,onlyLabel=null)=>{
        if(cibleJonction&&!onlyJonction)onlyLabel='Jonction';
        window.CPPh?.('transports:ouverture');
        const Hub=window.CPTransportHub;
        if(!Hub||!panel.isConnected)return;
        // Communes absentes de la table intégrée (Archamps, Viviers-du-Lac…) : sans point GPS le moteur refuse de chercher
        // (« adresse GPS manquante »). On interroge d'abord le service officiel d'adresses (déjà utilisé ailleurs dans
        // l'application, géocodage au besoin), puis on relance une seule fois. Rien n'est inventé : sans résultat, le comportement reste identique.
        const missionKey=transportMissionKey,cacheKey=transportAccountKey,memoryKey=transportMemoryKey;
        const stored=transportViewCache.get(memoryKey)||(cacheKey?lireLocal(cacheKey,{})[cleVues]:null);
        const refresh=!!bt.dataset.transportRefreshAt&&!panel.cpRefreshStarted;
        const refreshLabel=refresh?(bt.dataset.transportRefreshLabel||null):null;
        const convoyage=lireLocal(SUIVI_CONVOYAGE_KEY,{})[missionKey];
        const apresPriseEnCharge=m.status==='terminee'||!!arriveeGps(missionKey)||convoyage?.status==='en_route';
        const prochainTrajet=next?'Jonction':'Retour';
        const autoLabel=liveDelayPlan?(next?'Jonction décalée':'Retour décalé'):apresPriseEnCharge?prochainTrajet:'Aller';
        const chercherLesDeux = flexibleReturn && deliveryStartFloor === null && !!activeDay && !apresPriseEnCharge && !liveDelayPlan;
        const scope=onlyJonction?'Jonction':onlyLabel||refreshLabel||(refresh||chercherLesDeux?'':autoLabel);
        const individual=!!(onlyLabel||refreshLabel);
        const searchKey=memoryKey+'|'+(individual?'manuel:'+scope:'automatique');
        // Afficher le dernier résultat connu avant même le géocodage et le recalcul.
        for(const [label,view] of Object.entries(stored?.views||{})){
          if(livePositionFor(label))continue;
          // Coordinates are not yet resolved for this search: defer cached previews until task validation.
          if(!transportDestinations[label]||!view?.total||hubHosts[label]?.isConnected)continue;
          // Do not display unvalidated stored results before the current tasks are built.
          continue;
        }
        renderPending();
        const geoAttemptKey=scope+'|'+(bt.dataset.transportRefreshAt||'initial');
        if(!(panel.cpGeoTried ||= new Set()).has(geoAttemptKey)){
          const endpoints=scope==='Aller'?[[m,'origin']]:scope.startsWith('Jonction')?(livePositions.Jonction?[[next,'origin']]:[[m,'destination'],[next,'origin']]):scope.startsWith('Retour')?(livePositions.Retour?[]:[[m,'destination']]):[[m,'origin'],[m,'destination'],[next,'origin']];
          const manque=endpoints.filter(([mm,cote])=>{
            if(!mm)return false;const c=G.coordonnees(mm,cote);
            // Adresse de rue connue mais seul le centre de la commune est disponible (ex. « 25 route de la Salle, Annecy ») : chercher le vrai point.
            const rue=G.adresseDe(mm,cote).a;
            const cle=G.cleAdresse(mm,cote),cache=G.POINTS[cle];
            const centre=c&&c.precision==='gps'&&G.centreCommune&&G.centreCommune(mm,cote,Number(c.lat),Number(c.lng));
            return !c||c.precision==='departement'||(rue.length>3&&!!cle&&(!cache||!['adresse','gps'].includes(cache.precision))&&(c.precision==='ville'||c.precision==='rue'||c.precision==='gps'||centre));});
          if(manque.length){
            panel.cpGeoTried.add(geoAttemptKey);
            panel.cpGeocodeAbort?.abort();
            for(const [label,section] of Object.entries(transportDestinations))if(!section.hidden&&(!scope||label===scope||label.startsWith(scope+'@')))afficherRecherche(label,{percent:0,remainingMs:15000});
            const note=document.createElement('p');note.className='doux cp-transport-geo';note.setAttribute('role','status');
            note.textContent='📍 Recherche des coordonnées GPS des adresses…';panel.appendChild(note);
            const gpsAbort=new AbortController();
            panel.cpGeocodeAbort=gpsAbort;
            let gpsTimer;
            const limit=new Promise(resolve=>{gpsTimer=setTimeout(()=>{gpsAbort.abort();resolve();},15000);});
            const geocoding=Promise.all(manque.map(async([mm,cote])=>{
              try{const r=await G.chercherPoint(mm,cote,u=>fetch(u,{signal:gpsAbort.signal}));if(!gpsAbort.signal.aborted&&r&&r.trouve&&r.cle){
                const current=G.POINTS[r.cle];
                if(!current||({departement:0,ville:1,rue:2,adresse:3,gps:4}[r.point.precision]??-1)>({departement:0,ville:1,rue:2,adresse:3,gps:4}[current.precision]??-1)){
                  G.POINTS[r.cle]=r.point;gpsMem.pts[r.cle]=r.point;
                  ecrireLocal('cp_gps',gpsMem);
                }
              }}catch(_){}
            }));
            Promise.race([geocoding,limit]).finally(()=>clearTimeout(gpsTimer)).then(()=>{
              note.remove();if(panel.isConnected&&!panel.hidden&&!$('feuille').hidden)startTransportHub(onlyJonction,onlyLabel);
            });
            return;
          }
        }
        const gp=gps=>(gps&&['gps','adresse','rue','ville'].includes(gps.precision)&&
          gps.lat!=null&&gps.lng!=null&&Number.isFinite(Number(gps.lat))&&Number.isFinite(Number(gps.lng))&&
          Math.abs(Number(gps.lat))<=90&&Math.abs(Number(gps.lng))<=180&&
          !(Number(gps.lat)===0&&Number(gps.lng)===0))?{lat:Number(gps.lat),lon:Number(gps.lng)}:null;
        const homeLat=etat.reglages?.domicile_lat,homeLon=etat.reglages?.domicile_lng;
        const homeName=etat.reglages?.domicile_ville||'Domicile';
        const homeExact=homeLat!=null&&homeLon!=null&&homeLat!==''&&homeLon!==''&&
          Number.isFinite(Number(homeLat))&&Number.isFinite(Number(homeLon))&&
          Math.abs(Number(homeLat))<=90&&Math.abs(Number(homeLon))<=180&&
          !(Number(homeLat)===0&&Number(homeLon)===0);
        // Même repli pour le domicile : ville connue mais coordonnées personnelles absentes.
        // Ne jamais utiliser le centre du département comme substitut à une commune.
        const homeCity=homeExact?null:G.trouverVille(homeName,etat.reglages?.domicile_departement||'');
        // Adresse exacte saisie dans Paramètres (stockée seulement sur le téléphone) : prioritaire sur la ville.
        const homeAdr=(etat.reglages?.domicile_exact || lireLocal('cp_domicile_exact',null));
        const homeAdrOk=!!homeAdr&&['adresse','housenumber'].includes(homeAdr.precision)&&Number.isFinite(homeAdr.lat)&&Number.isFinite(homeAdr.lon);
        const homePt=homeAdrOk?{lat:homeAdr.lat,lon:homeAdr.lon}:homeExact?{lat:Number(homeLat),lon:Number(homeLon)}:
          homeCity?{lat:Number(homeCity.lat),lon:Number(homeCity.lng)}:null;
        const short=lireLocal('cp_marge_courte_gps',false)===true;
        const exact=gps=>!!gps&&['gps','adresse'].includes(gps.precision);
        const exactGps=gps=>!!gps&&gps.precision==='gps';
        const origin=G.coordonnees(m,'origin'),dest=G.coordonnees(m,'destination'),nextOrigin2=next?G.coordonnees(next,'origin'):null;
        // Jonction vers la mission suivante : fenêtre de prise en charge (début–fin) ; si elle a lieu un autre jour que la livraison,
        // les trajets cherchés sont ceux du jour de la mission (départ dès 04:00 ce jour-là, au cas où l'on dormirait sur place).
        const nextDay=next?parisServiceDay(next.pickup_start):null,delivDay=deliveryDate?parisServiceDay(deliveryDate):null;
        const itineraireAller = !scope || scope === 'Aller' || scope.startsWith('Aller@');
        const itineraireJonction = !scope || scope === 'Jonction' || scope === 'Jonction décalée';
        const itineraireRetourEstime = flexibleReturn && deliveryStartFloor === null &&
          (scope === 'Retour' || scope.startsWith('Retour@'));
        const calculerDureeMission = itineraireAller || itineraireRetourEstime;
        const routes = panel.cpPickupRoutes ||= new Map();
        const aCalculer = [
          calculerDureeMission && pickupDate && okT(origT.delivery_end) ? m : null,
          itineraireJonction && next?.pickup_start && okT(next.delivery_end) ? next : null
        ].filter(Boolean);
        for (const mission of aCalculer) preparerRoutePriseEnCharge(routes,mission);
        const attenteRoutes = [calculerDureeMission ? routes.get(m)?.promise : null,
          itineraireJonction ? routes.get(next)?.promise : null].filter(Boolean);
        if (attenteRoutes.length) {
          Promise.allSettled(attenteRoutes).then(() => {
            if (panel.isConnected && !panel.hidden && !$('feuille').hidden) startTransportHub(onlyJonction, onlyLabel);
          });
          return;
        }
        const limiteAller = limitePriseEnChargeSansPeage(origT, pickupDate, routes.get(m)?.valeur);
        const limiteJonction = next ? limitePriseEnChargeSansPeage(next, next.pickup_start, routes.get(next)?.valeur) : null;
        const jonctionLatest = limiteJonction?.iso;
        const etaDeparture=convoyage?.status==='en_route'?convoyage.etaDepartureAt:null;
        const departureAfterDelivery=iso=>etaDeparture&&(!iso||Date.parse(etaDeparture)>Date.parse(iso))?etaDeparture:iso;
        const jonctionStart=plancher(departureAfterDelivery(nextDay&&delivDay&&nextDay>delivDay?parisIso(nextDay,4,0):deliveryDate));
        const jonctionEarliest=missedJunctionPosition&&missedAt&&jonctionStart?new Date(Math.max(missedAt,Date.parse(jonctionStart))).toISOString():jonctionStart;
        const tasks=[];
        // Les messages sont reconstruits sans doublons lors d'une actualisation des moteurs.
        if(!onlyJonction)for(const section of Object.values(transportDestinations))section.querySelectorAll('.cp-transport-approx').forEach(n=>n.remove());
        if(!onlyJonction&&!homeExact&&!homeAdrOk&&homePt){
          for(const direction of ['Aller','Retour']){
            const note=document.createElement('p');note.className='cp-transport-approx';
            note.textContent='📍 Domicile : centre de '+homeName+' utilisé faute de coordonnées exactes. Marche et faisabilité indicatives.';
            transportDestinations[direction]?.appendChild(note);
          }
        }
        // À défaut d'adresse GPS, le centre de la commune permet une recherche indicative.
        // Ne jamais assimiler ce point approximatif à une adresse exacte ni raccourcir la marge.
        for(const [direction,point] of [['Aller',origin],['Jonction départ',dest],['Jonction arrivée',nextOrigin2],['Retour',dest]]){
          if(!onlyJonction&&point?.precision==='ville'){
            const note=document.createElement('p');note.className='cp-transport-approx';
            note.textContent='📍 '+direction+' : point GPS de centre-ville utilisé faute de coordonnées précises. Vérifier les marches et la faisabilité avant départ.';
            const target=direction.startsWith('Jonction')?transportDestinations.Jonction:transportDestinations[direction];
            if(target)target.appendChild(note);
          }
        }
        // Noms affichés dans les marches : adresses exactes (pas « Point d'arrivée »).
        const homeText=(homeAdrOk&&(homeAdr.libelle||homeAdr.texte))||home||homeName;
        const missionAddress=(mission,side)=>{
          if(!mission)return '';
          const {a,v,cp}=G.adresseDe(mission,side);
          if(!a)return '';
          const postal=cp&&!a.includes(cp)?cp:'';
          const city=v&&!G.norm(a).includes(G.norm(v))?v:'';
          return [a,[postal,city].filter(Boolean).join(' ')].filter(Boolean).join(', ');
        };
        const originAddress=missionAddress(m,'origin'),deliveryAddress=missionAddress(m,'destination');
        const homeAddress=(homeAdr?.libelle||homeAdr?.texte||etat.reglages?.domicile_adresse||etat.reglages?.adresse_domicile||'').trim();

        // 21/11/2026 : approximateEndpoint ne disait pas QUEL côté (départ ou arrivée) est approximatif, et la
        // tolérance de marche s'appliquait alors à n'importe quelle jambe du trajet — y compris la marche finale
        // vers une adresse pourtant exacte (le domicile), laissant passer une marche de 6,5 km bien réelle juste
        // parce que l'autre bout (adresse de livraison Hiflow, en fait un centre-ville) était approximatif.
        // approximateFrom/approximateTo permettent désormais de ne tolérer que la jambe concernée.
        const allerBase={from:homePt,to:gp(origin),toPrecision:origin?.precision,fromName:homeText,toName:from||'Prise en charge',fromAddress:homeAddress,toAddress:originAddress,fromCity:homeName,toCity:m.from_city||'',marginMinutes:securityMarginMin,exactTarget:exactGps(origin),approximateFrom:!homeExact&&!homeAdrOk,approximateTo:!exact(origin),approximateEndpoint:(!homeExact&&!homeAdrOk)||!exact(origin),allowShortMargin:short};
        const retourBase={from:gp(dest),to:homePt,fromName:to||'Livraison',toName:homeText,fromAddress:deliveryAddress,toAddress:homeAddress,fromCity:m.to_city||'',toCity:homeName,approximateFrom:!exact(dest),approximateTo:!homeExact&&!homeAdrOk,approximateEndpoint:!exact(dest)||(!homeExact&&!homeAdrOk)};
        // Fermeture des agences / parcs : 17:30, ou l'heure de fin de la fenêtre du jour si elle est plus tardive (jamais après 19:00).
        const closeFor=iso=>{const t=Date.parse(iso||'');if(!Number.isFinite(t))return 1050;const q=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Paris',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(t)).map(x=>[x.type,x.value]));return Math.min(1140,Math.max(1050,Number(q.hour)*60+Number(q.minute)));};
        // 28/12/2026 (Laurent : « pas de transport ? », Annecy → Saint-Désir à 8 h 30) : quand même en partant à 5 h
        // on ne peut pas être à l'heure, on cherche aussi les départs de la veille (nuit sur place).
        const departVeille=limiteIso=>window.CPGeo.departVeille(allerBase.from,allerBase.to,limiteIso,securityMarginMin);
        const dayEnd=d=>parisIso(d,19,0),siteEnd=d=>parisIso(d,17,30);   // siteEnd : heure limite au site (agences/parcs fermés) pour un jour intermédiaire   // fin de la journée de voyage (voyager de jour : 05:00–19:00)
        if(pickupDate&&multiAller.length){
          // Chaque jour : arrivées juste avant l'heure d'ouverture du jour (18:00 le premier jour), puis plus tard jusqu'à la fin de la fenêtre.
          for(const d of multiAller){
            const first=d===pDay0,last=d===pDay1;
            const firstStart=Number.isFinite(Date.parse(origT.pickup_start||''))?new Date(Date.parse(origT.pickup_start)).toISOString():pickupDate;
            const site=window.CPGeo.creneauSite(origT.horaires||m.horaires,parisIso(d,12,0)),ouvre=site?site.ouvre:540;
            const startIso=new Date(Math.max(Date.parse(parisIso(d,Math.floor(ouvre/60),ouvre%60)),first?Date.parse(firstStart):0)).toISOString();
            const endIsRealPickupEnd=last&&origT.pickup_end&&Number.isFinite(Date.parse(origT.pickup_end));
            const siteLimit=endIsRealPickupEnd?new Date(Date.parse(origT.pickup_end)).toISOString():siteEnd(d);
            if (routes.get(m)?.valeur && parisServiceDay(limiteAller.iso)<d) continue;
            const routeHours=Number(routes.get(m)?.valeur);
            const knownDuration=Number.isFinite(routeHours)&&routeHours>0;
            const deliveryLimit=Math.min(Date.parse(parisIso(d,15,0)),Date.parse(origT.delivery_end||'')||Infinity);
            const latestPickup=knownDuration?deliveryLimit-routeHours*3600000-securityMarginMin*60000:Infinity;
            const endMs=Math.min(Date.parse(siteLimit),Date.parse(limiteAller.iso)||Infinity,latestPickup);
            if(endMs<Date.parse(startIso))continue;
            const endIso=new Date(endMs).toISOString();
            // Jour intermédiaire (ou dernier jour sans pickup_end exploitable) : l'heure limite n'est pas celle
            // annoncée par la plateforme mais une estimation (agence/parc supposé fermé) — à signaler dans l'UI (20/11/2026).
            tasks.push({...allerBase,label:d===pPlan?'Aller':'Aller@'+d,earliestDeparture:first?undefined:parisIso(d,4,0),latestArrival:endIso,siteCloseMinutes:closeFor(last&&origT.pickup_end?endIso:null),
              deadlineEstimated:!endIsRealPickupEnd,pickupWindowImpossible:limiteAller.impossible,convoyageSansPeageAVerifier:limiteAller.dureeAConfirmer,
              windowKind:'arrival',windowStartMs:Date.parse(startIso),windowEndMs:Date.parse(endIso)-securityMarginMin*60000,...(first?departVeille(endIso):{})});
          }
        }else if(pickupDate){
          const endIso = limiteAller.iso;
          // Heure d'ouverture de l'agence le jour du début : sans elle, une prise en charge « dans la journée » commençait à minuit.
          const jourDebut=parisServiceDay(pickupDate),site=jourDebut?window.CPGeo.creneauSite(origT.horaires||m.horaires,parisIso(jourDebut,12,0)):null;
          const ouverture=site?Date.parse(parisIso(jourDebut,Math.floor(site.ouvre/60),site.ouvre%60)):NaN;
          const debutFenetre=Math.max(Date.parse(pickupDate),Number.isFinite(ouverture)&&ouverture<Date.parse(endIso)?ouverture:0);
          tasks.push({...allerBase,label:'Aller',latestArrival:endIso,siteCloseMinutes:closeFor(endIso),
            pickupWindowImpossible:limiteAller.impossible,convoyageSansPeageAVerifier:limiteAller.dureeAConfirmer,
            ...(Date.parse(endIso)>debutFenetre?{windowKind:'arrival',windowStartMs:debutFenetre,windowEndMs:Date.parse(endIso)-securityMarginMin*60000}:{}),...departVeille(endIso)});
        }
        if(next&&(deliveryDate||livePositions.Jonction?.earliest)&&next.pickup_start)tasks.push({label:'Jonction',from:gp(dest),to:gp(nextOrigin2),toPrecision:nextOrigin2?.precision,fromName:to||'Livraison',toName:nextOrigin||'Mission suivante',fromAddress:deliveryAddress,toAddress:missionAddress(next,'origin'),fromCity:m.to_city||'',toCity:next.from_city||'',
          earliestDeparture:jonctionEarliest,latestArrival:jonctionLatest,pickupWindowImpossible:limiteJonction.impossible,convoyageSansPeageAVerifier:limiteJonction.dureeAConfirmer,...(missedJunctionPosition&&missedAt?{afterMissedTransport:true}:{}),siteCloseMinutes:closeFor(jonctionLatest),...(Date.parse(jonctionLatest)>Date.parse(next.pickup_start)?{windowKind:'arrival',windowStartMs:Date.parse(next.pickup_start),windowEndMs:Date.parse(jonctionLatest)-securityMarginMin*60000}:{}),marginMinutes:securityMarginMin,exactTarget:exactGps(nextOrigin2),approximateFrom:!exact(dest),approximateTo:!exact(nextOrigin2),approximateEndpoint:!exact(dest)||!exact(nextOrigin2),allowShortMargin:short});
        if(deliveryDate&&multiRetour.length){
          for(const d of multiRetour){
            const first=d===dDay0,last=d===dDay1;
            const firstStart=deliveryStartFloor!==null?new Date(deliveryStartFloor+securityMarginMin*60000).toISOString():(deliveryStartIso||deliveryDate);
            const routeHours=Number(routes.get(m)?.valeur);
            const knownDuration=Number.isFinite(routeHours)&&routeHours>0;
            const pickupFloor=Math.max(Date.parse(parisIso(d,9,0)),Date.parse(origT.pickup_start||'')||0);
            const inferredReturn=flexibleReturn&&deliveryStartFloor===null;
            const estimatedMs=pickupFloor+(knownDuration?routeHours*3600000:0)+2*securityMarginMin*60000;
            const startIso=inferredReturn?plancher(departureAfterDelivery(new Date(estimatedMs).toISOString())):first?plancher(departureAfterDelivery(firstStart)):parisIso(d,8,0);
            const endMs=inferredReturn?Date.parse(dayEnd(d)):(last&&deliveryEndMs?deliveryEndMs:Date.parse(siteEnd(d)));
            if(inferredReturn&&Date.parse(startIso)-securityMarginMin*60000>Math.min(Date.parse(parisIso(d,15,0)),Date.parse(origT.delivery_end||'')||Infinity))continue;
            tasks.push({...retourBase,label:d===dPlan?'Retour':'Retour@'+d,siteCloseMinutes:inferredReturn?1140:closeFor(last?origT.delivery_end:null),earliestDeparture:inferredReturn||first?startIso:parisIso(d,4,0),
              ...(inferredReturn?{convoyageSansPeageAVerifier:true,deadlineEstimated:true}:{}),
              windowKind:'departure',windowStartMs:Date.parse(startIso),windowEndMs:endMs});
          }
        }else if(deliveryDate){
          // 22/12/2026 (Laurent : Retour Cessy→Epagny Metz-Tessy « jamais de transport » ; mission DriiveMe
          // sans delivery_start, delivery_end = repli générique 23:59 posé par parseListe — jamais une heure
          // réelle, cf. commentaire arriveeTxt() plus haut) : utiliser ce repli tel quel comme earliestDeparture
          // place le départ du Retour à ~minuit, ce qui fait rejeter presque tous les trajets réels comme
          // « hors plage de jour ». Seul le cas multi-jours (inferredReturn ci-dessus) estimait déjà un
          // départ réaliste (prise en charge + durée de trajet connue + marge) quand la livraison n'a pas
          // d'heure réelle — même traitement ici pour le cas mono-jour.
          const unknownDeliveryTime=!transportPlannedReturn&&deliveryStartFloor===null;
          const routeHoursSingle=Number(routes.get(m)?.valeur);
          const knownDurationSingle=Number.isFinite(routeHoursSingle)&&routeHoursSingle>0;
          const pickupFloorSingle=Math.max(Date.parse(parisIso(dPlan,9,0))||0,Date.parse(origT.pickup_start||'')||0);
          const estimatedMsSingle=pickupFloorSingle+(knownDurationSingle?routeHoursSingle*3600000:0)+2*securityMarginMin*60000;
          const earliestSingle=unknownDeliveryTime?plancher(departureAfterDelivery(new Date(estimatedMsSingle).toISOString())):plancher(departureAfterDelivery(deliveryStartIso||deliveryDate));
          tasks.push({...retourBase,label:'Retour',siteCloseMinutes:closeFor(origT.delivery_end),earliestDeparture:earliestSingle,
            ...(unknownDeliveryTime?{convoyageSansPeageAVerifier:true,deadlineEstimated:true}:{}),
            ...(deliveryStartIso?{windowKind:'departure',windowStartMs:Date.parse(plancher(departureAfterDelivery(deliveryStartIso))),windowEndMs:deliveryEndMs}:{})});
        }
        if(liveReroutePosition&&livePositions.Aller&&livePositions.Aller.earliest===new Date(liveRerouteAt).toISOString()){
          const target=tasks.find(task=>task.label==='Aller');
          if(target){
            target.from={lat:liveReroutePosition.lat,lon:liveReroutePosition.lon};
            target.fromName='Position GPS actuelle';target.fromAddress=liveReroutePosition.address;target.fromCity=liveReroutePosition.city;target.earliestDeparture=new Date(liveRerouteAt).toISOString();
            target.plannedArrivalDeadline=target.latestArrival||pickupDate;
            target.latestArrival=parisIso(parisServiceDay(new Date(liveRerouteAt).toISOString()),23,59);
            target.afterMissedTransport=true;target.allowJustifiedDelay=true;target.liveGps=true;
            target.approximateFrom=false;target.approximateEndpoint=false;
            target.marginMinutes=securityMarginMin;target.allowShortMargin=false;
            delete target.windowKind;delete target.windowStartMs;delete target.windowEndMs;
          }
        }
        if(liveDelayPlan){
          const shiftedDelivery=liveDelayPlan.deliveryAt;
          if(dest&&homePt)tasks.push({...retourBase,label:'Retour décalé',earliestDeparture:shiftedDelivery});
          if(next&&nextOrigin2&&jonctionLatest)tasks.push({label:'Jonction décalée',from:gp(dest),to:gp(nextOrigin2),
            fromName:'Livraison estimée '+fmtDate(shiftedDelivery),toName:nextOrigin||'Mission suivante',
            fromAddress:deliveryAddress,toAddress:missionAddress(next,'origin'),fromCity:m.to_city||'',toCity:next.from_city||'',
            earliestDeparture:shiftedDelivery,latestArrival:jonctionLatest,pickupWindowImpossible:limiteJonction.impossible,convoyageSansPeageAVerifier:limiteJonction.dureeAConfirmer,marginMinutes:securityMarginMin,
            exactTarget:exactGps(nextOrigin2),approximateFrom:!exact(dest),approximateTo:!exact(nextOrigin2),
            approximateEndpoint:!exact(dest)||!exact(nextOrigin2),allowShortMargin:false});
          const addShiftedSection=(label,title,after,routeText,dayKey)=>{
            if(transportDestinations[label])return;
            const section=document.createElement('section');section.className='cp-transport-direction cp-transport-delayed';
            section.dataset.transportDirection=label;
            const heading=document.createElement('h3');heading.textContent=title;
            const route=document.createElement('p');route.className='cp-transport-route';route.textContent=routeText;
            section.append(heading,route);after.insertAdjacentElement('afterend',section);
            if(typeof pliable==='function')pliable(section,heading);
            transportDestinations[label]=section;transportDays[label]=transportDays[dayKey];
            const legacy=document.createElement('details');legacy.className='cp-transport-sources';
            legacy.dataset.transportSources=label;legacy.hidden=true;section.appendChild(legacy);legacySources[label]=legacy;
          };
          if(dest&&homePt)addShiftedSection('Retour décalé','03 bis · Retour avec livraison décalée',
            transportDestinations.Retour,'Livraison estimée '+fmtDate(shiftedDelivery)+' → '+homeName,'Retour');
          if(next&&nextOrigin2)addShiftedSection('Jonction décalée','02 bis · Mission suivante avec livraison décalée',
            transportDestinations.Jonction,'Livraison estimée '+fmtDate(shiftedDelivery)+' → '+nextOrigin,'Jonction');
        }
        for(const [label,position] of Object.entries(livePositions)){
          if(!position.earliest||onlyJonction)continue;
          const index=tasks.findIndex(t=>t.label===label);
          const base=label==='Retour'?retourBase:tasks[index]||(label==='Aller'?allerBase:null);
          if(!base)continue;
          const task={...base,label,from:{lat:position.lat,lon:position.lon},
            fromName:'Position GPS actuelle',fromAddress:position.address,fromCity:position.city,
            approximateFrom:false,approximateEndpoint:base.approximateTo,
            earliestDeparture:position.earliest,liveGps:true};
          // Une recherche GPS manuelle part maintenant, sans fenêtre héritée de la mission planifiée.
          delete task.windowKind;
          delete task.windowStartMs;
          delete task.windowEndMs;
          if(Date.parse(task.latestArrival)<=Date.parse(position.earliest)){
            task.plannedArrivalDeadline=task.latestArrival;
            task.latestArrival=parisIso(parisServiceDay(position.earliest),23,59);
            delete task.windowKind;
            delete task.windowStartMs;
            delete task.windowEndMs;
          }
          if(index>=0)tasks[index]=task;else tasks.push(task);
        }
        const allTasks=tasks.slice();
        if(onlyJonction){
          const junction=tasks.find(t=>t.label==='Jonction');
          if(!junction||!missedJunctionPosition)return;
          const {lat,lon,address,city}=missedJunctionPosition;
          Object.assign(junction,{from:{lat,lon},fromName:'Position GPS actuelle',fromAddress:address,fromCity:city,earliestDeparture:new Date(missedAt).toISOString(),
            approximateFrom:false,approximateEndpoint:junction.approximateTo});
          tasks.splice(0,tasks.length,junction);
        }else if(junctionOverride){
          const index=tasks.findIndex(t=>t.label==='Jonction');
          if(index>=0)tasks.splice(index,1);
        }
        if(scope&&!onlyJonction){
          const scoped=tasks.filter(t=>t.label===scope||t.label.startsWith(scope+'@'));
          const onSelectedDay=activeDay&&!scope.includes('@')?scoped.filter(t=>transportDays[t.label]===activeDay):scoped;
          const selected=onSelectedDay.find(t=>t.liveGps)||onSelectedDay.find(t=>t.label===scope)||onSelectedDay[0];
          tasks.splice(0,tasks.length,...(selected?[selected]:[]));
        }
        if(!scope&&availableTransportDays.length>1&&activeDay)for(const t of tasks)t.lazy=transportDays[t.label]!==activeDay;
        const commonSignature=JSON.stringify([Hub.VERSION,lireLocal('cp_marche_max_km', 3),(etat.reglages||{}).trottinette===true,lireLocal('cp_trot_vitesse_kmh',15),lireLocal('cp_trot_max_km', 10),(etat.reglages?.domicile_exact || lireLocal('cp_domicile_exact',null))]);
        const taskSignatures=Object.fromEntries(allTasks.map(({lazy,...task})=>[task.label,JSON.stringify([task,commonSignature])]));
        const signature=JSON.stringify([commonSignature,allTasks.map(({lazy,...r})=>r)]);
        const searchSignature=JSON.stringify(tasks.map(t=>[t.label,taskSignatures[t.label]]));
        // 22/11/2026 (cache « visualisé une fois, instantané ensuite ») : une vue déjà calculée pour cette
        // mission existe et rien de pertinent n'a changé (même signature) — on la réaffiche directement,
        // sans recalcul ni requête réseau, au lieu de relancer une recherche complète à chaque clic.
        if(!onlyJonction)panel.cpRefreshStarted=true;
        if(refreshLabel)delete bt.dataset.transportRefreshLabel;
        const cachedViews=!onlyJonction&&stored?.views&&(!refresh||!!refreshLabel)?Object.fromEntries(
          Object.entries(stored.views).filter(([label])=>
            !livePositionFor(label)&&label!==refreshLabel&&!(refreshLabel&&label.startsWith(refreshLabel+'@'))&&!stored.views[label]?.cpCachedPreview&&(
              stored.partSignatures?.[label]===taskSignatures[label]||
              (!stored.partSignatures&&stored.signature===signature)
            )
          )
        ):{};
        const olderJonction=lastViews.Jonction||stored?.views?.Jonction||stored?.olderJonction;
        const recalculatedJonction=tasks.find(t=>t.label==='Jonction'&&!cachedViews.Jonction);
        const previousArrival=recalculatedJonction&&!recalculatedJonction.liveGps?Hub.previousArrivalJourneys(recalculatedJonction,olderJonction):[];
        const resetLabels=tasks.map(t=>t.label);
        for(const label of resetLabels){delete labelState[label];delete pendingViews[label];}
        for(const [label,view] of Object.entries(cachedViews)){
          masquerRecherche(label);
          const savedAt=view.savedAt||stored.savedAt;
          lastViews[label]=pendingViews[label]={...view,savedAt};
          labelState[label]={done:true,total:view.total};
        }
        if(previousArrival.length)pendingViews.Jonction={task:recalculatedJonction,total:0,done:false,previousArrival};
        const junctionHasPrevious=!!previousArrival.length;
        renderPending();
        const remainingTasks=tasks.filter(t=>!cachedViews[t.label]);
        const bindCachedSearches=session=>{
          for(const label of Object.keys(cachedViews)){
            const live=session.view(label);
            if(!live?.searchExtra)continue;
            // renderPending() has already consumed pendingViews; restore the displayed cache and bind its live search.
            const current=pendingViews[label]||lastViews[label]||cachedViews[label];
            if(!current)continue;
            const bound={...current,extraSession:live.extraSession,searchExtra:live.searchExtra,recalculateExtra:live.recalculateExtra,cpExtraReady:true};
            lastViews[label]=pendingViews[label]=bound;
          }
          renderPending();
        };
        if(onlyJonction){junctionOverride=true;junctionHub?.dispose();junctionHub=null;}
        else{
          if(!individual)transportHub=null;
        }
        const isObsoleteGps=(label,view)=>{
          const position=livePositionFor(label);
          return position&&!(onlyJonction&&label==='Jonction')&&
            (!view.task?.liveGps||view.task.earliestDeparture!==position.earliest);
        };
        const displayUpdate=(label,view)=>{
          if(isObsoleteGps(label,view))return;
          if(!panel.isConnected||$('feuille').hidden||!transportDestinations[label]||(!onlyJonction&&junctionOverride&&label==='Jonction'))return;
          maybeStartLiveReroute(label,view);
          labelState[label]={done:view.done,total:view.total||view.previousArrival?.length||0};
          if(!view.done){
            afficherRecherche(label,view);
            if(view.total>0){
              pendingViews[label]={...view,cpPartialPreview:true};
              if(!panel.__cpPartialTimer){
                const flushPartial=()=>{
                  panel.__cpPartialTimer=null;
                  if(!panel.isConnected||$('feuille').hidden)return;
                  if(performance.now()-dernierDefilement<250)panel.__cpPartialTimer=setTimeout(flushPartial,250);
                  else renderPending();
                };
                panel.__cpPartialTimer=setTimeout(flushPartial,350);
              }
            }
            return;
          }
          const badge=rechercheBadges[label];
          if(badge?.isConnected){badge.percent=badge.bar.value=100;mettreAJourProgression(badge);}
          if(view.total>0)lastViews[label]=view;
          const candidate=lastViews[label]||stored?.views?.[label];
          const previous=!view.task?.liveGps&&sameTransportEndpoints(candidate,view.task)?candidate:null;
          pendingViews[label]=view.total>0||!previous?.total?view:{...previous,cpCachedPreview:true,cpExtraReady:true,extraSession:view.extraSession,searchExtra:view.searchExtra,savedAt:previous.savedAt||stored?.savedAt};
          if(!view.total&&previous?.total)masquerRecherche(label);
          const flush=()=>{
            if(!panel.isConnected||$('feuille').hidden)return;
            if(performance.now()-dernierDefilement<250){panel.__cpDefer=setTimeout(flush,300);return;}
            renderPending();
          };
          clearTimeout(panel.__cpDefer);
          panel.__cpDefer=setTimeout(flush,performance.now()-dernierDefilement<250?300:0);
        };
        const ownSearch=onlyJonction?null:transportSearches.get(searchKey);
        const existingSearch=ownSearch||(!onlyJonction&&!refresh&&[...transportSearches.entries()].find(([key,search])=>
          key.startsWith(memoryKey+'|')&&search.signature===searchSignature)?.[1]);
        // 30/11/2026 (Laurent : « rien ne s'affiche », fiche figée tant que la page n'est pas rechargée) :
        // une recherche abandonnée en plein calcul (ex. le rafraîchissement automatique au suivi GPS qui
        // reconstruit toute la fiche et reclique sur le bouton pendant qu'une recherche tournait encore,
        // cf. suivreHorloge plus haut) reste dans transportSearches sans jamais recevoir le moindre résultat
        // (ses promesses/worker restent orphelins), car detach() ne la détruit que si pending est vide. Tant
        // que la page n'est pas rechargée, chaque nouveau clic la réutilisait telle quelle (même signature),
        // rejouait un attach() qui ne rejoue RIEN (updates vide) et n'affichait donc jamais aucun résultat ni
        // aucun indicateur de recherche — recharger la page (qui vide transportSearches) était le seul moyen
        // de s'en sortir. On ne réutilise donc une recherche existante que si elle a déjà produit un résultat
        // (updates non vide) ou qu'elle est encore raisonnablement récente (moins de 3 min, le budget le plus
        // long d'un moteur national/correspondances étant de 150 s) ; sinon on la considère abandonnée et on
        // relance une recherche neuve (existingSearch?.dispose() juste en dessous s'en charge).
        const existingSearchUsable=existingSearch&&(
          (existingSearch.pending?.size===0&&existingSearch.updates.size>0&&Array.from(existingSearch.updates.values()).every(u=>u.view.done))
          || Date.now()-existingSearch.createdAt<180000
        );
        if(existingSearchUsable&&!refresh&&existingSearch.signature===searchSignature){
          attachedSearches.add(existingSearch);
          transportHub=existingSearch.session;
          existingSearch.attach(panel,displayUpdate);
          bindCachedSearches(existingSearch.session);
          startDayLabels(activeDay);
          return true;
        }
        if(!tasks.length){if(ownSearch&&ownSearch.signature!==searchSignature)ownSearch.dispose();return true;}
        for(const t of remainingTasks){
          if(hubHosts[t.label]&&!(t.label==='Jonction'&&junctionHasPrevious)&&!hubHosts[t.label].dataset.cpCachedPreview){
            const candidate=lastViews[t.label]||stored?.views?.[t.label];
            const previous=!t.liveGps&&sameTransportEndpoints(candidate,t)?candidate:null;
            if(previous?.total)pendingViews[t.label]={...previous,savedAt:previous.savedAt||stored?.savedAt,cpCachedPreview:true};
            else hubHosts[t.label].hidden=true;
          }
          if(!t.lazy)afficherRecherche(t.label);
        }
        renderPending();
        ownSearch?.dispose();
        if(individual&&refresh){
          const automatic=transportSearches.get(memoryKey+'|automatique');
          if(automatic?.signature===searchSignature)automatic.dispose();
        }
        const search=onlyJonction?null:{
          signature:searchSignature,views:{},updates:new Map(),pending:new Set(),createdAt:Date.now(),
          attach(owner,listener){
            this.owner=owner;this.listener=listener;
            for(const [label,{view,updatedAt}] of this.updates){
              listener(label,view.done?view:{...view,remainingMs:Math.max(0,view.remainingMs-(Date.now()-updatedAt))});
            }
          },
          detach(owner){
            if(this.owner!==owner)return;
            this.owner=null;this.listener=null;
            if(!this.pending.size)this.dispose();
          },
          dispose(){
            if(transportSearches.get(searchKey)===this)transportSearches.delete(searchKey);
            attachedSearches.delete(this);
            this.session?.dispose();
          }
        };
        if(search){
          search.attach(panel,displayUpdate);
          attachedSearches.add(search);
          transportSearches.set(searchKey,search);
        }
        let router=null;
        try{router=Hub.cachedRouter(window.CPTransportWalking?.createRouter({fetcher:regionalFetch,maxRequests:150,intervalMs:1100}),{storage:window.CPAccount?.storage});}catch(_){}
        const scooterOn = (etat.reglages || {}).trottinette === true;
        let scooterRouter = null;
        if (scooterOn) { try { scooterRouter = Hub.cachedRouter(window.CPTransportWalking?.createRouter({ fetcher: regionalFetch, maxRequests: 60, intervalMs: 1100, mode: 'bicycle', cyclingSpeed: Number(lireLocal('cp_trot_vitesse_kmh', 15)) }), { storage: window.CPAccount?.storage, key: 'cp_trottinette_v1' }); } catch (_) {} }
        const fareFor=leg=>{
          // Tarifs prouvés uniquement (grilles officielles datées), jamais estimés.
          try{const f=window.CPTransportFareGrids?.fareFor(leg);if(f)return f;}catch(_){}
          return null;
        };
        // OJP Suisse : relais serveur uniquement, jamais de jeton côté app (api.session reste privé à l'utilisateur
        // connecté). Session absente ou expirée : le fournisseur OJP se désactive silencieusement (comme les autres
        // moteurs sans accès), sans message d'erreur ni blocage du reste des fiches.
        const ojpSession=api?.connecte?{url:api.url,cle:api.cle,accessToken:api.session.access_token}:null;
        // Les GTFS-Flex sont affichés comme informations de service, jamais comme trajets datés inventés.
        const flexByLabel=new Map();
        const frequencyByLabel=new Map();
        const frequencyFor=label=>[...(frequencyByLabel.get(label)?.values()||[])];
        const flexFor=label=>[...(flexByLabel.get(label)?.values()||[])].flat();
        const hubFetch=refresh?(url,init)=>regionalFetch(url,{...init,cache:'no-store'}):regionalFetch;
        // 14/12/2026 (Laurent : « il faut trouver la solution fiable », reproduction réelle en direct dans le
        // navigateur du cycle complet Epagny Metz-Tessy → Voiron) : createSession plafonne chaque moteur à
        // min(maxProviderMs, son propre timeoutMs). Or P.local_correspondances (connectionBudget, ci-dessous
        // dans transport-mission-hub.js) a déjà été relevé le 12/12/2026, à la demande explicite de Laurent
        // (« il ne faut pas limiter à 90 secondes »), jusqu'à 300 000 ms pour les cas lourds — de même pour
        // les moteurs nationaux (SNCF/FlixBus/BlaBlaCar GTFS), dont le budget peut atteindre 120 000 ms pour un
        // gros flux. maxProviderMs valait pourtant encore 90 000 ici, neutralisant silencieusement CES DEUX
        // correctifs déjà livrés : le moteur « Correspondances entre réseaux » (et parfois un moteur national)
        // finissait donc toujours en erreur « délai dépassé (90 s) » pile au plafond générique, quel que soit
        // le budget plus généreux que connectionBudget/budget lui avait réellement accordé — reproduit et
        // confirmé en direct (le moteur épuisait les 90 s sans résultat, alors que son propre budget calculé
        // dépassait largement cette valeur). Relevé à 300 000 ms pour laisser chaque moteur utiliser le budget
        // qui lui est réellement destiné ; les autres moteurs (tous avec un timeoutMs propre ≤ 85 000 ms) ne
        // sont pas affectés, Math.min() ne pouvant qu'autoriser plus de temps, jamais moins.
        const session=Hub.createSession({tasks:tasks.map(t=>cachedViews[t.label]?{...t,extraOnly:true}:t),router,fareFor,timeoutMs:35000,maxProviderMs:300000,walkMaxKm:Number(lireLocal('cp_marche_max_km', 3)),scooterRouter,scooter:{enabled:scooterOn,maxKm:Number(lireLocal('cp_trot_max_km', 10)),speedKmh:Number(lireLocal('cp_trot_vitesse_kmh',15))},
          providers:Hub.makeProviders(window,{fetcher:hubFetch,feedSizes:transportFeedSizes,stopGrid:transportStopGrid,regionalEndpoint:window.CP_REGIONAL_ROUTING_ENDPOINT,
            nationalGTFSResources:window.CP_NATIONAL_GTFS_RESOURCES||{},ojpSession,
            onFrequencyWindows:({task:gtfsTask,network,windows})=>{
              const label=gtfsTask?.label;
              if(!label||(!search&&!panel.isConnected))return;
              let entries=frequencyByLabel.get(label);
              if(!entries){entries=new Map();frequencyByLabel.set(label,entries);}
              for(const w of windows){
                const key=JSON.stringify([network,w.date,w.tripId,w.from,w.to,w.windowStart,w.windowEndExclusive]);
                entries.set(key,{...w,network});
              }
            },
            onFlexCandidates:({task:gtfsTask,network,candidates})=>{
              const label=gtfsTask?.label;
              if(!label||(!search&&!panel.isConnected))return;
              let byNetwork=flexByLabel.get(label);
              if(!byNetwork){byNetwork=new Map();flexByLabel.set(label,byNetwork);}
              byNetwork.set(network,(Array.isArray(candidates)?candidates:[]).map(c=>({...c,network})));
            },
            // OTP2 : moteur supplémentaire, actif seulement si un serveur HTTPS est configuré (aucun par défaut).
            lyonCoachAccess:true,
            allowOTP:!!window.CP_OTP_ENDPOINT&&!!window.CPOTPClient?.buildQuery,
            otpEndpoint:window.CP_OTP_ENDPOINT,otpQuery:window.CPOTPClient?.buildQuery,otpTimeoutMs:30000}),
          onUpdate:(label,view)=>{
            if(cachedViews[label])return;
            if(search&&transportSearches.get(searchKey)!==search)return;
            if(isObsoleteGps(label,view)){
              if(view.done)search?.pending.delete(label);
              return;
            }
            view={...view,flexCandidates:flexFor(label),frequencyWindows:frequencyFor(label)};
            if(label==='Jonction'&&previousArrival.length)view.previousArrival=Hub.previousOnly(previousArrival,view);
            maybeStartLiveReroute(label,view);
            maybeShiftMissionAfterLatePickup(label,view);
            if(view.done&&scope==='Jonction décalée'&&!individual&&!refresh&&!delayedReturnQueued&&transportDestinations['Retour décalé']){
              delayedReturnQueued=true;
              queueMicrotask(()=>{if(panel.isConnected&&!$('feuille').hidden)startTransportHub(false,'Retour décalé');});
            }
            if(!search){displayUpdate(label,view);return;}
            search.updates.set(label,{view,updatedAt:Date.now()});
            if(view.done)search.pending.delete(label);
            else search.pending.add(label);
            const latest=transportViewCache.get(memoryKey)||stored;
            const candidate=latest?.views?.[label];
            const hasJourneys=v=>!!(v&&(v.picks?.length||v.others?.length||v.alternatives?.length));
            const firstJourneys=!hasJourneys(candidate)&&view.total>0&&hasJourneys(view);
            if(view.done||firstJourneys){
              const savedAt=Date.now();
              const previous=!view.task?.liveGps&&sameTransportEndpoints(candidate,view.task)?candidate:null;
              if(!view.done)search.views[label]={...view,cpCachedPreview:true,savedAt};
              else if(view.total>0||!previous?.total)search.views[label]={...view,savedAt};
              else {
                search.views[label]={...previous,cpCachedPreview:true};
              }
              if(previous?.extraRetained&&JSON.stringify(previous.task)===JSON.stringify(view.task))search.views[label].extraRetained=previous.extraRetained;
              // Conserver les autres jours jusqu'à ce que leurs nouveaux résultats soient prêts.
              const retained=latest?.views||{};
              const views={...retained,...search.views};
              const entry={signature,partSignatures:{...latest?.partSignatures,...Object.fromEntries(Object.keys(search.views).filter(k=>!search.views[k].cpCachedPreview).map(k=>[k,taskSignatures[k]]))},views,savedAt,...(olderJonction&&!views.Jonction?{olderJonction}:{})};
              transportViewCache.set(memoryKey,entry);
              clearTimeout(transportSaveTimers.get(memoryKey));
              const persist=()=>{
                if(performance.now()-dernierDefilement<250){
                  transportSaveTimers.set(memoryKey,setTimeout(persist,300));
                  return;
                }
                transportSaveTimers.delete(memoryKey);
                if(transportViewCache.get(memoryKey)===entry)saveTransportViews(cacheKey,cleVues,entry);
                if(cacheKey)limiterVuesTransport(memoryKey);
              };
              if(firstJourneys){
                transportSaveTimers.delete(memoryKey);
                saveTransportViews(cacheKey,cleVues,entry);
                if(cacheKey)limiterVuesTransport(memoryKey);
              }else transportSaveTimers.set(memoryKey,setTimeout(persist,300));
            }
            search.listener?.(label,view);
            if(!search.owner&&!search.pending.size)search.dispose();
          }});
        bindCachedSearches(session);
        session.signatureKey=searchSignature;
        if(onlyJonction)junctionHub=session;
        else{search.session=transportHub=session;startDayLabels(activeDay);}
        return true;
      };
      const hubObserver=typeof MutationObserver==='function'?new MutationObserver(()=>{
        if(!panel.isConnected||panel.hidden||$('feuille').hidden){
          for(const search of attachedSearches)search.detach(panel);
          attachedSearches.clear();junctionHub?.dispose();panel.cpGeocodeAbort?.abort();
          clearTimeout(missedConnectionTimer);
          clearInterval(progressTimer);clearTimeout(panel.__cpDefer);clearTimeout(panel.__cpPartialTimer);
          panel.dataset.cpSessionStopped = 'true';
          transportHub=null;junctionHub=null;hubObserver.disconnect();
        }
      }):null;
      hubObserver?.observe($('feuille'),{childList:true,subtree:true,attributes:true,attributeFilter:['hidden']});
      bt.cpRefreshHub=startTransportHub;
      // 15/12/2026 (Laurent : « le bouton visualisation des transports ne doit pas lancer immédiatement une
      // recherche ») : jusqu'ici, la simple ouverture du panneau lançait toujours startTransportHub(), donc une
      // vraie recherche réseau/worker, même pour juste consulter une fiche déjà vue. Première consultation
      // (aucun résultat enregistré pour cette mission) : on n'affiche rien et on ne lance rien — les boutons
      // « 🔄 Actualiser » ci-dessus (par trajet) restent le seul déclencheur, inchangés, appelant déjà
      // startTransportHub(...) explicitement. Déjà consultée (un résultat existe, même ancien) : on l'affiche
      // tel quel via renderPending()/cpCachedPreview — mécanisme déjà utilisé plus haut pour le cache à signature
      // identique (22/11/2026), ici volontairement sans vérifier la signature puisqu'il s'agit seulement de
      // montrer le dernier résultat connu, pas de décider s'il est encore valable. Une actualisation
      // explicitement demandée (bt.dataset.transportRefreshAt, posé par « Actualiser maintenant » ci-dessus ou
      // par le recalcul GPS plus haut) continue à lancer la recherche tout de suite, comme avant.
      if(bt.dataset.transportRefreshAt){
        startTransportHub();
      }else{
        const montrerGardes=()=>{
        const stored=transportViewCache.get(transportMemoryKey)||(transportAccountKey?lireLocal(transportAccountKey,{})[cleVues]:null);
        let hasCache=false;
        for(const [label,view] of Object.entries(stored?.views||{})){
          if(!transportDestinations[label]||lastViews[label]||!(view?.total>0))continue;
          lastViews[label]=pendingViews[label]={...view,cpCachedPreview:true};
          labelState[label]={done:true,total:view.total};
          hasCache=true;
        }
        if(hasCache)renderPending();
          return !!stored;
        };
        // Pas gardée sur l'appareil faute de place : la copie du serveur.
        if(!montrerGardes())transportsSync()?.recuperer('vue:'+cleVues).then(ok=>{if(ok&&panel.isConnected)montrerGardes();}).catch(()=>{});
      }
      // Les recherches secondaires sont chargées à la demande quand les résultats sont déjà disponibles.
      function initializeTransportSources(){
      // Réveil du serveur OTP2 (démarrage à froid) dès l'ouverture des transports : une requête légère, au plus une fois toutes les 5 min.
      try{
        const ep=window.CP_OTP_ENDPOINT,now=Date.now();
        if(typeof ep==='string'&&/^https:\/\//i.test(ep)&&now-(window.__cpOtpWarm||0)>300000){
          window.__cpOtpWarm=now;
          fetch(ep,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({query:'{__typename}'})}).catch(()=>{});
        }
      }catch(_){}
      const renderLocalCards=({task,itineraries,candidates})=>{
        try{if(hubFor(task.label)&&window.CPTransportHub&&!(junctionOverride&&task.label==='Jonction'))hubFor(task.label).ingest(task.label,'GTFS local',window.CPTransportHub.fromGTFS(Array.isArray(candidates)&&candidates.length?candidates:itineraries));}catch(_){}
        // Le moteur GTFS alimente déjà les cartes unifiées. Ne plus fabriquer de
        // seconde liste de résultats (ancienne présentation 'horaires locaux').
        return;
        if(!panel.isConnected||panel.hidden||$('feuille').hidden||!transportDestinations[task.label])return;
        localCards[task.label]?.remove();
        const host=document.createElement('div');host.className='cp-transport-local';localCards[task.label]=host;
        (legacySources[task.label]||transportDestinations[task.label]).appendChild(host);
        if(!itineraries.length){host.textContent='Pas d’horaire local compatible dans les données consultées.';return;}
        const rows=itineraries.map(row=>({...row,legs:Array.isArray(row.legs)&&row.legs.length?row.legs:[{line:row.line,from:row.originStop?.name||row.from,to:row.destinationStop?.name||row.to,departure:row.departure,arrival:row.arrival}]}));
        const normalized=window.CPTransportAdapters?.adaptGTFS(rows,'Réseau local')||[];
        const ranked=window.CPTransportRanking?.rank(normalized,{direction:task.label==='Retour'?'return':'outbound',deadline:task.latestArrival,earliestDeparture:task.earliestDeparture,marginMinutes:15})||[];
        showRegionalChoices(host,ranked,task.label+' · horaires locaux');
      };
      // GTFS candidate search: one worker for the open panel, no mission writes.
      if (window.CPGTFSAgenda && window.CPGTFSWorker) {
        let gtfsTaskSignature = null;
        const runGTFS = () => {
        if (!panel.isConnected || panel.hidden || $('feuille').hidden) return;
        const point = gps => transportAddressPoint(gps) ?
          {lat:Number(gps.lat),lon:Number(gps.lng)} : null;
        const homeLat = etat.reglages?.domicile_lat, homeLon = etat.reglages?.domicile_lng;
        const homePoint = homeLat != null && homeLon != null && homeLat !== '' && homeLon !== '' &&
          Number.isFinite(Number(homeLat)) && Number.isFinite(Number(homeLon)) ?
          {lat:Number(homeLat),lon:Number(homeLon)} : null;
        const gtfsTasks = [];
        if (pickupDate) gtfsTasks.push({label:'Aller',from:homePoint,
          to:point(G.coordonnees(m,'origin')),latestArrival:pickupDate,marginMinutes:securityMarginMin});
        if (deliveryDate) gtfsTasks.push({label:'Retour',from:point(G.coordonnees(m,'destination')),
          to:homePoint,earliestDeparture:deliveryDate});
        if (next && deliveryDate && next.pickup_start) gtfsTasks.push({label:'Jonction',
          from:point(G.coordonnees(m,'destination')),to:point(G.coordonnees(next,'origin')),
          earliestDeparture:deliveryDate,latestArrival:next.pickup_start,marginMinutes:securityMarginMin});
        const signature = JSON.stringify(gtfsTasks);
        if (signature === gtfsTaskSignature) return;
        stopGTFSTransports();
        for(const host of Object.values(localCards))host.remove();
        panel.querySelector('[data-gtfs-agenda]')?.remove();
        gtfsAgendaSession = window.CPGTFSAgenda.mount(sourcePanel,{tasks:gtfsTasks,onResults:renderLocalCards,
          getSibraPass:()=>sibraPassControls?.getPass()||null,
          ...(Array.isArray(window.CP_GTFS_AGENDA_RESOURCES) ? {resources:window.CP_GTFS_AGENDA_RESOURCES} : {})});
        gtfsTaskSignature = signature;
        };
        bt.cpRefreshGTFS = runGTFS;
        runGTFS();
      }
      if (next) pointsMission(next, () => {
        if (!panel.isConnected || panel.hidden || $('feuille').hidden || $('btnTransportsMission') !== bt) return;
        bt.cpRefreshGTFS?.();
        bt.cpRefreshRegional?.();
        bt.cpRefreshHub?.();
      });
      // Swiss public transport connections for an accepted mission junction.
      // Results are advisory until realtime validity and exact walking approaches are checked.
      if (window.CPSwissTransport && next && deliveryDate && next.pickup_start) {
        const swissFrom = G.coordonnees(m, 'destination');
        const swissTo = G.coordonnees(next, 'origin');
        const nextPickupMs = Date.parse(next.pickup_start);
        const swissZone = p => !window.CPTransportHub?.inSwissArea || (p && window.CPTransportHub.inSwissArea({lat:Number(p.lat),lon:Number(p.lng)}));
        if (transportAddressPoint(swissFrom) && transportAddressPoint(swissTo) && (swissZone(swissFrom) || swissZone(swissTo)) &&
            Number.isFinite(nextPickupMs) && nextPickupMs > Date.parse(deliveryDate)) {
          const swissStatus = document.createElement('div');
          swissStatus.className = 'doux';
          swissStatus.setAttribute('role', 'status');
          swissStatus.textContent = 'Jonction suisse : recherche des bus, trams et trains…';
          sourcePanel.appendChild(swissStatus);
          window.CPSwissTransport.plan({
            from: {lat:swissFrom.lat, lon:swissFrom.lng},
            to: {lat:swissTo.lat, lon:swissTo.lng},
            when: deliveryDate,
            limit: 6
          }).then(options => {
            if (!swissStatus.isConnected) return;
            const departureMs = Date.parse(deliveryDate);
            const compatible = options.filter(option => {
              const start = Date.parse(option.departure);
              const end = Date.parse(option.arrival);
              return Number.isFinite(start) && Number.isFinite(end) &&
                start >= departureMs && end <= nextPickupMs - securityMarginMin * 60000;
            }).slice(0, 5);
            const diagnostic = options.diagnostic;
            const diagnosticLabel = diagnostic && diagnostic.status === 'success' ? ' (API : ' + diagnostic.valid + '/' + diagnostic.received + ' horaires valides)' : '';
            swissStatus.textContent = compatible.length ?
              'Jonction suisse : ' + compatible.length +
              ' proposition(s) indicatives' + diagnosticLabel + '. Prix et circulation non confirmés :' :
              'Jonction suisse : aucune proposition compatible' + diagnosticLabel + '. Transport non confirmé — vérifiez vous-même.';
            compatible.forEach(option => {
              const line = document.createElement('p');
              const legs = option.sections.map(s => [s.mode === 'WALK' ? '🚶 Marche' : s.mode,s.line,s.from && s.to ? s.from+' → '+s.to : '',s.mode === 'WALK' && Number.isFinite(s.walkSeconds) ? Math.ceil(s.walkSeconds/60)+' min à pied' : ''].filter(Boolean).join(' ')).join(' · ');
              line.textContent = formatParis(option.departure) + ' → ' +
                formatParis(option.arrival) + ' · ' + legs +
                ' · avance avant prochaine mission : ' + Math.max(0,Math.floor((nextPickupMs-Date.parse(option.arrival))/60000)) + ' min (marge de sécurité requise : ' + securityMarginMin + ' min, approche exacte non vérifiée)' +
                ' · tarif non communiqué · Transport non confirmé — vérifiez vous-même.';
              swissStatus.appendChild(line);
            });
          }).catch(() => {
            if (swissStatus.isConnected) swissStatus.textContent =
              'Jonction suisse : service indisponible. Transport non confirmé — vérifiez vous-même.';
          });
        }
      }
      // Regional refresh slots: rerun only the tasks whose precise inputs change.
      const regionalRefreshers = [];
      const regionalActive = () => panel.isConnected && !panel.hidden &&
        !$('feuille').hidden && $('btnTransportsMission') === bt;
      const regionalControllers=new Set();
      const regionalObserver=typeof MutationObserver==='function'?new MutationObserver(()=>{
        if(!regionalActive()){
          for(const controller of regionalControllers)controller.abort();
          regionalControllers.clear();regionalObserver.disconnect();
        }
      }):null;
      regionalObserver?.observe($('feuille'),{childList:true,subtree:true,attributes:true,attributeFilter:['hidden']});
      const regionalPoint = gps => transportAddressPoint(gps) ?
        {lat:Number(gps.lat),lon:Number(gps.lng)} : null;
      const regionalHome = () => {
        const lat = etat.reglages?.domicile_lat, lon = etat.reglages?.domicile_lng;
        return lat != null && lon != null && lat !== '' && lon !== '' ?
          {lat:Number(lat),lon:Number(lon)} : null;
      };
      const regionalSlot = (direction, inputs, render) => {
        let signature = null, previous = null, controller = null;
        const refresh = () => {
          if (!regionalActive()) return;
          const key = JSON.stringify(inputs());
          if (key === signature) return;
          signature = key;
          controller?.abort();regionalControllers.delete(controller);
          controller=new AbortController();regionalControllers.add(controller);
          previous?.remove();
          previous = document.createElement('div');
          previous.setAttribute('data-regional-slot', '');
          (transportDestinations[direction]||sourcePanel).appendChild(previous);
          render(previous,controller.signal);
        };
        regionalRefreshers.push(refresh);
        refresh();
      };
      bt.cpRefreshRegional = () => regionalRefreshers.forEach(refresh => refresh());
      regionalSlot('Jonction', () => [regionalPoint(G.coordonnees(m,'destination')),regionalPoint(next && G.coordonnees(next,'origin')),deliveryDate,next?.pickup_start,securityMarginMin], (panel,signal) => {
      // Regional journeys use a configured endpoint or the public M provider,
      // only when both mission endpoints have exact GPS.
      if (regionalEngineReady && regionalProviderReady && next && deliveryDate) {
        const finishGps = G.coordonnees(m, 'destination');
        const nextGps = G.coordonnees(next, 'origin');
        if (transportAddressPoint(finishGps) && transportAddressPoint(nextGps) &&
            regionalPointsReady({lat:finishGps.lat,lon:finishGps.lng},{lat:nextGps.lat,lon:nextGps.lng})) {
          const regionalStatus = document.createElement('div');
          regionalStatus.className = 'doux';
          regionalStatus.setAttribute('role', 'status');
          regionalStatus.textContent = 'Jonction régionale : recherche des correspondances…';
          panel.appendChild(regionalStatus);
          window.CPRegionalRouting.plan({
            signal,
            endpoint: window.CP_REGIONAL_ROUTING_ENDPOINT,
            from: {lat: finishGps.lat, lon: finishGps.lng},
            to: {lat: nextGps.lat, lon: nextGps.lng},
            departure: deliveryDate,
            refresh: !!bt.dataset.transportRefreshAt,
            fetcher: regionalFetch
          }).then(answer => {
            if (!regionalActive() || !regionalStatus.isConnected) return;
            const options = window.CPRegionalRouting.feasibleBetween(
              answer.itineraries, deliveryDate, next.pickup_start, securityMarginMin);
            regionalStatus.textContent = options.length ?
              'Jonction régionale : ' + options.length +
              ' proposition(s) théoriques, horaires et circulation à vérifier :' :
              'Jonction régionale : aucune correspondance compatible avec la marge minimale de 5 min. Transport non confirmé — vérifiez vous-même.';
            if (window.CPTransportAdapters && window.CPTransportRanking && options.length) {
              const ranked = window.CPTransportRanking.rank(
                window.CPTransportAdapters.withVerifiedFares(window.CPTransportAdapters.adaptRegional(options,'Régional')),
                {deadline:next.pickup_start,earliestDeparture:deliveryDate,marginMinutes:securityMarginMin});
              if (ranked.length) {
                showRegionalChoices(regionalStatus, ranked, 'Jonction mission · comparer');
              }
            }
            options.slice(0, 5).forEach(option => {
              const line = document.createElement('p');
              const legs = option.legs.map(leg => [
                leg.mode, leg.route, leg.from + ' → ' + leg.to
              ].filter(Boolean).join(' ')).join(' · ');
              line.textContent = formatParis(option.startTime) + ' → ' +
                formatParis(option.endTime) + ' · ' + legs +
                ' · horaire théorique, transport non confirmé.';
              regionalStatus.appendChild(line);
            });
          }).catch(() => {
            if (regionalActive() && regionalStatus.isConnected) regionalStatus.textContent =
              'Service régional indisponible ou incompatible. Transport non confirmé — vérifiez vous-même.';
          });
        }
      }
      });
      // Swiss API: outbound and return suggestions. Home coordinates may be a city centre.
      // Only show indicative options; never imply door-to-door or realtime confirmation.
      if (window.CPSwissTransport) {
        const homeLat = Number(etat.reglages?.domicile_lat);
        const homeLon = Number(etat.reglages?.domicile_lng);
        const homeReady = etat.reglages?.domicile_lat != null &&
          etat.reglages?.domicile_lng != null &&
          window.CPSwissTransport.point({lat:homeLat,lon:homeLon});
        // Ne pas interroger l'API suisse pour un trajet entièrement hors Suisse / Grand Genève.
        const swissRelevant = (a, b) => !window.CPTransportHub?.inSwissArea ||
          window.CPTransportHub.inSwissArea({lat:Number(a.lat),lon:Number(a.lon)}) ||
          window.CPTransportHub.inSwissArea({lat:Number(b.lat),lon:Number(b.lon)});
        const swissSuggestions = (label, from, to, when, arriveBy, accept) => {
          if (!swissRelevant(from, to)) return;
          const status = document.createElement('div');
          status.className = 'doux';
          status.setAttribute('role', 'status');
          status.textContent = label + ' suisse : recherche des correspondances…';
          sourcePanel.appendChild(status);
          window.CPSwissTransport.plan({from,to,when,arriveBy,limit:6})
            .then(results => {
              if (!status.isConnected) return;
              const valid = results.filter(accept).slice(0,5);
              const diagnostic = results.diagnostic;
              const diagnosticLabel = diagnostic && diagnostic.status === 'success' ? ' (API : ' + diagnostic.valid + '/' + diagnostic.received + ' horaires valides)' : '';
              status.textContent = valid.length ?
                label + ' suisse : ' + valid.length + ' proposition(s) indicatives' + diagnosticLabel + '. Accès aux adresses exactes et temps de marche non vérifiés :' :
                label + ' suisse : aucun itinéraire compatible' + diagnosticLabel + '. Transport non confirmé — vérifiez vous-même.';
              valid.forEach(result => {
                const line = document.createElement('p');
                const legs = result.sections.map(s =>
                  [s.mode === 'WALK' ? '🚶 Marche' : s.mode,s.line,s.from && s.to ? s.from+' → '+s.to : '',s.mode === 'WALK' && Number.isFinite(s.walkSeconds) ? Math.ceil(s.walkSeconds/60)+' min à pied' : ''].filter(Boolean).join(' ')).join(' · ');
                line.textContent = formatParis(result.departure) + ' → ' +
                  formatParis(result.arrival) + ' · ' + legs +
                  (label === 'Aller' && Number.isFinite(Date.parse(pickupDate)) ? ' · avance avant prise en charge : ' + Math.max(0,Math.floor((Date.parse(pickupDate)-Date.parse(result.arrival))/60000)) + ' min (marge de sécurité requise : ' + securityMarginMin + ' min)' : '') +
                  ' · tarif non communiqué · Transport non confirmé — vérifiez vous-même.';
                status.appendChild(line);
              });
            }).catch(() => {
              if (status.isConnected) status.textContent =
                label + ' suisse : service indisponible. Transport non confirmé — vérifiez vous-même.';
            });
        };
        if (homeReady && pickupDate && Number.isFinite(Date.parse(pickupDate))) {
          const pickupGps = G.coordonnees(m,'origin');
          if (transportAddressPoint(pickupGps)) {
            const limit = Date.parse(pickupDate) - securityMarginMin * 60000;
            swissSuggestions('Aller',{lat:homeLat,lon:homeLon},
              {lat:pickupGps.lat,lon:pickupGps.lng},new Date(limit).toISOString(),true,
              r => Number.isFinite(Date.parse(r.departure)) &&
                Number.isFinite(Date.parse(r.arrival)) && Date.parse(r.arrival)<=limit);
          }
        }
        if (homeReady && deliveryDate && Number.isFinite(Date.parse(deliveryDate))) {
          const finishGps = G.coordonnees(m,'destination');
          if (transportAddressPoint(finishGps)) {
            const earliest = Date.parse(deliveryDate);
            swissSuggestions('Retour',{lat:finishGps.lat,lon:finishGps.lng},
              {lat:homeLat,lon:homeLon},deliveryDate,false,
              r => Number.isFinite(Date.parse(r.departure)) &&
                Number.isFinite(Date.parse(r.arrival)) && Date.parse(r.departure)>=earliest);
          }
        }
      }
      // Présentation gare-à-gare historique désactivée : elle doublonnait les cartes
      // de la fiche et invitait à chercher manuellement des arrêts. Le moteur SNCF
      // reste actif via CPTransportMissionHub.makeProviders (sncf_fallback), où ses
      // résultats sont comparés aux autres modes et marches porte-à-porte.
      // Conserver temporairement l'ancien code pour retrait après tests de régression.
      if (false && window.CPSncfFallback && typeof window.CPSncfFallback.plan === 'function') {
        const homeStation = () => {
          const name=String(etat.reglages?.domicile_ville || '').trim();
          return {name,point:etat.reglages?.domicile_lat != null && etat.reglages?.domicile_lng != null ?
            {lat:etat.reglages.domicile_lat,lon:etat.reglages.domicile_lng} : G.trouverVille(name)};
        };
        const stationKey = station => [station.name,station.point?.lat ?? null,station.point?.lon ?? station.point?.lng ?? null];
        const missionStation = (mission,side) => ({
          name:String((side === 'origin' ? mission.from_city : mission.to_city) || ''),
          point:G.coordonnees(mission,side)
        });
        const railSearch = (label,inputs) => regionalSlot(label, () => {
          const v=inputs();
          return [stationKey(v.fromStation),stationKey(v.toStation),v.when,v.arriveBy,v.latestArrival];
        }, (panel,signal) => {
          const {fromStation,toStation,when,arriveBy,latestArrival}=inputs();
          const latestArrivalMs=latestArrival==null?null:
            typeof latestArrival==='number'?latestArrival:Date.parse(latestArrival);
          if (!when || (!fromStation.name && !fromStation.point) || (!toStation.name && !toStation.point) ||
              (fromStation.name && toStation.name && fromStation.name.trim().toLocaleLowerCase('fr') === toStation.name.trim().toLocaleLowerCase('fr'))) return;
          const status = document.createElement('div');
          status.className = 'doux';
          status.style.marginTop = '10px';
          status.setAttribute('role','status');
          status.textContent = label + ' — secours SNCF : recherche des trains de gare à gare…';
          panel.appendChild(status);
          window.CPSncfFallback.plan({from:fromStation,to:toStation,when,arriveBy,
            limit:10,fetcher:regionalFetch,signal,
            ...(latestArrival ? {latestArrival:new Date(latestArrival).toISOString()} : {})}).then(answer => {
            if (!regionalActive() || signal.aborted || !status.isConnected) return;
            const itineraries = answer.itineraries.filter(it => latestArrivalMs===null || Date.parse(it.arrival) <= latestArrivalMs).slice(0,3);
            status.textContent = label + ' — secours SNCF, horaires théoriques du flux ' + answer.sourceVersion + ' : ' +
              (itineraries.length ? itineraries.length + ' proposition(s) de gare à gare.' :
              answer.status === 'stations_not_found' ? 'gare non identifiée pour une des communes.' :
              'aucun train direct ou avec une correspondance trouvé dans les journées chargées.');
            if (window.CPTransportAdapters && window.CPTransportRanking) {
              const normalized = window.CPTransportAdapters.withVerifiedFares(window.CPTransportAdapters.adaptSNCF(itineraries));
              const deadline = label === 'Aller' && pickupDate ? pickupDate :
                label === 'Jonction' && next?.pickup_start ? next.pickup_start : null;
              const choices = window.CPTransportRanking.rank(normalized,{
                deadline,earliestDeparture:label === 'Retour' || label === 'Jonction' ? deliveryDate : null,
                direction:label === 'Retour' ? 'return' : 'outbound',marginMinutes:securityMarginMin});
              if (choices.length) {
                const summary = document.createElement('p');
                summary.textContent = 'Classement SNCF de gare à gare. Aucun trajet complet confirmé.';
                status.appendChild(summary);
                showRegionalChoices(status, choices, label + ' SNCF · comparer (gare à gare)');
              }
            }
            itineraries.forEach(itinerary => {
              const row = document.createElement('p');
              row.textContent = itinerary.legs.map(leg =>
                [leg.line,leg.trainNumber,leg.from + ' ' + formatParis(leg.departure) +
                  ' → ' + leg.to + ' ' + formatParis(leg.arrival)].filter(Boolean).join(' ')).join(' · puis ') +
                (itinerary.transferMinutes != null ? ' · changement en gare : ' + itinerary.transferMinutes + ' min (cheminement non vérifié)' : ' · direct') +
                ' · prix et réservation éventuelle à vérifier.';
              status.appendChild(row);
            });
            const warning = document.createElement('p');
            warning.textContent = 'Accès aux gares, marche finale, prix et circulation réelle non vérifiés. Ce résultat ne valide pas le trajet complet jusqu’à la mission ou au domicile. Transport non confirmé — vérifiez vous-même.';
            status.appendChild(warning);
            const source = document.createElement('a');
            source.href = 'https://transport.data.gouv.fr/datasets/horaires-sncf';
            source.target = '_blank';source.rel = 'noopener noreferrer';
            source.textContent = 'Source : SNCF Voyageurs — données ouvertes ODbL';
            status.appendChild(source);
          }).catch(() => {
            if (regionalActive() && !signal.aborted && status.isConnected) status.textContent = label +
              ' — secours SNCF indisponible pour cette date. Aucun résultat ne prouve pas l’absence de transport. Transport non confirmé — vérifiez vous-même.';
          });
        });
        if (pickupDate) railSearch('Aller',()=>({fromStation:homeStation(),toStation:missionStation(m,'origin'),
          when:new Date(Date.parse(pickupDate)-securityMarginMin*60000).toISOString(),arriveBy:true,latestArrival:new Date(Date.parse(pickupDate)-securityMarginMin*60000).toISOString()}));
        if (deliveryDate) railSearch('Retour',()=>({fromStation:missionStation(m,'destination'),toStation:homeStation(),when:deliveryDate,arriveBy:false}));
        if (next && deliveryDate) railSearch('Jonction',()=>({fromStation:missionStation(m,'destination'),
          toStation:missionStation(next,'origin'),when:deliveryDate,arriveBy:false,
          latestArrival:Date.parse(next.pickup_start)-securityMarginMin*60000}));
      }
      // Regional return from the exact delivery point to the configured home
      // coordinate (which may only represent a city centre, not a door).
      regionalSlot('Retour', () => [regionalPoint(G.coordonnees(m,'destination')),regionalHome(),deliveryDate], (panel,signal) => {
      if (regionalEngineReady && regionalProviderReady && deliveryDate) {
        const finishGps = G.coordonnees(m, 'destination');
        const homeLat = Number(etat.reglages?.domicile_lat);
        const homeLon = Number(etat.reglages?.domicile_lng);
        const homeGpsReady = etat.reglages?.domicile_lat != null &&
          etat.reglages?.domicile_lng != null &&
          window.CPRegionalRouting.validPoint({lat:homeLat,lon:homeLon});
        if (transportAddressPoint(finishGps) && homeGpsReady &&
            regionalPointsReady({lat:finishGps.lat,lon:finishGps.lng},{lat:homeLat,lon:homeLon})) {
          const returnStatus = document.createElement('div');
          returnStatus.className = 'doux';
          returnStatus.setAttribute('role', 'status');
          returnStatus.textContent = 'Retour régional : recherche des itinéraires…';
          panel.appendChild(returnStatus);
          window.CPRegionalRouting.plan({
            signal,
            endpoint: window.CP_REGIONAL_ROUTING_ENDPOINT,
            from: {lat:finishGps.lat, lon:finishGps.lng},
            to: {lat:homeLat, lon:homeLon},
            departure:deliveryDate,
            refresh: !!bt.dataset.transportRefreshAt,
            fetcher:regionalFetch
          }).then(answer => {
            if (!regionalActive() || !returnStatus.isConnected) return;
            const options = answer.itineraries.filter(it =>
              it.startTime >= Date.parse(deliveryDate)).slice(0, 5);
            returnStatus.textContent = options.length ?
              'Retour régional : ' + options.length +
              ' itinéraire(s) théoriques vers le point de domicile enregistré (adresse exacte non vérifiée) :' :
              'Retour régional : aucun itinéraire trouvé. Transport non confirmé — vérifiez vous-même.';
            if (window.CPTransportAdapters && window.CPTransportRanking && options.length) {
              const ranked = window.CPTransportRanking.rank(
                window.CPTransportAdapters.withVerifiedFares(window.CPTransportAdapters.adaptRegional(options,'Régional')),
                {direction:'return',earliestDeparture:deliveryDate});
              if (ranked.length) {
                showRegionalChoices(returnStatus, ranked, 'Retour · comparer');
              }
            }
            options.forEach(option => {
              const line = document.createElement('p');
              const legs = option.legs.map(leg =>
                [leg.mode, leg.route, leg.from + ' → ' + leg.to]
                  .filter(Boolean).join(' ')).join(' · ');
              line.textContent = formatParis(option.startTime) + ' → ' +
                formatParis(option.endTime) + ' · ' + legs +
                ' · horaire théorique, transport non confirmé.';
              returnStatus.appendChild(line);
            });
          }).catch(() => {
            if (regionalActive() && returnStatus.isConnected) returnStatus.textContent =
              'Retour régional : service indisponible. Transport non confirmé — vérifiez vous-même.';
          });
        }
      }
      });
      // Regional outbound itinerary: use only a known home reference point
      // and the exact GPS pickup, with a 30-minute arrival buffer.
      regionalSlot('Aller', () => [regionalHome(),regionalPoint(G.coordonnees(m,'origin')),pickupDate,securityMarginMin], (panel,signal) => {
      if (regionalEngineReady && regionalProviderReady && pickupDate) {
        const pickupGps = G.coordonnees(m, 'origin');
        const homeLat = Number(etat.reglages?.domicile_lat);
        const homeLon = Number(etat.reglages?.domicile_lng);
        const homeGpsReady = etat.reglages?.domicile_lat != null &&
          etat.reglages?.domicile_lng != null &&
          window.CPRegionalRouting.validPoint({lat:homeLat,lon:homeLon});
        if (transportAddressPoint(pickupGps) && homeGpsReady &&
            regionalPointsReady({lat:homeLat,lon:homeLon},{lat:pickupGps.lat,lon:pickupGps.lng})) {
          const outboundStatus = document.createElement('div');
          outboundStatus.className = 'doux';
          outboundStatus.setAttribute('role', 'status');
          outboundStatus.textContent = 'Aller régional : recherche des itinéraires…';
          panel.appendChild(outboundStatus);
          const earliest = new Date(Date.parse(pickupDate) - 6 * 3600000);
          window.CPRegionalRouting.plan({
            signal,
            endpoint:window.CP_REGIONAL_ROUTING_ENDPOINT,
            from:{lat:homeLat,lon:homeLon},
            to:{lat:pickupGps.lat,lon:pickupGps.lng},
            departure:earliest.toISOString(),
            ...(!regionalEndpointConfigured ? {arrivalDeadline:
              new Date(Date.parse(pickupDate)-securityMarginMin*60000).toISOString()} : {}),
            refresh: !!bt.dataset.transportRefreshAt,
            fetcher:regionalFetch
          }).then(answer => {
            if (!regionalActive() || !outboundStatus.isConnected) return;
            const options = window.CPRegionalRouting.feasibleBefore(
              answer.itineraries, pickupDate, securityMarginMin).slice(0, 5);
            outboundStatus.textContent = options.length ?
              'Aller régional : ' + options.length +
              ' proposition(s) théoriques depuis le point de domicile enregistré (adresse exacte non vérifiée). Arrivée : ' + securityMarginMin + ' min minimum avant la prise en charge.' :
              'Aller régional : aucune arrivée compatible avec la marge minimale de 5 min. Transport non confirmé — vérifiez vous-même.';
            if (window.CPTransportAdapters && window.CPTransportRanking && options.length) {
              const ranked = window.CPTransportRanking.rank(
                window.CPTransportAdapters.withVerifiedFares(window.CPTransportAdapters.adaptRegional(options,'Régional')),
                {deadline:pickupDate,marginMinutes:securityMarginMin});
              if (ranked.length) {
                showRegionalChoices(outboundStatus, ranked, 'Aller · comparer');
              }
            }
            options.forEach(option => {
              const line = document.createElement('p');
              const legs = option.legs.map(leg =>
                [leg.mode, leg.route, leg.from + ' → ' + leg.to]
                  .filter(Boolean).join(' ')).join(' · ');
              line.textContent = formatParis(option.startTime) + ' → ' +
                formatParis(option.endTime) + ' · ' + legs +
                ' · horaire théorique, transport non confirmé.';
              outboundStatus.appendChild(line);
            });
          }).catch(() => {
            if (regionalActive() && outboundStatus.isConnected) outboundStatus.textContent =
              'Aller régional : service indisponible. Transport non confirmé — vérifiez vous-même.';
          });
        }
      }
      });
      // Statut réel du fichier GTFS quotidien : ne pas annoncer de trajets sans données.
      if (window.CPSibraFeed && typeof window.CPSibraFeed.loadDay === 'function') {
        const daySource = transportDelivery || m.delivery_start || transportPickup;
        const dayDate = new Date(daySource || '');
        if (Number.isFinite(dayDate.getTime())) {
          const dayParts = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit'
          }).formatToParts(dayDate);
          const dayPart = type => dayParts.find(part => part.type === type)?.value || '';
          const day = dayPart('year') + '-' + dayPart('month') + '-' + dayPart('day');
          const status = document.createElement('p');
          status.className = 'doux';
          status.setAttribute('role', 'status');
          status.textContent = 'SIBRA ' + day + ' : vérification des horaires GTFS…';
          sourcePanel.appendChild(status);
          window.CPSibraFeed.loadDay(day, (url, options) => window.fetch(url + (bt.dataset.transportRefreshAt ? '?refresh=' + encodeURIComponent(bt.dataset.transportRefreshAt) : ''), {...options, cache: bt.dataset.transportRefreshAt ? 'no-store' : 'default'})).then(result => {
            if (!regionalActive() || !status.isConnected) return;
            status.textContent = result && result.usable ?
              'SIBRA ' + day + ' : données horaires théoriques chargées (' +
              result.data.trips.length + ' courses). Aucun trajet à cette adresse ni circulation en temps réel confirmé.' :
              'SIBRA ' + day + ' : fichier horaire quotidien indisponible. Transport non confirmé — vérifiez vous-même.';
            // Automatic SIBRA suggestions for the mission-to-mission connection.
            // Coordinates are read from the existing mission data, never guessed from a city.
            // Outbound is an indicative city-centre departure, not an exact home
            // address. Only the mission pickup GPS is treated as precise.
            if (typeof window.CPSibraFeed.coordinateDayJourneys === 'function') {
              const pickupGps = G.coordonnees(m, 'origin');
              const homeLat = Number(etat.reglages?.domicile_lat);
              const homeLon = Number(etat.reglages?.domicile_lng);
              const homeKnown = etat.reglages?.domicile_lat != null &&
                etat.reglages?.domicile_lng != null &&
                Number.isFinite(homeLat) && Number.isFinite(homeLon) &&
                Math.abs(homeLat) <= 90 && Math.abs(homeLon) <= 180;
              const outbound = document.createElement('div');
              outbound.className = 'doux';
              outbound.style.marginTop = '8px';
              outbound.setAttribute('role', 'status');
              const pickupMs = Date.parse(transportPickup || '');
              const pickupDay = Number.isFinite(pickupMs) ? (() => {
                const p = new Intl.DateTimeFormat('en-GB', {
                  timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit'
                }).formatToParts(new Date(pickupMs));
                const v = k => p.find(x => x.type === k)?.value || '';
                return v('year') + '-' + v('month') + '-' + v('day');
              })() : '';
              const pickupFeed = pickupDay && pickupDay !== day ?
                window.CPSibraFeed.loadDay(pickupDay, (url, options) => window.fetch(url + (bt.dataset.transportRefreshAt ? '?refresh=' + encodeURIComponent(bt.dataset.transportRefreshAt) : ''), {...options, cache: bt.dataset.transportRefreshAt ? 'no-store' : 'default'})) :
                Promise.resolve(result);
              pickupFeed.then(pickupResult => {
              if (!regionalActive() || !status.isConnected) return;
              if (transportAddressPoint(pickupGps) && homeKnown &&
                  pickupResult?.usable && Number.isFinite(pickupMs)) {
                const p = new Intl.DateTimeFormat('en-GB', {
                  timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit',
                  hourCycle: 'h23'
                }).formatToParts(new Date(pickupMs));
                const v = k => Number(p.find(x => x.type === k)?.value || 0);
                const latest = (v('hour') * 60 + v('minute') - securityMarginMin) * 60;
                const rides = window.CPSibraFeed.coordinateDayJourneys(
                  pickupResult.data, homeLat, homeLon, pickupGps.lat, pickupGps.lng, 0,
                  { radiusMeters: 600 }).filter(j =>
                    j.departureSeconds >= Math.ceil(j.originStop.straightLineMeters / 1.2) &&
                    j.arrivalSeconds + Math.ceil(j.destinationStop.straightLineMeters / 1.2) <= latest).slice(0, 5);
                const clock = sec => String(Math.floor(sec / 3600)).padStart(2, '0') +
                  ':' + String(Math.floor(sec % 3600 / 60)).padStart(2, '0');
                const changes = !rides.length &&
                  typeof window.CPSibraFeed.coordinateOneTransferDayJourneys === 'function' ?
                  window.CPSibraFeed.coordinateOneTransferDayJourneys(
                    pickupResult.data, homeLat, homeLon, pickupGps.lat, pickupGps.lng, 0,
                    { radiusMeters: 600, minTransferSeconds: 300, limit: 10 })
                    .filter(j => j.departureSeconds >=
                      Math.ceil(j.originStop.straightLineMeters / 1.2) && j.arrivalSeconds +
                      Math.ceil(j.destinationStop.straightLineMeters / 1.2) <= latest).slice(0, 3) : [];
                outbound.textContent = rides.length ?
                  '🚌 Aller SIBRA indicatif depuis le centre de ' +
                  (etat.reglages.domicile_ville || 'la ville du domicile') + ' : ' +
                  rides.map(j => j.originStop.name + ' ' + clock(j.departureSeconds) +
                    ' → ' + j.destinationStop.name + ' ' + clock(j.arrivalSeconds)).join(' ; ') +
                  '. Marge minimale de 5 min après estimation minimale de marche à 1,2 m/s en ligne droite (non vérifiée). Domicile exact, approche piétonne, tarifs et circulation non vérifiés. Transport non confirmé — vérifiez vous-même.' :
                  (changes.length ?
                    '🚌 Aller SIBRA avec 1 correspondance (horaires théoriques) depuis le centre de ' +
                    (etat.reglages.domicile_ville || 'la ville du domicile') + ' : ' +
                    changes.map(j => j.originStop.name + ' ' + clock(j.departureSeconds) +
                      ' → changement ' + clock(j.firstLeg.arrivalSeconds) + ' / ' +
                      clock(j.secondLeg.departureSeconds) + ' → ' +
                      j.destinationStop.name + ' ' + clock(j.arrivalSeconds)).join(' ; ') +
                    '. Marge minimale de 5 min après estimation minimale de marche à 1,2 m/s en ligne droite (non vérifiée). Domicile exact, marche et circulation non vérifiés. Transport non confirmé — vérifiez vous-même.' :
                    'Aller SIBRA : aucun bus direct ou avec 1 correspondance trouvé avec 5 min de marge minimale depuis le centre de la ville du domicile. Transport non confirmé — vérifiez vous-même.');
              } else {
                outbound.textContent = pickupDay && !pickupResult?.usable ?
                  'Aller SIBRA ' + pickupDay +
                  ' : fichier horaire du jour de prise en charge indisponible. Transport non confirmé — vérifiez vous-même.' :
                  'Aller SIBRA automatique indisponible : point de départ précis (adresse ou GPS), coordonnées du domicile ou heure de prise en charge indisponibles. Un repère de rue seul ne suffit pas.';
              }
              if (regionalActive() && status.isConnected) status.insertAdjacentElement('afterend', outbound);
              }).catch(() => {
                if (regionalActive() && status.isConnected) {
                  outbound.textContent = 'Aller SIBRA : chargement des horaires impossible. Transport non confirmé — vérifiez vous-même.';
                  status.insertAdjacentElement('afterend', outbound);
                }
              });
            }
            // Return suggestions use the home *city* coordinate, not a precise
            // home address. They must never be presented as door-to-door routes.
            if (result && result.usable &&
                window.CPSibraFeed.coordinateDayJourneys &&
                Number.isFinite(endTime)) {
              const deliveryGps = G.coordonnees(m, 'destination');
              const homeLat = Number(etat.reglages?.domicile_lat);
              const homeLon = Number(etat.reglages?.domicile_lng);
              const homeKnown = etat.reglages?.domicile_lat != null &&
                etat.reglages?.domicile_lng != null &&
                Number.isFinite(homeLat) && Number.isFinite(homeLon) &&
                Math.abs(homeLat) <= 90 && Math.abs(homeLon) <= 180;
              const ret = document.createElement('div');
              ret.className = 'doux';
              ret.style.marginTop = '8px';
              ret.setAttribute('role', 'status');
              if (transportAddressPoint(deliveryGps) && homeKnown) {
                const parts = new Intl.DateTimeFormat('en-GB', {
                  timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit',
                  hourCycle: 'h23'
                }).formatToParts(new Date(endTime));
                const n = key => Number(parts.find(p => p.type === key)?.value || 0);
                const earliest = (n('hour') * 60 + n('minute')) * 60;
                const args = [result.data, deliveryGps.lat, deliveryGps.lng,
                  homeLat, homeLon, earliest, { radiusMeters: 600 }];
                const direct = window.CPSibraFeed.coordinateDayJourneys(...args);
                const clock = sec => String(Math.floor(sec / 3600)).padStart(2, '0') +
                  ':' + String(Math.floor(sec % 3600 / 60)).padStart(2, '0');
                const show = direct.filter(j => j.departureSeconds >= earliest +
                  Math.ceil(j.originStop.straightLineMeters / 1.2)).slice(0, 5);
                const changes = !show.length &&
                  typeof window.CPSibraFeed.coordinateOneTransferDayJourneys === 'function' ?
                  window.CPSibraFeed.coordinateOneTransferDayJourneys(
                    result.data, deliveryGps.lat, deliveryGps.lng,
                    homeLat, homeLon, earliest,
                    { radiusMeters: 600, minTransferSeconds: 300, limit: 10 })
                    .filter(j => j.departureSeconds >= earliest +
                      Math.ceil(j.originStop.straightLineMeters / 1.2)).slice(0, 3) : [];
                ret.textContent = show.length ?
                  '🚌 Retour SIBRA indicatif vers le centre de ' +
                  (etat.reglages.domicile_ville || 'la ville du domicile') + ' : ' +
                  show.map(j => j.originStop.name + ' ' + clock(j.departureSeconds) +
                    ' → ' + j.destinationStop.name + ' ' + clock(j.arrivalSeconds)).join(' ; ') +
                  '. Le domicile exact n’est PAS géolocalisé. Arrêts dans un rayon de 600 m à vol d’oiseau, marche, tarifs et circulation non vérifiés. Transport non confirmé — vérifiez vous-même.' :
                  (changes.length ?
                    '🚌 Retour SIBRA avec 1 correspondance (horaires théoriques) vers le centre de ' +
                    (etat.reglages.domicile_ville || 'la ville du domicile') + ' : ' +
                    changes.map(j => j.originStop.name + ' ' + clock(j.departureSeconds) +
                      ' → changement ' + clock(j.firstLeg.arrivalSeconds) + ' / ' +
                      clock(j.secondLeg.departureSeconds) + ' → ' +
                      j.destinationStop.name + ' ' + clock(j.arrivalSeconds)).join(' ; ') +
                    '. Même arrêt GTFS pour le changement, domicile exact, marche et circulation non vérifiés. Transport non confirmé — vérifiez vous-même.' :
                    'Retour SIBRA : aucune course directe ou avec 1 correspondance trouvée vers le centre de la ville du domicile. Transport non confirmé — vérifiez vous-même.');
              } else {
                ret.textContent = 'Retour SIBRA automatique indisponible : point de livraison précis (adresse ou GPS) ou coordonnées du domicile indisponibles.';
              }
              if (regionalActive() && status.isConnected) status.insertAdjacentElement('afterend', ret);
            }
            if (result && result.usable && next &&
                window.CPSibraFeed.coordinateDayJourneys) {
              const startCoords = G.coordonnees(m, 'destination');
              const endCoords = G.coordonnees(next, 'origin');
              const coordinates = value => {
                if (Array.isArray(value) && value.length >= 2)
                  return [Number(value[0]), Number(value[1])];
                if (value && typeof value === 'object')
                  return [Number(value.lat ?? value.latitude), Number(value.lon ?? value.lng ?? value.longitude)];
                return [NaN, NaN];
              };
              const [startLat, startLon] = coordinates(startCoords);
              const [endLat, endLon] = coordinates(endCoords);
              const auto = document.createElement('div');
              auto.className = 'doux';
              auto.setAttribute('role', 'status');
              auto.style.marginTop = '8px';
              if (transportAddressPoint(startCoords) && transportAddressPoint(endCoords) &&
                  y51ServiceDay === (() => { const d = new Date(next.pickup_start); return Number.isFinite(d.getTime()) ? (() => { const p = new Intl.DateTimeFormat('en-GB', {timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(d); const v = k => p.find(x => x.type === k)?.value || ''; return v('year') + '-' + v('month') + '-' + v('day'); })() : ''; })() &&
                  [startLat, startLon, endLat, endLon].every(Number.isFinite) &&
                  Math.abs(startLat) <= 90 && Math.abs(endLat) <= 90 &&
                  Math.abs(startLon) <= 180 && Math.abs(endLon) <= 180 &&
                  Number.isFinite(endTime)) {
                const parisTime = new Intl.DateTimeFormat('en-GB', {
                  timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit',
                  hourCycle: 'h23'
                }).formatToParts(new Date(endTime));
                const part = key => Number(parisTime.find(p => p.type === key)?.value || 0);
                const earliest = (part('hour') * 60 + part('minute')) * 60;
                const journeys = window.CPSibraFeed.coordinateDayJourneys(
                  result.data, startLat, startLon, endLat, endLon, earliest,
                  { radiusMeters: 600 });
                const clock = seconds => String(Math.floor(seconds / 3600)).padStart(2, '0') +
                  ':' + String(Math.floor(seconds % 3600 / 60)).padStart(2, '0');
                const latestArrival = (() => {
                  const p = new Intl.DateTimeFormat('en-GB', {
                    timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit',
                    hourCycle: 'h23'
                  }).formatToParts(new Date(next.pickup_start));
                  const n = key => Number(p.find(q => q.type === key)?.value || 0);
                  return (n('hour') * 60 + n('minute') - securityMarginMin) * 60;
                })();
                const candidates = journeys.filter(j => j.departureSeconds >= earliest +
                  Math.ceil(j.originStop.straightLineMeters / 1.2) && j.arrivalSeconds +
                  Math.ceil(j.destinationStop.straightLineMeters / 1.2) <= latestArrival).slice(0, 5);
                // Only search a one-change alternative if no direct service fits.
                const changes = !candidates.length &&
                  typeof window.CPSibraFeed.coordinateOneTransferDayJourneys === 'function' ?
                  window.CPSibraFeed.coordinateOneTransferDayJourneys(
                    result.data, startLat, startLon, endLat, endLon, earliest,
                    { radiusMeters: 600, minTransferSeconds: 300, limit: 10 })
                    .filter(j => j.departureSeconds >= earliest +
                      Math.ceil(j.originStop.straightLineMeters / 1.2) && j.arrivalSeconds +
                      Math.ceil(j.destinationStop.straightLineMeters / 1.2) <= latestArrival).slice(0, 3) : [];
                auto.textContent = candidates.length ?
                  '🚌 Jonction SIBRA automatique — horaires théoriques : ' +
                  candidates.map(j => j.originStop.name + ' ' + clock(j.departureSeconds) +
                    ' → ' + j.destinationStop.name + ' ' + clock(j.arrivalSeconds)).join(' ; ') +
                  '. Arrêts à 600 m maximum à vol d’oiseau ; marche minimale à 1,2 m/s prise en compte pour la marge minimale de 5 min, trajet piéton non vérifié. Tarifs et perturbations non vérifiés. Transport non confirmé — vérifiez vous-même.' :
                  (changes.length ?
                    '🚌 Jonction SIBRA avec 1 correspondance (horaires théoriques) : ' +
                    changes.map(j => j.originStop.name + ' ' + clock(j.departureSeconds) +
                      ' → correspondance ' + clock(j.firstLeg.arrivalSeconds) +
                      ' / ' + clock(j.secondLeg.departureSeconds) +
                      ' → ' + j.destinationStop.name + ' ' + clock(j.arrivalSeconds)).join(' ; ') +
                    '. Correspondance au même arrêt GTFS, marche et circulation non vérifiées. Transport non confirmé — vérifiez vous-même.' :
                    'Jonction SIBRA : aucune course directe ou avec une correspondance trouvée à proximité avec la marge minimale de 5 min. Transport non confirmé — vérifiez vous-même.');
              } else {
                auto.textContent = 'Jonction SIBRA automatique indisponible : coordonnées GPS précises des deux missions manquantes, dates différentes ou heure de livraison absente.';
              }
              if (regionalActive() && status.isConnected) status.insertAdjacentElement('afterend', auto);
            }
            if (result && result.usable && window.CPSibraFeed.directDayJourneys) {
              const feed = result.data;
              const picker = document.createElement('div');
              picker.className = 'doux';
              const label = document.createElement('strong');
              label.textContent = 'Recherche SIBRA entre deux arrêts (horaires théoriques)';
              picker.appendChild(label);
              const selects = [];
              for (const title of ['Départ', 'Arrivée']) {
                const field = document.createElement('label');
                field.textContent = title + ' : ';
                const select = document.createElement('select');
                const empty = document.createElement('option');
                empty.value = '';
                empty.textContent = 'Choisir un arrêt';
                select.appendChild(empty);
                for (const stop of feed.stops) {
                  const option = document.createElement('option');
                  option.value = String(stop[0]);
                  option.textContent = String(stop[1]);
                  select.appendChild(option);
                }
                field.appendChild(select);
                picker.appendChild(field);
                selects.push(select);
              }
              const timeLabel = document.createElement('label');
              timeLabel.textContent = 'Départ après : ';
              const timeInput = document.createElement('input');
              timeInput.type = 'time';
              timeInput.value = '08:00';
              timeLabel.appendChild(timeInput);
              picker.appendChild(timeLabel);
              const search = document.createElement('button');
              search.type = 'button';
              search.className = 'second';
              search.textContent = 'Chercher les courses SIBRA';
              picker.appendChild(search);
              const output = document.createElement('div');
              output.setAttribute('role', 'status');
              output.textContent = 'Sélectionner deux arrêts pour rechercher des horaires théoriques.';
              picker.appendChild(output);
              search.addEventListener('click', () => {
                const match = /^(\\d{2}):(\\d{2})$/.exec(timeInput.value);
                if (!selects[0].value || !selects[1].value || !match) {
                  output.textContent = 'Sélectionner les arrêts et une heure valide.';
                  return;
                }
                const earliest = (Number(match[1]) * 60 + Number(match[2])) * 60;
                const journeys = window.CPSibraFeed.directDayJourneys(
                  feed, selects[0].value, selects[1].value, earliest, 8);
                const clock = seconds => String(Math.floor(seconds / 3600)).padStart(2, '0') +
                  ':' + String(Math.floor(seconds % 3600 / 60)).padStart(2, '0');
                output.textContent = journeys.length ?
                  journeys.map(j => clock(j.departureSeconds) + ' → ' +
                    clock(j.arrivalSeconds) + ' (course ' + j.tripId + ')').join(' ; ') +
                  '. Horaires GTFS théoriques : marche, tarifs, perturbations et circulation non vérifiés.' :
                  'Aucune course directe trouvée à ces arrêts et cette heure. Transport non confirmé — vérifiez vous-même.';
              });
              if (regionalActive() && status.isConnected) status.insertAdjacentElement('afterend', picker);
            }
          }).catch(() => {
            if (regionalActive() && status.isConnected) status.textContent =
              'SIBRA : erreur de lecture. Transport non confirmé — vérifiez vous-même.';
          });
        }
      }
      if (/albertville/i.test(String(to || '')) && y51ScheduleApplies) {
        const estimate = document.createElement('div');
        estimate.className = 'doux';
        estimate.style.marginTop = '8px';
        estimate.innerHTML = '<label for="cpY51WalkMinutes">🚶 Temps de marche estimé jusqu’à École Saint-François (minutes, à vérifier)</label> ' +
          '<input id="cpY51WalkMinutes" type="number" min="0" max="120" step="1" inputmode="numeric" placeholder="Ex. 10" style="max-width:90px" />' +
          '<label for="cpY51ActualDelivery">Heure réelle de fin de livraison (facultatif)</label> ' +
          '<input id="cpY51ActualDelivery" type="time" />' +
          '<div id="cpY51WalkResult" role="status">Renseigner le temps de marche pour tester la correspondance théorique.</div>' +
          '<div class="doux">Ce champ est une simulation manuelle, pas un calcul GPS. ' +
          'Utiliser le lien « marche vers École Saint-François » pour vérifier le trajet.</div>';
        const backSection = panel.querySelectorAll('div');
        const target = Array.from(backSection).find(el =>
          el.querySelector('strong')?.textContent?.includes('3. Retour au domicile'));
        (target || panel).appendChild(estimate);
        const walkingRoute = document.createElement('a');
        walkingRoute.textContent = '🚶 Ouvrir le trajet piéton précis depuis la livraison';
        walkingRoute.target = '_blank';
        walkingRoute.rel = 'noopener noreferrer';
        if (to) {
          walkingRoute.href = 'https://www.google.com/maps/dir/?api=1&origin=' +
            encodeURIComponent(to) + '&destination=' +
            encodeURIComponent('École Saint-François, Albertville, France') +
            '&travelmode=walking';
          estimate.appendChild(walkingRoute);
        } else {
          const missingAddress = document.createElement('div');
          missingAddress.textContent = 'Adresse exacte de livraison absente : trajet piéton non calculable.';
          estimate.appendChild(missingAddress);
        }
        const routingLink = document.createElement('a');
        routingLink.textContent = '🗺️ Vérifier l’emplacement de l’arrêt École Saint-François';
        routingLink.href = 'https://www.google.com/maps/search/?api=1&query=' +
          encodeURIComponent('Arrêt École Saint-François Y51 Albertville');
        routingLink.target = '_blank';
        routingLink.rel = 'noopener noreferrer';
        estimate.appendChild(routingLink);
        const stopLocationNote = document.createElement('div');
        stopLocationNote.className = 'doux';
        stopLocationNote.textContent = 'Vérifier que la carte pointe vers le quai Y51 direction Annecy : le nom de l’arrêt seul peut être ambigu.';
        estimate.appendChild(stopLocationNote);
        const input = estimate.querySelector('#cpY51WalkMinutes');
        const result = estimate.querySelector('#cpY51WalkResult');
        const actualDeliveryInput = estimate.querySelector('#cpY51ActualDelivery');
        // Conserver uniquement une estimation de marche locale, liée à l’adresse
        // de livraison, sans enregistrer les données de mission ni les identifiants.
        const walkCacheKey = to ?
          'cp_y51_walk_' + encodeURIComponent(String(to).trim().toLowerCase()) : null;
        try {
          const cached = walkCacheKey ? window.CPAccount?.storage?.getItem(walkCacheKey) : null;
          if (cached !== null && /^\d{1,3}$/.test(cached) && Number(cached) <= 120) {
            input.value = cached;
          }
        } catch (_) { /* stockage facultatif sur cet appareil */ }
        const clearWalk = document.createElement('button');
        clearWalk.type = 'button';
        clearWalk.className = 'btnSec';
        clearWalk.textContent = 'Effacer l’estimation enregistrée';
        clearWalk.addEventListener('click', () => {
          try { if (walkCacheKey) window.CPAccount?.storage?.removeItem(walkCacheKey); } catch (_) {}
          input.value = '';
          result.textContent = 'Estimation effacée. Saisir un temps de marche vérifié pour recalculer.';
        });
        estimate.appendChild(clearWalk);
        input.addEventListener('input', () => {
          const n = Number(input.value);
          if (input.value === '') {
            try { if (walkCacheKey) window.CPAccount?.storage?.removeItem(walkCacheKey); } catch (_) {}
            result.textContent = 'Temps de marche non renseigné : aucune correspondance validée.';
            return;
          }
          if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0 || n > 120) {
            result.textContent = 'Indiquer une durée de marche entière entre 0 et 120 minutes.';
            return;
          }
          try { if (walkCacheKey) window.CPAccount?.storage?.setItem(walkCacheKey, String(n)); } catch (_) {}
          const delivery = new Date(transportDelivery || m.delivery_start || '');
          if (!Number.isFinite(delivery.getTime())) {
            result.textContent = 'Livraison sans horaire : comparaison impossible.';
            return;
          }
          const parts = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
          }).formatToParts(delivery);
          const get = type => Number(parts.find(x => x.type === type)?.value || 0);
          const deliveryDayParts = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit'
          }).formatToParts(delivery);
          const dayValue = type => deliveryDayParts.find(x => x.type === type)?.value || '';
          const deliveryDay = dayValue('year') + '-' + dayValue('month') + '-' + dayValue('day');
          if (deliveryDay !== y51ServiceDay) {
            result.textContent = 'Date de livraison incohérente avec la date du service Y51 : vérification nécessaire.';
            return;
          }
          const actualValue = actualDeliveryInput.value;
          const actualMatch = /^([01][0-9]|2[0-3]):([0-5][0-9])$/.exec(actualValue);
          if (actualValue && !actualMatch) {
            result.textContent = 'Heure réelle de livraison invalide : saisir une heure entre 00:00 et 23:59.';
            return;
          }
          const finishMinutes = actualMatch ?
            Number(actualMatch[1]) * 60 + Number(actualMatch[2]) :
            get('hour') * 60 + get('minute');
          // Une saisie d’heure seule ne permet pas de changer de date :
          // le car de 11 h 48 ne doit jamais être raccordé au jour suivant.
          const scheduledMinutes = get('hour') * 60 + get('minute');
          if (actualMatch && Math.abs(finishMinutes - scheduledMinutes) > 720) {
            result.textContent = 'Écart supérieur à 12 h : vérifier la date réelle de livraison avant de calculer le Y51.';
            return;
          }
          if (!transportDelivery && !actualMatch) {
            result.textContent = 'Heure de fin de livraison non renseignée : saisir l’heure réelle pour calculer la correspondance. ' +
              'L’heure de début de livraison ne peut pas servir d’heure de fin.';
            return;
          }
          const available = 11 * 60 + 43 - finishMinutes;
          const remaining = available - n;
          const arrivalAtStop = finishMinutes + n;
          const latestDeparture = 11 * 60 + 43 - n;
          const hhmm = minutes => String(Math.floor(minutes / 60)).padStart(2, '0') +
            ' h ' + String(minutes % 60).padStart(2, '0');
          // Un horaire positif ne prouve pas que le chemin piéton ni le car sont disponibles.
          const marginAssessment = remaining < 0 ?
            'Correspondance théorique impossible.' :
            remaining < 15 ?
              '⚠️ Marge faible (moins de 15 min) : correspondance fragile en cas de retard.' :
              remaining < 30 ?
                'Marge de 15 à 29 min : prévoir les aléas de livraison et de marche.' :
                'Marge d’au moins 30 min avant l’arrivée recommandée à l’arrêt.';
          result.textContent = remaining >= 0 ?
            'Si départ dès la fin de livraison : arrivée estimée à l’arrêt à ' +
            hhmm(arrivalAtStop) + '. Départ du lieu de livraison au plus tard à ' +
            hhmm(latestDeparture) + ' pour être à l’arrêt à 11 h 43. Marge théorique : ' +
            remaining + ' min. ' + marginAssessment +
            ' Marche et circulation non confirmées.' :
            '⚠️ Correspondance théorique impossible : arrivée estimée à l’arrêt à ' +
            hhmm(arrivalAtStop) + ', soit ' + (-remaining) +
            ' min après 11 h 43. Départ nécessaire au plus tard à ' + hhmm(latestDeparture) + '.';
        });
        actualDeliveryInput.addEventListener('input', () => {
          if (input.value !== '') {
            input.dispatchEvent(new Event('input'));
            return;
          }
          const value = actualDeliveryInput.value;
          if (!value) {
            result.textContent = 'Renseigner le temps de marche pour tester la correspondance théorique.';
            return;
          }
          const match = /^([01][0-9]|2[0-3]):([0-5][0-9])$/.exec(value);
          if (!match) {
            result.textContent = 'Heure réelle invalide : utiliser le format HH:MM.';
            return;
          }
          const minutes = Number(match[1]) * 60 + Number(match[2]);
          result.textContent = minutes >= 11 * 60 + 43 ?
            '⚠️ Le départ Y51 de 11 h 48 n’est plus atteignable avec les 5 min d’avance, même sans marche. Chercher un autre départ.' :
            'Fin de livraison avant 11 h 43 : indiquer le temps de marche pour vérifier la correspondance.';
        });
        if (input.value !== '') input.dispatchEvent(new Event('input'));
        // Fiche « tous les horaires de la journée » Y51 (École Saint-François → Annecy gare routière),
        // données officielles GTFS, sans filtre sur la fin de mission.
        const y51Jour = document.createElement('button');
        y51Jour.type = 'button';
        y51Jour.className = 'second';
        y51Jour.style.marginTop = '8px';
        y51Jour.textContent = '🕒 Tous les horaires Y51 du ' + y51ServiceDay;
        const y51JourRes = document.createElement('div');
        y51JourRes.className = 'doux';
        y51JourRes.setAttribute('aria-live', 'polite');
        y51Jour.addEventListener('click', async () => {
          // 21/11/2026 : un deuxième appui replie l'affichage au lieu de relancer le chargement.
          if (y51JourRes.dataset.cpOuvert === '1') {
            y51JourRes.textContent = '';
            y51JourRes.dataset.cpOuvert = '0';
            return;
          }
          y51Jour.disabled = true;
          y51JourRes.textContent = 'Chargement des horaires Y51…';
          try {
            const rep = await window.fetch('data/interurban/y51-gtfs-source.json', { cache: 'no-cache' });
            if (!rep.ok) throw new Error('GTFS unavailable');
            const dat = await rep.json();
            const pl = window.CPSibraPlanner;
            if (!pl || typeof pl.datedInterurbanRides !== 'function' || !Array.isArray(dat.routes) || !Array.isArray(dat.stops)) throw new Error('Invalid Y51 data');
            const nz = v => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
            const lb = st => nz([st.stop_name, st.stop_desc, st.stop_code, st.stop_id].filter(Boolean).join(' '));
            const montees = dat.stops.filter(st => /ecole[\s-]*st[\s-]*francois|ecole[\s-]*saint[\s-]*francois/.test(lb(st)));
            const annecyArr = dat.stops.filter(st => (/annecy/.test(lb(st)) && /gare|routiere/.test(lb(st))) || (window.CPTY51Fares && window.CPTY51Fares.importedStopMatches && window.CPTY51Fares.importedStopMatches(st, 'Annecy', 'Gare Routiere')));
            const toutes = [];
            for (const route of dat.routes) for (const de of montees) for (const vers of annecyArr) {
              toutes.push(...pl.datedInterurbanRides(dat, y51ServiceDay, String(route.route_id), String(de.stop_id), String(vers.stop_id)));
            }
            const uniques = [...new Map(toutes.map(r => [r.trip_id + ':' + r.departureSeconds, r])).values()].sort((a, b) => a.departureSeconds - b.departureSeconds);
            const hm = sec => String(Math.floor(sec / 3600) % 24).padStart(2, '0') + ':' + String(Math.floor(sec / 60) % 60).padStart(2, '0');
            y51JourRes.textContent = '';
            const boite = document.createElement('div');
            boite.className = 'boiteC';
            const ent = document.createElement('div');
            ent.className = 'entC';
            ent.textContent = '🚌 Y51 · tous les départs du ' + y51ServiceDay + ' (' + uniques.length + ')';
            boite.appendChild(ent);
            const corpsJ = document.createElement('div');
            corpsJ.style.padding = '2px 10px 6px';
            boite.appendChild(corpsJ);
            if (!uniques.length) {
              const vide = document.createElement('p');
              vide.className = 'doux';
              vide.textContent = 'Aucune course Y51 trouvée ce jour entre École Saint-François et Annecy gare routière (données GTFS officielles).';
              corpsJ.appendChild(vide);
            }
            uniques.forEach(r => {
              const c = document.createElement('div');
              window.CPEtapeStyle && window.CPEtapeStyle(c, 'Y51');
              c.style.padding = '6px 12px';
              c.style.margin = '6px 0';
              c.style.fontWeight = '800';
              c.textContent = '🚌 Y51 · ' + hm(r.departureSeconds) + ' → ' + hm(r.arrivalSeconds);
              corpsJ.appendChild(c);
            });
            y51JourRes.appendChild(boite);
            const note = document.createElement('p');
            note.className = 'doux';
            note.textContent = 'Horaires théoriques officiels (GTFS Haute-Savoie). Circulation réelle non vérifiée. Transport non confirmé — vérifiez vous-même.';
            y51JourRes.appendChild(note);
            y51JourRes.dataset.cpOuvert = '1';
          } catch (_) {
            y51JourRes.textContent = 'Horaires officiels Y51 indisponibles pour cette date. Transport non confirmé — vérifiez vous-même.';
            y51JourRes.dataset.cpOuvert = '1';
          } finally {
            y51Jour.disabled = false;
          }
        });
        estimate.appendChild(y51Jour);
        estimate.appendChild(y51JourRes);
      }
      }
      {
        const loadSources=event=>{
          if(!event.currentTarget.open)return;
          for(const details of sourceDetails)details.removeEventListener('toggle',loadSources);
          if(panel.isConnected&&!$('feuille').hidden)initializeTransportSources();
        };
        const sourceDetails=[sourcePanel,...Object.values(legacySources)];
        for(const details of sourceDetails)details.addEventListener('toggle',loadSources);
      }
      bt.setAttribute('aria-controls', panel.id);
      bt.setAttribute('aria-expanded', 'true');
      panel.setAttribute('role', 'region');
      panel.setAttribute('aria-label', 'Détails des transports de la mission');
      if (navigationVolontaire) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch (error) {
        stopGTFSTransports();
        console.error('Transports mission : affichage incomplet', error);
        panel.innerHTML = '<div class="bkt">🚌 TRANSPORTS DE LA MISSION</div><p role="alert">Impossible de calculer les détails de transport pour cette mission. Transport non confirmé — vérifiez vous-même.</p>';
        if (navigationVolontaire) panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }; }

    { const br = $('btnRetirer'); if (br) br.onclick = () => { if (!window.confirm('Retirer cette mission de ton Agenda sur ce téléphone ? (rien n’est supprimé chez Hiflow ni sur le serveur ; tu peux tout remettre dans Réglages)')) return; const t = lireLocal('cp_masquees', []) || []; const k = m.platform + '|' + m.external_id; if (!t.includes(k)) t.push(k); ecrireLocal('cp_masquees', t); etat.missions = etat.missions.filter(x => !(x.kind === 'acceptee' && x.platform + '|' + x.external_id === k)); actualiserSuiviApresSynchro(); ecrireLocal('cp_cache', { missions: etat.missions, alertes: etat.alertes, reglages: etat.reglages, chargeLe: etat.chargeLe, factures: etat.factures }); $('feuille').hidden = true; afficher(); toast('Retirée de l’Agenda'); }; }
    { const cle = m.platform + '|' + m.external_id, sauve = msg => { ecrireLocal('cp_cache', { missions: etat.missions, alertes: etat.alertes, reglages: etat.reglages, chargeLe: etat.chargeLe, factures: etat.factures }); actualiserSuiviApresSynchro(); $('feuille').hidden = true; afficher(); toast(msg); };
      const b1 = $('btnAnnMoi'), b2 = $('btnPenAnn'), b3 = $('btnAnnRetire');
      let enregistrement = false;
      const enregistrer = async (valeur, msg) => {
        if (enregistrement || !api?.connecte) { toast('Connexion nécessaire pour synchroniser l’annulation'); return; }
        enregistrement = true;
        const compte = api.session.user_id;
        ++revisionAnnulations;
        for (const b of [b1,b2,b3]) if (b) b.disabled = true;
        try {
          await api.enregistrerAnnulationConvoyeur(m.platform, m.external_id, valeur);
          if (!api.connecte || api.session.user_id !== compte) return;
          ++revisionAnnulations;
          const o = lireLocal('cp_annul', {}) || {};
          if (valeur.active === false) {
            delete o[cle];
            for (const x of etat.missions) if (x.kind === 'acceptee' && x.platform + '|' + x.external_id === cle) {
              if (x._statutOrig !== undefined) x.status = x._statutOrig;
              delete x._statutOrig; delete x.annulee_par_moi; delete x.annulation_le; delete x.penalite_plateforme;
            }
          } else o[cle] = { at: valeur.at || null, pen: valeur.pen };
          ecrireLocal('cp_annul', o);
          window.CPFiltres.francais(etat.missions);
          sauve(msg);
        } catch (e) { toast('Enregistrement non confirmé : réessaie après reconnexion'); }
        finally { enregistrement = false; for (const b of [b1,b2,b3]) if (b) b.disabled = false; }
      };
      if (b1) b1.onclick = () => { if (!window.confirm('Marquer cette mission comme annulée par toi ? Elle reste dans l’Agenda, sans bloquer le planning ni générer de prestation. Une pénalité peut être due selon le délai avant la prise en charge.')) return; enregistrer({ pen: null, at: new Date().toISOString() }, 'Mission annulée — synchronisée'); };
      if (b2) b2.onclick = () => { const val = $('inPenAnn').value.trim().replace(',', '.'), o = (lireLocal('cp_annul', {}) || {})[cle]; if (!o) return; if (val !== '' && (!Number.isFinite(Number(val)) || Number(val) < 0 || Number(val) > 9999999999.99)) { toast('Montant de pénalité invalide'); return; } enregistrer({ ...o, pen: val === '' ? null : Math.round(Number(val)*100)/100 }, 'Pénalité enregistrée et synchronisée'); };
      if (b3) b3.onclick = () => { const o = (lireLocal('cp_annul', {}) || {})[cle] || {}; enregistrer({ ...o, active: false }, 'Annulation retirée — synchronisée'); };
    }
    const transportDetailButton = $('btnTransportsMission');
    // Le moteur de recherche de la fiche connaît déjà les tâches Retour et Jonction.
    // On le lance une seule fois à T-15 min de la livraison planifiée, puis on masque
    // seulement son panneau : les moteurs continuent et enregistrent les vues dans le cache.
    if (transportDetailButton && m.kind === 'acceptee' && m.status !== 'annulee' && m.status !== 'terminee') {
      const prefetchKey = String(m.platform) + '|' + String(m.external_id);
      const oldTimer = transportPrefetchTimers.get(prefetchKey);
      if (oldTimer) clearInterval(oldTimer);
      const tickPrefetch = () => {
        // La fiche peut être refermée : le pré-calcul doit continuer tant que
        // l'application et le bouton de la mission existent encore dans le DOM.
        if (!transportDetailButton.isConnected || $('btnTransportsMission') !== transportDetailButton) {
          clearInterval(timer); transportPrefetchTimers.delete(prefetchKey); return;
        }
        if (transportDetailButton.dataset.cpPrefetchStarted === 'true') {
          clearInterval(timer); transportPrefetchTimers.delete(prefetchKey); return;
        }
        const key=missionTiming(m).key;
        if(!arriveeGps(key)&&!lireLocal(SUIVI_CONVOYAGE_KEY,{})[key]?.approcheDeclencheeAt)return;
        transportDetailButton.dataset.cpPrefetchStarted = 'true';
        clearInterval(timer); transportPrefetchTimers.delete(prefetchKey);
        // Le clic réutilise exactement les moteurs, filtres, signatures et caches de la fiche.
        try {
          if ($('cpTransportMissionDetails')) return;
          transportDetailButton.click();
          const prefetchPanel = $('cpTransportMissionDetails');
          if (prefetchPanel && prefetchPanel.isConnected) {
            prefetchPanel.dataset.cpPrefetched = 'true';
            prefetchPanel.style.display = 'none';
          }
        } catch (_) { delete transportDetailButton.dataset.cpPrefetchStarted; }
      };
      const timer = setInterval(tickPrefetch, 30000);
      transportPrefetchTimers.set(prefetchKey, timer);
      tickPrefetch();
    }
    pointsMission(m, () => {
      if ($('btnTransportsMission') !== transportDetailButton || $('feuille').hidden) return;
      if ($('gpsO')) $('gpsO').innerHTML = mentionGps(m, 'origin');
      if ($('gpsD')) $('gpsD').innerHTML = mentionGps(m, 'destination');
      const openPanel = $('cpTransportMissionDetails');
      if (openPanel && !openPanel.hidden) {
        transportDetailButton.cpRefreshGTFS?.();
        transportDetailButton.cpRefreshRegional?.();
        transportDetailButton.cpRefreshHub?.();
      }
    });
  }

  // ---------- V77 : notifications même application fermée (Web Push) ----------
  // Préchargement réel à T-15 de l'arrivée GPS : déclenche la recherche complète
  // Retour/Jonction même si la fiche mission a été fermée entre-temps.
  const prefetchLivraisonEnAttente = new Map();
  let prefetchLivraisonTimer = null;
  function lancerPrefetchLivraison(key) {
    if (!key || !$('feuille').hidden) return false;
    const mission = (etat.missions || []).find(m => {
      if (m.kind !== 'acceptee' || m.status === 'annulee' || m.status === 'terminee') return false;
      try { return missionTiming(m).key === key; } catch (_) { return false; }
    });
    if (!mission) { prefetchLivraisonEnAttente.delete(key); return false; }
    try {
      detail(mission);
      const button = $('btnTransportsMission');
      if (!button) return false;
      button.dataset.cpPrefetchStarted = 'true';
      button.click();
      const panel = $('cpTransportMissionDetails');
      if (panel && panel.isConnected) {
        panel.dataset.cpPrefetched = 'true';
        panel.style.display = 'none';
      }
      $('feuille').hidden = true;
      prefetchLivraisonEnAttente.delete(key);
      return true;
    } catch (_) {
      $('feuille').hidden = true;
      return false;
    }
  }
  function viderPrefetchLivraison() {
    if (!$('feuille').hidden || !prefetchLivraisonEnAttente.size) return;
    for (const key of prefetchLivraisonEnAttente.keys()) lancerPrefetchLivraison(key);
    if (!prefetchLivraisonEnAttente.size && prefetchLivraisonTimer) {
      clearInterval(prefetchLivraisonTimer); prefetchLivraisonTimer = null;
    }
  }
  document.addEventListener('cp-livraison-approche', ev => {
    const key = ev.detail?.key;
    if (!key) return;
    const button=$('btnTransportsMission');
    if(!$('feuille').hidden&&button?.dataset.transportMissionKey===key&&button.cpRefreshHub){
      button.cpRefreshHub();
      return;
    }
    prefetchLivraisonEnAttente.set(key, Date.now());
    if ($('feuille').hidden) viderPrefetchLivraison();
    else if (!prefetchLivraisonTimer) prefetchLivraisonTimer = setInterval(viderPrefetchLivraison, 30000);
  });


  const estIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const installee = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
  const b64uEnOctets = s => { const p = s.replace(/-/g, '+').replace(/_/g, '/'); const b = atob(p + '==='.slice((p.length + 3) % 4)); return Uint8Array.from(b, c => c.charCodeAt(0)); };
  async function abonnementActuel() { try { const reg = await navigator.serviceWorker?.getRegistration(); return reg ? await reg.pushManager.getSubscription() : null; } catch (_) { return null; } }
  async function etatNotifications() {
    const el = $('notifEtat'), bt = $('notifBoutons'); if (!el) return;
    const bouton = (id, txt, cls) => `<button id="${id}"${cls ? ' class="' + cls + '"' : ''}>${txt}</button>`;
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      el.textContent = estIOS && !installee() ? 'Sur iPhone, ajoute d’abord l’application à l’écran d’accueil (bouton Partager → « Sur l’écran d’accueil »), puis ouvre-la depuis son icône : les notifications deviendront disponibles.' : 'Ce navigateur ne prend pas en charge les notifications. Sur Android, utilise Chrome ; sur iPhone, l’application installée sur l’écran d’accueil (iOS 16.4 ou plus récent).';
      bt.innerHTML = ''; return;
    }
    if (Notification.permission === 'denied') { el.textContent = 'Notifications refusées : autorise-les dans les réglages du téléphone (Notifications → Convoyage Ultra), puis reviens ici.'; bt.innerHTML = ''; return; }
    const sub = await abonnementActuel();
    if (sub && Notification.permission === 'granted') {
      el.textContent = 'Activées sur cet appareil : tu es prévenu même application fermée (nouvelle mission, hausse de prix, mission acceptée), dès que l’extension de ton ordinateur synchronise.';
      bt.innerHTML = bouton('nTest', 'Envoyer un test', 'second') + bouton('nOff', 'Désactiver', 'danger');
      $('nTest').onclick = async () => { try { const r = await api.testNotification(); toast(r.envoyees ? 'Notification de test envoyée' : 'Aucun appareil abonné'); } catch (e) { toast(e.message); } };
      $('nOff').onclick = async () => { try { await api.desabonnerPush(sub.endpoint); await sub.unsubscribe(); toast('Notifications désactivées sur cet appareil'); } catch (e) { toast(e.message); } etatNotifications(); };
    } else {
      el.textContent = 'Désactivées. Active-les pour être prévenu même quand l’application est fermée.';
      bt.innerHTML = bouton('nOn', 'Activer les notifications');
      $('nOn').onclick = activerNotifications;
    }
  }
  async function activerNotifications() {
    try {
      const perm = await Notification.requestPermission(); if (perm !== 'granted') { toast('Autorisation refusée'); return etatNotifications(); }
      const reg = await navigator.serviceWorker.ready;
      const cle = await api.cleNotifications();
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uEnOctets(cle) });
      const j = sub.toJSON();
      await api.abonnerPush({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, appareil: (estIOS ? 'iPhone' : /Android/.test(navigator.userAgent) ? 'Android' : 'Ordinateur') + ' · ' + new Date().toLocaleDateString('fr-FR') });
      await api.testNotification().catch(() => {});
      toast('Notifications activées : une notification de test arrive');
    } catch (e) { toast(String(e.message || e)); }
    etatNotifications();
  }
  function memoriser() { const avant=lireLocal('cp_preferences',{})||{}; ecrireLocal('cp_preferences', { filtre: etat.filtre, recherche: etat.recherche, tri: etat.tri, zones: etat.zones, cote: etat.cote, rayon: etat.rayon, plan: etat.plan, plus: etat.plus, posMax: etat.posMax }); if(JSON.stringify([avant.zones||[],avant.rayon||0,avant.posMax||0,avant.plus||{}])!==JSON.stringify([etat.zones||[],etat.rayon||0,etat.posMax||0,etat.plus||{}]))syncFiltresAlertes(); }
  // 30/11/2026 (demande de Laurent) : copie des filtres Missions (lieu/rayon, position/domicile, « plus de
  // filtres ») vers Réglages, pour que le robot serveur (driiveme-sync) ne crée une alerte « nouvelle mission »
  // que pour les missions qui y correspondent, au lieu de toutes — jusqu'ici ces filtres ne vivaient que sur ce
  // téléphone. Un peu différé (1,5 s) pour ne pas enchaîner un appel réseau à chaque clic pendant un réglage.
  let syncFiltresTimer = null;
  let syncFiltresDernier = null;
  function syncFiltresAlertes() {
    if (!api || !reglagesLus) return;   // jamais avant d'avoir lu le serveur : un appareil neuf enverrait des filtres vides
    clearTimeout(syncFiltresTimer);
    syncFiltresTimer = setTimeout(() => {
      const v = { filtre_zones: etat.zones, filtre_rayon_km: etat.rayon, filtre_pos_max_km: etat.posMax, filtre_pos_source: sourceRecherche(), filtre_plus: etat.plus || {} };
      if (etat.pos) { v.filtre_position_lat = etat.pos.lat; v.filtre_position_lng = etat.pos.lng; v.filtre_position_at = new Date(etat.pos.at).toISOString(); }
      const compte=api.session?.user_id;
      if(etat.reglages&&Object.keys(v).every(key=>JSON.stringify(etat.reglages[key])===JSON.stringify(v[key])))return;
      const signature=JSON.stringify(v);
      if(syncFiltresDernier?.compte===compte&&syncFiltresDernier.signature===signature)return;
      const precedent=syncFiltresDernier;
      const tentative={compte,signature};
      syncFiltresDernier=tentative;
      api.enregistrerReglages(v).catch(() => {
        if(syncFiltresDernier===tentative)syncFiltresDernier=precedent;
      });
    }, 1500);
  }

  // ---------- Navigation ----------
  for (const b of document.querySelectorAll('#onglets button')) b.onclick = () => {
    etat.onglet = b.dataset.onglet;
    afficher();
    window.scrollTo(0, 0);
    if (etat.onglet === 'agenda' && !window.CPNatif && pauseActive()) charger(true, true);
  };
  $('actualiser').onclick = () => charger(false);
  $('pastille').onclick = feuilleEtat;
  setInterval(majPastille, 30000);
  $('fermer').onclick = () => { stopGTFSTransports(); $('feuille').hidden = true; };
  $('feuille').onclick = ev => { if (ev.target === $('feuille')) { stopGTFSTransports(); $('feuille').hidden = true; } };
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape') { stopGTFSTransports(); $('feuille').hidden = true; } });
  // 25/12/2026 (Laurent : « ça bloque toujours quand on passe de Convoyage Ultra à autre chose ») : chaque retour
  // relisait aussitôt toutes les missions (lecture, tri, réécriture du cache) pendant que l'écran se redessinait.
  // Désormais : rien si la dernière lecture a moins de 2 min, sinon 1,5 s après le retour, une seule fois.
  let relectureRetour = null, revenuLe = 0;
  document.addEventListener('visibilitychange', () => {
    clearTimeout(relectureRetour);
    if (document.visibilityState === 'visible') revenuLe = Date.now();
    if (document.visibilityState !== 'visible' || Date.now() - Date.parse(etat.chargeLe || 0) < 120000) return;
    relectureRetour = setTimeout(() => charger(true), 8000);
  });
  window.addEventListener('online', () => { if (document.visibilityState === 'visible') charger(true); });
  // La minuterie en retard se déclenche dès le retour : on la laisse passer pendant les 15 premières secondes.
  setInterval(() => { if (document.visibilityState === 'visible' && Date.now() - revenuLe > 15000) charger(true); }, 60000);

  if (location.hash === '#alertes') etat.onglet = 'alertes';
  // V90 : notification touchée → la fiche de SA mission s'ouvre directement (bouton « Faire le devis » en haut).
  let missionDemandee = null;
  function lireLien() { const h = location.hash.match(/^#mission=([^|]+)\|(.+)$/) || decodeURIComponent(location.hash).match(/^#mission=([^|]+)\|(.+)$/); if (h) missionDemandee = { platform: decodeURIComponent(h[1]), id: decodeURIComponent(h[2]) }; }
  function ouvrirMissionDemandee() {
    if (!missionDemandee) return false;
    const l = etat.missions.filter(m => m.platform === missionDemandee.platform && String(m.external_id) === missionDemandee.id);
    const m = l.find(x => x.kind !== 'acceptee') || l[0]; if (!m) return false;
    missionDemandee = null; try { history.replaceState(null, '', location.pathname + location.search); } catch (_) {}
    detail(m); return true;
  }
  window.__cpOuvrirMissionDemandee = ouvrirMissionDemandee;
  lireLien();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && etat.posMax > 0 && etat.onglet === 'missions' && !positionRecente(15)) localiser(false); });
  window.addEventListener('hashchange', () => { if (location.hash === '#alertes') { etat.onglet = 'alertes'; afficher(); } lireLien(); ouvrirMissionDemandee(); });
  // V122 : styles de l'application (couleurs + polices), inspirés de l'icône : noir & or, rouge, crépuscule, jour contrasté. Le bouton 🎨 fait défiler les styles.
  const STYLES = [['classique', 'Classique'], ['ultra', 'Ultra (noir & or)'], ['braise', 'Braise (noir & rouge)'], ['crepuscule', 'Crépuscule (violet & orange)'], ['jour', 'Jour contrasté (bleu & jaune)']];
  const styleStorageKey = window.CPNatif ? 'cp_style' : 'cp_style_web_ultra';
  const styleCourant = () => { try { const v = globalThis.CPAccount?.storage?.getItem(styleStorageKey); return STYLES.some(x => x[0] === v) ? v : 'ultra'; } catch (_) { return 'ultra'; } };
  const appliquerStyle = v => { document.documentElement.dataset.style = v; const c = { ultra: '#0a0a0a', braise: '#1a0608', crepuscule: '#1b1030', jour: '#0c4a6e', classique: '#101827' }[v]; const m = document.querySelector('meta[name="theme-color"]'); if (m && c) m.content = c; };
  appliquerStyle(styleCourant());
  // V138 : polices au choix (polices du téléphone, aucune ne se télécharge) ; le bouton « Aa » les fait défiler.
  const POLICES = [['standard', 'Standard'], ['lisible', 'Lisible (Verdana)'], ['classique', 'Classique (Georgia)'], ['arrondie', 'Arrondie'], ['machine', 'Machine (chiffres alignés)'], ['grande', 'Grande taille']];
  const policeCourante = () => { try { const v = globalThis.CPAccount?.storage?.getItem('cp_police'); return POLICES.some(x => x[0] === v) ? v : 'standard'; } catch (_) { return 'standard'; } };
  document.documentElement.dataset.police = policeCourante();
  { const b = document.getElementById('policeBtn'); if (b) b.onclick = () => { const i = POLICES.findIndex(x => x[0] === policeCourante()), n = POLICES[(i + 1) % POLICES.length]; try { globalThis.CPAccount?.storage?.setItem('cp_police', n[0]); } catch (_) {} document.documentElement.dataset.police = n[0]; const t = document.getElementById('sousTitre'); if (t) t.textContent = 'Police : ' + n[1]; }; }
  { const b = document.getElementById('styleBtn'); if (b) b.onclick = () => { const i = STYLES.findIndex(x => x[0] === styleCourant()), n = STYLES[(i + 1) % STYLES.length]; try { globalThis.CPAccount?.storage?.setItem(styleStorageKey, n[0]); } catch (_) {} appliquerStyle(n[0]); const t = document.getElementById('sousTitre'); if (t) t.textContent = 'Style : ' + n[1]; }; }
  // V242 : lien reçu par e-mail (invitation ou mot de passe oublié) → l'adresse contient une connexion temporaire : on demande de choisir un mot de passe.
  function lienAcces() {
    try {
      const h = new URLSearchParams((location.hash || '').replace(/^#/, ''));
      const t = h.get('access_token'), ty = h.get('type');
      if (t && (ty === 'invite' || ty === 'recovery')) return { token: t, refresh: h.get('refresh_token') || '', exp: Number(h.get('expires_in')) || 3600, type: ty };
    } catch (_) {}
    return null;
  }
  function erreurLien() {
    try {
      const h = new URLSearchParams((location.hash || '').replace(/^#/, ''));
      if (h.get('error') || h.get('error_code')) { history.replaceState(null, '', location.pathname + location.search); return 'Ce lien a expiré ou a déjà été utilisé. Appuyez sur « Mot de passe oublié ? » pour recevoir un nouveau lien.'; }
    } catch (_) {}
    return '';
  }
  function ecranMotDePasse(lien) {
    $('onglets').hidden = true; $('actualiser').hidden = true; $('pastille').hidden = true; $('sousTitre').textContent = lien.type === 'invite' ? 'Bienvenue' : 'Nouveau mot de passe';
    $('ecran').innerHTML = `<div class="carte"><h2>${lien.type === 'invite' ? 'Bienvenue sur Convoyage Ultra' : 'Nouveau mot de passe'}</h2>
      <p class="doux">Choisissez votre mot de passe (8 caractères minimum). Vous l’utiliserez pour vous connecter ensuite.</p>
      <label for="mp1">Mot de passe</label><input id="mp1" type="password" autocomplete="new-password">
      <label for="mp2">Confirmez le mot de passe</label><input id="mp2" type="password" autocomplete="new-password">
      <div class="erreur" id="mpErr" hidden></div>
      <button id="mpOk" style="width:100%;margin-top:14px">Enregistrer et entrer</button></div>`;
    $('mpOk').onclick = async () => {
      const a = $('mp1').value, b = $('mp2').value, err = $('mpErr');
      if (a.length < 8) { err.textContent = 'Le mot de passe doit faire 8 caractères au minimum.'; err.hidden = false; return; }
      if (a !== b) { err.textContent = 'Les deux mots de passe ne sont pas identiques.'; err.hidden = false; return; }
      $('mpOk').disabled = true;
      try {
        const r = await fetch(api.url + '/auth/v1/user', { method: 'PUT', headers: { apikey: api.cle, authorization: 'Bearer ' + lien.token, 'content-type': 'application/json' }, body: JSON.stringify({ password: a }) });
        let j = null; try { j = await r.json(); } catch (_) {}
        if (!r.ok) throw new Error((j && (j.msg || j.message || j.error_description)) || ('Erreur ' + r.status));
        api._ouvrir({ access_token: lien.token, refresh_token: lien.refresh, expires_in: lien.exp, user: j });
        history.replaceState(null, '', location.pathname + location.search);
        location.reload();
      } catch (x) { err.textContent = 'Impossible : ' + String(x.message || x); err.hidden = false; $('mpOk').disabled = false; }
    };
  }
  function demarrer() {
    if (!api) return ecranConfiguration();
    const lien = lienAcces(); if (lien) return ecranMotDePasse(lien);
    if (!api.connecte) return ecranConnexion(erreurLien());
    // First paint from the account cache, before synchronous native bridges or network work.
    if (!missionDemandee && etat.missions.some(m => m.kind === 'acceptee' && m.status !== 'annulee' && m.status !== 'terminee' && Number.isFinite(Date.parse(m.pickup_start || '')) && Date.parse(m.pickup_start) <= Date.now() && Date.parse(m.delivery_end || m.delivery_start || '') >= Date.now())) etat.onglet = 'agenda';
    afficher();
    ouvrirMissionDemandee();
    setTimeout(() => { charger(true, true); }, 100);
    setTimeout(() => { appliquerPrefsNotif(prefNotif()); }, 500);
    setTimeout(questionPause, 1200);
    syncFiltresAlertes();   // 30/11/2026 : filtres déjà en place avant ce correctif (ex. ceux déjà choisis par Laurent) : à envoyer dès ce premier démarrage, pas seulement au prochain changement.
    setTimeout(autoMajPeagesSiNecessaire, 4000);   // V243 : après l'affichage, sans gêner le démarrage ; indépendant de la connexion aux plateformes
    // 29/11/2026 (Laurent : "on doit savoir sur toutes les fiches et afficher obligatoirement la distance en vol
    // d'oiseau") : le centre GPS de TOUTE commune de France, chargé tout de suite au démarrage (avant même les
    // communes frontalières ci-dessous) — c'est ce jeu de données qui permet au filtre et à l'affichage « distance
    // à vol d'oiseau » de fonctionner pour la quasi-totalité des missions, sans attendre un géocodage réseau par
    // ville. Dès qu'il est chargé, on réaffiche la liste pour que les distances/filtres se mettent à jour.
    setTimeout(async () => {
      for (const load of [G.chargerCommunesFrance,G.chargerAliasesCommunes,G.chargerAdressesHomonymes]) {
        if (typeof load !== 'function') continue;
        try { const n = await load.call(G,u=>fetch(u)); if (n) rafraichirLectureMissions(etat.onglet==='agenda'); } catch (_) {}
      }
    }, 1500);
    // V246 (demande de Laurent) : communes des pays limitrophes (Suisse, Belgique, Luxembourg, Allemagne, Italie,
    // Espagne, Monaco, Andorre), chargées une fois au démarrage pour que le filtre « Ville + rayon » et les distances
    // sachent repérer ces villes sans attendre une recherche réseau par mission.
    setTimeout(() => { G.chargerVillesFrontalieres(u => fetch(u)).then(n => { if (n) try { rafraichirLectureMissions(); } catch (_) {} }).catch(() => {}); }, 2000);
  }
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) { try { navigator.serviceWorker.register('sw.js'); } catch (_) {} }
  function verrouillerEcran() {
    document.documentElement.style.visibility = 'hidden';
    location.reload();
  }
  window.addEventListener('storage', event => {
    if ((event.key === window.CPAccount.sessionKey || event.key === null) && !window.CPAccount.current()) verrouillerEcran();
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted && !window.CPAccount.current()) verrouillerEcran();
  });
  async function deconnecter() {
    if (!api?.connecte) return verrouillerEcran();
    document.documentElement.style.visibility = 'hidden';
    const tasks = [];
    if (navigator.serviceWorker) {
      tasks.push(navigator.serviceWorker.getRegistration().then(async registration => {
        if (!registration) return;
        const [sub, notifications] = await Promise.all([registration.pushManager?.getSubscription(), registration.getNotifications()]);
        notifications.forEach(notification => notification.close());
        if (sub) await sub.unsubscribe();
      }));
    }
    if (window.caches) tasks.push(caches.delete('cp-prefs'));
    try { window.CPNatif?.reglerNotifs(JSON.stringify({ on: false })); } catch (_) {}
    tasks.push(api.deconnexion());
    await Promise.race([Promise.allSettled(tasks), new Promise(resolve => setTimeout(resolve, 1500))]);
    location.reload();
  }
  window.__cp = { etat, charger, deconnecter };
  demarrer();
})();
 


