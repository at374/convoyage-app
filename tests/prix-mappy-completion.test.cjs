const test=require('node:test'),a=require('node:assert/strict');
const H=require('../transport-mission-hub.js');
const train={kind:'transit',mode:'Train',provider:'SNCF',line:'TGV',from:'Annecy',to:'Lyon Part Dieu',departure:'2027-01-02T05:52:00Z',arrival:'2027-01-02T07:53:00Z'};
test('complete exact public quote without losing bus fare',async()=>{
 global.CP_MAPPY_QUOTE=async l=>{a.equal(l.from,'Annecy');return {cents:3490,source:'mappy',cardCode:null};};
 try{
 const j={legs:[train,{kind:'transit',mode:'Bus'}],price:{status:'partial',amounts:{EUR:2},legFares:[null,{amount:2,currency:'EUR'}]}};
 const p=await H.completeMappyPrice(j);a.equal(p.amounts.EUR,36.9);a.equal(p.legFares[1].amount,2);
 global.CP_MAPPY_QUOTE=async()=>null;a.equal(await H.completeMappyPrice(j),null);
 a.equal(await H.completeMappyPrice({...j,legs:[train,train],price:{status:'partial',amounts:{EUR:0}}}),null);
 }finally{delete global.CP_MAPPY_QUOTE;}
});

test('billet avec correspondance exact : destination, horaires, et un seul montant',async()=>{
 const first={...train,to:'Aix-les-Bains',arrival:'2027-01-02T06:24:00Z',toPoint:{lat:45.68,lon:5.91}};
 const last={...train,from:'Aix-les-Bains',departure:'2027-01-02T06:41:00Z',toPoint:{lat:45.76,lon:4.85}};
 const j={legs:[first,last],price:{status:'unknown',amounts:{}}};
 global.CP_MAPPY_QUOTE=async l=>{a.equal(l.to,'Lyon Part Dieu');a.deepEqual(l.toPoint,last.toPoint);a.deepEqual(l.via,['Aix-les-Bains']);a.equal(l.connections,1);return {cents:3430,source:'mappy',cardCode:null};};
 try{
  const p=await H.completeMappyPrice(j);
  a.equal(p.amounts.EUR,34.3);a.equal(p.legFares[0].amount,34.3);a.equal(p.legFares[1].amount,0);a.equal(p.legFares[1].covered,true);
  a.equal(await H.completeMappyPrice({...j,legs:[first,{...last,departure:'2027-01-02T06:10:00Z'}]}),null);
  a.equal(await H.completeMappyPrice({...j,legs:[first,{...last,from:'Chambéry'}]}),null);
  global.CP_MAPPY_QUOTE=async()=>({cents:123,source:'mappy',cardCode:'liberte'});
  a.equal(await H.completeMappyPrice(j),null);
 }finally{delete global.CP_MAPPY_QUOTE;}
});
test('prix serveur réutilisé seulement pour le même trajet et pendant trois heures',async()=>{
 const l={...train,connections:0,via:[]};
 const key=H.mappyQuoteKey(l),now=Date.now();
 const q={key,cents:3490,source:'mappy',cardCode:null,observedAt:now-1000};
 const row={billets:{mappyQuotes:[q]}};
 a.equal(H.cachedMappyQuote([row],key,now).cents,3490);
 a.equal(H.cachedMappyQuote([row],H.mappyQuoteKey({...l,to:'Lyon Perrache'}),now),null);
 a.equal(H.cachedMappyQuote([row],H.mappyQuoteKey({...l,arrival:'2027-01-02T07:54:00Z'}),now),null);
 a.equal(H.cachedMappyQuote([row],H.mappyQuoteKey({...l,departure:'2027-01-03T05:52:00Z',arrival:'2027-01-03T07:53:00Z'}),now),null);
 a.equal(H.cachedMappyQuote([row],key,now+3*3600000),null);
 a.equal(H.cachedMappyQuote([{billets:{mappyQuotes:[{...q,cardCode:'liberte'}]}}],key,now),null);
 global.CP_MAPPY_QUOTE=async leg=>H.cachedMappyQuote([row],H.mappyQuoteKey(leg),now);
 try{const p=await H.completeSncfPrice({legs:[train],price:{status:'unknown',amounts:{}}});a.equal(p.amounts.EUR,34.9);a.match(p.legFares[0].source,/Mappy · plein tarif/);}
 finally{delete global.CP_MAPPY_QUOTE;}
});

