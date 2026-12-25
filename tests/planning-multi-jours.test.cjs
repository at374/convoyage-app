const test=require('node:test'),assert=require('node:assert/strict');
const P=require('../planning.js'),G=require('../geo.js');
const reg={domicile_lat:45.764,domicile_lng:4.8357,domicile_ville:'Lyon'};
const V={Lyon:[45.764,4.8357],Paris:[48.8566,2.3522],Marseille:[43.2965,5.3698],Grenoble:[45.1885,5.7245],Lille:[50.6292,3.0573],Bordeaux:[44.8378,-0.5792],Valence:[44.9334,4.8924]};
let id=0;const d=(j,h)=>`2027-01-${j}T${h}:00+01:00`;
const M=(a,b,ps,pe,ds,de,fee,x={})=>({platform:'Hiflow',external_id:'m'+(++id),kind:'disponible',status:'disponible',from_city:a,to_city:b,origin_lat:V[a][0],origin_lng:V[a][1],destination_lat:V[b][0],destination_lng:V[b][1],pickup_start:ps,pickup_end:pe,delivery_start:ds,delivery_end:de,fee,distance_km:G.routeKm({lat:V[a][0],lng:V[a][1]},{lat:V[b][0],lng:V[b][1]}),...x});
const plan=(ms,o={})=>P.planifier(ms,reg,{debut:P.parisVersMs('2027-01-11','06:00'),jours:3,nuits_max:2,seuil_dom:150,maintenant:0,...o});
const noms=p=>p.etapes.map(e=>e.mission.from_city+'>'+e.mission.to_city).join(' ');

test('un créneau de plusieurs jours n’occupe que la conduite',()=>{
 const r=plan([M('Lyon','Paris',d(11,'09:00'),d(11,'10:00'),d(11,'15:00'),d(11,'16:00'),150),M('Paris','Lyon',d(11,'00:00'),d(13,'23:59'),null,d(13,'23:59'),150)]);
 assert.equal(noms(r.plans[0]),'Lyon>Paris Paris>Lyon');assert.equal(r.plans[0].etapes[1].debut,Date.parse(d(12,'09:00')));assert.equal(r.plans[0].etapes[1].horairesInconnus,true);
});
test('aucun trajet de nuit : Lille 20 h → Marseille 14 h n’est pas proposé',()=>{
 const r=plan([M('Lyon','Lille',d(11,'10:00'),d(11,'11:00'),d(11,'19:00'),d(11,'20:00'),300),M('Marseille','Lyon',d(12,'14:00'),d(12,'15:00'),d(12,'18:00'),d(12,'19:00'),250)]);
 assert.ok(r.plans.length);assert.ok(r.plans.every(p=>p.etapes.length===1));
});
test('le retour respecte la dernière journée et l’heure de fin choisie',()=>{
 const m=[M('Lyon','Bordeaux',d(11,'12:00'),d(11,'13:00'),d(11,'19:00'),d(11,'20:00'),300)];
 assert.equal(plan(m,{jours:1}).plans.length,0);
 const p=plan(m,{heureFin:1200}).plans[0];assert.ok(p&&P.minutesParis(p.retour.arrivee)<=1200);
});
test('une nuit au domicile ne coûte pas d’hôtel et ne compte pas dehors',()=>{
 const m=[M('Lyon','Grenoble',d(11,'09:00'),d(11,'10:00'),d(11,'12:00'),d(11,'13:00'),120),M('Lyon','Valence',d(12,'09:00'),d(12,'10:00'),d(12,'12:00'),d(12,'13:00'),120)];
 const p=plan(m,{nuits_max:0,budget_hotel:60}).plans[0];
 assert.equal(p.etapes.length,2);assert.equal(p.nuits,0);assert.equal(p.coutHotel,0);assert.equal(p.nuitsDomicile,1);
});
test('un dépôt fermé ce jour-là écarte la mission',()=>{
 const r=plan([M('Lyon','Paris',d(12,'09:00'),d(12,'18:00'),d(12,'16:00'),d(12,'20:00'),200,{horaires:{depart:{jours:{mardi:null}},arrivee:{jours:{}}}})]);
 assert.equal(r.plans.length,0);assert.equal(r.ecartees.horaires,1);
});
test('une mission acceptée à cheval sur la période bloque ce temps',()=>{
 const acc=M('Lyon','Lille',d(10,'20:00'),d(10,'21:00'),null,d(11,'14:00'),100,{kind:'acceptee',status:'acceptee'});
 const r=plan([acc,M('Lyon','Grenoble',d(11,'09:00'),d(11,'10:00'),d(11,'12:00'),d(11,'13:00'),120)],{inclureAcceptees:true});
 assert.equal(r.plans.length,0);
});
test('une mission acceptée est toujours incluse, un trajet refusé ne revient pas',()=>{
 const acc=M('Lyon','Grenoble',d(12,'09:00'),d(12,'10:00'),null,d(12,'12:00'),50,{kind:'acceptee',status:'acceptee'}),m=M('Lyon','Valence',d(11,'09:00'),d(11,'10:00'),d(11,'12:00'),d(11,'13:00'),120);
 let r=plan([m,acc],{inclureAcceptees:true});assert.ok(r.plans.every(p=>p.etapes.some(e=>e.acceptee)));assert.equal(r.plans[0].etapes.length,2);
 r=plan([m,acc],{inclureAcceptees:true,interdits:['domicile>Hiflow|'+m.external_id]});assert.ok(r.plans.every(p=>p.etapes.length===1));
});
test('chaque proposition reste cohérente (contrôle aléatoire indépendant, changement d’heure compris)',()=>{
 let s=5;const rn=()=>(s=(s*16807)%2147483647)/2147483647,ri=k=>rn()*k|0,c=Object.keys(V);let vus=0;
 for(let k=0;k<40;k++){const debut=P.parisVersMs('2027-03-26','06:00'),nuits=ri(4),ms=[];
  for(let i=0;i<80;i++){const a=c[ri(7)],b=c[(c.indexOf(a)+1+ri(6))%7],large=rn()<.3,t=P.parisVersMs('2027-03-'+(26+ri(4)),large?'00:00':String(7+ri(10)).padStart(2,'0')+':00'),e=large?t+2*864e5-6e4:t+(5+ri(8))*36e5;ms.push(M(a,b,new Date(t).toISOString(),new Date(large?e:t+36e5).toISOString(),null,new Date(e).toISOString(),60+ri(300)));}
  for(const p of P.planifier(ms,reg,{debut,jours:4,nuits_max:nuits,heureFin:1260,maintenant:0}).plans){vus++;let t=p.depart;assert.ok(t>=debut);
   for(const e of p.etapes){assert.ok(e.debut>=t-1&&e.debut<=Date.parse(e.mission.pickup_end)&&e.fin<=Date.parse(e.mission.delivery_end)+1&&P.minutesParis(e.fin)<=1260);t=e.fin;}
   assert.ok(P.minutesParis(p.retour.arrivee)<=1260);assert.ok(p.nuits<=nuits);assert.ok(P.jourParis(p.retour.arrivee)-P.jourParis(debut)<4);
   for(const q of p.trajets)assert.ok(q.depart>=q.plusTot-1&&q.arrivee+q.margeMin*6e4<=q.plusTard+1);}}
 assert.ok(vus>50);
});

