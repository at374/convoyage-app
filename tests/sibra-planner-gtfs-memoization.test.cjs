'use strict';
// 05/12/2026 : verrouille le correctif de performance « Tous les horaires » (TPG) : directRides() et
// validateGtfsTables() sont désormais mémoïsés par référence de tableau (WeakMap) pour éviter de rebalayer
// l'intégralité de stop_times à chaque combinaison arrêt/ligne testée par le bouton. Ces tests vérifient que
// la mémoïsation ne casse pas la correction et n'introduit pas de fuite entre deux flux GTFS différents.
const assert = require('node:assert/strict');
const planner = require('../sibra-planner.js');

function stopTimesRows() {
  return [
    { trip_id: 'T1', stop_id: 'A', stop_sequence: '1', departure_time: '09:00:00', arrival_time: '09:00:00' },
    { trip_id: 'T1', stop_id: 'B', stop_sequence: '2', departure_time: '09:12:00', arrival_time: '09:12:00' },
    { trip_id: 'T1', stop_id: 'C', stop_sequence: '3', departure_time: '09:20:00', arrival_time: '09:20:00' },
    { trip_id: 'T2', stop_id: 'A', stop_sequence: '1', departure_time: '08:00:00', arrival_time: '08:00:00' },
    { trip_id: 'T2', stop_id: 'C', stop_sequence: '2', departure_time: '08:10:00', arrival_time: '08:10:00' },
    { trip_id: 'T3', stop_id: 'C', stop_sequence: '1', departure_time: '09:05:00', arrival_time: '09:05:00' },
    { trip_id: 'T3', stop_id: 'A', stop_sequence: '2', departure_time: '09:10:00', arrival_time: '09:10:00' }
  ];
}

// 1. directRides() appelé plusieurs fois sur le MEME tableau stop_times (meme reference, comme le fait
//    feed.dayScheduleTables en pratique) doit retourner un resultat identique et correct a chaque fois,
//    y compris pour des combinaisons arret/course differentes (le regroupement par course est partage,
//    mais le filtrage par activeTripIds et par arrets reste independant par appel).
{
  const rows = stopTimesRows();
  const first = planner.directRides(rows, 'A', 'C', 9 * 3600, new Set(['T1', 'T2', 'T3']));
  const second = planner.directRides(rows, 'A', 'C', 9 * 3600, new Set(['T1', 'T2', 'T3']));
  assert.equal(first.length, 1);
  assert.equal(second.length, 1);
  assert.equal(first[0].trip_id, second[0].trip_id);
  assert.equal(second[0].trip_id, 'T1');
  assert.equal(second[0].arrival_time, '09:20:00');

  // Meme reference, autre combinaison (A -> C en ne retenant que T3, qui part trop tard pour 09:00 -> aucun resultat).
  const onlyLate = planner.directRides(rows, 'C', 'A', 0, new Set(['T3']));
  assert.equal(onlyLate.length, 1);
  assert.equal(onlyLate[0].trip_id, 'T3');
}

// 2. Deux tableaux stop_times DIFFERENTS (references distinctes, comme deux flux GTFS charges separement,
//    p.ex. TPG et un reseau voisin) ne doivent jamais partager leur regroupement memoise par course : une
//    course "T1" dans un flux ne doit pas "fuiter" dans l'autre.
{
  const feedA = stopTimesRows();
  const feedB = [
    { trip_id: 'T1', stop_id: 'X', stop_sequence: '1', departure_time: '07:00:00', arrival_time: '07:00:00' },
    { trip_id: 'T1', stop_id: 'Y', stop_sequence: '2', departure_time: '07:15:00', arrival_time: '07:15:00' }
  ];
  const ridesA = planner.directRides(feedA, 'A', 'C', 0, new Set(['T1']));
  const ridesB = planner.directRides(feedB, 'X', 'Y', 0, new Set(['T1']));
  assert.equal(ridesA.length, 1);
  assert.equal(ridesA[0].from_stop_id, 'A');
  assert.equal(ridesB.length, 1);
  assert.equal(ridesB[0].from_stop_id, 'X');
  // Un arret du flux B n'existe pas dans le flux A : aucune fuite de regroupement.
  assert.equal(planner.directRides(feedA, 'X', 'Y', 0, new Set(['T1'])).length, 0);
}

