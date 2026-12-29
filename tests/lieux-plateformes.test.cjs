const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), path = require('node:path');
const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const ligne = app.split('\n').find(l => l.includes('const adrHtml = m =>'));
test('étiquette LIEUX : PopValet et MED comprises, ligne vide entre départ et arrivée', () => {
  for (const p of ['DriiveMe', 'Hiflow', 'PopValet', 'MyExpress']) assert.ok(ligne.includes(`'${p}'`), p);
  assert.ok(ligne.includes('adrSep'));
});
test('fiche : LIEUX placée au-dessus de la prise en charge', () => {
  const fiche = app.slice(app.indexOf('function detail(m, depuis)'));
  assert.ok(fiche.indexOf("bk('bkLieu', 'LIEUX'") < fiche.indexOf('agendaDateBlocks(m) : bkDates('));
});
