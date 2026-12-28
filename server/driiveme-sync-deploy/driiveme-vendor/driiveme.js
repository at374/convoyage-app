// Convoyage Ultra V113 — lecture des missions DriiveMe (fonctions pures, testées sous Node, sans DOMParser : le service worker n'en a pas).
// Source : fragment HTML « /fr-FR/component/transport-list?departureCityId=…&page=N » (le même que celui que la page « Rechercher une mission » charge).
// Jamais lu ni gardé : cookie, jeton, nom ou téléphone — seulement le trajet, les dates, le prix et la distance.
(function (root) {
  'use strict';
  const HOTE = 'https://www.driiveme.com';
  const decode = s => String(s == null ? '' : s).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&nbsp;/g, ' ');
  const propre = s => decode(String(s == null ? '' : s).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
  const dep = cp => { const s = String(cp); if (/^97[1-6]/.test(s)) return s.slice(0, 3); if (s.startsWith('20')) return Number(s) < 20200 ? '2A' : '2B'; return s.slice(0, 2); };
  const normLieu = x => String(x||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
  function paysAdresse(city, cp, context='') {
    const n=normLieu(city), t=normLieu(context);
    const countries={france:'FR',allemagne:'DE',germany:'DE',deutschland:'DE',suisse:'CH',switzerland:'CH',italie:'IT',italy:'IT',belgique:'BE',belgium:'BE',espagne:'ES',spain:'ES',luxembourg:'LU',autriche:'AT',austria:'AT',andorre:'AD',andorra:'AD',osterreich:'AT',schweiz:'CH',italia:'IT',nederland:'NL',espana:'ES',portugal:'PT','pays bas':'NL',netherlands:'NL'};
    for(const [name,code] of Object.entries(countries)) if(t===name||t.endsWith(' '+name)||n.endsWith(' '+name))return code;
    if(/^(wien|vienna|vienne|salzburg|horsching)$/.test(n)&&/^\d{4}$/.test(String(cp)))return 'AT';
    if(n==='sant julia de loria'&&/^AD\d{3}$/i.test(String(cp)))return 'AD';
    if(/^(munchen|munich|muenchen)$/.test(n)&&/^8\d{4}$/.test(String(cp)))return 'DE';
    if(n==='korntal munchingen'&&String(cp)==='70825')return 'DE';
    if(n==='stuttgart'&&/^70\d{3}$/.test(String(cp)))return 'DE';
    return null;
  }
  function lieu(city,cp,context=''){
    const country=paysAdresse(city,cp,context);
    return {city,postal_code:cp,...(country?{country_code:country,country}: {})};
  }
  const depLieu=p=>(p.country_code&&p.country_code!=='FR')||!/^\d{5}$/.test(String(p.postal_code))?null:dep(p.postal_code);
  // « AAAA-MM-JJ » (ou « JJ/MM/AAAA ») + heure de Paris → instant ISO.
  function iso(jour, h, m) {
    let y, mo, d; let t = /^(\d{4})-(\d{2})-(\d{2})$/.exec(jour || ''); if (t) { y = +t[1]; mo = +t[2]; d = +t[3]; } else { t = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(jour || ''); if (!t) return null; y = +t[3]; mo = +t[2]; d = +t[1]; }
    for (const off of [1, 2]) {
      const dt = new Date(Date.UTC(y, mo - 1, d, (h || 0) - off, m || 0));
      try { const p = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', hourCycle: 'h23' }).format(dt); if (parseInt(p, 10) === (h || 0)) return dt.toISOString(); } catch (_) {}
    }
    return new Date(Date.UTC(y, mo - 1, d, (h || 0) - 1, m || 0)).toISOString();
  }
  const bloc = (c, cote) => {
    const marker = /<span\b[^>]*class=["'][^"']*\b(departure|arrival)\b[^"']*["'][^>]*>/gi;
    const marks = [...c.matchAll(marker)];
    const i = marks.findIndex(m => m[1].toLowerCase() === cote);
    if (i < 0) return null;
    const section = c.slice(marks[i].index, marks[i+1]?.index ?? c.length);
    const m = /title=["']((?:AD\d{3}|\d{4,5}(?:-\d{3})?))\s+([^"']*)["'][^>]*>([^<]*)</i.exec(section);
    return m ? { cp: m[1], ville: propre(m[2]), zone: propre(m[3]) } : null;
  };
  // HTML du fragment → { missions: [...], cartes: n }. Une carte illisible est comptée mais ignorée (jamais de mission inventée).
  function parseListe(html) {
    const parts = String(html || '').split(/<div class="block-trajet\b/).slice(1), missions = []; let locations = 0, indisponibles = 0;
    for (const c of parts) {
      const id = (/-details-(\d{4,12})\.html/.exec(c) || [])[1]; const d = bloc(c, 'departure'), a = bloc(c, 'arrival');
      if (!id || !d || !a) {
        // « Location à 1 € » : pas une mission rémunérée (prix « 1 € » sans <span>, lien vers la connexion, pas de page de détails) → ignorée sans alarme.
        // Trajet déjà « Réservé » (par quelqu'un d'autre) ou « Inaccessible » : plus de bouton « Réserver » ni de page de détails → pas une mission disponible, ignorée sans alarme.
        if (!id && /(?<![A-Za-zÀ-ÿ])(?:R[ée]serv[ée]e?|Inaccessible)(?![A-Za-zÀ-ÿ])/.test(propre(c).slice(-70))) { indisponibles++; continue; }
        if (!id && /class=["']price["'][^>]*>\s*1\s*(?:€|&euro;|&#8364;|&#x20ac;)/i.test(c) && !/class=["']price["'][^>]*>\s*<span/i.test(c)) locations++;
        continue;
      }
      const val = n => { const m = new RegExp('name="' + n + '"\\s+value="([^"]*)"').exec(c); return m ? decode(m[1]) : ''; };
      const href = (/href="(\/fr-FR\/mission\/[^"]+-details-\d+\.html)"/.exec(c) || [])[1] || '';
      const pm = /class=["']price["'][^>]*>\s*<span[^>]*>([\d\s]+)<\/span>\s*,\s*(\d{1,2})/.exec(c);
      const prix = pm ? Number(pm[1].replace(/\s/g, '') + '.' + pm[2].padEnd(2, '0')) : null;
      const km = (/Distance du trajet[\s\S]*?class="value">\s*([\d\s]+)\s*km/.exec(c) || [])[1];
      const duree = (/Dur[ée]e du trajet[\s\S]*?class="value">([^<]+)</.exec(c) || [])[1];
      const fin = /Fin de l(?:'|&#0?39;|&#x27;)offre le<br\s*\/?>\s*(\d{2}\/\d{2}\/\d{4})\s+(\d{2}):(\d{2})/.exec(c);
      let du = val('filterDateBeginAvailabilityValue'), au = val('filterDateEndAvailabilityValue');
      // 30/11/2026 : DriiveMe a retiré ces champs cachés des cartes de la liste (la sonde temporaire posée
      // plus tôt dans la journée l'a confirmé) et affiche désormais la disponibilité en texte visible :
      // <span class="availability"><i class="fal fa-clock"></i> Départ du 26/11/2026 au 02/12/2026 …</span>.
      // On lit ce texte en repli quand les champs cachés sont absents ; la fiche détail (parseDetail) reste
      // inchangée et continue de fournir le créneau horaire exact.
      if (!du && !au) {
        const av = /class="availability"[\s\S]{0,60}?D[ée]part du\s+(\d{2}\/\d{2}\/\d{4})(?:\s+au\s+(\d{2}\/\d{2}\/\d{4}))?/.exec(c);
        if (av) { du = av[1]; au = av[2] || av[1]; }
      }
      const client = propre((/propos[ée]e par ([^<]+)</.exec(c) || [])[1] || '');
      missions.push({
        external_id: id, ids: { driiveme: id }, from: d.ville, to: a.ville, from_department: depLieu(lieu(d.ville,d.cp,d.zone)), to_department: depLieu(lieu(a.ville,a.cp,a.zone)),
        origin: lieu(d.ville,d.cp,d.zone), destination: lieu(a.ville,a.cp,a.zone),
        zone_depart: d.zone, zone_arrivee: a.zone,
        dates: { pickup_start: iso(du, 0, 0), pickup_end: iso(au, 23, 59), delivery_end: iso(au, 23, 59) },
        pickup_text: du && au ? (du === au ? du : du + ' → ' + au) : '', offre_fin: fin ? iso(fin[1], +fin[2], +fin[3]) : null,
        fee: prix, fee_key: 'prix', distance_km: km ? Number(km.replace(/\s/g, '')) : null, duration: propre(duree || ''), vehicle: val('filterVehiculeValue') || '',
        client, detail_url: href ? HOTE + href : '', status_raw: 'available'
      });
    }
    // Une signature par carte, lisible ou non : identifiant de la mission, sinon texte visible.
    const signatures = parts.map(c => (/-details-(\d{4,12})\.html/.exec(c) || [])[1] || propre(c));
    return { missions, cartes: parts.length, signatures, locations, indisponibles };
  }
  // Réponse de « /fr-FR/search/cities » (JSON) → villes [{ id, nom, cp, dep, pays }].
  // 05/12/2026 (Laurent : balayage hors France) : `pays` = code ISO2 lu sur le drapeau de la suggestion
  // (<img src=".../flag-XX.svg">) — signal fiable et indépendant de la langue (contrairement au texte de
  // `subName`, tantôt en français tantôt dans la langue du pays : "Germany", "Suisse"…), pour savoir à coup
  // sûr dans quel pays se trouve chaque suggestion retournée, y compris quand plusieurs pays partagent un nom
  // de ville. Jamais utilisé pour les départements français (dep déjà suffisant, cp français fiable).
  function villes(json) {
    const l = json && Array.isArray(json.suggestions) ? json.suggestions : [];
    return l.map(s => {
      const cp = (/\b((?:AD\d{3}|\d{4,5}(?:-\d{3})?))\b/.exec(String(s.subName || '')) || [])[1] || '';
      const pays = (/flag-([A-Za-z]{2})\.svg/.exec(String(s.icon || '')) || [])[1] || '';
      const country = pays ? pays.toUpperCase() : paysAdresse(propre(s.name), cp, s.subName || '');
      return { id: Number(s.id), nom: propre(s.name), cp, dep: cp ? (depLieu({postal_code:cp,country_code:country}) || '') : '', pays: country || '' };
    }).filter(v => Number.isFinite(v.id) && v.id > 0);
  }
  // La ville de DriiveMe qui représente un département : même nom que le chef-lieu, sinon la première du département.
  function villeDuDepartement(liste, codeDep, chefLieu, norm) {
    const l = (liste || []).filter(v => v.dep === codeDep); if (!l.length) return null;
    return l.find(v => norm(v.nom) === norm(chefLieu)) || l[0];
  }
  // 05/12/2026 (Laurent) : même principe que villeDuDepartement, pour une ville-pivot hors France (pas de
  // département : on filtre par pays, via le drapeau lu dans villes() ci-dessus).
  function villeDuPays(liste, codePays, nomVille, norm) {
    const l = (liste || []).filter(v => v.pays === codePays); if (!l.length) return null;
    return l.find(v => norm(v.nom) === norm(nomVille)) || l[0];
  }
  // V1.70 : créneaux exacts lus sur la page détail d'une mission (« Départ entre le … / Arrivée entre le … »). La liste ne donne que le jour.
  const MOIS = { janvier: 1, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, aout: 8, septembre: 9, octobre: 10, novembre: 11, decembre: 12 };
  // A positive availability signal requires the actual mission detail and a visible booking control.
  // Never infer unavailability from a generic occurrence of the word "reserved".
  function statutFiche(html) {
    const h = String(html || '').replace(/<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>|<!--[\s\S]*?-->/gi, '');
    const dates = parseDetail(h);
    if (!dates || !/Arriv[ée]e entre le/i.test(h)) return 'incertain';
    const controls = [...h.matchAll(/<(button|a)\b([^>]*)>([\s\S]*?)<\/\1>/gi)];
    const norm = t => propre(t).normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
    if (controls.some(c => /^reserver(?: ce trajet| cette mission)?$/.test(norm(c[3])) && !/\bdisabled\b|aria-disabled\s*=\s*["']true["']|\bhidden\b/i.test(c[2]))) return 'disponible';
    return 'incertain';
  }
  // 05/12/2026 (Laurent : « il vaut mieux enlever la fiche quand c'est écrit réservée ») : porté tel quel du
  // lecteur Android (cerveau.js V2.26, éprouvé en production) plutôt que ré-inventé ici. Mot « réservé(e) »
  // isolé (jamais une partie d'un autre mot, grâce aux lookaround) dans le texte visible -- ET aucune occurrence
  // du verbe « réserver » nulle part dans le HTML brut (bouton, texte d'aide, script…) : si « réserver » apparaît
  // ne serait-ce qu'une fois sur la page, le signal est jugé ambigu et rien n'est retiré (mieux vaut une fiche
  // pas encore nettoyée qu'une mission encore disponible retirée à tort).
  function estReservee(html) {
    const brut = String(html || '');
    const texte = brut.replace(/<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>|<[^>]+>/gi, ' ');
    return /(?<![A-Za-zÀ-ÿ])R[ée]serv[ée]e?(?![A-Za-zÀ-ÿ])/i.test(texte) && !/R[ée]server/i.test(brut);
  }
  function parseDetail(html, base) {
    const h = String(html || ''); const iD = h.search(/D[ée]part entre le/), iA = h.search(/Arriv[ée]e entre le/); if (iD < 0) return null;
    const bm = /^(\d{4})-(\d{2})/.exec(base || ''); const by = bm ? +bm[1] : new Date().getFullYear(), bmo = bm ? +bm[2] : new Date().getMonth() + 1;
    const seg = (a, b) => {
      const t = h.slice(a, b > a ? b : a + 2500); const re = /<span class="strong">\s*(\d{1,2})\s+([^<]+?)\s*<\/span>\s*<br\s*\/?>\s*<span>\s*(\d{1,2}):(\d{2})\s*<\/span>/g; const out = []; let m;
      while ((m = re.exec(t)) && out.length < 2) {
        const mo = MOIS[m[2].normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()]; if (!mo) return null;
        let y = by; if (mo < bmo - 6) y = by + 1; else if (mo > bmo + 6) y = by - 1;
        const r = iso(y + '-' + String(mo).padStart(2, '0') + '-' + String(+m[1]).padStart(2, '0'), +m[3], +m[4]); if (!r) return null; out.push(r);
      }
      return out.length === 2 ? out : null;
    };
    const dep = seg(iD, iA > iD ? iA : 0), arr = iA >= 0 ? seg(iA, 0) : null; if (!dep) return null;
    const res = { pickup_start: dep[0], pickup_end: dep[1] }; if (arr) { res.delivery_start = arr[0]; res.delivery_end = arr[1]; } return res;
  }
  // 05/12/2026 (Laurent) : horaires hebdomadaires d'ouverture ("Horaires départ"/"Horaires arrivée", table par jour) lus dans la même page détail, pour les missions sur plusieurs jours.
  const JOURS_SEMAINE = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
  function parseHoraires(html) {
    const h = String(html || '');
    const unSens = label => {
      const iLabel = h.search(new RegExp(label, 'i')); if (iLabel < 0) return null;
      const iTable = h.indexOf('<table', iLabel); const iEndTable = h.indexOf('</table>', iTable); if (iTable < 0 || iEndTable < 0) return null;
      const bloc = h.slice(iTable, iEndTable); const lignes = [...bloc.matchAll(/<tr>([\s\S]*?)<\/tr>/g)]; const jours = {};
      for (const ligne of lignes) {
        const cellules = [...ligne[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)]; if (cellules.length < 2) continue;
        const jour = propre(cellules[0][1]).toLowerCase(); if (!JOURS_SEMAINE.includes(jour)) continue;
        const texte = propre(cellules[1][1]);
        if (/^ferm[ée]e?$/i.test(texte)) { jours[jour] = null; continue; }
        const creneaux = [...texte.matchAll(/(\d{2}:\d{2})\s*-\s*(\d{2}:\d{2})/g)].map(m => m[1] + '-' + m[2]);
        jours[jour] = creneaux.length ? creneaux : null;
      }
      if (!Object.keys(jours).length) return null;
      const apres = h.slice(iEndTable, iEndTable + 400);
      return { jours, remise_24h: /Remise 24h\/24/.test(apres), ouvert_feries: /Ouvert jours f[ée]ri[ée]s/i.test(apres) };
    };
    const depart = unSens('Horaires d[ée]part'), arrivee = unSens('Horaires arriv[ée]e'); if (!depart && !arrivee) return null;
    const res = {}; if (depart) res.depart = depart; if (arrivee) res.arrivee = arrivee; return res;
  }
  // V1.89 : adresse exacte de A et B + véhicule (catégorie, modèle, boîte) lus sur la page détail. On lit le texte de la page : on ne garde jamais le nom de la société / du particulier (première ligne de chaque bloc).
function parseInfos(html) {
const tx = decode(String(html || '').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, '\n'));
const L = tx.split('\n').map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
const nz = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const adr = lignes => {
const l = lignes.filter(s => !/^(Comment |Voir la carte)/i.test(s)); let p = -1; for (let i = l.length - 1; i >= 0; i--) if (/^(?:AD\d{3}|\d{4,5}(?:-\d{3})?)\s+\S/.test(l[i])) { p = i; break; }
if (p < 0) return null; const m = /^((?:AD\d{3}|\d{4,5}(?:-\d{3})?))\s+(.+)$/.exec(l[p]); const rue = (p >= 2 ? l.slice(1, p) : l.slice(0, p)).join(', ').slice(0, 150);
return { street: rue, postal_code: m[1], city: m[2].slice(0, 80), ...lieu(m[2].slice(0,80),m[1],l.slice(p+1).join(' ')), address: ((rue ? rue + ', ' : '') + l[p]).slice(0, 250) };
};
let A = null, B = null, reprise = null;
const iT = L.findIndex(s => /^Trajet$/i.test(s));
if (iT >= 0) {
let iE = L.findIndex((s, i) => i > iT && /^Disponibilit[ée]$/i.test(s)); if (iE < 0) iE = Math.min(L.length, iT + 45);
const S0 = L.slice(iT + 1, iE), iRes = S0.findIndex(s => /^Restitution$/i.test(s)); const S = iRes >= 0 ? S0.slice(0, iRes) : S0, iA = S.findIndex(s => s === 'A'), iB = S.findIndex(s => s === 'B');
// V270 : « Livraison & Reprise » = 2 étapes (A→B puis B→C) ; la section « Restitution » donne B→C. On la lit à part pour ne jamais prendre C pour l'arrivée de la 1re étape.
// 05/12/2026 (Laurent, fiche #5388542) : le repère littéral A/B/C ci-dessous ne figure pas (plus ?) dans le
// texte de la page pour toutes les fiches « Livraison & Reprise » — sur celle-ci, « Restitution » n'est que
// deux adresses à la suite, sans aucune étiquette, exactement comme la 1re étape en repli quelques lignes plus
// bas (« Comment s'y rendre »/« Comment revenir »). `reprise` restait alors `null` et la 2e étape disparaissait
// silencieusement. Repli ajouté : à défaut de A/B/C, on sépare les deux adresses de « Restitution » à la
// première ligne « code postal + ville » rencontrée (fin de la 1re des deux).
if (iRes >= 0) {
  const R = S0.slice(iRes + 1); const jB = R.findIndex(s => s === 'B'), jC = R.findIndex(s => s === 'C'); let RO = null, RD = null;
  if (jB >= 0 && jC > jB) { RO = adr(R.slice(jB + 1, jC)); RD = adr(R.slice(jC + 1)); }
  else { const cps = []; R.forEach((s, i) => { if (/^(?:AD\d{3}|\d{4,5}(?:-\d{3})?)\s+\S/.test(s)) cps.push(i); }); if (cps.length >= 2) { RO = adr(R.slice(0, cps[0] + 1)); RD = adr(R.slice(cps[0] + 1)); } }
  if (RO && RD) reprise = { origin_address: RO.address, destination_address: RD.address };
}
if (iA >= 0 && iB > iA) { A = adr(S.slice(iA + 1, iB)); B = adr(S.slice(iB + 1)); }
else { const iR = S.findIndex(s => /^Comment s.y rendre/i.test(s)), iW = S.findIndex(s => /^Comment revenir/i.test(s)); if (iR > 0 && iW > iR) { A = adr(S.slice(0, iR)); B = adr(S.slice(iR + 1, iW)); } }
}
const lireVeh = iV => {
const V = L.slice(iV + 1, iV + 30), lab = /^(categorie|nombre de places|transmission|modele|energie|carburant|motorisation|assurance)/;
const val = re => { const i = V.findIndex(s => s.length < 25 && re.test(nz(s))); if (i < 0) return ''; const v = V[i + 1] || ''; return v && !lab.test(nz(v)) ? v.slice(0, 60) : ''; };
const o = { category: val(/^categorie/), model: val(/^modele/), gearbox: val(/^transmission/), energy: val(/^(energie|carburant|motorisation)/) };
for (const k of Object.keys(o)) if (!o[k]) delete o[k]; return Object.keys(o).length ? o : null;
};
let veh = null; const iV = L.findIndex((s, i) => /^V[ée]hicule(?: [àa] livrer)?$/i.test(s) && L.slice(i + 1, i + 8).some(x => /^Cat[ée]gorie/i.test(x)));
if (iV >= 0) veh = lireVeh(iV);
// V270 : véhicule repris (2e étape) + total de la mission (km, durée) lus dans l'en-tête de la fiche
if (reprise) { const iR = L.findIndex((s, i) => /^V[ée]hicule [àa] reprendre$/i.test(s) && L.slice(i + 1, i + 8).some(x => /^Cat[ée]gorie/i.test(x))); if (iR >= 0) { const vr = lireVeh(iR); if (vr) reprise.vehicle = vr; } const T = L.slice(0, iT >= 0 ? iT : 40); const tk = T.map(s => /^(\d[\d ]*)\s*km$/i.exec(s)).find(Boolean); const td = T.find(s => /^\d+\s*heures?(?:\s*\d+\s*mins?)?$|^\d+\s*mins?$/i.test(s)); if (tk) reprise.total_km = Number(tk[1].replace(/\s/g, '')); if (td) reprise.total_duree = td; veh = Object.assign({}, veh || {}, { reprise }); }
// 05/12/2026 (Laurent : « on peut aussi trouver les missions avec plaques W pour mettre le logo rose plaque
// W dans les fiches. Elles sont bien écrites et bien visibles dans les fiches elles mêmes ») : la fiche
// détail affiche, dans « Assurance & Conditions », une puce FIXE quand la plaque W est exigée : « Le
// convoyeur doit être muni de sa plaque W » — vérifié présente sur une fiche l'exigeant et absente sur une
// fiche ne l'exigeant pas (05/12/2026, fiches #5378650 et #5391327). Plus fiable que le texte libre « Note
// du propriétaire » (saisi par le propriétaire du véhicule, formulation non garantie) : seule cette puce
// fixe est utilisée ici. Alimente vehicle.competences, même convention que Hiflow (cf. plaque-w.js).
if (L.some(s => /convoyeur[\s\S]{0,40}muni[\s\S]{0,20}plaques?\s*w\b/.test(nz(s)))) {
  veh = Object.assign({}, veh || {}, { competences: [...new Set([...((veh && veh.competences) || []), 'Plaque W'])] });
}
const suites = []; const rxA = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi; let mm; const src = String(html || '');
while ((mm = rxA.exec(src)) && suites.length < 15) { if (!/list-group-item/.test(mm[1])) continue; const h = /href="([^"]*-details-(\d+)\.html)"/.exec(mm[1]); if (!h || suites.some(z => z.id === h[2])) continue; const tt = decode(mm[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim(); suites.push({ id: h[2], href: h[1], texte: tt.slice(0, 200) }); }
if (!A && !B && !veh && !suites.length) return null;
const res = {}; if (A) { res.origin_address = A.address; res.origin = { street: A.street, postal_code: A.postal_code, city: A.city, country: A.country, country_code: A.country_code }; }
if (B) { res.destination_address = B.address; res.destination = { street: B.street, postal_code: B.postal_code, city: B.city, country: B.country, country_code: B.country_code }; }
if (veh) res.vehicle = veh; if (suites.length) res.suites = suites; return res;
}
// V1.99 : une mission « suite possible » construite depuis sa fiche (adresses, véhicule, dates) et le texte du lien (km, durée, prix). Jamais de clic sur Réserver : on lit seulement la page.
function missionSuite(s, html, base) {
const inf = parseInfos(html) || {}; const det = parseDetail(html, base) || null;
const o = inf.origin || {}, d = inf.destination || {}; if (!o.city || !d.city || !s || !s.id) return null;
const p = String(s.texte || '').split('|').map(x => x.trim());
const km = /(\d[\d\s]*)\s*km/.exec(p[1] || ''); const pm = /(\d[\d\s]*)(?:[,.](\d{1,2}))?\s*€/.exec(p[3] || '');
const prix = pm ? Number(pm[1].replace(/\s/g, '') + '.' + String(pm[2] || '0').padEnd(2, '0')) : null;
const du = det && det.pickup_start ? String(det.pickup_start).slice(0, 10) : '', au = det && det.pickup_end ? String(det.pickup_end).slice(0, 10) : du;
return {
external_id: String(s.id), ids: { driiveme: String(s.id) }, from: o.city, to: d.city, from_department: depLieu({...o,country_code:o.country_code||paysAdresse(o.city,o.postal_code,o.country)}), to_department: depLieu({...d,country_code:d.country_code||paysAdresse(d.city,d.postal_code,d.country)}),
origin: { ...o }, destination: { ...d }, origin_address: inf.origin_address || '', destination_address: inf.destination_address || '',
dates: det || {}, pickup_text: du ? (du === au ? du : du + ' → ' + au) : '', offre_fin: null,
fee: prix, fee_key: 'prix', distance_km: km ? Number(km[1].replace(/\s/g, '')) : null, duration: p[2] || '', vehicle: inf.vehicle || '',
client: '', detail_url: HOTE + s.href, status_raw: 'available', infos: true, creneau: !!det
};
}
const api = { paysAdresse, lieu, depLieu, statutFiche, estReservee, parseInfos, parseDetail, parseHoraires, parseListe, missionSuite, villes, villeDuDepartement, villeDuPays, iso, dep, HOTE, TAILLE_PAGE: 20 };
  root.CPDriiveMe = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
