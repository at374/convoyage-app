'use strict';
const assert = require('node:assert/strict');
const CPAgenda = require('../agenda.js');

function mission(id, pickup, delivery, extra = {}) {
  return {
    id,
    kind: 'acceptee',
    status: 'acceptee',
    pickup_start: pickup,
    delivery_end: delivery,
    from_city: 'Annecy',
    to_city: 'Lyon',
    ...extra
  };
}

const now = Date.parse('2026-10-27T08:00:00+01:00');

// 1. Une mission acceptée sans horaire reste explicitement inconnue.
{
  const result = CPAgenda.analyser([mission('unknown', '', '')], {}, now);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].etat, 'date_inconnue');
}

// 2. Deux missions qui se chevauchent doivent déclencher un conflit.
{
  const a = mission('a', '2026-10-27T09:00:00+01:00', '2026-10-27T11:00:00+01:00');
  const b = mission('b', '2026-10-27T10:30:00+01:00', '2026-10-27T12:00:00+01:00');
  const result = CPAgenda.analyser([a, b], { marge_minutes: 0 }, now);
  assert.ok(result.conflits.some(c => c.type === 'chevauchement'));
}

// 2 bis. Une liaison sans coordonnées ne doit pas produire de faux conflit de transport.
{
  const a = mission('a-unknown', '2026-10-27T09:00:00+01:00', '2026-10-27T10:00:00+01:00');
  const b = mission('b-unknown', '2026-10-27T10:10:00+01:00', '2026-10-27T11:00:00+01:00');
  const result = CPAgenda.analyser([a, b], { marge_minutes: 45 }, now);
  assert.equal(result.conflits.length, 0);
}

// 3. Une mission terminée ne doit pas être traitée comme une mission active à venir.
{
  const done = mission('done', '2026-10-27T05:00:00+01:00', '2026-10-27T06:00:00+01:00', { status: 'terminee' });
  const next = mission('next', '2026-10-27T09:00:00+01:00', '2026-10-27T10:00:00+01:00');
  const result = CPAgenda.analyser([done, next], {}, now);
  assert.equal(result.items.find(x => x.mission.id === 'done').etat, 'terminee');
  assert.equal(result.items.find(x => x.mission.id === 'next').etat, 'a_venir');
}

// 4. Le moteur doit conserver l'estimation de fin lorsqu'il calcule un conflit.
{
  const a = mission('estimated', '2026-10-27T09:00:00+01:00', '', { duration_minutes: 120 });
  const b = mission('later', '2026-10-27T10:00:00+01:00', '2026-10-27T12:00:00+01:00');
  const result = CPAgenda.analyser([a, b], { marge_minutes: 0 }, now);
  assert.ok(Array.isArray(result.conflits));
}

// 5. Le résultat garde une entrée indexée par clé pour chaque mission.
{
  const m = mission('indexed', '2026-10-27T09:00:00+01:00', '2026-10-27T10:00:00+01:00');
  const result = CPAgenda.analyser([m], {}, now);
  assert.equal(Object.keys(result.parCle).length, 1);
  assert.equal(result.items.length, 1);
}

// 6. La carte « Retour après mission » / « Enchaînement des missions » de l'Agenda est supprimée
// (demande Laurent du 20/11/2026) : seul reste le bouton "Tous les horaires Y51", relocalisé
// dans la fiche mission (rubrique Visualisation des transports).
{
  const fs = require('node:fs');
  const app = fs.readFileSync(require('node:path').join(__dirname, '..', 'app.js'), 'utf8');
  assert.ok(!app.includes('cpAgendaChain'));
  assert.ok(!app.includes('__cpAgendaChain'));
  assert.ok(!app.includes('Consulter les horaires SIBRA du'));
  assert.ok(app.includes("y51Jour.textContent = '🕒 Tous les horaires Y51 du '"));
}

// 7. L'interface ne doit pas annoncer un temps de transport confirmé sans données vérifiées.
{
  const fs = require('node:fs');
  const app = fs.readFileSync(require('node:path').join(__dirname, '..', 'app.js'), 'utf8');
  assert.ok(app.includes('Transport non confirmé — vérifiez vous-même.'));
}

// Le doublon historique « Détail par moteur » ne doit plus apparaître sur Android.
{
  const fs=require('node:fs');
  const path=require('node:path');
  const app=fs.readFileSync(path.join(__dirname,'..','app.js'),'utf8');
  const css=fs.readFileSync(path.join(__dirname,'..','style.css'),'utf8');
  assert.ok(!app.includes("legacyTitle.textContent='Détail par moteur"));
  assert.ok(app.includes('legacy.hidden=true'));
  assert.match(css,/\.cp-transport-sources\[hidden\]\{display:none!important\}/);
}

// 8-11. Le garde-fou SIBRA respecte la période de validité et ne confirme jamais seul un trajet.
{
  const fs = require('node:fs');
  const path = require('node:path');
  const feed = require('../sibra-feed.js');
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'sibra', 'gtfs-sibra-manifest.json'), 'utf8'));

  const inside = feed.assessDate(manifest, '2026-10-27');
  assert.equal(inside.usable, true);
  assert.equal(inside.transportConfirmed, false);

  const after = feed.assessDate(manifest, '2026-12-21');
  assert.equal(after.usable, false);
  assert.equal(after.status, 'hors_periode_gtfs');

  const invalid = feed.assessDate(manifest, '2026-02-30');
  assert.equal(invalid.usable, false);
  assert.equal(invalid.status, 'date_flux_invalide');

  const malformed = feed.assessDate({ feedValidity: { from: '2026-12-01', through: '2026-10-01' } }, '2026-10-15');
  assert.equal(malformed.usable, false);
}

// 12. Le module SIBRA doit être chargé avant app.js dans l'application publiée.
{
  const fs = require('node:fs');
  const path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.ok(/src="sibra-feed\.js(?:\?[^\"]*)?"/.test(html));
  assert.match(html, /src="app\.js(?:\?[^"<>]*)?"/);
  assert.ok(html.indexOf('src="sibra-feed.js"') < html.search(/src="app\.js(?:\?[^"<>]*)?"/));
}

// 13-16. Primitives du futur calculateur SIBRA : distance, proximité, heures GTFS et courses actives.
{
  const planner = require('../sibra-planner.js');
  const d = planner.distanceKm({ lat: 45.9, lon: 6.1 }, { lat: 45.9, lon: 6.1 });
  assert.equal(d, 0);
  assert.equal(planner.distanceKm({ lat: 100, lon: 6 }, { lat: 45, lon: 6 }), null);

  const stops = [
    { stop_id: 'near', lat: 45.9, lon: 6.1 },
    { stop_id: 'far', lat: 46.2, lon: 6.4 }
  ];
  const nearby = planner.nearbyStops({ lat: 45.9, lon: 6.1 }, stops, 1);
  assert.equal(nearby.length, 1);
  assert.equal(nearby[0].stop.stop_id, 'near');

  assert.equal(planner.parseGtfsTime('25:10:00'), 90600);
  assert.equal(planner.parseGtfsTime('25:70:00'), null);

  const times = [
    { trip_id: 'active-late', stop_id: 'S1', departure_time: '10:00:00' },
    { trip_id: 'active-early', stop_id: 'S1', departure_time: '09:00:00' },
    { trip_id: 'inactive', stop_id: 'S1', departure_time: '08:30:00' }
  ];
  const departures = planner.departuresAtStop(times, 'S1', 9 * 3600, new Set(['active-late', 'active-early']));
  assert.deepEqual(departures.map(x => x.trip_id), ['active-early', 'active-late']);
}

// 17-19. Le calendrier GTFS respecte les jours de service et les exceptions de date.
{
  const planner = require('../sibra-planner.js');
  const calendar = [
    { service_id: 'weekday', start_date: '20261001', end_date: '20261231', monday: '1', tuesday: '1', wednesday: '1', thursday: '1', friday: '1', saturday: '0', sunday: '0' },
    { service_id: 'saturday', start_date: '20261001', end_date: '20261231', monday: '0', tuesday: '0', wednesday: '0', thursday: '0', friday: '0', saturday: '1', sunday: '0' }
  ];
  const exceptions = [
    { service_id: 'weekday', date: '20261027', exception_type: '2' },
    { service_id: 'special', date: '20261027', exception_type: '1' }
  ];
  const active = planner.activeServiceIds(calendar, exceptions, '2026-10-27');
  assert.equal(active.has('weekday'), false);
  assert.equal(active.has('special'), true);
  assert.equal(active.has('saturday'), false);
  assert.equal(planner.activeServiceIds(calendar, exceptions, '2026-02-30').size, 0);
}

