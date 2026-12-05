// 05/12/2026 (Laurent : « pourquoi il ne cherche pas des trajets en train, pourtant il y en a », mission
// réelle Epagny Metz-Tessy → 1490 Avenue Andrée Lasquin, Sallanches — adresse d'une concession, jamais
// géocodée au numéro exact, donc point d'arrivée « approximatif ») : un trajet SNCF réel était retrouvé par
// le moteur (sncf-fallback.js) mais disparaissait de TOUTE présentation (picks, others, alternatives, pool
// masqué « marche trop longue ») à cause d'un filtre, dans view(), qui redérivait la limite de marche
// directement sur les jambes sans la tolérance « point GPS approximatif » qu'assess() applique déjà.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const H=require('../transport-mission-hub.js');

function fakeRouter(factor=1.3){
 return {route:async(a,b)=>{const d=H.meters(a,b)*factor;
  return {status:'calculated',distanceMeters:d,durationSeconds:Math.round(d/1.2),geometry:[a,b],from:a,to:b,endpointsMatched:true};}};
}
const HOME={lat:45.93561,lon:6.09269};
const STATION={lat:45.900,lon:6.300};
// Marche de sortie calculée (gare -> adresse) ≈ 3800 m avec le routeur de test (facteur 1.3) : au-delà de la
// limite réglée (3000 m) mais dans la tolérance « point GPS approximatif » (+1500 m, cf. transport-mission-hub.js).
const DEST={lat:45.900+0.026287862326856943,lon:6.300};

function trainJourney(){
 return {source:'SNCF (GTFS officiel)',sources:['SNCF (GTFS officiel)'],alerts:[],missing:['horaire GTFS non confirmé en temps réel'],
  legs:[{kind:'transit',mode:'Train',provider:'SNCF',line:'TER',from:'Domicile',to:'Gare',fromPoint:HOME,toPoint:HOME,
    departure:'2026-12-05T08:00:00+01:00',arrival:'2026-12-05T08:05:00+01:00',durationSeconds:300},
   {kind:'transit',mode:'Train',provider:'SNCF',line:'TER',from:'Gare',to:'Gare d’arrivée',fromPoint:HOME,toPoint:STATION,
    departure:'2026-12-05T08:10:00+01:00',arrival:'2026-12-05T09:40:00+01:00',durationSeconds:5400}]};
}

async function runSession(approximateTo){
 const task={label:'Aller',from:HOME,to:DEST,fromName:'Domicile',toName:'Jean Lain Sallanches',
  fromCity:'Epagny Metz-Tessy',toCity:'Sallanches',latestArrival:'2026-12-05T11:00:00+01:00',marginMinutes:15,
  walkMaxMeters:3000,approximateTo};
 const providers={sncf:{name:'SNCF',enabled:()=>true,run:async()=>[trainJourney()]}};
 let last=null;
 const s=H.createSession({tasks:[task],providers,router:fakeRouter(),walkMaxKm:3,onUpdate:(l,v)=>{last=v;}});
 await new Promise(r=>setTimeout(r,300));
 s.dispose&&s.dispose();
 return last;
}

test('adresse approximative : un trajet SNCF réel avec marche de sortie légèrement au-dessus de la limite reste visible (tolérance « à vérifier »)',async()=>{
 const v=await runSession(true);
 assert.ok(v,'session sans résultat');
 const everywhere=[...(v.picks||[]).map(p=>p.journey),...(v.others||[])];
 const found=everywhere.find(j=>(j.sources||[]).includes('SNCF (GTFS officiel)'));
 assert.ok(found,'le trajet SNCF doit apparaître dans picks/others malgré la marche légèrement longue (point approximatif)');
 assert.ok(found.reasons.some(r=>r.startsWith('marche longue à vérifier')),'doit porter la mention « à vérifier », pas une exclusion');
 assert.ok(!found.reasons.some(r=>r.startsWith('marche trop longue')));
});

test('adresse exacte : la même marche réellement trop longue est écartée mais reste comptabilisée (pool masqué), jamais invisible partout',async()=>{
 const v=await runSession(false);
 assert.ok(v,'session sans résultat');
 const everywhere=[...(v.picks||[]).map(p=>p.journey),...(v.others||[])];
 assert.ok(!everywhere.some(j=>(j.sources||[]).includes('SNCF (GTFS officiel)')),'ne doit pas apparaître comme trajet normal');
 assert.equal(v.hidden.longWalk,1,'le trajet écarté pour marche trop longue doit être comptabilisé dans le diagnostic');
 const relaxed=[...(v.hiddenPool||[]),...(v.alternatives||[])];
 assert.ok(v.extraSession.items.some(j=>(j.sources||[]).includes('SNCF (GTFS officiel)')&&j.reasons.some(r=>r.startsWith('marche trop longue'))),
  'le trajet doit rester traçable (s.items) pour le diagnostic/les suggestions trottinette, pas disparaître sans trace');
});
