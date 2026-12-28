// Convoyage Ultra — choix des plateformes utilisées (V232).
// Le convoyeur coche ses plateformes (Hiflow, DriiveMe, Otoqi, Pop Valet) : l'appli n'affiche et ne lit que celles-là.
// Choix gardé sur ce téléphone ET sur le compte (colonne reglages.plateformes_choisies). Aucun mot de passe n'est manipulé.
(function () {
  'use strict';
  const ED = globalThis.CP_EDITION;
  if (!ED || ED.verrouillee) return;
  const TOUTES = [['Hiflow', 'Hiflow'], ['DriiveMe', 'DriiveMe'], ['Otoqi', 'Otoqi'], ['PopValet', 'Pop Valet'], ['DeliveryCar', 'Delivery Car'], ['MyExpress', 'My Express Driver']];
  const CLE = 'cp_plats_choisies';
  const CODES = TOUTES.map(t => t[0]);
  ED.toutes = (ED.toutes || ED.plateformes || CODES).slice();

const lireLoc = () => { try { const v = JSON.parse(globalThis.CPAccount?.storage?.getItem(CLE) || 'null'); if (!Array.isArray(v)) return null; const f = v.filter(x => CODES.indexOf(x) >= 0); return f.length ? f : null; } catch (_) { return null; } };
  const ecrireLoc = v => { try { globalThis.CPAccount?.storage?.setItem(CLE, JSON.stringify(v)); if (globalThis.CPAccount?.storage?.getItem(CLE) !== JSON.stringify(v)) DG.err = 'stockage : relecture différente'; } catch (e) { try { DG.err = 'stockage : ' + (e && e.name); } catch (_) {} } };
  const memes = (a, b) => JSON.stringify((a || []).slice().sort()) === JSON.stringify((b || []).slice().sort());
  // V326 : pendant la mise à l'épreuve du robot Cloud Run DriiveMe (session persistante + pause
  // anti-Cloudflare), on évite que le téléphone lise AUSSI DriiveMe en parallèle — deux lecteurs
  // simultanés sur le même compte, c'est plus suspect pour Cloudflare pour rien de plus en couverture.
  // DriiveMe reste coché et affiché normalement (missions synchronisées par le robot) : seule la
  // lecture native sur ce téléphone est coupée. Retirer 'DriiveMe' d'ici pour revenir à la normale.
  // V327 (29/11/2026) : même raisonnement pour Hiflow, qui a lui aussi son propre robot Cloud Run
  // (server/hiflow-sync-deploy/) — la lecture native en parallèle double le trafic vers Hiflow sans
  // gain de couverture, avec le même risque de blocage que celui rencontré sur DriiveMe ce matin.
  const PLATEFORMES_LECTURE_NATIVE_SUSPENDUES = ['DriiveMe', 'Hiflow'];
  const natif = v => { try { if (window.CPNatif && typeof window.CPNatif.reglerPlateformes === 'function') { const visibles = v || ED.toutes; if (typeof window.CPNatif.reglerPlateformesVisibles === 'function') window.CPNatif.reglerPlateformesVisibles(JSON.stringify(visibles)); const liste = visibles.filter(x => PLATEFORMES_LECTURE_NATIVE_SUSPENDUES.indexOf(x) < 0); window.CPNatif.reglerPlateformes(JSON.stringify(liste)); } } catch (_) {} };
  // Met la liste à jour SUR PLACE : l'application garde la même référence.
  const appliquer = v => { const liste = v && v.length ? ED.toutes.filter(x => v.indexOf(x) >= 0) : ED.toutes.slice(); ED.plateformes.splice(0, ED.plateformes.length, ...liste); };

  const plateformesLocales = lireLoc();
  appliquer(plateformesLocales);
  if (plateformesLocales) natif(plateformesLocales);

  const cfg = () => { try { if (window.CP_CONFIG && window.CP_CONFIG.anonKey) return window.CP_CONFIG; if (window.CP_CONFIG_ACTIVE && window.CP_CONFIG_ACTIVE.anonKey) return window.CP_CONFIG_ACTIVE; return JSON.parse(globalThis.CPAccount?.storage?.getItem('cp_config') || 'null') || {}; } catch (_) { return {}; } };
  const session = () => {
    const api = window.CPAuthenticatedApi;
    return api?.connecte ? api.session : null;
  };
  const jeton = () => window.CPAuthenticatedApi?.jeton();
  async function http(chemin, opt) {
    const c = cfg(), t = await jeton();
    if (!c.url || !c.anonKey || !t) throw new Error('Non connecté');
    const r = await fetch(String(c.url).replace(/\/+$/, '') + chemin, { ...(opt || {}), headers: { apikey: c.anonKey, Authorization: 'Bearer ' + t, 'Content-Type': 'application/json', ...((opt && opt.headers) || {}) } });
    if (!r.ok) throw new Error('Erreur ' + r.status);
    try { return await r.json(); } catch (_) { return null; }
  }
  const lireServeur = async () => { const rows = await http('/rest/v1/reglages?select=plateformes_choisies'); const v = rows && rows[0] ? rows[0].plateformes_choisies : null; return Array.isArray(v) && v.length ? v.filter(x => CODES.indexOf(x) >= 0) : null; };
  // V300 : l'identifiant vient aussi du jeton de connexion (la session du téléphone n'a pas toujours user_id) ; sans identifiant on signale l'échec au lieu de croire que c'est enregistré
const idUtilisateur = () => { const s = session(); if (s && s.user_id) return s.user_id; try { return JSON.parse(atob(String(s.access_token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sub || null; } catch (_) { return null; } };
const DG = { serv: '?', err: '' };
const majDiag = () => { try { const d = document.getElementById('cpPlatDiag'); const s = session(); if (d) d.textContent = 'Diagnostic — téléphone : ' + (lireLoc() || []).join(',') + ' · en ligne : ' + DG.serv + (DG.err ? ' · erreur : ' + DG.err : '') + ' · connecté : ' + (s && s.access_token ? 'oui' : 'non') + ' · mémoire : ' + (() => { try { const g = []; for (let i = 0; i < globalThis.CPAccount?.storage?.length; i++) { const k = globalThis.CPAccount?.storage?.key(i); g.push([k, k.length + (globalThis.CPAccount?.storage?.getItem(k) || '').length]); } g.sort((a, b) => b[1] - a[1]); return g.slice(0, 3).map(x => x[0].slice(0, 24) + ' ' + Math.round(x[1] / 1024) + ' Ko').join(', '); } catch (e) { return 'illisible'; } })() + ' · total : ' + (() => { try { let n = 0; for (let i = 0; i < globalThis.CPAccount?.storage?.length; i++) { const k = globalThis.CPAccount?.storage?.key(i); n += k.length + (globalThis.CPAccount?.storage?.getItem(k) || '').length; } return Math.round(n / 1024) + ' Ko'; } catch (e) { return 'illisible'; } })(); } catch (_) {} };
const NS = 'cp_plats_nonsync';
const marquerNonSync = on => { try { if (on) globalThis.CPAccount?.storage?.setItem(NS, '1'); else globalThis.CPAccount?.storage?.removeItem(NS); } catch (_) {} };
const nonSync = () => { try { return globalThis.CPAccount?.storage?.getItem(NS) === '1'; } catch (_) { return false; } };
const ecrireServeur = async v => { const uid = idUtilisateur(); if (!uid) throw new Error('Pas d\'identifiant'); await http('/rest/v1/reglages?on_conflict=user_id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify([{ user_id: uid, plateformes_choisies: v }]) }); marquerNonSync(false); };

  async function enregistrer(v, msgEl) {
    ecrireLoc(v); marquerNonSync(true); appliquer(v); natif(v);
    let avert = '';
    try { await ecrireServeur(v); DG.serv = v.join(','); DG.err = ''; } catch (e) { DG.err = 'écriture : ' + (e && e.message); avert = 'Choix gardé sur ce téléphone (pas encore enregistré en ligne : ' + (e && e.message) + ').'; majDiag(); }
    if (msgEl && avert) { msgEl.textContent = avert; setTimeout(() => location.reload(), 6000); } else location.reload();
  }

  function css() {
    if (document.getElementById('cpPlatCss')) return;
    const s = document.createElement('style'); s.id = 'cpPlatCss';
    s.textContent = '#cpPlatModal{position:fixed;inset:0;z-index:9800;background:#14110c;color:#f3ead6;overflow:auto;font:16px/1.45 system-ui,sans-serif;padding:22px 18px 90px;display:flex;flex-direction:column;align-items:center}' +
      '#cpPlatModal .in{width:100%;max-width:460px}#cpPlatModal h2,.cpPlatCard h2{margin:6px 0 8px;font-size:21px;color:#e0b84c}' +
      '.cpPlatLigne{display:flex;align-items:center;gap:12px;background:#221c12;border:1px solid #3d321c;border-radius:12px;padding:13px 14px;margin:9px 0;font-size:17px;font-weight:700}' +
      '.cpPlatLigne input{width:24px;height:24px;accent-color:#b8860b;flex:none}' +
      '.cpPlatBtn{padding:12px 16px;border-radius:10px;border:0;background:#b8860b;color:#fff;font-weight:700;font-size:16px;margin-top:10px;width:100%}.cpPlatBtn[disabled]{opacity:.45}' +
      '.cpPlatMsg{margin-top:8px;font-size:14px;color:#cdbf9b}';
    document.head.appendChild(s);
  }
  const lignes = sel => TOUTES.map(t => '<label class="cpPlatLigne"><input type="checkbox" value="' + t[0] + '"' + (sel.indexOf(t[0]) >= 0 ? ' checked' : '') + '>' + t[1] + '</label>').join('');
  const cochees = racine => Array.prototype.slice.call(racine.querySelectorAll('input[type=checkbox]:checked')).map(x => x.value);

  function modalChoix() {
    if (document.getElementById('cpPlatModal')) return;
    css();
    const d = document.createElement('div'); d.id = 'cpPlatModal';
    d.innerHTML = '<div class="in"><h2>Bienvenue 👋</h2><p>Coche les plateformes <b>que tu utilises</b>. L\'appli ne lira et n\'affichera que celles-là. Tu pourras changer ce choix à tout moment dans <b>Réglages</b>.</p>' + lignes([]) + '<button class="cpPlatBtn" id="cpPlatOk" disabled>Valider</button><div class="cpPlatMsg" id="cpPlatMsg"></div></div>';
    document.body.appendChild(d);
    const ok = d.querySelector('#cpPlatOk');
    d.addEventListener('change', () => { ok.disabled = cochees(d).length === 0; });
    ok.onclick = () => { ok.disabled = true; ok.textContent = 'Enregistrement…'; enregistrer(cochees(d), d.querySelector('#cpPlatMsg')); };
  }

  // V243 : « Connecter mes plateformes » — ouvre la page de connexion du site dans l'application Android (le convoyeur tape lui-même ses identifiants, rien n'est gardé).
  function ouvrirConnexion(n) {
    let ok = false;
    try { if (window.CPNatif && typeof window.CPNatif.ouvrirConnexion === 'function') ok = window.CPNatif.ouvrirConnexion(n) === 'ok'; } catch (_) {}
    if (!ok) window.open(n === 'Hiflow' ? 'https://partenaire.expedicar.com/login' : 'https://www.driiveme.com/', '_blank');
  }
  function connexions(cur) {
    const b = [];
    if (cur.indexOf('Hiflow') >= 0) b.push('<button type="button" class="cpPlatBtn" data-conn="Hiflow">Me connecter à Hiflow</button>');
    if (cur.indexOf('DriiveMe') >= 0) b.push('<button type="button" class="cpPlatBtn" data-conn="DriiveMe">Me connecter à DriiveMe</button>');
    let h = '<h2 style="margin-top:22px">Connecter mes plateformes</h2><p class="doux">Appuyez sur le bouton : la page de connexion du site s\'ouvre et vous tapez vous-même votre identifiant et votre mot de passe. Convoyage Ultra ne les voit pas et ne les garde pas. Il lit ensuite vos missions sur votre téléphone.</p>' + b.join('');
    if (cur.indexOf('Otoqi') >= 0 || cur.indexOf('PopValet') >= 0) h += '<p class="doux">Pop Valet et Otoqi : ouvrez leur application et connectez-vous-y. Convoyage Ultra les lit ensuite depuis le téléphone, une fois la lecture autorisée avec la roue ⚙ (en haut à droite) de l\'application Android.</p>';
    if (!(window.CPNatif && window.CPNatif.ouvrirConnexion)) h += '<p class="doux">La lecture des plateformes se fait uniquement dans l\'application Android (roue ⚙ en haut à droite).</p>';
    if (cur.indexOf('Hiflow') >= 0) h += blocAutoLecture('Hiflow', '10 min');
    // V325 : lecture automatique DriiveMe rétablie — le robot Cloud Run réutilise désormais sa session
    // (cookies) au lieu de se reconnecter à chaque passage, et observe une pause progressive si le site
    // le bloque, ce qui règle la détection qui avait motivé le retrait en V323.
    if (cur.indexOf('DriiveMe') >= 0) h += blocAutoLecture('DriiveMe', '5 min');
    return h;
  }

  // V320 : lecture automatique (toutes les N minutes), indépendante du téléphone. Contrairement au
  // bouton « Me connecter » ci-dessus, cette case ENREGISTRE le mot de passe — chiffré côté serveur
  // (Supabase Vault), jamais en clair ici ni relisible depuis l'application. C'est un choix séparé et
  // explicite : la case reste vide et la lecture reste manuelle tant qu'elle n'est pas remplie.
  // V322 : généralisé (était spécifique à Hiflow) pour servir aussi DriiveMe, sans dupliquer le bloc.
  function blocAutoLecture(platform, periode) {
    const p = platform.replace(/[^a-zA-Z]/g, '');
    return '<h2 style="margin-top:22px">Lecture automatique ' + platform + ' (toutes les ' + periode + ')</h2>' +
      '<div class="cpPlatMsg" id="cpAuto' + p + 'Statut">Vérification de l\'état…</div>' +
      '<p class="doux">Optionnel. Si tu remplis ces deux champs, un robot se connecte à ' + platform + ' toutes les ' + periode + ' ' +
      '(même quand le téléphone est éteint) et met à jour tes missions sur le serveur. ' +
      '<b>Contrairement au bouton ci-dessus, ton mot de passe est alors enregistré, chiffré, uniquement pour ce robot.</b></p>' +
      '<input type="email" id="cpAuto' + p + 'Email" placeholder="E-mail ' + platform + '" autocomplete="off" style="width:100%;box-sizing:border-box;padding:12px;border-radius:10px;border:1px solid #3d321c;background:#221c12;color:#f3ead6;margin:6px 0;font-size:16px">' +
      '<input type="password" id="cpAuto' + p + 'Pass" placeholder="Mot de passe ' + platform + '" autocomplete="new-password" style="width:100%;box-sizing:border-box;padding:12px;border-radius:10px;border:1px solid #3d321c;background:#221c12;color:#f3ead6;margin:6px 0;font-size:16px">' +
      '<button type="button" class="cpPlatBtn" data-auto-on="' + platform + '">Activer / mettre à jour</button>' +
      '<button type="button" class="cpPlatBtn" data-auto-off="' + platform + '" style="display:none;margin-top:8px;background:#3d321c">Désactiver la lecture automatique</button>' +
      '<div class="cpPlatMsg" id="cpAuto' + p + 'Msg"></div>';
  }
  async function majStatutAuto(c, platform) {
    const p = platform.replace(/[^a-zA-Z]/g, '');
    const statutEl = c.querySelector('#cpAuto' + p + 'Statut'), btnOff = c.querySelector('[data-auto-off="' + platform + '"]');
    if (!statutEl) return;
    try {
      const rows = await http('/rest/v1/plateforme_identifiants?platform=eq.' + encodeURIComponent(platform) + '&select=email,active,derniere_sync_at,derniere_sync_statut');
      const r = rows && rows[0];
      if (r && r.active) {
        const sync = r.derniere_sync_at ? ('Dernière synchro : ' + new Date(r.derniere_sync_at).toLocaleString('fr-FR') + (r.derniere_sync_statut ? ' (' + r.derniere_sync_statut + ')' : '')) : 'Pas encore de synchro (première passe à venir).';
        statutEl.innerHTML = '✅ Activé pour <b>' + r.email.replace(/</g, '&lt;') + '</b>. ' + sync;
        statutEl.style.color = '#8fd38f';
        if (btnOff) btnOff.style.display = '';
      } else {
        statutEl.textContent = 'Pas encore activé.';
        statutEl.style.color = '';
        if (btnOff) btnOff.style.display = 'none';
      }
    } catch (e) { statutEl.textContent = ''; }
  }
  async function activerAuto(msgEl, c, platform) {
    const p = platform.replace(/[^a-zA-Z]/g, '');
    const email = (document.getElementById('cpAuto' + p + 'Email') || {}).value || '';
    const pass = (document.getElementById('cpAuto' + p + 'Pass') || {}).value || '';
    if (!email || !pass) { msgEl.textContent = 'Renseigne l\'e-mail et le mot de passe.'; return; }
    msgEl.textContent = 'Enregistrement…';
    try {
      await http('/rest/v1/rpc/enregistrer_identifiant_plateforme', { method: 'POST', body: JSON.stringify({ p_platform: platform, p_email: email, p_password: pass }) });
      msgEl.textContent = 'Activé. La première lecture automatique arrive bientôt.';
      const pEl = document.getElementById('cpAuto' + p + 'Pass'); if (pEl) pEl.value = '';
      if (c) await majStatutAuto(c, platform);
    } catch (e) { msgEl.textContent = 'Échec : ' + (e && e.message || 'erreur inconnue'); }
  }
  async function desactiverAuto(msgEl, c, platform) {
    msgEl.textContent = 'Désactivation…';
    try {
      await http('/rest/v1/plateforme_identifiants?platform=eq.' + encodeURIComponent(platform), { method: 'DELETE' });
      msgEl.textContent = 'Lecture automatique désactivée.';
      if (c) await majStatutAuto(c, platform);
    } catch (e) { msgEl.textContent = 'Échec : ' + (e && e.message || 'erreur inconnue'); }
  }
  // V321 : petite note « Nouveautés », une fois par changement (identifiant NOUVEAUTE_ID), pour que Laurent
  // voie ce qui a changé sans avoir à me redemander. Se ferme et ne revient plus tant qu'il n'y a rien de neuf.
  const NOUVEAUTE_ID = 'hiflow-auto-20261119';
  const NOUVEAUTE_TEXTE = [
    '<b>Nouveau : lecture automatique Hiflow.</b> Un robot peut désormais se connecter à Hiflow toutes les 10 minutes, même téléphone éteint, et mettre à jour tes missions sur le serveur (voir le bloc « Lecture automatique Hiflow » plus bas dans cette page).',
    'Le bloc affiche maintenant l\'état réel (activé ou non, dernière synchro) au lieu de toujours montrer un formulaire vide.',
  ];
  function blocNouveautes() {
    try { if (globalThis.CPAccount?.storage?.getItem('cp_nouveaute_vue') === NOUVEAUTE_ID) return ''; } catch (_) {}
    return '<div class="carte cpPlatCard" id="cpNouveauteCard" style="border-color:#e0a030">' +
      '<h2 style="margin-top:0">Nouveautés</h2>' +
      NOUVEAUTE_TEXTE.map(t => '<p class="doux">' + t + '</p>').join('') +
      '<button type="button" class="cpPlatBtn" id="cpNouveauteOk">J\'ai vu</button></div>';
  }
  function carteReglages() {
    const ec = document.getElementById('ecran');
    if (!ec || document.getElementById('cpPlatCard') || !ec.querySelector('#rOk')) return;
    css();
    const nv = blocNouveautes();
    if (nv && !document.getElementById('cpNouveauteCard')) {
      const d = document.createElement('div'); d.innerHTML = nv; const el = d.firstElementChild;
      ec.insertBefore(el, ec.firstChild);
      const bo = el.querySelector('#cpNouveauteOk'); if (bo) bo.onclick = () => { try { globalThis.CPAccount?.storage?.setItem('cp_nouveaute_vue', NOUVEAUTE_ID); } catch (_) {} el.remove(); };
    }
    const cur = lireLoc() || ED.toutes;
    const c = document.createElement('div'); c.id = 'cpPlatCard'; c.className = 'carte cpPlatCard';
    c.innerHTML = '<h2>Mes plateformes</h2><p class="doux">Coche celles que tu utilises : l\'appli ne lit et n\'affiche que celles-là.</p>' + lignes(cur) + '<button class="cpPlatBtn" id="cpPlatSave">Enregistrer mes plateformes</button><div class="cpPlatMsg" id="cpPlatMsg2"></div><div class="cpPlatMsg" id="cpPlatDiag"></div>' + connexions(cur);
    ec.insertBefore(c, ec.firstChild); majDiag();
    c.addEventListener('click', e => { const b = e.target && e.target.closest && e.target.closest('[data-conn]'); if (b) ouvrirConnexion(b.getAttribute('data-conn')); });
    // V325 : DriiveMe de nouveau disponible en lecture automatique (voir note dans connexions()).
    for (const plat of ['Hiflow', 'DriiveMe']) {
      const p = plat.replace(/[^a-zA-Z]/g, '');
      const msgEl = () => c.querySelector('#cpAuto' + p + 'Msg');
      const ba = c.querySelector('[data-auto-on="' + plat + '"]'); if (ba) ba.onclick = () => activerAuto(msgEl(), c, plat);
      const bo = c.querySelector('[data-auto-off="' + plat + '"]'); if (bo) bo.onclick = () => desactiverAuto(msgEl(), c, plat);
      if (c.querySelector('#cpAuto' + p + 'Statut')) majStatutAuto(c, plat);
    }
    const b = c.querySelector('#cpPlatSave'), m = c.querySelector('#cpPlatMsg2');
    c.addEventListener('change', () => { b.disabled = cochees(c).length === 0; m.textContent = b.disabled ? 'Coche au moins une plateforme.' : ''; });
    b.onclick = () => { const v = cochees(c); if (!v.length) return; b.disabled = true; b.textContent = 'Enregistrement…'; enregistrer(v, m); };
  }

  let cle = '', enCours = false;
  async function suivreCompte() {
    const s = session(), k = s && s.access_token ? (s.user_id || s.email || 'x') : '';
    if (!k) { cle = ''; return; }
    if (k === cle || enCours) return;
    enCours = true;
    try {
      const serv = await lireServeur();
      if (session()?.stamp !== s.stamp) return;
      const loc = lireLoc(); DG.serv = serv ? serv.join(',') : 'vide'; majDiag();
      cle = k;
      if (serv && nonSync() && loc) { try { await ecrireServeur(loc); } catch (_) {} } else if (serv) {
        if (!memes(serv, loc)) { ecrireLoc(serv); appliquer(serv); natif(serv); try { if (!sessionStorage.getItem('cp_plat_rl:' + s.stamp)) { sessionStorage.setItem('cp_plat_rl:' + s.stamp, '1'); location.reload(); return; } } catch (_) {} }
      } else if (loc) { try { await ecrireServeur(loc); } catch (_) {} }
      else modalChoix();
    } catch (e0) { DG.err = 'lecture : ' + (e0 && e0.message); majDiag(); /* hors ligne ou colonne absente : le choix local reste utilisé ; sans choix local on demande */ if (!lireLoc() && s && s.access_token) { cle = k; modalChoix(); } }
    finally { enCours = false; }
  }

  const surveiller = () => {
    const ec = document.getElementById('ecran');
    if (ec) new MutationObserver(carteReglages).observe(ec, { childList: true });
    carteReglages();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', surveiller); else surveiller();
  setTimeout(suivreCompte, 1200);
  setInterval(() => { suivreCompte(); majDiag(); }, 2000);
  window.CPPlateformes = { choisies: () => (lireLoc() || ED.toutes).slice(), ouvrir: modalChoix };
})();