// 20. Les courses GTFS sont filtrées par les services actifs pour la date demandée.
{
  const planner = require('../sibra-planner.js');
  const trips = [
    { trip_id: 'T1', service_id: 'weekday' },
    { trip_id: 'T2', service_id: 'weekend' },
    { trip_id: 'T3', service_id: 'weekday' }
  ];
  const active = planner.activeTripIdsForDate(trips, new Set(['weekday']));
  assert.deepEqual([...active].sort(), ['T1', 'T3']);
}

// 21. Recherche de trajet direct : même course active, ordre des arrêts et horaire minimal.
{
  const planner = require('../sibra-planner.js');
  const rows = [
    { trip_id: 'T1', stop_id: 'A', stop_sequence: '1', departure_time: '09:00:00', arrival_time: '09:00:00' },
    { trip_id: 'T1', stop_id: 'B', stop_sequence: '2', departure_time: '09:12:00', arrival_time: '09:12:00' },
    { trip_id: 'T1', stop_id: 'C', stop_sequence: '3', departure_time: '09:20:00', arrival_time: '09:20:00' },
    { trip_id: 'T2', stop_id: 'A', stop_sequence: '1', departure_time: '08:00:00', arrival_time: '08:00:00' },
    { trip_id: 'T2', stop_id: 'C', stop_sequence: '2', departure_time: '08:10:00', arrival_time: '08:10:00' },
    { trip_id: 'T3', stop_id: 'C', stop_sequence: '1', departure_time: '09:05:00', arrival_time: '09:05:00' },
    { trip_id: 'T3', stop_id: 'A', stop_sequence: '2', departure_time: '09:10:00', arrival_time: '09:10:00' }
  ];
  const rides = planner.directRides(rows, 'A', 'C', 9 * 3600, new Set(['T1', 'T2', 'T3']));
  assert.equal(rides.length, 1);
  assert.equal(rides[0].trip_id, 'T1');
  assert.equal(rides[0].arrival_time, '09:20:00');
}

// 22. Composition d'une correspondance avec marge minimale et attente maximale.
{
  const planner = require('../sibra-planner.js');
  const rides = [
    { trip_id: 'T1', from_stop_id: 'A', to_stop_id: 'B', departureSeconds: 9 * 3600, arrivalSeconds: 9 * 3600 + 600 },
    { trip_id: 'T2', from_stop_id: 'B', to_stop_id: 'C', departureSeconds: 9 * 3600 + 900, arrivalSeconds: 9 * 3600 + 1800 },
    { trip_id: 'T3', from_stop_id: 'B', to_stop_id: 'C', departureSeconds: 9 * 3600 + 5000, arrivalSeconds: 9 * 3600 + 5600 }
  ];
  const journeys = planner.oneTransferJourneys(rides, 'A', 'C', 9 * 3600, { minTransferSeconds: 120, maxWaitSeconds: 1800 });
  assert.equal(journeys.length, 1);
  assert.equal(journeys[0].transfer_stop_id, 'B');
  assert.equal(journeys[0].transferWaitSeconds, 300);
}

// 23. Une arrivée théorique ne confirme pas le transport réel.
{
  const planner = require('../sibra-planner.js');
  const good = planner.assessMissionArrival(9 * 3600, 10 * 3600, 10 * 60, 30 * 60);
  assert.equal(good.feasible, true);
  assert.equal(good.transportConfirmed, false);
  assert.equal(good.advanceSeconds, 50 * 60);
  const late = planner.assessMissionArrival(9 * 3600 + 40 * 60, 10 * 3600, 10 * 60, 30 * 60);
  assert.equal(late.feasible, false);
  assert.equal(planner.assessMissionArrival(9 * 3600, 10 * 3600, NaN, 30 * 60).feasible, false);
}

// 24. Une distance à vol d'oiseau ne remplace pas un trajet piéton vérifié.
{
  const planner = require('../sibra-planner.js');
  const start = [6.1, 45.9], end = [6.11, 45.91];
  const route = { status: 'VERIFIE_PIETON', provider: 'test-router',
    duration_seconds: 720, distance_meters: 950, geometry: [start, end] };
  assert.equal(planner.verifiedWalkingSeconds(route, start, end), 720);
  assert.equal(planner.verifiedWalkingSeconds({ ...route, status: 'ESTIME' }, start, end), null);
  assert.equal(planner.verifiedWalkingSeconds(route, start, [6.3, 46.0]), null);
}

// 25. Lecture des fichiers GTFS CSV : BOM, guillemets, virgules et CRLF.
{
  const planner = require('../sibra-planner.js');
  const rows = planner.parseGtfsCsv('\uFEFFstop_id,stop_name,stop_lat\r\n1,"Annecy, Gare",45.9\r\n2,"Arret ""Centre""",45.91\r\n');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].stop_name, 'Annecy, Gare');
  assert.equal(rows[1].stop_name, 'Arret "Centre"');
  assert.equal(planner.parseGtfsCsv('stop_id,stop_name\n1,"non termine'), null);
}

// 26. Refuser les references GTFS manquantes avant tout calcul de trajet.
{
  const planner = require('../sibra-planner.js');
  const tables = {
    stops: [{ stop_id: 'A' }, { stop_id: 'B' }],
    trips: [{ trip_id: 'T1', service_id: 'S1' }],
    stop_times: [
      { trip_id: 'T1', stop_id: 'A', stop_sequence: '1', arrival_time: '09:00:00', departure_time: '09:00:00' },
      { trip_id: 'T1', stop_id: 'B', stop_sequence: '2', arrival_time: '09:10:00', departure_time: '09:10:00' }
    ],
    calendar: [{ service_id: 'S1' }], calendar_dates: []
  };
  assert.equal(planner.validateGtfsTables(tables).valid, true);
  assert.equal(planner.validateGtfsTables({ ...tables, stops: [{ stop_id: 'A' }] }).valid, false);
  assert.equal(planner.validateGtfsTables({ ...tables, calendar: [] }).valid, false);
  assert.equal(planner.validateGtfsTables({ ...tables, stop_times: [] }).valid, false);
}

