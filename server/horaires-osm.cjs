'use strict';
// Utilise un endpoint Overpass configuré par l'exploitant, jamais un balayage
// massif d'une instance publique. Aucun horaire OSM ne confirme un convoyage.
function createProvider({endpoint,fetcher=globalThis.fetch}={}){
  if(!endpoint||new URL(endpoint).protocol!=='https:')throw new Error('Endpoint Overpass HTTPS requis');
  return async function lookup({etablissement}={}){
    const {lat,lng,nom,rue,numero,code_postal}=etablissement||{};
    if(!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>90||Math.abs(lng)>180||!nom||!rue||!numero||!code_postal)throw new Error('Identité professionnelle exacte requise');
    // Pour les sites logistiques, les tags sont moins uniformes : élargir les
    // candidats sans assouplir la vérification du nom et de l'adresse.
    const zone='(around:80,'+lat+','+lng+')';
    const q='[out:json][timeout:15];(nwr'+zone+'[shop~"^(car|car_repair|car_auction)$"];nwr'+zone+'[office=logistics];nwr'+zone+'[industrial~"^(warehouse|logistics|automotive)$"];nwr'+zone+'[amenity=vehicle_inspection];nwr'+zone+'[landuse=industrial][name];);out tags center;';
    const response=await fetcher(endpoint,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({data:q}),signal:AbortSignal.timeout(20000)});
    if(!response.ok)throw new Error('Overpass HTTP '+response.status);
    const data=await response.json();
    const norm=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
    const matches=(data.elements||[]).filter(e=>{
      const t=e.tags||{};
      return norm(t.name)===norm(nom)&&norm(t['addr:street'])===norm(rue)&&norm(t['addr:housenumber'])===norm(numero)&&norm(t['addr:postcode'])===norm(code_postal);
    });
    if(matches.length!==1)return {sources:[],statut:'identite_non_confirmee'};
    const e=matches[0],t=e.tags;
    if(!['node','way','relation'].includes(e.type)||!Number.isSafeInteger(e.id))return {sources:[]};
    return {statut:'indicatif',sources:[{url:'https://www.openstreetmap.org/'+e.type+'/'+e.id,titre:t.name,extrait:t.opening_hours||'Horaires non renseignés'}],horaires_osm:t.opening_hours||null,site_officiel:t.website||t['contact:website']||null,verifie:false,attribution:'© OpenStreetMap contributors'};
  };
}
module.exports={createProvider};
