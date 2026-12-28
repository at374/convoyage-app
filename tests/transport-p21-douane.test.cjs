const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '..', 'transport-mission-hub.js'), 'utf8');

test('depuis P21 : ni arrêt Fret ni route douanière à pied', () => {
  const debut = src.indexOf('function accesInterdit');
  const P21 = { lat: 46.237722, lon: 6.117667 };
  const f = new Function('nearP21', 'pt', 'sansAccents', src.slice(debut, src.indexOf('const LYON_COACH_ANCHORS', debut)) + 'return accesInterdit;')(
    p => !!p && Math.abs(p.lat - P21.lat) < 0.004 && Math.abs(p.lon - P21.lon) < 0.006, p => p || null, s => String(s || ''));
  const task = { from: P21, to: { lat: 45.9, lon: 6.1 } };
  const bus = (from, fromPoint) => ({ kind: 'transit', from, fromPoint, to: 'X', toPoint: { lat: 46, lon: 6 } });
  assert.equal(f({ legs: [{ kind: 'walk' }, bus('Grand-Saconnex, Fret', { lat: 46.238141, lon: 6.118336 })] }, task), true);
  assert.equal(f({ legs: [bus('Genève-Aéroport, Terminal', { lat: 46.230837, lon: 6.109664 })] }, task), false);
  assert.equal(f({ legs: [{ kind: 'walk', steps: [{ text: 'Marcher sur Route Douanière' }] }] }, task), true);
});
