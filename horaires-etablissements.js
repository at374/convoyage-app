// Cache d'horaires vérifiés par établissement, sans horaires génériques inventés.
(function(root){
  'use strict';
  const normMemo=new Map();
  const norm=s=>{const c=String(s||'');let v=normMemo.get(c);if(v===undefined){v=c.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();if(normMemo.size>20000)normMemo.clear();normMemo.set(c,v);}return v;};
  function key(m,side,ref){
    const p=m?.[side]||{};
    const pre=side==='origin'?'from':'to';
    const street=norm(p.street||p.address||m?.[side+'_address']);
    const city=norm(p.city||m?.[pre+'_city']);
    const postal=norm(p.postal_code||p.postcode);
    const country=countryCode(p.country_code||p.country);
    if(!street||!city||!postal||!country)return null;
    if(/^\d+\b/.test(street))return [country,postal,city,street].join('|');
    // La clé de site sans numéro doit provenir d'un référentiel explicite.
    const e=reference(m,side,ref);
    if(!e?.site)return null;
    return [country,postal,city,street,'site',norm(e.site)].join('|');
  }
  function validate(record,day,now=Date.now()){
    if(!record||record.verifie!==true||!Array.isArray(record.creneaux)||!record.source||!record.verifie_le)return false;
    const verified=Date.parse(record.verifie_le);
    const expiry=Date.parse(record.expire_le);
    if(!Number.isFinite(verified)||verified>now||!Number.isFinite(expiry)||expiry<=now)return false;
    const paris=t=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris'}).format(new Date(t));
    return record.creneaux.every(s=>{
      const a=Date.parse(s.debut),b=Date.parse(s.fin);
      return Number.isFinite(a)&&Number.isFinite(b)&&a<b&&paris(a)===day&&paris(b)===day;
    });
  }
  function enrich(m,cache,now=Date.now(),ref){
    const hours={};
    for(const side of ['origin','destination']){
      hours[side]={};
      const k=key(m,side,ref);
      const service=side==='origin'?'retrait':'depot';
      const records=k?cache?.[k]?.[service]||{}:{};
      for(const [day,r] of Object.entries(records))if(validate(r,day,now)&&r.rendez_vous_obligatoire!==true)hours[side][day]=r;
      // Les données spécifiques de la mission priment uniquement si elles sont encore valides.
      for(const [day,r] of Object.entries(m?.horaires_ouverture?.[side]||{}))if(validate(r,day,now)&&r.rendez_vous_obligatoire!==true)hours[side][day]=r;
    }
    return {...m,horaires_ouverture:hours};
  }
  // Référentiel indicatif : ne transforme jamais des horaires hebdomadaires en ouverture datée confirmée.
  const countryCode=x=>({france:'fr',fr:'fr'}[norm(x)]||norm(x));
  function reference(m,side,ref){
    const p=m?.[side]||{},pre=side==='origin'?'from':'to';
    const street=norm(p.street||p.address||m?.[side+'_address']),city=norm(p.city||m?.[pre+'_city']);
    const postal=norm(p.postal_code||p.postcode),country=countryCode(p.country_code||p.country);
    if(!street||!city||!postal||!country)return null;
    const numbered=/^\d+\b/.test(street);
    const identities=[p.site,p.company,p.name,p.establishment_name].map(norm).filter(Boolean);
    const matches=(ref?.etablissements||[]).filter(e=>{
      if(countryCode(e.pays)!==country||norm(e.code_postal)!==postal||norm(e.ville)!==city||norm(e.rue)!==street)return false;
      if(numbered)return true;
      // Un parc sans numéro doit avoir une identité de site explicite.
      // Le seul nom de rue ou de groupe commercial ne suffit pas.
      return !!e.site&&identities.some(x=>x===norm(e.site)||x===norm(e.nom));
    });
    return matches.length===1?matches[0]:null;
  }
  function indicatif(m,side,day,ref){
    const e=reference(m,side,ref);
    if(!e||!/^\d{4}-\d{2}-\d{2}$/.test(day))return null;
    const i=new Date(day+'T12:00:00Z').getUTCDay(),keys=['dim','lun','mar','mer','jeu','ven','sam'];
    const h=e.horaires_habituels||{};
    const slots=h[keys[i]]??(i>=1&&i<=4?h.lun_jeu:undefined)??(i>=1&&i<=5?h.lun_ven:undefined);
    if(!Array.isArray(slots))return null;
    const service=side==='origin'?e.retrait:e.depot;
    return {nom:e.nom,source:e.source,creneaux:slots,confirme:false,service:service||null,exception:'Fermeture exceptionnelle et service convoyage à vérifier'};
  }
  // File de recherche Internet : dédoublonner les établissements, conserver les dates et services.
  // Une requête de recherche ne constitue jamais une validation des horaires.
  function recherches(missions,cache,now=Date.now(),ref){
    const out=new Map();
    for(const m of missions||[]){
      if(m.kind!=='disponible'||(m.status&&m.status!=='disponible'))continue;
      for(const side of ['origin','destination']){
        const k=key(m,side,ref);
        if(!k)continue;
        const start=Date.parse(side==='origin'?m.pickup_start:m.delivery_start||m.delivery_end);
        const end=Date.parse(side==='origin'?m.pickup_end||m.pickup_start:m.delivery_end||m.delivery_start);
        const t=Math.max(start,now);
        if(!Number.isFinite(end)||end<t)continue;
        if(!Number.isFinite(t)||t<now)continue;
        const fmt=FORMAT_DATE;
        const service=side==='origin'?'retrait':'depot';
        const last=fmt.format(new Date(end)), firstDay=fmt.format(new Date(t));
        const days=[];
        // Calendrier civil, indépendant des journées de 23 ou 25 heures.
        for(let i=0;i<31;i++){
          const day=new Date(Date.parse(firstDay+'T12:00:00Z')+i*86400000).toISOString().slice(0,10);
          if(day>last)break;
          const cached=cache?.[k]?.[service]?.[day];
          if(!validate(cached,day,now)||cached.rendez_vous_obligatoire===true)days.push(day);
        }
        if(!days.length)continue;
        const p=m[side]||{};
        const address=[p.street||p.address||m[side+'_address'],p.postal_code||p.postcode,p.city||m[side==='origin'?'from_city':'to_city'],p.country_code||p.country].filter(Boolean).join(', ');
        if(!out.has(k))out.set(k,{key:k,address,query:address+' garage concession parc automobile horaires ouverture convoyage',dates:new Set(),services:new Set(),besoins:new Map(),priorite:t});
        const item=out.get(k);for(const day of days){item.dates.add(day);item.besoins.set(service+'|'+day,{service,date:day});}item.services.add(service);item.priorite=Math.min(item.priorite,t);
      }
    }
    return [...out.values()].sort((a,b)=>a.priorite-b.priorite).map(x=>({...x,dates:[...x.dates].sort(),services:[...x.services],besoins:[...x.besoins.values()]}));
  }
  // Convertir les heures locales du référentiel sans supposer un décalage UTC fixe.
  // Formats créés une seule fois (leur création est coûteuse sur un téléphone).
  const FORMAT_MINUTE=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const FORMAT_DATE=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris'});
  function heureLocale(day,hhmm){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(hhmm))return null;
    const base=Date.parse(day+'T'+hhmm+':00Z');
    const fmt=FORMAT_MINUTE;
    for(const offset of [1,2]){
      const t=base-offset*3600000;
      if(fmt.format(new Date(t))===day+' '+hhmm)return new Date(t).toISOString();
    }
    return null;
  }
  function enrichCatalogue(m,cache,ref,now=Date.now()){
    const out=enrich(m,cache,now,ref);
    for(const side of ['origin','destination']){
      const start=Date.parse(side==='origin'?m.pickup_start:m.delivery_start||m.delivery_end);
      const end=Date.parse(side==='origin'?m.pickup_end||m.pickup_start:m.delivery_end||m.delivery_start);
      if(!Number.isFinite(start)||!Number.isFinite(end)||end<start)continue;
      const fmt=FORMAT_DATE;
      const last=fmt.format(new Date(end));
      for(let i=0;i<31;i++){
        const day=fmt.format(new Date(start+i*86400000));
        if(day>last)break;
        if(out.horaires_ouverture[side][day])continue;
        const h=indicatif(m,side,day,ref);
        // Le catalogue actuel ne contient que des horaires français.
        if(!h||countryCode(reference(m,side,ref)?.pays)!=='fr'||h.service?.rendez_vous_obligatoire)continue;
        const creneaux=h.creneaux.map(([a,b])=>({debut:heureLocale(day,a),fin:heureLocale(day,b)}));
        if(creneaux.some(x=>!x.debut||!x.fin||Date.parse(x.fin)<=Date.parse(x.debut)))continue;
        out.horaires_ouverture[side][day]={...h,creneaux,indicatif:true,verifie:false};
      }
    }
    return out;
  }
  // Exécuteur indépendant du fournisseur. Seules les adresses professionnelles
  // explicitement identifiées sont transmises à un service externe.
  async function collecter(missions,cache,fournisseur,{now=Date.now(),max=20,autoriserAdresse=()=>false,ref}={}){
    if(typeof fournisseur!=='function')throw new TypeError('Fournisseur de recherche requis');
    const file=recherches(missions,cache,now,ref);
    const resultats=[];
    const limite=Math.max(0,Math.min(100,Number.isFinite(max)?Math.floor(max):20));
    for(const item of file.filter(autoriserAdresse).slice(0,limite)){
      try{
        const reponse=await fournisseur({key:item.key,adresse:item.address,requete:item.query,besoins:item.besoins});
        // Un résultat Internet est une piste documentaire, jamais une confirmation.
        resultats.push({key:item.key,besoins:item.besoins,statut:['identite_non_confirmee','aucune_source','recherche_indisponible'].includes(reponse?.statut)?reponse.statut:'a_verifier',verifie:false,documents:Array.isArray(reponse?.documents)?reponse.documents.slice(0,3).filter(d=>typeof d?.source==='string'&&/^https:\/\//i.test(d.source)).map(d=>({source:d.source,verifie:false,structured:Array.isArray(d.structured)?d.structured.slice(0,50):[],evidence:Array.isArray(d.evidence)?d.evidence.slice(0,30).map(x=>String(x).slice(0,500)):[]})):[],sources:Array.isArray(reponse?.sources)?reponse.sources.filter(x=>typeof x?.url==='string'&&/^https:\/\//i.test(x.url)).slice(0,10).map(x=>({url:x.url,titre:String(x.titre||'').slice(0,200),extrait:String(x.extrait||'').slice(0,2000)})):[]});
      }catch(_){resultats.push({key:item.key,besoins:item.besoins,statut:'recherche_indisponible',sources:[]});}
    }
    return {resultats,restants:Math.max(0,file.length-resultats.length)};
  }
  const api={key,validate,enrich,reference,indicatif,recherches,enrichCatalogue,heureLocale,collecter};
  root.CPHorairesEtablissements=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
