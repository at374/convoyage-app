'use strict';

/**
 * Primitives de calcul pour le futur planificateur SIBRA.
 * Ne constitue pas encore un calculateur d'itinéraire : les courses actives
 * doivent être filtrées par calendrier GTFS et les correspondances validées
 * avant de déclarer un trajet réalisable.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.CPSibraPlanner = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const EARTH_KM = 6371.0088;

  function validCoordinate(lat, lon) {
    return Number.isFinite(lat) && Number.isFinite(lon) &&
      lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
  }

  function distanceKm(a, b) {
    if (!a || !b || !validCoordinate(a.lat, a.lon) || !validCoordinate(b.lat, b.lon)) return null;
    const rad = d => d * Math.PI / 180;
    const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
    const h = Math.sin(dLat / 2) ** 2 +
      Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
    return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  function nearbyStops(point, stops, maxWalkKm) {
    if (!point || !Array.isArray(stops) || !Number.isFinite(maxWalkKm) || maxWalkKm < 0) return [];
    return stops.map(stop => {
      const km = distanceKm(point, { lat: Number(stop.lat), lon: Number(stop.lon) });
      return km === null ? null : { stop, distanceKm: km };
    }).filter(x => x && x.distanceKm <= maxWalkKm)
      .sort((a, b) => a.distanceKm - b.distanceKm);
  }

  function gtfsDateParts(day) {
    if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
    const date = new Date(day + 'T00:00:00Z');
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) return null;
    const weekdayNames = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    return { compact: day.replace(/-/g, ''), weekday: weekdayNames[date.getUTCDay()] };
  }

  /**
   * Returns service IDs active on a date according to GTFS calendar.txt and
   * calendar_dates.txt. Inputs are arrays of parsed GTFS rows.
   */
  function activeServiceIds(calendarRows, exceptionRows, day) {
    const parts = gtfsDateParts(day);
    if (!parts || !Array.isArray(calendarRows) || !Array.isArray(exceptionRows)) return new Set();
    const active = new Set();

    for (const row of calendarRows) {
      if (!row || row.service_id == null || !row.start_date || !row.end_date) continue;
      const start = String(row.start_date).replace(/-/g, '');
      const end = String(row.end_date).replace(/-/g, '');
      if (!/^\d{8}$/.test(start) || !/^\d{8}$/.test(end) ||
          start > end || parts.compact < start || parts.compact > end) continue;
      if (String(row[parts.weekday]) === '1') active.add(String(row.service_id));
    }

    for (const row of exceptionRows) {
      if (!row || row.service_id == null || String(row.date).replace(/-/g, '') !== parts.compact) continue;
      if (String(row.exception_type) === '1') active.add(String(row.service_id));
      else if (String(row.exception_type) === '2') active.delete(String(row.service_id));
    }
    return active;
  }

  function activeTripIdsForDate(trips, activeServices) {
    if (!Array.isArray(trips) || !activeServices || typeof activeServices.has !== 'function') return new Set();
    return new Set(trips.filter(row =>
      row && row.trip_id != null && row.service_id != null &&
      activeServices.has(String(row.service_id))
    ).map(row => String(row.trip_id)));
  }

  function parseGtfsTime(value) {
    if (typeof value !== 'string' || !/^(\d{1,3}):([0-5]\d):([0-5]\d)$/.test(value)) return null;
    const [hours, minutes, seconds] = value.split(':').map(Number);
    return hours * 3600 + minutes * 60 + seconds;
  }

  // 05/12/2026 (Laurent : « tous les horaires ne s'affichent toujours pas... pour TPG », même chose pour les
  // trains suisses) : pour un grand réseau (TPG Genève, ~730 000 lignes de stop_times), directRides() balayait
  // l'intégralité de stopTimes et reconstruisait le regroupement par course à CHAQUE appel — alors que le bouton
  // « Tous les horaires » (généralisé le 21/11/2026) appelle datedInterurbanRides() une fois par combinaison
  // arrêt de départ × arrêt d'arrivée × ligne candidate (jusqu'à 16 combinaisons pour un seul clic, faute d'un
  // identifiant d'arrêt exact). Sur TPG, un seul clic mesurait ~12 s rien que pour ces balayages répétés (avant
  // même le calcul lui-même) sur ce poste de test — largement de quoi sembler « ne rien afficher » sur un
  // téléphone. Le regroupement par course (trip_id -> arrêts triés) ne dépend que du contenu de stopTimes, pas
  // des courses actives du jour : il est désormais calculé une seule fois par tableau stopTimes (mémoïsé par
  // référence, WeakMap) et seules les courses réellement actives sont ensuite parcourues, au lieu de refiltrer
  // les ~730 000 lignes à chaque combinaison.
  const _directRidesTripGroups = typeof WeakMap === 'function' ? new WeakMap() : null;
  function tripGroupsForStopTimes(stopTimes) {
    if (_directRidesTripGroups && _directRidesTripGroups.has(stopTimes)) return _directRidesTripGroups.get(stopTimes);
    const byTrip = new Map();
    for (const row of stopTimes) {
      if (!row || row.trip_id == null || row.stop_id == null) continue;
      const seq = Number(row.stop_sequence);
      if (!Number.isFinite(seq)) continue;
      const key = String(row.trip_id);
      if (!byTrip.has(key)) byTrip.set(key, []);
      byTrip.get(key).push({ ...row, _seq: seq });
    }
    for (const rows of byTrip.values()) rows.sort((a, b) => a._seq - b._seq);
    if (_directRidesTripGroups) _directRidesTripGroups.set(stopTimes, byTrip);
    return byTrip;
  }

  /**
   * Finds direct rides on the same active GTFS trip between two stops.
   * Caller must pass stop_times rows for the requested service date and the
   * trip IDs already filtered with activeTripIdsForDate().
   */
  function directRides(stopTimes, fromStopId, toStopId, notBeforeSeconds, activeTripIds) {
    if (!Array.isArray(stopTimes) || typeof fromStopId !== 'string' ||
        typeof toStopId !== 'string' || fromStopId === toStopId ||
        !Number.isFinite(notBeforeSeconds) || !activeTripIds || typeof activeTripIds.has !== 'function') return [];

    const allTrips = tripGroupsForStopTimes(stopTimes);
    const results = [];
    for (const tripId of activeTripIds) {
      const rows = allTrips.get(String(tripId));
      if (!rows) continue;
      for (let i = 0; i < rows.length; i++) {
        const origin = rows[i];
        if (String(origin.stop_id) !== fromStopId) continue;
        const departure = parseGtfsTime(String(origin.departure_time || ''));
        if (departure === null || departure < notBeforeSeconds) continue;
        const destination = rows.slice(i + 1).find(row => String(row.stop_id) === toStopId);
        if (!destination) continue;
        const arrival = parseGtfsTime(String(destination.arrival_time || destination.departure_time || ''));
        if (arrival === null || arrival < departure) continue;
        results.push({
          trip_id: tripId,
          from_stop_id: fromStopId,
          to_stop_id: toStopId,
          departure_time: origin.departure_time,
          arrival_time: destination.arrival_time || destination.departure_time,
          departureSeconds: departure,
          arrivalSeconds: arrival,
          fromStopSequence: origin._seq,
          toStopSequence: destination._seq
        });
        break;
      }
    }
    return results.sort((a, b) => a.departureSeconds - b.departureSeconds || a.arrivalSeconds - b.arrivalSeconds);
  }

  function departuresAtStop(stopTimes, stopId, notBeforeSeconds, activeTripIds) {
    if (!Array.isArray(stopTimes) || typeof stopId !== 'string' ||
        !Number.isFinite(notBeforeSeconds) || !activeTripIds || typeof activeTripIds.has !== 'function') return [];
    return stopTimes.filter(row =>
      row && String(row.stop_id) === stopId &&
      activeTripIds.has(String(row.trip_id)) &&
      parseGtfsTime(row.departure_time) !== null &&
      parseGtfsTime(row.departure_time) >= notBeforeSeconds
    ).map(row => ({ ...row, departureSeconds: parseGtfsTime(row.departure_time) }))
      .sort((a, b) => a.departureSeconds - b.departureSeconds);
  }

  /**
   * Combines direct rides into one-transfer options. Caller supplies rides
   * already filtered for the same service date; this does not infer walking
   * links or guarantee real-time operation.
   */
  function oneTransferJourneys(rides, fromStopId, toStopId, notBeforeSeconds, options) {
    if (!Array.isArray(rides) || typeof fromStopId !== 'string' ||
        typeof toStopId !== 'string' || !Number.isFinite(notBeforeSeconds)) return [];
    const opts = options || {};
    const minTransfer = Number.isFinite(opts.minTransferSeconds) ? Math.max(0, opts.minTransferSeconds) : 300;
    const maxWait = Number.isFinite(opts.maxWaitSeconds) ? Math.max(minTransfer, opts.maxWaitSeconds) : 3600;
    const firstLegs = rides.filter(r => r && r.from_stop_id === fromStopId &&
      r.to_stop_id !== toStopId && Number.isFinite(r.departureSeconds) &&
      Number.isFinite(r.arrivalSeconds) && r.departureSeconds >= notBeforeSeconds);
    const results = [];
    for (const first of firstLegs) {
      for (const second of rides) {
        if (!second || second.from_stop_id !== first.to_stop_id || second.to_stop_id !== toStopId ||
            second.trip_id === first.trip_id || !Number.isFinite(second.departureSeconds) ||
            !Number.isFinite(second.arrivalSeconds)) continue;
        const wait = second.departureSeconds - first.arrivalSeconds;
        if (wait < minTransfer || wait > maxWait || second.arrivalSeconds < second.departureSeconds) continue;
        results.push({
          from_stop_id: fromStopId,
          transfer_stop_id: first.to_stop_id,
          to_stop_id: toStopId,
          firstLeg: first,
          secondLeg: second,
          transferWaitSeconds: wait,
          departureSeconds: first.departureSeconds,
          arrivalSeconds: second.arrivalSeconds,
          totalSeconds: second.arrivalSeconds - first.departureSeconds
        });
      }
    }
    return results.sort((a, b) => a.arrivalSeconds - b.arrivalSeconds || a.totalSeconds - b.totalSeconds);
  }

  // Compute a journey's clock-time feasibility, without assuming that
  // straight-line stop distances are actual walking routes.
  function assessMissionArrival(arrivalSeconds, missionStartSeconds, approachSeconds, marginSeconds) {
    if (![arrivalSeconds, missionStartSeconds, approachSeconds, marginSeconds].every(Number.isFinite) ||
        approachSeconds < 0 || marginSeconds < 0) {
      return { feasible: false, status: 'donnees_insuffisantes', transportConfirmed: false };
    }
    const arrivalAtAddressSeconds = arrivalSeconds + approachSeconds;
    const advanceSeconds = missionStartSeconds - arrivalAtAddressSeconds;
    return {
      feasible: advanceSeconds >= marginSeconds,
      status: advanceSeconds >= marginSeconds ? 'horaire_theorique_compatible' : 'horaire_incompatible',
      arrivalAtAddressSeconds,
      advanceSeconds,
      transportConfirmed: false
    };
  }

  /**
   * Assess a scheduled bus arrival using a provider-verified final walking leg.
   * This is a timetable-only compatibility check, never a realtime confirmation.
   */
  function assessVerifiedMissionApproach(arrivalSeconds, missionStartSeconds,
    walkingRoute, stopCoordinates, missionCoordinates, marginSeconds = 300) {
    const walkingSeconds = verifiedWalkingSeconds(walkingRoute, stopCoordinates, missionCoordinates);
    if (walkingSeconds === null) {
      return { feasible: false, status: 'approche_pietonne_non_verifiee',
        transportConfirmed: false };
    }
    const result = assessMissionArrival(arrivalSeconds, missionStartSeconds,
      walkingSeconds, marginSeconds);
    return { ...result, walkingVerified: true, walkingSeconds, transportConfirmed: false };
  }

  /**
   * Check both walking legs of a scheduled bus trip. No realtime confirmation.
   * All coordinates use [longitude, latitude] and times are GTFS seconds.
   */
  function assessVerifiedBusConnection(missionEndSeconds, departureSeconds,
    arrivalSeconds, nextMissionSeconds, firstWalk, firstFrom, firstStop,
    lastWalk, lastStop, lastTo, marginSeconds = 300) {
    const outboundSeconds = verifiedWalkingSeconds(firstWalk, firstFrom, firstStop);
    const inboundSeconds = verifiedWalkingSeconds(lastWalk, lastStop, lastTo);
    if (outboundSeconds === null || inboundSeconds === null) {
      return { feasible: false, status: 'marches_non_verifiees',
        transportConfirmed: false };
    }
    if (![missionEndSeconds, departureSeconds, arrivalSeconds,
      nextMissionSeconds, marginSeconds].every(Number.isFinite) ||
      marginSeconds < 0 || departureSeconds < missionEndSeconds ||
      arrivalSeconds < departureSeconds) {
      return { feasible: false, status: 'donnees_insuffisantes',
        transportConfirmed: false };
    }
    const arrivalAtFirstStopSeconds = missionEndSeconds + outboundSeconds;
    const arrivalAtNextMissionSeconds = arrivalSeconds + inboundSeconds;
    const feasible = arrivalAtFirstStopSeconds <= departureSeconds &&
      arrivalAtNextMissionSeconds + marginSeconds <= nextMissionSeconds;
    return { feasible, status: feasible ? 'horaire_theorique_compatible' : 'horaire_incompatible',
      firstWalkSeconds: outboundSeconds, lastWalkSeconds: inboundSeconds,
      arrivalAtFirstStopSeconds, arrivalAtNextMissionSeconds,
      advanceSeconds: nextMissionSeconds - arrivalAtNextMissionSeconds,
      transportConfirmed: false };
  }

  /**
   * Evaluate a date-scoped SIBRA candidate using its two verified walking legs.
   * This remains a scheduled, not real-time, feasibility assessment.
   */
  function assessScheduledSibraJourney(journey, missionEndSeconds, nextMissionSeconds,
    missionFrom, missionTo, firstWalk, lastWalk, marginSeconds = 300) {
    const origin = journey && journey.originStop;
    const destination = journey && journey.destinationStop;
    if (!origin || !destination ||
        ![origin.latitude, origin.longitude, destination.latitude, destination.longitude].every(Number.isFinite) ||
        !Number.isFinite(journey.departureSeconds) || !Number.isFinite(journey.arrivalSeconds)) {
      return { feasible: false, status: 'donnees_insuffisantes', transportConfirmed: false };
    }
    return assessVerifiedBusConnection(missionEndSeconds, journey.departureSeconds,
      journey.arrivalSeconds, nextMissionSeconds, firstWalk, missionFrom,
      [origin.longitude, origin.latitude], lastWalk, [destination.longitude, destination.latitude],
      missionTo, marginSeconds);
  }

  /**
   * Adapt a GeoJSON LineString from a pedestrian routing service.
   * Caller supplies the service identity; this never confirms bus realtime.
   */
  function pedestrianRouteFromGeoJSON(feature, provider) {
    const geometry = feature && feature.geometry;
    const properties = feature && feature.properties;
    const duration = properties && typeof properties.duration === 'number' ? properties.duration : NaN;
    const distance = properties && typeof properties.distance === 'number' ? properties.distance : NaN;
    if (typeof provider !== 'string' || !provider.trim() ||
        !geometry || geometry.type !== 'LineString' ||
        !Array.isArray(geometry.coordinates) || geometry.coordinates.length < 2 ||
        !geometry.coordinates.every(p => Array.isArray(p) && p.length >= 2 &&
          validCoordinate(Number(p[1]), Number(p[0]))) ||
        !Number.isFinite(duration) || duration < 0 ||
        !Number.isFinite(distance) || distance < 0) return null;
    return { status: 'VERIFIE_PIETON', provider: provider.trim(),
      duration_seconds: duration, distance_meters: distance,
      geometry: geometry.coordinates };
  }

  /**
   * Convert an OSRM foot-profile route to the same verified walking format.
   * The caller must configure a genuinely pedestrian routing service; a car
   * profile must never be passed as a walking route.
   */
  function pedestrianRouteFromOSRM(response, profile = 'foot') {
    if (profile !== 'foot' || !response || response.code !== 'Ok' ||
        !Array.isArray(response.routes) || !response.routes.length) return null;
    const route = response.routes[0];
    if (!route || !route.geometry || route.geometry.type !== 'LineString') return null;
    return pedestrianRouteFromGeoJSON({
      geometry: route.geometry,
      properties: { duration: route.duration, distance: route.distance }
    }, 'OSRM-foot');
  }

  /**
   * Request a walking route from an explicitly configured OSRM foot service.
   * No default public driving endpoint: an absent/invalid configuration fails closed.
   * Network errors, missing geometry and non-pedestrian profiles remain unverified.
   */
  async function requestPedestrianOSRM(from, to, fetchImpl, serviceBaseUrl) {
    if (!Array.isArray(from) || !Array.isArray(to) ||
        ![from, to].every(p => p.length === 2 &&
          validCoordinate(Number(p[1]), Number(p[0]))) ||
        typeof fetchImpl !== 'function' ||
        typeof serviceBaseUrl !== 'string' ||
        !/^https:\/\//.test(serviceBaseUrl)) return null;
    let endpoint;
    try {
      const base = new URL(serviceBaseUrl);
      if (base.username || base.password || base.search || base.hash ||
          !base.pathname.replace(/\/$/, '').endsWith('/route/v1/foot') ||
          base.protocol !== 'https:' || !base.hostname) return null;
      const path = base.pathname.replace(/\/$/, '') + '/' +
        from.map(Number).join(',') + ';' + to.map(Number).join(',');
      endpoint = new URL(base.origin + path);
      endpoint.searchParams.set('overview', 'full');
      endpoint.searchParams.set('geometries', 'geojson');
    } catch (_) { return null; }
    try {
      const response = await fetchImpl(endpoint.toString());
      if (!response || !response.ok || typeof response.json !== 'function') return null;
      const data = await response.json();
      const route = pedestrianRouteFromOSRM(data, 'foot');
      return route && verifiedWalkingSeconds(route, from, to) !== null ? route : null;
    } catch (_) { return null; }
  }

  /**
   * A pedestrian leg is usable only when a route provider explicitly verified
   * a walkable itinerary. Geodesic distance alone never satisfies this check.
   */
  function verifiedWalkingSeconds(route, expectedFrom, expectedTo) {
    if (!route || route.status !== 'VERIFIE_PIETON' ||
        typeof route.provider !== 'string' || !route.provider.trim() ||
        !Number.isFinite(route.duration_seconds) || route.duration_seconds < 0 ||
        !Number.isFinite(route.distance_meters) || route.distance_meters < 0 ||
        !Array.isArray(route.geometry) || route.geometry.length < 2 ||
        !route.geometry.every(p => Array.isArray(p) && p.length >= 2 &&
          validCoordinate(Number(p[1]), Number(p[0]))) ||
        !Array.isArray(expectedFrom) || !Array.isArray(expectedTo) ||
        ![expectedFrom, expectedTo].every(p => p.length >= 2 &&
          validCoordinate(Number(p[1]), Number(p[0])))) return null;

    const first = route.geometry[0];
    const last = route.geometry[route.geometry.length - 1];
    const originGap = distanceKm(
      { lat: Number(first[1]), lon: Number(first[0]) },
      { lat: Number(expectedFrom[1]), lon: Number(expectedFrom[0]) });
    const destinationGap = distanceKm(
      { lat: Number(last[1]), lon: Number(last[0]) },
      { lat: Number(expectedTo[1]), lon: Number(expectedTo[0]) });
    // 50 metres tolerance for map matching. Does not certify route freshness.
    if (originGap === null || destinationGap === null ||
        originGap > 0.05 || destinationGap > 0.05) return null;
    return route.duration_seconds;
  }

  /**
   * Parse GTFS CSV records, including quoted commas, CRLF and escaped quotes.
   * A UTF-8 BOM is accepted. Malformed unclosed quotes are rejected.
   */
  function parseGtfsCsv(csv) {
    if (typeof csv !== 'string') return null;
    const input = csv.charCodeAt(0) === 0xFEFF ? csv.slice(1) : csv;
    const rows = [];
    let row = [], field = '', quoted = false, closedQuote = false;
    for (let i = 0; i < input.length; i++) {
      const c = input[i];
      if (quoted) {
        if (c === '"' && input[i + 1] === '"') { field += '"'; i++; }
        else if (c === '"') { quoted = false; closedQuote = true; }
        else field += c;
      } else if (c === '"' && field === '' && !closedQuote) {
        quoted = true;
      } else if (c === ',') {
        row.push(field); field = ''; closedQuote = false;
      } else if (c === '\n' || c === '\r') {
        if (c === '\r' && input[i + 1] === '\n') i++;
        row.push(field); field = ''; closedQuote = false;
        if (row.some(value => value !== '')) rows.push(row);
        row = [];
      } else {
        if (closedQuote) return null;
        field += c;
      }
    }
    if (quoted) return null;
    row.push(field);
    if (row.some(value => value !== '')) rows.push(row);
    if (!rows.length) return [];
    const headers = rows.shift();
    if (!headers.length || headers.some(h => !h || headers.indexOf(h) !== headers.lastIndexOf(h))) return null;
    return rows.map(values => {
      const obj = {};
      headers.forEach((key, i) => { obj[key] = values[i] === undefined ? '' : values[i]; });
      return obj;
    });
  }

  /**
   * Validate that the minimal GTFS tables can be joined without silently
   * inventing stops, trips or operating dates. This is structural validation,
   * not a claim that transport is running in real time.
   */
  // 05/12/2026 : validateGtfsTables() balaie l'intégralité de stop_times (cf. note au-dessus de directRides) et
  // était refaite à l'identique à chaque appel de datedInterurbanRides(), soit jusqu'à 16 fois pour un seul clic
  // sur « Tous les horaires » — mémoïsée par référence (les tables d'un même flux chargé sont réutilisées telles
  // quelles, cf. feed.dayScheduleTables) pour n'être calculée qu'une fois par flux.
  const _validateGtfsTablesCache = typeof WeakMap === 'function' ? new WeakMap() : null;
  function validateGtfsTables(tables) {
    if (_validateGtfsTablesCache && tables && _validateGtfsTablesCache.has(tables)) return _validateGtfsTablesCache.get(tables);
    const result = validateGtfsTablesUncached(tables);
    if (_validateGtfsTablesCache && tables) _validateGtfsTablesCache.set(tables, result);
    return result;
  }
  function validateGtfsTablesUncached(tables) {
    const required = ['stops', 'trips', 'stop_times', 'calendar', 'calendar_dates'];
    if (!tables || required.some(key => !Array.isArray(tables[key]))) {
      return { valid: false, errors: ['Tables GTFS manquantes ou non chargees'] };
    }
    const errors = [];
    const stopIds = new Set(tables.stops.map(r => r && r.stop_id).filter(Boolean));
    const tripIds = new Set(tables.trips.map(r => r && r.trip_id).filter(Boolean));
    if (!stopIds.size) errors.push('Aucun arret');
    if (!tripIds.size) errors.push('Aucune course');
    if (!tables.stop_times.length) errors.push('Aucun horaire');
    for (const row of tables.stop_times) {
      if (!row || !tripIds.has(row.trip_id) || !stopIds.has(row.stop_id) ||
          !Number.isFinite(Number(row.stop_sequence)) ||
          parseGtfsTime(String(row.arrival_time || '')) === null ||
          parseGtfsTime(String(row.departure_time || '')) === null) {
        errors.push('Horaire GTFS invalide ou reference inconnue');
        break;
      }
    }
    const serviceIds = new Set([
      ...tables.calendar.map(r => r && r.service_id),
      ...tables.calendar_dates.map(r => r && r.service_id)
    ].filter(Boolean));
    if (!serviceIds.size) errors.push('Aucun service calendrier');
    if (tables.trips.some(r => !r || !serviceIds.has(r.service_id))) {
      errors.push('Course sans service calendrier connu');
    }
    return { valid: errors.length === 0, errors };
  }

  // Rank return options by earliest arrival, only when the approach is verified.
  function rankSafeReturns(options, endSeconds, marginSeconds = 300) {
    if (!Array.isArray(options) || !Number.isFinite(endSeconds)) return [];
    return options.filter(o => o && Number.isFinite(o.departureSeconds) &&
      Number.isFinite(o.arrivalSeconds) && o.arrivalSeconds >= o.departureSeconds)
      .map(o => {
        const walk = o.walkToStopSeconds;
        const safe = Number.isFinite(walk) && walk >= 0 &&
          endSeconds + walk + marginSeconds <= o.departureSeconds;
        return { ...o, feasible: safe, transportConfirmed: false };
      }).sort((a, b) => Number(b.feasible) - Number(a.feasible) ||
        a.arrivalSeconds - b.arrivalSeconds || a.departureSeconds - b.departureSeconds);
  }

  // Join a dated interurban bus with a dated local bus at a shared hub.
  // A transfer without a verified walking route is never feasible.
  function assessInterurbanLocalTransfer(interurban, local, walkingRoute,
    interurbanStop, localStop, minimumTransferSeconds = 300) {
    if (!interurban || !local ||
        ![interurban.departureSeconds, interurban.arrivalSeconds,
          local.departureSeconds, local.arrivalSeconds].every(Number.isFinite) ||
        interurban.arrivalSeconds < interurban.departureSeconds ||
        local.arrivalSeconds < local.departureSeconds ||
        !Number.isFinite(minimumTransferSeconds) || minimumTransferSeconds < 0) {
      return { feasible: false, status: 'donnees_insuffisantes', transportConfirmed: false };
    }
    const walkingSeconds = verifiedWalkingSeconds(walkingRoute, interurbanStop, localStop);
    if (walkingSeconds === null) {
      return { feasible: false, status: 'correspondance_pietonne_non_verifiee',
        transportConfirmed: false };
    }
    const availableSeconds = local.departureSeconds - interurban.arrivalSeconds;
    const feasible = availableSeconds >= walkingSeconds + minimumTransferSeconds;
    return { feasible, status: feasible ? 'correspondance_theorique_compatible' :
      'correspondance_trop_courte', walkingSeconds, availableSeconds,
      transportConfirmed: false };
  }

  // Enumerate interurban -> local bus combinations, without inventing a transfer.
  // Every connection requires a provider-verified pedestrian route between stops.
  function combineInterurbanLocal(interurbanTrips, localTrips, getWalkingRoute,
    interurbanStop, localStop, minimumTransferSeconds = 300) {
    if (!Array.isArray(interurbanTrips) || !Array.isArray(localTrips) ||
        typeof getWalkingRoute !== 'function') return [];
    const results = [];
    for (const interurban of interurbanTrips) {
      for (const local of localTrips) {
        const walk = getWalkingRoute(interurban, local);
        const check = assessInterurbanLocalTransfer(interurban, local, walk,
          interurbanStop, localStop, minimumTransferSeconds);
        if (!check.feasible) continue;
        results.push({ interurban, local, transfer: check,
          departureSeconds: interurban.departureSeconds,
          arrivalSeconds: local.arrivalSeconds, transportConfirmed: false });
      }
    }
    return results.sort((a, b) => a.arrivalSeconds - b.arrivalSeconds ||
      a.departureSeconds - b.departureSeconds);
  }

  // Extract date-specific trips for a named interurban route from validated GTFS.
  // This requires explicit route and stop IDs from an official imported feed.
  function datedInterurbanRides(tables, serviceDate, routeId, boardingStopId,
    arrivalStopId, notBeforeSeconds = 0) {
    if (!gtfsDateParts(serviceDate) || !tables ||
        typeof routeId !== 'string' || !routeId ||
        typeof boardingStopId !== 'string' || !boardingStopId ||
        typeof arrivalStopId !== 'string' || !arrivalStopId ||
        !Number.isFinite(notBeforeSeconds) || notBeforeSeconds < 0 ||
        !validateGtfsTables(tables).valid ||
        !tables.stops.some(s => s && s.stop_id === boardingStopId) ||
        !tables.stops.some(s => s && s.stop_id === arrivalStopId)) return [];
    const active = activeServiceIds(tables.calendar, tables.calendar_dates, serviceDate);
    const routeTrips = tables.trips.filter(t => t && String(t.route_id) === routeId);
    const ids = activeTripIdsForDate(routeTrips, active);
    return directRides(tables.stop_times, boardingStopId, arrivalStopId,
      notBeforeSeconds, ids).map(ride => ({ ...ride, routeId, serviceDate,
        transportConfirmed: false }));
  }

  // Validate the walk from the completed mission to the interurban stop.
  // An unverified pedestrian route cannot establish a feasible departure.
  function assessInterurbanBoarding(missionEndSeconds, interurban, walkingRoute,
    missionEndCoordinates, interurbanStopCoordinates, boardingMarginSeconds = 300) {
    const walkingSeconds = verifiedWalkingSeconds(walkingRoute,
      missionEndCoordinates, interurbanStopCoordinates);
    if (walkingSeconds === null) {
      return { feasible: false, status: 'marche_vers_car_non_verifiee',
        transportConfirmed: false };
    }
    if (!interurban || !Number.isFinite(missionEndSeconds) ||
        !Number.isFinite(interurban.departureSeconds) ||
        !Number.isFinite(boardingMarginSeconds) || boardingMarginSeconds < 0) {
      return { feasible: false, status: 'donnees_insuffisantes',
        transportConfirmed: false };
    }
    const arrivalAtStopSeconds = missionEndSeconds + walkingSeconds;
    const feasible = arrivalAtStopSeconds + boardingMarginSeconds <= interurban.departureSeconds;
    return { feasible, status: feasible ? 'embarquement_theorique_compatible' :
      'depart_car_inaccessible', walkingSeconds, arrivalAtStopSeconds,
      waitingSeconds: interurban.departureSeconds - arrivalAtStopSeconds,
      transportConfirmed: false };
  }

  // Combine only services explicitly tied to the same valid operating date.
  // Never connect a Y51 run from one day to a SIBRA run from another day.
  function combineDatedInterurbanLocal(interurbanTrips, localTrips, getWalkingRoute,
    interurbanStop, localStop, serviceDate, minimumTransferSeconds = 300) {
    if (!gtfsDateParts(serviceDate) ||
        !Array.isArray(interurbanTrips) || !Array.isArray(localTrips)) return [];
    const datedInterurban = interurbanTrips.filter(t =>
      t && t.serviceDate === serviceDate);
    const datedLocal = localTrips.filter(t =>
      t && t.serviceDate === serviceDate);
    return combineInterurbanLocal(datedInterurban, datedLocal, getWalkingRoute,
      interurbanStop, localStop, minimumTransferSeconds);
  }

  // Evaluate a full mission -> interurban -> local chain with three independently
  // verified pedestrian legs. Dates and operating status are caller supplied.
  function assessDatedInterurbanLocalReturn(missionEndSeconds, interurban, local,
    firstWalk, missionEndCoordinates, interurbanBoardingStop,
    transferWalk, interurbanArrivalStop, localBoardingStop,
    finalWalk, localArrivalStop, destinationCoordinates,
    serviceDate, boardingMarginSeconds = 300, transferMarginSeconds = 300) {
    if (!gtfsDateParts(serviceDate) || !interurban || !local ||
        interurban.serviceDate !== serviceDate || local.serviceDate !== serviceDate ||
        ![interurban.departureSeconds, interurban.arrivalSeconds,
          local.departureSeconds, local.arrivalSeconds].every(Number.isFinite) ||
        interurban.arrivalSeconds < interurban.departureSeconds ||
        local.arrivalSeconds < local.departureSeconds) {
      return { feasible: false, status: 'services_dates_invalides',
        transportConfirmed: false };
    }
    const boarding = assessInterurbanBoarding(missionEndSeconds, interurban,
      firstWalk, missionEndCoordinates, interurbanBoardingStop, boardingMarginSeconds);
    if (!boarding.feasible) {
      return { feasible: false, status: boarding.status, boarding,
        transportConfirmed: false };
    }
    const transfer = assessInterurbanLocalTransfer(interurban, local, transferWalk,
      interurbanArrivalStop, localBoardingStop, transferMarginSeconds);
    if (!transfer.feasible) {
      return { feasible: false, status: transfer.status, boarding, transfer,
        transportConfirmed: false };
    }
    const finalWalkSeconds = verifiedWalkingSeconds(finalWalk,
      localArrivalStop, destinationCoordinates);
    if (finalWalkSeconds === null) {
      return { feasible: false, status: 'marche_finale_non_verifiee', boarding,
        transfer, transportConfirmed: false };
    }
    return { feasible: true, status: 'chaine_theorique_compatible',
      boarding, transfer, finalWalkSeconds,
      arrivalAtDestinationSeconds: local.arrivalSeconds + finalWalkSeconds,
      transportConfirmed: false };
  }

  return Object.freeze({ validCoordinate, distanceKm, nearbyStops, gtfsDateParts, activeServiceIds, activeTripIdsForDate, parseGtfsTime, departuresAtStop, directRides, oneTransferJourneys, assessMissionArrival, assessVerifiedMissionApproach, assessVerifiedBusConnection, assessScheduledSibraJourney, rankSafeReturns, datedInterurbanRides, assessInterurbanLocalTransfer, assessInterurbanBoarding, combineInterurbanLocal, combineDatedInterurbanLocal, assessDatedInterurbanLocalReturn, verifiedWalkingSeconds, pedestrianRouteFromGeoJSON, pedestrianRouteFromOSRM, requestPedestrianOSRM, parseGtfsCsv, validateGtfsTables });
});
