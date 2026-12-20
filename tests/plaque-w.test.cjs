const test = require('node:test');
const assert = require('node:assert/strict');
const plaqueW = require('../plaque-w.js');

test('détecte la compétence Hiflow Plaque W garage', () => {
  assert.equal(plaqueW.detect({ vehicle: { competences: ['Plaque W garage obligatoire'] } }), true);
});
test('normalise casse, accents, espaces Unicode et tirets', () => {
  assert.equal(plaqueW.detect({ vehicle: { competences: ['PLAQUES\u00a0W‑GARAGE'] } }), true);
  assert.equal(plaqueW.detect({ vehicle: { competences: ['Plaque professionnelle obligatoire'] } }), true);
  assert.equal(plaqueW.detect({ vehicle: { competences: ['Plaque W professionnelle obligatoire'] } }), true);
});
test('le marqueur historique d’absence ne déclenche pas le logo', () => {
  assert.equal(plaqueW.detect({platform:'Hiflow',vehicle:{competences:['Plaque W non obligatoire']}}),false);
});
// 05/12/2026 (Laurent : « sur driiveme on peut aussi trouver les missions avec plaques W... pour mettre le
// logo rose plaque W dans les fiches ») : DriiveMe alimente désormais vehicle.competences (cf. driiveme.js,
// parseInfos) au même titre que Hiflow — le logo doit donc s'afficher pour les deux plateformes.
test('DriiveMe affiche aussi le logo rose (puce "Le convoyeur doit être muni de sa plaque W" lue sur la fiche)', () => {
  assert.equal(plaqueW.detect({platform:'DriiveMe',vehicle:{competences:['Plaque W']}}),true);
  assert.match(plaqueW.render({platform:'DriiveMe',vehicle:{competences:['Plaque W']}}),/fill="#f0559f"/);
});
test('une plateforme non reconnue (ni Hiflow ni DriiveMe) n’affiche jamais le logo, même avec le mot-clé', () => {
  assert.equal(plaqueW.detect({platform:'Otoqi',vehicle:{competences:['Plaque W']}}),false);
});
test('lit vehicle sérialisé en JSON et rend le SVG original une seule fois', () => {
  const mission = { vehicle: JSON.stringify({ competences: ['W-garage exigé'] }) };
  assert.match(plaqueW.render(mission), /width="150" height="32"/);
  assert.equal((plaqueW.render(mission).match(/class="plaqueW"/g) || []).length, 1);
  assert.equal(plaqueW.render({ vehicle: JSON.stringify({ competences: [] }) }), '');
});
test('n’infère jamais le pictogramme depuis une suite ou une autre propriété non compétence', () => {
  assert.equal(plaqueW.detect({ vehicle: { competences: [], suites: [{ competences: ['Plaque W obligatoire'] }] } }), false);
  assert.equal(plaqueW.detect({ notes: 'Plaque W obligatoire', vehicle: {} }), false);
});
test('accepte les champs explicites de compétence au niveau mission', () => {
  assert.equal(plaqueW.detect({ required_competences: ['Plaque W garage'] }), true);
  assert.equal(plaqueW.detect({ vehicleRequirements: ['Plaque W garage'] }), true);
});

test('mission Hiflow acceptée Albertville–Chambéry conserve l’exigence sous vehicle.competences', () => {
  const acceptedMission = {
    platform: 'Hiflow', kind: 'acceptee', from_city: 'Albertville', to_city: 'Chambéry',
    vehicle: { category: 'Citadine', model: 'ATTO 2 DMi Gris', energy: 'hybride rechargeable',
      competences: ['Plaque W garage obligatoire'] }
  };
  assert.equal(plaqueW.detect(acceptedMission), true);
  assert.match(plaqueW.render(acceptedMission), /aria-label="Plaque W garage"/);
});