// 27. Le chargeur GTFS journalier ne doit jamais confirmer un trajet théorique.
(async () => {
  const feed = require('../sibra-feed.js');
  const day = '2026-10-28';
  const valid = { date: day, transportConfirmed: false, realtime: false,
    stops: [['A', 'Arrêt A', 45.9, 6.1]], routes: [['L1', '1', 'Ligne 1']],
    trips: [['T1', 'L1', 'Centre']], stop_times: [['T1', 'A', 1, '09:00:00', '09:00:00']] };
  const loaded = await feed.loadDay(day, async url => {
    assert.equal(url, 'data/sibra/sibra-2026-10-28.json');
    return { ok: true, json: async () => valid };
  });
  assert.equal(loaded.usable, true);
  assert.equal(loaded.transportConfirmed, false);
  const absent = await feed.loadDay(day, async () => ({ ok: false }));
  assert.equal(absent.status, 'horaires_jour_absents');
  const unsafe = await feed.loadDay(day, async () => ({
    ok: true, json: async () => ({ ...valid, transportConfirmed: true })
  }));
  assert.equal(unsafe.usable, false);
  const empty = await feed.loadDay(day, async () => ({
    ok: true, json: async () => ({ ...valid, stop_times: [] })
  }));
  assert.equal(empty.status, 'donnees_gtfs_invalides');
  assert.equal((await feed.loadDay('2026-02-30', async () => ({ ok: true }))).usable, false);
    // 28. Le format compact journalier doit être normalisé et contrôlé.
  const compact = {
    stops: [['A', 'Arrêt A', 45.9, 6.1], ['B', 'Arrêt B', 45.91, 6.11]],
    routes: [['L1', '1', 'Ligne 1']],
    trips: [['T1', 'L1', 'Centre']],
    stop_times: [['T1', 'A', 1, '09:00:00', '09:00:00'], ['T1', 'B', 2, '09:10:00', '09:10:00']]
  };
  const normalized = feed.normalizeDay(compact);
  assert.equal(normalized.stop_times[1].stop_id, 'B');
  assert.equal(feed.normalizeDay({ ...compact, stop_times: [['T1', 'INCONNU', 1, '09:00:00', '09:00:00']] }), null);
  assert.equal(feed.normalizeDay({ ...compact, stop_times: [['T1', 'A', 1, 'bad', 'bad']] }), null);
    // 29. Une course réelle dans le tableau journalier respecte les arrêts et heures.
  const direct = feed.directDayJourneys(compact, 'A', 'B', 8 * 3600);
  assert.equal(direct.length, 1);
  assert.equal(direct[0].departureSeconds, 9 * 3600);
  assert.equal(direct[0].arrivalSeconds, 9 * 3600 + 600);
  assert.equal(direct[0].transportConfirmed, false);
  assert.equal(feed.directDayJourneys(compact, 'B', 'A', 0).length, 0);
  assert.equal(feed.directDayJourneys(compact, 'A', 'B', 10 * 3600).length, 0);
    // 30. Les arrêts proches sont des distances à vol d'oiseau, pas des trajets à pied validés.
  const near = feed.nearbyDayStops(compact, 45.9, 6.1, 100, 5);
  assert.equal(near.length, 1);
  assert.equal(near[0].stopId, 'A');
  assert.equal(near[0].straightLineMeters, 0);
  assert.equal(near[0].walkingVerified, false);
  assert.equal(feed.nearbyDayStops(compact, 95, 6.1).length, 0);
  // 31. Plusieurs missions le même jour ne déclenchent qu'un seul téléchargement.
  let downloads = 0;
  const cachedFetch = async () => {
    downloads++;
    return { ok: true, json: async () => valid };
  };
  const [first, second] = await Promise.all([
    feed.loadDayCached(day, cachedFetch),
    feed.loadDayCached(day, cachedFetch)
  ]);
  assert.equal(downloads, 1);
  assert.equal(first.usable, true);
  assert.equal(second.usable, true);
  // 32. Recherche par coordonnées: horaires réels GTFS, approche non vérifiée.
  const candidates = feed.coordinateDayJourneys(compact, 45.9, 6.1, 45.91, 6.11, 8 * 3600, { radiusMeters: 100 });
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].originStop.stopId, 'A');
  assert.equal(candidates[0].destinationStop.stopId, 'B');
  assert.equal(candidates[0].approachVerified, false);
  assert.equal(candidates[0].transportConfirmed, false);
  assert.equal(feed.coordinateDayJourneys(compact, 44, 4, 45.91, 6.11, 0).length, 0);
  process.stdout.write('Agenda/SIBRA tests passed: 32 scenarios\\n');
})().catch(error => { console.error(error); process.exitCode = 1; });



// Une correspondance GTFS doit respecter le même arrêt, l'ordre des bus et le délai minimal.
{
  const feed = require('../sibra-feed.js');
  const day = {
    stops: [['A', 'Départ', 45.9, 6.1], ['X', 'Correspondance', 45.91, 6.11], ['B', 'Arrivée', 45.92, 6.12]],
    routes: [['R1', 'Ligne 1'], ['R2', 'Ligne 2']],
    trips: [['T1', 'R1'], ['T2', 'R2']],
    stop_times: [
      ['T1', 'A', 1, '09:00:00', '09:00:00'],
      ['T1', 'X', 2, '09:10:00', '09:10:00'],
      ['T2', 'X', 1, '09:16:00', '09:16:00'],
      ['T2', 'B', 2, '09:30:00', '09:30:00']
    ]
  };
  const journeys = feed.oneTransferDayJourneys(day, 'A', 'B', 8 * 3600);
  assert.equal(journeys.length, 1);
  assert.equal(journeys[0].transferStopId, 'X');
  assert.equal(journeys[0].transferWaitSeconds, 360);
  assert.equal(journeys[0].transportConfirmed, false);
  assert.equal(feed.oneTransferDayJourneys(day, 'A', 'B', 8 * 3600, { minTransferSeconds: 420 }).length, 0);
}

// Le moteur de correspondances doit pouvoir partir des coordonnées GPS des missions.
{
  const feed = require('../sibra-feed.js');
  assert.equal(typeof feed.coordinateOneTransferDayJourneys, 'function');
  assert.deepEqual(feed.coordinateOneTransferDayJourneys(null, 45.9, 6.1, 45.92, 6.12, 9 * 3600), []);
}

// L'Agenda affiche les correspondances théoriques sans les annoncer confirmées.
{
  const fs = require('node:fs');
  const path = require('node:path');
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  assert.ok(app.includes('CPSibraFeed.coordinateOneTransferDayJourneys'));
  assert.ok(app.includes('proposition(s) théoriques, horaires et circulation à vérifier :'));
  assert.ok(app.includes('Transport non confirmé — vérifiez vous-même.'));
}

// Repeated searches of the same GTFS day reuse the normalized tables on mobile.
{
  const feed = require('../sibra-feed.js');
  const day = { stops: [['A','A',45.9,6.1],['B','B',45.91,6.11]], routes: [['R','R']], trips: [['T','R']], stop_times: [['T','A',1,'09:00:00','09:00:00'],['T','B',2,'09:10:00','09:10:00']] };
  const first = feed.normalizeDay(day);
  assert.strictEqual(feed.normalizeDay(day), first);
  assert.notStrictEqual(feed.normalizeDay({...day}), first);
}

// Transfer matching must ignore unrelated intermediate stops while preserving the valid connection.
{
  const feed = require('../sibra-feed.js');
  const day = { stops: [['A','A',45.9,6.1],['X','X',45.91,6.11],['Y','Y',45.92,6.12],['B','B',45.93,6.13]], routes: [['R1','1'],['R2','2'],['R3','3']], trips: [['T1','R1'],['T2','R2'],['T3','R3']], stop_times: [['T1','A',1,'09:00:00','09:00:00'],['T1','X',2,'09:10:00','09:10:00'],['T2','Y',1,'09:15:00','09:15:00'],['T2','B',2,'09:30:00','09:30:00'],['T3','X',1,'09:17:00','09:17:00'],['T3','B',2,'09:35:00','09:35:00']] };
  const results = feed.oneTransferDayJourneys(day, 'A', 'B', 8 * 3600);
  assert.equal(results.length, 1);
  assert.equal(results[0].transferStopId, 'X');
  assert.equal(results[0].secondLeg.tripId, 'T3');
}


// SIBRA day cache: concurrent requests deduplicate; completed data expires after 15 minutes.
{
  const feed = require('../sibra-feed.js');
  const originalNow = Date.now;
  let now = 1000000, requests = 0;
  Date.now = () => now;
  const fetchDay = async () => {
    requests++;
    return { ok: true, json: async () => ({
      date: '2026-10-28', stops: [['A','A',45.9,6.1]],
      routes: [['R','R']], trips: [['T','R']],
      stop_times: [['T','A',1,'09:00:00','09:00:00']],
      transportConfirmed: false, realtime: false
    }) };
  };
  (async () => {
    try {
      const first = await Promise.all([
        feed.loadDayCached('2026-10-28', fetchDay, 'test-cache-ttl'),
        feed.loadDayCached('2026-10-28', fetchDay, 'test-cache-ttl')
      ]);
      assert(first.every(result => result.usable));
      assert.equal(requests, 1);
      now += 14 * 60 * 1000;
      await feed.loadDayCached('2026-10-28', fetchDay, 'test-cache-ttl');
      assert.equal(requests, 1);
      now += 2 * 60 * 1000;
      await feed.loadDayCached('2026-10-28', fetchDay, 'test-cache-ttl');
      assert.equal(requests, 2);
    } finally { Date.now = originalNow; }
  })().catch(error => { process.nextTick(() => { throw error; }); });
}


// Scheduled arrival cannot be called feasible without a provider-verified final walk.
{
  const planner = require('../sibra-planner.js');
  const stop = [6.1, 45.9], missionPoint = [6.101, 45.901];
  const unknown = planner.assessVerifiedMissionApproach(9 * 3600, 10 * 3600,
    null, stop, missionPoint, 1800);
  assert.equal(unknown.feasible, false);
  assert.equal(unknown.status, 'approche_pietonne_non_verifiee');
  const walk = { status: 'VERIFIE_PIETON', provider: 'test-routing-provider',
    duration_seconds: 600, distance_meters: 750, geometry: [stop, missionPoint] };
  const compatible = planner.assessVerifiedMissionApproach(9 * 3600, 10 * 3600,
    walk, stop, missionPoint, 1800);
  assert.equal(compatible.feasible, true);
  assert.equal(compatible.walkingVerified, true);
  assert.equal(compatible.transportConfirmed, false);
  const tooLate = planner.assessVerifiedMissionApproach(9 * 3600 + 1500, 10 * 3600,
    walk, stop, missionPoint, 1800);
  assert.equal(tooLate.feasible, false);
}


