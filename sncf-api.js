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
      itineraires.push({ legs, departure: legs[0].departure, arrival: legs.at(-1).arrival,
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
  const api = { chercher, convertir, versNavitia, garePourApi };
  root.CPSncfApi = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
