'use strict';
const {createCollector}=require('./horaires-collecte-sites.cjs');
const {createProvider}=require('./horaires-osm.cjs');
// Registry is curated server-side. Never authorize a page discovered from OSM automatically.
function createRecherche({registre=[],overpassEndpoint,lookup,fetchPage,fetcher}={}){
  const entries=new Map();
  for(const entry of registre){
    if(typeof entry.key!=='string'||entries.has(entry.key))throw new Error('Identifiant professionnel absent ou dupliqué');
    entries.set(entry.key,entry);
  }
  const collect=createCollector({approvedPages:registre.flatMap(x=>x.pages||[]),lookup,fetchPage});
  const osm=overpassEndpoint?createProvider({endpoint:overpassEndpoint,fetcher}):null;
  return async function rechercher(item){
    const entry=entries.get(item?.key);
    if(!entry)return {statut:'identite_non_confirmee',sources:[],verifie:false};
    const sources=[],documents=[],erreurs=[];
    for(const page of (entry.pages||[]).slice(0,3)){
      try{
        const doc=await collect(page);
        documents.push(doc);
        sources.push({url:doc.source,titre:entry.nom||'Site officiel',extrait:doc.evidence.join(' ').slice(0,2000)});
      }catch(_){erreurs.push('site_officiel_indisponible');}
    }
    if(osm&&entry.etablissement){
      try{
        const result=await osm({etablissement:entry.etablissement});
        sources.push(...(result.sources||[]));
      }catch(_){erreurs.push('osm_indisponible');}
    }
    return {statut:sources.length?'a_verifier':'aucune_source',verifie:false,sources,documents,erreurs};
  };
}
module.exports={createRecherche};
