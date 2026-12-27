// Convoyage Ultra — trajets en voiture sans serveur à nous (26/12/2026 : retrait de Cloud Run et de Google Routes).
// OpenStreetMap (moteur Valhalla public, déjà utilisé pour le tracé des péages), IGN Géoplateforme en secours.
// Durées sans circulation en direct.
(function (root) {
  'use strict';
  const VALHALLA = 'https://valhalla1.openstreetmap.de/route';
  const IGN = 'https://data.geopf.fr/navigation/itineraire';
  const GEOCODE_IGN = 'https://data.geopf.fr/geocodage/search';
  const GEOCODE_MONDE = 'https://photon.komoot.io/api/';
  const attendre = ms => new Promise(s => setTimeout(s, ms));
  async function lireJson(fetcher, url, init) {
    const ctl = new AbortController(), minuteur = setTimeout(() => ctl.abort(), 20000);
    try {
      const r = await fetcher(url, Object.assign({ signal: ctl.signal, credentials: 'omit' }, init));
      if (!r.ok) throw Object.assign(new Error('http ' + r.status), { status: r.status });
      return await r.json();
    } finally { clearTimeout(minuteur); }
  }
  // Serveur public partagé : une requête à la fois, espacées.
  let file = Promise.resolve(), ecart = 700;
  function enFile(tache) {
    const suite = file.then(tache);
    file = suite.catch(() => {}).then(() => attendre(ecart));
    return suite;
  }
  function points(chaine, facteur) {
    const out = []; let i = 0, lat = 0, lng = 0;
    const delta = () => { let b, sh = 0, v = 0; do { b = chaine.charCodeAt(i++) - 63; v |= (b & 31) << sh; sh += 5; } while (b >= 32); return (v & 1) ? ~(v >> 1) : (v >> 1); };
    while (i < chaine.length) { lat += delta(); lng += delta(); out.push([lat / facteur, lng / facteur]); }
    return out;
  }
  function encoder(liste) {
    let out = '', la = 0, lo = 0;
    const ajouter = d => { let v = d < 0 ? ~(d << 1) : (d << 1); while (v >= 32) { out += String.fromCharCode((32 | (v & 31)) + 63); v >>= 5; } out += String.fromCharCode(v + 63); };
    for (const [lat, lng] of liste) { const a = Math.round(lat * 1e5), o = Math.round(lng * 1e5); ajouter(a - la); ajouter(o - lo); la = a; lo = o; }
    return out;
  }
  async function position(p, fetcher) {
    if (p && Number.isFinite(p.lat) && Number.isFinite(p.lng)) return { lat: p.lat, lng: p.lng };
    if (typeof p !== 'string' || !p.trim()) throw new Error('Adresse ou coordonnées invalides');
    const q = encodeURIComponent(p.trim());
    const fr = await lireJson(fetcher, GEOCODE_IGN + '?limit=1&q=' + q).catch(() => null);
    let f = fr?.features?.[0];
    // Score faible : sans doute une adresse hors de France, on ne force pas une rue française homonyme.
    if (!f || !(f.properties?.score >= 0.7)) f = (await lireJson(fetcher, GEOCODE_MONDE + '?limit=1&lang=fr&q=' + q).catch(() => null))?.features?.[0];
    const c = f?.geometry?.coordinates;
    if (!c) throw new Error('Adresse introuvable : ' + p.trim());
    return { lat: c[1], lng: c[0] };
  }
  async function valhalla(fetcher, a, b, sansPeage) {
    const corps = JSON.stringify({ locations: [{ lat: a.lat, lon: a.lng }, { lat: b.lat, lon: b.lng }], costing: 'auto',
      costing_options: sansPeage ? { auto: { use_tolls: 0 } } : undefined, units: 'kilometers' });
    for (let essai = 0; ; essai++) {
      try {
        const j = await enFile(() => lireJson(fetcher, VALHALLA, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: corps }));
        const jambe = j?.trip?.legs?.[0];
        if (!jambe?.shape) throw new Error('Aucun itinéraire trouvé');
        return { distanceKm: Math.round(j.trip.summary.length * 10) / 10, durationMinutes: Math.ceil(j.trip.summary.time / 60),
          polyline: encoder(points(jambe.shape, 1e6)), peage: (jambe.maneuvers || []).some(m => m.toll) };
      } catch (e) {
        if (essai >= 2 || (e.status && e.status < 500 && e.status !== 429)) throw e;
        await attendre(ecart * 2 * (essai + 1));
      }
    }
  }
  async function ign(fetcher, a, b) {
    const j = await lireJson(fetcher, IGN + '?resource=bdtopo-osrm&profile=car&optimization=fastest&distanceUnit=meter&timeUnit=second&geometryFormat=polyline&start=' + a.lng + ',' + a.lat + '&end=' + b.lng + ',' + b.lat);
    if (!j?.geometry || !(j.distance > 0)) throw new Error('Aucun itinéraire trouvé');
    // La géométrie IGN « polyline » est au format précision 5.
    return { distanceKm: Math.round(j.distance / 100) / 10, durationMinutes: Math.ceil(j.duration / 60), polyline: j.geometry, peage: null };
  }
  // Secours quand Valhalla ne donne pas de trajet sans péage : IGN en interdisant les autoroutes.
  async function ignSansAutoroute(fetcher, a, b) {
    const contrainte = encodeURIComponent(JSON.stringify({ constraintType: 'banned', key: 'wayType', operator: '=', value: 'autoroute' }));
    const j = await lireJson(fetcher, IGN + '?resource=bdtopo-osrm&profile=car&optimization=fastest&distanceUnit=meter&timeUnit=second&geometryFormat=polyline&start=' + a.lng + ',' + a.lat + '&end=' + b.lng + ',' + b.lat + '&constraints=' + contrainte);
    if (!j?.geometry || !(j.distance > 0)) throw new Error('Aucun itinéraire trouvé');
    return { distanceKm: Math.round(j.distance / 100) / 10, durationMinutes: Math.ceil(j.duration / 60), polyline: j.geometry };
  }
  async function estimate(opts) {
    if (!opts) throw new Error('Trajet non précisé');
    const fetcher = opts.fetcher || ((...a) => root.fetch(...a));
    const a = await position(opts.origin, fetcher), b = await position(opts.destination, fetcher);
    let route, source = 'OpenStreetMap (Valhalla)';
    try { route = await valhalla(fetcher, a, b, false); }
    catch (_) { route = await ign(fetcher, a, b); source = 'IGN Géoplateforme'; }
    let sansPeage = null;
    // Toujours chercher un trajet sans péage, y compris quand l'existence d'un péage est inconnue (secours IGN).
    if (route.peage !== false) {
      const libre = await valhalla(fetcher, a, b, true).catch(() => null);
      // Un « sans péage » qui passe encore par un péage n'est pas présenté.
      if (libre && !libre.peage) sansPeage = { distanceKm: libre.distanceKm, durationMinutes: libre.durationMinutes, polyline: libre.polyline };
      else {
        const sec = await ignSansAutoroute(fetcher, a, b).catch(() => null);
        // Un tracé identique au trajet rapide signifie que l'interdiction n'a pas été prise en compte.
        if (sec && sec.polyline !== route.polyline) sansPeage = { ...sec, sansAutoroute: true };
      }
    }
    return { sansPeage, polyline: route.polyline, distanceKm: route.distanceKm, durationMinutes: route.durationMinutes,
      toll: { status: route.peage === false ? 'aucun_peage' : 'prix_inconnu' }, fare: { status: 'non_applicable' }, source, priceIsGuaranteed: false };
  }
  const api = { estimate, encoder, points, reglerEcart: ms => { ecart = ms; } };
  root.CPRoutes = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
