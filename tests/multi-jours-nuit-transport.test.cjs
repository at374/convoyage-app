const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs');
const PL = require('../planning.js');
const src = fs.readFileSync(require.resolve('../app.js'), 'utf8');
const bloc = src.slice(src.indexOf('  const jourDepartNuit = x =>'), src.indexOf('  function verifTrajetHtml(t) {'));
const nuitHtml = new Function('PL', 'esc', 'euros', bloc + ';return nuitHtml;')(PL, x => String(x), x => x + ' €');
const ms = (d, h) => PL.parisVersMs(d, h);
test('transport le lendemain : la nuit est au point de départ, pas à l’arrivée', () => {
  const t = { de: { nom: 'Roynac' }, vers: { nom: 'Aurec-sur-Loire' }, plusTot: ms('2026-12-30', '15:54'), verif: { journey: { departure: new Date(ms('2026-12-31', '05:56')).toISOString() } } };
  const nuit = { t: ms('2026-12-30', '23:59'), lieu: 'Aurec-sur-Loire', domicile: false };
  assert.match(nuitHtml({ trajets: [t], coutHotel: 0, nuits: 1 }, nuit), /Nuit à Roynac.*lendemain/);
  t.verif.journey.departure = new Date(ms('2026-12-30', '17:00')).toISOString();
  assert.match(nuitHtml({ trajets: [t], coutHotel: 0, nuits: 1 }, nuit), /Nuit à Aurec-sur-Loire/);
});
