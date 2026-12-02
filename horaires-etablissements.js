// Cache d'horaires vérifiés par établissement, sans horaires génériques inventés.
(function(root){
  'use strict';
  const norm=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
  function key(m,side){
    const p=m?.[side]||{};
    const pre=side==='origin'?'from':'to';
    const street=norm(p.street||p.address||m?.[side+'_address']);
    const city=norm(p.city||m?.[pre+'_city']);
    const postal=norm(p.postal_code||p.postcode);
    const country=norm(p.country_code||p.country);
    // Sans numéro de rue, code postal, pays et ville, aucun partage entre missions.
    if(!/^\d+\b/.test(street)||!city||!postal||!country)return null;
    return [country,postal,city,street].join('|');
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
  function enrich(m,cache,now=Date.now()){
    const hours={};
    for(const side of ['origin','destination']){
      hours[side]={};
      const k=key(m,side);
      const records={...(k?cache?.[k]:{}),...m?.horaires_ouverture?.[side]};
      for(const [day,r] of Object.entries(records))if(validate(r,day,now))hours[side][day]=r;
    }
    return {...m,horaires_ouverture:hours};
  }
  // Référentiel indicatif : ne transforme jamais des horaires hebdomadaires en ouverture datée confirmée.
  const countryCode=x=>({france:'fr',fr:'fr'}[norm(x)]||norm(x));
  function reference(m,side,ref){
    const p=m?.[side]||{},pre=side==='origin'?'from':'to';
    const street=norm(p.street||p.address||m?.[side+'_address']),city=norm(p.city||m?.[pre+'_city']);
    const postal=norm(p.postal_code||p.postcode),country=countryCode(p.country_code||p.country);
    if(!/^\d+\b/.test(street)||!city||!postal||!country)return null;
    const matches=(ref?.etablissements||[]).filter(e=>countryCode(e.pays)===country&&norm(e.code_postal)===postal&&norm(e.ville)===city&&norm(e.rue)===street);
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
  function recherches(missions,cache,now=Date.now()){
    const out=new Map();
    for(const m of missions||[]){
      if(m.kind!=='disponible'||(m.status&&m.status!=='disponible'))continue;
      for(const side of ['origin','destination']){
        const k=key(m,side);
        if(!k)continue;
        const t=Date.parse(side==='origin'?m.pickup_start:m.delivery_end||m.delivery_start||m.pickup_start);
        if(!Number.isFinite(t)||t<now)continue;
        const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris'}).format(new Date(t));
        if(validate(cache?.[k]?.[day],day,now))continue;
        const p=m[side]||{};
        const address=[p.street||p.address||m[side+'_address'],p.postal_code||p.postcode,p.city||m[side==='origin'?'from_city':'to_city'],p.country_code||p.country].filter(Boolean).join(', ');
        if(!out.has(k))out.set(k,{key:k,address,query:address+' garage concession parc automobile horaires ouverture convoyage',dates:new Set(),services:new Set(),priorite:t});
        const item=out.get(k);item.dates.add(day);item.services.add(side==='origin'?'retrait':'depot');item.priorite=Math.min(item.priorite,t);
      }
    }
    return [...out.values()].sort((a,b)=>a.priorite-b.priorite).map(x=>({...x,dates:[...x.dates].sort(),services:[...x.services]}));
  }
  const api={key,validate,enrich,reference,indicatif,recherches};
  root.CPHorairesEtablissements=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
