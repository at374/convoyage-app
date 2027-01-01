// Convoyage Ultra — calcul de rentabilité (fonctions pures, partagées par l'application et les tests).
// Estimation affichée comme telle : les frais inconnus restent inconnus, jamais inventés.
(function (root) {
  'use strict';
  const n = v => (v == null || v === '' || !Number.isFinite(Number(v))) ? null : Number(v);
  const arr = v => Math.round(v * 100) / 100;
  function dureeHeures(m) {
    const a = Date.parse(m.pickup_start || ''), b = Date.parse(m.delivery_end || m.delivery_start || '');
    if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return null;
    const h = (b - a) / 3600000; return h > 0 && h < 72 ? Math.round(h * 100) / 100 : null;
  }
  // V78 : durée de conduite estimée quand la plateforme ne donne pas l'heure de livraison (distance ÷ 70 km/h + 30 min de remise).
  const VITESSE_CONDUITE = 70;
  function dureeEstimee(m) {
    // Une fenêtre plus courte que la route (418 km « en 2 h ») n'est pas une durée : on l'estime d'après les kilomètres.
    const h = dureeHeures(m), k = n(m.distance_km); if (h && !(k > 0 && h < k / 100)) return { heures: h, estimee: false };
    const km = n(m.distance_km); if (km != null && km > 0) return { heures: arr(km / VITESSE_CONDUITE + 0.5), estimee: true };
    return { heures: null, estimee: true };
  }
  // V155 : règles de frais par plateforme. Hiflow : tous les frais du devis (avancés puis remboursés). DriiveMe : péage et carburant avancés puis remboursés ;
  // transport et frais exceptionnels inclus dans la prestation. Otoqi / Pop Valet : carburant remboursé, péage NON remboursé (à ta charge), transport et frais exceptionnels inclus.
  const RE_PEAGE = /p[ée]age|toll/i, RE_INCLUS = /exception|except|suppl/i;
  function fraisRembourses(m) {
    const p = m.platform;
    // Hiflow mission acceptée : seuls les montants EXACTS du devis comptent ; sans devis lu, aucun frais n'est inventé (« montant du devis non lu »).
    if (p === 'Hiflow' && m.kind === 'acceptee' && !(m.fees && m.fees.devis_numero)) return [];
    return Object.entries(m.fees || {}).filter(([k]) => !/^(devis|facture|prix|distance)_|_fiche$/.test(k)).map(([k, v]) => [k, n(v)]).filter(([, v]) => v !== null)
      .filter(([k]) => p === 'Hiflow' || !(TRANSPORT.test(k) || RE_INCLUS.test(k) || (p !== 'DriiveMe' && RE_PEAGE.test(k))));
  }
  function peageACharge(m) {
    if (m.platform !== 'Otoqi' && m.platform !== 'PopValet') return { montant: 0, absent: false };
    const e = Object.entries(m.fees || {}).filter(([k]) => RE_PEAGE.test(k)).map(([, v]) => n(v)).filter(x => x !== null);
    return { montant: e.reduce((s, x) => s + x, 0), absent: !e.length };
  }
  // reglages : { taux_cotisations (%), cout_km (€/km à ta charge), prix_minimum }
  function rentabilite(m, reglages) {
    const r = reglages || {}; const fee = n(m.fee);
    if (fee == null) return { connu: false };
    const taux = n(r.taux_cotisations) ?? 21.2;
    const cotisations = Math.round(fee * taux) / 100;
    const km = n(m.distance_km), coutKm = n(r.cout_km) || 0;
    const depenses = coutKm > 0 && km != null ? Math.round(km * coutKm * 100) / 100 : 0;
    const remboursements = Object.entries(m.fees || {}).filter(([k]) => !/^(devis|facture|prix|distance)_|_fiche$/.test(k)).map(([, v]) => n(v)).filter(x => x != null).reduce((s, x) => s + x, 0);   // V95 : devis_* = repères du devis, pas des frais
    const peage = peageACharge(m);
    const net = Math.round((fee - cotisations - depenses - peage.montant) * 100) / 100;
    const h = dureeHeures(m) == null ? null : dureeEstimee(m).heures;
    return { connu: true, prestation: fee, remboursements: Math.round(remboursements * 100) / 100, cotisations, taux, depenses, net,
      peageCharge: peage.montant, peageAbsent: peage.absent, heures: h, parHeure: h ? Math.round(net / h * 100) / 100 : null, depensesConnues: coutKm > 0 && km != null };
  }

  // ---------- V78 : rentabilité complète (approche et retour compris) ----------
  // Réglages de liaison (valeurs de travail modifiables) : coût des transports en commun / covoiturage par km,
  // vitesse moyenne porte à porte, domicile (ville uniquement).
  const LIAISON = { cout_transport_km: 0.12, vitesse_liaison: 60 };
  const TRANSPORT = /^(train|taxi|bus|ticket|transport|billet|metro|tram|navette|vtc|avion|flight|plane)$/i;
  function liaison(km, reglages) {
    if (km == null) return null;
    const r = reglages || {};
    const cout = n(r.cout_transport_km) ?? LIAISON.cout_transport_km, v = n(r.vitesse_liaison) || LIAISON.vitesse_liaison;
    if (km < 2) return { km, heures: 0, cout: 0 };   // sur place
    // V137 : transport CHOISI dans les Réglages → prix et durée de CE moyen (sinon estimation générale, comme avant).
    const ch = choixTransport(r);
    if (ch === 'moyenne') { const x = liaisonMoyenne(km, r); if (x) return x; }
    else if (ch === 'moins_cher') { const x = liaisonMoinsChere(km, r, null); if (x) return x; }
    else if (ch) { const m = modeChoisi(r, ch); if (m && (!m.kmMax || km <= m.kmMax)) return { km, mode: m.mode, heures: arr(km / m.vitesse + m.accesH), cout: arr(km * m.coutKm) }; }
    return { km, heures: arr(km / v + 0.33), cout: arr(km * cout) };   // + 20 min d'accès (gare, arrêt)
  }
  // V115 : transport LE MOINS CHER qui arrive à temps. Estimations (pas de prix réels) : covoiturage, bus longue distance, train ; taxi/VTC seulement en dernier recours.
  // Chaque mode = { mode, coutKm, vitesse (km/h), accesH (attente / accès gare, rendez-vous) } ; modifiables via reglages.modes_transport.
  const MODES = [
    { mode: 'covoiturage', coutKm: 0.06, vitesse: 70, accesH: 0.5 },
    { mode: 'bus', coutKm: 0.05, vitesse: 55, accesH: 0.33 },
    { mode: 'flixbus', coutKm: 0.07, vitesse: 75, accesH: 0.5 },                    // V139 : valeurs de travail (car longue distance) : à vérifier sur le site
    { mode: 'blablacar_daily', coutKm: 0.06, vitesse: 60, accesH: 0.5, kmMax: 100 },// V139 : covoiturage du quotidien (trajets courts et réguliers) : valeurs de travail
    { mode: 'train', coutKm: 0.12, vitesse: 100, accesH: 0.33 },
    { mode: 'taxi', coutKm: 1.2, vitesse: 60, accesH: 0.1 }];
  // Cartes SNCF proposées dans les réglages (réduction estimée sur le train ; à vérifier sur SNCF Connect — aucun prix réel n'est lu).
  const CARTES_SNCF = { aucune: { nom: 'Aucune carte', facteur: 1 }, avantage_jeune: { nom: 'Carte Avantage Jeune (12-27 ans)', facteur: 0.7 }, avantage_adulte: { nom: 'Carte Avantage Adulte (27-59 ans ; -30 % surtout week-end ou avec enfant)', facteur: 0.7 }, avantage_senior: { nom: 'Carte Avantage Senior (60 ans et +)', facteur: 0.7 }, illico_liberte: { nom: 'Carte illico LIBERTÉ (TER Auvergne-Rhône-Alpes 2027 : -30 % en semaine, -50 % week-end et jours fériés ; estimé à -30 %)', facteur: 0.7 }, illico_liberte_jeunes: { nom: 'Carte illico LIBERTÉ JEUNES (moins de 26 ans, TER Auvergne-Rhône-Alpes : -50 %)', facteur: 0.5 }, illico_solidaire: { nom: 'Carte illico SOLIDAIRE (TER Auvergne-Rhône-Alpes : -75 %)', facteur: 0.25 }, illico_mobilite: { nom: 'Carte illico MOBILITÉ (TER Auvergne-Rhône-Alpes : -90 %)', facteur: 0.1 }, liberte: { nom: 'Carte Liberté / abonnement (prix variable, non estimé)', facteur: 1 } };
  const TROTTINETTE = { vitesse: 15, accesH: 0.05, kmMax: 8 };   // trottinette perso : gratuite, courte distance seulement
  const TRANSPORTS_CHOIX = ['moyenne', 'moins_cher', 'covoiturage', 'blablacar_daily', 'flixbus', 'bus', 'train', 'taxi', 'trottinette'];
  const choixTransport = r => { const c = (r && r.transport_choisi) || globalThis.CP_TRANSPORT_CHOISI; return TRANSPORTS_CHOIX.includes(c) ? c : null; };
  function modeChoisi(r, ch) {
    if (ch === 'trottinette') return { mode: 'trottinette', coutKm: 0, vitesse: TROTTINETTE.vitesse, accesH: TROTTINETTE.accesH, kmMax: n(r.trottinette_km_max) || TROTTINETTE.kmMax };
    const f = (CARTES_SNCF[r.carte_sncf] || CARTES_SNCF.aucune).facteur, m = MODES.find(x => x.mode === ch);
    return m ? (m.mode === 'train' ? { ...m, coutKm: Math.round(m.coutKm * f * 1e4) / 1e4 } : m) : null;
  }
  function modesDe(reglages) {
    const r = reglages || {};
    if (Array.isArray(r.modes_transport) && r.modes_transport.length) return r.modes_transport;
    const f = (CARTES_SNCF[r.carte_sncf] || CARTES_SNCF.aucune).facteur;
    const ch = choixTransport(r); if (ch && ch !== 'moins_cher') { const m = modeChoisi(r, ch); if (m) return [m]; }   // V137 : un seul moyen, celui choisi
    // V131 : les bus de villes et villages changent souvent d'horaires et de jours de passage : jamais comptés d'office (case « Compter les bus » dans les Réglages, à cocher seulement si tu as vérifié la ligne).
    const busOk = r.bus_actif === true || globalThis.CP_BUS_ACTIF === true;
    const l = MODES.filter(m => m.mode !== 'bus' || busOk).map(m => m.mode === 'train' ? { ...m, coutKm: Math.round(m.coutKm * f * 1e4) / 1e4 } : m);
    if (r.trottinette === true) l.push({ mode: 'trottinette', coutKm: 0, vitesse: TROTTINETTE.vitesse, accesH: TROTTINETTE.accesH, kmMax: n(r.trottinette_km_max) || TROTTINETTE.kmMax });
    return l;
  }
  // V139 : estimation = MOYENNE des prix et des durées calculés avec les moyens courants (train avec ta carte de réduction, BlaBlaCar, BlaBlaCar Daily, Flixbus, bus/car si la case est cochée) — pas le moins cher : une estimation prudente. Aucun prix réel n'est lu.
  function liaisonMoyenne(km, reglages) {
    const r = { ...(reglages || {}), transport_choisi: 'general' }, f = (CARTES_SNCF[r.carte_sncf] || CARTES_SNCF.aucune).facteur, busOk = r.bus_actif === true || globalThis.CP_BUS_ACTIF === true;
    const l = MODES.filter(m => m.mode !== 'taxi' && (m.mode !== 'bus' || busOk) && (!m.kmMax || km <= m.kmMax)).map(m => m.mode === 'train' ? { ...m, coutKm: m.coutKm * f } : m);
    if (!l.length) return null;
    const c = l.map(m => km * m.coutKm), h = l.map(m => km / m.vitesse + m.accesH), moy = a => a.reduce((x, y) => x + y, 0) / a.length;
    return { km, mode: 'moyenne', heures: arr(moy(h)), cout: arr(moy(c)), nbModes: l.length, modes: l.map(m => m.mode) };
  }
  function liaisonMoinsChere(km, reglages, tempsDispoH) {
    if (km == null) return null;
    if (km < 2) return tempsDispoH != null && tempsDispoH < 0 ? null : { km, heures: 0, cout: 0, mode: 'sur place' };
    const cands = modesDe(reglages).filter(m => !m.kmMax || km <= m.kmMax).map(m => ({ km, mode: m.mode, heures: arr(km / m.vitesse + m.accesH), cout: arr(km * m.coutKm) })).sort((x, y) => x.cout - y.cout || x.heures - y.heures);
    if (tempsDispoH == null) return cands[0];
    return cands.find(x => x.heures <= tempsDispoH) || null;   // null = aucun moyen n'arrive à temps
  }
  // options.approcheKm / options.retourKm : distances estimées (km) depuis / vers le point voulu (domicile ou mission voisine) ;
  // null = inconnu (pas de domicile renseigné ou lieu non localisable) → la ligne reste « inconnue ».
  function rentabiliteComplete(m, reglages, options = {}) {
    const base = rentabilite(m, reglages);
    if (!base.connu) return base;
    const frais = Object.entries(m.fees || {}).filter(([k]) => !/^(devis|facture|prix|distance)_|_fiche$/.test(k)).map(([k, v]) => [k, n(v)]).filter(([, v]) => v != null);
    const rembTransport = arr(frais.filter(([k]) => TRANSPORT.test(k)).reduce((s, [, v]) => s + v, 0));
    const approche = options.approcheLiaison || liaison(n(options.approcheKm), reglages), retour = liaison(n(options.retourKm), reglages);
    const coutTransport = arr((approche ? approche.cout : 0) + (retour ? retour.cout : 0));
    // Les frais remboursés sont avancés puis rendus : effet nul. Seul le transport NON couvert par un remboursement prévu est une dépense.
    // V96 : sur Hiflow, les frais de transport (approche et retour) sont avancés puis REMBOURSÉS via le devis → effet nul sur le net.
    // 31/12/2026 (Laurent : « Hiflow rembourse tous les frais inclus dans les devis ») : avec un devis lu, seuls ses
    // montants sont couverts ; sans devis, les frais sont à y inscrire (considérés remboursés).
    const transportRembourse = m.platform === 'Hiflow' && !(m.fees && m.fees.devis_numero);
    const transportNonCouvert = transportRembourse ? 0 : arr(Math.max(0, coutTransport - rembTransport));
    const avances = base.remboursements;
    const depenses = arr(base.depenses + avances + transportNonCouvert + (base.peageCharge || 0));
    const net = arr(base.prestation + base.remboursements - depenses - base.cotisations);
    const duree = dureeEstimee(m);
    const heures = duree.heures == null ? null : arr(duree.heures + (approche ? approche.heures : 0) + (retour ? retour.heures : 0));
    return { ...base, carburantACharge: carburantACharge(m), complet: true, approche, retour, rembTransport, coutTransport, transportNonCouvert, transportRembourse, fraisAvances: avances, depensesTotales: depenses,
      net, heuresMission: duree.heures, dureeEstimee: duree.estimee, heures, parHeure: heures ? arr(net / heures) : null,
      liaisonsConnues: !!(approche && retour) };
  }
  // 31/12/2026 (Laurent : « un prix net avec les péages et un deuxième sans péage ») : part du péage qui reste à la
  // charge du convoyeur selon ce que la plateforme rembourse réellement. null = péage à payer mais prix inconnu.
  function peageRestant(m, peage) {
    const p = m.platform, devis = p === 'Hiflow' && !!(m.fees && m.fees.devis_numero);
    if (p === 'DriiveMe') return { montant: 0, regle: 'remboursé par DriiveMe' };
    if (p === 'Hiflow' && !devis) return { montant: 0, regle: 'remboursé par Hiflow s’il est inscrit au devis' };
    const couvert = devis ? Object.entries(m.fees).filter(([k]) => RE_PEAGE.test(k)).reduce((s, [, v]) => s + (n(v) || 0), 0) : 0;
    const montant = n(peage) == null ? null : arr(Math.max(0, n(peage) - couvert));
    const regle = devis ? (couvert ? 'devis Hiflow : ' + String(couvert).replace('.', ',') + ' € remboursés' : 'non inscrit au devis Hiflow')
      : p === 'Otoqi' || p === 'PopValet' ? 'à ta charge' : 'remboursement non indiqué par la plateforme';
    return { montant, regle };
  }
  // 31/12/2026 (Laurent : « MED rembourse les frais de carburant seulement si c'est écrit dans la fiche »).
  // 01/01/2027 (Laurent : « des fois c'est écrit pas de remise à niveau ») : consigne lue sur la fiche ou l'e-mail de la
  // mission ; sans remise à niveau, aucun carburant n'est à payer. Sans mention, le carburant reste compté.
  const RE_SANS_REMISE = /ne pas (re)?mettre de carburant|pas de (remise|mise) [àa] niveau|pas de remise de carburant|ne pas remettre [àa] niveau/i;
  const sansRemiseCarburant = m => !!m && (m.fees?.carburant_niveau_fiche === 0 ||
    RE_SANS_REMISE.test([].concat(m.mail_info?.consignes || []).join(' ')));
  const carburantACharge = m => m.platform === 'MyExpress' && !sansRemiseCarburant(m) && Number(m.fees && m.fees.devis_carburant_rembourse) !== 1;
  // Classe de péage du véhicule convoyé : 2 pour un grand utilitaire (2 à 3 m de haut). « incertain » : utilitaire de taille inconnue.
  function classePeage(v) {
    const t = [v?.category, v?.type, v?.brand, v?.model].filter(Boolean).join(' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const m3 = t.match(/(\d{1,2}) ?m(?:3|³)/);
    if (/\b(master|ducato|boxer|jumper|sprinter|movano|crafter|daily|tge|maxity|interstar|nv400|camping)\b|benne|transit(?! (custom|connect|courier))(?!.*(custom|connect|courier))/.test(t)) return { classe: 2, incertain: false };
    // Le modèle prime sur le volume annoncé : un Kangoo « 8 m³ » ou un Trafic « 12 m³ » reste en classe 1.
    if (/\b(kangoo|berlingo|partner|express|combo|caddy|citan|doblo|fiorino|trafic|expert|jumpy|scudo|vivaro|vito|custom|connect|courier|proace|townstar)\b/.test(t) || (m3 && +m3[1] <= 6)) return { classe: 1, incertain: false };
    if (m3 && +m3[1] >= 8) return { classe: 2, incertain: false };
    return /utilitaire|fourgon/.test(t) ? { classe: 2, incertain: true } : { classe: 1, incertain: false };
  }
  // Ce que chaque plateforme rembourse, affiché dans tous les détails de rentabilité.
  function reglesFrais(m) {
    return reglesPlateforme(m) + (sansRemiseCarburant(m) ? ' Pas de remise à niveau (inscrit sur la mission) : aucun carburant à payer.' : '');
  }
  function reglesPlateforme(m) {
    const p = m.platform;
    if (p === 'Hiflow') return m.fees && m.fees.devis_numero ? 'Hiflow : tous les frais inscrits au devis sont remboursés. Ce qui dépasse le devis est à ta charge.'
      : 'Hiflow : tous les frais inscrits au devis sont remboursés. Pense à y mettre péage, carburant et transports.';
    if (p === 'DriiveMe') return 'DriiveMe : péage et carburant remboursés. Transports compris dans la prestation, donc à ta charge.';
    if (p === 'Otoqi' || p === 'PopValet') return (p === 'PopValet' ? 'Pop Valet' : p) + ' : carburant remboursé. Péage à ta charge. Transports compris dans la prestation, donc à ta charge.';
    if (p === 'MyExpress') return 'MED : péage, train, taxi et majoration utilitaire compris dans la prestation, donc à ta charge. Carburant ' +
      (carburantACharge(m) ? 'à ta charge (la fiche n’indique pas de remboursement).' : 'remboursé (indiqué sur la fiche).');
    return (p || 'Plateforme') + ' : règles de remboursement non connues, péage et transports comptés à ta charge.';
  }
  // Détail des frais qui restent à la charge du convoyeur. montant null = frais dû mais pas encore chiffré.
  function fraisNonRembourses(postes) {
    const utiles = postes.filter(([, v]) => v === null || v > 0);
    const total = arr(utiles.reduce((s, [, v]) => s + (v || 0), 0)), inconnus = utiles.filter(([, v]) => v === null).map(([k]) => k);
    const fr = v => v.toFixed(2).replace('.', ',') + ' €';
    const texte = !utiles.length ? 'aucun' : utiles.map(([k, v]) => k + ' ' + (v === null ? 'non chiffré' : fr(v))).join(' · ') +
      (utiles.length > 1 || inconnus.length ? ' — total ' + (inconnus.length ? 'au moins ' : '') + fr(total) : '');
    return { total, inconnus, texte };
  }
  // 31/12/2026 (Laurent : « avec une mission Retour domicile ou avant / après au devis accepté, le prix des transports
  // diminue selon la distance qu'il reste à faire ») : missions acceptées qui encadrent celle-ci (36 h au plus), quand
  // les rejoindre est plus court que passer par le domicile.
  const finMission = m => Math.max(Date.parse(m.delivery_end || m.delivery_start || '') || 0,
    Date.parse(m.pickup_start || '') + ((Number(m.distance_km) || 0) / (m.delivery_end || m.delivery_start ? 100 : 70) + 0.5) * 3600000);
  function missionsLiees(m, acceptees, lieu, domicile, km) {
    const res = { avant: null, apres: null }, debut = Date.parse(m.pickup_start || ''), fin = finMission(m), H36 = 36 * 3600000;
    if (!Number.isFinite(debut) || !domicile) return res;
    const o = lieu(m, 'origin'), d = lieu(m, 'destination');
    for (const z of acceptees) {
      if (z === m || (z.platform === m.platform && String(z.external_id) === String(m.external_id))) continue;
      const zd = Date.parse(z.pickup_start || ''); if (!Number.isFinite(zd)) continue;
      const zo = lieu(z, 'origin'), za = lieu(z, 'destination'), zf = finMission(z);
      if (d && zo && Date.parse(z.pickup_end || z.pickup_start) >= fin && zd - fin <= H36 && km(d, zo) < km(d, domicile) && (!res.apres || zd < Date.parse(res.apres.pickup_start))) res.apres = z;
      if (o && za && zf <= Date.parse(m.pickup_end || m.pickup_start) && debut - zf <= H36 && km(za, o) < km(domicile, o) && (!res.avant || zf > finMission(res.avant))) res.avant = z;
    }
    return res;
  }
  // Tous frais déduits pour une ou plusieurs missions (Multi Jours, propositions) : un montant inconnu n'est jamais
  // inventé, le net est alors « au mieux ».
  function fraisComplets({ prestation = 0, cotisations = 0, hotel = 0, transports = 0, transportsIncomplets = false }, routes) {
    const colonne = cote => {
      const somme = champ => routes.every(r => r && r[cote] && (champ === 'peage' && cote === 'sans' ? true : n(r[cote][champ]) != null))
        ? arr(routes.reduce((s, r) => s + (champ === 'peage' && cote === 'sans' ? 0 : n(r[cote][champ])), 0)) : null;
      const peage = somme('peage'), carburant = somme('carburant');
      const total = arr(transports + (peage || 0) + (carburant || 0));
      return { peage, carburant, total, transports, net: arr(prestation - cotisations - hotel - total),
        borne: transportsIncomplets || peage == null || carburant == null ? 'mieux' : 'exact' };
    };
    return { avec: colonne('avec'), sans: routes.every(r => r && r.sans) ? colonne('sans') : null };
  }
  // x : résultat de rentabiliteReelle ; routes : { avec:{km,minutes,peage}, sans:{km,minutes}|null }.
  function netsSelonPeage(m, r, x, routes, coutKm) {
    if (!x || !x.connu || !routes || !routes.avec) return null;
    const base = arr(x.net + (r.peageCharge || 0));
    const autres = x.manquants.filter(k => k !== 'peage' && k !== 'carburant' && !x.rembourse);
    const paieCarburant = carburantACharge(m);
    const colonne = (route, p) => {
      const manque = p.montant == null;
      const carburant = arr(((Number(route.km) || 0) - (Number(routes.avec.km) || 0)) * (Number(coutKm) || 0));
      const essence = paieCarburant ? n(route.carburant) : 0;
      const net = arr(base - (p.montant || 0) - carburant - (essence || 0));
      const borne = manque || essence == null || autres.length ? 'mieux' : x.borne === 'moins' ? 'moins' : 'exact';
      const heures = x.heures == null ? null : arr(x.heures + (route.minutes - routes.avec.minutes) / 60);
      const transports = x.nonCouvert || 0, manqueTransport = !x.rembourse && x.manquants.some(k => k === 'aller' || k === 'retour');
      const nonRembourse = fraisNonRembourses([['transports', manqueTransport ? (transports || null) : transports], ['péage', p.montant], ['carburant', essence]]);
      // 31/12/2026 (Laurent : « même remboursés, les frais complets doivent être calculés et déduits ») : estimation tous frais.
      const d = x.devis || {}, duDevis = d.transports != null;
      const plein = route === routes.avec ? d.peage ?? n(routes.avec.peage) : 0, ess = sansRemiseCarburant(m) ? 0 : d.carburant ?? n(route.carburant);
      const trous = !duDevis && (!x.aller || !x.retour) || plein == null || ess == null;
      const trajets = duDevis ? d.transports : arr([x.aller, x.retour].reduce((s, b) => s + (b && !(trous && b.plafond) ? b.prix : 0), 0));
      const brut = arr(x.net + (x.nonCouvert || 0) + (r.peageCharge || 0) - carburant);
      // 01/01/2027 (Laurent : « B ») : devis accepté complet = total du devis − cotisations − transport − carburant − péage.
      // Sans péage, le péage inscrit au devis n'est pas compté comme reçu.
      const recettes = d.complet ? arr(d.total - (route === routes.avec ? 0 : d.peage || 0)) : null;
      const netE = arr(brut - trajets - (plein || 0) - (ess || 0) + (recettes == null ? 0 : recettes - r.prestation));
      const electrique = d.carburant == null && route.carburantMin != null && route.carburantMin !== route.carburant;
      const estime = { net: netE, ...(recettes == null ? {} : { recettes }), borne: trous ? 'mieux' : electrique || !duDevis && (x.aller?.plafond || x.retour?.plafond) ? 'moins' : 'exact',
        transports: duDevis || x.aller || x.retour ? trajets : null, transportsIncomplets: !duDevis && (!x.aller || !x.retour), peage: plein,
        carburant: ess, carburantMin: electrique ? route.carburantMin : null, total: arr(trajets + (plein || 0) + (ess || 0)),
        parHeure: heures > 0 ? arr(netE / heures) : null };
      return { estime, net, borne, nonRembourse, transportsPartiels: manqueTransport && transports > 0, carburant: paieCarburant ? essence : undefined, peage: p.montant, regle: p.regle, minutes: route.minutes, km: route.km, heures, parHeure: heures > 0 ? arr(net / heures) : null };
    };
    const sans = routes.sans ? colonne(routes.sans, { montant: 0, regle: 'aucun péage' }) : null;
    // Guide MED « Tarif de mission » : la nationale n'est tolérée que sans retard ni kilomètres en plus.
    if (sans && m.platform === 'MyExpress') sans.interdit = Math.round(sans.km) > Math.round(routes.avec.km) || sans.minutes > routes.avec.minutes;
    return { avec: colonne(routes.avec, peageRestant(m, routes.avec.peage)), sans };
  }
  // 31/12/2026 (Laurent : « A + B ») : la rentabilité affichée ne prend que des prix de billets trouvés, jamais une
  // moyenne. Parmi les trajets enregistrés d'une recherche, le moins cher dont le prix est connu en euros.
  function meilleurBillet(trajets, maintenant = Date.now()) {
    const bons = [];
    for (const j of trajets || []) {
      const p = j && j.price, a = p && p.amounts;
      if (!p || !['free', 'verified', 'plafond'].includes(p.status) || !a || Object.keys(a).length !== 1 || !Number.isFinite(a.EUR)) continue;
      if (j.latenessMinutes > 0 || !(Date.parse(j.departure) > maintenant)) continue;
      const minutes = Number.isFinite(j.durationMinutes) ? j.durationMinutes : Math.ceil((Date.parse(j.arrival) - Date.parse(j.departure)) / 60000);
      const lignes = [...new Set((j.legs || []).filter(l => l.kind !== 'walk' && l.kind !== 'scooter').map(l => [l.mode, l.line].filter(Boolean).join(' ')).filter(Boolean))];
      bons.push({ prix: a.EUR, plafond: p.status === 'plafond', ...(p.tarif2026 ? { tarif2026: true } : {}), aConfirmer: /à confirmer/i.test(p.label || ''), minutes: Number.isFinite(minutes) ? minutes : null, lignes, depart: j.departure, trajetAConfirmer: !(j.feasible || j.scheduled || j.toVerify) });
    }
    bons.sort((x, y) => x.trajetAConfirmer - y.trajetAConfirmer || x.prix - y.prix || (x.minutes ?? 1e9) - (y.minutes ?? 1e9));
    return bons[0] || null;
  }
  // r : résultat de rentabiliteComplete (sert aux montants sûrs : prestation, cotisations, péage, frais).
  // borne : 'exact' | 'mieux' (un coût manque : le net réel sera plus bas) | 'moins' (un prix est un maximum).
  // 31/12/2026 (Laurent : « pour les missions acceptées, reprendre le devis détaillé si c'est Hiflow ») : les montants
  // du devis accepté remplacent les estimations. Un poste absent du devis reste calculé comme avant (null ici).
  function devisHiflow(m) {
    const f = m?.fees;
    if (!f || m.platform !== 'Hiflow' || !f.devis_numero || !(m.kind === 'acceptee' || Number(f.devis_accepte) === 1)) return null;
    const somme = re => { const v = Object.entries(f).filter(([k]) => !/^(devis|facture|prix|distance)_|_fiche$/.test(k) && re.test(k)).map(([, x]) => n(x)).filter(x => x !== null);
      return v.length ? arr(v.reduce((s, x) => s + x, 0)) : null; };
    // Les lignes à 0 € ne sont pas enregistrées : elles ne valent 0 que si prestation + lignes lues = total du devis.
    const lues = Object.entries(f).filter(([k]) => !/^(devis|facture|prix|distance)_|_fiche$/.test(k)).map(([k, x]) => [k, n(x)]).filter(([, x]) => x !== null);
    const total = n(f.devis_total), complet = total !== null && n(m.fee) !== null && Math.abs(n(m.fee) + lues.reduce((s, [, x]) => s + x, 0) - total) < 0.01;
    const postes = [['Transport', k => TRANSPORT.test(k) && !/^(taxi|vtc)$/i.test(k)], ['Taxi', k => /^(taxi|vtc)$/i.test(k)], ['Carburant', k => /carburant|fuel|essence|gazole|gasoil|recharge/i.test(k)],
      ['Péage', k => RE_PEAGE.test(k)], ['Frais exceptionnels', k => RE_INCLUS.test(k)]];
    const pris = new Set(), lignes = postes.map(([nom, ok]) => { const v = lues.filter(([k]) => !pris.has(k) && ok(k)); v.forEach(([k]) => pris.add(k)); return [nom, arr(v.reduce((s, [, x]) => s + x, 0))]; });
    const autres = arr(lues.filter(([k]) => !pris.has(k)).reduce((s, [, x]) => s + x, 0)); if (autres) lignes.push(['Autres frais', autres]);
    return { numero: f.devis_numero, total, complet, lignes, transports: somme(TRANSPORT), carburant: somme(/carburant|fuel|essence|gazole|gasoil|recharge/i), peage: somme(RE_PEAGE) };
  }
  function rentabiliteReelle(r, { aller = null, retour = null, devis = null } = {}) {
    if (!r || !r.connu) return { connu: false };
    const cotes = [['aller', aller], ['retour', retour]];
    const duDevis = devis?.transports != null;
    const manquants = duDevis ? [] : cotes.filter(([, b]) => !b).map(([c]) => c);
    const rembourse = !!r.transportRembourse;
    if (r.peageAbsent) manquants.push('peage');
    if (r.carburantACharge) manquants.push('carburant');
    const bloquants = manquants.filter(x => !rembourse || x === 'peage' || x === 'carburant');
    // Un prix maximal ne borne pas le coût par le bas : quand un autre prix manque, il n'est pas déduit.
    const compte = b => b && !(bloquants.length && b.plafond) ? b.prix : 0;
    const transports = duDevis ? devis.transports : arr(compte(aller) + compte(retour));
    const nonCouvert = rembourse ? 0 : arr(Math.max(0, transports - (r.rembTransport || 0)));
    const net = arr(r.net + (r.transportNonCouvert || 0) - nonCouvert);
    const borne = bloquants.length ? 'mieux' : !duDevis && !rembourse && (aller?.plafond || retour?.plafond) && nonCouvert > 0 ? 'moins' : 'exact';
    const dureesConnues = !!(aller && retour && aller.minutes != null && retour.minutes != null);
    const heures = r.heuresMission == null ? null : arr(r.heuresMission + (dureesConnues ? (aller.minutes + retour.minutes) / 60 : 0));
    return { connu: true, net, borne, manquants, rembourse, transports, nonCouvert, aller, retour, heures, dureesConnues, ...(devis ? { devis } : {}),
      parHeure: heures ? arr(net / heures) : null, parHeureBorne: !dureesConnues || borne === 'mieux' ? 'mieux' : borne };
  }
  // V142 : péage estimé par catégorie de véhicule (classes des autoroutes françaises). Base : voiture (classe 1) ≈ 0,09 €/km à péage
  // (tarifs 2026 : Paris-Lyon 41,28 € / ≈ 466 km, Lyon-Marseille 28,17 € / 315 km) ; fourchette 0,08 à 0,11 €/km. Les autres classes sont des
  // multiples indicatifs (classe 2 ≈ 1,5 × la voiture : ordre de grandeur, les barèmes réels varient selon le concessionnaire). Seules les classes 1 et 2 sont affichées : on ne convoie que des voitures et des utilitaires.
  const PEAGE_KM = { bas: 0.08, moyen: 0.09, haut: 0.11 };
  const PEAGE_CLASSES = [
    { classe: 1, nom: 'Voiture, SUV, petit utilitaire', detail: 'hauteur ≤ 2 m, PTAC ≤ 3,5 t', coef: 1 },
    { classe: 2, nom: 'Grand utilitaire, camping-car, voiture + remorque', detail: 'hauteur 2 à 3 m, PTAC ≤ 3,5 t', coef: 1.5 }];
  function estimerPeage(kmPeage) {
    const km = n(kmPeage); if (km == null || km < 0) return null;
    const e = x => Math.round(x * 10) / 10;
    return PEAGE_CLASSES.map(c => ({ classe: c.classe, nom: c.nom, detail: c.detail, euros: e(km * PEAGE_KM.moyen * c.coef), min: e(km * PEAGE_KM.bas * c.coef), max: e(km * PEAGE_KM.haut * c.coef) }));
  }
  // National pump-price snapshot: estimate only, separate from actual reimbursed expenses.
  function coutCarburant(distanceKm, consommation, carburant, releve, date = new Date().toISOString().slice(0,10)) {
    const km = n(distanceKm), litres100 = n(consommation);
    const fuel = String(carburant || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
    const aliases = { diesel:'gazole', gasoil:'gazole', gazole:'gazole', sp95:'sp95', sp98:'sp98', 'sp95-e10':'e10', e10:'e10', e85:'e85', gpl:'gplc', gplc:'gplc' };
    const key = aliases[fuel];
    const p = key && releve?.prices?.[key], prix = p?.eurPerLitre;
    const validDay = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(Date.parse(d)).toISOString().slice(0,10) === d;
    if (km == null || km < 0 || litres100 == null || litres100 <= 0 || litres100 > 100 ||
        releve?.schemaVersion !== 1 || releve.currency !== 'EUR' || releve.unit !== 'litre' ||
        !validDay(date) || !validDay(releve.date) || releve.date > date ||
        typeof prix !== 'number' || !Number.isFinite(prix) || prix < 0.3 || prix > 5 ||
        !Number.isInteger(p.stations) || p.stations <= 0) return { connu:false, montant:null, estime:true };
    const ageJours = Math.round((Date.parse(date)-Date.parse(releve.date))/86400000);
    return { connu:true, estime:true, carburant:key, prixLitre:prix, litres:arr(km*litres100/100),
      montant:arr(km*litres100*prix/100), datePrix:releve.date, ageJours, prixAncien:ageJours>1, stations:p.stations };
  }
  // 01/01/2027 (Laurent : « elle n'est plus disponible ») : le serveur ne retire les offres MED qu'après une
  // lecture complète. Quand la dernière lecture a reconnu au moins 80 % des offres annoncées, une offre absente
  // de toutes les lectures depuis plus de 6 h n'est plus proposée.
  function retirerMedNonRevues(missions, sources) {
    const s = (sources || []).find(x => x.platform === 'MyExpress'), lu = Date.parse(s?.lu_le || '');
    if (!Number.isFinite(lu)) return missions;
    const annonce = Number(/(\d+) offres? annoncées?/.exec(s.message || '')?.[1]), reconnues = Number(/(\d+) reconnue/.exec(s.message || '')?.[1]);
    if (!s.ok && !(annonce > 0 && reconnues >= annonce * 0.8)) return missions;
    return missions.filter(m => !(m.platform === 'MyExpress' && m.kind === 'disponible' && m.status === 'disponible' && Date.parse(m.last_seen_at || '') < lu - 6 * 3600000));
  }
  const api = { retirerMedNonRevues, devisHiflow, fraisNonRembourses, reglesFrais, classePeage, carburantACharge, sansRemiseCarburant, peageRestant, netsSelonPeage, fraisComplets, missionsLiees, finMission, coutCarburant, fraisRembourses, peageACharge, estimerPeage, PEAGE_CLASSES, PEAGE_KM, liaisonMoyenne, TRANSPORTS_CHOIX, rentabilite, dureeHeures, dureeEstimee, liaison, liaisonMoinsChere, MODES, CARTES_SNCF, rentabiliteComplete, meilleurBillet, rentabiliteReelle, LIAISON, VITESSE_CONDUITE };
  root.CPCalc = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