const CPNetW=require('../server/hiflow-sync-deploy/hiflow-vendor/net-core.js');
const CPSyncW=require('../server/hiflow-sync-deploy/hiflow-vendor/sync-core.js');
test('Cloud Run Hiflow list preserves explicit W requirement through Supabase row and rose SVG',()=>{
  const [m]=CPNetW.trajetsHiflow({response:{journeys:[{id_journey:1302217,vehicle:{brand:'BYD',model:'Atto 3',type:'Suv',engine_type:'electric',competences:['Plaque W garage obligatoire']}}]}});
  assert.deepEqual(m.vehicle.competences,['Plaque W garage obligatoire']);
  const rows=CPSyncW.buildRows({cp50_hiflow_missions:{1302217:{...m,status:'available',last_seen_at:'2026-12-02T22:16:00Z'}},cp72_acceptees:{Hiflow:{}},cp70_missions_autres:{},cp96_factures:{},cp95_devis:{},cp98_attente:{}},'test-user',{plateformes:['Hiflow']});
  const row=rows.find(x=>x.external_id==='1302217');
  assert.ok(row);
  assert.match(plaqueW.render(row),/fill="#f0559f"/);
});
test('Cloud Run Hiflow booking preserves W requirement on journey',()=>{
  const [m]=CPNetW.reservationsHiflow({response:{booking:[{id_booking:1302217,journey:{required_competences:[{label:'Plaque W garage',required:true}]},vehicle:{model:'Atto 3'}}]}});
  assert.equal(plaqueW.detect(m),true);
});
test('Cloud Run Hiflow never infers W from electric vehicle or client',()=>{
  const [m]=CPNetW.trajetsHiflow({response:{journeys:[{id_journey:1302217,vehicle:{model:'Atto 3',engine_type:'electric'},brand:{company:'Cosmobilis - Bymycar Sud Est'}}]}});
  assert.equal(plaqueW.render(m),'');
});
test('Cloud Run Hiflow explicit negative W requirement takes precedence',()=>{
  const [m]=CPNetW.trajetsHiflow({response:{journeys:[{id_journey:1302217,required_competences:[{label:'Plaque W garage',required:false}],vehicle:{}}]}});
  assert.equal(plaqueW.detect(m),false);
});

test('Hiflow ignores W flags and requirements outside competencies',()=>{
  const [m]=CPNetW.trajetsHiflow({response:{journeys:[{id_journey:1302217,requirements:['Plaque W garage obligatoire'],plaque_w_required:true,vehicle:{plaqueWRequired:true}}]}});
  assert.deepEqual(m.vehicle.competences,[]);
  assert.equal(plaqueW.detect(m),false);
});
test('Hiflow explicit empty competencies clear prior W but absent competencies do not',()=>{
  const parse=vehicle=>CPNetW.trajetsHiflow({response:{journeys:[{id_journey:1302217,vehicle}]}})[0].vehicle.competences;
  assert.deepEqual(parse({competences:[]}),['Plaque W non obligatoire']);
  assert.deepEqual(parse({competences:['Permis B']}),['Plaque W non obligatoire']);
  assert.deepEqual(parse({}),[]);
  assert.deepEqual(parse({competences:[123]}),[]);
});

test('Hiflow : la compétence Plaque W seule suffit, sans le mot obligatoire',()=>{
  const [m]=CPNetW.trajetsHiflow({response:{journeys:[{id_journey:1302217,competences:['Plaque W']}]}});
  assert.match(plaqueW.render(m),/W-123-AA/);
  assert.match(plaqueW.render({platform:'Hiflow',vehicle:{competences:['Plaque W']}}),/W-123-AA/);
});

test('Option w-garage : service complémentaire Hiflow transmis au SVG',()=>{
  const [m]=CPNetW.trajetsHiflow({response:{journeys:[{id_journey:1302217,extra_services:[{label:'Option w-garage'}]}]}});
  assert.deepEqual(m.vehicle.competences,['Plaque W']);
  assert.match(plaqueW.render(m),/W-123-AA/);
  const [q]=CPNetW.devisHiflow({response:{quotations:[{id_quotation:123456,status:'pending',journey:{id_journey:1302217},additional_services:['Option w-garage']}] }});
  const rows=CPSyncW.buildRows({cp50_hiflow_missions:{1302217:{external_id:'1302217',from:'Annecy',to:'Albertville',vehicle:{competences:['Plaque W non obligatoire']}}},cp95_devis:{123456:q}},'test-user',{plateformes:['Hiflow']});
  assert.equal(rows.length,1);
  assert.match(plaqueW.render(rows[0]),/W-123-AA/);
});

// 20/12/2026 (Laurent : mission Hiflow #1506877, Annecy→Albertville — la fiche Hiflow affichait « Option W »,
// sans le mot « garage », et le logo n'apparaissait jamais : optionW() exigeait jusqu'ici « garage » à la
// suite de « w » dans le libellé).
test('Option W (sans "garage") : service complémentaire Hiflow transmis au SVG',()=>{
  const [m]=CPNetW.trajetsHiflow({response:{journeys:[{id_journey:1506877,extra_services:[{label:'Option W'}]}]}});
  assert.deepEqual(m.vehicle.competences,['Plaque W']);
  assert.match(plaqueW.render(m),/W-123-AA/);
});