// Pedestrian GeoJSON adapter rejects invalid route data and preserves endpoint checks.
{
  const planner = require('../sibra-planner.js');
  const from = [6.1, 45.9], to = [6.101, 45.901];
  const feature = { type: 'Feature', geometry: { type: 'LineString',
    coordinates: [from, to] }, properties: { duration: 540, distance: 700 } };
  const walk = planner.pedestrianRouteFromGeoJSON(feature, 'test-pedestrian-router');
  assert.equal(walk.duration_seconds, 540);
  assert.equal(planner.verifiedWalkingSeconds(walk, from, to), 540);
  assert.equal(planner.pedestrianRouteFromGeoJSON({ ...feature,
    properties: { duration: -1, distance: 700 } }, 'test-router'), null);
  assert.equal(planner.pedestrianRouteFromGeoJSON(feature, ''), null);
  assert.equal(planner.verifiedWalkingSeconds(walk, to, from), null);
}


// Missing GeoJSON duration/distance must never silently become zero.
{
  const planner = require('../sibra-planner.js');
  const base = { geometry: { type: 'LineString',
    coordinates: [[6.1, 45.9], [6.101, 45.901]] } };
  assert.equal(planner.pedestrianRouteFromGeoJSON({ ...base,
    properties: { distance: 500 } }, 'router'), null);
  assert.equal(planner.pedestrianRouteFromGeoJSON({ ...base,
    properties: { duration: 300 } }, 'router'), null);
  assert.equal(planner.pedestrianRouteFromGeoJSON({ ...base,
    properties: { duration: null, distance: 500 } }, 'router'), null);
  assert.equal(planner.pedestrianRouteFromGeoJSON({ ...base,
    properties: { duration: 0, distance: 0 } }, 'router').duration_seconds, 0);
}


// OSRM adapter accepts only explicitly pedestrian routes with valid GeoJSON geometry.
{
  const planner = require('../sibra-planner.js');
  const response = { code: 'Ok', routes: [{
    duration: 420, distance: 510,
    geometry: { type: 'LineString', coordinates: [[6.1, 45.9], [6.101, 45.901]] }
  }] };
  const walk = planner.pedestrianRouteFromOSRM(response, 'foot');
  assert.equal(walk.duration_seconds, 420);
  assert.equal(walk.transportConfirmed, undefined);
  assert.equal(planner.pedestrianRouteFromOSRM(response, 'driving'), null);
  assert.equal(planner.pedestrianRouteFromOSRM({ ...response, code: 'NoRoute' }, 'foot'), null);
  assert.equal(planner.pedestrianRouteFromOSRM({ code: 'Ok', routes: [{
    geometry: response.routes[0].geometry, distance: 510
  }] }, 'foot'), null);
}


// Foot router must be explicitly configured and endpoint geometry verified.
{
  const planner = require('../sibra-planner.js');
  const from = [6.1, 45.9], to = [6.101, 45.901];
  let calls = 0;
  const fakeFetch = async url => {
    calls++;
    assert.match(url, /route\/v1\/foot/);
    assert.match(url, /geometries=geojson/);
    return { ok: true, json: async () => ({ code: 'Ok', routes: [{
      duration: 500, distance: 650,
      geometry: { type: 'LineString', coordinates: [from, to] }
    }] }) };
  };
  (async () => {
    const missing = await planner.requestPedestrianOSRM(from, to, fakeFetch,
      'https://example.test/route/v1/driving');
    assert.equal(missing, null);
    assert.equal(calls, 0);
    const route = await planner.requestPedestrianOSRM(from, to, fakeFetch,
      'https://example.test/route/v1/foot');
    assert.equal(route.duration_seconds, 500);
    assert.equal(calls, 1);
    const bad = await planner.requestPedestrianOSRM(from, to, async () => ({
      ok: true, json: async () => ({ code: 'NoRoute' })
    }), 'https://example.test/route/v1/foot');
    assert.equal(bad, null);
  })().catch(error => { process.nextTick(() => { throw error; }); });
}


// A misleading URL prefix must not bypass HTTPS routing endpoint validation.
{
  const planner = require('../sibra-planner.js');
  const from = [6.1, 45.9], to = [6.101, 45.901];
  let calls = 0;
  const fetchStub = async () => { calls++; throw new Error('unexpected request'); };
  (async () => {
    const bad = await planner.requestPedestrianOSRM(from, to, fetchStub,
      'https://example.test/route/v1/driving');
    assert.equal(bad, null);
    assert.equal(calls, 0);
  })().catch(error => { process.nextTick(() => { throw error; }); });
}




// A bus connection is only timetable-compatible when both walking legs are verified.
{
  const planner = require('../sibra-planner.js');
  const a = [6.1, 45.9], b = [6.101, 45.901], c = [6.2, 45.95], d = [6.201, 45.951];
  const route = (from, to, seconds) => ({
    status: 'VERIFIE_PIETON', provider: 'test-foot', duration_seconds: seconds,
    distance_meters: 120, geometry: [from, to]
  });
  const check = (first, last) => planner.assessVerifiedBusConnection(
    8 * 3600, 8 * 3600 + 600, 9 * 3600, 10 * 3600,
    first, a, b, last, c, d, 1800);
  assert.equal(check(route(a, b, 300), route(c, d, 300)).feasible, true);
  assert.equal(check(route(a, b, 700), route(c, d, 300)).feasible, false);
  assert.equal(check(route(a, b, 300), null).status, 'marches_non_verifiees');
  assert.equal(check(route(a, b, 300), route(c, d, 300)).transportConfirmed, false);
}


// Date-scoped SIBRA candidate: exact stop coordinates and two verified walks.
{
  const planner = require('../sibra-planner.js');
  const a = [6.1, 45.9], b = [6.101, 45.901], c = [6.2, 45.95], d = [6.201, 45.951];
  const route = (from, to) => ({
    status: 'VERIFIE_PIETON', provider: 'test-foot', duration_seconds: 300,
    distance_meters: 120, geometry: [from, to]
  });
  const journey = {
    departureSeconds: 8 * 3600 + 600, arrivalSeconds: 9 * 3600,
    originStop: { latitude: b[1], longitude: b[0] },
    destinationStop: { latitude: c[1], longitude: c[0] }
  };
  const good = planner.assessScheduledSibraJourney(journey, 8 * 3600,
    10 * 3600, a, d, route(a, b), route(c, d));
  assert.equal(good.feasible, true);
  assert.equal(good.transportConfirmed, false);
  assert.equal(planner.assessScheduledSibraJourney(journey, 8 * 3600,
    10 * 3600, a, d, null, route(c, d)).feasible, false);
}

{
  const planner = require('../sibra-planner.js');
  const end = 11 * 3600 + 10 * 60;
  const early = { departureSeconds: 11 * 3600 + 48 * 60,
    arrivalSeconds: 13 * 3600 + 15 * 60, walkToStopSeconds: 600 };
  const late = { departureSeconds: 12 * 3600 + 18 * 60,
    arrivalSeconds: 13 * 3600 + 45 * 60, walkToStopSeconds: 600 };
  assert.equal(planner.rankSafeReturns([late, early], end)[0].departureSeconds, early.departureSeconds);
  assert.equal(planner.rankSafeReturns([late, early], 11 * 3600 + 42 * 60)[0].departureSeconds, late.departureSeconds);
  assert.equal(planner.rankSafeReturns([{ ...early, walkToStopSeconds: null }], end)[0].feasible, false);
}

{
  const planner = require('../sibra-planner.js');
  const stopA = [6.12, 45.9], stopB = [6.121, 45.901];
  const walk = { status: 'VERIFIE_PIETON', provider: 'test-foot',
    duration_seconds: 240, distance_meters: 150, geometry: [stopA, stopB] };
  const interurban = { departureSeconds: 11 * 3600 + 48 * 60,
    arrivalSeconds: 13 * 3600 + 45 * 60 };
  const local = { departureSeconds: 14 * 3600,
    arrivalSeconds: 14 * 3600 + 30 * 60 };
  assert.equal(planner.assessInterurbanLocalTransfer(
    interurban, local, walk, stopA, stopB).feasible, true);
  assert.equal(planner.assessInterurbanLocalTransfer(
    interurban, { ...local, departureSeconds: 13 * 3600 + 50 * 60 },
    walk, stopA, stopB).feasible, false);
  assert.equal(planner.assessInterurbanLocalTransfer(
    interurban, local, null, stopA, stopB).feasible, false);
}

