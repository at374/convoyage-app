const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const Hub = require('../transport-mission-hub.js');

test('billet SNCF reconnu, trains suisses et cars locaux exclus', () => {
  assert.ok(Hub.isSncfLeg({ mode: 'Train', provider: 'SNCF', line: 'TGV INOUI' }));
  assert.ok(Hub.isSncfLeg({ mode: 'Train', line: 'TER' }));
  assert.ok(!Hub.isSncfLeg({ mode: 'Train', provider: 'CFF', line: 'IR 90' }));
  assert.ok(!Hub.isSncfLeg({ mode: 'Bus', provider: 'TCL' }));
});

test('saisie du prix : virgule acceptée, texte et zéro refusés', () => {
  assert.strictEqual(Hub.relevePrix('25,50 €'), 25.5);
  for (const x of ['', '0', 'abc', '12,345', '-4', '1500']) assert.strictEqual(Hub.relevePrix(x), null, x);
});

test('prix relevé affiché avec la carte, la date et l’auteur anonyme', () => {
  const [a, b] = Hub.releveTexte([
    { prix: '25.50', carte: 'illico_liberte', date_voyage: '2027-01-05', heure: '07:12', releve_le: '2026-12-30T15:20:00Z', mien: true },
    { prix: 33.9, carte: 'aucune', date_voyage: '2027-01-06', heure: '08:00', releve_le: '2026-12-30T15:20:00Z', mien: false }]);
  assert.match(a, /25,50 € avec la carte illico LIBERTÉ · voyage du 05\/01\/2027 à 07:12 · relevé le 30\/12\/2026 par vous/);
  assert.match(b, /33,90 € plein tarif .* par un convoyeur/);
});

test('la base ne partage jamais l’identité et limite chacun à ses lignes', () => {
  const sql = fs.readFileSync('supabase/maj_prix_releves.sql', 'utf8');
  assert.match(sql, /enable row level security/);
  assert.match(sql, /returns table \(date_voyage date, heure text, carte text, prix numeric, releve_le timestamptz, mien boolean\)/);
  assert.match(sql, /revoke all on function public\.prix_releves_lire\(text, text, text\) from public, anon/);
});
