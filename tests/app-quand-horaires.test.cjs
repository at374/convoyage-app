'use strict';
// 05/12/2026 (Laurent : « comme ça on ne mettra plus des horaires jusqu'à 23h59 ») : une fois les horaires
// hebdomadaires d'ouverture du dépôt (m.horaires, captés par le robot DriiveMe sur la fiche détail, cf.
// tests/driiveme-creneau-fiche-detail.test.cjs) connus sur une mission sans heure exacte (créneau jour
// « 00:00–23:59 »), la fiche doit afficher les créneaux réels de retrait/livraison plutôt que le vague
// « heure non précisée ».
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

const jourCourt = s => { const d = new Date(s); return isNaN(d) ? '' : d.toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Paris' }); };

function extraireQuand() {
  const start = src.indexOf('const heureP = s =>');
  const end = src.indexOf('  const arriveeTxt = m => {');
  assert.ok(start >= 0 && end > start, 'bornes const heureP.../const arriveeTxt introuvables dans app.js');
  const corps = src.slice(start, end);
  // quand() consults the optional browser availability helper through window.
  // Pass an empty window in Node so this unit test exercises the fallback deterministically.
  return new Function('jourCourt', 'window', corps + '\nreturn quand;')(jourCourt, { CPDisponibilites: null });
}

test('quand() : horaires hebdomadaires présents sur une mission à créneau jour (00:00–23:59) -> créneaux réels de retrait/livraison, plus de « heure non précisée »', () => {
  const quand = extraireQuand();
  const horaires = { depart: { jours: { mardi: ['09:00-12:00', '13:00-17:00'] } }, arrivee: { jours: { jeudi: ['08:00-18:30'] } } };
  const txt = quand({ pickup_start: '2026-12-07T23:00:00.000Z', pickup_end: '2026-12-10T22:59:00.000Z', horaires });
  assert.match(txt, /retrait 09:00-12:00, 13:00-17:00/);
  assert.match(txt, /livraison 08:00-18:30/);
  assert.doesNotMatch(txt, /heure non précisée/);
});

test('quand() : sans horaires connus, le créneau jour garde son comportement d\'origine (« heure non précisée »)', () => {
  const quand = extraireQuand();
  const txt = quand({ pickup_start: '2026-12-07T23:00:00.000Z', pickup_end: '2026-12-10T22:59:00.000Z' });
  assert.match(txt, /heure non précisée/);
});

test('quand() : horaires présents et jour de retrait fermé -> affiche "fermé" (information utile), jamais "heure non précisée"', () => {
  const quand = extraireQuand();
  const horaires = { depart: { jours: { mardi: null } } };
  const txt = quand({ pickup_start: '2026-12-07T23:00:00.000Z', pickup_end: '2026-12-10T22:59:00.000Z', horaires });
  assert.match(txt, /retrait fermé/);
  assert.doesNotMatch(txt, /heure non précisée/);
});

test('quand() : horaires présents mais sans aucune entrée pour le jour de retrait concerné -> on retombe sur « heure non précisée »', () => {
  const quand = extraireQuand();
  const horaires = { depart: { jours: { lundi: ['09:00-12:00'] } } };
  const txt = quand({ pickup_start: '2026-12-07T23:00:00.000Z', pickup_end: '2026-12-10T22:59:00.000Z', horaires });
  assert.match(txt, /heure non précisée/);
});

test('quand() : une mission à heure précise (pas « journée ») ignore m.horaires et garde l\'affichage créneau exact existant', () => {
  const quand = extraireQuand();
  const horaires = { depart: { jours: { mardi: ['09:00-12:00'] } } };
  const txt = quand({ pickup_start: '2026-12-08T08:00:00.000Z', pickup_end: '2026-12-08T10:00:00.000Z', horaires });
  assert.doesNotMatch(txt, /retrait/);
  assert.doesNotMatch(txt, /heure non précisée/);
});
