'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

test('le bloc jonction est posé sur les seules missions « Retour domicile »', () => {
  assert.ok(app.includes("toutesMissions(prox.map(([x, i]) => item(x, i, true)))"));
  assert.ok(app.includes("(domicile ? blocJonction(c) : '')"));
  assert.ok(app.includes('Rechercher la jonction</button>'));
});

test('la jonction vise la mission retour choisie et range ses résultats à part', () => {
  assert.ok(app.includes('const next = cibleJonction ? missionForPlanning(cibleJonction)'));
  assert.ok(app.includes("if(cibleJonction&&!onlyJonction)onlyLabel='Jonction';"));
  assert.ok(app.includes("transportMissionKey+(cibleJonction?'|j:'+RT.cle(cibleJonction):'')"));
  assert.ok(app.includes('saveTransportViews(cacheKey,cleVues,entry)'));
  assert.ok(!app.includes('saveTransportViews(cacheKey,missionKey,entry)'));
});

test('le grand bouton des transports revient à la fiche habituelle', () => {
  assert.ok(app.includes('if (event?.isTrusted === true) delete bt.dataset.jonctionVers;'));
});

test('livraison sur plusieurs jours : la jonction part de l’heure retenue pour la proposition', () => {
  assert.ok(app.includes('detail.finRetours = res.finSource;'));
  assert.ok(app.includes('const transportDelivery = transportPlannedReturn || livraisonRetour ||'));
  assert.ok(app.includes('jourDeParis(detail.finRetours.t) !== jourDeParis(transportFinish.t)'));
});

test('« Retour domicile » passe avant « Mission possible avant »', () => {
  assert.ok(app.includes("return (suites ? detail.htmlDomicile : '') + blocAvants(m) + suites;"));
});
