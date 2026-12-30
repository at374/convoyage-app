const {test}=require('node:test');
const assert=require('node:assert/strict');
const H=require('../transport-mission-hub.js');
// 29/12/2026 : la recherche reprise du serveur n'affichait plus que les 2 trajets mis en avant.
const base=Date.parse('2027-01-06T05:00:00Z'),iso=m=>new Date(base+m*60000).toISOString();
const trajet=i=>({departure:iso(i*25),arrival:iso(i*25+60),feasible:true,scheduled:true,reasons:[],legs:[{kind:'transit',mode:'Train',line:'L'+i,tripId:'t'+i,from:'A',to:'B',departure:iso(i*25),arrival:iso(i*25+60)}]});
const vue=()=>({done:true,total:12,task:{label:'Aller',latestArrival:'2027-01-06T12:00:00Z',walkMaxMeters:3500},
 picks:[{labels:['Meilleur compromis'],journey:trajet(0)}],others:[],hiddenPool:[1,2,3].map(trajet),beforeDeadlinePool:[4,5,6,7].map(trajet),
 latePool:[],hidden:{tooEarly:3,nightSamples:['x']},skipped:{a:'trajet hors zone du réseau local',b:'autre'},longWalkFallback:[trajet(9)]});
test('la recherche enregistrée garde tous les trajets affichés sans les réserves',()=>{
 const complete=vue(),avant=H.cartesDeLaListe(H.enforceWalkingLimit(complete),null),c=H.compacterVue(complete);
 assert.ok(avant.length>=8);
 assert.equal(c.hiddenPool,undefined);assert.equal(c.beforeDeadlinePool,undefined);
 const apres=H.cartesDeLaListe(H.enforceWalkingLimit(JSON.parse(JSON.stringify(c))),null);
 assert.deepEqual(apres.map(j=>j.departure).sort(),avant.map(j=>j.departure).sort());
 assert.deepEqual(c.hidden,{tooEarly:3});assert.deepEqual(c.skipped,{b:'autre'});
 assert.equal(complete.hiddenPool.length,3);
});
test('une recherche non terminée n’est pas modifiée',()=>{const v={...vue(),done:false};assert.equal(H.compacterVue(v),v);});

test('une liste trop lourde pour le serveur est éclaircie, pas supprimée',async()=>{
 const S=require('../transports-serveur.js'),gros='x'.repeat(5000),envois=[],memoire={};
 const serveur=S.creer({api:{session:{user_id:'u'},enregistrerTransport:async(cle,d)=>envois.push(d)},lire:(k,d)=>memoire[k]??d,ecrire:(k,v)=>{memoire[k]=v;},lireLocales:()=>({}),appliquer(){},attendre:1});
 serveur.noter('vue:x',{views:{Aller:{others:Array.from({length:200},(_,i)=>({i,gros}))}}});
 await new Promise(r=>setTimeout(r,50));
 const liste=envois[0].views.Aller.others;
 assert.ok(liste.length>50&&liste.length<100);assert.ok(liste.at(-1).i>190);
});
