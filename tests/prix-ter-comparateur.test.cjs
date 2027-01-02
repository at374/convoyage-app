const {test}=require('node:test');
const assert=require('node:assert/strict');
const H=require('../transport-mission-hub.js');
const bloc=(via,carte,plein)=>`<h3>${via}</h3><p>Billet illico LIBERTE semaine - 25%</p><p>Prix : ${carte} €</p><p>Carnet de 6 billets Prix : 163,20 €</p><p>Plein Tarif Régional Prix : ${plein} €</p>`;
test('lecture du comparateur TER : gares et prix par itinéraire',async()=>{
 const P=await import('../supabase/functions/tarif-ter/parse.mjs');
 assert.equal(P.gares('<option value="CHAMBERY CHALLES LES EAUX">x</option>').get(P.normaliser('Chambéry - Challes-les-Eaux')),'CHAMBERY CHALLES LES EAUX');
 const r=P.prix('<h2>R&Eacute;SULTATS DE VOTRE RECHERCHE</h2>'+bloc('DIRECT','25,50','33,90')+bloc('VIA CHAMBERY CHALLES LES EAUX','25,50','33,90'));
 assert.deepEqual(r.map(x=>[x.via,x.plein,x.carte,x.remise]),[['DIRECT',33.9,25.5,25],['VIA CHAMBERY CHALLES LES EAUX',33.9,25.5,25]]);
 const w=P.prix('RÉSULTATS DE VOTRE RECHERCHE Billet illico LIBERTE week-end - 50% Prix : 2,60 € x Plein Tarif Régional Prix : 5,10 €');
 assert.deepEqual([w[0].carte,w[0].plein,w[0].remise],[2.6,5.1,50]);
 assert.deepEqual(P.prix('<p>rien</p>'),[]);
});
test('TER : une correspondance = un billet, jamais de TGV, tarif 2026 signalé en 2027',()=>{
 const t=(from,to,line='TER')=>({mode:'Train',provider:'SNCF',line,from,to,departure:'2027-01-05T09:00:00+01:00'});
 assert.deepEqual([...H.terChains([t('A','B'),{kind:'walk',meters:50},t('B','C')]).values()].map(c=>c.from+c.to),['AC']);
 assert.equal(H.terChains([t('A','B','TGV INOUI')]).size,0);
 const p=[{via:'',plein:33.9,carte:25.5,remise:25}],c={from:'A',to:'B'};
 assert.match(H.terText(p,c,'illico LIBERTÉ','2027-01-05',true),/25,50 € avec la carte.*Attention : tarif 2026/);
 assert.ok(!/carte|2026/.test(H.terText(p,c,null,'2026-12-31',true)));
});

test('TER : les quatre cartes régionales sont lues',async()=>{
 const P=await import('../supabase/functions/tarif-ter/parse.mjs');
 for(const [libelle,prix] of [['LIBERTE JEUNES semaine -50%','17,00'],['SOLIDAIRE - 75 %','8,50'],['MOBILITE - 90 %','3,40']]){
  const r=P.prix('RÉSULTATS DE VOTRE RECHERCHE DIRECT Billet illico '+libelle+' Prix : '+prix+' €');
  assert.equal(r[0].carte,Number(prix.replace(',','.')),libelle);
  assert.match(H.terText(r,{from:'A',to:'B'},'X','2026-12-30',true),/avec la carte X/);
 }
 for(const k of Object.keys(P.CARTES))assert.ok(require('../calc.js').CARTES_SNCF[k],k);
});

