// Convoyage Ultra — panneau des données Routes API dans les fiches et l’estimation.
(function () {
  'use strict';
  // V254 : mesure des blocages sur le téléphone (affichée en bas de la fenêtre du trajet) : chaque arrêt de l'écran de plus de 0,3 s est noté avec l'étape en cours.
  // 21/11/2026 : Laurent signale un blocage persistant à l'ouverture des transports, non expliqué par les
  // correctifs déjà faits (recherche hors fil, rendus regroupés). Exposé sur window pour afficher la même
  // mesure directement dans l'onglet Transports (app.js) au lieu de deviner encore à l'aveugle.
  const GAPS = window.__cpGaps = []; let dernier = performance.now();
  window.CPPh = x => { window.__ph = x; };
  const TPS = []; window.CPT = (n, t0) => { TPS.push(n + ' ' + Math.round(performance.now() - t0) + ' ms'); if (TPS.length > 8) TPS.shift(); };
  const LAY = n => { const t0 = performance.now(); void document.body.offsetHeight; window.CPT('mise en page ' + n, t0); };   // V257 : coût d'un recalcul de mise en page sur ce téléphone
  const EST = new Map();   // V256 : un seul appel Google par trajet, même si la fenêtre est redessinée pendant l'attente
  setInterval(() => { const n = performance.now(), g = n - dernier - 250; dernier = n; if (g > 300) { GAPS.push(Math.round(g) + ' ms · ' + (window.__ph || '?')); if (GAPS.length > 12) GAPS.shift(); } }, 250);
  const endpoint = '' /* plus de serveur : routes-pricing.js */;
  const euro = v => Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
  const session = () => {
    const api = window.CPAuthenticatedApi;
    return api?.connecte ? api.session : null;
  };
  const config = () => {
    try {
      if (window.CP_CONFIG?.anonKey) return window.CP_CONFIG;
      if (window.CP_CONFIG_ACTIVE?.anonKey) return window.CP_CONFIG_ACTIVE;
      const nativeConfig = window.CPNatif?.configuration ? JSON.parse(window.CPNatif.configuration() || '{}') : null;
      return nativeConfig?.anonKey ? nativeConfig : JSON.parse(globalThis.CPAccount?.storage?.getItem('cp_config') || 'null');
    } catch (_) { return null; }
  };
  const missionActive = () => {
    const title = document.getElementById('feuilleTitre')?.textContent?.trim();
    return title && window.__cp?.etat?.missions?.find(m => (m.from_city + ' → ' + m.to_city) === title);
  };
  const point = (m, side) => {
    const p = window.CPGeo?.coordonnees(m, side);
    if (p && p.precision !== 'departement') return { lat: p.lat, lng: p.lng };
    const pre = side === 'origin' ? 'from' : 'to', x = m[side] || {}, cp = x.postal_code || x.postcode, dep = m[pre + '_department'];
    return m[side + '_address'] || [x.street || x.address, [cp, m[pre + '_city'] || x.city].filter(Boolean).join(' ') + (!cp && dep ? ' (' + dep + ')' : ''), 'France'].filter(Boolean).join(', ');
  };
  const hm = m => { if (!Number.isFinite(m)) return '—'; const h = Math.floor(m / 60), mm = m % 60; return h ? h + 'h' + String(mm).padStart(2, '0') : mm + ' min'; };
  const lieu = p => typeof p === 'string' ? encodeURIComponent(p) : p.lat + ',' + p.lng;
  const liens = (o, d) => '<div class="bk bkC bkTr bkIt"><div class="bkt">OUVRIR CE TRAJET DANS</div><div class="liensTr"><a href="https://www.google.com/maps/dir/?api=1&origin=' + lieu(o) + '&destination=' + lieu(d) + '&travelmode=driving&dir_action=navigate" target="_blank" rel="noopener">🗺️ Google Maps</a><a href="https://waze.com/ul?' + (typeof d === 'string' ? 'q=' + encodeURIComponent(d) : 'll=' + d.lat + ',' + d.lng) + '&navigate=yes" target="_blank" rel="noopener">🚙 Waze</a><a href="https://www.viamichelin.fr/web/Itineraires?departure=' + lieu(o) + '&arrival=' + lieu(d) + '" target="_blank" rel="noopener">🧭 ViaMichelin</a><a href="https://fr.mappy.com/itineraire" target="_blank" rel="noopener">📍 Mappy</a><a class="rm" href="https://www.roole.fr/application-roole-map" target="_blank" rel="noopener">🛣️ Roole Map</a></div></div>';
  const decode = s => { const out = []; let i = 0, lat = 0, lng = 0; while (i < s.length) { let b, sh = 0, res = 0; do { b = s.charCodeAt(i++) - 63; res |= (b & 31) << sh; sh += 5; } while (b >= 32); lat += (res & 1) ? ~(res >> 1) : (res >> 1); sh = 0; res = 0; do { b = s.charCodeAt(i++) - 63; res |= (b & 31) << sh; sh += 5; } while (b >= 32); lng += (res & 1) ? ~(res >> 1) : (res >> 1); out.push([lng / 1e5, lat / 1e5]); } return out; };
  // V253 : le tracé est réduit à ≈500 points avant tout calcul de carte (un téléphone lent se figeait sur des dizaines de milliers de points).
  const mg = L => L; // Conserver tous les points routiers, y compris au zoom maximal.
  const carte = r => {
    window.CPPh('carte');
    const W = 480, H = 540, A = mg(decode(r.polyline));
    if (A.length < 2) return '';
    const B = r.sansPeage && r.sansPeage.polyline && r.sansPeage.polyline !== r.polyline ? mg(decode(r.sansPeage.polyline)) : null;
    const C = r.mixte && r.mixte.pts && r.mixte.pts.length > 1 ? mg(r.mixte.pts) : null;
    const pts = A.concat(B || []).concat(C || []);
    const px = (q, z) => { const n = 256 * 2 ** z, s = Math.sin(q[1] * Math.PI / 180); return [(q[0] + 180) / 360 * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n]; };
    const extent = level => { let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity; for(const q of pts){const [x,y]=px(q,level);minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);}return {minX,minY,maxX,maxY}; };
    let z = 19;
    for (; z > 2; z--) { const E = extent(z); if (E.maxX - E.minX <= W * 0.88 && E.maxY - E.minY <= H * 0.88) break; }
    const E = extent(z);
    const ox = (E.minX + E.maxX) / 2 - W / 2, oy = (E.minY + E.maxY) / 2 - H / 2, N = 2 ** z;
    let tuiles = '';
    for (let tx = Math.floor(ox / 256); tx <= Math.floor((ox + W) / 256); tx++) for (let ty = Math.floor(oy / 256); ty <= Math.floor((oy + H) / 256); ty++) if (ty >= 0 && ty < N) tuiles += '<img alt="" decoding="async" loading="lazy" referrerpolicy="origin" src="https://tile.openstreetmap.org/' + z + '/' + (((tx % N) + N) % N) + '/' + ty + '.png" style="position:absolute;left:' + ((tx * 256 - ox) / W * 100) + '%;top:' + ((ty * 256 - oy) / H * 100) + '%;width:' + (256 / W * 100) + '%;height:' + (256 / H * 100) + '%">';
    const pos = q => { const p = px(q, z); return [p[0] - ox, p[1] - oy]; };
    const principalSansPeage = r.toll?.status === 'aucun_peage';
    const gratuit = B?.length > 1 ? B : (principalSansPeage || r.sansPeage?.polyline === r.polyline ? A : null);
    const lanes = [];
    if (gratuit) lanes.push(['#1a9850', 2.2, '6 4', gratuit]);
    if (!principalSansPeage) lanes.push(['#1e63d8', 2.2, '', A]);
    if (C) lanes.push(['#8e24aa', 2.2, '', C]);
    const legend = [!principalSansPeage && 'Bleu : trajet principal', gratuit && 'Vert pointillé : sans péage'].filter(Boolean).join(' · ');
    const pxL = L => L.map(pos);
    const traces = lanes.map((ln, i) => { const bs = pxL(ln[3]); return '<polyline data-w="' + ln[1] + '" data-i="' + i + '" points="' + bs.map(p => p[0].toFixed(6) + ',' + p[1].toFixed(6)).join(' ') + '" fill="none" stroke="' + ln[0] + '" stroke-width="' + ln[1] + '"' + (ln[2] ? ' data-d="' + ln[2] + '" stroke-dasharray="' + ln[2] + '"' : '') + ' stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>'; }).join('');
    const a = pos(A[0]), b = pos(A[A.length - 1]);
    // Le point intermédiaire est celui transmis au moteur routier, pas le centre de la commune.
    const pivot = C && r.mixte.pivot;
    const pv = pivot && Number.isFinite(pivot.lat) && Number.isFinite(pivot.lng) ? pos([pivot.lng,pivot.lat]) : null;
    const transitionText = pivot ? (pivot.ordre === 'FT' ? 'Début de la portion avec péage' : 'Début de la portion sans péage') + ' — ' + pivot.nom : '';
    const marker = pv ? '<circle data-mix-pivot="1" data-r="10" data-sw="2.5" cx="' + pv[0].toFixed(6) + '" cy="' + pv[1].toFixed(6) + '" r="10" fill="#8e24aa" stroke="white" stroke-width="2.5" role="button" tabindex="0" aria-label="' + esc(transitionText).replace(/"/g,'&quot;') + '" style="cursor:pointer"><title>' + esc(transitionText) + '</title></circle>' : '';
    const svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" style="position:absolute;left:0;top:0;width:100%;height:100%">' + traces + '<circle cx="' + a[0].toFixed(1) + '" cy="' + a[1].toFixed(1) + '" r="5" fill="#1a9850" stroke="#fff" stroke-width="1.5"/><circle cx="' + b[0].toFixed(1) + '" cy="' + b[1].toFixed(1) + '" r="5" fill="#d93025" stroke="#fff" stroke-width="1.5"/>' + marker + '</svg>';
    return '<div class="cpCarte" data-z="' + z + '" data-ox="' + ox + '" data-oy="' + oy + '" data-w="' + W + '" data-h="' + H + '" style="position:relative;width:100%;aspect-ratio:480/540;overflow:hidden;border-radius:8px;margin-top:8px;background:#ddd;touch-action:pan-y"><div class="cpIn" style="position:absolute;left:0;top:0;width:100%;height:100%;transform-origin:0 0">' + tuiles + '<div class="cpFin" style="position:absolute;left:0;top:0;width:100%;height:100%"></div>' + svg + '</div>' + '<span style="position:absolute;right:2px;bottom:2px;font-size:10px;background:rgba(255,255,255,.8);color:#333;padding:0 4px;border-radius:3px">© OpenStreetMap</span></div><p class="doux">' + legend + (C ? ' · Violet : trajet mixte' + (pv ? ' · 🟣 Point de bascule : ' + esc(pivot.nom) : '') : '') + '. Les itinéraires superposés suivent les mêmes coordonnées routières.</p>';
  };
  const zoomer = box => {
    box.dataset.zoom = '1';
    const inn = box.querySelector('.cpIn'), fin = box.querySelector('.cpFin');
    const Z0 = +box.dataset.z, OX = +box.dataset.ox, OY = +box.dataset.oy, W = +box.dataset.w, H = +box.dataset.h, N0 = 2 ** Z0;
    const maxScale = 2 ** Math.max(0, 19 - Z0);
    let s = 1, tx = 0, ty = 0, tm = 0;
    const marques = () => { inn.querySelectorAll('polyline[data-i]').forEach(pl => { pl.setAttribute('stroke-width', (+pl.dataset.w / s).toFixed(3)); if (pl.dataset.d) pl.setAttribute('stroke-dasharray', pl.dataset.d.split(' ').map(x => (x / s).toFixed(2)).join(' ')); }); inn.querySelectorAll('circle').forEach(c => { c.setAttribute('r', ((+c.dataset.r || 5) / s).toFixed(2)); c.setAttribute('stroke-width', ((+c.dataset.sw || 1.5) / s).toFixed(2)); }); };
    const lim = () => { const w = box.clientWidth, h = box.clientHeight; s = Math.max(1, Math.min(maxScale, s)); tx = Math.min(0, Math.max(w * (1 - s), tx)); ty = Math.min(0, Math.max(h * (1 - s), ty)); };
    const fine = () => {
      const k = Math.min(Math.floor(Math.log2(s)), 19 - Z0);
      if (k < 1) { fin.innerHTML = ''; return; }
      const w = box.clientWidth, h = box.clientHeight, f = 2 ** k, t = 256 / f;
      const x0 = (-tx / s) / w * W, y0 = (-ty / s) / h * H, x1 = x0 + W / s, y1 = y0 + H / s;
      const ax = Math.floor((x0 + OX) / t), bx = Math.floor((x1 + OX) / t), ay = Math.floor((y0 + OY) / t), by = Math.floor((y1 + OY) / t);
      if ((bx - ax + 1) * (by - ay + 1) > 36) return;
      const N = N0 * f; let h2 = '';
      for (let a = ax; a <= bx; a++) for (let b = ay; b <= by; b++) if (b >= 0 && b < N) h2 += '<img alt="" referrerpolicy="origin" src="https://tile.openstreetmap.org/' + (Z0 + k) + '/' + (((a % N) + N) % N) + '/' + b + '.png" style="position:absolute;left:' + ((a * t - OX) / W * 100) + '%;top:' + ((b * t - OY) / H * 100) + '%;width:' + (t / W * 100) + '%;height:' + (t / H * 100) + '%">';
      fin.innerHTML = h2;
    };
    box.addEventListener('wheel', e => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); const r = box.getBoundingClientRect(); zoomAt(e.clientX - r.left, e.clientY - r.top, s * (e.deltaY < 0 ? 2 : 0.5)); }, {passive:false});
    const draw = () => { lim(); inn.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + s + ')'; box.style.touchAction = s > 1 ? 'none' : 'pan-y'; marques(); clearTimeout(tm); tm = setTimeout(() => { if (box.isConnected) fine(); }, 180); };
    const zoomAt = (cx, cy, ns) => { const o = s; s = Math.max(1, Math.min(maxScale, ns)); tx = cx - (cx - tx) * (s / o); ty = cy - (cy - ty) * (s / o); draw(); };
    const bt = (txt, top, fn) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = txt; b.style.cssText = 'position:absolute;left:6px;top:' + top + 'px;width:36px;height:36px;border-radius:8px;border:0;background:rgba(255,255,255,.92);color:#222;font:700 20px/1 system-ui;z-index:3;padding:0'; b.onclick = e => { e.stopPropagation(); fn(); }; box.appendChild(b); };
    bt('+', 6, () => zoomAt(box.clientWidth / 2, box.clientHeight / 2, s * 2));
    bt('\u2212', 48, () => zoomAt(box.clientWidth / 2, box.clientHeight / 2, s / 2));
    bt('\u27f2', 90, () => { s = 1; tx = 0; ty = 0; draw(); });
    const marker = inn.querySelector('[data-mix-pivot]');
    if (marker) {
      const note = document.createElement('div');
      note.style.cssText = 'display:none;position:absolute;bottom:22px;left:8px;right:8px;background:#fff;color:#58177a;border:2px solid #8e24aa;border-radius:10px;padding:8px;font-weight:700;z-index:4;text-align:center';
      note.textContent = marker.getAttribute('aria-label');
      box.appendChild(note);
      const toggle = e => { e.stopPropagation(); note.style.display = note.style.display === 'none' ? 'block' : 'none'; };
      marker.addEventListener('click', toggle);
      marker.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(e); } });
    }
    const P = new Map(); let d0 = 0, last = 0;
    box.addEventListener('pointerdown', e => {
      if (e.target.tagName === 'BUTTON' || e.target.closest('[data-mix-pivot]')) return;
      P.set(e.pointerId, [e.clientX, e.clientY]);
      try { box.setPointerCapture(e.pointerId); } catch (_) { }
      if (P.size === 2) { const q = [...P.values()]; d0 = Math.hypot(q[0][0] - q[1][0], q[0][1] - q[1][1]); }
      const n = Date.now();
      if (P.size === 1 && n - last < 300) { const r = box.getBoundingClientRect(); zoomAt(e.clientX - r.left, e.clientY - r.top, s * 2); }
      if (P.size === 1) last = n;
    });
    box.addEventListener('pointermove', e => {
      if (!P.has(e.pointerId)) return;
      const old = P.get(e.pointerId); P.set(e.pointerId, [e.clientX, e.clientY]);
      const r = box.getBoundingClientRect();
      if (P.size === 2) { const q = [...P.values()], d = Math.hypot(q[0][0] - q[1][0], q[0][1] - q[1][1]); if (d0 > 0) zoomAt((q[0][0] + q[1][0]) / 2 - r.left, (q[0][1] + q[1][1]) / 2 - r.top, s * d / d0); d0 = d; }
      else if (P.size === 1 && s > 1) { tx += e.clientX - old[0]; ty += e.clientY - old[1]; draw(); }
    });
    const fini = e => { P.delete(e.pointerId); d0 = 0; };
    box.addEventListener('pointerup', fini); box.addEventListener('pointercancel', fini);
  };
  const dec6 = s => { const o = []; let i = 0, la = 0, lo = 0; while (i < s.length) { let b, sh = 0, rs = 0; do { b = s.charCodeAt(i++) - 63; rs |= (b & 31) << sh; sh += 5; } while (b >= 32); la += (rs & 1) ? ~(rs >> 1) : (rs >> 1); sh = 0; rs = 0; do { b = s.charCodeAt(i++) - 63; rs |= (b & 31) << sh; sh += 5; } while (b >= 32); lo += (rs & 1) ? ~(rs >> 1) : (rs >> 1); o.push([la / 1e6, lo / 1e6]); } return o; };
  const dist = (a, b, c, d) => { const R = 6371, t = Math.PI / 180, x = (c - a) * t, y = (d - b) * t, h = Math.sin(x / 2) ** 2 + Math.cos(a * t) * Math.cos(c * t) * Math.sin(y / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
  const joli = s => String(s).toLowerCase().replace(/(^|[\s\-\/'])([a-zà-ÿ])/g, (m, p, c) => p + c.toUpperCase());
  let PEAGES = null;
  const enregistrerTarif = (prix, conflits, a, b, tarif) => {
    if (a < 0 || b < 0 || !Number.isInteger(a) || !Number.isInteger(b)) return;
    const key = Math.min(a, b) * 1000 + Math.max(a, b);
    const connu = prix.get(key);
    if (!connu) prix.set(key, tarif);
    else if (connu[0] !== tarif[0] || connu[1] !== tarif[1]) conflits.add(key);
  };
  const chargerPeages = async () => {
    if (PEAGES) return PEAGES;
    const j = await fetch('peages-aprr.json').then(r => r.json());
    const prix = new Map(), conflits = new Set();
    // V249 : lecture des 17 000 tarifs par petits paquets (le téléphone reste fluide, l'écran ne se fige plus).
    const lignes = j.p.split(';');
    for (let i = 0; i < lignes.length; i++) { const [a, b, c1, c2, d] = lignes[i].split(','); const x = parseInt(a, 36), y = parseInt(b, 36); enregistrerTarif(prix, conflits, x, y, [c1 / 10, c2 / 10, Number(d)]); if (i % 3000 === 2999) await new Promise(ok => setTimeout(ok, 0)); }
    // V248 : position corrigée de la barrière « St Martin Bellevue A41 N » : la grille officielle (31 km depuis Annecy Centre) la place à la jonction A41/A40 de Saint-Julien, pas à Allonzier.
    const CORR = { 'ST MARTIN BELLEVUE A41 N': [[46.1293, 6.0978], [46.1318, 6.1]] };
    j.g.forEach(g => { if (CORR[g[0]]) g[1] = CORR[g[0]]; });
    PEAGES = { g: j.g, prix, conflits, v: j.v, bretelles: BRETELLES_PEAGE };
    // V233 : stations et liaisons ajoutées (grilles officielles relues) — on ajoute seulement, on ne modifie jamais les 16 918 tarifs d'origine.
    try {
      const o = await fetch('peages-overlay.json').then(r => r.json());
      for (const n of (o.gares || [])) { { const e = PEAGES.g.find(g => g[0] === n.nom); if (!e) PEAGES.g.push([n.nom, n.points]); else if (n.ajout) e[1] = e[1].concat(n.ajout); } }   // V295 : champ « ajout » de l'overlay = points supplémentaires d'une gare déjà en base (ex. Aubagne Est)
      const ix = nom => PEAGES.g.findIndex(g => g[0] === nom);
      for (const q of (o.paires || [])) { const x = ix(q[0]), y = ix(q[1]); enregistrerTarif(prix, conflits, x, y, [q[2], q[3], q[4]]); }
    } catch (_) { /* sans ajouts : tarifs d'origine seuls */ }
    return PEAGES;
  };
  const gareProche = (P, lat, lon, max) => {
    if (!P.gi) { const gi = new Map(); P.g.forEach((g, i) => { if ((P.bretelles || []).some(b => b.id === 'aprr-area-ouvert-' + g[0].toLowerCase().replace(/[^a-z0-9]+/g, '-'))) return; g[1].forEach(p => { const c = Math.floor(p[0] / 0.02) + ',' + Math.floor(p[1] / 0.02); let L = gi.get(c); if (!L) gi.set(c, L = []); L.push([i, p[0], p[1]]); }); }); P.gi = gi; }   // V255 : index par carreaux de 2 km (avant : toutes les gares testées pour chaque point du tracé = écran figé sur téléphone)
    let bi = -1, bd = max; const dl = max / 111, dn = max / (111 * Math.max(0.2, Math.cos(lat * Math.PI / 180)));
    for (let a = Math.floor((lat - dl) / 0.02); a <= Math.floor((lat + dl) / 0.02); a++) for (let b = Math.floor((lon - dn) / 0.02); b <= Math.floor((lon + dn) / 0.02); b++) { const L = P.gi.get(a + ',' + b); if (!L) continue; for (const q of L) { if (Math.abs(q[1] - lat) > dl || Math.abs(q[2] - lon) > dn) continue; const d = dist(lat, lon, q[1], q[2]); if (d < bd || (d === bd && bi >= 0 && q[0] < bi)) { bd = d; bi = q[0]; } } }
    return bi;
  };
  // Positions des kiosques sur les bretelles, distinctes des voies principales.
  const BRETELLES_PEAGE = [{"id":"aprr-area-ouvert-crottet","points":[[46.286644,4.870202],[46.286783,4.870011]],"rampeKm":0.025},{"id":"aprr-area-ouvert-tourneau-syst-me-ouvert","points":[[47.992934,2.677685],[47.992951,2.677478]],"rampeKm":0.012},{"id":"cofiroute-ouvert-joue-les-tours","points":[[47.330783,0.687729],[47.330643,0.687604]],"rampeKm":0.012},{"id":"sanef-la-neuvillette-15","points":[[49.297934,3.99802],[49.297865,3.997804]],"rampeKm":0.025},{"id":"sanef-survilliers-saint-witz-7","points":[[49.08425,2.551614],[49.085339,2.550435]],"rampeKm":0.01},{"id":"cofiroute-ouvert-chambray","points":[[47.3490023,0.7040998],[47.349279,0.7032251],[47.3490671,0.7038808],[47.3492003,0.7034366]],"rampeKm":0.008},{"id":"cofiroute-ouvert-neuille-pont-pierre","points":[[47.5554176,0.5956587],[47.5554788,0.5957593]],"rampeKm":0.025},{"id":"aprr-area-ouvert-chesnes","points":[[45.65556,5.09793],[45.65572,5.09793]],"rampeKm":0.025},{"id":"aprr-area-ouvert-genay","points":[[45.9004394,4.8192932],[45.9002987,4.8194288]],"rampeKm":0.025},{"id":"aprr-area-ouvert-mionnay","points":[[45.8830042,4.8988918],[45.8830818,4.8990785]],"rampeKm":0.025},{"id":"adelac-ouvert-copponex","points":[[46.0500908,6.0805272],[46.0500358,6.0813407]],"rampeKm":0.01},{"id":"adelac-ouvert-cruseilles-a41n","points":[[45.9933364,6.1280537]],"rampeKm":0.008},{"id":"aprr-area-ouvert-chignin-bretelle","points":[[45.5133239,6.0028004],[45.5092056,6.0063453]],"rampeKm":0.008},{"id":"aprr-area-ouvert-saint-exupery","points":[[45.6726614,5.0516071],[45.6727889,5.0512264]],"rampeKm":0.025},{"id":"aprr-area-ouvert-scionzier","points":[[46.0682356,6.5536972],[46.068399,6.5537404]],"rampeKm":0.015},{"id":"aprr-area-ouvert-bonneville-ouest","points":[[46.0730513,6.3821413],[46.0734563,6.3829504]],"rampeKm":0.015},{"id":"aprr-area-ouvert-bonneville-est","points":[[46.0701298,6.4246072],[46.0701874,6.4244577]],"rampeKm":0.012},{"id":"aprr-area-ouvert-cluses-centre","points":[[46.0471507,6.596707],[46.046524,6.5963818]],"rampeKm":0.012},{"id":"atmb-cluses-plein","points":[[46.0469502,6.5966093],[46.0466785,6.5964898]],"rampeKm":0.012},{"id":"atmb-cluses-aval","points":[[46.0481876,6.589297],[46.0489314,6.589564]],"rampeKm":0.012}];
  // Une barrière de bretelle exige le passage sur le segment GPS du trajet.
  const toucheBretelle = (a, b, p, rayon) => {
    if (!a || !b || p[0] < Math.min(a[0], b[0]) - 0.001 || p[0] > Math.max(a[0], b[0]) + 0.001 ||
        p[1] < Math.min(a[1], b[1]) - 0.002 || p[1] > Math.max(a[1], b[1]) + 0.002) return false;
    const scale = Math.cos(p[0] * Math.PI / 180);
    const x = (b[1] - a[1]) * scale, y = b[0] - a[0];
    const length2 = x * x + y * y;
    const t = length2 ? Math.max(0, Math.min(1, ((p[1] - a[1]) * scale * x + (p[0] - a[0]) * y) / length2)) : 0;
    return dist(p[0], p[1], a[0] + t * y, a[1] + t * (b[1] - a[1])) < rayon;
  };
  const prixExact = (P, sh, tms, km) => {
    const f = tms[0], l = tms[tms.length - 1];
    const i0 = f.begin_shape_index, i1 = l.end_shape_index;
    if (!sh[i0] || !sh[i1]) return null;
    const hits = [];
    let der = -2;
    for (let k = i0; k <= i1; k++) { const g = gareProche(P, sh[k][0], sh[k][1], 0.4); if (g >= 0 && g !== der) { hits.push({ g, k }); der = g; } }
    let unkHit = false;
    const unkA13 = [];   // postes démontés de l'A13 (flux libre) : couverts par un couple officiel A13, vérifié après les tronçons
    // V265 : si le tracé passe près d'une gare officielle dont nous n'avons aucun tarif, le prix exact est refusé (jamais de prix partiel).
    if (typeof UNK !== 'undefined') for (let k = i0; k <= i1; k++) { const w = sh[k]; if (!w) continue; for (let u = 0; u < UNK.length; u++) { const z = UNK[u]; if (Math.abs(w[0] - z[0]) < 0.006 && Math.abs(w[1] - z[1]) < 0.009 && dist(w[0], w[1], z[0], z[1]) < (z[0] === 48.78189 || z[0] === 48.8301 ? 0.05 : 0.5) && !hits.some(h => P.g[h.g][1].some(p => dist(z[0], z[1], p[0], p[1]) < 1.0))) { if ([49.32195, 48.98384, 49.23071].includes(z[0])) unkA13.push(k); else unkHit = true; } } }   // V294 : un point sans tarif situé à moins de 1 km d'une gare déjà reconnue sur le tracé (et tarifée) n'est plus bloquant : c'est la même barrière   // V289 : point sans tarif : on continue le calcul pour garder la partie vérifiée (le prix exact reste refusé)
    // V259 : barrières « système ouvert » à tarif fixe : leur tarif est ajouté par le moteur de barrières (overlay) ; ici elles sont seulement retirées de la recherche des couples de gares.
    // V280 (6 nov. 2026) : « CHIGNIN BRETELLE » et « TOURNEAU Système Ouvert » ajoutés après verification exhaustive
    // de la grille AREA/APRR complete (tests/peages-area-grille-complete-chignin-bretelle.test.cjs et
    // tests/peages-aprr-grille-complete-le-tourneau.test.cjs) : ces 2 gares, comme les 8 autres ci-dessous, n'ont
    // aucun tarif point-a-point propre (0 relation dans les 16918+21505 relations officielles) -- seul un tarif
    // fixe « systeme ouvert » existe, porte par le mecanisme des barrieres (overlay). Sans cette entree, une gare
    // isolee rencontree au milieu d'un trajet avec d'autres gares deja tarifees de part et d'autre aurait pu faire
    // refuser (ou dans certains cas silencieusement omettre) le prix du reste du trajet -- cf. le garde-fou ligne
    // ~284 qui verifie que chaque nom ici a bien une barriere correspondante.
    const OUV = { 'CROTTET': [0.8, 1.2], 'FONTAINE-LARIVIERE': [3.1, 4.9], 'GENAY': [1.7, 2.5], 'LUSSE': [6.8, 10.7], 'MIONNAY': [1, 1.5], 'MYENNES': [4.2, 6], 'QUINCIEUX': [3.6, 5.6], 'VICHY': [1.2, 1.9], 'CHIGNIN BRETELLE': [1.0, 1.6], 'TOURNEAU Système Ouvert': [3.8, 5.8], 'BOISSE Système Ouvert': [2.4, 3.9], 'CHESNES': [2.3, 3.6], 'LE CROZET': [4.5, 7.1], 'SAINT EXUPERY': [2.3, 3.6], 'SCIONZIER': [2.3, 4.3], 'BONNEVILLE OUEST': [1.3, 2.3], 'BONNEVILLE EST': [1.7, 3.1], 'CLUSES CENTRE': [2.5, 4.3] }; // V282 : barrières ATMB A40 (grille officielle 2026)
    const bretelles = P.bretelles || [];
    const ouv = [];
    for (let q = hits.length - 1; q >= 0; q--) { if (OUV[P.g[hits[q].g][0]]) { const b = bretelles.find(v => v.id === 'aprr-area-ouvert-' + P.g[hits[q].g][0].toLowerCase().replace(/[^a-z0-9]+/g, '-')); if (!b && !ouv.some(o => o.g === hits[q].g)) ouv.unshift(hits[q]); hits.splice(q, 1); } }
    if (!hits.length && !ouv.length) return null;
    const cum = new Float64Array(sh.length); for (let k = 1; k < sh.length; k++) cum[k] = cum[k - 1] + dist(sh[k - 1][0], sh[k - 1][1], sh[k][0], sh[k][1]);
    const lon = (a, b) => cum[b] - cum[a];   // V247 : distances cumulées (le téléphone ne se fige plus)
    // V254 : A410 (AREA) : la barrière « St Martin Bellevue A410 » facture depuis la jonction A40 (tronçon gratuit jusqu'à La Roche-sur-Foron compris, 37 km au tarif) : la distance se mesure depuis le début/jusqu'à la fin du tronçon à péage ; la gare de Cruseilles, avant la barrière, n'est qu'une bretelle.
    const ENT = 'ST MARTIN BELLEVUE A410';
    const eN = hits.findIndex(q => P.g[q.g][0] === ENT);
    if (eN > 0 && hits.slice(0, eN).every(q => P.g[q.g][0] === 'CRUSEILLES A')) hits.splice(0, eN);
    // V283 : « CRUSEILLES A » sur l'A41 est la jonction de la barrière Adelac (tarifée par le moteur de barrières) : sans passage par l'A410 (St Martin Bellevue), on l'ignore.
    if (eN < 0) for (let q = hits.length - 1; q >= 0; q--) if (P.g[hits[q].g][0] === 'CRUSEILLES A') hits.splice(q, 1);
    // V278 : « VOREPPE BARRIERE » (A48/A49, AREA) facture depuis le début du tronçon à péage (Grenoble → Voreppe compris) : tarif 35 km pour Voreppe → Rives alors que 18 km séparent la barrière de Rives. On accepte la distance mesurée sur le tracé OU depuis le début/jusqu'à la fin du tronçon.
    hits.forEach(q => { if (P.g[q.g][0] === ENT) q.ent = true; if (P.g[q.g][0] === 'VOREPPE BARRIERE') q.vo = true; });
    // V246 : gares « jumelles » (mêmes coordonnées, ex. Dourdan / La Folie-B) : on essaie la plus proche d'abord, puis ses jumelles.
    const jc = new Map();
    const jum = g => { if (jc.has(g)) return jc.get(g); const r = [g]; jc.set(g, r); P.g.forEach((o, i) => { if (i !== g && !OUV[o[0]] && !OUV[P.g[g][0]] && !bretelles.some(b => b.id === 'aprr-area-ouvert-' + o[0].toLowerCase().replace(/[^a-z0-9]+/g, '-')) && o[1].some(p => P.g[g][1].some(q => dist(p[0], p[1], q[0], q[1]) < 0.06))) r.push(i); }); return r; };
    // V245 : un trajet peut traverser plusieurs mailles tarifaires séparées (ex. A41 Annecy→Chambéry puis Chignin→Crolles) : on additionne les tronçons officiels.
    const paire = (x, y) => { const ds = x.ent ? [lon(i0, y.k)] : y.ent ? [lon(x.k, i1)] : [lon(x.k, y.k)]; if (x.vo) ds.push(lon(i0, y.k)); if (y.vo) ds.push(lon(x.k, i1)); for (const a of jum(x.g)) for (const b of jum(y.g)) { if (a === b) continue; const key = Math.min(a, b) * 1000 + Math.max(a, b); const v = P.prix.get(key); if (!v) continue; if (ds.some(d => { const q = v[2] / Math.max(1, d); return q >= 0.7 && q <= 1.9; })) return { v, a, b, conflit: P.conflits?.has(key) }; } return null; };
    const segs = [];
    P.partiel = null;
    let kmV = 0, gap = false;
    let i = 0;
    while (i < hits.length) {
      let ok = null;
      for (let h = hits.length - 1; h > i && !ok; h--) { const p = paire(hits[i], hits[h]); if (p) ok = { h, p }; }
      if (!ok) {
        if (P.g[hits[i].g][0] === 'LA NEUVILLETTE') { i++; continue; }   // V299 : « La Neuvillette » (A4 Reims) est une barrière tarifée par le moteur de barrières : ce n'est pas un trou, on la saute (avant : fausse estimation ≈ sur Ambérieu → Lille)
        // gare isolée sans tarif : tolérée uniquement après le dernier tronçon tarifé, jamais au milieu du trajet
        if (!segs.length) { if (i === 0 && P.g[hits[0].g][0] === 'ST MARTIN BELLEVUE A41 N' && sh.slice(i0, hits[0].k + 1).every(w => w[0] > 46.08)) { i++; continue; } gap = true; i++; continue; }   // V296 : gare isolée : on la saute et on continue pour garder tous les tronçons vérifiés (le prix exact reste refusé)
        // V283 : « ALLONZIER » reliée à l'A41 nord est la même jonction qu'Adelac Cruseilles : sortie là = Adelac seul (barrières), aucun tarif AREA.
        if (hits.slice(i).every(q => P.g[q.g][0] === 'ALLONZIER' || (P.g[q.g][0] === 'ST MARTIN BELLEVUE A41 N' && sh.slice(q.k).every(w => w[0] > 46.08)))) break;
        let lat = false; for (let a = i; a < hits.length; a++) for (let c = a + 1; c < hits.length; c++) if (paire(hits[a], hits[c])) lat = true; if (lat) { gap = true; i++; continue; }
        { const fin = segs[segs.length - 1].h; if (hits.slice(i).some(q => lon(hits[fin].k, q.k) > 1.5)) { gap = true; break; } }   // V265 : une gare sans tarif après le dernier tronçon = prix partiel : refusé
        break;
      }
      if (ok.p.conflit) return null;
      ok.i = i; segs.push(ok); kmV += lon(hits[i].k, hits[ok.h].k); i = ok.h + 1;
      P.partiel = { c1: Math.round(segs.reduce((n, q) => n + q.p.v[0], 0) * 100) / 100, c2: Math.round(segs.reduce((n, q) => n + q.p.v[1], 0) * 100) / 100, km: kmV, det: segs.map(q => joli(P.g[q.p.a][0]) + ' → ' + joli(P.g[q.p.b][0])).join(' + ') };
    }
    if (!segs.length && !ouv.length) return null;
    const r2 = n => Math.round(n * 100) / 100;
    // V246 : Valhalla marque « péage » des tronçons gratuits (rocades, entrées de ville) : le reste après la dernière gare n'est plus refusé ; il contient forcément 0 gare.
    // Seules les gares dont la position est douteuse (voir audit) bloquent le prix.
    const SUSPECTES = ['CRUSEILLES A'];
    const dout = segs.some(q => SUSPECTES.includes(P.g[q.p.a][0]) || SUSPECTES.includes(P.g[q.p.b][0]));
    const nO = ouv.map(o => P.g[o.g][0]);
    const detS = segs.map(q => joli(P.g[q.p.a][0]) + ' → ' + joli(P.g[q.p.b][0]));
    // 01/01/2027 (Voglans → Ifs) : Buchelay, Beuzeville et Dozulé sont compris dans le tarif officiel du couple A13 qui les
    // englobe (ex. Poissy/Orgeval → Caen) ; hors d'un tel couple, le prix exact reste refusé.
    const a13 = n => /N°\d|\(A13\)|\(A813\)/.test(n);
    if (unkA13.some(k => !segs.some(q => a13(P.g[q.p.a][0]) && a13(P.g[q.p.b][0]) && k >= hits[q.i].k && k <= hits[q.h].k))) unkHit = true;
    if (unkHit || gap) return null;
    return { e: segs.length ? joli(P.g[segs[0].p.a][0]) : joli(nO[0]), s: segs.length ? joli(P.g[segs[segs.length - 1].p.b][0]) : joli(nO[nO.length - 1]), c1: r2(segs.reduce((n, q) => n + q.p.v[0], 0)), c2: r2(segs.reduce((n, q) => n + q.p.v[1], 0)), det: detS.length ? detS.join(' + ') : 'Péages à tarif fixe', reste: dout ? 99 : 0, ouv: nO.map(n => n.toLowerCase().replace(/[^a-z0-9]+/g, '-')) };
  };
  // V233 : péages « barrière » (sans gare d'entrée/sortie : ponts, tunnels, barrières pleine voie) — tarifs officiels versionnés, jamais d'estimation.
  let OVERLAY = null;
  const chargerOverlay = async () => {
    if (OVERLAY !== null) return OVERLAY;
    try {
      if (!window.CPPeage) await new Promise((ok, ko) => { const s = document.createElement('script'); s.src = 'peage-engine.js'; s.onload = ok; s.onerror = ko; document.head.appendChild(s); });
      const j = await fetch('peages-overlay.json').then(r => r.json());
      const versions = j.tarifs.map(t => ({ id: t.id, barrier_station_id: t.b || null, vehicle_class: t.c, amount_eur: t.a, status: t.s, effective_from: t.f, effective_to: t.t || null, tariff_context: t.k || null, source_url: t.u == null ? null : j.u[t.u] }));
      const moteur = window.CPPeage.creerMoteur({ versions });
      OVERLAY = { m: window.CPSanefGpsProtection ? window.CPSanefGpsProtection.protectEngine(moteur) : moteur, b: j.barrieres.map(b => BRETELLES_PEAGE.find(v => v.id === b.id) || b), v: j.v };
    } catch (_) { OVERLAY = false; }
    return OVERLAY;
  };
  // Barrières franchies le long du tracé ; une barrière vue sur des points voisins (deux sens) ne compte qu'une fois.
  const barrieresTraversees = (O, sh, i0, i1) => {
    const vus = [], last = new Map();
    let km = 0;
    for (let k = i0; k <= i1; k++) {
      if (!sh[k]) continue;
      const prev = k > i0 ? sh[k - 1] : null;
      if (prev) km += dist(prev[0], prev[1], sh[k][0], sh[k][1]);
      for (const b of O.b) {
        if (!b.points.some(p => b.rampeKm ? toucheBretelle(prev || sh[k], sh[k], p, b.rampeKm) : Math.abs(sh[k][0] - p[0]) < 0.01 && Math.abs(sh[k][1] - p[1]) < 0.015 && dist(sh[k][0], sh[k][1], p[0], p[1]) < 0.3)) continue;
        const old = last.get(b.id);
        // Merge consecutive detections of the same toll independently of sampling density.
        // A new passage requires leaving the detection area and returning after physical travel.
        if (!old || (k > old.k + 1 && km - old.km > (b.rampeKm ? Math.max(0.06, 4 * b.rampeKm) : 0.6))) vus.push({ id: b.id, k });
        last.set(b.id, { k, km });
        // Other distinct barriers can be crossed on the same GPS segment.
      }
    }
    // Cluses Centre and the through motorway are alternative crossings of the same plaza.
    // If GPS geometry intersects both nearby paths, do not claim an exact tariff.
    const centre = vus.filter(v => v.id === 'aprr-area-ouvert-cluses-centre');
    const plein = vus.filter(v => v.id === 'atmb-cluses-plein');
    if (centre.some(c => plein.some(p => c.k === p.k || (Math.abs(c.k-p.k) === 1 && sh[c.k] && sh[p.k] && dist(sh[c.k][0],sh[c.k][1],sh[p.k][0],sh[p.k][1]) < 0.1)))) vus.ambiguous = true;
    return vus;
  };
  const garesTraversees = (P, sh, i0, i1) => { const exclus = new Set((P.bretelles || []).map(b => b.id.replace('aprr-area-ouvert-', '').replace(/-/g, ' ').toUpperCase())); let n = 0, der = -2; for (let k = i0; k <= i1; k++) { if (!sh[k]) continue; const g = gareProche(P, sh[k][0], sh[k][1], 0.4); if (g >= 0 && g !== der && !exclus.has(P.g[g][0])) { n++; der = g; } } return n; };
  // V239 (demande de Laurent à l'époque) : estimation « ≈ » sur les gares officielles les plus proches quand le
  // prix exact manquait. V244 : retiré à la demande de Laurent — avec la grille nationale désormais vérifiée à
  // 100 % (18 826 + 16 918 relations, 0 gap), il ne doit plus jamais s'afficher de prix approché : exact ou rien.
  // V249 : Suisse = autoroutes gratuites AVEC vignette annuelle obligatoire (40 CHF) : message d'avertissement (jamais ajouté au total des péages).
  // 05/12/2026 (Laurent : « divonne les bains est en france ») : les deux derniers points de ce tracé
  // (auparavant [6.15,46.45]→[6.1,46.3]) coupaient tout droit à travers la vallée française du Pays de Gex au
  // lieu de longer la crête du Jura, et classaient donc à tort Divonne-les-Bains et la zone alentour comme
  // suisses. Repositionnés pour passer à l'est de Divonne/Gex (France) tout en gardant Nyon/Crassier/Coppet/
  // Chavannes-de-Bogis (Suisse, VD) du bon côté — voir tests/toll-vignette-suisse-geneve.test.cjs. Limite
  // connue acceptée (résolution communale, pas cadastrale) : Saint-Cergue (hameau-frontière, VD, blotti dans
  // le col du Jura) reste classé hors Suisse — commune minuscule, jamais rencontrée dans les missions AURA ↔
  // Suisse de ce dépôt, contrairement à Divonne-les-Bains qui l'est.
  const CH = [[5.96,46.13],[6.05,46.25],[6.25,46.33],[6.55,46.45],[6.80,46.40],[6.85,46.15],[6.97,46.03],[7.05,45.92],[7.17,45.87],[7.45,45.92],[7.66,45.98],[7.87,45.94],[8.12,46.10],[8.45,46.25],[8.8,46.05],[8.85,45.97],[9.02,45.83],[9.15,45.9],[9.1,46.18],[9.28,46.5],[9.6,46.3],[10.05,46.2],[10.45,46.52],[10.45,46.87],[10.2,46.87],[9.88,47.0],[9.5,47.06],[9.53,47.27],[9.65,47.5],[9.4,47.65],[8.9,47.68],[8.55,47.8],[8.4,47.6],[7.9,47.57],[7.6,47.6],[7.5,47.5],[7.0,47.5],[6.9,47.3],[6.7,47.1],[6.4,46.8],[6.35,46.7],[6.20,46.46],[6.20,46.37],[6.15,46.33]];
  // 05/12/2026 (Laurent : « annecy vers ferney voltaire n'affiche toujours pas la vignette suisse obligatoire ») :
  // le polygone CH ci-dessus trace la frontière le long de la crête du Jura et ignore délibérément (ou par
  // simplification) le canton de Genève, qui forme une quasi-enclave suisse à part, entourée de France sur 95 %
  // de son pourtour et reliée au reste de la Suisse par seulement ~5 km de frontière (cf. ge.ch). Un trajet
  // Annecy → Ferney-Voltaire emprunte typiquement le contournement autoroutier suisse de Genève (A1) : aucun
  // point de ce trajet ne retombait jamais dans CH, donc la vignette n'était jamais signalée, même quand le
  // trajet traverse bien le territoire suisse. Polygone séparé (échelle communale, pas cadastrale — aucune
  // source SIG officielle disponible ici) calé sur les communes frontalières du canton ; volontairement
  // généreux vers l'intérieur du canton plutôt que vers la France : une vignette signalée à tort sur un trajet
  // 100 % français est un faux positif mineur, alors qu'une vignette manquée est une infraction réelle (40 CHF,
  // obligatoire). Sacrifie sciemment la pointe de Soral/Avusy/Laconnex (communes minuscules, frontière à moins
  // de 2 km de Saint-Julien-en-Genevois côté français) pour ne jamais signaler à tort cette ville, bien plus
  // fréquentée dans les missions AURA ↔ Suisse. Vérifié contre Genève-centre, Versoix, Meyrin, Vernier/aéroport,
  // Grand-Saconnex, Troinex/Veyrier, Corsier/Vésenaz, Carouge, Chêne-Bourg, Collonge-Bellerive, Satigny,
  // Plan-les-Ouates (dans le canton) et Ferney-Voltaire, Saint-Julien, Annecy, Thonon, Annemasse, Gex, Viry,
  // Veigy-Foncenex, Saint-Genis-Pouilly (hors du canton) — voir tests/toll-vignette-suisse-geneve.test.cjs.
  // NB : l'anomalie Divonne-les-Bains (France) classée à tort « en Suisse » par le polygone CH ci-dessus
  // (préexistante, indépendante de ce correctif) reste en l'état : elle touche le tracé principal partagé par
  // toute la Suisse et mérite une vérification séparée avant d'y toucher.
  //
  // 12/12/2026 (Laurent : « il faut faire quelque chose pour la vignette déclenchée à la frontière suisse. C'est
  // pas la première fois » — mission Scionzier → Chazay-d'Azergues) : reproduit en direct sur l'app (tracé réel
  // Valhalla ET repli Google), le trajet frôle la pointe sud de la poche ci-dessus (Troinex/Veyrier) à ~260 m
  // sans jamais y entrer — confirmé par géocodage inverse en direct (Nominatim) sur plusieurs dizaines de points
  // le long du tracé réel : Étrembières et Bossey (communes françaises limitrophes, juste au sud de Veyrier et
  // Troinex) déclenchaient à tort la vignette. Les deux derniers sommets de la pointe sud ([6.19,46.152] et
  // [6.15,46.145]) descendaient ~1,5 km trop bas, avalant ce couloir français. Resserrés sur la base des
  // centres communaux réels vérifiés en direct (Troinex 46.1617/6.1478, Veyrier 46.1668/6.1857) avec une marge
  // de sécurité réduite mais non nulle (~300-500 m, choix explicite de Laurent : mieux vaut encore un faux
  // positif occasionnel sur cette frontière très étroite — moins de 1 km par endroits — qu'une vignette
  // manquée). Revérifié contre TOUTES les communes suisses et françaises déjà verrouillées ci-dessus, plus les
  // nouveaux points français confirmés (Étrembières, Bossey, Monnetier-Mornex) — voir
  // tests/toll-vignette-suisse-geneve.test.cjs.
  const CH_GENEVE = [
   [6.09,46.15],[6.06,46.175],[5.99,46.19],[6.00,46.215],[6.035,46.232],[6.085,46.248],
   [6.145,46.268],[6.175,46.295],[6.21,46.302],[6.248,46.308],[6.235,46.255],[6.205,46.218],
   [6.175,46.19],[6.192,46.1645],[6.148,46.157]
  ];
  const dansPolygone = (poly, lat, lon) => { let in_ = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) in_ = !in_; } return in_; };
  const dansCH = (lat, lon) => dansPolygone(CH, lat, lon) || dansPolygone(CH_GENEVE, lat, lon);
  const passeEnSuisse = sh => { let n = 0; for (let k = 0; k < sh.length; k += 4) { if (dansCH(sh[k][0], sh[k][1])) { if (++n >= 3) return true; } else n = 0; } return false; };
  // 05/12/2026 (Laurent : « Annemasse c'est en France donc pas de vignette » — trajet Annemasse → Albertville,
  // 100 % français, signalé à tort comme nécessitant la vignette suisse) : vérifié que dansCH() ne classe à tort
  // aucun point représentatif du centre-ville ni des communes alentour (Ambilly, Juvigny, La Roche-sur-Foron,
  // Bonneville) comme suisse — donc pas un simple bug de polygone. L'hypothèse restante est que le tracé RÉEL
  // « avec péages » reçu du moteur de routage externe emprunte brièvement une route suisse (agglomération
  // Annemasse/Chêne-Bourg/Moillesulaz, littéralement à cheval sur la frontière) — invérifiable depuis ce bac à
  // sable, qui n'a pas accès au moteur de routage réel. En attendant une prochaine reproduction, on capture les
  // points EXACTS qui déclenchent passeEnSuisse() pour obtenir des données de terrain au lieu de deviner.
  const CP_PEAGE_DEBUG_MAX = 20;
  const passeEnSuisseAvecPoints = sh => { let n = 0, courant = []; for (let k = 0; k < sh.length; k += 4) { if (dansCH(sh[k][0], sh[k][1])) { courant.push(sh[k]); if (++n >= 3) return { ok: true, points: courant.slice() }; } else { n = 0; courant = []; } } return { ok: false, points: [] }; };
  const noterPeageDebug = info => { try { const L = window.__cpPeageDebug || (window.__cpPeageDebug = []); L.push(Object.assign({ at: Date.now() }, info)); if (L.length > CP_PEAGE_DEBUG_MAX) L.shift(); } catch (_) {} };
  const NOTE_CH ='<div style="display:block;margin:6px 0;padding:5px 9px;border-radius:8px;background:#fff;color:#b00020;border:2px solid #d52b1e;font-weight:800;font-size:.95em;line-height:1.25">🇨🇭 Vignette suisse : 40 CHF <span style="font-weight:600;font-size:.85em">(à acheter avant la frontière, 1 an · hors total péages)</span></div>';
  // V283 (12 nov. 2026, demande de Laurent) : quand le tarif officiel exact manque, estimation « ≈ » = km à péage × tarif moyen local (médiane des tarifs officiels par case de 1° ; Classe 2 = 1,85 × Classe 1), arrondie à 0,10 €. Jamais ajoutée aux prix exacts.
  const TAUX_KM = {"47,3":0.126,"48,2":0.195,"47,2":0.146,"47,4":0.099,"48,3":0.112,"46,3":0.122,"46,5":0.098,"46,4":0.115,"47,5":0.097,"45,4":0.115,"45,3":0.116,"46,2":0.121,"48,1":0.183,"47,1":0.156,"46,1":0.146,"47,6":0.096,"48,4":0.099,"45,5":0.111,"48,5":0.099,"46,6":0.103,"48,6":0.099,"45,2":0.105,"43,3":0.104,"44,4":0.104,"43,4":0.101,"46,-2":0.103,"46,-1":0.108,"44,0":0.1,"43,0":0.098,"43,-1":0.095,"43,2":0.105,"44,3":0.132,"42,2":0.185,"45,-1":0.105,"48,0":0.182,"47,0":0.149,"47,-1":0.14,"48,-1":0.193,"46,0":0.111,"50,1":0.103,"49,1":0.1,"49,2":0.093,"50,2":0.095,"49,3":0.099,"49,5":0.099,"49,6":0.097,"49,0":0.101};
  // V300 (13 nov. 2026, demande de Laurent) : tarif au km des gares officielles les PLUS PROCHES du tronçon manquant (médiane des tarifs officiels c1/km des paires dont le milieu est dans la case de 0,25° ou ses 8 voisines, ≥ 6 paires) ; repli : médiane par case de 1° (TAUX_KM), puis 0,105.
  const TAUX_FIN = {"188,14":0.125,"189,14":0.125,"192,10":0.168,"191,11":0.157,"188,13":0.128,"191,16":0.099,"190,13":0.129,"190,14":0.125,"191,15":0.102,"190,15":0.11,"191,12":0.138,"192,15":0.099,"189,13":0.129,"193,15":0.102,"193,9":0.174,"192,13":0.13,"188,10":0.129,"188,9":0.123,"192,9":0.171,"191,14":0.123,"193,8":0.175,"189,8":0.126,"192,14":0.118,"192,12":0.145,"189,9":0.134,"191,17":0.098,"192,11":0.159,"193,10":0.17,"191,13":0.129,"189,10":0.135,"189,15":0.11,"194,15":0.104,"194,9":0.169,"193,12":0.154,"190,8":0.151,"193,11":0.165,"193,13":0.132,"187,12":0.127,"185,21":0.1,"187,17":0.098,"188,15":0.118,"186,18":0.096,"183,20":0.11,"186,23":0.098,"186,20":0.094,"185,20":0.097,"184,21":0.108,"186,22":0.097,"186,19":0.093,"186,12":0.125,"187,13":0.126,"184,20":0.101,"186,15":0.122,"188,22":0.092,"190,17":0.097,"189,16":0.098,"188,20":0.093,"186,13":0.124,"186,21":0.094,"190,20":0.095,"183,16":0.118,"189,22":0.093,"188,16":0.099,"182,14":0.118,"184,22":0.127,"184,15":0.118,"190,21":0.094,"184,16":0.118,"187,14":0.125,"187,21":0.093,"188,19":0.094,"187,18":0.096,"188,18":0.096,"186,14":0.123,"185,15":0.12,"190,19":0.095,"182,13":0.118,"183,15":0.118,"188,17":0.097,"182,15":0.117,"190,9":0.155,"189,11":0.135,"188,12":0.13,"187,11":0.127,"186,11":0.124,"188,11":0.132,"192,7":0.151,"189,12":0.133,"186,8":0.127,"187,8":0.117,"191,8":0.161,"191,7":0.15,"188,7":0.114,"190,12":0.136,"191,10":0.166,"187,7":0.125,"188,6":0.116,"191,9":0.169,"189,18":0.096,"188,23":0.091,"187,20":0.093,"187,22":0.094,"187,15":0.121,"190,22":0.094,"190,16":0.098,"189,21":0.093,"191,21":0.095,"185,17":0.118,"189,17":0.097,"188,21":0.092,"185,22":0.104,"186,16":0.12,"191,22":0.095,"188,24":0.094,"189,19":0.095,"191,19":0.096,"184,14":0.119,"190,18":0.097,"189,20":0.094,"185,23":0.109,"185,16":0.12,"187,10":0.126,"192,8":0.166,"187,16":0.109,"192,18":0.097,"190,10":0.153,"193,17":0.098,"193,18":0.097,"190,11":0.144,"191,18":0.097,"186,10":0.122,"187,19":0.093,"193,14":0.107,"192,19":0.097,"193,16":0.1,"192,16":0.096,"186,17":0.118,"185,12":0.122,"193,19":0.097,"185,11":0.119,"185,19":0.095,"185,14":0.122,"183,21":0.126,"184,19":0.098,"183,22":0.132,"187,23":0.094,"189,25":0.091,"189,24":0.093,"191,24":0.092,"192,22":0.096,"189,23":0.092,"186,24":0.099,"193,24":0.097,"192,24":0.093,"190,23":0.092,"189,26":0.096,"192,21":0.096,"187,24":0.097,"191,20":0.096,"184,13":0.12,"192,20":0.096,"184,12":0.118,"183,14":0.118,"183,13":0.118,"183,19":0.1,"182,12":0.118,"184,18":0.117,"191,23":0.094,"192,23":0.094,"192,17":0.096,"185,13":0.122,"186,9":0.122,"188,8":0.114,"187,9":0.119,"185,10":0.112,"194,18":0.098,"193,23":0.096,"194,21":0.097,"194,22":0.097,"191,25":0.09,"194,20":0.097,"195,12":0.125,"194,16":0.1,"195,18":0.104,"194,12":0.147,"195,11":0.184,"194,13":0.12,"194,17":0.098,"193,20":0.096,"194,14":0.104,"194,11":0.166,"195,15":0.112,"195,16":0.109,"194,10":0.167,"195,14":0.107,"193,21":0.096,"195,22":0.097,"195,21":0.098,"194,19":0.098,"183,12":0.117,"182,10":0.114,"183,18":0.118,"186,7":0.132,"184,11":0.101,"184,17":0.118,"182,9":0.113,"183,11":0.107,"183,17":0.118,"182,11":0.113,"195,23":0.097,"194,23":0.097,"193,22":0.096,"195,20":0.101,"183,10":0.112,"190,7":0.146,"183,9":0.112,"184,8":0.13,"186,25":0.108,"184,23":0.136,"191,6":0.145,"187,6":0.131,"183,8":0.114,"184,10":0.105,"184,9":0.112,"195,17":0.106,"192,25":0.092,"190,24":0.092,"187,25":0.101,"182,23":0.13,"183,23":0.133,"182,22":0.129,"181,21":0.127,"181,22":0.126,"182,21":0.127,"182,24":0.136,"181,24":0.14,"181,25":0.148,"182,25":0.143,"183,24":0.131,"181,23":0.127,"181,20":0.125,"182,20":0.125,"180,20":0.11,"180,21":0.125,"180,24":0.148,"180,22":0.125,"195,13":0.109,"195,19":0.103,"193,25":0.096,"192,6":0.14,"174,15":0.104,"177,16":0.112,"175,16":0.107,"176,16":0.111,"173,14":0.107,"174,16":0.101,"176,3":0.102,"175,3":0.106,"175,4":0.096,"176,2":0.106,"187,-6":0.109,"187,-5":0.112,"184,-5":0.114,"186,-4":0.115,"186,-5":0.111,"185,-5":0.112,"184,-4":0.113,"176,1":0.14,"178,18":0.106,"175,18":0.102,"174,17":0.09,"176,18":0.104,"175,17":0.099,"177,18":0.107,"172,-1":0.09,"173,-3":0.124,"173,-4":0.124,"173,-1":0.11,"178,19":0.104,"176,19":0.105,"177,19":0.105,"175,19":0.104,"178,17":0.109,"177,17":0.109,"176,17":0.106,"188,-5":0.113,"187,-4":0.117,"187,-3":0.122,"188,-4":0.117,"185,-3":0.115,"187,-2":0.128,"186,-3":0.118,"184,-3":0.111,"173,13":0.109,"174,14":0.108,"173,15":0.101,"175,15":0.111,"188,-6":0.114,"179,19":0.103,"173,11":0.11,"177,13":0.127,"173,10":0.11,"175,13":0.113,"172,9":0.113,"172,8":0.112,"173,12":0.11,"174,13":0.109,"171,9":0.123,"172,10":0.112,"174,12":0.111,"176,13":0.124,"182,-3":0.109,"183,-3":0.111,"183,-4":0.113,"181,-3":0.114,"177,6":0.106,"177,5":0.106,"176,6":0.099,"176,5":0.099,"173,-2":0.112,"177,14":0.12,"171,10":0.115,"175,14":0.115,"176,14":0.119,"173,8":0.108,"175,5":0.09,"181,19":0.102,"185,-4":0.115,"189,-3":0.119,"188,-3":0.123,"186,-2":0.12,"190,-2":0.128,"191,-1":0.129,"179,-1":0.117,"190,-1":0.133,"181,7":0.107,"185,-2":0.112,"179,6":0.126,"178,6":0.109,"178,5":0.109,"174,20":0.107,"177,1":0.103,"177,0":0.125,"177,2":0.102,"186,-6":0.107,"175,20":0.104,"177,20":0.105,"176,20":0.105,"178,20":0.104,"178,-1":0.111,"177,-1":0.14,"172,0":0.089,"172,1":0.092,"171,12":0.111,"172,14":0.108,"172,13":0.108,"170,11":0.117,"171,11":0.112,"176,15":0.115,"173,0":0.104,"172,2":0.093,"172,3":0.111,"172,12":0.11,"172,11":0.111,"177,15":0.115,"179,-2":0.107,"180,19":0.101,"177,12":0.128,"173,9":0.111,"175,12":0.113,"172,7":0.105,"173,7":0.101,"171,8":0.123,"173,6":0.1,"174,11":0.111,"183,-2":0.107,"182,16":0.118,"176,12":0.125,"174,10":0.11,"179,0":0.107,"180,0":0.111,"180,1":0.109,"179,1":0.109,"185,-1":0.107,"184,-2":0.106,"182,-2":0.105,"172,6":0.1,"178,-2":0.136,"174,19":0.104,"174,5":0.1,"174,-5":0.118,"181,8":0.117,"181,9":0.116,"174,6":0.1,"178,12":0.128,"181,6":0.1,"182,17":0.118,"180,-3":0.125,"180,-2":0.12,"181,-2":0.114,"182,8":0.113,"173,22":0.102,"173,23":0.104,"173,24":0.114,"173,25":0.121,"173,26":0.123,"174,22":0.106,"175,22":0.107,"176,23":0.111,"175,23":0.106,"177,24":0.114,"177,23":0.114,"193,3":0.131,"192,2":0.131,"194,4":0.142,"193,4":0.13,"191,3":0.128,"193,5":0.132,"193,6":0.131,"192,4":0.131,"192,3":0.13,"193,2":0.149,"193,1":0.153,"195,4":0.132,"194,7":0.159,"191,4":0.143,"188,-2":0.136,"192,0":0.129,"195,1":0.188,"191,0":0.13,"192,-1":0.129,"194,0":0.179,"193,-2":0.135,"193,0":0.153,"194,1":0.179,"192,1":0.131,"192,-2":0.131,"193,7":0.16,"191,5":0.15,"189,-1":0.157,"191,1":0.13,"191,2":0.128,"190,0":0.132,"191,-3":0.132,"194,3":0.178,"190,5":0.149,"190,6":0.145,"186,6":0.14,"194,2":0.18,"190,1":0.138,"191,-2":0.127,"189,0":0.172,"188,-1":0.149,"187,-1":0.133,"194,-1":0.181,"185,6":0.145,"189,3":0.128,"189,5":0.15,"190,4":0.148,"189,4":0.146,"189,6":0.147,"185,5":0.166,"185,7":0.138,"189,7":0.134,"184,7":0.14,"185,9":0.118,"190,2":0.135,"192,5":0.136,"190,3":0.137,"187,2":0.108,"186,-1":0.118,"187,1":0.108,"186,0":0.11,"184,-1":0.104,"186,1":0.108,"188,2":0.109,"183,0":0.107,"185,8":0.132,"185,4":0.182,"183,-1":0.106,"193,-1":0.139,"195,3":0.19,"192,-4":0.207,"190,-3":0.132,"184,0":0.106,"185,0":0.107,"187,0":0.12,"194,-2":0.184,"202,6":0.109,"201,6":0.11,"201,7":0.11,"200,7":0.11,"200,8":0.111,"199,8":0.11,"199,7":0.11,"198,8":0.113,"198,7":0.111,"197,8":0.103,"200,6":0.113,"197,7":0.103,"202,9":0.102,"202,10":0.095,"201,10":0.095,"201,11":0.088,"200,11":0.089,"200,12":0.086,"199,12":0.09,"199,13":0.094,"198,13":0.095,"198,14":0.095,"199,14":0.091,"198,15":0.095,"197,15":0.121,"201,9":0.102,"200,9":0.105,"200,10":0.09,"199,11":0.095,"198,12":0.095,"199,9":0.106,"199,10":0.1,"201,12":0.086,"200,13":0.095,"198,11":0.105,"197,13":0.113,"198,10":0.111,"197,10":0.12,"197,12":0.113,"196,13":0.12,"196,17":0.12,"196,18":0.12,"196,19":0.12,"196,20":0.109,"196,21":0.1,"196,22":0.098,"196,23":0.097,"196,24":0.097,"196,25":0.096,"196,26":0.101,"196,27":0.112,"195,24":0.097,"195,28":0.115,"195,25":0.096,"195,26":0.101,"195,27":0.112,"195,29":0.12,"198,1":0.11,"198,2":0.105,"198,3":0.1,"198,4":0.1,"196,-1":0.116,"197,0":0.112,"197,-1":0.113,"197,1":0.108,"197,2":0.103,"196,1":0.11,"197,3":0.101,"196,2":0.106,"197,4":0.099,"196,4":0.102,"196,3":0.103,"196,5":0.101,"196,6":0.113,"195,7":0.119,"174,25":0.119,"174,26":0.121,"173,27":0.13,"174,28":0.131,"174,29":0.13,"175,29":0.13,"189,-4":0.122,"189,-6":0.133,"189,-5":0.123,"195,2":0.179,"192,-3":0.146,"190,-4":0.132,"189,-2":0.129,"191,-4":0.187,"190,-5":0.184,"191,-5":0.238,"174,-6":0.122,"195,-1":0.188,"195,0":0.184,"174,23":0.106,"172,23":0.109,"172,22":0.098,"175,24":0.11,"174,24":0.113,"175,25":0.118,"174,27":0.124,"176,26":0.118,"175,26":0.12,"176,27":0.118,"180,3":0.106,"180,2":0.104,"178,16":0.111,"178,13":0.126,"180,4":0.12,"180,5":0.137,"182,19":0.11,"179,18":0.105,"176,4":0.099,"175,-2":0.14,"176,-2":0.14,"175,-1":0.14,"174,-2":0.14,"177,-2":0.14,"196,8":0.119,"199,6":0.115,"202,8":0.117,"196,10":0.12,"196,14":0.119,"196,15":0.12,"196,16":0.12,"174,21":0.107,"173,-6":0.122,"173,5":0.1,"195,10":0.195,"175,-3":0.14,"175,0":0.14,"175,1":0.14,"175,2":0.14,"176,0":0.14,"174,-1":0.14,"174,0":0.14,"174,1":0.14,"176,-1":0.14,"175,-4":0.14,"174,-4":0.14,"174,-3":0.14,"174,2":0.14,"173,1":0.14,"196,12":0.105,"172,24":0.121,"203,8":0.118};
  const approx = (sh, tms, km, V, B) => { try { let s = 0, n = 0; for (const m of tms) { const a = m.begin_shape_index, b = m.end_shape_index, pas = Math.max(1, Math.floor((b - a) / 25)); for (let k = a; k <= b; k += pas) { const w = sh[k]; if (!w) continue; const r = TAUX_FIN[Math.floor(w[0] * 4) + ',' + Math.floor(w[1] * 4)] ?? TAUX_KM[Math.floor(w[0]) + ',' + Math.floor(w[1])]; s += r !== undefined ? r : 0.105; n++; } } if (!n || !(km >= 1)) return ''; let mt = false; for (const m of tms) for (let k = m.begin_shape_index; k <= m.end_shape_index && !mt; k++) { const w = sh[k]; if (w && (dist(w[0], w[1], UNK[7][0], UNK[7][1]) < 0.4 || dist(w[0], w[1], UNK[8][0], UNK[8][1]) < 0.4)) mt = true; }   // V298 : Montesson (A14, flux libre) compté en estimation ≈
    const tx = s / n, vk = V && V.km > 0 ? Math.min(V.km, km) : 0, mk = Math.max(0, km - vk), m1 = Math.round(mk * tx * 10) / 10, m2 = Math.round(m1 * 1.85 * 10) / 10, v1 = (V ? V.c1 : 0) + (B ? B.c1 : 0), v2 = (V ? V.c2 : 0) + (B ? B.c2 : 0), c1 = Math.round((v1 + m1 + (mt ? 10.8 : 0)) * 10) / 10, c2 = Math.round((v2 + m2 + (mt ? 20 : 0)) * 10) / 10; return '<div class="rd gros c1"><span>Classe 1 (trajet complet, estimation)</span><b>≈ ' + euro(c1) + '</b></div><div class="rd gros c2"><span>Classe 2 (trajet complet, estimation)</span><b>≈ ' + euro(c2) + '</b></div>' + ((V && V.c1 > 0) || B ? '<div class="rd sub"><span>✅ Partie vérifiée (tarif officiel) : ' + ((V && V.c1 > 0) ? V.det : '') + (B ? ((V && V.c1 > 0) ? ' + ' : '') + 'barrière(s) : ' + B.noms : '') + ' = ' + euro(v1) + ' (Classe 1) · ' + euro(v2) + ' (Classe 2)</span></div>' : '<div class="rd sub"><span>✅ Partie vérifiée : aucune (aucun tronçon de ce trajet n’a un tarif officiel exact).</span></div>') + '<div class="rd sub"><span>⚠️ Partie manquante (estimée) : ' + Math.round(mk) + ' km à péage × tarif moyen local = ≈ ' + euro(m1) + ' (Classe 1) · ≈ ' + euro(m2) + ' (Classe 2), à 10-15 % près. Le tarif officiel exact de ce tronçon manque.</span></div>' + (mt ? '<div class="rd sub"><span>⚠️ Dont péage de Montesson (A14) : ≈ 10,80 € en classe 1 · ≈ 20 € en classe 2, déjà compté dans le total (flux libre ; gratuit en semaine à partir du 16 nov. 2026 pendant la fermeture de l’A13 : le prix réel peut donc être plus bas).</span></div>' : ''); } catch (_) { return ''; } };
  // V286 (12 nov. 2026, demande de Laurent) : péages ITALIENS estimés (aucune grille italienne en base) : km à péage situés en Italie × 0,08 €/km (moyenne nationale : Milan-Rome 563 km = 44,40 €, soit 0,079 €/km), Classe 2 = 1,15 × Classe 1. Toujours affiché « ≈ », jamais comme prix exact.
  const IT_POLY = [[7.53,43.78],[7.02,44.25],[6.63,44.9],[6.7,45.15],[6.9,45.85],[7.17,45.87],[7.45,45.92],[7.87,45.94],[8.45,46.25],[8.8,46.0],[9.05,45.83],[9.1,46.18],[9.3,46.5],[10.45,46.52],[10.45,46.87],[11.2,46.97],[12.2,47.08],[13.7,46.52],[13.6,45.65],[14.5,45.0],[19.0,40.5],[16.5,37.9],[15.6,37.9],[12.0,40.0],[9.5,43.5]];
  const dansIT = (lat, lon) => { let in_ = false; for (let i = 0, j = IT_POLY.length - 1; i < IT_POLY.length; j = i++) { const [xi, yi] = IT_POLY[i], [xj, yj] = IT_POLY[j]; if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) in_ = !in_; } return in_; };
  const italie = (sh, tms) => { try { let km = 0, eur = 0; const taux = (la, lo) => (la > 45.45 && la < 45.95 && lo > 6.9 && lo < 8.0) ? 0.145 : (la > 44.95 && la < 45.25 && lo > 6.65 && lo < 7.45) ? 0.23 : 0.08; for (const m of tms) { const a = m.begin_shape_index, b = m.end_shape_index; if (!(b > a)) continue; const pas = Math.max(1, Math.floor((b - a) / 40)); let n = 0, d = 0, s = 0; for (let k = a; k <= b; k += pas) { const w = sh[k]; if (!w) continue; n++; if (dansIT(w[0], w[1])) { d++; s += taux(w[0], w[1]); } } if (n) { const L = Number(m.length) || 0; km += L * d / n; eur += L * s / n; } } if (km < 1) return null; const c1 = Math.round(eur * 10) / 10; return { km, c1, c2: Math.round(c1 * 1.15 * 10) / 10 }; } catch (_) { return null; } };
  const itNote = (IT, v1, v2) => IT ? '<div class="rd sub"><span>✅ Partie française vérifiée (tarif officiel) : ' + euro(v1) + ' (Classe 1) · ' + euro(v2) + ' (Classe 2)</span></div><div class="rd sub"><span>⚠️ Partie italienne manquante (estimée) : ' + Math.round(IT.km) + ' km × ' + (IT.c1 / IT.km).toFixed(3).replace('.', ',') + ' €/km (plaine 0,08 ; Val d’Aoste 0,145 ; Val de Suse 0,23) = ≈ ' + euro(IT.c1) + ' (Classe 1) · ≈ ' + euro(IT.c2) + ' (Classe 2), à ± 20 % près.</span></div>' : '';
  const BK = (cls, titre, h) => '<div class="bk bkC ' + cls + '"><div class="bkt">' + titre + '</div>' + h + '</div>';
  const valRoute = async (body) => { let err = null; for (let n = 0; n < 4; n++) { try { const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 25000); const rr = await fetch('https://valhalla1.openstreetmap.de/route', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal }); clearTimeout(to); if (rr.ok) return await rr.json(); err = new Error('http ' + rr.status); } catch (e) { err = e; } await new Promise(s => setTimeout(s, 1500 * (n + 1))); } throw err; };
  // V250 : tout le calcul du péage se fait dans un « worker » (second fil du téléphone) : l'écran ne peut plus se figer, même sur un téléphone lent.
  // V265 : gares de péage officielles (liste du ministère) dont nous n'avons aucun tarif : un trajet qui passe à moins de 500 m n'a pas de prix exact.
  // V279 (5 nov. 2026, audit complet contre data/gares-peage-officiel.json — data.gouv.fr, MTE 2025, 1266 points)
  // corrigé le même jour : l'audit initial comparait ces points au GPS connu (peages-aprr.json + peages-overlay.json
  // + UNK) mais avait OUBLIÉ de vérifier aussi contre overlay.barrieres (mécanisme séparé, cf. barrieresTraversees())
  // — ce qui avait fait ajouter ici, à tort, 11 points déjà correctement tarifés par ce mécanisme (Cluses Aval,
  // Dordives Est, Saint Witz, Nangy, BPV Nord Saugnacq-et-Muret, BPV Sud Castets, Gares de Saint Germain, Bouville,
  // Péage Pont Tancarville, Péage Pont Normandie, Puymorens A-PO) : les y laisser aurait BLOQUÉ à tort des trajets
  // déjà correctement calculés. Seuls 6 points restent de véritables angles morts (aucun tarif nulle part) : Audomarois
  // B (secteur Saint-Omer/A26, à 0,6-0,7 km de la gare tarifée « CALAIS » — au-delà du seuil de détection de barrière
  // 0,3 km, donc traité comme un point distinct), St Michel amont (A43), Fréjus Est (A8), Le Mans Ouest (A11),
  // Buchelay BPV et Dozulé BPV Nord (A13). Voir tests/peages-audit-officiel-data-gouv-gaps.test.cjs.
  // Recherche du 5 nov. 2026 (sources officielles SANEF, cf. tests/peages-buchelay-dozule-flux-libre.test.cjs) :
  // Buchelay et Dozulé ne sont PAS de simples angles morts temporaires -- les deux gares ont été démontées
  // (dépose de l'auvent/portique de péage classique) et remplacées par le péage « flux libre » (sans arrêt, sans
  // barrière physique, facturation par portique de détection sur la base du trajet complet). Ce mécanisme est
  // structurellement incompatible avec notre modèle (un montant fixe classe1/classe2 par point physique unique) :
  // aucun « prix barrière » classe1/classe2 n'existe plus à proprement parler à ces deux points. Le blocage par
  // UNK ("prix exact non disponible") n'est donc pas une lacune provisoire à combler mais la représentation
  // correcte et définitive pour ces deux points, tant que l'app ne modélise pas la tarification multi-portique.
  // Correction supplémentaire du 6 nov. 2026 (cf. tests/peages-unk-type-ech-vs-bpv.test.cjs) : le référentiel
  // officiel distingue deux types de points, champ « type » dans data/gares-peage-officiel.json — « Bpv »
  // (Barrière Pleine Voie, une vraie barrière de péage à tarif fixe, comme Buchelay/Dozulé ci-dessus) et « Ech »
  // (Échangeur, un simple point d'entrée/sortie SANS tarif propre — le prix dépend du couple entrée/sortie réel du
  // trajet, cf. le mécanisme « système ouvert » déjà en place pour Tarare Est/Dordives/Vallée de la Hem). Les 4
  // angles morts restants (Audomarois B, St Michel amont, Fréjus Est, Le Mans Ouest) sont TOUS de type « Ech », pas
  // « Bpv » : chercher un « tarif de barrière » pour eux était donc la mauvaise question. S'ils ont un prix, c'est
  // une relation point-à-point avec leur vraie destination/origine de trajet, à retrouver dans la grille officielle
  // complète de l'exploitant concerné (SFTRF pour St Michel/A43, ESCOTA pour Fréjus/A8, COFIROUTE pour Le Mans/A11,
  // SANEF pour Audomarois/A26) -- pas dans un simple tableau de tarifs agrégés trouvé par recherche web. En
  // attendant cette grille complète, UNK reste la représentation correcte (aucun prix inventé, aucune omission
  // silencieuse).
  // Résolu le 6 nov. 2026 (cf. tests/peages-frejus-est-escota.test.cjs) : « Fréjus Est » (A8) retiré de UNK.
  // Laurent a fourni localement la grille complète ESCOTA 2026 (A8/A52/A57/A50/A51) ; validée contre 123 relations
  // déjà PROUVE sans aucune divergence, elle donne FREJUS EST -> MANDELIEU = 3,0/4,7 € (relation PROUVE, à 17,6-
  // 18,0 km de Mandelieu et 1,16-1,23 km de « Frejus Ouest » -- au-delà des deux seuils de prudence, point distinct
  // confirmé). Ajouté à overlay.gares/overlay.paires. Les 3 autres angles morts (Audomarois B, St Michel amont, Le
  // Mans Ouest) restent dans UNK : la grille locale AREA confirme qu'aucun tarif séparé n'existe pour « St Michel
  // amont » (seules ST MICHEL MAURIENNE BAR/ECH, déjà connues, y figurent), et la grille locale SANEF confirme la
  // même absence pour « Audomarois B ». La grille locale COFIROUTE (réseau A11/A28/A85 complet, 722 Ko) confirme la
  // même absence pour « Le Mans Ouest » (seules LE MANS ZI NORD/SUD, CENTRE UNIVERSITÉ et SUD, toutes déjà connues,
  // y figurent). Les 3 restants ne sont donc pas des lacunes de recherche mais une absence CONFIRMÉE de tarif
  // publié à ces points (cohérent avec leur type « Ech ») : rien à chercher de plus, UNK reste définitivement
  // correct pour eux, à moins qu'une future grille officielle ne liste explicitement un tarif.
  // Ajouté le 7 nov. 2026 : « Ronai BPV » (A0088/A88, barrière pleine voie en système ouvert, sortie 12 à côté de
  // Nécy). Découvert en intégrant le réseau ALICORNE (voir tests/peages-alicorne-a88-falaise-sees.test.cjs) : la
  // grille tarifaire officielle ALICORNE 2026 reçue ne mentionne pas Rônai (seulement les 7 gares d'échangeur
  // Falaise Ouest/Falaise sud/Nécy/Argentan ouest/Argentan sud/Mortrée/Sées), donc aucun tarif n'est inventé pour
  // cette barrière distincte (à 0,9-1,3 km de Nécy, donc pas un doublon).
  // Nettoyage du 7 nov. 2026 (cf. tests/peages-unk-nettoyage-points-resolus.test.cjs) : 34 des 62 coordonnées
  // UNK ci-dessous correspondaient en réalité à des gares DEJA résolues (GPS + tarif(s) officiels ajoutés lors de
  // sessions antérieures ou de cette session même — Antibes, Cagnes-est, Cagnes-ouest, Nice St-Isidore, Cassis,
  // La Ciotat, Cannet-de-Meyreuil, COUDOUX, AIX-EN-PROVENCE, PUGET-VILLE, Carnoules, BANDOL, TOULOUSE-SUD/OUEST,
  // TONNAY-CHARENTE, CAPBRETON, BAYONNE NORD, BENESSE, BIRIATOU, Mansac Terrasson, Thenon Est, La Bachellerie,
  // ST-JEAN-LES-DEUX-JUMEAUX, Les Adrets, AURIOL, et les 5 barrières "système ouvert" Cofiroute Tours-Chambray-
  // Joué-lès-Tours-Monts-Sorigny-Neuillé-Pont-Pierre, sapn-chambourcy) : la source d'origine de ces 62 points
  // (audit data.gouv.fr du 5 nov. 2026, cf. commentaire ci-dessus) avait figé une photo à un instant T, mais le
  // tableau n'avait jamais été remis à jour au fur et à mesure que ces gares étaient résolues par la suite — un
  // bug silencieux : UNK bloque INCONDITIONNELLEMENT tout calcul de prix (V265, prixExact()) dès qu'un trajet
  // passe à moins de 0,5 km de l'une de ces coordonnées, même quand un tarif officiel existe désormais pour ce
  // point précis. Chaque coordonnée retirée a été vérifiée à moins de 0,15 km (très en dessous du seuil de
  // fusion jumelle 0,06 km pour la plupart, le reste restant largement en dessous du seuil barrière 0,3 km) du
  // point résolu correspondant, ET ce point possède au moins 1 relation tarifaire officielle déjà en base (1 à
  // 49 selon les cas) — jamais une estimation : seules des coordonnées réellement identiques au point déjà
  // prouvé ont été retirées. Les 28 coordonnées restantes n'ont aucune correspondance à moins de 0,2 km (plus
  // proche résidu : 0,207 km, un point clairement distinct) et restent donc des angles morts réels.
  // V291 : point UNK n°12 (échangeur A26 Châlons-Mourmelon, sur la voie principale) retiré : la gare CHALONS MOURMELON a 97 tarifs officiels en base ; système fermé, passer devant la sortie ne coûte rien.
  // V292 : point UNK (plaza de Saint-Arnoult, A10, entre La Folie-Bessin et Dourdan) retiré : son tarif (1,70 € / 4,10 €, 1er février 2026) est déjà la paire LA FOLIE-B/PARIS ↔ Dourdan en base ; les paires qui partent de La Folie (ex. Ablis 3,70 / 5,70) l'incluent.
  // V293 : les 2 points UNK de la barrière d'Antibes (A8) retirés : ils sont maintenant des points de la gare « Antibes » (overlay), qui a 32 paires officielles (Antibes ↔ Mandelieu 1,70 / 2,60, Cagnes-ouest 1,70 / 2,50, etc.).
  const UNK = [[43.64504,1.49789],[43.63298,-1.39072],[43.46097,-1.50276],[43.37197,-1.67746],[43.51232,-1.22256],[48.94757,3.04036],[43.14434,5.76838],[48.91342,2.16271],[48.91354,2.15809],[49.32195,0.30849],[43.20492,5.59053],[43.64715,1.50769],[48.78189,2.15976],[48.8301,2.1485],[48.8714,2.15683],[50.72292,2.16534],[50.7231,2.16714],[45.21646,6.46587],[47.98195,0.05435],[48.98384,1.68125],[49.23071,-0.07124],[48.8162,-0.12907],[48.81622,-0.12936]];
  let WK = null, WKID = 0; const WKATT = new Map();
  const CODE_WORKER = () => 'const BRETELLES_PEAGE=' + JSON.stringify(BRETELLES_PEAGE) + ';const UNK=' + JSON.stringify(UNK) + ';const dist=' + dist + ';const joli=' + joli + ';const gareProche=' + gareProche + ';const enregistrerTarif=' + enregistrerTarif + ';const prixExact=' + prixExact + ';const garesTraversees=' + garesTraversees + ';' +
    'let P=null;const charger=async base=>{const j=await (await fetch(base+"peages-aprr.json")).json();const prix=new Map(),conflits=new Set();for(const s of j.p.split(";")){const [a,b,c1,c2,d]=s.split(",");const x=parseInt(a,36),y=parseInt(b,36);enregistrerTarif(prix,conflits,x,y,[c1/10,c2/10,Number(d)]);}' +
    'const CORR={"ST MARTIN BELLEVUE A41 N":[[46.1293,6.0978],[46.1318,6.1]]};j.g.forEach(g=>{if(CORR[g[0]])g[1]=CORR[g[0]];});const Q={g:j.g,prix,conflits,v:j.v,bretelles:BRETELLES_PEAGE};' +
    'try{const o=await (await fetch(base+"peages-overlay.json")).json();for(const n of (o.gares||[])){{const e=Q.g.find(g=>g[0]===n.nom);if(!e)Q.g.push([n.nom,n.points]);else if(n.ajout)e[1]=e[1].concat(n.ajout);}}const ix=nom=>Q.g.findIndex(g=>g[0]===nom);for(const q of (o.paires||[])){const x=ix(q[0]),y=ix(q[1]);enregistrerTarif(prix,conflits,x,y,[q[2],q[3],q[4]]);}}catch(_){}return Q;};' +
    'onmessage=async e=>{const m=e.data;try{if(!P)P=await charger(m.base);const x=prixExact(P,m.sh,m.tms,0);const n=garesTraversees(P,m.sh,m.i0,m.i1);const h=[];if(m.hits){let der=-2;for(let k=m.i0;k<=m.i1;k++){const g=gareProche(P,m.sh[k][0],m.sh[k][1],0.4);if(g>=0&&g!==der){h.push([m.sh[k][0],m.sh[k][1],P.g[g][0]]);der=g;}}}postMessage({id:m.id,x,n,v:P.v,h,part:P.partiel});}catch(err){postMessage({id:m.id,err:String(err)});}};';
  const calculPeage = async (sh, tms, km, hits) => {
    const i0 = tms[0].begin_shape_index, i1 = tms[tms.length - 1].end_shape_index;
    try {
      if (typeof Worker === 'undefined' || typeof Blob === 'undefined') throw new Error('pas de worker');
      if (!WK) { WK = new Worker(URL.createObjectURL(new Blob([CODE_WORKER()], { type: 'text/javascript' }))); WK.onmessage = e => { const f = WKATT.get(e.data.id); if (f) { WKATT.delete(e.data.id); e.data.err ? f.ko(new Error(e.data.err)) : f.ok(e.data); } }; WK.onerror = () => { const l = [...WKATT.values()]; WKATT.clear(); WK = null; l.forEach(f => f.ko(new Error('worker'))); }; }
      return await new Promise((ok, ko) => { const id = ++WKID; WKATT.set(id, { ok, ko }); setTimeout(() => { if (WKATT.has(id)) { WKATT.delete(id); ko(new Error('délai')); } }, 40000); WK.postMessage({ id, hits: !!hits, base: new URL('.', location.href).href, sh, tms: [{ begin_shape_index: tms[0].begin_shape_index, end_shape_index: tms[0].end_shape_index }, { begin_shape_index: tms[tms.length - 1].begin_shape_index, end_shape_index: tms[tms.length - 1].end_shape_index }], i0, i1 }); });
    } catch (_) {
      const P = await chargerPeages();   // secours : calcul direct (ancienne méthode)
      const xx = prixExact(P, sh, tms, km); return { x: xx, n: garesTraversees(P, sh, i0, i1), v: P.v, part: P.partiel };
    }
  };
  // Comparaison conservatrice et ordonnée des deux polylignes, sans échantillonnage des sommets.
  const tracesPeageCompatibles = (a, b) => {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length < 2 || b.length < 2) return false;
    const valid = p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);
    if (!a.every(valid) || !b.every(valid)) return false;
    const rayon = 0.015;
    const suit = (src, dst) => {
      let j = 0;
      for (const p of src) {
        while (j < dst.length - 1 && !toucheBretelle(dst[j], dst[j+1], p, rayon)) j++;
        if (j >= dst.length - 1) return false;
      }
      return true;
    };
    return dist(...a[0], ...b[0]) < rayon && dist(...a[a.length-1], ...b[b.length-1]) < rayon && suit(a,b) && suit(b,a);
  };
  const DUPLEX = [[48.78189, 2.15976], [48.8301, 2.1485], [48.8714, 2.15683]];
  // 50 m : la N12 passe à 110 m de l'entrée du tunnel sans l'emprunter.
  const passeDuplex = sh => sh.some(w => DUPLEX.slice(0, 2).some(z => Math.abs(w[0] - z[0]) < 0.006 && dist(w[0], w[1], z[0], z[1]) < 0.05));
  const NOTE_DUPLEX = '<div class="rd sub"><span>Calculé sans le tunnel Duplex A86 (tarif variable selon l’heure, interdit aux véhicules de plus de 2 m) : passez par l’extérieur.</span></div>';
  const estimerPeage = async (r, out) => {
    window.CPPh('péage');
    const zone = out.querySelector('[data-peage]');
    let suisse = false, suisseDebug = null, sansDuplex = false;
    // 06/12/2026 : diagnostic temporaire (DEBUG_CH, affiché sur la fiche) retiré — cause confirmée en
    // conditions réelles sur Annemasse → Albertville (repli interpolé sur les points Google coupant à tort la
    // poche Troinex/Veyrier, cf. correctif shapeBrute ci-dessous) et corrigée. La capture silencieuse
    // (noterPeageDebug / window.__cpPeageDebug) reste en place, sans impact visuel, au cas où un futur cas
    // différent se présenterait.
    const put = (h, ok) => { if (!zone) return; let hh = sansDuplex && ok ? h + NOTE_DUPLEX : h; if (suisse) { const h2 = hh.replace(/(<div class="rd gros c2">[\s\S]*?<\/div>)/, '$1' + NOTE_CH); hh = h2 !== hh ? h2 : hh + NOTE_CH; } zone.innerHTML = hh; montrerClasse(zone); LAY('péage'); };   // V290 : liseret vert/rouge à gauche de « Avec péage » supprimé
    const KO = '💶 <b>Prix exact non disponible</b> pour ce trajet.<div class="rd sub"><span>Aucune estimation affichée : seuls les tarifs officiels exacts sont montrés.</span></div>';
    try {
      const A = r.pts || decode(r.polyline);
      if (A.length < 2) { put(KO, false); return; }
      const a = A[0], b = A[A.length - 1];
      const tV = performance.now();
      // V258 : le tracé « avec péages » déjà demandé par la fenêtre du trajet est réutilisé (au lieu d'un 2e appel de 4 à 9 s sur un téléphone en 4G).
      let j = null;
      const att = p => Promise.race([p, new Promise(ok => setTimeout(() => ok(null), 8000))]);   // V261 : le serveur de tracé gratuit peut mettre 20 s ou tomber : on n'attend plus que 8 s
      try { const ck = [a[1], a[0], b[1], b[0]].map(n => Number(n).toFixed(3)).join('|'), pp = window.CPValP && window.CPValP[ck]; if (pp) j = await att(pp); } catch (_) { j = null; }
      if (!(j && j.trip && j.trip.legs && j.trip.legs[0] && j.trip.legs[0].maneuvers)) j = await att(valRoute({ locations: [{ lat: a[1], lon: a[0] }, { lat: b[1], lon: b[0] }], costing: 'auto', costing_options: { auto: { use_tolls: 1.0 } }, directions_options: { language: 'fr-FR', units: 'kilometers' } }));
      window.CPT('tracé péage', tV);
      let leg = j && j.trip && j.trip.legs && j.trip.legs[0];
      // 01/01/2027 : tunnel Duplex A86 (tarif variable selon l'heure, interdit au-delà de 2 m) : le péage est calculé sur
      // l'itinéraire qui l'évite, et c'est dit sur la fiche.
      if (leg && leg.shape && passeDuplex(dec6(leg.shape))) {
        const k = await att(valRoute({ locations: [{ lat: a[1], lon: a[0] }, { lat: b[1], lon: b[0] }], costing: 'auto', costing_options: { auto: { use_tolls: 1.0 } }, exclude_locations: DUPLEX.map(z => ({ lat: z[0], lon: z[1] })), units: 'kilometers' }));
        const autre = k && k.trip && k.trip.legs && k.trip.legs[0];
        if (autre && autre.shape && !passeDuplex(dec6(autre.shape))) { leg = autre; sansDuplex = true; }
      }
      // 06/12/2026 (Laurent : « Annemasse Albertville dans agenda, la vignette suisse apparaît toujours »,
      // reproduit en conditions réelles) : le tracé réel Valhalla décodé (shapeBrute) est conservé même quand
      // il est jugé trop différent de Google pour en tirer un PRIX (tracesPeageCompatibles) — cf. cross-check
      // ci-dessous, seul mécanisme encore capable de distinguer un vrai passage suisse d'un artefact du repli.
      const shapeBrute = (leg && leg.shape) ? dec6(leg.shape) : null;
      if (leg && !sansDuplex && (!shapeBrute || !tracesPeageCompatibles(A.map(p => [p[1], p[0]]), shapeBrute))) { leg = null; }
      // V261 : si le serveur de tracé ne répond pas, le prix se calcule sur l'itinéraire Google déjà reçu (points rapprochés tous les 150 m).
      let sh, tms, km = 0, viaGoogle = false, PARTV = null;
      if (leg && leg.maneuvers) {
        try { const res = passeEnSuisseAvecPoints(shapeBrute); suisse = res.ok; if (res.ok) { suisseDebug = { viaGoogle: false, points: res.points }; noterPeageDebug({ from: a, to: b, viaGoogle: false, points: res.points }); } } catch (_) { suisse = false; }
        tms = leg.maneuvers.filter(m => m.toll);
        for (const m of tms) km += Number(m.length) || 0;
        if (!tms.length) { put('💶 <b>Aucun péage</b> sur ce trajet.', true); return; }
        sh = shapeBrute;
      } else {
        viaGoogle = true;
        sh = [A[0].length ? [A[0][1], A[0][0]] : A[0]];
        for (let q = 1; q < A.length; q++) { const p0 = sh[sh.length - 1], p1 = [A[q][1], A[q][0]], n = Math.ceil(dist(p0[0], p0[1], p1[0], p1[1]) / 0.15); for (let u = 1; u < n; u++) sh.push([p0[0] + (p1[0] - p0[0]) * u / n, p0[1] + (p1[1] - p0[1]) * u / n]); sh.push(p1); }
        try {
          const res = passeEnSuisseAvecPoints(sh); suisse = res.ok;
          // 06/12/2026 (même anomalie, reproduite en prod le 06/12 : tracé Valhalla réel obtenu (71 manœuvres,
          // trajet confirmé jamais en Suisse) mais rejeté pour le prix par tracesPeageCompatibles, car trop
          // différent du tracé Google sur ce trajet long Annemasse → Albertville — passeEnSuisse() ne voyait
          // alors QUE le repli interpolé en lignes droites entre les points Google (viaGoogle:true), qui coupe
          // à tort la poche généreuse CH_GENEVE (Troinex/Veyrier, verrouillée par tests/toll-vignette-suisse-
          // geneve.test.cjs) à un endroit que la vraie route ne traverse jamais (vérifié : point le plus proche
          // du tracé réel à > 5 km de cette poche). Un tracé réel disponible, même écarté du calcul de PRIX,
          // reste géographiquement bien plus fiable que des lignes droites entre points Google espacés pour la
          // seule question « entre-t-on en Suisse ? ». On ne supprime donc l'alerte QUE si ce tracé réel existe
          // ET confirme explicitement l'absence de passage suisse ; s'il n'existe pas du tout (aucun j.trip) ou
          // s'il confirme lui aussi un passage, le repli Google reste seul juge (jamais de vignette manquée).
          if (suisse && shapeBrute && !passeEnSuisseAvecPoints(shapeBrute).ok) suisse = false;
          if (suisse) { suisseDebug = { viaGoogle: true, points: res.points }; noterPeageDebug({ from: a, to: b, viaGoogle: true, points: res.points }); }
        } catch (_) { suisse = false; }
        tms = [{ begin_shape_index: 0, end_shape_index: sh.length - 1 }];
        km = Number(r.distanceKm) || 100;
      }
      try {
        const tC = performance.now();
        const R = await calculPeage(sh, tms, km), x = R.x;
        const IT = viaGoogle ? null : italie(sh, tms);
        PARTV = R.part || null;
        window.CPT('calcul péage' + (viaGoogle ? ' (repli)' : ''), tC);
        const O = await chargerOverlay();
        const i0 = tms[0].begin_shape_index, i1 = tms[tms.length - 1].end_shape_index;
        let bar = O ? barrieresTraversees(O, sh, i0, i1) : [];
        // 12/12/2026 (Laurent : Scionzier → Chazay-d'Azergues, « pas de calcul de péages ? ») : à l'échangeur
        // de Cluses, la barrière « Cluses Centre » (zone ouverte) et la barrière pleine voie ATMB ne sont
        // distantes que de ~200 m (cf. tests/peages-a40-franchissement.test.cjs) — largement sous la
        // résolution d'un repli Google interpolé (points tous les 150 m, cf. plus haut) sur un trajet qui
        // démarre justement à cet échangeur : les DEUX se retrouvent alors vues sur le même segment,
        // déclenchant l'ambiguïté, sans que la route réellement empruntée soit, elle, incertaine. Le tracé réel
        // Valhalla (shapeBrute) peut avoir été écarté du calcul du PRIX par tracesPeageCompatibles() parce
        // qu'il diverge de Google plus loin sur un trajet long (même mécanisme que le correctif vignette
        // suisse du 06/12 ci-dessus) — ça n'invalide pas sa géométrie, bien plus fine qu'une interpolation
        // en ligne droite, pour ce choix precis entre deux barrières voisines. On ne l'utilise que pour
        // retirer, de la liste déjà calculée, celle des deux que le tracé réel ne confirme pas — jamais pour
        // changer le prix ou la distance, qui restent basés sur le repli Google comme avant.
        if (bar.ambiguous && viaGoogle && shapeBrute) {
          const barReel = barrieresTraversees(O, shapeBrute, 0, shapeBrute.length - 1);
          if (!barReel.ambiguous) {
            const reelIds = new Set(barReel.map(v => v.id));
            const PAIRE_CLUSES = ['aprr-area-ouvert-cluses-centre', 'atmb-cluses-plein'];
            const sansDoublon = bar.filter(v => !PAIRE_CLUSES.includes(v.id) || reelIds.has(v.id));
            if (sansDoublon.length < bar.length) { bar = sansDoublon; bar.ambiguous = false; }
          }
        }
        if (bar.ambiguous) { put('💶 <b>Prix exact non disponible</b> : passage de Cluses ambigu, tracé GPS à vérifier.', false); return; }
        if (x && x.ouv && x.ouv.length && !x.ouv.every(n => bar.some(v => v.id === 'aprr-area-ouvert-' + n))) { const ap = viaGoogle ? '' : approx(sh, tms, km, PARTV); put(ap || KO, false); return; }   // V265 : barrière à tarif fixe vue par les gares mais pas par le moteur de barrières : on ne devine pas
        if (bar.length) {
          const auj = new Date().toISOString().slice(0, 10), pas = bar.map((v, n) => ({ type: 'barriere', station: v.id, group: v.id, passage: n }));
          const t1 = O.m.trajet(pas, 1, auj), t2 = O.m.trajet(pas, 2, auj);
          const noms = bar.map(v => joli(v.id.replace(/-/g, ' '))).join(', ');
          const legOk = !!(x && x.reste < 3);
          if (t1.complet && t2.complet && (legOk || R.n === 0)) {
            const r2 = n => Math.round(n * 100) / 100;
            const c1 = r2((legOk ? x.c1 : 0) + t1.total + (IT ? IT.c1 : 0)), c2 = r2((legOk ? x.c2 : 0) + t2.total + (IT ? IT.c2 : 0));
            const croise = t1.status !== 'PROUVE' || t2.status !== 'PROUVE';
            put('<div class="rd gros c1"><span>Classe 1</span><b>' + (IT ? '≈ ' : '') + euro(c1) + '</b></div><div class="rd gros c2"><span>Classe 2</span><b>' + (IT ? '≈ ' : '') + euro(c2) + '</b></div>' + itNote(IT, r2(c1 - (IT ? IT.c1 : 0)), r2(c2 - (IT ? IT.c2 : 0))) + '<div class="rd sub"><span>' + (legOk ? x.det + ' + ' : '') + 'barrière(s) : ' + noms + '</span></div><div class="rd sub"><span>Source : tarifs officiels 2026' + (croise ? ' (relecture en cours, à vérifier)' : '') + '</span></div>', !IT);
            return;
          }
          { const ap = viaGoogle ? '' : approx(sh, tms, km, PARTV, (t1.complet && t2.complet) ? { c1: t1.total, c2: t2.total, noms } : null); if (ap) { put(ap, false); return; } } put('💶 <b>Prix exact non disponible</b> pour ce trajet.<div class="rd sub"><span>Barrière(s) détectée(s) : ' + noms + '. Un tarif officiel manque : aucun total n’est affiché.</span></div>', false);
          return;
        }
        if (x && x.reste < 3) {
          put('<div class="rd gros c1"><span>Classe 1</span><b>' + (IT ? '≈ ' + euro(Math.round((x.c1 + IT.c1) * 10) / 10) : euro(x.c1)) + '</b></div><div class="rd gros c2"><span>Classe 2</span><b>' + (IT ? '≈ ' + euro(Math.round((x.c2 + IT.c2) * 10) / 10) : euro(x.c2)) + '</b></div>' + itNote(IT, x.c1, x.c2) + '<div class="rd sub"><span>' + x.det + '</span></div><div class="rd sub"><span>Source (tarifs officiels, dates de mise à jour) : ' + R.v + '</span></div>', !IT);
          return;
        }
      } catch (_) { /* pas de prix officiel exact trouvé : KO plus bas, jamais d'estimation */ }
      if (viaGoogle && r.toll && r.toll.status === 'aucun_peage') { put('💶 <b>Aucun péage</b> sur ce trajet : le trajet le plus rapide est déjà sans péage.', true); const sp = out.querySelector('.bkSans'); if (sp) sp.remove(); return; }
      put(viaGoogle ? KO : (approx(sh, tms, km, PARTV) || KO), false);
    } catch (_) { put('⚠️ <b>Calcul du péage impossible pour l’instant</b> : le serveur de tracé ne répond pas.<div class="rd sub"><span>Ce n’est pas un prix inconnu. Vérifie ta connexion (wifi/4G) puis appuie de nouveau sur « Voiture et péages ».</span></div>', false); }
  };
  // 31/12/2026 : les deux routes d'une mission et le péage officiel, pour la rentabilité. Prix exact ou rien (null).
  // Coût du carburant d'une route avec la consommation du modèle ; null si inconnue (ou véhicule électrique).
  const euroCarburant = (V, km, mn) => {
    const avant = window.__cpMix; window.__cpMix = { veh: V };
    const num = v => Number(v.replace(/\s/g, '').replace(',', '.'));
    // Électrique : fourchette selon la borne ; le haut est déduit (prudent).
    try { const s = txtConso(km, mn), e = s.match(/kWh · ([0-9\s]+,\d\d)\s*€ à ([0-9\s]+,\d\d)/); if (e) return { max: num(e[2]), min: num(e[1]) };
      const t = s.match(/ L · ([0-9\s]+,\d\d)\s*€/); return t ? { max: num(t[1]), min: null } : null; }
    finally { window.__cpMix = avant; }
  };
  // 31/12/2026 (Laurent : « pour un fourgon de classe 2, choisir le prix de classe 2 ») : seul le prix utile est montré.
  function montrerClasse(zone) {
    if (!zone.isConnected) return;
    let v = null; try { v = JSON.parse(document.getElementById('popVol')?.dataset?.veh || 'null'); } catch (_) { }
    const c = window.CPCalc?.classePeage?.(v || missionActive()?.vehicle);
    if (c && c.classe === 2 && !c.incertain) zone.dataset.classe = '2'; else delete zone.dataset.classe;
  }
  window.CPRoutesMission = async (origin, destination, vehicule, classe = 1) => {
    const r = await window.CPRoutes.estimate({ origin, destination, mode: 'voiture' });
    let peage = 0;
    if (r.toll?.status !== 'aucun_peage') {
      const d = document.createElement('div'); d.innerHTML = '<div data-peage></div>';
      await estimerPeage(r, d);
      const t = d.querySelector('[data-peage] .c' + (classe === 2 ? 2 : 1) + ' b')?.textContent || '';
      const v = Number(t.replace(/[^0-9,.]/g, '').replace(',', '.'));
      peage = /aucun péage/i.test(d.textContent) ? 0 : t && !t.includes('≈') && v > 0 ? v : null;
    }
    const sans = r.toll?.status === 'aucun_peage' || peage === 0 ? { km: r.distanceKm, minutes: r.durationMinutes }
      : r.sansPeage ? { km: r.sansPeage.distanceKm, minutes: r.sansPeage.durationMinutes } : null;
    const avec = { km: r.distanceKm, minutes: r.durationMinutes, peage };
    const V = vehicule ? vehiculeConso(vehicule) : null;
    if (V) {
      // 31/12/2026 (Laurent : « pourquoi carburant inconnu alors que le trajet voiture donne le prix ») : ici les prix à la
      // pompe n'étaient pas chargés. On les demande, et on attend aussi une consommation déjà en cours de recherche.
      prixMaj(); prixEvMaj(); ademeCharger(V).catch(() => { });
      const k = ademeCle(V), attendu = () => prixEnCours || (V.mod && !consoUtilitaire(V) && ademeLire()[k] === undefined && !ademeEchecs[k]);
      for (let essai = 0; essai < 100 && attendu(); essai++) await new Promise(s => setTimeout(s, 200));
      for (const c of [avec, sans]) if (c) { const e = euroCarburant(V, c.km, c.minutes); c.carburant = e ? e.max : null; if (e && e.min != null) c.carburantMin = e.min; }
    }
    return { avec, sans };
  };
  // V263 : trajet mixte (une partie sans péage, une partie avec péage) : on coupe le trajet à une gare, on demande à Google les deux moitiés (rapide / sans péage) et on garde la combinaison la moins chère (prix exact officiel) avec peu de temps en plus.
  const dens = A => { const sh = [[A[0][1], A[0][0]]]; for (let q = 1; q < A.length; q++) { const p0 = sh[sh.length - 1], p1 = [A[q][1], A[q][0]], n = Math.ceil(dist(p0[0], p0[1], p1[0], p1[1]) / 0.15); for (let u = 1; u < n; u++) sh.push([p0[0] + (p1[0] - p0[0]) * u / n, p0[1] + (p1[1] - p0[1]) * u / n]); sh.push(p1); } return sh; };
  const prixTroncon = async poly => { try { if (!poly) return null; const sh = dens(decode(poly)); const R = await calculPeage(sh, [{ begin_shape_index: 0, end_shape_index: sh.length - 1 }], 100, true); const O = await chargerOverlay(); const bar = O ? barrieresTraversees(O, sh, 0, sh.length - 1) : []; if (bar.ambiguous) return { x: null, h: R.h || [] }; if (R.x && R.x.ouv && !R.x.ouv.every(n => bar.some(v => v.id === 'aprr-area-ouvert-' + n))) return { x: null, h: R.h || [] }; if (O) { if (bar.length) { const auj = new Date().toISOString().slice(0, 10), pas = bar.map((q, k) => ({ type: 'barriere', station: q.id, group: q.id, passage: k })); const t1 = O.m.trajet(pas, 1, auj), t2 = O.m.trajet(pas, 2, auj); const legOk = !!(R.x && R.x.reste < 3); if (t1.complet && t2.complet && (legOk || R.n === 0)) { const r2 = z => Math.round(z * 100) / 100; return { x: { c1: r2((legOk ? R.x.c1 : 0) + t1.total), c2: r2((legOk ? R.x.c2 : 0) + t2.total) }, h: R.h || [] }; } return { x: null, h: R.h || [] }; } } if (R.x && R.x.reste < 3) return { x: R.x, h: R.h || [] }; return { x: null, h: R.h || [] }; } catch (_) { return null; } };   // Un trajet mixte exige un prix officiel complet.
  const nomLieu = async (la, lo) => { try { const j = await fetch('https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&accept-language=fr&lat=' + la + '&lon=' + lo).then(x => x.json()); const a = j.address || {}; return a.city || a.town || a.village || a.municipality || a.county || null; } catch (_) { return null; } };
  const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const chercherMixte = async (r, target) => {
    const zone = target.querySelector('[data-mixte]'); if (!zone) return;
    const ko = t => { zone.innerHTML = '<div class="doux">' + t + '</div>'; };
    const B = target.__cpMix || window.__cpMix;
    if (!B) { ko('Relance « Voiture et péages » puis réessaie.'); return; }
    if (!r.polyline) { ko('Trajet alternatif non calculable : tracé routier indisponible.'); return; }
    if (r.toll?.status === 'aucun_peage') { ko('Le trajet rapide est indiqué sans péage : aucun gain de péage mixte à rechercher.'); return; }
    zone.innerHTML = '<div class="doux">🟣 Recherche du meilleur trajet mixte…</div>';
    try {
      window.CPPh('mixte');
      const pf = await prixTroncon(r.polyline);
      if (!pf || !pf.x || pf.x.approx) { ko('Trajet mixte impossible : le prix exact du trajet rapide n’est pas disponible.'); return; }
      const H = pf.h.filter((g, i, T) => i === 0 || dist(g[0], g[1], T[i - 1][0], T[i - 1][1]) > 3);
      const inner = []; for (let i = 1; i < H.length - 1; i++) inner.push(i);
      if (!inner.length) { ko('Pas de trajet mixte utile : le péage ne se découpe pas sur ce trajet.'); return; }
      const pick = inner.length <= 4 ? inner : [0, 1, 2, 3].map(k => inner[Math.round(k * (inner.length - 1) / 3)]);
      const est = o => window.CPRoutes.estimate(Object.assign({}, B, { mode: 'voiture' }, o)).catch(() => null);
      const legs = await Promise.all([...new Set(pick)].map(async i => { const p = { lat: H[i][0], lng: H[i][1] }; const [a, b] = await Promise.all([est({ destination: p }), est({ origin: p })]); return { p, a, b }; }));
      const libre = L => L ? ((L.toll && L.toll.status === 'aucun_peage') ? { km: L.distanceKm, min: L.durationMinutes, poly: L.polyline } : (L.sansPeage?.polyline ? { km: L.sansPeage.distanceKm, min: L.sansPeage.durationMinutes, poly: L.sansPeage.polyline } : null)) : null;
      const payant = L => (L && !(L.toll && L.toll.status === 'aucun_peage')) ? { km: L.distanceKm, min: L.durationMinutes, poly: L.polyline } : null;
      const cands = [];
      for (const L of legs) {
        const aF = libre(L.a), bF = libre(L.b), aT = payant(L.a), bT = payant(L.b);
        if (aF && bT) cands.push({ p: L.p, lib: aF, pay: bT, ordre: 'FT' });
        if (aT && bF) cands.push({ p: L.p, lib: bF, pay: aT, ordre: 'TF' });
      }
      for (const c of cands) { const q = await prixTroncon(c.pay.poly); c.x = q && q.x; }
      const fast = { km: r.distanceKm, min: r.durationMinutes, c1: pf.x.c1, c2: pf.x.c2 };
      const ok = cands.filter(c => c.x && !c.x.approx && c.lib.min != null && c.pay.min != null).map(c => Object.assign(c, { km: c.lib.km + c.pay.km, min: c.lib.min + c.pay.min, c1: c.x.c1, c2: c.x.c2 })).filter(c => fast.c1 - c.c1 >= ((pf.x.approx || c.x.approx) ? 6 : 1));   // V297 : estimation = marge plus grande
      ok.forEach(c => { c.score = (fast.c1 - c.c1) - 0.2 * Math.max(0, c.min - fast.min); });
      ok.sort((a, b) => b.score - a.score);
      const best = ok[0];
if (best && Math.abs(best.km - fast.km) <= Math.max(1, fast.km * 0.01) && Math.abs(best.min - fast.min) <= 2) { ko('Pas de trajet mixte distinct : le trajet rapide passe déjà par la route gratuite sur ce tronçon (même distance, même durée, mêmes tracés). Le prix « avec péage » vient du calcul des gares : il peut être plus élevé que ce que ce trajet coûte vraiment.'); return; } // V300 : un trajet mixte identique au trajet rapide n’est pas un vrai trajet mixte
      if (!best) { ko('Aucun trajet mixte moins cher trouvé (ou le prix exact d’une partie n’est pas disponible).'); return; }
      const dep = typeof B.origin === 'string' ? B.origin : 'départ', arr = typeof B.destination === 'string' ? B.destination : 'arrivée';
      const piv = (await nomLieu(best.p.lat, best.p.lng)) || 'point intermédiaire';
      const pts = best.ordre === 'FT' ? decode(best.lib.poly).concat(decode(best.pay.poly)) : decode(best.pay.poly).concat(decode(best.lib.poly));
      r.mixte = { pts, pivot: { lat: best.p.lat, lng: best.p.lng, nom: piv, ordre: best.ordre } };
      const tmp = document.createElement('div'); tmp.innerHTML = carte(r);
      const m0 = target.children[0], m1 = target.children[1];
      if (m0 && m1 && m0.querySelector('svg') && tmp.children.length >= 2) { target.replaceChild(tmp.children[0], m0); target.replaceChild(tmp.children[0], m1); }
      const k1 = n => Math.round(n * 10) / 10;
      const AP = (pf.x.approx || best.x.approx) ? '≈ ' : '';
      const P12 = (x1, x2) => '<span class="pc1">Cl. 1 : ' + AP + euro(x1) + '</span> · <span class="pc2">Cl. 2 : ' + AP + euro(x2) + '</span>';
      const ligL = (de, a) => '🟢 <b>SANS PÉAGE</b> ' + esc(de) + ' → ' + esc(a) + '<br>' + k1(best.lib.km) + ' km · ' + hm(best.lib.min);
      const ligP = (de, a) => '🔵 <b>AVEC PÉAGE</b> ' + esc(de) + ' → ' + esc(a) + '<br>' + k1(best.pay.km) + ' km · ' + hm(best.pay.min) + '<br>' + P12(best.c1, best.c2);
      const dmin = best.min - fast.min, eco1 = Math.round((fast.c1 - best.c1) * 100) / 100, eco2 = Math.round((fast.c2 - best.c2) * 100) / 100;
      const sg = v => (v >= 0 ? '−' : '+') + euro(Math.abs(v));
      const gros = '<div class="mixGros"><span class="mixPlus">⏱️ ' + (dmin >= 0 ? '+' : '−') + (Math.abs(dmin) >= 60 ? Math.floor(Math.abs(dmin) / 60) + (Math.abs(dmin) >= 120 ? ' heures' : ' heure') + (Math.abs(dmin) % 60 ? ' ' + (Math.abs(dmin) % 60) : '') : Math.abs(dmin) + ' min') + ' par rapport au trajet avec péage</span><span class="mixEco">💰 ' + sg(eco1) + ' (cl. 1) · ' + sg(eco2) + ' (cl. 2) par rapport au trajet avec péage</span></div>';
      const chOf = p => { try { return !!p && passeEnSuisse(dens(decode(p))); } catch (_) { return false; } }; const noteMix = (chOf(best.lib.poly) || chOf(best.pay.poly)) ? NOTE_CH : '';
      const corps = '<b>🟣 Point de bascule : ' + esc(piv) + '</b><br><br>' + (best.ordre === 'FT' ? ligL(dep, piv) + '<br><br>' + ligP(piv, arr) : ligP(dep, piv) + '<br><br>' + ligL(piv, arr)) + '<br><br><b>TOTAL MIXTE</b> : ' + k1(best.km) + ' km · ' + hm(best.min) + '<br>' + P12(best.c1, best.c2) + noteMix + etqs(etqConso(best.km, best.min)) + gros + '<span class="doux">Prix : tarifs officiels. Distance et durée : ' + (r.source || 'Google Routes') + ', à vérifier avant départ.</span>';
      zone.innerHTML = BK('bkMixte', 'TRAJET MIXTE', corps);
    } catch (e) { ko('Trajet mixte indisponible pour l’instant (' + esc(String(e && e.message || e).slice(0, 80)) + ').'); }
  };
  // V267 : consommation moyenne, écarts du trajet sans péage, liens véhicule électrique
  const CONSO_DEF = { petite: 5.0, moyenne: 5.6, routiere: 6.2, sport: 8.0, utilitaire: 7.5 };
  // 25/12/2026 (Laurent : « les modèles de la même marque seront rapprochés s'ils diffèrent légèrement ») :
  // e-208 → 208, Megane E-Tech → Megane… toujours dans la même marque, et le modèle retenu est affiché.
  const VOISIN = { '5008': '3008', 'PARTNER': 'RIFTER', 'EXPERT': 'TRAVELLER' };
  const MARQUES = ['ALFA ROMEO','AUDI','BMW','BYD','CITROEN','CUPRA','DACIA','DS','FIAT','FORD','HONDA','HYUNDAI','IVECO','JEEP','KIA','LANCIA','LEXUS','MAZDA','MERCEDES','MG','MINI','MITSUBISHI','NISSAN','OPEL','PEUGEOT','RENAULT','SEAT','SKODA','SMART','SUZUKI','TESLA','TOYOTA','VOLKSWAGEN','VOLVO','POLESTAR','LAND ROVER','JAGUAR','PORSCHE','SUBARU','ALPINE','ABARTH','LEAPMOTOR','XPENG','JAECOO','VINFAST'];
  // Annonces sans marque : uniquement des noms de modèle qui n'appartiennent qu'à une marque.
  const SANS_MARQUE = { POLO: 'VOLKSWAGEN', BIGSTER: 'DACIA', XTRAIL: 'NISSAN' };
  // 28/12/2026 (Laurent : « corrige le reste ») : écritures des plateformes (B.M.W., M.G., VW, Volk).
  const ecritMarque = t => (' ' + String(t || '').toUpperCase().replace(/[^A-Z0-9+-]+/g, ' ').trim() + ' ').replace(/ B M W /g, ' BMW ').replace(/ M G /g, ' MG ').replace(/ (VW|VOLK)(?= )/g, ' VOLKSWAGEN').trim();
  const marqueDe = t => { const x = ' ' + ecritMarque(t).replace(/-/g, ' ') + ' '; return MARQUES.find(m => x.includes(' ' + m + ' ')) || ''; };
  const motsModele = t => String(t || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\bE[- ](?=[A-Z0-9])/g, '').split(/[^A-Z0-9+]+/).filter(w => w && !/^(GRAND|NOUVEAU|NOUVELLE|NEW)$/.test(w));
  // Les bases VCA et Open EV nomment autrement : « 1 SERIES », « A-CLASS », « 5 », « MODEL Y ».
  const nomBase = (marque, t) => {
    let x = String(t || '');
    if (marque === 'BMW') x = x.replace(/^SERIE (\d)\b/i, '$1 SERIES');
    if (marque === 'MERCEDES') x = x.replace(/^CLASSE (GL[ABCES]|CL[AES])\b/i, '$1').replace(/^CLASSE ([ABCEGSV])\b/i, '$1 CLASS');
    if (marque === 'RENAULT') x = x.replace(/^R([45])\b/i, '$1');
    if (marque === 'TESLA') x = x.replace(/^([3SXY])\b/i, 'MODEL $1');
    if (marque === 'MG') x = x.replace(/^3\b/, 'MG3');
    if (marque === 'DS') x = x.replace(/^(N[O°]|NUMERO) ?(\d)/i, '$2').replace(/^DS ?(\d)/i, '$1');
    if (marque === 'VOLKSWAGEN') x = x.replace(/^TIGU\b/i, 'TIGUAN').replace(/^PASS\b/i, 'PASSAT');
    if (marque === 'FIAT') x = x.replace(/^PANDINA\b/i, 'PANDA');
    // Fourgon sans chiffre publié : la version voyageurs de la même marque sert de « modèle proche ».
    if (marque === 'TOYOTA') x = x.replace(/^PROACE(?! CITY| MAX| VERSO)\b/i, 'PROACE VERSO');
    if (marque === 'CITROEN') x = x.replace(/^JUMPY\b/i, 'SPACETOURER');
    return x;
  };
  const modeleProche = (demande, liste) => {
    const d = motsModele(demande); if (!d.length) return null;
    const L = liste.map(n => [n, motsModele(n)]).filter(x => x[1].length);
    const debut = (court, long) => court.every((w, i) => long[i] === w);
    const egal = L.find(x => x[1].join('') === d.join('')); if (egal) return egal[0];
    const base = L.filter(x => debut(x[1], d)).sort((a, b) => b[1].length - a[1].length)[0]; if (base) return base[0];
    const variantes = L.filter(x => debut(d, x[1])); if (variantes.length === 1) return variantes[0][0];
    const v = VOISIN[d[0]]; return (v && L.find(x => x[1].join('') === v)?.[0]) || null;
  };
  // Daily official national snapshot, shared by Web and Android.
  const PRIX_URL = 'https://at374.github.io/convoyage-app/data/fuel-prices.json';
  const PRIX_KEY = 'cp_prix_carb_daily_v1';
  const prixValides = j => j?.schemaVersion === 1 && j.currency === 'EUR' && j.unit === 'litre' &&
    typeof j.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(j.date) && Number.isFinite(Date.parse(j.date)) &&
    j.date <= new Date().toLocaleDateString('sv-SE', {timeZone:'Europe/Paris'}) &&
    ['gazole','sp95','sp98','e10','e85','gplc'].every(k => {
      const p = j.prices?.[k]; return typeof p?.eurPerLitre === 'number' && p.eurPerLitre >= 0.3 && p.eurPerLitre <= 5 && Number.isInteger(p.stations) && p.stations > 0;
    });
  let prixMemo = null, prixEnCours = false, prixDernierEssai = 0;
  const lireConso = () => {
    let j = prixMemo;
    if (!j) try { const x = JSON.parse(globalThis.CPAccount?.storage?.getItem(PRIX_KEY) || 'null'); if (prixValides(x)) j = prixMemo = x; } catch (_) {}
    const p = Object.fromEntries(['gazole','sp95','sp98','e10','e85','gplc'].map(k => [k, j?.prices?.[k]?.eurPerLitre ?? null]));
    p.essence = p.e10;
    return { c:Object.assign({}, CONSO_DEF), p, datePrix:j?.date || null };
  };
  const prixMaj = async () => {
    if (prixEnCours || Date.now() - prixDernierEssai < 3600000) return;
    prixEnCours = true; prixDernierEssai = Date.now();
    try {
      const r = await fetch(PRIX_URL, {cache:'no-store'});
      if (!r.ok) return;
      const j = await r.json();
      const ancien = lireConso().datePrix;
      if (!prixValides(j) || (ancien && j.date < ancien)) return;
      prixMemo = j;
      try { globalThis.CPAccount?.storage?.setItem(PRIX_KEY, JSON.stringify(j)); } catch (_) {}
      majConso();
    } catch (_) { /* Keep last valid snapshot, never substitute invented prices. */ }
    finally { prixEnCours = false; }
  };
  const sansAcc = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const CAT = [
    ['utilitaire', /master|transit|trafic|boxer|jumper|ducato|sprinter|vito|kangoo|partner|berlingo|expert|jumpy|movano|crafter|daily|fourgon|utilitaire|camion|doblo|combo|caddy|talento|vivaro|proace|nv ?200|nv ?300/],
    ['sport', /bmw|mercedes|audi|porsche|jaguar|maserati|alpine|lexus|\bamg\b|cupra|ferrari|lamborghini|\bgti\b/],
    ['routiere', /5008|espace|3008|\b508\b|\bc5\b|talisman|passat|superb|kodiaq|tiguan|touran|sharan|galaxy|koleos|austral|kuga|ds ?7|rav4|sportage|tucson|santa ?fe|scenic xmod|grand scenic|grand c4|zafira|vel satis|safrane/],
    ['petite', /twingo|yaris|\b10[78]\b|\bc1\b|aygo|\bup\b|fiat 500|\b500\b|panda|picanto|\bi10\b|sandero|spark|\bmii\b|citigo|\bka\b|smart|mini one/],
    ['moyenne', /clio|scenic|golf|\b208\b|\b308\b|megane|polo|focus|corsa|astra|\bc3\b|\bc4\b|leon|ibiza|fiesta|captur|2008|kadjar|juke|qashqai|duster|\bi20\b|\bi30\b|ceed|\brio\b|fabia|octavia|arkana|taigo|t-?roc|puma|kamiq|yaris cross|c-?hr|megane|cooper|swift|vitara|tipo|bipper|punto/]
  ];
  const vehDom = () => { try { const b = [...document.querySelectorAll('.bkVeh')].pop(); if (!b) return null; const ds = b.querySelectorAll('div'); const ty = (ds[1] ? ds[1].textContent : '').replace('🚗', '').trim(); const en = (b.querySelector('.ve') ? b.querySelector('.ve').textContent : '').replace(/^[^:]*:\s*/, '').trim(); if (!ty || /^inconnu$/i.test(ty)) return null; const p = ty.split(/\s·\s/); return p.length > 1 ? { category: p[0], model: p[1], gearbox: p[2] || '', energy: en } : { model: p[0], energy: en }; } catch (_) { return null; } };
  // 05/12/2026 (Laurent : BYD Atto 3 « Électrique » — l'estimation affichait quand même du carburant au lieu des
  // liens de recharge) : vehDom() lit .bkVeh via un SÉLECTEUR NON SCOPÉ (…querySelectorAll('.bkVeh').pop()), or
  // CHAQUE mission de la liste a son propre bloc .bkVeh (carteMission() en pose un par carte affichée) — .pop()
  // peut donc renvoyer le véhicule d'une AUTRE mission que celle réellement ouverte dans la fiche. missionActive()
  // identifie fiablement la mission ouverte via #feuilleTitre : on la préfère désormais, vehDom() ne sert plus
  // qu'en repli si aucune mission active n'est trouvée ou si elle n'a pas de champ vehicle.
  const vehiculeConso = donne => { try { let v = donne || null; if (!v) { const m = missionActive(); if (m && m.vehicle) v = m.vehicle; const pv = document.getElementById('popVol')?.dataset?.veh; if (pv) v = pv; if (!v) v = vehDom(); } if (!v) return null; if (typeof v === 'string' && v.trim().charAt(0) === '{') { try { v = JSON.parse(v); } catch (_) {} } const txt = sansAcc(typeof v === 'object' ? [v.category, v.type, v.model, v.brand, v.make, v.name, v.label].filter(Boolean).join(' ') : v); const en = sansAcc(typeof v === 'object' ? v.energy : ''); let cat = null; for (const [k, re] of CAT) if (re.test(txt)) { cat = k; break; } if (!cat) for (const [k, re] of [['petite', /citadine|mini|city/], ['moyenne', /berline|compacte|break|polyvalente/], ['routiere', /suv|monospace|routiere|crossover|4x4/]]) if (re.test(txt)) { cat = k; break; } let marque = marqueDe(typeof v === 'object' ? sansAcc([v.brand, v.make, v.model].filter(Boolean).join(' ')) : sansAcc(v)); const brut = sansAcc(typeof v === 'object' ? v.model || v.brand || v.make || v.name || v.label : String(v)).toUpperCase().replace(/[^A-Z0-9+ -]/g, ' ').replace(/\s+/g, ' ').trim(); let mdl = ecritMarque(brut); while (marque && (mdl + ' ').startsWith(marque + ' ')) mdl = mdl.slice(marque.length + 1).trim(); if (!marque) marque = SANS_MARQUE[mdl.split(' ')[0]] || ''; if (marque === 'RENAULT' && /^SANDERO\b/.test(mdl)) marque = 'DACIA'; const tk = mdl.split(' ').filter(Boolean); const mod = tk.filter(w => !/^(NOUVEAU|NOUVELLE|NEW|II|III)$/.test(w))[0] || ''; const mod2 = tk.length > 1 && /^[A-Z]/.test(tk[1]) && !/HYBRID|HDI|TCE|DCI|TDI|TSI|PURETECH|BLUE|ESSENCE|DIESEL/.test(tk[1]) ? mod + ' ' + tk[1] : ''; const chm = (' ' + mdl + ' ').match(/ (\d{2,3}) /g) || []; const ch = chm.map(x => Number(x)).filter(n => n >= 50 && n <= 450 && String(n) !== mod)[0] || 0; const nrj = /hybrid/.test(en) ? (/non.?rechargeable|hnr/.test(en) || !/rechargeable|plug|phev/.test(en + ' ' + mdl.toLowerCase()) ? 'HNR' : 'HR') : /diesel|gazole|gasoil/.test(en) ? 'GAZOLE' : /essence|gasoline|petrol/.test(en) ? 'ESSENCE' : ''; const manuelle = /manu/.test(typeof v === 'object' ? sansAcc(v.gearbox) : ''); // 28/12/2026 (Laurent : « on doit trouver Dacia ») : DriiveMe annonce parfois « Renault Dacia » sans modèle.
    // Citadine ou berline à boîte manuelle : la Sandero (confirmé par Laurent) ; un 4x4 ou un SUV reste inconnu.
    if (/^(renault )?dacia( dacia)?$/.test(sansAcc(typeof v === 'object' ? v.model : v).trim()) && manuelle && /citadine|berline/.test(sansAcc(typeof v === 'object' ? v.category : '')))
      return { cat: 'petite', en, mod: 'SANDERO', mod2: '', marque: 'DACIA', nom: 'SANDERO', manuelle, ch: 0, nrj, ev: false, suppose: 'Sandero' };
    return { cat, en, mod, mod2, marque, nom: mdl, manuelle, ch, nrj, ev: /\btesla\b/.test(txt) || /\bpolestar\b/.test(txt) || (/^(EV\d\b|EX[349]0\b|E-BERLING|Q[46] E-TRON)/.test(mdl) && !/essence|diesel|hybrid/.test(en)) || (marque === 'SMART' && /^[135]$/.test(mdl) && !/essence|diesel|hybrid/.test(en)) || (/^(ID ?\.?\d|IX\d?\b|ENYAQ|ELROQ|BZ4X|BORN)/.test(mdl) && !/thermique|essence|diesel|hybrid/.test(en)) || (marque === 'RENAULT' && /^R?[45]$/.test(mod) && !/thermique|essence|diesel|hybrid/.test(en)) || (/electrique|\d ?kwh/.test(txt) && !/hybrid/.test(txt + ' ' + en)) || (/electri|\bev\b|\bbev\b/.test(en) && !/hybrid/.test(en)) }; } catch (_) { return null; } };
  const sgn = (v, u) => (v >= 0 ? '+' : '−') + Math.abs(Math.round(v * 10) / 10).toLocaleString('fr-FR') + ' ' + u;
  const sgnMin = v => (v >= 0 ? '+' : '−') + (Math.abs(v) >= 60 ? hm(Math.abs(v)) : Math.abs(v) + ' min');
  const ADK = 'cp_ademe19', ADU = 'https://data.ademe.fr/data-fair/api/v1/datasets/ademe-car-labelling/lines?size=200&select=Energie,Conso_vitesse_mixte_Min,Conso_vitesse_mixte_Max,Conso_basse_vitesse_Min,Conso_basse_vitesse_Max,Conso_moyenne_vitesse_Min,Conso_moyenne_vitesse_Max,Conso_haute_vitesse_Min,Conso_haute_vitesse_Max,Conso_T-haute_vitesse_Min,Conso_T-haute_vitesse_Max,Conso_elec_Min,Conso_elec_Max,Puissance_maximale&qs=';
  const ademeLire = () => { try { return JSON.parse(globalThis.CPAccount?.storage?.getItem(ADK) || '{}') || {}; } catch (_) { return {}; } };
  const ademeCle = V => [V.mod, V.mod2, V.nrj, V.ch].concat(V.ev ? 'ev' : [], V.marque || [], V.nom || []).join('|');
  // 25/12/2026 (Laurent : « avec le véhicule électrique quand il est connu », prix « en fourchette car différents selon la borne ») :
  // bas = médiane des bornes publiques normales (AC) sans abonnement, baromètre meilleurecharge.fr du 23/12/2026 ;
  // haut = tarif sans abonnement le plus élevé relevé sur les grands réseaux rapides (TotalEnergies). Modifiable dans Réglages.
  // Actualisé chaque nuit par scripts/maj_prix_recharge.py (data/prix-recharge.json) ; ces valeurs ne servent que hors ligne.
  const EV_PRIX = { min: 0.40, max: 0.69, date: '23/12/2026' };
  const EV_URL = 'https://at374.github.io/convoyage-app/data/prix-recharge.json', EV_SNAP = 'cp_prix_recharge_v1';
  let evEnCours = false, evDernierEssai = 0;
  const appliquerPrixEv = j => {
    if (!(j?.schemaVersion === 1 && j.currency === 'EUR' && j.unit === 'kWh' && /^\d{4}-\d{2}-\d{2}$/.test(j.date || '') && j.min >= 0.15 && j.max > j.min && j.max <= 1.5)) return false;
    Object.assign(EV_PRIX, { min: j.min, max: j.max, date: j.date.split('-').reverse().join('/') }); return true;
  };
  const prixEvMaj = async () => {
    if (evEnCours || Date.now() - evDernierEssai < 3600000) return;
    evEnCours = true; evDernierEssai = Date.now();
    try {
      const r = await fetch(EV_URL, {cache:'no-store'}); if (!r.ok) return;
      const j = await r.json(); if (!appliquerPrixEv(j)) return;
      try { globalThis.CPAccount?.storage?.setItem(EV_SNAP, JSON.stringify(j)); } catch (_) {}
      majConso();
    } catch (_) { /* hors ligne : on garde la dernière fourchette valide */ }
    finally { evEnCours = false; }
  };
  const EV_KEY = 'cp_ev';
  const lireEv = () => {
    try { appliquerPrixEv(JSON.parse(globalThis.CPAccount?.storage?.getItem(EV_SNAP) || 'null')); } catch (_) {}
    let x = {}; try { x = JSON.parse(globalThis.CPAccount?.storage?.getItem(EV_KEY) || '{}') || {}; } catch (_) {}
    const ok = v => Number.isFinite(v) && v > 0 && v <= 3;
    let min = ok(x.min) ? x.min : EV_PRIX.min, max = ok(x.max) ? x.max : EV_PRIX.max;
    if (min > max) [min, max] = [max, min];
    return { min, max, perso: ok(x.min) || ok(x.max) };
  };
  // 28/12/2026 (Laurent : « toujours consommation du modèle non calculé », Corolla Hatchback XII) : quand la base
  // range un modèle sous plusieurs carrosseries (berline, Touring Sports…), aucune ne gagnait. On les prend ensemble
  // (« modèles rapprochés s'ils diffèrent légèrement »), sans les silhouettes à part (Cross, Verso).
  const familleModele = (demande, liste) => {
    const d = motsModele(demande), premier = d[0]; if (!premier) return [];
    let l = liste.filter(n => motsModele(n)[0] === premier && !motsModele(n).some(w => /^(CROSS|VERSO)$/.test(w) && !d.includes(w)));
    const break_ = x => /\b(TOURING|SW|BREAK|ESTATE|SPORTSWAGON|AVANT|VARIANT)\b/i.test(x);
    const l2 = l.filter(n => break_(n) === break_(demande)); if (l2.length) l = l2;
    return l.slice(0, 4);
  };
  const noteProche = A => (A && A.vide ? ' · hybride rechargeable, batterie vide' : '') + (A && A.proche ? ' · modèle proche : ' + A.proche : '');
  // Petite base « marque → modèle → kWh/100 km » (Open EV Data), pour les électriques que l'ADEME ne publie pas.
  const BASE_EV_URL = 'https://at374.github.io/convoyage-app/data/conso-electrique.json';
  // 28/12/2026 (Laurent, « EV4 100 ELECTRIQUE EARTH 81.4KWH » sans marque) : la marque est retrouvée quand un seul
  // constructeur a ce modèle, et la version est choisie d'après la batterie indiquée.
  const choisirEv = (marques, V) => {
    let marque = V.marque;
    let demande = nomBase(marque, V.nom || V.mod);
    if (marque === 'RENAULT') demande = demande.replace(/^([45])\b(?! E-TECH).*/, '$1 E-TECH').replace(/^KANGOO\b.*/, 'KANGOO E-TECH');
    if (marque === 'MINI') demande = demande.replace(/^3 F5\b.*/, 'COOPER SE');
    const reecrit = demande !== nomBase(marque, V.nom || V.mod), premier = motsModele(demande)[0] || '';
    if (!marque && premier.length >= 3 && /[A-Z]/.test(premier)) {
      const c = Object.keys(marques).filter(m => Object.keys(marques[m]).some(n => motsModele(n)[0] === premier));
      if (c.length === 1) marque = c[0];
    }
    const modeles = marques[marque]; if (!modeles) return null;
    let nom = modeleProche(demande, Object.keys(modeles));
    if (!nom) {
      const kwh = Number((/(\d{2,3})(?:[ .,]\d)? ?KWH/i.exec(demande) || [])[1]);
      let l = Object.keys(modeles).filter(n => motsModele(n)[0] === premier);
      if (kwh >= 70) l = l.filter(n => !/STANDARD/.test(n)); else if (kwh > 0 && kwh < 65) l = l.filter(n => !/LONG/.test(n)); else l = [];
      if (l.length > 1 && !/SEDAN|FASTBACK/i.test(demande)) l = l.filter(n => !/SEDAN/.test(n));
      const roues = (/\b(RWD|AWD)\b/i.exec(demande) || [])[1];
      if (l.length > 1 && roues) l = l.filter(n => n.toUpperCase().includes(roues.toUpperCase()));
      if (l.length === 1) nom = l[0];
    }
    if (!nom) return null;
    const exact = !reecrit && motsModele(nom).join('') === motsModele(demande).join('');
    return Object.assign({ kwh: modeles[nom], base: 'Open EV Data' }, exact ? {} : { proche: nom });
  };
  const baseEv = async V => {
    const r = await fetch(BASE_EV_URL); if (!r.ok) throw new Error('base-ev');
    const a = choisirEv((await r.json()).marques || {}, V); if (a) return a;
    const v = choisirEv((await lireBase(VCA_URL)).electriques || {}, V);
    return v && Object.assign(v, { base: 'VCA (Royaume-Uni)' });
  };
  // 28/12/2026 (Laurent : « récupérer tous les modèles sur internet ») : quand la base ADEME actuelle n'a pas le
  // modèle, on prend les fiches ADEME 2012-2015 (modèles de la même marque), avec l'année affichée.
  const BASE_ANCIENNE_URL = 'https://at374.github.io/convoyage-app/data/conso-anciens.json';
  // Fichiers VCA (marché britannique, 2016 à aujourd'hui), pour ce que l'ADEME actuelle ne publie pas.
  const VCA_URL = 'https://at374.github.io/convoyage-app/data/conso-vca.json';
  const choisirAncien = (lignes, V, vca) => {
    if (!V.marque || V.ev) return null;
    const marque = lignes.filter(l => l[0] === V.marque); if (!marque.length) return null;
    const demande = nomBase(V.marque, V.nom || V.mod), liste = [...new Set(marque.filter(l => V.nrj !== 'HR' || l[2] === 'HR').map(l => l[1]))];
    const exact = modeleProche(demande, liste), noms = exact ? [exact] : familleModele(demande, liste);
    const codes = { GAZOLE: ['GO'], ESSENCE: ['ES'], HNR: ['EE', 'EH', 'GH'], HR: ['HR'] }[V.nrj] || (vca ? ['ES', 'GO', 'EE', 'GH'] : ['ES', 'GO']);
    let l = marque.filter(x => noms.includes(x[1]) && codes.includes(x[2]));
    // Hybride léger (208, C3, T-Roc « hybrid ») : classé essence ou gazole dans les bases.
    if (!l.length && V.nrj === 'HNR') l = marque.filter(x => noms.includes(x[1]) && (x[2] === 'ES' || x[2] === 'GO'));
    if (V.ch && l.length > 1) { const kw = V.ch * 0.7355, p = l.filter(x => Math.abs(x[3] - kw) <= kw * 0.15); if (p.length) l = p; }
    if (!l.length) return null;
    const moy = x => x.reduce((s, y) => s + y[5], 0) / x.length;
    const gz = l.filter(x => x[2] === 'GO' || x[2] === 'GH'), es = l.filter(x => !gz.includes(x));
    const conso = gz.length && es.length ? (moy(gz) + moy(es)) / 2 : moy(l);
    const o = { l: Math.round(conso * 100) / 100, e: gz.length && es.length ? 'moy' : gz.length ? 'gazole' : 'essence', base: (vca ? 'VCA (Royaume-Uni) ' : 'fiche ADEME ') + Math.max(...l.map(x => x[4])) };
    ['b', 'm', 'h', 't'].forEach((q, i) => { const p = l.map(x => x[6 + i]).filter(n => n > 0); if (vca && p.length) o[q] = Math.round(p.reduce((a, n) => a + n, 0) / p.length * 100) / 100; });
    if (V.nrj === 'HR') o.vide = true;
    const fourgon = (V.marque === 'TOYOTA' || V.marque === 'CITROEN') && motsModele(demande)[0] !== motsModele(V.nom || V.mod)[0];
    if (fourgon || motsModele(noms.join(' ')).join('') !== motsModele(demande).join('')) o.proche = noms.join(' / ');
    return o;
  };
  const lireBase = async url => { try { const r = await fetch(url); return r.ok ? await r.json() : {}; } catch (_) { return {}; } };
  // Ordre : VCA (modèles actuels) puis fiches ADEME 2012-2015.
  const baseAncienne = async V => choisirAncien((await lireBase(VCA_URL)).lignes || [], V, true) ||
    choisirAncien((await lireBase(BASE_ANCIENNE_URL)).lignes || [], V);
  const txtElec = (km, V, A) => {
    const E = lireEv(), conso = (A && A.kwh) || 0;
    if (!conso) return (A === undefined && V.mod) ? '' : '⚡ Consommation du modèle inconnue : pas de coût calculé';
    const kwh = km * conso / 100, f2 = n => n.toLocaleString('fr-FR', {minimumFractionDigits:2, maximumFractionDigits:2});
    return '⚡ ≈ ' + (Math.round(kwh * 10) / 10).toLocaleString('fr-FR') + ' kWh · ' + euro(kwh * E.min) + ' à ' + euro(kwh * E.max) +
      ' · ' + f2(E.min) + '–' + f2(E.max) + ' €/kWh (' + (E.perso ? 'tes prix' : 'bornes publiques, ' + EV_PRIX.date) + ')' + noteProche(A) + (A && A.base ? ' · conso indicative ' + A.base : '');
  };
  const ademeEnCours = {}, ademeEchecs = {};
  // 26/12/2026 (Laurent : « c'est un Master donc ça devrait me faire le calcul ») : l'ADEME ne publie pas les grands
  // utilitaires. Valeur WLTP mixte relevée sur fiche technique (L'argus, Master IV F3300 L2H2 2.0 Blue dCi manuel).
  // La boîte manuelle n'existe qu'en diesel sur le Master IV : énergie absente + manuelle = gazole.
  const consoUtilitaire = V => {
    if (V.marque !== 'RENAULT' || !/^MASTER (IV|4)\b/.test(V.nom || '') || V.ev) return null;
    const diesel = /diesel|gazole|gasoil/.test(V.en), inconnue = !V.en || /inconnu/.test(V.en);
    return diesel || (inconnue && V.manuelle) ? { l: 8.4, e: 'gazole', base: "fiche technique L'argus" } : null;
  };
  const txtConso = (km, mn) => {
    const V = window.__cpMix && window.__cpMix.veh; if (!V || !Number.isFinite(km)) return '';
    const C = lireConso(); const A = consoUtilitaire(V) || ademeLire()[ademeCle(V)];
    // 05/12/2026 : modèle reconnu électrique par l'ADEME alors que la plateforme ne l'indiquait pas (V.ev resté
    // faux) — ne pas afficher de coût carburant pour un véhicule qui n'en consomme pas.
    if (V.ev || (A && A.ev)) return txtElec(km, V, A);
    let l100 = 0, gaz = /diesel|gazole|gasoil/.test(V.en), moy = false;
    // Calcul uniquement avec la consommation du modèle (ADEME) : jamais de moyenne par catégorie.
    if (A === undefined && V.mod) { const e = ademeEchecs[ademeCle(V)]; return e ? '⛽ Base Ademe injoignable (' + e + ') : consommation non calculée' : '⛽ Consommation du modèle : recherche…'; }
    if (!(A && A.l > 0)) return '⛽ Consommation du modèle inconnue : pas de coût calculé';
    {
      l100 = A.l; gaz = A.e === 'gazole'; moy = A.e === 'moy';
      // V274 : la consommation dépend de la vitesse moyenne du trajet (autoroute = plus de carburant que la route de montagne)
      const pts = [[19, A.b], [39.5, A.m], [56.5, A.h], [92, A.t]].filter(p => p[1] > 0);
      if (mn > 0 && pts.length >= 2) { const v = km / (mn / 60); if (v <= pts[0][0]) l100 = pts[0][1]; else if (v >= pts[pts.length - 1][0]) l100 = pts[pts.length - 1][1]; else for (let i = 1; i < pts.length; i++) if (v <= pts[i][0]) { const a = pts[i - 1], b = pts[i]; l100 = a[1] + (b[1] - a[1]) * (v - a[0]) / (b[0] - a[0]); break; } }
      l100 *= 1.1; // V276 : +10 % entre le cycle WLTP de laboratoire et la conduite réelle
    }
    if (!(l100 > 0)) return '';
    const explicite = /\be85\b|bioethanol/.test(V.en) ? 'e85' : /\bgpl\b|\bgplc\b/.test(V.en) ? 'gplc' : /\bsp98\b/.test(V.en) ? 'sp98' : /\be10\b/.test(V.en) ? 'e10' : /\bsp95\b/.test(V.en) ? 'sp95' : null;
    const prix = explicite ? C.p[explicite] : moy ? (C.p.gazole && C.p.essence ? (C.p.gazole + C.p.essence)/2 : null) : gaz ? C.p.gazole : C.p.essence;
    const L = km * l100 / 100;
    const volume = '⛽ ≈ ' + (Math.round(L * 10) / 10).toLocaleString('fr-FR') + ' L';
    if (!(prix > 0) || !C.datePrix) return volume + ' · Prix carburant non disponible' + (V.suppose ? ' · modèle supposé : ' + V.suppose : '') + (A.base ? ' · conso indicative ' + A.base : '');
    return volume + ' · ' + euro(L * prix) + ' · ' + prix.toLocaleString('fr-FR', {minimumFractionDigits:3, maximumFractionDigits:3}) + ' €/L (' + C.datePrix.split('-').reverse().join('/') + ')' + noteProche(A) + (V.suppose ? ' · modèle supposé : ' + V.suppose : '') + (A.base ? ' · conso indicative ' + A.base : '');
  };
  const majConso = () => { document.querySelectorAll('.etqC[data-ckm]').forEach(s => { const x = txtConso(Number(s.dataset.ckm), Number(s.dataset.cmin)); s.textContent = x; s.style.display = x ? '' : 'none'; }); };
  const ademeCharger = async V => {
    const k = ademeCle(V); if (!V.mod || consoUtilitaire(V) || ademeEnCours[k] || ademeLire()[k] !== undefined) return; ademeEnCours[k] = 1;
    try {
      let rowsBrutes = [];
      const chercher = async q => { const r = await fetch(ADU + encodeURIComponent(q)); if (!r.ok) throw new Error('erreur ' + r.status); return (await r.json()).results || []; };
      const deMarque = V.marque ? 'Marque:"' + V.marque + '" AND ' : '';
      let proche = '';
      for (const m of [V.mod2, V.mod].filter(Boolean)) { rowsBrutes = await chercher(deMarque + 'Modèle:"' + m + '"'); if (rowsBrutes.length) break; }
      if (!rowsBrutes.length && V.marque) {
        const r = await fetch(ADU.replace(/size=200&select=[^&]+/, 'size=10000&select=Mod%C3%A8le') + encodeURIComponent('Marque:"' + V.marque + '"')); if (!r.ok) throw new Error('ademe');
        const liste = [...new Set(((await r.json()).results || []).map(x => x['Modèle']))];
        const nom = modeleProche(V.nom || V.mod, liste), noms = nom ? [nom] : familleModele(V.nom || V.mod, liste);
        for (const n of noms) rowsBrutes = rowsBrutes.concat(await chercher(deMarque + 'Modèle:"' + n + '"'));
        if (rowsBrutes.length) proche = noms.join(' / ');
      }
      // 05/12/2026 (Laurent : véhicule électrique sans aucune indication d'énergie côté plateforme, ex. BYD Dolphin
      // sur une mission Hiflow — vehicle:{brand:"BYD",model:"DOLPHIN G",category:"Berline"}, aucun champ energy) :
      // sans ce repère, vehiculeConso() ne pouvait pas détecter V.ev, et le modèle (reconnu par l'ADEME comme
      // 100% électrique) était auparavant purement et simplement exclu par le filtre ELECTRIC ci-dessous, puis
      // traité comme une voiture thermique moyenne inconnue (estimation essence/diesel inventée pour un véhicule
      // qui ne consomme aucun carburant). Si l'ADEME ne connaît ce modèle QUE sous une motorisation électrique,
      // c'est noté ici pour que txtConso() n'affiche plus de coût carburant pour ce véhicule.
      const electriqueConnu = rowsBrutes.length > 0 && rowsBrutes.every(x => /^ELECTRIC/.test(x.Energie || ''));
      let rows = rowsBrutes.filter(x => !/^ELECTRIC/.test(x.Energie || '') && Number.isFinite(x.Conso_vitesse_mixte_Min));
      const f = { HNR: /HNR/, HR: /HR/, GAZOLE: /^GAZOLE$/, ESSENCE: /^ESSENCE$/ }[V.nrj]; if (f) {
        // 27/12/2026 (Laurent : « c'est une 5008 donc on doit connaître le carburant ») : si l'ADEME n'a que
        // l'autre type d'hybride pour ce modèle, on le prend plutôt que d'annoncer une consommation inconnue.
        // 28/12/2026 : l'ADEME publie les rechargeables batterie pleine (0,6 à 1,9 L), faux sur un long trajet.
        // La valeur batterie vide vient de la VCA (voir baseAncienne).
        rows = V.nrj === 'HR' ? [] : rows.filter(x => f.test(x.Energie || ''));
      }
      // Énergie inconnue : un hybride rechargeable (1,5 L/100) ne représente pas le modèle thermique.
      else rows = rows.filter(x => !/\bHR\b/.test(x.Energie || ''));
      if (V.ch && rows.length > 1) { const kw = V.ch * 0.7355, p = rows.filter(x => Math.abs((x.Puissance_maximale || 0) - kw) <= kw * 0.15); if (p.length) rows = p; }
      const c = ademeLire();
      if (V.ev || electriqueConnu) {
        // Conso_elec est publiée en Wh/km (cycle WLTP) : 144 Wh/km = 14,4 kWh/100 km.
        let el = rowsBrutes.filter(x => /^ELECTRIC/.test(x.Energie || ''));
        if (V.ch && el.length > 1) { const kw = V.ch * 0.7355, p = el.filter(x => Math.abs((x.Puissance_maximale || 0) - kw) <= kw * 0.15); if (p.length) el = p; }
        const v = el.map(x => { const t = [x.Conso_elec_Min, x.Conso_elec_Max].filter(n => Number.isFinite(n) && n >= 50 && n <= 600); return t.length ? t.reduce((s, n) => s + n, 0) / t.length : null; }).filter(n => n !== null);
        c[k] = { l: 0, ev: true };
        if (v.length) c[k].kwh = Math.round(v.reduce((s, n) => s + n, 0) / v.length) / 10;
      }
      else if (rows.length) {
        // V274 : consommation ADEME par phase (urbain / route / autoroute) : valeur choisie ensuite selon la vitesse moyenne du trajet ; énergie inconnue = moyenne essence + gazole
        const moy = (rs, nom) => { const v = rs.map(x => { const a = x['Conso_' + nom + '_Min'], b = x['Conso_' + nom + '_Max']; return Number.isFinite(a) ? (Number.isFinite(b) ? (a + b) / 2 : a) : null; }).filter(n => n !== null); return v.length ? v.reduce((s, n) => s + n, 0) / v.length : null; };
        const ph = rs => ({ mix: moy(rs, 'vitesse_mixte'), b: moy(rs, 'basse_vitesse'), m: moy(rs, 'moyenne_vitesse'), h: moy(rs, 'haute_vitesse'), t: moy(rs, 'T-haute_vitesse') });
        const gz = rows.filter(x => /GAZOLE/.test(x.Energie || '')), es = rows.filter(x => !/GAZOLE/.test(x.Energie || ''));
        let P, en;
        if (gz.length && es.length) { const a = ph(gz), b = ph(es); P = {}; for (const q of Object.keys(a)) P[q] = (a[q] !== null && b[q] !== null) ? (a[q] + b[q]) / 2 : (a[q] !== null ? a[q] : b[q]); en = 'moy'; } else { P = ph(rows); en = gz.length ? 'gazole' : 'essence'; }
        if (P.mix > 0) { const o = { l: Math.round(P.mix * 100) / 100, e: en }; for (const q of ['b', 'm', 'h', 't']) if (P[q] > 0) o[q] = Math.round(P[q] * 100) / 100; c[k] = o; } else c[k] = { l: 0 };
      } else c[k] = { l: 0 };
      if (proche && c[k]) c[k].proche = proche;
      if (c[k] && !c[k].ev && !c[k].l) { const a = await baseAncienne(V); if (a) c[k] = a; }
      // Rechargeable sans chiffre batterie vide : l'hybride simple du même modèle, s'il existe à l'ADEME.
      if (c[k] && !c[k].ev && !c[k].l && V.nrj === 'HR') {
        const hnr = rowsBrutes.filter(x => /HNR/.test(x.Energie || '') && Number.isFinite(x.Conso_vitesse_mixte_Min));
        if (hnr.length) { c[k] = { l: Math.round(hnr.reduce((s, x) => s + x.Conso_vitesse_mixte_Min, 0) / hnr.length * 100) / 100, e: 'essence' }; if (proche) c[k].proche = proche; }
      }
      if (c[k]?.ev && !c[k].kwh) { const b = await baseEv(V); if (b) c[k] = Object.assign({ l: 0, ev: true }, b); }
      try { globalThis.CPAccount?.storage?.setItem(ADK, JSON.stringify(c)); } catch (_) {}
      majConso();
    } catch (e) {
      // Base Ademe injoignable : pour un électrique, la petite base du site suffit.
      let b = null; if (V.ev) { try { b = await baseEv(V); } catch (_) {} }
      if (b) { const c = ademeLire(); c[k] = Object.assign({ l: 0, ev: true }, b); try { globalThis.CPAccount?.storage?.setItem(ADK, JSON.stringify(c)); } catch (_) {} }
      else ademeEchecs[k] = String(e?.message || e).slice(0, 60);
      majConso();
    } finally { delete ademeEnCours[k]; }
  };
  const etqConso = (km, mn) => { const V = window.__cpMix && window.__cpMix.veh; if (!V || !Number.isFinite(km)) return ''; ademeCharger(V); if (V.ev) prixEvMaj(); else { prixMaj(); prixEvMaj(); } const x = txtConso(km, mn); return '<span class="etq etqC" data-ckm="' + km + '" data-cmin="' + (Number.isFinite(mn) ? mn : '') + '"' + (x ? '' : ' style="display:none"') + '>' + x + '</span>'; };
  const evLiens = () => { const V = window.__cpMix && window.__cpMix.veh; if (!V) return ''; const A = ademeLire()[ademeCle(V)]; if (!V.ev && !(A && A.ev)) return ''; return '<a class="etq etqE" href="https://abetterrouteplanner.com/" target="_blank" rel="noopener">⚡ ABRP</a><a class="etq etqE" href="https://fr.chargemap.com/" target="_blank" rel="noopener">🗺️ Chargemap</a><a class="etq etqE" href="https://www.miio.pt/fr" target="_blank" rel="noopener">🔌 Miio</a>'; };
  const etqs = h => h ? '<div class="etqs">' + h + '</div>' : '';
  const tagsRapide = r => etqs(etqConso(r.distanceKm, r.durationMinutes) + evLiens());
  const tagsSans = r => { const sp = r.sansPeage; if (!sp || !Number.isFinite(sp.distanceKm) || !Number.isFinite(r.distanceKm)) return ''; return etqs('<span class="etq etqK">' + sgn(sp.distanceKm - r.distanceKm, 'km') + '</span><span class="etq etqT">' + sgnMin(sp.durationMinutes - r.durationMinutes) + '</span>' + etqConso(sp.distanceKm, sp.durationMinutes) + evLiens()); };
  const addConsoReglages = () => {
    const ec = document.getElementById('ecran'); if (!ec || ec.dataset.vue !== 'reglages' || document.getElementById('consoReg')) return;
    const C = lireConso(), d = document.createElement('div'); d.id = 'consoReg'; d.className = 'carte';
    const L = [['petite', 'Petite voiture (Twingo, Yaris…)'], ['moyenne', 'Voiture de taille moyenne (Clio, Scénic, Golf…)'], ['routiere', 'Véhicule routier (5008, Espace…)'], ['sport', 'Véhicule sport (BMW, Mercedes, Audi Sport…)'], ['utilitaire', 'Utilitaire fourgon (Master, Transit…)']];
    d.innerHTML = '<b>⛽ Consommation moyenne aux 100 km</b><p class="doux">Valeurs de départ : moyennes constatées en conduite réelle (autoroute et route), à ajuster. Elles servent à estimer litres et coût sur chaque trajet quand le modèle du véhicule est reconnu.</p>' + L.map(([k, t]) => '<label>' + t + '</label><input type="number" step="0.1" min="2" max="30" inputmode="decimal" data-conso="' + k + '" value="' + C.c[k] + '"> <span class="doux">L/100 km</span>').join('') + '<label>Prix du gazole (€/L)</label><input type="number" step="0.01" min="0.5" max="5" inputmode="decimal" data-prix="gazole" value="' + C.p.gazole + '"><label>Prix de l’essence SP95-E10 (€/L)</label><input type="number" step="0.01" min="0.5" max="5" inputmode="decimal" data-prix="essence" value="' + C.p.essence + '"><p class="doux">Prix moyens nationaux officiels : actualisation quotidienne, dernière date indiquée sur les trajets.</p><button type="button" data-conso-reset>Remettre les valeurs de départ</button>';
    ec.appendChild(d);
    const sauver = () => { const j = { c: {}, p: {} }; d.querySelectorAll('[data-conso]').forEach(i => { const v = Number(String(i.value).replace(',', '.')); if (v > 0) j.c[i.dataset.conso] = v; }); d.querySelectorAll('[data-prix]').forEach(i => { const v = Number(String(i.value).replace(',', '.')); if (v > 0) j.p[i.dataset.prix] = v; }); try { globalThis.CPAccount?.storage?.setItem('cp_conso', JSON.stringify(j)); } catch (_) { } };
    d.addEventListener('change', sauver);
    d.querySelector('[data-conso-reset]').onclick = () => { try { globalThis.CPAccount?.storage?.removeItem('cp_conso'); } catch (_) { } d.remove(); addConsoReglages(); };
  };
  const addEvReglages = () => {
    const ec = document.getElementById('ecran'); if (!ec || ec.dataset.vue !== 'reglages' || document.getElementById('evReg')) return;
    const E = lireEv(), d = document.createElement('div'); d.id = 'evReg'; d.className = 'carte';
    d.innerHTML = '<b>⚡ Véhicule électrique</b><p class="doux">Le prix d’un trajet est affiché en fourchette, car chaque borne a son tarif. Départ : ' + EV_PRIX.min.toLocaleString('fr-FR') + ' à ' + EV_PRIX.max.toLocaleString('fr-FR') + ' €/kWh (bornes publiques sans abonnement, relevé du ' + EV_PRIX.date + '). Le coût n’est calculé que si la consommation du modèle est publiée par l’ADEME (cycle WLTP ; sur autoroute elle est plus élevée). Pour les modèles absents de l’ADEME : base ouverte <a href="https://github.com/KilowattApp/open-ev-data" target="_blank" rel="noopener">Open EV Data</a> (valeurs indicatives).</p><label>Prix bas (€/kWh)</label><input type="number" step="0.01" min="0.05" max="3" inputmode="decimal" data-ev="min" value="' + E.min + '"><label>Prix haut (€/kWh)</label><input type="number" step="0.01" min="0.05" max="3" inputmode="decimal" data-ev="max" value="' + E.max + '">';
    ec.appendChild(d);
    d.addEventListener('change', () => {
      const j = {};
      d.querySelectorAll('[data-ev]').forEach(i => { const k = i.dataset.ev, v = Number(String(i.value).replace(',', '.')); if (v > 0 && v !== EV_PRIX[k]) j[k] = v; });
      try { globalThis.CPAccount?.storage?.setItem(EV_KEY, JSON.stringify(j)); } catch (_) {}
      majConso();
    });
  };
  const render = (target, r, mode) => {
    const prix = mode === 'DRIVE' ? r.toll : r.fare;
    const libelle = mode === 'DRIVE' ? 'Péage' : 'Transport';
    const p = prix.status === 'aucun_peage' ? 'aucun' : (mode === 'DRIVE' && (prix.status === 'prix_inconnu' || prix.status === 'estimation')) ? 'oui (prix exact ci-dessous si disponible)' : 'non disponible';
    const kmH = '🛣 <b>' + (r.distanceKm ?? '—') + ' km</b>' + '<br>⏱️ <b>' + hm(r.durationMinutes) + '</b>';
    const info = mode === 'DRIVE'
      ? BK('bkKm', 'TRAJET LE PLUS RAPIDE', kmH + tagsRapide(r)) + BK('bkAvec', 'AVEC PÉAGE', '<div data-peage>' + (prix.status === 'aucun_peage' ? '💶 <b>Aucun péage</b> sur ce trajet.' : '💶 Calcul du prix exact…') + '</div>') + (r.sansPeage ? BK('bkSans', 'SANS PÉAGE', '🛣 <b>' + (r.sansPeage.distanceKm ?? '—') + ' km</b><br>⏱️ <b>' + hm(r.sansPeage.durationMinutes) + '</b>' + (r.sansPeage.sansAutoroute ? '<div class="rd sub"><span>Calculé en évitant les autoroutes.</span></div>' : '') + tagsSans(r)) : (prix.status === 'aucun_peage' ? '' : BK('bkSans', 'SANS PÉAGE', '⚠️ Les serveurs d’itinéraire n’ont pas donné de trajet sans péage. Appuyez de nouveau sur « Voiture et péages ».'))) + '<div data-mixte><div class="doux">🟣 Recherche du trajet mixte moins cher…</div></div>' + '<p class="doux" style="font-size:.8rem">Distance et durée : ' + (r.source || 'Google Routes') + ', à vérifier avant départ.</p>'
      : '<p class="doux" style="font-size:.75rem;margin:6px 0 2px">Calculé par Google Routes en mode transports en commun.</p>' + BK('bkKm', 'TRANSPORTS EN COMMUN', kmH) + BK('bkRen', 'PRIX', '🎟️ Le prix sera détaillé quand le calcul des prix SNCF et des autres transports sera activé.') + '<p class="doux" style="font-size:.8rem">Horaires et prix à vérifier sur le site du transporteur (liens ci-dessous).</p>';
    target.innerHTML = info; LAY('résultat');   // V186 : la carte et les villes passent avant les lignes d’infos
    if (mode === 'DRIVE' && !r.polyline) { const zone=target.querySelector('[data-mixte]'); if(zone)zone.textContent='Trajet alternatif non calculable : tracé routier indisponible.'; }
    if (mode === 'DRIVE' && r.polyline) { try { target.innerHTML = carte(r) + (target.dataset.villes ? BK('bkLieu', 'ITINÉRAIRE', target.dataset.villes) : '') + info; } catch (_) { target.innerHTML = info; } Promise.resolve().then(() => estimerPeage(r, target)).catch(() => {}); setTimeout(() => chercherMixte(r, target), 300); }
  };
  const PEAGE_MEMO = new Map();
  const addBox = (host, id, origin, destination, departureTime, villes, tr, pts) => {
    if (!host || document.getElementById(id) || !origin || !destination) return;
    const box = document.createElement('div');
    box.id = id; box.className = 'carte';
    box.innerHTML = '<b>🧭 Trajet en voiture</b><p class="doux">Distance routière, durée et péage exact.</p><button type="button" data-rmode="voiture">🚗 Voiture et péages</button><div class="doux" data-routes-result style="margin-top:8px"></div>' + liens(origin, destination) + '<div class="bk bkC bkTr bkTn" style="display:none"><div class="bkt">TRANSPORTS EN COMMUN · SITES</div><div class="tnZone"></div></div>';
    host.appendChild(box);
    // V252 : comme avant, la mini carte et le prix exact du péage s'affichent d'un seul coup (un seul calcul, pas de doublon) : « Voiture et péages » est déclenché tout seul, une fois, quand la fenêtre est prête.
    setTimeout(() => { try { if (!document.body.contains(box) || box.dataset.auto) return; box.dataset.auto = '1'; const b = box.querySelector('button[data-rmode="voiture"]'); if (b) b.click(); } catch (_) { } }, 300);
    if (villes) box.querySelector('[data-routes-result]').dataset.villes = villes;
    { const dg = document.createElement('div'); dg.className = 'doux'; dg.style.cssText = 'font-size:.68rem;margin-top:6px'; box.appendChild(dg); const iv = setInterval(() => { if (!document.body.contains(box)) { clearInterval(iv); return; } dg.textContent = '🩺 ' + (GAPS.length ? 'blocages mesurés : ' + GAPS.slice(-6).join(' | ') : 'aucun blocage mesuré') + (TPS.length ? ' · durées : ' + TPS.join(' | ') : ''); }, 1500); }
    box.querySelectorAll('button[data-rmode]').forEach(b => b.onclick = async () => {
      const out = box.querySelector('[data-routes-result]'), mode = b.dataset.rmode;
      const s = session(), c = config(); out.textContent = 'Calcul du trajet en cours…'; window.__cpMix = { endpoint, accessToken: s?.access_token, refreshToken: s?.refresh_token, expiresAt: s?.expires_at, email: s?.email, userId: s?.user_id, supabaseUrl: c?.url, supabaseApiKey: c?.anonKey, origin, destination, departureTime, veh: vehiculeConso() }; const tn = mode === 'transport'; box.querySelectorAll('.bkIt').forEach(a => { a.style.display = tn ? 'none' : ''; }); box.querySelectorAll('.bkTn').forEach(a => { a.style.display = tn ? '' : 'none'; }); if (tn) { const z = box.querySelector('.tnZone'); try { z.innerHTML = window.CPLiensTr && tr ? window.CPLiensTr(tr[0], tr[1], tr[2], tr[3]) : ''; } catch (_) { z.innerHTML = ''; } if (!z.innerHTML) z.innerHTML = '<span class="doux">Sites de transport indisponibles pour ce trajet.</span>';
        const googleTransit = 'https://www.google.com/maps/dir/?api=1&origin=' +
          lieu(origin) + '&destination=' + lieu(destination) + '&travelmode=transit';
        const link = document.createElement('a');
        link.href = googleTransit;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = '🚌 Consulter les transports et horaires dans Google Maps';
        z.appendChild(document.createElement('div'));
        z.appendChild(link);
        const note = document.createElement('p');
        note.className = 'doux';
        note.textContent = 'Recherche entre les deux points de cette carte. Horaires et correspondances non confirmés par Convoyage Ultra.';
        z.appendChild(note);
      }
      try {
        const kk = mode + '|' + lieu(origin) + '|' + lieu(destination) + '|' + (departureTime || ''); let pr = EST.get(kk); if (!pr) { const t0 = performance.now(); pr = window.CPRoutes.estimate({ endpoint, accessToken: s?.access_token, refreshToken: s?.refresh_token, expiresAt: s?.expires_at, email: s?.email, userId: s?.user_id, supabaseUrl: c?.url, supabaseApiKey: c?.anonKey, origin, destination, mode, departureTime }); EST.set(kk, pr); pr.then(x => { window.CPT('trajet', t0); if (x?.toll?.status !== 'aucun_peage' && !x?.sansPeage) EST.delete(kk); }, () => EST.delete(kk)); setTimeout(() => EST.delete(kk), 120000); } const r = await pr;
        out.__cpMix = {...window.__cpMix, origin, destination, departureTime};
        render(out, r, mode === 'voiture' ? 'DRIVE' : 'TRANSIT');
      } catch (e) { out.textContent = /failed to fetch|networkerror|load failed|aborted/i.test(String(e.message || e)) ? 'Connexion au serveur de trajets impossible. Vérifie ta connexion (wifi ou 4G), puis réessaie.' : String(e.message || e); }
    });
  };
  // V247 : le prix exact du péage s'affiche tout seul dans la fiche du trajet (agenda), sans appuyer sur « Voiture et péages » : seuls les deux points du trajet sont nécessaires.
  window.CPPeageAuto = () => { };   // V249 : remplacé par le bloc « Péage » ajouté dans addBox
  const addMissionPanel = () => {
    const host = document.getElementById('feuilleContenu'), m = missionActive();
    if (!host || !m) return;
    addBox(host, 'routesGoogleMission', point(m, 'origin'), point(m, 'destination'), m.pickup_start || undefined, undefined, [m.from_city, m.from_department, m.to_city, m.to_department]);
  };
  const addEstimatePanel = () => {
    const host = document.getElementById('popVol');
    if (!host || document.getElementById('routesGoogleEstimate')) return;
    const label = Array.from(host.querySelectorAll('p')).map(p => p.textContent || '').find(t => t.includes('🟢') && t.includes('🔴'));
    const match = label && label.match(/🟢\s*(.+?)\s*→\s*🔴\s*(.+?)(?:\.|$)/);
    if (!match) return;
    const contenu = host.querySelector('.popVolBoite') || host;
    // V177 : dans la fenêtre du trajet, on ne garde que l’encart Google ; sous la carte : point vert (départ) et point rouge (arrivée).
    if (!document.getElementById('routesGoogleStyle')) { const st = document.createElement('style'); st.id = 'routesGoogleStyle'; st.textContent = '.popVolBoite.soloGoogle>*:not(#popVolX):not(#routesGoogleEstimate){display:none!important}'; document.head.appendChild(st); }
    const e2 = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
    // Les points (ou adresses complètes) de la fenêtre, jamais le seul nom de la commune.
    let lieux = []; try { lieux = JSON.parse(host.dataset?.lieux || '[]'); } catch (_) { }
    if (lieux.length !== 2) return;
    addBox(contenu, 'routesGoogleEstimate', lieux[0], lieux[1], undefined, '🟢 ' + e2(match[1].trim()) + ' → 🔴 ' + e2(match[2].trim()), [match[1].trim(), '', match[2].trim(), ''], (() => { const q = String((document.getElementById('popVol') || {}).dataset?.pts || '').split(',').map(Number); return q.length === 4 ? q : null; })());
    contenu.classList.add('soloGoogle');
  };
  let rafale = false;
  const refresh = () => { if (rafale) return; rafale = true; setTimeout(() => { rafale = false; try { addMissionPanel(); addEstimatePanel(); addEvReglages(); } catch (_) { } try { document.querySelectorAll('.cpCarte:not([data-zoom])').forEach(zoomer); } catch (_) { } }, 150); };
  new MutationObserver(refresh).observe(document.documentElement, { childList: true, subtree: true });
  refresh();
})();
