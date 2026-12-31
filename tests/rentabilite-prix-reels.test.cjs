'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../calc.js');

const demain = new Date(Date.now() + 86400000).toISOString();
const trajet = (euros, plus = {}) => ({ feasible: true, departure: demain, durationMinutes: 60, legs: [{ mode: 'Car', line: 'T75' }], price: { status: 'verified', amounts: { EUR: euros }, label: euros + ' €' }, ...plus });
const mission = (platform, extra = {}) => ({ platform, fee: 100, distance_km: 60, ...extra });
const renta = m => C.rentabiliteComplete(m, { taux_cotisations: 20 }, { approcheKm: 40, retourKm: 40 });

test('billet retenu : le moins cher dont le prix est connu et le trajet valable', () => {
  const b = C.meilleurBillet([
    trajet(9), trajet(3, { latenessMinutes: 10 }),
    trajet(2, { departure: '2000-01-01T08:00:00Z' }), { ...trajet(1), price: { status: 'a_confirmer', amounts: {} } },
    { ...trajet(1), price: { status: 'verified', amounts: { CHF: 1 } } }, trajet(5)]);
  assert.equal(b.prix, 5);
  assert.deepEqual(b.lignes, ['Car T75']);
  assert.equal(C.meilleurBillet([]), null);
  // Un trajet confirmé passe devant un moins cher non confirmé ; seul, ce dernier est gardé et signalé.
  assert.equal(C.meilleurBillet([trajet(4, { feasible: false }), trajet(5)]).prix, 5);
  assert.equal(C.meilleurBillet([trajet(4, { feasible: false })]).trajetAConfirmer, true);
});

test('tous les prix connus : net exact', () => {
  const x = C.rentabiliteReelle(renta(mission('DriiveMe')), { aller: C.meilleurBillet([trajet(5)]), retour: C.meilleurBillet([trajet(10)]) });
  assert.equal(x.borne, 'exact');
  assert.equal(x.net, 65);
  assert.equal(x.transports, 15);
});

test('un prix manque : au mieux, sans aucune moyenne', () => {
  const x = C.rentabiliteReelle(renta(mission('DriiveMe')), { aller: C.meilleurBillet([trajet(5)]) });
  assert.equal(x.borne, 'mieux');
  assert.equal(x.net, 75);
  assert.deepEqual(x.manquants, ['retour']);
});

test('Hiflow : transports remboursés, le net ne dépend pas de leur prix', () => {
  const x = C.rentabiliteReelle(renta(mission('Hiflow')), {});
  assert.equal(x.borne, 'exact');
  assert.equal(x.net, 80);
  assert.equal(x.parHeureBorne, 'mieux');
});

test('tarif maximal : le net est un minimum', () => {
  const max = trajet(30, { price: { status: 'plafond', amounts: { EUR: 30 }, label: 'au plus 30 €' } });
  const x = C.rentabiliteReelle(renta(mission('DriiveMe')), { aller: C.meilleurBillet([max]), retour: C.meilleurBillet([trajet(10)]) });
  assert.equal(x.borne, 'moins');
  assert.equal(x.net, 40);
});

test('Otoqi sans péage renseigné : le net reste « au mieux »', () => {
  const x = C.rentabiliteReelle(renta(mission('Otoqi')), { aller: C.meilleurBillet([trajet(5)]), retour: C.meilleurBillet([trajet(10)]) });
  assert.equal(x.borne, 'mieux');
  assert.deepEqual(x.manquants, ['peage']);
});
