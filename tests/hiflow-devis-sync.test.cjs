// 23/11/2026 (Laurent : un devis Hiflow envoyé, « en attente », n'apparaissait nulle part dans
// Convoyage Ultra) : le parseur devisHiflow (net-core.js) et l'application du devis sur une ligne
// (sync-core.js) existaient déjà, mais hiflow-sync.cjs ne branchait jamais le premier sur le second —
// cp95_devis restait un objet vide codé en dur. Ce test couvre la chaîne complète : une réponse JSON
// « Mes devis » de Hiflow (getConveyorJourneyQuotation) doit faire apparaître fees.devis_numero sur la
// mission « disponible » correspondante une fois passée par buildRows.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const CPNet = require('../server/hiflow-sync-deploy/hiflow-vendor/net-core.js');
const CPSync = require('../server/hiflow-sync-deploy/hiflow-vendor/sync-core.js');

const reponseDevis = (statut) => ({
  response: {
    total_quotations: 1,
    quotations: [{
      id_quotation: 1290066,
      status: statut,
      dates: { created: '20/11/2026 10:00', updated: '20/11/2026 10:00' },
      journey: { id_journey: 1290066 },
      pricing: { conveyor_remuneration: 82.6, gas_fee: 0, toll_fee: 0, taxi_fee: 0, extra_transport_fee: 0, accommodation_fee: 0, exceptional_fee: 0, total_conveyor_fee: 82.6 },
    }],
  },
});

test('devisHiflow : reconnaît une réponse « Mes devis » et ne la confond avec aucun autre parseur', () => {
  const json = reponseDevis('en attente');
  const devis = CPNet.devisHiflow(json);
  assert.ok(Array.isArray(devis) && devis.length === 1);
  assert.equal(devis[0].id_quotation, '1290066');
  assert.equal(devis[0].id_journey, '1290066');
  assert.equal(devis[0].prestation, 82.6);
  assert.equal(CPNet.trajetsHiflow(json), null);
  assert.equal(CPNet.reservationsHiflow(json), null);
  assert.equal(CPNet.facturesHiflow(json), null);
});

test('buildRows : une mission disponible avec un devis « en attente » (non refusé) reçoit fees.devis_numero', () => {
  const devisBucket = {}; for (const q of CPNet.devisHiflow(reponseDevis('en attente'))) devisBucket[q.id_quotation] = q;
  const store = {
    cp50_hiflow_missions: { 1290066: { external_id: '1290066', from: 'Chambéry', to: 'Albertville', status: 'available', fee: 69, last_seen_at: '2026-11-23T06:00:00Z' } },
    cp72_acceptees: { Hiflow: {} }, cp70_missions_autres: {}, cp96_factures: {}, cp95_devis: devisBucket, cp98_attente: {},
  };
  const rows = CPSync.buildRows(store, 'user-1', { plateformes: ['Hiflow'] });
  const mission = rows.find(r => r.platform === 'Hiflow' && r.kind === 'disponible' && r.external_id === '1290066');
  assert.ok(mission, 'la mission doit être présente parmi les lignes construites');
  assert.equal(mission.fees && mission.fees.devis_numero, 1290066);
  assert.equal(mission.fees.devis_total, 82.6);
  assert.equal(mission.fees.devis_accepte, 0);
  assert.equal(mission.fee, 82.6, 'le montant du DEVIS fait foi, pas le tarif affiché par Hiflow');
});

test('buildRows : un devis refusé/supprimé ne doit PAS être appliqué à la mission disponible', () => {
  const devisBucket = {}; for (const q of CPNet.devisHiflow(reponseDevis('rejected'))) devisBucket[q.id_quotation] = q;
  const store = {
    cp50_hiflow_missions: { 1290066: { external_id: '1290066', from: 'Chambéry', to: 'Albertville', status: 'available', fee: 69, last_seen_at: '2026-11-23T06:00:00Z' } },
    cp72_acceptees: { Hiflow: {} }, cp70_missions_autres: {}, cp96_factures: {}, cp95_devis: devisBucket, cp98_attente: {},
  };
  const rows = CPSync.buildRows(store, 'user-1', { plateformes: ['Hiflow'] });
  const mission = rows.find(r => r.platform === 'Hiflow' && r.kind === 'disponible' && r.external_id === '1290066');
  assert.ok(mission);
  assert.equal(mission.fees, null, 'aucun devis_numero : la mission refusée/supprimée reste comme avant');
  assert.equal(mission.fee, 69);
});

