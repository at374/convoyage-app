'use strict';
// 06/12/2026 (Laurent : « livraison 23h59 ne devrait plus s'afficher si on a les heures d'ouverture et de
// fermeture ») : quand delivery_start est absent, delivery_end seul n'est jamais une heure précise (repli
// générique de fin de journée posé par parseListe) — l'afficher tel quel (« 23:59 ») est trompeur. arriveeTxt()
// doit se rabattre sur les créneaux réels de livraison (m.horaires.arrivee) quand ils sont connus, sinon sur
// « heure non précisée », jamais sur le « 23:59 » brut.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

const jourCourt = s => { const d = new Date(s); return isNaN(d) ? '' : d.toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Paris' }); };

function extraireArriveeTxt() {
  const start = src.indexOf('const heureP = s =>');
  const end = src.indexOf('  const arriveeHtml = m =>');
  assert.ok(start >= 0 && end > start, 'bornes const heureP.../const arriveeHtml introuvables dans app.js');
  const corps = src.slice(start, end);
  return new Function('jourCourt', corps + '\nreturn arriveeTxt;')(jourCourt);
}

test('arriveeTxt() : delivery_end seul (pas de delivery_start) + horaires d\'arrivée connus -> créneaux réels, jamais "23:59" brut', () => {
  const arriveeTxt = extraireArriveeTxt();
  const horaires = { arrivee: { jours: { vendredi: ['08:00-18:00'] } } };
  const txt = arriveeTxt({ delivery_end: '2026-12-11T22:59:00.000Z', horaires });
  assert.match(txt, /livraison 08:00-18:00/);
  assert.doesNotMatch(txt, /23:59/);
});

test('arriveeTxt() : delivery_end seul, sans horaires connus -> « heure non précisée », jamais "23:59" brut', () => {
  const arriveeTxt = extraireArriveeTxt();
  const txt = arriveeTxt({ delivery_end: '2026-12-11T22:59:00.000Z' });
  assert.match(txt, /heure non précisée/);
  assert.doesNotMatch(txt, /23:59/);
});

test('arriveeTxt() : delivery_start ET delivery_end présents (créneau exact de la fiche détail) -> affichage précis conservé', () => {
  const arriveeTxt = extraireArriveeTxt();
  const txt = arriveeTxt({ delivery_start: '2026-12-11T13:00:00.000Z', delivery_end: '2026-12-11T15:00:00.000Z' });
  assert.match(txt, /14:00/); // delivery_start en heure de Paris (UTC+1)
  assert.match(txt, /16:00/); // delivery_end en heure de Paris
});

test('arriveeTxt() : ni delivery_start ni delivery_end, mais duree_h connue -> estimation conservée (comportement d\'origine)', () => {
  const arriveeTxt = extraireArriveeTxt();
  const txt = arriveeTxt({ pickup_start: '2026-12-11T08:00:00.000Z', duree_h: 2 });
  assert.match(txt, /estimée/);
});

test('Hiflow 1306647 : limite réelle 18h00 sans début de livraison', () => {
 const txt=extraireArriveeTxt()({platform:'Hiflow',delivery_end:'2026-12-11T17:00:00.000Z'});
 assert.match(txt,/Au plus tard.*18:00/);
 assert.doesNotMatch(txt,/heure non précisée/);
});
test('Hiflow : fin de journée générique reste non précisée', () => {
 assert.match(extraireArriveeTxt()({platform:'Hiflow',delivery_end:'2026-12-11T22:59:00.000Z'}),/heure non précisée/);
});
