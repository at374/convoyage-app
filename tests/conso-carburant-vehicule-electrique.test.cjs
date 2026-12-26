'use strict';
// 05/12/2026 (Laurent : « verifie aussi le calcul du carburant selon les véhicules utilisés ») : vehiculeConso()
// ne détecte un véhicule électrique QUE via un champ energy explicite ("electrique"/"ev"/"bev") fourni par la
// plateforme. Or une mission Hiflow réelle (external_id 1303989) porte vehicle:{brand:"BYD",model:"DOLPHIN G",
// category:"Berline"} SANS AUCUN champ energy — le BYD Dolphin est pourtant 100% électrique. Sans repère, l'app
// affichait un coût carburant essence/diesel inventé pour un véhicule qui n'en consomme pas. Fix : quand l'ADEME
// ne connaît ce modèle QUE sous une motorisation électrique, c'est noté dans le cache ADEME et utilisé par
// txtConso()/evLiens() même quand V.ev est resté faux.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../routes-ui.js'),'utf8');

function construireModule() {
  const start=src.indexOf('  const CONSO_DEF =');
  const end=src.indexOf('\n  const tagsSans =');
  assert.ok(start>=0 && end>start, 'bloc consommation introuvable (CONSO_DEF..tagsRapide)');
  const corps='const euro = v => "€" + Number(v).toFixed(2);\n' + src.slice(start,end) +
    '\nreturn {txtConso, ademeCharger, evLiens, etqConso, ademeLire, ademeCle, modeleProche};';
  return new Function(corps)();
}

function contexte({fetchImpl, storageInitial}={}) {
  const store = Object.assign({}, storageInitial);
  global.CPAccount = { storage: {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k,v) => { store[k]=String(v); },
    removeItem: k => { delete store[k]; },
  } };
  global.document = { querySelectorAll: () => [], getElementById: () => null };
  global.window = global;
  global.fetch = fetchImpl || (async () => ({ ok:true, json: async () => ({results:[]}) }));
  return store;
}

// Modèle ADEME connu uniquement en motorisation électrique (comme le BYD Dolphin, absent de la base en version thermique).
const ademeElectriqueSeulement = async () => ({ ok:true, json: async () => ({ results: [
  { Energie:'ELECTRIC', Conso_vitesse_mixte_Min: null },
  { Energie:'ELECTRIC', Conso_vitesse_mixte_Min: null },
] }) });

test('BYD Dolphin (vehicle.energy absent côté Hiflow) : aucun coût carburant inventé une fois l’ADEME consultée', async () => {
  contexte({ fetchImpl: ademeElectriqueSeulement });
  const M = construireModule();
  // Reproduit vehiculeConso() pour vehicle:{brand:"BYD",model:"DOLPHIN G",category:"Berline"} sans champ energy :
  // category "Berline" matche le repli générique /berline|.../ -> cat:'moyenne' ; en:'' faute de champ energy ; ev:false (le bug).
  const V = { cat:'moyenne', en:'', mod:'DOLPHIN', mod2:'', ch:0, nrj:'', ev:false };
  global.window.__cpMix = { veh: V };
  // Avant la découverte ADEME (requête asynchrone), rien n'indique encore que ce véhicule est électrique :
  // une estimation (temporaire, le temps que ademeCharger() résolve) reste inévitable à cet instant précis.
  await M.ademeCharger(V);
  const cle = M.ademeCle(V);
  assert.deepEqual(M.ademeLire()[cle], { l: 0, ev: true }, 'le modèle doit être noté 100% électrique par l’ADEME');
  assert.doesNotMatch(M.txtConso(100, 90), /⛽| L ·|€/, 'aucun coût carburant affiché une fois le véhicule reconnu électrique par l’ADEME');
});

test('evLiens() propose les liens de recharge pour ce même véhicule, même si V.ev est resté faux', async () => {
  contexte({ fetchImpl: ademeElectriqueSeulement });
  const M = construireModule();
  const V = { cat:'moyenne', en:'', mod:'DOLPHIN', mod2:'', ch:0, nrj:'', ev:false };
  global.window.__cpMix = { veh: V };
  assert.equal(M.evLiens(), '', 'avant découverte ADEME : pas encore de lien de recharge (cohérent, rien n’est encore su)');
  await M.ademeCharger(V);
  assert.match(M.evLiens(), /ABRP/, 'une fois l’ADEME consultée, les liens de recharge doivent apparaître');
});

