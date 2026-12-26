/* API officielle SNCF (temps réel, au-delà des 45 jours d'horaires embarqués), via le relais du serveur.
   Vient EN PLUS des horaires embarqués : relais absent ou clé non enregistrée = aucun effet. */
(function (root) {
  'use strict';
  const CHEMIN = '/functions/v1/sncf-relais';
  const parisParts = ms => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms)).map(p => [p.type, p.value]));
  const versNavitia = ms => { const p = parisParts(ms); return p.year + p.month + p.day + 'T' + p.hour + p.minute + p.second; };
  function depuisNavitia(valeur, serviceBase) {
    const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)$/.exec(valeur || '');
    if (!m) return null;
    return new Date(serviceBase(m[1] + '-' + m[2] + '-' + m[3]) + (+m[4] * 3600 + +m[5] * 60 + +m[6]) * 1000).toISOString();
  }
  // « StopArea:OCE87747006 » (horaires embarqués) → « stop_area:SNCF:87747006 » (API).
  const garePourApi = id => { const m = /(\d{8})$/.exec(String(id || '')); return m ? 'stop_area:SNCF:' + m[1] : null; };
  const point = lieu => { const c = lieu?.stop_point?.coord || lieu?.stop_area?.coord; return c ? { lat: Number(c.lat), lon: Number(c.lon) } : null; };
  const nom = lieu => lieu?.stop_point?.name || lieu?.name || '';
  function convertir(donnees, serviceBase) {
    const itineraires = [];
    for (const j of donnees?.journeys || []) {
      if (j.status === 'NO_SERVICE') continue;
      const sections = (j.sections || []).filter(s => s.type === 'public_transport');
      const legs = sections.map(s => {
        const info = s.display_informations || {};
        return { source: 'API SNCF', tripId: info.trip_short_name || info.headsign || '', line: info.commercial_mode || info.code || '',
          trainNumber: info.trip_short_name || info.headsign || null, terminus: String(info.direction || '').replace(/\s*\([^)]*\)\s*$/, '') || null,
          from: nom(s.from), to: nom(s.to), fromPoint: point(s.from), toPoint: point(s.to),
          departure: depuisNavitia(s.departure_date_time, serviceBase), arrival: depuisNavitia(s.arrival_date_time, serviceBase),
          tempsReel: s.data_freshness === 'realtime' };
      });
      if (!legs.length || legs.some(l => !l.departure || !l.arrival || !l.fromPoint || !l.toPoint)) continue;
      itineraires.push({ source: 'api', legs, departure: legs[0].departure, arrival: legs.at(-1).arrival,
        tempsReel: legs.every(l => l.tempsReel), perturbation: j.status || '' });
    }
    return itineraires;
  }
  async function chercher({ session, fromId, toId, when, arriveBy, serviceBase, fetcher, signal }) {
    const from = garePourApi(fromId), to = garePourApi(toId);
    if (!session?.url || !session.cle || !session.accessToken || !from || !to || from === to) return [];
    const r = await (fetcher || root.fetch)(session.url + CHEMIN, { method: 'POST', signal,
      headers: { 'content-type': 'application/json', apikey: session.cle, authorization: 'Bearer ' + session.accessToken },
      body: JSON.stringify({ from, to, datetime: versNavitia(Date.parse(when)), represents: arriveBy ? 'arrival' : 'departure' }) });
    if (!r.ok) return [];
    return convertir(await r.json(), serviceBase);
  }
  // Temps réel SNCF en accès libre (transport.data.gouv.fr) : ni compte ni clé.
  const FLUX = 'https://proxy.transport.data.gouv.fr/resource/sncf-gtfs-rt-trip-updates';
  function champs(data) {
    let i = 0; const out = {};
    const entier = () => { let v = 0n, d = 0n, o; do { if (i >= data.length) throw Error('GTFS-RT tronqué'); o = data[i++]; v |= BigInt(o & 127) << d; d += 7n; } while (o > 127); return v; };
    while (i < data.length) {
      const tag = Number(entier()), id = tag >>> 3, type = tag & 7; let v;
      if (type === 0) v = entier();
      else if (type === 2) { const n = Number(entier()); v = data.subarray(i, i + n); i += n; }
      else if (type === 5) i += 4; else if (type === 1) i += 8; else throw Error('GTFS-RT invalide');
      (out[id] = out[id] || []).push(v);
    }
    return out;
  }
  const texte = v => v ? new TextDecoder().decode(v) : '';
  const sous = v => v ? champs(v) : {};
  function lireFlux(bytes) {
    const flux = champs(bytes), courses = [];
    for (const e of flux[2] || []) {
      const maj = sous(champs(e)[3]?.[0]); if (!maj[1]) continue;
      const course = champs(maj[1][0]);
      courses.push({ id: texte(course[1]?.[0]), date: texte(course[3]?.[0]), supprimee: course[4]?.[0] === 3n,
        arrets: (maj[2] || []).map(a => {
          const s = champs(a), arr = sous(s[2]?.[0]), dep = sous(s[3]?.[0]);
          const heure = ev => ev[2] ? Number(ev[2][0]) * 1000 : null;
          const retard = ev => ev[1] ? Number(BigInt.asIntN(32, ev[1][0])) : 0;
          return { uic: /(\d{8})$/.exec(texte(s[4]?.[0]))?.[1] || '', saute: s[5]?.[0] === 1n,
            arrivee: heure(arr) === null ? null : heure(arr) - retard(arr) * 1000, retardArrivee: retard(arr),
            depart: heure(dep) === null ? null : heure(dep) - retard(dep) * 1000, retardDepart: retard(dep) };
        }) });
    }
    return { horodatage: Number(sous(flux[1]?.[0])[3]?.[0] || 0n) * 1000, courses };
  }
  // Un trajet est reconnu par ses gares et ses heures prévues (ou son identifiant, pour une suppression sans arrêts).
  function appliquerTempsReel(itineraires, flux) {
    const proche = (a, b) => a !== null && Math.abs(a - b) < 60000;
    const sorties = [];
    for (const it of itineraires) {
      let retire = false; const alertes = []; let suivis = 0;
      for (const l of it.legs || []) {
        const de = /(\d{8})$/.exec(l.fromStationId || '')?.[1], vers = /(\d{8})$/.exec(l.toStationId || '')?.[1];
        const depart = Date.parse(l.departure), arrivee = Date.parse(l.arrival), jour = String(l.serviceDate || '').replace(/-/g, '');
        let monte, descend;
        const course = flux.courses.find(c => {
          if (c.date && jour && c.date !== jour) return false;
          if (c.id && c.id === l.tripId) { monte = c.arrets.find(a => a.uic === de); descend = c.arrets.find(a => a.uic === vers); return true; }
          monte = c.arrets.find(a => a.uic === de && proche(a.depart, depart));
          descend = monte && c.arrets.find(a => a.uic === vers && proche(a.arrivee, arrivee));
          return !!descend;
        });
        if (!course) continue;
        suivis++;
        if (course.supprimee || monte?.saute || descend?.saute) { retire = true; break; }
        const rd = Math.round((monte?.retardDepart || 0) / 60), ra = Math.round((descend?.retardArrivee || 0) / 60);
        if (rd >= 5 || ra >= 5) alertes.push('⚠ Retard SNCF annoncé ' + l.from + ' → ' + l.to + ' : départ +' + rd + ' min, arrivée +' + ra + ' min.');
      }
      if (retire) continue;
      sorties.push(suivis ? { ...it, alertesDirect: alertes, tempsReel: suivis === it.legs.length ? true : it.tempsReel } : it);
    }
    return sorties;
  }
  let memoire = null;
  async function tempsReel(itineraires, { fetcher, now = Date.now() } = {}) {
    try {
      if (!memoire || now - memoire.a > 120000) {
        const promesse = (async () => {
          const r = await (fetcher || root.fetch)(FLUX, { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(6000) });
          if (!r.ok) throw Error('flux indisponible');
          return lireFlux(new Uint8Array(await r.arrayBuffer()));
        })();
        memoire = { a: now, promesse };
      }
      const flux = await memoire.promesse;
      // Relevé trop ancien : on ne conclut rien.
      return now - flux.horodatage > 900000 ? itineraires : appliquerTempsReel(itineraires, flux);
    } catch (_) { memoire = null; return itineraires; }
  }
  const api = { lireFlux, appliquerTempsReel, tempsReel, chercher, convertir, versNavitia, garePourApi };
  root.CPSncfApi = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
