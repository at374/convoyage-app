'use strict';
// Analyse de documents déjà téléchargés par un collecteur sécurisé.
// Aucun accès réseau arbitraire, aucun résultat promu en rendez-vous confirmé.
function extractEvidence(html,source){
  const u=new URL(source);
  if(u.protocol!=='https:'||u.username||u.password)throw new Error('Source HTTPS requise');
  if(typeof html!=='string'||html.length>2000000)throw new Error('Document invalide ou trop volumineux');
  const structured=[];
  const walk=(x,depth=0)=>{
    if(!x||typeof x!=='object'||depth>12)return;
    if(Array.isArray(x)){for(const v of x)walk(v,depth+1);return;}
    if(x.openingHours||x.openingHoursSpecification||x.specialOpeningHoursSpecification){
      structured.push({nom:typeof x.name==='string'?x.name:null,adresse:x.address||null,horaires:x.openingHours||null,creneaux:x.openingHoursSpecification||null,exceptions:x.specialOpeningHoursSpecification||null});
    }
    for(const v of Object.values(x))if(typeof v==='object')walk(v,depth+1);
  };
  for(const match of html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi)){
    try{walk(JSON.parse(match[1]));}catch(_){}
    if(structured.length>=50)break;
  }
  const visible=html.replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,' ').replace(/<[^>]+>/g,' ').replace(/&nbsp;|&#160;/gi,' ').replace(/\s+/g,' ');
  const evidence=[];
  const pattern=/\b(?:convoyeurs?|retraits?|d[ée]p[ôo]ts?|livraisons?|rendez[- ]vous|fermeture|horaires|enl[èe]vement|r[ée]ception)\b/gi;
  for(const match of visible.matchAll(pattern)){
    const i=match.index;
    const excerpt=visible.slice(Math.max(0,i-100),i+220).trim();
    if(!evidence.includes(excerpt))evidence.push(excerpt);
    if(evidence.length>=30)break;
  }
  return {source:u.href,statut:'a_verifier',verifie:false,structured:structured.slice(0,50),evidence};
}
module.exports={extractEvidence};