test('buildRows : une mission de l\'Agenda (acceptée) reçoit fees.devis_accepte = 1 une fois le devis accepté', () => {
  const devisBucket = {}; for (const q of CPNet.devisHiflow(reponseDevis('accepted'))) devisBucket[q.id_quotation] = q;
  const store = {
    cp50_hiflow_missions: {}, cp70_missions_autres: {}, cp96_factures: {}, cp95_devis: devisBucket, cp98_attente: {},
    cp72_acceptees: { Hiflow: { 5551: { external_id: '5551', ids: { bookingId: '5551', id_journey: '1290066' }, from: 'Chambéry', to: 'Albertville', status: 'acceptee', fee: 69, last_seen_at: '2026-11-23T06:00:00Z' } } },
  };
  const rows = CPSync.buildRows(store, 'user-1', { plateformes: ['Hiflow'] });
  const mission = rows.find(r => r.platform === 'Hiflow' && r.kind === 'acceptee' && r.external_id === '5551');
  assert.ok(mission, 'la mission acceptée doit être présente parmi les lignes construites');
  assert.equal(mission.fees && mission.fees.devis_numero, 1290066);
  assert.equal(mission.fees.devis_accepte, 1);
  assert.equal(mission.fee, 82.6, 'le montant du DEVIS accepté fait foi pour la mission de l\'Agenda');
});

