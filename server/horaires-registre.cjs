'use strict';
const H=require('../horaires-etablissements.js');
const catalogue=require('../data/horaires-etablissements-sources.json');
function registreDepuisCatalogue(ref=catalogue){
  const entries=[];
  const seen=new Set(),duplicates=new Set();
  for(const e of ref.etablissements||[]){
    const key=H.key({origin:{street:e.rue,city:e.ville,postal_code:e.code_postal,country:e.pays,site:e.site}},'origin',ref);
    if(!key||!e.nom)continue;
    if(seen.has(key)){duplicates.add(key);continue;}
    seen.add(key);
    // Sources explicitement inscrites dans le catalogue maintenu, pas les URL
    // issues automatiquement de résultats de recherche.
    const pages=[e.source,e.retrait?.source,e.depot?.source].filter(x=>{
      try{const u=new URL(x);return u.protocol==='https:'&&!u.username&&!u.password&&(!u.port||u.port==='443');}catch(_){return false;}
    });
    if(!pages.length)continue;
    entries.push({key,nom:e.nom,pages:[...new Set(pages)]});
  }
  return entries.filter(e=>!duplicates.has(e.key));
}
module.exports={registreDepuisCatalogue};