test('tous les plannings : chaque suite possible dans la distance choisie, classée par km entre missions',()=>{
 const ms=[M('Lyon','Grenoble',d(11,'09:00'),d(11,'10:00'),d(11,'12:00'),d(11,'13:00'),120),M('Grenoble','Lyon',d(12,'09:00'),d(12,'10:00'),d(12,'12:00'),d(12,'13:00'),120),
  M('Grenoble','Valence',d(12,'10:00'),d(12,'11:00'),d(12,'14:00'),d(12,'15:00'),120),M('Valence','Lyon',d(13,'09:00'),d(13,'10:00'),d(13,'12:00'),d(13,'13:00'),120)];
 const t=plan(ms,{tous:true,kmMax:10}).tous,s=t.liste.map(x=>x.etapes.map(m=>m.from_city+'>'+m.to_city).join(' '));
 assert.equal(t.tronque,false);assert.equal(new Set(s).size,s.length);
 for(const attendu of ['Lyon>Grenoble Grenoble>Lyon','Lyon>Grenoble Grenoble>Valence','Grenoble>Valence Valence>Lyon','Lyon>Grenoble Grenoble>Valence Valence>Lyon'])assert.ok(s.includes(attendu),attendu);
 assert.ok(t.liste.every(x=>x.etapes.length>=2&&x.kmEntre<=10*(x.etapes.length-1)));
 assert.deepEqual(t.liste.map(x=>x.kmEntre),t.liste.map(x=>x.kmEntre).slice().sort((a,b)=>a-b));
 assert.equal(t.liste[0].detail().etapes.length,t.liste[0].etapes.length);
});

test('25/12/2026 : une liaison en transports est comptée en durée réaliste, pas en durée voiture',()=>{
 const p=plan([M('Grenoble','Lyon',d(11,'14:00'),d(11,'15:00'),d(11,'17:00'),d(11,'18:00'),200)]).plans[0];
 const t=p.trajets[0];assert.ok(t.km>80);assert.ok(t.heures>=1.5+t.km/60-0.01);
});