test('un prix SNCF connu reste affichable même si le bus est sans prix, sans total fictif',async()=>{
 global.CP_MAPPY_QUOTE=async()=>({cents:3490,source:'mappy',cardCode:null,observedAt:1000});
 try{
  const j={legs:[train,{kind:'transit',mode:'Bus',provider:'Réseau test',line:'A'}],price:{status:'unknown',amounts:{},legFares:[null,null]}};
  const p=await H.completeMappyPrice(j);
  a.equal(p.status,'unknown');a.equal(p.legFares[0].amount,34.9);a.equal(p.legFares[1],null);
  a.equal(require('../calc.js').meilleurBillet([{...j,price:p,departure:train.departure}],0),null);
  const old=H.expireMappyPrice({...j,price:p},1000+3*3600000);
  a.equal(old.price.status,'unknown');a.equal(old.price.amounts.EUR,0);a.equal(old.price.legFares[0],null);
 }finally{delete global.CP_MAPPY_QUOTE;}
});

test('correspondance sans billet unique : seuls tous les billets séparés exacts donnent un plafond',async()=>{
 const first={...train,to:'Aix-les-Bains',arrival:'2027-01-02T06:24:00Z',tripId:'a'};
 const last={...train,from:'Aix-les-Bains',departure:'2027-01-02T06:41:00Z',tripId:'b'};
 const j={legs:[first,last],price:{status:'unknown',amounts:{}},departure:first.departure,arrival:last.arrival,feasible:true};
 const calls=[];const now=Date.now();
 global.CP_MAPPY_QUOTE=async l=>{calls.push([l.from,l.to,l.connections]);if(l.connections)return null;return {cents:l.from==='Annecy'?1400:2100,source:'mappy',cardCode:null,observedAt:l.from==='Annecy'?now-1000:now};};
 try{
  const p=await H.completeMappyPrice(j);
  a.deepEqual(calls,[['Annecy','Lyon Part Dieu',1],['Annecy','Aix-les-Bains',0],['Aix-les-Bains','Lyon Part Dieu',0]]);
  a.equal(p.status,'plafond');a.equal(p.amounts.EUR,35);a.match(p.label,/billets séparés/);a.equal(p.legFares[0].amount,14);a.equal(p.legFares[1].amount,21);
  const b=require('../calc.js').meilleurBillet([{...j,price:p}],0);
  a.equal(b.plafond,true);a.equal(b.billetsSepares,true);a.match(b.lignes[0],/non protégée/);
  const expired=H.expireMappyPrice({...j,price:p},now+3*3600000-500);
  a.equal(expired.price.amounts.EUR,0);a.equal(expired.price.legFares[1],null);
  global.CP_MAPPY_QUOTE=async l=>!l.connections&&l.from==='Annecy'?{cents:1400,source:'mappy',cardCode:null}:null;
  a.equal(await H.completeMappyPrice(j),null);
  const partial=await H.completeMappyPrice({...j,legs:[first,{...last,mode:'Car'}]});
  a.equal(partial.status,'unknown');a.equal(partial.legFares[1],null);
 }finally{delete global.CP_MAPPY_QUOTE;}
});

test('recognized SNCF coaches and mixed chains are searched only for observations',async()=>{
 const first={...train,mode:'Car',provider:'SNCF',line:'K21',to:'Aix-les-Bains',arrival:'2027-01-02T06:24:00Z'};
 const last={...train,mode:'Car',provider:'SNCF',line:'K23',from:'Aix-les-Bains',departure:'2027-01-02T06:41:00Z'};
 let calls=[];global.CP_MAPPY_QUOTE=async l=>{calls.push(l);return {cents:3490,source:'mappy',cardCode:null};};
 try{
  const j={legs:[first,last],price:{status:'unknown',amounts:{}}};
  a.equal(await H.completeMappyPrice(j),null);a.equal(calls.length,1);a.equal(calls[0].mappyObservationOnly,true);
  calls=[];a.equal(await H.completeMappyPrice({...j,legs:[{...first,mode:'Train'},last]}),null);a.equal(calls.length,1);a.equal(calls[0].mappyObservationOnly,true);
  calls=[];a.equal(await H.completeMappyPrice({...j,legs:[first]}),null);a.equal(calls.length,1);a.equal(calls[0].connections,0);a.equal(calls[0].mappyObservationOnly,true);
 }finally{delete global.CP_MAPPY_QUOTE;}
});

