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

test('extraJourneysAtEdge : compare hiddenPool et pool normal chronologiquement',()=>{
 // 28/11/2026 (cas réel Thonon↔Epagny : bouton « pas de trajet trouvé après » alors que des trajets
 // existaient, simplement écartés par rank() pour marche trop longue/arrivée trop tôt) : ces trajets
 // sont exposés via view.hiddenPool (calculé dans view(), transport-mission-hub.js) et doivent être
 // repêchés par le bouton, marqués `relaxed:true`, selon leur ordre chronologique.
 const normal=trip('70',8,0);
 const hidden1=trip('71',8,20),hidden2=trip('72',8,40);
 const view={others:[normal],hiddenPool:[hidden1,hidden2]};
 const boundary=new Date(at(9,0)).getTime();
 const picked=H.extraJourneysAtEdge(view,null,[],'before',boundary,3);
 assert.equal(picked.length,3);
 assert.equal(picked[0].journey.legs[0].line,'72');assert.equal(picked[0].relaxed,true);
 assert.equal(picked[1].journey.legs[0].line,'71');assert.equal(picked[1].relaxed,true);
 assert.equal(picked[2].journey.legs[0].line,'70');assert.equal(picked[2].relaxed,false);
});

test('extraJourneysAtEdge : inclut le départ secondaire plus proche même si le pool normal suffit',()=>{
 const view={others:[trip('80',8,0),trip('81',8,30)],hiddenPool:[trip('82',8,45)]};
 const boundary=new Date(at(9,0)).getTime();
 const picked=H.extraJourneysAtEdge(view,null,[],'before',boundary,2);
 assert.equal(picked.length,2);
 assert.deepEqual(picked.map(p=>p.journey.legs[0].line),['82','81']);
 assert.deepEqual(picked.map(p=>p.relaxed),[true,false]);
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

test('avant/après : validation de la chaîne piétonne complète et des horaires',()=>{
 const points=Array.from({length:6},(_,i)=>({lat:45.9+i*.005,lon:6.12}));
 const task={from:points[0],to:points[5],walkMaxMeters:3000};
 const leg=(i,kind,start,end)=>({kind,fromPoint:points[i],toPoint:points[i+1],
  departure:at(8,start),arrival:at(8,end),...(kind==='walk'?{distanceMeters:600,durationSeconds:(end-start)*60}:{})});
 const legs=[leg(0,'walk',0,8),leg(1,'transit',10,20),leg(2,'walk',20,28),leg(3,'transit',35,45),leg(4,'walk',45,53)];
 assert.equal(H.extraWalksComplete({legs},task),true);
 for(const index of [0,2,4]){
  assert.equal(H.extraWalksComplete({legs:legs.filter((_,i)=>i!==index)},task),false,'marche manquante '+index);
  for(const patch of [{distanceMeters:3001},{distanceMeters:undefined},{durationSeconds:undefined},{durationSeconds:1},{distanceMeters:-1}]){
   assert.equal(H.extraWalksComplete({legs:legs.map((l,i)=>i===index?{...l,...patch}:l)},task),false);
  }
 }
 assert.equal(H.extraWalksComplete({legs,missing:['marches non calculées (quota de la fiche)']},task),false);
 assert.equal(H.extraWalksComplete({legs}, {...task,walkMaxMeters:500}),false);
});

 test('Après : conserve les départs tardifs au-delà de la marge de mission',()=>{
 const a=trip('21',13,54,20), b=trip('21',14,5,20), c=trip('21',14,20,20);
 const view={task:{latestArrival:at(14,19),pickupWindowImpossible:false,marginMinutes:5},others:[a],latePool:[{...b,feasible:false,reasons:['arrivée après l’heure de mission']},{...c,feasible:false,reasons:['arrivée après l’heure de mission']}]};
 const first=H.extraJourneysAtEdge(view,null,[H.boardingKey(a)],'after',Date.parse(a.departure),1);
 assert.equal(first.length,1);assert.equal(first[0].journey.departure,b.departure);assert.equal(first[0].journey.feasible,false);
 const second=H.extraJourneysAtEdge(view,null,[H.boardingKey(a),H.boardingKey(b)],'after',Date.parse(b.departure),1);
 assert.equal(second.length,1);assert.equal(second[0].journey.departure,c.departure);
 });

 test('Après : un trajet plus rapide partant après 17h25 reste visible même s’il arrive avant 18h33',()=>{
 const a=trip('Y22',17,25,68), b=trip('30',17,40,29), c=trip('10',18,0,20);
 const view={task:{latestArrival:at(18,30),pickupWindowImpossible:false},others:[a,b,c]};
 const result=H.extraJourneysAtEdge(view,null,[H.boardingKey(a)],'after',Date.parse(a.departure),2);
 assert.deepEqual(result.map(x=>x.journey.departure),[b.departure,c.departure]);
 });

 test('extra search axis is forwarded and exhaustion is scoped to axis and direction',()=>{
 const source=require('node:fs').readFileSync(require.resolve('../transport-mission-hub.js'),'utf8');
 assert.match(source,/const cursorKey=axis\+':'\+direction/);
 assert.match(source,/s\.extraCursor\?\.\[cursorKey\]/);
 assert.match(source,/const edgeKey=axis\+':'\+dir/);
 assert.match(source,/v\.searchExtra\(dir,boundary,\[\.\.\.moreState\.retained\.keys\(\)\],axis\)/);
 assert.match(source,/extraTime\(it\.journey,v\.task,dir,axis\)/);
 });
