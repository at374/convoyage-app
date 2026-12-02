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
  const api={key,validate,enrich};
  root.CPHorairesEtablissements=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
