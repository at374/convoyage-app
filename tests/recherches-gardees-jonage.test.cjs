const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), vm = require('node:vm');
const H = require('../transport-mission-hub.js');
const from = { lat: 45.93, lon: 6.09 }, to = { lat: 45.774, lon: 5.035 }, mid = { lat: 45.767, lon: 5.031 };
const trajet = { departure: '2027-01-05T06:08:00+01:00', arrival: '2027-01-05T10:50:00+01:00', durationMinutes: 282, reasons: [], legs: [
  { kind: 'transit', mode: 'Train', fromPoint: from, toPoint: mid, departure: '2027-01-05T06:08:00+01:00', arrival: '2027-01-05T10:37:00+01:00' },
  { kind: 'walk', fromPoint: mid, toPoint: to, distanceMeters: 1113, durationSeconds: 780, gpsEndpointsMatched: false,
    departure: '2027-01-05T10:37:00+01:00', arrival: '2027-01-05T10:50:00+01:00' }] };
const vue = approx => ({ done: true, picks: [], others: [trajet], task: { from, to, approximateTo: approx, windowKind: 'arrival',
  windowStartMs: Date.parse('2027-01-05T09:00:00+01:00'), latestArrival: '2027-01-05T11:00:00+01:00', marginMinutes: 5, walkMaxMeters: 3500 } });

test('adresse de rue sans numéro : la dernière marche à 20 m près n’est plus exigée', () => {
  assert.strictEqual(H.allBeforeDeadline(vue(true), null).length, 1);
  assert.strictEqual(H.allBeforeDeadline(vue(false), null).length, 0);
});

test('mémoire pleine : les plus anciennes recherches sont retirées, la nouvelle est gardée', () => {
  const app = fs.readFileSync(require.resolve('../app.js'), 'utf8');
  const code = app.slice(app.indexOf('  function ecrireRecherches'), app.indexOf('  let gtfsAgendaSession ='));
  let ecrit = null;
  const ctx = { CPAccount: { storage: { setItem: (_, v) => { if (v.length > 60) throw new Error('plein'); ecrit = v; } } }, ecrireLocal() {} };
  ctx.globalThis = ctx;
  vm.runInNewContext(code + ';this.f=ecrireRecherches;', ctx);
  assert.strictEqual(ctx.f('k', { ancienne: 'x'.repeat(30), nouvelle: 'y'.repeat(30) }), true);
  assert.deepStrictEqual(Object.keys(JSON.parse(ecrit)), ['nouvelle']);
  assert.strictEqual(ctx.f('k', { enorme: 'z'.repeat(100) }), false);
});