test('non-régression : un modèle thermique connu de l’ADEME garde son estimation essence/diesel', async () => {
  const fetchThermique = async () => ({ ok:true, json: async () => ({ results: [
    { Energie:'GAZOLE', Conso_vitesse_mixte_Min: 5.0, Conso_vitesse_mixte_Max: 5.4, Puissance_maximale: 96 },
  ] }) });
  contexte({ fetchImpl: fetchThermique, storageInitial: { cp_prix_carb_daily_v1: JSON.stringify({
    schemaVersion:1, date:'2026-12-05', currency:'EUR', unit:'litre',
    prices:{ gazole:{eurPerLitre:2.0,stations:100}, sp95:{eurPerLitre:1.9,stations:100}, sp98:{eurPerLitre:2.0,stations:100}, e10:{eurPerLitre:1.9,stations:100}, e85:{eurPerLitre:0.9,stations:100}, gplc:{eurPerLitre:1.1,stations:100} },
  }) } });
  const M = construireModule();
  const V = { cat:'moyenne', en:'gazole', mod:'3008', mod2:'', ch:0, nrj:'GAZOLE', ev:false };
  global.window.__cpMix = { veh: V };
  await M.ademeCharger(V);
  const cle = M.ademeCle(V);
  assert.ok(M.ademeLire()[cle] && M.ademeLire()[cle].l > 0, 'un modèle thermique connu garde une consommation non nulle');
  const txt = M.txtConso(100, 90);
  assert.match(txt, /⛽ ≈ .* L/, 'estimation carburant toujours affichée pour un véhicule thermique');
  assert.doesNotMatch(M.evLiens(), /ABRP/, 'pas de lien de recharge pour un véhicule thermique');
});

test('véhicule électrique connu : coût en fourchette à partir de la consommation ADEME (Wh/km)', async () => {
  contexte({ fetchImpl: async () => ({ ok:true, json: async () => ({ results: [
    { Energie:'ELECTRIC', Conso_elec_Min: 150, Conso_elec_Max: 150 },
  ] }) }) });
  const M = construireModule();
  const V = { cat:'moyenne', en:'electrique', mod:'208', mod2:'', ch:0, nrj:'', ev:true };
  global.window.__cpMix = { veh: V };
  await M.ademeCharger(V);
  assert.equal(M.ademeLire()[M.ademeCle(V)].kwh, 15);
  const t = M.txtConso(100, 90);
  assert.match(t, /≈ 15 kWh · €6\.00 à €10\.35 · 0,40–0,69/);
  assert.doesNotMatch(t, /⛽/);
});

test('consommation du modèle inconnue : aucun coût calculé, essence comme électrique', async () => {
  contexte();
  const M = construireModule();
  for (const ev of [false, true]) {
    const V = { cat:'routiere', en: ev ? 'electrique' : 'essence', mod:'INCONNU' + ev, mod2:'', ch:0, nrj:'', ev };
    global.window.__cpMix = { veh: V };
    await M.ademeCharger(V);
    const t = M.txtConso(100, 90);
    assert.match(t, /Consommation du modèle inconnue/);
    assert.doesNotMatch(t, /€|≈/);
  }
});

test('modèles de la même marque rapprochés quand le nom diffère légèrement', () => {
  contexte();
  const M = construireModule();
  const peugeot = ['208', '2008', '308', '3008', 'RIFTER', 'TRAVELLER'], citroen = ['C3', 'C3 AIRCROSS', 'C5 X', 'C5 AIRCROSS', 'SPACE TOURER'];
  assert.equal(M.modeleProche('E-208', peugeot), '208');
  assert.equal(M.modeleProche('5008 II', peugeot), '3008');
  assert.equal(M.modeleProche('C3 AIRCROSS SHINE', citroen), 'C3 AIRCROSS');
  assert.equal(M.modeleProche('SPACETOURER', citroen), 'SPACE TOURER');
  assert.equal(M.modeleProche('MEGANE E-TECH', ['MEGANE', 'CLIO']), 'MEGANE');
  assert.equal(M.modeleProche('MODEL Y', ['MODEL 3']), null);
  assert.equal(M.modeleProche('C5', citroen), null, 'deux variantes possibles : on ne choisit pas');
});

test('électrique absent de l’ADEME : la petite base prend le relais et le dit', async () => {
  const base = JSON.parse(fs.readFileSync(path.join(__dirname,'../data/conso-electrique.json'),'utf8'));
  contexte({ fetchImpl: async url => ({ ok:true, json: async () => String(url).includes('conso-electrique') ? base : ({ results: [] }) }) });
  const M = construireModule();
  const V = { cat:'moyenne', en:'electrique', mod:'ATTO', mod2:'', nom:'ATTO 3', marque:'BYD', ch:0, nrj:'', ev:true };
  global.window.__cpMix = { veh: V };
  await M.ademeCharger(V);
  assert.equal(M.ademeLire()[M.ademeCle(V)].kwh, base.marques.BYD['ATTO 3']);
  assert.match(M.txtConso(100, 90), /kWh · €.* · conso indicative Open EV Data/);
});

test('Master IV manuel sans énergie : carburant gazole calculé (absent de l’ADEME)', () => {
  contexte({ storageInitial: { cp_ademe5: '{}' } });
  const M = construireModule();
  const V = { cat:'utilitaire', en:'', mod:'MASTER', mod2:'MASTER IV', marque:'RENAULT', nom:'MASTER IV', manuelle:true, ch:0, nrj:'', ev:false };
  global.window.__cpMix = { veh: V };
  assert.match(M.txtConso(100, 90), /⛽ ≈ 9,2 L.*fiche technique/);
  V.manuelle = false; V.mod = 'MASTER';
  assert.doesNotMatch(M.txtConso(100, 90), /≈/, 'automatique sans énergie : peut être électrique, aucun coût inventé');
});
