'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const CPNet = require('../server/hiflow-sync-deploy/hiflow-vendor/net-core.js');
const CPSync = require('../server/hiflow-sync-deploy/hiflow-vendor/sync-core.js');

const journey = dates => ({
  id_journey: '1298765',
  dates,
  stations: {
    start: { address: { street: 'Route de la Salle', city: 'Annecy', zip_code: '74000', country: 'France' } },
    end: { address: { street: 'Rue des Frères Salvez', city: 'Ambérieu-en-Bugey', zip_code: '01500', country: 'France' } },
  },
  pricing: { conveyor_price: 60 },
});

test('mission Hiflow disponible : extrait le créneau exact de livraison depuis appointment_arrival_start/end', () => {
  const [m] = CPNet.trajetsHiflow({ response: { journeys: [journey({
    start: '202612101105',
    end: '202612102359',
    appointment_departure_start: '202612101105',
    appointment_departure_end: '202612101205',
    appointment_arrival_start: '202612101430',
    appointment_arrival_end: '202612101630',
  })] } });
  assert.equal(m.dates.pickup_start, '2026-12-10T10:05:00.000Z');
  assert.equal(m.dates.pickup_end, '2026-12-10T11:05:00.000Z');
  assert.equal(m.dates.delivery_start, '2026-12-10T13:30:00.000Z');
  assert.equal(m.dates.delivery_end, '2026-12-10T15:30:00.000Z');
});

test('mission Hiflow disponible : ne fabrique pas d’heure si le créneau de livraison est absent', () => {
  const [m] = CPNet.trajetsHiflow({ response: { journeys: [journey({
    start: '202612101105',
    end: '202612102359',
  })] } });
  assert.equal(m.dates.delivery_start, null);
  assert.equal(m.dates.delivery_end, '2026-12-10T22:59:00.000Z');
});

test('mission Hiflow disponible : accepte le conteneur date lorsque dates est absent', () => {
  const [m] = CPNet.trajetsHiflow({ response: { journeys: [{
    ...journey(undefined),
    date: {
      start: '202612101105',
      appointment_departure_start: '202612101120',
      appointment_departure_end: '202612101135',
      appointment_arrival_start: '202612101430',
      appointment_arrival_end: '202612101630',
    }
  }] } });
  assert.equal(m.dates.pickup_start, '2026-12-10T10:20:00.000Z');
  assert.equal(m.dates.pickup_end, '2026-12-10T10:35:00.000Z');
  assert.equal(m.dates.delivery_start, '2026-12-10T13:30:00.000Z');
  assert.equal(m.dates.delivery_end, '2026-12-10T15:30:00.000Z');
});

test('un devis Hiflow complète les horaires manquants de la mission sans écraser les horaires déjà connus', () => {
  const row = { delivery_start: null, delivery_end: null, pickup_start: '2026-12-10T10:05:00.000Z' };
  CPSync.appliquerDevis(row, {
    id_quotation: 12345,
    statut: 'pending',
    mission: { dates: {
      pickup_start: '2026-12-10T09:00:00.000Z',
      delivery_start: '2026-12-10T13:30:00.000Z',
      delivery_end: '2026-12-10T15:30:00.000Z',
    } },
  });
  assert.equal(row.pickup_start, '2026-12-10T10:05:00.000Z');
  assert.equal(row.delivery_start, '2026-12-10T13:30:00.000Z');
  assert.equal(row.delivery_end, '2026-12-10T15:30:00.000Z');
});


test('mission Hiflow acceptée : les créneaux obligatoires de rendez-vous priment sur start/end génériques', () => {
  const [m] = CPNet.reservationsHiflow({ response: { booking: [{
    id_booking: '7654321',
    booking_status: 'ongoing',
    date: { start: '202612100900', end: '202612102359' },
    journey: {
      id_journey: '1298765',
      date: {
        start: '202612100900',
        end: '202612102359',
        appointment_departure_start: '202612100920',
        appointment_departure_end: '202612100935',
        appointment_arrival_start: '202612101510',
        appointment_arrival_end: '202612101530',
      },
      station: {
        start: { address: { street: 'Route de la Salle', city: 'Annecy', zip_code: '74000', country: 'France' } },
        end: { address: { street: 'Rue des Frères Salvez', city: 'Ambérieu-en-Bugey', zip_code: '01500', country: 'France' } },
      },
    },
    pricing: { conveyor_price: 60 },
  }] } });
  assert.equal(m.dates.pickup_start, '2026-12-10T08:20:00.000Z');
  assert.equal(m.dates.pickup_end, '2026-12-10T08:35:00.000Z');
  assert.equal(m.dates.delivery_start, '2026-12-10T14:10:00.000Z');
  assert.equal(m.dates.delivery_end, '2026-12-10T14:30:00.000Z');
});

test('synchronisation Hiflow : une réponse réseau partielle conserve les quatre horaires disponibles', () => {
 const dates = {pickup_start:'2026-12-10T08:20:00.000Z',pickup_end:'2026-12-10T08:35:00.000Z',delivery_start:'2026-12-10T14:10:00.000Z',delivery_end:'2026-12-10T14:30:00.000Z'};
 const m={external_id:'1298765',from:'Annecy',to:'Ambérieu-en-Bugey',status:'available',dates,reseau:{dates:{pickup_start:dates.pickup_start,delivery_start:null}}};
 const rows=CPSync.buildRows({cp50_hiflow_missions:{'1298765':m}},'test-user',{});
 assert.equal(rows.length,1);
 for(const k of Object.keys(dates)) assert.equal(rows[0][k],dates[k],k);
});


