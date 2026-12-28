const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

test('jonction retour domicile : un créneau sans heure part de la livraison estimée', () => {
  assert.match(app, /detail\.finRetours\.estimee \|\| jourDeParis\(detail\.finRetours\.t\) !== jourDeParis\(transportFinish\.t\)/);
});
