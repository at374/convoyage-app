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