test('mission disponible sans devis : les créneaux détaillés complètent le résumé',()=>{
 const m={external_id:'1298765',from:'Annecy',to:'Ambérieu-en-Bugey',status:'available',dates:{pickup_start:'2026-12-10T08:00:00.000Z',delivery_end:'2026-12-10T22:59:00.000Z'}};
 const dates={pickup_start:'2026-12-10T08:20:00.000Z',pickup_end:'2026-12-10T08:35:00.000Z',delivery_start:'2026-12-10T14:10:00.000Z',delivery_end:'2026-12-10T14:30:00.000Z'};
 const rows=CPSync.buildRows({cp50_hiflow_missions:{'1298765':m},cp50_hiflow_details:{'1298765':{dates}}},'test-user',{});
 assert.equal(rows.length,1);
 for(const k of Object.keys(dates)) assert.equal(rows[0][k],dates[k],k);
});


test('fiche Hiflow : extraction des rendez-vous explicites du seul trajet demandé',()=>{
 const dates={appointment_departure_start:'202612100920',appointment_departure_end:'202612100935',appointment_arrival_start:'202612101510',appointment_arrival_end:'202612101530'};
 const payload={response:{journeys:[{id_journey:'1298765',dates},{id_journey:'1298766',dates:{...dates,appointment_arrival_start:'202612101400'}}]}};
 assert.deepEqual(CPNet.creneauxFicheHiflow(payload,'1298765'),{pickup_start:'2026-12-10T08:20:00.000Z',pickup_end:'2026-12-10T08:35:00.000Z',delivery_start:'2026-12-10T14:10:00.000Z',delivery_end:'2026-12-10T14:30:00.000Z'});
 assert.deepEqual(CPNet.creneauxFicheHiflow(payload,'1298767'),{});
});

test('fiche Hiflow : extrait les horaires imbriqués du trajet ciblé sans reprendre les dates génériques',()=>{
 const payload={response:{data:{journeys:[
  {id_journey:'1298765',date:{
   start:'202612100900',end:'202612102359',
   appointment_arrival_start:'202612101510',appointment_arrival_end:'202612101530'
  }},
  {id_journey:'1298766',date:{
   appointment_arrival_start:'202612101300',appointment_arrival_end:'202612101400'
  }}
 ]}}};
 assert.deepEqual(CPNet.creneauxFicheHiflow(payload,'1298765'),{
  delivery_start:'2026-12-10T14:10:00.000Z',
  delivery_end:'2026-12-10T14:30:00.000Z'
 });
 assert.deepEqual(CPNet.creneauxFicheHiflow(payload,'1298766'),{
  delivery_start:'2026-12-10T12:00:00.000Z',
  delivery_end:'2026-12-10T13:00:00.000Z'
 });
});

test('fiche Hiflow : dates génériques, créneaux inversés et contradictoires rejetés',()=>{
 const j=dates=>({id_journey:'1298765',dates});
 assert.deepEqual(CPNet.creneauxFicheHiflow(j({start:'202612100900',end:'202612102359'}),'1298765'),{});
 assert.deepEqual(CPNet.creneauxFicheHiflow(j({appointment_arrival_start:'202612101600',appointment_arrival_end:'202612101500'}),'1298765'),{});
 assert.deepEqual(CPNet.creneauxFicheHiflow([j({appointment_arrival_start:'202612101400',appointment_arrival_end:'202612101500'}),j({appointment_arrival_start:'202612101500',appointment_arrival_end:'202612101600'})],'1298765'),{});
});

test('liste Hiflow : les rendez-vous dans date priment sur dates génériques', () => {
  const j = {...journey({start:'202612100900',end:'202612102359'}), date:{
    appointment_departure_start:'202612101120', appointment_departure_end:'202612101135',
    appointment_arrival_start:'202612101430', appointment_arrival_end:'202612101630'
  }};
  const [m] = CPNet.trajetsHiflow({response:{journeys:[j]}});
  assert.deepEqual(m.dates,{pickup_start:'2026-12-10T10:20:00.000Z',pickup_end:'2026-12-10T10:35:00.000Z',delivery_start:'2026-12-10T13:30:00.000Z',delivery_end:'2026-12-10T15:30:00.000Z'});
});

test('un devis Hiflow remplace la borne générique de fin de journée par le créneau réel',()=>{
 const dates={delivery_start:'2026-12-14T13:30:00.000Z',delivery_end:'2026-12-14T15:30:00.000Z'};
 const q={id_quotation:12345,statut:'pending',mission:{dates}};
 const row={delivery_start:null,delivery_end:'2026-12-14T22:59:00.000Z'};
 CPSync.appliquerDevis(row,q);
 assert.equal(row.delivery_start,dates.delivery_start);
 assert.equal(row.delivery_end,dates.delivery_end);
 const precise={delivery_start:null,delivery_end:'2026-12-14T17:00:00.000Z'};
 CPSync.appliquerDevis(precise,q);
 assert.equal(precise.delivery_end,'2026-12-14T17:00:00.000Z');
});
