const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const app = fs.readFileSync(require('node:path').join(__dirname,'../app.js'),'utf8');
test('Withdrawn Hiflow quotes remain in quote list only', () => {
  const vm = require('node:vm');
  const start = app.indexOf('  const PLAQUE_VILLE =');
  const end = app.indexOf('  const deliveryCarSource =',start);
  assert.ok(start >= 0 && end > start);
  const etat = {missions: []};
  const {estDisponible, listeDevis} = vm.runInNewContext(app.slice(start,end)+'\n({estDisponible,listeDevis})',{etat,deLEdition:l=>l});
  const base = {platform:'Hiflow',kind:'disponible',status:'plus_vue',external_id:'123',delivery_end:'2099-12-01T12:00:00Z',fees:{devis_numero:'42'}};
  const accepted = {...base,external_id:'456',kind:'acceptee',status:'acceptee'};
  etat.missions = [base,accepted];
  assert.equal(estDisponible(base),false);
  assert.equal(estDisponible({...base,fees:{}}),false);
  assert.equal(estDisponible({...base,platform:'DriiveMe'}),false);
  assert.equal(estDisponible({...base,fees:{...base.fees,devis_refuse:1}}),false);
  assert.equal(estDisponible({...base,fees:{...base.fees,devis_accepte:1}}),false);
  assert.equal(estDisponible({...base,external_id:'456'}),false);
  assert.equal(estDisponible({...base,delivery_end:'2000-01-01T00:00:00Z'}),false);
  assert.equal(estDisponible({...base,status:'disponible',fees:{}}),true);
  assert.equal(listeDevis('devis').length,1);
  assert.equal(listeDevis('acceptees').length,1);
  assert.match(app, /etat\.missions\.filter\(estDisponible\)/);
});
test('Background refresh preserves special filter labels and counts', () => {
  const vm = require('node:vm');
  const start = app.indexOf('const label = p ===');
  const end = app.indexOf('if (bouton.textContent !== label)',start);
  assert.ok(start >= 0 && end > start);
  const code = app.slice(start,end)+'\nlabel';
  const context = {PLATS:{Hiflow:'Hiflow'},dispo:[{platform:'Hiflow'}],listeDevis:p=>p==='devis'?[1,2]:[1]};
  for(const [p,expected] of [['acceptees','✅ Acceptées 1'],['devis','📝 Devis envoyés 2'],['toutes','Toutes 1'],['Hiflow','Hiflow 1']]){
    assert.equal(vm.runInNewContext(code,{...context,p}),expected);
  }
});
test('Return proposals exclude withdrawn missions', () => {
  const call = app.match(/RT\.retours\(missionAvecHoraires\(missionForPlanning\(m\)\), (etat\.missions\.filter\(estDisponible\)\.map\(missionAvecHoraires\)), etat\.reglages/);
  assert.ok(call, 'Availability filtering must happen before opening-hours enrichment');
  const vm = require('node:vm');
  const missions = [{id:'open',status:'disponible'},{id:'withdrawn',status:'plus_vue'}];
  const enriched = [];
  const result = vm.runInNewContext(call[1], {
    etat:{missions}, estDisponible:m=>m.status==='disponible',
    missionAvecHoraires:m=>{enriched.push(m.id);return {...m,horaires:true};}
  });
  assert.deepEqual(enriched,['open']);
  assert.equal(result.length,1);
  assert.equal(result[0].id,'open');
  assert.equal(result[0].horaires,true);
});
test('Older loads cannot overwrite newer mission lists', () => {
  const load = app.slice(app.indexOf('async function charger(silencieux, ouvertureAgenda = false)'));
  assert.match(load, /generation !== generationChargementMissions\) return;[\s\S]*?Object\.assign\(etat, \{ missions:/);
});
test('Reconnect triggers refresh', () => {
  assert.match(app, /window\.addEventListener\('online', \(\) => \{ if \(document\.visibilityState === 'visible'\) charger\(true\); \}\)/);
});

test('Agenda restores the dated Hiflow estimate when a later sync records completion', () => {
  const vm = require('node:vm');
  const RT = require('../retours.js');
  const extract = app.slice(app.indexOf('  const dMail ='), app.indexOf('  function mailBloc('));
  const gps = new Map();
  const fmtDate = value => new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'short'
  }).format(new Date(value));
  const { agendaDateBlocks: blocks, missionForPlanning } = vm.runInNewContext(extract + '\n({ agendaDateBlocks, missionForPlanning })', {
    globalThis: { CPAccount: { storage: { getItem: () => JSON.stringify(Object.fromEntries(gps)) } } },
    transportCacheKey: () => null,
    transportReturnPlans: new Map(),
    RT, fmtDate, heureP: fmtDate, esc: value => value,
    bk: (_, label, value) => label + ' ' + value + '\n'
  });
  const mission = {
    platform: 'Hiflow', kind: 'acceptee', status: 'terminee', external_id: '123456',
    pickup_start: '2026-11-23T08:00:00Z', delivery_end: '2026-11-23T12:00:00Z', duree_h: 3,
    modifications: [{ champ: 'statut', a: 'terminee', le: '2026-11-26T18:04:00Z' }]
  };
  assert.match(blocks(mission), /LIVRAISON PRÉVUE 23\/11\/2026 12:00/);
  assert.match(blocks(mission), /DATE LIMITE DE LIVRAISON 23\/11\/2026 13:00/);
  assert.doesNotMatch(blocks(mission), /26\/11/);
  const origin = missionForPlanning(mission);
  const suggestions = RT.retours(origin, [], {}, { maintenant: Date.parse(mission.pickup_start) });
  assert.equal(suggestions.finSource.t, Date.parse('2026-11-23T11:00:00Z'));
  gps.set(JSON.stringify(['Hiflow', '123456']), { arrivee: '2026-11-23T10:30:00Z' });
  assert.match(blocks(mission), /LIVRAISON PRÉVUE 23\/11\/2026 11:45.*arrivée détectée par GPS/);
});
