'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const CPDriiveMe = require('../server/driiveme-sync-deploy/driiveme-vendor/driiveme.js');
const CPDisponibilites = require('../mission-availability.js');
const sync = require('../server/driiveme-sync-deploy/driiveme-vendor/sync-core.js');
const root = path.resolve(__dirname, '..');

const HTML = `
<h3>Horaires départ</h3>
<table>
<tr><td>Lundi</td><td>08:30 - 19:30</td></tr>
<tr><td>Mardi</td><td>08:30 - 19:30</td></tr>
<tr><td>Mercredi</td><td>08:30 - 19:30</td></tr>
<tr><td>Jeudi</td><td>08:30 - 19:30</td></tr>
<tr><td>Vendredi</td><td>08:30 - 19:30</td></tr>
<tr><td>Samedi</td><td>Fermée</td></tr>
<tr><td>Dimanche</td><td>Fermé</td></tr>
</table>
<h3>Horaires arrivée</h3>
<table>
<tr><td>Lundi</td><td>09:00 - 12:00, 14:00 - 18:00</td></tr>
<tr><td>Mardi</td><td>09:00 - 12:00, 14:00 - 18:00</td></tr>
<tr><td>Mercredi</td><td>09:00 - 12:00, 14:00 - 18:00</td></tr>
<tr><td>Jeudi</td><td>09:00 - 12:00, 14:00 - 18:00</td></tr>
<tr><td>Vendredi</td><td>09:00 - 12:00, 14:00 - 18:00</td></tr>
<tr><td>Samedi</td><td>Fermé</td></tr>
<tr><td>Dimanche</td><td>Fermé</td></tr>
</table>`;

test('DriiveMe weekly opening tables preserve every weekday and explicit Saturday closure', () => {
  const h = CPDriiveMe.parseHoraires(HTML);
  assert.deepEqual(h.depart.jours.samedi, null);
  assert.deepEqual(h.arrivee.jours.samedi, null);
  assert.deepEqual(h.depart.jours.lundi, ['08:30-19:30']);
  assert.deepEqual(h.arrivee.jours.vendredi, ['09:00-12:00', '14:00-18:00']);
});

test('database row preserves weekly opening slots and closed days', () => {
  const h = CPDriiveMe.parseHoraires(HTML);
  const rows = sync.buildRows({ cp70_missions_autres: { DriiveMe: {
    '1234567': { external_id: '1234567', from: 'Saint-Laurent-Médoc', to: 'Ingrandes',
      dates: { pickup_start: '2026-11-23T00:00:00.000Z', pickup_end: '2026-12-12T22:59:00.000Z', delivery_end: '2026-12-12T22:59:00.000Z' },
      horaires: h, status: 'available', vehicle: { brand: 'Nissan', model: 'Juke' } }
  } } }, 'test-user');
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].horaires.depart.jours.samedi, null);
  assert.deepEqual(rows[0].horaires.arrivee.jours.samedi, null);
  assert.deepEqual(rows[0].horaires.depart.jours.lundi, ['08:30-19:30']);
});

test('weekly display groups identical weekdays and explicitly shows Saturday and Sunday closed', () => {
  const h = CPDriiveMe.parseHoraires(HTML);
  assert.equal(CPDisponibilites.texteHebdomadaire(h, 'depart'), 'lun–ven. 08:30–19:30 · sam. fermé · dim. fermé');
});

test('multi-day delivery displays the full availability range and weekly hours, not only the final Saturday', () => {
  const h = CPDriiveMe.parseHoraires(HTML);
  const range = CPDisponibilites.plageDates('2026-11-23T00:00:00.000Z', '2026-12-12T22:59:00.000Z');
  assert.equal(range, 'du lun. 23/11 au sam. 12/12');
  const weekly = CPDisponibilites.texteHebdomadaire(h, 'arrivee');
  assert.match(weekly, /sam\. fermé/);
  assert.match(weekly, /lun–ven\./);
});

test('app uses weekly hours for multi-day pickup and delivery, and PWA pre-caches the module', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  assert.match(app, /texteHebdomadaire\(m\.horaires, 'depart'\)/);
  assert.match(app, /texteHebdomadaire\(m\.horaires, 'arrivee'\)/);
  assert.match(app, /plageDates\(m\.pickup_start, b\)/);
  assert.match(index, /mission-availability\.js\?v=hebdo-disponibilites-20261207/);
  assert.match(sw, /mission-availability\.js\?v=hebdo-disponibilites-20261207/);
});
