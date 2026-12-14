/* Convoyage Ultra — Swiss public transport API adapter.
 * Timetable source: opentransportdata.swiss, via transport.opendata.ch.
 * Read-only; never changes missions, settings or platform synchronization.
 */
(function(root) {
  'use strict';
  const ENDPOINT = 'https://transport.opendata.ch/v1/connections';
  // API /connections accepts WGS84 "latitude,longitude" directly, and can
  // return street-walking sections to/from stops (Swiss OSM coverage).
  // Cross-border French street approaches still require separate verification.
  // Source: https://transport.opendata.ch/docs.html
  function point(value) {
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (!value || value.lat == null || (value.lon == null && value.lng == null)) return null;
    const lat = Number(value.lat), lon = Number(value.lon == null ? value.lng : value.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat)>90 || Math.abs(lon)>180 || (lat===0 && lon===0)) return null;
    return lat+','+lon;
  }
  function coordinate(place) {
    const c = place && place.coordinate;
    if (!c || c.x == null || c.y == null) return null;
    const lat = Number(c.x), lon = Number(c.y);
    return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0) ? {lat, lon} : null;
  }
  function buildUrl(options) {
    const from=point(options.from), to=point(options.to);
    if (!from || !to) throw new Error('Coordonnées ou arrêts manquants');
    const when=new Date(options.when);
    if (!Number.isFinite(when.getTime())) throw new Error('Date de trajet invalide');
    const p=new URLSearchParams({from,to,date:(() => { const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Zurich',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(when).map(p=>[p.type,p.value]));return parts.year+'-'+parts.month+'-'+parts.day; })(),time:new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Zurich',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(when),limit:String(Math.min(16,Math.max(1,Number(options.limit)||6)))});
    if(options.arriveBy) p.set('isArrivalTime','1');
    // transport.opendata.ch expects the Swiss transport categories in transportations[].
    // Include S-Bahn and regional trains, in addition to intercity trains, trams and buses.
    ['train','tram','bus'].forEach(mode=>p.append('transportations[]',mode));
    return ENDPOINT+'?'+p.toString();
  }
  async function plan(options) {
    const url=buildUrl(options);
    const diagnostic = {checkedAt:new Date().toISOString(),received:0,valid:0,status:'pending'};
    root.CPSwissTransport.lastCheck = diagnostic;
    const fetcher=options.fetcher || root.fetch;
    if(typeof fetcher!=='function') {
      diagnostic.status = 'error';
      throw new Error('Réseau indisponible');
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    let data;
    try {
      const response = await fetcher(url, {signal:controller.signal, cache:'no-store'});
      if (!response.ok) throw new Error('API suisse indisponible ('+response.status+')');
      data = await response.json();
    } catch (error) {
      diagnostic.status = 'error';
      throw error;
    } finally {
      clearTimeout(timeout);
    }
    if(!data || !Array.isArray(data.connections)) {
      diagnostic.status = 'invalid_response';
      throw new Error('Réponse API suisse invalide');
    }
    // Diagnostic is local to the browser and never includes user GPS or addresses.
    diagnostic.received = data.connections.length;
    // Bound client-side processing even if the upstream API ignores the requested limit.
    // Départ depuis une coordonnée : l'API commence par une section à pied et laisse parfois from.departure / to.arrival vides.
    // On reprend alors l'heure de la première (ou dernière) section réellement datée, sans rien inventer.
    const sectionTime = (c, first) => {
      const list = Array.isArray(c && c.sections) ? (first ? c.sections : [...c.sections].reverse()) : [];
      for (const s of list) { const v = first ? s && s.departure && s.departure.departure : s && s.arrival && s.arrival.arrival; if (v && Number.isFinite(Date.parse(v))) return v; }
      return null;
    };
    for (const c of data.connections.slice(0, 100)) {
      if (!c || !c.from || !c.to) continue;
      if (!Number.isFinite(Date.parse(c.from.departure))) c.from.departure = sectionTime(c, true);
      if (!Number.isFinite(Date.parse(c.to.arrival))) c.to.arrival = sectionTime(c, false);
    }
    const validConnections = data.connections.slice(0, 100).filter(c => c && c.from && c.to && Number.isFinite(Date.parse(c.from.departure)) && Number.isFinite(Date.parse(c.to.arrival)) && Date.parse(c.to.arrival) >= Date.parse(c.from.departure));
    diagnostic.valid = validConnections.length;
    diagnostic.status = 'success';
    const results = validConnections.map(c=>({
      departure:c.from && c.from.departure || null,
      arrival:c.to && c.to.arrival || null,
      sections:Array.isArray(c.sections)?c.sections.map(s=>({
        mode:s.walk?'WALK':s.journey && s.journey.category || 'UNKNOWN',
        line:s.journey && s.journey.number || null,
        from:s.departure && s.departure.station && s.departure.station.name || null,
        to:s.arrival && s.arrival.station && s.arrival.station.name || null,
        departure:s.departure && s.departure.departure || null,
        arrival:s.arrival && s.arrival.arrival || null,
        walkSeconds:s.walk && Number.isFinite(Number(s.walk.duration)) ? Number(s.walk.duration) : null,
        // transport.opendata.ch : coordinate.x = latitude, coordinate.y = longitude (WGS84).
        fromPoint:coordinate(s.departure && (s.departure.station || s.departure.location)),
        toPoint:coordinate(s.arrival && (s.arrival.station || s.arrival.location)),
        category:s.journey && s.journey.category || null,
        operator:s.journey && s.journey.operator || null,
        delay:s.departure && Number.isFinite(Number(s.departure.delay)) && s.departure.delay !== null ? Number(s.departure.delay) : null
      })):[],
      price:null, fareStatus:'non_communique', source:'transport.opendata.ch', confirmed:false
    }));
    results.diagnostic = {...diagnostic};
    return results;
  }
  // Gare la plus proche d'une coordonnée, selon l'API elle-même (utile côté France : Annemasse, Thonon, Saint-Julien…).
  async function nearestStation(p, fetcher) {
    const lat = Number(p && p.lat), lon = Number(p && (p.lon == null ? p.lng : p.lon));
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const f = fetcher || root.fetch;
    const url = 'https://transport.opendata.ch/v1/locations?' + new URLSearchParams({x: String(lat), y: String(lon), type: 'station'}).toString();
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 10000);
    try {
      const r = await f(url, {signal: controller.signal, cache: 'no-store'});
      if (!r.ok) return null;
      const d = await r.json();
      const st = (d && Array.isArray(d.stations) ? d.stations : []).find(x => x && x.id && x.name);
      return st ? {id: String(st.id), name: st.name, point: coordinate(st)} : null;
    } catch (_) { return null; } finally { clearTimeout(timer); }
  }
  root.CPSwissTransport={point,buildUrl,plan,nearestStation};
  if(typeof module!=='undefined' && module.exports) module.exports=root.CPSwissTransport;
})(typeof window!=='undefined'?window:globalThis);