test('jonction multi-jour : billets individuels sur leurs dates Paris, jamais un billet unique inventé',async()=>{
 const first={...train,to:'Aix-les-Bains',departure:'2027-01-02T21:15:00Z',arrival:'2027-01-02T22:24:00Z',tripId:'overnight-a'};
 const last={...train,from:'Aix-les-Bains',departure:'2027-01-02T23:41:00Z',arrival:'2027-01-03T00:55:00Z',sncfTripId:'overnight-b'};
 const j={legs:[first,last],price:{status:'unknown',amounts:{}},departure:first.departure,arrival:last.arrival,feasible:true};
 const chain=[...H.terChains(j.legs,H.isSncfLeg).values()][0];
 a.equal(H.mappyQuoteKey(H.mappyChainLeg(j.legs,chain)),null);
 const calls=[],now=Date.now();
 global.CP_MAPPY_QUOTE=async l=>{const key=JSON.parse(H.mappyQuoteKey(l));calls.push(key);return {cents:l.from==='Annecy'?1400:2100,source:'mappy',cardCode:null,observedAt:now};};
 try{
  const p=await H.completeMappyPrice(j);
  a.deepEqual(calls.map(k=>[k[2],k[5]]),[['2027-01-02',[]],['2027-01-03',[]]]);
  a.equal(p.status,'plafond');a.equal(p.amounts.EUR,35);a.match(p.label,/correspondance non protégée/);
  const b=require('../calc.js').meilleurBillet([{...j,price:p}],0);
  a.equal(b.prix,35);a.equal(b.billetsSepares,true);
  global.CP_MAPPY_QUOTE=async l=>{calls.push(l);return l.from==='Annecy'?{cents:1400,source:'mappy',cardCode:null}:null;};
  calls.length=0;
  a.equal(await H.completeMappyPrice(j),null);a.equal(calls.length,2);
  // A single overnight train, repeated physical train, discontinuity, or coach
  // is not eligible. No external quote request for these invalid chains.
  for(const legs of [
   [{...first,arrival:last.arrival}],
   [first,{...last,sncfTripId:first.tripId}],
   [first,{...last,from:'Chambéry'}],
   [first,{...last,mode:'Car',line:'K23'}],
   [first,{...last,arrival:'2027-01-04T00:55:00Z'}]
  ]){
   calls.length=0;a.equal(await H.completeMappyPrice({...j,legs}),null);a.equal(calls.length,0);
  }
 }finally{delete global.CP_MAPPY_QUOTE;}
});

test('cars SNCF avec plusieurs correspondances : observations individuelles uniquement, aucun total',async()=>{
 const first={...train,mode:'Car',line:'K21',to:'Aix-les-Bains',arrival:'2027-01-02T06:24:00Z'};
 const mid={...train,from:'Aix-les-Bains',to:'Culoz',departure:'2027-01-02T06:41:00Z',arrival:'2027-01-02T07:00:00Z'};
 const last={...train,mode:'Car',line:'K23',from:'Culoz',departure:'2027-01-02T07:12:00Z'};
 const j={legs:[first,mid,last],price:{status:'unknown',amounts:{}}};
 const calls=[];global.CP_MAPPY_QUOTE=async l=>{calls.push(l);return {cents:1000,source:'mappy',cardCode:null};};
 try{
  a.equal(await H.completeMappyPrice(j),null);
  a.deepEqual(calls.map(l=>[l.from,l.to,l.connections,l.mappyObservationOnly]),[
   ['Annecy','Aix-les-Bains',0,true],['Aix-les-Bains','Culoz',0,true],['Culoz','Lyon Part Dieu',0,true]
  ]);
  calls.length=0;
  a.equal(await H.completeMappyPrice({...j,legs:[first,{...mid,from:'Chambéry'},last]}),null);
  a.equal(calls.length,0);
 }finally{delete global.CP_MAPPY_QUOTE;}
});

test('la recherche de billet utilise le callback de son propre côté, sans emprunter le contexte global',async()=>{
 const first={...train,to:'Aix-les-Bains',arrival:'2027-01-02T06:24:00Z'};
 const last={...train,from:'Aix-les-Bains',departure:'2027-01-02T06:41:00Z'};
 const j={legs:[first,last],price:{status:'unknown',amounts:{}}};
 const calls=[];global.CP_MAPPY_QUOTE=async()=>{throw Error('wrong quote context');};
 try{
  const p=await H.completeMappyPrice(j,async l=>{
   calls.push(l.connections);return l.connections?null:{cents:1000,source:'mappy',cardCode:null};
  });
  a.deepEqual(calls,[1,0,0]);a.equal(p.status,'plafond');a.equal(p.amounts.EUR,20);
 }finally{delete global.CP_MAPPY_QUOTE;}
});
