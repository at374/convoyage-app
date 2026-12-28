const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '..', 'transport-mission-hub.js'), 'utf8');

test('le A10 est signalé TAD dans son étiquette', () => {
  const debut = src.indexOf('const TAD_LIGNES=');
  assert.match(src, /chargerTad\(doc/);
  const tadEtape = new Function('bookingNote', src.slice(debut, src.indexOf('function bandeauTad', debut)) + 'return tadEtape;')(() => '📞 transport à la demande');
  assert.equal(tadEtape({ kind: 'transit', provider: 'Cars Région Ain', line: 'A10' }).telephone, '04 8000 7000');
  assert.equal(tadEtape({ kind: 'transit', provider: 'Cars Région Ain', line: 'A19' }), null);
  assert.ok(tadEtape({ kind: 'transit', provider: 'X', line: '1', onDemand: true }));
  assert.match(src, /const tadLigne=tadEtape\(l\);/);
});
