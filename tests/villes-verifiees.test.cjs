const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const G = require('../geo.js');

const lire = async u => ({ ok: true, json: async () => JSON.parse(fs.readFileSync(path.join(__dirname, '..', u.split('?')[0]))) });
const mission = (city, dep, postal) => ({ platform: 'DriiveMe', from_city: city, from_department: dep, origin: { city, postal_code: postal } });

test('aucune alerte « pays non confirmé » avant le chargement des anciens noms de communes', async () => {
  await G.chargerCommunesFrance(lire);
  const brissac = mission('Brissac-Quincé', '49', '49320');
  assert.strictEqual(G.alerteVilleIncertaine(brissac, 'origin'), false);
  await G.chargerAliasesCommunes(lire);
  assert.strictEqual(G.alerteVilleIncertaine(brissac, 'origin'), false);
});

test('Münster et Valle de Elorz Noáin sont situés à l’étranger malgré un code postal à cinq chiffres', () => {
  assert.strictEqual(G.paysMission(mission('Münster', '48', '48153'), 'origin'), 'DE');
  assert.strictEqual(G.paysMission(mission('Valle de Elorz Noáin', '31', '31191'), 'origin'), 'ES');
});

test('Halle sans code postal : la distance de la carte désigne la Belgique', async () => {
  const m = { platform: 'MyExpress', from_city: 'Halle', to_city: 'Andilly', distance_km: 293, origin: { city: 'Halle', postal_code: null }, destination: { city: 'Andilly', postal_code: '95580' } };
  await G.chargerPaysEuropeMission(m, 'origin', lire);
  assert.strictEqual(G.paysMission(m, 'origin'), 'BE');
  assert.strictEqual(G.alerteVilleIncertaine(m, 'origin'), false);
});

test('Halle (trois homonymes belges) est placée d’après la distance de la carte, Ferrara 44100 est reconnue', async () => {
  const halle = { platform: 'MyExpress', from_city: 'Halle', to_city: 'Andilly', distance_km: 293, origin: { city: 'Halle', postal_code: null }, destination: { city: 'Andilly', postal_code: '95580' } };
  await G.chargerPaysEuropeMission(halle, 'origin', lire);
  await G.chargerCommunesEurope('BE', lire);
  const p = G.coordonnees(halle, 'origin');
  assert.strictEqual(p?.precision, 'ville');
  assert.ok(Math.abs(p.lat - 50.73) < 0.05);
  await G.chargerCommunesEurope('IT', lire);
  await G.chargerCodesPostauxEurope('IT', lire);
  assert.strictEqual(G.verifierCodePostalEurope('Ferrara', 'IT', '44100'), true);
  assert.strictEqual(G.verifierCodePostalEurope('Milano', 'IT', '44100'), false);
});