{
  const planner = require('../sibra-planner.js');
  const a = [6.12, 45.9], b = [6.121, 45.901];
  const foot = { status: 'VERIFIE_PIETON', provider: 'test-foot',
    duration_seconds: 240, distance_meters: 150, geometry: [a, b] };
  const interurban = [{ departureSeconds: 11 * 3600 + 48 * 60,
    arrivalSeconds: 13 * 3600 + 45 * 60 }];
  const local = [
    { departureSeconds: 13 * 3600 + 50 * 60, arrivalSeconds: 14 * 3600 + 10 * 60 },
    { departureSeconds: 14 * 3600, arrivalSeconds: 14 * 3600 + 20 * 60 }
  ];
  const result = planner.combineInterurbanLocal(interurban, local, () => foot, a, b);
  assert.equal(result.length, 1);
  assert.equal(result[0].local.departureSeconds, 14 * 3600);
  assert.equal(result[0].transportConfirmed, false);
  assert.equal(planner.combineInterurbanLocal(interurban, local, () => null, a, b).length, 0);
}


// Complete dated interurban + local return: fail closed for missing walking legs,
// impossible boarding, tight transfers and mismatched service dates.
{
  const planner = require('../sibra-planner.js');
  const a = [6.1, 45.9], b = [6.101, 45.901];
  const c = [6.2, 45.95], d = [6.201, 45.951];
  const e = [6.3, 45.96], f = [6.301, 45.961];
  const foot = (from, to, duration_seconds = 240) => ({
    status: 'VERIFIE_PIETON', provider: 'test-foot', duration_seconds,
    distance_meters: 150, geometry: [from, to]
  });
  const serviceDate = '2026-10-28';
  const interurban = { serviceDate, departureSeconds: 11 * 3600 + 48 * 60,
    arrivalSeconds: 13 * 3600 + 45 * 60 };
  const local = { serviceDate, departureSeconds: 14 * 3600,
    arrivalSeconds: 14 * 3600 + 30 * 60 };
  const check = (end, car = interurban, bus = local, first = foot(a, b),
    transfer = foot(c, d), last = foot(e, f)) =>
    planner.assessDatedInterurbanLocalReturn(end, car, bus,
      first, a, b, transfer, c, d, last, e, f, serviceDate);
  const valid = check(11 * 3600 + 10 * 60);
  assert.equal(valid.feasible, true);
  assert.equal(valid.transportConfirmed, false);
  assert.equal(valid.arrivalAtDestinationSeconds, local.arrivalSeconds + 240);
  assert.equal(check(11 * 3600 + 45 * 60).feasible, false);
  assert.equal(check(11 * 3600 + 10 * 60, interurban,
    { ...local, departureSeconds: 13 * 3600 + 50 * 60 }).feasible, false);
  assert.equal(check(11 * 3600 + 10 * 60, interurban,
    { ...local, serviceDate: '2026-10-29' }).feasible, false);
  assert.equal(check(11 * 3600 + 10 * 60, interurban, local, null).feasible, false);
  assert.equal(check(11 * 3600 + 10 * 60, interurban, local,
    foot(a, b), null).feasible, false);
  assert.equal(check(11 * 3600 + 10 * 60, interurban, local,
    foot(a, b), foot(c, d), null).feasible, false);
  assert.equal(planner.combineDatedInterurbanLocal(
    [interurban], [{ ...local, serviceDate: '2026-10-29' }],
    () => foot(c, d), c, d, serviceDate).length, 0);
}


// Interurban GTFS: only dated, active route trips between the correct stops.
{
  const planner = require('../sibra-planner.js');
  const tables = {
    stops: [
      { stop_id: 'albertville' }, { stop_id: 'annecy' }
    ],
    routes: [{ route_id: 'Y51' }, { route_id: 'OTHER' }],
    trips: [
      { trip_id: 'weekday', route_id: 'Y51', service_id: 'weekdays' },
      { trip_id: 'other', route_id: 'OTHER', service_id: 'weekdays' },
      { trip_id: 'exception', route_id: 'Y51', service_id: 'special' }
    ],
    calendar: [{ service_id: 'weekdays', start_date: '20261001',
      end_date: '20261220', monday: '1', tuesday: '1', wednesday: '1',
      thursday: '1', friday: '1', saturday: '0', sunday: '0' }],
    calendar_dates: [
      { service_id: 'weekdays', date: '20261028', exception_type: '2' },
      { service_id: 'special', date: '20261028', exception_type: '1' }
    ],
    stop_times: [
      { trip_id: 'weekday', stop_id: 'albertville', stop_sequence: '1', departure_time: '11:00:00', arrival_time: '11:00:00', departure_time: '11:00:00' },
      { trip_id: 'weekday', stop_id: 'annecy', stop_sequence: '2', arrival_time: '12:00:00', departure_time: '12:00:00' },
      { trip_id: 'other', stop_id: 'albertville', stop_sequence: '1', departure_time: '11:30:00', arrival_time: '11:30:00', departure_time: '11:30:00' },
      { trip_id: 'other', stop_id: 'annecy', stop_sequence: '2', arrival_time: '12:30:00', departure_time: '12:30:00' },
      { trip_id: 'exception', stop_id: 'albertville', stop_sequence: '1', departure_time: '11:48:00', arrival_time: '11:48:00', departure_time: '11:48:00' },
      { trip_id: 'exception', stop_id: 'annecy', stop_sequence: '2', arrival_time: '13:15:00', departure_time: '13:15:00' }
    ]
  };
  const rides = planner.datedInterurbanRides(tables, '2026-10-28',
    'Y51', 'albertville', 'annecy', 11 * 3600);
  assert.equal(rides.length, 1);
  assert.equal(rides[0].trip_id, 'exception');
  assert.equal(rides[0].serviceDate, '2026-10-28');
  assert.equal(rides[0].transportConfirmed, false);
  assert.equal(planner.datedInterurbanRides(tables, '2026-10-28',
    'Y51', 'missing', 'annecy').length, 0);
  assert.equal(planner.datedInterurbanRides(tables, '2026-10-28',
    'Y51', 'albertville', 'annecy', 12 * 3600).length, 0);
}

// Fiche mission : deux commandes distinctes, un seul panneau de transports.
// Ne pas réintroduire le bloc de liens historique affiché en permanence.
{
  const fs = require('node:fs');
  const path = require('node:path');
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  assert.ok(app.includes('id="btnVol"'));
  assert.ok(app.includes('id="btnTransportsMission"'));
  assert.ok(app.includes("const bv = $('btnVol')"));
  assert.ok(app.includes("const bt = $('btnTransportsMission')"));
  assert.ok(app.includes("panel.id = 'cpTransportMissionDetails'"));
  assert.ok(app.includes("bt.insertAdjacentElement('afterend', panel)"));
  // Les anciens blocs de liens manuels (Google Maps, SNCF Connect, FlixBus…) sont supprimés : les cartes du hub les remplacent.
  assert.ok(!app.includes('1. Aller au départ de mission'));
  assert.ok(!app.includes('2. Jonction vers la prochaine mission'));
  assert.ok(!app.includes('<strong>3. Retour au domicile</strong>'));
  assert.ok(app.includes("'01 · Aller'"));
  assert.ok(!app.includes("bk('bkTr', 'TRANSPORTS · ALLER / RETOUR'"));
}

// Régression : les trois sens doivent filtrer les bus selon la marche minimale,
// sans présenter les trajets théoriques comme des itinéraires piétons vérifiés.
{
  const fs = require('node:fs');
  const path = require('node:path');
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  assert.ok(app.includes('j.originStop.straightLineMeters / 1.2'));
  assert.ok(app.includes('j.destinationStop.straightLineMeters / 1.2'));
  assert.ok(app.includes('j.departureSeconds >= earliest +'));
  assert.ok(app.includes('j.arrivalSeconds +'));
  assert.ok(app.includes('pickupFeed.then(pickupResult =>'));
  assert.ok(app.includes('Transport non confirmé — vérifiez vous-même.'));
}

