'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const G = require('../geo.js');
test('adresse allemande : pays DE, pas le département 48', () => {
  const m = { from_city: 'Münster', from_department: '48', origin_address: 'Hammer Straße 172-174, 48153 Münster' };
  assert.equal(G.paysMission(m, 'origin'), 'DE');
  assert.equal(G.departementMission(m, 'origin'), null);
});
test('adresse française à Munster : inchangée', () => {
  const m = { from_city: 'Munster', from_department: '68', origin_address: '12 Rue de la République, 68140 Munster' };
  assert.notEqual(G.paysMission(m, 'origin'), 'DE');
});