test('total du trajet : le prix TER s’ajoute, jamais sur un TGV et le tarif 2026 compté pour 2027 avec sa mention',async()=>{
 const appels=[];
 const avant={fetch:globalThis.fetch,s:globalThis.CP_SESSION_RELAIS};
 globalThis.CP_SESSION_RELAIS=()=>({url:'u',cle:'k',accessToken:'t'});
 globalThis.fetch=async(url,o)=>{appels.push(JSON.parse(o.body));return {ok:true,json:async()=>({tarif2026:true,prix:[{via:'DIRECT',plein:33.9,carte:25.5},{via:'VIA AIX LES BAINS - LE REVARD ET CULOZ',plein:34.3,carte:25.8}]})};};
 try{
  const leg=(from,to,tripId,day='2026-12-31')=>({kind:'transit',mode:'Train',provider:'SNCF',line:'C4',tripId,from,to,departure:day+'T09:00:00+01:00'});
  const id='OCESN1_F:TER:FR:Line::x';
  const j={legs:[{kind:'walk'},leg('Annecy','Culoz',id),leg('Culoz','Lyon Part Dieu',id)],price:{status:'a_confirmer',label:'prix à confirmer'}};
  const p=await H.completeTerPrice(j);
  assert.deepEqual([p.status,p.amounts.EUR],['verified',34.3]);
  assert.equal(appels.length,1);
  assert.equal(await H.completeTerPrice({legs:[leg('Paris','Lyon','OCESN2_F:OUI:FR:Line::y')],price:{status:'unknown',amounts:{}}}),null);
  // 31/12/2026 (Laurent : « oui ») : le tarif 2026 est compté pour 2027, avec la mention.
 const v=await H.completeTerPrice({legs:[leg('Annecy','Grenoble',id,'2027-01-05')],price:{status:'unknown',amounts:{}}});
 assert.equal(v.tarif2026,true);assert.match(v.label,/Attention : tarif 2026/);
 }finally{globalThis.fetch=avant.fetch;globalThis.CP_SESSION_RELAIS=avant.s;}
});

test('multicarte TER : compare plein tarif et seules cartes configurées',async()=>{
 const saved={fetch:globalThis.fetch,s:globalThis.CP_SESSION_RELAIS,c:globalThis.CP_CARTES_SNCF};
 const calls=[];
 globalThis.CP_SESSION_RELAIS=()=>({url:'u',cle:'k',accessToken:'t'});
 globalThis.CP_CARTES_SNCF=()=>['illico_liberte','illico_liberte_jeunes'];
 globalThis.fetch=async(u,o)=>{const b=JSON.parse(o.body);calls.push(b.carte);return {ok:true,json:async()=>({prix:[{via:'DIRECT',plein:40,carte:b.carte==='illico_liberte_jeunes'?20:30}]})};};
 try{
 const j={legs:[{kind:'transit',mode:'Train',provider:'SNCF',line:'TER',from:'Test multicarte A',to:'Test multicarte B',departure:'2027-01-06T09:00:00+01:00'}],price:{status:'unknown',amounts:{}}};
 const p=await H.completeTerPrice(j);
 assert.equal(p.amounts.EUR,20);
 assert.match(p.legFares[0].source,/LIBERTÉ JEUNES/);
 assert.deepEqual(calls.sort(),['','illico_liberte','illico_liberte_jeunes']);
 }finally{globalThis.fetch=saved.fetch;globalThis.CP_SESSION_RELAIS=saved.s;globalThis.CP_CARTES_SNCF=saved.c;}
});

 test('TER : un tarif VIA ne peut pas être utilisé pour un direct ni pour une gare partiellement identifiée',()=>{
 const p=[{via:'VIA LYON PART DIEU',plein:27.9,carte:21}];
 assert.equal(H.terAmount(p,[],false),null);
 assert.equal(H.terAmount(p,['Lyon Part Die'],false),null);
 assert.equal(H.terAmount([{via:'',plein:27.9,carte:21}],[],false),27.9);
 });

test('Rentabilité : tarif courant prioritaire ; ancien prix conservé mais indicatif si seul disponible',()=>{
 const C=require('../calc.js');const j=(amount,ancien)=>({price:{status:'verified',amounts:{EUR:amount},tarif2026:ancien},departure:'2027-01-05T07:00:00+01:00',arrival:'2027-01-05T08:00:00+01:00',feasible:true,legs:[]});
 const now=Date.parse('2027-01-02T00:00:00Z');
 const ancien=C.meilleurBillet([j(21,true)],now);assert.equal(ancien.prix,21);assert.equal(ancien.tarif2026,true);
 assert.equal(C.meilleurBillet([j(21,true),j(23,false)],now).prix,23);
 const r={connu:true,net:100,heuresMission:3,transportNonCouvert:0};
 const x=C.rentabiliteReelle(r,{aller:ancien,retour:{prix:0,minutes:0}});
 assert.equal(x.net,79);assert.equal(x.tarifsIndicatifs,true);
 assert.equal(C.rentabiliteReelle(r,{aller:ancien,retour:{prix:0,minutes:0},devis:{transports:10}}).tarifsIndicatifs,false);
});