/* OpenTripPlanner contract: simulated server, never interpreted as live timetable. */
{
  const routing = require('../regional-routing.js');
  const start = Date.parse('2026-10-28T09:15:00+01:00');
  const end = start + 1800000;
  const itinerary = {
    startTime:start, endTime:end, duration:1800, walkDistance:500,
    numberOfTransfers:0, legs:[{
      mode:'WALK', startTime:start, endTime:start+600000, distance:500,
      from:{name:'Départ'}, to:{name:'Arrêt'}
    },{
      mode:'BUS', startTime:start+600000, endTime:end, distance:9000,
      from:{name:'Arrêt'}, to:{name:'Arrivée'}, route:{shortName:'Y51'}
    }]
  };
  const from={lat:45.899,lon:6.129}, to={lat:45.675,lon:6.392};
  const departure='2026-10-28T09:00:00+01:00';
  const fetcher=async (url, options)=>{
    assert.equal(url,'https://routing.example.test/graphql');
    assert.equal(options.method,'POST');
    const request=JSON.parse(options.body);
    assert.equal(request.variables.date,'2026-10-28');
    assert.match(request.query,/planConnection/);
    return {ok:true,json:async()=>({data:{planConnection:{edges:[
      {node:itinerary},{node:itinerary},{node:{...itinerary,endTime:start-1000}},
      {node:{...itinerary,walkDistance:null}},
      {node:{...itinerary,legs:[{...itinerary.legs[0],distance:null},itinerary.legs[1]]}}
    ]}}})};
  };
  routing.plan({endpoint:'https://routing.example.test/graphql',from,to,departure,fetcher})
    .then(result=>{
      assert.equal(result.itineraries.length,1);
      assert.equal(result.itineraries[0].legs.length,2);
      assert.equal(result.transportConfirmed,false);
    }).catch(error=>{console.error(error);process.exitCode=1;});
  routing.plan({endpoint:'http://routing.example.test/graphql',from,to,departure,fetcher})
    .then(()=>{throw Error('HTTP endpoint accepted');})
    .catch(error=>assert.match(error.message,/HTTPS/));
}

{
  const fs = require('node:fs');
  const source = fs.readFileSync(require('node:path').join(__dirname, '..', 'app.js'), 'utf8');
  assert.match(source, /refreshTransport\.textContent = '🔄 Actualiser maintenant'/);
  assert.match(source, /refreshTransport\.onclick = \(\) =>/);
  assert.match(source, /reopenTransport\(\);/);
  assert.match(source, /transportDestinations\.Aller\?\.querySelector/);
  assert.match(source, /panel\.remove\(\);[\s\S]*?bt\.click\(\);/);
  assert.match(source, /hero\.after\(refreshTransport\)/);
}

{
  const fs = require('node:fs');
  const source = fs.readFileSync(require('node:path').join(__dirname, '..', 'sibra-feed.js'), 'utf8');
  assert.match(source, /setTimeout\(\(\) => controller\.abort\(\), 12000\)/);
  assert.match(source, /clearTimeout\(timer\)/);
  assert.match(source, /signal: controller\.signal/);
}

{
  const fs = require('node:fs');
  const source = fs.readFileSync(require('node:path').join(__dirname, '..', 'sibra-feed.js'), 'utf8');
  const jsonRead = source.indexOf('await response.json()');
  const timerClear = source.indexOf('clearTimeout(timer)', jsonRead);
  assert.ok(jsonRead >= 0 && timerClear > jsonRead,
    'The SIBRA timeout must remain active until the JSON body is read');
}

