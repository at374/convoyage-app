// 28/11/2026 (demande Laurent) : boutons « Rechercher un autre trajet avant/après » sur chaque fiche
// (01 Aller, 02 Jonction, 03 Retour). Ces tests couvrent la logique pure de sélection des trajets
// supplémentaires (extraJourneysAtEdge), sans rendu DOM — le rendu complet est couvert manuellement et
// par les tests existants de transport-cards-mobile.test.cjs pour le reste de la fiche.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const H=require('../transport-mission-hub.js');

const at=(h,m,day='2026-11-16')=>new Date(day+'T'+String(h).padStart(2,'0')+':'+String(m).padStart(2,'0')+':00+01:00').toISOString();
const STOP1={lat:45.9020,lon:6.1200},STOP2={lat:45.9900,lon:6.1200};
function trip(line,depH,depM,durMin=20){
 const dep=at(depH,depM);
 const arrDate=new Date(dep);arrDate.setMinutes(arrDate.getMinutes()+durMin);
 const arr=arrDate.toISOString();
 const leg={kind:'transit',mode:'Bus',line,provider:'Réseau test',from:'A',to:'B',fromPoint:STOP1,toPoint:STOP2,departure:dep,arrival:arr};
 // Un vrai trajet (sorti d'assess()) porte aussi .departure/.arrival au niveau du trajet, pas seulement
 // sur chaque jambe — c'est ce que lit extraJourneysAtEdge (comme nextDepartureAfterMiss déjà existant).
 return {legs:[leg],departure:dep,arrival:arr};
}

test('extraJourneysAtEdge « avant » : renvoie les départs antérieurs, le plus proche de la borne en premier',()=>{
 const view={others:[trip('10',8,0),trip('11',8,30),trip('12',8,45),trip('13',9,30)]};
 const boundary=new Date(at(9,0)).getTime();
 const picked=H.extraJourneysAtEdge(view,null,[],'before',boundary,2);
 assert.equal(picked.length,2);
 assert.equal(picked[0].journey.legs[0].line,'12'); // 8h45, le plus proche de 9h00 en venant d'avant
 assert.equal(picked[0].relaxed,false); // vient du pool normal (others), pas du pool relâché
 assert.equal(picked[1].journey.legs[0].line,'11'); // puis 8h30
});

test('extraJourneysAtEdge « après » : renvoie les départs postérieurs, le plus proche de la borne en premier',()=>{
 const view={others:[trip('20',10,0),trip('21',10,30),trip('22',11,0),trip('23',9,0)]};
 const boundary=new Date(at(9,30)).getTime();
 const picked=H.extraJourneysAtEdge(view,null,[],'after',boundary,2);
 assert.equal(picked.length,2);
 assert.equal(picked[0].journey.legs[0].line,'20'); // 10h00, le plus proche de 9h30 en venant d'après
 assert.equal(picked[1].journey.legs[0].line,'21'); // puis 10h30
});

test('extraJourneysAtEdge : respecte les clés déjà affichées (pas de doublon)',()=>{
 const a=trip('30',8,0),b=trip('31',8,30);
 const view={others:[a,b]};
 const boundary=new Date(at(9,0)).getTime();
 const keyB=H.boardingKey(b);
 const picked=H.extraJourneysAtEdge(view,null,[keyB],'before',boundary,5);
 assert.equal(picked.length,1);
 assert.equal(picked[0].journey.legs[0].line,'30');
});

test('extraJourneysAtEdge : se replie sur hiddenPool (trajets écartés par rank, marche/marge) une fois le pool normal épuisé',()=>{
 // 28/11/2026 (cas réel Thonon↔Epagny : bouton « pas de trajet trouvé après » alors que des trajets
 // existaient, simplement écartés par rank() pour marche trop longue/arrivée trop tôt) : ces trajets
 // sont exposés via view.hiddenPool (calculé dans view(), transport-mission-hub.js) et doivent être
 // repêchés par le bouton, marqués `relaxed:true`, uniquement quand le pool normal ne suffit pas.
 const normal=trip('70',8,0);
 const hidden1=trip('71',8,20),hidden2=trip('72',8,40);
 const view={others:[normal],hiddenPool:[hidden1,hidden2]};
 const boundary=new Date(at(9,0)).getTime();
 const picked=H.extraJourneysAtEdge(view,null,[],'before',boundary,3);
 assert.equal(picked.length,3);
 assert.equal(picked[0].journey.legs[0].line,'70');assert.equal(picked[0].relaxed,false); // pool normal d'abord
 assert.equal(picked[1].journey.legs[0].line,'72');assert.equal(picked[1].relaxed,true); // puis hiddenPool, le plus proche de la borne
 assert.equal(picked[2].journey.legs[0].line,'71');assert.equal(picked[2].relaxed,true);
});

test('extraJourneysAtEdge : ne touche pas à hiddenPool si le pool normal couvre déjà le compte demandé',()=>{
 const view={others:[trip('80',8,0),trip('81',8,30)],hiddenPool:[trip('82',8,45)]};
 const boundary=new Date(at(9,0)).getTime();
 const picked=H.extraJourneysAtEdge(view,null,[],'before',boundary,2);
 assert.equal(picked.length,2);
 assert.ok(picked.every(p=>!p.relaxed));
});

test('extraJourneysAtEdge : renvoie moins que demandé quand le vivier est épuisé (pas plus disponible)',()=>{
 const view={others:[trip('40',8,0)]};
 const boundary=new Date(at(9,0)).getTime();
 const picked=H.extraJourneysAtEdge(view,null,[],'before',boundary,5);
 assert.equal(picked.length,1);
});

test('extraJourneysAtEdge : aucun trajet, ou borne/compte invalides => tableau vide',()=>{
 const view={others:[trip('50',8,0)]};
 const boundary=new Date(at(9,0)).getTime();
 assert.deepEqual(H.extraJourneysAtEdge(view,null,[],'before',boundary,0),[]);
 assert.deepEqual(H.extraJourneysAtEdge(view,null,[],'before',NaN,3),[]);
 assert.deepEqual(H.extraJourneysAtEdge({others:[]},null,[],'after',boundary,3),[]);
});

test('extraJourneysAtEdge : un trajet exactement à la borne n’est ni "avant" ni "après" (bornes strictes)',()=>{
 const onBoundary=trip('60',9,0);
 const view={others:[onBoundary]};
 const boundary=new Date(at(9,0)).getTime();
 assert.equal(H.extraJourneysAtEdge(view,null,[],'before',boundary,5).length,0);
 assert.equal(H.extraJourneysAtEdge(view,null,[],'after',boundary,5).length,0);
});