test('hiflow-sync.cjs : « Mes devis » est bien lu à chaque synchro et branché dans armerCapture/store', () => {
  const src = fs.readFileSync(require.resolve('../server/hiflow-sync-deploy/hiflow-sync.cjs'), 'utf8');
  assert.match(src, /async function lireMesDevis\(page, ?devisBucket\)/);
  assert.match(src, /#quotations/);
  assert.match(src, /CPNet\.devisHiflow\(json\)/);
  assert.match(src, /cp95_devis:\s*devisBucket/);
  assert.doesNotMatch(src, /cp95_devis:\s*\{\}/, 'régression : cp95_devis ne doit plus jamais rester vide en dur');
});


test('buildRows: confirmed quotation survives missing remuneration and numeric journey id', () => {
  const store = {
    cp50_hiflow_missions: { 1290066: { external_id: '1290066', from: 'Vénissieux', to: 'Cran-Gevrier', status: 'available', fee: 88, last_seen_at: '2026-12-02T14:35:00Z' } },
    cp95_devis: { 42: { id_quotation: '42', id_journey: 1290066, statut: 'en attente', prestation: null } }
  };
  const m = CPSync.buildRows(store, 'user-1', { plateformes: ['Hiflow'] }).find(r => r.external_id === '1290066');
  assert.ok(m);
  assert.equal(m.fees.devis_numero, 42);
  assert.equal(m.fees.devis_accepte, 0);
  assert.equal(m.fee, 88);
  assert.equal(m.fees.devis_total, undefined);
});
test('detailed mission sheet prioritizes accepted quotation over sent quotation', () => {
  const src = fs.readFileSync(require.resolve('../app.js'), 'utf8');
  const sheet = src.slice(src.indexOf('function detail(m, depuis)'));
  assert.match(sheet, /devisAccepte\(m\) \? '[^\n]*Devis accepté[^\n]* : dv && !dv\.accepte/);
});

test('robot: preserves previously known quotation metadata only for the same user and unobserved journey', async () => {
  const src=fs.readFileSync(require.resolve('../server/hiflow-sync-deploy/hiflow-sync.cjs'),'utf8');
  const start=src.indexOf('  // Preserve previously confirmed quotation metadata');
  const end=src.indexOf('  // Absence de compétence dans une réponse partielle',start);
  assert.ok(start>=0&&end>start);
  const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
  const run=new AsyncFunction('rows','devisBucket','USER_ID','SUPABASE_URL','SERVICE_KEY','fetch',src.slice(start,end));
  const rows=[
    {kind:'disponible',external_id:'123456',fees:{peage:5}},
    {kind:'disponible',external_id:'123457',fees:null},
    {kind:'disponible',external_id:'123458',fees:{devis_numero:88}},
    {kind:'acceptee',external_id:'123459',fees:null}
  ];
  let requests=0;
  await run(rows,{99:{id_journey:'123457',statut:'rejected'}},'user-1','https://example.invalid','test',async url=>{
    requests++;
    const p=new URL(url).searchParams;
    assert.equal(p.get('user_id'),'eq.user-1');
    assert.equal(p.get('external_id'),'in.(123456)');
    return {ok:true,json:async()=>[{external_id:'123456',fees:{devis_numero:77,devis_accepte:0,carburant:90}}]};
  });
  assert.equal(requests,1);
  assert.deepEqual(rows[0].fees,{peage:5,devis_numero:77,devis_accepte:0});
  assert.equal(rows[1].fees,null);
  assert.equal(rows[2].fees.devis_numero,88);
  assert.equal(rows[3].fees,null);
});

test('quotation parser accepts empty lists and skips malformed entries independently', () => {
  assert.deepEqual(CPNet.devisHiflow({response:{quotations:[]}}),[]);
  assert.equal(CPNet.devisHiflow({response:{}}),null);
  const json=reponseDevis('en attente');
  json.response.quotations.unshift(null,{}, {id_quotation:'invalid'});
  const parsed=CPNet.devisHiflow(json);
  assert.equal(parsed.length,1);
  assert.equal(parsed[0].id_quotation,'1290066');
});

test('historical mission reconciliation updates sent quotes and marks explicitly refused quotes', async () => {
  const src=fs.readFileSync(require.resolve('../server/hiflow-sync-deploy/hiflow-sync.cjs'),'utf8');
  const start=src.indexOf('  // Update quotations for journeys no longer');
  const end=src.indexOf('  if (facturesLues)',start);
  assert.ok(start>=0&&end>start);
  const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
  const run=new AsyncFunction('rows','observedJourneys','devisBucket','USER_ID','SUPABASE_URL','SERVICE_KEY','fetch','CPSync','supabasePatch',src.slice(start,end));
  const dv={123:{id_quotation:'123',id_journey:'123456',statut:'pending',prestation:85},124:{id_quotation:'124',id_journey:'123457',statut:'rejected'}};
  const patches=[];
  await run([],new Set(['123456','123457']),dv,'user-1','https://example.invalid','test',async url=>{
    const params=new URL(url).searchParams;
    assert.equal(params.get('user_id'),'eq.user-1');
    return {ok:true,json:async()=>[{external_id:'123456',fee:70,fees:null},{external_id:'123457',fee:70,fees:{devis_numero:124}}]};
  },CPSync,async (url,key,table,filter,patch)=>{assert.equal(new URLSearchParams(filter).get('user_id'),'eq.user-1');patches.push(patch);});
  assert.equal(patches.length,2);
  assert.equal(patches[0].fees.devis_numero,123);
  assert.equal(patches[0].fee,85);
  assert.equal(patches[1].fees.devis_refuse,1);
});

test('robot preserves confirmed W service across synthetic negative competency evidence, scoped to user and kind',async()=>{
  const src=fs.readFileSync(require.resolve('../server/hiflow-sync-deploy/hiflow-sync.cjs'),'utf8');
  const start=src.indexOf('  // Absence de compétence dans une réponse partielle');
  const end=src.indexOf('  await supabaseUpsert(SUPABASE_URL',start);
  assert.ok(start>=0&&end>start);
  const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
  const run=new AsyncFunction('rows','resaBucket','USER_ID','SUPABASE_URL','SERVICE_KEY','fetch',src.slice(start,end));
  const rows=[
    {kind:'disponible',external_id:'123456',vehicle:{model:'Atto 3'}},
    {kind:'disponible',external_id:'123457',vehicle:{competences:['Plaque W non obligatoire']}},
    {kind:'acceptee',external_id:'123456',vehicle:{}},
    {kind:'disponible',external_id:'123458',vehicle:{competences:['Plaque W non obligatoire']}}
  ];
  let requests=0;
  // 05/12/2026 : resaBucket['123456'] ne porte aucun n° de trajet reconnu (id_journey absent) — la
  // nouvelle recherche par trajet d'origine (voir test dédié plus bas) ne doit donc déclencher AUCUNE
  // requête supplémentaire ici ; seules les deux requêtes historiques (même kind + même external_id)
  // doivent avoir lieu, comme avant ce correctif.
  await run(rows,{},'user-1','https://example.invalid','test',async url=>{
    requests++;
    const p=new URL(url).searchParams;
    assert.equal(p.get('user_id'),'eq.user-1');
    assert.equal(p.get('platform'),'eq.Hiflow');
    assert.equal(p.get('external_id'),p.get('kind')==='eq.disponible'?'in.(123456,123457,123458)':'in.(123456)');
    return {ok:true,json:async()=>p.get('kind')==='eq.disponible'?[{external_id:'123456',vehicle:{competences:['Plaque W garage obligatoire']}},{external_id:'123457',vehicle:{competences:['Plaque W']}},{external_id:'123458',vehicle:{competences:['Plaque W garage obligatoire']}}]:[]};
  });
  assert.equal(requests,2);
  assert.deepEqual(rows[0].vehicle,{model:'Atto 3',competences:['Plaque W garage obligatoire']});
  assert.deepEqual(rows[1].vehicle.competences,['Plaque W']);
  assert.deepEqual(rows[2].vehicle,{});
  assert.deepEqual(rows[3].vehicle.competences,['Plaque W non obligatoire']);
});

// 05/12/2026 (Laurent : le logo Plaque W disparaissait dès qu'une mission Hiflow passait acceptée) :
// une mission acceptée porte un n° de réservation différent du n° de trajet sous lequel la compétence
// avait été vue pendant qu'elle était encore disponible — la recherche « même kind + même external_id »
// ci-dessus ne peut donc rien retrouver la toute première fois qu'une réservation apparaît. Ce test
// couvre la recherche complémentaire : via le n° de trajet lu sur la réservation (resaBucket), elle doit
// retrouver l'ancienne fiche « disponible » du même trajet et lui reprendre la compétence Plaque W.
test('robot retrouve la Plaque W d’une mission tout juste acceptée via le n° de trajet d’origine',async()=>{
  const src=fs.readFileSync(require.resolve('../server/hiflow-sync-deploy/hiflow-sync.cjs'),'utf8');
  const start=src.indexOf('  // Absence de compétence dans une réponse partielle');
  const end=src.indexOf('  await supabaseUpsert(SUPABASE_URL',start);
  assert.ok(start>=0&&end>start);
  const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
  const run=new AsyncFunction('rows','resaBucket','USER_ID','SUPABASE_URL','SERVICE_KEY','fetch',src.slice(start,end));
  const rows=[
    {kind:'acceptee',external_id:'1497838',vehicle:{brand:'BYD',model:'Atto 3',energy:'Électrique',category:'Particulière'}}
  ];
  const resaBucket={'1497838':{ids:{bookingId:'1497838',id_journey:'1302217'}}};
  const vues=[];
  await run(rows,resaBucket,'user-1','https://example.invalid','test',async url=>{
    const p=new URL(url).searchParams;
    vues.push({kind:p.get('kind'),external_id:p.get('external_id')});
    if(p.get('kind')==='eq.disponible'&&p.get('external_id')==='in.(1302217)')
      return {ok:true,json:async()=>[{external_id:'1302217',vehicle:{brand:'BYD',model:'Atto 3',category:'Suv',energy:'Électrique',competences:['Plaque W']}}]};
    return {ok:true,json:async()=>[]};
  });
  // n° de trajet (1302217), jamais le n° de réservation (1497838), doit être interrogé pour l'origine.
  assert.ok(vues.some(v=>v.kind==='eq.disponible'&&v.external_id==='in.(1302217)'));
  assert.deepEqual(rows[0].vehicle.competences,['Plaque W']);
});


test('quotation-only journey 1302204 is restored without treating it as open availability', () => {
  const payload = reponseDevis('pending');
  const q = payload.response.quotations[0];
  q.id_quotation = 987654;
  q.journey = {id_journey:1302204, distance_km:44.3,
    stations:{start:{address:{city:'Annecy',zip_code:'74000',street:"Avenue d'Aix-les-Bains"}},end:{address:{city:'Albertville',zip_code:'73200',street:'Rue Lieutenant Gustave Eysseric'}}},
    dates:{start:'209912090900',end:'209912091200'}};
  const parsed = CPNet.devisHiflow(payload)[0];
  assert.ok(parsed.mission);
  const store = {cp95_devis:{987654:parsed}};
  const rows = CPSync.buildRows(store,'user-1',{plateformes:['Hiflow']});
  assert.equal(rows.length,1);
  assert.equal(rows[0].external_id,'1302204');
  assert.equal(rows[0].status,'plus_vue');
  assert.equal(rows[0].fees.devis_numero,987654);
  assert.equal(rows[0].fees.devis_accepte,0);
  assert.equal(rows[0].from_city,'Annecy');
  assert.equal(rows[0].to_city,'Albertville');
  for(const statut of ['rejected','deleted','cancelled','expired','accepted','draft']){
    assert.equal(CPSync.buildRows({cp95_devis:{987654:{...parsed,statut}}},'user-1',{plateformes:['Hiflow']}).length,0,statut);
  }
  assert.equal(CPSync.buildRows({cp95_devis:{987654:{...parsed,mission:undefined}}},'user-1',{plateformes:['Hiflow']}).length,0);
  assert.equal(CPSync.buildRows({...store,cp72_acceptees:{Hiflow:{1:{external_id:'123456',ids:{id_journey:'1302204'}}}}},'user-1',{plateformes:['Hiflow']}).filter(r=>r.kind==='disponible').length,0);
});

test('quotation vehicle enriches incomplete open mission and preserves known fields and W', () => {
  const payload = reponseDevis('pending');
  const q = payload.response.quotations[0];
  q.vehicle = {brand:'BYD',model:'ATTO 2 DMI',engine_type:'hybrid'};
  q.additional_services = ['Option w-garage'];
  q.journey = {id_journey:1290066, vehicle:{brand:'',model:null},
    stations:{start:{address:{city:'Annecy',zip_code:'74000'}},end:{address:{city:'Albertville',zip_code:'73200'}}},
    dates:{start:'209912090900',end:'209912091200'}};
  const parsed = CPNet.devisHiflow(payload)[0];
  assert.equal(parsed.mission.vehicle.brand,'BYD');
  assert.equal(parsed.mission.vehicle.model,'ATTO 2 DMI');
  assert.ok(parsed.mission.vehicle.energy);
  const base = {external_id:'1290066',from:'Annecy',to:'Albertville',vehicle:{brand:'BYD',energy:'inconnue',category:'SUV'}};
  const store = {cp95_devis:{1290066:parsed},cp50_hiflow_missions:{1290066:base}};
  const row = CPSync.buildRows(store,'user-1',{plateformes:['Hiflow']})[0];
  assert.equal(row.vehicle.model,'ATTO 2 DMI');
  assert.equal(row.vehicle.energy,parsed.mission.vehicle.energy);
  assert.equal(row.vehicle.category,'SUV');
  assert.ok(row.vehicle.competences.includes('Plaque W'));
  assert.equal(row.fees.devis_numero,1290066);
  assert.equal(row.fee,82.6);
  const only = CPSync.buildRows({cp95_devis:store.cp95_devis},'user-1',{plateformes:['Hiflow']})[0];
  assert.equal(only.vehicle.model,'ATTO 2 DMI');
  assert.ok(only.vehicle.competences.includes('Plaque W'));
});

test('robot preserves previously known vehicle fields when a mission becomes quotation-only',async()=>{
  const src=fs.readFileSync(require.resolve('../server/hiflow-sync-deploy/hiflow-sync.cjs'),'utf8');
  const start=src.indexOf('  // Absence de compétence dans une réponse partielle');
  const end=src.indexOf('  await supabaseUpsert(SUPABASE_URL',start);
  assert.ok(start>=0&&end>start);
  const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
  const run=new AsyncFunction('rows','resaBucket','USER_ID','SUPABASE_URL','SERVICE_KEY','fetch',src.slice(start,end));
  const rows=[
    {kind:'disponible',external_id:'1302204',status:'plus_vue',fee:55,fees:{devis_numero:5141545,devis_total:72.9,devis_accepte:0},vehicle:{brand:'BYD',energy:'inconnue',category:'Citadine'}},
    {kind:'disponible',external_id:'1302205',vehicle:{competences:['Plaque W']},fees:{devis_numero:5141546}},
    {kind:'disponible',external_id:'1302206',vehicle:{model:'Nouveau modèle',competences:['Plaque W']},fees:{devis_numero:5141547}},
    {kind:'disponible',external_id:'1302207',vehicle:{}}
  ];
  const feesBefore=JSON.stringify(rows[0].fees);
  await run(rows,{},'user-1','https://example.invalid','test',async url=>{
    const p=new URL(url).searchParams;
    assert.equal(p.get('user_id'),'eq.user-1');
    assert.equal(p.get('platform'),'eq.Hiflow');
    assert.equal(p.get('kind'),'eq.disponible');
    assert.equal(p.get('external_id'),'in.(1302204,1302205,1302206,1302207)');
    return {ok:true,json:async()=>[
      {external_id:'1302204',vehicle:{brand:'BYD',model:'ATTO 2 DMI',energy:'hybride',category:'SUV',gearbox:'automatique',competences:['Plaque W']}},
      {external_id:'1302205',vehicle:{brand:'Renault',model:'Clio'}},
      {external_id:'1302206',vehicle:{model:'Ancien modèle',energy:'essence'}},
      {external_id:'1302207',vehicle:{brand:'Peugeot',model:'208'}}
    ]};
  });
  assert.deepEqual(rows[0].vehicle,{brand:'BYD',model:'ATTO 2 DMI',energy:'hybride',category:'Citadine',gearbox:'automatique',competences:['Plaque W']});
  assert.equal(rows[0].status,'plus_vue');
  assert.equal(rows[0].fee,55);
  assert.equal(JSON.stringify(rows[0].fees),feesBefore);
  assert.equal(rows[1].vehicle.model,'Clio');
  assert.equal(rows[2].vehicle.model,'Nouveau modèle');
  assert.equal(rows[2].vehicle.energy,'essence');
  assert.deepEqual(rows[3].vehicle,{});
});


test('Hiflow : les quatre bornes explicites de la liste arrivent dans la ligne Supabase', () => {
  const [m] = CPNet.trajetsHiflow({response:{journeys:[{id_journey:1302217, dates:{
    start:'202612070830', appointment_departure_end:'202612071100',
    appointment_arrival_start:'202612071400', end:'202612071730'
  }}]}});
  const expected = {pickup_start:'2026-12-07T07:30:00.000Z',pickup_end:'2026-12-07T10:00:00.000Z',delivery_start:'2026-12-07T13:00:00.000Z',delivery_end:'2026-12-07T16:30:00.000Z'};
  const rows = CPSync.buildRows({cp50_hiflow_missions:{1302217:m}}, 'user-1', {plateformes:['Hiflow']});
  const row = rows.find(r=>r.external_id==='1302217');
  assert.ok(row);
  for(const [key,value] of Object.entries(expected)){
    assert.ok(m.dates[key], key);
    assert.equal(new Date(m.dates[key]).toISOString(),value);
    assert.ok(row[key], key);
    assert.equal(new Date(row[key]).toISOString(),value);
  }
});


test('Hiflow 1302944 : les créneaux RDV priment sur les bornes générales', () => {
  const [m] = CPNet.trajetsHiflow({response:{journeys:[{id_journey:1302944,dates:{
    start:'202612090800',end:'202612091800',
    appointment_departure_start:'202612090920',appointment_departure_end:'202612090935',
    appointment_arrival_start:'202612091500',appointment_arrival_end:'202612091700'
  }}]}});
  const expected={pickup_start:'2026-12-09T08:20:00.000Z',pickup_end:'2026-12-09T08:35:00.000Z',delivery_start:'2026-12-09T14:00:00.000Z',delivery_end:'2026-12-09T16:00:00.000Z'};
  for(const [k,v] of Object.entries(expected)) assert.equal(m.dates[k],v);
  const row=CPSync.buildRows({cp50_hiflow_missions:{1302944:m}},'user-1',{plateformes:['Hiflow']}).find(r=>r.external_id==='1302944');
  assert.ok(row);
  for(const [k,v] of Object.entries(expected)) assert.equal(row[k],v);
});


test('Hiflow : les horaires hebdomadaires des deux établissements sont transmis et les jours fermés conservés', () => {
  const mission = {
    external_id: '1302944', from: 'Ambérieu-en-Bugey', to: 'Mauguio',
    dates: {pickup_start:'2026-12-09T08:20:00.000Z',pickup_end:'2026-12-09T08:35:00.000Z',delivery_start:'2026-12-09T14:00:00.000Z',delivery_end:'2026-12-09T16:00:00.000Z'},
    horaires: {
      depart: {jours:{lundi:['08:00-12:30','13:00-18:00'],mardi:['08:00-12:30','13:00-18:00'],samedi:null,dimanche:null}},
      arrivee: {jours:{lundi:['09:00-12:00','14:00-18:00'],vendredi:['09:00-12:00','14:00-18:00'],samedi:null,dimanche:null}}
    }
  };
  const rows = CPSync.buildRows({cp50_hiflow_missions:{1302944:mission}}, 'user-1', {plateformes:['Hiflow']});
  const row = rows.find(r=>r.external_id==='1302944');
  assert.ok(row);
  assert.deepEqual(row.horaires.depart.jours.lundi,['08:00-12:30','13:00-18:00']);
  assert.deepEqual(row.horaires.depart.jours.samedi,null);
  assert.deepEqual(row.horaires.arrivee.jours.dimanche,null);
  assert.deepEqual(row.horaires.arrivee.jours.vendredi,['09:00-12:00','14:00-18:00']);
  assert.equal(row.pickup_end,'2026-12-09T08:35:00.000Z');
  assert.equal(row.delivery_end,'2026-12-09T16:00:00.000Z');
  assert.ok(CPSync.COLUMNS.includes('horaires'));
});


test('horairesHiflow : extrait les sept jours, les coupures et les jours fermés du détail adresse', () => {
  const h = CPNet.horairesHiflow([
    'Horaires',
    'Lundi : 08:00-12:30 | 13:00-18:00',
    'Mardi : 08:00-12:30 | 13:00-18:00',
    'Mercredi : 08:00-12:30 | 13:00-18:00',
    'Jeudi : 08:00-12:30 | 13:00-18:00',
    'Vendredi : 08:00-12:30 | 13:00-18:00',
    'Samedi : Fermé',
    'Dimanche : Fermé'
  ].join('\n'));
  assert.deepEqual(h.jours.lundi,['08:00-12:30','13:00-18:00']);
  assert.deepEqual(h.jours.vendredi,['08:00-12:30','13:00-18:00']);
  assert.equal(h.jours.samedi,null);
  assert.equal(h.jours.dimanche,null);
});


test('trajetsHiflow : une région valide sans mission est une liste vide, pas une réponse invalide', () => {
  assert.deepEqual(CPNet.trajetsHiflow({ response: { journeys: [] } }), []);
  assert.equal(CPNet.trajetsHiflow({ response: {} }), null);
  assert.equal(CPNet.trajetsHiflow({ response: { journeys: [{}] } }), null);
});


test('quotation pagination reports cap and repeated pages without discarding captured quotes',async()=>{
 const source=fs.readFileSync(require('node:path').join(__dirname,'../server/hiflow-sync-deploy/hiflow-sync.cjs'),'utf8');
 const start=source.indexOf('const debutPagination = Date.now();'),end=source.indexOf('  console.log(`[hiflow-sync] fin lecture devis',start);
 assert.ok(start>=0&&end>start);
 const run=new Function('page','parsed','devisBucket','CPNet','Date','payload','return (async()=>{'+source.slice(start,end)+'})()');
 const scenario=async({repeat=false,cap=false,timeout=false,total=undefined}={})=>{
  let clicks=0,clock=0;const bucket={'1':{id_quotation:'1'}};
  const next={count:async()=>1,evaluate:async()=>!cap&&!repeat&&!timeout&&clicks===2,isVisible:async()=>true,click:async()=>{clicks++;}};
  const page={url:()=> 'https://example.invalid',locator:()=>({first:()=>next}),waitForResponse:async()=>({json:async()=>({response:{quotations:[{id_quotation:String(repeat?1:clicks+1)}]}})})};
  const promise=run(page,[bucket['1']],bucket,{devisHiflow:p=>p.response.quotations},{now:()=>timeout?clock++*91000:0},{response:{total_quotations:total}});
  return {promise,bucket};
 };
 let x=await scenario();await x.promise;assert.deepEqual(Object.keys(x.bucket),['1','2','3']);
 x=await scenario({total:4});await assert.rejects(x.promise,/3\/4 devis confirmés/);assert.equal(Object.keys(x.bucket).length,3);
 x=await scenario({repeat:true});await assert.rejects(x.promise,/page répétée/);assert.deepEqual(Object.keys(x.bucket),['1']);
 x=await scenario({cap:true});await assert.rejects(x.promise,/budget atteint/);assert.equal(Object.keys(x.bucket).length,21);
 x=await scenario({timeout:true});await assert.rejects(x.promise,/budget atteint/);assert.deepEqual(Object.keys(x.bucket),['1']);
});

test('Hiflow regional missions precede quotation and invoice reads',()=>{const source=fs.readFileSync(require('node:path').join(__dirname,'../server/hiflow-sync-deploy/hiflow-sync.cjs'),'utf8');const sync=source.slice(source.indexOf('async function syncUnUtilisateur'));assert.ok(sync.indexOf('for (const region of REGIONS)')<sync.indexOf('await lireMesDevis(page, devisBucket)'));assert.ok(sync.indexOf('await reconcileRegion(')<sync.indexOf('await lireMesFactures(page)'));});


test('Hiflow detail: individual confirmed appointment bounds are retained without inventing missing times',()=>{
 const id='1302944', start='202612111400', end='202612111600';
 const node=dates=>({id_journey:id,dates});
 const a=CPNet.parisVersIso(start), b=CPNet.parisVersIso(end);
 assert.ok(a&&b);
 assert.deepEqual(CPNet.creneauxFicheHiflow(node({appointment_arrival_start:start}),id),{delivery_start:a});
 assert.deepEqual(CPNet.creneauxFicheHiflow(node({appointment_arrival_end:end}),id),{delivery_end:b});
 assert.deepEqual(CPNet.creneauxFicheHiflow([node({appointment_arrival_start:start}),node({appointment_arrival_end:end})],id),{delivery_start:a,delivery_end:b});
 assert.deepEqual(CPNet.creneauxFicheHiflow([node({appointment_arrival_start:start}),node({appointment_arrival_start:end})],id),{});
 assert.deepEqual(CPNet.creneauxFicheHiflow(node({appointment_arrival_start:end,appointment_arrival_end:start}),id),{});
});

test('Hiflow appointment detail cursor is persisted per user and advanced after processing',()=>{
 const source=fs.readFileSync(require('node:path').join(__dirname,'../server/hiflow-sync-deploy/hiflow-sync.cjs'),'utf8');
 assert.match(source,/platform=eq\.\' \+ encodeURIComponent\('Hiflow-details'\)/);
 assert.match(source,/select=position&limit=1/);
 assert.ok(source.includes('const noterTentativeHoraire = id =>'));
 assert.match(source,/platform:'Hiflow-details', position, updated_at/);
 assert.ok(source.includes('noterTentativeHoraire(id)'));
 assert.ok(source.includes('horairesTraitees++'));
 assert.ok(source.includes('curseur fiches horaires enregistré après sauvegarde des missions'));
  assert.ok(source.includes('const prioritairesHoraires ='));
  assert.ok(source.includes('const ids ='));
  assert.ok(source.includes('prioritairesHoraires,...diagnostic,...prioritaires,...candidats'));
});


test('Hiflow deploy workflow reconciles the 10-minute Cloud Scheduler job using Cloud Run IAM OIDC',()=>{
 const workflow=fs.readFileSync(require('node:path').join(__dirname,'../.github/workflows/deploy-hiflow-sync.yml'),'utf8');
 const source=fs.readFileSync(require('node:path').join(__dirname,'../server/hiflow-sync-deploy/hiflow-sync.cjs'),'utf8');
 assert.ok(workflow.includes('gcloud scheduler jobs describe hiflow-sync-10min'));
 assert.ok(workflow.includes('gcloud scheduler jobs update http hiflow-sync-10min'));
 assert.ok(workflow.includes('gcloud scheduler jobs create http hiflow-sync-10min'));
 assert.ok(workflow.includes('--schedule="*/10 * * * *"'));
 assert.ok(workflow.includes('--uri="$URL/sync"'));
 assert.ok(workflow.includes('--oidc-service-account-email="$SCHEDULER_SA"'));
 assert.ok(workflow.includes('--oidc-token-audience="$URL"'));
 assert.ok(workflow.includes('--member="serviceAccount:$SCHEDULER_SA" --role="roles/run.invoker"'));
 assert.ok(workflow.includes('--no-allow-unauthenticated'));
 assert.ok(!workflow.includes('gcloud secrets versions access latest'));
 assert.ok(!source.includes("req.headers['x-sync-secret']"));
});
