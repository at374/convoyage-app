'use strict';
const H=require('../horaires-etablissements.js');
const {createRecherche}=require('./horaires-recherche.cjs');
// Client Supabase privilégié injecté exclusivement côté serveur.
function createCache(db){
  async function enregistrer(resultats,now=Date.now()){
    const rows=[];
    for(const r of resultats||[]){
      if(typeof r.key!=='string'||!['a_verifier','aucune_source','recherche_indisponible','identite_non_confirmee'].includes(r.statut))continue;
      for(const b of r.besoins||[]){
        if(!['depot','retrait'].includes(b.service)||!/^\d{4}-\d{2}-\d{2}$/.test(b.date))continue;
        rows.push({etablissement_key:r.key,service:b.service,jour:b.date,consulte_le:new Date(now).toISOString(),statut:r.statut,sources:r.sources||[],documents:r.documents||[]});
      }
    }
    const unique=[...new Map(rows.map(r=>[JSON.stringify([r.etablissement_key,r.service,r.jour]),r])).values()];
    for(let i=0;i<unique.length;i+=100){
      const {error}=await db.from('horaires_recherches').upsert(unique.slice(i,i+100),{onConflict:'etablissement_key,service,jour'});
      if(error)throw new Error('Enregistrement des recherches impossible');
    }
    return unique.length;
  }
  async function lire(keys,now=Date.now()){
    const out=Object.create(null);
    const ids=[...new Set(keys)].filter(k=>typeof k==='string');
    for(let i=0;i<ids.length;i+=30){
      let offset=0;
      while(true){
        const {data,error}=await db.from('horaires_etablissements').select('etablissement_key,service,jour,source,verifie_le,expire_le,creneaux,rendez_vous_obligatoire').in('etablissement_key',ids.slice(i,i+30)).gt('expire_le',new Date(now).toISOString()).order('etablissement_key').order('service').order('jour').range(offset,offset+499);
        if(error)throw new Error('Lecture des horaires impossible');
        for(const row of data||[]){
          const rec={...row,verifie:true};
          if(!['depot','retrait'].includes(row.service)||!H.validate(rec,row.jour,now))continue;
          (out[row.etablissement_key]??=Object.create(null))[row.service]??=Object.create(null);
          out[row.etablissement_key][row.service][row.jour]=rec;
        }
        if(!data||data.length<500)break;
        offset+=data.length;
      }
    }
    return out;
  }
  return {enregistrer,lire};
}
async function cycle({db,missions,registre=[],overpassEndpoint,max=20,now=Date.now()}){
  const cache=createCache(db),allowed=new Set(registre.map(x=>x.key));
  const keys=(missions||[]).flatMap(m=>['origin','destination'].map(side=>H.key(m,side))).filter(k=>k&&allowed.has(k));
  const verified=await cache.lire(keys,now);
  const provider=createRecherche({registre,overpassEndpoint});
  const result=await H.collecter(missions,verified,provider,{now,max,autoriserAdresse:item=>allowed.has(item.key)});
  const saved=await cache.enregistrer(result.resultats,now);
  return {etablissements:result.resultats.length,enregistrements:saved,restants:result.restants};
}
module.exports={createCache,cycle};
