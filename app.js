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

  // Les estimations et résultats de transport sont conservés sur cet appareil.
  const transportReturnPlans = new Map();
  const transportViewCache = new Map();
  const transportSearches = new Map();
  const transportSaveTimers = new Map();
  // Pré-calcul automatique Retour/Jonction avant livraison estimée.
  const transportPrefetchTimers = new Map();
  const transportSelectedDays = new Map();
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
    delete saved[missionKey];
    if(entry) saved[missionKey] = entry;
    const missions = Object.keys(saved);
    while (JSON.stringify(saved).length > 1500000 && missions.length > 1) delete saved[missions.shift()];
    ecrireLocal(key, saved);
  }
  let gtfsAgendaSession = null;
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
  const PLATS = { Hiflow: 'Hiflow', DriiveMe: 'DriiveMe', Otoqi: 'Otoqi', PopValet: 'Pop Valet', DeliveryCar: 'Delivery Car' };
  const clsPlat = p => ' plat-' + String(p || '').replace(/[^A-Za-z]/g, '');   // V122 : couleur de fond et de police propres à chaque plateforme
  // V83 : édition (une par plateforme, ou personnelle) : seules ses plateformes sont affichées.
  const EDITION = window.CP_EDITION || { code: 'personnelle', nom: 'Convoyage Ultra', plateformes: Object.keys(PLATS) };
  // V139 : missions que TOI as retirées de l'Agenda (« pas acceptée ») : mémorisées sur ce téléphone, jamais effacées du serveur.
  const masquees = () => new Set(lireLocal('cp_masquees', []) || []);
  // V276 : une mission DriiveMe « disponible » qui n'a plus été vue depuis plus de 90 min alors que l'APK a lu DriiveMe depuis (autres missions plus récentes) n'est plus sur le site : on la retire.
  // Normalise les adresses structurées reçues de Supabase, sans inventer de rue.
  const normaliserAdresses = missions => (missions || []).map(m => {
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
  const deLEdition = l => { const mq = masquees(); return (l || []).filter(m => plateformeVisible(m.platform) && !(m.kind === 'acceptee' && m.status !== 'annulee' && !(lireLocal('cp_annul', {}) || {})[m.platform + '|' + m.external_id] && mq.has(m.platform + '|' + m.external_id))); };   // Les missions acceptées annulées restent dans l'agenda et la facturation; la disponibilité est filtrée séparément.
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
    if (!/Android/i.test(ua) || !/^(DriiveMe|PopValet|Otoqi)$/.test(plat)) return null;
    return 'intent://ouvrir/' + plat.toLowerCase() + '#Intent;scheme=convoyagetel;package=fr.convoyagepro.tel;S.browser_fallback_url=' + encodeURIComponent(site) + ';end';
  }
  const VERSION_APP = 'V282 (2.0.132)';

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
    const poser = p => { try { globalThis.CPAccount?.storage?.setItem('cp_zoom', String(p)); } catch (_) {} document.body.style.zoom = ''; for (const sel of ['#ecran', 'header.barre']) { const el = document.querySelector(sel); if (el) el.style.zoom = p / 100; } };   // le zoom ne touche pas la barre du bas (sinon elle sort de l'écran)
    const monter = () => { const ref = document.getElementById('policeBtn'); if (!ref || document.getElementById('zoomMoins')) return; const mk = (id, txt, delta, titre) => { const b = document.createElement('button'); b.id = id; b.className = 'icone'; b.textContent = txt; b.title = titre; b.setAttribute('aria-label', titre); b.onclick = () => poser(Math.min(150, Math.max(80, lire() + delta))); return b; }; ref.parentNode.insertBefore(mk('zoomMoins', 'A−', -10, 'Réduire le texte'), ref); ref.parentNode.insertBefore(mk('zoomPlus', 'A+', 10, 'Agrandir le texte'), ref); };
    const demarrer = () => { poser(lire()); monter(); };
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
  const LIENS = { Hiflow: 'https://partenaire.expedicar.com/', DriiveMe: 'https://www.driiveme.com/', Otoqi: 'https://drivers.otoqi.com/', PopValet: 'https://www.popvalet.com/' };
  const FRAIS = { hebergement: 'hébergement', exceptionnels: 'frais exceptionnels', peages: 'péages', train: 'train', taxi: 'taxi', toll: 'péage', peage: 'péage', fuel: 'carburant', carburant: 'carburant', gas: 'carburant', parking: 'parking', wash: 'lavage', lavage: 'lavage', bus: 'bus', ticket: 'billet', transport: 'transport' };
  document.addEventListener('change', e => { const c = e.target && e.target.closest && e.target.closest('input[data-verif]'); if (!c) return; const t = lireLocal('cp_verif', {}) || {}; if (c.checked) t[c.dataset.verif] = new Date().toISOString(); else delete t[c.dataset.verif]; ecrireLocal('cp_verif', t); const l = c.closest('label'); if (l) { l.classList.toggle('ok', c.checked); l.lastChild.textContent = c.checked ? ' ✓ Vérifié par toi le ' + new Date().toLocaleDateString('fr-FR') + ' (horaires et prix valables le jour de la mission)' : ' Je coche quand j’ai vérifié que ce transport circule et son prix le jour de la mission'; } });
  // Dernier défilement (doigt ou molette) : les mises à jour des transports attendent l'arrêt du défilement pour ne pas saccader.
  let dernierDefilement = -Infinity;
  if (typeof document.addEventListener === 'function') { const marque = () => { dernierDefilement = performance.now(); }; document.addEventListener('scroll', marque, { capture: true, passive: true }); document.addEventListener('touchmove', marque, { capture: true, passive: true }); }
  const lireLocal = (k, d) => { try { return JSON.parse(globalThis.CPAccount?.storage?.getItem(k) || 'null') ?? d; } catch (_) { return d; } };
  // V301 : la copie locale (cp_cache) est plafonnée à ~1,2 Mo : des milliers de missions remplissaient les 5 Mo du téléphone et bloquaient tout enregistrement (choix des plateformes compris).
const ecrireLocal = (k, v) => { const ess = x => { try { globalThis.CPAccount?.storage?.setItem(k, JSON.stringify(x)); return true; } catch (_) { return false; } }; try { if (k === 'cp_cache' && v && Array.isArray(v.missions)) { let ms = v.missions; { const now = Date.now(), vivante = x => { const d = Date.parse((x && (x.delivery_end || x.delivery_start || x.pickup_start)) || ''); return !Number.isFinite(d) || d >= now ? 0 : 1; }; ms = ms.map((x, i) => [x, i]).sort((a, b) => vivante(a[0]) - vivante(b[0]) || a[1] - b[1]).map(a => a[0]); } let s = JSON.stringify({ ...v, missions: ms }); while (s.length > 1200000 && ms.length > 50) { ms = ms.slice(0, Math.floor(ms.length / 2)); s = JSON.stringify({ ...v, missions: ms }); } if (ess({ ...v, missions: ms })) return; try { globalThis.CPAccount?.storage?.removeItem(k); } catch (_) {} for (const m of [400, 150, 50]) if (ess({ ...v, missions: ms.slice(0, m) })) return; return; } ess(v); } catch (_) {} };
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
    if (gps === false || postal === false) return '<div class="villeIncertaine">⚠️ Attention ville à vérifier — incohérence géographique</div>';
    return !c || c.precision === 'departement' ? '<div class="villeIncertaine">⚠️ Attention ville à vérifier</div>' : '';
  };
  const chargementsEurope = new Map();
  function chargerPaysMission(pays) {
    if (!pays || pays === 'FR' || chargementsEurope.has(pays)) return;
    const job = Promise.allSettled([
      G.chargerCommunesEurope(pays, u => fetch(u)),
      G.chargerCodesPostauxEurope(pays, u => fetch(u))
    ]).then(results => {
      if (results.some(r => r.status === 'fulfilled')) try { listeMissions(); } catch (_) {}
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
      if (changed) try { listeMissions(); } catch (_) {}
      else paysEuropeRecherches.delete(key);
    }).catch(()=>{setTimeout(()=>paysEuropeRecherches.delete(key),60000);});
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
      const label = String(ville?.nom || nom || original || '').trim();
      // The raw platform name can already contain the country suffix.
      const suffix = /\s*\(\s*([A-Z]{2})\s*\)\s*$/i;
      const match = label.match(suffix);
      return (match && match[1].toUpperCase() === pays ? label.slice(0,match.index).trim() : label) + ' (' + pays + ')';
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
  const quandHtml = (m, ico) => `<span class="quand ${classeQuand(m)}">${ico || '📅'} ${esc(quand(m))}</span>`;
  // V154 : créneau exact (heure de Paris). Jamais 00:00–23:59 : si l'heure n'est pas précisée, on l'écrit.
  const heureP = s => { const d = new Date(s); return isNaN(d) ? '' : d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }); };
  const quand = m => {
    if (!m.pickup_start) return m.pickup_text || 'Date non fournie';
    const hd = heureP(m.pickup_start), hf = m.pickup_end ? heureP(m.pickup_end) : '';
    const j0 = jourCourt(m.pickup_start), j1 = m.pickup_end ? jourCourt(m.pickup_end) : '';
    const journee = hd === '00:00' && (!m.pickup_end || hf === '23:59' || hf === '00:00');
    if (journee) return (j1 && j1 !== j0 ? 'du ' + j0 + ' au ' + j1 : j0) + ' · heure non précisée';
    if (j1 && j1 !== j0) return j0 + ' ' + hd + ' → ' + j1 + ' ' + hf;
    if (!hf || Date.parse(m.pickup_end) <= Date.parse(m.pickup_start)) return j0 + ' · ' + hd;
    return j0 + ' · ' + hd + '–' + hf;
  };

  // V157 : arrivée affichée avec le départ (créneau d'arrivée de la plateforme, sinon départ + durée estimée si l'heure de départ est connue).
  const arriveeTxt = m => {
    const a = m.delivery_start, b = m.delivery_end;
    if (a || b) return quand({ pickup_start: a || b, pickup_end: a && b ? b : null, pickup_text: '' });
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
  async function charger(silencieux) {
    if (!api?.connecte) return;
    if (silencieux && pauseActive()) return;   // V146 : heures de désactivation
    const generation = ++generationChargementMissions;
    try {
      const [missions, alertes, reglages, factures] = await Promise.all([api.missions(), api.alertes(), api.reglages(), api.factures()]);
      if (!api.connecte || generation !== generationChargementMissions) return;
      etat.facturesServeur = factures !== null; if (factures) etat.factures = factures;   // V96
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
      actualiserSuiviApresSynchro();
      ecrireLocal('cp_cache', { missions: etat.missions, alertes: etat.alertes, reglages: etat.reglages, chargeLe: etat.chargeLe, factures: etat.factures });
      if (etat.chargeLeDejaVu && nouvelles.length && !pauseActive()) notifier(nouvelles);
      // V233 : à chaque ouverture / retour au premier plan, on réexamine les alertes non lues de moins de 6 h (une alerte arrivée écran éteint n'était montrée qu'en petite notification)
      if (!pauseActive()) alerteRetour(alertesNouv.filter(a => { if (a.lue) return false; const d = Date.parse(a.created_at || a.cree_le || a.date || ''); return !Number.isFinite(d) || Date.now() - d < 6 * 3600000; }));
      etat.chargeLeDejaVu = true;
      if (!silencieux) toast('Missions à jour');
    } catch (e) {
      if (generation !== generationChargementMissions) return;
      etat.erreur = String(e.message || e); majPastille();
      if (!api.connecte) return verrouillerEcran();
      if (!silencieux) toast('Hors connexion : dernières données affichées');
    }
    afficher(); ouvrirMissionDemandee();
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
        const res = RT.retours(missionForPlanning(src), [c], etat.reglages, { acceptees });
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
    try { if (prefNotif().on && 'Notification' in window && Notification.permission === 'granted' && navigator.serviceWorker) navigator.serviceWorker.getRegistration().then(reg => { if (reg) reg.showNotification('🏠 Retour vers ton domicile', { body: liste.map(e => (e.c.from_city || '?') + ' → ' + (e.c.to_city || '?')).join(' | '), icon: 'icones/icone-192.png', tag: 'retour-domicile', requireInteraction: true, vibrate: [500, 200, 500, 200, 900] }); }); } catch (_) {}
  }
  async function notifier(liste) {
    toast(liste[0].message);
    try {
      if (!prefNotif().on || !('Notification' in window) || Notification.permission !== 'granted') return;
      const reg = await navigator.serviceWorker?.getRegistration();
      for (const a of liste.slice(0, 3)) {
        const titre = ({ hausse_prix: 'Hausse de prix', mission_acceptee: 'Mission acceptée', mission_modifiee: 'Mission modifiée', mission_annulee: 'Mission annulée ?' })[a.type] || 'Nouvelle mission';
        if (reg) reg.showNotification(titre, { body: a.message, icon: 'icones/icone-192.png', tag: 'cp-' + a.id, silent: !prefNotif().son }); else new Notification(titre, { body: a.message, silent: !prefNotif().son });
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
  function afficher() {
    $('onglets').hidden = false; $('actualiser').hidden = false; majPastille();
    const nonLues = seulesNouvelles(etat.alertes).filter(a => !a.lue).length; const b = $('badge'); b.hidden = !nonLues; b.textContent = nonLues > 99 ? '99+' : nonLues;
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
    const d = pays && pays !== 'FR' ? pays : G.departementMission(m, cote);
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
    } finally { gpsOccupe = false; ecrireLocal('cp_gps', gpsMem); if (n) listeMissions(); } }, 1500); }
  const mentionGps = (m, cote) => { const c = G.coordonnees(m, cote); const t = !c ? ['⚠️', 'aucun point GPS (lieu inconnu)'] : c.precision === 'gps' ? ['📍', 'point GPS exact (donné par la plateforme)'] : c.precision === 'adresse' ? ['📍', 'point GPS de l’adresse (vérifié)'] : c.precision === 'rue' ? ['📍', 'point GPS de la rue (vérifié)'] : c.precision === 'ville' ? ['📌', 'approximatif : centre de la ville'] : ['📌', 'approximatif : centre du département']; return `<span class="doux gpsInfo">${t[0]} ${esc(t[1])}</span>`; };
  // V138 : fenêtre « trajet à vol d'oiseau » : schéma départ → arrivée (sans fond de carte, rien n'est téléchargé), distance à vol d'oiseau et route estimée.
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
      d.dataset.pts = [a.lat, a.lng, b.lat, b.lng].join(',');   // V249 : points du trajet pour le calcul automatique du péage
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
  const villesDejaSignalees = new Set();   // V250 : un seul signalement par ville non localisée, par session (évite de spammer le serveur à chaque rendu)
  async function pointsMission(m, onPoint) {
    let n = 0;
    await Promise.all(['origin', 'destination'].map(async cote => {
      const cle = G.cleAdresse(m, cote);
      if (!cle || G.POINTS[cle]) return;
      try {
        if (!transportPointRequests.has(cle)) {
          const request = Promise.resolve().then(() => G.chercherPoint(m, cote, u => fetch(u)))
            .finally(() => transportPointRequests.delete(cle));
          transportPointRequests.set(cle, request);
        }
        const r = await transportPointRequests.get(cle);
        if (r && r.trouve) {
          G.POINTS[cle] = r.point; gpsMem.pts[cle] = r.point; n++;
          ecrireLocal('cp_gps', gpsMem);
          if (onPoint) onPoint(cote);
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
  function adrNet(a) { return typeof a === 'string' ? a.replace(/\b[0-9a-f]{16,}\b/gi, '').replace(/^[\s,;:\-–]+/, '').replace(/\n\s*\n+/g, '\n').trim() : a; }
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
    if (adresseRue && (!a || !G.norm(a).includes(G.norm(adresseRue)))) return adresseRue;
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
      delivery_start:null};
    Object.defineProperty(copy,'_cpTimingOriginal',{value:timing.original});
    return copy;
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
  const vehObj = m => { let v = m.vehicle; if (typeof v === 'string' && v.trim().charAt(0) === '{') { try { v = JSON.parse(v); } catch (_) {} } return v; };
  const vehInfo = m => { const v = vehObj(m); if (v && typeof v === 'object') return { type: [v.category || v.type, v.model, v.gearbox].filter(Boolean).map(x => String(x).trim()).join(' · '), en: String(v.energy || '').trim() }; return { type: typeof v === 'string' ? v.trim() : '', en: '' }; };
  // V206 : suites possibles lues sur la fiche DriiveMe, affichées juste sous l'étiquette de la mission (stockées dans vehicle.suites)
  // V212 : rubriques en blocs colorés, titre en étiquette (modèle C)
  const bk = (cls, titre, h) => '<div class="bk bkC ' + cls + '"><div class="bkt">' + titre + '</div>' + h + '</div>';
  const adrHtml = m => ((m.platform === 'DriiveMe' || m.platform === 'Hiflow') && (m.origin_address || m.destination_address)) ? bk('bkLieu', 'LIEUX', (m.origin_address ? '<div>📍 <b>Départ</b> : ' + esc(adrNet(m.origin_address)) + '</div>' : '') + (m.destination_address ? '<div>🏁 <b>Arrivée</b> : ' + esc(adrNet(m.destination_address)) + '</div>' : '')) : '';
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
  function carteMission(m, i, extra, datesHtml) {
    const r = renta(m), reste = m.kind === 'acceptee' ? null : heuresRestantes(m);
    return `<button class="mission${clsPlat(m.platform)}${estPassee(m) ? ' passe' : ''}${reste != null && reste > 0 && reste < SEUIL_URGENT_H && !estPassee(m) ? ' urgent' : ''}" data-i="${i}">
      <div class="haut"><span><span class="etiq">${esc(PLATS[m.platform] || m.platform)}</span>${' <span class="verif">' + esc(verifPast(m)) + '</span>'}</span>
      <span><div class="prix">${m.fee != null ? esc(euros(m.fee)) : '—'}</div>${prixVar(m)}${prixKm(m, r)}</span></div>
      ${reste != null && reste > 0 && reste < SEUIL_URGENT_H && !estPassee(m) ? `<div class="urgence">⏳ Plus que ${esc(reste < 1 ? Math.max(1, Math.round(reste * 60)) + ' min' : Math.round(reste) + ' h')} pour la faire</div>` : ''}<div class="trajet">${trajetHtml(m)}</div>${adrHtml(m)}
      <div class="meta">${datesHtml || bkDates(m, hfDates(m) ? fmtDate(hfLiv(m)) : arriveeTxt(m))}
      ${devisAccepte(m) ? '<div style="background:#c9f2cf;color:#173;border-radius:8px;padding:4px 8px;margin:4px 0;font-weight:600">✅ Devis accepté</div>' : ''}${m.fees && m.fees.devis_numero && m.kind !== 'acceptee' && m.fees.devis_accepte !== 1 ? '<div style="background:#ffe8a3;color:#222;border-radius:8px;padding:4px 8px;margin:4px 0;font-weight:600">📝 Devis envoyé</div>' : ''}${vehHtml(m)}${blocKm(m, true)}${sugHtml(m)}</div>${extra || ''}</button>`;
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
    const lieu = (v, d) => esc(v || '?') + (d ? ' (' + esc(String(d).toUpperCase()) + ')' : '');
    const blocAttente = attente.length ? `<div class="carte" id="aFacturer"><h2>À facturer — pas encore dans une facture validée</h2>` + attente.map(g => `<h3>${esc(nomMois(g.mois))}</h3><table class="tableau">
        ${ligne('Missions effectuées — prestations', esc(euros(g.prestation)))}${g.frais ? ligne('Frais à rembourser', esc(euros(g.frais))) : ''}${g.annulees ? ligne(g.annulees + ' mission' + (g.annulees > 1 ? 's' : '') + ' annulée' + (g.annulees > 1 ? 's' : '') + ' — montant prévu', esc(euros(g.prestationAnnulees))) : ''}</table>
        ${g.lignes.map(x => `<div class="factureLigne" data-afacturer="${esc(x.mission.external_id)}"><span><b>${lieu(x.mission, 'origin')} → ${lieu(x.mission, 'destination')}</b> · ${x.date != null ? esc(jour(new Date(x.date).toISOString())) : 'date ?'}</span><span>${x.mission.annulee_par_moi ? '' : esc(euros(x.prestation))} <span class="etiq ${x.annulee ? 'ko' : 'nv'}">${x.annulee ? (x.mission.annulee_par_moi ? 'annulée par toi — pénalité possible : ' + (x.mission.penalite_plateforme != null ? esc(euros(x.mission.penalite_plateforme)) : 'montant à confirmer') : x.confirme ? 'annulée — payée' : 'annulée — payée si annulation tardive') : 'effectuée'}</span>${x.etat === 1 ? ' <span class="etiq nv">à valider sur Hiflow</span>' : x.etat === 2 ? ' <span class="etiq ok">facture en préparation</span>' : ''}</span></div>`).join('')}`).join('') +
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
  const estDisponible = m => m?.status === 'disponible' && estSuiviDisponible(m);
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
    for (const b of document.querySelectorAll('[data-filtre]')) b.onclick = () => { etat.filtre = b.dataset.filtre; memoriser(); afficher(); };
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
  const domicilePrecis = () => { const a = lireLocal('cp_domicile_exact', null); return a && Number.isFinite(a.lat) && Number.isFinite(a.lon) ? { lat: a.lat, lng: a.lon, precision: a.precision === 'adresse' ? 'adresse' : 'rue' } : null; };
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
      ecrireLocal('cp_position', etat.pos); infoPosition(); if ($('liste')) listeMissions(); if (manuel) toast('Position mise à jour'); syncFiltresAlertes();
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
    const endpoint = 'https://convoyage-routes-691310598055.europe-west1.run.app/api/routes/estimate';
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
  function suiviMaj(force = false) {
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
    if (!suiviRefus && !document.hidden && gpsDisponible) {
      const now = Date.now(), elapsed = suiviDerniereLectureAt > 0 ? Math.max(0, now - suiviDerniereLectureAt) : SUIVI_CONVOYAGE_INTERVALLE_MS;
      const echantillonDu = force || suiviDerniereLectureAt === 0 || elapsed >= SUIVI_CONVOYAGE_INTERVALLE_MS;
      const delay = missions.length ? (echantillonDu ? SUIVI_CONVOYAGE_INTERVALLE_MS : Math.max(1000, SUIVI_CONVOYAGE_INTERVALLE_MS - elapsed)) : delaiAvantProchainSuivi();
      if (delay !== null) suiviTimer = setTimeout(() => { suiviTimer = null; suiviMaj(true); }, delay);
    }
    // Le point officiel de livraison est résolu en tâche de fond, sans maintenir le GPS allumé.
    for (const { m } of missions) { try { pointsMission(m).catch(() => { }); } catch (_) { } }
    suiviNavigation(); suiviSecours();
    // Android : le service natif continue écran éteint ; les points sont mis en file locale puis traités au retour dans l'application.
    if (natif) {
      try {
        if (missions.length && !suiviRefus) {
          if (force || !suiviDerniereLectureAt || Date.now() - suiviDerniereLectureAt >= SUIVI_CONVOYAGE_INTERVALLE_MS) suiviDerniereLectureAt = Date.now();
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
    const lireMaintenant = force || Date.now() - suiviDerniereLectureAt >= SUIVI_CONVOYAGE_INTERVALLE_MS;
    if (!lireMaintenant || suiviLectureEnCours) return;
    if (!suiviLectureEnCours) {
      suiviLectureEnCours = true; suiviDerniereLectureAt = Date.now();
      navigator.geolocation.getCurrentPosition(pos => {
        suiviLectureEnCours = false;
        if (!document.hidden) suiviTraiter(pos);
      }, e => {
        suiviLectureEnCours = false;
        if (e && e.code === 1) { suiviRefus = true; clearTimeout(suiviTimer); suiviTimer = null; toast('Suivi d’arrivée impossible : localisation refusée (réglages du téléphone)'); }
      }, { enableHighAccuracy: false, maximumAge: 5 * 60000, timeout: 25000 });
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
  async function preparerTransports() {
    if (preparationEnCours || document.hidden) return;
    const Hub = window.CPTransportHub; if (!Hub || !Hub.makeProviders) return;
    preparationEnCours = true;
    try {
      const now = Date.now(), reg = etat.reglages || {};
      const hl = reg.domicile_lat, hn = reg.domicile_lng;
      const home = hl != null && hn != null && hl !== '' && hn !== '' && Number.isFinite(Number(hl)) && Number.isFinite(Number(hn)) ? { lat: Number(hl), lon: Number(hn) } : null;
      const liste = (etat.missions || []).filter(m => m.kind === 'acceptee' && m.platform && m.external_id != null && m.status !== 'annulee' && m.status !== 'terminee')
        .map(m => ({ m, t: missionTiming(m) })).filter(x => Number.isFinite(Date.parse(x.t.pickup || ''))).sort((a, b) => Date.parse(a.t.pickup) - Date.parse(b.t.pickup));
      const P = Hub.makeProviders(window, {});
      const pt = g => { const c = g && Number.isFinite(Number(g.lat)) && Number.isFinite(Number(g.lng)) ? g : null; return c ? { lat: Number(c.lat), lon: Number(c.lng) } : null; };
      for (let i = 0; i < liste.length; i++) {
        const { m, t } = liste[i], debut = Date.parse(t.pickup);
        if (debut - now > 12 * 3600000 || debut - now < -6 * 3600000) continue;
        const cle = t.key + '|' + String(t.pickup).slice(0, 10);
        if (preparees.has(cle)) continue;
        preparees.add(cle);
        const suivante = liste[i + 1] ? liste[i + 1].m : null;
        try { await pointsMission(m); if (suivante) await pointsMission(suivante); } catch (_) { }
        const fin = t.planned || t.deadline;
        const o = pt(G.coordonnees(m, 'origin')), d = pt(G.coordonnees(m, 'destination'));
        const taches = [];
        if (home && o) taches.push({ label: 'Aller', from: home, to: o, latestArrival: t.pickup, marginMinutes: 5 });
        if (home && d && fin) taches.push({ label: 'Retour', from: d, to: home, earliestDeparture: fin });
        if (suivante && d && fin && suivante.pickup_start) { const so = pt(G.coordonnees(suivante, 'origin')); if (so) taches.push({ label: 'Jonction', from: d, to: so, earliestDeparture: fin, latestArrival: suivante.pickup_start, marginMinutes: 5 }); }
        for (const tache of taches) {
          for (const [k, prov] of Object.entries(P)) {
            if (!/^local_/.test(k)) continue;
            if (document.hidden) { preparees.delete(cle); return; }
            try { if (prov.prefetch && prov.enabled(tache)) await prov.prefetch(); } catch (_) { }
            await new Promise(r => setTimeout(r, 50));   // laisse l'écran respirer
          }
        }
      }
    } finally { preparationEnCours = false; }
  }
  setTimeout(preparerTransports, 8000); setInterval(preparerTransports, 15 * 60000);
  if (typeof document.addEventListener === 'function') document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(preparerTransports, 3000); });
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
  function listeMissions() {
    planifierGps();
    const zoneListe = $('liste'); if (!zoneListe) return;
    const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const q = norm(etat.recherche);
    let l = etat.missions.filter(estDisponible);
    const total = l.length;
    if (etat.filtre === 'devis' || etat.filtre === 'acceptees') l = listeDevis(etat.filtre); else if (etat.filtre !== 'toutes') l = l.filter(m => m.platform === etat.filtre);
    l = G.filtrer(l, etat.zones, etat.rayon);
    l = FI.appliquer(l, etat.plus, m => CALC.dureeEstimee(m).heures);   // V96 : client, véhicule, distance, durée
    // V137/V138 : distance maximale DEPUIS MA POSITION, comptée À VOL D'OISEAU ; départ de position inconnue → gardé.
    // V250 : un point de repli « departement » (chef-lieu, faute de ville géocodée) est trop grossier pour filtrer
    // ou trier par distance — une ville peut être très proche OU très loin de son chef-lieu. On le traite comme
    // une distance inconnue (gardé par le filtre, en fin de tri), cohérent avec l'affichage (kmVolOiseau ci-dessous).
    const kmDeMoi = m => { const p = pointRecherche(), c = p ? G.coordonnees(m, 'origin') : null; return c && c.precision !== 'departement' ? G.volOiseauKm(p, c) : null; };
    if (etat.posMax > 0 && pointRecherche()) l = l.filter(m => { const d = kmDeMoi(m); return d == null || d <= etat.posMax; });
    // Texte libre (sans choisir de suggestion) : recherche simple, comme avant.
    if (q) l = l.filter(m => q.split(/[\s,]+/).filter(Boolean).some(t => [m.from_city, m.to_city, G.departementMission(m, 'origin'), G.departementMission(m, 'destination'), m.origin_address, m.destination_address].some(v => norm(v).includes(t))));
    const cache = new Map(), ph = m => { if (!cache.has(m)) cache.set(m, renta(m)); return cache.get(m); };
    if (etat.tri === 'prix') l.sort((a, b) => (b.fee || 0) - (a.fee || 0));
    else if (etat.tri === 'heure') l.sort((a, b) => (ph(b).parHeure || 0) - (ph(a).parHeure || 0));
    else if (etat.tri === 'proche' && pointRecherche()) l.sort((a, b) => (kmDeMoi(a) ?? 1e9) - (kmDeMoi(b) ?? 1e9));
    else if (etat.tri === 'date') { const t = m => { const d = Date.parse(m.pickup_start || ''); return Number.isFinite(d) ? d : Infinity; }; l.sort((a, b) => { const x = t(a), y = t(b); return x === y ? 0 : x < y ? -1 : 1; }); }   // V146 : date ET heure de départ (la plus proche en haut), toutes plateformes mélangées ; sans date → en bas
    else l.sort((a, b) => String(b.first_seen_at || '').localeCompare(String(a.first_seen_at || '')) || String(a.pickup_start || '9').localeCompare(String(b.pickup_start || '9')));   // V99 : les plus récemment parues en haut
    const source = deliveryCarSource();
    const anciennes = l.filter(m => FI.deliveryCarNonRevue(m, source));
    l = l.filter(m => !FI.deliveryCarNonRevue(m, source));
    listeAffichee = l.concat(anciennes);
    const nonRevues = anciennes.length ? `<details class="plusFiltres"><summary>Delivery Car · ${anciennes.length} offre(s) non revue(s) au dernier balayage</summary><p class="doux">Disponibilité à vérifier dans Delivery Car.</p>${anciennes.map((m, i) => carteMission(m, l.length + i)).join('')}</details>` : '';
    const lesPuces = puces(q);
    zoneListe.innerHTML = `${lesPuces.n ? `<div id="puces" style="display:flex;flex-wrap:wrap;gap:6px;margin:6px 0">${lesPuces.h}</div><p class="doux" id="compte">${l.length} mission(s) sur ${total} correspondent à tes filtres <button id="toutVoir" class="lienBouton">Tout afficher</button></p>` : ''}` +
      (l.length ? (() => { let jr = ''; return l.map((m, i) => { let h = ''; { const d = Date.parse(m.pickup_start || ''); const j = Number.isFinite(d) ? new Date(d).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : 'Date à préciser'; if (j !== jr) { h = '<div class="jour">' + esc(j) + '</div>'; jr = j; } } return h + carteMission(m, i); }).join(''); })() : `<div class="vide">${total ? 'Aucune mission ne correspond à tes filtres.' : 'Aucune mission reçue pour l’instant. Vérifie que l’extension de ton ordinateur est connectée à ton compte (Sources → Application téléphone).'}</div>`) + nonRevues;
    for (const b of zoneListe.querySelectorAll('.mission')) b.onclick = () => detail(listeAffichee[Number(b.dataset.i)]);
    for (const b of zoneListe.querySelectorAll('[data-rm]')) b.onclick = ev => { ev.stopPropagation(); retirerPuce(b.dataset.rm); };
    const tv = $('toutVoir'); if (tv) tv.onclick = () => { etat.zones = []; etat.recherche = ''; etat.plus = {}; etat.filtre = 'toutes'; memoriser(); afficher(); };   // V99 : retirer tous les filtres d'un coup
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
    const resume = RT.resumeAgenda(agendaMissions, etat.reglages);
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
    const p = etat.plan = { date: demainParis(), heure: '06:00', jours: 3, nuits: 2, hotel: 60, hotelOn: false, seuil: 150, zones: [], rayon: 50, acc: true, tri: 'net', ...(etat.plan || {}) };
    if (!p.date || p.date < new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' })) p.date = demainParis();
    const opt = (l, v, f) => l.map(x => `<option value="${x}"${String(x) === String(v) ? ' selected' : ''}>${f(x)}</option>`).join('');
    const dom = RT.domicile(etat.reglages);
    $('ecran').innerHTML = `<div class="carte plusFiltres"><h2>🗺️ Préparer plusieurs jours</h2>
      ${dom ? `<p class="doux">Départ et retour : ${esc(etat.reglages.domicile_ville)} (Réglages). Liaisons, marge et attente maximale : tes réglages.</p>` : '<p class="erreur">Renseigne d’abord la ville de ton domicile dans Réglages → « Approche, retours et liaisons ».</p>'}
      <div class="grilleFiltres"><div><label for="pDate">Départ le</label><input id="pDate" type="date" value="${esc(p.date)}"></div><div><label for="pHeure">à partir de</label><input id="pHeure" type="time" value="${esc(p.heure)}"></div>
      <div><label for="pJours">Durée</label><select id="pJours">${opt([1, 2, 3, 4, 5, 6, 7], p.jours, x => x + ' jour' + (x > 1 ? 's' : ''))}</select></div>
      <div><label for="pNuits">Nuits hors de chez toi (max)</label><select id="pNuits">${opt([0, 1, 2, 3, 4, 5, 6], p.nuits, x => x ? x + ' nuit' + (x > 1 ? 's' : '') : 'aucune')}</select></div>
      <div><label for="pHotelOn">Frais d’hôtel</label><label style="margin:0;display:flex;align-items:center;gap:8px;min-height:44px;color:var(--texte)"><input id="pHotelOn" type="checkbox" style="width:auto;min-height:0"${p.hotelOn ? ' checked' : ''}> à compter</label></div>
      <div><label for="pHotel">Budget hôtel par nuit (€)</label><input id="pHotel" type="number" min="0" max="500" step="5" inputmode="numeric" value="${esc(p.hotel)}"${p.hotelOn ? '' : ' disabled'}></div>
      <div><label for="pSeuil">Nuit à ton domicile si moins de (km par la route)</label><input id="pSeuil" type="number" min="0" max="2000" value="${esc(p.seuil != null ? p.seuil : 150)}"></div>
      <div><label for="pTri">Priorité</label><select id="pTri"><option value="net"${p.tri === 'net' ? ' selected' : ''}>Gagner le plus</option><option value="heure"${p.tri === 'heure' ? ' selected' : ''}>Meilleur €/heure</option></select></div></div>
      <label for="pZone">Zones de travail (vide = toute la France)</label>
      <div class="recherche"><input id="pZone" autocomplete="off" placeholder="Région, département ou ville (3 lettres)" aria-controls="pSugg"><div id="pSugg" class="sugg" role="listbox" hidden></div></div>
      <div class="zones" id="pZones">${p.zones.map((z, i) => `<button class="zone" data-pzone="${i}" aria-label="Retirer cette zone">${esc(G.libelleZone(z))} ✕</button>`).join('')}</div>
      <label><input id="pAcc" type="checkbox" style="width:auto;min-height:0"${p.acc ? ' checked' : ''}> Inclure obligatoirement mes missions déjà acceptées</label>
      <button id="pGo" style="width:100%;margin-top:12px"${dom ? '' : ' disabled'}>Calculer les meilleurs enchaînements</button></div>
      <div id="pRes"></div>`;
    const lire = () => Object.assign(p, { date: $('pDate').value, heure: $('pHeure').value || '06:00', jours: Number($('pJours').value), nuits: Number($('pNuits').value), hotel: Math.max(0, Math.min(500, Number($('pHotel').value) || 0)), hotelOn: $('pHotelOn').checked, seuil: Math.max(0, Math.min(2000, Number($('pSeuil').value) || 150)), acc: $('pAcc').checked, tri: $('pTri').value });
    for (const id of ['pDate', 'pHeure', 'pJours', 'pNuits', 'pHotel', 'pSeuil', 'pAcc', 'pTri']) $(id).onchange = () => { lire(); memoriser(); };
    $('pHotelOn').onchange = () => { lire(); memoriser(); $('pHotel').disabled = !p.hotelOn; };   // frais d'hôtel en option (coche)
    for (const b of document.querySelectorAll('[data-pzone]')) b.onclick = () => { lire(); p.zones.splice(Number(b.dataset.pzone), 1); memoriser(); afficher(); };
    $('pZone').oninput = () => {
      const box = $('pSugg'), l = G.suggestions($('pZone').value, { villes: villesConnues(), max: 6 }); chargerVillesNet($('pZone').value, () => { if ($('pZone')) $('pZone').oninput(); });
      box.innerHTML = l.map((x, i) => `<button role="option" data-pz="${i}">${esc(x.libelle)}<small>${esc(x.detail)}</small></button>`).join(''); box.hidden = !l.length;
      for (const b of box.querySelectorAll('[data-pz]')) b.onclick = () => { const x = l[Number(b.dataset.pz)]; lire(); p.zones.push(x.type === 'ville' ? { type: 'ville', nom: x.nom, dep: x.dep, pays: x.pays || null, geonamesId: x.geonamesId || null, codeInsee: x.codeInsee || null, lat: x.lat, lng: x.lng } : { type: x.type, code: x.code }); memoriser(); afficher(); };
    };
    $('pGo').onclick = () => { lire(); memoriser(); calculerPlanning(); };
    if (etat.planResultat) afficherPlans(etat.planResultat);
  }
  function calculerPlanning() {
    const p = etat.plan, debut = PL.parisVersMs(p.date, p.heure);
    if (debut == null) return toast('Date ou heure invalide');
    const res = PL.planifier(planningMissions(), etat.reglages, { debut, jours: p.jours, nuits_max: p.nuits, budget_hotel: p.hotelOn ? p.hotel : 0, seuil_dom: p.seuil, zones: p.zones, rayon: p.rayon, inclureAcceptees: p.acc, tri: p.tri });
    etat.planResultat = res; afficherPlans(res);
    const r = $('pRes'); if (r) r.scrollIntoView({ block: 'start' });
  }
  function afficherPlans(res) {
    const box = $('pRes'); if (!box) return;
    if (res.erreurs.includes('domicile')) { box.innerHTML = ''; return; }
    const e = res.ecartees, ecartes = [[e.horsPeriode, 'hors période'], [e.horsZone, 'hors zones'], [e.sansDate, 'sans horaire'], [e.sansLieu, 'lieu inconnu']].filter(([k]) => k).map(([k, t]) => k + ' ' + t).join(', ');
    if (!res.plans.length) {
      box.innerHTML = `<div class="carte" id="pAucun"><h2>Aucun enchaînement possible</h2><p>${res.erreurs.includes('acceptees_incompatibles') ? 'Tes missions déjà acceptées ne peuvent pas être toutes enchaînées dans cette période avec ces contraintes (nuits, retour au domicile). Allonge la période, autorise plus de nuits ou décoche l’inclusion des missions acceptées.' : 'Essaie une période plus longue, plus de nuits ou des zones plus larges.'}</p><p class="doux">${res.candidates || 0} mission(s) utilisable(s)${ecartes ? ' · écartées : ' + esc(ecartes) : ''}.</p></div>`;
      return;
    }
    const duree = h => { const t = Math.round(h * 60); return t < 60 ? t + ' min' : Math.floor(t / 60) + ' h' + (t % 60 ? String(t % 60).padStart(2, '0') : ''); };
    const hm = t => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
    const domNom = (etat.reglages && etat.reglages.domicile_ville) || 'domicile';
    box.innerHTML = res.plans.map((pl, ip) => {
      let nuit = 0;
      const jours = PL.parJour(pl).map((j, ij, tous) => {
        const lignes = j.lignes.map(l => {
          if (l.type === 'depart') { const e0 = pl.etapes[0]; return bk('bkTr', '🏠 DÉPART', '<b>' + hm(l.t) + '</b> départ de ' + esc(domNom) + (e0.liaison.km >= 2 ? '<br>🚆 liaison ≈ ' + esc(e0.liaison.km) + ' km · ' + esc(duree(e0.liaison.heures)) + ' · ' + esc(euros(e0.liaison.cout)) : '')); }
          if (l.type === 'retour') return bk('bkTr', '🏠 RETOUR', '<b>' + hm(l.t) + '</b> retour à ' + esc(domNom) + (pl.retour.km >= 2 ? '<br>🚆 ≈ ' + esc(pl.retour.km) + ' km · ' + esc(duree(pl.retour.heures)) + ' · ' + esc(euros(pl.retour.cout)) : ''));
          const et = l.etape, m = et.mission, ie = pl.etapes.indexOf(et);
          const nlM = (pl.nuitsLiaison || []).find(x => x && x.cle === et.cle && x.matin);
          const lienPlan = nlM ? bk('bkTr', '🚆 LE MATIN', '<b>Domicile → ' + esc(m.from_city || '?') + '</b><br>≈ ' + esc(Math.round(nlM.matin.km)) + ' km · ' + esc(duree(nlM.matin.heures)) + ' · ' + esc(euros(nlM.matin.cout))) : (ie > 0 && et.liaison.km >= 2 && !(pl.nuitsLiaison || []).some(x => x && x.cle === et.cle)) ? bk('bkTr', '🚆 TRANSPORT', '<b>' + esc(et.depuis) + ' → ' + esc(m.from_city || '?') + '</b><br>≈ ' + esc(et.liaison.km) + ' km · ' + esc(duree(et.liaison.heures)) + ' · ' + esc(euros(et.liaison.cout)) + (et.attenteH ? ' · attente ' + esc(duree(et.attenteH)) : '')) : '';
          return lienPlan + `<button class="mission${clsPlat(m.platform)}" data-plan="${ip}" data-etape="${ie}"><div class="haut"><span><span class="etiq">${esc(PLATS[m.platform] || m.platform)}</span>${et.acceptee ? ' <span class="etiq ok">déjà acceptée</span>' : ''}</span><span><div class="prix">${m.fee != null ? esc(euros(m.fee)) : '—'}</div><div class="net">net ≈ ${esc(euros(et.net))}</div></span></div><div class="trajet">${trajetHtml(m)}</div><div class="meta">${agendaDateBlocks(m,{t:et.fin,estimee:et.finEstimee},et.debut)}</div></button>`;
        }).join('');
        const dort = ij < tous.length - 1 && nuit < pl.nuits ? `${(pl.nuitsLiaison || [])[nuit] && pl.nuitsLiaison[nuit].km >= 2 ? bk('bkTr', '🚆 EN SOIRÉE', '<b>' + esc(pl.nuitsLiaison[nuit].depuis) + ' → ' + esc(pl.nuitsLiaison[nuit].soir ? 'Domicile' : pl.lieuxNuits[nuit]) + '</b><br>≈ ' + esc(Math.round((pl.nuitsLiaison[nuit].soir || pl.nuitsLiaison[nuit]).km)) + ' km · ' + esc(duree((pl.nuitsLiaison[nuit].soir || pl.nuitsLiaison[nuit]).heures)) + ' · ' + esc(euros((pl.nuitsLiaison[nuit].soir || pl.nuitsLiaison[nuit]).cout))) : ''}<div class="bk bkC bkSuite nuit"><div class="bkt">🌙 NUIT</div>${(() => { const nd = (pl.nuitsDom || [])[nuit]; const vl = pl.lieuxNuits[nuit++]; return nd && nd.domicile ? 'Nuit à ton domicile' + (nd.km != null && nd.km >= nd.seuil * 0.6 ? ' <span class="doux">(≈ ' + esc(Math.round(nd.km)) + ' km par la route)</span>' : '') : 'Nuit à ' + esc(vl) + (nd && nd.km != null && nd.km < nd.seuil * 1.4 ? ' <span class="doux">(≈ ' + esc(Math.round(nd.km)) + ' km du domicile)</span>' : ''); })()}${pl.coutHotel > 0 ? ' (hôtel ≈ ' + esc(euros(pl.coutHotel / pl.nuits)) + ')' : ''}</div>` : '';
        return `<div class="jour">${esc(new Date(j.t).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' }))}</div>${lignes}${dort}`;
      }).join('');
      return `<div class="carte plan propC" id="plan${ip}"><div class="propBandeau">Proposition ${ip + 1}</div>
        <div class="resume">≈ ${esc(euros(pl.net))} net${pl.parHeure != null ? ' · ' + esc(euros(pl.parHeure)) + '/h' : ''} · ${pl.etapes.length} mission${pl.etapes.length > 1 ? 's' : ''} · ${pl.nuits ? pl.nuits + ' nuit' + (pl.nuits > 1 ? 's' : '') : 'sans nuit'}</div>
        <div class="bk bkC bkRen bilan"><div class="bkt">💶 BILAN</div>Prestations ${esc(euros(pl.prestations))} → net des missions ${esc(euros(pl.netMissions))} (cotisations et liaisons déduites)${pl.coutHotel > 0 ? ' − hôtel ' + esc(euros(pl.coutHotel)) : ''} − retour ${esc(euros(pl.retour.cout))} · ${esc(duree(pl.heures))} de travail et de trajets · ≈ ${esc(pl.liaisonKm)} km de liaisons</div>
        ${jours}</div>`;
    }).join('') + `<p class="doux">Estimation (distances à vol d’oiseau × 1,25, durées approximatives)${ecartes ? ' · écartées : ' + esc(ecartes) : ''}. Rien n’est réservé : prends chaque mission sur sa plateforme, en commençant par la plus proche.</p>`;
    for (const b of box.querySelectorAll('[data-plan]')) b.onclick = () => { const pl = res.plans[Number(b.dataset.plan)], i = Number(b.dataset.etape); detail(pl.etapes[i].mission, i > 0 ? G.coordonnees(pl.etapes[i - 1].mission, 'destination') : null); };
  }
  // V90 : alerte → sa mission (fiche avec « Faire le devis »).
  const missionDeAlerte = a => a && a.external_id ? etat.missions.find(m => m.platform === a.platform && String(m.external_id) === String(a.external_id) && (a.type === 'mission_acceptee' || a.type === 'mission_modifiee' || a.type === 'mission_annulee' ? m.kind === 'acceptee' : m.kind !== 'acceptee')) || null : null;
  function vueAlertes() {
    const l = seulesNouvelles(etat.alertes);
    $('ecran').innerHTML = (l.some(a => !a.lue) ? '<button id="toutLu" class="second" style="width:100%">Tout marquer comme lu</button>' : '') +
      (l.length ? l.map(a => `<div class="carte alerte${clsPlat(a.platform)}${a.lue ? '' : ' nonlue'}${missionDeAlerte(a) ? ' cliquable' : ''}" data-alerte="${esc(a.id)}"><span>${({ hausse_prix: '📈', mission_acceptee: '✅', mission_modifiee: '✏️', mission_annulee: '❌' })[a.type] || '🆕'}</span><div><div class="msg">${a.lue ? '' : '<span class="etiq nv pNouveau">NOUVEAU</span> '}${esc(a.message)}</div><div class="doux">${esc(fmtDate(a.created_at))}${a.lue ? ' · ✓ déjà lue' : ''}</div></div></div>`).join('')
        : '<div class="vide">Aucune alerte. Tu seras prévenu des nouvelles missions.</div>');
    // V142 : toucher une alerte (nouvelle mission…) la marque aussitôt comme lue : couleur atténuée, étiquette « NOUVEAU » retirée, compteur mis à jour, et enregistré sur le compte.
    const lireAlerte = (el, a) => {
      if (!a || a.lue) return; a.lue = true; el.classList.remove('nonlue'); const e = el.querySelector('.pNouveau'); if (e) e.remove();
      const d = el.querySelector('.doux'); if (d && !/déjà lue/.test(d.textContent)) d.textContent += ' · ✓ déjà lue';
      const nb = seulesNouvelles(etat.alertes).filter(x => !x.lue).length, bd = $('badge'); if (bd) { bd.hidden = !nb; bd.textContent = nb > 99 ? '99+' : nb; }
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
    const r = { statut: 'micro', taux_cotisations: 21.2, cout_km: 0, prix_minimum: 0, alertes_nouvelles: true, alertes_prix: true, domicile_ville: null, domicile_lat: null, domicile_lng: null, cout_transport_km: 0.12, vitesse_liaison: 60, marge_minutes: 60, rayon_retour_km: 60, attente_max_h: 24, carte_sncf: 'aucune', trottinette: false, region_prioritaire: '', ...(etat.reglages || {}) };
    $('ecran').innerHTML = `<div class="carte plusFiltres"><h2>Rentabilité</h2>
      <label for="rStatut">Statut</label><select id="rStatut"><option value="micro">Micro-entrepreneur</option><option value="autre">Autre statut</option></select>
      <label for="rTaux">Taux de cotisations (%)</label><input id="rTaux" type="number" step="0.1" min="0" max="60" inputmode="decimal">
      <p class="doux">Valeur de travail à vérifier selon ta situation : ce taux n’est pas une valeur légale fixe.</p>
      <label for="rKm">Coût à ta charge par km (€/km, 0 si remboursé)</label><input id="rKm" type="number" step="0.01" min="0" max="5" inputmode="decimal">
      <label for="rMin">Prix minimum pour être alerté (€)</label><input id="rMin" type="number" step="1" min="0" inputmode="numeric">
      <label><input id="rNv" type="checkbox" style="width:auto;min-height:0"> Alerte nouvelles missions</label>
      <h2 style="margin-top:16px">Approche, retours et liaisons</h2>
      <label for="rAdr">Adresse de ton domicile (numéro, rue, code postal, ville) : point de départ et de retour</label><input id="rAdr" autocomplete="street-address" placeholder="ex. 12 rue de la Gare 74000 Annecy">
      <p class="doux" id="rAdrEtat">Seule la VILLE est enregistrée avec tes réglages (sert à estimer l’approche et le retour, synchronisé entre tes appareils). Le numéro et la rue restent uniquement sur ce téléphone, jamais envoyés à notre serveur — ils servent juste à calculer des départs/retours plus précis, depuis ta porte. Seul le service public d’adresses (IGN / Géoplateforme) reçoit l’adresse complète pour la localiser.</p>
      <label for="rRegion">Ta région (relue en priorité sur DriiveMe)</label><select id="rRegion"><option value="">Aucune — rotation nationale normale (DriiveMe met jusqu’à ~8h à tout relire)</option>${Object.entries(G.REGIONS).map(([code, nom]) => `<option value="${code}">${esc(nom)}</option>`).join('')}</select>
      <p class="doux">DriiveMe relit toute la France en tournant département par département (~8h pour un tour complet) : en choisissant ta région, elle est relue en boucle toutes les ~30 min en plus de cette rotation normale, sans y toucher. Hiflow n’est pas concerné : il relit déjà toutes les régions à chaque passage.</p>
      <label for="rTr">Coût des transports de liaison (€/km : train, car, covoiturage)</label><input id="rTr" type="number" step="0.01" min="0" max="2" inputmode="decimal">
      <label for="rVit">Vitesse moyenne porte à porte de ces liaisons (km/h)</label><input id="rVit" type="number" step="1" min="10" max="300" inputmode="numeric">
      <label for="rMarge">Marge de sécurité entre deux missions (minutes)</label><input id="rMarge" type="number" step="5" min="0" max="600" inputmode="numeric">
      <label for="rRayon">Chercher les retours jusqu’à (km du lieu de livraison)</label><input id="rRayon" type="number" step="5" min="1" max="500" inputmode="numeric">
      <label for="rAtt">Attente maximale avant le retour (heures)</label><input id="rAtt" type="number" step="1" min="1" max="96" inputmode="numeric">
      <label for="rSncf">Carte de réduction SNCF</label><select id="rSncf">${Object.entries(CALC.CARTES_SNCF).map(([k, v]) => `<option value="${k}">${esc(v.nom)}</option>`).join('')}</select>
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
    $('rBus').checked = window.CP_BUS_ACTIF === true; $('rMarcheMax').value = lireLocal('cp_marche_max_km', 3); $('rTrotVit').value = lireLocal('cp_trot_vitesse_kmh', 15); $('rTrotMax').value = lireLocal('cp_trot_max_km', 8); $('rMargeCourte').checked = lireLocal('cp_marge_courte_gps', false) === true; $('rTransport').value = window.CP_TRANSPORT_CHOISI || 'general';
    { const a = lireLocal('cp_domicile_exact', null); $('rAdr').value = (a && a.texte) || r.domicile_ville || ''; if (a && a.texte) $('rAdrEtat').textContent = '✅ Adresse localisée (' + (a.precision === 'adresse' ? 'numéro exact' : 'rue') + ') : ' + a.libelle + '. Le numéro et la rue restent uniquement sur ce téléphone.'; } $('rTr').value = r.cout_transport_km; $('rVit').value = r.vitesse_liaison; $('rMarge').value = r.marge_minutes; $('rRayon').value = r.rayon_retour_km; $('rAtt').value = r.attente_max_h; $('rSncf').value = r.carte_sncf || 'aucune'; $('rTrot').checked = r.trottinette === true;
    $('rOk').onclick = async () => {
      const v = { statut: $('rStatut').value, taux_cotisations: Number($('rTaux').value), cout_km: Number($('rKm').value), prix_minimum: Number($('rMin').value), alertes_nouvelles: $('rNv').checked, alertes_prix: false,
        cout_transport_km: Number($('rTr').value), vitesse_liaison: Number($('rVit').value), marge_minutes: Math.round(Number($('rMarge').value)), rayon_retour_km: Math.round(Number($('rRayon').value)), attente_max_h: Math.round(Number($('rAtt').value)), carte_sncf: $('rSncf').value, trottinette: $('rTrot').checked,
        region_prioritaire: $('rRegion').value || null };
      if (!(v.taux_cotisations >= 0 && v.taux_cotisations <= 60) || !(v.cout_km >= 0 && v.cout_km <= 5) || !(v.prix_minimum >= 0)) return toast('Valeurs hors limites');
      if (!(v.cout_transport_km >= 0 && v.cout_transport_km <= 2) || !(v.vitesse_liaison >= 10 && v.vitesse_liaison <= 300) || !(v.marge_minutes >= 0 && v.marge_minutes <= 600) || !(v.rayon_retour_km >= 1 && v.rayon_retour_km <= 500) || !(v.attente_max_h >= 1 && v.attente_max_h <= 96)) return toast('Valeurs de liaison hors limites');
      { const t = $('rAdr').value.trim();
        if (!t) { Object.assign(v, { domicile_ville: null, domicile_lat: null, domicile_lng: null }); ecrireLocal('cp_domicile_exact', null); }
        else {
          const ancien = lireLocal('cp_domicile_exact', null);
          if (!(ancien && ancien.texte === t)) {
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
            ecrireLocal('cp_domicile_exact', precis ? { texte: t, lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lng * 1e5) / 1e5, libelle: pr.label, precision: pr.type } : null);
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
  function blocRetours(m) {
    const acceptees = planningMissions().filter(x => x.kind === 'acceptee');
    const res = RT.retours(missionForPlanning(m), etat.missions.filter(estDisponible), etat.reglages, { acceptees: m.kind === 'acceptee' ? acceptees : acceptees.concat([m]) });
    // V223 : une mission « à la suite » doit pouvoir démarrer le MÊME JOUR que la fin de la mission précédente ; les jours suivants relèvent du Planning sur plusieurs jours
    const jP = ms => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' }).format(new Date(ms));
    const jSrc = (res.finSource && res.finSource.t) ? jP(res.finSource.t) : (Number.isFinite(Date.parse(m.delivery_end || m.delivery_start || '')) ? jP(Date.parse(m.delivery_end || m.delivery_start)) : '');
    const jMis = z => { const q = Date.parse(z.pickup_start || z.pickup_end || z.delivery_start || ''); return Number.isFinite(q) ? jP(q) : ''; };
    const memeJour = (r0, x) => { if (!jSrc) return true; if (x.arrivee != null && jP(x.arrivee) !== jSrc) return false; const jm = jMis(x.mission || {}); return jm ? jm === jSrc : x.arrivee != null; };   // V231 : sans preuve du même jour -> retiré (étapes 2 et 3 comprises) ; le reste va dans Planning sur plusieurs jours
    res.compatibles = res.compatibles.filter(x => memeJour(res, x));
    res.dateInconnue = jSrc ? [] : (res.dateInconnue || []);   // V231 : sans horaire on ne peut pas prouver que c'est le même jour -> on les retire
    detail.retours = res.compatibles.concat(res.dateInconnue);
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
    if (res.raison === 'lieu_arrivee_inconnu') return '<div class="carte" id="retours"><h2>🔁 Retours possibles</h2><p class="doux">Lieu d’arrivée non localisable : recherche impossible.</p></div>';
    // V159 : chaînage — pour chaque retour proposé, les suites possibles après lui (2 niveaux), avec distance et durée de liaison.
    const dispoR = etat.missions.filter(estDisponible);
    const suites = (src, deja, prof) => {
      if (prof > 2) return [];
      let r2; try { r2 = RT.retours(src, dispoR, etat.reglages, { acceptees: acceptees.concat(deja) }); } catch (_) { return []; }
      return r2.compatibles.filter(z => memeJour(r2, z) && !deja.some(d => RT.cle(d) === RT.cle(z.mission))).slice(0, 2).map(z => ({ x: z, src, suite: suites(z.mission, deja.concat([z.mission]), prof + 1) }));
    };
    // V179 : étiquettes titrées, sections encadrées (Quand / Transport / Rentabilité), une carte par suggestion.
    const ICO = { covoiturage: '🚗', bus: '🚌', train: '🚆', taxi: '🚕' };
    const ligne = (l, v, c) => '<div class="rd' + (c ? ' ' + c : '') + '"><span>' + l + '</span><b>' + v + '</b></div>';
    const puces = (x, c, p) => {
      const lia = x.liaison, rr = x.rentabilite, ic = ICO[lia.mode] || '🚆';
      const tr = bk('bkTr', ic + ' TRANSPORT POUR Y ALLER', ligne('Moyen', esc(lia.mode || 'liaison')) + ligne('De → À', esc(p.to_city || 'arrivée') + ' → ' + esc(c.from_city || 'départ')) + ligne('Distance', '≈ ' + esc(lia.km) + ' km') + ligne('Durée', esc(duree(lia.heures))) + ligne('Coût', esc(euros(lia.cout))));
      const n = [];
      if (rr && rr.connu) { n.push(ligne('Net', '≈ ' + esc(euros(rr.net)), 'gras')); if (rr.parHeure) n.push(ligne('Par heure', esc(euros(rr.parHeure)) + '/h')); } else n.push(ligne('Net', 'prix inconnu'));
      if (x.rapprocheKm != null) n.push(Math.abs(x.rapprocheKm) < 1 ? ligne('Position', 'même distance de chez toi') : x.rapprocheKm > 0 ? ligne('Position', 'te rapproche de ≈ ' + esc(x.rapprocheKm) + ' km', 'ok') : ligne('Position', 't’éloigne de ≈ ' + esc(-x.rapprocheKm) + ' km', 'ko'));
      // Les liaisons proposées ici sont estimées : masquer net et rentabilité.
      return tr;
    };
    const quand = (c, z) => bkDates(c, arriveeTxt(c)) + (z.attenteH ? bk('bkTr', '⏱ ATTENTE', '≈ ' + esc(duree(z.attenteH))) : '');
    const tete = c => '<div class="haut"><span><span class="etiq">' + esc(PLATS[c.platform] || c.platform) + '</span></span><span><div class="prix">' + (c.fee != null ? esc(euros(c.fee)) : '?') + '</div></span></div><div class="trajet">' + trajetHtml(c) + '</div>';
    const suiteHtml = (s, prof) => { const z = s.x, c = z.mission, p = s.src; return '<div class="retour retourSuite' + clsPlat(c.platform) + '" style="margin-left:' + (prof * 8) + 'px"><div class="suiteT2">↪ ÉTAPE ' + (prof + 1) + ' : MISSION POSSIBLE ENSUITE</div>' + tete(c) + quand(c, z) + puces(z, c, p) + '</div>' + s.suite.map(u => suiteHtml(u, prof + 1)).join(''); };
    const chaine = (x, c, i) => (i < 4 && x.statut === 'compatible') ? suites(c, [m, c], 1).map(s => suiteHtml(s, 1)).join('') : '';
    const dernLiens = (() => { let k = -1; res.compatibles.slice(0, 6).forEach((z, q) => { if (z.liaison && z.liaison.km >= 2) k = q; }); return k; })();   // V211 : sites de transport une seule fois, sous la dernière étiquette
    // V271 : logo W et bandeau « Devis envoyé » aussi sur les cartes Retour / Suite possible
    const devisProp = c => (c && c.fees && c.fees.devis_numero && c.kind !== 'acceptee' && c.fees.devis_accepte !== 1) ? '<div style="background:#ffe8a3;color:#222;border-radius:8px;padding:4px 8px;margin:4px 0;font-weight:600">📝 Devis envoyé</div>' : '';
    const item = (x, i) => { const c = x.mission; return '<div class="retourBloc"><button class="retour' + clsPlat(c.platform) + '" data-retour="' + i + '">' + (x.sug ? bk('bkSuite', '↪ SUITE PROPOSÉE PAR DRIIVEME', 'Cette mission figure dans les suites de la fiche DriiveMe' + (x.horsCriteres ? ' (hors des critères de l’application : distance, jour ou délai).' : '.')) : '') + plaqueW(c) + tete(c) + '<div class="verifLigne"><span class="verif">' + esc(verifPast(c)) + '</span></div>' + devisProp(c) + quand(c, x) + puces(x, c, m) + (x.estimations.length ? bk('bkTr', 'ESTIMATION', esc(x.estimations.join(', '))) : '') + '</button>' + (i === dernLiens && x.liaison && x.liaison.km >= 2 ? liensTransports(m.to_city, m.to_department, c.from_city, c.from_department, 'r|' + (m.id || m.external_id) + '|' + (c.id || c.external_id)) : '') + chaine(x, c, i) + '</div>'; };
    const dP = Date.parse(m.pickup_start || ''), dF = Date.parse(m.delivery_end || m.delivery_start || ''), multi = Number.isFinite(dP) && Number.isFinite(dF) && new Date(dP).toDateString() !== new Date(dF).toDateString();
    const n = res.compatibles.length, r = etat.reglages || {};
    const ecartes = [[res.autreJour, 'un autre jour'], [res.tropTot, 'partent trop tôt'], [res.conflits, 'chevauchent ton agenda'], [res.horsZone, 'trop loin'], [res.tropTard, 'attente trop longue'], [res.passees, 'déjà passées']].filter(([k]) => k).map(([k, t]) => k + ' ' + t).join(', ');
    return `<div class="carte" id="retours">
      <p class="doux">Départ à moins de ${esc(r.rayon_retour_km ?? 60)} km de ${esc(m.to_city ? lieu(m, 'destination') : 'l’arrivée')}, même jour que l’arrivée, moyen de transport le moins cher qui arrive à temps (covoiturage, bus, train…, estimations), marge de sécurité ${esc(r.marge_minutes ?? 60)} min${res.finSource && res.finSource.estimee ? ', heure de livraison estimée' : ''}. Toutes plateformes.</p>
      ${(n || extras.length) ? (() => { const L = res.compatibles.slice(0, 6).map((x, i) => [x, i]).concat(extras.map((x, k) => [x, baseIdx + k])), prox = L.filter(([x]) => estProche(x)), suite = L.filter(([x]) => !estProche(x)), T = s => '<h2>' + s + '</h2>'; return (prox.length ? T('Retour possible vers le domicile') + prox.map(([x, i]) => item(x, i)).join('') : '') + (suite.length ? T('Mission à la suite possible') + suite.map(([x, i]) => item(x, i)).join('') : ''); })() : '<p>Aucun retour compatible pour l’instant.</p>'}
      ${res.dateInconnue.length ? `<p class="doux">À vérifier (horaire non fourni) :</p>${res.dateInconnue.slice(0, 3).map((x, i) => item(x, n + i)).join('')}` : ''}
      ${ecartes ? `<p class="doux">Écartées : ${esc(ecartes)}.</p>` : ''}
      <p class="doux">Rien n’est réservé : ouvre la mission sur sa plateforme pour la prendre.</p></div>`;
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
  // V212 : rentabilité en bloc : prestation, transport (approche, retour), cotisations en gras ; net et par heure en vert (rentable) ou rouge.
  function blocRenta(m, r, frais, dv, depuis) {
    // Le calcul actuel utilise des coûts kilométriques estimés, pas des billets vérifiés.
    // Aucun résultat de rentabilité n'est affiché avant raccordement des prix réels
    // de tous les transports nécessaires (approche, jonction et retour).
    return '';
    if (!r.connu) return bk('bkRen', 'RENTABILITÉ', '<div class="doux">Prix non connu.</div>');
    const ph = r.parHeure, ok = r.net > 0 && (!ph || ph >= 15);
    const row = (x, y, c) => '<div class="rd' + (c ? ' ' + c : '') + '"><span>' + x + '</span><span>' + y + '</span></div>';
    const L = [];
    if (dv) L.push('<div class="petit">📄 Montants de ton devis Hiflow n° ' + esc(dv.n) + ' (' + (dv.accepte ? 'accepté' : 'envoyé, en attente') + ')' + (dv.total != null ? ' — total ' + esc(euros(dv.total)) : '') + '</div>');
    L.push(row('Prestation', esc(euros(r.prestation)), 'gras'));
    if (frais.length) { L.push(row(dv ? '+ Frais remboursés (devis)' : '+ Remboursements prévus', esc(frais.map(([k, v]) => (FRAIS[k.toLowerCase()] || k) + ' ' + euros(v)).join(' · ')))); L.push(row('− Frais avancés (remboursés après)', '− ' + esc(euros(r.fraisAvances)))); }
    if (m.kind === 'acceptee' && m.platform === 'Hiflow' && !dv) L.push(row('Frais du devis Hiflow', '<span class="doux">montant du devis non lu</span>'));
    if (r.peageCharge > 0) L.push(row('− Péage à ta charge (non remboursé)', '− ' + esc(euros(r.peageCharge)))); else if (r.peageAbsent && m.kind === 'acceptee') L.push(row('Péage (non remboursé)', '<span class="doux">à renseigner</span>'));
    L.push(r.coutTransport ? (r.transportRembourse ? row('Transport', '≈ ' + esc(euros(r.coutTransport)) + ' <span class="petit">avancé puis remboursé par Hiflow</span>', 'gras') : row('Transport à ta charge', '− ' + esc(euros(r.transportNonCouvert)), 'gras')) : row('Transport', '<span class="doux">inconnu</span>', 'gras'));
    L.push(row('↳ Approche' + (depuis ? ' depuis la livraison précédente' : ' depuis ton domicile'), r.approche ? (r.approche.mode ? esc(r.approche.mode) + ' ' : '') + '≈ ' + esc(r.approche.km) + ' km · ' + esc(duree(r.approche.heures)) + ' · ' + esc(euros(r.approche.cout)) : '<span class="doux">inconnue — renseigne ta ville dans Réglages</span>', 'sub'));
    L.push(row('↳ Retour à ton domicile', r.retour ? '≈ ' + esc(r.retour.km) + ' km · ' + esc(duree(r.retour.heures)) + ' · ' + esc(euros(r.retour.cout)) : '<span class="doux">inconnu</span>', 'sub'));
    if (r.rembTransport && r.coutTransport) L.push(row('↳ Couvert par le remboursement prévu', esc(euros(Math.min(r.rembTransport, r.coutTransport))), 'sub'));
    L.push(row('Cotisations (' + String(r.taux).replace('.', ',') + ' %)', '− ' + esc(euros(r.cotisations)), 'gras'));
    L.push(row('Net estimé', esc(euros(r.net)), 'gras gros ' + (ok ? 'ok' : 'ko')));
    L.push(row('Par heure', ph ? esc(euros(ph)) + '/h <span class="petit">(' + esc(duree(r.heures)) + (r.liaisonsConnues ? ', approche et retour compris' : ', hors liaisons inconnues') + ')</span>' : 'durée inconnue', 'gras ' + (ph ? (ph >= 15 ? 'ok' : 'ko') : (ok ? 'ok' : 'ko'))));
    L.push('<div class="petit" style="margin-top:4px">Vert : rentable (net positif et au moins 15 €/h). Rouge : non rentable. Estimation' + (r.dureeEstimee && r.heuresMission ? ', durée de conduite estimée d’après la distance' : '') + ' · distances à vol d’oiseau × 1,25 · cotisations sur la prestation seule.</div>');
    return bk('bkRen ' + (ok ? 'bkRenOk' : 'bkRenKo'), 'RENTABILITÉ', L.join(''));
  }
  function detail(m, depuis) {
    if (!m) return;
    stopGTFSTransports();
    const r = renta(m, depuis);
    const itin = a => a ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(a)}` : '';
    const frais = window.CPCalc.fraisRembourses(m);
    const dv = m.fees && m.fees.devis_numero ? { n: m.fees.devis_numero, total: m.fees.devis_total, accepte: m.fees.devis_accepte === 1 } : null;   // V95 : montants du devis Hiflow
    const lien = m.detail_url && /^https:\/\//.test(m.detail_url) ? m.detail_url : LIENS[m.platform];
    const ligne = (a, b) => { const t = String(a); const c = /^= /.test(t) ? 'net' : /^Rentabilit/.test(t) ? 'horaire' : /^[−-] /.test(t) ? 'neg' : /^(Prestation|\+)/.test(t) ? 'pos' : ''; return `<tr${c ? ' class="r-' + c + '"' : ''}><td>${esc(a)}</td><td>${b}</td></tr>`; };   // V146 : rangées colorées dans « Rentabilité estimée »
    $('feuilleContenu').innerHTML = `<div class="doux"><span class="etiq">${esc(PLATS[m.platform])}</span> <span class="verif">${esc(verifPast(m))}</span> n° ${esc(m.external_id)}${m.validation === 'non_validee' ? ' · lecture non validée : vérifie sur le site' : ''}${verifFiche(m) ? '<br>🕒 ' + esc(verifFiche(m)) : ''}</div>
      <h2 id="feuilleTitre" class="trajet" style="font-size:20px">${esc(trajet(m))}</h2>
      ${devisAccepte(m) ? '<div style="background:#c9f2cf;color:#173;border-radius:8px;padding:6px 10px;margin:6px 0;font-weight:600">✅ Devis accepté</div>' : dv && !dv.accepte && m.kind !== 'acceptee' ? `<div style="background:#ffe8a3;color:#222;border-radius:8px;padding:6px 10px;margin:6px 0;font-weight:600">📝 Devis envoyé · n° ${esc(dv.n)} (envoyé, en attente)${dv.total != null ? ' · total ' + esc(euros(dv.total)) : ''}</div>` : ''}
      ${m.kind === 'acceptee' && m.status !== 'annulee' ? '<button id="btnRetirer" class="second" type="button">Masquer de l’Agenda</button>' : ''}
      ${lienDevis(m) ? `<a href="${esc(lienAppliHiflow() || lienDevis(m))}"${lienAppliHiflow() ? '' : ' target="_blank" rel="noopener"'} id="lienDevis" data-numero="${esc(m.external_id)}"><button style="width:100%;margin:4px 0 2px">📱 Faire le devis dans l’application Hiflow</button></a><p class="doux" style="margin:0 0 8px">Mission n° <b>${esc(m.external_id)}</b> (copié en touchant le bouton) · ${esc(trajet(m))}</p>` : ''}
      ${m.kind === 'acceptee' ? agendaDateBlocks(m) : bkDates(m, arriveeTxt(m))}
      ${vehHtml(m)}${repriseHtml(m)}${compHtml(m)}
      ${blocKm(m, false)}
      <button id="btnVol" class="btnVert" type="button" aria-label="Visualisation trajet voiture">🚗 Visualisation trajet voiture</button>
      <button id="btnTransportsMission" class="second" type="button" style="width:100%;margin-top:8px;background:#cdeaff;color:#123d72;border:1px solid #70b7eb;font-weight:600" aria-label="Visualisation des transports aller, jonction mission et retour">🚌 Visualisation des transports<span style="display:block;font-size:.9em;font-weight:500;margin-top:3px">Aller / Jonction mission / Retour</span></button>
      ${bk('bkLieu', 'LIEUX', `<div>📍 <b>Départ</b> : ${esc(adresse(m, 'origin'))}</div><div id="gpsO">${mentionGps(m, 'origin')}</div>${(m.origin_address || m.from_city) ? `<a href="${esc(itin(adrNet(m.origin_address) || m.from_city + (G.departementMission(m, 'origin') ? ' ' + G.departementMission(m, 'origin') : '')))}" target="_blank" rel="noopener">Itinéraire vers le départ${m.origin_address ? '' : ' (ville)'}</a>` : ''}<div style="margin-top:8px">🏁 <b>Arrivée</b> : ${esc(adresse(m, 'destination'))}</div><div id="gpsD">${mentionGps(m, 'destination')}</div>${(m.destination_address || m.to_city) ? `<a href="${esc(itin(adrNet(m.destination_address) || m.to_city + (G.departementMission(m, 'destination') ? ' ' + G.departementMission(m, 'destination') : '')))}" target="_blank" rel="noopener">Itinéraire vers l’arrivée${m.destination_address ? '' : ' (ville)'}</a>` : ''}`)}
      ${mailBloc(m)}
      ${blocRenta(m, r, frais, dv, depuis)}
      ${m.kind === 'acceptee' ? blocHistorique(m) : ''}
      ${m.status === 'annulee' || m.status === 'terminee' || (m.kind === 'acceptee' && missionPassee(m)) ? '' : blocRetours(m)}
      ${m.vehicle && /[ée]lectri|\bev\b|\bbev\b/i.test(String(m.vehicle.energy || '')) ? `<div class="carte"><b>🔌 Véhicule électrique : calculer la charge</b><p class="doux" style="margin:4px 0">Le prix et le temps de charge dépendent de la voiture, de la borne et de l’itinéraire : ces sites les calculent (l’appli ne les connaît pas).</p><span class="liensTr"><a href="https://abetterrouteplanner.com/">⚡ A Better Routeplanner</a><a href="https://fr.chargemap.com/">🗺️ Chargemap (bornes et prix)</a>${(m.origin_address || m.from_city) && (m.destination_address || m.to_city) ? `<a href="${esc('https://www.google.com/maps/dir/?api=1&origin=' + encodeURIComponent(m.origin_address || m.from_city + ' ' + (m.from_department || '')) + '&destination=' + encodeURIComponent(m.destination_address || m.to_city + ' ' + (m.to_department || '')))}">📍 Itinéraire Google Maps</a>` : ''}</span></div>` : ''}
      ${(m.price_history || []).length ? bk('bkKm', 'PRIX', 'Premier prix : <b>' + esc(euros(m.price_history[0].de)) + '</b> · dernier prix : <b>' + esc(euros(m.price_history[m.price_history.length - 1].a)) + '</b>') : ''}
      ${m.platform === 'Hiflow' && lienAppliHiflow() ? `<a href="${esc(lienAppliHiflow())}" class="lienAppli" data-numero="${esc(m.external_id)}"><button style="width:100%;margin-top:6px">📱 Ouvrir l’application Hiflow</button></a>` : (lienAppliAutre(m.platform, lien) ? `<a href="${esc(lienAppliAutre(m.platform, lien))}"><button style="width:100%;margin-top:6px">📱 Ouvrir l’application ${esc(PLATS[m.platform])}</button></a>` : `<a href="${esc(lien)}" target="_blank" rel="noopener"><button style="width:100%;margin-top:6px">Ouvrir sur ${esc(PLATS[m.platform])}</button></a>`)}`;
    for (const a of document.querySelectorAll('#feuilleContenu [data-numero]')) a.addEventListener('click', () => { try { navigator.clipboard && navigator.clipboard.writeText(a.dataset.numero).then(() => toast('N° ' + a.dataset.numero + ' copié : colle-le dans la recherche de l’application Hiflow'), () => {}); } catch (_) {} });
    for (const b of document.querySelectorAll('#feuilleContenu [data-suite]')) b.addEventListener('click', () => { const z = etat.missions.find(x => x.platform === m.platform && String(x.external_id) === b.dataset.suite); if (z) detail(z); });
    $('feuille').hidden = false; $('feuille').querySelector('.feuilleBoite').scrollTop = 0;
    const suivants = detail.retours || [], dest = G.coordonnees(m, 'destination');
    for (const b of document.querySelectorAll('[data-retour]')) b.onclick = () => detail(suivants[Number(b.dataset.retour)].mission, dest);
    { const bv = $('btnVol'); if (bv) bv.onclick = () => { try { const g = document.querySelector('[data-rmode="voiture"]'); if (g) { g.scrollIntoView({ block: 'center' }); g.click(); return; } } catch (_) {} popupVol(m); }; }
    { const bt = $('btnTransportsMission'); if (bt) bt.onclick = () => {
      const existing = $('cpTransportMissionDetails');
      if (existing) {
        if (!existing.hidden) {
          existing.scrollIntoView({behavior:'smooth',block:'start'});
          return;
        }
        stopGTFSTransports();
        existing.remove();
      }
      const panel = document.createElement('section');
      panel.id = 'cpTransportMissionDetails';
      panel.className = 'bk bkC bkTr';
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
      bt.insertAdjacentElement('afterend', panel);
      bt.setAttribute('aria-controls', panel.id);
      bt.setAttribute('aria-expanded', 'true');
      try {
      // Use the same confirmed Hiflow schedule as the mission header; read only.
      const timing = missionTiming(m);
      const transportPickup = timing.pickup;
      const transportPlanKey = timing.key;
      const transportPlannedReturn = timing.planned;
      const transportFinish = RT.fin(missionForPlanning(m));
      const transportDelivery = transportPlannedReturn ||
        (transportFinish ? new Date(transportFinish.t).toISOString() : null);
      const home = etat.reglages && (etat.reglages.domicile_adresse ||
        etat.reglages.adresse_domicile || etat.reglages.domicile_ville);
      const locationText = (address, city, department) => {
        const a = String(address || '').trim(), c = String(city || '').trim();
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
          '<a href="https://www.blablacar.fr/bus" target="_blank" rel="noopener noreferrer">🚌 BlaBlaCar Bus</a>';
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
      const next = Number.isFinite(endTime) ? planningMissions()
        .filter(x => x && RT.cle(x) !== RT.cle(m) && (x.kind === 'acceptee' || x.status === 'acceptee') &&
          !['annulee', 'cancelled', 'canceled', 'refusee'].includes(String(x.status || '').toLowerCase()) &&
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
      // Une heure de prise en charge affichée est la cible du transport, pas la fin de livraison moins la durée voiture.
      // Seule une véritable fenêtre de prise en charge multi-jours peut ouvrir d'autres jours de recherche.
      // Un retard justifié reste traité exclusivement par la relance explicite après correspondance manquée.
      const pickupEndIso = null;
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
      // Suivi GPS : à l'arrivée détectée, puis toutes les 5 min, les transports sont recalculés à partir de l'heure réelle (les départs passés disparaissent).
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
        // Mission en cours (de 2 h avant la prise en charge jusqu'à 6 h après la livraison prévue) ou arrivée détectée : le parcours est actualisé toutes les 5 min (trajet aller, jonction, retour).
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
            }, 5 * 60000);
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
      refreshTransport.onclick = reopenTransport;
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
      const transportDestinations={},legacySources={};
      const livePositions={};
      const livePositionFor=label=>livePositions[label.split('@')[0]];
      for(const [key,label,route] of [['Aller','01 · Aller',home+' → '+from],['Jonction','02 · Jonction · Mission suivante',next?to+' → '+nextOrigin:'Aucune prochaine mission prévue'],['Retour','03 · Retour',to+' → '+home]]){
        const section=document.createElement('section');section.className='cp-transport-direction';section.dataset.transportDirection=key;
        const heading=document.createElement('h3');heading.textContent=label;
        const path=document.createElement('p');path.className='cp-transport-route';path.textContent=route;
        section.append(heading,path);transportDestinations[key]=section;panel.appendChild(section);
        const refreshDirection=document.createElement('button');
        refreshDirection.type='button';refreshDirection.className='second cp-transport-refresh';
        refreshDirection.textContent='🔄 Actualiser '+key;
        refreshDirection.setAttribute('aria-label','Actualiser uniquement le trajet '+key);
        refreshDirection.onclick=async()=>{
          if(!panel.isConnected)return;
          if(key==='Jonction'&&!next)return;
          const tracked=key==='Retour'?null:missionEnCours();
          const inProgress=key!=='Retour'&&m.kind==='acceptee'&&(window.CPAgenda.etat(missionForPlanning(m),Date.now())==='en_cours'||
            (tracked&&missionTiming(tracked).key===transportMissionKey));
          // Avant la livraison, le retour est une prévision depuis le lieu de livraison.
          // GPS uniquement pour la mission acceptée pendant sa fenêtre de livraison,
          // ou après une arrivée réellement détectée le même jour (trajet retour).
          const now=Date.now(), currentTiming=missionTiming(m);
          const deliveryBegin=deliveryStartFloor ?? Date.parse(deliveryDate||'');
          const deliveryLimit=Date.parse(currentTiming.deadline||deliveryDate||'');
          const detectedAt=Date.parse(arriveeGps(currentTiming.key)?.arrivee||'');
          const sameDay=(a,b)=>Number.isFinite(a)&&new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris'}).format(a)===new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris'}).format(b);
          const returnLive=key==='Retour'&&m.kind==='acceptee'&&!/^(annulee|cancelled|canceled)$/i.test(String(m.status||''))&&(
            (Number.isFinite(deliveryBegin)&&Number.isFinite(deliveryLimit)&&now>=deliveryBegin&&now<=deliveryLimit)||
            (Number.isFinite(detectedAt)&&now>=detectedAt&&sameDay(detectedAt,now)));
          if(key==='Retour'&&!returnLive){
            delete livePositions.Retour;
            path.textContent=to+' → '+home;
          }
          if(returnLive||inProgress){
            refreshDirection.disabled=true;
            // Ne supprimer les horaires précédents qu'après obtention d'un GPS valide.
            path.textContent='Recherche du GPS actuel…';
            try{
              const coords=await new Promise((resolve,reject)=>{
                if(!navigator.geolocation){reject(new Error('GPS indisponible'));return;}
                navigator.geolocation.getCurrentPosition(position=>resolve(position.coords),reject,
                  {enableHighAccuracy:true,maximumAge:15000,timeout:15000});
              });
              const lat=Number(coords.latitude),lon=Number(coords.longitude),accuracy=Number(coords.accuracy);
              if(!Number.isFinite(lat)||!Number.isFinite(lon)||!Number.isFinite(accuracy)||accuracy>150||
                 Math.abs(lat)>90||Math.abs(lon)>180||(lat===0&&lon===0))throw Error('GPS imprécis');
              const position=await origineTransportManque(lat,lon);
              if(!panel.isConnected||$('feuille').hidden)return;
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
              path.textContent=position.address+' → '+{Aller:from,Jonction:nextOrigin,Retour:home}[key];
            }catch(_){
              path.textContent=(key==='Retour'?to+' → '+home:'Trajet précédent')+' · GPS indisponible ou imprécis ; horaires précédents conservés.';
              if(key!=='Retour')return;
              // Sans GPS, conserver/rechercher le retour prévu depuis la livraison.
              delete livePositions.Retour;
            }finally{refreshDirection.disabled=false;}
          }
          bt.dataset.transportRefreshAt=String(Date.now());
          bt.dataset.transportRefreshLabel=key;
          panel.cpRefreshStarted=false;
          startTransportHub(false,key);
        };
        section.appendChild(refreshDirection);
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
          if(point?.label&&['housenumber','street'].includes(point.type)){
            address='À proximité : '+point.label;city=point.city||'';
          }
        }catch(_){}
        return {lat,lon,address,city};
      };
      const requestLiveReroute=()=>{
        if(liveRerouteRunning||liveReroutePosition||!panel.isConnected)return;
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
        missed.textContent='Train raté · chercher le suivant';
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
      const dDay0=(dPlan&&deliveryStartFloor!==null&&parisServiceDay(new Date(deliveryStartFloor).toISOString())<dPlan?parisServiceDay(new Date(deliveryStartFloor).toISOString()):dPlan),dDay1=parisServiceDay(origT.delivery_end)||dPlan;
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

      }
      // Ordre d'affichage : Aller, Jonction, Retour (les sections de jours supplémentaires ne passent plus en dessous).
      {const rank=k=>k.startsWith('Aller')?0:k.startsWith('Jonction')?1:2;
        Object.keys(transportDestinations).sort((a,b)=>rank(a)-rank(b)||a.localeCompare(b)).forEach(k=>panel.appendChild(transportDestinations[k]));}
      const transportMissionKey=missionTiming(m).key;
      bt.dataset.transportMissionKey=transportMissionKey;
      const transportAccountKey=transportCacheKey();
      const transportMemoryKey=transportAccountKey+'|'+transportMissionKey;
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
        const selectDay=day=>{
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
          startDayLabels(day);
          renderPending();
          if(bt.cpRefreshHub)bt.cpRefreshHub();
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
        {const today=parisServiceDay(new Date().toISOString());selectDay((missedAt&&transportDays.Jonction)||availableTransportDays.find(d=>d===transportSelectedDays.get(transportMemoryKey))||availableTransportDays.find(d=>d>=today)||transportDays.Aller||availableTransportDays[0]);}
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
      const pointInsertion=label=>{const sec=transportDestinations[label];if(!sec)return null;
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
            Hub.render(host,view);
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
        window.CPPh?.('transports:ouverture');
        const Hub=window.CPTransportHub;
        if(!Hub||!panel.isConnected)return;
        // Communes absentes de la table intégrée (Archamps, Viviers-du-Lac…) : sans point GPS le moteur refuse de chercher
        // (« adresse GPS manquante »). On interroge d'abord le service officiel d'adresses (déjà utilisé ailleurs dans
        // l'application, géocodage au besoin), puis on relance une seule fois. Rien n'est inventé : sans résultat, le comportement reste identique.
        const missionKey=transportMissionKey,cacheKey=transportAccountKey,memoryKey=transportMemoryKey;
        const stored=transportViewCache.get(memoryKey)||(cacheKey?lireLocal(cacheKey,{})[missionKey]:null);
        const refresh=!!bt.dataset.transportRefreshAt&&!panel.cpRefreshStarted;
        const refreshLabel=refresh?(bt.dataset.transportRefreshLabel||null):null;
        const convoyage=lireLocal(SUIVI_CONVOYAGE_KEY,{})[missionKey];
        const apresPriseEnCharge=m.status==='terminee'||!!arriveeGps(missionKey)||convoyage?.status==='en_route';
        const prochainTrajet=next?'Jonction':'Retour';
        const autoLabel=liveDelayPlan?(next?'Jonction décalée':'Retour décalé'):apresPriseEnCharge?prochainTrajet:'Aller';
        const scope=onlyJonction?'Jonction':onlyLabel||refreshLabel||(refresh?'':autoLabel);
        const individual=!!(onlyLabel||refreshLabel);
        const searchKey=memoryKey+'|'+(individual?'manuel:'+scope:'automatique');
        // Afficher le dernier résultat connu avant même le géocodage et le recalcul.
        for(const [label,view] of Object.entries(stored?.views||{})){
          if(livePositionFor(label))continue;
          // Coordinates are not yet resolved for this search: defer cached previews until task validation.
          if(!transportDestinations[label]||!view?.done||!view.total||hubHosts[label]?.isConnected)continue;
          // Do not display unvalidated stored results before the current tasks are built.
          continue;
        }
        renderPending();
        if(!onlyJonction&&!(panel.cpGeoTried ||= new Set()).has(scope)){
          const endpoints=scope==='Aller'?[[m,'origin']]:scope.startsWith('Jonction')?(livePositions.Jonction?[[next,'origin']]:[[m,'destination'],[next,'origin']]):scope.startsWith('Retour')?(livePositions.Retour?[]:[[m,'destination']]):[[m,'origin'],[m,'destination'],[next,'origin']];
          const manque=endpoints.filter(([mm,cote])=>{
            if(!mm)return false;const c=G.coordonnees(mm,cote);
            // Adresse de rue connue mais seul le centre de la commune est disponible (ex. « 25 route de la Salle, Annecy ») : chercher le vrai point.
            const rue=G.adresseDe(mm,cote).a;
            const cle=G.cleAdresse(mm,cote),cache=G.POINTS[cle];
            const centre=c&&c.precision==='gps'&&G.centreCommune&&G.centreCommune(mm,cote,Number(c.lat),Number(c.lng));
            return !c||c.precision==='departement'||(rue.length>3&&!!cle&&(!cache||cache.precision==='ville')&&(c.precision==='ville'||c.precision==='gps'||centre));});
          if(manque.length){
            panel.cpGeoTried.add(scope);
            for(const [label,section] of Object.entries(transportDestinations))if(!section.hidden&&(!scope||label===scope||label.startsWith(scope+'@')))afficherRecherche(label,{percent:0,remainingMs:5500});
            const note=document.createElement('p');note.className='doux cp-transport-geo';note.setAttribute('role','status');
            note.textContent='📍 Recherche des coordonnées GPS des adresses…';panel.appendChild(note);
            const gpsAbort=new AbortController();
            panel.cpGeocodeAbort=gpsAbort;
            let gpsTimer;
            const limit=new Promise(resolve=>{gpsTimer=setTimeout(()=>{gpsAbort.abort();resolve();},5500);});
            const geocoding=Promise.all(manque.map(async([mm,cote])=>{
              try{const r=await G.chercherPoint(mm,cote,u=>fetch(u,{signal:gpsAbort.signal}));if(!gpsAbort.signal.aborted&&r&&r.trouve&&r.cle){
                const current=G.POINTS[r.cle];
                if(!current||current.precision==='ville'||r.point.precision==='adresse'){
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
        const homeAdr=lireLocal('cp_domicile_exact',null);
        const homeAdrOk=!!homeAdr&&Number.isFinite(homeAdr.lat)&&Number.isFinite(homeAdr.lon);
        const homePt=homeAdrOk?{lat:homeAdr.lat,lon:homeAdr.lon}:homeExact?{lat:Number(homeLat),lon:Number(homeLon)}:
          homeCity?{lat:Number(homeCity.lat),lon:Number(homeCity.lng)}:null;
        const short=lireLocal('cp_marge_courte_gps',false)===true;
        const exact=gps=>!!gps&&['gps','adresse'].includes(gps.precision);
        const exactGps=gps=>!!gps&&gps.precision==='gps';
        const origin=G.coordonnees(m,'origin'),dest=G.coordonnees(m,'destination'),nextOrigin2=next?G.coordonnees(next,'origin'):null;
        // Jonction vers la mission suivante : fenêtre de prise en charge (début–fin) ; si elle a lieu un autre jour que la livraison,
        // les trajets cherchés sont ceux du jour de la mission (départ dès 04:00 ce jour-là, au cas où l'on dormirait sur place).
        const nextDay=next?parisServiceDay(next.pickup_start):null,delivDay=deliveryDate?parisServiceDay(deliveryDate):null;
        const jonctionLatest=next?next.pickup_start:null;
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
        const dayEnd=d=>parisIso(d,19,0),siteEnd=d=>parisIso(d,17,30);   // siteEnd : heure limite au site (agences/parcs fermés) pour un jour intermédiaire   // fin de la journée de voyage (voyager de jour : 05:00–19:00)
        if(pickupDate&&multiAller.length){
          // Chaque jour : arrivées juste avant l'heure d'ouverture du jour (18:00 le premier jour), puis plus tard jusqu'à la fin de la fenêtre.
          for(const d of multiAller){
            const first=d===pDay0,last=d===pDay1;
            const firstStart=Number.isFinite(Date.parse(origT.pickup_start||''))?new Date(Date.parse(origT.pickup_start)).toISOString():pickupDate;
            const startIso=first?firstStart:parisIso(d,8,0);
            const endIsRealPickupEnd=last&&origT.pickup_end&&Number.isFinite(Date.parse(origT.pickup_end));
            const endIso=endIsRealPickupEnd?new Date(Date.parse(origT.pickup_end)).toISOString():siteEnd(d);
            // Jour intermédiaire (ou dernier jour sans pickup_end exploitable) : l'heure limite n'est pas celle
            // annoncée par la plateforme mais une estimation (agence/parc supposé fermé) — à signaler dans l'UI (20/11/2026).
            tasks.push({...allerBase,label:d===pPlan?'Aller':'Aller@'+d,earliestDeparture:first?undefined:parisIso(d,4,0),latestArrival:endIso,siteCloseMinutes:closeFor(last&&origT.pickup_end?endIso:null),
              deadlineEstimated:!endIsRealPickupEnd,
              windowKind:'arrival',windowStartMs:Date.parse(startIso),windowEndMs:Date.parse(endIso)-securityMarginMin*60000});
          }
        }else if(pickupDate)tasks.push({...allerBase,label:'Aller',latestArrival:pickupEndIso||pickupDate,siteCloseMinutes:closeFor(pickupEndIso||pickupDate),...(pickupEndIso?{windowKind:'arrival',windowStartMs:Date.parse(pickupDate),windowEndMs:Date.parse(pickupEndIso)-securityMarginMin*60000}:{})});
        if(next&&(deliveryDate||livePositions.Jonction?.earliest)&&next.pickup_start)tasks.push({label:'Jonction',from:gp(dest),to:gp(nextOrigin2),toPrecision:nextOrigin2?.precision,fromName:to||'Livraison',toName:nextOrigin||'Mission suivante',fromAddress:deliveryAddress,toAddress:missionAddress(next,'origin'),fromCity:m.to_city||'',toCity:next.from_city||'',
          earliestDeparture:jonctionEarliest,latestArrival:jonctionLatest,...(missedJunctionPosition&&missedAt?{afterMissedTransport:true}:{}),siteCloseMinutes:closeFor(jonctionLatest),...(jonctionLatest!==next.pickup_start?{windowKind:'arrival',windowStartMs:Date.parse(next.pickup_start),windowEndMs:Date.parse(jonctionLatest)-securityMarginMin*60000}:{}),marginMinutes:securityMarginMin,exactTarget:exactGps(nextOrigin2),approximateFrom:!exact(dest),approximateTo:!exact(nextOrigin2),approximateEndpoint:!exact(dest)||!exact(nextOrigin2),allowShortMargin:short});
        if(deliveryDate&&multiRetour.length){
          for(const d of multiRetour){
            const first=d===dDay0,last=d===dDay1;
            const firstStart=deliveryStartFloor!==null?new Date(deliveryStartFloor+securityMarginMin*60000).toISOString():(deliveryStartIso||deliveryDate);
            const startIso=first?plancher(departureAfterDelivery(firstStart)):parisIso(d,8,0);
            const endMs=last&&deliveryEndMs?deliveryEndMs:Date.parse(siteEnd(d));
            tasks.push({...retourBase,label:d===dPlan?'Retour':'Retour@'+d,siteCloseMinutes:closeFor(last?origT.delivery_end:null),earliestDeparture:first?startIso:parisIso(d,4,0),
              windowKind:'departure',windowStartMs:Date.parse(startIso),windowEndMs:endMs});
          }
        }else if(deliveryDate)tasks.push({...retourBase,label:'Retour',siteCloseMinutes:closeFor(origT.delivery_end),earliestDeparture:plancher(departureAfterDelivery(deliveryStartIso||deliveryDate)),...(deliveryStartIso?{windowKind:'departure',windowStartMs:Date.parse(plancher(departureAfterDelivery(deliveryStartIso))),windowEndMs:deliveryEndMs}:{})});
        if(liveReroutePosition&&Date.now()-liveRerouteAt<5*60000){
          const target=tasks.find(task=>task.label==='Aller');
          if(target){
            target.from={lat:liveReroutePosition.lat,lon:liveReroutePosition.lon};
            target.fromName='Position GPS actuelle';target.fromAddress=liveReroutePosition.address;target.fromCity=liveReroutePosition.city;target.earliestDeparture=new Date(liveRerouteAt).toISOString();
            target.plannedArrivalDeadline=pickupDate||target.latestArrival;
            target.latestArrival=parisIso(parisServiceDay(new Date(liveRerouteAt).toISOString()),23,59);
            target.afterMissedTransport=true;target.allowJustifiedDelay=true;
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
            earliestDeparture:shiftedDelivery,latestArrival:jonctionLatest,marginMinutes:securityMarginMin,
            exactTarget:exactGps(nextOrigin2),approximateFrom:!exact(dest),approximateTo:!exact(nextOrigin2),
            approximateEndpoint:!exact(dest)||!exact(nextOrigin2),allowShortMargin:false});
          const addShiftedSection=(label,title,after,routeText,dayKey)=>{
            if(transportDestinations[label])return;
            const section=document.createElement('section');section.className='cp-transport-direction cp-transport-delayed';
            section.dataset.transportDirection=label;
            const heading=document.createElement('h3');heading.textContent=title;
            const route=document.createElement('p');route.className='cp-transport-route';route.textContent=routeText;
            section.append(heading,route);after.insertAdjacentElement('afterend',section);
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
          const selected=scoped.find(t=>t.liveGps)||scoped.find(t=>transportDays[t.label]===activeDay)||scoped.find(t=>t.label===scope);
          tasks.splice(0,tasks.length,...(selected?[selected]:[]));
        }
        if(!scope&&availableTransportDays.length>1&&activeDay)for(const t of tasks)t.lazy=transportDays[t.label]!==activeDay;
        const commonSignature=JSON.stringify([Hub.VERSION,lireLocal('cp_marche_max_km',3),(etat.reglages||{}).trottinette===true,lireLocal('cp_trot_vitesse_kmh',15),lireLocal('cp_trot_max_km',8),lireLocal('cp_domicile_exact',null)]);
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
          pendingViews[label]=view.total>0||!previous?.total?view:{...previous,cpCachedPreview:true,savedAt:previous.savedAt||stored?.savedAt};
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
          startDayLabels(activeDay);
          return true;
        }
        if(!remainingTasks.length){if(ownSearch&&ownSearch.signature!==searchSignature)ownSearch.dispose();return true;}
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
        const session=Hub.createSession({tasks:remainingTasks,router,fareFor,timeoutMs:35000,maxProviderMs:90000,walkMaxKm:Number(lireLocal('cp_marche_max_km',3)),scooterRouter,scooter:{enabled:scooterOn,maxKm:Number(lireLocal('cp_trot_max_km',8)),speedKmh:Number(lireLocal('cp_trot_vitesse_kmh',15))},
          providers:Hub.makeProviders(window,{fetcher:hubFetch,feedSizes:transportFeedSizes,regionalEndpoint:window.CP_REGIONAL_ROUTING_ENDPOINT,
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
            allowOTP:typeof window.CP_OTP_ENDPOINT==='string'&&!!window.CPOTPClient?.buildQuery,
            otpEndpoint:window.CP_OTP_ENDPOINT,otpQuery:window.CPOTPClient?.buildQuery,otpTimeoutMs:30000}),
          onUpdate:(label,view)=>{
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
            if(view.done){
              search.pending.delete(label);
              const savedAt=Date.now();
              const candidate=(transportViewCache.get(memoryKey)||stored)?.views?.[label];
              const previous=!view.task?.liveGps&&sameTransportEndpoints(candidate,view.task)?candidate:null;
              if(view.total>0||!previous?.total)search.views[label]={...view,savedAt};
              else {
                search.views[label]={...previous,cpCachedPreview:true};
              }
              // Conserver les autres jours jusqu'à ce que leurs nouveaux résultats soient prêts.
              const latest=transportViewCache.get(memoryKey)||stored;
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
                if(transportViewCache.get(memoryKey)===entry)saveTransportViews(cacheKey,missionKey,entry);
              };
              transportSaveTimers.set(memoryKey,setTimeout(persist,300));
            }else search.pending.add(label);
            search.listener?.(label,view);
            if(!search.owner&&!search.pending.size)search.dispose();
          }});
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
          transportHub=null;junctionHub=null;hubObserver.disconnect();
        }
      }):null;
      hubObserver?.observe($('feuille'),{childList:true,subtree:true,attributes:true,attributeFilter:['hidden']});
      bt.cpRefreshHub=startTransportHub;
      startTransportHub();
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
      panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch (error) {
        stopGTFSTransports();
        console.error('Transports mission : affichage incomplet', error);
        panel.innerHTML = '<div class="bkt">🚌 TRANSPORTS DE LA MISSION</div><p role="alert">Impossible de calculer les détails de transport pour cette mission. Transport non confirmé — vérifiez vous-même.</p>';
        panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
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
    if (!api) return;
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
  for (const b of document.querySelectorAll('#onglets button')) b.onclick = () => { etat.onglet = b.dataset.onglet; afficher(); window.scrollTo(0, 0); };
  $('actualiser').onclick = () => charger(false);
  $('pastille').onclick = feuilleEtat;
  setInterval(majPastille, 30000);
  $('fermer').onclick = () => { stopGTFSTransports(); $('feuille').hidden = true; };
  $('feuille').onclick = ev => { if (ev.target === $('feuille')) { stopGTFSTransports(); $('feuille').hidden = true; } };
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape') { stopGTFSTransports(); $('feuille').hidden = true; } });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') charger(true); });
  window.addEventListener('online', () => { if (document.visibilityState === 'visible') charger(true); });
  setInterval(() => { if (document.visibilityState === 'visible') charger(true); }, 60000);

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
  const styleCourant = () => { try { const v = globalThis.CPAccount?.storage?.getItem('cp_style'); return STYLES.some(x => x[0] === v) ? v : 'ultra'; } catch (_) { return 'ultra'; } };
  const appliquerStyle = v => { document.documentElement.dataset.style = v; const c = { ultra: '#0a0a0a', braise: '#1a0608', crepuscule: '#1b1030', jour: '#0c4a6e', classique: '#101827' }[v]; const m = document.querySelector('meta[name="theme-color"]'); if (m && c) m.content = c; };
  appliquerStyle(styleCourant());
  // V138 : polices au choix (polices du téléphone, aucune ne se télécharge) ; le bouton « Aa » les fait défiler.
  const POLICES = [['standard', 'Standard'], ['lisible', 'Lisible (Verdana)'], ['classique', 'Classique (Georgia)'], ['arrondie', 'Arrondie'], ['machine', 'Machine (chiffres alignés)'], ['grande', 'Grande taille']];
  const policeCourante = () => { try { const v = globalThis.CPAccount?.storage?.getItem('cp_police'); return POLICES.some(x => x[0] === v) ? v : 'standard'; } catch (_) { return 'standard'; } };
  document.documentElement.dataset.police = policeCourante();
  { const b = document.getElementById('policeBtn'); if (b) b.onclick = () => { const i = POLICES.findIndex(x => x[0] === policeCourante()), n = POLICES[(i + 1) % POLICES.length]; try { globalThis.CPAccount?.storage?.setItem('cp_police', n[0]); } catch (_) {} document.documentElement.dataset.police = n[0]; const t = document.getElementById('sousTitre'); if (t) t.textContent = 'Police : ' + n[1]; }; }
  { const b = document.getElementById('styleBtn'); if (b) b.onclick = () => { const i = STYLES.findIndex(x => x[0] === styleCourant()), n = STYLES[(i + 1) % STYLES.length]; try { globalThis.CPAccount?.storage?.setItem('cp_style', n[0]); } catch (_) {} appliquerStyle(n[0]); const t = document.getElementById('sousTitre'); if (t) t.textContent = 'Style : ' + n[1]; }; }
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
    appliquerPrefsNotif(prefNotif());
    afficher(); charger(true); setTimeout(questionPause, 1200);
    syncFiltresAlertes();   // 30/11/2026 : filtres déjà en place avant ce correctif (ex. ceux déjà choisis par Laurent) : à envoyer dès ce premier démarrage, pas seulement au prochain changement.
    setTimeout(autoMajPeagesSiNecessaire, 4000);   // V243 : après l'affichage, sans gêner le démarrage ; indépendant de la connexion aux plateformes
    // 29/11/2026 (Laurent : "on doit savoir sur toutes les fiches et afficher obligatoirement la distance en vol
    // d'oiseau") : le centre GPS de TOUTE commune de France, chargé tout de suite au démarrage (avant même les
    // communes frontalières ci-dessous) — c'est ce jeu de données qui permet au filtre et à l'affichage « distance
    // à vol d'oiseau » de fonctionner pour la quasi-totalité des missions, sans attendre un géocodage réseau par
    // ville. Dès qu'il est chargé, on réaffiche la liste pour que les distances/filtres se mettent à jour.
    G.chargerCommunesFrance(u => fetch(u)).then(n => { if (n) try { listeMissions(); } catch (_) {} }).catch(() => {});
    G.chargerAliasesCommunes(u => fetch(u)).then(n => { if (n) try { listeMissions(); } catch (_) {} }).catch(() => {});
    // V246 (demande de Laurent) : communes des pays limitrophes (Suisse, Belgique, Luxembourg, Allemagne, Italie,
    // Espagne, Monaco, Andorre), chargées une fois au démarrage pour que le filtre « Ville + rayon » et les distances
    // sachent repérer ces villes sans attendre une recherche réseau par mission.
    setTimeout(() => { G.chargerVillesFrontalieres(u => fetch(u)).then(n => { if (n) try { listeMissions(); } catch (_) {} }).catch(() => {}); }, 2000);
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
 


, 'i');
      return label.replace(suffix, '').trim() + ' (' + pays + ')';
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
  const quandHtml = (m, ico) => `<span class="quand ${classeQuand(m)}">${ico || '📅'} ${esc(quand(m))}</span>`;
  // V154 : créneau exact (heure de Paris). Jamais 00:00–23:59 : si l'heure n'est pas précisée, on l'écrit.
  const heureP = s => { const d = new Date(s); return isNaN(d) ? '' : d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }); };
  const quand = m => {
    if (!m.pickup_start) return m.pickup_text || 'Date non fournie';
    const hd = heureP(m.pickup_start), hf = m.pickup_end ? heureP(m.pickup_end) : '';
    const j0 = jourCourt(m.pickup_start), j1 = m.pickup_end ? jourCourt(m.pickup_end) : '';
    const journee = hd === '00:00' && (!m.pickup_end || hf === '23:59' || hf === '00:00');
    if (journee) return (j1 && j1 !== j0 ? 'du ' + j0 + ' au ' + j1 : j0) + ' · heure non précisée';
    if (j1 && j1 !== j0) return j0 + ' ' + hd + ' → ' + j1 + ' ' + hf;
    if (!hf || Date.parse(m.pickup_end) <= Date.parse(m.pickup_start)) return j0 + ' · ' + hd;
    return j0 + ' · ' + hd + '–' + hf;
  };

  // V157 : arrivée affichée avec le départ (créneau d'arrivée de la plateforme, sinon départ + durée estimée si l'heure de départ est connue).
  const arriveeTxt = m => {
    const a = m.delivery_start, b = m.delivery_end;
    if (a || b) return quand({ pickup_start: a || b, pickup_end: a && b ? b : null, pickup_text: '' });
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
  async function charger(silencieux) {
    if (!api?.connecte) return;
    if (silencieux && pauseActive()) return;   // V146 : heures de désactivation
    const generation = ++generationChargementMissions;
    try {
      const [missions, alertes, reglages, factures] = await Promise.all([api.missions(), api.alertes(), api.reglages(), api.factures()]);
      if (!api.connecte || generation !== generationChargementMissions) return;
      etat.facturesServeur = factures !== null; if (factures) etat.factures = factures;   // V96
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
      actualiserSuiviApresSynchro();
      ecrireLocal('cp_cache', { missions: etat.missions, alertes: etat.alertes, reglages: etat.reglages, chargeLe: etat.chargeLe, factures: etat.factures });
      if (etat.chargeLeDejaVu && nouvelles.length && !pauseActive()) notifier(nouvelles);
      // V233 : à chaque ouverture / retour au premier plan, on réexamine les alertes non lues de moins de 6 h (une alerte arrivée écran éteint n'était montrée qu'en petite notification)
      if (!pauseActive()) alerteRetour(alertesNouv.filter(a => { if (a.lue) return false; const d = Date.parse(a.created_at || a.cree_le || a.date || ''); return !Number.isFinite(d) || Date.now() - d < 6 * 3600000; }));
      etat.chargeLeDejaVu = true;
      if (!silencieux) toast('Missions à jour');
    } catch (e) {
      if (generation !== generationChargementMissions) return;
      etat.erreur = String(e.message || e); majPastille();
      if (!api.connecte) return verrouillerEcran();
      if (!silencieux) toast('Hors connexion : dernières données affichées');
    }
    afficher(); ouvrirMissionDemandee();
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
        const res = RT.retours(missionForPlanning(src), [c], etat.reglages, { acceptees });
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
    try { if (prefNotif().on && 'Notification' in window && Notification.permission === 'granted' && navigator.serviceWorker) navigator.serviceWorker.getRegistration().then(reg => { if (reg) reg.showNotification('🏠 Retour vers ton domicile', { body: liste.map(e => (e.c.from_city || '?') + ' → ' + (e.c.to_city || '?')).join(' | '), icon: 'icones/icone-192.png', tag: 'retour-domicile', requireInteraction: true, vibrate: [500, 200, 500, 200, 900] }); }); } catch (_) {}
  }
  async function notifier(liste) {
    toast(liste[0].message);
    try {
      if (!prefNotif().on || !('Notification' in window) || Notification.permission !== 'granted') return;
      const reg = await navigator.serviceWorker?.getRegistration();
      for (const a of liste.slice(0, 3)) {
        const titre = ({ hausse_prix: 'Hausse de prix', mission_acceptee: 'Mission acceptée', mission_modifiee: 'Mission modifiée', mission_annulee: 'Mission annulée ?' })[a.type] || 'Nouvelle mission';
        if (reg) reg.showNotification(titre, { body: a.message, icon: 'icones/icone-192.png', tag: 'cp-' + a.id, silent: !prefNotif().son }); else new Notification(titre, { body: a.message, silent: !prefNotif().son });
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
  function afficher() {
    $('onglets').hidden = false; $('actualiser').hidden = false; majPastille();
    const nonLues = seulesNouvelles(etat.alertes).filter(a => !a.lue).length; const b = $('badge'); b.hidden = !nonLues; b.textContent = nonLues > 99 ? '99+' : nonLues;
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
    const d = pays && pays !== 'FR' ? pays : G.departementMission(m, cote);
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
    } finally { gpsOccupe = false; ecrireLocal('cp_gps', gpsMem); if (n) listeMissions(); } }, 1500); }
  const mentionGps = (m, cote) => { const c = G.coordonnees(m, cote); const t = !c ? ['⚠️', 'aucun point GPS (lieu inconnu)'] : c.precision === 'gps' ? ['📍', 'point GPS exact (donné par la plateforme)'] : c.precision === 'adresse' ? ['📍', 'point GPS de l’adresse (vérifié)'] : c.precision === 'rue' ? ['📍', 'point GPS de la rue (vérifié)'] : c.precision === 'ville' ? ['📌', 'approximatif : centre de la ville'] : ['📌', 'approximatif : centre du département']; return `<span class="doux gpsInfo">${t[0]} ${esc(t[1])}</span>`; };
  // V138 : fenêtre « trajet à vol d'oiseau » : schéma départ → arrivée (sans fond de carte, rien n'est téléchargé), distance à vol d'oiseau et route estimée.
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
      d.dataset.pts = [a.lat, a.lng, b.lat, b.lng].join(',');   // V249 : points du trajet pour le calcul automatique du péage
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
  const villesDejaSignalees = new Set();   // V250 : un seul signalement par ville non localisée, par session (évite de spammer le serveur à chaque rendu)
  async function pointsMission(m, onPoint) {
    let n = 0;
    await Promise.all(['origin', 'destination'].map(async cote => {
      const cle = G.cleAdresse(m, cote);
      if (!cle || G.POINTS[cle]) return;
      try {
        if (!transportPointRequests.has(cle)) {
          const request = Promise.resolve().then(() => G.chercherPoint(m, cote, u => fetch(u)))
            .finally(() => transportPointRequests.delete(cle));
          transportPointRequests.set(cle, request);
        }
        const r = await transportPointRequests.get(cle);
        if (r && r.trouve) {
          G.POINTS[cle] = r.point; gpsMem.pts[cle] = r.point; n++;
          ecrireLocal('cp_gps', gpsMem);
          if (onPoint) onPoint(cote);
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
  function adrNet(a) { return typeof a === 'string' ? a.replace(/\b[0-9a-f]{16,}\b/gi, '').replace(/^[\s,;:\-–]+/, '').replace(/\n\s*\n+/g, '\n').trim() : a; }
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
    if (adresseRue && (!a || !G.norm(a).includes(G.norm(adresseRue)))) return adresseRue;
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
      delivery_start:null};
    Object.defineProperty(copy,'_cpTimingOriginal',{value:timing.original});
    return copy;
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
  const vehObj = m => { let v = m.vehicle; if (typeof v === 'string' && v.trim().charAt(0) === '{') { try { v = JSON.parse(v); } catch (_) {} } return v; };
  const vehInfo = m => { const v = vehObj(m); if (v && typeof v === 'object') return { type: [v.category || v.type, v.model, v.gearbox].filter(Boolean).map(x => String(x).trim()).join(' · '), en: String(v.energy || '').trim() }; return { type: typeof v === 'string' ? v.trim() : '', en: '' }; };
  // V206 : suites possibles lues sur la fiche DriiveMe, affichées juste sous l'étiquette de la mission (stockées dans vehicle.suites)
  // V212 : rubriques en blocs colorés, titre en étiquette (modèle C)
  const bk = (cls, titre, h) => '<div class="bk bkC ' + cls + '"><div class="bkt">' + titre + '</div>' + h + '</div>';
  const adrHtml = m => ((m.platform === 'DriiveMe' || m.platform === 'Hiflow') && (m.origin_address || m.destination_address)) ? bk('bkLieu', 'LIEUX', (m.origin_address ? '<div>📍 <b>Départ</b> : ' + esc(adrNet(m.origin_address)) + '</div>' : '') + (m.destination_address ? '<div>🏁 <b>Arrivée</b> : ' + esc(adrNet(m.destination_address)) + '</div>' : '')) : '';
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
  function carteMission(m, i, extra, datesHtml) {
    const r = renta(m), reste = m.kind === 'acceptee' ? null : heuresRestantes(m);
    return `<button class="mission${clsPlat(m.platform)}${estPassee(m) ? ' passe' : ''}${reste != null && reste > 0 && reste < SEUIL_URGENT_H && !estPassee(m) ? ' urgent' : ''}" data-i="${i}">
      <div class="haut"><span><span class="etiq">${esc(PLATS[m.platform] || m.platform)}</span>${' <span class="verif">' + esc(verifPast(m)) + '</span>'}</span>
      <span><div class="prix">${m.fee != null ? esc(euros(m.fee)) : '—'}</div>${prixVar(m)}${prixKm(m, r)}</span></div>
      ${reste != null && reste > 0 && reste < SEUIL_URGENT_H && !estPassee(m) ? `<div class="urgence">⏳ Plus que ${esc(reste < 1 ? Math.max(1, Math.round(reste * 60)) + ' min' : Math.round(reste) + ' h')} pour la faire</div>` : ''}<div class="trajet">${trajetHtml(m)}</div>${adrHtml(m)}
      <div class="meta">${datesHtml || bkDates(m, hfDates(m) ? fmtDate(hfLiv(m)) : arriveeTxt(m))}
      ${devisAccepte(m) ? '<div style="background:#c9f2cf;color:#173;border-radius:8px;padding:4px 8px;margin:4px 0;font-weight:600">✅ Devis accepté</div>' : ''}${m.fees && m.fees.devis_numero && m.kind !== 'acceptee' && m.fees.devis_accepte !== 1 ? '<div style="background:#ffe8a3;color:#222;border-radius:8px;padding:4px 8px;margin:4px 0;font-weight:600">📝 Devis envoyé</div>' : ''}${vehHtml(m)}${blocKm(m, true)}${sugHtml(m)}</div>${extra || ''}</button>`;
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
    const lieu = (v, d) => esc(v || '?') + (d ? ' (' + esc(String(d).toUpperCase()) + ')' : '');
    const blocAttente = attente.length ? `<div class="carte" id="aFacturer"><h2>À facturer — pas encore dans une facture validée</h2>` + attente.map(g => `<h3>${esc(nomMois(g.mois))}</h3><table class="tableau">
        ${ligne('Missions effectuées — prestations', esc(euros(g.prestation)))}${g.frais ? ligne('Frais à rembourser', esc(euros(g.frais))) : ''}${g.annulees ? ligne(g.annulees + ' mission' + (g.annulees > 1 ? 's' : '') + ' annulée' + (g.annulees > 1 ? 's' : '') + ' — montant prévu', esc(euros(g.prestationAnnulees))) : ''}</table>
        ${g.lignes.map(x => `<div class="factureLigne" data-afacturer="${esc(x.mission.external_id)}"><span><b>${lieu(x.mission, 'origin')} → ${lieu(x.mission, 'destination')}</b> · ${x.date != null ? esc(jour(new Date(x.date).toISOString())) : 'date ?'}</span><span>${x.mission.annulee_par_moi ? '' : esc(euros(x.prestation))} <span class="etiq ${x.annulee ? 'ko' : 'nv'}">${x.annulee ? (x.mission.annulee_par_moi ? 'annulée par toi — pénalité possible : ' + (x.mission.penalite_plateforme != null ? esc(euros(x.mission.penalite_plateforme)) : 'montant à confirmer') : x.confirme ? 'annulée — payée' : 'annulée — payée si annulation tardive') : 'effectuée'}</span>${x.etat === 1 ? ' <span class="etiq nv">à valider sur Hiflow</span>' : x.etat === 2 ? ' <span class="etiq ok">facture en préparation</span>' : ''}</span></div>`).join('')}`).join('') +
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
  const estDisponible = m => m?.status === 'disponible' && estSuiviDisponible(m);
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
    for (const b of document.querySelectorAll('[data-filtre]')) b.onclick = () => { etat.filtre = b.dataset.filtre; memoriser(); afficher(); };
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
  const domicilePrecis = () => { const a = lireLocal('cp_domicile_exact', null); return a && Number.isFinite(a.lat) && Number.isFinite(a.lon) ? { lat: a.lat, lng: a.lon, precision: a.precision === 'adresse' ? 'adresse' : 'rue' } : null; };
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
      ecrireLocal('cp_position', etat.pos); infoPosition(); if ($('liste')) listeMissions(); if (manuel) toast('Position mise à jour'); syncFiltresAlertes();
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
    const endpoint = 'https://convoyage-routes-691310598055.europe-west1.run.app/api/routes/estimate';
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
  function suiviMaj(force = false) {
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
    if (!suiviRefus && !document.hidden && gpsDisponible) {
      const now = Date.now(), elapsed = suiviDerniereLectureAt > 0 ? Math.max(0, now - suiviDerniereLectureAt) : SUIVI_CONVOYAGE_INTERVALLE_MS;
      const echantillonDu = force || suiviDerniereLectureAt === 0 || elapsed >= SUIVI_CONVOYAGE_INTERVALLE_MS;
      const delay = missions.length ? (echantillonDu ? SUIVI_CONVOYAGE_INTERVALLE_MS : Math.max(1000, SUIVI_CONVOYAGE_INTERVALLE_MS - elapsed)) : delaiAvantProchainSuivi();
      if (delay !== null) suiviTimer = setTimeout(() => { suiviTimer = null; suiviMaj(true); }, delay);
    }
    // Le point officiel de livraison est résolu en tâche de fond, sans maintenir le GPS allumé.
    for (const { m } of missions) { try { pointsMission(m).catch(() => { }); } catch (_) { } }
    suiviNavigation(); suiviSecours();
    // Android : le service natif continue écran éteint ; les points sont mis en file locale puis traités au retour dans l'application.
    if (natif) {
      try {
        if (missions.length && !suiviRefus) {
          if (force || !suiviDerniereLectureAt || Date.now() - suiviDerniereLectureAt >= SUIVI_CONVOYAGE_INTERVALLE_MS) suiviDerniereLectureAt = Date.now();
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
    const lireMaintenant = force || Date.now() - suiviDerniereLectureAt >= SUIVI_CONVOYAGE_INTERVALLE_MS;
    if (!lireMaintenant || suiviLectureEnCours) return;
    if (!suiviLectureEnCours) {
      suiviLectureEnCours = true; suiviDerniereLectureAt = Date.now();
      navigator.geolocation.getCurrentPosition(pos => {
        suiviLectureEnCours = false;
        if (!document.hidden) suiviTraiter(pos);
      }, e => {
        suiviLectureEnCours = false;
        if (e && e.code === 1) { suiviRefus = true; clearTimeout(suiviTimer); suiviTimer = null; toast('Suivi d’arrivée impossible : localisation refusée (réglages du téléphone)'); }
      }, { enableHighAccuracy: false, maximumAge: 5 * 60000, timeout: 25000 });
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
  async function preparerTransports() {
    if (preparationEnCours || document.hidden) return;
    const Hub = window.CPTransportHub; if (!Hub || !Hub.makeProviders) return;
    preparationEnCours = true;
    try {
      const now = Date.now(), reg = etat.reglages || {};
      const hl = reg.domicile_lat, hn = reg.domicile_lng;
      const home = hl != null && hn != null && hl !== '' && hn !== '' && Number.isFinite(Number(hl)) && Number.isFinite(Number(hn)) ? { lat: Number(hl), lon: Number(hn) } : null;
      const liste = (etat.missions || []).filter(m => m.kind === 'acceptee' && m.platform && m.external_id != null && m.status !== 'annulee' && m.status !== 'terminee')
        .map(m => ({ m, t: missionTiming(m) })).filter(x => Number.isFinite(Date.parse(x.t.pickup || ''))).sort((a, b) => Date.parse(a.t.pickup) - Date.parse(b.t.pickup));
      const P = Hub.makeProviders(window, {});
      const pt = g => { const c = g && Number.isFinite(Number(g.lat)) && Number.isFinite(Number(g.lng)) ? g : null; return c ? { lat: Number(c.lat), lon: Number(c.lng) } : null; };
      for (let i = 0; i < liste.length; i++) {
        const { m, t } = liste[i], debut = Date.parse(t.pickup);
        if (debut - now > 12 * 3600000 || debut - now < -6 * 3600000) continue;
        const cle = t.key + '|' + String(t.pickup).slice(0, 10);
        if (preparees.has(cle)) continue;
        preparees.add(cle);
        const suivante = liste[i + 1] ? liste[i + 1].m : null;
        try { await pointsMission(m); if (suivante) await pointsMission(suivante); } catch (_) { }
        const fin = t.planned || t.deadline;
        const o = pt(G.coordonnees(m, 'origin')), d = pt(G.coordonnees(m, 'destination'));
        const taches = [];
        if (home && o) taches.push({ label: 'Aller', from: home, to: o, latestArrival: t.pickup, marginMinutes: 5 });
        if (home && d && fin) taches.push({ label: 'Retour', from: d, to: home, earliestDeparture: fin });
        if (suivante && d && fin && suivante.pickup_start) { const so = pt(G.coordonnees(suivante, 'origin')); if (so) taches.push({ label: 'Jonction', from: d, to: so, earliestDeparture: fin, latestArrival: suivante.pickup_start, marginMinutes: 5 }); }
        for (const tache of taches) {
          for (const [k, prov] of Object.entries(P)) {
            if (!/^local_/.test(k)) continue;
            if (document.hidden) { preparees.delete(cle); return; }
            try { if (prov.prefetch && prov.enabled(tache)) await prov.prefetch(); } catch (_) { }
            await new Promise(r => setTimeout(r, 50));   // laisse l'écran respirer
          }
        }
      }
    } finally { preparationEnCours = false; }
  }
  setTimeout(preparerTransports, 8000); setInterval(preparerTransports, 15 * 60000);
  if (typeof document.addEventListener === 'function') document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(preparerTransports, 3000); });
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
  function listeMissions() {
    planifierGps();
    const zoneListe = $('liste'); if (!zoneListe) return;
    const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const q = norm(etat.recherche);
    let l = etat.missions.filter(estDisponible);
    const total = l.length;
    if (etat.filtre === 'devis' || etat.filtre === 'acceptees') l = listeDevis(etat.filtre); else if (etat.filtre !== 'toutes') l = l.filter(m => m.platform === etat.filtre);
    l = G.filtrer(l, etat.zones, etat.rayon);
    l = FI.appliquer(l, etat.plus, m => CALC.dureeEstimee(m).heures);   // V96 : client, véhicule, distance, durée
    // V137/V138 : distance maximale DEPUIS MA POSITION, comptée À VOL D'OISEAU ; départ de position inconnue → gardé.
    // V250 : un point de repli « departement » (chef-lieu, faute de ville géocodée) est trop grossier pour filtrer
    // ou trier par distance — une ville peut être très proche OU très loin de son chef-lieu. On le traite comme
    // une distance inconnue (gardé par le filtre, en fin de tri), cohérent avec l'affichage (kmVolOiseau ci-dessous).
    const kmDeMoi = m => { const p = pointRecherche(), c = p ? G.coordonnees(m, 'origin') : null; return c && c.precision !== 'departement' ? G.volOiseauKm(p, c) : null; };
    if (etat.posMax > 0 && pointRecherche()) l = l.filter(m => { const d = kmDeMoi(m); return d == null || d <= etat.posMax; });
    // Texte libre (sans choisir de suggestion) : recherche simple, comme avant.
    if (q) l = l.filter(m => q.split(/[\s,]+/).filter(Boolean).some(t => [m.from_city, m.to_city, G.departementMission(m, 'origin'), G.departementMission(m, 'destination'), m.origin_address, m.destination_address].some(v => norm(v).includes(t))));
    const cache = new Map(), ph = m => { if (!cache.has(m)) cache.set(m, renta(m)); return cache.get(m); };
    if (etat.tri === 'prix') l.sort((a, b) => (b.fee || 0) - (a.fee || 0));
    else if (etat.tri === 'heure') l.sort((a, b) => (ph(b).parHeure || 0) - (ph(a).parHeure || 0));
    else if (etat.tri === 'proche' && pointRecherche()) l.sort((a, b) => (kmDeMoi(a) ?? 1e9) - (kmDeMoi(b) ?? 1e9));
    else if (etat.tri === 'date') { const t = m => { const d = Date.parse(m.pickup_start || ''); return Number.isFinite(d) ? d : Infinity; }; l.sort((a, b) => { const x = t(a), y = t(b); return x === y ? 0 : x < y ? -1 : 1; }); }   // V146 : date ET heure de départ (la plus proche en haut), toutes plateformes mélangées ; sans date → en bas
    else l.sort((a, b) => String(b.first_seen_at || '').localeCompare(String(a.first_seen_at || '')) || String(a.pickup_start || '9').localeCompare(String(b.pickup_start || '9')));   // V99 : les plus récemment parues en haut
    const source = deliveryCarSource();
    const anciennes = l.filter(m => FI.deliveryCarNonRevue(m, source));
    l = l.filter(m => !FI.deliveryCarNonRevue(m, source));
    listeAffichee = l.concat(anciennes);
    const nonRevues = anciennes.length ? `<details class="plusFiltres"><summary>Delivery Car · ${anciennes.length} offre(s) non revue(s) au dernier balayage</summary><p class="doux">Disponibilité à vérifier dans Delivery Car.</p>${anciennes.map((m, i) => carteMission(m, l.length + i)).join('')}</details>` : '';
    const lesPuces = puces(q);
    zoneListe.innerHTML = `${lesPuces.n ? `<div id="puces" style="display:flex;flex-wrap:wrap;gap:6px;margin:6px 0">${lesPuces.h}</div><p class="doux" id="compte">${l.length} mission(s) sur ${total} correspondent à tes filtres <button id="toutVoir" class="lienBouton">Tout afficher</button></p>` : ''}` +
      (l.length ? (() => { let jr = ''; return l.map((m, i) => { let h = ''; { const d = Date.parse(m.pickup_start || ''); const j = Number.isFinite(d) ? new Date(d).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : 'Date à préciser'; if (j !== jr) { h = '<div class="jour">' + esc(j) + '</div>'; jr = j; } } return h + carteMission(m, i); }).join(''); })() : `<div class="vide">${total ? 'Aucune mission ne correspond à tes filtres.' : 'Aucune mission reçue pour l’instant. Vérifie que l’extension de ton ordinateur est connectée à ton compte (Sources → Application téléphone).'}</div>`) + nonRevues;
    for (const b of zoneListe.querySelectorAll('.mission')) b.onclick = () => detail(listeAffichee[Number(b.dataset.i)]);
    for (const b of zoneListe.querySelectorAll('[data-rm]')) b.onclick = ev => { ev.stopPropagation(); retirerPuce(b.dataset.rm); };
    const tv = $('toutVoir'); if (tv) tv.onclick = () => { etat.zones = []; etat.recherche = ''; etat.plus = {}; etat.filtre = 'toutes'; memoriser(); afficher(); };   // V99 : retirer tous les filtres d'un coup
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
    const resume = RT.resumeAgenda(agendaMissions, etat.reglages);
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
    const p = etat.plan = { date: demainParis(), heure: '06:00', jours: 3, nuits: 2, hotel: 60, hotelOn: false, seuil: 150, zones: [], rayon: 50, acc: true, tri: 'net', ...(etat.plan || {}) };
    if (!p.date || p.date < new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' })) p.date = demainParis();
    const opt = (l, v, f) => l.map(x => `<option value="${x}"${String(x) === String(v) ? ' selected' : ''}>${f(x)}</option>`).join('');
    const dom = RT.domicile(etat.reglages);
    $('ecran').innerHTML = `<div class="carte plusFiltres"><h2>🗺️ Préparer plusieurs jours</h2>
      ${dom ? `<p class="doux">Départ et retour : ${esc(etat.reglages.domicile_ville)} (Réglages). Liaisons, marge et attente maximale : tes réglages.</p>` : '<p class="erreur">Renseigne d’abord la ville de ton domicile dans Réglages → « Approche, retours et liaisons ».</p>'}
      <div class="grilleFiltres"><div><label for="pDate">Départ le</label><input id="pDate" type="date" value="${esc(p.date)}"></div><div><label for="pHeure">à partir de</label><input id="pHeure" type="time" value="${esc(p.heure)}"></div>
      <div><label for="pJours">Durée</label><select id="pJours">${opt([1, 2, 3, 4, 5, 6, 7], p.jours, x => x + ' jour' + (x > 1 ? 's' : ''))}</select></div>
      <div><label for="pNuits">Nuits hors de chez toi (max)</label><select id="pNuits">${opt([0, 1, 2, 3, 4, 5, 6], p.nuits, x => x ? x + ' nuit' + (x > 1 ? 's' : '') : 'aucune')}</select></div>
      <div><label for="pHotelOn">Frais d’hôtel</label><label style="margin:0;display:flex;align-items:center;gap:8px;min-height:44px;color:var(--texte)"><input id="pHotelOn" type="checkbox" style="width:auto;min-height:0"${p.hotelOn ? ' checked' : ''}> à compter</label></div>
      <div><label for="pHotel">Budget hôtel par nuit (€)</label><input id="pHotel" type="number" min="0" max="500" step="5" inputmode="numeric" value="${esc(p.hotel)}"${p.hotelOn ? '' : ' disabled'}></div>
      <div><label for="pSeuil">Nuit à ton domicile si moins de (km par la route)</label><input id="pSeuil" type="number" min="0" max="2000" value="${esc(p.seuil != null ? p.seuil : 150)}"></div>
      <div><label for="pTri">Priorité</label><select id="pTri"><option value="net"${p.tri === 'net' ? ' selected' : ''}>Gagner le plus</option><option value="heure"${p.tri === 'heure' ? ' selected' : ''}>Meilleur €/heure</option></select></div></div>
      <label for="pZone">Zones de travail (vide = toute la France)</label>
      <div class="recherche"><input id="pZone" autocomplete="off" placeholder="Région, département ou ville (3 lettres)" aria-controls="pSugg"><div id="pSugg" class="sugg" role="listbox" hidden></div></div>
      <div class="zones" id="pZones">${p.zones.map((z, i) => `<button class="zone" data-pzone="${i}" aria-label="Retirer cette zone">${esc(G.libelleZone(z))} ✕</button>`).join('')}</div>
      <label><input id="pAcc" type="checkbox" style="width:auto;min-height:0"${p.acc ? ' checked' : ''}> Inclure obligatoirement mes missions déjà acceptées</label>
      <button id="pGo" style="width:100%;margin-top:12px"${dom ? '' : ' disabled'}>Calculer les meilleurs enchaînements</button></div>
      <div id="pRes"></div>`;
    const lire = () => Object.assign(p, { date: $('pDate').value, heure: $('pHeure').value || '06:00', jours: Number($('pJours').value), nuits: Number($('pNuits').value), hotel: Math.max(0, Math.min(500, Number($('pHotel').value) || 0)), hotelOn: $('pHotelOn').checked, seuil: Math.max(0, Math.min(2000, Number($('pSeuil').value) || 150)), acc: $('pAcc').checked, tri: $('pTri').value });
    for (const id of ['pDate', 'pHeure', 'pJours', 'pNuits', 'pHotel', 'pSeuil', 'pAcc', 'pTri']) $(id).onchange = () => { lire(); memoriser(); };
    $('pHotelOn').onchange = () => { lire(); memoriser(); $('pHotel').disabled = !p.hotelOn; };   // frais d'hôtel en option (coche)
    for (const b of document.querySelectorAll('[data-pzone]')) b.onclick = () => { lire(); p.zones.splice(Number(b.dataset.pzone), 1); memoriser(); afficher(); };
    $('pZone').oninput = () => {
      const box = $('pSugg'), l = G.suggestions($('pZone').value, { villes: villesConnues(), max: 6 }); chargerVillesNet($('pZone').value, () => { if ($('pZone')) $('pZone').oninput(); });
      box.innerHTML = l.map((x, i) => `<button role="option" data-pz="${i}">${esc(x.libelle)}<small>${esc(x.detail)}</small></button>`).join(''); box.hidden = !l.length;
      for (const b of box.querySelectorAll('[data-pz]')) b.onclick = () => { const x = l[Number(b.dataset.pz)]; lire(); p.zones.push(x.type === 'ville' ? { type: 'ville', nom: x.nom, dep: x.dep, pays: x.pays || null, geonamesId: x.geonamesId || null, codeInsee: x.codeInsee || null, lat: x.lat, lng: x.lng } : { type: x.type, code: x.code }); memoriser(); afficher(); };
    };
    $('pGo').onclick = () => { lire(); memoriser(); calculerPlanning(); };
    if (etat.planResultat) afficherPlans(etat.planResultat);
  }
  function calculerPlanning() {
    const p = etat.plan, debut = PL.parisVersMs(p.date, p.heure);
    if (debut == null) return toast('Date ou heure invalide');
    const res = PL.planifier(planningMissions(), etat.reglages, { debut, jours: p.jours, nuits_max: p.nuits, budget_hotel: p.hotelOn ? p.hotel : 0, seuil_dom: p.seuil, zones: p.zones, rayon: p.rayon, inclureAcceptees: p.acc, tri: p.tri });
    etat.planResultat = res; afficherPlans(res);
    const r = $('pRes'); if (r) r.scrollIntoView({ block: 'start' });
  }
  function afficherPlans(res) {
    const box = $('pRes'); if (!box) return;
    if (res.erreurs.includes('domicile')) { box.innerHTML = ''; return; }
    const e = res.ecartees, ecartes = [[e.horsPeriode, 'hors période'], [e.horsZone, 'hors zones'], [e.sansDate, 'sans horaire'], [e.sansLieu, 'lieu inconnu']].filter(([k]) => k).map(([k, t]) => k + ' ' + t).join(', ');
    if (!res.plans.length) {
      box.innerHTML = `<div class="carte" id="pAucun"><h2>Aucun enchaînement possible</h2><p>${res.erreurs.includes('acceptees_incompatibles') ? 'Tes missions déjà acceptées ne peuvent pas être toutes enchaînées dans cette période avec ces contraintes (nuits, retour au domicile). Allonge la période, autorise plus de nuits ou décoche l’inclusion des missions acceptées.' : 'Essaie une période plus longue, plus de nuits ou des zones plus larges.'}</p><p class="doux">${res.candidates || 0} mission(s) utilisable(s)${ecartes ? ' · écartées : ' + esc(ecartes) : ''}.</p></div>`;
      return;
    }
    const duree = h => { const t = Math.round(h * 60); return t < 60 ? t + ' min' : Math.floor(t / 60) + ' h' + (t % 60 ? String(t % 60).padStart(2, '0') : ''); };
    const hm = t => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
    const domNom = (etat.reglages && etat.reglages.domicile_ville) || 'domicile';
    box.innerHTML = res.plans.map((pl, ip) => {
      let nuit = 0;
      const jours = PL.parJour(pl).map((j, ij, tous) => {
        const lignes = j.lignes.map(l => {
          if (l.type === 'depart') { const e0 = pl.etapes[0]; return bk('bkTr', '🏠 DÉPART', '<b>' + hm(l.t) + '</b> départ de ' + esc(domNom) + (e0.liaison.km >= 2 ? '<br>🚆 liaison ≈ ' + esc(e0.liaison.km) + ' km · ' + esc(duree(e0.liaison.heures)) + ' · ' + esc(euros(e0.liaison.cout)) : '')); }
          if (l.type === 'retour') return bk('bkTr', '🏠 RETOUR', '<b>' + hm(l.t) + '</b> retour à ' + esc(domNom) + (pl.retour.km >= 2 ? '<br>🚆 ≈ ' + esc(pl.retour.km) + ' km · ' + esc(duree(pl.retour.heures)) + ' · ' + esc(euros(pl.retour.cout)) : ''));
          const et = l.etape, m = et.mission, ie = pl.etapes.indexOf(et);
          const nlM = (pl.nuitsLiaison || []).find(x => x && x.cle === et.cle && x.matin);
          const lienPlan = nlM ? bk('bkTr', '🚆 LE MATIN', '<b>Domicile → ' + esc(m.from_city || '?') + '</b><br>≈ ' + esc(Math.round(nlM.matin.km)) + ' km · ' + esc(duree(nlM.matin.heures)) + ' · ' + esc(euros(nlM.matin.cout))) : (ie > 0 && et.liaison.km >= 2 && !(pl.nuitsLiaison || []).some(x => x && x.cle === et.cle)) ? bk('bkTr', '🚆 TRANSPORT', '<b>' + esc(et.depuis) + ' → ' + esc(m.from_city || '?') + '</b><br>≈ ' + esc(et.liaison.km) + ' km · ' + esc(duree(et.liaison.heures)) + ' · ' + esc(euros(et.liaison.cout)) + (et.attenteH ? ' · attente ' + esc(duree(et.attenteH)) : '')) : '';
          return lienPlan + `<button class="mission${clsPlat(m.platform)}" data-plan="${ip}" data-etape="${ie}"><div class="haut"><span><span class="etiq">${esc(PLATS[m.platform] || m.platform)}</span>${et.acceptee ? ' <span class="etiq ok">déjà acceptée</span>' : ''}</span><span><div class="prix">${m.fee != null ? esc(euros(m.fee)) : '—'}</div><div class="net">net ≈ ${esc(euros(et.net))}</div></span></div><div class="trajet">${trajetHtml(m)}</div><div class="meta">${agendaDateBlocks(m,{t:et.fin,estimee:et.finEstimee},et.debut)}</div></button>`;
        }).join('');
        const dort = ij < tous.length - 1 && nuit < pl.nuits ? `${(pl.nuitsLiaison || [])[nuit] && pl.nuitsLiaison[nuit].km >= 2 ? bk('bkTr', '🚆 EN SOIRÉE', '<b>' + esc(pl.nuitsLiaison[nuit].depuis) + ' → ' + esc(pl.nuitsLiaison[nuit].soir ? 'Domicile' : pl.lieuxNuits[nuit]) + '</b><br>≈ ' + esc(Math.round((pl.nuitsLiaison[nuit].soir || pl.nuitsLiaison[nuit]).km)) + ' km · ' + esc(duree((pl.nuitsLiaison[nuit].soir || pl.nuitsLiaison[nuit]).heures)) + ' · ' + esc(euros((pl.nuitsLiaison[nuit].soir || pl.nuitsLiaison[nuit]).cout))) : ''}<div class="bk bkC bkSuite nuit"><div class="bkt">🌙 NUIT</div>${(() => { const nd = (pl.nuitsDom || [])[nuit]; const vl = pl.lieuxNuits[nuit++]; return nd && nd.domicile ? 'Nuit à ton domicile' + (nd.km != null && nd.km >= nd.seuil * 0.6 ? ' <span class="doux">(≈ ' + esc(Math.round(nd.km)) + ' km par la route)</span>' : '') : 'Nuit à ' + esc(vl) + (nd && nd.km != null && nd.km < nd.seuil * 1.4 ? ' <span class="doux">(≈ ' + esc(Math.round(nd.km)) + ' km du domicile)</span>' : ''); })()}${pl.coutHotel > 0 ? ' (hôtel ≈ ' + esc(euros(pl.coutHotel / pl.nuits)) + ')' : ''}</div>` : '';
        return `<div class="jour">${esc(new Date(j.t).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' }))}</div>${lignes}${dort}`;
      }).join('');
      return `<div class="carte plan propC" id="plan${ip}"><div class="propBandeau">Proposition ${ip + 1}</div>
        <div class="resume">≈ ${esc(euros(pl.net))} net${pl.parHeure != null ? ' · ' + esc(euros(pl.parHeure)) + '/h' : ''} · ${pl.etapes.length} mission${pl.etapes.length > 1 ? 's' : ''} · ${pl.nuits ? pl.nuits + ' nuit' + (pl.nuits > 1 ? 's' : '') : 'sans nuit'}</div>
        <div class="bk bkC bkRen bilan"><div class="bkt">💶 BILAN</div>Prestations ${esc(euros(pl.prestations))} → net des missions ${esc(euros(pl.netMissions))} (cotisations et liaisons déduites)${pl.coutHotel > 0 ? ' − hôtel ' + esc(euros(pl.coutHotel)) : ''} − retour ${esc(euros(pl.retour.cout))} · ${esc(duree(pl.heures))} de travail et de trajets · ≈ ${esc(pl.liaisonKm)} km de liaisons</div>
        ${jours}</div>`;
    }).join('') + `<p class="doux">Estimation (distances à vol d’oiseau × 1,25, durées approximatives)${ecartes ? ' · écartées : ' + esc(ecartes) : ''}. Rien n’est réservé : prends chaque mission sur sa plateforme, en commençant par la plus proche.</p>`;
    for (const b of box.querySelectorAll('[data-plan]')) b.onclick = () => { const pl = res.plans[Number(b.dataset.plan)], i = Number(b.dataset.etape); detail(pl.etapes[i].mission, i > 0 ? G.coordonnees(pl.etapes[i - 1].mission, 'destination') : null); };
  }
  // V90 : alerte → sa mission (fiche avec « Faire le devis »).
  const missionDeAlerte = a => a && a.external_id ? etat.missions.find(m => m.platform === a.platform && String(m.external_id) === String(a.external_id) && (a.type === 'mission_acceptee' || a.type === 'mission_modifiee' || a.type === 'mission_annulee' ? m.kind === 'acceptee' : m.kind !== 'acceptee')) || null : null;
  function vueAlertes() {
    const l = seulesNouvelles(etat.alertes);
    $('ecran').innerHTML = (l.some(a => !a.lue) ? '<button id="toutLu" class="second" style="width:100%">Tout marquer comme lu</button>' : '') +
      (l.length ? l.map(a => `<div class="carte alerte${clsPlat(a.platform)}${a.lue ? '' : ' nonlue'}${missionDeAlerte(a) ? ' cliquable' : ''}" data-alerte="${esc(a.id)}"><span>${({ hausse_prix: '📈', mission_acceptee: '✅', mission_modifiee: '✏️', mission_annulee: '❌' })[a.type] || '🆕'}</span><div><div class="msg">${a.lue ? '' : '<span class="etiq nv pNouveau">NOUVEAU</span> '}${esc(a.message)}</div><div class="doux">${esc(fmtDate(a.created_at))}${a.lue ? ' · ✓ déjà lue' : ''}</div></div></div>`).join('')
        : '<div class="vide">Aucune alerte. Tu seras prévenu des nouvelles missions.</div>');
    // V142 : toucher une alerte (nouvelle mission…) la marque aussitôt comme lue : couleur atténuée, étiquette « NOUVEAU » retirée, compteur mis à jour, et enregistré sur le compte.
    const lireAlerte = (el, a) => {
      if (!a || a.lue) return; a.lue = true; el.classList.remove('nonlue'); const e = el.querySelector('.pNouveau'); if (e) e.remove();
      const d = el.querySelector('.doux'); if (d && !/déjà lue/.test(d.textContent)) d.textContent += ' · ✓ déjà lue';
      const nb = seulesNouvelles(etat.alertes).filter(x => !x.lue).length, bd = $('badge'); if (bd) { bd.hidden = !nb; bd.textContent = nb > 99 ? '99+' : nb; }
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
    const r = { statut: 'micro', taux_cotisations: 21.2, cout_km: 0, prix_minimum: 0, alertes_nouvelles: true, alertes_prix: true, domicile_ville: null, domicile_lat: null, domicile_lng: null, cout_transport_km: 0.12, vitesse_liaison: 60, marge_minutes: 60, rayon_retour_km: 60, attente_max_h: 24, carte_sncf: 'aucune', trottinette: false, region_prioritaire: '', ...(etat.reglages || {}) };
    $('ecran').innerHTML = `<div class="carte plusFiltres"><h2>Rentabilité</h2>
      <label for="rStatut">Statut</label><select id="rStatut"><option value="micro">Micro-entrepreneur</option><option value="autre">Autre statut</option></select>
      <label for="rTaux">Taux de cotisations (%)</label><input id="rTaux" type="number" step="0.1" min="0" max="60" inputmode="decimal">
      <p class="doux">Valeur de travail à vérifier selon ta situation : ce taux n’est pas une valeur légale fixe.</p>
      <label for="rKm">Coût à ta charge par km (€/km, 0 si remboursé)</label><input id="rKm" type="number" step="0.01" min="0" max="5" inputmode="decimal">
      <label for="rMin">Prix minimum pour être alerté (€)</label><input id="rMin" type="number" step="1" min="0" inputmode="numeric">
      <label><input id="rNv" type="checkbox" style="width:auto;min-height:0"> Alerte nouvelles missions</label>
      <h2 style="margin-top:16px">Approche, retours et liaisons</h2>
      <label for="rAdr">Adresse de ton domicile (numéro, rue, code postal, ville) : point de départ et de retour</label><input id="rAdr" autocomplete="street-address" placeholder="ex. 12 rue de la Gare 74000 Annecy">
      <p class="doux" id="rAdrEtat">Seule la VILLE est enregistrée avec tes réglages (sert à estimer l’approche et le retour, synchronisé entre tes appareils). Le numéro et la rue restent uniquement sur ce téléphone, jamais envoyés à notre serveur — ils servent juste à calculer des départs/retours plus précis, depuis ta porte. Seul le service public d’adresses (IGN / Géoplateforme) reçoit l’adresse complète pour la localiser.</p>
      <label for="rRegion">Ta région (relue en priorité sur DriiveMe)</label><select id="rRegion"><option value="">Aucune — rotation nationale normale (DriiveMe met jusqu’à ~8h à tout relire)</option>${Object.entries(G.REGIONS).map(([code, nom]) => `<option value="${code}">${esc(nom)}</option>`).join('')}</select>
      <p class="doux">DriiveMe relit toute la France en tournant département par département (~8h pour un tour complet) : en choisissant ta région, elle est relue en boucle toutes les ~30 min en plus de cette rotation normale, sans y toucher. Hiflow n’est pas concerné : il relit déjà toutes les régions à chaque passage.</p>
      <label for="rTr">Coût des transports de liaison (€/km : train, car, covoiturage)</label><input id="rTr" type="number" step="0.01" min="0" max="2" inputmode="decimal">
      <label for="rVit">Vitesse moyenne porte à porte de ces liaisons (km/h)</label><input id="rVit" type="number" step="1" min="10" max="300" inputmode="numeric">
      <label for="rMarge">Marge de sécurité entre deux missions (minutes)</label><input id="rMarge" type="number" step="5" min="0" max="600" inputmode="numeric">
      <label for="rRayon">Chercher les retours jusqu’à (km du lieu de livraison)</label><input id="rRayon" type="number" step="5" min="1" max="500" inputmode="numeric">
      <label for="rAtt">Attente maximale avant le retour (heures)</label><input id="rAtt" type="number" step="1" min="1" max="96" inputmode="numeric">
      <label for="rSncf">Carte de réduction SNCF</label><select id="rSncf">${Object.entries(CALC.CARTES_SNCF).map(([k, v]) => `<option value="${k}">${esc(v.nom)}</option>`).join('')}</select>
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
    $('rBus').checked = window.CP_BUS_ACTIF === true; $('rMarcheMax').value = lireLocal('cp_marche_max_km', 3); $('rTrotVit').value = lireLocal('cp_trot_vitesse_kmh', 15); $('rTrotMax').value = lireLocal('cp_trot_max_km', 8); $('rMargeCourte').checked = lireLocal('cp_marge_courte_gps', false) === true; $('rTransport').value = window.CP_TRANSPORT_CHOISI || 'general';
    { const a = lireLocal('cp_domicile_exact', null); $('rAdr').value = (a && a.texte) || r.domicile_ville || ''; if (a && a.texte) $('rAdrEtat').textContent = '✅ Adresse localisée (' + (a.precision === 'adresse' ? 'numéro exact' : 'rue') + ') : ' + a.libelle + '. Le numéro et la rue restent uniquement sur ce téléphone.'; } $('rTr').value = r.cout_transport_km; $('rVit').value = r.vitesse_liaison; $('rMarge').value = r.marge_minutes; $('rRayon').value = r.rayon_retour_km; $('rAtt').value = r.attente_max_h; $('rSncf').value = r.carte_sncf || 'aucune'; $('rTrot').checked = r.trottinette === true;
    $('rOk').onclick = async () => {
      const v = { statut: $('rStatut').value, taux_cotisations: Number($('rTaux').value), cout_km: Number($('rKm').value), prix_minimum: Number($('rMin').value), alertes_nouvelles: $('rNv').checked, alertes_prix: false,
        cout_transport_km: Number($('rTr').value), vitesse_liaison: Number($('rVit').value), marge_minutes: Math.round(Number($('rMarge').value)), rayon_retour_km: Math.round(Number($('rRayon').value)), attente_max_h: Math.round(Number($('rAtt').value)), carte_sncf: $('rSncf').value, trottinette: $('rTrot').checked,
        region_prioritaire: $('rRegion').value || null };
      if (!(v.taux_cotisations >= 0 && v.taux_cotisations <= 60) || !(v.cout_km >= 0 && v.cout_km <= 5) || !(v.prix_minimum >= 0)) return toast('Valeurs hors limites');
      if (!(v.cout_transport_km >= 0 && v.cout_transport_km <= 2) || !(v.vitesse_liaison >= 10 && v.vitesse_liaison <= 300) || !(v.marge_minutes >= 0 && v.marge_minutes <= 600) || !(v.rayon_retour_km >= 1 && v.rayon_retour_km <= 500) || !(v.attente_max_h >= 1 && v.attente_max_h <= 96)) return toast('Valeurs de liaison hors limites');
      { const t = $('rAdr').value.trim();
        if (!t) { Object.assign(v, { domicile_ville: null, domicile_lat: null, domicile_lng: null }); ecrireLocal('cp_domicile_exact', null); }
        else {
          const ancien = lireLocal('cp_domicile_exact', null);
          if (!(ancien && ancien.texte === t)) {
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
            ecrireLocal('cp_domicile_exact', precis ? { texte: t, lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lng * 1e5) / 1e5, libelle: pr.label, precision: pr.type } : null);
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
  function blocRetours(m) {
    const acceptees = planningMissions().filter(x => x.kind === 'acceptee');
    const res = RT.retours(missionForPlanning(m), etat.missions.filter(estDisponible), etat.reglages, { acceptees: m.kind === 'acceptee' ? acceptees : acceptees.concat([m]) });
    // V223 : une mission « à la suite » doit pouvoir démarrer le MÊME JOUR que la fin de la mission précédente ; les jours suivants relèvent du Planning sur plusieurs jours
    const jP = ms => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' }).format(new Date(ms));
    const jSrc = (res.finSource && res.finSource.t) ? jP(res.finSource.t) : (Number.isFinite(Date.parse(m.delivery_end || m.delivery_start || '')) ? jP(Date.parse(m.delivery_end || m.delivery_start)) : '');
    const jMis = z => { const q = Date.parse(z.pickup_start || z.pickup_end || z.delivery_start || ''); return Number.isFinite(q) ? jP(q) : ''; };
    const memeJour = (r0, x) => { if (!jSrc) return true; if (x.arrivee != null && jP(x.arrivee) !== jSrc) return false; const jm = jMis(x.mission || {}); return jm ? jm === jSrc : x.arrivee != null; };   // V231 : sans preuve du même jour -> retiré (étapes 2 et 3 comprises) ; le reste va dans Planning sur plusieurs jours
    res.compatibles = res.compatibles.filter(x => memeJour(res, x));
    res.dateInconnue = jSrc ? [] : (res.dateInconnue || []);   // V231 : sans horaire on ne peut pas prouver que c'est le même jour -> on les retire
    detail.retours = res.compatibles.concat(res.dateInconnue);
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
    if (res.raison === 'lieu_arrivee_inconnu') return '<div class="carte" id="retours"><h2>🔁 Retours possibles</h2><p class="doux">Lieu d’arrivée non localisable : recherche impossible.</p></div>';
    // V159 : chaînage — pour chaque retour proposé, les suites possibles après lui (2 niveaux), avec distance et durée de liaison.
    const dispoR = etat.missions.filter(estDisponible);
    const suites = (src, deja, prof) => {
      if (prof > 2) return [];
      let r2; try { r2 = RT.retours(src, dispoR, etat.reglages, { acceptees: acceptees.concat(deja) }); } catch (_) { return []; }
      return r2.compatibles.filter(z => memeJour(r2, z) && !deja.some(d => RT.cle(d) === RT.cle(z.mission))).slice(0, 2).map(z => ({ x: z, src, suite: suites(z.mission, deja.concat([z.mission]), prof + 1) }));
    };
    // V179 : étiquettes titrées, sections encadrées (Quand / Transport / Rentabilité), une carte par suggestion.
    const ICO = { covoiturage: '🚗', bus: '🚌', train: '🚆', taxi: '🚕' };
    const ligne = (l, v, c) => '<div class="rd' + (c ? ' ' + c : '') + '"><span>' + l + '</span><b>' + v + '</b></div>';
    const puces = (x, c, p) => {
      const lia = x.liaison, rr = x.rentabilite, ic = ICO[lia.mode] || '🚆';
      const tr = bk('bkTr', ic + ' TRANSPORT POUR Y ALLER', ligne('Moyen', esc(lia.mode || 'liaison')) + ligne('De → À', esc(p.to_city || 'arrivée') + ' → ' + esc(c.from_city || 'départ')) + ligne('Distance', '≈ ' + esc(lia.km) + ' km') + ligne('Durée', esc(duree(lia.heures))) + ligne('Coût', esc(euros(lia.cout))));
      const n = [];
      if (rr && rr.connu) { n.push(ligne('Net', '≈ ' + esc(euros(rr.net)), 'gras')); if (rr.parHeure) n.push(ligne('Par heure', esc(euros(rr.parHeure)) + '/h')); } else n.push(ligne('Net', 'prix inconnu'));
      if (x.rapprocheKm != null) n.push(Math.abs(x.rapprocheKm) < 1 ? ligne('Position', 'même distance de chez toi') : x.rapprocheKm > 0 ? ligne('Position', 'te rapproche de ≈ ' + esc(x.rapprocheKm) + ' km', 'ok') : ligne('Position', 't’éloigne de ≈ ' + esc(-x.rapprocheKm) + ' km', 'ko'));
      // Les liaisons proposées ici sont estimées : masquer net et rentabilité.
      return tr;
    };
    const quand = (c, z) => bkDates(c, arriveeTxt(c)) + (z.attenteH ? bk('bkTr', '⏱ ATTENTE', '≈ ' + esc(duree(z.attenteH))) : '');
    const tete = c => '<div class="haut"><span><span class="etiq">' + esc(PLATS[c.platform] || c.platform) + '</span></span><span><div class="prix">' + (c.fee != null ? esc(euros(c.fee)) : '?') + '</div></span></div><div class="trajet">' + trajetHtml(c) + '</div>';
    const suiteHtml = (s, prof) => { const z = s.x, c = z.mission, p = s.src; return '<div class="retour retourSuite' + clsPlat(c.platform) + '" style="margin-left:' + (prof * 8) + 'px"><div class="suiteT2">↪ ÉTAPE ' + (prof + 1) + ' : MISSION POSSIBLE ENSUITE</div>' + tete(c) + quand(c, z) + puces(z, c, p) + '</div>' + s.suite.map(u => suiteHtml(u, prof + 1)).join(''); };
    const chaine = (x, c, i) => (i < 4 && x.statut === 'compatible') ? suites(c, [m, c], 1).map(s => suiteHtml(s, 1)).join('') : '';
    const dernLiens = (() => { let k = -1; res.compatibles.slice(0, 6).forEach((z, q) => { if (z.liaison && z.liaison.km >= 2) k = q; }); return k; })();   // V211 : sites de transport une seule fois, sous la dernière étiquette
    // V271 : logo W et bandeau « Devis envoyé » aussi sur les cartes Retour / Suite possible
    const devisProp = c => (c && c.fees && c.fees.devis_numero && c.kind !== 'acceptee' && c.fees.devis_accepte !== 1) ? '<div style="background:#ffe8a3;color:#222;border-radius:8px;padding:4px 8px;margin:4px 0;font-weight:600">📝 Devis envoyé</div>' : '';
    const item = (x, i) => { const c = x.mission; return '<div class="retourBloc"><button class="retour' + clsPlat(c.platform) + '" data-retour="' + i + '">' + (x.sug ? bk('bkSuite', '↪ SUITE PROPOSÉE PAR DRIIVEME', 'Cette mission figure dans les suites de la fiche DriiveMe' + (x.horsCriteres ? ' (hors des critères de l’application : distance, jour ou délai).' : '.')) : '') + plaqueW(c) + tete(c) + '<div class="verifLigne"><span class="verif">' + esc(verifPast(c)) + '</span></div>' + devisProp(c) + quand(c, x) + puces(x, c, m) + (x.estimations.length ? bk('bkTr', 'ESTIMATION', esc(x.estimations.join(', '))) : '') + '</button>' + (i === dernLiens && x.liaison && x.liaison.km >= 2 ? liensTransports(m.to_city, m.to_department, c.from_city, c.from_department, 'r|' + (m.id || m.external_id) + '|' + (c.id || c.external_id)) : '') + chaine(x, c, i) + '</div>'; };
    const dP = Date.parse(m.pickup_start || ''), dF = Date.parse(m.delivery_end || m.delivery_start || ''), multi = Number.isFinite(dP) && Number.isFinite(dF) && new Date(dP).toDateString() !== new Date(dF).toDateString();
    const n = res.compatibles.length, r = etat.reglages || {};
    const ecartes = [[res.autreJour, 'un autre jour'], [res.tropTot, 'partent trop tôt'], [res.conflits, 'chevauchent ton agenda'], [res.horsZone, 'trop loin'], [res.tropTard, 'attente trop longue'], [res.passees, 'déjà passées']].filter(([k]) => k).map(([k, t]) => k + ' ' + t).join(', ');
    return `<div class="carte" id="retours">
      <p class="doux">Départ à moins de ${esc(r.rayon_retour_km ?? 60)} km de ${esc(m.to_city ? lieu(m, 'destination') : 'l’arrivée')}, même jour que l’arrivée, moyen de transport le moins cher qui arrive à temps (covoiturage, bus, train…, estimations), marge de sécurité ${esc(r.marge_minutes ?? 60)} min${res.finSource && res.finSource.estimee ? ', heure de livraison estimée' : ''}. Toutes plateformes.</p>
      ${(n || extras.length) ? (() => { const L = res.compatibles.slice(0, 6).map((x, i) => [x, i]).concat(extras.map((x, k) => [x, baseIdx + k])), prox = L.filter(([x]) => estProche(x)), suite = L.filter(([x]) => !estProche(x)), T = s => '<h2>' + s + '</h2>'; return (prox.length ? T('Retour possible vers le domicile') + prox.map(([x, i]) => item(x, i)).join('') : '') + (suite.length ? T('Mission à la suite possible') + suite.map(([x, i]) => item(x, i)).join('') : ''); })() : '<p>Aucun retour compatible pour l’instant.</p>'}
      ${res.dateInconnue.length ? `<p class="doux">À vérifier (horaire non fourni) :</p>${res.dateInconnue.slice(0, 3).map((x, i) => item(x, n + i)).join('')}` : ''}
      ${ecartes ? `<p class="doux">Écartées : ${esc(ecartes)}.</p>` : ''}
      <p class="doux">Rien n’est réservé : ouvre la mission sur sa plateforme pour la prendre.</p></div>`;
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
  // V212 : rentabilité en bloc : prestation, transport (approche, retour), cotisations en gras ; net et par heure en vert (rentable) ou rouge.
  function blocRenta(m, r, frais, dv, depuis) {
    // Le calcul actuel utilise des coûts kilométriques estimés, pas des billets vérifiés.
    // Aucun résultat de rentabilité n'est affiché avant raccordement des prix réels
    // de tous les transports nécessaires (approche, jonction et retour).
    return '';
    if (!r.connu) return bk('bkRen', 'RENTABILITÉ', '<div class="doux">Prix non connu.</div>');
    const ph = r.parHeure, ok = r.net > 0 && (!ph || ph >= 15);
    const row = (x, y, c) => '<div class="rd' + (c ? ' ' + c : '') + '"><span>' + x + '</span><span>' + y + '</span></div>';
    const L = [];
    if (dv) L.push('<div class="petit">📄 Montants de ton devis Hiflow n° ' + esc(dv.n) + ' (' + (dv.accepte ? 'accepté' : 'envoyé, en attente') + ')' + (dv.total != null ? ' — total ' + esc(euros(dv.total)) : '') + '</div>');
    L.push(row('Prestation', esc(euros(r.prestation)), 'gras'));
    if (frais.length) { L.push(row(dv ? '+ Frais remboursés (devis)' : '+ Remboursements prévus', esc(frais.map(([k, v]) => (FRAIS[k.toLowerCase()] || k) + ' ' + euros(v)).join(' · ')))); L.push(row('− Frais avancés (remboursés après)', '− ' + esc(euros(r.fraisAvances)))); }
    if (m.kind === 'acceptee' && m.platform === 'Hiflow' && !dv) L.push(row('Frais du devis Hiflow', '<span class="doux">montant du devis non lu</span>'));
    if (r.peageCharge > 0) L.push(row('− Péage à ta charge (non remboursé)', '− ' + esc(euros(r.peageCharge)))); else if (r.peageAbsent && m.kind === 'acceptee') L.push(row('Péage (non remboursé)', '<span class="doux">à renseigner</span>'));
    L.push(r.coutTransport ? (r.transportRembourse ? row('Transport', '≈ ' + esc(euros(r.coutTransport)) + ' <span class="petit">avancé puis remboursé par Hiflow</span>', 'gras') : row('Transport à ta charge', '− ' + esc(euros(r.transportNonCouvert)), 'gras')) : row('Transport', '<span class="doux">inconnu</span>', 'gras'));
    L.push(row('↳ Approche' + (depuis ? ' depuis la livraison précédente' : ' depuis ton domicile'), r.approche ? (r.approche.mode ? esc(r.approche.mode) + ' ' : '') + '≈ ' + esc(r.approche.km) + ' km · ' + esc(duree(r.approche.heures)) + ' · ' + esc(euros(r.approche.cout)) : '<span class="doux">inconnue — renseigne ta ville dans Réglages</span>', 'sub'));
    L.push(row('↳ Retour à ton domicile', r.retour ? '≈ ' + esc(r.retour.km) + ' km · ' + esc(duree(r.retour.heures)) + ' · ' + esc(euros(r.retour.cout)) : '<span class="doux">inconnu</span>', 'sub'));
    if (r.rembTransport && r.coutTransport) L.push(row('↳ Couvert par le remboursement prévu', esc(euros(Math.min(r.rembTransport, r.coutTransport))), 'sub'));
    L.push(row('Cotisations (' + String(r.taux).replace('.', ',') + ' %)', '− ' + esc(euros(r.cotisations)), 'gras'));
    L.push(row('Net estimé', esc(euros(r.net)), 'gras gros ' + (ok ? 'ok' : 'ko')));
    L.push(row('Par heure', ph ? esc(euros(ph)) + '/h <span class="petit">(' + esc(duree(r.heures)) + (r.liaisonsConnues ? ', approche et retour compris' : ', hors liaisons inconnues') + ')</span>' : 'durée inconnue', 'gras ' + (ph ? (ph >= 15 ? 'ok' : 'ko') : (ok ? 'ok' : 'ko'))));
    L.push('<div class="petit" style="margin-top:4px">Vert : rentable (net positif et au moins 15 €/h). Rouge : non rentable. Estimation' + (r.dureeEstimee && r.heuresMission ? ', durée de conduite estimée d’après la distance' : '') + ' · distances à vol d’oiseau × 1,25 · cotisations sur la prestation seule.</div>');
    return bk('bkRen ' + (ok ? 'bkRenOk' : 'bkRenKo'), 'RENTABILITÉ', L.join(''));
  }
  function detail(m, depuis) {
    if (!m) return;
    stopGTFSTransports();
    const r = renta(m, depuis);
    const itin = a => a ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(a)}` : '';
    const frais = window.CPCalc.fraisRembourses(m);
    const dv = m.fees && m.fees.devis_numero ? { n: m.fees.devis_numero, total: m.fees.devis_total, accepte: m.fees.devis_accepte === 1 } : null;   // V95 : montants du devis Hiflow
    const lien = m.detail_url && /^https:\/\//.test(m.detail_url) ? m.detail_url : LIENS[m.platform];
    const ligne = (a, b) => { const t = String(a); const c = /^= /.test(t) ? 'net' : /^Rentabilit/.test(t) ? 'horaire' : /^[−-] /.test(t) ? 'neg' : /^(Prestation|\+)/.test(t) ? 'pos' : ''; return `<tr${c ? ' class="r-' + c + '"' : ''}><td>${esc(a)}</td><td>${b}</td></tr>`; };   // V146 : rangées colorées dans « Rentabilité estimée »
    $('feuilleContenu').innerHTML = `<div class="doux"><span class="etiq">${esc(PLATS[m.platform])}</span> <span class="verif">${esc(verifPast(m))}</span> n° ${esc(m.external_id)}${m.validation === 'non_validee' ? ' · lecture non validée : vérifie sur le site' : ''}${verifFiche(m) ? '<br>🕒 ' + esc(verifFiche(m)) : ''}</div>
      <h2 id="feuilleTitre" class="trajet" style="font-size:20px">${esc(trajet(m))}</h2>
      ${devisAccepte(m) ? '<div style="background:#c9f2cf;color:#173;border-radius:8px;padding:6px 10px;margin:6px 0;font-weight:600">✅ Devis accepté</div>' : dv && !dv.accepte && m.kind !== 'acceptee' ? `<div style="background:#ffe8a3;color:#222;border-radius:8px;padding:6px 10px;margin:6px 0;font-weight:600">📝 Devis envoyé · n° ${esc(dv.n)} (envoyé, en attente)${dv.total != null ? ' · total ' + esc(euros(dv.total)) : ''}</div>` : ''}
      ${m.kind === 'acceptee' && m.status !== 'annulee' ? '<button id="btnRetirer" class="second" type="button">Masquer de l’Agenda</button>' : ''}
      ${lienDevis(m) ? `<a href="${esc(lienAppliHiflow() || lienDevis(m))}"${lienAppliHiflow() ? '' : ' target="_blank" rel="noopener"'} id="lienDevis" data-numero="${esc(m.external_id)}"><button style="width:100%;margin:4px 0 2px">📱 Faire le devis dans l’application Hiflow</button></a><p class="doux" style="margin:0 0 8px">Mission n° <b>${esc(m.external_id)}</b> (copié en touchant le bouton) · ${esc(trajet(m))}</p>` : ''}
      ${m.kind === 'acceptee' ? agendaDateBlocks(m) : bkDates(m, arriveeTxt(m))}
      ${vehHtml(m)}${repriseHtml(m)}${compHtml(m)}
      ${blocKm(m, false)}
      <button id="btnVol" class="btnVert" type="button" aria-label="Visualisation trajet voiture">🚗 Visualisation trajet voiture</button>
      <button id="btnTransportsMission" class="second" type="button" style="width:100%;margin-top:8px;background:#cdeaff;color:#123d72;border:1px solid #70b7eb;font-weight:600" aria-label="Visualisation des transports aller, jonction mission et retour">🚌 Visualisation des transports<span style="display:block;font-size:.9em;font-weight:500;margin-top:3px">Aller / Jonction mission / Retour</span></button>
      ${bk('bkLieu', 'LIEUX', `<div>📍 <b>Départ</b> : ${esc(adresse(m, 'origin'))}</div><div id="gpsO">${mentionGps(m, 'origin')}</div>${(m.origin_address || m.from_city) ? `<a href="${esc(itin(adrNet(m.origin_address) || m.from_city + (G.departementMission(m, 'origin') ? ' ' + G.departementMission(m, 'origin') : '')))}" target="_blank" rel="noopener">Itinéraire vers le départ${m.origin_address ? '' : ' (ville)'}</a>` : ''}<div style="margin-top:8px">🏁 <b>Arrivée</b> : ${esc(adresse(m, 'destination'))}</div><div id="gpsD">${mentionGps(m, 'destination')}</div>${(m.destination_address || m.to_city) ? `<a href="${esc(itin(adrNet(m.destination_address) || m.to_city + (G.departementMission(m, 'destination') ? ' ' + G.departementMission(m, 'destination') : '')))}" target="_blank" rel="noopener">Itinéraire vers l’arrivée${m.destination_address ? '' : ' (ville)'}</a>` : ''}`)}
      ${mailBloc(m)}
      ${blocRenta(m, r, frais, dv, depuis)}
      ${m.kind === 'acceptee' ? blocHistorique(m) : ''}
      ${m.status === 'annulee' || m.status === 'terminee' || (m.kind === 'acceptee' && missionPassee(m)) ? '' : blocRetours(m)}
      ${m.vehicle && /[ée]lectri|\bev\b|\bbev\b/i.test(String(m.vehicle.energy || '')) ? `<div class="carte"><b>🔌 Véhicule électrique : calculer la charge</b><p class="doux" style="margin:4px 0">Le prix et le temps de charge dépendent de la voiture, de la borne et de l’itinéraire : ces sites les calculent (l’appli ne les connaît pas).</p><span class="liensTr"><a href="https://abetterrouteplanner.com/">⚡ A Better Routeplanner</a><a href="https://fr.chargemap.com/">🗺️ Chargemap (bornes et prix)</a>${(m.origin_address || m.from_city) && (m.destination_address || m.to_city) ? `<a href="${esc('https://www.google.com/maps/dir/?api=1&origin=' + encodeURIComponent(m.origin_address || m.from_city + ' ' + (m.from_department || '')) + '&destination=' + encodeURIComponent(m.destination_address || m.to_city + ' ' + (m.to_department || '')))}">📍 Itinéraire Google Maps</a>` : ''}</span></div>` : ''}
      ${(m.price_history || []).length ? bk('bkKm', 'PRIX', 'Premier prix : <b>' + esc(euros(m.price_history[0].de)) + '</b> · dernier prix : <b>' + esc(euros(m.price_history[m.price_history.length - 1].a)) + '</b>') : ''}
      ${m.platform === 'Hiflow' && lienAppliHiflow() ? `<a href="${esc(lienAppliHiflow())}" class="lienAppli" data-numero="${esc(m.external_id)}"><button style="width:100%;margin-top:6px">📱 Ouvrir l’application Hiflow</button></a>` : (lienAppliAutre(m.platform, lien) ? `<a href="${esc(lienAppliAutre(m.platform, lien))}"><button style="width:100%;margin-top:6px">📱 Ouvrir l’application ${esc(PLATS[m.platform])}</button></a>` : `<a href="${esc(lien)}" target="_blank" rel="noopener"><button style="width:100%;margin-top:6px">Ouvrir sur ${esc(PLATS[m.platform])}</button></a>`)}`;
    for (const a of document.querySelectorAll('#feuilleContenu [data-numero]')) a.addEventListener('click', () => { try { navigator.clipboard && navigator.clipboard.writeText(a.dataset.numero).then(() => toast('N° ' + a.dataset.numero + ' copié : colle-le dans la recherche de l’application Hiflow'), () => {}); } catch (_) {} });
    for (const b of document.querySelectorAll('#feuilleContenu [data-suite]')) b.addEventListener('click', () => { const z = etat.missions.find(x => x.platform === m.platform && String(x.external_id) === b.dataset.suite); if (z) detail(z); });
    $('feuille').hidden = false; $('feuille').querySelector('.feuilleBoite').scrollTop = 0;
    const suivants = detail.retours || [], dest = G.coordonnees(m, 'destination');
    for (const b of document.querySelectorAll('[data-retour]')) b.onclick = () => detail(suivants[Number(b.dataset.retour)].mission, dest);
    { const bv = $('btnVol'); if (bv) bv.onclick = () => { try { const g = document.querySelector('[data-rmode="voiture"]'); if (g) { g.scrollIntoView({ block: 'center' }); g.click(); return; } } catch (_) {} popupVol(m); }; }
    { const bt = $('btnTransportsMission'); if (bt) bt.onclick = () => {
      const existing = $('cpTransportMissionDetails');
      if (existing) {
        if (!existing.hidden) {
          existing.scrollIntoView({behavior:'smooth',block:'start'});
          return;
        }
        stopGTFSTransports();
        existing.remove();
      }
      const panel = document.createElement('section');
      panel.id = 'cpTransportMissionDetails';
      panel.className = 'bk bkC bkTr';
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
      bt.insertAdjacentElement('afterend', panel);
      bt.setAttribute('aria-controls', panel.id);
      bt.setAttribute('aria-expanded', 'true');
      try {
      // Use the same confirmed Hiflow schedule as the mission header; read only.
      const timing = missionTiming(m);
      const transportPickup = timing.pickup;
      const transportPlanKey = timing.key;
      const transportPlannedReturn = timing.planned;
      const transportFinish = RT.fin(missionForPlanning(m));
      const transportDelivery = transportPlannedReturn ||
        (transportFinish ? new Date(transportFinish.t).toISOString() : null);
      const home = etat.reglages && (etat.reglages.domicile_adresse ||
        etat.reglages.adresse_domicile || etat.reglages.domicile_ville);
      const locationText = (address, city, department) => {
        const a = String(address || '').trim(), c = String(city || '').trim();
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
          '<a href="https://www.blablacar.fr/bus" target="_blank" rel="noopener noreferrer">🚌 BlaBlaCar Bus</a>';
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
      const next = Number.isFinite(endTime) ? planningMissions()
        .filter(x => x && RT.cle(x) !== RT.cle(m) && (x.kind === 'acceptee' || x.status === 'acceptee') &&
          !['annulee', 'cancelled', 'canceled', 'refusee'].includes(String(x.status || '').toLowerCase()) &&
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
      // Une heure de prise en charge affichée est la cible du transport, pas la fin de livraison moins la durée voiture.
      // Seule une véritable fenêtre de prise en charge multi-jours peut ouvrir d'autres jours de recherche.
      // Un retard justifié reste traité exclusivement par la relance explicite après correspondance manquée.
      const pickupEndIso = null;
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
      // Suivi GPS : à l'arrivée détectée, puis toutes les 5 min, les transports sont recalculés à partir de l'heure réelle (les départs passés disparaissent).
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
        // Mission en cours (de 2 h avant la prise en charge jusqu'à 6 h après la livraison prévue) ou arrivée détectée : le parcours est actualisé toutes les 5 min (trajet aller, jonction, retour).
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
            }, 5 * 60000);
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
      refreshTransport.onclick = reopenTransport;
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
      const transportDestinations={},legacySources={};
      const livePositions={};
      const livePositionFor=label=>livePositions[label.split('@')[0]];
      for(const [key,label,route] of [['Aller','01 · Aller',home+' → '+from],['Jonction','02 · Jonction · Mission suivante',next?to+' → '+nextOrigin:'Aucune prochaine mission prévue'],['Retour','03 · Retour',to+' → '+home]]){
        const section=document.createElement('section');section.className='cp-transport-direction';section.dataset.transportDirection=key;
        const heading=document.createElement('h3');heading.textContent=label;
        const path=document.createElement('p');path.className='cp-transport-route';path.textContent=route;
        section.append(heading,path);transportDestinations[key]=section;panel.appendChild(section);
        const refreshDirection=document.createElement('button');
        refreshDirection.type='button';refreshDirection.className='second cp-transport-refresh';
        refreshDirection.textContent='🔄 Actualiser '+key;
        refreshDirection.setAttribute('aria-label','Actualiser uniquement le trajet '+key);
        refreshDirection.onclick=async()=>{
          if(!panel.isConnected)return;
          if(key==='Jonction'&&!next)return;
          const tracked=key==='Retour'?null:missionEnCours();
          const inProgress=key!=='Retour'&&m.kind==='acceptee'&&(window.CPAgenda.etat(missionForPlanning(m),Date.now())==='en_cours'||
            (tracked&&missionTiming(tracked).key===transportMissionKey));
          // Avant la livraison, le retour est une prévision depuis le lieu de livraison.
          // GPS uniquement pour la mission acceptée pendant sa fenêtre de livraison,
          // ou après une arrivée réellement détectée le même jour (trajet retour).
          const now=Date.now(), currentTiming=missionTiming(m);
          const deliveryBegin=deliveryStartFloor ?? Date.parse(deliveryDate||'');
          const deliveryLimit=Date.parse(currentTiming.deadline||deliveryDate||'');
          const detectedAt=Date.parse(arriveeGps(currentTiming.key)?.arrivee||'');
          const sameDay=(a,b)=>Number.isFinite(a)&&new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris'}).format(a)===new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris'}).format(b);
          const returnLive=key==='Retour'&&m.kind==='acceptee'&&!/^(annulee|cancelled|canceled)$/i.test(String(m.status||''))&&(
            (Number.isFinite(deliveryBegin)&&Number.isFinite(deliveryLimit)&&now>=deliveryBegin&&now<=deliveryLimit)||
            (Number.isFinite(detectedAt)&&now>=detectedAt&&sameDay(detectedAt,now)));
          if(key==='Retour'&&!returnLive){
            delete livePositions.Retour;
            path.textContent=to+' → '+home;
          }
          if(returnLive||inProgress){
            refreshDirection.disabled=true;
            // Ne supprimer les horaires précédents qu'après obtention d'un GPS valide.
            path.textContent='Recherche du GPS actuel…';
            try{
              const coords=await new Promise((resolve,reject)=>{
                if(!navigator.geolocation){reject(new Error('GPS indisponible'));return;}
                navigator.geolocation.getCurrentPosition(position=>resolve(position.coords),reject,
                  {enableHighAccuracy:true,maximumAge:15000,timeout:15000});
              });
              const lat=Number(coords.latitude),lon=Number(coords.longitude),accuracy=Number(coords.accuracy);
              if(!Number.isFinite(lat)||!Number.isFinite(lon)||!Number.isFinite(accuracy)||accuracy>150||
                 Math.abs(lat)>90||Math.abs(lon)>180||(lat===0&&lon===0))throw Error('GPS imprécis');
              const position=await origineTransportManque(lat,lon);
              if(!panel.isConnected||$('feuille').hidden)return;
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
              path.textContent=position.address+' → '+{Aller:from,Jonction:nextOrigin,Retour:home}[key];
            }catch(_){
              path.textContent=(key==='Retour'?to+' → '+home:'Trajet précédent')+' · GPS indisponible ou imprécis ; horaires précédents conservés.';
              if(key!=='Retour')return;
              // Sans GPS, conserver/rechercher le retour prévu depuis la livraison.
              delete livePositions.Retour;
            }finally{refreshDirection.disabled=false;}
          }
          bt.dataset.transportRefreshAt=String(Date.now());
          bt.dataset.transportRefreshLabel=key;
          panel.cpRefreshStarted=false;
          startTransportHub(false,key);
        };
        section.appendChild(refreshDirection);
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
          if(point?.label&&['housenumber','street'].includes(point.type)){
            address='À proximité : '+point.label;city=point.city||'';
          }
        }catch(_){}
        return {lat,lon,address,city};
      };
      const requestLiveReroute=()=>{
        if(liveRerouteRunning||liveReroutePosition||!panel.isConnected)return;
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
        missed.textContent='Train raté · chercher le suivant';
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
      const dDay0=(dPlan&&deliveryStartFloor!==null&&parisServiceDay(new Date(deliveryStartFloor).toISOString())<dPlan?parisServiceDay(new Date(deliveryStartFloor).toISOString()):dPlan),dDay1=parisServiceDay(origT.delivery_end)||dPlan;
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

      }
      // Ordre d'affichage : Aller, Jonction, Retour (les sections de jours supplémentaires ne passent plus en dessous).
      {const rank=k=>k.startsWith('Aller')?0:k.startsWith('Jonction')?1:2;
        Object.keys(transportDestinations).sort((a,b)=>rank(a)-rank(b)||a.localeCompare(b)).forEach(k=>panel.appendChild(transportDestinations[k]));}
      const transportMissionKey=missionTiming(m).key;
      bt.dataset.transportMissionKey=transportMissionKey;
      const transportAccountKey=transportCacheKey();
      const transportMemoryKey=transportAccountKey+'|'+transportMissionKey;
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
        const selectDay=day=>{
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
          startDayLabels(day);
          renderPending();
          if(bt.cpRefreshHub)bt.cpRefreshHub();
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
        {const today=parisServiceDay(new Date().toISOString());selectDay((missedAt&&transportDays.Jonction)||availableTransportDays.find(d=>d===transportSelectedDays.get(transportMemoryKey))||availableTransportDays.find(d=>d>=today)||transportDays.Aller||availableTransportDays[0]);}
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
      const pointInsertion=label=>{const sec=transportDestinations[label];if(!sec)return null;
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
            Hub.render(host,view);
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
        window.CPPh?.('transports:ouverture');
        const Hub=window.CPTransportHub;
        if(!Hub||!panel.isConnected)return;
        // Communes absentes de la table intégrée (Archamps, Viviers-du-Lac…) : sans point GPS le moteur refuse de chercher
        // (« adresse GPS manquante »). On interroge d'abord le service officiel d'adresses (déjà utilisé ailleurs dans
        // l'application, géocodage au besoin), puis on relance une seule fois. Rien n'est inventé : sans résultat, le comportement reste identique.
        const missionKey=transportMissionKey,cacheKey=transportAccountKey,memoryKey=transportMemoryKey;
        const stored=transportViewCache.get(memoryKey)||(cacheKey?lireLocal(cacheKey,{})[missionKey]:null);
        const refresh=!!bt.dataset.transportRefreshAt&&!panel.cpRefreshStarted;
        const refreshLabel=refresh?(bt.dataset.transportRefreshLabel||null):null;
        const convoyage=lireLocal(SUIVI_CONVOYAGE_KEY,{})[missionKey];
        const apresPriseEnCharge=m.status==='terminee'||!!arriveeGps(missionKey)||convoyage?.status==='en_route';
        const prochainTrajet=next?'Jonction':'Retour';
        const autoLabel=liveDelayPlan?(next?'Jonction décalée':'Retour décalé'):apresPriseEnCharge?prochainTrajet:'Aller';
        const scope=onlyJonction?'Jonction':onlyLabel||refreshLabel||(refresh?'':autoLabel);
        const individual=!!(onlyLabel||refreshLabel);
        const searchKey=memoryKey+'|'+(individual?'manuel:'+scope:'automatique');
        // Afficher le dernier résultat connu avant même le géocodage et le recalcul.
        for(const [label,view] of Object.entries(stored?.views||{})){
          if(livePositionFor(label))continue;
          // Coordinates are not yet resolved for this search: defer cached previews until task validation.
          if(!transportDestinations[label]||!view?.done||!view.total||hubHosts[label]?.isConnected)continue;
          // Do not display unvalidated stored results before the current tasks are built.
          continue;
        }
        renderPending();
        if(!onlyJonction&&!(panel.cpGeoTried ||= new Set()).has(scope)){
          const endpoints=scope==='Aller'?[[m,'origin']]:scope.startsWith('Jonction')?(livePositions.Jonction?[[next,'origin']]:[[m,'destination'],[next,'origin']]):scope.startsWith('Retour')?(livePositions.Retour?[]:[[m,'destination']]):[[m,'origin'],[m,'destination'],[next,'origin']];
          const manque=endpoints.filter(([mm,cote])=>{
            if(!mm)return false;const c=G.coordonnees(mm,cote);
            // Adresse de rue connue mais seul le centre de la commune est disponible (ex. « 25 route de la Salle, Annecy ») : chercher le vrai point.
            const rue=G.adresseDe(mm,cote).a;
            const cle=G.cleAdresse(mm,cote),cache=G.POINTS[cle];
            const centre=c&&c.precision==='gps'&&G.centreCommune&&G.centreCommune(mm,cote,Number(c.lat),Number(c.lng));
            return !c||c.precision==='departement'||(rue.length>3&&!!cle&&(!cache||cache.precision==='ville')&&(c.precision==='ville'||c.precision==='gps'||centre));});
          if(manque.length){
            panel.cpGeoTried.add(scope);
            for(const [label,section] of Object.entries(transportDestinations))if(!section.hidden&&(!scope||label===scope||label.startsWith(scope+'@')))afficherRecherche(label,{percent:0,remainingMs:5500});
            const note=document.createElement('p');note.className='doux cp-transport-geo';note.setAttribute('role','status');
            note.textContent='📍 Recherche des coordonnées GPS des adresses…';panel.appendChild(note);
            const gpsAbort=new AbortController();
            panel.cpGeocodeAbort=gpsAbort;
            let gpsTimer;
            const limit=new Promise(resolve=>{gpsTimer=setTimeout(()=>{gpsAbort.abort();resolve();},5500);});
            const geocoding=Promise.all(manque.map(async([mm,cote])=>{
              try{const r=await G.chercherPoint(mm,cote,u=>fetch(u,{signal:gpsAbort.signal}));if(!gpsAbort.signal.aborted&&r&&r.trouve&&r.cle){
                const current=G.POINTS[r.cle];
                if(!current||current.precision==='ville'||r.point.precision==='adresse'){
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
        const homeAdr=lireLocal('cp_domicile_exact',null);
        const homeAdrOk=!!homeAdr&&Number.isFinite(homeAdr.lat)&&Number.isFinite(homeAdr.lon);
        const homePt=homeAdrOk?{lat:homeAdr.lat,lon:homeAdr.lon}:homeExact?{lat:Number(homeLat),lon:Number(homeLon)}:
          homeCity?{lat:Number(homeCity.lat),lon:Number(homeCity.lng)}:null;
        const short=lireLocal('cp_marge_courte_gps',false)===true;
        const exact=gps=>!!gps&&['gps','adresse'].includes(gps.precision);
        const exactGps=gps=>!!gps&&gps.precision==='gps';
        const origin=G.coordonnees(m,'origin'),dest=G.coordonnees(m,'destination'),nextOrigin2=next?G.coordonnees(next,'origin'):null;
        // Jonction vers la mission suivante : fenêtre de prise en charge (début–fin) ; si elle a lieu un autre jour que la livraison,
        // les trajets cherchés sont ceux du jour de la mission (départ dès 04:00 ce jour-là, au cas où l'on dormirait sur place).
        const nextDay=next?parisServiceDay(next.pickup_start):null,delivDay=deliveryDate?parisServiceDay(deliveryDate):null;
        const jonctionLatest=next?next.pickup_start:null;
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
        const dayEnd=d=>parisIso(d,19,0),siteEnd=d=>parisIso(d,17,30);   // siteEnd : heure limite au site (agences/parcs fermés) pour un jour intermédiaire   // fin de la journée de voyage (voyager de jour : 05:00–19:00)
        if(pickupDate&&multiAller.length){
          // Chaque jour : arrivées juste avant l'heure d'ouverture du jour (18:00 le premier jour), puis plus tard jusqu'à la fin de la fenêtre.
          for(const d of multiAller){
            const first=d===pDay0,last=d===pDay1;
            const firstStart=Number.isFinite(Date.parse(origT.pickup_start||''))?new Date(Date.parse(origT.pickup_start)).toISOString():pickupDate;
            const startIso=first?firstStart:parisIso(d,8,0);
            const endIsRealPickupEnd=last&&origT.pickup_end&&Number.isFinite(Date.parse(origT.pickup_end));
            const endIso=endIsRealPickupEnd?new Date(Date.parse(origT.pickup_end)).toISOString():siteEnd(d);
            // Jour intermédiaire (ou dernier jour sans pickup_end exploitable) : l'heure limite n'est pas celle
            // annoncée par la plateforme mais une estimation (agence/parc supposé fermé) — à signaler dans l'UI (20/11/2026).
            tasks.push({...allerBase,label:d===pPlan?'Aller':'Aller@'+d,earliestDeparture:first?undefined:parisIso(d,4,0),latestArrival:endIso,siteCloseMinutes:closeFor(last&&origT.pickup_end?endIso:null),
              deadlineEstimated:!endIsRealPickupEnd,
              windowKind:'arrival',windowStartMs:Date.parse(startIso),windowEndMs:Date.parse(endIso)-securityMarginMin*60000});
          }
        }else if(pickupDate)tasks.push({...allerBase,label:'Aller',latestArrival:pickupEndIso||pickupDate,siteCloseMinutes:closeFor(pickupEndIso||pickupDate),...(pickupEndIso?{windowKind:'arrival',windowStartMs:Date.parse(pickupDate),windowEndMs:Date.parse(pickupEndIso)-securityMarginMin*60000}:{})});
        if(next&&(deliveryDate||livePositions.Jonction?.earliest)&&next.pickup_start)tasks.push({label:'Jonction',from:gp(dest),to:gp(nextOrigin2),toPrecision:nextOrigin2?.precision,fromName:to||'Livraison',toName:nextOrigin||'Mission suivante',fromAddress:deliveryAddress,toAddress:missionAddress(next,'origin'),fromCity:m.to_city||'',toCity:next.from_city||'',
          earliestDeparture:jonctionEarliest,latestArrival:jonctionLatest,...(missedJunctionPosition&&missedAt?{afterMissedTransport:true}:{}),siteCloseMinutes:closeFor(jonctionLatest),...(jonctionLatest!==next.pickup_start?{windowKind:'arrival',windowStartMs:Date.parse(next.pickup_start),windowEndMs:Date.parse(jonctionLatest)-securityMarginMin*60000}:{}),marginMinutes:securityMarginMin,exactTarget:exactGps(nextOrigin2),approximateFrom:!exact(dest),approximateTo:!exact(nextOrigin2),approximateEndpoint:!exact(dest)||!exact(nextOrigin2),allowShortMargin:short});
        if(deliveryDate&&multiRetour.length){
          for(const d of multiRetour){
            const first=d===dDay0,last=d===dDay1;
            const firstStart=deliveryStartFloor!==null?new Date(deliveryStartFloor+securityMarginMin*60000).toISOString():(deliveryStartIso||deliveryDate);
            const startIso=first?plancher(departureAfterDelivery(firstStart)):parisIso(d,8,0);
            const endMs=last&&deliveryEndMs?deliveryEndMs:Date.parse(siteEnd(d));
            tasks.push({...retourBase,label:d===dPlan?'Retour':'Retour@'+d,siteCloseMinutes:closeFor(last?origT.delivery_end:null),earliestDeparture:first?startIso:parisIso(d,4,0),
              windowKind:'departure',windowStartMs:Date.parse(startIso),windowEndMs:endMs});
          }
        }else if(deliveryDate)tasks.push({...retourBase,label:'Retour',siteCloseMinutes:closeFor(origT.delivery_end),earliestDeparture:plancher(departureAfterDelivery(deliveryStartIso||deliveryDate)),...(deliveryStartIso?{windowKind:'departure',windowStartMs:Date.parse(plancher(departureAfterDelivery(deliveryStartIso))),windowEndMs:deliveryEndMs}:{})});
        if(liveReroutePosition&&Date.now()-liveRerouteAt<5*60000){
          const target=tasks.find(task=>task.label==='Aller');
          if(target){
            target.from={lat:liveReroutePosition.lat,lon:liveReroutePosition.lon};
            target.fromName='Position GPS actuelle';target.fromAddress=liveReroutePosition.address;target.fromCity=liveReroutePosition.city;target.earliestDeparture=new Date(liveRerouteAt).toISOString();
            target.plannedArrivalDeadline=pickupDate||target.latestArrival;
            target.latestArrival=parisIso(parisServiceDay(new Date(liveRerouteAt).toISOString()),23,59);
            target.afterMissedTransport=true;target.allowJustifiedDelay=true;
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
            earliestDeparture:shiftedDelivery,latestArrival:jonctionLatest,marginMinutes:securityMarginMin,
            exactTarget:exactGps(nextOrigin2),approximateFrom:!exact(dest),approximateTo:!exact(nextOrigin2),
            approximateEndpoint:!exact(dest)||!exact(nextOrigin2),allowShortMargin:false});
          const addShiftedSection=(label,title,after,routeText,dayKey)=>{
            if(transportDestinations[label])return;
            const section=document.createElement('section');section.className='cp-transport-direction cp-transport-delayed';
            section.dataset.transportDirection=label;
            const heading=document.createElement('h3');heading.textContent=title;
            const route=document.createElement('p');route.className='cp-transport-route';route.textContent=routeText;
            section.append(heading,route);after.insertAdjacentElement('afterend',section);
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
          const selected=scoped.find(t=>t.liveGps)||scoped.find(t=>transportDays[t.label]===activeDay)||scoped.find(t=>t.label===scope);
          tasks.splice(0,tasks.length,...(selected?[selected]:[]));
        }
        if(!scope&&availableTransportDays.length>1&&activeDay)for(const t of tasks)t.lazy=transportDays[t.label]!==activeDay;
        const commonSignature=JSON.stringify([Hub.VERSION,lireLocal('cp_marche_max_km',3),(etat.reglages||{}).trottinette===true,lireLocal('cp_trot_vitesse_kmh',15),lireLocal('cp_trot_max_km',8),lireLocal('cp_domicile_exact',null)]);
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
          pendingViews[label]=view.total>0||!previous?.total?view:{...previous,cpCachedPreview:true,savedAt:previous.savedAt||stored?.savedAt};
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
          startDayLabels(activeDay);
          return true;
        }
        if(!remainingTasks.length){if(ownSearch&&ownSearch.signature!==searchSignature)ownSearch.dispose();return true;}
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
        const session=Hub.createSession({tasks:remainingTasks,router,fareFor,timeoutMs:35000,maxProviderMs:90000,walkMaxKm:Number(lireLocal('cp_marche_max_km',3)),scooterRouter,scooter:{enabled:scooterOn,maxKm:Number(lireLocal('cp_trot_max_km',8)),speedKmh:Number(lireLocal('cp_trot_vitesse_kmh',15))},
          providers:Hub.makeProviders(window,{fetcher:hubFetch,feedSizes:transportFeedSizes,regionalEndpoint:window.CP_REGIONAL_ROUTING_ENDPOINT,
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
            allowOTP:typeof window.CP_OTP_ENDPOINT==='string'&&!!window.CPOTPClient?.buildQuery,
            otpEndpoint:window.CP_OTP_ENDPOINT,otpQuery:window.CPOTPClient?.buildQuery,otpTimeoutMs:30000}),
          onUpdate:(label,view)=>{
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
            if(view.done){
              search.pending.delete(label);
              const savedAt=Date.now();
              const candidate=(transportViewCache.get(memoryKey)||stored)?.views?.[label];
              const previous=!view.task?.liveGps&&sameTransportEndpoints(candidate,view.task)?candidate:null;
              if(view.total>0||!previous?.total)search.views[label]={...view,savedAt};
              else {
                search.views[label]={...previous,cpCachedPreview:true};
              }
              // Conserver les autres jours jusqu'à ce que leurs nouveaux résultats soient prêts.
              const latest=transportViewCache.get(memoryKey)||stored;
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
                if(transportViewCache.get(memoryKey)===entry)saveTransportViews(cacheKey,missionKey,entry);
              };
              transportSaveTimers.set(memoryKey,setTimeout(persist,300));
            }else search.pending.add(label);
            search.listener?.(label,view);
            if(!search.owner&&!search.pending.size)search.dispose();
          }});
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
          transportHub=null;junctionHub=null;hubObserver.disconnect();
        }
      }):null;
      hubObserver?.observe($('feuille'),{childList:true,subtree:true,attributes:true,attributeFilter:['hidden']});
      bt.cpRefreshHub=startTransportHub;
      startTransportHub();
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
      panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch (error) {
        stopGTFSTransports();
        console.error('Transports mission : affichage incomplet', error);
        panel.innerHTML = '<div class="bkt">🚌 TRANSPORTS DE LA MISSION</div><p role="alert">Impossible de calculer les détails de transport pour cette mission. Transport non confirmé — vérifiez vous-même.</p>';
        panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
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
    if (!api) return;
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
  for (const b of document.querySelectorAll('#onglets button')) b.onclick = () => { etat.onglet = b.dataset.onglet; afficher(); window.scrollTo(0, 0); };
  $('actualiser').onclick = () => charger(false);
  $('pastille').onclick = feuilleEtat;
  setInterval(majPastille, 30000);
  $('fermer').onclick = () => { stopGTFSTransports(); $('feuille').hidden = true; };
  $('feuille').onclick = ev => { if (ev.target === $('feuille')) { stopGTFSTransports(); $('feuille').hidden = true; } };
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape') { stopGTFSTransports(); $('feuille').hidden = true; } });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') charger(true); });
  window.addEventListener('online', () => { if (document.visibilityState === 'visible') charger(true); });
  setInterval(() => { if (document.visibilityState === 'visible') charger(true); }, 60000);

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
  const styleCourant = () => { try { const v = globalThis.CPAccount?.storage?.getItem('cp_style'); return STYLES.some(x => x[0] === v) ? v : 'ultra'; } catch (_) { return 'ultra'; } };
  const appliquerStyle = v => { document.documentElement.dataset.style = v; const c = { ultra: '#0a0a0a', braise: '#1a0608', crepuscule: '#1b1030', jour: '#0c4a6e', classique: '#101827' }[v]; const m = document.querySelector('meta[name="theme-color"]'); if (m && c) m.content = c; };
  appliquerStyle(styleCourant());
  // V138 : polices au choix (polices du téléphone, aucune ne se télécharge) ; le bouton « Aa » les fait défiler.
  const POLICES = [['standard', 'Standard'], ['lisible', 'Lisible (Verdana)'], ['classique', 'Classique (Georgia)'], ['arrondie', 'Arrondie'], ['machine', 'Machine (chiffres alignés)'], ['grande', 'Grande taille']];
  const policeCourante = () => { try { const v = globalThis.CPAccount?.storage?.getItem('cp_police'); return POLICES.some(x => x[0] === v) ? v : 'standard'; } catch (_) { return 'standard'; } };
  document.documentElement.dataset.police = policeCourante();
  { const b = document.getElementById('policeBtn'); if (b) b.onclick = () => { const i = POLICES.findIndex(x => x[0] === policeCourante()), n = POLICES[(i + 1) % POLICES.length]; try { globalThis.CPAccount?.storage?.setItem('cp_police', n[0]); } catch (_) {} document.documentElement.dataset.police = n[0]; const t = document.getElementById('sousTitre'); if (t) t.textContent = 'Police : ' + n[1]; }; }
  { const b = document.getElementById('styleBtn'); if (b) b.onclick = () => { const i = STYLES.findIndex(x => x[0] === styleCourant()), n = STYLES[(i + 1) % STYLES.length]; try { globalThis.CPAccount?.storage?.setItem('cp_style', n[0]); } catch (_) {} appliquerStyle(n[0]); const t = document.getElementById('sousTitre'); if (t) t.textContent = 'Style : ' + n[1]; }; }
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
    appliquerPrefsNotif(prefNotif());
    afficher(); charger(true); setTimeout(questionPause, 1200);
    syncFiltresAlertes();   // 30/11/2026 : filtres déjà en place avant ce correctif (ex. ceux déjà choisis par Laurent) : à envoyer dès ce premier démarrage, pas seulement au prochain changement.
    setTimeout(autoMajPeagesSiNecessaire, 4000);   // V243 : après l'affichage, sans gêner le démarrage ; indépendant de la connexion aux plateformes
    // 29/11/2026 (Laurent : "on doit savoir sur toutes les fiches et afficher obligatoirement la distance en vol
    // d'oiseau") : le centre GPS de TOUTE commune de France, chargé tout de suite au démarrage (avant même les
    // communes frontalières ci-dessous) — c'est ce jeu de données qui permet au filtre et à l'affichage « distance
    // à vol d'oiseau » de fonctionner pour la quasi-totalité des missions, sans attendre un géocodage réseau par
    // ville. Dès qu'il est chargé, on réaffiche la liste pour que les distances/filtres se mettent à jour.
    G.chargerCommunesFrance(u => fetch(u)).then(n => { if (n) try { listeMissions(); } catch (_) {} }).catch(() => {});
    G.chargerAliasesCommunes(u => fetch(u)).then(n => { if (n) try { listeMissions(); } catch (_) {} }).catch(() => {});
    // V246 (demande de Laurent) : communes des pays limitrophes (Suisse, Belgique, Luxembourg, Allemagne, Italie,
    // Espagne, Monaco, Andorre), chargées une fois au démarrage pour que le filtre « Ville + rayon » et les distances
    // sachent repérer ces villes sans attendre une recherche réseau par mission.
    setTimeout(() => { G.chargerVillesFrontalieres(u => fetch(u)).then(n => { if (n) try { listeMissions(); } catch (_) {} }).catch(() => {}); }, 2000);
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
 


