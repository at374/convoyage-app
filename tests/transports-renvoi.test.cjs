const test=require('node:test'),assert=require('node:assert/strict');
const Sync=require('../transports-serveur.js');
test('une recherche de l’appareil jamais arrivée au serveur est renvoyée, pas écrasée',async()=>{
  const T=Date.now(),envois=[],repris=[];const memoire={'cp_transports_suivi:u':{'vue:a':{maj:T-3600000},'vue:b':{maj:T-3600000}}};
  const locales={'vue:a':{savedAt:T-600000},'vue:b':{savedAt:T-3600000}};
  const api={session:{user_id:'u'},transportsListe:async()=>[{cle:'vue:a',updated_at:new Date(T-3600000).toISOString()},{cle:'vue:b',updated_at:new Date(T-3600000).toISOString()}],
    transportDonnees:async()=>({savedAt:1}),enregistrerTransport:async cle=>envois.push(cle),effacerTransport:async()=>{}};
  const s=Sync.creer({api,lire:(k,d)=>structuredClone(memoire[k]??d),ecrire:(k,v)=>{memoire[k]=v;},lireLocales:()=>({...locales}),appliquer:c=>repris.push(c)});
  await s.synchroniser();
  assert.deepEqual(envois,['vue:a']);assert.deepEqual(repris,[]);
});
