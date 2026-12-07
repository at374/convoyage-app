'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const CPNet = require('../server/hiflow-sync-deploy/hiflow-vendor/net-core.js');
const CPSync = require('../server/hiflow-sync-deploy/hiflow-vendor/sync-core.js');

const TEXT = [
  'Lundi : 08:30 - 12:00, 13:30 - 18:00',
  'Mardi : 08:30 - 12:00, 13:30 - 18:00',
  'Mercredi : 08:30 - 12:00, 13:30 - 18:00',
  'Jeudi : 08:30 - 12:00, 13:30 - 18:00',
  'Vendredi : 08:30 - 12:00, 13:30 - 18:00',
  'Samedi : Fermé',
  'Dimanche : Fermée',
].join('\n');

test('Hiflow : extrait les horaires hebdomadaires, les deux plages et les fermetures', () => {
  const horaires = CPNet.horairesHiflow(TEXT);
  assert.deepEqual(horaires.jours.lundi, ['08:30-12:00', '13:30-18:00']);
  assert.deepEqual(horaires.jours.samedi, null);
  assert.deepEqual(horaires.jours.dimanche, null);
  assert.deepEqual(horaires.jours.vendredi, ['08:30-12:00', '13:30-18:00']);
});

test('Hiflow : la ligne de mission conserve les horaires hebdomadaires retrait et livraison', () => {
  const depart = CPNet.horairesHiflow(TEXT);
  const arrivee = CPNet.horairesHiflow(TEXT.replaceAll('08:30', '09:00').replaceAll('12:00', '12:30'));
  const rows = CPSync.buildRows({
    cp50_hiflow_missions: {
      1298765: {
        external_id: '1298765',
        from: 'Annecy',
        to: 'Ambérieu-en-Bugey',
        status: 'available',
        fee: 60,
        dates: {
          pickup_start: '2026-12-10T10:05:00.000Z',
          delivery_end: '2026-12-10T15:30:00.000Z'
        },
        horaires: { depart, arrivee }
      }
    },
    cp72_acceptees: { Hiflow: {} },
    cp70_missions_autres: {},
    cp96_factures: {},
    cp95_devis: {},
    cp98_attente: {}
  }, 'test-user', { plateformes: ['Hiflow'] });
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].horaires.depart.jours.samedi, null);
  assert.deepEqual(rows[0].horaires.arrivee.jours.samedi, null);
  assert.deepEqual(rows[0].horaires.depart.jours.lundi, ['08:30-12:00', '13:30-18:00']);
  assert.deepEqual(rows[0].horaires.arrivee.jours.lundi, ['09:00-12:30', '13:30-18:00']);
});


test('Hiflow : associe les deux fiches horaires dans l’ordre départ puis arrivée', () => {
  const horaires = CPNet.horairesAdressesHiflow([TEXT, TEXT.replaceAll('08:30', '09:00')]);
  assert.deepEqual(horaires.depart.jours.lundi, ['08:30-12:00', '13:30-18:00']);
  assert.deepEqual(horaires.arrivee.jours.lundi, ['09:00-12:00', '13:30-18:00']);
});

test('Hiflow : ne déduit pas le sens lorsqu’une seule fiche horaire est visible', () => {
  assert.deepEqual(CPNet.horairesAdressesHiflow([TEXT]), {});
  assert.deepEqual(CPNet.horairesAdressesHiflow([]), {});
});