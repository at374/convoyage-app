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

test('appareil plein : la recherche part quand même ; trop grosse : jamais effacée de l’appareil',async()=>{
  const envois=[];const api={session:{user_id:'u'},transportsListe:async()=>[],transportDonnees:async()=>null,enregistrerTransport:async(c,d,m)=>envois.push([c,m]),effacerTransport:async()=>{}};
  const plein=Sync.creer({api,lire:(k,d)=>d,ecrire:()=>{},lireLocales:()=>({}),appliquer:()=>{},attendre:1,maintenant:()=>5000});
  plein.noter('vue:a',{views:{}});await plein.vider();
  assert.deepEqual(envois,[['vue:a',5000]]);
  const memoire={},effaces=[],gros={x:'a'.repeat(600000)};
  const s=Sync.creer({api,lire:(k,d)=>structuredClone(memoire[k]??d),ecrire:(k,v)=>{memoire[k]=v;},lireLocales:()=>({'vue:g':gros}),appliquer:(c,d)=>effaces.push([c,d]),attendre:1});
  await s.synchroniser();await s.synchroniser();
  assert.deepEqual(effaces,[]);assert.equal(envois.length,1);
});
