// Convoyage Ultra — messagerie directe convoyeur ↔ administrateur.
// Bouton 💬 dans le bandeau du haut (web + application Android, même page).
// La sécurité est côté Supabase (table messages_support + politiques) ; ici seulement l'affichage.
(function () {
  'use strict';
  const cfg = () => { try { if (window.CP_CONFIG && window.CP_CONFIG.anonKey) return window.CP_CONFIG; if (window.CP_CONFIG_ACTIVE && window.CP_CONFIG_ACTIVE.anonKey) return window.CP_CONFIG_ACTIVE; return JSON.parse(globalThis.CPAccount?.storage?.getItem('cp_config') || 'null') || {}; } catch (_) { return {}; } };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const api = () => window.CPAuthenticatedApi;
  const connecte = () => !!(api() && api().connecte);
  const moi = () => { try { return api().session.user_id || api().session.user?.id || null; } catch (_) { return null; } };
  async function http(chemin, opt) {
    const c = cfg(), t = await api().jeton();
    if (!c.url || !c.anonKey || !t) throw new Error('Non connecté');
    const r = await fetch(String(c.url).replace(/\/+$/, '') + chemin, { ...(opt || {}), headers: { apikey: c.anonKey, Authorization: 'Bearer ' + t, 'Content-Type': 'application/json', ...((opt && opt.headers) || {}) } });
    let j = null; try { j = await r.json(); } catch (_) {}
    if (!r.ok) throw new Error((j && (j.erreur || j.message || j.msg)) || 'Erreur ' + r.status);
    return j;
  }
  const heure = s => { try { return new Date(s).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }); } catch (_) { return ''; } };
  const infoApp = () => ({ plateforme: /Android/i.test(navigator.userAgent) ? (/; wv\)|Version\/[\d.]+ Chrome/i.test(navigator.userAgent) ? 'Android (appli)' : 'Android (web)') : 'Web', ua: navigator.userAgent.slice(0, 140), page: location.pathname });

  let estAdmin = null, panneau = null, minuteur = null, fil = null, nonLus = 0;

  const style = document.createElement('style');
  style.textContent = '#cpMsgBtn{position:relative}#cpMsgBadge{position:absolute;top:-4px;right:-4px;min-width:17px;height:17px;border-radius:9px;background:#e03131;color:#fff;font:700 11px/17px system-ui,sans-serif;text-align:center;padding:0 4px}' +
    '#cpMsg{position:fixed;inset:0;z-index:2000;background:var(--fond,#12141c);color:var(--texte,#f3f1ea);display:flex;flex-direction:column;font:15px/1.4 system-ui,sans-serif}' +
    '#cpMsg header{display:flex;align-items:center;gap:8px;padding:12px 14px;border-bottom:1px solid var(--ligne,#333)}#cpMsg header b{flex:1;font-size:17px}' +
    '#cpMsg header button{background:var(--carte,#222);color:inherit;border:1px solid var(--ligne,#444);border-radius:10px;padding:7px 12px;font:inherit}' +
    '#cpMsgCorps{flex:1;overflow:auto;padding:12px 14px;display:flex;flex-direction:column;gap:8px}' +
    '.cpm{max-width:82%;padding:8px 12px;border-radius:14px;white-space:pre-wrap;word-break:break-word;background:var(--carte,#222);border:1px solid var(--ligne,#444)}' +
    '.cpm.moi{align-self:flex-end;background:var(--accent,#fbbf24);color:#1a1405;border-color:transparent}.cpm small{display:block;opacity:.65;font-size:11px;margin-top:3px}' +
    '#cpMsgSaisie{display:flex;gap:8px;padding:10px 12px;border-top:1px solid var(--ligne,#333)}#cpMsgSaisie textarea{flex:1;min-height:44px;max-height:120px;border-radius:12px;border:1px solid var(--ligne,#444);background:var(--carte,#222);color:inherit;padding:9px;font:inherit;resize:none}' +
    '#cpMsgSaisie button{background:var(--accent,#fbbf24);color:#1a1405;border:0;border-radius:12px;padding:0 16px;font:800 15px system-ui}' +
    '.cpFil{display:block;width:100%;text-align:left;background:var(--carte,#222);color:inherit;border:1px solid var(--ligne,#444);border-radius:12px;padding:10px 12px;font:inherit}.cpFil .nl{background:#e03131;color:#fff;border-radius:9px;padding:0 7px;font-weight:700;font-size:12px;margin-left:6px}.cpFil span{display:block;opacity:.7;font-size:13px;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.cpVide{opacity:.7;text-align:center;margin:30px 10px}' +
    '.cpCk{display:block;font-size:11px;opacity:.8;margin-bottom:4px}#cpSup{padding:8px 12px 0}#cpSupBtn{width:100%;background:#e03131;color:#fff;border:0;border-radius:10px;padding:10px;font:700 14px system-ui}' +
    '.cpAide{margin:10px 14px 0;padding:9px 12px;border-radius:12px;background:color-mix(in srgb,var(--alerte,#fbbf24) 22%,var(--carte,#222));border:1px solid var(--alerte,#fbbf24);font-size:14px}.cpImg{display:block;max-width:100%;max-height:200px;border-radius:8px;margin-top:6px;cursor:zoom-in}' +
    '#cpPrev{display:flex;gap:8px;padding:0 12px}#cpPrev:not(:empty){padding:8px 12px 0}.cpP{position:relative}.cpP img{width:62px;height:62px;object-fit:cover;border-radius:8px}.cpP b{position:absolute;top:-6px;right:-6px;background:#e03131;color:#fff;border-radius:50%;width:20px;height:20px;text-align:center;line-height:20px;cursor:pointer}#cpPj{background:var(--carte,#222);color:inherit;border:1px solid var(--ligne,#444);border-radius:12px;padding:0 12px;font-size:20px}';
  document.head.appendChild(style);

  async function detecterAdmin() {
    if (estAdmin !== null) return estAdmin;
    try { const s = await http('/rest/v1/rpc/mon_statut', { method: 'POST', body: '{}' }); estAdmin = !!(s && s.role === 'admin'); } catch (_) { return false; }
    return estAdmin;
  }

  async function compterNonLus() {
    if (!connecte()) return 0;
    try {
      const adm = await detecterAdmin();
      const q = adm ? 'auteur=eq.convoyeur&lu_par_admin=eq.false' : 'auteur=eq.admin&lu_par_convoyeur=eq.false&convoyeur_id=eq.' + encodeURIComponent(moi());
      const l = await http('/rest/v1/messages_support?select=id&' + q + '&limit=100');
      nonLus = Array.isArray(l) ? l.length : 0;
    } catch (_) {}
    majBadge(); return nonLus;
  }
  function majBadge() {
    const b = document.getElementById('cpMsgBadge'); if (!b) return;
    b.hidden = !nonLus; b.textContent = nonLus > 9 ? '9+' : String(nonLus);
  }

  function bouton() {
    let b = document.getElementById('cpMsgBtn');
    if (!connecte()) { if (b) b.remove(); return; }
    if (b) return;
    const barre = document.querySelector('header.barre'); if (!barre) return;
    b = document.createElement('button'); b.id = 'cpMsgBtn'; b.className = 'icone'; b.title = 'Écrire à l\'administrateur'; b.setAttribute('aria-label', 'Messagerie');
    b.innerHTML = '💬<span id="cpMsgBadge" hidden></span>';
    b.onclick = ouvrir;
    const ref = document.getElementById('styleBtn'); barre.insertBefore(b, ref || barre.lastElementChild);
    compterNonLus();
  }

  function fermer() { if (minuteur) clearInterval(minuteur); minuteur = null; fil = null; if (panneau) panneau.remove(); panneau = null; compterNonLus(); }

  async function ouvrir() {
    if (panneau) return;
    panneau = document.createElement('div'); panneau.id = 'cpMsg'; document.body.appendChild(panneau);
    if (await detecterAdmin()) boite(); else conversation(moi(), null);
  }

  // ----- Conversation (convoyeur : la sienne ; admin : celle d'un convoyeur) -----
  function conversation(idConv, email) {
    fil = idConv;
    const adm = !!estAdmin;
    panneau.innerHTML = '<header>' + (adm ? '<button id="cpRet">←</button>' : '') + '<b>' + esc(adm ? (email || 'Convoyeur') : 'Message à l\'administrateur') + '</b><button id="cpFerme">Fermer</button></header>' +
      (adm ? '' : '<div class="cpAide">Pour toute remontée de bug, bien vouloir me faire des captures d\'écran et me donner les explications détaillées.</div>') +
      '<div id="cpMsgCorps"></div><div id="cpSup" hidden><button id="cpSupBtn"></button></div><div id="cpPrev"></div><div id="cpMsgSaisie"><button id="cpPj" title="Joindre une image">📎</button><input type="file" id="cpFic" accept="image/*" multiple hidden><textarea id="cpTxt" maxlength="2000" placeholder="' + (adm ? 'Ta réponse…' : 'Décris le problème ou pose ta question…') + '"></textarea><button id="cpEnv">Envoyer</button></div>';
    panneau.querySelector('#cpFerme').onclick = fermer;
    const ret = panneau.querySelector('#cpRet'); if (ret) ret.onclick = () => { if (minuteur) clearInterval(minuteur); boite(); };
    const corps = panneau.querySelector('#cpMsgCorps'), txt = panneau.querySelector('#cpTxt');
    let dernierId = -1; const pj = [];
    const sel = new Set(), sup = panneau.querySelector('#cpSup'), supB = panneau.querySelector('#cpSupBtn'); let conf = false;
    const majSup = () => { sup.hidden = !adm || !sel.size; conf = false; supB.textContent = 'Supprimer la sélection (' + sel.size + ')'; };
    supB.onclick = async () => { if (!conf) { conf = true; supB.textContent = 'Confirmer : supprimer définitivement ' + sel.size + ' message(s) ?'; return; } try { await http('/rest/v1/messages_support?id=in.(' + [...sel].join(',') + ')', { method: 'DELETE', headers: { Prefer: 'return=minimal' } }); sel.clear(); majSup(); dernierId = -2; await charger(); } catch (e) { alert('Suppression impossible : ' + e.message); } };
    const reduire = f => new Promise((ok, ko) => { const u = URL.createObjectURL(f), i = new Image(); i.onload = () => { const k = Math.min(1, 1100 / Math.max(i.width, i.height)), c = document.createElement('canvas'); c.width = Math.round(i.width * k); c.height = Math.round(i.height * k); c.getContext('2d').drawImage(i, 0, 0, c.width, c.height); URL.revokeObjectURL(u); ok(c.toDataURL('image/jpeg', 0.7)); }; i.onerror = () => ko(new Error('Image illisible')); i.src = u; });
    const prev = panneau.querySelector('#cpPrev'), fic = panneau.querySelector('#cpFic');
    const majPrev = () => { prev.innerHTML = pj.map((s, n) => '<span class="cpP"><img src="' + s + '"><b data-n="' + n + '">×</b></span>').join(''); prev.querySelectorAll('b').forEach(b => b.onclick = () => { pj.splice(Number(b.dataset.n), 1); majPrev(); }); };
    panneau.querySelector('#cpPj').onclick = () => fic.click();
    fic.onchange = async () => { for (const f of [...fic.files]) { if (pj.length >= 4) break; try { pj.push(await reduire(f)); } catch (e) { alert(e.message); } } fic.value = ''; majPrev(); };
    const charger = async () => {
      try {
        const l = await http('/rest/v1/messages_support?select=*&convoyeur_id=eq.' + encodeURIComponent(idConv) + '&order=cree_le.asc&limit=500');
        const fin = l.length ? l[l.length - 1].id : 0;
        if (fin !== dernierId || corps.dataset.n !== String(l.length)) {
          const bas = corps.scrollHeight - corps.scrollTop - corps.clientHeight < 80 || dernierId === -1;
          corps.innerHTML = l.length ? l.map(m => '<div class="cpm' + ((m.auteur === 'admin') === adm ? ' moi' : '') + '">' + (adm ? '<label class="cpCk"><input type="checkbox" data-id="' + m.id + '"' + (sel.has(m.id) ? ' checked' : '') + '> sélectionner</label>' : '') + esc(m.texte) + (Array.isArray(m.images) ? m.images.map(s => '<img class="cpImg" src="' + esc(s) + '">').join('') : '') + '<small>' + (m.auteur === 'admin' ? 'Admin' : 'Convoyeur') + ' · ' + heure(m.cree_le) + '</small></div>').join('') : '<div class="cpVide">Aucun message. Écris le premier ci-dessous.</div>';
          corps.querySelectorAll('.cpCk input').forEach(c => c.onchange = () => { const n = Number(c.dataset.id); if (c.checked) sel.add(n); else sel.delete(n); majSup(); });
          corps.querySelectorAll('.cpImg').forEach(im => im.onclick = () => { const o = document.createElement('div'); o.style.cssText = 'position:fixed;inset:0;z-index:2100;background:rgba(0,0,0,.92);display:flex;align-items:center;justify-content:center'; o.innerHTML = '<img src="' + im.src + '" style="max-width:100%;max-height:100%">'; o.onclick = () => o.remove(); document.body.appendChild(o); });
          corps.dataset.n = String(l.length); dernierId = fin;
          if (bas) corps.scrollTop = corps.scrollHeight;
        }
        if (l.some(m => m.auteur !== (adm ? 'admin' : 'convoyeur') && !(adm ? m.lu_par_admin : m.lu_par_convoyeur))) http('/rest/v1/rpc/marquer_lus', { method: 'POST', body: JSON.stringify({ p_convoyeur: idConv }) }).catch(() => {});
      } catch (e) { corps.innerHTML = '<div class="cpVide">Messagerie indisponible : ' + esc(e.message) + '</div>'; }
    };
    const envoyer = async () => {
      const t = txt.value.trim() || (pj.length ? '(image)' : ''); if (!t) return;
      const bt = panneau.querySelector('#cpEnv'); bt.disabled = true;
      try {
        await http('/rest/v1/messages_support', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ convoyeur_id: idConv, auteur: adm ? 'admin' : 'convoyeur', texte: t, info: adm ? null : infoApp(), images: pj.length ? pj.slice() : null, lu_par_admin: adm, lu_par_convoyeur: !adm }) });
        txt.value = ''; pj.length = 0; majPrev(); await charger();
      } catch (e) { alert('Envoi impossible : ' + e.message); }
      bt.disabled = false;
    };
    panneau.querySelector('#cpEnv').onclick = envoyer;
    charger(); minuteur = setInterval(charger, 8000);
  }

  // ----- Boîte de réception (admin) -----
  async function boite() {
    fil = null;
    panneau.innerHTML = '<header><b>Messages des convoyeurs</b><button id="cpFerme">Fermer</button></header><div id="cpMsgCorps"><div class="cpVide">Chargement…</div></div>';
    panneau.querySelector('#cpFerme').onclick = fermer;
    const corps = panneau.querySelector('#cpMsgCorps');
    const rendre = async () => {
      try {
        const [ms, ps] = await Promise.all([http('/rest/v1/messages_support?select=convoyeur_id,auteur,texte,cree_le,lu_par_admin&order=cree_le.desc&limit=1000'), http('/rest/v1/profils?select=user_id,email')]);
        const mail = {}; ps.forEach(p => { mail[p.user_id] = p.email; });
        const fils = new Map();
        ms.forEach(m => { let f = fils.get(m.convoyeur_id); if (!f) { f = { dernier: m, nl: 0 }; fils.set(m.convoyeur_id, f); } if (m.auteur === 'convoyeur' && !m.lu_par_admin) f.nl++; });
        if (!document.getElementById('cpMsgCorps') || fil) return;
        const c = document.getElementById('cpMsgCorps');
        c.innerHTML = fils.size ? [...fils.entries()].map(([id, f]) => '<button class="cpFil" data-id="' + esc(id) + '"><b>' + esc(mail[id] || id.slice(0, 8)) + '</b>' + (f.nl ? '<i class="nl">' + f.nl + '</i>' : '') + '<span>' + (f.dernier.auteur === 'admin' ? 'Toi : ' : '') + esc(f.dernier.texte) + ' · ' + heure(f.dernier.cree_le) + '</span></button>').join('') : '<div class="cpVide">Aucun message pour l\'instant.</div>';
        c.querySelectorAll('.cpFil').forEach(b => b.onclick = () => { if (minuteur) clearInterval(minuteur); conversation(b.dataset.id, mail[b.dataset.id]); });
      } catch (e) { corps.innerHTML = '<div class="cpVide">Indisponible : ' + esc(e.message) + '</div>'; }
    };
    await rendre(); minuteur = setInterval(rendre, 10000);
  }

  setInterval(() => { bouton(); if (connecte() && !panneau) compterNonLus(); }, 60000);
  setInterval(bouton, 3000);
  document.addEventListener('DOMContentLoaded', bouton);
  setTimeout(bouton, 1500);
  window.CPMessagerie = { ouvrir, compterNonLus };
})();