// 3. validateGtfsTables() mémoïsé : meme reference -> meme resultat repete ; reference differente avec un
//    contenu invalide -> erreur detectee independamment (pas de resultat "valid" partage par erreur).
{
  const baseTables = {
    stops: [{ stop_id: 'A' }, { stop_id: 'B' }],
    trips: [{ trip_id: 'T1', service_id: 'S1' }],
    stop_times: [
      { trip_id: 'T1', stop_id: 'A', stop_sequence: '1', arrival_time: '09:00:00', departure_time: '09:00:00' },
      { trip_id: 'T1', stop_id: 'B', stop_sequence: '2', arrival_time: '09:10:00', departure_time: '09:10:00' }
    ],
    calendar: [{ service_id: 'S1' }], calendar_dates: []
  };
  const r1 = planner.validateGtfsTables(baseTables);
  const r2 = planner.validateGtfsTables(baseTables);
  assert.equal(r1.valid, true);
  assert.equal(r2.valid, true);
  assert.deepEqual(r1, r2);

  const brokenTables = { ...baseTables, stops: [{ stop_id: 'A' }] };
  assert.equal(planner.validateGtfsTables(brokenTables).valid, false);
  // La reference d'origine reste valide : pas de contamination croisee entre les deux objets.
  assert.equal(planner.validateGtfsTables(baseTables).valid, true);
}

// 4. datedInterurbanRides() de bout en bout reste correct quand on l'appelle plusieurs fois sur les memes
//    tables (le scenario reel du bouton "Tous les horaires", qui teste jusqu'a 16 combinaisons sur le meme
//    flux charge une seule fois).
{
  const tables = {
    stops: [{ stop_id: 'A' }, { stop_id: 'B' }, { stop_id: 'C' }],
    trips: [{ trip_id: 'T1', route_id: 'L1', service_id: 'S1' }, { trip_id: 'T9', route_id: 'OTHER', service_id: 'S1' }],
    stop_times: [
      { trip_id: 'T1', stop_id: 'A', stop_sequence: '1', arrival_time: '09:00:00', departure_time: '09:00:00' },
      { trip_id: 'T1', stop_id: 'B', stop_sequence: '2', arrival_time: '09:12:00', departure_time: '09:12:00' },
      { trip_id: 'T1', stop_id: 'C', stop_sequence: '3', arrival_time: '09:20:00', departure_time: '09:20:00' }
    ],
    calendar: [{ service_id: 'S1', monday: '1', tuesday: '1', wednesday: '1', thursday: '1', friday: '1', saturday: '1', sunday: '1', start_date: '20260101', end_date: '20261231' }],
    calendar_dates: []
  };
  const combos = [
    ['L1', 'A', 'C'], ['L1', 'A', 'B'], ['L1', 'B', 'C'], ['OTHER', 'A', 'C'],
    ['L1', 'A', 'C'], ['L1', 'A', 'B'], ['L1', 'B', 'C'], ['OTHER', 'A', 'C']
  ];
  const results = combos.map(([routeId, from, to]) => planner.datedInterurbanRides(tables, '2026-12-08', routeId, from, to, 0));
  assert.equal(results[0].length, 1);
  assert.equal(results[0][0].trip_id, 'T1');
  assert.equal(results[1].length, 1);
  assert.equal(results[2].length, 1);
  assert.equal(results[3].length, 0);
  // Repetabilite stricte (meme resultat pour la meme combinaison repetee plus loin dans la liste).
  assert.deepEqual(results[0], results[4]);
  assert.deepEqual(results[1], results[5]);
  assert.deepEqual(results[2], results[6]);
  assert.deepEqual(results[3], results[7]);
}

console.log('# sibra-planner GTFS memoization tests passed: 4 scenarios');
