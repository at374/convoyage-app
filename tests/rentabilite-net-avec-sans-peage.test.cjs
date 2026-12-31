'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const C = require('../calc.js');
const m = (platform, fees = {}) => ({ platform, fees, fee: 100, distance_km: 100 });
const routes = { avec: { km: 100, minutes: 60, peage: 12 }, sans: { km: 110, minutes: 120 } };
const nets = (mi, rt = routes) => { const r = C.rentabiliteComplete(mi, { taux_cotisations: 20 }); return C.netsSelonPeage(mi, r, C.rentabiliteReelle(r, { aller: { prix: 5 }, retour: { prix: 5 } }), rt, 0); };

test('Otoqi et PopValet : le péage reste à la charge du convoyeur', () => {
  for (const p of ['Otoqi', 'PopValet']) { const n = nets(m(p)); assert.equal(n.avec.net, 58); assert.equal(n.sans.net, 70); }
});
test('DriiveMe : péage remboursé, les deux nets sont égaux', () => {
  const n = nets(m('DriiveMe')); assert.equal(n.avec.net, 70); assert.equal(n.sans.net, 70); assert.equal(n.avec.peage, 0);
});
test('Hiflow avec devis : seuls les montants du devis sont couverts', () => {
  const n = nets(m('Hiflow', { devis_numero: 1, peages: 8, transport: 6 }));
  assert.equal(n.avec.peage, 4); assert.equal(n.avec.net, 100 - 20 - 4 - 4);
  assert.equal(nets(m('Hiflow', { devis_numero: 1 })).avec.peage, 12);
});
test('Hiflow sans devis : frais à inscrire au devis, rien à la charge', () => {
  assert.equal(nets(m('Hiflow')).avec.net, 80);
});
test('péage non trouvé : net « au mieux » avec péage, exact sans péage', () => {
  const n = nets(m('Otoqi'), { avec: { km: 100, minutes: 60, peage: null }, sans: { km: 110, minutes: 120 } });
  assert.equal(n.avec.borne, 'mieux'); assert.equal(n.sans.borne, 'exact');
});

test('MED : le carburant est déduit sauf si la fiche dit qu’il est remboursé', () => {
  const rt = { avec: { km: 100, minutes: 60, peage: 12, carburant: 10 }, sans: { km: 110, minutes: 120, carburant: 11 } };
  const n = nets(m('MyExpress'), rt); assert.equal(n.avec.net, 70 - 12 - 10); assert.equal(n.sans.net, 70 - 11);
  const paye = nets(m('MyExpress', { devis_carburant_rembourse: 1 }), rt); assert.equal(paye.avec.net, 58); assert.equal(paye.avec.carburant, undefined);
  assert.equal(nets(m('MyExpress'), { avec: { km: 100, minutes: 60, peage: 0 }, sans: null }).avec.borne, 'mieux');
});

test('MED : route sans péage plus longue ou plus lente signalée comme non tolérée', () => {
  assert.equal(nets(m('MyExpress')).sans.interdit, true);
  assert.equal(nets(m('MyExpress'), { avec: routes.avec, sans: { km: 100, minutes: 60 } }).sans.interdit, false);
  assert.equal(nets(m('Otoqi')).sans.interdit, undefined);
});

test('classe de péage : grand utilitaire en classe 2', () => {
  const c = v => C.classePeage(v).classe;
  assert.equal(c({ model: 'Renault Master' }), 2); assert.equal(c({ category: '20m3' }), 2); assert.equal(c({ model: 'Ford Transit' }), 2);
  assert.equal(c({ model: 'Ford Transit Custom' }), 1); assert.equal(c({ model: 'Renault Kangoo' }), 1); assert.equal(c({ category: 'Berline' }), 1);
  assert.deepEqual(C.classePeage({ category: 'Utilitaire' }), { classe: 2, incertain: true }); assert.equal(c(undefined), 1);
});

test('chaque plateforme a sa règle de frais affichée', () => {
  for (const [p, re] of [['Hiflow', /devis/], ['DriiveMe', /péage et carburant remboursés/], ['Otoqi', /Péage à ta charge/], ['PopValet', /Pop Valet/], ['MyExpress', /majoration utilitaire/], ['DeliveryCar', /non connues/]])
    assert.match(C.reglesFrais(m(p)), re);
});

test('les frais non remboursés sont détaillés et totalisés', () => {
  const n = nets(m('Otoqi'));
  assert.equal(n.avec.nonRembourse.texte, 'transports 10,00 € · péage 12,00 € — total 22,00 €');
  assert.equal(n.sans.nonRembourse.total, 10);
  assert.equal(nets(m('Hiflow')).avec.nonRembourse.texte, 'aucun');
  assert.match(C.fraisNonRembourses([['péage', null], ['transports', 5]]).texte, /péage non chiffré · transports 5,00 € — total au moins 5,00 €/);
});

test('frais complets déduits même remboursés : transports, péage, carburant', () => {
  const rt = { avec: { km: 100, minutes: 60, peage: 12, carburant: 10 }, sans: { km: 110, minutes: 120, carburant: 11 } };
  const n = nets(m('Hiflow'), rt);
  assert.equal(n.avec.estime.total, 32); assert.equal(n.avec.estime.net, 80 - 32); assert.equal(n.sans.estime.net, 80 - 21);
  assert.equal(n.avec.estime.borne, 'exact'); assert.equal(n.avec.net, 80);
  assert.equal(nets(m('DriiveMe'), rt).avec.estime.net, 80 - 32);
  assert.equal(nets(m('Hiflow')).avec.estime.borne, 'mieux');
});

test('classe de péage : le modèle prime sur le volume annoncé', () => {
  const c = v => C.classePeage(v).classe;
  assert.equal(c({ model: 'KANGOO VAN', category: '8m3' }), 1); assert.equal(c({ model: 'Renault Trafic', category: 'Utilitaire 12m³' }), 1);
  assert.equal(c({ model: 'TRANSIT COURIER', category: '2m3' }), 1); assert.equal(c({ model: 'MASTER G. MASTER', category: '13m3' }), 2);
});
