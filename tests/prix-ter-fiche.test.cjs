const test=require('node:test'),a=require('node:assert/strict');
const H=require('../transport-mission-hub.js');
const prices=[
 {via:'DIRECT',plein:33.9,carte:25.5},
 {via:'VIA CHAMBERY CHALLES LES EAUX',plein:33.9,carte:25.5},
 {via:'VIA AIX LES BAINS - LE REVARD ET CULOZ',plein:34.3,carte:25.8}
];
const legs=[
 {kind:'transit',mode:'Car',provider:'SNCF',line:'K21',from:'Annecy',to:'Aix-les-Bains le Revard',departure:'2027-01-05T06:43:00Z',arrival:'2027-01-05T07:24:00Z'},
 {kind:'transit',mode:'Car',provider:'SNCF',line:'K23',from:'Aix-les-Bains le Revard',to:'Lyon Part Dieu',departure:'2027-01-05T07:41:00Z',arrival:'2027-01-05T08:52:00Z'}
];
test('sélection du tarif via la correspondance, pas du direct moins cher',()=>{
 a.equal(H.terAmount(prices,['Aix-les-Bains le Revard'],true),25.8);
 a.equal(H.terAmount(prices,['Autre gare'],true),null);
 a.equal(H.terAmount(prices.concat({via:'VIA AIX LES BAINS - LE REVARD',plein:36,carte:27}),['Aix-les-Bains le Revard'],true),null);
 a.equal(H.terAmount(prices,[],true),25.5);
});
test('K21 + K23 : prix automatique identique dans la fiche et le total, un billet',async()=>{
 global.CP_SESSION_RELAIS=()=>({url:'https://example.test',cle:'test',accessToken:'test'});
 global.CP_CARTES_SNCF=()=>['illico_liberte'];
 const original=global.fetch;
 const requests=[];
 global.fetch=async (url,opts)=>{
  const body=JSON.parse(opts.body);requests.push(body);
  a.equal(body.de,'Annecy');a.equal(body.vers,'Lyon Part Dieu');
  return {ok:true,json:async()=>({tarif2026:true,prix:prices})};
 };
 try{
  const c=H.terChains(legs).get(0);
  a.deepEqual(c.indexes,[0,1]);a.deepEqual(c.via,['Aix-les-Bains le Revard']);
  const q=await H.quoteTerChain(c);a.equal(q.amount,25.8);
  a.match(H.terChainLabel(c,q),/25,80 € avec la carte illico LIBERTÉ/);
  a.match(H.terChainLabel(c,q),/34,30 €.*2026 à confirmer pour 2027/);
  const p=await H.completeTerPrice({legs,price:{status:'unknown',amounts:{},legFares:[null,null]}});
  a.equal(p.amounts.EUR,25.8);a.equal(p.legFares[0].amount,25.8);
  a.equal(p.legFares[1].amount,0);a.equal(p.legFares[1].covered,true);
  a.equal(p.tarif2026,true);a.equal(requests.length,2);
 }finally{global.fetch=original;delete global.CP_SESSION_RELAIS;delete global.CP_CARTES_SNCF;}
});

test('carte active à la date du transport : dates invalides, expirées et doublons exclus',()=>{
 const cards=[{code:'illico_liberte'},{code:'illico_liberte'},{code:'illico_solidaire',enabled:false},{code:'illico_mobilite',validUntil:'2026-12-31'},{code:'illico_liberte_jeunes',validFrom:'2027-01-06'},{code:'liberte',validUntil:'2027-02-31'}];
 a.deepEqual(H.activeSncfCardCodes(cards,'2027-01-05'),['illico_liberte']);
 a.deepEqual(H.activeSncfCardCodes([],'2027-01-05'),[]);
 a.equal(H.activeSncfCardCodes(null,'2027-01-05'),null);
});

test('TER avec autre réseau sans prix : prix du billet connu, total indéterminé',async()=>{
 const saved={fetch:global.fetch,session:global.CP_SESSION_RELAIS,cards:global.CP_CARTES_SNCF};
 global.CP_SESSION_RELAIS=()=>({url:'https://example.test',cle:'test',accessToken:'test'});
 global.CP_CARTES_SNCF=()=>['illico_liberte'];
 global.fetch=async()=>({ok:true,json:async()=>({tarif2026:true,prix:[{via:'DIRECT',plein:40,carte:30}]})});
 try{
  const j={legs:[{...legs[0],from:'Test PARTIEL A',to:'Test PARTIEL B'}, {kind:'transit',mode:'Bus',provider:'Réseau test'}],price:{status:'unknown',amounts:{},legFares:[null,null]}};
  const p=await H.completeTerPrice(j);a.equal(p.status,'unknown');a.equal(p.legFares[0].amount,30);a.equal(p.legFares[1],null);a.equal(p.tarif2026,true);
  a.equal(require('../calc.js').meilleurBillet([{...j,price:p,departure:legs[0].departure}],0),null);
 }finally{global.fetch=saved.fetch;global.CP_SESSION_RELAIS=saved.session;global.CP_CARTES_SNCF=saved.cards;}
});