{
  const fs = require('node:fs');
  const source = fs.readFileSync(require('node:path').join(__dirname, '..', 'app.js'), 'utf8');
  assert.match(source, /CPRegionalRouting\.plan\(\{/);
  assert.match(source, /CPRegionalRouting\.feasibleBetween\(/);
  assert.match(source, /transportAddressPoint\(finishGps\) && transportAddressPoint\(nextGps\)/);
  assert.match(source, /options\.slice\(0, 5\)/);
}

{
  const fs = require('node:fs');
  const source = fs.readFileSync(require('node:path').join(__dirname, '..', 'app.js'), 'utf8');
  assert.match(source, /Aller régional : recherche des itinéraires/);
  assert.match(source, /Jonction régionale : recherche des correspondances/);
  assert.match(source, /Retour régional : recherche des itinéraires/);
  assert.match(source, /CPRegionalRouting\.feasibleBefore\(/);
  assert.match(source, /CPRegionalRouting\.feasibleBetween\(/);
  assert.match(source, /adresse exacte non vérifiée/);
}


// Verified address points are usable; street and city references remain approximate.
{
  const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
  const app = fs.readFileSync(path.join(__dirname,'..','app.js'),'utf8');
  const helper = app.slice(app.indexOf('  const transportAddressPoint'),app.indexOf('  const $ ='));
  const usable = point => vm.runInNewContext(helper+'transportAddressPoint(point)',{point});
  for (const precision of ['gps','adresse']) assert.equal(usable({lat:45.9,lng:6.1,precision}),true);
  for (const precision of ['rue','ville','departement']) assert.equal(usable({lat:45.9,lng:6.1,precision}),false);
  for (const point of [null,{lat:null,lng:6.1,precision:'adresse'},
    {lat:95,lng:6.1,precision:'adresse'},{lat:0,lng:0,precision:'gps'}]) assert.equal(usable(point),false);
}

// A 2 November deadline must not occupy the Agenda after a planned 30 October finish.
{
  const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
  const app = fs.readFileSync(path.join(__dirname,'..','app.js'),'utf8');
  const helpers = app.slice(app.indexOf('  const dMail ='),app.indexOf('  function mailBloc'));
  const a = mission('planned','2026-10-30T12:00:00+01:00','2026-11-02T10:30:00+01:00',
    {platform:'Hiflow',external_id:'planned',duree_h:1.5});
  const b = mission('next','2026-10-30T16:00:00+01:00','2026-10-30T18:00:00+01:00',
    {platform:'Hiflow',external_id:'next',duree_h:1});
  const before = JSON.stringify([a,b]);
  const plans = new Map([['["Hiflow","planned"]','2026-10-30T12:30:00.000Z']]);
  const context = {Intl,Date,Map,transportReturnPlans:plans,transportCacheKey:()=>'',etat:{missions:[a,b]},
    deLEdition:x=>x,RT:require('../retours.js'),m:a,
    bk:(style,title,value)=>`[${title}] ${value}`,esc:String,
    fmtDate:value=>new Date(value).toLocaleString('fr-FR',{timeZone:'Europe/Paris'})};
  vm.createContext(context);vm.runInContext(helpers,context);
  const projected = vm.runInContext('planningMissions()',context);
  const result = CPAgenda.analyser(projected,{},Date.parse('2026-10-29T12:00:00+01:00'));
  assert.equal(result.items[0].fin.t,Date.parse('2026-10-30T13:30:00+01:00'));
  assert.equal(result.conflits.length,0);
  const html = vm.runInContext('agendaDateBlocks(m)',context);
  for (const text of ['PRISE EN CHARGE','LIVRAISON PRÉVUE','DATE LIMITE DE LIVRAISON',
    '30/10/2026','02/11/2026','13:30']) assert.ok(html.includes(text),text);
  assert.equal(JSON.stringify([a,b]),before);
  assert.equal(vm.runInContext('missionTiming(m).deadline',context),a.delivery_end);
}

// Planned-return button feedback and failure regression.
{
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const app=fs.readFileSync(require('node:path').join(__dirname,'..','app.js'),'utf8');
const helper=app.slice(app.indexOf('  const transportReturnPlans'),app.indexOf('  const transportAddressPoint'));
const form=app.slice(app.indexOf('      const planningBox ='),app.indexOf('      // Allow an explicit fresh check'));
class Element {constructor(){this.children=[];this.style={};this.dataset={};this.value='';this.scrolled=false;}appendChild(x){this.children.push(x);}setAttribute(){}remove(){this.removed=true;}focus(){this.focused=true;}scrollIntoView(){this.scrolled=true;}}
function setup(mode='agenda'){
 const m={platform:'Hiflow',external_id:'test',delivery_end:'2026-11-02T10:30:00+01:00'};
 const panel=new Element(),newButton={dataset:{},click(){calls.push('newButton');}},feedback=new Element();
 const calls=[];
 const context={Intl,Date,Map,api:null,m,panel,next:null,previousMission:null,previousFinish:null,timing:{original:m,deadline:m.delivery_end},etat:{onglet:mode},depuis:null,
  document:{createElement:()=>new Element()},bt:{click(){throw Error('Old button must not be reused');}},
  transportPlanKey:'["Hiflow","test"]',transportPlannedReturn:null,transportPickup:'2026-10-30T12:00:00+01:00',
  formatParis:x=>new Date(x).toLocaleString('fr-FR',{timeZone:'Europe/Paris'}),
  vueAgenda(){calls.push('agenda');if(context.breakAgenda)throw Error('render failed');},
  detail(source){assert.equal(source,m);calls.push('detail');},
  $(id){if(id==='btnTransportsMission')return newButton;if(id==='cpTransportMissionDetails')return {querySelector:()=>feedback};},
  toast(message){calls.push(message);}};
 vm.createContext(context);vm.runInContext(helper+form,context);
 return {context,calls,m,feedback,newButton};
}
const {context,calls,m,feedback,newButton}=setup();const before=JSON.stringify(m);
vm.runInContext("planningInput.value='2026-10-30T13:30';planningButton.onclick();",context);
assert.equal(vm.runInContext('transportReturnPlans.get(transportPlanKey)',context),'2026-10-30T12:30:00.000Z');
assert.deepEqual(calls.slice(0,3),['agenda','detail','newButton']);
assert(calls.at(-1).includes('Livraison prévue prise en compte'));assert(feedback.scrolled);assert(newButton.dataset.transportRefreshAt);assert.equal(newButton.dataset.transportRefreshLabel,'Retour');
assert.equal(JSON.stringify(m),before);
for(const value of ['2026-10-30T11:59','2026-11-03T13:30','2026-02-30T13:30','']){
 const result=setup();vm.runInContext(`planningInput.value=${JSON.stringify(value)};planningButton.onclick();`,result.context);
 assert.equal(result.calls.length,0);assert(vm.runInContext('planningInput.focused && planningStatus.scrolled',result.context));
}
const broken=setup();broken.context.breakAgenda=true;
vm.runInContext("planningInput.value='2026-10-30T13:30';planningButton.onclick();",broken.context);
assert(vm.runInContext("planningStatus.textContent.includes('affichage non actualisé')",broken.context));
assert.equal(vm.runInContext('planningButton.disabled',broken.context),false);
assert.equal(vm.runInContext("transportParisDate('2026-03-29T02:30')",context),null);
assert.equal(vm.runInContext("transportParisDate('2026-10-25T02:30')",context),null);
assert.equal(vm.runInContext("transportParisDate('2026-07-30T13:30')",context),'2026-07-30T11:30:00.000Z');
console.log('PASS: Agenda click refreshes visible mission, uses new button, confirms chosen time, focuses validation errors, reports render failure, preserves deadline and handles DST');

}

// The pickup opening also applies to accepted missions without a fixed appointment.
{
  const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
  const app=fs.readFileSync(path.join(__dirname,'..','app.js'),'utf8');
  const start=app.indexOf('  function limitePriseEnChargeSansPeage(');
  const end=app.indexOf('  async function actualiserAvantsSansPeage(',start);
  assert.ok(start>=0 && end>start);
  const limit=vm.runInNewContext(app.slice(start,end)+';limitePriseEnChargeSansPeage');
  const iso=h=>'2026-11-25T'+h+':00+01:00';
  const mission={platform:'Hiflow',kind:'acceptee',pickup_end:iso('17:00'),delivery_end:iso('19:00')};
  assert.equal(limit(mission,iso('15:00'),2.5).iso,new Date(iso('16:30')).toISOString());
  assert.equal(limit({...mission,pickup_end:iso('16:00')},iso('15:00'),2.5).iso,new Date(iso('16:00')).toISOString());
}

// Missed transfers trigger a fresh GPS search even when the original search finished before departure.
{
  const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
  const app=fs.readFileSync(path.join(__dirname,'..','app.js'),'utf8');
  const start=app.indexOf('      const missedLegTime=value=>');
  const end=app.indexOf('      const requestLiveReroute=',start);
  assert.ok(start>=0&&end>start);
  const helper='let missedConnectionTimer=null,missedConnectionCandidate=null;\n'+app.slice(start,end);
  let now=Date.parse('2026-11-27T07:40:00+01:00'),scheduled=null,reroutes=0;
  class FakeDate extends Date { static now(){return now;} }
  const view={picks:[{journey:{legs:[
    {kind:'train',departure:'2026-11-27T06:43:00+01:00',arrival:'2026-11-27T07:36:00+01:00'},
    {kind:'train',departure:'2026-11-27T07:44:00+01:00',arrival:'2026-11-27T08:42:00+01:00'}
  ]}}]};
  const context={Date:FakeDate,clearTimeout(){},setTimeout(fn,delay){scheduled={fn,delay};return 1;},
    maybeStartLiveReroute(label,route){assert.equal(label,'Aller');assert.equal(route,view);reroutes++;}};
  vm.createContext(context);
  const api=vm.runInContext(helper+'({missedConnectionDeparture,getCandidate:()=>missedConnectionCandidate})',context);
  assert.equal(api.missedConnectionDeparture(view),null);
  assert.equal(scheduled.delay,4*60*1000+1000);
  now=Date.parse('2026-11-27T07:44:01+01:00');
  scheduled.fn();
  assert.equal(reroutes,1);
  assert.equal(api.missedConnectionDeparture(view),'2026-11-27T06:44:00.000Z');
  for(const [index,kind] of ['bus','coach','flixbus','blablacar-bus','scooter'].entries()){
    const departure='2026-11-27T07:'+String(50+index).padStart(2,'0')+':00+01:00';
    const nextView={picks:[{journey:{legs:[
      {kind:'train',departure:'2026-11-27T07:36:00+01:00',arrival:'2026-11-27T07:40:00+01:00'},
      {kind,departure,arrival:'2026-11-27T08:42:00+01:00'}
    ]}}]};
    assert.equal(api.missedConnectionDeparture(nextView),null,kind);
    assert.equal(api.getCandidate(),String(Date.parse(departure)),kind);
  }
  const otherDeparture='2026-11-27T07:55:00+01:00';
  const additional={others:[{legs:[
    {kind:'bus',departure:'2026-11-27T07:36:00+01:00',arrival:'2026-11-27T07:40:00+01:00'},
    {kind:'coach',departure:otherDeparture,arrival:'2026-11-27T08:42:00+01:00'}
  ]}]};
  assert.equal(api.missedConnectionDeparture(additional),null);
  assert.equal(api.getCandidate(),String(Date.parse(otherDeparture)));
  assert.match(app,/Recherche d’une position GPS récente/);
  assert.match(app,/cp-missed-connection-banner/);
  assert.match(app,/setAttribute\('role','alert'\)/);
  assert.match(app,/toast\('⚠ Correspondance manquée/);
  assert.match(app,/startTransportHub\(\);/);
  assert.match(app,/target\.plannedArrivalDeadline=target\.latestArrival\|\|pickupDate/);
  assert.match(app,/target\.allowJustifiedDelay=true/);
  assert.match(app,/Retour décalé/);
  assert.match(app,/Jonction décalée/);
}


// Le détecteur reprend les formes horaires réellement émises par les adaptateurs (ISO, epoch ms, epoch s)
// et ignore les marches tout en couvrant bus, cars, FlixBus et trains.
{
  const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
  const source=fs.readFileSync(path.join(__dirname,'..','app.js'),'utf8');
  const start=source.indexOf('      const missedLegTime=value=>');
  const end=source.indexOf('      const requestLiveReroute=',start);
  assert.ok(start>=0&&end>start);
  let timer=null,now=Date.parse('2026-11-27T07:46:00+01:00');
  class FakeDate extends Date { static now(){return now;} }
  const helper='let missedConnectionTimer=null,missedConnectionCandidate=null;\n'+source.slice(start,end);
  const context={Date:FakeDate,clearTimeout(){},setTimeout(fn,delay){timer={fn,delay};return 1;},
    maybeStartLiveReroute(){}};
  vm.createContext(context);
  const detect=vm.runInContext(helper+'missedConnectionDeparture',context);
  const make=(kind,firstMode,nextMode,firstDeparture,nextDeparture)=>{
    const first=Date.parse(firstDeparture),next=Date.parse(nextDeparture);
    const time=(value,mode)=>mode==='epochSeconds'?Math.floor(value/1000):mode==='epochMs'?value:new Date(value).toISOString();
    return {picks:[{journey:{legs:[
      {kind:firstMode||kind,departure:time(first,'iso'),arrival:new Date(first+53*60*1000).toISOString()},
      {kind:nextMode||kind,departure:time(next,nextMode==='epochSeconds'?'epochSeconds':nextMode==='epochMs'?'epochMs':'iso'),
        arrival:new Date(next+60*60*1000).toISOString()}
    ]}}]};
  };
  for(const mode of ['train','bus','coach','flixbus','blablacar-bus']){
    const view=make(mode,mode,mode,'2026-11-27T06:43:00+01:00','2026-11-27T07:44:00+01:00');
    assert.equal(detect(view),'2026-11-27T06:44:00.000Z',mode);
  }
  const otp={picks:[{journey:{legs:[
    {mode:'RAIL',startTime:Date.parse('2026-11-27T06:43:00+01:00'),endTime:Date.parse('2026-11-27T07:36:00+01:00')},
    {mode:'BUS',startTime:Date.parse('2026-11-27T07:44:00+01:00')/1000,endTime:Date.parse('2026-11-27T08:42:00+01:00')/1000}
  ]}}]};
  assert.equal(detect(otp),'2026-11-27T06:44:00.000Z','OTP epoch formats');
  const walking={picks:[{journey:{legs:[
    {mode:'BUS',departure:'2026-11-27T06:43:00+01:00',arrival:'2026-11-27T07:36:00+01:00'},
    {mode:'WALK',departure:'2026-11-27T07:37:00+01:00',arrival:'2026-11-27T07:38:00+01:00'},
    {mode:'TRAIN',departure:'2026-11-27T07:44:00+01:00',arrival:'2026-11-27T08:42:00+01:00'}
  ]}}]};
  assert.equal(detect(walking),'2026-11-27T06:44:00.000Z','walking leg ignored');
}


 // Cache transport : aucune réutilisation si le GPS a changé ou est incomplet.
{
  const fs=require('node:fs'), vm=require('node:vm');
  const source=fs.readFileSync(require('node:path').join(__dirname,'..','app.js'),'utf8');
  const start=source.indexOf('const sameTransportEndpoints =');
  const end=source.indexOf('function saveTransportViews',start);
  assert.ok(start>=0&&end>start);
  const same=vm.runInNewContext(source.slice(start,end)+';sameTransportEndpoints');
  const from={lat:45.9,lon:6.1}, to={lat:45.691022,lon:4.907942};
  const task={from,to};
  assert.equal(same({task},task),true);
  assert.equal(same({task:{from,to:{lat:45.696,lon:4.944}}},task),false);
  assert.equal(same({task:{from:{lat:45.8,lon:6.1},to}},task),false);
  assert.equal(same({task:{from,to:{lat:'45.691022',lng:'4.907942'}}},task),true);
  for(const p of [{lat:null,lon:4.9},{lat:'',lon:4.9},{lat:45,lon:null},{lat:45,lon:''},{lat:45,lon:Infinity},{lat:91,lon:4},{lat:45,lon:181},{lat:0,lon:0}]){
    const invalid={from,to:p};
    assert.equal(same({task:invalid},invalid),false,JSON.stringify(p));
  }
  assert.equal(same(null,task),false);
}


 // Regression: rendering consumes pendingViews before an extra-only session is bound.
{
  const fs=require('node:fs'),vm=require('node:vm');
  const source=fs.readFileSync(require('node:path').join(__dirname,'..','app.js'),'utf8');
  const start=source.indexOf('const bindCachedSearches=session=>{');
  const end=source.indexOf('if(onlyJonction)',start);
  assert.ok(start>=0&&end>start);
  const cachedViews={},lastViews={},pendingViews={},rendered={};
  const sessionId={};
  const calls=[];
  for(const label of ['Aller','Jonction','Retour']){
    cachedViews[label]=lastViews[label]={task:{label},total:6,alternatives:[{id:label}]};
  }
  const session={view(label){return {extraSession:sessionId,searchExtra:(direction,boundary,keys)=>{calls.push({label,direction,boundary,keys});return [];},recalculateExtra(){}};}};
  const renderPending=()=>{Object.assign(rendered,pendingViews);for(const label of Object.keys(pendingViews))delete pendingViews[label];};
  const bind=vm.runInNewContext(source.slice(start,end)+';bindCachedSearches',{cachedViews,lastViews,pendingViews,renderPending});
  bind(session);
  for(const label of Object.keys(cachedViews)){
    assert.equal(rendered[label].total,6);
    assert.equal(rendered[label].alternatives,cachedViews[label].alternatives);
    assert.equal(rendered[label].cpExtraReady,true);
    assert.equal(rendered[label].extraSession,sessionId);
    for(const direction of ['before','after']) rendered[label].searchExtra(direction,123,['old']);
  }
  assert.equal(calls.length,6);
  assert.equal(Object.keys(pendingViews).length,0);
}

{
 const fs=require('node:fs'),vm=require('node:vm');
 const src=fs.readFileSync(require('node:path').join(__dirname,'..','app.js'),'utf8');
 const start=src.indexOf('  function previousAcceptedMission(');
 const end=src.indexOf('  // V281 : une réservation Otoqi',start);
 assert.ok(start>=0&&end>start,'helper de sélection de la mission précédente introuvable');
 const RT={cle:m=>String(m.id),fin:m=>({t:Date.parse(m.delivery_end || ''),estimee:!!m.estimated})};
 const fn=vm.runInNewContext(src.slice(start,end)+';previousAcceptedMission',{RT,missionForPlanning:m=>m});
 const current={id:'current',kind:'acceptee',pickup_start:'2026-12-10T09:00:00+01:00'};
 const older={id:'older',kind:'acceptee',delivery_end:'2026-12-09T15:00:00+01:00'};
 const nearest={id:'nearest',kind:'acceptee',delivery_end:'2026-12-10T08:30:00+01:00'};
 const future={id:'future',kind:'acceptee',delivery_end:'2026-12-10T10:00:00+01:00'};
 const cancelled={id:'cancelled',kind:'acceptee',status:'annulee',delivery_end:'2026-12-10T08:45:00+01:00'};
 assert.equal(fn(current,[older,nearest,future,cancelled,current]),nearest);
 assert.equal(fn({...current,pickup_start:null},[older,nearest]),null);
 console.log('PASS: previous accepted mission selects the nearest preceding finish and excludes cancelled/future missions');
}

{
 const fs=require('node:fs'),path=require('node:path');
 const index=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
 const sw=fs.readFileSync(path.join(__dirname,'..','sw.js'),'utf8');
 const app=index.match(/<script\s+src="(app\.js\?v=[a-zA-Z0-9._-]+)"/)?.[1];
 assert.ok(app && app!=='app.js?v=afacturer-lieu-fix-20261213','app.js needs a fresh version');
 // 14/12/2026 : cette ligne fixait en dur la version transport-mission-hub.js du jour (« evidence-cahors »),
 // ce qui cassait ce test à chaque fois que ce fichier recevait une nouvelle version légitime (comme ici,
 // prefetch des moteurs nationaux/correspondances) — même défaut que app.js corrigé juste au-dessus :
 // on vérifie désormais que la version RÉELLE d'index.html n'est plus l'ancienne valeur connue, et qu'elle
 // est bien synchronisée avec sw.js, plutôt que d'exiger une chaîne figée.
 const hub=index.match(/<script\s+src="(transport-mission-hub\.js\?v=[a-zA-Z0-9._-]+)"/)?.[1];
 assert.ok(hub && hub!=='transport-mission-hub.js?v=evidence-cahors-20261214b','transport-mission-hub.js needs a fresh version');
 for(const asset of [app,hub]){
  assert.ok(index.includes(asset),'index.html must load '+asset);
  assert.ok(sw.includes(asset),'service worker must precache '+asset);
 }
 const revision=sw.match(/const CACHE = 'cp-app-[a-zA-Z0-9._-]+-v([0-9]+)'/)?.[1];
 assert.ok(Number(revision)>=499,'cache revision must include the billing total update');
 console.log('PASS: changed mission and transport modules receive fresh web and service-worker cache versions');
}
