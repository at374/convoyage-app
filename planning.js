// Convoyage Ultra V80 — planning sur plusieurs jours (fonctions pures). À partir de ton domicile et d'une
// période, enchaîne des missions disponibles (et tes missions déjà acceptées, obligatoirement incluses)
// en respectant : liaisons estimées + marge de sécurité, horaires d'ouverture, attente maximale, zones de travail,
// nombre de nuits maximal, retour au domicile avant la fin de la dernière journée. Bilan global : net des missions (liaisons
// comprises) − frais d'hôtel (en option) − retour. Tout est ESTIMÉ ; rien n'est réservé ni accepté.
(function (root) {
  'use strict';
  const G = root.CPGeo || (typeof require === 'function' ? require('./geo.js') : null);
  const C = root.CPCalc || (typeof require === 'function' ? require('./calc.js') : null);
  const R = root.CPRetours || (typeof require === 'function' ? require('./retours.js') : null);
  const n = v => (v == null || v === '' || !Number.isFinite(Number(v))) ? null : Number(v);
  const H = 3600000, MIN = 60000;
  const arr = v => Math.round(v * 100) / 100;
  const DEFAUTS = { nuits_max: 2, budget_hotel: 0, jours: 3, heureFin: 1320, largeur: 500, profondeur: 14 };

  // Jour calendaire à Paris (nombre de jours depuis 1970) : sert à compter les nuits hors du domicile.
  const FMT = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });
  const cacheJour = new Map();
  const jourParis = t => { const k = Math.floor(t / 900000); let v = cacheJour.get(k); if (v === undefined) { const [y, m, d] = FMT.format(new Date(k * 900000)).split('-').map(Number); v = Math.round(Date.UTC(y, m - 1, d) / 86400000); if (cacheJour.size > 50000) cacheJour.clear(); cacheJour.set(k, v); } return v; };   // au quart d'heure près
  const FMH = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hourCycle: 'h23', hour: '2-digit', minute: '2-digit' });
  const minutesParis = t => { const [h, m] = FMH.format(new Date(t)).split(':').map(Number); return h * 60 + m; };

  function dansZones(m, zones, rayon) {
    if (!zones || !zones.length) return true;
    return zones.some(z => G.correspond(m, z, 'depart', rayon || 0)) && zones.some(z => G.correspond(m, z, 'arrivee', rayon || 0));
  }

  // 25/12/2026 (Laurent : « améliorer le module multi jours ») : moteur réécrit.
  // - chaque journée va de l'heure de départ choisie à l'heure de fin au plus tard (trajets compris) ; un trajet
  //   qui ne tient pas le soir se fait le lendemain matin, un trajet plus long qu'une journée est coupé par une nuit ;
  // - une mission à créneau large (DriiveMe) n'occupe que sa conduite, le jour le plus favorable de son créneau ;
  // - les horaires d'ouverture connus sont respectés ; inconnus sur un créneau large : 9 h – 18 h, signalé ;
  // - une nuit au domicile (vraiment faisable) ne coûte pas d'hôtel et ne compte pas dans les nuits dehors.
  // options : { domicile, debut (ms), jours, heureFin (min depuis minuit), nuits_max, budget_hotel, seuil_dom, zones, rayon,
  //   inclureAcceptees, tri ('net' | 'heure' | 'jour'), interdits (« cléA>cléB », domicile = « domicile »), maintenant }
  const JOURS_SEMAINE = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  const minutesDe = x => { const q = String(x).match(/^(\d{1,2}):(\d{2})$/); return q ? +q[1] * 60 + +q[2] : null; };
  const DOM = 'domicile';

  function planifier(missions, reglages, options = {}) {
    const reg = { ...(reglages || {}) };
    const o = { ...DEFAUTS, ...options };
    const dom = o.domicile || R.domicile(reg);
    const res = { plans: [], ecartees: { sansDate: 0, sansLieu: 0, horsZone: 0, horsPeriode: 0, horaires: 0, sansPrix: 0 }, erreurs: [] };
    if (!dom) { res.erreurs.push('domicile'); return res; }
    const debut = n(o.debut); if (debut == null) { res.erreurs.push('date'); return res; }
    const heureMin = o.heureMin === null ? 0 : (n(o.heureMin) ?? minutesParis(debut));   // l'heure de départ choisie, valable chaque jour
    const heureFin = Math.min(1439, n(o.heureFin) ?? DEFAUTS.heureFin);
    if (heureFin - heureMin < 60) { res.erreurs.push('heures'); return res; }
    const nbJours = Math.max(1, Math.round(n(o.jours) ?? DEFAUTS.jours));
    const attenteMax = (n(reg.attente_max_h) ?? 24) * H;
    const nuitsMax = Math.max(0, Math.round(n(o.nuits_max) ?? DEFAUTS.nuits_max)), hotel = Math.max(0, n(o.budget_hotel) ?? DEFAUTS.budget_hotel);
    const seuilDom = n(o.seuil_dom) ?? 150;
    const interdits = o.interdits instanceof Set ? o.interdits : new Set(o.interdits || []);

    // Journées de la période (heure de Paris, changements d'heure compris) : bornes calculées une seule fois.
    const J = [];
    { const [y, m, d] = FMT.format(new Date(debut)).split('-').map(Number);
      for (let i = 0; i <= nbJours; i++) {
        const u = new Date(Date.UTC(y, m - 1, d + i)), date = u.toISOString().slice(0, 10);
        const a = k => parisVersMs(date, String(Math.floor(k / 60)).padStart(2, '0') + ':' + String(k % 60).padStart(2, '0'));
        // Jour férié : aucune plage de travail (ni mission ni liaison).
        const ferie = R.jourFerie(date);
        J.push({ date, ferie, nom: JOURS_SEMAINE[u.getUTCDay()], minuit: a(0), ouvre: ferie ? a(0) : a(heureMin), ferme: ferie ? a(0) : a(heureFin), a });
      } }
    const feries = J.slice(0, nbJours).map((j, i) => j.ferie ? { date: j.date, nom: j.ferie, debut: j.minuit, fin: J[i + 1].minuit } : null).filter(Boolean);
    res.feries = feries.map(({ date, nom }) => ({ date, nom }));
    const joursFeriesEntre = (x, y) => feries.filter(f => f.debut < y && f.fin > x).length;
    const base = Math.max(debut, n(o.maintenant) ?? Date.now()), finFenetre = J[nbJours - 1].ferme, finPeriode = J[nbJours].minuit;
    const jourDe = t => { let i = 0; while (i < nbJours && t >= J[i + 1].minuit) i++; return i; };
    // Arrivée d'un trajet de h heures parti au plus tôt à t. null = au-delà de la période.
    const avancer = (t, h) => {
      let reste = h * H; if (!(reste > 0)) return t;
      for (let i = jourDe(t); i < nbJours; i++) {
        const p = Math.max(t, J[i].ouvre), dispo = J[i].ferme - p;
        if (dispo <= 0) continue;
        if (reste <= dispo) return p + reste;
        if (reste > J[i].ferme - J[i].ouvre) reste -= dispo;   // plus long qu'une journée : coupé par une nuit ; sinon il part le lendemain
      }
      return null;
    };
    // Départ le plus tardif pour arriver à t après h heures de trajet.
    const reculer = (t, h) => {
      let reste = h * H; if (!(reste > 0)) return t;
      for (let i = jourDe(t); i >= 0; i--) {
        const p = Math.min(t, J[i].ferme), dispo = p - J[i].ouvre;
        if (dispo <= 0) continue;
        if (reste <= dispo) return p - reste;
        if (reste > J[i].ferme - J[i].ouvre) reste -= dispo;
      }
      return null;
    };
    const toutDroit = (t, h) => { const x = t + h * H; return jourDe(x) === jourDe(t) ? x : null; };   // missions déjà acceptées : hors des heures choisies si besoin

    // Plages utilisables d'une mission, jour par jour : créneau de la plateforme ∩ ouverture ∩ journée.
    function plages(m, cote, a, b, libre) {
      const out = [], sens = cote === 'origin' ? 'depart' : 'arrivee';
      const large = Number.isFinite(a) && Number.isFinite(b) && (jourParis(a) !== jourParis(b) || (minutesParis(a) === 0 && minutesParis(b) >= 1439));
      const finJournee = Number.isFinite(b) && minutesParis(b) >= 1439, debJournee = Number.isFinite(a) && minutesParis(a) === 0;
      let inconnu = false;
      for (let i = 0; i < nbJours; i++) {
        if (J[i].ferie) continue;
        const j = J[i], lo = Math.max(j.ouvre, Number.isFinite(a) ? a : -Infinity), hi = Math.min(j.ferme, Number.isFinite(b) ? b : Infinity);
        if (lo > hi) continue;
        const rec = m.horaires_ouverture?.[cote]?.[j.date], hebdo = m.horaires?.[sens]?.jours;
        let l = null;
        if (!libre) {
          if (rec && (rec.verifie === true || rec.indicatif === true) && Array.isArray(rec.creneaux)) { l = rec.creneaux.map(c => [Date.parse(c.debut), Date.parse(c.fin)]); if (rec.verifie !== true) inconnu = true; }
          else if (hebdo && Object.prototype.hasOwnProperty.call(hebdo, j.nom)) {
            const v = hebdo[j.nom];
            if (v === null) l = [];
            else if (Array.isArray(v)) l = v.map(x => { const q = String(x).split('-').map(minutesDe); return q[0] != null && q[1] != null ? [j.a(q[0]), j.a(q[1])] : [NaN, NaN]; });
          }
        }
        if (!l) {
          if (large || debJournee || finJournee) {
            inconnu = true;
            let h0 = Number.isFinite(a) && !debJournee ? minutesParis(a) : 540, h1 = Number.isFinite(b) && !finJournee ? minutesParis(b) : 1080;
            if (h1 <= h0) { h0 = 540; h1 = 1080; }
            // Bornes explicites de la plateforme conservées le premier et le dernier jour du créneau.
            l = [[j.a(h0), j.a(h1)]];
          } else l = [[lo, hi]];
        }
        for (const [x, y] of l) { const p = Math.max(lo, x), q = Math.min(hi, y); if (p <= q) out.push({ a: p, b: q, j: i }); }
      }
      return { l: out.sort((x, y) => x.a - y.a), inconnu };
    }

    const pool = [], blocs = [];
    for (const m of missions || []) {
      const acceptee = m.kind === 'acceptee';
      if (acceptee ? (!o.inclureAcceptees || m.status === 'annulee' || m.status === 'terminee') : (m.kind !== 'disponible' || (m.status && m.status !== 'disponible'))) continue;
      const d = R.debut(m), f = R.fin(m);
      if (d == null) { if (!acceptee) res.ecartees.sansDate++; continue; }
      const po = G.coordonnees(m, 'origin'), pd = G.coordonnees(m, 'destination');
      if (acceptee) {
        if (!f || f.t <= base || d >= finPeriode) continue;
        if (d < base || f.t > finPeriode || !po || !pd) { blocs.push([d, f.t]); if (!po || !pd) res.ecartees.sansLieu++; continue; }   // à cheval sur la période : temps occupé
        pool.push({ m, acceptee, po, pd, cle: R.cle(m), d, f: f.t, estimee: f.estimee, limite: Math.max(d, Date.parse(m.pickup_end || '') || d), h: (f.t - d) / H });
        continue;
      }
      const limite = Math.max(d, Date.parse(m.pickup_end || '') || d);
      const lmin = Date.parse(m.delivery_start || ''), lmax = Date.parse(m.delivery_end || m.delivery_start || '');
      if (limite < base || d >= finPeriode || (Number.isFinite(lmin) && lmin > finPeriode)) { res.ecartees.horsPeriode++; continue; }
      if (!po || !pd) { res.ecartees.sansLieu++; continue; }
      if (!dansZones(m, o.zones, o.rayon)) { res.ecartees.horsZone++; continue; }
      if (n(m.fee) == null) { res.ecartees.sansPrix++; continue; }
      const km = n(m.distance_km) ?? G.routeKm(po, pd);
      let h = n(m.duree_h) > 0 ? n(m.duree_h) : (km / C.VITESSE_CONDUITE + 0.5);
      if (Number.isFinite(lmax) && lmax > d) h = Math.min(h, (lmax - d) / H);   // le délai donné par la plateforme prime sur notre estimation
      const prise = plages(m, 'origin', d, limite), remise = plages(m, 'destination', Number.isFinite(lmin) ? lmin : (minutesParis(d) === 0 ? d : NaN), lmax);
      const c = { m, acceptee, po, pd, cle: R.cle(m), d, limite, h, prises: prise.l, remises: remise.l, inconnu: prise.inconnu || remise.inconnu };
      c.options = []; for (const x of c.prises) { const r = livrer(c, Math.max(x.a, base)); if (r) c.options.push(r); }
      if (!c.options.length) { res.ecartees.horaires++; continue; }
      pool.push(c);
    }
    pool.sort((a, b) => a.d - b.d);
    const ancres = pool.filter(x => x.acceptee);
    const priseMax = c => c.acceptee ? c.limite : c.prises[c.prises.length - 1].b;

    // Livraison d'une mission prise à t : le jour même si possible, sinon plus tard dans la période (nuit en route).
    function livrer(c, t) {
      const j = jourDe(t), brut = t + c.h * H; let tard = null;
      for (const x of c.remises) {
        if (x.j === j) { const f = Math.max(brut, x.a); if (f <= x.b) return { t, fin: f, nuits: 0 }; }
        else if (x.j > j && !tard) { const arr1 = avancer(t, c.h); if (arr1 != null) { const f = Math.max(arr1, x.a); if (f <= x.b) tard = { t, fin: f, nuits: x.j - j }; } }
      }
      return tard;
    }
    // Prises en charge possibles à partir de « pret » : une par jour (utile pour les créneaux larges).
    function departs(c, pret) {
      if (c.acceptee) { if (pret > c.limite) return []; const t = Math.max(c.d, pret); return [{ t, fin: c.f + (t - c.d), nuits: jourDe(c.f + (t - c.d)) - jourDe(t) }]; }
      const out = []; let dernier = -1;
      for (const x of c.prises) {
        if (x.b < pret || x.j === dernier) continue;
        const r = livrer(c, Math.max(x.a, pret)); if (!r) continue;
        if (out.length && r.nuits > out[0].nuits) continue;
        out.push(r); dernier = x.j;
      }
      const min = Math.min(...out.map(r => r.nuits)); return out.filter(r => r.nuits === min);
    }

    // 25/12/2026 (Laurent : « 8 trajets sans transport ») : les liaisons en transports en commun étaient comptées comme en
    // voiture (133 km en 2 h 07 ; les vrais horaires donnaient 4 h à 7 h). Au-delà de 8 km, au moins 1 h 30 (accès,
    // attente, correspondances) + 1 h par tranche de 60 km. Taxi, trottinette et covoiturage gardent leur durée propre.
    const DIRECTS = new Set(['taxi', 'trottinette', 'covoiturage', 'blablacar_daily']);
    const enTransports = l => l.km > 8 && !DIRECTS.has(l.mode) ? { ...l, heures: arr(Math.max(l.heures, 1.5 + l.km / 60)) } : l;
    const liens = new Map();
    const lien = (k, a, b) => { let x = liens.get(k); if (!x) { const km = G.routeKm(a, b); liens.set(k, x = { ...enTransports(C.liaison(km, reg)), marge: R.margeJonction(a, b, { ...reg, marge_minutes: n(reg.marge_minutes) ?? 60 }) * MIN }); } return x; };
    const versDom = c => lien(c.cle + '>' + DOM, c.pd, dom), depuisDom = c => lien(DOM + '>' + c.cle, dom, c.po);
    // La recherche des transports réels ne doit pas proposer un départ ou une arrivée un jour férié.
    const trajet = (de, vers, l, depart, arrivee, plusTot, plusTard, marge) => { for (const f of feries) { if (arrivee <= f.debut) plusTard = Math.min(plusTard, f.debut); else if (depart >= f.fin) plusTot = Math.max(plusTot, f.fin); } return { de, vers, km: l.km, heures: l.heures, cout: l.cout, mode: l.mode, depart, arrivee, plusTot, plusTard, margeMin: Math.round((marge || 0) / MIN) }; };
    const pt = (p, nom, cle) => ({ lat: p.lat, lng: p.lng, precision: p.precision, nom, cle });
    const ptDom = pt(dom, dom.nom || reg.domicile_ville || DOM, DOM);
    const arrivee = c => pt(c.pd, c.m.to_city || '?', c.cle), depart = c => pt(c.po, c.m.from_city || '?', c.cle);

    // Une étape supplémentaire. s = { c, prec, t (disponible à), depart, net, heures, nuits, km, cout, ancres, prof }.
    function etendre(s, c) {
      const premier = !s.c, out = [];
      if (interdits.has((premier ? DOM : s.c.cle) + '>' + c.cle)) return out;
      const l = premier ? depuisDom(c) : lien(s.c.cle + '>' + c.cle, s.c.pd, c.po);
      const marge = premier && l.km < 2 ? 0 : l.marge;
      if (s.t + l.heures * H + marge > priseMax(c)) return out;
      let pret = avancer(s.t, l.heures);
      if (c.acceptee && (pret == null || pret + marge > c.limite)) pret = toutDroit(s.t, l.heures);
      if (pret == null) return out;
      pret += marge;
      // 26/12/2026 (Laurent : « pourquoi nuit à Quincieux et pas retour au domicile ») : la première mission était prise au plus
      // tôt, quitte à partir la veille. Quand son créneau le permet, on propose aussi de partir de chez soi le matin même.
      const choix = departs(c, pret);
      if (premier && !c.acceptee) for (const r of choix.slice()) {
        const j = jourDe(r.t), veille = reculer(r.t - marge, l.heures);
        if (veille != null && veille >= base && jourDe(veille) === j) continue;
        const sur = avancer(Math.max(base, J[j].ouvre), l.heures);
        if (sur == null || jourDe(sur) !== j) continue;
        const x = c.prises.find(p => p.j === j && Math.max(p.a, sur + marge) <= p.b), r2 = x && livrer(c, Math.max(x.a, sur + marge));
        if (r2 && r2.nuits <= r.nuits) choix.push(r2);
      }
      for (const r of choix) {
        const j1 = jourDe(r.t); let dep = s.depart, nuits = s.nuits + r.nuits, trajets, dodo = [], cout = l.cout, heures = l.heures, km = l.km;
        if (premier) {
          dep = reculer(r.t - marge, l.heures);
          if (dep == null || dep < base) { dep = c.acceptee ? r.t - marge - l.heures * H : null; if (dep == null || dep < base) continue; }
          const fait = c.acceptee && dep + l.heures * H === r.t - marge ? r.t - marge : Math.min(avancer(dep, l.heures) ?? r.t - marge, r.t - marge);
          trajets = [trajet(ptDom, depart(c), l, dep, fait, Math.max(base, Math.min(dep, J[jourDe(dep)].ouvre)), r.t, marge)];
          for (let j = jourDe(dep); j < j1; j++) dodo.push({ j, lieu: jourDe(fait) <= j ? c.m.from_city || '?' : 'en route', domicile: false });
          nuits += dodo.length;
        } else {
          if (r.t - pret > attenteMax + 24 * H * joursFeriesEntre(pret, r.t) && !c.acceptee) continue;
          const j0 = jourDe(s.t), nb = j1 - j0;
          let chezMoi = null;
          if (nb > 0) {
            const l1 = versDom(s.c), l2 = depuisDom(c), m2 = l2.km < 2 ? 0 : l2.marge, soir = l1.km < 2 ? s.t : s.t + l1.heures * H, matin = r.t - m2 - l2.heures * H;
            if (l2.km < seuilDom && soir <= Math.max(J[j0].ferme, s.t) && jourDe(soir) === j0 && matin >= J[j1].ouvre && !interdits.has(s.c.cle + '>' + DOM) && !interdits.has(DOM + '>' + c.cle)) chezMoi = { l1, l2, m2, soir, matin };
          }
          if (chezMoi) {
            const { l1, l2, m2, soir, matin } = chezMoi; cout = l1.cout + l2.cout; heures = l1.heures + l2.heures; km = l1.km + l2.km;
            trajets = [trajet(arrivee(s.c), ptDom, l1, s.t, soir, s.t, J[j1].minuit, 0), trajet(ptDom, depart(c), l2, matin, r.t - m2, J[j1].minuit, r.t, m2)];
            for (let j = j0; j < j1; j++) dodo.push({ j, lieu: ptDom.nom, domicile: true, km: l1.km });
          } else {
            // Le soir même si ça tient (on dort dans la ville de départ suivante), sinon le matin du départ, sinon en route.
            const soir = s.t + l.heures * H, matin = r.t - marge - l.heures * H;
            const leSoir = nb > 0 && soir <= J[j0].ferme, leMatin = nb > 0 && !leSoir && matin >= J[j1].ouvre;
            const d1 = leMatin ? matin : s.t, a1 = leMatin ? r.t - marge : pret - marge;
            trajets = [trajet(arrivee(s.c), depart(c), l, d1, a1, s.t, r.t, marge)];
            for (let j = j0; j < j1; j++) dodo.push({ j, lieu: leSoir || jourDe(a1) <= j ? c.m.from_city || '?' : leMatin || l.km < 2 ? s.c.m.to_city || '?' : 'en route', domicile: false });
            nuits += nb;
          }
        }
        if (nuits > nuitsMax) continue;
        if (blocs.some(b => dep < b[1] && r.fin > b[0])) continue;
        for (let k = 0; k < r.nuits; k++) dodo.push({ j: j1 + k, lieu: 'en route', domicile: false });
        // Mission acceptée suivante non encore faite : rien ne doit empiéter dessus.
        const prochaine = ancres[s.ancres]; if (prochaine && prochaine !== c && r.fin > prochaine.limite) continue;
        const cl = c.acceptee + '|' + (r.fin - r.t);
        const renta = rent(c, { km, heures: arr(heures), cout: arr(cout), mode: l.mode }, cl + '|' + km + '|' + cout);
        if (!renta.connu) continue;
        const duree = r.nuits ? c.h : (r.fin - r.t) / H, net = s.net + renta.net, hh = s.heures + duree + heures;
        out.push({ c, prec: s, r, l, trajets, dodo, renta, duree, attente: premier ? 0 : Math.max(0, r.t - pret), t: r.fin, depart: dep, net, heures: hh, nuits, km: s.km + km, cout: s.cout + cout,
          ancres: s.ancres + (c.acceptee ? 1 : 0), prof: s.prof + 1, note: net - nuits * hotel });
      }
      return out;
    }
    const memoRenta = new Map();
    function rent(c, l, k) { k = c.cle + '|' + k; let x = memoRenta.get(k); if (!x) memoRenta.set(k, x = C.rentabiliteComplete(c.m, reg, { approcheKm: l.km, approcheLiaison: l, retourKm: null })); return x; }
    const dejaFaite = (s, c) => { for (let x = s; x && x.c; x = x.prec) if (x.c === c) return true; return false; };

    function terminer(s) {
      if (s.ancres < ancres.length || interdits.has(s.c.cle + '>' + DOM)) return null;
      const l = versDom(s.c); let ret = l.km < 2 ? s.t : avancer(s.t, l.heures);
      if ((ret == null || ret > finFenetre) && s.c.acceptee) ret = toutDroit(s.t, l.heures);
      if (ret == null || ret > Math.max(finFenetre, s.c.acceptee ? finPeriode : 0)) return null;
      const j0 = jourDe(s.t), j1 = jourDe(ret), nuits = s.nuits + (j1 - j0);
      if (nuits > nuitsMax || blocs.some(b => s.depart < b[1] && ret > b[0])) return null;
      const net = arr(s.net - l.cout - nuits * hotel), heures = arr(s.heures + l.heures), jours = j1 - jourDe(s.depart) + 1;
      return { s, l, ret, nuits, net, heures, jours, parHeure: heures > 0 ? arr(net / heures) : null, parJourNet: arr(net / jours) };
    }

    // Recherche : on garde, pour chaque dernière mission, ses meilleurs enchaînements (gain, rythme, peu de nuits),
    // au lieu de quelques dizaines tous missions confondues.
    let niveau = [{ c: null, t: base, depart: base, net: 0, heures: 0, nuits: 0, km: 0, cout: 0, ancres: 0, prof: 0, note: 0 }];
    let finis = [];
    const critere = o.tri === 'heure' ? (p => p.parHeure ?? -1e9) : o.tri === 'jour' ? (p => p.parJourNet) : (p => p.net);
    // À gain égal, le moins de nuits dehors.
    const cmp = (a, b) => critere(b) - critere(a) || b.net - a.net || a.nuits - b.nuits;
    for (let prof = 0; prof < o.profondeur && niveau.length; prof++) {
      const parCle = new Map();
      for (const s of niveau) for (const c of pool) {
        if (s.t > priseMax(c) || dejaFaite(s, c)) continue;
        if (s.c && c.d > s.t + attenteMax + 24 * H * (1 + feries.length) && !c.acceptee) break;
        const prochaine = ancres[s.ancres]; if (prochaine && prochaine !== c && c.d >= prochaine.limite) continue;
        for (const x of etendre(s, c)) {
          const p = terminer(x); if (p && rentable(p)) finis.push(p);
          const k = c.cle + '|' + jourDe(x.t) + '|' + x.ancres; let g = parCle.get(k); if (!g) parCle.set(k, g = []); g.push(x);
        }
      }
      if (finis.length > 3000) { finis.sort(cmp); finis = garderDivers(finis, 600); }
      const suivant = [];
      for (const g of parCle.values()) {
        const vus = new Set(), prend = (l, nb) => { for (const x of l.slice(0, nb)) if (!vus.has(x)) { vus.add(x); suivant.push(x); } };
        prend(g.sort((a, b) => b.note - a.note), 3); prend(g.slice().sort((a, b) => b.note / (b.heures || 1) - a.note / (a.heures || 1)), 1); prend(g.slice().sort((a, b) => a.nuits - b.nuits || b.note - a.note), 1);
      }
      // Départage à durée comparable : le gain rapporté au temps déjà consommé, puis le gain.
      suivant.sort((a, b) => b.note - a.note || a.nuits - b.nuits);
      const moitie = Math.floor(o.largeur / 2), garde = new Set(suivant.slice(0, moitie));
      for (const x of suivant.slice().sort((a, b) => b.note / (b.t - b.depart + 6 * H) - a.note / (a.t - a.depart + 6 * H))) { if (garde.size >= o.largeur) break; garde.add(x); }
      niveau = [...garde];
    }
    function garderDivers(l, max) { const c = new Map(), out = []; for (const p of l) { const k = premiere(p.s); const q = c.get(k) || 0; if (q >= 40) continue; c.set(k, q + 1); out.push(p); if (out.length >= max) break; } return out; }
    function premiere(s) { let x = s; while (x.prec && x.prec.c) x = x.prec; return x.c.cle; }
    const signature = s => { const l = []; for (let x = s; x && x.c; x = x.prec) l.unshift(x.c.cle); return l; };

    // 25/12/2026 (Laurent : « tous les plannings possibles en fonction des kilomètres entre les missions ») :
    // toutes les suites d'au moins 2 missions dont chaque liaison entre deux missions tient dans « kmMax »,
    // explorées longueur par longueur (si la limite de calcul est atteinte, les plus courtes sont complètes).
    function tousLesPlannings() {
      const kmMax = n(o.kmMax) ?? 25, maxListe = n(o.maxPlannings) ?? 20000, limite = Date.now() + (n(o.dureeMaxMs) ?? 6000);
      const liste = [], vus = new Set(), voisins = new Map();
      const proches = a => { let v = voisins.get(a.cle); if (!v) voisins.set(a.cle, v = pool.filter(b => b !== a && G.routeKm(a.pd, b.po) <= kmMax)); return v; };
      let file = []; for (const c of pool) for (const x of etendre({ c: null, t: base, depart: base, net: 0, heures: 0, nuits: 0, km: 0, cout: 0, ancres: 0, prof: 0, note: 0 }, c).slice(0, 2)) { x.kmEntre = 0; file.push(x); }
      let tronque = false, completJusqua = 1;
      for (let taille = 2; taille <= o.profondeur && file.length && !tronque; taille++) {
        const suivant = [], parSuite = new Map();
        boucle: for (const s of file) for (const c of proches(s.c)) {
          if (Date.now() > limite || liste.length >= maxListe || suivant.length >= maxListe * 3) { tronque = true; break boucle; }
          if (s.t > priseMax(c) || dejaFaite(s, c)) continue;
          for (const x of etendre(s, c).slice(0, 2)) {
            x.kmEntre = s.kmEntre + G.routeKm(s.c.pd, c.po);
            const suite = signature(x), k = suite.join('>');
            const q = parSuite.get(k) || 0; if (q < 2) { parSuite.set(k, q + 1); suivant.push(x); }
            const p = terminer(x), meme = p && missionsDe(x).map(m => m.from_city + '>' + m.to_city).join() + '|' + Math.round(p.net);
            if (p && rentable(p) && !vus.has(k) && !vus.has(meme)) { vus.add(k); vus.add(meme); liste.push({ p, kmEntre: Math.round(x.kmEntre), net: p.net, nuits: p.nuits, villes: suite.length, etapes: missionsDe(x) }); }
          }
        }
        if (!tronque) completJusqua = taille;
        file = suivant;
      }
      liste.sort((a, b) => a.kmEntre - b.kmEntre || b.net - a.net);
      return { kmMax, tronque, completJusqua, liste: liste.map(x => ({ kmEntre: x.kmEntre, net: x.net, nuits: x.nuits, etapes: x.etapes, detail: () => detailler(x.p) })) };
    }
    // 26/12/2026 (Laurent : « il faut enlever toutes ces missions solde négatif ») : un planning qui ne rapporte rien n'est
    // pas proposé (sauf s'il contient une mission déjà acceptée, à honorer).
    function rentable(p) { return p.net > 0 || ancres.length > 0; }
    function missionsDe(s) { const l = []; for (let x = s; x && x.c; x = x.prec) l.unshift(x.c.m); return l; }

    finis.sort(cmp);
    // 3 propositions différentes (première mission différente de préférence).
    const choisis = [], cles = new Set(), sigs = new Set();
    for (const p of finis) { const l = signature(p.s); if (cles.has(l[0])) continue; cles.add(l[0]); sigs.add(l.join()); choisis.push(p); if (choisis.length >= 3) break; }
    for (const p of finis) { if (choisis.length >= 3) break; const k = signature(p.s).join(); if (!sigs.has(k)) { sigs.add(k); choisis.push(p); } }
    choisis.sort(cmp);

    const detailler = p => {
      const etats = []; for (let x = p.s; x && x.c; x = x.prec) etats.unshift(x);
      const evts = [{ type: 'depart', t: p.s.depart }], trajets = [];
      const ajoute = t => { if (t.km >= 2) { trajets.push(t); evts.push({ type: 'trajet', t: t.depart, trajet: t }); } };
      const nuit = x => evts.push({ type: 'nuit', t: J[x.j + 1].minuit - 1, lieu: x.lieu, domicile: x.domicile, km: x.km });
      const etapes = etats.map(x => {
        for (const t of x.trajets) { t.deduit = x.renta.transportNonCouvert === arr(x.trajets.reduce((q, y) => q + y.cout, 0)); ajoute(t); }
        // Couverture partielle : la part restée dans le net est rangée sur un seul trajet.
        if (x.trajets.length && !x.trajets[0].deduit) x.trajets[0].partNonCouverte = x.renta.transportNonCouvert;
        x.dodo.forEach(nuit);
        const e = { mission: x.c.m, cle: x.c.cle, acceptee: x.c.acceptee, liaison: x.l, depuis: x.prec.c ? x.prec.c.m.to_city || '?' : ptDom.nom, attenteH: arr(x.attente / H), debut: x.r.t, fin: x.r.fin, finEstimee: !x.c.acceptee || !!x.c.estimee, horairesInconnus: !x.c.acceptee && x.c.inconnu, net: x.renta.net, heures: arr(x.duree), rentabilite: x.renta };
        evts.push({ type: 'mission', t: x.r.t, etape: e }); return e;
      });
      const dernier = p.s.c, retourMatin = p.l.km >= 2 && jourDe(p.ret) > jourDe(p.s.t) && p.ret - p.l.heures * H >= J[jourDe(p.ret)].ouvre - 1;
      const tr = trajet(arrivee(dernier), ptDom, p.l, retourMatin ? p.ret - p.l.heures * H : p.s.t, p.ret, p.s.t, Math.max(finFenetre, p.ret), 0); tr.deduit = true; tr.retour = true; ajoute(tr);
      for (let j = jourDe(p.s.t); j < jourDe(p.ret); j++) nuit({ j, lieu: retourMatin ? dernier.m.to_city || '?' : 'en route', domicile: false });
      evts.push({ type: 'retour', t: p.ret });
      const rang = { depart: 0, trajet: 1, mission: 2, retour: 3, nuit: 4 }; evts.sort((a, b) => a.t - b.t || rang[a.type] - rang[b.type]);
      const nuitees = evts.filter(e => e.type === 'nuit');
      return { etapes, evenements: evts, trajets, depart: p.s.depart, retour: { km: p.l.km, heures: p.l.heures, cout: p.l.cout, arrivee: p.ret }, nuits: p.nuits, nuitsDomicile: nuitees.length - p.nuits, coutHotel: arr(p.nuits * hotel),
        prestations: arr(etapes.reduce((x, e) => x + (n(e.mission.fee) || 0), 0)), netMissions: arr(p.s.net), net: p.net, heures: p.heures, parHeure: p.parHeure, jours: p.jours, parJour: p.parJourNet,
        liaisonKm: p.s.km + p.l.km, coutLiaisons: arr(p.s.cout + p.l.cout), estimations: etapes.some(e => e.horairesInconnus) ? ['horaires d’ouverture à vérifier'] : [] };
    };
    res.plans = choisis.map(detailler);
    if (o.tous) res.tous = tousLesPlannings();
    res.candidates = pool.length; res.ancres = ancres.length;
    if (ancres.length && !finis.length) res.erreurs.push('acceptees_incompatibles');
    return res;
  }
  // Découpage par jour (heure de Paris) pour l'affichage.
  function parJour(plan) {
    const jours = new Map();
    for (const e of plan.evenements) { const k = jourParis(e.t); if (!jours.has(k)) jours.set(k, { t: e.t, lignes: [] }); jours.get(k).lignes.push(e); }
    return [...jours.values()];
  }
  // « 2030-10-01 » + « 06:00 » (heure de Paris) → instant (ms).
  function parisVersMs(date, heure) {
    const m = String(date || '').match(/^(\d{4})-(\d{2})-(\d{2})$/), h = String(heure || '00:00').match(/^(\d{1,2}):(\d{2})$/); if (!m || !h) return null;
    const utc = Date.UTC(+m[1], +m[2] - 1, +m[3], +h[1], +h[2]);
    const FH = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    const dec = t => { const p = {}; for (const x of FH.formatToParts(new Date(t))) p[x.type] = x.value; return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - t; };
    let t = utc - dec(utc); t = utc - dec(t); return t;
  }
  const api = { planifier, parJour, jourParis, minutesParis, parisVersMs, DEFAUTS };
  root.CPPlanning = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
