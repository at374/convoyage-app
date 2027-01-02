/* Convoyage Ultra — Hub transports de mission.
 * Interroge automatiquement les sources GTFS, la Suisse (transport.opendata.ch), Mobilités M et le
 * secours SNCF, reçoit les horaires GTFS locaux, complète les marches réelles (Valhalla/OSM)
 * et produit UN classement par direction : moins cher, compromis, plus rapide.
 * Règles : aucun prix ni horaire inventé ; pas de vol d'oiseau présenté comme une marche ;
 * « Réalisable » seulement si horaires, marches et correspondances tiennent avec la marge.
 * Lecture seule : aucune écriture de mission, de réglage, d'authentification ou de synchro.
 */
(function(root){
'use strict';
const VERSION='hub-20261229-relais-au-choix';
function lowMemoryDevice(win=root){
 try{if(win.CPNatif?.modeMemoireReduite?.()===true)return true;}catch(_){}
 return Number(win.navigator?.deviceMemory)>0&&Number(win.navigator.deviceMemory)<=3;
}
function trimMemoryCache(cache,limit){
 while(cache.size>limit)cache.delete(cache.keys().next().value);
}

const SWISS_BOX={minLat:45.80,maxLat:47.90,minLon:5.90,maxLon:10.60};
const GENEVA={lat:46.2044,lon:6.1432};
// Parking des loueurs P21 (Genève, secteur France) : point GPS donné par Laurent. Seule la MARCHE vers/depuis P21 passe par l'intérieur
// de l'aéroport (sécurité puis douane française) : la consigne s'affiche sur cette marche uniquement (19/11/2026).
const P21_POINT={lat:46.237722,lon:6.117667};
function nearP21(p){return !!p&&Math.abs(p.lat-P21_POINT.lat)<0.004&&Math.abs(p.lon-P21_POINT.lon)<0.006;}
// 27/11/2026 (Laurent : la marche piétonne vers/depuis P21 était calculée (Valhalla/OSM) jusqu'au point GPS réel
// du parking, en suivant la route douanière — or cette route est interdite aux piétons (seule la voiture y passe).
// retaillerP21 ci-dessous ne retaille que les ITINÉRAIRES AVEC TRANSPORT (j.legs d'un moteur transit) ; quand la
// marche est calculée directement par completeWalks()/walkOnly() (approche, sortie, ou trajet 100% piéton, sans
// arrêt de transport entre les deux), rien ne l'arrêtait avant le point GPS réel. On fait donc terminer/démarrer
// TOUTE marche touchant P21 devant le terminal (côté suisse), jamais au point GPS du parking lui-même ; les
// trajets en VOITURE ne sont jamais concernés (ils continuent normalement par la route douanière).
// Coordonnées officielles de l'arrêt TPG « Genève-Aéroport, Terminal » (OFT-DIDOK 92775) : 46.230837, 6.109664.
const GENEVE_AEROPORT_TERMINAL={lat:46.230837,lon:6.109664};
function pointMarcheP21(p){return nearP21(p)?GENEVE_AEROPORT_TERMINAL:p;}
// Pour P21 (secteur France), l'arrêt passagers est « Genève-Aéroport, Terminal » : au-delà, le bus continue parfois
// un arrêt de trop derrière la douane (ex. Grand-Saconnex, Fret), chemin non praticable à pied (signalé le 19/11/2026).
function sansAccents(s){return String(s||'').normalize('NFD').replace(/[̀-ͯ]/g,'');}
function estArretAeroportGeneve(nom){return /^gen[e]ve[-\s]+a[e]roport\b/i.test(sansAccents(nom));}
// Retaille un itinéraire suisse touchant P21 pour qu'il s'arrête (ou reparte) à Genève-Aéroport, Terminal :
// la marche réelle (complétée ensuite par completeWalks, avec l'avertissement douane/sécurité déjà affiché pour
// P21) couvre alors la vraie dernière portion, au lieu d'un arrêt supplémentaire inaccessible à pied.
function retaillerP21(j,task){
 if(!j||!Array.isArray(j.legs)||!j.legs.length||!task)return j;
 const versP21=nearP21(pt(task.to)),depuisP21=nearP21(pt(task.from));
 if(!versP21&&!depuisP21)return j;
 let legs=j.legs;
 if(versP21){
  let coupe=-1;
  for(let i=0;i<legs.length;i++)if(legs[i]&&estArretAeroportGeneve(legs[i].to))coupe=i;
  // 05/12/2026 (Laurent, mission réelle Ferney-Voltaire → Epagny : bus 28 « Grand-Saconnex, Fret → Genève-Aéroport,
  // Terminal » jamais coupé) : aucune ligne ne s'ARRÊTE au terminal (le filet ci-dessus ne trouve rien à couper)
  // quand le trajet repart ENSUITE du terminal vers un arrêt derrière la douane (ex. Terminal → Fret) sans jamais
  // y être arrivé par une ligne distincte. Dans ce cas, couper avant ce segment (il part d'un point non praticable
  // à pied depuis le terminal côté secteur France) plutôt que de le garder tel quel.
  if(coupe<0){for(let i=0;i<legs.length;i++)if(legs[i]&&estArretAeroportGeneve(legs[i].from)){coupe=i-1;break;}}
  if(coupe>=0&&coupe<legs.length-1)legs=legs.slice(0,coupe+1);
 }
 if(depuisP21){
  let coupe=-1;
  for(let i=0;i<legs.length;i++)if(legs[i]&&estArretAeroportGeneve(legs[i].from)){coupe=i;break;}
  // Symétrique : quand aucune ligne ne PART du terminal (rien à couper ci-dessus) parce que le trajet y ARRIVE
  // d'abord depuis un arrêt inaccessible à pied (ex. Grand-Saconnex, Fret → Genève-Aéroport, Terminal, cas réel
  // signalé le 05/12/2026 : « il faut repasser par l'intérieur de l'aéroport... le bus pris au fret est interdit »),
  // ce segment est lui-même à retirer : on repart du suivant, la marche réelle (via la douane) couvrant alors
  // tout le trajet jusqu'au terminal.
  if(coupe<0){for(let i=0;i<legs.length;i++)if(legs[i]&&estArretAeroportGeneve(legs[i].to)){coupe=i+1;break;}}
  if(coupe>0)legs=legs.slice(coupe);
 }
 if(legs===j.legs||!legs.length)return j; // rien à couper, ou coupe impossible sans tout retirer : on garde l'original
 return {...j,legs};
}
// 29/12/2026 (Laurent : « on ne doit jamais passer à pied par la route douanière, on passe dans l'aéroport ») :
// depuis ou vers P21, aucun arrêt côté route douanière / Fret, et aucune marche qui emprunte cette route.
function accesInterdit(j,task){
 const legs=j?.legs||[];
 if(legs.some(l=>l&&l.kind==='walk'&&(l.steps||[]).some(s=>/route douani[eè]re/i.test(s?.text||''))))return true;
 const rides=legs.filter(l=>l&&l.kind!=='walk'&&l.kind!=='scooter');
 if(!rides.length)return false;
 const derriere=(p,nom)=>nearP21(pt(p))||/saconnex.*\bfret\b/i.test(sansAccents(nom));
 return (nearP21(pt(task?.from))&&derriere(rides[0].fromPoint,rides[0].from))||
  (nearP21(pt(task?.to))&&derriere(rides[rides.length-1].toPoint,rides[rides.length-1].to));
}
const LYON_COACH_ANCHORS=[{name:'Lyon Part-Dieu',lat:45.7605,lon:4.8590},{name:'Lyon Perrache',lat:45.7487,lon:4.8262},{name:'Lyon Gerland',lat:45.7290,lon:4.8300}];
// 21/11/2026 (demande Laurent) : 2 minutes de battement était trop court pour descendre d'un véhicule,
// marcher jusqu'à un arrêt voisin et monter dans le suivant (vu réel : SNCF bus L1 arrivée Thonon-les-Bains
// 08:29 → Star't Thonon ligne T départ Les Arts 08:30, un seul écart de 1 min). Minimum porté à 5 minutes.
const SAFE_TRANSFER_MIN=10,SAME_POINT_M=30,PROVIDER_JOIN_M=60,TRANSFER_BUFFER_S=300;
// Au-delà de cette distance, une marche « de bord à bord » (ex. gare → commune voisine) doit d'abord être
// comparée à un bus/tram local (Mobilités M à Grenoble…) avant d'être acceptée telle quelle : signalé le
// 19/11/2026 (marches de 4,7 et 5,4 km vers Seyssins alors que le réseau M dessert la zone).
const REGIONAL_WALK_THRESHOLD_M=800;
// 22/11/2026 : attente maximale acceptable à l'arrêt de correspondance avant/après un bus/tram local de
// substitution (voir footLeg ci-dessous) — au-delà, la marche directe est préférée à une attente démesurée.
const REGIONAL_ACCESS_MAX_WAIT_S=45*60;

const finite=v=>typeof v==='number'&&Number.isFinite(v);
function pt(p){
 if(!p||typeof p!=='object')return null;
 const lat=Number(p.lat),lon=Number(p.lon??p.lng);
 if(p.lat===null||p.lat===''||(p.lon??p.lng)===null||(p.lon??p.lng)==='')return null;
 if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180||(lat===0&&lon===0))return null;
 return {lat,lon};
}
function meters(a,b){
 const rad=Math.PI/180,dLat=(b.lat-a.lat)*rad,dLon=(b.lon-a.lon)*rad;
 const h=Math.sin(dLat/2)**2+Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin(dLon/2)**2;
 return 12742000*Math.asin(Math.min(1,Math.sqrt(h)));
}
function ms(v){
 if(typeof v==='number')return Number.isFinite(v)&&v>0?(v<1e11?v*1000:v):NaN;
 if(typeof v!=='string'||!v.trim())return NaN;
 // transport.opendata.ch : 2026-11-13T07:12:00+0100 (sans deux-points dans le décalage)
 const fixed=v.replace(/([+-]\d{2})(\d{2})$/,'$1:$2');
 return /[zZ]|[+-]\d{2}:\d{2}$/.test(fixed)?Date.parse(fixed):NaN;
}
const iso=v=>{const t=ms(v);return Number.isFinite(t)?new Date(t).toISOString():null;};
const BOATS=/ferry|bateau|boat|ship|cgn|navette lacustre|^bat$|^ms$/i;

/* ---------- Normalisation par fournisseur ---------- */
// Keep machine identifiers out of passenger-facing direction labels.
function readableTransitLabel(value){
 const label=String(value??'').trim();
 if(!label||/^(?:StopPoint|StopArea|Quay|ScheduledStopPoint|JourneyPattern|Route|Trip|Direction|Line|NSR|OCE):/i.test(label)||/^\d+$/.test(label)||/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(label))return '';
 return label;
}
function leg(o){
 o=normalizeThononBus(o);
 return {...(o.onDemand?{onDemand:true}:{}),...(o.sncfTripId?{sncfTripId:o.sncfTripId}:{}),...(o.aChoisir?{aChoisir:true}:{}),kind:o.kind||'transit',mode:o.mode||'',line:o.line||null,headsign:readableTransitLabel(o.headsign).replace(/_/g,' ').replace(/^\s*direction\s*[:\-]?\s*/i,'').replace(/\s+/g,' ').trim()||null,provider:o.provider||null,terminus:readableTransitLabel(o.terminus)||null,
  from:o.from||'',to:o.to||'',fromPoint:pt(o.fromPoint),toPoint:pt(o.toPoint),
  departure:iso(o.departure),arrival:iso(o.arrival),
  distanceMeters:finite(o.distanceMeters)&&o.distanceMeters>=0?o.distanceMeters:null,
  durationSeconds:finite(o.durationSeconds)&&o.durationSeconds>=0?o.durationSeconds:null,
  walkSource:o.walkSource||null,...(typeof o.gpsEndpointsMatched==='boolean'?{gpsEndpointsMatched:o.gpsEndpointsMatched}:{}),geometry:Array.isArray(o.geometry)?o.geometry:null,
  steps:Array.isArray(o.steps)&&o.steps.length?o.steps:null,
  realtime:o.realtime===true,delayMinutes:finite(o.delayMinutes)?o.delayMinutes:null,
  cancelled:o.cancelled===true,fare:o.fare||null,ticketUrl:o.ticketUrl||null,...(finite(o.speedKmh)?{speedKmh:o.speedKmh}:{})};
}
function journey(source,legs,extra={}){
 const L=legs.filter(Boolean);
 return {source,sources:[source],legs:L,alerts:Array.isArray(extra.alerts)?extra.alerts.slice(0,10):[],
  realtime:extra.realtime===true,dataDate:extra.dataDate||null,raw:undefined};
}
// 22/11/2026 (Laurent : « toujours indiquer l'adresse exacte de la fin de marche, pour qu'il n'y ait pas
// d'erreur ») : quand l'adresse de la mission est absente (approximateFrom/approximateTo), l'extrémité d'une
// marche d'approche ou finale n'affiche qu'un nom de ville (ex. « Thonon-les-Bains, 74 ») alors que le point GPS
// réellement utilisé pour calculer la marche est, lui, précis. On interroge la Base Adresse Nationale (IGN,
// même API déjà utilisée ailleurs dans l'appli pour retrouver une commune) pour obtenir l'adresse la plus proche
// de ce point GPS et l'afficher, en la marquant clairement comme estimée (reverse-geocoding, jamais l'adresse
// officielle de la mission). Résultat mis en cache (mémoire + ce téléphone) par coordonnée arrondie au mètre
// pour ne pas réinterroger à chaque ouverture de carte.
const reverseGeocodeCache=new Map();
async function reverseGeocodeFR(win,lat,lon){
 if(!Number.isFinite(lat)||!Number.isFinite(lon))return null;
 const key=lat.toFixed(5)+','+lon.toFixed(5);
 if(reverseGeocodeCache.has(key))return reverseGeocodeCache.get(key);
 const promise=(async()=>{
  try{
   let cached=null;try{cached=(win.CPAccount?.storage || win.localStorage)?.getItem('cp_revgeo_'+key);}catch(_){}
   if(cached)return JSON.parse(cached);
   const fetcher=win&&win.fetch?win.fetch.bind(win):null;
   if(!fetcher)return null;
   const resp=await fetcher('https://data.geopf.fr/geocodage/reverse?limit=1&lon='+lon+'&lat='+lat);
   if(!resp||!resp.ok)return null;
   const data=await resp.json();
   const f=data&&Array.isArray(data.features)?data.features[0]:null,p=f&&f.properties;
   if(!p)return null;
   const label=p.label||[p.housenumber,p.street||p.name].filter(Boolean).join(' ')+
    (p.postcode||p.city?' '+[p.postcode,p.city].filter(Boolean).join(' '):'');
   const out=label&&label.trim()?{label:label.trim(),distanceMeters:Number.isFinite(p.distance)?Math.round(p.distance):null}:null;
   if(out){try{(win.CPAccount?.storage || win.localStorage)?.setItem('cp_revgeo_'+key,JSON.stringify(out));}catch(_){}}
   return out;
  }catch(_){return null;}
 })();
 reverseGeocodeCache.set(key,promise);
 trimMemoryCache(reverseGeocodeCache,lowMemoryDevice(win)?32:64);
 promise.then(value=>{if(!value&&reverseGeocodeCache.get(key)===promise)reverseGeocodeCache.delete(key);});
 return promise;
}
function swissMode(category){
 const c=String(category||'').toUpperCase();
 if(!c||c==='WALK')return 'walk';
 if(/^(B|BUS|NFB|NFO|KB|EXB)$/.test(c))return 'Bus';
 if(/^(T|TRAM|NFT)$/.test(c))return 'Tram';
 if(/^(BAT|BAV|FAE|SCH)$/.test(c))return 'boat';
 if(/^(FUN|PB|GB|LB|SL)$/.test(c))return 'Funiculaire';
 return 'Train';
}
function fromSwiss(results){
 return (Array.isArray(results)?results:[]).map(r=>{
  const legs=(r.sections||[]).map(s=>{
   const mode=swissMode(s.mode);
   if(mode==='boat')return {boat:true};
   // Les sections « walk » de transport.opendata.ch n'ont souvent ni durée ni horaires fiables (marche initiale
   // ignorée dans l'heure de départ) : on les retire et la marche réelle est recalculée par Valhalla.
   if(mode==='walk')return null;
   return leg({mode,line:[s.category||s.mode,s.line].filter(Boolean).join(' ')||null,provider:s.operator||'Transports suisses',
    from:s.from,to:s.to,fromPoint:s.fromPoint,toPoint:s.toPoint,departure:s.departure,arrival:s.arrival,
    realtime:s.delay!=null,delayMinutes:finite(s.delay)?s.delay:null});
  });
  if(legs.some(l=>l&&l.boat))return null;
  return journey('Suisse (transport.opendata.ch)',legs,{realtime:legs.some(l=>l&&l.realtime)});
 }).filter(Boolean);
}
// Vocabulaire PtMode d'OJP (opentransportdata.swiss) : bateau écarté comme les sections « walk » de fromSwiss
// (le trajet entier est retiré s'il comporte une portion bateau, jamais affiché partiellement).
function ojpMode(m){
 const c=String(m||'').toLowerCase();
 if(/water|ferry|boat|ship/.test(c))return 'boat';
 if(/rail|train/.test(c))return 'Train';
 if(/tram/.test(c))return 'Tram';
 if(/metro|underground|subway/.test(c))return 'Métro';
 if(/coach/.test(c))return 'Car';
 if(/bus/.test(c))return 'Bus';
 if(/funicular|cableway|gondola|telecabin/.test(c))return 'Funiculaire';
 return 'Transport';
}
// entries = [{trip, price}] (trip : transport-ojp.js::parseTrips ; price : transport-ojp.js::parseFare().price ou null).
// Seules les portions « timed » (en véhicule) sont conservées — les « transfer »/« continuous » (correspondances à
// pied) sont retirées, comme fromSwiss retire ses sections « walk » : la marche réelle est recalculée par
// completeWalks(), qui dégrade déjà sûrement (aucune marche à vol d'oiseau) quand les positions GPS intermédiaires
// manquent — or OJP ne fournit aucune coordonnée pour ses arrêts de correspondance (constaté sur une réponse réelle).
// Seules les positions d'origine/destination de la mission (connues, vérifiées) sont donc posées, sur la première et
// la dernière portion ; les correspondances intermédiaires restent sans position, et basculent honnêtement
// en « Transport non confirmé » via le pipeline existant plutôt que d'être fabriquées.
// Tarif : OJP Fare donne un prix unique pour tout le trajet (jamais par portion). Pour l'intégrer sans contourner
// priceOf() (son mécanisme de « titre combiné » suppose des tarifs par réseau déjà vérifiés séparément, absents
// ici), on pose 0 sur chaque portion sauf la dernière, qui porte le prix total — la somme reste exacte et chaque
// portion est « vérifiée » au sens de priceOf(), sans sur-compter ni inventer de répartition par portion.
function fromOJP(entries,{origin,destination}={}){
 return (Array.isArray(entries)?entries:[]).map(({trip,price}={})=>{
  if(!trip)return null;
  const timed=(trip.legs||[]).filter(l=>l&&l.kind==='timed');
  if(!timed.length)return null;
  if(timed.some(l=>ojpMode(l.mode)==='boat'))return null;
  const network='ojp:'+(trip.id||Math.random().toString(36).slice(2));
  const verified=price&&finite(price.amount)&&price.amount>=0&&/^(EUR|CHF)$/.test(price.currency||'');
  const legs=timed.map((l,i)=>{
   const isLast=i===timed.length-1;
   const fare=!verified?null:isLast?
    {amount:price.amount,currency:price.currency,network,
     source:'OJP Fare ('+(price.name||price.authority||'tarif officiel')+')'+(price.passenger?' — '+price.passenger:'')}:
    {amount:0,currency:price.currency,network,source:'Couvert par le billet OJP du trajet'};
   // Opérateur manquant côté OJP (fréquent pour les trajets purement suisses) : CFF par défaut, pour que
   // ticketLink() propose le bon lien d'achat plutôt que le repli Oùra (portail régional français).
   return leg({mode:ojpMode(l.mode),line:l.line||null,provider:l.operator||'CFF',from:l.from,to:l.to,
    fromPoint:i===0?origin:null,toPoint:isLast?destination:null,
    departure:l.departure,arrival:l.arrival,fare});
  });
  return journey('OJP Suisse (opentransportdata.swiss)',legs,{});
 }).filter(Boolean);
}
function tripgoMode(m){return m==='wa_wal'?'walk':/train|rail/.test(m)?'Train':/tram|lrt/.test(m)?'Tram':/metro|subway/.test(m)?'Métro':/coach/.test(m)?'Car':/bus/.test(m)?'Bus':'Transport';}
function fromTripGo(answer){
 return (answer&&Array.isArray(answer.itineraries)?answer.itineraries:[]).map(it=>{
  const legs=[];
  for(const l of it.legs||[]){
   if(/^stationary_/.test(l.mode))continue;
   const mode=/flixbus|blablacar|eurolines|ouibus/i.test((l.line||'')+' '+(l.provider||''))?'Car':tripgoMode(l.modeInfo||l.mode);
   if(mode==='walk')legs.push(leg({kind:'walk',mode:'Marche',from:l.from,to:l.to,fromPoint:l.fromPoint,toPoint:l.toPoint,
    departure:l.departure,arrival:l.arrival,distanceMeters:l.distanceMeters,
    durationSeconds:(ms(l.arrival)-ms(l.departure))/1000,walkSource:'provider'}));
   else legs.push(leg({mode,line:l.line||l.serviceShortName,provider:l.provider||'TripGo',from:l.from,to:l.to,
    fromPoint:l.fromPoint,toPoint:l.toPoint,departure:l.departure,arrival:l.arrival,realtime:l.realtimeReported,ticketUrl:l.ticketWebsiteURL,
    // Billet transmis par TripGo pour cette portion (jamais le coût global estimé « moneyCost »).
    fare:l.ticket?{amount:l.ticket.amount,currency:l.ticket.currency,source:'Prix transmis par TripGo'+(l.ticket.name?' ('+l.ticket.name+')':'')+' pour '+(l.provider||'l’opérateur')}:null}));
  }
  return journey('TripGo',legs,{alerts:it.alerts,realtime:it.evidence?.realtimeReported===true});
 });
}
function fromRegional(itineraries,source='Mobilités M'){
 const map={WALK:'walk',BUS:'Bus',TRAM:'Tram',SUBWAY:'Métro',RAIL:'Train'};
 return (Array.isArray(itineraries)?itineraries:[]).map(it=>journey(source,(it.legs||[]).map(l=>{
  const mode=map[l.mode]||'Transport';
  return mode==='walk'?leg({kind:'walk',mode:'Marche',from:l.from,to:l.to,fromPoint:l.fromPoint,toPoint:l.toPoint,
    departure:l.startTime,arrival:l.endTime,distanceMeters:l.distanceMeters,durationSeconds:(l.endTime-l.startTime)/1000,walkSource:'provider',geometry:l.geometry}):
   leg({mode,line:l.route||null,headsign:l.headsign,terminus:l.terminus,provider:l.agency||source,from:l.from,to:l.to,fromPoint:l.fromPoint,toPoint:l.toPoint,departure:l.startTime,arrival:l.endTime});
 })));
}
// API officielle SNCF : en plus des horaires embarqués, jamais à leur place.
async function ajouterApiSNCF(r,session,task,w,earliest,fetcher,signal,embarques){
 if(!session||!r.CPSncfApi||!r.CPSncfFallback?.garesProches)return [];
 try{
  const gares=await r.CPSncfFallback.garesProches({from:{name:task.fromCity||'',point:pt(task.from)},to:{name:task.toCity||'',point:pt(task.to)},when:w.when,fetcher,signal});
  const trouves=await r.CPSncfApi.chercher({session,fromId:gares.from,toId:gares.to,when:w.when,arriveBy:w.arriveBy,serviceBase:r.CPSncfFallback.serviceBase,signal});
  return trouves.filter(it=>!Number.isFinite(earliest)||Date.parse(it.departure)>=earliest);
 }catch(_){return [];}
}
// Même train vu des deux côtés (mêmes heures) : on garde la version de l'API, qui porte le temps réel.
function fusionSNCF(embarques,api){
 const cle=it=>(it.legs||[]).map(l=>Math.round(Date.parse(l.departure)/60000)+'-'+Math.round(Date.parse(l.arrival)/60000)).join('>');
 const vus=new Set(api.map(cle));
 return [...api,...embarques.filter(it=>!vus.has(cle(it)))].sort((x,y)=>Date.parse(x.departure)-Date.parse(y.departure));
}
function fromSNCF(answer){
 // 23/11/2026 : la correspondance la plus serrée autorisée (5 min, voir appel ci-dessus) n'est pas vérifiée
 // marche/quai : on prévient le convoyeur plutôt que de la présenter comme une correspondance ordinaire.
 const tightTransferAlert=l=>{const wait=Date.parse(l.departure)-Date.parse(l.arrival);
  return Number.isFinite(wait)&&wait>0&&wait<10*60000?'⚠ Correspondance serrée à '+l.from+' : '+Math.round(wait/60000)+' min (horaire officiel SNCF, changement de quai non vérifié).':null;};
 return (answer&&Array.isArray(answer.itineraries)?answer.itineraries:[]).map(it=>{
  const legs=it.legs||[],alerts=legs.slice(1).map((l,i)=>tightTransferAlert({...l,arrival:legs[i].arrival})).filter(Boolean);
  return {...journey(it.source==='api'?'SNCF (API officielle)':'SNCF (GTFS officiel)',legs.map(l=>leg({
   mode:/car|bus/i.test(l.line||'')?'Car':'Train',line:[l.line,l.trainNumber].filter(Boolean).join(' '),provider:'SNCF',terminus:l.terminus,sncfTripId:l.tripId,
   from:l.from,to:l.to,fromPoint:l.fromPoint,toPoint:l.toPoint,departure:l.departure,arrival:l.arrival})),{dataDate:answer.sourceVersion||null,alerts:[...alerts,...(it.alertesDirect||[]),...(it.perturbation?['⚠ SNCF signale une perturbation sur ce trajet.']:[])]}),missing:it.tempsReel?[]:['horaire GTFS non confirmé en temps réel']};
 });
}
// Tarif publié dans le flux GTFS lui-même (fare_attributes / fare_rules), attaché à chaque portion comme le fait
// transport-gtfs-worker.js. Sans cela, les fournisseurs GTFS des fiches mission (hors worker) perdaient ce prix
// officiel : constaté en réel le 14/11/2026 sur Lyon Part-Dieu → Bellecour (70 trajets TCL, 0 tarifé).
function attachGTFSFares(feed,rows,F=root.CPGTFSFares){
 if(!Array.isArray(rows)||!feed||!feed.index||!F||typeof F.prepare!=='function'||typeof F.legFare!=='function')return rows;
 if(feed.preparedFares===undefined){try{feed.preparedFares=F.prepare(feed.files);}catch(_){feed.preparedFares=null;}}
 if(!feed.preparedFares)return rows;
 const one=l=>{try{return F.legFare(feed.preparedFares,feed.index,l);}catch(_){return null;}};
 return rows.map(row=>!row?row:Array.isArray(row.legs)&&row.legs.length?{...row,legs:row.legs.map(l=>({...l,gtfsFare:l.gtfsFare||one(l)}))}:
  {...row,gtfsFare:row.gtfsFare||one(row)});
}
// Consignes de réservation d'un transport à la demande selon le réseau (sources : fiches horaires et sites des réseaux, 18/11/2026).
// Numéros publiés par les réseaux dans la fiche de chaque ligne (routes.txt, route_desc), relevés le 28/12/2026.
const TAD_TELEPHONES={"Izilo Lorient|101":"02 97 37 85 86","Izilo Lorient|102":"02 97 37 85 86","Izilo Lorient|103":"02 97 37 85 86","Izilo Lorient|104":"02 97 37 85 86","Izilo Lorient|105":"02 97 37 85 86","Izilo Lorient|109":"02 97 37 85 86","Izilo Lorient|131":"02 97 37 85 86","Izilo Lorient|133":"02 97 37 85 86","Izilo Lorient|135":"02 97 37 85 86","Izilo Lorient|201":"02 97 37 85 86","Izilo Lorient|202":"02 97 37 85 86","Izilo Lorient|216":"02 97 37 85 86","Izilo Lorient|40E":"02 97 37 85 86","Cars Région Ain|A10":"04 8000 7000","Cars Région Ain|A11":"04 8000 7000","Cars Région Ain|A91":"04 8000 7000","Cars Région Ain|A93":"04 8000 7000","Cars Région Allier|B03-R":"04 8000 7000","Cars Région Allier|B04-R":"04 8000 7000","Cars Région Allier|B05-R":"04 8000 7000","Cars Région Allier|B06-R":"04 8000 7000","Cars Région Allier|B07-R":"04 8000 7000","Cars Région Allier|B08-R":"04 8000 7000","Cars Région Allier|B10-R":"04 8000 7000","Cars Région Allier|B12-R":"04 8000 7000","Cars Région Allier|B16-R":"04 8000 7000","Cars Région Allier|B18-R":"04 8000 7000","Cars Région Drôme|D50":"04 8000 7000","Cars Région Drôme|D51":"04 8000 7000","Cars Région Drôme|D52":"04 8000 7000","Cars Région Drôme|D53":"04 8000 7000","Cars Région Drôme|D35TAD":"04 8000 7000","Cars Région Isère|T70":"04 8000 7000","Cars Région Isère|MUR18":"04 8000 7000","Cars Région Loire|L51":"04 8000 7000","Cars Région Loire|L50":"04 8000 7000","Cars Région Puy-de-Dôme|P20":"04 8000 7000","Cars Région Puy-de-Dôme|P35":"04 8000 7000","Cars Région Puy-de-Dôme|P44":"04 8000 7000","Cars Région Puy-de-Dôme (63)|P20":"04 8000 7000","Cars Région Puy-de-Dôme (63)|P35":"04 8000 7000","Cars Région Puy-de-Dôme (63)|P44":"04 8000 7000"};
function bookingNote(nets,lines){
 const n=String(nets||'');
 for(const net of n.split('|'))for(const line of [].concat(lines||[])){
  const t=TAD_TELEPHONES[net.trim()+'|'+line];
  if(t)return '📞 transport à la demande (ligne '+line+') : à réserver à l’avance au '+t+' ; délai sur la fiche horaire';
 }
 const l=n.replace(/\|/g,' ');
 if(/hopl[àa]/i.test(l))return '📞 HOPLÀ · réservation obligatoire pour le transport à la demande, conditions à vérifier auprès du réseau';
 if(/clermontois/i.test(l))return '📞 Le Bus du Clermontois · réservation obligatoire pour le transport à la demande, conditions à vérifier auprès du réseau';
 if(/[ée]vidence \(grand cahors\)/i.test(l))return '📞 Évidence (Grand Cahors) · transport à la demande : à réserver à l’avance ; renseignements au 05 32 09 54 87';
if(/coqueligo/i.test(l))return '📞 CoqueliGO · réservation obligatoire pour le transport à la demande auprès du réseau CoqueliGO';
 if(/totoom/i.test(l))return '📞 TOTOOM : réservation obligatoire, au plus tard 2 h avant le départ, sur totoom.fr, l’application Totoom ou au 07 71 10 02 45';
 if(/ginko/i.test(l))return '📞 transport à la demande Ginko : à réserver jusqu’à la veille avant 18 h, sur ginko.voyage ou au 03 70 27 71 60 (lundi–samedi 7 h–19 h) ; pas de réservation le dimanche et les jours fériés pour le lendemain';
 if(/divia/i.test(l))return '📞 transport à la demande Divia : compte à créer au préalable (appli « Divia à la demande », divia.fr ou 03 80 11 29 29, lundi–samedi 7 h–19 h) ; délai exact de réservation à confirmer auprès de Divia';
 if(/mobigo.*(?:nièvre|yonne|jura|saône-et-loire)/i.test(l))return '📞 Mobigo : réservation obligatoire pour cette course. Consulte le délai de la ligne sur tad.viamobigo.fr ou au 03 80 11 29 29';
 if(/mobigo/i.test(l))return '📞 transport à la demande Mobigo : à réserver à l’avance, au plus tard la veille ; renseignements et réservation au 03 80 11 29 29 ; délai et numéro exacts sur la fiche horaire de la ligne';
 if(/haute[- ]savoie|y9[234]/i.test(l))return '📞 transport à la demande : à réserver 24 h à l’avance (la veille avant 16 h ; le vendredi avant 16 h pour un lundi) au 04 8000 7000';
 return '📞 transport à la demande : à réserver à l’avance (numéro et délai sur la fiche horaire de la ligne, repérer le petit téléphone)';
}
const RAIL_STATION_ACCESS_ANCHORS=[
 {name:'annecy',reference:{lat:45.902047,lon:6.121826},entrance:{lat:45.9017891,lon:6.1212859},osmNode:'2618944678'},
 {name:'annemasse',reference:{lat:46.199245,lon:6.236431},entrance:{lat:46.1994766,lon:6.236761},osmNode:'7176313278'}
];
function stationAccessAnchor(stop,mode){
 if(mode!=='Train'||!stop)return null;
 const point=pt(stop);if(!point)return null;
 const name=String(stop.stop_name||stop.name||'').trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
 const match=RAIL_STATION_ACCESS_ANCHORS.find(anchor=>anchor.name===name&&meters(point,anchor.reference)<=60);
 return match?{station:match.name,osmNode:match.osmNode,point:{...match.entrance}}:null;
}
function fromGTFS(rows,network='Réseau local'){
 // A single GTFS vehicle trip may appear through dozens of nearby boarding/alighting
 // stop pairs. Keep two distinct pairs per trip so the nearest pair can be
 // compared against a second candidate after routing the actual walks.
 const selected=[],directVariants=new Map();
 const stopKey=stop=>stop?.stop_id||stop?.stopId||stop?.id||JSON.stringify([pt(stop),stop?.name||stop?.stop_name]);
 for(const r of Array.isArray(rows)?rows:[]){
  if(!r)continue;
  // Exclude maritime GTFS modes, including any maritime leg in a transfer itinerary.
  const segments=Array.isArray(r.legs)&&r.legs.length?r.legs:[r];
  if(segments.some(l=>{const type=Number(l?.routeType);return type===4||(type>=1000&&type<1100)||(type>=1200&&type<1300);}))continue;
  const isDirect=!Array.isArray(r.legs)||r.legs.length===0;
  const tripId=r.tripId||r.trip_id;
  const access=Number(r.accessDistanceMeters??r.originStop?.distanceMeters);
  const egress=Number(r.egressDistanceMeters??r.destinationStop?.distanceMeters);
  if(!isDirect||!tripId||!Number.isFinite(access)||!Number.isFinite(egress)||
   access<0||egress<0){selected.push(r);continue;}
  const key=String(r.network||network)+'|'+String(tripId)+'|'+String(r.date||'');
  const score=access+egress;
  const pair=JSON.stringify([stopKey(r.originStop),stopKey(r.destinationStop)]);
  const variants=directVariants.get(key)||[];
  const candidates=variants.filter(x=>x.pair!==pair);
  const previous=variants.find(x=>x.pair===pair);
  candidates.push(previous&&previous.score<=score?previous:{r,score,pair});
  directVariants.set(key,candidates.sort((a,b)=>a.score-b.score).slice(0,2));
 }
 selected.push(...[...directVariants.values()].flatMap(variants=>variants.map(x=>x.r)));
 return selected.map(r=>{
  const raw=Array.isArray(r.legs)&&r.legs.length?r.legs:[{line:r.line,network:r.network,from:r.originStop?.name||r.from,to:r.destinationStop?.name||r.to,departure:r.departure,arrival:r.arrival}];
  // Un changement interne et un changement de réseau ont deux lieux distincts.
  const localFirst=r.transferKind==='local-then-nearby-stops';
  const three=raw.length===3&&(localFirst||r.transferKind==='nearby-stops-then-local');
  const starts=three?[r.originStop,localFirst?r.localTransferStop:r.transferDestinationStop,localFirst?r.transferDestinationStop:r.localTransferStop]:null;
  const ends=three?[localFirst?r.localTransferStop:r.transferStop,localFirst?r.transferStop:r.localTransferStop,r.destinationStop]:null;
  const legs=raw.map((l,i)=>{
   const start=three?starts[i]:i===0?r.originStop:(r.legs?.length===2?(r.interNetwork?r.transferDestinationStop:r.transferStop):null);
   const end=three?ends[i]:i===raw.length-1?r.destinationStop:(r.transferStop||null);
   const provider=l.network||r.network||network;
   const rawType=l.routeType??(r.legs?.length?undefined:r.routeType);
   const type=rawType==null||String(rawType).trim()===''?NaN:Number(rawType);
   const mode=[start?.id,start?.stopId,start?.stop_id,end?.id,end?.stopId,end?.stop_id,l.from,l.to,l.fromStopId,l.toStopId,l.fromPoint?.id,l.fromPoint?.stopId,l.fromPoint?.stop_id,l.toPoint?.id,l.toPoint?.stopId,l.toPoint?.stop_id].some(id=>/^(?:StopPoint:)?OCECar TER-/i.test(String(id||'')))?'Car':provider==='Funiculaire des Arcs'?'Funiculaire':provider==='Transaltitude Isère'?'Car':
    type===2||(type>=100&&type<200)?'Train':
    type===0||(type>=900&&type<1000)?'Tram':
    type===1||(type>=400&&type<500)?'Métro':
    type===7||(type>=1400&&type<1500)?'Funiculaire':
    type===6||(type>=1300&&type<1400)?'Téléphérique':
    type>=200&&type<300?'Car':'Bus';
   const fromStationAccess=stationAccessAnchor(pt(start)?start:l.fromPoint,mode),toStationAccess=stationAccessAnchor(pt(end)?end:l.toPoint,mode);
   // The official regional road stop is a distinct access point from the railway station.
   // Only use it for the explicitly identified TER coach stop at Annemasse.
   const coachRoadAccess=(ids,point)=>{
    if(mode!=='Car'||!ids.some(id=>String(id||'')==='StopPoint:OCECar TER-87745497')||!pt(point)||meters(pt(point),{lat:46.199245,lon:6.236431})>60)return null;
    return {lat:46.1996235,lon:6.2381237};
   };
   const annecyCoachAccess=(ids,point)=>{
    if(mode!=='Car'||!ids.some(id=>/^(?:StopPoint:)?OCECar TER-87746008$/i.test(String(id||'')))||!pt(point)||meters(pt(point),{lat:45.902047,lon:6.121826})>100)return null;
    // OSM way 35966411: Gare routière d'Annecy, Rue de l'Industrie.
    // Use the surveyed public station entrance as the safe interchange anchor; the exact coach bay remains unassigned.
    return {lat:45.9017891,lon:6.1212859};
   };
   const fromRoad=annecyCoachAccess([start?.id,start?.stopId,start?.stop_id,l.from,l.fromStopId,l.fromPoint?.id,l.fromPoint?.stop_id],pt(start)?start:l.fromPoint)||coachRoadAccess([start?.id,start?.stopId,start?.stop_id,l.from,l.fromStopId,l.fromPoint?.id,l.fromPoint?.stop_id],pt(start)?start:l.fromPoint);
   const toRoad=coachRoadAccess([end?.id,end?.stopId,end?.stop_id,l.to,l.toStopId,l.toPoint?.id,l.toPoint?.stop_id],pt(end)?end:l.toPoint);
   const out=leg({mode,line:l.line||r.line,headsign:l.headsign||(r.legs?.length?'':r.headsign),terminus:l.terminus||(r.legs?.length?'':r.terminus),provider,from:start?.stop_name||start?.name||l.fromPoint?.stop_name||l.fromPoint?.name||l.from,to:end?.stop_name||end?.name||l.toPoint?.stop_name||l.toPoint?.name||l.to,
    fromPoint:fromRoad||fromStationAccess?.point||pt(start)||pt(l.fromPoint)||null,toPoint:toRoad||toStationAccess?.point||pt(end)||pt(l.toPoint)||null,departure:l.departure,arrival:l.arrival,onDemand:l.onDemand});
   if(fromStationAccess)out.fromStationAccess=fromStationAccess;
   if(toStationAccess)out.toStationAccess=toStationAccess;
   // Ligne GTFS brute conservée pour les grilles tarifaires officielles (ex. Y51 : zones par arrêt).
   out.gtfsRaw=Array.isArray(r.legs)&&r.legs.length?l:r;
   // Tarif publié par l'autorité dans le flux GTFS lui-même (fare_attributes / fare_rules).
   const g=out.gtfsRaw&&out.gtfsRaw.gtfsFare;
   if(g&&finite(g.amount)&&g.amount>=0&&/^(EUR|CHF)$/.test(g.currency)){
    const net=out.provider||network;
    out.fare={amount:g.amount,currency:g.currency,network:'gtfs:'+net,
     validityMinutes:g.transfers===0?null:(finite(g.transferMinutes)?g.transferMinutes:null),
     source:net+' · tarif publié dans le GTFS officiel (fare_id '+g.fareId+(g.originZone||g.destinationZone?', zones '+(g.originZone||'?')+' → '+(g.destinationZone||'?'):'')+')'};
   }
   return out;
  });
  return {...journey((r.network||network)+' (GTFS)'+(r.onDemand?' · à la demande 📞':''),legs),
   // Les données Flex doivent traverser la normalisation : sans ce champ,
   // assess() perdrait les exigences de réservation et pourrait surévaluer le trajet.
   ...(r.flexBooking&&typeof r.flexBooking==='object'?{flexBooking:{...r.flexBooking}}:
    r.isFlex===true||r.gtfsFlex===true?{flexBooking:{noticeMinutes:null,reservationConfirmed:false,pickupTimeConfirmed:false}}:{}),
   // Static GTFS proves a scheduled service, not its live operation.
   // Never label the itinerary as confirmed until a live source validates it.
   missing:['horaire GTFS local non confirmé en temps réel',
    ...[...new Set(legs.flatMap(l=>[l.fromStationAccess,l.toStationAccess].filter(Boolean).map(a=>'accès intérieur du quai à l’entrée publique de la gare de '+(a.station==='annecy'?'Annecy':'Annemasse')+' non vérifié')))],
    ...(r.onDemand?[bookingNote([r.network,network,...(r.legs||[]).filter(l=>l&&l.onDemand).map(l=>l.network)].filter(Boolean).join('|'),legs.filter(l=>l.line).map(l=>l.line))]:[]),
    ...((legs.some(l=>l.mode==='Train'&&[l.from,l.to].some(n=>/saint.michel\s*[-–]?\s*valloire/i.test(String(n||'')))))?['accès intérieur du quai à la gare de Saint-Michel–Valloire non vérifié']:[]),
    ...(r.searchTruncated?['recherche des correspondances incomplète']:[])]};
 });
}

/* National GTFS provides scheduled candidates, not live service or ticket inventory.
 * GTFS service day is Europe/Paris, including 24+:xx overnight times. */
function fromNationalGTFS(rows,operator,resource){
 const names={sncf:'SNCF',blablacarBus:'BlaBlaCar Bus',flixbus:'FlixBus'};
 if(!Object.prototype.hasOwnProperty.call(names,operator))return [];
 const localTime=(date,time)=>{
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date||'')||!/^\d{1,3}:[0-5]\d(?::[0-5]\d)?$/.test(time||''))return null;
  const [h,m,s=0]=time.split(':').map(Number),day=Date.parse(date+'T00:00:00Z');
  if(!Number.isFinite(day))return null;
  const wall=day+(h*3600+m*60+s)*1000;
  // Resolve the UTC offset from the intended service day. Do not iterate over
  // formatted wall-clock dates: a midnight representation can drift by days.
  const parts=new Intl.DateTimeFormat('en-US',{timeZone:'Europe/Paris',
   timeZoneName:'shortOffset'}).formatToParts(new Date(wall));
  const zone=parts.find(p=>p.type==='timeZoneName')?.value||'';
  const match=/^GMT([+-])(\d{1,2})(?::(\d{2}))?$/.exec(zone);
  if(!match)return null;
  const offset=(match[1]==='+'?1:-1)*(Number(match[2])*60+Number(match[3]||0));
  return new Date(wall-offset*60000).toISOString();
 };
 return (Array.isArray(rows)?rows:[]).filter(r=>r&&r.operator===operator&&
  (!Array.isArray(r.legs)||(r.legs.length===2&&r.transferStop&&
   r.legs.every(l=>l&&l.departure&&l.arrival)))).map(r=>{
  const a=r.originStop,b=r.destinationStop;
  const point=s=>({lat:s?.lat??s?.stop_lat,lon:s?.lon??s?.stop_lon});
  const makeLeg=(from,to,segment)=>{
   const {line,headsign,terminus,departure,arrival,routeId,tripId}=segment;
   const stopIds=[from?.id,from?.stopId,from?.stop_id,to?.id,to?.stopId,to?.stop_id,segment.fromStopId,segment.toStopId,segment.from,segment.to];
   const routeType=Number(segment.routeType??r.routeType??-1);
   const coach=operator!=='sncf'||routeType===3||(routeType>=200&&routeType<300)||(routeType>=700&&routeType<800)||stopIds.some(id=>/^StopPoint:OCECar TER-/i.test(String(id||'')));
   const result=leg({mode:coach?'Car':'Train',
    provider:names[operator],line,headsign,terminus,from:from?.name||from?.stop_name||'',
    to:to?.name||to?.stop_name||'',fromPoint:point(from),toPoint:point(to),
    departure:localTime(r.date,departure),arrival:localTime(r.date,arrival)});
   const fromId=segment.fromStopId||segment.from;
   const toId=segment.toStopId||segment.to;
   if(resource?.url&&routeId&&fromId&&toId)result.gtfsRaw={
    network:names[operator],tripId,routeId,from:fromId,to:toId,serviceDate:r.date,
    networkUrls:[resource.url,...(resource.fallbackUrls||[])]
   };
   return result;
  };
  const transit=Array.isArray(r.legs)&&r.legs.length===2&&r.transferStop?
   [makeLeg(a,r.transferStop,r.legs[0]),
    makeLeg(r.transferStop,b,r.legs[1])]:
   [makeLeg(a,b,r)];
  return {...journey(names[operator]+' (GTFS)',transit),
   missing:['horaire GTFS non confirmé en temps réel','prix commercial et disponibilité non vérifiés',
    // Correspondance au même arrêt d'après l'horaire officiel : avec au moins 10 min de battement programmé, c'est
    // une réserve « à confirmer le jour J » (comme l'horaire lui-même) ; en dessous, elle reste bloquante.
    ...(transit.length>1?[(ms(transit[1].departure)-ms(transit[0].arrival))/60000>=SAFE_TRANSFER_MIN?
     'correspondance programmée non confirmée en temps réel':'correspondance GTFS non confirmée']:[]),
    ...(r.searchTruncated?['recherche des correspondances incomplète']:[])]};
 }).filter(j=>j.legs.length>0&&j.legs.every((l,i)=>{
  const departure=ms(l.departure),arrival=ms(l.arrival);
  return Number.isFinite(departure)&&Number.isFinite(arrival)&&arrival>=departure&&
   (i===0||departure>=ms(j.legs[i-1].arrival));
 }));
}

/* ---------- Marches ---------- */
// Noms génériques des moteurs (« Point d'arrivée », « Origin »…) remplacés par l'adresse exacte de la mission.
const GENERIC_END=/^(?:point d[’']arrivée|point de départ|origin|destination|adresse d[’']arrivée|adresse de départ|départ|arrivée)$/i;
function renameEnds(j,task){
 if(!j||!Array.isArray(j.legs)||!j.legs.length||!task)return j;
 const legs=j.legs.slice();let changed=false;
 const a=legs[0],b=legs[legs.length-1];
 if(task.fromName&&a&&GENERIC_END.test(String(a.from||'').trim())){legs[0]={...a,from:task.fromName};changed=true;}
 const z=legs[legs.length-1];
 if(task.toName&&z&&GENERIC_END.test(String(z.to||'').trim())){legs[legs.length-1]={...z,to:task.toName};changed=true;}
 return changed?{...j,legs}:j;
}
function isFoot(l){return !!l&&(l.kind==='walk'||l.kind==='scooter');}
function walkLeg(route,from,to,fromName,toName,depMs){
 return leg({kind:'walk',mode:'Marche',from:fromName,to:toName,fromPoint:from,toPoint:to,
  departure:new Date(depMs).toISOString(),arrival:new Date(depMs+route.durationSeconds*1000).toISOString(),
  distanceMeters:route.distanceMeters,durationSeconds:route.durationSeconds,walkSource:route.short?'quelques mètres (vol d’oiseau)':/^IGN\b/i.test(route.provider||'')?'ign':'valhalla',
  gpsEndpointsMatched:route.endpointsMatched===true,geometry:route.geometry,steps:route.steps});
}
async function completeWalks(j,task,router,scooter,regional){
 // Filet de sécurité P21 pour toutes les sources (pas seulement « Suisse ») : cf. retaillerP21 ci-dessus.
 j=retaillerP21(j,task);
 // Keep provider warnings (e.g. GTFS schedules without live confirmation) through walking enrichment.
 const legs=j.legs.slice(),missing=Array.isArray(j.missing)?j.missing.slice():[];
 const from=pt(task.from),to=pt(task.to);
 // La marche réelle (approche/sortie ci-dessous) s'arrête devant le terminal pour P21 : cf. pointMarcheP21 ci-dessus.
 const walkFrom=pointMarcheP21(from),walkTo=pointMarcheP21(to);
 const startTolerance= ['gps','adresse'].includes(task.fromPrecision)?1:SAME_POINT_M;
 const endTolerance= ['gps','adresse'].includes(task.toPrecision)?1:SAME_POINT_M;
 const transit=legs.filter(l=>l.kind!=='walk');
 if(!transit.length)return {...j,legs,missing:['aucun transport public dans la proposition']};
 const lastRide=transit.at(-1),lastLeg=legs.at(-1),providerEnd=pt(lastLeg.toPoint);
 // Une marche fournie vers un autre point doit être recalculée depuis le dernier arrêt.
 if(to&&['gps','adresse','rue'].includes(task.toPrecision)&&lastLeg.kind==='walk'&&
    pt(lastRide.toPoint)&&(!providerEnd||meters(providerEnd,walkTo)>endTolerance))
  legs.splice(legs.indexOf(lastRide)+1);

 const call=async(a,b)=>{
  if(!router||!a||!b)return null;
  try{const r=await router.route(a,b);return r&&r.status==='calculated'&&
   finite(r.durationSeconds)&&r.durationSeconds>=0&&finite(r.distanceMeters)&&r.distanceMeters>=0?r:null;}catch(_){return null;}
 };
 // Marche entre deux points ; si elle dépasse la limite de marche et que la trottinette est activée (et sous sa distance maximale),
 // elle est remplacée par un trajet en trottinette (tracé vélo OpenStreetMap, durée estimée à la vitesse réglée).
 // Renvoie toujours un tableau de portions (une marche/trottinette seule, ou la chaîne bus/tram locale trouvée).
 // 22/11/2026 (Laurent : marche de 39 min en fin de trajet OTP2 à Thonon-les-Bains alors que le réseau
 // local Star't Thonon dessert un arrêt à 2 min de l'adresse — cette comparaison avec le bus/tram local
 // n'était tentée QUE sur les marches que completeWalks() calcule elle-même (approche, correspondance,
 // sortie) ; une marche déjà fournie telle quelle par un moteur (OTP2, correspondances entre réseaux…)
 // n'était jamais réévaluée. Extrait en fonction indépendante pour pouvoir aussi l'appliquer à ces
 // marches déjà présentes dans j.legs (cf. boucle juste après la définition de footLeg).
 const trySubstituteLongWalk=async(a,b,fromName,toName,{startMs,endMs})=>{
  if(!regional||typeof regional.run!=='function')return null;
  // 21/11/2026 : la fenêtre de recherche du bus/tram de substitution partait pile de l'heure d'arrivée
  // précédente (ou pile avant l'heure limite), sans tenir compte du temps de descendre et de rejoindre
  // l'arrêt suivant — un bus dont les horaires tombaient 1 min après était accepté tel quel. On décale
  // la fenêtre du même battement minimal que pour une correspondance ordinaire (TRANSFER_BUFFER_S).
  const bufferMs=TRANSFER_BUFFER_S*1000;
  const missionStart=ms(task.earliestDeparture);
  const earliestApproach=Number.isFinite(missionStart)?{earliestDeparture:new Date(missionStart).toISOString()}:{};
  const debugTrace={attempts:[]};
  // 23/12/2026 (Laurent, Sallanches 24/12 : « il y a des trains », « trouve la solution » — un train SNCF
  // réel confirmé avant 9h (données SNCF locales : arrivées 04h54-08h24 à Sallanches-Combloux-Megève)
  // n'apparaissait jamais dans les trajets proposés, alors que « Correspondances entre réseaux » recevait
  // bien 56+84+16 propositions incluant ces trains) : la « dernière marche » de completeWalks() (gare →
  // adresse exacte, cf. plus bas) appelle ICI trySubstituteLongWalk ancré sur startMs = l'heure d'arrivée
  // PRÉCISE de CE train. Avec ~100 trains candidats arrivant chacun à une minute différente, chaque appel
  // construisait une fenêtre quasi unique (startMs+bufferMs) : aucune chance de cache, jusqu'à 227 appels
  // moteur distincts pour une seule recherche (cf. anyLocalBus.run plus bas), la plupart finissant en
  // « délai dépassé (30 s) » par simple engorgement du téléphone — aucun train ne pouvait alors aboutir, et
  // seule une unique option déjà complète sans train (BlaBlaCar Bus, après 9h) restait affichée. On élargit
  // la borne envoyée au moteur à un repère grossier et partagé : le début de la journée civile UTC de CE
  // départ (dayFloorMs) côté « earliestDeparture », et l'heure limite de TOUTE la mission (task.latestArrival,
  // identique pour tous les candidats d'un même sens) côté « latestArrival ». Des dizaines de trains de la
  // même matinée tombent alors sur EXACTEMENT la même requête, qu'anyLocalBus.run() peut mettre en cache et
  // partager au lieu de la refaire à chaque fois. Le filtrage précis sur l'heure réelle de CE candidat
  // (pickClosest/timely juste en dessous) continue lui à utiliser startMs/endMs tels quels, inchangés : cet
  // élargissement ne change donc pas quel trajet est retenu au final, seulement combien de fois le moteur
  // est sollicité pour y arriver.
  const DAY_MS=86400000,dayFloorMs=t=>Math.floor(t/DAY_MS)*DAY_MS;
  const missionEnd=ms(task.latestArrival);
  const subTask=Number.isFinite(endMs)?{from:a,to:b,fromName,toName,latestArrival:new Date(Number.isFinite(missionEnd)&&missionEnd>=endMs?missionEnd:endMs-bufferMs).toISOString(),...earliestApproach,marginMinutes:0,__debugTrace:debugTrace}
   :Number.isFinite(startMs)?{from:a,to:b,fromName,toName,earliestDeparture:new Date(dayFloorMs(startMs)).toISOString(),marginMinutes:0,__debugTrace:debugTrace}:null;
  if(!subTask)return null;
  // 22/11/2026 (Laurent : correspondance bus à Thonon-les-Bains — la ligne C part de l'arrêt « Les Arts »,
  // à 100 m de la gare, directement vers Saint-Disdille (la zone de l'adresse de livraison), mais .find()
  // retenait le PREMIER itinéraire renvoyé par le moteur local, souvent un bus à 1 km de marche d'approche
  // sur un arrêt sans rapport (ex. « Église des Vallées ») simplement parce qu'il arrivait en tête de liste)
  // : on ne garde plus le premier itinéraire avec un transport, mais celui qui minimise la marche totale
  // (accès + sortie) vers les deux points réels, à égalité le plus tôt arrivé.
  const pickClosest=(list,stage)=>{
   const candidates=(Array.isArray(list)?list:[]).filter(it=>it&&Array.isArray(it.legs)&&it.legs.length&&it.legs.some(l=>l&&l.kind!=='walk'));
   const timely=candidates.filter(it=>{
    const dep=ms(it.legs[0].departure),arr=ms(it.legs.at(-1).arrival);
    if(Number.isFinite(missionStart)&&dep<missionStart)return false;
    return Number.isFinite(startMs)?dep>=startMs&&dep-startMs<=REGIONAL_ACCESS_MAX_WAIT_S*1000:
     arr<=endMs&&endMs-arr<=REGIONAL_ACCESS_MAX_WAIT_S*1000;
   });
   if(stage)debugTrace[stage]={raw:Array.isArray(list)?list.length:-1,withTransit:candidates.length,timely:timely.length};
   if(!timely.length)return null;
   const walkTotal=it=>{
    const head=it.legs[0],tail=it.legs[it.legs.length-1];
    const access=head&&head.fromPoint?meters(a,head.fromPoint):Infinity;
    const egress=tail&&tail.toPoint?meters(tail.toPoint,b):Infinity;
    return access+egress;
   };
   const arrivalOf=it=>ms(it.legs[it.legs.length-1]?.arrival);
   return timely.sort((x,y)=>walkTotal(x)-walkTotal(y)||arrivalOf(x)-arrivalOf(y))[0];
  };
  let ok=false;try{ok=regional.enabled(subTask);}catch(_){}
  // 21/12/2026 (Laurent : marche de 5,3 km Échirolles → Grenoble toujours écartée malgré un tram réel
  // confirmé en direct sur l'API Mobilités M pour ce créneau) : aucune trace n'était laissée quand cette
  // substitution échouait silencieusement (porte fermée par enabled(), ou aucune proposition exploitable
  // retenue par pickClosest) — impossible de savoir laquelle des deux sans relire le code. On journalise.
  if(!ok){missing.push('🚌 substitution bus local non tentée ('+(fromName||'?')+' → '+(toName||'?')+') : hors zone couverte ou coordonnées de marche invalides');return null;}
  let answer=null;try{answer=await regional.run(subTask);}catch(_){answer=null;}
  let best=pickClosest(answer,'large');
  let tight=false;
  // 22/11/2026 (Laurent : train réel arrivant 08h29 à Thonon, correspondance bus T réelle à 08h30 juste à
  // côté — disparue de l'appli) : quand AUCUN départ n'existe après le battement de sécurité, on ne
  // retombe plus directement sur la marche complète sans revérifier : on retente sans le battement, pour
  // distinguer « aucun bus avant longtemps » (marche justifiée) de « un bus existe mais la fenêtre de
  // sécurité l'exclut de justesse » (correspondance tendue à signaler, pas un trajet à faire disparaître).
  if(!best){
   const tightTask=Number.isFinite(endMs)?{from:a,to:b,fromName,toName,latestArrival:new Date(endMs).toISOString(),...earliestApproach,marginMinutes:0}
    :Number.isFinite(startMs)?{from:a,to:b,fromName,toName,earliestDeparture:new Date(startMs).toISOString(),marginMinutes:0}:null;
   if(tightTask){
    let tightOk=false;try{tightOk=regional.enabled(tightTask);}catch(_){}
    if(tightOk){
     let tightAnswer=null;try{tightAnswer=await regional.run(tightTask);}catch(_){tightAnswer=null;}
     best=pickClosest(tightAnswer,'tight');
     if(best)tight=true;
    }
   }
  }
  if(!best){
   // 22/12/2026 (Laurent : « pourquoi ça apparaît directement dans les fiches » — ce détail par moteur,
   // ajouté le 21/12/2026 pour une investigation précise (Échirolles → Grenoble), listait TOUS les moteurs
   // locaux de toute la France, la plupart « non concerné » car hors zone, sans rapport avec ce trajet :
   // contrairement aux autres raisons de `missing` (courtes, une par ligne), celle-ci à elle seule faisait
   // plusieurs lignes dans la fiche. Le détail reste utile pour investiguer, mais seulement dans les outils
   // de développement (console) — jamais affiché directement dans la fiche, comme toutes les autres raisons.
   const fmtPt=p=>p&&finite(p.lat)&&finite(p.lon)?p.lat.toFixed(6)+','+p.lon.toFixed(6):'?';
   const perEngine=debugTrace.attempts.map(a=>a.name+'='+(a.enabled===false?'non concerné':a.enabled===true?(a.result===undefined?'en cours/annulé':a.result):a.enabled)).join(', ');
   const stages=['large','tight'].map(s=>debugTrace[s]?s+'[brut:'+debugTrace[s].raw+',avec transport:'+debugTrace[s].withTransit+',dans la fenêtre horaire:'+debugTrace[s].timely+']':null).filter(Boolean).join(' · ');
   try{console.debug('[transport-mission-hub] substitution bus local sans résultat — requête : '+
    fmtPt(a)+' → '+fmtPt(b)+' @ '+(subTask.latestArrival||subTask.earliestDeparture||'?')+' · moteurs : '+perEngine+' · '+stages);}catch(_){}
   missing.push('🚌 substitution bus local sans résultat exploitable ('+(fromName||'?')+' → '+(toName||'?')+')');
   return null;
  }

  let chosen=best.legs.slice();
  const headLeg=chosen[0],tailLeg=chosen[chosen.length-1];
  // 21/11/2026 (Laurent : le bus EVA'D 02 dépose à Thuyset Ouest, à 1,5-2 km du 89 avenue de
  // Saint-Disdille, sans aucune marche ensuite jusqu'à l'adresse réelle) : le bus/tram de
  // substitution dessert SON arrêt le plus proche de a/b, pas forcément a ou b exactement —
  // contrairement à une marche directe, qui elle arrive toujours pile au point visé. Ajouter les
  // marches résiduelles aux deux bouts quand elles existent, au lieu de laisser le trajet s'arrêter
  // à l'arrêt de bus/tram.
  if(tailLeg&&tailLeg.toPoint&&meters(tailLeg.toPoint,b)>SAME_POINT_M){
   const tailArr=ms(tailLeg.arrival);
   if(!Number.isFinite(tailArr))return null;
   if(Number.isFinite(tailArr)){let tail=null;try{tail=await call(tailLeg.toPoint,b);}catch(_){}
    if(!tail)return null;
    if(tail.endpointsMatched!==true)missing.push('positions GPS de marche non vérifiées : '+(tailLeg.to||fromName)+' → '+toName);
    chosen=[...chosen,walkLeg(tail,tailLeg.toPoint,b,tailLeg.to||fromName,toName,tailArr)];}
  }
  if(headLeg&&headLeg.fromPoint&&meters(a,headLeg.fromPoint)>SAME_POINT_M){
   const headDep=ms(headLeg.departure);
   if(!Number.isFinite(headDep))return null;
   if(Number.isFinite(headDep)){let head=null;try{head=await call(a,headLeg.fromPoint);}catch(_){}
    if(!head)return null;
    if(head.endpointsMatched!==true)missing.push('positions GPS de marche non vérifiées : '+fromName+' → '+(headLeg.from||toName));
    chosen=[walkLeg(head,a,headLeg.fromPoint,fromName,headLeg.from||toName,headDep-head.durationSeconds*1000),...chosen];}
  }
  // Le rabattement ne doit pas avancer le départ à pied avant la disponibilité.
  if(Number.isFinite(missionStart)&&ms(chosen[0].departure)<missionStart)return null;
  if(Number.isFinite(endMs)&&ms(chosen.at(-1).arrival)>endMs)return null;
  if(tight)missing.push('correspondance tendue à '+(fromName||'l’arrêt')+' avec le bus/tram local (moins de '+Math.round(TRANSFER_BUFFER_S/60)+' min) : à vérifier le jour J');
  missing.push(...(best.missing||[]));
  return renameEnds({...best,legs:chosen},{fromName,toName}).legs;
 };
 const scooterLeg=async(a,b,fromName,toName,{startMs,endMs})=>{
  if(!scooter?.enabled||!scooter.router)return null;
  {
   let sr=null;try{sr=await scooter.router.route(a,b);}catch(_){}
   const limit=(finite(scooter.maxKm)&&scooter.maxKm>0?scooter.maxKm:8)*1000,speed=finite(scooter.speedKmh)&&scooter.speedKmh>0?Math.min(30,Math.max(5,scooter.speedKmh)):15;
   if(sr&&sr.status==='calculated'&&finite(sr.distanceMeters)&&sr.distanceMeters>=0&&sr.distanceMeters<=limit){
    const seconds=Math.max(60,Math.round(sr.distanceMeters/(speed/3.6)));
    const start=Number.isFinite(startMs)?startMs:endMs-seconds*1000;
    if(!Number.isFinite(start)||Number.isFinite(endMs)&&start+seconds*1000>endMs)return null;
    return [leg({kind:'scooter',mode:'Trottinette',from:fromName,to:toName,fromPoint:a,toPoint:b,
     departure:new Date(start).toISOString(),arrival:new Date(start+seconds*1000).toISOString(),distanceMeters:sr.distanceMeters,durationSeconds:seconds,
     walkSource:'valhalla-bicycle',geometry:sr.geometry,steps:sr.steps,speedKmh:speed})];
   }
  }
  return null;
 };
 const footLeg=async(a,b,fromName,toName,{startMs,endMs})=>{
  // Interroger d'abord le réseau local pour une liaison dont la séparation géographique dépasse
  // 800 m : le routeur piéton peut mesurer une marche routière réelle supérieure à 3 km, mais
  // ne doit pas empêcher la recherche d'un bus/tram qui dessert l'arrêt ou l'adresse.
  let substituteAttempted=false;
  if(meters(a,b)>REGIONAL_WALK_THRESHOLD_M){
   substituteAttempted=true;
   const sub=await trySubstituteLongWalk(a,b,fromName,toName,{startMs,endMs});
   if(sub)return sub;
  }
  const r=await call(a,b);if(!r)return null;
  if(r.endpointsMatched===false)missing.push('positions GPS de marche non vérifiées : '+(fromName||'départ')+' → '+(toName||'arrivée'));
  const walkMax=Number.isFinite(task.walkMaxMeters)?task.walkMaxMeters:null;
  // Conserver la comparaison post-calcul : un détour piéton réel peut dépasser le seuil même
  // quand les points sont proches à vol d'oiseau. Ne relancer qu'une seule recherche locale.
  if(r.distanceMeters>REGIONAL_WALK_THRESHOLD_M&&!substituteAttempted){
   const sub=await trySubstituteLongWalk(a,b,fromName,toName,{startMs,endMs});
   if(sub)return sub;
  }
  if(walkMax!==null&&r.distanceMeters>walkMax){
   const replacement=await scooterLeg(a,b,fromName,toName,{startMs,endMs});
   if(replacement)return replacement;
  }
  const start=Number.isFinite(startMs)?startMs:endMs-r.durationSeconds*1000;
  return [walkLeg(r,a,b,fromName,toName,start)];
 };
 // 22/11/2026 (Laurent : trajet 07h12→10h07 via OTP2 avec une marche finale de 39 min, alors qu'un trajet
 // voisin montre que le bus « C » de Star't Thonon dépose à 2 min de la même adresse) : une marche déjà
 // fournie par un moteur (OTP2, correspondances entre réseaux…) n'était jamais comparée au bus/tram local
 // — seules les marches que completeWalks() calcule elle-même (approche/correspondance/sortie) l'étaient.
 // On réévalue maintenant chaque marche déjà présente et trop longue, avant toute autre étape, en
 // l'ancrant sur le véhicule voisin (arrivée du précédent, ou départ du suivant) pour garder la même
 // fenêtre horaire que le trajet d'origine.
 for(let i=0;i<legs.length;i++){
  const l=legs[i];
  const tooFar=Number.isFinite(task.walkMaxMeters)&&l.distanceMeters>task.walkMaxMeters;
  if(l.kind!=='walk'||!finite(l.distanceMeters)||!tooFar&&l.distanceMeters<=REGIONAL_WALK_THRESHOLD_M)continue;
  if(!l.fromPoint||!l.toPoint)continue;
  const prev=legs[i-1],next=legs[i+1];
  const anchor=prev&&prev.kind!=='walk'&&Number.isFinite(ms(prev.arrival))?{startMs:ms(prev.arrival)}:
   next&&next.kind!=='walk'&&Number.isFinite(ms(next.departure))?{endMs:ms(next.departure)}:
   Number.isFinite(ms(l.departure))?{startMs:ms(l.departure)}:
   Number.isFinite(ms(l.arrival))?{endMs:ms(l.arrival)}:null;
  if(!anchor)continue;
  let sub=null;try{sub=await trySubstituteLongWalk(l.fromPoint,l.toPoint,l.from,l.to,anchor);}catch(_){sub=null;}
  if(!sub&&tooFar)sub=await scooterLeg(l.fromPoint,l.toPoint,l.from,l.to,{...anchor,
   ...(next&&!isFoot(next)?{endMs:ms(next.departure)}:{})});
  if(sub&&sub.length){legs.splice(i,1,...sub);i+=sub.length-1;}
 }
 // Ne jamais qualifier de « réalisable » une marche moteur sans durée, distance ou horaires cohérents.
 for(const l of legs)if(l.kind==='walk'&&(!finite(l.durationSeconds)||!finite(l.distanceMeters)||
  !Number.isFinite(ms(l.departure))||!Number.isFinite(ms(l.arrival))))
  missing.push('marche fournisseur sans durée, distance ou horaires vérifiables');
 // Approche : l'adresse GPS doit être reliée au début exact de la première portion.
 // 28/12/2026 (Laurent : « marche non calculée », arrêt Quinquin devant le 151 av. de Chambéry) : à 30 m au plus de
 // l’adresse un échec du service piéton ne bloque plus le trajet.
 const shortWalk=(a,b,fromName,toName,{startMs,endMs})=>{
  const m=Math.round(meters(a,b)),s=Math.max(1,Math.round(m/1.25));
  return [walkLeg({distanceMeters:m,durationSeconds:s,endpointsMatched:true,short:true},a,b,fromName,toName,Number.isFinite(startMs)?startMs:endMs-s*1000)];
 };
 const orShort=async(a,b,...rest)=>await footLeg(a,b,...rest)||(meters(a,b)<=SAME_POINT_M?shortWalk(a,b,...rest):null);
 const first=legs[0];
 if(!from)missing.push('point GPS de départ inconnu');
 else if(!first.fromPoint)missing.push('position du début de la marche ou de l’arrêt inconnue');
 else if(meters(walkFrom,first.fromPoint)>startTolerance){
  const dep=ms(first.departure);
  const w=Number.isFinite(dep)?await orShort(walkFrom,first.fromPoint,task.fromName||'Adresse de départ',first.from,{endMs:dep}):null;
  if(w&&w.length)legs.unshift(...w);
  else missing.push('marche depuis l’adresse exacte de départ non calculée');
 }
 // Correspondances entre deux véhicules sans marche fournie.
 for(let i=1;i<legs.length;i++){
  const a=legs[i-1],b=legs[i];
  if(isFoot(a)||isFoot(b))continue;
  const gap=(ms(b.departure)-ms(a.arrival))/1000;
  if(a.toPoint&&b.fromPoint){
   if(meters(a.toPoint,b.fromPoint)<=SAME_POINT_M){
    // 22/11/2026 : le message disait « 2 min minimum » alors que TRANSFER_BUFFER_S exige 5 min (300 s) — texte
    // corrigé pour refléter le vrai seuil appliqué (trouvé en expliquant à Laurent pourquoi une correspondance
    // bus→train à 2 min de marche restait « non confirmée » malgré des départs Y51 bien présents l'après-midi).
    if(gap<TRANSFER_BUFFER_S)missing.push('correspondance trop courte à '+(a.to||'l’arrêt')+' ('+Math.round(TRANSFER_BUFFER_S/60)+' min minimum)');
    continue;
   }
   const w=await footLeg(a.toPoint,b.fromPoint,a.to,b.from,{startMs:ms(a.arrival)});
   if(!w||!w.length){missing.push('marche de correspondance à '+(a.to||'l’arrêt')+' non calculée');continue;}
   const wStart=ms(w[0].departure),wEnd=ms(w[w.length-1].arrival),
    wDurationSeconds=Number.isFinite(wStart)&&Number.isFinite(wEnd)?(wEnd-wStart)/1000:NaN;
   if(!Number.isFinite(wDurationSeconds)||wDurationSeconds+TRANSFER_BUFFER_S>gap)
    missing.push('correspondance trop courte à '+(a.to||'l’arrêt')+' ('+(Number.isFinite(wDurationSeconds)?Math.ceil(wDurationSeconds/60)+' min':'durée inconnue')+')');
   legs.splice(i,0,...w);i+=w.length;
  }else missing.push('positions GPS de correspondance non vérifiées : '+(a.to||'?')+' → '+(b.from||'?'));
 }
 // Dernière marche : dernier point de la proposition vers l'adresse exacte d'arrivée.
 const last=legs[legs.length-1];
 if(!to)missing.push('point GPS d’arrivée inconnu');
 else if(!last.toPoint)missing.push('position de la fin de la marche ou de l’arrêt inconnue');
 else if(meters(last.toPoint,walkTo)>endTolerance){
  const arr=ms(last.arrival);
  const w=Number.isFinite(arr)?await orShort(last.toPoint,walkTo,last.to,task.toName||'Adresse d’arrivée',{startMs:arr}):null;
  if(w&&w.length)legs.push(...w);
  else missing.push('marche jusqu’à l’adresse exacte d’arrivée non calculée');
 }
 // 28/12/2026 (Laurent : 15 min d'attente pour 1 min de bus 67) : un dernier (ou premier) bus très court est remplacé
 // par la marche, ou la trottinette, quand on n'arrive pas plus tard (ou qu'on ne part pas plus tôt).
 const reach=async(a,b,fromName,toName,{startMs,endMs})=>{
  const r=await call(a,b),max=Number.isFinite(task.walkMaxMeters)?task.walkMaxMeters:SHORT_RIDE_M;
  if(r&&r.endpointsMatched!==false&&r.distanceMeters<=max){
   const dep=Number.isFinite(startMs)?startMs:endMs-r.durationSeconds*1000;
   return {dep,arr:dep+r.durationSeconds*1000,legs:[walkLeg(r,a,b,fromName,toName,dep)]};
  }
  const w=await scooterLeg(a,b,fromName,toName,{startMs,endMs});
  return w?{dep:ms(w[0].departure),arr:ms(w[0].arrival),legs:w}:null;
 };
 const rides=()=>legs.map((l,i)=>isFoot(l)?-1:i).filter(i=>i>=0);
 for(let r=rides();to&&r.length>1;r=rides()){
  const prev=legs[r.at(-2)],start=ms(prev.arrival),end=ms(legs.at(-1).arrival);
  if(!prev.toPoint||!Number.isFinite(start)||!Number.isFinite(end)||meters(prev.toPoint,walkTo)>SHORT_RIDE_M)break;
  const w=await reach(prev.toPoint,walkTo,prev.to,task.toName||'Adresse d’arrivée',{startMs:start});
  if(!w||!(w.arr<=end))break;
  legs.splice(r.at(-2)+1,legs.length,...w.legs);
 }
 for(let r=rides();from&&r.length>1;r=rides()){
  const next=legs[r[1]],end=ms(next.departure)-TRANSFER_BUFFER_S*1000,start=ms(legs[0].departure);
  if(!next.fromPoint||!Number.isFinite(start)||!Number.isFinite(end)||meters(walkFrom,next.fromPoint)>SHORT_RIDE_M)break;
  const w=await reach(walkFrom,next.fromPoint,task.fromName||'Adresse de départ',next.from,{endMs:end});
  if(!w||!(w.dep>=start))break;
  legs.splice(0,r[1],...w.legs);
 }
 return renameEnds({...j,legs,missing},task);
}
// Au-delà de cette distance à vol d'oiseau, on ne cherche pas à remplacer un véhicule (évite des calculs inutiles).
const SHORT_RIDE_M=2000;
// Cache des marches : partagé entre moteurs, directions et fiches (stockage local du téléphone, 30 jours).
// V4 invalide les anciennes coordonnées arrondies à ~10 m : les arrêts/adresses proches pouvaient
// réutiliser une marche calculée depuis un point différent et empêcher un nouvel itinéraire piéton.
// 23/12/2026 (Laurent, Sallanches 24/12) : V5 invalide les entrées V4, qui stockaient aussi le booléen
// `matched` (endpointsMatched) calculé par transport-walking.js — ce booléen vient de changer de définition
// (ENDPOINT_MATCH_TOLERANCE_M 10 → 20 m, cf. transport-walking.js) mais une marche déjà calculée ET
// mémorisée sur le téléphone (jusqu'à 30 jours) continuait de servir son ancien `matched:false`, sans jamais
// être recalculée avec la nouvelle tolérance : exactement le trajet de Sallanches resté « non confirmé »
// malgré le correctif déployé, le temps que Laurent reteste. Toute évolution future du calcul de `matched`
// (ou plus généralement de ce que cette fonction stocke) doit de la même façon changer `key` pour forcer un
// nouveau calcul, plutôt que de compter sur l'expiration naturelle à 30 jours.
function cachedRouter(router,{storage=null,key='cp_marches_v5',ttlDays=30,maxEntries=400}={}){
 if(!router||typeof router.route!=='function')return router;
 const round=p=>({lat:Math.round(p.lat*1e5)/1e5,lon:Math.round(p.lon*1e5)/1e5});
 const id=(a,b)=>[a.lat,a.lon,b.lat,b.lon].join(',');
 let saved={};try{saved=JSON.parse(storage?.getItem(key)||'{}')||{};}catch(_){saved={};}
 const now=Date.now(),ttl=ttlDays*86400000;
 for(const k of Object.keys(saved))if(!(saved[k]&&now-saved[k].t<ttl))delete saved[k];
 const memory=new Map();let hits=0,misses=0;
 const remember=(k,value)=>{memory.set(k,value);trimMemoryCache(memory,lowMemoryDevice()?32:Math.min(96,maxEntries));};
 const persist=()=>{try{const keys=Object.keys(saved);if(keys.length>maxEntries){keys.sort((x,y)=>saved[x].t-saved[y].t).slice(0,keys.length-maxEntries).forEach(k=>delete saved[k]);}
  storage?.setItem(key,JSON.stringify(saved));}catch(_){}};
 function route(a,b){
  if(!pt(a)||!pt(b))return router.route(a,b);
  const k=id(a,b);
  if(memory.has(k)){hits++;return memory.get(k);}
  const s=saved[k];
  if(s&&typeof s.matched==='boolean'&&Number.isFinite(s.d)&&s.d>=0&&s.d<=86400&&Number.isFinite(s.m)&&s.m>=0){
   hits++;const r=Promise.resolve({status:'calculated',provider:(s.provider||'Moteur piéton')+' (cache)',durationSeconds:s.d,distanceMeters:s.m,
    geometry:s.g||null,steps:s.s||null,from:{...a},to:{...b},endpointsMatched:s.matched,startGapMeters:s.startGap,endGapMeters:s.endGap,cached:true});remember(k,r);return r;
  }
  if(s){delete saved[k];persist();}
  misses++;
  const r=Promise.resolve(router.route(a,b)).then(x=>{
   if(x&&x.status==='calculated'){
    // géométrie allégée (≤ 40 points) pour le stockage
    const g=Array.isArray(x.geometry)?x.geometry.filter((_,i,arr)=>i%Math.max(1,Math.ceil(arr.length/40))===0||i===arr.length-1).map(round):null;
    saved[k]={t:Date.now(),d:x.durationSeconds,m:x.distanceMeters,g,matched:x.endpointsMatched===true,provider:x.provider,startGap:x.startGapMeters,endGap:x.endGapMeters,s:Array.isArray(x.steps)?x.steps.slice(0,25):undefined};persist();
   }else memory.delete(k); // échec : on pourra réessayer plus tard
   return x;
  }).catch(error=>{memory.delete(k);throw error;});
  remember(k,r);return r;
 }
 return {route,stats:()=>({hits,misses,stored:Object.keys(saved).length,...(router.stats?router.stats():{})}),dispose:()=>{memory.clear();router.dispose?.();}};
}
async function walkOnly(task,router,maxKm,refus={}){
 // Trajet 100 % piéton touchant P21 : s'arrête devant le terminal, jamais au point GPS du parking (cf. pointMarcheP21).
 const from=pointMarcheP21(pt(task.from)),to=pointMarcheP21(pt(task.to)),limit=(finite(maxKm)&&maxKm>0?maxKm:3)*1000;
 if(!from||!to||!router)return null;
 if(meters(from,to)>limit)return null; // la marche réelle est toujours au moins aussi longue
 let r=null;try{r=await router.route(from,to);}catch(_){}
 if(!r||r.status!=='calculated'||!finite(r.distanceMeters)||!finite(r.durationSeconds)||r.distanceMeters<0||r.durationSeconds<0){
  refus.texte='le service piéton n’a pas donné de chemin';return null;}
 const km=v=>(v/1000).toFixed(1).replace('.',',')+' km';
 if(r.distanceMeters>limit){refus.texte='à pied par les rues il y a '+km(r.distanceMeters)+', plus que ta limite de '+km(limit);return null;}
 const margin=marginFor(task);
 const deadline=ms(task.latestArrival),earliest=ms(task.earliestDeparture);
 // Avec deux bornes (jonction), partir le plus tard possible tout en arrivant
 // avant la marge : partir à earliest peut afficher une marche inutilement tôt.
 const latestWalkDeparture=Number.isFinite(deadline)?deadline-margin*60000-r.durationSeconds*1000:NaN;
 const dep=Number.isFinite(latestWalkDeparture)?latestWalkDeparture:earliest;
 if(!Number.isFinite(dep)||Number.isFinite(earliest)&&dep<earliest){
  refus.texte='les '+Math.ceil(r.durationSeconds/60)+' min de marche ne tiennent pas dans le créneau';return null;}
 const j=journey('Marche (Valhalla / OpenStreetMap)',[walkLeg(r,from,to,task.fromName||'Départ',task.toName||'Arrivée',dep)]);
 return {...j,walkOnly:true,missing:[]};
}

// Trajet en trottinette électrique personnelle (réglages : vitesse et distance maximale). Le tracé vient du service
// d'itinéraires OpenStreetMap (Valhalla, mode vélo : pistes cyclables et rues autorisées) ; la durée est une ESTIMATION
// calculée à la vitesse réglée par le convoyeur, jamais un horaire confirmé. Gratuit (matériel personnel).
async function scooterOnly(task,router,{maxKm=8,speedKmh=15}={}){
 const from=pt(task.from),to=pt(task.to),limit=(finite(maxKm)&&maxKm>0?maxKm:8)*1000,speed=(finite(speedKmh)&&speedKmh>0?Math.min(30,Math.max(5,speedKmh)):15);
 if(!from||!to||!router)return null;
 if(meters(from,to)>limit)return null;
 let r=null;try{r=await router.route(from,to);}catch(_){}
 if(!r||r.status!=='calculated'||!finite(r.distanceMeters)||r.distanceMeters<0||r.distanceMeters>limit)return null;
 const seconds=Math.max(60,Math.round(r.distanceMeters/(speed/3.6)));
 const margin=marginFor(task),deadline=ms(task.latestArrival),earliest=ms(task.earliestDeparture);
 const latest=Number.isFinite(deadline)?deadline-margin*60000-seconds*1000:NaN;
 const dep=Number.isFinite(latest)?latest:earliest;
 if(!Number.isFinite(dep)||Number.isFinite(earliest)&&dep<earliest)return null;
 const l=leg({kind:'scooter',mode:'Trottinette',from:task.fromName||'Départ',to:task.toName||'Arrivée',fromPoint:from,toPoint:to,
  departure:new Date(dep).toISOString(),arrival:new Date(dep+seconds*1000).toISOString(),distanceMeters:r.distanceMeters,durationSeconds:seconds,
  walkSource:'valhalla-bicycle',geometry:r.geometry,steps:r.steps});
 const j=journey('Trottinette (Valhalla vélo / OpenStreetMap)',[l]);
 return {...j,scooterOnly:true,scooterSpeedKmh:speed,missing:[]};
}

/* ---------- Tarifs ---------- */
// 30/12/2026 (Laurent : « oui ») : le prix lu et saisi par le convoyeur compte dans le total. Seulement ses propres
// saisies. TER : prix fixe, valable toute l'année du voyage saisi ; TGV, Intercités : même date et même heure.
let mesPrix=[],mesPrixLus=0,mesPrixDe='';
function setMesPrix(rows){mesPrix=Array.isArray(rows)?rows:[];}
function chargerMesPrix(){
 const s=typeof root.CP_SESSION_RELAIS==='function'?root.CP_SESSION_RELAIS():null;
 if(!s?.accessToken||typeof root.fetch!=='function')return;
 if(mesPrixDe!==s.accessToken){mesPrix=[];mesPrixLus=0;mesPrixDe=s.accessToken;}
 if(Date.now()-mesPrixLus<300000)return;
 mesPrixLus=Date.now();
 root.fetch(s.url+'/rest/v1/prix_releves?select=de_cle,vers_cle,date_voyage,heure,carte,prix,releve_le&order=releve_le.desc&limit=500',{headers:{apikey:s.cle,authorization:'Bearer '+s.accessToken}})
  .then(r=>r.ok?r.json():Promise.reject(new Error('prix '+r.status))).then(rows=>{if(mesPrixDe===s.accessToken)setMesPrix(rows);}).catch(()=>{mesPrixLus=0;});
}
function monPrix(c,ter){
 const day=parisDayParts(c.departure)?.day;if(!day||!mesPrix.length)return null;
 const mine=typeof root.CP_CARTE_SNCF==='function'?root.CP_CARTE_SNCF():null,maCarte=RELEVE_CARTES[mine]?mine:'aucune';
 const de=gareCle(c.from),vers=gareCle(c.to),heure=clock(c.departure);
 const memes=mesPrix.filter(r=>r.de_cle===de&&r.vers_cle===vers&&(ter?String(r.date_voyage).slice(0,4)===day.slice(0,4):r.date_voyage===day&&r.heure===heure));
 const r=memes.find(x=>x.carte===maCarte)||memes.find(x=>x.carte==='aucune');
 if(!r||!(Number(r.prix)>0))return null;
 return {amount:Number(r.prix),currency:'EUR',network:'SNCF',validityMinutes:null,releve:true,source:'Prix saisi par vous · '+(r.carte==='aucune'?'plein tarif':'carte '+RELEVE_CARTES[r.carte])};
}
function priceOf(j,fareFor){
 // Une marche issue d'un fournisseur tiers peut ne pas avoir le drapeau walkOnly.
 // La tarification doit rester gratuite si toutes les étapes sont piétonnes.
 // 29/12/2026 : portion trop longue à pied, moyen au choix : le prix du trajet n'est pas connu.
 if(j.legs?.some(l=>l.aChoisir))return {status:'a_confirmer',amounts:{},label:'Prix à confirmer (taxi ou VTC non compris)',missingSources:[]};
 if(j.scooterOnly)return {status:'free',amounts:{EUR:0},label:'Gratuit (trottinette personnelle)',missingSources:[]};
 if(j.walkOnly||j.legs?.length>0&&j.legs.every(l=>l.kind==='walk'))
  return {status:'free',amounts:{EUR:0},label:'Gratuit (à pied)',missingSources:[]};
 const amounts={},missingSources=[],sources=[],legFares=[];
 let ticket=null; // titre en cours : {network,validUntilMs} — une correspondance dans la validité ne se repaie pas
 const isVerifiedFare=f=>!!(f&&finite(f.amount)&&f.amount>=0&&/^(EUR|CHF)$/.test(f.currency)&&f.source);
 const found=j.legs.map(l=>{if(isFoot(l))return null;
  const direct=isVerifiedFare(l.fare)?l.fare:null;
  // SNCF automatic fares must originate from Mappy; manual observations are handled separately below.
  if(isSncfLeg(l))return direct && /mappy/i.test(String(direct.source)) && Number.isFinite(direct.mappyObservedAt) && Date.now()-direct.mappyObservedAt>=0 && Date.now()-direct.mappyObservedAt<3*3600000 ? direct : null;
  if(direct)return direct;
  // Official common single ticket for the two regular urban networks.
  const provider=scheduleLabel(l.provider);
  if(['mont en bus monteux','sorg en bus sorgues','mont en bus','sorg en bus'].includes(provider)&&
     l.mode==='Bus'&&!/scolaire|school|tad|demande/.test(scheduleLabel(l.line))){
   const source='https://www.voyages-arnaud.com/reseaux/'+(provider.startsWith('mont')?'montenbus':'sorgenbus')+'/lignes-regulieres/gamme-tarifaire';
   return {amount:0.6,currency:'EUR',network:'monten-sorgen-bus',validityMinutes:60,source};
  }
  if(provider==='plm paray le monial'&&l.mode==='Bus')
   return {amount:1,currency:'EUR',network:'plm-paray',validityMinutes:null,source:'https://www.legrandcharolais.fr/transports-urbains.html'};
  const departure=ms(l.departure);
  if(provider==='uggo gard rhodanien'&&['Bus','Car'].includes(l.mode)&&
     /^(18|19|31)$/.test(String(l.line||'').trim())&&Number.isFinite(departure)&&
     departure>=Date.parse('2026-09-01T00:00:00+02:00')&&departure<Date.parse('2027-01-01T00:00:00+01:00'))
   return {amount:0,currency:'EUR',network:'uggo-gard-rhodanien',validityMinutes:null,source:'https://www.uggomobilite.com/news/nouvelleslignesdebus/'};
  if(provider==='telepherique de la bastille grenoble'&&l.mode==='Téléphérique'&&
     Number.isFinite(departure)&&new Intl.DateTimeFormat('fr-FR',{year:'numeric',timeZone:'Europe/Paris'}).format(new Date(departure))==='2026')
   return {amount:6.6,currency:'EUR',network:'grenoble-bastille',validityMinutes:null,source:'https://bastille-grenoble.fr/tarifs-individuels/ — tarifs 2026'};
  return typeof fareFor==='function'?fareFor(l):null;});
 for(const c of terChains(j.legs,isSncfLeg).values()){
  const saisi=monPrix(c,c.indexes.every(i=>isTerLeg(j.legs[i])));
  if(saisi)c.indexes.forEach((i,k)=>{found[i]=k?{...saisi,amount:0,covered:true}:saisi;});
 }
 // Titre combiné officiel (ex. ligne 272 « Parcours + zone 10 », Léman Pass multizones) : quand le même trajet
 // emprunte aussi le réseau que ce titre couvre, on compte le titre combiné une fois et les portions couvertes
 // ne se repaient pas — on n'additionne jamais deux titres là où la grille officielle en prévoit un seul.
 const combo=found.findIndex(f=>isVerifiedFare(f)&&f.combined&&finite(f.combined.amount)&&f.combined.covers);
 const covered=new Set();
 if(combo>=0){const c=found[combo].combined;
  found.forEach((f,i)=>{if(i!==combo&&isVerifiedFare(f)&&(Array.isArray(c.covers)?c.covers.includes(f.network):f.network===c.covers))covered.add(i);});
  if(covered.size)found[combo]={...found[combo],amount:c.amount,validityMinutes:null,source:found[combo].source+' — titre retenu : '+c.label};}
 for(let i=0;i<j.legs.length;i++){const l=j.legs[i];
  if(isFoot(l)){legFares.push(null);continue;}
  const f=found[i];
  legFares.push(isVerifiedFare(f)?f:null);
  if(covered.has(i)){legFares[i]={...f,covered:true};sources.push(f.network+' : couvert par le titre combiné');continue;}
  if(f&&finite(f.amount)&&f.amount>=0&&/^(EUR|CHF)$/.test(f.currency)&&f.source){
   const boarding=ms(l.departure);
   if(ticket&&f.network&&ticket.network===f.network&&Number.isFinite(boarding)&&boarding<=ticket.validUntilMs){legFares[i]={...f,covered:true};sources.push(f.network+' : correspondance couverte par le même titre');continue;}
   ticket=f.network&&finite(f.validityMinutes)&&Number.isFinite(boarding)?{network:f.network,validUntilMs:boarding+f.validityMinutes*60000}:null;
   amounts[f.currency]=Math.round(((amounts[f.currency]||0)+f.amount)*100)/100;sources.push(f.source);
  }else missingSources.push((l.provider||'opérateur inconnu')+(l.line&&l.line!==l.provider?' '+l.line:''));
 }
 const fmt=(v,c)=>v.toFixed(2).replace('.',',')+(c==='EUR'?' €':' CHF');
 const order=o=>Object.entries(o).sort((a,b)=>a[0]===b[0]?0:a[0]==='EUR'?-1:1);
 if(missingSources.length)return {status:'unknown',amounts,label:'Prix à confirmer',missingSources:[...new Set(missingSources)],
  partial:Object.keys(amounts).length?order(amounts).map(([c,v])=>fmt(v,c)).join(' + '):null,sources,legFares};
 const label=order(amounts).map(([c,v])=>fmt(v,c)).join(' + ')||'0,00 €';
 if(legFares.some(f=>f&&f.plafond))return {status:'plafond',amounts,label:'au plus '+label,missingSources:[],sources:[...new Set(sources)],legFares};
 if(legFares.some(f=>f&&f.aConfirmer))return {status:'a_confirmer',amounts,label:label+' · '+(legFares.find(f=>f&&f.aConfirmer).mention||'tarif 2026, à confirmer'),missingSources:[],sources:[...new Set(sources)],legFares};
 return {status:'verified',amounts,label,missingSources:[],sources:[...new Set(sources)],legFares};
}
// Valeur de tri en euros : on ne convertit pas les CHF (pas de taux inventé) ; CHF trié après EUR.
function priceSortKey(p){if(p.status==='free')return 0;if(p.status!=='verified')return Infinity;
 return (p.amounts.EUR||0)+(p.amounts.CHF?1e4+p.amounts.CHF:0);}
function fareCurrency(p){
 if(p?.status==='free')return 'free';
 if(p?.status!=='verified')return null;
 const currencies=Object.entries(p.amounts||{}).filter(([,v])=>v>0).map(([c])=>c);
 return currencies.length===1?currencies[0]:currencies.length===0?'free':null;
}
// Prix comparable uniquement dans une même devise, ou si un trajet est gratuit.
function compareFares(a,b){
 const ca=fareCurrency(a),cb=fareCurrency(b);
 if(ca==='free'&&cb==='free')return 0;
 if(ca==='free')return -1;
 if(cb==='free')return 1;
 if(!ca||!cb||ca!==cb)return 0;
 return (a.amounts[ca]||0)-(b.amounts[cb]||0);
}

/* ---------- Évaluation ---------- */
function marginFor(task){
 // 28/11/2026 (Laurent : « pour la marge on peut mettre 5 minutes avant le début de mission au lieu de 15,
 // sur toutes les missions ») : le plancher de 15 min n'était jusqu'ici ramené à 5 min que si exactTarget ET
 // allowShortMargin étaient tous les deux vrais (point GPS exact + case « marge courte » cochée dans les
 // réglages). Le plancher général passe désormais à 5 min pour toutes les missions, sans condition ; un appelant
 // qui demande explicitement une marge plus grande (task.marginMinutes) la conserve.
 return finite(task.marginMinutes)?Math.max(5,task.marginMinutes):5;
}
const ADVISORY=/^(?:horaire GTFS(?: local)? non confirmé en temps réel|correspondance(?: locale)? programmée non confirmée en temps réel|accès intérieur du quai .*non vérifié|prix commercial et disponibilité non vérifiés|recherche des correspondances incomplète)$/;
// 25/12/2026 (Laurent : « aucun transport pour toute la semaine ») : avec un centre-ville en guise d'adresse, un trajet
// réel n'était jamais « programmé » et disparaissait du planning. Ces motifs demandent une vérification, sans rendre
// le trajet impossible : il peut être montré, clairement marqué « à vérifier ».
const A_VERIFIER=/^(?:point de départ ou d’arrivée approximatif |marche longue à vérifier |correspondance (?:tendue|très courte) |📞 |🚌 substitution bus local sans résultat)/;
// Horaires civils français : une arrivée la veille ou un trajet de nuit ne doit
// jamais apparaître comme une solution normale pour une mission du lendemain.
function parisDayParts(value){
 const t=ms(value);if(!Number.isFinite(t))return null;
 const a=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(t)).map(x=>[x.type,x.value]));
 return {day:a.year+'-'+a.month+'-'+a.day,minute:Number(a.hour)*60+Number(a.minute)};
}
function dayWindowOk(j,task){
 const dep=parisDayParts(j.legs[0]?.departure),arr=parisDayParts(j.legs[j.legs.length-1]?.arrival);
 if(!dep||!arr)return false;
 const first=Number.isFinite(task.dayStartMinutes)?task.dayStartMinutes:300;
 // 20/11/2026 (demande Laurent) : une arrivée après 19h00 reste proposée jusqu'à minuit (23:59), au lieu d'être
 // exclue dès 19h00. Au-delà de minuit, le trajet change de jour calendaire et reste écarté par dep.day!==arr.day
 // ci-dessous (jamais présenté comme une arrivée « le jour même »).
 const last=Number.isFinite(task.dayEndMinutes)?task.dayEndMinutes:1439;
 if(dep.minute<first||arr.minute>last||dep.day!==arr.day)return false;
 // Agences et parcs fermés en fin de journée (17:30 par défaut, plus tard si la fenêtre de la plateforme le permet) :
 // arrivée au site (prise en charge / mission suivante) ou départ du site (retour) après cette heure = proposition écartée.
 if(!task.afterMissedTransport&&Number.isFinite(task.siteCloseMinutes)){
  const depart=task.windowKind==='departure'||(Number.isFinite(ms(task.earliestDeparture))&&!Number.isFinite(ms(task.latestArrival)));
  if((depart?dep.minute:arr.minute)>task.siteCloseMinutes)return false;
 }
 const reference=parisDayParts(task.afterMissedTransport?task.earliestDeparture:task.latestArrival||task.earliestDeparture);
 // Planning multi jours : l'étape peut se faire n'importe quel jour du créneau (départ la veille puis nuit sur place).
 if(task.multiDay){const from=parisDayParts(task.earliestDeparture),to=parisDayParts(task.latestArrival);if(from&&to)return dep.day>=from.day&&dep.day<=to.day;}
 if(!reference||dep.day===reference.day)return true;
 // 01/01/2027 (contrôle) : une livraison en soirée sans heure limite de retour permet de repartir le lendemain matin ;
 // ces trajets, bien trouvés, étaient écartés comme « hors date ».
 if(!task.latestArrival&&!task.afterMissedTransport&&reference.minute>=17*60){const lendemain=parisDayParts(new Date(ms(task.earliestDeparture)+86400000).toISOString());return !!lendemain&&dep.day===lendemain.day;}
 return false;
}
// Un GTFS-Flex publie une fenêtre de service, pas un horaire ni une réservation.
function flexBookingCheck(booking,now=Date.now()){
 if(!booking||typeof booking!=='object')return null;
 const notice=booking.noticeMinutes;
 const hasNotice=typeof notice==='number'&&Number.isFinite(notice)&&notice>=0;
 const requested=ms(booking.requestedPickup);
 const current=ms(now);
 const deadline=Number.isFinite(requested)&&hasNotice?requested-notice*60000:null;
 const noticeMet=deadline!==null&&Number.isFinite(current)&&current<=deadline;
 const confirmed=booking.reservationConfirmed===true&&booking.pickupTimeConfirmed===true;
 // Une réservation déjà confirmée reste valable même après l'échéance
 // de préavis, sous réserve que l'heure de prise en charge soit confirmée.
 // Le préavis sert à déterminer si une NOUVELLE demande est encore possible.
 return {noticeMinutes:hasNotice?notice:null,noticeMet,confirmed,
  reason:confirmed?null:
   !hasNotice?'transport à la demande : préavis de réservation inconnu':
   !Number.isFinite(requested)?'transport à la demande : heure de prise en charge non confirmée':
   !noticeMet?'transport à la demande : délai de réservation dépassé':
   'transport à la demande : réservation et heure de prise en charge non confirmées'};
}
function arrivalDeadline(task){
 if(task?.plannedArrivalDeadline)return ms(task.plannedArrivalDeadline);
 const latest=ms(task?.latestArrival);
 return Number.isFinite(latest)||task?.windowKind!=='arrival'?latest:task.windowStartMs;
}
function assess(j,task,fareFor){
 const reasons=[...(j.missing||[])];
 if(task.pickupWindowImpossible)reasons.push('livraison impossible dans le délai avec le convoyage sans péage');
 if(task.convoyageSansPeageAVerifier)reasons.push('durée du convoyage sans péage à vérifier');
 const flex=j.flexBooking?flexBookingCheck(j.flexBooking,task.now??Date.now()):null;
 if(flex?.reason)reasons.push(flex.reason);
 // Un centre-ville permet de chercher, mais ne confirme jamais l'arrivée à l'adresse exacte.
 if(task.approximateEndpoint===true)reasons.push('point de départ ou d’arrivée approximatif (centre-ville) : adresse exacte à vérifier');
 const legs=j.legs;
 for(const [side,actual] of [['from',legs[0]?.fromPoint],['to',legs.at(-1)?.toPoint]]){
  if(!['gps','adresse'].includes(task[side+'Precision']))continue;
  const expected=pointMarcheP21(pt(task[side]));
  if(!expected||!pt(actual)||meters(expected,pt(actual))>1)
   reasons.push('marche vers le point GPS exact '+(side==='from'?'de départ':'d’arrivée')+' non calculée');
 }
 if(legs.some(l=>l.kind==='walk'&&l.gpsEndpointsMatched===false))
  reasons.push('positions GPS de marche non vérifiées : raccordement piéton à confirmer');
 const dep=ms(legs[0]?.departure),arr=ms(legs[legs.length-1]?.arrival);
 let chrono=Number.isFinite(dep)&&Number.isFinite(arr)&&arr>=dep,prev=dep;
 for(const l of legs){const a=ms(l.departure),b=ms(l.arrival);
  if(!Number.isFinite(a)||!Number.isFinite(b)||b<a||a<prev-60000){chrono=false;break;}prev=b;}
 if(!chrono)reasons.push('horaires incohérents');
 if(!dayWindowOk(j,task))reasons.push('trajet hors plage de jour ou date de mission');
 if(task.afterMissedTransport&&Number.isFinite(task.siteCloseMinutes)&&parisDayParts(arr)?.minute>task.siteCloseMinutes)
  reasons.push('arrivée après la fermeture prévue du site : accès à vérifier');
 if(legs.some(l=>l.cancelled))reasons.push('course annulée signalée');
 // 06/12/2026 (Laurent : correspondance TAC Annemasse Gare 08h10→08h10 absente du chaînage à 3 réseaux —
 // train et bus à l'horaire GTFS affiché, arrêts à ~60 m l'un de l'autre) : crossNetworkTripsChained()
 // n'écarte plus ces correspondances courtes (0 à marge requise), elle les marque tightOriginTransfer/
 // tightDestinationTransfer avec leur délai réel en minutes. On les affiche ici comme avertissement
 // explicite et bloquant pour la confirmation tant que la correspondance n'est pas vérifiée.
 // Le candidat reste visible sans être présenté comme un horaire programmé vérifié.
 if(j.chained&&j.tightOriginTransfer&&Number.isFinite(j.waitBeforeThroughMinutes))
  reasons.push('correspondance très courte ('+Math.max(0,Math.round(j.waitBeforeThroughMinutes))+' min) à vérifier sur place');
 if(j.chained&&j.tightDestinationTransfer&&Number.isFinite(j.waitAfterThroughMinutes))
  reasons.push('correspondance très courte ('+Math.max(0,Math.round(j.waitAfterThroughMinutes))+' min) à vérifier sur place');
 const margin=marginFor(task),deadline=arrivalDeadline(task),earliest=ms(task.earliestDeparture);
 // Avant l’ouverture, afficher l’avance. Dans le créneau, mesurer le temps restant avant la limite.
 const opening=task.windowKind==='arrival'&&Number.isFinite(task.windowStartMs)?task.windowStartMs:NaN;
 const reference=Number.isFinite(opening)&&opening<deadline&&arr+margin*60000<=opening?opening:deadline;
 const slack=Number.isFinite(reference)&&Number.isFinite(arr)?Math.floor((reference-arr)/60000):null;
 const departEnDirect=task.afterMissedTransport||task.liveGps;
 if(Number.isFinite(earliest)&&Number.isFinite(dep)&&dep<earliest-(departEnDirect?0:60000))reasons.push(departEnDirect?'départ avant la relance':'départ avant la fin de la mission précédente');
 if(slack!==null&&slack<margin)reasons.push(slack<0?'arrivée après l’heure de mission':'marge insuffisante ('+slack+' min, '+margin+' min requises)');
 // Ne pas proposer un train arrivant des heures trop tôt comme solution à une prise en charge.
 // La fenêtre peut être élargie explicitement par un futur scénario horaire multi-jours.
 // Fenêtre de prise en charge (ex. 08:00–19:00) : on peut arriver jusqu'à 3 h AVANT l'ouverture, donc très en avance sur la fin de fenêtre.
 // 06/12/2026 (demande Laurent) : une correspondance réseau valide (ex. Sibra+SNCF) peut légitimement arriver
 // 4 à 5h avant l'heure limite quand c'est la seule option matinale réaliste (peu de fréquences tôt le matin) ;
 // seuil par défaut porté de 3h à 6h pour ne plus l'écarter silencieusement de la sélection.
 const windowSpan=Number.isFinite(opening)&&Number.isFinite(reference)?Math.max(0,Math.floor((reference-opening)/60000)):0;
 const maxEarly=Number.isFinite(task.maxEarlyArrivalMinutes)?task.maxEarlyArrivalMinutes:360+windowSpan;
 if(slack!==null&&slack>maxEarly)reasons.push('arrivée trop tôt pour le créneau choisi ('+slack+' min d’avance)');
 // Réglage « marche maximale » (3 km par défaut) : appliqué à CHAQUE marche d'approche, de correspondance ou finale,
 // pas seulement aux trajets entièrement à pied. Une marche non calculée (distance inconnue) n'est pas écartée ici.
 const walkMax=Number.isFinite(task.walkMaxMeters)?task.walkMaxMeters:null;
 const longWalk=walkMax===null?null:legs.find(l=>l.kind==='walk'&&finite(l.distanceMeters)&&l.distanceMeters>walkMax);
 // 21/11/2026 : un point « approximatif » (centre-ville en guise d'adresse) désactivait complètement la limite de
 // marche, quelle que soit la distance — un trajet à 6,5 km de marche passait alors comme « à vérifier » et pouvait
 // être choisi comme meilleur compromis (il arrive plus tôt qu'une correspondance de bus), alors qu'une correspondance
 // bien plus courte à pied existait. Repéré avec une adresse de livraison Hiflow dont les coordonnées sont en réalité
 // le centre-ville (réutilisées à l'identique sur plusieurs adresses différentes d'Albertville). Une imprécision GPS
 // n'explique que quelques centaines de mètres d'écart, pas plusieurs kilomètres : au-delà d'une marge de tolérance
 // (1,5 km de plus que la limite réglée), la marche reste « trop longue » et le trajet est écarté même si le point
 // de départ ou d'arrivée est approximatif.
 // 21/11/2026 : approximateEndpoint ne distinguait pas QUEL bout (départ ou arrivée) est approximatif, et la
 // tolérance s'appliquait alors à n'importe quelle marche du trajet — y compris la marche finale vers une adresse
 // pourtant exacte (le domicile), laissant passer une vraie marche de 6,5 km uniquement parce que l'AUTRE bout
 // (ex. adresse de livraison Hiflow, en réalité un centre-ville) était approximatif. On ne tolère plus que la
 // marche adjacente au bout réellement approximatif (première jambe = départ, dernière = arrivée) ; une marche de
 // correspondance au milieu du trajet (entre deux arrêts GTFS connus) n'est jamais approximative.
 const APPROX_TOLERANCE_M=1500;
 const walkIndex=longWalk?legs.indexOf(longWalk):-1;
 const approxHere=longWalk&&((walkIndex===0&&task.approximateFrom)||(walkIndex===legs.length-1&&task.approximateTo)||
  (task.approximateFrom===undefined&&task.approximateTo===undefined&&task.approximateEndpoint));
 const longWalkTolerated=longWalk&&approxHere&&longWalk.distanceMeters<=walkMax+APPROX_TOLERANCE_M;
 if(longWalk&&longWalkTolerated)reasons.push('marche longue à vérifier ('+(longWalk.distanceMeters/1000).toFixed(1).replace('.',',')+' km, point GPS approximatif)');
 else if(longWalk)reasons.push('marche trop longue ('+(longWalk.distanceMeters/1000).toFixed(1).replace('.',',')+' km, limite '+(walkMax/1000).toFixed(1).replace('.',',')+' km)');
 // 22/12/2026 (Laurent, « 18 echec » — test transport-walklimit-approx-endpoint.test.cjs) : la marche déjà
 // tolérée ci-dessus (longWalkTolerated) ne doit pas être recomptée ici — sinon ce contrôle cumulatif
 // annulait systématiquement la tolérance pour le cas le plus courant (une seule jambe de marche, donc
 // cumul = cette même jambe), rendant le trajet invisible malgré le message « à vérifier » censé le garder
 // visible. Les AUTRES jambes de marche du trajet continuent d'être comptées normalement.
 const cumulativeWalk=legs.reduce((sum,l)=>sum+((l.kind==='walk'&&finite(l.distanceMeters)&&!(longWalkTolerated&&l===longWalk))?Math.max(0,l.distanceMeters):0),0);
 if(walkMax!==null&&cumulativeWalk>walkMax&&(!longWalk||longWalkTolerated))reasons.push('marche trop longue (cumul '+(cumulativeWalk/1000).toFixed(2)+' km, limite '+(walkMax/1000)+' km)');
 chargerMesPrix();
 const price=priceOf(j,fareFor);
 const delays=legs.filter(l=>finite(l.delayMinutes)&&l.delayMinutes>0).map(l=>(l.line||l.mode)+' +'+l.delayMinutes+' min');
 const lateArrival=task.allowJustifiedDelay===true&&Number.isFinite(deadline)&&Number.isFinite(arr)&&arr>deadline;
 const latenessMinutes=lateArrival?Math.ceil((arr-deadline)/60000):0;
 if(lateArrival)reasons.push('retard de '+latenessMinutes+' min après l’heure prévue — justificatif de correspondance manquée à fournir');
 const delayOnlyReasons=reasons.filter(reason=>!ADVISORY.test(String(reason))&&!/^arrivée après l’heure de mission$|^marge insuffisante|^retard de \d+ min après l’heure prévue/.test(String(reason)));
 const delayEligible=lateArrival&&delayOnlyReasons.length===0;
 const adjustedPickup=delayEligible?new Date(arr+margin*60000).toISOString():null;
 const feasible=reasons.length===0;
 // Trois niveaux, jamais confondus (demande du 14/11/2026 : distinguer horaire programmé, disponibilité et prix) :
 //  - « Réalisable » : tout est vérifié, rien ne manque ;
 //  - « Horaire programmé » : horaire officiel publié, marches calculées, correspondances et marge respectées, mais
 //    pas de confirmation en temps réel (ou prix/disponibilité commerciale non vérifiés) — à confirmer le jour J ;
 //  - « Transport non confirmé » : une vérification manque ou échoue (marche, correspondance, marge, horaires).
 // Sans ce niveau intermédiaire, tout trajet issu d'un horaire GTFS (TER, cars, bus locaux) apparaissait comme
 // « non confirmé » avec le même avertissement qu'un trajet impossible (constaté en navigateur le 14/11/2026).
 const scheduled=!feasible&&reasons.every(r=>ADVISORY.test(r));
 const toVerify=!feasible&&!scheduled&&reasons.every(r=>ADVISORY.test(r)||A_VERIFIER.test(r));
 return {...j,scheduled,toVerify,departure:Number.isFinite(dep)?new Date(dep).toISOString():null,arrival:Number.isFinite(arr)?new Date(arr).toISOString():null,
  durationMinutes:chrono?Math.ceil((arr-dep)/60000):null,slackMinutes:slack,marginMinutes:margin,
  // 20/11/2026 : pour une fenêtre de prise en charge/livraison étalée sur plusieurs jours, un jour intermédiaire
  // utilise une heure limite ESTIMÉE (agence/parc supposé fermé, jamais après 19:00), pas l'heure réelle de fin de
  // fenêtre annoncée par la plateforme. Garder trace de cette estimation pour ne pas afficher une marge comme si
  // elle était calculée par rapport à l'horaire officiel.
  deadlineEstimated:task.deadlineEstimated===true,deadlineMs:Number.isFinite(reference)?reference:null,price,reasons,delays,
  transfers:Math.max(0,legs.filter(l=>!isFoot(l)).length-1),
  walkMeters:legs.filter(l=>l.kind==='walk').reduce((s,l)=>s+(l.distanceMeters||0),0),
  feasible,lateArrival,delayEligible,latenessMinutes,adjustedPickup,
  status:delayEligible?'Retard accepté sous justificatif':feasible?'Réalisable':scheduled?'Horaire prévu':'Transport non confirmé',
  statusDetail:delayEligible?'Retard estimé de '+latenessMinutes+' min. Nouvelle prise en charge proposée à '+new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',hour:'2-digit',minute:'2-digit'}).format(new Date(adjustedPickup))+' (arrivée transport + '+margin+' min de marge). Transmettre le justificatif de correspondance manquée à la plateforme.':scheduled?'Horaire officiel publié ; marches, correspondances et marge vérifiées. Reste à confirmer : '+reasons.join(' · '):feasible?(j.realtime?'Horaires temps réel du fournisseur':'Horaires théoriques : retards et annulations à surveiller le jour J'):reasons.join(' · ')};
}
// Un transport n'a d'intérêt que s'il rapproche du but : si la marche à vol d'oiseau jusqu'au premier arrêt plus celle
// depuis le dernier arrêt atteint déjà la distance directe départ → arrivée, marcher directement est au moins aussi
// court. Ces candidats (rayon de recherche de 3 km autour de chaque adresse) épuisaient le quota de marches calculées
// avant les trajets utiles : constaté en réel le 14/11/2026 sur Lyon Part-Dieu → Bellecour (0 marche calculée).
// Points GPS absents : le trajet est conservé (aucune élimination sans preuve).
function walkDetour(j,task){
 const from=pt(task&&task.from),to=pt(task&&task.to);if(!from||!to||!j||!Array.isArray(j.legs))return false;
 const rides=j.legs.filter(l=>l&&!isFoot(l));if(!rides.length)return false;
 const first=pt(rides[0].fromPoint),last=pt(rides[rides.length-1].toPoint);if(!first||!last)return false;
 const direct=meters(from,to);
 return direct>0&&meters(from,first)+meters(last,to)>=direct;
}
// Détour manifestement excessif : le chemin parcouru en véhicule (somme des distances à vol d'oiseau des portions)
// fait au moins 3 fois la distance directe ET au moins 30 km de plus (ex. réel du 14/11/2026 : Annecy → Saint-Étienne
// → Genève en car pour 35 km directs). Les deux conditions ensemble épargnent les détours ferroviaires normaux
// (Annecy → Genève par La Roche-sur-Foron ≈ 1,6 fois) et les petits trajets urbains. GPS absent : trajet conservé
// (sauf repli durée ci-dessous).
function excessiveDetour(j,task){
 const from=pt(task&&task.from),to=pt(task&&task.to);if(!from||!to||!j||!Array.isArray(j.legs))return false;
 const rides=j.legs.filter(l=>l&&!isFoot(l));if(!rides.length)return false;
 const direct=meters(from,to);if(direct<=0)return false;
 let path=0,pointsOk=true;
 for(const l of rides){const a=pt(l.fromPoint),b=pt(l.toPoint);if(!a||!b){pointsOk=false;break;}path+=meters(a,b);}
 if(pointsOk)return path>=3*direct&&path-direct>=30000;
 // 21/11/2026 : sans coordonnées sur chaque jambe (GTFS national, correspondances inter-réseaux), le détour
 // n'était jamais détecté. Constaté en réel : Annecy → Aix-les-Bains (~30 km, moins de 2 h normalement)
 // proposé en ~5 h via un aller-retour par Genève. Repli : comparer la durée programmée totale à une durée
 // raisonnable pour la distance à vol d'oiseau (20 km/h de moyenne, large pour ne pas écarter de vraies
 // correspondances longues) ; au moins 3 fois cette durée ET au moins 90 min de plus.
 const dep=ms(j.legs[0]?.departure),arr=ms(j.legs[j.legs.length-1]?.arrival);
 if(!Number.isFinite(dep)||!Number.isFinite(arr)||arr<=dep)return false;
 const durationMinutes=(arr-dep)/60000,reasonableMinutes=Math.max(30,(direct/1000)*3);
 return durationMinutes>=3*reasonableMinutes&&durationMinutes-reasonableMinutes>=90;
}
// Couples de points dont la marche doit être calculée pour un trajet (accès et sortie) : sert à compter le coût réel
// en requêtes piétonnes, les trajets d'une même ligne partageant presque toujours les mêmes arrêts.
function walkPairs(j,task){
 const from=pt(task&&task.from),to=pt(task&&task.to),legs=j.legs||[],out=[];
 const k=(a,b)=>[a.lat,a.lon,b.lat,b.lon].map(v=>Math.round(v*1e4)).join(',');
 const add=(a,b)=>{const start=pt(a),end=pt(b);if(start&&end&&meters(start,end)>SAME_POINT_M)out.push(k(start,end));};
 add(from,legs[0]?.fromPoint);
 for(let i=1;i<legs.length;i++)if(!isFoot(legs[i-1])&&!isFoot(legs[i]))
  add(legs[i-1].toPoint,legs[i].fromPoint);
 add(legs.at(-1)?.toPoint,to);
 return [...new Set(out)];
}
function signature(j){
 return j.legs.filter(l=>!isFoot(l)).map(l=>{
  const g=l.gtfsRaw;
  if(g?.tripId&&g.network&&g.routeId&&g.serviceDate&&typeof g.from==='string'&&g.from&&typeof g.to==='string'&&g.to&&Number.isFinite(ms(l.departure))&&Number.isFinite(ms(l.arrival)))
   return JSON.stringify(['gtfs-course',g.network,g.routeId,g.tripId,g.serviceDate,g.from,g.to,ms(l.departure),ms(l.arrival)]);
  return [
  // Les deux flux Zenbus publient les mêmes départs de cette navette interstations.
  l.gtfsRaw?.routeId==='zenbus:Line:851340005:LOC'?'navette-tignes-val-disere':String(l.provider||'').replace(/\s+/g,'').toLowerCase(),
  String(l.line||'').replace(/\s+/g,'').toLowerCase(),
  scheduleLabel(l.from),scheduleLabel(l.to),
  l.fromPoint?.lat,l.fromPoint?.lon,l.toPoint?.lat,l.toPoint?.lon,
  Math.round(ms(l.departure)/60000),Math.round(ms(l.arrival)/60000)
 ].join('|');}).join(';');
}
function hasExactSchedule(raw){
 return !!(raw?.networkUrls?.length&&raw.routeId&&raw.from&&raw.to&&raw.serviceDate);
}
function mergeRideDetails(target,source){
 const rides=source.legs.filter(leg=>!isFoot(leg));
 const byRide=new Map(rides.map(leg=>[signature({legs:[leg]}),leg]));
 for(const leg of target.legs){
  if(isFoot(leg))continue;
  const other=byRide.get(signature({legs:[leg]}));
  if(other?.gtfsRaw&&(!leg.gtfsRaw||(!hasExactSchedule(leg.gtfsRaw)&&hasExactSchedule(other.gtfsRaw))))
   leg.gtfsRaw=other.gtfsRaw;
  if(!leg.terminus&&other?.terminus)leg.terminus=other.terminus;
 }
}
// Only compare known overlapping local/regional sources, and only when every
// transit leg has matching line, stop labels, exact times and nearby coordinates.
// Do not merge based on proximity alone or on partial segment overlap.
function overlappingBusFamily(l){
  const provider=scheduleLabel(l.provider);
  if(/mont en bus|sorg en bus/.test(provider))return 'paca-local';
  if(/zou proximite/.test(provider))return 'paca-regional';
  if(/uggo/.test(provider))return 'occitanie-local';
  if(/lio.*occitanie/.test(provider))return 'occitanie-regional';
  return '';
}
function overlappingBusKey(j){
 const rides=(j.legs||[]).filter(l=>!isFoot(l));
 if(!rides.some(l=>overlappingBusFamily(l)))return null;
 return JSON.stringify(rides.map(l=>[scheduleLabel(l.line),scheduleLabel(l.from),scheduleLabel(l.to),ms(l.departure),ms(l.arrival)]));
}
function overlappingBusJourney(a,b){
 const x=(a.legs||[]).filter(l=>!isFoot(l)),y=(b.legs||[]).filter(l=>!isFoot(l));
 if(!x.length||x.length!==y.length)return false;
 let overlap=false;
 for(let i=0;i<x.length;i++){
  const l=x[i],r=y[i],lf=overlappingBusFamily(l),rf=overlappingBusFamily(r);
  if(signature({legs:[l]})===signature({legs:[r]}))continue;
  if(!lf||!rf||lf===rf||lf.split('-')[0]!==rf.split('-')[0]||
   !['Bus','Car'].includes(l.mode)||!['Bus','Car'].includes(r.mode))return false;
  const line=scheduleLabel(l.line),from=scheduleLabel(l.from),to=scheduleLabel(l.to);
  if(!line||!from||!to||line!==scheduleLabel(r.line)||from!==scheduleLabel(r.from)||to!==scheduleLabel(r.to))return false;
  const dep=ms(l.departure),arr=ms(l.arrival);
  if(!Number.isFinite(dep)||!Number.isFinite(arr)||dep!==ms(r.departure)||arr!==ms(r.arrival))return false;
  const points=[pt(l.fromPoint),pt(r.fromPoint),pt(l.toPoint),pt(r.toPoint)];
  if(points.some(p=>!p)||meters(points[0],points[1])>50||meters(points[2],points[3])>50)return false;
  overlap=true;
 }
 return overlap;
}
function sameTransitSequence(a,b){
 const x=(a.legs||[]).filter(l=>!isFoot(l)),y=(b.legs||[]).filter(l=>!isFoot(l));
 if(!x.length||x.length!==y.length)return false;
 for(let i=0;i<x.length;i++){
  const l=x[i],r=y[i];
  if(!['Bus','Car'].includes(l.mode)||l.mode!==r.mode)return false;
  if(scheduleLabel(l.line)!==scheduleLabel(r.line)||!scheduleLabel(l.line))return false;
  if(scheduleLabel(l.from)!==scheduleLabel(r.from)||scheduleLabel(l.to)!==scheduleLabel(r.to))return false;
  if(ms(l.departure)!==ms(r.departure)||ms(l.arrival)!==ms(r.arrival))return false;
  const points=[pt(l.fromPoint),pt(r.fromPoint),pt(l.toPoint),pt(r.toPoint)];
  if(points.some(p=>!p)||meters(points[0],points[1])>50||meters(points[2],points[3])>50)return false;
 }
 return true;
}
function rank(items,task={},includeLongWalk=false){
 const seen=new Map(),overlapBuckets=new Map();
 for(const j of items){if(!j||j.durationMinutes===null)continue;
  // Ne pas fusionner toutes les marches sous une clé unique : les points
  // d'accès et les créneaux peuvent différer d'une proposition à l'autre.
  // Certains moteurs renvoient une marche pure sans positionner walkOnly.
  // Une signature de transports vide fusionnerait alors tous ces itinéraires.
  const walkingJourney=j.walkOnly||j.scooterOnly||j.legs?.length>0&&j.legs.every(l=>l.kind==='walk'||l.kind==='scooter');
  const k=walkingJourney?[
   (j.scooterOnly?'scooter':'walk'),String(j.legs?.[0]?.from||'').trim().toLowerCase(),
   String(j.legs?.[j.legs.length-1]?.to||'').trim().toLowerCase(),
   j.legs?.[0]?.fromPoint?.lat,j.legs?.[0]?.fromPoint?.lon,
   j.legs?.[j.legs.length-1]?.toPoint?.lat,j.legs?.[j.legs.length-1]?.toPoint?.lon,
   Math.round(ms(j.departure)/60000),Math.round(ms(j.arrival)/60000)
  ].join('|'):signature(j);
  const bucket=walkingJourney?null:overlappingBusKey(j);
  const keys=bucket?overlapBuckets.get(bucket):null;
  const alias=!seen.has(k)?(keys?[...keys].find(key=>overlappingBusJourney(seen.get(key),j)):undefined)??[...seen].find(([key,old])=>sameTransitSequence(old,j))?.[0]:undefined;
  const key=alias??k;
  const old=seen.get(key);
  if(!old){seen.set(key,j);if(bucket){if(!keys)overlapBuckets.set(bucket,new Set([key]));else keys.add(key);}continue;}
  // Fusion : garder la version la plus complète (marches, prix, temps réel) et cumuler les sources.
  // Comparer les critères dans l'ordre : un prix connu ne doit jamais
  // remplacer un doublon réalisable par une version non réalisable.
  const quality=x=>[Number(!!x.feasible),Number(!!x.scheduled),
   -((x.reasons||[]).length),Number(x.price?.status==='verified'||x.price?.status==='free')];
  const qj=quality(j),qo=quality(old);
  const firstDifference=qj.findIndex((v,i)=>v!==qo[i]);
  const better=firstDifference>=0&&qj[firstDifference]>qo[firstDifference]?j:old;
  seen.set(key,{...better,sources:[...new Set([...(old.sources||[]),...(j.sources||[])])]});
 }
 let all=[...seen.values()].filter(j=>!Array.isArray(j.reasons)||!((!task.afterMissedTransport&&j.reasons.includes('arrivée après l’heure de mission'))||j.reasons.includes('trajet hors plage de jour ou date de mission')||!includeLongWalk&&j.reasons.some(r=>String(r).startsWith('marche trop longue'))));
 // 21/11/2026 : un même véhicule réel (même ligne GTFS, même course, même date) ressort parfois de
 // plusieurs moteurs à la fois (trajet direct, correspondance même réseau, correspondance inter-réseaux),
 // chacun avec sa propre fiche — signature() les traite comme des itinéraires différents puisque la suite
 // du trajet diffère. Repéré avec le Y51 d'Albertville : la version « direct » et la version « correspondance
 // même réseau » du MÊME départ Y51 s'affichaient toutes les deux à côté de la version « correspondance Sibra »,
 // avec plusieurs kilomètres de marche en trop, alors qu'il s'agit du même choix (monter dans CE bus) en moins
 // bon. On ne garde, par course GTFS réellement empruntée en premier, que celle qui arrive le plus tôt (marche
 // totale la plus courte à égalité) ; les versions strictement moins bonnes du même véhicule disparaissent.
 // Le premier élément de j.legs est souvent une marche d'approche ajoutée par completeWalks() (de l'adresse
 // exacte jusqu'à l'arrêt) : c'est le premier véhicule (isFoot==false) qu'il faut identifier, pas legs[0].
 const boardingKey=j=>{
  const rides=(j.legs||[]).filter(l=>!isFoot(l));
  if(!rides.length)return null;
  const norm=v=>String(v||'').trim().toLowerCase();
  const ids=[];
  for(const [index,ride] of rides.entries()){
   const g=ride.gtfsRaw;
   const trip=g?.tripId,network=g?.network||ride.provider,date=g?.date||g?.serviceDate;
   if(!trip||!network||!date||!Number.isFinite(ms(ride.departure)))return null;
   // Compare the exact same vehicle sequence. Ignore only the final alighting stop/time:
   // alternatives on one bus/train course may differ solely by where the passenger gets off.
   ids.push([norm(network),String(trip),String(date),
    Math.floor(ms(ride.departure)/60000),
    norm(g?.from||ride.from)].join('|'));
  }
  return JSON.stringify(ids);
 };
 const byBoarding=new Map(),unboarded=[];
 const boardingQuality=j=>j.feasible?2:j.scheduled?1:0;
 for(const j of all){
  const k=boardingKey(j);
  if(!k){unboarded.push(j);continue;}
  const old=byBoarding.get(k);
  // Unknown or incomplete walking must never beat a measured walking distance.
  const measuredWalk=x=>x&&!x.computing&&Number.isFinite(x.walkMeters)&&x.walkMeters>=0&&!(x.legs||[]).some(l=>l.kind==='walk'&&!Number.isFinite(l.distanceMeters))&&!(x.missing||[]).some(r=>/marche.*(?:non calcul|en cours|sans dur)/i.test(r))?x.walkMeters:Infinity;
  const betterWalk=measuredWalk(j)<measuredWalk(old);
  const sameWalk=measuredWalk(j)===measuredWalk(old);
  const earlierArrival=ms(j.arrival)<ms(old?.arrival);
  if(!old||boardingQuality(j)>boardingQuality(old)||
     (boardingQuality(j)===boardingQuality(old)&&(betterWalk||(sameWalk&&earlierArrival)))){
   byBoarding.set(k,j);
  }
 }
 // Final exact itinerary deduplication, including candidates without complete GTFS identifiers.
 const exactJourneys=new Map();
 for(const j of [...byBoarding.values(),...unboarded]){
  const normalized=[];
  for(const l of j.legs||[]){
   const previous=normalized[normalized.length-1];
   const trip=l.gtfsRaw?.tripId, date=l.gtfsRaw?.serviceDate||l.gtfsRaw?.date;
   if(previous&&!isFoot(previous)&&!isFoot(l)&&trip&&date&&previous.gtfsRaw?.tripId===trip&&(previous.gtfsRaw?.serviceDate||previous.gtfsRaw?.date)===date&&previous.provider===l.provider&&previous.line===l.line&&previous.to===l.from&&ms(previous.arrival)<=ms(l.departure)){
    normalized[normalized.length-1]={...previous,to:l.to,toPoint:l.toPoint,arrival:l.arrival};
   }else normalized.push(l);
  }
  const key=JSON.stringify(normalized.map(l=>[l.kind,l.mode,l.provider,l.line,l.from,l.to,ms(l.departure),ms(l.arrival),pt(l.fromPoint),pt(l.toPoint),l.distanceMeters??null,l.gtfsRaw?.tripId||null,l.gtfsRaw?.serviceDate||l.gtfsRaw?.date||null]));
  const old=exactJourneys.get(key);
  if(!old||boardingQuality(j)>boardingQuality(old))exactJourneys.set(key,j);
 }
 all=[...exactJourneys.values()];
 // Drop a needless feeder transfer only when a later direct boarding of the
 // very same onward vehicle reaches the same destination with no extra walking.
 // 20/12/2026 (Laurent : « la recherche aller se fige encore » — mission Annemasse, 400 propositions
 // GTFS reçues) : ridesOf(j) (un .filter()) et course(l) (un JSON.stringify()) étaient recalculés à
 // chaque PAIRE (a,b) de ce filtre déjà en O(n²) — donc jusqu'à n² fois pour ridesOf/course au lieu de
 // n, avec allocation de tableau/chaîne à chaque appel. Avec ~400 trajets reçus (et rank() rappelé à
 // chaque mise à jour pendant que les résultats arrivent), ça représente des centaines de milliers
 // d'allocations sur le thread principal, sans jamais rendre la main : gel réel de l'écran pendant la
 // recherche, pas seulement un affichage lent. On précalcule ridesOf/course une seule fois par trajet
 // (Map), le filtre ne fait plus que des lectures ; aucun changement de résultat, seulement de coût.
 const ridesOfCache=new Map(),courseCache=new Map();
 const ridesOf=j=>{let v=ridesOfCache.get(j);if(!v){v=(j.legs||[]).filter(l=>!isFoot(l));ridesOfCache.set(j,v);}return v;};
 const course=l=>{if(courseCache.has(l))return courseCache.get(l);const g=l.gtfsRaw;const v=g?.tripId&&(g.date||g.serviceDate)?JSON.stringify([l.provider,g.tripId,g.date||g.serviceDate]):null;courseCache.set(l,v);return v;};
 all=all.filter(a=>!all.some(b=>{
  if(a===b||boardingQuality(b)<boardingQuality(a)||!Number.isFinite(a.walkMeters)||!Number.isFinite(b.walkMeters)||b.walkMeters>a.walkMeters||!(ms(b.departure)>ms(a.departure))||!(ms(b.arrival)<=ms(a.arrival)))return false;
  const ar=ridesOf(a),br=ridesOf(b);
  if(ar.length!==br.length+1||!br.length||ar[0].provider!==ar[1].provider||ar[0].line!==ar[1].line||ar[0].from!==br[0].from||ar[0].to!==ar[1].from)return false;
  return br.every((l,i)=>course(l)&&course(l)===course(ar[i+1])&&l.to===ar[i+1].to&&ms(l.arrival)===ms(ar[i+1].arrival)&&(i===0||l.from===ar[i+1].from))&&
   a.legs.at(-1)?.to===b.legs.at(-1)?.to&&
   !a.computing&&!b.computing&&
   (b.price?.status===a.price?.status)&&
   (!Number.isFinite(a.price?.amount)||Number.isFinite(b.price?.amount)&&b.price.amount<=a.price.amount);
 }));
 // Une arrivée des heures avant la prise en charge n'est pas un bon compromis.
 // Garder les alternatives possibles, mais privilégier celles proches de la marge cible.
 const target=ms(task.plannedArrivalDeadline||task.latestArrival),margin=marginFor(task);
 const arrivalGap=j=>Number.isFinite(target)&&Number.isFinite(ms(j.arrival))?
  Math.abs((target-ms(j.arrival))/60000-margin):0;
 const relevant=(a,b)=>arrivalGap(a)-arrivalGap(b);
 // Classement : les trajets exploitables (réalisables OU en horaire officiel programmé) passent avant les incomplets,
 // puis le critère (prix, compromis, durée) ; à égalité seulement, le réalisable passe devant le programmé.
 // Avant : tout réalisable passait devant tout programmé, si bien que « Plus rapide » pouvait désigner 30 min de
 // marche alors qu'un bus de 12 min existait (Lyon Part-Dieu → Bellecour, diagnostic réel du 14/11/2026). Le statut
 // affiché sur chaque carte reste celui du trajet : un horaire programmé n'est jamais présenté comme confirmé.
 const tier=j=>j.feasible||j.scheduled?1:0,confirmedFirst=(a,b)=>Number(b.feasible)-Number(a.feasible);
 const byFeasible=(a,b)=>tier(b)-tier(a);
 // « Plus rapide » départage uniquement sur la durée, puis la confirmation et la marche.
 // Un tarif EUR/CHF ne doit pas rendre ce tri non transitif.
 const fastest=[...all].sort((a,b)=>byFeasible(a,b)||a.durationMinutes-b.durationMinutes||
  confirmedFirst(a,b)||a.walkMeters-b.walkMeters)[0];
 // « Moins cher » ne doit jamais recommander un trajet impossible, même si son prix est connu.
 const priced=all.filter(j=>(j.feasible||j.scheduled)&&
  (j.price.status==='verified'||j.price.status==='free'));
 // Ne jamais comparer des montants EUR et CHF sans taux de change fiable.
 // Un trajet gratuit est comparable à toutes les devises ; sinon, « Moins cher »
 // n'est affiché que si les offres payantes ont la même devise unique.
 const currencies=[...new Set(priced.filter(j=>j.price.status!=='free').flatMap(j=>
  Object.keys(j.price.amounts||{}).filter(c=>j.price.amounts[c]>0)))];
 const comparable=currencies.length<=1&&priced.every(j=>j.price.status==='free'||
  Object.keys(j.price.amounts||{}).filter(c=>j.price.amounts[c]>0).length<=1);
 const cheapest=comparable?[...priced].sort((a,b)=>byFeasible(a,b)||
  priceSortKey(a.price)-priceSortKey(b.price)||confirmedFirst(a,b)||
  a.durationMinutes-b.durationMinutes)[0]:undefined;
 const score=j=>(fareCurrency(j.price)==='EUR'?Math.min(j.price.amounts.EUR||0,200):60)+j.durationMinutes/3+j.transfers*8+j.walkMeters/250+
  (j.slackMinutes===null?0:Math.max(0,30-j.slackMinutes));
 // Un trajet confirmé (réalisable) prime sur un simple horaire programmé ; la proximité de la marge ne départage qu'ensuite.
  // Priorité du convoyeur (17/11/2026) : partir et arriver le plus tôt possible. Le « meilleur compromis » est donc, parmi les trajets
  // exploitables (confirmés d'abord), celui qui arrive le plus tôt, puis part le plus tôt ; le prix et le confort ne départagent qu'ensuite.
  const compromise=[...all].sort((a,b)=>byFeasible(a,b)||confirmedFirst(a,b)||(ms(a.arrival)-ms(b.arrival))||(ms(a.departure)-ms(b.departure))||score(a)-score(b))[0];
 const picks=[];
 for(const [label,j] of [['Moins cher',cheapest],['Meilleur compromis',compromise],['Plus rapide',fastest]])
  if(j){const found=picks.find(p=>p.journey===j);if(found)found.labels.push(label);else picks.push({labels:[label],journey:j});}
 if(task.afterMissedTransport){
  const late=[...all].filter(j=>j.lateArrival).sort((a,b)=>Number(!!b.delayEligible)-Number(!!a.delayEligible)||
   ms(a.arrival)-ms(b.arrival)||a.durationMinutes-b.durationMinutes)[0];
  if(late&&!picks.some(p=>p.journey===late))
   picks.push({labels:[late.delayEligible?'Retard accepté sous justificatif':'Retard à vérifier'],journey:late});
 }
 // Une offre FlixBus/BlaBlaCar Bus ne doit pas disparaître derrière
 // « Autres propositions » uniquement parce qu'un TER est plus rapide.
 // Ne jamais promouvoir une course hors date, annulée ou non exploitable.
 // Preserve a dedicated regional rail/coach recommendation without changing price or speed awards.
 const regionalRail=j=>(j.legs||[]).some(l=>!isFoot(l)&&(l.mode==='Train'||(/^(Car|Bus)$/i.test(l.mode||'')&&/\b(?:SNCF|TER|LEX|Léman Express)\b/i.test([l.provider,l.line,l.gtfsRaw?.network].join(' ')))));
 const railBest=all.filter(j=>(j.feasible||j.scheduled)&&regionalRail(j)).sort((a,b)=>confirmedFirst(a,b)||relevant(a,b)||a.durationMinutes-b.durationMinutes)[0];
 if(railBest){const existing=picks.find(p=>p.journey===railBest);if(existing)existing.labels.push('Train / car TER');else picks.push({labels:['Train / car TER'],journey:railBest});}
 const coachOperators=[
  ['FlixBus',/flixbus/i],
  ['BlaBlaCar Bus',/blablacar\s*(?:bus|coach)|blablacarbus|ouibus/i]
 ];
 for(const [name,pattern] of coachOperators){
  const matches=all.filter(j=>(j.feasible||j.scheduled)&&
   (j.sources||[]).concat(j.source||'',j.legs.map(l=>l.provider||'')).some(x=>pattern.test(String(x))));
  // Parmi les cars exploitables, afficher d'abord le tarif total vérifié
  // le moins cher ; un tarif inconnu ne doit jamais être supposé avantageux.
  const verifiedCoach=j=>j.price?.status==='verified'||j.price?.status==='free';
  // Une comparaison paire à paire EUR/CHF n'est pas transitive. Si plusieurs
  // devises sont présentes, ne pas départager les cars sur leur montant.
  const coachCurrencies=new Set(matches.map(j=>fareCurrency(j.price)).filter(c=>c&&c!=='free'));
  const coachPricesComparable=coachCurrencies.size<=1&&matches.every(j=>
   !verifiedCoach(j)||fareCurrency(j.price)!==null);
  const best=[...matches].sort((a,b)=>byFeasible(a,b)||
   (coachPricesComparable?Number(verifiedCoach(b))-Number(verifiedCoach(a)):0)||
   (coachPricesComparable&&verifiedCoach(a)&&verifiedCoach(b)?compareFares(a.price,b.price):0)||
   relevant(a,b)||a.durationMinutes-b.durationMinutes||confirmedFirst(a,b))[0];
  if(!best)continue;
  const already=picks.find(p=>p.journey===best);
  if(already)already.labels.push(name);
  else picks.push({labels:[name],journey:best});
 }
 // Fenêtre horaire de la mission (prise en charge 11:00–12:30, livraison 14:00–16:00…) : en plus des trois meilleurs choix,
 // proposer un trajet qui arrive AVANT le début de la fenêtre et un autre qui arrive le plus tard possible dans la fenêtre
 // (retour : départ dès l'ouverture de la fenêtre, puis le plus tard dans la fenêtre), marge de sécurité comprise.
 if(Number.isFinite(task.windowStartMs)&&Number.isFinite(task.windowEndMs)&&(task.windowKind==='arrival'||task.windowKind==='departure')){
  // Jamais de « jusqu'à » au-delà de l'heure de fermeture du site (17:30 par défaut), quelle que soit la façon dont la fenêtre a été construite.
  const sp=parisDayParts(new Date(task.windowStartMs).toISOString());
  if(sp&&Number.isFinite(task.siteCloseMinutes)){const cap=task.windowStartMs+(task.siteCloseMinutes-sp.minute)*60000-(task.windowKind==='arrival'?marginFor(task)*60000:0);
   if(cap>task.windowStartMs&&cap<task.windowEndMs)task={...task,windowEndMs:cap};}
  const ok=all.filter(j=>j.feasible||j.scheduled),arr=task.windowKind==='arrival';
  const at=j=>ms(arr?j.arrival:j.departure);
  const first=ok.filter(j=>arr?at(j)<=task.windowStartMs:at(j)>=task.windowStartMs&&at(j)<=task.windowStartMs+45*60000).sort((x,y)=>arr?at(y)-at(x):at(x)-at(y))[0];
  const last=ok.filter(j=>at(j)<=task.windowEndMs&&at(j)>task.windowStartMs).sort((x,y)=>at(y)-at(x))[0];
  for(const [j,label] of [[first,arr?'Arrive avant '+clock(task.windowStartMs):'Départ dès '+clock(task.windowStartMs)],[last,arr?'Arrive jusqu’à '+clock(task.windowEndMs):'Départ jusqu’à '+clock(task.windowEndMs)]]){
   if(!j)continue;const already=picks.find(p=>p.journey===j);
   if(already){if(!already.labels.includes(label))already.labels.push(label);}else picks.push({labels:[label],journey:j});}
 }
 picks.sort((a,b)=>(tier(b.journey)-tier(a.journey))||(ms(a.journey.departure)-ms(b.journey.departure))||(ms(a.journey.arrival)-ms(b.journey.arrival)));   // les propositions mises en avant : la plus matinale en premier
 const others=all.filter(j=>!picks.some(p=>p.journey===j)).sort((a,b)=>byFeasible(a,b)||ms(a.departure)-ms(b.departure)||ms(a.arrival)-ms(b.arrival)||confirmedFirst(a,b));   // autres propositions : les plus matinales d'abord
 // 21/11/2026 (Laurent : "l'affichage bloque pendant la lecture et le défilement") : depuis que la recherche
 // de bus local couvre tout le territoire (et pas seulement Grenoble), une même fiche peut légitimement
 // trouver des dizaines de trajets différents. render() reconstruit TOUTE la liste à chaque mise à jour
 // réseau (plusieurs fois par seconde) — même les cartes repliées dans « Voir plus » étaient reconstruites
 // en entier. La cause principale (le calcul des correspondances sur le fil principal) est maintenant
 // déplacée dans le Web Worker ; ce plafond ne reste qu'un garde-fou technique très large, pas une limite
 // métier. ATTENTION : 40 coupait déjà les départs Y51 Albertville→Annecy de l'après-midi (le tri garde
 // les plus matinaux en premier), régression repérée et corrigée le jour même — ne jamais redescendre ce
 // chiffre sans compter d'abord les trajets réels d'une ligne dense sur une journée complète.
 // 21/11/2026 (Laurent : « Y51 après 13h01 s'affiche au début puis disparaît ») : une fois les correspondances
 // entre réseaux réellement opérationnelles (bug d'identifiant réseau corrigé le même jour), le nombre réel de
 // candidats pour UNE SEULE relation peut dépasser 300 sur une journée complète (une correspondance distincte
 // par paire de courses Y51 × Sibra effectivement enchaînable, pas des doublons). Le tri garde les plus
 // matinaux, donc tout dépassement de 300 coupait déjà l'après-midi en silence. Comme les cartes repliées
 // dans « Voir plus » ne sont construites qu'à l'ouverture (depuis le 21/11/2026), ce plafond ne coûte plus
 // rien en affichage : relevé à 1000, large marge au-dessus du cas réel observé.
 const MAX_OTHERS=1000,othersOverflow=Math.max(0,others.length-MAX_OTHERS);
 return {picks,others:others.slice(0,MAX_OTHERS),othersOverflow,total:all.length};
}

/* ---------- Requêtes par direction ---------- */
function inSwissArea(p){return !!p&&((p.lat>=SWISS_BOX.minLat&&p.lat<=SWISS_BOX.maxLat&&p.lon>=SWISS_BOX.minLon&&p.lon<=SWISS_BOX.maxLon&&
 // exclure la France au sud-ouest de Genève (hors frontière immédiate), sans écarter le Valais ni le Tessin
 !(p.lat<46.15&&p.lon<6.75&&meters(p,GENEVA)>30000))||meters(p,GENEVA)<=30000);}
function queryWindow(task){
 const margin=marginFor(task),deadline=ms(task.latestArrival),earliest=ms(task.earliestDeparture);
 // Une jonction impossible ne doit pas déclencher de recherche réseau inutile.
 if(Number.isFinite(deadline)&&Number.isFinite(earliest)&&earliest>deadline-margin*60000)return null;
 // Une prise en charge a une heure limite : chercher d'abord une arrivée avant la marge.
 // Le départ après une mission précédente reste contrôlé dans assess().
 if(Number.isFinite(deadline))return {when:new Date(deadline-margin*60000).toISOString(),arriveBy:true};
 if(Number.isFinite(earliest))return {when:new Date(earliest).toISOString(),arriveBy:false};
 return null;
}
function nearTransportBounds(point,bounds,radiusMeters){
 if(!point)return false;
 if(!Array.isArray(bounds)||bounds.length!==4||!bounds.every(Number.isFinite))return true;
 const [south,west,north,east]=bounds;
 if(south>north||west>east)return true;
 return meters(point,{
  lat:Math.min(north,Math.max(south,point.lat)),
  lon:Math.min(east,Math.max(west,point.lon))
 })<=radiusMeters;
}
// 31/12/2026 (Laurent : « BlaBlaCar doit normalement s'arrêter le 6 janvier […] ne met plus la recherche à partir de cette date ») :
// dernier jour recherché le 6/01/2027 (dernières courses publiées) ; rien pour les jours suivants.
const BLABLACAR_FIN=Date.parse('2027-01-07T00:00:00+01:00');
const blablacarArrete=quand=>(typeof quand==='number'?quand:Date.parse(quand))>=BLABLACAR_FIN;
function nationalResourceForTrip(resources,operator,from,to){
 if(!operator)return null;
 return Object.entries(resources||{}).find(([key,resource])=>resource?.url&&
  (resource.operator||key)===operator&&[from,to].every(point=>nearTransportBounds(point,resource.bounds,5000)))?.[1]||null;
}
// 21/11/2026 : audit systématique après le bug Y51/Albertville (bounds trop étroites qui désactivaient
// silencieusement tout un réseau pour une mission touchant son propre terminus). 13 réseaux avaient le même
// défaut (zone déclarée ne couvrant pas un bout réel de ligne, écart >8 km mesuré sur les arrêts réels du
// GTFS) : synchro, cars_isere, cars_haute_savoie, ondea, ginko_besancon, zoom_chalon, grandole_dole,
// altigo_briancon, fil_bleu_tours, lia_le_havre, trema_macon, cars_ain, cars_ardeche — bounds recalculées
// sur l'étendue réelle des arrêts (marge ~3 km). Les réseaux urbains « 5 métropoles / villes de France »
// ajoutés le 20/11 ont un écart résiduel de 10-12 % (quelques km, suburbs) jugé mineur, non corrigé ici.
const FLEX_GROUP_FEEDS={
 "84233": [
  "SETRAM Flex+ · Le Mans",
  [
   47.90204036,
   0.14085,
   48.045222,
   0.349941
  ]
 ],
 "81650": [
  "Corolis TAD · Beauvaisis",
  [
   49.3414635787,
   1.95086059672248,
   49.6341493388995,
   2.3316714593397
  ]
 ],
 "81645": [
  "AXO TAD · Creil",
  [
   49.21468,
   2.3743,
   49.29931,
   2.5101069
  ]
 ],
 "81649": [
  "HOPLÀ · Plaine d’Estrées",
  [
   49.31423,
   2.55444,
   49.472436,
   2.732774
  ]
 ],
 "81652": [
  "Le Bus TAD · Clermontois",
  [
   49.366244,
   2.400503,
   49.42996,
   2.53582
  ]
 ],
 "81648": [
  "Pass’Thelle Bus · Thelloise",
  [
   49.145375,
   2.0724,
   49.60459758151325,
   2.4587023
  ]
 ],
 "81651": [
  "Sablons Bus · Méru",
  [
   49.1639212,
   1.9474085799420777,
   49.36083603695357,
   2.3271964146056
  ]
 ],
 "83921": [
  "Le Libellule · Liancourtois",
  [
   49.287171,
   2.429664,
   49.353199,
   2.519206
  ]
 ]
};
const LOCAL_GTFS_NETWORKS=[
 ['zou-transdev-rail','ZOU ! Transdev Rail Sud Intermétropole','zou-transdev-rail.zip',[43.08,5.35,43.76,7.31]],
 ['eau-dolle-express','Eau d’Olle Express Allemond – Oz','eau-dolle-express.zip',[45.10,5.99,45.17,6.11]],
 ['grenoble-bastille','Téléphérique de la Bastille Grenoble','grenoble-bastille.zip',[45.18,5.71,45.21,5.74]],
 ['pays_de_gex','Pays de Gex (bus urbains)','pays-de-gex.zip',[46.08,5.80,46.45,6.20]],
 ["biscabus_biscarrosse","Biscabus Biscarrosse (saisonnier)","biscabus-biscarrosse.zip",[44.3,-1.32,44.52,-1.05]],
 ["sud_gironde_mobilites","Sud Gironde Mobilités","sud-gironde-mobilites.zip",[44.25,-0.75,44.75,0.11]],
 ['sillages-grasse','Sillages (Pays de Grasse, urbain)','sillages-grasse.zip',[43.50,6.35,43.92,7.08]],
 ['zou_proximite_sophia','ZOU ! Proximité (Nice, Sophia Antipolis, Grasse, Cannes)','zou-proximite-sophia.zip',[43.53,6.90,43.76,7.31]],
 ['zou_proximite_nice_menton','ZOU ! Proximité (Nice, Monaco, Menton)','zou-proximite-nice-menton.zip',[43.66,7.25,43.83,7.52]],
 ['zou_proximite_paillon','ZOU ! Proximité (Nice, Contes, L’Escarène, Lucéram et Peille)','zou-proximite-paillon.zip',[43.67,7.25,43.96,7.41]],
 ['zou_proximite_nice_vallees','ZOU ! Proximité (Nice, Valberg, Guillaumes, Entraunes)','zou-proximite-nice-vallees.zip',[43.64,6.72,44.21,7.24]],
 ['zou_proximite_forcalquier','ZOU ! Proximité (Avignon, Apt, Forcalquier, Manosque, Digne)','zou-proximite-forcalquier.zip',[43.80, 4.76, 44.56, 6.67]],
 ["transcove_carpentras","Trans’CoVe (Carpentras)","transcove-carpentras.zip",[43.94,4.85,44.25,5.35]],
 ["cmonbus_cavaillon","Cmonbus (Cavaillon)","cmonbus-cavaillon.zip",[43.76,4.99,43.94,5.22]],
 ["transagglo_manosque","Trans’Agglo (Manosque – DLVA)","transagglo-manosque.zip",[43.6,5.65,44.02,6.25]],
 ["tud_digne","TUD (Digne-les-Bains)","tud-digne.zip",[44.04,6.1,44.16,6.31]],
 ['vai-embrun','Vaï Embrun','vai-embrun.zip',[44.49,6.42,44.61,6.57]],
 ['tig-issoudun','TIG+R Issoudun','tig-issoudun.zip',[46.70,1.75,47.15,2.25]],
 ['cvl_chinon_ligne_a','CVL Mobilité Chinon — ligne A','cvl-chinon-ligne-a.zip',[47.05,0.05,47.40,0.40]],
 ['navettes-tignes-saisonnieres','Navettes saisonnières Tignes','navettes-saisonnieres-tignes.zip',[45.453125,6.898104,45.51044,6.965949]],
 ['navettes-val-disere-saisonnieres','Navettes saisonnières Val d’Isère','navettes-saisonnieres-val-d-isere.zip',[45.438095,6.927286,45.496105,7.011363]],
 ['alpe-huez-navettes-hiver','Navettes hivernales de l’Alpe d’Huez','navettes-hivernales-de-l-alpe-d-huez.zip',[45.081305,6.056527,45.096928,6.084444]],
 ['navettes-deux-alpes-hiver','Navettes hivernales des 2 Alpes','navettes-hivernales-des-2-alpes.zip',[44.984949,6.025029,45.062957,6.132293]],
 ['skibus-courchevel-hiver','Navettes hivernales Skibus Courchevel','navettes-hivernales-skibus-courchevel.zip',[45.395389,6.5714,45.4493,6.6604]],
 ['meribus-navette-saisonniere','Navette saisonnière Méribus','navette-saisonniere-meribus.zip',[45.370023,6.5489727,45.442997,6.5830958]],
 ['navettes-giffre','Navettes du Giffre','navettes-du-giffre.zip',[46.005558,6.5827954,46.128735,6.77552992]],
 ['aix-lebus','Aix lebus','aix-lebus.zip',[43.458922,5.305544,43.61202702,5.54281627]],
 ['aix-lecar','Aix lecar','aix-lecar.zip',[43.304193,4.995719,43.7309665,5.776785]],
 ['metropole-lecar','Métropole lecar (Cartreize interurbain)','metropole-lecar.zip',[43.173761,4.979472,43.63990304,5.72786434]],
 ['allauch','Allauch','allauch.zip',[43.318827,5.42426138,43.36409604,5.4964954]],
 ['envia-metropole','Envia (Arles et environs)','envia.zip',[43.38727,4.365837,43.865587,4.824023]],
 ['ler-zou','LER ! ZOU','ler-zou.zip',[43.12722988,4.80777005,44.88930988,7.25915004]],
 ['cassis-carnoux-roquefort','Cassis, Carnoux et Roquefort','cassis-carnoux-roquefort.zip',[43.173761,5.513056,43.285463,5.62389]],
 ['cote-bleue','Réseau Côte Bleue','cote-bleue.zip',[43.328075,4.93916556,43.4980238,5.372059]],
 ['est-etang','Réseau Est Étang','est-etang.zip',[43.36959891,5.116759,43.58464908,5.37467]],
 ['gemenos','Réseau de Gémenos','gemenos.zip',[43.274464,5.608219,43.313573,5.637119]],
 ['la-ciotat','Réseau de La Ciotat','la-ciotat.zip',[43.167573,5.587845,43.223386,5.656559]],
 ['ouest-etang','Réseau Ouest Étang','ouest-etang.zip',[43.33043136,4.79286783,43.6977422,5.441438]],
 ['aura-3cma','Réseau urbain 3CMA','reseau-urbain-3cma.zip',[45.24651,6.317124,45.320719,6.411706]],
 ['aura-arvi','Réseau urbain ARVI','reseau-urbain-arvi.zip',[46.005661,6.503623,46.089092,6.691521]],
 ['aura-lva','Réseau urbain L’va','reseau-urbain-l-va.zip',[45.406183,4.600544,45.671946,5.478672]],
 ['aura-montbus','Réseau urbain Mont’bus','reseau-urbain-mont-bus.zip',[45.49717,6.043339,45.507473,6.074724]],
 ['aura-montenbus','Réseau urbain Mont’en Bus','reseau-urbain-mont-en-bus.zip',[44.014018,4.96489088,44.038584,5.0067884]],
 ['aura-pays-ecrins','Réseau urbain Pays des Écrins','reseau-urbain-pays-des-ecrins.zip',[44.724626,6.47964226002,44.8763286131,6.595113]],
 ['reseau-urbain-l-agglo-en-bus','L’Agglo en Bus — Gap','reseau-urbain-l-agglo-en-bus.zip',[44.48420346,6.031117,44.58155,6.121213]],
 ['reseau-urbain-cmonbus','Cmonbus — Cavaillon','reseau-urbain-cmonbus.zip',[43.816224,5.006284,43.882607,5.105504]],
 ['reseau-urbain-et-interurbain-trans-agglo',"Trans'Agglo — Manosque et Haute-Provence",'reseau-urbain-et-interurbain-trans-agglo.zip',[43.699911,5.694571,43.972707,6.128675]],
 ['reseau-urbain-orizo','Orizo — Avignon et Grand Avignon','reseau-urbain-orizo.zip',[43.88605,4.666373,44.052708,5.029943]],
 ['reseau-urbain-sorg-en-bus',"Sorg'en Bus — Sorgues",'reseau-urbain-sorg-en-bus.zip',[43.986535,4.8589826,44.023218,4.8980677]],
 ['reseau-urbain-trans-cove',"Trans'CoVe — Carpentras et Comtat Venaissin",'reseau-urbain-trans-cove.zip',[43.977947,4.967773,44.2152084,5.2419269]],
 ['reseau-urbain-uggo','UGGO — Bagnols-sur-Cèze','reseau-urbain-uggo.zip',[43.973928,4.4163322,44.379641,4.7553527]],
 ['reseau-urbain-fablio','Fablio — Château-Thierry','reseau-urbain-fablio.zip',[49.00593488,3.34852192,49.10809893,3.45037376]],
 ['reseau-urbain-passthelle-bus','PassThelle Bus — Pays de Thelle','reseau-urbain-passthelle-bus.zip',[49.149086,2.229656,49.233725,2.303546]],
 ['reseau-urbain-sablons-bus','Sablons Bus — Pays des Sablons','reseau-urbain-sablons-bus.zip',[49.201989,2.02918,49.263239,2.143967]],
 ['reseau-urbain-axo','AXO — Senlis et environs','reseau-urbain-axo.zip',[49.1883139,2.3707988,49.2911381,2.5046641]],
 ['reseau-urbain-tus','TUS — Soissons','reseau-urbain-tus.zip',[49.3410054,3.2921582,49.4082706,3.4352258]],
 ['reseau-urbain-linead','Linead — Dreux et environs','reseau-urbain-linead.zip',[48.52581,0.9005,48.933815,1.555579]],
 ['paca-lignes-azur','Lignes d’Azur','lignes-d-azur.zip',[43.651165,6.866431,44.28372,7.382698]],
 ['paca-monaco-bus','Compagnie des Autobus de Monaco','reseau-urbain-compagnie-d-autobus-de-monaco.zip',[43.726546,7.410849,43.75188,7.438602]],
 ['aura-chamonix','Chamonix Mobilité','reseau-urbain-chamonix.zip',[45.886634,6.75602,46.049325,6.946672]],
 ['reseaux-urbains-star-t',"STAR'T — Thonon Agglomération",'reseaux-urbains-star-t.zip',[46.1832664,6.2427479,46.3992705,6.5795008]],
 ['reseau-urbain-alesy','Alésy — Alès Agglomération','reseau-urbain-alesy.zip',[43.910552,3.826701068,44.4008504,4.3545786]],
 ['reseau-urbain-mio','Mio — Millau Grands Causses','reseau-urbain-mio.zip',[44.075374,3.04281,44.118436,3.083259]],
 ['reseau-urbain-libellus','Libellus — Castres-Mazamet','reseau-urbain-libellus.zip',[43.483413,2.185479,43.63264,2.4054]],
 ['reseau-urbain-monrezo','MonRéZO — Le Creusot Montceau','reseau-urbain-monrezo.zip',[46.641366,4.28913,46.810219,4.498566]],
 ['reseau-urbain-zoom','Zoom — Chalon-sur-Saône','reseau-urbain-zoom.zip',[46.654786,4.633575,46.955736,4.9936]],
 ['reseau-urbain-moova','moova — Vesoul et agglomération','reseau-urbain-moova.zip',[47.523861,6.034618,47.669773,6.240636]],
 ['optymo-urbain','Optymo — réseau urbain de Belfort','optymo-urbain.zip',[47.55593,6.78879,47.69445,6.898181]],
 ['optymo-suburbain','Optymo — réseau suburbain du Territoire de Belfort','optymo-suburbain.zip',[47.445607,6.77158,47.78289,7.117168]],
 ['reseau-urbain-tub','TUB — Bar-le-Duc et Meuse','reseau-urbain-tub.zip',[48.6274149,5.0260291,48.8374602,5.3871771]],
 ['reseau-urbain-le-sit','Le SIT — bassin de Toul','reseau-urbain-le-sit.zip',[48.721591270599994,6.0429044,48.8020309,6.2340869]],
 ['reseau-urbain-ticea','Ticéa — Vitry-le-François','reseau-urbain-ticea.zip',[48.4933279,4.8660971,48.6560669,4.9900686]],
 ['reseau-urbain-t-mm',"T’MM — Toul et Moselle",'reseau-urbain-t-mm.zip',[48.5336218,6.0308479,48.6492078,6.205192]],
 ['reseau-urbain-sylvia','Sylvia — Vosges','reseau-urbain-sylvia.zip',[48.1194459,6.7779885,48.5117879,7.152643]],
 ['reseau-urbain-transavold','Transavold — Saint-Avold et environs','reseau-urbain-transavold.zip',[48.9233282,6.58078,49.1689102,6.7849389]],
 ['paca-sud-sainte-baume','Sud Sainte Baume','reseau-urbain-sud-sainte-baume.zip',[43.11629443571,5.68404,43.298198,5.88377]],
 ['paca-ozcar','OZ’CAR','reseau-urbain-oz-car.zip',[43.297674,6.18154,43.450946,6.342521]],
 ['paca-mouvenbus','Mouv’enbus','reseau-urbain-mouv-enbus.zip',[43.280934,5.71157,43.526704,6.243108]],
 ['aura-tcap','T’CAP','reseau-urbain-et-scolaire-t-cap.zip',[44.694342,4.5391982,44.8323,4.80923]],
 ['paca-topaz','ToPAZ — Terre de Provence','reseau-urbain-et-scolaire-topaz.zip',[43.7888623,4.7422923,43.9081409,5.0327139]],
 ['paca-taco','Le TACO','reseau-urbain-le-taco.zip',[43.346696,6.29548,43.401677,6.346957]],
 ['rail-trenitalia-france','Trenitalia France','reseau-national-trenitalia-france.zip',[43.303283,2.37361111,48.84472222,9.205479]],
 ['zou-intermetropole','ZOU ! Intermétropole','zou-intermetropole.zip',[43.12836837768555,5.380406856536865,43.70455551147461,7.261903762817383]],
 ['rail-cff','CFF','cff.zip',[46.10583,6.125174,46.53704,7.07911]],
 ['rail-tmr','TMR SA','tmr-sa.zip',[46.032498,6.932669,46.130414,7.07911]],
 ['paca-palm-tad','Palm à la demande (TAD)','palm-a-la-demande.zip',[43.57579365364598,6.9648706912994385,43.62410732247899,7.0571680590032235]],
 ['national-ilevia-lille','ilévia Métropole Européenne de Lille','reseau-urbain-ilevia.zip',[50.510731,2.800832,50.788235,3.273467]],
 ['aura-cars-puy-de-dome','Cars Région Puy-de-Dôme (63)','reseau-interurbain-puy-de-dome-63.zip',[45.213552,2.307976,46.338699,4.065991]],
 ['reseau-urbain-aleo','Aléo — Moulins Communauté (source directe)','reseau-urbain-aleo.zip',[46.5062,3.28514231,46.6358,3.44591975]],
 ['reseau-urbain-maelis','Maelis — Montluçon Communauté (source directe)','reseau-urbain-maelis.zip',[46.16450016,2.5068403,46.404847,2.72476253]],
 ['grand-est-fluo-moselle','Fluo Grand Est Moselle (57)','reseau-interurbain-fluo-grand-est-moselle-57.zip',[48.5556549,5.7692282,49.5135682,7.61332]],
 ['bretagne-lila-presquile','Lila Presqu’île — réseau urbain et scolaire','reseau-urbain-et-scolaire-lila-presqu-ile.zip',[47.255,-2.522,47.492,-2.235]],
 ['bretagne-dinamo-dinan','Dinamo — réseau urbain de Dinan','reseau-urbain-dinamo.zip',[48.334,-2.266,48.597,-2.004]],
 ['bretagne-obc-oust-broceliande','OBC — Oust à Brocéliande Communauté','reseau-urbain-obc.zip',[47.904,-2.386,47.93,-2.12]],
 ['bretagne-red-redon','RED — réseau urbain de Redon','reseau-urbain-red.zip',[47.631,-2.164,47.684,-2.009]],
 ['pdl-cbus-chateaubriant','C’Bus — Châteaubriant-Derval','transport-urbain-c-bus.zip',[47.703,-1.394,47.738,-1.362]],
 ['bretagne-voyages-cave','Voyages CAVE — réseau local','voyages-cave.zip',[47.516,-1.944,47.699,-1.732]],
 ['reseau-urbain-qub','QUB — Quimper Bretagne Occidentale','reseau-urbain-qub.zip',[47.910764,-4.229707,48.151912,-3.869734]],
 ['reseau-urbain-tbk','TBK — Quimperlé Communauté','reseau-urbain-tbk.zip',[47.76648,-3.805557,48.086078,-3.332212]],
 ['reseau-urbain-glazgo','Glazgo — Auray Quiberon Terre Atlantique','reseau-urbain-glazgo.zip',[47.660061,-3.02625,47.689668,-2.959164]],
 ['reseau-urbain-pondibus','PondiBUS — Pontivy Communauté','reseau-urbain-pondibus.zip',[48.037738,-2.986288,48.087405,-2.886475]],
 ['reseau-urbain-distribus','Distribus — Lamballe Terre et Mer','reseau-urbain-distribus.zip',[48.453294,-2.562996,48.636547,-2.436293]],
 ['reseau-urbain-mat','MAT — Saint-Malo Agglomération','reseau-urbain-mat.zip',[48.486236,-2.02638,48.705359,-1.795744]],
 ['reseau-urbain-surf','SURF — Fougères Agglomération','reseau-urbain-surf.zip',[48.319667,-1.234321,48.37095,-1.147296]],
 ['reseau-urbain-nemus','Némus — Flers Agglo','reseau-urbain-nemus.zip',[48.726472,-0.604081,48.7776,-0.54182]],
 ['reseau-urbain-yole','Yolé — Challans Gois Communauté','reseau-urbain-yole.zip',[46.82566,-1.9061521051,46.866288,-1.8453583333333334]],
 ['reseau-urbain-pybus','Pybus — Parthenay-Gâtine','reseau-urbain-pybus.zip',[46.636911,-0.264035,46.654995,-0.21674]],
 ['reseau-urbain-t-bus',"T’Bus — Thouarsais",'reseau-urbain-t-bus.zip',[46.972778,-0.244927,47.004349,-0.173143]],
 ['reseau-urbain-hilagobus-et-gillobus','Hilagobus et Gillobus — Vendée','reseau-urbain-hilagobus-et-gillobus.zip',[46.68261291,-1.97824908,46.77199,-1.90953]],
 ['aleop-ter','Aléop TER — services ferroviaires régionaux','aleop-ter.zip',[47.1972,-2.50734,47.99587456,1.904242]],
 ['cvl-mobilite','CVL Mobilité — Chinon et environs','reseau-urbain-cvl-mobilite.zip',[47.163436,0.156412,47.28484,0.291587]],
 ['bretagne-linevia-guer','LINEVIA Guer','linevia-guer.zip',[47.651,-2.116,47.734,-2.077]],
 ['pdl-linevia-savenay','LINEVIA Savenay','linevia-savenay.zip',[47.527,-2.06,47.675,-1.737]],
 ['bretagne-maury-56','MAURY Morbihan (56)','maury-56.zip',[47.591,-2.269,47.727,-2.102]],
 ['pdl-maury-44','MAURY Loire-Atlantique (44)','maury44.zip',[47.519,-2.077,47.655,-1.856]],
 ['pdl-nor-et-via','NOR et VIA','nor-et-via.zip',[47.594,-1.888,47.736,-1.794]],
 ['bretagne-orain','ORAIN','orain.zip',[47.674,-2.098,47.843,-1.86]],
 ['normandie-lbus-lisieux','L’Bus Lisieux','reseau-urbain-l-bus.zip',[49.073,0.579,49.103,0.612]],
 ['pdl-maybus-mayenne','May’bus Mayenne','reseau-urbain-may-bus.zip',[48.288,-0.638,48.313,-0.596]],
 ['bretagne-vitobus-vitre','Vitobus Vitré','reseau-urbain-vitobus.zip',[47.926,-1.403,48.225,-1.066]],
 ['normandie-tiva','TIVA','reseau-urbain-tiva.zip',[48.83,-0.898,48.863,-0.863]],
 // 24/12/2026 : reconciliation carte/annotations — complément TAD zonal du réseau TIVA (données réelles jusqu'au 31/08/2029).
 ['tad-reseau-tiva','TAD réseau Tiva (zone élargie)','tad-reseau-tiva.zip',[48.836,-1.049,49.012,-0.541]],
 ["hdf-oise-valois", "Oise Valois · Crépy, Roissypôle, Senlis et Nanteuil", "hdf-oise-valois.zip", [49.0106834, 2.5594373, 49.2425806, 2.9150314]],
 ['hdf-interurbain-oise','Réseau interurbain et scolaire de l’Oise (60)','reseau-interurbain-et-scolaire-oise-60.zip',[49.196,1.737,49.698,2.387]],
 ['hdf-scolaire-somme','Réseau scolaire de la Somme (80)','reseau-scolaire-de-la-somme-80.zip',[49.676,1.518,50.312,3.074]],
 ['hdf-ametis-amiens','Ametis Amiens Métropole','reseau-urbain-ametis.zip',[49.835,2.22,49.943,2.398]],
 ['hdf-corolis-beauvais','Corolis Beauvais','reseau-urbain-corolis.zip',[49.412,2.057,49.453,2.115]],
 ["reseau-urbain-le-bus","Le Bus du Clermontois","reseau-urbain-le-bus.zip",[49.311383,2.320981,49.39839,2.50993]],
 ["reseau-urbain-lib-bus","Lib’Bus du Pays Noyonnais","reseau-urbain-lib-bus.zip",[49.569731,2.977404,49.598962,3.026391]],
 ["reseau-urbain-mobi","Mobi du Pays de Valois","reseau-urbain-mobi.zip",[49.2229196,2.8726648,49.2376625,2.9150975]],
 ["hdf-tohm-regulier","TOHM Oise et Halatte","hdf-tohm-regulier.zip",[49.2556323,2.497462,49.3468199,2.6799908]],
 ["reseau-urbain-et-tad-zonal-libellule","Le Libellule du Liancourtois","reseau-urbain-et-tad-zonal-libellule.zip",[49.3187412,2.4357018,49.3545717,2.4966276]],
 ["reseau-urbain-hopla","HOPLÀ Plaine d’Estrées","reseau-urbain-hopla.zip",[49.3142497,2.642068,49.4378438,2.7220666]],
 ["reseau-urbain-neobus","Néobus Ouest Vosgien","reseau-urbain-neobus.zip",[48.346555,5.68161,48.370027,5.711167]],
 ["reseau-urbain-parc-d-activites-du-val-drouette","Parc du Val Drouette","reseau-urbain-parc-d-activites-du-val-drouette.zip",[48.592927,1.6814393,48.604752,1.6929245]],
 ["reseau-urbain-tul","TUL Laon","reseau-urbain-tul.zip",[49.544747,3.584078,49.593508,3.65777]],
 ["reseau-urbain-villeo-retzeo","VilléO Retzéo","reseau-urbain-villeo-retzeo.zip",[49.175477,3.074476,49.262983,3.12909]],
 ["hdf-lyneo-regulier","Lynéo Chauny Tergnier","hdf-lyneo-regulier.zip",[49.5690385,3.117612626,49.70362931,3.493611136]],
 ["hdf-tuc-regulier","TUC Cambrai","hdf-tuc-regulier.zip",[50.0326,3.0083783,50.2588,3.40598]],
 ["hdf-marineo-regulier","Marinéo Boulonnais","hdf-marineo-regulier.zip",[50.58513,1.57011,50.784473,1.737789]],
 ["hdf-stibus-regulier","Stibus Maubeuge","hdf-stibus-regulier.zip",[50.151214,3.763718,50.340373,4.181621]],
 ["reseau-paco","PACO autocars","reseau-paco.zip",[43.127938,-1.6699065,51.031716,7.2098454]],
 ["navettes-bagneres-de-bigorre-la-mongie","Skibus Bagnères-de-Bigorre – La Mongie","navettes-bagneres-de-bigorre-la-mongie.zip",[42.909835,0.148157,43.068908,0.227316]],
 ["reseau-mobilifees","Mobilifées Roche aux Fées","reseau-mobilifees.zip",[47.82026423377548,-1.538338253394118,47.97502087346166,-1.2233189331739092]],
 ["navettes-aeroport-de-lille","Navette aéroport de Lille","navettes-aeroport-de-lille.zip",[50.572038,3.070969,50.637528,3.10594]],
 ["cars-perdigeon","Cars Perdigeon Somme","cars-perdigeon.zip",[49.6713,2.644686,50.176501,3.240856]],
 ["mixte-cap-oiseau-bleu","CAP Oiseau Bleu 732","mixte-cap-oiseau-bleu.zip",[50.052928,1.375695,50.102227,1.824552]],
 ["oiseau-bleu","Oiseau Bleu 715","oiseau-bleu.zip",[50.104489,1.840735,50.26588,2.062561]],
 ["taquet-ratpdev","Taquet Somme","taquet-ratpdev.zip",[49.658337,1.754644,50.121347,2.32515]],
 ["voyages-dumont","Voyages Dumont Somme","voyages-dumont.zip",[50.102227,1.554299,50.404663,2.04231]],
 ["aura-rubis-cv","Rubis Bourg-en-Bresse Centre-ville","aura-rubis-cv.zip",[46.199744,5.215655,46.20751,5.227977]],
 ["hdf-ca2bm-regulier","CA2BM Étaples Berck","hdf-ca2bm-regulier.zip",[50.398701,1.56201,50.52622,1.76847]],
 ["hdf-tic-cars","TIC Compiègne interurbain","hdf-tic-cars.zip",[49.259934,2.71893,49.45354,2.93163]],
 ["hdf-corolis-cars","Corolis Beauvais interurbain","hdf-corolis-cars.zip",[49.340329,1.952699,49.60839,2.33168]],
 ['hdf-airemob-oise','Aire’MOB — Oise','reseau-urbain-et-interurbain-airemob.zip',[49.139,2.379,49.199,2.485]],
 ['hdf-interurbain-aisne','Cars Région Hauts-de-France — Aisne (02)','reseau-interurbain-aisne-02.zip',[49.005,3.116,49.994,4.047]],
 ['hdf-scolaire-aisne','Réseau scolaire de l’Aisne (02)','reseau-scolaire-de-l-aisne-02.zip',[48.974,3.117,50.02,4.134]],
 ['hdf-nord-pevele','Cars du Nord · Pévèle','hdf-nord-pevele.zip',[50.325,2.866,50.651,3.444]],
 ['hdf-nord-cambresis','Cars du Nord · Cambrésis','hdf-nord-cambresis.zip',[50.028,3.021,50.379,3.548]],
 ['hdf-nord-avesnois','Cars du Nord · Avesnois','hdf-nord-avesnois.zip',[49.984,3.496,50.365,4.201]],
 ['hdf-mouveo-saint-omer','Mouvéo Saint-Omer','hdf-mouveo-saint-omer.zip',[50.607,2.208,50.77,2.489]],
 ['hdf-interurbain-nord','Réseau interurbain et scolaire du Nord (59)','reseau-interurbain-et-scolaire-nord-59.zip',[50.584,2.125,51.027,2.866]],
 ['hdf-interurbain-pas-de-calais','Réseau interurbain du Pas-de-Calais (62)','reseau-interurbain-pas-de-calais-62.zip',[50.102,1.614,50.948,3.084]],
 ['fluo-grand-est-haut-rhin','Fluo Grand Est Haut-Rhin (68)','reseau-interurbain-fluo-grand-est-haut-rhin-68.zip',[47.503,6.979,48.205,7.544]],
 ['grand-est-cabus','CABUS (Forbach et environs)','reseau-urbain-cabus.zip',[48.977,6.909,49.152,7.175]],
 ['grand-est-elsa','ELSA (Sélestat)','reseau-urbain-elsa.zip',[48.23,7.189,48.304,7.539]],
 ['grand-est-evolity','évolitY (Pays de Montbéliard)','reseau-urbain-evolity.zip',[47.433,6.738,47.538,6.913]],

 ['fluo-grand-est-ardennes','Fluo Grand Est Ardennes (08)','reseau-interurbain-fluo-grand-est-ardennes-08.zip',[49.305,4.128,50.01,5.195]],
 ['fluo-grand-est-marne','Fluo Grand Est Marne (51)','reseau-interurbain-fluo-grand-est-marne-51.zip',[48.545,3.688,49.133,5.003]],
 ['fluo-grand-est-meurthe-moselle','Fluo Grand Est Meurthe-et-Moselle (54)','reseau-interurbain-fluo-grand-est-meurthe-et-moselle-5.zip',[48.408,5.6,49.476,6.88]],
 ['fluo-grand-est-bas-rhin','Fluo Grand Est Bas-Rhin (67)','reseau-interurbain-fluo-grand-est-bas-rhin-67.zip',[48.26,7.213,48.901,7.979]],
 ['fluo-grand-est-aube','Fluo Grand Est Aube (10)','reseau-interurbain-fluo-grand-est-aube-10.zip',[47.98,3.502,48.556,4.788]],
 ['fluo-grand-est-haute-marne','Fluo Grand Est Haute-Marne (52)','reseau-interurbain-fluo-grand-est-haute-marne-52.zip',[47.679,4.848,48.472,5.707]],
 ['fluo-grand-est-meuse','Fluo Grand Est Meuse (55)','reseau-interurbain-fluo-grand-est-meuse-55.zip',[48.539,4.983,49.519,5.736]],
 ['fluo-grand-est-vosges','Fluo Grand Est Vosges (88)','reseau-interurbain-fluo-grand-est-vosges-88.zip',[47.899,5.61,48.407,6.951]],
 ['bfc-mobigo-interurbain','Mobigo interurbain Bourgogne–Franche-Comté','reseau-interurbain-mobigo.zip',[46.426,4.022,47.022,5.241]],
 ['bfc-divia-dijon','DiviaMobilités Dijon','reseau-urbain-diviamobilites.zip',[47.27,4.989,47.356,5.13]],
 ['bfc-ginko-besancon','Ginko Besançon','reseau-urbain-ginko.zip',[47.165,5.844,47.321,6.15]],
 ['bfc-grand-dole','Grand Dole Mobilités','reseau-urbain-grandole-mobilites.zip',[47.023,5.368,47.18,5.586]],
 ['montelibus-local','Montélibus réseau urbain','montelibus.zip',[44.457462,4.707446,44.663404,5.008778]],
 ['cars-region-savoie-tourisme','Cars Région Savoie — lignes touristiques','reseau-interurbain-savoie-73.zip',[45.146123,6.218082,45.6296073,7.052573]],
 ['zou-scolaire-paca','ZOU ! réseau scolaire','reseau-scolaire-interurbain-zou.zip',[43.09788,4.61792,44.88758,7.41621]],
 ['zou-ter-express','ZOU ! TER Express','zou-ter.zip',[42.424701,2.867807,46.302572,7.610233]],
 ['cars-region-loire-l19-l32','Cars Région Loire — lignes 19 et 32','cars-region-loire-lignes-19-et-32.zip',[45.42458594,4.039980491,45.612294,4.281408333333333]],
 // 24/12/2026 : U Vagabondu retiré (voir transport-coverage.js) — fichier jamais produit par le pipeline
 // (source PAN cassée : trips.txt absent/illisible, et validité déclarée expirée depuis le 30/09/2026) ;
 // le laisser câblé pointait vers un fichier inexistant dans l'index de recherche en production.
 ['a-citadina','A Citadina Porto-Vecchio','a-citadina.zip',[41.45,9.12,41.72,9.42]],
 ['a-berlina','A Berlina','a-berlina.zip',[41.30,8.85,41.85,9.45]],
 ['a-balanina','A Balanina','a-balanina.zip',[42.40,8.75,42.70,9.20]],
 ['via-strada-corse','Via Strada Corse','via-strada-corse.zip',[41.30,8.48,43.04,9.60]],
 ['via-bastia','Via Bastia','via-bastia.zip',[42.55,9.30,42.85,9.50]],
 ['muvistrada-ajaccio','Muvistrada Ajaccio','muvistrada-ajaccio.zip',[41.85,8.58,42.05,8.95]],
 ['totoom-occitanie','TOTOOM','totoom-occitanie.zip',[43.38,3.66,43.71,4.23]],
 ['transpor-pays-or','Transp’Or (Pays de l’Or)','transpor-pays-or.zip',[43.49,3.87,43.69,4.15]],
 ['capbus-agde','CapBus (Agde)','capbus-agde.zip',[43.26,3.39,43.48,3.54]],
 ['ole-lunel','Olé (Lunel Agglo)','ole-lunel.zip',[43.62,3.99,43.82,4.2]],
 ['remi36_433','Rémi 36 · 433 Poitiers – Le Blanc – Châteauroux','remi36-433.zip',[46.52,0.28,46.86,1.75]],
 ['remi36_800','Rémi 36 · 800 Tours – Loches – Châteauroux','remi36-800-trousseau.zip',[46.75,0.64,47.44,1.76]],
 ['remi36_abfiq','Rémi 36 · lignes A, B, F, I et Q','remi36-abfiq.zip',[46.39,0.90,47.30,2.38]],
 ['remi18_regular','Rémi 18 · lignes 100, 105, 110, 120, 145, 160, 190 et 235','remi18-regular.zip',[46.50,1.76,47.61,3.07]],
 ['remi18_150_185','Rémi 18 · lignes 150 et 185','remi18-150-185.zip',[46.52,2.01,47.27,2.56]],
 ['remi36_vs','Rémi 36 · lignes V et S','remi36-v-s.zip',[46.76,1.30,47.16,2.44]],
 ['remi36_u','Rémi 36 · U Vierzon – Issoudun','remi36-u.zip',[46.90,1.95,47.26,2.15]],
 ['tac','TAC Annemasse','tac-annemasse.zip',[46.1,5.98,46.27,6.42]],
 // 28/11/2026 : TPG n'avait aucun flux horaires câblé (seul transport.opendata.ch en direct), d'où le
 // bouton « Tous les horaires » toujours indisponible pour les trajets suisses/transfrontaliers. Flux
 // extrait de l'horaire officiel suisse, agence TPG (scripts/build_regional_gtfs.py, entrée 'tpg-geneve').
 // 29/11/2026 : même flux élargi à l'agence Alpbus Fournier (ligne 272 Annecy↔Genève, commercialisée
 // « en partenariat avec tpg ») — bounds étendues au sud jusqu'à Annecy pour couvrir tout son tracé.
 // 12/12/2026 (Laurent, urgent : timeouts répétés de « Correspondances entre réseaux » sur ce flux à
 // 5,93 Mo, de loin le plus gros pertinent pour la Haute-Savoie — tout le réseau urbain TPG zone 10
 // alors qu'une correspondance locale (Cluses/Scionzier...) n'a quasiment jamais besoin que de la seule
 // ligne Alpbus 272) : séparé en deux flux (scripts/build_regional_gtfs.py, entrées 'tpg-geneve' et
 // 'alpbus-fournier-272'), toujours générés depuis la même source pour ne pas doubler le téléchargement.
 // Emprise Genève + communes françaises limitrophes (Archamps, Annemasse, Saint-Julien…) + Annecy.
 ['tpg_geneve','TPG Genève','tpg-geneve.zip',[45.85,5.90,46.35,6.30]],
 ['alpbus_fournier_272','Alpbus Fournier (ligne 272 Annecy↔Genève)','alpbus-fournier-272.zip',[45.85,5.90,46.35,6.30]],
 ['synchro','Synchro Chambéry','synchro-chambery.zip',[45.494,5.814,45.779,6.196]],
 ['navespace-montmelian',"Nav'espace Montmélian",'navespace-montmelian.zip',[45.47,6.02,45.51,6.06]],
 ['cars-region-puy-de-dome','Cars Région Puy-de-Dôme','cars-region-puy-de-dome.zip',[45.15,2.38,46.32,4.12]],
 ['alpe-huez-navettes','Navettes Alpe d’Huez','alpe-huez-navettes.zip',[45.02,6.00,45.14,6.15]],
 ['valmobus-valmorel','Valmobus Valmorel','valmobus-valmorel.zip',[45.42,6.38,45.55,6.52]],
 ['skibus-belleville','Skibus Vallée des Belleville','skibus-belleville.zip',[45.28,6.45,45.42,6.63]],
 ['colette-saisies','Col’ette – Les Saisies','colette-saisies.zip',[45.70,6.45,45.83,6.67]],
 ['meribus-tarentaise','Méribus','meribus-tarentaise.zip',[45.36,6.54,45.45,6.59]],
 ['skibus-courchevel','Skibus Courchevel','skibus-courchevel.zip',[45.39,6.52,45.49,6.68]],
 ['courchevel-cable','Courchevel transport par câble','courchevel-cable.zip',[45.39,6.52,45.49,6.68]],
 ['navettes-tignes','Navettes Tignes','navettes-tignes.zip',[45.45,6.89,45.52,6.98]],
 ['tignes_2100_hiver','Tignes · Circuit 2100','tignes-2100-hiver.zip',[45.448,6.892,45.477,6.921]],
 ['tignes_1800_hiver','Tignes · Circuit 1800','tignes-1800-hiver.zip',[45.464,6.902,45.501,6.933]],
 ['tignes_1550_hiver','Tignes · Circuit 1550','tignes-1550-hiver.zip',[45.490,6.914,45.513,6.933]],
 ['navettes-val-disere','Navettes Val-d’Isère','navettes-val-disere.zip',[45.43,6.92,45.5,7.02]],
 ['funiculaire-des-arcs','Funiculaire des Arcs','funiculaire-des-arcs.zip',[45.59,6.77,45.62,6.8]],
 ['navettes-bourg-saint-maurice','Navettes Bourg-Saint-Maurice – Les Arcs','navettes-bourg-saint-maurice.zip',[45.56,6.72,45.63,6.85]],
 ['cars_haute_vienne','Cars Régionaux 87 - Haute Vienne','cars-region-haute-vienne.zip',[45.3,0.5,46.5,2.3]],
 ['cars_dordogne','Cars Régionaux 24 - Dordogne','cars-region-dordogne.zip',[44.3,-0.1,45.9,2.0]],
 ['cars_charente','Cars Régionaux 16 - Charente','cars-region-charente.zip',[44.9,-0.6,46.4,1.2]],
 ['cars_vienne','Cars Régionaux 86 - Vienne','cars-region-vienne.zip',[45.8,-0.4,47.3,1.6]],
 ['cars_deux_sevres','Cars Régionaux 79 - Deux Sèvres','cars-region-deux-sevres.zip',[45.75,-1.1,47.3,0.8]],
 ['pybus_parthenay','Pybus Parthenay','pybus-parthenay.zip',[46.60,-0.32,46.70,-0.18]],
 ['filbus_saint_maixent','Fil Bus Saint-Maixentais','filbus-saint-maixent.zip',[46.36,-0.30,46.46,-0.14]],
 ['tbus_thouars',"T'Bus Thouars",'tbus-thouars.zip',[46.9,-0.4,47.1,-0.05]],
 ['trema_bressuire','Tréma Bocage Bressuirais','trema-bressuire.zip',[46.65,-0.85,47.15,-0.15]],
 ['cars_charente_maritime','Cars Régionaux 17','cars-region-charente-maritime.zip',[45.0,-1.65,46.4,0.1]],
 ['ariane_aunis','Navette Ariane Aunis Atlantique','ariane-aunis.zip',[46.15,-1.2,46.4,-0.6]],
 ['respire_ile_de_re','RespiRé','respire-ile-de-re.zip',[46.10,-1.57,46.28,-1.12]],
 ['cars_gironde','Cars Régionaux 33','cars-region-gironde.zip',[44.1,-1.4,45.7,0.4]],
 ['alego_coban','Alégo Bassin Nord','alego-coban.zip',[44.55,-1.3,44.9,-0.7]],
 ['baia_cobas','Baïa Bassin Sud','baia-cobas.zip',[44.45,-1.35,44.75,-0.85]],
 ['mbus_montesquieu',"M'Bus Montesquieu",'mbus-montesquieu.zip',[44.50,-0.75,44.85,-0.35]],
 ['elios_villeneuvois','Elios Grand Villeneuvois','elios-villeneuvois.zip',[44.25,0.4,44.6,0.95]],
 ['cars_landes','Cars Régionaux 40','cars-region-landes.zip',[43.45,-1.6,44.65,0.2]],
 ['cars_creuse','Cars Régionaux 23 - Creuse','cars-region-creuse.zip',[45.5,1.1,46.6,2.8]],
 ['cars_correze','Cars Régionaux 19 - Corrèze','cars-region-correze.zip',[44.85,1.15,45.85,2.65]],
 ['agglobus_gueret','Agglo Bus Grand Guéret','agglobus-gueret.zip',[45.95,1.75,46.30,2.10]],
 ['navettes-loire-forez','Navettes Loire Forez','navettes-loire-forez.zip',[45.48,4.04,45.62,4.27]],
 ['transaltitude-isere','Transaltitude Isère','transaltitude-isere.zip',[44.89,4.97,45.24,6.14]],
 ['max_mende','Max Mende Mobilités (Mende)','max-mende.zip',[44.46,3.43,44.58,3.58]],
 ['tcl','TCL Lyon','tcl-lyon.zip',[45.55,4.6,46.02,5.1]],
 ['cars_isere','Cars Région Isère','cars-region-isere.zip',[44.534,4.728,45.913,6.308]],
 ['cars_savoie','Cars Région Savoie','cars-region-savoie.zip',[45.05,5.62,45.80,7.19]],
 // 18/11/2026 : Cars Région Haute-Savoie (Y02, Y51, Y91-Y94 à la demande…) découpé sur Faucigny / Giffre / Chablais.
 // 21/11/2026 : bbox élargie vers le sud/ouest — la ligne Y51 (Albertville ↔ Annecy) a son terminus à
 // Albertville (lat ≈ 45,675), hors de l'ancienne emprise (min lat 45,90) : le fournisseur n'était donc
 // jamais activé (enabled exige task.from ET task.to dans bounds) pour toute mission touchant Albertville,
 // malgré un GTFS cars-region-haute-savoie.zip qui contient bien la ligne en entier (extract() ne filtre
 // pas par bbox, seulement par agence). Nouvelle limite sud alignée sur celle de TRA Albertville.
 ['cars_haute_savoie','Cars Région Haute-Savoie','cars-region-haute-savoie.zip',[45.639,5.792,46.409,6.957]],
 // 18/11/2026 : réseaux présents dans data/gtfs mais absents de ce moteur (audit de couverture).
 ['mreso_grenoble','M Réso Grenoble','mreso-grenoble.zip',[45.0,5.5,45.45,6.0]],
 ['mreso_gresivaudan','M Réso Grésivaudan','mreso-gresivaudan.zip',[45.15,5.7,45.5,6.15]],
 ['mreso_voironnais','M Réso Pays Voironnais','mreso-voironnais.zip',[45.22,5.44,45.57,5.75]],
 ['ondea','Ondéa Aix-les-Bains (Grand Lac)','ondea-grand-lac.zip',[45.54,5.749,45.989,6.042]],
 ['sibra','Sibra Annecy','sibra-annecy.zip',[45.7,5.9,46.1,6.5]],
 ['start_thonon','Star’t Thonon','start-thonon.zip',[46.25,6.3,46.45,6.65]],
 ['ginko_besancon','Ginko (Besançon)','ginko-besancon.zip',[47.086,5.76,47.402,6.231]],
 ['zoom_chalon','Zoom (Chalon-sur-Saône)','zoom-chalon.zip',[46.625,4.604,46.986,5.024]],
 ['grandole_dole','Grandole Mobilités (Dole)','grandole-dole.zip',[46.92,5.295,47.315,5.681]],
 ['evolity_montbeliard','évolitY (Montbéliard)','evolity-montbeliard.zip',[47.4,6.65,47.6,6.95]],
 ['orizo_avignon','Orizo (Grand Avignon)','orizo-avignon.zip',[43.85,4.65,44.07,5.05]],
 ['tcvo_orange','TCVO (Orange)','tcvo-orange.zip',[44.06,4.75,44.19,4.89]],
 ['agglo_bus_gap','L’Agglo en Bus (Gap)','agglo-bus-gap.zip',[44.4,5.95,44.75,6.25]],
 ['altigo_briancon','Altigo (Briançonnais)','altigo-briancon.zip',[44.827,6.253,45.087,6.756]],
 ['divia_dijon','Divia Mobilités (Dijon)','divia-dijon.zip',[47.2,4.95,47.45,5.2]],
 ['tango_nimes','Tango (Nîmes Métropole)','tango-nimes.zip',[43.65,4.11,44.0,4.59]],
 ['alesy_ales',"Ales'y (Alès)",'alesy-ales.zip',[43.89,3.81,44.42,4.4]],
 ['sankeo_perpignan','Sankéo (Perpignan)','sankeo-perpignan.zip',[42.59,2.59,42.89,3.06]],
 ['beemob_beziers','beeMob (Béziers Méditerranée)','beemob-beziers.zip',[43.22,3.15,43.49,3.4]],
 ['citibus_narbonne','Citibus (Narbonne)','citibus-narbonne.zip',[42.82,2.8,43.34,3.25]],
 ['lebus_frejus',"Le Bus (Estérel Côte d'Azur : Fréjus, Saint-Raphaël)",'lebus-frejus.zip',[43.3,6.6,43.57,6.97]],
 ['envibus_antibes','Envibus (Antibes Sophia Antipolis)','envibus-antibes.zip',[43.52,6.95,43.72,7.17]],
 ['ge_le_fil','Le Fil (Syndicat Mixte des transports du Pays du Bassin de Briey)','ge-le-fil.zip',[49.12,5.76,49.39,6.06]],
 ['ge_pays_du_sel_vermois','CC des Pays du Sel et du Vermois (bus)','ge-pays-du-sel-vermois.zip',[48.57,6.26,48.66,6.39]],
 ['ge_le_sit','Le SIT (CC du Bassin de Pompey)','ge-le-sit.zip',[48.7,6.02,48.82,6.25]],
 ['ge_bus_pont_a_mousson','Le Bus (Pont-à-Mousson)','ge-bus-pont-a-mousson.zip',[48.77,5.92,48.99,6.18]],
 ['ge_sub','SUB (SMT Suburbains de Nancy)','ge-sub.zip',[48.58,6.06,48.81,6.37]],
 ['ge_linggo_en_ville','Linggo En Ville (PETR du pays de Langres)','reseau-urbain-linggo-en-ville.zip',[47.81,5.29,47.9,5.38]],
 ['ge_riv_connect','Riv\'Connect (CC Rives de Moselle)','ge-riv-connect.zip',[49.16,6.12,49.27,6.26]],
 ['ge_lulu_en_bus','Lulu en bus (PETR du Pays du Lunevillois)','ge-lulu-en-bus.zip',[48.55,6.46,48.63,6.55]],
 ['ge_forbus','Forbus (Agglomération de Forbach)','ge-forbus.zip',[49.01,6.69,49.26,7.1]],
 ['ge_ritmo','Ritmo (CA de Haguenau)','ge-ritmo.zip',[48.69,7.59,48.87,7.89]],
 ['ge_tum','TUM (Commune de Sainte-Ménéhould)','ge-tum.zip',[49.06,4.86,49.13,5.02]],
 ['ge_stan','STAN (Métropole du Grand Nancy)','ge-stan.zip',[48.59,6.09,48.75,6.29]],
 ['ge_cmonbus','Cmonbus (CA de Chaumont)','ge-cmonbus.zip',[48.05,4.98,48.14,5.18]],
 ['ge_rezo','REZO (CA du Grand Verdun)','ge-rezo.zip',[49.1,5.28,49.2,5.44]],
 ['ge_colibri','Colibri (CC Terres Touloises)','ge-colibri.zip',[48.6,5.7,48.86,6.05]],
 ['ge_sitac','SITAC (CA de Châlons-en-Champagne)','ge-sitac.zip',[48.69,4.09,49.21,4.49]],
 ['ge_t_mm','T\'MM (CC Moselle et Madon)','ge-t-mm.zip',[48.51,6.01,48.67,6.23]],
 ['ge_isibus','Isibus (CC Sarrebourg Moselle Sud)','ge-isibus.zip',[48.7,7.01,48.77,7.12]],
 ['ge_temo_b','Temo\'b (SMT Urbains Thionville-Fensch)','ge-temo-b.zip',[49.27,5.9,49.52,6.36]],
 ['ge_grand_reims_mobilites','Grand Reims Mobilités (CU du Grand Reims)','ge-grand-reims-mobilites.zip',[49.15,3.66,49.41,4.39]],
 ['ge_mouveo','Mouvéo (CA Epernay Coteaux et Plaine de Champagne)','ge-mouveo.zip',[48.88,3.9,49.09,4.07]],
 ['ge_ticea','TICEA (CA de St Dizier, Der et Blaise)','ge-ticea.zip',[48.47,4.85,48.68,5.01]],
 ['ge_trace','TRACE (Colmar Agglomération)','ge-trace.zip',[47.98,7.2,48.15,7.47]],
 ['ge_pass_o','Pass\'O (Ville d\'Obernai)','ge-pass-o.zip',[48.43,7.44,48.49,7.54]],
 ['ge_imagine','Imagine (CA d\'Epinal)','ge-imagine.zip',[47.93,6.02,48.43,6.56]],
 ['ge_elsa','ELSA (PETR Sélestat Alsace Centrale)','ge-elsa.zip',[48.21,7.16,48.33,7.56]],
 ['ge_tac','TAC (CA Ardenne Métropole)','ge-tac.zip',[49.63,4.59,49.88,5.01]],
 ['ge_cabus','CABUS (CA Sarreguemines Confluences)','ge-cabus.zip',[48.93,6.85,49.18,7.21]],
 ['ge_le_met','Le MET (CA Metz Métropole)','ge-le-met.zip',[48.96,5.98,49.22,6.34]],
 ['ge_transavold','Transavold (CA Saint-Avold Synergie)','ge-transavold.zip',[48.9,6.56,49.19,6.8]],
 ['ge_solea','Soléa (CA Mulhouse Alsace Agglomération)','ge-solea.zip',[47.65,7.07,47.89,7.57]],
 ['ge_distribus','Distribus (CA Saint-Louis Agglomération)','ge-distribus.zip',[47.48,7.22,47.71,7.65]],
 ['ge_tcat','TCAT (CA Troyes Champagne Métropole)','ge-tcat.zip',[48.16,3.89,48.42,4.26]],
 ['ge_sylvia','SYLVIA (CA Saint Dié des Vosges)','ge-sylvia.zip',[48.1,6.76,48.53,7.17]],
 ['ge_tub','TUB (CA Bar-le-Duc Sud Meuse)','ge-tub.zip',[48.61,5.01,48.86,5.41]],
 ['twisto_caen','Twisto (Caen la mer)','twisto-caen.zip',[49.05,-0.58,49.33,-0.15]],
 ['setram_lemans','SETRAM (Le Mans Métropole)','setram-lemans.zip',[47.89,0.05,48.1,0.37]],
 ['transurbain_evreux','Transurbain (Évreux Portes de Normandie)','transurbain-evreux.zip',[48.94,1.04,49.1,1.21]],
 ['choletbus','Choletbus (Cholet Agglomération)','choletbus.zip',[46.98,-1.05,47.22,-0.35]],
 ['dkbus_dunkerque','DK\'Bus (Dunkerque)','dkbus-dunkerque.zip',[50.92,2.08,51.1,2.62]],
 ['simouv_valenciennes','Transvilles / SIMOUV (Valenciennes)','simouv-valenciennes.zip',[50.22,3.23,50.53,3.71]],
 ['pastel_saint_quentin','Pastel (Saint-Quentin)','pastel-saint-quentin.zip',[49.8,3.23,49.89,3.35]],
 ['bibus_brest','Bibus (Brest Métropole)','bibus-brest.zip',[48.32,-4.64,48.48,-4.33]],
 ['astuce_rouen','Astuce (Métropole Rouen Normandie)','astuce-rouen.zip',[49.24,0.71,49.56,1.28]],
 ['izilo_lorient','Izilo (Lorient Agglomération)','izilo-lorient.zip',[47.61,-3.55,48.04,-3.05]],
 ['tul_laval','TUL (Laval Agglomération)','tul-laval.zip',[47.97,-1.09,48.2,-0.61]],
 ['sitac_calais','Sitac (Calais)','sitac-calais.zip',[50.84,1.69,51.01,2.0]],
 ['tic_compiegne','TIC (Compiègne)','tic-compiegne.zip',[49.36,2.74,49.47,2.91]],
 ['envia_arles','Envia (Arles, Tarascon)','envia-arles.zip',[43.33,4.35,43.89,4.84]],
 ['zest_menton','Zest (Menton, Riviera Française)','zest-menton.zip',[43.71,7.38,44.14,7.69]],
 ['libebus_salon','Libébus (Salon-de-Provence)','libebus-salon.zip',[43.41,4.93,43.77,5.37]],
 ['agglobus_aubagne',"Lignes de l'Agglo (Aubagne)",'agglobus-aubagne.zip',[43.25,5.48,43.45,5.75]],
 ['ulysse_istres','Ulysse (Istres, Fos, Miramas)','ulysse-istres.zip',[43.31,4.77,43.72,5.46]],
 ['evidence_cahors','Évidence (Grand Cahors)','evidence-cahors.zip',[44.38,1.33,44.53,1.55]],
 ['tedbus_draguignan','TEDbus (Draguignan, Dracénie)','tedbus-draguignan.zip',[43.3,6.2,43.7,6.7]],
 ['libellus_castres','Libellus (Castres)','libellus-castres.zip',[43.46,2.17,43.65,2.43]],
 ['alliance_auch','Alliance bus (Auch)','alliance-auch.zip',[43.59,0.54,43.73,0.65]],
 ['tlp_tarbes','TLP Mobilités (Tarbes, Lourdes)','tlp-tarbes-lourdes.zip',[43.06,-0.1,43.31,0.14]],
 ['tempo_agen','Tempo Bus (Agen)','tempo-agen.zip',[44.04,0.46,44.33,0.91]],
 ['agglobus_foix',"L'agglo-Bus (Foix, Varilhes)",'agglobus-foix.zip',[42.9,1.54,43.1,1.67]],
 ['idelis_pau','Idelis (Pau Béarn Pyrénées)','idelis-pau.zip',[43.2,-0.5,43.43,-0.22]],
 ['libeo_brive','Libéo (Brive)','libeo-brive.zip',[45.07,1.39,45.22,1.61]],
 ['tulle_agglo','Tulle Agglo (bus urbains)','tulle-agglo.zip',[45.22,1.72,45.31,1.8]],
 ['na_val_de_garonne','CA Val de Garonne (Marmande, bus)','na-val-de-garonne.zip',[44.37,0.08,44.55,0.34]],
 ['na_bergeracoise','CA Bergeracoise (Bergerac, bus)','na-bergeracoise.zip',[44.81,0.36,44.89,0.56]],
 ['na_saintes','CA Saintes (bus)','na-saintes.zip',[45.7,-0.7,45.78,-0.58]],
 ['na_limoges','Limoges Métropole (bus, trolleybus)','na-limoges.zip',[45.73,1.06,45.99,1.44]],
 ['na_rochefort','CA Rochefort Océan (bus)','na-rochefort.zip',[45.77,-1.14,46.06,-0.75]],
 ['na_perigueux','Grand Périgueux (bus)','na-perigueux.zip',[44.93,0.52,45.61,0.96]],
 ["pan_evad","ÉVA’D (Évian, source directe)","reseau-urbain-eva-d.zip",[46.2447,6.4525,46.4175,6.8506]],
 ["pan_breizhgo_ter", "TER BreizhGo (trains et cars)", "reseau-interurbain-breizhgo-ter.zip", [46.1427,-4.4903,50.6466,3.1]],
 ["pan_mouveo", "Mouvéo (Épernay)", "reseau-urbain-mouveo.zip", [48.89, 3.9139, 49.0751, 4.0624]],
 ["pan_respire", "RespiRé (île de Ré)", "reseau-urbain-respire.zip", [46.1839, -1.3774, 46.2158, -1.3453]],
 ["pan_mobius", "Möbius (Angoulême)", "reseau-urbain-mobius.zip", [45.5013, -0.0289, 45.795, 0.4011]],
 ["pan_titus", "Titus (Rosny-sous-Bois)", "reseau-urbain-titus.zip", [48.8516, 2.4441, 48.8934, 2.5171]],
 ["pan_buss", "Buss (Saintes)", "reseau-urbain-buss.zip", [45.6332, -0.829, 45.8326, -0.3655]],
 ["pan_rezo_bus", "Rézo’Bus (Caux Seine)", "reseau-urbain-rezo-bus.zip", [49.4504, 0.4477, 49.6699, 0.7815]],
 ["pan_txik_txak", "TXIK TXAK (Pays basque)", "reseau-interurbain-txik-txak.zip", [43.0605, -1.8002, 43.5864, -0.8543]],
 ["pan_cap_cotentin", "Cap Cotentin (Cherbourg)", "reseau-urbain-cap-cotentin.zip", [48.094, -1.9544, 49.7257, -1.2493]],
 ['na_pays_basque','CA Pays Basque (Bayonne, Biarritz, bus)','na-pays-basque.zip',[43.05,-1.68,43.54,-0.84]],
 ['na_grand_dax','Grand Dax (bus)','na-grand-dax.zip',[43.65,-1.13,43.8,-0.97]],
 ['na_libournais','CA du Libournais (bus)','na-libournais.zip',[44.8,-0.41,45.08,0.05]],
 ['na_grand_cognac','Grand Cognac (bus)','na-grand-cognac.zip',[45.5,-0.44,45.82,0.03]],
 ['na_grand_angouleme','Grand Angoulême (bus)','na-grand-angouleme.zip',[45.49,-0.04,45.8,0.41]],
 ['na_la_rochelle','La Rochelle (bus)','na-la-rochelle.zip',[46.0,-1.24,46.27,-0.9]],
 ['na_chatellerault','Grand Châtellerault (bus)','na-chatellerault.zip',[46.63,0.31,47.02,0.83]],
 ['na_niortais','CA du Niortais (bus)','na-niortais.zip',[46.13,-0.73,46.41,-0.34]],
 ['na_marsan','CA du Marsan (Mont-de-Marsan, bus)','na-marsan.zip',[43.84,-0.55,43.95,-0.42]],
 ['na_royan','Royan Atlantique (bus)','na-royan.zip',[45.43,-1.2,45.87,-0.7]],
 ['na_bressuirais','CA du Bocage Bressuirais (bus)','na-bressuirais.zip',[46.61,-0.92,47.1,-0.27]],
 ['rtca_carcassonne','RTCA (Carcassonne Agglo)','rtca-carcassonne.zip',[43.0,2.1,43.45,2.75]],
 ['sam_sete','Sète Agglopôle Mobilité','sam-sete.zip',[43.25,3.45,43.57,3.87]],
 ['tisseo_toulouse','Tisséo (Toulouse)','tisseo-toulouse.zip',[43.37,1.13,43.85,1.71]],
 ['mistral_toulon','Réseau Mistral (Toulon)','mistral-toulon.zip',[43.0,5.75,43.25,6.22]],
 // 20/11/2026 : réseaux urbains présents dans data/gtfs mais absents de ce moteur (audit de couverture).
 // CTS Strasbourg, STAR Rennes, TBM Bordeaux et TAO Orléans ont depuis été ajoutés plus bas (horizon réduit).
 ['agglobus_bourges',"Agglobus (Bourges)",'agglobus-bourges.zip',[47.035,2.321,47.134,2.459]],
 ['ametis_amiens',"Ametis (Amiens Métropole)",'ametis-amiens.zip',[49.846,2.235,49.939,2.391]],
 ['artis_arras',"Artis (CU d'Arras)",'artis-arras.zip',[50.261,2.714,50.326,2.838]],
 ['axeo_saint_brieuc',"Axéo (Saint-Brieuc)",'axeo-saint-brieuc.zip',[48.369,-2.982,48.631,-2.664]],
 ['eveole_douai',"Evéole (Douaisis)",'eveole-douai.zip',[50.281,3.037,50.431,3.188]],
 ['fil_bleu_tours',"Fil Bleu (Tours)",'fil-bleu-tours.zip',[47.31,0.591,47.489,0.878]],
 ['filibus_chartres',"Filibus (Chartres)",'filibus-chartres.zip',[48.344,1.337,48.545,1.602]],
 ['irigo_angers',"Irigo (Angers)",'irigo-angers.zip',[47.396,-0.667,47.537,-0.428]],
 ['kiceo_vannes',"KICEO (Vannes)",'kiceo-vannes.zip',[47.524,-2.922,47.788,-2.57]],
 ['lia_le_havre',"LiA (Le Havre)",'lia-le-havre.zip',[49.429,0.039,49.735,0.463]],
 ['vitalis_poitiers',"Vitalis (Poitiers)",'vitalis-poitiers.zip',[46.522,0.263,46.682,0.434]],
 ['aixenbus_aix','Aix en Bus','aixenbus-aix.zip',[43.41,5.29,43.65,5.56]],
 ['tam_montpellier','TaM (Montpellier, urbain et suburbain)','tam-montpellier.zip',[43.45,3.5,43.95,4.15]],
 ['palmbus_cannes','Palmbus (Cannes Pays de Lérins)','palmbus-cannes.zip',[43.45,6.85,43.7,7.15]],
 ['lignes_azur_nice',"Lignes d'Azur (Nice)",'lignes-azur-nice.zip',[43.63,7.06,43.9,7.4]],
 ['rtm_marseille','RTM (Marseille)','rtm-marseille.zip',[43.23,5.33,43.36,5.48]],
 ['trema_macon','TréMA (Mâcon)','trema-macon.zip',[46.092,4.401,46.537,4.945]],
 ['lio_occitanie_nord','liO Occitanie (Gard, Lozère)','lio-occitanie-nord.zip',[44.0,3.3,44.95,4.7]],
 ['mobigo_bfc_yonne','Mobigo Yonne (89)','mobigo-bfc-yonne.zip',[47.40,2.89,48.41,4.40]],
 ['mobigo_bfc_nievre','Mobigo Nièvre (58)','mobigo-bfc-nievre.zip',[46.66,2.82,47.60,4.29]],
 ['mobigo_bfc_haute_saone','Mobigo Haute-Saône (70)','mobigo-bfc-haute-saone.zip',[47.20,5.30,48.10,6.95]],
 ['mobigo_bfc_cote_d_or','Mobigo Côte-d’Or (21)','mobigo-bfc-cote-d-or.zip',[46.85,3.85,48.15,5.65]],
 ['mobigo_bfc_doubs','Mobigo Doubs (25)','mobigo-bfc-doubs.zip',[46.50,5.53,47.67,7.15]],
 ['mobigo_bfc_jura','Mobigo Jura (39)','mobigo-bfc-jura.zip',[46.14,4.97,47.39,6.22]],
 ['mobigo_bfc_saone_et_loire','Mobigo Saône-et-Loire (71)','mobigo-bfc-saone-et-loire.zip',[46.19,3.15,47.50,5.61]],
 ['zou_express_nord','ZOU ! Express (Alpes du Sud)','zou-express-nord.zip',[44.0,5.0,45.2,7.2]],
 ['zou_proximite_nord','ZOU ! Proximité (Hautes-Alpes, Vaucluse nord)','zou-proximite-nord.zip',[44.0,5.0,45.0,7.0]],
 ['cars_ain','Cars Région Ain','cars-region-ain.zip',[45.535,4.688,46.527,6.09]],
 ['jybus','J’y bus Rumilly','jybus.zip',[45.84,5.932,45.926,6.06]],
 // 26/12/2026 : Proxim iTi (Bonneville – La Roche – Haute-Savoie), archive déjà présente dans data/gtfs, emprise relevée sur 444 arrêts.
 ['proximiti_bonneville','Proxim iTi Bonneville – La Roche','proximiti-bonneville.zip',[45.92,6.18,46.22,6.52]],
 ['tam','TAM Ambérieu','tam-amberieu.zip',[45.90,5.28,46.04,5.43]],
 // 15/11/2026 : autres réseaux de l'agrégat officiel Oùra (extraits par la tâche serveur, emprises relevées).
 ['rubis', "Rubis Bourg-en-Bresse", 'rubis-bourg.zip', [46.15,5.05,46.52,5.41]],
 ['evad', "ÉVA'D Évian", 'evad-evian.zip', [46.24,6.45,46.42,6.86]],
 ['chamonix', "Chamonix Bus", 'chamonix-bus.zip', [45.87,6.74,46.06,6.96]],
 // 24/12/2026 (Laurent : zéro échec non justifié) : 'proximiti' (Proxim iTi Bonneville – La Roche) retiré —
 // confirmé en échec source (0/317 courses actives sur 21 jours ; calendar_dates.txt du mirroir ne contient que
 // 2 dates placeholder en 2027) ET transport.data.gouv.fr affiche "Availability 0%" pour ce jeu de données
 // (https://transport.data.gouv.fr/datasets/offre-de-transport-du-reseau-proxim-iti-gtfs) — flux producteur cassé,
 // pas un bug de pipeline. Voir transport-coverage.js pour les détails ; à rebrancher si le producteur republie.
 ['mobivals', "Mobi'Vals Valserhône", 'mobivals-valserhone.zip', [46.08,5.76,46.16,5.87]],
 ['tra_alti21_dimanches','TRA Mobilité Albertville · Alti 21','arlysere-alti21-dimanches.zip',[45.55,6.22,45.77,6.59]],
 ['tra', "TRA Mobilité Albertville", 'tra-albertville.zip', [45.55,6.22,45.77,6.59]],
 ['duobus', "Duobus Oyonnax", 'duobus-oyonnax.zip', [46.19,5.59,46.34,5.7]],
 ['ruban', "Ruban Bourgoin-Jallieu", 'ruban-bourgoin.zip', [45.48,5.08,45.71,5.4]],
 ['lva', "L'va Vienne", 'lva-vienne.zip', [45.39,4.59,45.69,5.49]],
 ['colibri', "Colibri Miribel", 'colibri-miribel.zip', [45.8,4.89,45.85,5.04]],
 ['tico', "TICO Montluel", 'tico-montluel.zip', [45.81,5.03,45.88,5.15]],
 ['saonibus', "Saônibus Trévoux", 'saonibus-trevoux.zip', [45.86,4.7,45.97,4.85]],
 ['cars_express', "Cars Région Express", 'cars-region-express.zip', [44.35,2.8,46.78,6.15]],
 ['cars_loire', "Cars Région Loire", 'cars-region-loire.zip', [45.23,3.68,46.22,4.88]],
 ['cars_drome', "Cars Région Drôme", 'cars-region-drome.zip', [44.04,4.63,45.38,6.1]],
 ['cars_ardeche', "Cars Région Ardèche", 'cars-region-ardeche.zip', [43.893,3.824,45.402,4.925]],
 ['cars_allier', "Cars Région Allier", 'cars-region-allier.zip', [46.02,2.18,46.85,4.07]],
 ['cars_cantal', "Cars Région Cantal", 'cars-region-cantal.zip', [44.67,2.18,45.79,3.32]],
 ['cars_haute_loire', "Cars Région Haute-Loire", 'cars-region-haute-loire.zip', [44.71,3.23,45.56,4.41]],
 ['aura-coqueligo-tad','CoqueliGO TAD Annonay','aura-coqueligo-tad.zip',[45.173,4.503,45.352,4.786]],
 ['na-30direct-bordeaux','30 Direct Bordeaux Aéroport','na-30direct-bordeaux.zip',[44.826,-0.701,44.831,-0.556]],
 ['ge-tgl-longwy-regulier','TGL Longwy','ge-tgl-longwy-regulier.zip',[49.454,5.711,49.548,5.938]],
 ['hdf-hopbus-regulier','Hop Bus Flandre','hdf-hopbus-regulier.zip',[50.673,2.485,50.767,2.86]],
 ['coqueligo', "CoqueliGO Annonay", 'reseau-urbain-coqueligo.zip', [45.228,4.645,45.268,4.701]],
 ['toutenbus', "Tout'enbus Aubenas", 'toutenbus-aubenas.zip', [44.54,4.3,44.69,4.47]],
 ['transcab', "Trans'Cab Aurillac", 'transcab-aurillac.zip', [44.8,2.22,45.09,2.68]],
 ['montelibus', "Montélibus Montélimar", 'montelibus-montelimar.zip', [44.44,4.69,44.73,5.02]],
 ['maelis', "Maelis Montluçon", 'maelis-montlucon.zip', [46.15,2.49,46.42,2.74]],
 ['aleo', "Aléo Moulins", 'aleo-moulins.zip', [46.49,3.27,46.65,3.46]],
 ['tcap', "T'CAP Privas", 'tcap-privas.zip', [44.68,4.52,44.84,4.82]],
 ['velay', "Mobilité en Velay (Le Puy)", 'velay-le-puy.zip', [44.97,3.83,45.09,4.01]],
 ['rlv', "RLV Mobilités Riom", 'rlv-riom.zip', [45.83,3.02,45.98,3.24]],
 ['star_roanne', "Star Roanne", 'star-roanne.zip', [45.96,3.78,46.22,4.26]],
 ['plagne_montalbert','La Plagne · Aime Gare – Montalbert','plagne-montalbert.zip',[45.515,6.619,45.562,6.658]],
 ['sainte_foy_villaroger','Haute-Tarentaise · Sainte-Foy – Villaroger','sainte-foy-villaroger.zip',[45.578,6.859,45.600,6.889]],
 ['sainte_foy_village','Sainte-Foy · Navette Village','sainte-foy-village.zip',[45.568,6.879,45.606,6.899]],
 ['savoie_s35','Cars Région Savoie · S35 Saint-Jean-de-Maurienne – Les Bottières','savoie-s35.zip',[45.255,6.287,45.289,6.367]],
 ['savoie_s70','Cars Région Savoie · S70 Aime – Plagne Montalbert','savoie-s70.zip',[45.511,6.617,45.565,6.659]],
 ['savoie_s81','Cars Région Savoie · S81 Bourg-Saint-Maurice – Sainte-Foy-Tarentaise','savoie-s81.zip',[45.562,6.761,45.634,6.905]],
 ['savoie_s30','Cars Région Savoie · S30 Saint-Avre-la-Chambre – Saint-François-Longchamp','savoie-s30.zip',[45.332,6.281,45.434,6.375]],
 ['savoie_s31','Cars Région Savoie · S31 Saint-Jean-de-Maurienne – La Toussuire','savoie-s31.zip',[45.227,6.246,45.289,6.363]],
 ['savoie_s33','Cars Région Savoie · S33 Saint-Jean-de-Maurienne – Albiez','savoie-s33.zip',[45.186,6.304,45.289,6.363]],
 ['savoie_s32','Cars Région Savoie · S32 Saint-Jean-de-Maurienne – Saint-Sorlin-d’Arves','savoie-s32.zip',[45.182,6.208,45.289,6.363]],
 ['savoie_s34','Cars Région Savoie · S34 Saint-Jean-de-Maurienne – Les Karellis','savoie-s34.zip',[45.218,6.338,45.289,6.418]],
 ['savoie_s40','Cars Région Savoie · S40 Saint-Michel-de-Maurienne – Valloire','savoie-s40.zip',[45.136,6.342,45.289,6.507]],
 ['valloire_hiver','Transdev Savoie · Valloire H1 à H6 (H3 et H4 partielles)','valloire-hiver.zip',[45.12,6.38,45.20,6.48]],
 ['savoie_s41','Cars Région Savoie · S41 Saint-Michel-de-Maurienne – Valmeinier','savoie-s41.zip',[45.161, 6.459, 45.228, 6.507]],
 ['savoie_s42','Cars Région Savoie · S42 Saint-Michel-de-Maurienne – Orelle','savoie-s42.zip',[45.197, 6.461, 45.228, 6.556]],
 ['savoie_s50_s51','Cars Région Savoie · S50 / S51 Modane – Valfréjus / La Norma','savoie-s50-s51.zip',[45.163, 6.644, 45.226, 6.732]],
 ['savoie_s53','Cars Région Savoie · S53 Modane – Bonneval-sur-Arc','savoie-s53.zip',[45.183, 6.648, 45.384, 7.063]],
 ['savoie_s52','Cars Région Savoie · S52 Modane – Val Cenis','savoie-s52.zip',[45.185, 6.65, 45.294, 6.891]],
 ['savoie_s66','Cars Région Savoie · S66 Moûtiers – Pralognan','savoie-s66.zip',[45.372, 6.522, 45.495, 6.73]],
 ['savoie_s64','Cars Région Savoie · S64 Moûtiers – Méribel','savoie-s64.zip',[45.3621, 6.522, 45.4947, 6.591]],
 ['savoie_s63','Cars Région Savoie · S63 Moûtiers – Val Thorens','savoie-s63.zip',[45.2901, 6.4773, 45.4947, 6.5876]],
 ['savoie_s61','Cars Région Savoie · S61 Moûtiers – Doucy','savoie-s61.zip',[45.480,6.449,45.510,6.537]],
 ['savoie_s62','Cars Région Savoie · S62 Moûtiers – Valmorel','savoie-s62.zip',[45.453,6.436,45.508,6.537]],
 ['savoie_s82_s83','Cars Région Savoie · S82/S83','savoie-s82-s83.zip',[45.45,6.765,45.630,6.973]],
 ['savoie_s80','Cars Région Savoie · S80 Bourg-Saint-Maurice – La Rosière','savoie-s80.zip',[45.605,6.765,45.635,6.870]],
 ['seez_ecudets','Haute-Tarentaise · Séez – Les Écudets','seez-ecudets.zip',[45.615,6.794,45.638,6.828]],
 ['bourg_seez','Haute-Tarentaise · Bourg-Saint-Maurice – Séez','bourg-seez.zip',[45.609,6.765,45.629,6.810]],
 ['arc_chantel','Les Arcs · Arc 1800 – Chantel','arc-chantel.zip',[45.570,6.777,45.581,6.793]],
 ['arc_courbaton','Les Arcs · Arc 1600 – Courbaton','arc-courbaton.zip',[45.594,6.790,45.608,6.805]],
 ['arc_1600_2000','Les Arcs · Arc 1600 – Arc 1950/2000','arc-1600-2000.zip',[45.566,6.780,45.605,6.840]],
 ['arc_1600_1800','Les Arcs · Arc 1600 – Arc 1800','arc-1600-1800.zip',[45.565,6.770,45.604,6.801]],
 ['bourg_landry','Haute-Tarentaise · Bourg-Saint-Maurice – Landry','bourg-landry.zip',[45.566,6.729,45.621,6.779]],
 ['peisey_nordic_express','Peisey-Vallandry · Nordic Express','peisey-nordic-express.zip',[45.521,6.753,45.584,6.794]],
 ['savoie_s71_matin','Cars Région Savoie · S71 Aime–La Plagne (matin)','savoie-s71-matin.zip',[45.494,6.638,45.565,6.717]],
 ['savoie_s71','Cars Région Savoie · S71 Aime–La Plagne','savoie-s71.zip',[45.498,6.641,45.562,6.715]],
 ['savoie_s72','Cars Région Savoie · S72 Landry–Les Coches','savoie-s72.zip',[45.548,6.719,45.581,6.742]],
 ['plagne_altitude','La Plagne · navettes d’altitude','plagne-altitude.zip',[45.499,6.657,45.568,6.743]],
 ['les_deux_alpes_express','Les 2 Alpes · lignes 1 à 8','les-deux-alpes-express.zip',[44.977,6.016,45.071,6.145]],
 ['lebus', "Le Bus Tain-Tournon", 'lebus-tain-tournon.zip', [44.99,4.52,45.16,5.07]],
 ['smtut', "SMTUT Thiers", 'smtut-thiers.zip', [45.69,3.36,46.03,3.74]],
 ['mobivie', "MobiVie Vichy", 'mobivie-vichy.zip', [46.06,3.37,46.17,3.49]],
 ['le37', "Le 37 Péage-de-Roussillon", 'le37-roussillon.zip', [45.3,4.75,45.47,5.07]],
 ['panoramique_domes', "Navette Panoramique des Dômes", 'navette-panoramique-domes.zip', [45.74,2.93,45.80,3.02]],
 // 15/11/2026 (soir) : trois réseaux confirmés par le sondage PAN mais absents de l'agrégat Oùra
 // (chacun un GTFS officiel à part). citea : bbox testée contre le flux réel avant câblage. stas/t2c :
 // bbox provisoire (cœur urbain estimé, flux non téléchargeable depuis le poste de développement) —
 // confirmée correcte par le premier passage réel de build-regional-gtfs.yml (21 h 20, run 43757097623 :
 // 30 trajets réels chacun via scripts/verifier-moteurs-regionaux.cjs), pas de resserrement nécessaire.
 ['citea', "Citéa (Valence Romans Mobilités)", 'citea-valence.zip', [44.85,4.80,45.10,5.15]],
 ['stas', "STAS (Saint-Étienne Métropole)", 'reseau-urbain-stas.zip', [45.386,4.243,45.561,4.618]],
 ['t2c', "T2C (Clermont Auvergne Métropole)", 'reseau-urbain-t2c.zip', [45.719,3.013,45.841,3.243]],
 // 20/11/2026 : 5 grandes métropoles encore absentes de ce moteur alors que leur extraction GTFS
 // était déjà prévue (voire déjà publiée) côté scripts/build_regional_gtfs.py — entrées ajoutées
 // ici pour que les fiches mission les utilisent réellement (mêmes emprises que le script).
 ['cts_strasbourg', "CTS (Strasbourg Eurométropole)", 'cts-strasbourg.zip', [48.48,7.60,48.68,7.82]],
 ['ilevia_lille', "ilévia (Métropole Européenne de Lille)", 'ilevia-lille.zip', [50.55,2.85,50.75,3.20]],
 ['star_rennes', "STAR (Rennes Métropole)", 'star-rennes.zip', [47.98,-1.85,48.22,-1.55]],
 // Naolib Nantes : câblé le 27/11/2026 grâce aux identifiants de courses courts (58 Mo décompressés au lieu de
 // 93 Mo, sous les 64 Mo maxFileBytes) ; horizon de 7 jours, rafraîchi chaque lundi.
 ['naolib_nantes', "Naolib (Nantes Métropole)", 'naolib-nantes.zip', [47.13,-1.70,47.33,-1.42]],
 ['tbm_bordeaux', "TBM (Bordeaux Métropole)", 'tbm-bordeaux.zip', [44.75,-0.70,44.95,-0.45]],
 // TAO Orléans Métropole : horizon réduit à 15 j (scripts/build_regional_gtfs.py) ; archive réelle
 // mesurée à 37,35 Mo (confortablement sous les 64 Mo maxFileBytes), ajoutée le 20/11/2026.
 ['tao_orleans', "TAO (Orléans Métropole)", 'tao-orleans.zip', [47.80,1.78,47.95,2.05]],
 // Île-de-France Mobilités (Paris intra-muros UNIQUEMENT — pas Roissy/Orly/La Défense/banlieue) :
 // réseau si dense (métro+bus+RER) qu'il a fallu descendre l'horizon à 1 seul jour (après 5j puis 2j,
 // tous deux encore au-dessus des 64 Mo maxFileBytes) pour que stop_times.txt tienne à 61,72 Mo — marge
 // serrée (2,3 Mo), à resurveiller si le cron hebdomadaire fait grossir l'extrait. Ajouté le 21/11/2026.
 ['idfm_paris', "Île-de-France Mobilités (Paris intra-muros)", 'idfm-paris.zip', [48.81,2.22,48.91,2.43]],
 // SNCF Transilien/RER Île-de-France : dataset distinct d'IDFM, horizon réduit à 21 j (pas de limite au
 // départ, stop_times.txt dépassait les 64 Mo à 66,53 Mo) ; mesuré ensuite à 30,01 Mo. Ajouté le 21/11/2026.
 ['transilien_idf', "SNCF Transilien / RER (Île-de-France)", 'transilien-idf.zip', [48.05,1.35,49.25,3.60]],
 // 21/11/2026 : 10 réseaux Bourgogne-Franche-Comté / Cherpa (escargot AURA→BFC), GTFS déjà publiés par
 // build-regional-gtfs.yml (commit 0224953). Emprises calculées directement depuis l'extension réelle de
 // stops.txt de chaque archive (min/max lat/lon, arrondi au millième vers l'extérieur), pas d'estimation.
 ['cherpa_issoire', "Cherpa (Issoire)", 'cherpa-issoire.zip', [45.541,3.215,45.551,3.267]],
 ['cotebus_beaune', "Côt'Bus (Beaune)", 'cotebus-beaune.zip', [46.904,4.626,47.078,4.890]],
 ['intercom_sens', "Intercom'Sens (Sens)", 'intercom-sens.zip', [48.044,3.210,48.260,3.463]],
 ['leo_auxerre', "Léo (Auxerre)", 'leo-auxerre.zip', [47.697,3.418,47.881,3.694]],
 ['monrezo_creusot', "Monrézo (Le Creusot – Montceau-les-Mines)", 'monrezo-creusot.zip', [46.641,4.289,46.811,4.499]],
 ['moova_vesoul', "Moova (Vesoul)", 'moova-vesoul.zip', [47.523,6.034,47.670,6.241]],
 ['optymo_belfort', "Optymo (Belfort)", 'optymo-belfort.zip', [47.445,6.771,47.821,7.118]],
 ['urbus_saint_claude','Urbus Saint-Claude','urbus-saint-claude.zip',[46.35, 5.79, 46.43, 5.9]],
 ['tallis_lons', "Tallis (Lons-le-Saunier)", 'tallis-lons.zip', [46.64,5.49,46.72,5.62]],
 ['taneo_nevers', "Taneo (Nevers)", 'taneo-nevers.zip', [46.903,3.037,47.107,3.228]],
 ['tea_autun', "TEA (Autun)", 'tea-autun.zip', [46.948,4.284,46.967,4.316]],
 // Archives nationales présentes dans le dépôt : une entrée par fichier, y compris les flux fractionnés.
 ["forbus-forbach","Forbus Forbach","forbus-forbach.zip",[49.032498,6.707675,49.240929,7.078891]],
 ["temob-thionville","TeMo'b Thionville-Fensch","temob-thionville.zip",[49.286631,5.936856,49.504588,6.341696]],
 ["tadao-lens","TADAO Lens-Liévin","tadao-lens.zip",[50.368141,2.321316,50.632855,3.070861]],
 ["papillon-cosne","Papillon Cosne-Cours-sur-Loire","papillon-cosne.zip",[47.36,2.85,47.46,3]],
 ["zou-proximite-paca","ZOU Proximité (cars régionaux PACA)","zou-proximite-paca.zip",[43.09314,4.61792,44.8984,7.49791]],
 ["zou-express-paca","ZOU Express (cars régionaux PACA)","zou-express-paca.zip",[43.12723,4.80777,45.19287,7.28615]],
 ["fluo-grand-est","Fluo Grand Est (interurbain)","fluo-grand-est.zip",[47.3,3.2,50.35,8.45]],
 ["idfm-idfm-1080","Evry Centre Essonne","idfm-idfm-1080.zip",[48.485118,2.267506,48.846128,2.655401]],
 ["idfm-idfm-1081","Centre et Sud Yvelines","idfm-idfm-1081.zip",[48.441636,1.520999,49.004479,2.348492]],
 ["idfm-idfm-1087","Marne et Brie","idfm-idfm-1087.zip",[48.756813,2.493908,49.010731,2.770256]],
 ["idfm-idfm-64","Marne-la-Vallée","idfm-idfm-64.zip",[48.739185,2.575705,48.945557,2.8863]],
 ["idfm-idfm-1052","Mantois","idfm-idfm-1052.zip",[48.725521,1.347402,49.10771,2.325352]],
 ["idfm-idfm-1098","Seine Orly","idfm-idfm-1098.zip",[48.689061,2.157601,48.945538,2.583465]],
 ["idfm-idfm-operator-1042","STRETTO","idfm-idfm-operator-1042.zip",[48.859379,2.30155,48.962425,2.905425]],
 ["idfm-idfm-1060","Paris Saclay","idfm-idfm-1060.zip",[48.579615,2.09823,48.786378,2.450541]],
 ["idfm-idfm-1054","Argenteuil - Boucles de Seine","idfm-idfm-1054.zip",[48.818259,2.06162,48.972926,2.308869]],
 ["idfm-idfm-operator-1044","Origami / Paris Seine Mobilités","idfm-idfm-operator-1044.zip",[48.749871,2.180359,48.91787,2.500375]],
 ["idfm-idfm-1099","Rive Droite","idfm-idfm-1099.zip",[48.808096,2.182588,48.996025,2.60292]],
 ["idfm-idfm-1069","Terres d'Envol","idfm-idfm-1069.zip",[48.852397,2.40351,49.015474,2.603315]],
 ["idfm-idfm-1077","Grand Versailles","idfm-idfm-1077.zip",[48.769089,2.00432,48.897997,2.242058]],
 ["idfm-idfm-1058","Essonne Sud Est","idfm-idfm-1058.zip",[48.313217,2.137886,48.643735,2.736985]],
 ["idfm-idfm-1049","Vallée de Montmorency","idfm-idfm-1049.zip",[48.94642,2.253587,49.05743,2.391264]],
 ["idfm-idfm-1074","Fontainebleau - Moret","idfm-idfm-1074.zip",[48.267074,2.371678,48.845118,2.958757]],
 ["idfm-idfm-1096","La Défense - Saint Cloud","idfm-idfm-1096.zip",[48.807748,2.095182,48.95529,2.375146]],
 ["idfm-idfm-1061","Vélizy Vallées","idfm-idfm-1061.zip",[48.70283,2.037543,48.833546,2.280915]],
 ["idfm-idfm-1057","Val d'Yerres Val de Seine","idfm-idfm-1057.zip",[48.613568,2.357797,48.845118,2.584931]],
 ["idfm-idfm-1055","Meaux et Ourcq","idfm-idfm-1055.zip",[48.525851,2.35758,49.108783,3.160353]],
 ["idfm-idfm-1056","Brie et 2 Morin","idfm-idfm-1056.zip",[48.526177,2.371678,49.040661,3.439611]],
 ["idfm-idfm-1088","Grand Paris Seine Ouest","idfm-idfm-1088.zip",[48.7974,2.157385,48.849736,2.283864]],
 ["idfm-idfm-1070","Pays Briard","idfm-idfm-1070.zip",[48.526092,2.357026,48.885106,3.097404]],
 ["idfm-idfm-1073","Pays de Montereau","idfm-idfm-1073.zip",[48.176773,2.653339,48.539681,3.088912]],
 ["idfm-idfm-1059","Essonne Sud Ouest","idfm-idfm-1059.zip",[48.303632,1.848538,48.724459,2.363614]],
 ["idfm-idfm-1082","Cergy-Pontoise Confluence","idfm-idfm-1082.zip",[48.891946,1.972144,49.077051,2.190664]],
 ["idfm-idfm-1083","Haut Val d'Oise","idfm-idfm-1083.zip",[48.876301,2.078183,49.184708,2.605261]],
 ["idfm-idfm-1078","Provinois - Brie et Seine","idfm-idfm-1078.zip",[48.366674,2.567875,48.868565,3.560669]],
 ["idfm-idfm-1068","Saint-Quentin-en-Yvelines","idfm-idfm-1068.zip",[48.70283,1.908911,48.853766,2.135419]],
 ["idfm-idfm-1048","Vexin","idfm-idfm-1048.zip",[48.875502,1.622248,49.216619,2.326191]],
 ["idfm-idfm-1076","Cœur d’Essonne","idfm-idfm-1076.zip",[48.530304,2.121425,48.858354,2.428772]],
 ["idfm-idfm-1051","Poissy - Les Mureaux","idfm-idfm-1051.zip",[48.780751,1.800696,49.050073,2.325489]],
 ["idfm-idfm-1062","Saint Germain Boucles de Seine","idfm-idfm-1062.zip",[48.795532,2.020449,48.933484,2.325489]],
 ["idfm-idfm-1065","Marne et Seine","idfm-idfm-1065.zip",[48.697284,2.435314,48.852374,2.654931]],
 ["idfm-idfm-1071","Roissy Ouest","idfm-idfm-1071.zip",[48.876301,2.320012,49.208296,2.824616]],
 ["idfm-idfm-1092","Massy-Juvisy","idfm-idfm-1092.zip",[48.669907,2.160202,48.833954,2.411186]],
 ["idfm-idfm-1091","Bord de Marne","idfm-idfm-1091.zip",[48.752854,2.258759,48.904327,2.657798]],
 ["idfm-idfm-885","Paris-Saclay Mobilités","idfm-idfm-885.zip",[48.623229,2.103619,48.746869,2.336012]],
 ["idfm-idfm-1064","Vallée Sud Grand Paris","idfm-idfm-1064.zip",[48.734964,2.23033,48.823199,2.328254]],
 ["idfm-idfm-1093","Croix du Sud","idfm-idfm-1093.zip",[48.709779,2.166222,48.88377,2.440939]],
 ["idfm-idfm-operator-100-route-idfm-c01388","RATP — ligne ORLYVAL (tram)","idfm-idfm-operator-100-route-idfm-c01388.zip",[48.728457,2.300756,48.754488,2.369351]],
 ["idfm-idfm-1050","Grand Melun","idfm-idfm-1050.zip",[48.472467,2.511977,48.617404,2.713922]],
 ["idfm-idfm-1075","Vallée du Loing - Nemours","idfm-idfm-1075.zip",[48.131031,2.417056,48.5262,3.017368]],
 ["idfm-idfm-1072","Roissy Est","idfm-idfm-1072.zip",[48.894546,2.478376,49.109178,2.893957]],
 ["idfm-idfm-1090","Boucles Nord de Seine","idfm-idfm-1090.zip",[48.833718,2.220906,48.980355,2.35202]],
 ["idfm-idfm-1094","Ourcq","idfm-idfm-1094.zip",[48.82976,2.343684,49.012475,2.559513]],
 ["idfm-idfm-1100","Rive Gauche","idfm-idfm-1100.zip",[48.778672,2.127377,48.899618,2.423442]],
 ["idfm-idfm-1097","Pompadour","idfm-idfm-1097.zip",[48.728185,2.280914,48.839286,2.585397]],
 ["idfm-idfm-1095","Plaine Saint-Denis","idfm-idfm-1095.zip",[48.824976,2.224759,49.05743,2.459346]],
 ["idfm-idfm-1063","Bièvre","idfm-idfm-1063.zip",[48.721264,2.249641,48.790066,2.332254]],
 ["idfm-idfm-78","Sénart","idfm-idfm-78.zip",[48.530987,2.257159,48.840972,2.672676]],
 ["idfm-idfm-1086","Val Parisis","idfm-idfm-1086.zip",[48.876301,2.080128,49.054145,2.358645]],
 ["idfm-idfm-1079","Lignes Île-de-France Ouest","idfm-idfm-1079.zip",[48.709779,1.703417,49.050073,2.369163]],
 ["idfm-idfm-operator-100-route-idfm-c01371","RATP — ligne 1 (métro)","idfm-idfm-operator-100-route-idfm-c01371.zip",[48.84427,2.237015,48.892199,2.4402]],
 ["idfm-idfm-operator-100-route-idfm-c01372","RATP — ligne 2 (métro)","idfm-idfm-operator-100-route-idfm-c01372.zip",[48.848452,2.276084,48.88445,2.398457]],
 ["idfm-idfm-operator-100-route-idfm-c01373","RATP — ligne 3 (métro)","idfm-idfm-operator-100-route-idfm-c01373.zip",[48.862687,2.279627,48.897211,2.41672]],
 ["idfm-idfm-operator-100-route-idfm-c01384","RATP — ligne 14 (métro)","idfm-idfm-operator-100-route-idfm-c01384.zip",[48.728245,2.312617,48.917502,2.386603]],
 ["idfm-idfm-operator-100-route-idfm-c01386","RATP — ligne 3B (métro)","idfm-idfm-operator-100-route-idfm-c01386.zip",[48.865055,2.39868,48.877137,2.408229]],
 ["idfm-idfm-operator-100-route-idfm-c01387","RATP — ligne 7B (métro)","idfm-idfm-operator-100-route-idfm-c01387.zip",[48.876912,2.364365,48.882459,2.398581]],
 ["idfm-idfm-operator-100-route-idfm-c01377","RATP — ligne 7 (métro)","idfm-idfm-operator-100-route-idfm-c01377.zip",[48.787537,2.332003,48.920371,2.410222]],
 ["idfm-idfm-operator-1054","Grisel","idfm-idfm-operator-1054.zip",[48.821901,2.291006,48.9015,2.412744]],
 ["idfm-idfm-operator-100-route-idfm-c01684","RATP — ligne T5 (tram)","idfm-idfm-operator-100-route-idfm-c01684.zip",[48.938708,2.356169,48.979639,2.390683]],
 ["idfm-idfm-1089","Express Roissy","idfm-idfm-1089.zip",[48.846978,2.255212,49.015325,2.570958]],
 ["idfm-idfm-operator-1057","Bluestation","idfm-idfm-operator-1057.zip",[48.871497,2.227264,48.892608,2.250482]],
 ["idfm-idfm-operator-231","Magical Shuttle","idfm-idfm-operator-231.zip",[48.728867,2.360727,49.004636,2.809186]],
 ["idfm-idfm-operator-100-route-idfm-c01794","RATP — ligne T6 (tram)","idfm-idfm-operator-100-route-idfm-c01794.zip",[48.780017,2.16827,48.810707,2.30268]],
 ["idfm-idfm-operator-100-route-idfm-c01795","RATP — ligne T8 (tram)","idfm-idfm-operator-100-route-idfm-c01795.zip",[48.929635,2.29475,48.960026,2.357266]],
 ["idfm-idfm-operator-043","ADP","idfm-idfm-operator-043.zip",[49.002917,2.54176,49.014006,2.607358]],
 ["idfm-idfm-operator-100-route-idfm-c01679","RATP — ligne T3b (tram)","idfm-idfm-operator-100-route-idfm-c01679.zip",[48.847152,2.274634,48.898972,2.410949]],
 ["idfm-idfm-1085","Aérobus","idfm-idfm-1085.zip",[48.878064,2.112877,49.459333,2.38672]],
 ["idfm-idfm-operator-100-route-idfm-c01391","RATP — ligne T3a (tram)","idfm-idfm-operator-100-route-idfm-c01391.zip",[48.818766,2.270608,48.847153,2.41049]],
 ["idfm-idfm-operator-100-route-idfm-c01774","RATP — ligne T7 (tram)","idfm-idfm-operator-100-route-idfm-c01774.zip",[48.714395,2.352434,48.787638,2.372184]],
 ["idfm-idfm-operator-100-route-idfm-c01383","RATP — ligne 13 (métro)","idfm-idfm-operator-100-route-idfm-c01383.zip",[48.810622,2.283655,48.94611,2.364592]],
 ["idfm-idfm-operator-100-route-idfm-c01385","RATP — ligne FUN (funiculaire)","idfm-idfm-operator-100-route-idfm-c01385.zip",[48.884519,2.341883,48.885809,2.343157]],
 ["idfm-idfm-operator-100-route-idfm-c01374","RATP — ligne 4 (métro)","idfm-idfm-operator-100-route-idfm-c01374.zip",[48.803532,2.317417,48.898183,2.358645]],
 ["idfm-idfm-operator-100-route-idfm-c01375","RATP — ligne 5 (métro)","idfm-idfm-operator-100-route-idfm-c01375.zip",[48.830965,2.355501,48.90724,2.44926]],
 ["idfm-idfm-operator-100-route-idfm-c01376","RATP — ligne 6 (métro)","idfm-idfm-operator-100-route-idfm-c01376.zip",[48.829769,2.285371,48.873839,2.402167]],
 ["idfm-idfm-operator-100-route-idfm-c01378","RATP — ligne 8 (métro)","idfm-idfm-operator-100-route-idfm-c01378.zip",[48.768752,2.278102,48.871981,2.464356]],
 ["idfm-idfm-operator-100-route-idfm-c01379","RATP — ligne 9 (métro)","idfm-idfm-operator-100-route-idfm-c01379.zip",[48.829669,2.230505,48.874633,2.442405]],
 ["idfm-idfm-operator-100-route-idfm-c01380","RATP — ligne 10 (métro)","idfm-idfm-operator-100-route-idfm-c01380.zip",[48.840695,2.228387,48.852915,2.366834]],
 ["idfm-idfm-operator-100-route-idfm-c01382","RATP — ligne 12 (métro)","idfm-idfm-operator-100-route-idfm-c01382.zip",[48.8243,2.273636,48.914229,2.38073]],
 ["idfm-idfm-operator-100-route-idfm-c01381","RATP — ligne 11 (métro)","idfm-idfm-operator-100-route-idfm-c01381.zip",[48.856621,2.348071,48.883692,2.481181]],
 ["idfm-idfm-operator-100-route-idfm-c01389","RATP — ligne T1 (tram)","idfm-idfm-operator-100-route-idfm-c01389.zip",[48.895904,2.274386,48.938709,2.469999]],
 ["idfm-idfm-operator-100-route-idfm-c01390","RATP — ligne T2 (tram)","idfm-idfm-operator-100-route-idfm-c01390.zip",[48.818954,2.21752,48.923361,2.287803]],
 ["idfm-idfm-593","Titus","idfm-idfm-593.zip",[48.861286,2.454764,48.883456,2.507047]],
 ["idfm-idfm-operator-1047-route-idfm-c02344","RATP Cap Arc Sud et Ouest — ligne T13 (tram)","idfm-idfm-operator-1047-route-idfm-c02344.zip",[48.798992,2.050612,48.914723,2.095266]],
 ["idfm-idfm-operator-1047-route-idfm-c02469","RATP Cap Arc Sud et Ouest — ligne T13 (bus)","idfm-idfm-operator-1047-route-idfm-c02469.zip",[48.799517,2.050907,48.915511,2.095183]],
 ["idfm-idfm-operator-1047-route-idfm-c02529","RATP Cap Arc Sud et Ouest — ligne T12 (tram)","idfm-idfm-operator-1047-route-idfm-c02529.zip",[48.621692,2.25654,48.725319,2.427811]],
 ["idfm-idfm-operator-100-route-idfm-c02534","RATP — ligne 13 (bus)","idfm-idfm-operator-100-route-idfm-c02534.zip",[48.894479,2.283532,48.931285,2.313812]],
 ["idfm-idfm-operator-1055-route-idfm-c02896","RATP Cap Défense Seine Ouest — ligne 426R (bus)","idfm-idfm-operator-1055-route-idfm-c02896.zip",[48.825417,2.174303,48.830342,2.197966]],
 ["idfm-idfm-1046","Transilien","idfm-idfm-1046.zip",[48.006727,1.371062,49.147959,3.409456]],
 ["idfm-idfm-71","RER","idfm-idfm-71.zip",[48.293523,2.007537,49.264286,2.7595]],
 ["mistral-telepherique-faron","Téléphérique du Faron","mistral-telepherique-faron.zip",[43.137293,5.930214,43.149344,5.93441]],
 ["atoumod-altobus-alencon","Altobus Alençon","atoumod-altobus-alencon.zip",[48.389889,-0.103566,48.536047,0.346906]],
 ["atoumod-tiva-vire-noireau","Tiva Vire au Noireau","atoumod-tiva-vire-noireau.zip",[48.830491,-0.898194,48.863375,-0.86317]],
 ["atoumod-argentanbus","ArgentanBus","atoumod-argentanbus.zip",[48.702751,-0.042665,48.755698,0.007979]],
 ["atoumod-astrobus-lisieux","Astrobus Lisieux","atoumod-astrobus-lisieux.zip",[48.916253,-0.135069,49.211093,0.421663]],
 ["atoumod-bagnoles","Bagnoles de l’Orne","atoumod-bagnoles.zip",[48.544596,-0.428659,48.560294,-0.40251]],
 ["atoumod-ibus-bernay","I’BUS Bernay","atoumod-ibus-bernay.zip",[49.068666,0.577306,49.107593,0.615749]],
 ["atoumod-bybus-bayeux","Bybus Bayeux","atoumod-bybus-bayeux.zip",[49.267287,-0.72277,49.292371,-0.673642]],
 ["atoumod-cosibus-coutances","Cosibus Coutances","atoumod-cosibus-coutances.zip",[49.033392,-1.477185,49.081875,-1.422307]],
 ["atoumod-deep-mob-dieppe","Deep Mob Dieppe","atoumod-deep-mob-dieppe.zip",[49.86508,1.033192,49.934281,1.14279]],
 ["atoumod-ficibus-fecamp","Ficibus Fécamp","atoumod-ficibus-fecamp.zip",[49.743522,0.361637,49.764194,0.415228]],
 ["atoumod-hobus-honfleur","Hobus Honfleur","atoumod-hobus-honfleur.zip",[49.383285,0.203247,49.424779,0.265582]],
 ["atoumod-le-bus-pont-audemer","Le Bus Pont-Audemer","atoumod-le-bus-pont-audemer.zip",[49.341263,0.49807,49.358354,0.548109]],
 ["atoumod-lia-le-havre","LiA Le Havre","atoumod-lia-le-havre.zip",[49.459106,0.069242,49.704922,0.366348]],
 ["atoumod-navette-pontorson","Navette Pontorson–Mont-Saint-Michel","atoumod-navette-pontorson.zip",[48.55235,-1.512975,48.632675,-1.505086]],
 ["atoumod-nemus-flers","Némus Flers","atoumod-nemus-flers.zip",[48.726472,-0.604081,48.7776,-0.54182]],
 ["atoumod-neva-granville","Néva Granville","atoumod-neva-granville.zip",[48.797412,-1.609871,48.920103,-1.395541]],
 ["atoumod-rezobus-caux-seine","Rézo’Bus Caux Seine","atoumod-rezobus-caux-seine.zip",[49.460448,0.45775,49.659918,0.771478]],
 ["atoumod-semo-seine-eure","Semo Seine-Eure","atoumod-semo-seine-eure.zip",[49.154514,1.010105,49.324795,1.353031]],
 ["atoumod-slam-saint-lo","SLAM Saint-Lô","atoumod-slam-saint-lo.zip",[48.983294,-1.13781,49.130039,-0.954416]],
 ["atoumod-nomad-train","Nomad Train Normandie","atoumod-nomad-train.zip",[43.302666,-1.750536,50.636577,5.380407]],
 ["atoumod-sngo-vernon","SN’go Vernon–Les Andelys","atoumod-sngo-vernon.zip",[49.010406,1.358182,49.25707,1.60864]],
 ["atoumod-astuce-rouen","Astuce Rouen","atoumod-astuce-rouen.zip",[49.262402,0.780057,49.53909,1.259097]],
 ["atoumod-transurbain-evreux","Transurbain Évreux","atoumod-transurbain-evreux.zip",[48.96367,1.064164,49.077336,1.190589]],
 ["atoumod-twisto-caen","Twisto Caen","atoumod-twisto-caen.zip",[49.074348,-0.561451,49.30608,-0.173596]],
 ["atoumod-vikibus-yvetot","Vikibus Yvetot","atoumod-vikibus-yvetot.zip",[49.606407,0.736705,49.629421,0.787949]],
 ["atoumod-cap-cotentin","Cap Cotentin","atoumod-cap-cotentin.zip",[48.104003,-1.944424,49.715702,-1.259287]],
 ["atoumod-nomad-car","Nomad Car Normandie","atoumod-nomad-car.zip",[48.226366,-1.622733,50.066253,1.784709]],
 ["atoumod-moca-caux-austreberthe","MOCA Caux-Austreberthe","atoumod-moca-caux-austreberthe.zip",[49.527376,0.930636,49.574154,0.96666]],
 ["jvmalin-amelys-montargis","Amelys Montargis","jvmalin-amelys-montargis.zip",[47.905998,2.609757,48.051132,2.81328]],
 ["jvmalin-azalys-blois","Azalys Blois","jvmalin-azalys-blois.zip",[47.460381,1.030837,47.732346,1.500264]],
 ["jvmalin-agglobus-bourges","Agglobus Bourges","jvmalin-agglobus-bourges.zip",[46.944756,2.204658,47.176311,2.535418]],
 ["jvmalin-fil-bleu-tours","Fil Bleu Tours","jvmalin-fil-bleu-tours-part-01.zip",[47.315681,0.486719,47.493298,0.850187]],
 ["jvmalin-fil-bleu-tours_part_2","Fil Bleu Tours","jvmalin-fil-bleu-tours-part-02.zip",[47.315681,0.486719,47.493298,0.850187]],
 ["jvmalin-fil-bleu-tours_part_3","Fil Bleu Tours","jvmalin-fil-bleu-tours-part-03.zip",[47.315681,0.486719,47.493298,0.850187]],
 ["jvmalin-fil-bleu-tours_part_4","Fil Bleu Tours","jvmalin-fil-bleu-tours-part-04.zip",[47.315681,0.486719,47.493298,0.850187]],
 ["jvmalin-filibus-chartres","Filibus Chartres","jvmalin-filibus-chartres.zip",[48.26432,1.23771,48.58905,1.707792]],
 ["jvmalin-horizon-chateauroux","HORIZON Châteauroux","jvmalin-horizon-chateauroux.zip",[46.673225,1.559362,46.894806,1.893637]],
 ["jvmalin-linead-dreux","Linéad Dreux","jvmalin-linead-dreux.zip",[48.525814,0.9005,48.933815,1.555579]],
 ["jvmalin-vib-vierzon","Le VIB Vierzon","jvmalin-vib-vierzon.zip",[47.199833,2.038361,47.240067,2.109879]],
 ["jvmalin-move-vendomois","MOVE Vendômois","jvmalin-move-vendomois.zip",[47.744907,0.686523,47.829418,1.101814]],
 ["jvmalin-nosbus-nogent","Nosbus Nogent-le-Rotrou","jvmalin-nosbus-nogent.zip",[48.31118,0.798079,48.331253,0.842601]],
 ["jvmalin-remi-18","Rémi Car 18","jvmalin-remi-18.zip",[46.547497,1.81039,47.559483,3.02381]],
 ["jvmalin-remi-28","Rémi Car 28","jvmalin-remi-28.zip",[47.390167,0.692893,48.867382,2.00821]],
 ["jvmalin-remi-36","Rémi Car 36","jvmalin-remi-36.zip",[46.434139,0.335014,47.390419,2.393877]],
 ["jvmalin-remi-37","Rémi Car 37","jvmalin-remi-37.zip",[46.734516,-0.083938,47.668812,1.354189]],
 ["jvmalin-remi-41","Rémi Car 41","jvmalin-remi-41.zip",[47.221279,0.853137,48.082188,2.066522]],
 ["jvmalin-remi-45","Rémi Car 45","jvmalin-remi-45.zip",[47.49054,1.530112,48.436848,3.085756]],
 ["jvmalin-tao-orleans","TAO Orléans","jvmalin-tao-orleans-part-01.zip",[47.804367,1.801197,47.972282,2.0709]],
 ["jvmalin-tao-orleans_part_2","TAO Orléans","jvmalin-tao-orleans-part-02.zip",[47.804367,1.801197,47.972282,2.0709]],
 ["jvmalin-tao-orleans_part_3","TAO Orléans","jvmalin-tao-orleans-part-03.zip",[47.804367,1.801197,47.972282,2.0709]],
 ["jvmalin-tao-orleans_part_4","TAO Orléans","jvmalin-tao-orleans-part-04.zip",[47.804367,1.801197,47.972282,2.0709]],
 ["jvmalin-tao-orleans_part_5","TAO Orléans","jvmalin-tao-orleans-part-05.zip",[47.804367,1.801197,47.972282,2.0709]],
 ["jvmalin-tao-orleans_part_6","TAO Orléans","jvmalin-tao-orleans-part-06.zip",[47.804367,1.801197,47.972282,2.0709]],
 ["jvmalin-tigr-issoudun","TIG+R Issoudun","jvmalin-tigr-issoudun.zip",[46.826035,1.91983,47.08519,2.124172]],
 ["jvmalin-le-bus-amboise","Le Bus Amboise","jvmalin-le-bus-amboise.zip",[47.400944,0.980935,47.421532,1.026225]],
 ["lio-interurbain-occitanie","liO — cars interurbains Occitanie","lio-interurbain-occitanie.zip",[42.367208,-0.368846,45.778791,4.80963]],
 ["cars-region-nouvelle-aquitaine","Cars Région Nouvelle-Aquitaine","cars-region-nouvelle-aquitaine.zip",[42.751541,-1.555172,47.217964,3.100622]],
 ["pdl-irigo-angers","IRIGO Angers","pdl-irigo-angers.zip",[47.34288,-0.751186,47.616505,-0.296042]],
 ["pdl-brevibus","Brévibus","pdl-brevibus.zip",[47.20343,-2.175259,47.268318,-2.042087]],
 ["pdl-tul-laval","TUL Laval","pdl-tul-laval.zip",[47.986195,-1.067463,48.182369,-0.630723]],
 // 24/12/2026 : vérification nationale de bout en bout — import PAN (scripts/import_pan_static_gtfs.py) :
 // navette saisonnière littorale de Pornic Agglo Pays de Retz (2 lignes, 37 arrêts, Sainte-Marie-sur-Mer ↔ Le Clion-sur-Mer).
 ['navettes-pornic','Navettes Pornic (Pornic Agglo Pays de Retz)','navettes-pornic.zip',[47.111371,-2.133577,47.124904,-2.054437]],
 ["pdl-naolib-nantes","Naolib Nantes","pdl-naolib-nantes-part-01.zip",[47.122986,-1.778301,47.339466,-1.347233]],
 ["pdl-naolib-nantes_part_2","Naolib Nantes","pdl-naolib-nantes-part-02.zip",[47.122986,-1.778301,47.339466,-1.347233]],
 ["pdl-naolib-nantes_part_3","Naolib Nantes","pdl-naolib-nantes-part-03.zip",[47.122986,-1.778301,47.339466,-1.347233]],
 ["pdl-naolib-nantes_part_4","Naolib Nantes","pdl-naolib-nantes-part-04.zip",[47.122986,-1.778301,47.339466,-1.347233]],
 ["pdl-naolib-nantes_part_5","Naolib Nantes","pdl-naolib-nantes-part-05.zip",[47.122986,-1.778301,47.339466,-1.347233]],
 ["pdl-naolib-nantes_part_6","Naolib Nantes","pdl-naolib-nantes-part-06.zip",[47.122986,-1.778301,47.339466,-1.347233]],
 ["pdl-naolib-nantes_part_7","Naolib Nantes","pdl-naolib-nantes-part-07.zip",[47.122986,-1.778301,47.339466,-1.347233]],
 ["pdl-naolib-nantes_part_8","Naolib Nantes","pdl-naolib-nantes-part-08.zip",[47.122986,-1.778301,47.339466,-1.347233]],
 ["pdl-naolib-nantes_part_9","Naolib Nantes","pdl-naolib-nantes-part-09.zip",[47.122986,-1.778301,47.339466,-1.347233]],
 ["pdl-naolib-nantes_part_10","Naolib Nantes","pdl-naolib-nantes-part-10.zip",[47.122986,-1.778301,47.339466,-1.347233]],
 ["pdl-naolib-nantes_part_11","Naolib Nantes","pdl-naolib-nantes-part-11.zip",[47.122986,-1.778301,47.339466,-1.347233]],
 ["pdl-naolib-nantes_part_12","Naolib Nantes","pdl-naolib-nantes-part-12.zip",[47.122986,-1.778301,47.339466,-1.347233]],
 ["pdl-naolib-nantes_part_13","Naolib Nantes","pdl-naolib-nantes-part-13.zip",[47.122986,-1.778301,47.339466,-1.347233]],
 ["pdl-naolib-nantes_part_14","Naolib Nantes","pdl-naolib-nantes-part-14.zip",[47.122986,-1.778301,47.339466,-1.347233]],
 ["pdl-choletbus","Choletbus","pdl-choletbus.zip",[46.996525,-1.025293,47.200306,-0.365312]],
 ["pdl-oleane-les-sables","OLEANE Les Sables-d’Olonne","pdl-oleane-les-sables.zip",[46.476704,-1.81103,46.606007,-1.669963]],
 ["pdl-illygo","illyGO","pdl-illygo.zip",[47.817245,-0.150787,48.194958,0.5391]],
 ["pdl-sovetours","SOVETOURS","pdl-sovetours.zip",[46.44981,-0.825715,46.476505,-0.782197]],
 ["pdl-yceo-saint-nazaire","Ycéo Saint-Nazaire","pdl-yceo-saint-nazaire.zip",[47.236698,-2.34973,47.455299,-2.01425]],
 ["pdl-impulsyon-la-roche","Impulsyon La Roche-sur-Yon","pdl-impulsyon-la-roche.zip",[46.573444,-1.571489,46.745117,-1.230544]],
 ["pdl-aleop-sarthe","Aléop en Sarthe","pdl-aleop-sarthe.zip",[47.643642,-0.34185,48.439854,0.799541]],
 ["pdl-aleop-vendee","Aléop en Vendée","pdl-aleop-vendee.zip",[46.152397,-2.299102,47.075844,-0.808353]],
 ["pdl-aleop-ler","Aléop Lignes Express régionales","pdl-aleop-ler.zip",[46.152397,-2.26441,48.001759,0.335553]],
 ["pdl-aleop-mayenne","Aléop en Mayenne","pdl-aleop-mayenne.zip",[47.464859,-1.374651,48.480667,0.099065]],
 ["pdl-aleop-loire-atlantique","Aléop en Loire-Atlantique","pdl-aleop-loire-atlantique.zip",[46.861324,-2.219055,47.68713,-1.017468]],
 ["pdl-aleop-maine-et-loire","Aléop en Maine-et-Loire","pdl-aleop-maine-et-loire.zip",[47.012371,-1.372049,47.83136,0.161452]],
 ["pdl-reso-sable","Réso Sablé-sur-Sarthe","pdl-reso-sable.zip",[47.822269,-0.362821,47.857777,-0.295294]],
 ["pdl-heoh-clisson","héoh Clisson","pdl-heoh-clisson.zip",[47.076775,-1.286229,47.09597,-1.239642]],
 ["bretagne-star-rennes","STAR Rennes","bretagne-star-rennes-part-01.zip",[47.939335,-1.946498,48.299796,-1.478292]],
 ["bretagne-star-rennes_part_2","STAR Rennes","bretagne-star-rennes-part-02.zip",[47.939335,-1.946498,48.299796,-1.478292]],
 ["bretagne-star-rennes_part_3","STAR Rennes","bretagne-star-rennes-part-03.zip",[47.939335,-1.946498,48.299796,-1.478292]],
 ["bretagne-star-rennes_part_4","STAR Rennes","bretagne-star-rennes-part-04.zip",[47.939335,-1.946498,48.299796,-1.478292]],
 ["bretagne-lineotim-morlaix","Linéotim Morlaix urbain","bretagne-lineotim-morlaix.zip",[48.534459,-3.866818,48.612128,-3.790099]],
 ["lisatis-lavaur","LISATIS (Lavaur)","lisatis-lavaur.zip",[43.662,1.776,43.733,1.849]],
 ["lislenbus","Lislenbus (Lisle-sur-Tarn)","lislenbus.zip",[43.819,1.77,43.883,1.843]],
 ["saint-sulpice-tarn","Saint-Sulpice-la-Pointe","saint-sulpice-tarn.zip",[43.737,1.641,43.798,1.723]],
 ["navette-gaillac","La Navette Gaillac","navette-gaillac.zip",[43.863,1.851,43.94,1.938]],
 ["navette-graulhet","La Navette Graulhet","navette-graulhet.zip",[43.735,1.941,43.792,2.042]],
 ["passe-pont-rabastens","Le Passe Pont Rabastens Couffouleux","passe-pont-rabastens.zip",[43.75,1.65,43.9,1.85]],
 ["libea-albi-periurbain","LibéA Albi périurbain","libea-albi-periurbain.zip",[43.65,1.75,44.2,2.5]],
 ["libea-albi-navettes","LibéA Albi navettes","libea-albi-navettes.zip",[43.65,1.75,44.2,2.5]],
 ["libea-albi-urbain","LibéA Albi urbain","libea-albi-urbain.zip",[43.8,1.95,44.05,2.3]],
 ["plm-paray","PLM Paray-le-Monial","plm-paray.zip",[46.38,4.03,46.50,4.18]],
 ["monten-bus-monteux","Mont'en Bus Monteux","monten-bus-monteux.zip",[43.98,4.91,44.10,5.04]],
 ["sorgen-bus-sorgues","Sorg'en Bus Sorgues","sorgen-bus-sorgues.zip",[43.97,4.79,44.08,4.98]],
 ["uggo-gard-rhodanien","UGGO Gard rhodanien","uggo-gard-rhodanien.zip",[43.91,4.29,44.40,4.84]],
 ["bastibus-villefranche","Bastibus Villefranche-de-Rouergue","bastibus-villefranche.zip",[44.28,1.96,44.42,2.12]],
 ["tub-decazeville","TUB Decazeville","tub-decazeville.zip",[44.45,2.15,44.65,2.4]],
 ["agglobus-rodez","Agglobus Rodez","agglobus-rodez.zip",[44.25,2.45,44.45,2.75]],
 ["mio-millau","Mio Millau","mio-millau.zip",[44.04,2.99,44.15,3.15]],
 ["cars-region-lot-et-garonne","Cars Régionaux 47","cars-region-lot-et-garonne.zip",[43.9,-0.1,45,1.15]],
 ["cars-region-pyrenees-atlantiques","Cars Régionaux 64","cars-region-pyrenees-atlantiques.zip",[42.75,-1.85,43.65,0.15]],
 ["navette-oloron","La Navette Oloron","navette-oloron.zip",[43.14,-0.67,43.23,-0.55]],
 ["proxbus-jalle","Proxbus Jalle Eau Bourde","proxbus-jalle.zip",[44.6,-0.95,44.9,-0.5]],
 ["yego-macs","Yego MACS","yego-macs.zip",[43.45,-1.55,43.95,-1.05]],
 ["figeac-le-bus","Figeac – Le Bus","figeac-le-bus.zip",[44.551,1.955,44.648,2.065]],
 ["sarlat-bus","Sarlat Bus","sarlat-bus.zip",[44.838,1.186,44.941,1.258]],
 ["tm-montauban-urbain","Transports Montalbanais","tm-montauban-urbain.zip",[43.85,1.15,44.2,1.6]],
 ["tm-montauban-periurbain","TGM Montauban périurbain","tm-montauban-periurbain.zip",[43.85,1.15,44.2,1.6]],
["bretagne-lineotim-periurbain","Linéotim Morlaix périurbain","bretagne-lineotim-periurbain.zip",[48.46243,-3.9692,48.71194,-3.58751]],
["bretagne-qub-quimper","QUB Quimper","bretagne-qub-quimper.zip",[47.911367,-4.229707,48.151912,-3.869734]],
 ["bretagne-tub-saint-brieuc","TUB Saint-Brieuc","bretagne-tub-saint-brieuc.zip",[48.307588,-3.03629,48.666517,-2.631844]],
 ["bretagne-mat-saint-malo","MAT Saint-Malo","bretagne-mat-saint-malo.zip",[48.486236,-2.02638,48.705359,-1.795744]],
 ["bretagne-kiceo-vannes","Kicéo Vannes","bretagne-kiceo-vannes.zip",[47.490644,-2.952535,47.825011,-2.525686]],
 ["bretagne-aleop-finistere","BreizhGo en Finistère","bretagne-aleop-finistere.zip",[47.795987,-4.780532,48.723448,-3.55058]],
 ["bretagne-bibus-brest","Bibus Brest","bretagne-bibus-brest.zip",[48.341685,-4.622326,48.457162,-4.339396]],
 ["bretagne-izilo-lorient","Izilo Lorient","bretagne-izilo-lorient.zip",[47.627059,-3.526621,48.018682,-3.065159]],
 ["bretagne-aleop-cotes-armor","BreizhGo en Côtes d’Armor","bretagne-aleop-cotes-armor.zip",[48.18864,-3.561181,48.863939,-1.928488]],
 ["bretagne-distribus-lamballe","Distribus Lamballe","bretagne-distribus-lamballe.zip",[48.453294,-2.562996,48.636547,-2.436293]],
 ["bretagne-tbk-quimperle","TBK Quimperlé","bretagne-tbk-quimperle.zip",[47.76648,-3.805557,48.086078,-3.332212]],
 ["bretagne-arbus-landerneau","Ar Bus Landerneau","bretagne-arbus-landerneau.zip",[48.436129,-4.289596,48.466082,-4.228516]],
 ["bretagne-guingamp-paimpol","Guingamp-Paimpol Mobilité","bretagne-guingamp-paimpol.zip",[48.543272,-3.196483,48.821057,-2.967586]],
 ["bretagne-coralie-concarneau","Coralie Concarneau","bretagne-coralie-concarneau.zip",[47.788605,-3.973887,48.043617,-3.694708]],
 ["bretagne-tudbus-douarnenez","Tud’Bus Douarnenez","bretagne-tudbus-douarnenez.zip",[48.039771,-4.416537,48.100424,-4.257099]],
 ["bretagne-auraybus","Auray Bus","bretagne-auraybus.zip",[47.660061,-3.02625,47.689668,-2.959164]],
 ["bretagne-pondibus-pontivy","PondiBUS et MOOVI","bretagne-pondibus-pontivy.zip",[48.037738,-2.986288,48.087405,-2.886475]],
 ["bretagne-aleop-ille-et-vilaine","BreizhGo en Ille-et-Vilaine","bretagne-aleop-ille-et-vilaine.zip",[47.721656,-3.562317,48.649071,-1.125251]],
 ["bretagne-tilt-lannion","TILT Lannion","bretagne-tilt-lannion.zip",[48.577213,-3.834531,48.836352,-3.297218]],
 ["bretagne-surf-fougeres","SURF Fougères","bretagne-surf-fougeres.zip",[48.319667,-1.234321,48.37095,-1.147296]],
 ["bretagne-riv-ploermel","RIV Ploërmel","bretagne-riv-ploermel.zip",[47.864667,-2.563861,48.084417,-2.282444]],
 ["bretagne-aleop-morbihan","BreizhGo en Morbihan","bretagne-aleop-morbihan.zip",[47.478376,-3.606616,48.514088,-2.056498]],
 ['aura-arche-agglo','Arche Agglo Le Bus (Tain–Tournon)','reseau-urbain-arche-agglo.zip',[45.013,4.608,45.145,5.033]],
 // 24/12/2026 : escargot élargi (AURA + BFC vérifiés complets via recoupement Mobility Database) — sondage NAQ/PACA.
 ['carabus-royan',"Cara'bus (Royan Atlantique)",'carabus-royan.zip',[45.55,-1.15,45.72,-0.85]],
 // Référentiel fédéré choisi par Laurent plutôt qu'un câblage réseau par réseau (Ciotabus, Marcoulines, lebateau/Frioul,
 // Bus des Cigales, Côte Bleue, Cassis-Carnoux-Roquefort, Bus des Collines, CPA… RTM et Aix en Bus restent câblés à part).
 ['amp-referentiel','Métropole Aix-Marseille-Provence (référentiel complet)','amp-referentiel.zip',[43.15,4.85,43.75,5.75]],
];
const GTFS_CACHE_TTL_MS=12*3600*1000;
async function gtfsCacheFetch(r,url,init){
 const key=typeof url==='string'?url:url?.url||'';
 if(!r.caches||!/\/data\/gtfs\/[^/?]+\.zip(\?|$)/.test(key))return r.fetch(url,init);
 const cache=await r.caches.open('cp-gtfs-zips').catch(()=>null);
 const hit=await cache?.match(key).catch(()=>null);
 if(hit&&Date.now()-Number(hit.headers.get('x-cp-saved'))<GTFS_CACHE_TTL_MS)return hit;
 const response=await r.fetch(url,init);
 if(cache&&response.ok){
  const copy=response.clone(),headers=new Headers(copy.headers);
  headers.set('x-cp-saved',String(Date.now()));
  await cache.put(key,new Response(copy.body,{status:copy.status,headers})).catch(()=>{});
 }
 return response;
}
const BOARDING_BACKUPS={
 "aura-lva":{format:"EXACT",url:"https://www.data.gouv.fr/api/1/datasets/r/4e87a135-b46e-46b3-8aaa-0233ec3c242a"},
 "envia_arles":{format:"EXACT",url:"https://www.data.gouv.fr/api/1/datasets/r/9e97f7df-891f-4ae4-8d90-0e37dc822837"},
 "astuce_rouen":{format:"EXACT",url:"https://www.data.gouv.fr/api/1/datasets/r/04647b22-2acc-46b2-b06b-67025acb823c"},
 "lia_le_havre":{format:"EXACT",url:"https://www.data.gouv.fr/api/1/datasets/r/ef4eb4af-71ed-4878-8c2b-d77604037799"},
 "kiceo_vannes":{allowForecast:true,url:"https://proxy.transport.data.gouv.fr/resource/kiceo-vannes-gtfs-rt-trip-update"},
};
const BOARDING_REALTIME_FEEDS={
 "leo_auxerre":{format:"LEO37",name:"Léo Auxerre",url:"https://www.data.gouv.fr/api/1/datasets/r/8ce98543-0431-419e-811b-b1afa129a6c9"},
 "navettes-tignes":{format:"ZENBUS",allowForecast:true,name:"Navettes Tignes",url:"https://www.data.gouv.fr/api/1/datasets/r/a93d2e49-c4c3-4f8c-8e03-ce346c2d53b2"},
 "na-30direct-bordeaux":{format:"ZENBUS",allowForecast:true,name:"30 Direct Bordeaux Aéroport",url:"https://www.data.gouv.fr/api/1/datasets/r/372463bd-d7b4-4668-a9b5-bd71a28f389d"},
 "bretagne-tilt-lannion":{format:"TILT",allowForecast:"sameDay",name:"TILT Lannion",url:"https://www.data.gouv.fr/api/1/datasets/r/efbce591-9baa-430d-a60b-6066d6d891cb"},
 "zou-transdev-rail":{format:"EXACT",selective:true,name:"ZOU ! Transdev Rail Sud Intermétropole",url:"https://www.data.gouv.fr/api/1/datasets/r/74db080b-3d7c-4f30-8811-b344e79f4092"},
 "atoumod-altobus-alencon":{format:"EXACT",selective:true,name:"Altobus Alençon",url:"https://proxy.transport.data.gouv.fr/resource/atoumod-gtfs-rt-trip-update"},
 "atoumod-astuce-rouen":{format:"EXACT",selective:true,name:"Astuce Rouen",url:"https://proxy.transport.data.gouv.fr/resource/atoumod-gtfs-rt-trip-update"},
 "atoumod-cap-cotentin":{format:"EXACT",selective:true,name:"Cap Cotentin",url:"https://proxy.transport.data.gouv.fr/resource/atoumod-gtfs-rt-trip-update"},
 "atoumod-lia-le-havre":{format:"EXACT",selective:true,name:"LiA Le Havre",url:"https://proxy.transport.data.gouv.fr/resource/atoumod-gtfs-rt-trip-update"},
 "atoumod-nomad-train":{format:"EXACT",selective:true,name:"Nomad Train Normandie",url:"https://proxy.transport.data.gouv.fr/resource/atoumod-gtfs-rt-trip-update"},
 "toutenbus":{format:"AUBENAS",allowForecast:true,name:"Tout’enbus Aubenas",url:"https://www.data.gouv.fr/api/1/datasets/r/af576ebf-d3a4-4a0f-b692-8ee580cb1877"},
 "max_mende":{format:"ZENBUS",allowForecast:true,name:"Max Mende Mobilités",url:"https://www.data.gouv.fr/api/1/datasets/r/9b9013ec-4cbb-4f18-b44a-1e94088320a8"},
 "jvmalin-vib-vierzon":{format:"VIERZON",allowForecast:true,name:"Le VIB Vierzon",url:"https://proxy.transport.data.gouv.fr/resource/le-vib-vierzon-gtfs-rt-trip-update"},
 "atoumod-ibus-bernay":{format:"BERNAY",allowForecast:true,name:"I’Bus Bernay",url:"https://www.data.gouv.fr/api/1/datasets/r/622b4abe-e029-4a6b-bd59-ef849e9b005f"},
 "atoumod-moca-caux-austreberthe":{format:"MOCA",allowForecast:true,name:"MOCA Caux-Austreberthe",url:"https://proxy.transport.data.gouv.fr/resource/moca-caux-austreberthe-gtfs-rt-trip-update"},
 "jvmalin-move-vendomois":{format:"VENDOME",allowForecast:true,name:"MOVE Vendômois",url:"https://www.data.gouv.fr/api/1/datasets/r/68fc6b99-b51c-4a3c-9740-2edbc4a705bf"},
 "jvmalin-nosbus-nogent":{format:"NOGENT",allowForecast:true,name:"Nosbus Nogent-le-Rotrou",url:"https://www.data.gouv.fr/api/1/datasets/r/8bd532f4-8813-4313-be7c-304b8f8f47a7"},
 "pdl-illygo":{format:"ILLYGO",allowForecast:true,name:"illyGO",url:"https://www.data.gouv.fr/api/1/datasets/r/476d53cd-374b-41b7-b11a-a158cc9abfaa"},
 "pdl-brevibus":{format:"BREVIBUS",allowForecast:true,name:"Brévibus",url:"https://www.data.gouv.fr/api/1/datasets/r/dd56dfc5-85b6-43f9-8b1b-8eebd4cb2c2e"},
 "pdl-reso-sable":{format:"SABLE_SUR_SARTHE",allowForecast:true,name:"Réso Sablé-sur-Sarthe",url:"https://www.data.gouv.fr/api/1/datasets/r/0fbf9dc8-d2db-405d-ade4-fdd04a6f8272"},
 "ruban":{format:"RUBAN",allowForecast:true,name:"Ruban Bourgoin-Jallieu",url:"https://www.data.gouv.fr/api/1/datasets/r/120182b0-e338-4917-b2bb-ee37b60de1ba"},
 "tisseo_toulouse":{selective:true,byRoute:true,format:"PLANNED4",name:"Tisséo Toulouse",url:"https://www.data.gouv.fr/api/1/datasets/r/b2343456-4e73-4e5e-bf0f-e8cab63357a8"},
 "naolib_nantes":{selective:true,byRoute:true,format:"PLANNED4",name:"Naolib Nantes",url:"https://proxy.transport.data.gouv.fr/resource/naolib-nantes-gtfs-rt-trip-update"},
 "zest_menton":{format:"PLANNED4",name:"Zest Menton",url:"https://proxy.transport.data.gouv.fr/resource/zest-menton-riviera-gtfs-rt-trip-update"},
 "tao_orleans":{selective:true,byRoute:true,format:"TAO",name:"TAO Orléans",url:"https://www.data.gouv.fr/api/1/datasets/r/671f5967-4bb9-4eca-bba6-db47dc970c31"},
 "lia_le_havre":{format:"LIA",name:"LiA Le Havre",url:"https://www.data.gouv.fr/api/1/datasets/r/80da0245-2ec7-4afb-bc7e-5b74f33e3f94"},
 "citea":{format:"CITEA",allowForecast:"sameDay",name:"Citéa Valence Romans",url:"https://proxy.transport.data.gouv.fr/resource/citea-valence-gtfs-rt-trip-update"},
 "aura-chamonix":{format:"CHAMONIX",allowForecast:"sameDay",name:"Chamonix Mobilité",url:"https://www.data.gouv.fr/api/1/datasets/r/977dbe7b-37a6-447b-ba35-574042301471"},
 "artis_arras":{format:"ARTIS",allowForecast:"sameDay",name:"Artis Arras",url:"https://www.data.gouv.fr/api/1/datasets/r/058d6107-7dd7-4caf-a22d-127cb3f6e0e3"},
 "ge_sitac":{allowForecast:"sameDay",name:"SITAC Châlons-en-Champagne",url:"https://proxy.transport.data.gouv.fr/resource/fluo-sitac-chalons-gtfs-rt-trip-update"},
 "pan_evad":{delayOnly:true,name:"ÉVA’D Évian",url:"https://www.data.gouv.fr/api/1/datasets/r/a8779e50-c43e-4f8d-a7f7-f4f95eeed38a"},
 "lisatis-lavaur":{allowForecast:"sameDay",name:"LISATIS Lavaur",url:"https://www.data.gouv.fr/api/1/datasets/r/eb530fc3-b08f-42a2-a669-0eeeeecee32d"},
 rubis:{format:"RUBIS",name:"Rubis Bourg-en-Bresse",url:"https://proxy.transport.data.gouv.fr/resource/rubis-bourg-en-bresse-gtfs-rt-trip-update"},
 // Les moteurs partageant une URL réutilisent le même instantané.
 "tbm_bordeaux":{selective:true,allowForecast:"sameDay",format:"TBM",name:"TBM (Bordeaux Métropole)",url:"https://www.data.gouv.fr/api/1/datasets/r/bd01907f-4756-43f4-8eb3-6a9650d6e4b5"},
 "pan_mouveo":{selective:true,allowForecast:"sameDay",name:"Mouvéo (Épernay)",url:"https://proxy.transport.data.gouv.fr/resource/fluo-mouveo-eprenay-gtfs-rt-trip-update"},
 "pan_respire":{selective:true,allowForecast:"sameDay",name:"RespiRé (île de Ré)",url:"https://www.data.gouv.fr/api/1/datasets/r/89a81efd-a8f4-4558-9988-9e7c56ab15fe"},
 "pan_mobius":{selective:true,allowForecast:"sameDay",name:"Möbius (Angoulême)",url:"https://proxy.transport.data.gouv.fr/resource/mobius-angouleme"},
 "pan_titus":{selective:true,allowForecast:"sameDay",name:"Titus (Rosny-sous-Bois)",url:"https://www.data.gouv.fr/api/1/datasets/r/7dd97f96-2fb2-4647-8498-ef234ed0faaa"},
 "pan_buss":{selective:true,allowForecast:"sameDay",name:"Buss (Saintes)",url:"https://www.data.gouv.fr/api/1/datasets/r/47aa1c93-4868-47da-ae43-e2fcbce3575f"},
 "pan_rezo_bus":{selective:true,allowForecast:"sameDay",name:"Rézo’Bus (Caux Seine)",url:"https://www.data.gouv.fr/api/1/datasets/r/ea44be8d-36ef-4aac-b56f-98b78eb54382"},
 "pan_txik_txak":{selective:true,allowForecast:"sameDay",name:"TXIK TXAK (Pays basque)",url:"https://www.data.gouv.fr/api/1/datasets/r/a228fac6-b0ab-44f5-b2e8-a6e47b9c1b98"},
 "pan_cap_cotentin":{selective:true,allowForecast:"sameDay",name:"Cap Cotentin (Cherbourg)",url:"https://www.data.gouv.fr/api/1/datasets/r/c94af528-293f-406f-a96f-bf847bcb252a"},
 // Les moteurs partageant une URL réutilisent le même instantané.
 "zou_proximite_sophia":{selective:true,allowForecast:"sameDay",name:"ZOU ! Proximité (Nice, Sophia Antipolis, Grasse, Cannes)",url:"https://www.data.gouv.fr/api/1/datasets/r/d1800803-0761-4863-81ca-45348645cdee"},
 "zou_proximite_nice_menton":{selective:true,allowForecast:"sameDay",name:"ZOU ! Proximité (Nice, Monaco, Menton)",url:"https://www.data.gouv.fr/api/1/datasets/r/d1800803-0761-4863-81ca-45348645cdee"},
 "zou_proximite_paillon":{selective:true,allowForecast:"sameDay",name:"ZOU ! Proximité (Nice, Contes, L’Escarène, Lucéram et Peille)",url:"https://www.data.gouv.fr/api/1/datasets/r/d1800803-0761-4863-81ca-45348645cdee"},
 "zou_proximite_nice_vallees":{selective:true,allowForecast:"sameDay",name:"ZOU ! Proximité (Nice, Valberg, Guillaumes, Entraunes)",url:"https://www.data.gouv.fr/api/1/datasets/r/d1800803-0761-4863-81ca-45348645cdee"},
 "zou_proximite_forcalquier":{selective:true,allowForecast:"sameDay",name:"ZOU ! Proximité (Avignon, Apt, Forcalquier, Manosque, Digne)",url:"https://www.data.gouv.fr/api/1/datasets/r/d1800803-0761-4863-81ca-45348645cdee"},
 "zou-intermetropole":{selective:true,allowForecast:"sameDay",name:"ZOU ! Intermétropole",url:"https://www.data.gouv.fr/api/1/datasets/r/2a41e875-bec6-45d2-ac20-6cc4c06266cc"},
 "zou-ter-express":{selective:true,allowForecast:"sameDay",name:"ZOU ! TER Express",url:"https://www.data.gouv.fr/api/1/datasets/r/2a41e875-bec6-45d2-ac20-6cc4c06266cc"},
 "bibus_brest":{selective:true,allowForecast:"sameDay",name:"Bibus (Brest Métropole)",url:"https://proxy.transport.data.gouv.fr/resource/bibus-brest-gtfs-rt-trip-update"},
 "agglobus_bourges":{selective:true,allowForecast:"sameDay",name:"Agglobus (Bourges)",url:"https://proxy.transport.data.gouv.fr/resource/agglobus-bourges-gtfs-rt-trip-update"},
 "zou_express_nord":{selective:true,allowForecast:"sameDay",name:"ZOU ! Express (Alpes du Sud)",url:"https://www.data.gouv.fr/api/1/datasets/r/2a41e875-bec6-45d2-ac20-6cc4c06266cc"},
 "zou_proximite_nord":{selective:true,allowForecast:"sameDay",name:"ZOU ! Proximité (Hautes-Alpes, Vaucluse nord)",url:"https://www.data.gouv.fr/api/1/datasets/r/d1800803-0761-4863-81ca-45348645cdee"},
 "zou-proximite-paca":{selective:true,allowForecast:"sameDay",name:"ZOU Proximité (cars régionaux PACA)",url:"https://www.data.gouv.fr/api/1/datasets/r/d1800803-0761-4863-81ca-45348645cdee"},
 "zou-express-paca":{selective:true,allowForecast:"sameDay",name:"ZOU Express (cars régionaux PACA)",url:"https://www.data.gouv.fr/api/1/datasets/r/2a41e875-bec6-45d2-ac20-6cc4c06266cc"},
 // Les moteurs partageant une URL réutilisent le même instantané.
 "reseau-urbain-linead":{allowForecast:"sameDay",name:"Linead — Dreux et environs",url:"https://www.data.gouv.fr/api/1/datasets/r/cf98048e-7419-46ec-a1e3-36a34e1e11a9"},
 "paca-lignes-azur":{allowForecast:"sameDay",name:"Lignes d’Azur",url:"https://www.data.gouv.fr/api/1/datasets/r/af3f0734-ef07-468e-b8c9-aed97e4c8a32"},
 "national-ilevia-lille":{allowForecast:"sameDay",name:"ilévia Métropole Européenne de Lille",url:"https://proxy.transport.data.gouv.fr/resource/ilevia-lille-gtfs-rt"},
 "bretagne-vitobus-vitre":{allowForecast:"sameDay",name:"Vitobus Vitré",url:"https://www.data.gouv.fr/api/1/datasets/r/19c43179-d9c2-46b1-972b-508729e9cc5b"},
 "hdf-marineo-regulier":{allowForecast:"sameDay",name:"Marinéo Boulonnais",url:"https://proxy.transport.data.gouv.fr/resource/marineo-boulonnais-gtfs-rt-trip-update"},
 "tac":{allowForecast:"sameDay",name:"TAC Annemasse",url:"https://proxy.transport.data.gouv.fr/resource/tac-annemasse-gtfs-rt-trip-update"},
 "ge_le_met":{allowForecast:"sameDay",name:"Le MET (CA Metz Métropole)",url:"https://proxy.transport.data.gouv.fr/resource/lemet-metz-gtfs-rt-trip-update"},
 "ge_tcat":{allowForecast:"sameDay",name:"TCAT (CA Troyes Champagne Métropole)",url:"https://www.data.gouv.fr/api/1/datasets/r/8dc66569-b744-4d22-95df-f8496e8eddb6"},
 "dkbus_dunkerque":{allowForecast:"sameDay",name:"DK'Bus (Dunkerque)",url:"https://www.data.gouv.fr/api/1/datasets/r/39f7ea92-6ad5-4a02-ad14-4019ce4a8ecb"},
 "izilo_lorient":{allowForecast:"sameDay",name:"Izilo (Lorient Agglomération)",url:"https://www.data.gouv.fr/api/1/datasets/r/4f4169e8-6bc6-4492-aa9a-7543e74c6280"},
 "irigo_angers":{allowForecast:"sameDay",name:"Irigo (Angers)",url:"https://www.data.gouv.fr/api/1/datasets/r/0a6d20c5-19b4-4e72-80bf-3875c2555a45"},
 "palmbus_cannes":{allowForecast:"sameDay",name:"Palmbus (Cannes Pays de Lérins)",url:"https://proxy.transport.data.gouv.fr/resource/palmbus-cannes-gtfs-rt-trip-update"},
 "jybus":{allowForecast:"sameDay",name:"J’y bus Rumilly",url:"https://proxy.transport.data.gouv.fr/resource/jybus-rumilly-gtfs-rt-trip-update"},
 "ilevia_lille":{allowForecast:"sameDay",name:"ilévia (Métropole Européenne de Lille)",url:"https://proxy.transport.data.gouv.fr/resource/ilevia-lille-gtfs-rt"},
 "star_rennes":{allowForecast:"sameDay",name:"STAR (Rennes Métropole)",url:"https://proxy.transport.data.gouv.fr/resource/star-rennes-integration-gtfs-rt-trip-update"},
 "tadao-lens":{allowForecast:"sameDay",name:"TADAO Lens-Liévin",url:"https://www.data.gouv.fr/api/1/datasets/r/c4563dcc-f547-489a-b63a-efb4dbb37262"},
 "atoumod-ficibus-fecamp":{allowForecast:"sameDay",name:"Ficibus Fécamp",url:"https://www.data.gouv.fr/api/1/datasets/r/b30879dc-089f-4213-8cf6-5f51afb28e4f"},
 // Les moteurs partageant une URL réutilisent le même instantané.
 "cmonbus_cavaillon":{allowForecast:true,name:"Cmonbus (Cavaillon)",url:"https://www.data.gouv.fr/api/1/datasets/r/cc043d19-1258-433c-9d55-5c62fef2d038"},
 "aura-pays-ecrins":{allowForecast:true,name:"Réseau urbain Pays des Écrins",url:"https://www.data.gouv.fr/api/1/datasets/r/252fd29f-4a13-4e38-9e9e-6d3c09e9bb5a"},
 "reseau-urbain-l-agglo-en-bus":{allowForecast:true,name:"L’Agglo en Bus — Gap",url:"https://www.data.gouv.fr/api/1/datasets/r/11f653e9-0d6a-4e87-8cda-3069b3c6b441"},
 "reseau-urbain-cmonbus":{allowForecast:true,name:"Cmonbus — Cavaillon",url:"https://www.data.gouv.fr/api/1/datasets/r/cc043d19-1258-433c-9d55-5c62fef2d038"},
 "paca-taco":{allowForecast:true,name:"Le TACO",url:"https://www.data.gouv.fr/api/1/datasets/r/807dd36f-5813-487a-b410-20032bfbe3ad"},
 "reseau-urbain-aleo":{allowForecast:true,name:"Aléo — Moulins Communauté (source directe)",url:"https://www.data.gouv.fr/api/1/datasets/r/7c1a4aee-6445-4a2e-90aa-250ade5b9e80"},
 "bretagne-lila-presquile":{allowForecast:true,name:"Lila Presqu’île — réseau urbain et scolaire",url:"https://proxy.transport.data.gouv.fr/resource/lila-presquile-cap-atlantique-gtfs-rt-trip-update"},
 "reseau-urbain-glazgo":{allowForecast:true,name:"Glazgo — Auray Quiberon Terre Atlantique",url:"https://www.data.gouv.fr/api/1/datasets/r/db7ab07b-daf3-4423-9884-d8d5c659dd13"},
 "reseau-urbain-pondibus":{allowForecast:true,name:"PondiBUS — Pontivy Communauté",url:"https://www.data.gouv.fr/api/1/datasets/r/365ca136-0b94-4c28-9931-a812e792e108"},
 "reseau-urbain-mat":{allowForecast:true,name:"MAT — Saint-Malo Agglomération",url:"https://proxy.transport.data.gouv.fr/resource/mat-st-malo-gtfs-rt"},
 "reseau-urbain-yole":{allowForecast:true,name:"Yolé — Challans Gois Communauté",url:"https://www.data.gouv.fr/api/1/datasets/r/9073339d-f975-4c1c-8558-a34251df1eab"},
 "pdl-maybus-mayenne":{allowForecast:true,name:"May’bus Mayenne",url:"https://www.data.gouv.fr/api/1/datasets/r/6a1ef3cc-13cc-4770-a347-f183dc6accd6"},
 "navettes-bagneres-de-bigorre-la-mongie":{allowForecast:true,name:"Skibus Bagnères-de-Bigorre – La Mongie",url:"https://www.data.gouv.fr/api/1/datasets/r/13e21700-b412-4a2b-9701-93218dbb77ec"},
 "cars-region-loire-l19-l32":{allowForecast:true,name:"Cars Région Loire — lignes 19 et 32",url:"https://www.data.gouv.fr/api/1/datasets/r/4c00d84c-a0c7-41d3-a20c-c58310b08ad0"},
 "a-citadina":{allowForecast:true,name:"A Citadina Porto-Vecchio",url:"https://www.data.gouv.fr/api/1/datasets/r/a792a365-b5bc-48b8-81eb-512e8e83af08"},
 "capbus-agde":{allowForecast:true,name:"CapBus (Agde)",url:"https://www.data.gouv.fr/api/1/datasets/r/7dab24f0-3114-49b9-827d-376d10a4b193"},
 "agglo_bus_gap":{allowForecast:true,name:"L’Agglo en Bus (Gap)",url:"https://www.data.gouv.fr/api/1/datasets/r/11f653e9-0d6a-4e87-8cda-3069b3c6b441"},
 "lebus_frejus":{allowForecast:true,name:"Le Bus (Estérel Côte d'Azur : Fréjus, Saint-Raphaël)",url:"https://www.data.gouv.fr/api/1/datasets/r/24e2ecf9-82a3-4bfc-bf86-db6ec81c480f"},
 "ge_lulu_en_bus":{allowForecast:true,name:"Lulu en bus (PETR du Pays du Lunevillois)",url:"https://www.data.gouv.fr/api/1/datasets/r/0e17b681-e017-46e2-a792-b3b6ead2c06c"},
 "ge_ritmo":{allowForecast:true,name:"Ritmo (CA de Haguenau)",url:"https://www.data.gouv.fr/api/1/datasets/r/ae8b5fd2-283a-462c-aa34-27e02f6fc4a5"},
 "tedbus_draguignan":{allowForecast:true,name:"TEDbus (Draguignan, Dracénie)",url:"https://www.data.gouv.fr/api/1/datasets/r/f32c61d5-30b7-4e06-a05e-a2fc934ba7d9"},
 "alliance_auch":{allowForecast:true,name:"Alliance bus (Auch)",url:"https://www.data.gouv.fr/api/1/datasets/r/6974ab10-1b0f-4c59-aec0-9924bccb8dbc"},
 "tlp_tarbes":{allowForecast:true,name:"TLP Mobilités (Tarbes, Lourdes)",url:"https://www.data.gouv.fr/api/1/datasets/r/38611abb-fb76-4072-8be9-514fdbc4b13a"},
 "tempo_agen":{allowForecast:true,name:"Tempo Bus (Agen)",url:"https://www.data.gouv.fr/api/1/datasets/r/37b144db-2013-49ff-9a24-b8396f19655d"},
 "kiceo_vannes":{allowForecast:true,name:"KICEO (Vannes)",url:"https://proxy.transport.data.gouv.fr/resource/kiceo-vannes-gtfs-rt"},
 "hdf-hopbus-regulier":{allowForecast:true,name:"Hop Bus Flandre",url:"https://www.data.gouv.fr/api/1/datasets/r/131da43c-d324-4f98-8481-0c7b20327df1"},
 "papillon-cosne":{allowForecast:true,name:"Papillon Cosne-Cours-sur-Loire",url:"https://www.data.gouv.fr/api/1/datasets/r/60dde12f-09d6-49ec-86c5-300a59119488"},
 "navette-oloron":{allowForecast:true,name:"La Navette Oloron",url:"https://www.data.gouv.fr/api/1/datasets/r/afee6b6e-2c3f-4317-9d0a-d70540acf8d8"},
 "figeac-le-bus":{allowForecast:true,name:"Figeac – Le Bus",url:"https://www.data.gouv.fr/api/1/datasets/r/0057d63f-cf69-4d67-8c44-3c546ec7d403"},
 // Les moteurs partageant une URL réutilisent le même instantané.
 "rlv":{format:"RIOM",name:"RLV Mobilités Riom",url:"https://proxy.transport.data.gouv.fr/resource/riom-rlv-mobilites-gtfs-rt-trip-update"},
 "mobivie":{format:"VICHY",name:"MobiVie Vichy",url:"https://proxy.transport.data.gouv.fr/resource/mobivie-vichy-gtfs-rt-trip-update"},
 "jvmalin-azalys-blois":{format:"BLOIS",name:"Azalys Blois",url:"https://www.data.gouv.fr/api/1/datasets/r/61d5a03f-311d-4fb1-9c14-dd0c8856af32"},
 "pdl-aleop-sarthe":{format:"ALEOP",name:"Aléop en Sarthe",url:"https://proxy.transport.data.gouv.fr/resource/aleop-pdl-gtfs-rt-trip-update"},
 "pdl-aleop-vendee":{format:"ALEOP",name:"Aléop en Vendée",url:"https://proxy.transport.data.gouv.fr/resource/aleop-pdl-gtfs-rt-trip-update"},
 "pdl-aleop-ler":{format:"ALEOP",name:"Aléop Lignes Express régionales",url:"https://proxy.transport.data.gouv.fr/resource/aleop-pdl-gtfs-rt-trip-update"},
 "pdl-aleop-loire-atlantique":{format:"ALEOP",name:"Aléop en Loire-Atlantique",url:"https://proxy.transport.data.gouv.fr/resource/aleop-pdl-gtfs-rt-trip-update"},
 "pdl-aleop-maine-et-loire":{format:"ALEOP",name:"Aléop en Maine-et-Loire",url:"https://proxy.transport.data.gouv.fr/resource/aleop-pdl-gtfs-rt-trip-update"},
 "bretagne-guingamp-paimpol":{format:"AXEOBUS",name:"Guingamp-Paimpol Mobilité",url:"https://proxy.transport.data.gouv.fr/resource/axeo-guingamp-gtfs-rt-trip-update"},
 // Les moteurs partageant une URL réutilisent le même instantané.
 "grand-est-elsa":{name:"ELSA (Sélestat)",url:"https://proxy.transport.data.gouv.fr/resource/fluo-tis-selestat-gtfs-rt-trip-update"},
 "bfc-divia-dijon":{name:"DiviaMobilités Dijon",url:"https://proxy.transport.data.gouv.fr/resource/divia-dijon-gtfs-rt-trip-update"},
 "transpor-pays-or":{name:"Transp’Or (Pays de l’Or)",url:"https://proxy.transport.data.gouv.fr/resource/transpor-gtfs-rt-trip-update"},
 "tcvo_orange":{name:"TCVO (Orange)",url:"https://www.data.gouv.fr/api/1/datasets/r/b9ac4d41-c7d1-4fa8-9785-9f631d8fd62d"},
 "divia_dijon":{name:"Divia Mobilités (Dijon)",url:"https://proxy.transport.data.gouv.fr/resource/divia-dijon-gtfs-rt-trip-update"},
 "sankeo_perpignan":{name:"Sankéo (Perpignan)",url:"https://www.data.gouv.fr/api/1/datasets/r/19990c8d-e56f-4a13-afbb-795cddd1a6da"},
 "ge_bus_pont_a_mousson":{name:"Le Bus (Pont-à-Mousson)",url:"https://proxy.transport.data.gouv.fr/resource/fluo-lebus-pontamousson-gtfs-rt"},
 "ge_forbus":{name:"Forbus (Agglomération de Forbach)",url:"https://proxy.transport.data.gouv.fr/resource/fluo-forbus-forbach-gtfs-rt-trip-update"},
 "ge_colibri":{name:"Colibri (CC Terres Touloises)",url:"https://proxy.transport.data.gouv.fr/resource/fluo-colibri-terres-touloises-gtfs-rt-trip-update"},
 "ge_elsa":{name:"ELSA (PETR Sélestat Alsace Centrale)",url:"https://proxy.transport.data.gouv.fr/resource/fluo-tis-selestat-gtfs-rt-trip-update"},
 "transurbain_evreux":{name:"Transurbain (Évreux Portes de Normandie)",url:"https://proxy.transport.data.gouv.fr/resource/transurbain-evreux-gtfs-rt-trip-update"},
 "mistral_toulon":{name:"Réseau Mistral (Toulon)",url:"https://www.data.gouv.fr/api/1/datasets/r/10f2e5d4-6a1b-45e2-897a-5b9044ebb6b3"},
 "ametis_amiens":{name:"Ametis (Amiens Métropole)",url:"https://proxy.transport.data.gouv.fr/resource/ametis-amiens-gtfs-rt-trip-update"},
 "tam_montpellier":{name:"TaM (Montpellier, urbain et suburbain)",url:"https://www.data.gouv.fr/api/1/datasets/r/9516d4d0-c5cd-4bdd-9cb8-1e793660c683"},
 "colibri":{name:"Colibri Miribel",url:"https://www.data.gouv.fr/api/1/datasets/r/543f962e-3f4d-4bad-bb5e-7bac71f85aef"},
 "forbus-forbach":{name:"Forbus Forbach",url:"https://proxy.transport.data.gouv.fr/resource/fluo-forbus-forbach-gtfs-rt-trip-update"},
 "atoumod-astrobus-lisieux":{name:"Astrobus Lisieux",url:"https://proxy.transport.data.gouv.fr/resource/astrobus-lisieux-gtfs-rt-trip-update"},
 "atoumod-deep-mob-dieppe":{name:"Deep Mob Dieppe",url:"https://proxy.transport.data.gouv.fr/resource/deepmob-dieppe-gtfs-rt-trip-update"},
 "atoumod-hobus-honfleur":{name:"Hobus Honfleur",url:"https://proxy.transport.data.gouv.fr/resource/hobus-honfleur-gtfs-rt-trip-update"},
 "atoumod-neva-granville":{name:"Néva Granville",url:"https://proxy.transport.data.gouv.fr/resource/neva-granville-gtfs-rt-trip-update"},
 "atoumod-semo-seine-eure":{name:"Semo Seine-Eure",url:"https://proxy.transport.data.gouv.fr/resource/seine-eure-semo-gtfs-rt-trip-update"},
 "atoumod-sngo-vernon":{name:"SN’go Vernon–Les Andelys",url:"https://proxy.transport.data.gouv.fr/resource/sngo-vernon-gtfs-rt-trip-update"},
 "atoumod-transurbain-evreux":{name:"Transurbain Évreux",url:"https://proxy.transport.data.gouv.fr/resource/transurbain-evreux-gtfs-rt-trip-update"},
 "jvmalin-remi-18":{name:"Rémi Car 18",url:"https://www.data.gouv.fr/api/1/datasets/r/3c060a5c-aa75-45a5-b8c2-d2067086399e"},
 "jvmalin-remi-28":{name:"Rémi Car 28",url:"https://www.data.gouv.fr/api/1/datasets/r/3c060a5c-aa75-45a5-b8c2-d2067086399e"},
 "jvmalin-remi-36":{name:"Rémi Car 36",url:"https://www.data.gouv.fr/api/1/datasets/r/3c060a5c-aa75-45a5-b8c2-d2067086399e"},
 "jvmalin-remi-37":{name:"Rémi Car 37",url:"https://www.data.gouv.fr/api/1/datasets/r/3c060a5c-aa75-45a5-b8c2-d2067086399e"},
 "jvmalin-remi-45":{name:"Rémi Car 45",url:"https://www.data.gouv.fr/api/1/datasets/r/3c060a5c-aa75-45a5-b8c2-d2067086399e"},
 "ge_pays_du_sel_vermois":{name:"Sel et Vermois",url:"https://proxy.transport.data.gouv.fr/resource/fluo-sel-et-vermois-gtfs-rt-trip-update"},
 "reseau-urbain-le-bus":{name:"Le Bus du Clermontois",url:"https://www.data.gouv.fr/api/1/datasets/r/ad1dd49f-5a24-4ba6-8313-940aa55f89b4"},
 "reseau-urbain-lib-bus":{name:"Lib’Bus du Pays Noyonnais",url:"https://www.data.gouv.fr/api/1/datasets/r/0610565a-91a6-4d83-8e2d-bd9c0cd241a8"},
 "reseau-urbain-mobi":{name:"Mobi du Pays de Valois",url:"https://www.data.gouv.fr/api/1/datasets/r/a67e47a4-f718-49c9-b763-be81f91e15ce"},
 "ge_rezo":{name:"REZO Verdun",url:"https://proxy.transport.data.gouv.fr/resource/fluo-rezo-verdun-gtfs-rt-trip-update"},
 "ge_riv_connect":{name:"Riv’Connect",url:"https://proxy.transport.data.gouv.fr/resource/fluo-rivconnect-rives-de-moselle-gtfs-rt"},
 "ge_sub":{name:"SUB Nancy",url:"https://proxy.transport.data.gouv.fr/resource/fluo-sub-nancy-gtfs-rt-trip-update"},
 "ge_stan":{name:"STAN Nancy",url:"https://proxy.transport.data.gouv.fr/resource/fluo-stan-nancy-gtfs-rt-trip-update"},
 "ge_tac":{name:"TAC Ardenne Métropole",url:"https://proxy.transport.data.gouv.fr/resource/fluo-tac-ardenne-gtfs-rt"},
 "hdf-tohm-regulier":{name:"TOHM Oise et Halatte",url:"https://www.data.gouv.fr/api/1/datasets/r/4605100a-7121-4530-87e0-8d7f2d611727"},
 "reseau-urbain-et-tad-zonal-libellule":{name:"Le Libellule du Liancourtois",url:"https://www.data.gouv.fr/api/1/datasets/r/9262efc1-5835-4877-9329-57d369c5763d"},
 "cotebus_beaune":{name:"Côte&Bus Beaune",url:"https://proxy.transport.data.gouv.fr/resource/beaune-cote-et-bus-gtfs-rt-trip-update"},
 // PAN du 12 décembre 2026 · un seul flux par moteur, voir docs/RETARDS-PAN.csv
 "cars_isere":{name:"Cars Région Isère",url:"https://www.data.gouv.fr/api/1/datasets/r/2ded65d2-0a8a-4f8b-95e7-71adbce8e939"},
 "synchro":{name:"Synchro Bus Chambéry",url:"https://www.data.gouv.fr/api/1/datasets/r/fbd5179e-fb3c-4361-853e-6d868f9a42b5"},
 "t2c":{name:"Réseau urbain T2C",url:"https://proxy.transport.data.gouv.fr/resource/t2c-clermont-gtfs-rt-trip-update"},
 "reseau-urbain-alesy":{name:"Réseau urbain Alesy",url:"https://www.data.gouv.fr/api/1/datasets/r/68e3fd78-f72a-45cc-a43a-e02290550c7b"},
 "reseau-urbain-orizo":{name:"Réseau urbain Orizo",url:"https://www.data.gouv.fr/api/1/datasets/r/91b75e0a-4fed-4aad-a21c-0eafc76c58f5"},
 "reseau-urbain-uggo":{name:"Réseau urbain UGGO",url:"https://www.data.gouv.fr/api/1/datasets/r/bb983834-bc52-4289-b837-13e3d43fbfa4"},
 "filibus_chartres":{name:"Filibus (Chartres Métropole)",url:"https://www.data.gouv.fr/api/1/datasets/r/7e4b9d82-0863-4eaa-8051-a1dcf5e086f5"},
 "lio_occitanie_nord":{name:"liO Occitanie (Gard, Lozère — limite Ardèche)",url:"https://www.data.gouv.fr/api/1/datasets/r/5bcc6b45-c538-4410-a752-8f32b54eb857"},
 "cvl-mobilite":{name:"Réseau urbain CVL Mobilité",url:"https://www.data.gouv.fr/api/1/datasets/r/2c2bf555-2861-4e4e-8aa0-6636787cb2f9"},
 "reseau-urbain-distribus":{name:"Réseau urbain Distribus",url:"https://www.data.gouv.fr/api/1/datasets/r/9c744022-049a-4bb9-a97f-acfe6425d60a"},
 "aura-lva":{name:"Réseau urbain L'va",url:"https://proxy.transport.data.gouv.fr/resource/lva-vienne-gtfs-rt"},
 "reseau-urbain-qub":{name:"Réseau urbain Qub",url:"https://www.data.gouv.fr/api/1/datasets/r/d3b095ca-4c32-43b4-bc34-c339c91a7b24"},
 "setram_lemans":{name:"SETRAM (Le Mans Métropole)",url:"https://www.data.gouv.fr/api/1/datasets/r/45f2e7ad-2199-4e01-8626-8656a6f199ef"},
 "vitalis_poitiers":{name:"Vitalis (Grand Poitiers)",url:"https://www.data.gouv.fr/api/1/datasets/r/bc0b47d2-38fa-461c-8916-18e05779370a"},
 "fluo-grand-est-haut-rhin":{name:"Réseau interurbain Fluo Grand-Est - Haut-Rhin (68)",url:"https://proxy.transport.data.gouv.fr/resource/fluo-haut-rhin-68-gtfs-rt-trip-update"},
 "reseau-urbain-axo":{name:"Réseau urbain AXO",url:"https://www.data.gouv.fr/api/1/datasets/r/353eac69-85e8-47ee-9e2c-a17a6146f966"},
 "astuce_rouen":{name:"Astuce (Métropole Rouen Normandie)",url:"https://www.data.gouv.fr/api/1/datasets/r/b6f39c29-87a8-42c5-be52-cd439050b5d1"},
 "hdf-corolis-beauvais":{name:"Réseau urbain Corolis",url:"https://www.data.gouv.fr/api/1/datasets/r/aedbd2be-1ffb-45c4-88c2-7639712612aa"},
 "reseau-urbain-sylvia":{name:"Réseau urbain Sylvia",url:"https://proxy.transport.data.gouv.fr/resource/fluo-sylvia-stdie-des-vosges-gtfs-rt-trip-update"},
 "tic_compiegne":{name:"TIC (Compiègne)",url:"https://www.data.gouv.fr/api/1/datasets/r/cb580163-d9f8-4ba3-9abe-7d10a1a03691"},
 "reseau-urbain-tub":{name:"Réseau urbain TUB",url:"https://proxy.transport.data.gouv.fr/resource/fluo-tub-bar-le-duc-gtfs-rt"},
 "reseau-urbain-transavold":{name:"Réseau urbain Transavold",url:"https://proxy.transport.data.gouv.fr/resource/fluo-transavold-saint-avold-gtfs-rt"},
 "hdf-airemob-oise":{name:"Réseau urbain et interurbain Aire’MOB",url:"https://www.data.gouv.fr/api/1/datasets/r/1f78d701-f1f1-4093-ba11-45134d544cdf"},
 "choletbus":{name:"Choletbus (Cholet Agglomération)",url:"https://www.data.gouv.fr/api/1/datasets/r/a905e627-3467-4da0-9327-a433054c904e"},
 "citibus_narbonne":{name:"Citibus (Narbonne)",url:"https://www.data.gouv.fr/api/1/datasets/r/1fc16ad0-4aef-402d-9faa-da04ddd61fd2"},
 "envia_arles":{name:"Envia (Arles, Tarascon)",url:"https://www.data.gouv.fr/api/1/datasets/r/af998ded-046f-458c-abb6-34eb110cad14"},
 "bfc-grand-dole":{name:"Réseau urbain Grandole Mobilités",url:"https://proxy.transport.data.gouv.fr/resource/tgd-dole-gtfs-rt-trip-update"},
 "montelibus-local":{name:"MONTELIBUS",url:"https://proxy.transport.data.gouv.fr/resource/montelibus-montelimar-gtfs-rt-trip-update"},
 "hdf-mouveo-saint-omer":{name:"Mouvéo Saint-Omer",url:"https://proxy.transport.data.gouv.fr/resource/mouveo-saint-omer-gtfs-rt-trip-update"},
 "reseau-urbain-nemus":{name:"Réseau urbain Nemus",url:"https://www.data.gouv.fr/api/1/datasets/r/f8d5faf0-7662-41c1-97e2-dca45f77a3d6"},
 "ole-lunel":{name:"Olé (Lunel Agglo)",url:"https://www.data.gouv.fr/api/1/datasets/r/693715b8-992c-43c3-a0e4-24666b713a40"},
 "stas":{name:"Réseau urbain STAS",url:"https://www.data.gouv.fr/api/1/datasets/r/a414cd50-a9ea-4891-99ce-88e0fedd4411"},
 "reseau-urbain-surf":{name:"Réseau urbain SURF",url:"https://proxy.transport.data.gouv.fr/resource/surf-fougeres-gtfs-rt-trip-update"},
 "sam_sete":{name:"Sète Agglopôle Mobilité",url:"https://www.data.gouv.fr/api/1/datasets/r/c417d4b1-323d-48f1-814a-b299bf4adfba"},
 "ge-tgl-longwy-regulier":{name:"TGL Longwy",url:"https://proxy.transport.data.gouv.fr/resource/tgl-longwy-gtfs-rt-trip-update"},
 "beemob_beziers":{name:"beeMob (Béziers Méditerranée)",url:"https://www.data.gouv.fr/api/1/datasets/r/8bb0c50e-5407-4362-8acd-d863ddb4bf6a"},
 "reseau-urbain-moova":{name:"Réseau urbain moova",url:"https://proxy.transport.data.gouv.fr/resource/moova-vesoul-gtfs-rt-trip-update"},
 ge_imagine:{name:'Imagine',url:'https://proxy.transport.data.gouv.fr/resource/fluo-imagine-epinal-gtfs-rt-trip-update'},
 ge_distribus:{name:'Distribus',url:'https://proxy.transport.data.gouv.fr/resource/fluo-distribus-stlouis-gtfs-rt-trip-update'},
 ge_solea:{name:'Soléa',url:'https://proxy.transport.data.gouv.fr/resource/solea-mulhouse-gtfs-rt'},
 'temob-thionville':{name:'TeMo’b',url:'https://proxy.transport.data.gouv.fr/resource/fluo-temob-thionville-gtfs-rt'},
 ge_grand_reims_mobilites:{name:'Grand Reims Mobilités',url:'https://proxy.transport.data.gouv.fr/resource/fluo-citura-reims-gtfs-rt'}
};
const BOARDING_REALTIME_MAX_BYTES=512*1024;
const BOARDING_LARGE_MAX_BYTES=3*1024*1024;
async function boundedBoardingBytes(response,limit){
 if(Number(response.headers.get('content-length'))>limit)return null;
 if(!response.body?.getReader){
  const bytes=new Uint8Array(await response.arrayBuffer());
  return bytes.length<=limit?bytes:null;
 }
 const reader=response.body.getReader(),chunks=[];
 let length=0;
 try{
  while(true){
   const {done,value}=await reader.read();
   if(done)break;
   length+=value.byteLength;
   if(length>limit){await reader.cancel();return null;}
   chunks.push(value);
  }
 }finally{reader.releaseLock();}
 const bytes=new Uint8Array(length);
 let offset=0;
 for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
 return bytes;
}
const BOARDING_REALTIME_MAX_AGE=5*60000;
// Les avis de ces réseaux sont inclus dans le flux des départs.
const COMBINED_NOTICE_AGENCIES=new Map([
 ["lebus_frejus",""],
 ["citibus_narbonne", "1"],
 ["cmonbus_cavaillon", "Cmonbus – LMV"],
 ["reseau-urbain-cmonbus", "Cmonbus – LMV"],
 ["reseau-urbain-glazgo", "GLAZGO"],
 ["reseau-urbain-pondibus", "PONDIBUS"],
 ["reseau-urbain-yole", "DEPOT CHALLANS"],
 ["pdl-maybus-mayenne", "May'bus"],
 ["ge_lulu_en_bus", "41"],
 ["tedbus_draguignan", "01"],
 ["hdf-hopbus-regulier", "1"],
 ["papillon-cosne", "Service mobilité - Communauté de communes Cœur de Loire"],
 ["pan_titus", "ville de Rosny-sous-Bois"],
 ["aura-chamonix", ""],
 ["tisseo_toulouse", "network:1"],
 ["jvmalin-move-vendomois", "VENDOME:Operator:MOVE"],
 ["jvmalin-nosbus-nogent", "NOGENT:Operator:NOSBUS"],
 ["pdl-illygo", "ILLYGO:Operator:illyGO"],
]);
const LINE_NOTICE_FEEDS={
 "filbus_saint_maixent":{agency:"FilBus",networkAgency:"FilBus",url:"https://www.data.gouv.fr/api/1/datasets/r/f6f6e693-f6ef-403d-aaee-f0479116cf7a"},
 "sankeo_perpignan":{agency:"Sankeo",networkAgency:"Sankéo",url:"https://www.data.gouv.fr/api/1/datasets/r/793437a0-d3df-4b77-89d5-72525d49800b"},
 "atoumod-semo-seine-eure":{agency:"ATOUMOD006:Network:006:LOC",url:"https://proxy.transport.data.gouv.fr/resource/seine-eure-semo-gtfs-rt-alerts"},
 "cassis-carnoux-roquefort":{url:"https://www.data.gouv.fr/api/1/datasets/r/9799f202-e810-435e-85f6-c22e0b86359e"},
 "ouest-etang":{url:"https://www.data.gouv.fr/api/1/datasets/r/9799f202-e810-435e-85f6-c22e0b86359e"},
 "zou-scolaire-paca":{url:"https://www.data.gouv.fr/api/1/datasets/r/32d9a307-8203-4e28-9854-3cf4c492c954"},
 "jvmalin-vib-vierzon":{url:"https://proxy.transport.data.gouv.fr/resource/le-vib-vierzon-gtfs-rt-alerts",agency:"LEVIB",format:"VIB_NOTICE"},
 "pdl-aleop-sarthe":{url:"https://proxy.transport.data.gouv.fr/resource/aleop-pdl-gtfs-rt-alerts",format:"ALEOP_NOTICE"},
 "pdl-aleop-vendee":{url:"https://proxy.transport.data.gouv.fr/resource/aleop-pdl-gtfs-rt-alerts",format:"ALEOP_NOTICE"},
 "pdl-aleop-maine-et-loire":{url:"https://proxy.transport.data.gouv.fr/resource/aleop-pdl-gtfs-rt-alerts",format:"ALEOP_NOTICE"},
 "pdl-impulsyon-la-roche":{url:"https://proxy.transport.data.gouv.fr/resource/la-roche-sur-yon-ct-gtfs-rt-alerts",format:"IMPULSYON_NOTICE"},
 "aix-lebus":{url:"https://www.data.gouv.fr/api/1/datasets/r/9799f202-e810-435e-85f6-c22e0b86359e"},
 "aix-lecar":{url:"https://www.data.gouv.fr/api/1/datasets/r/9799f202-e810-435e-85f6-c22e0b86359e"},
 "est-etang":{url:"https://www.data.gouv.fr/api/1/datasets/r/9799f202-e810-435e-85f6-c22e0b86359e"},
 "la-ciotat":{url:"https://www.data.gouv.fr/api/1/datasets/r/9799f202-e810-435e-85f6-c22e0b86359e"},
 "libebus_salon":{url:"https://www.data.gouv.fr/api/1/datasets/r/9799f202-e810-435e-85f6-c22e0b86359e"},
 "agglobus_aubagne":{url:"https://www.data.gouv.fr/api/1/datasets/r/9799f202-e810-435e-85f6-c22e0b86359e"},
 "aixenbus_aix":{url:"https://www.data.gouv.fr/api/1/datasets/r/9799f202-e810-435e-85f6-c22e0b86359e"},
 "rtm_marseille":{url:"https://www.data.gouv.fr/api/1/datasets/r/9799f202-e810-435e-85f6-c22e0b86359e"},
 "astuce_rouen":{url:"https://www.data.gouv.fr/api/1/datasets/r/f5127667-1005-4515-b8d9-a2169ee83097",agency:["TCAR","TAE","TNI"],extraUrl:"https://www.data.gouv.fr/api/1/datasets/r/4e1dd875-8a01-4636-9f32-7f7f60a79d1f"},
 "star_rennes":{url:"https://proxy.transport.data.gouv.fr/resource/star-rennes-integration-gtfs-rt-alerts"},
 "zou_express_nord":{url:"https://www.data.gouv.fr/api/1/datasets/r/41357ed5-23be-4db7-b5d3-874f8762152c"},
 "zou-express-paca":{url:"https://www.data.gouv.fr/api/1/datasets/r/41357ed5-23be-4db7-b5d3-874f8762152c"},
 "jvmalin-remi-28":{url:"https://www.data.gouv.fr/api/1/datasets/r/ddccec19-1f3d-4201-86a7-0d22b40a2d49",format:"REMI_NOTICE"},
 "jvmalin-remi-37":{url:"https://www.data.gouv.fr/api/1/datasets/r/ddccec19-1f3d-4201-86a7-0d22b40a2d49",format:"REMI_NOTICE"},
 "jvmalin-remi-45":{url:"https://www.data.gouv.fr/api/1/datasets/r/ddccec19-1f3d-4201-86a7-0d22b40a2d49",format:"REMI_NOTICE"},
 "pdl-aleop-ler":{url:"https://proxy.transport.data.gouv.fr/resource/aleop-pdl-gtfs-rt-alerts",format:"ALEOP_NOTICE"},
 "pdl-aleop-loire-atlantique":{url:"https://proxy.transport.data.gouv.fr/resource/aleop-pdl-gtfs-rt-alerts",format:"ALEOP_NOTICE"},
 "navettes-val-disere-saisonnieres":{url:"https://www.data.gouv.fr/api/1/datasets/r/28c1bf4a-90d8-4360-baf3-ceaea2a1941f",agency:"STVI"},
 "cars_isere":{url:"https://www.data.gouv.fr/api/1/datasets/r/9cb65b0d-3221-44c7-a843-58760ea9b581",agency:"ISERE:Network:1:LOC"},
 "synchro":{url:"https://www.data.gouv.fr/api/1/datasets/r/fca16c60-b6f9-49ab-98c0-0c5985ba799e",agency:"SYNCHRO"},
 "tac":{url:"https://proxy.transport.data.gouv.fr/resource/annemasse-tp2a-gtfs-rt-alerts",agency:"1"},
 "zou-proximite-paca":{url:"https://www.data.gouv.fr/api/1/datasets/r/3b8461aa-1ba1-4bc2-b2a4-66d00d1bb816",agency:"ZOP:2"},
 "agglobus_bourges":{url:"https://proxy.transport.data.gouv.fr/resource/agglobus-bourges-gtfs-rt-alerts",agency:"5"},
 "mistral_toulon":{url:"https://www.data.gouv.fr/api/1/datasets/r/f30614b3-a35b-4c9f-98c9-7450585d3941"},
 "tam_montpellier":{url:"https://www.data.gouv.fr/api/1/datasets/r/0a5b437c-3692-4c08-9269-abc62bc6f99e",agency:"TAM"},
 "tbm_bordeaux":{url:"https://www.data.gouv.fr/api/1/datasets/r/a635ff4f-7515-4e4c-a755-7523bbdbe7c9",agency:"1"},
 "bibus_brest":{url:"https://proxy.transport.data.gouv.fr/resource/bibus-brest-gtfs-rt-alerts"},
 "irigo_angers":{url:"https://www.data.gouv.fr/api/1/datasets/r/3349a69a-bc9a-4de4-a2c2-9f9d32e4923c",agency:"IRIGO"},
 "izilo_lorient":{url:"https://proxy.transport.data.gouv.fr/resource/ctrl-lorient-gtfs-rt-alerts",agency:"2"},
 "aura-lva":{url:"https://proxy.transport.data.gouv.fr/resource/lva-vienne-gtfs-rt-alerts",agency:"5"},
 "naolib_nantes":{url:"https://proxy.transport.data.gouv.fr/resource/naolib-nantes-gtfs-rt-alerts",agency:"FR_NAOLIB:Operator:1"},
 "reseau-urbain-qub":{url:"https://www.data.gouv.fr/api/1/datasets/r/c7d65730-5726-4003-af58-9080017287dc",agency:"30"},
 "pan_cap_cotentin":{url:"https://www.data.gouv.fr/api/1/datasets/r/59b42fb6-52ec-4178-afb3-f741a1e8eb99",agency:"35"},
 "choletbus":{url:"https://www.data.gouv.fr/api/1/datasets/r/0787f55a-c16f-40bb-88d5-554f2b394658",agency:"CHOLETBUS"},
 "hdf-marineo-regulier":{url:"https://proxy.transport.data.gouv.fr/resource/marineo-boulonnais-gtfs-rt-alerts",agency:"2"},
 "ondea":{url:"https://proxy.transport.data.gouv.fr/resource/ondea-aix-les-bains-gtfs-rt-alerts",agency:"5"},
 "reseau-urbain-tbk":{url:"https://proxy.transport.data.gouv.fr/resource/tbk-quimperle-communaute-gtfs-rt-alerts",agency:"RATP DEV"},
};
function realtimeFields(){
 const decode=new TextDecoder('utf-8',{fatal:true});
 function fields(data){
  let cursor=0;
  const result=new Map();
  function integer(){
   let value=0n;
   for(let i=0;i<10;i++){
    if(cursor>=data.length)break;
    const byte=data[cursor++];
    value|=BigInt(byte&127)<<BigInt(i*7);
    if(byte<128&&(i<9||byte<=1))return value;
   }
   throw Error('Entier GTFS-RT invalide');
  }
  while(cursor<data.length){
   const tag=Number(integer()),id=tag>>>3,wire=tag&7;
   if(!id||tag>0xffffffff)throw Error('Champ GTFS-RT invalide');
   let value;
   if(wire===0)value=integer();
   else if(wire===2||wire===1||wire===5){
    const size=wire===2?Number(integer()):wire===1?8:4;
    if(size>data.length-cursor)throw Error('Champ GTFS-RT tronqué');
    value=data.subarray(cursor,cursor+size);cursor+=size;
   }else throw Error('Type GTFS-RT non pris en charge');
   if(!result.has(id))result.set(id,[]);
   result.get(id).push(value);
  }
  return result;
 }
 const first=(m,id)=>m?.get(id)?.[0];
 const nested=value=>value instanceof Uint8Array?fields(value):null;
 const string=value=>value instanceof Uint8Array?decode.decode(value):'';
 const number=value=>typeof value==='bigint'?Number(value):NaN;
 return {fields,first,nested,string,number};
}
function gtfsLineNotices(bytes,now=Date.now(),agency='',networkAgency=''){
 if(!(bytes instanceof Uint8Array)||bytes.length>BOARDING_REALTIME_MAX_BYTES)throw Error('Flux alertes invalide');
 const reader=realtimeFields();
 return readLineNotices(reader,reader.fields(bytes),now,agency,networkAgency);
}
function readLineNotices({first,nested,string,number},feed,now,agency,networkAgency){
 const header=nested(first(feed,1)),timestamp=number(first(header,3))*1000;
 const routes=new Map(),stops=new Map(),network=[];
 if(!Number.isFinite(timestamp)||timestamp>now+60000||now-timestamp>BOARDING_REALTIME_MAX_AGE||first(header,2)===1n)return null;
 function label(field){
  let fallback='';
  for(const value of nested(field)?.get(1)||[]){
   const text=nested(value),lang=string(first(text,2)).toLowerCase();
   const msg=string(first(text,1)).replace(/<\/?[a-z][^>]*>/gi,' ')
    .replace(/&(amp|quot|apos|nbsp|lt|gt|#39);/g,(_,k)=>({amp:'&',quot:'"',apos:"'",nbsp:' ',lt:'<',gt:'>','#39':"'"}[k]))
    .replace(/\s+/g,' ').trim();
   if(!msg)continue;
   if(/^fr(-|$)/.test(lang))return msg;
   if(!lang&&!fallback)fallback=msg;
  }
  return fallback;
 }
 for(const value of feed.get(2)||[]){
  const entity=nested(value),alert=nested(first(entity,5));
  if(!alert||first(entity,2)===1n)continue;
  const title=label(first(alert,10)),description=label(first(alert,11));
  const message=title&&description&&title!==description?title+' — '+description:title||description;
  if(!message||/^test\b|^test_/i.test(message))continue;
  const periods=[];
  for(const range of alert.get(1)||[]){
   const period=nested(range);
   if(!period||(!period.has(1)&&!period.has(2)))continue;
   const start=period.has(1)?number(first(period,1))*1000:0;
   const end=period.has(2)?number(first(period,2))*1000:Infinity;
   if(start<end)periods.push([start,end]);
  }
  if(alert.has(1)&&!periods.length)continue;
  for(const value of alert.get(5)||[]){
   const target=nested(value),route=string(first(target,2));
   // Avis réseau explicite, borné et sans autre sélecteur. Aucun effet sur la disponibilité.
   if(networkAgency&&target?.size===1&&target.get(1)?.length===1&&string(first(target,1))===agency){
    const bounded=periods.filter(([start,end])=>start>0&&Number.isFinite(end));
    if(bounded.length)network.push({operator:networkAgency,periods:bounded,message:'Information réseau · '+message.slice(0,450)});
    continue;
   }
   // Ne pas généraliser à la ligne une alerte limitée à un arrêt, une course ou un sens.
   if(!target||[...target.keys()].some(k=>k!==1&&k!==2&&k!==4&&k!==5&&k!==6))continue;
   const stop=string(first(target,5));
   if((target.has(5)&&!stop)||(target.has(2)&&!route)||(!route&&!stop))continue;
   // Une course ciblée doit conserver sa ligne et tous ses critères GTFS-RT.
   let tripId='',direction=first(target,6);
   if(target.has(4)){
    const trip=nested(first(target,4));
    if(!route||!trip||target.get(4).length!==1||[...trip].some(([k,v])=>![1,5,6].includes(k)||v.length!==1))continue;
    tripId=string(first(trip,1));
    if(!tripId||(trip.has(5)&&string(first(trip,5))!==route))continue;
    if(trip.has(6)){
     const tripDirection=first(trip,6);
     if((tripDirection!==0n&&tripDirection!==1n)||(target.has(6)&&direction!==tripDirection))continue;
     direction=tripDirection;
    }
   }
   if(target.has(6)&&(!route||target.get(6).length!==1||(direction!==0n&&direction!==1n)))continue;
   const operator=string(first(target,1));
   if(target.has(1)&&(!operator||!(Array.isArray(agency)?agency.includes(operator):operator===agency)))continue;
   const map=route?routes:stops,key=route||stop;
   if(!map.has(key))map.set(key,[]);
   map.get(key).push({stop,periods,tripId,noService:!!tripId&&first(alert,7)===1n,direction:direction===undefined?null:String(direction),
    operator:Array.isArray(agency)?operator:'',message:message.length>450?message.slice(0,447)+'…':message});
  }
 }
 return {timestamp,routes,stops,...(network.length?{network}:{})};
}
function noticesAtDeparture(snapshot,row){
 return departureNotices(snapshot,row).messages;
}
function departureNotices(snapshot,row){
 const departure=ms(row?.departure);
 if(!snapshot||!row||!Number.isFinite(departure))return {messages:[],unavailable:false};
 let unavailable=false;
 const messages=new Set();
 const line=(snapshot.routes.get(row.routeId)||[]).concat(snapshot.network||[]);
 const boarding=row.from&&snapshot.stops?.get(row.from);
 for(const {stop,periods,message,direction,operator,tripId,noService} of boarding?line.concat(boarding):line){
  if(tripId&&(row.tripId!==tripId||row.frequencyBased))continue;
  if(operator&&operator!==row.agencyId)continue;
  if(direction!=null&&direction!==row.directionId)continue;
  if(stop&&stop!==row.from)continue;
  if(!periods.length||periods.some(([start,end])=>start<=departure&&departure<end)){
   messages.add(message);
   if(noService)unavailable=true;
  }
 }
 return {messages:[...messages],unavailable};
}

async function combinedSnapshot(bytes,source,agency,now=Date.now()){
 let notices=null;
 const read=agency===undefined?null:(reader,feed)=>{
  try{notices=readLineNotices(reader,feed,now,agency);}catch(_){/* Avis illisible, conserver les départs. */}
 };
 const snapshot=await gtfsRealtimeDepartures(bytes,now,!!source.selective,!!source.delayOnly,!!source.byRoute,read);
 return {snapshot,notices};
}
function noticeRoute(route,format){
 if(format==='VIB_NOTICE')return route?.match(/^VIERZON:Line:([^:]+)$/)?.[1]||null;
 if(format==='IMPULSYON_NOTICE')return route?.match(/^LA_ROCHE_SUR_YON:Line:([^:]+)$/)?.[1]||null;
 if(format==='REMI_NOTICE')return /^REMI(28|37|45):Line:[^:]+$/.test(route)?route+':LOC':null;
 if(format==='ALEOP_NOTICE')return route?.match(/^ALEOP:Line:([^:]+)$/)?.[1]||null;
 if(format==='CHAMONIX')return ({'01':'1001','02':'1002','03':'1003','04':'1004','09':'1009','10':'1010','13':'1013'})[route];
 if(['VENDOME','NOGENT','ILLYGO'].includes(format)){
  const prefix=format+':Line:';
  return route?.startsWith(prefix)?route.slice(prefix.length):null;
 }
 return route;
}
function gtfsRealtimeDepartures(bytes,now=Date.now(),selective=false,delayOnly=false,byRoute=false,onFeed){
 if(!(bytes instanceof Uint8Array)||bytes.length>(selective?BOARDING_LARGE_MAX_BYTES:BOARDING_REALTIME_MAX_BYTES))throw Error('Flux GTFS-RT invalide');
 const reader=realtimeFields(),{fields,first,nested,string,number}=reader;
 const feed=fields(bytes),header=nested(first(feed,1));
 if(onFeed)onFeed(reader,feed);
 const timestamp=number(first(header,3))*1000;
 const departures=new Map();
 if(!Number.isFinite(timestamp)||now-timestamp>BOARDING_REALTIME_MAX_AGE||timestamp-now>60000)return {timestamp,departures};
 function tripUpdate(value){
  const entity=nested(value);
  if(!entity||first(entity,2)===1n)return null;
  const update=nested(first(entity,3)),trip=nested(first(update,1));
  const tripId=string(first(trip,1)),route=string(first(trip,5)),date=string(first(trip,3));
  if(!tripId||[0n,undefined].includes(first(trip,4))===false)return null;
  return {tripId,route,date,update};
 }
 function addStops({tripId,route,date,update},departures){
  for(const value of update.get(2)||[]){
   const stop=nested(value);
   if(!stop||[0n,undefined].includes(first(stop,5))===false)continue;
   const stopId=string(first(stop,4)),event=nested(first(stop,3)),delay=first(event,1);
   const forecast=number(first(event,2))*1000;
   if(!stopId)continue;
   const key=JSON.stringify([tripId,stopId]),list=departures.get(key)||[];
   if(!Number.isFinite(forecast)){
    // ÉVA’D fournit uniquement un écart au départ. Ne jamais le propager aux arrêts suivants.
    if(delayOnly&&route&&typeof delay==='bigint'&&first(event,2)===undefined){
     list.push({route,date,delayOnly:true,seconds:Number(BigInt.asIntN(32,delay))});
     departures.set(key,list);
    }
    continue;
   }
   // Certains opérateurs ne publient que l'heure de départ prévue.
   if(delay===undefined){
    if(route&&(date===''||/^\d{8}$/.test(date))){
     list.push({route,date,forecast});
     departures.set(key,list);
    }
    continue;
   }
   if(typeof delay!=='bigint')continue;
   const seconds=Number(BigInt.asIntN(32,delay));
   if(Math.abs(seconds)>6*3600)continue;
   list.push({route,date,planned:forecast-seconds*1000,seconds});
   departures.set(key,list);
  }
 }
 const entities=feed.get(2)||[];
 if(selective){
  // Grouper les messages par course ou ligne avant de décoder les arrêts demandés.
  return (async()=>{
   const groups=new Map();
   let pause=Date.now();
   for(const value of entities){
    if(Date.now()-pause>=6){await new Promise(resolve=>setTimeout(resolve,0));pause=Date.now();}
    const entry=tripUpdate(value);
    if(!entry)continue;
    const key=byRoute?entry.route:entry.tripId;
    const list=groups.get(key)||[];
    list.push(entry);
    groups.set(key,list);
   }
   return {timestamp,async select(ids,signal){
    const departures=new Map();
    let pause=Date.now();
    for(const id of ids){
     if(signal?.aborted)return null;
     if(Date.now()-pause>=6){await new Promise(resolve=>setTimeout(resolve,0));pause=Date.now();}
     for(const entry of groups.get(id)||[]){
      if(signal?.aborted)return null;
      if(Date.now()-pause>=6){await new Promise(resolve=>setTimeout(resolve,0));pause=Date.now();}
      addStops(entry,departures);
     }
    }
    return {timestamp,departures};
   }};
  })();
 }
 for(const value of entities){
  const entry=tripUpdate(value);
  if(entry)addStops(entry,departures);
 }
 return {timestamp,departures};
}
// Les identifiants locaux restent inchangés pour la recherche et les correspondances.
// Rubis, 12/12/2026. Codes uniques dans rubis-bourg.zip et reseau-urbain-rubis.zip,
// écarts de latitude et longitude inférieurs à 0,00015°. Lignes observées sur le relevé PAN.
const rubisStops=new Map(Object.entries({
 "AERO1": "1709256", "AERO2": "1709048", "AGRI2": "1709172", "AINT3": "1709210", "ALAG1": "1709229", "ALAG2": "1709224",
 "ALIM1": "1709221", "ARAG1": "1709274", "ARAG2": "1709217", "ARJA1": "1710207", "ARJA2": "1710208", "ATCH1": "1710211",
 "ATCH2": "1710212", "ATCO1": "1710213", "ATCO2": "1710214", "ATVC1": "1710215", "ATVC2": "1710216", "ATVI1": "1710217",
 "ATVI2": "1710218", "BAUD1": "1709252", "BAUD2": "1709372", "BAUE1": "1709350", "BAUE2": "1709312", "BDOR1": "1709086",
 "BDOR2": "1709245", "BELL1": "1709135", "BELL2": "1709007", "BENF1": "1709094", "BERT1": "1709334", "BERT2": "1709272",
 "BLAN1": "1709294", "BLAN2": "1709129", "BLYC1": "1709089", "BLYC2": "1709151", "BOUV1": "1709053", "BOUV2": "1709342",
 "BOVR1": "1708964", "BRUY1": "1709280", "BRUY2": "1709291", "BSIT1": "1709191", "BSIT2": "1709158", "BUID1": "1709003",
 "BUID2": "1708973", "BUTT1": "1709339", "BVBA1": "1710284", "BVBA2": "1710285", "BVBR1": "1710289", "BVBR2": "1710290",
 "CADA1": "1709301", "CAMI1": "1709153", "CAMI3": "1709173", "CAMI4": "1709298", "CAMI6": "1709268", "CANA1": "1709239",
 "CANA2": "1709257", "CAST1": "1709261", "CAST2": "1709193", "CBLA1": "1709084", "CBLA2": "1709146", "CBRO1": "1710320",
 "CBRO2": "1710321", "CCBR1": "1710322", "CCBR2": "1710323", "CCJA4": "1709365", "CEAU1": "1710340", "CEAU2": "1710341",
 "CEDO1": "1710346", "CEDO2": "1710347", "CEDR1": "1709186", "CEDR2": "1709317", "CEMA1": "1710349", "CEMA2": "1710350",
 "CEME1": "1710351", "CETE1": "1710355", "CHAL1": "1709232", "CHAL2": "1709305", "CHAM1": "1709011", "CHAM2": "1709230",
 "CHAMB2": "1710373", "CHAR1": "1709284", "CHAR2": "1709278", "CHAT1": "1709353", "CHAT2": "1709327", "CHEN1": "1709013",
 "CHEN2": "1709211", "CHEV1": "1709225", "CHMT1": "1709156", "CHMT2": "1709162", "CITA1": "1709176", "CITA2": "1709139",
 "COTE1": "1709180", "COTE2": "1708925", "CPA1": "1709275", "CPA2": "1709196", "CRIB1": "1709373", "CRIB2": "1709287",
 "CROU1": "1709308", "CROU2": "1709218", "CUNI1": "1709133", "CUNI2": "1709165", "CUNI3": "1710435", "CUNI4": "1710436",
 "CURT1": "1709154", "CUVI1": "1709202", "CUVI2": "1709214", "DEVO1": "1708927", "DEVO2": "1709008", "DIME2": "1709130",
 "DRUB1": "1710477", "DRUB2": "1710478", "DUNA1": "1709143", "ECHA1": "1709092", "ECHA2": "1710487", "ECLU1": "1709337",
 "ECLU2": "1709302", "EURO1": "1709262", "FERR1": "1709243", "FERR2": "1709295", "FERY1": "1709364", "FERY2": "1709194",
 "FEUI1": "1708967", "FEUI2": "1708971", "FLEC1": "1709321", "FLEC2": "1709331", "FORT1": "1708930", "FORT3": "1709299",
 "FORT4": "1709325", "FOUG1": "1711130", "FOUG2": "1711131", "FRUI1": "1709281", "FRUI2": "1709050", "GBAR2": "1709222",
 "GBON1": "1709159", "GBON2": "1709174", "GCHA1": "1709233", "GCHA2": "1709258", "GELI1": "1709246", "GELI2": "1709366",
 "GEND1": "1709200", "GIRO1": "1709269", "GIRO2": "1709181", "GLAI1": "1709046", "GLAI2": "1709136", "GMAM1": "1709236",
 "GMAM2": "1709147", "GRAV1": "1708932", "GRAV2": "1709288", "HDIE1": "1709219", "HDIE2": "1709354", "HFLE1": "1709127",
 "HODV1": "1709125", "IFSI1": "1710539", "JARR1": "1709343", "JARR2": "1709357", "JAYR1": "1709054", "JAYR2": "1709187",
 "JBAR1": "1710546", "JBAR2": "1710547", "JCEZ1": "1710550", "JMOU1": "1709085", "JMOU2": "1709240", "JNEU2": "1710560",
 "JREL1": "1710565", "JREL2": "1710566", "JURA1": "1709285", "JURA2": "1709315", "LABA1": "1709163", "LAGR1": "1709340",
 "LAGR2": "1709087", "LECL1": "1711132", "LECL2": "1710576", "LIAV1": "1709226", "LIAV2": "1709306", "LILA1": "1709203",
 "LILA2": "1709170", "LOEZ1": "1709208", "LOEZ2": "1709250", "MACO1": "1709152", "MACO2": "1708926", "MAGU1": "1710599",
 "MAGU2": "1710600", "MAIL1": "1709166", "MAIL2": "1708965", "MAJO1": "1709347", "MAJO2": "1709192", "MAPI1": "1710602",
 "MAPI2": "1710603", "MAPT1": "1710604", "MAPT2": "1710605", "MAQU2": "1709244", "MARB1": "1709215", "MARB2": "1709370",
 "MAS1": "1708928", "MAS2": "1709231", "MBRO1": "1709318", "MBRO2": "1709266", "MIST1": "1709276", "MIST2": "1709155",
 "MMBO1": "1710631", "MMBO2": "1710632", "MOGY1": "1711135", "MOGY2": "1711136", "MOLI1": "1709303", "MOLI2": "1709292",
 "MONT1": "1709253", "MONT2": "1709361", "MROZ2": "1708968", "MROZ3": "1709374", "NEUV1": "1709279", "OBSE1": "1709006",
 "ORME1": "1709309", "ORME2": "1709134", "PAGN1": "1709247", "PAGN2": "1709051", "PARC1": "1709141", "PARC2": "1709137",
 "PARM1": "1709178", "PARM2": "1709128", "PCHA1": "1709171", "PCHA2": "1709336", "PCHE1": "1709367", "PCHE2": "1709160",
 "PELO1": "1709216", "PELO2": "1709182", "PENN1": "1709010", "PERR1": "1709148", "PERR2": "1709237", "PERZA2": "1710727",
 "PGAR1": "1709131", "PGAR2": "1709188", "PICA1": "1709093", "PICA2": "1709209", "PLAN1": "1709251", "PLAN2": "1708972",
 "PLAT1": "1709144", "PLAT2": "1709358", "PMAI1": "1709195", "PMAI2": "1709220", "PMON1": "1709227", "PMON2": "1709319",
 "PNEU1": "1709088", "PNEU2": "1709348", "PREF1": "1709352", "PREF2": "1709090", "PRIN1": "1709310", "PRIN2": "1709234",
 "PROV1": "1710779", "PROV2": "1710780", "PSOL1": "1708966", "PSOL2": "1709184", "PSOL3": "1710785", "PSOL4": "1710786",
 "PVEN1": "1709270", "PVEN2": "1709355", "QGRO1": "1709338", "QGRO3": "1709223", "QUIN1": "1709344", "QUIN2": "1709286",
 "RECA2": "1710794", "REVE1": "1708969", "REVE4": "1710795", "ROBI1": "1709157", "ROPL1": "1710797", "ROPL2": "1710798",
 "SCFA2": "1709198", "SCHU1": "1709164", "SCHU2": "1709371", "SCHW1": "1709052", "SCHW2": "1709175", "SDCO1": "1709260",
 "SDEG1": "1709328", "SDEG2": "1709238", "SDMA1": "1709316", "SDMA2": "1709228", "SEGU1": "1709289", "SEGU2": "1709307",
 "SGAR1": "1709167", "SGAR2": "1709132", "SJAU1": "1709205", "SJAU2": "1709241", "SJRV1": "1710891", "SJRV2": "1710892",
 "SROC1": "1709349", "SROC2": "1709304", "STAN1": "1709362", "STAN2": "1709267", "STCP1": "1710958", "STCP2": "1710959",
 "STJM1": "1709045", "STJM2": "1710962", "TEYS1": "1709311", "TEYS2": "1709248", "THIM1": "1710979", "THIM2": "1710980",
 "TILL1": "1709323", "TILL2": "1709004", "TYRA1": "1709091", "TYRA2": "1709368", "VALE2": "1709333", "VALV1": "1709271",
 "VALV2": "1709264", "VCAR1": "1709293", "VCAR2": "1710996", "VCHE1": "1708970", "VCHE2": "1709150", "VECO1": "1709204",
 "VECO2": "1709283", "VENN1": "1709329", "VENN2": "1709190", "VERL1": "1709161", "VERL2": "1708929", "VGAR1": "1708931",
 "VGAR2": "1709142", "VHOP1": "1711021", "VHOP2": "1711022", "VICA1": "1709359", "VICA2": "1709277", "VIVA1": "1709145",
 "VIVA2": "1709320", "VMAI1": "1709290", "VMAI2": "1709201", "VOIS1": "1709168", "VOIS2": "1709206", "VSTA1": "1709126",
 "VSTA2": "1709242", "VVER1": "1709183", "VVER2": "1709249"
}));
const rubisRoutes={'1':'49881','2':'49879','3':'49877','4':'49875','5':'49968','6':'49878','7':'49876','10':'49884'};
// Ruban, relevé PAN du 12/12/2026. Correspondance bijective sur 116 courses
// de même ligne, même longueur et même ordre des arrêts (séquences GTFS à partir de 1, RT de 0).
const rubanStops=new Map(Object.entries({
 "41331": "BJALBIZ1", "41332": "BJALBIZ2", "41334": "BJALPES1", "41335": "BJALPES2", "41338": "BJBELRI1", "41339": "BJBELRI2",
 "41343": "BJBERNA2", "41345": "BJBOUSS1", "41348": "BJCFA1", "41349": "BJCFA2", "41351": "BJCHAMP1", "41352": "BJCHAMP2",
 "41353": "BJCHANT1", "41354": "BJCHANT2", "41356": "BJCHARG1", "41357": "BJCHARG2", "41358": "BJCHARM1", "41359": "BJCHARM2",
 "41361": "BJCHFLE1", "41362": "BJCHFLE2", "41363": "BJCHFLE3", "41365": "BJCHPAG1", "41366": "BJCHPAG2", "41367": "BJCHPIN1",
 "41368": "BJCHPIN2", "41369": "BJCLESP1", "41370": "BJCLESP2", "41371": "BJCOPRE1", "41372": "BJCOPRE2", "41376": "BJEBARB1",
 "41377": "BJEBARB2", "41381": "BJEMARI1", "41382": "BJEMARI2", "41385": "BJEPARG1", "41386": "BJEPARG2", "41389": "BJFOLAT1",
 "41390": "BJFOLAT2", "41393": "BJGARE1", "41395": "BJGRIVE1", "41396": "BJGRIVE2", "41397": "BJGRSOL1", "41398": "BJGRSOL2",
 "41399": "BJHBARB1", "41400": "BJHBARB2", "41407": "BJJCURI1", "41408": "BJJCURI2", "41411": "BJLBRAI1", "41412": "BJLBRAI2",
 "41416": "BJLINNE1", "41417": "BJLINNE2", "41418": "BJLOUP1", "41419": "BJLOUP2", "41421": "BJLYCEE1", "41422": "BJLYCEE2",
 "41423": "BJMALAS1", "41424": "BJMALAS2", "41425": "BJMALBR1", "41426": "BJMALBR2", "41427": "BJMARS2", "41428": "BJMAS1",
 "41429": "BJMAUBE1", "41430": "BJMBLAN1", "41431": "BJMBLAN2", "41432": "BJMEDCL1", "41433": "BJMEDCL2", "41434": "BJMEDHO1",
 "41435": "BJMEDHO2", "41441": "BJMOULI1", "41442": "BJMOULI2", "41443": "BJMOZAB1", "41444": "BJMOZAB2", "41450": "BJPAPIN1",
 "41451": "BJPAPIN2", "41454": "BJPCURI1", "41455": "BJPCURI2", "41456": "BJPISCI1", "41457": "BJPISCI2", "41461": "BJPMICH1",
 "41462": "BJPMICH2", "41463": "BJPMONT1", "41464": "BJPMONT2", "41465": "BJPOLER1", "41466": "BJPOLER2", "41467": "BJPOSTE1",
 "41468": "BJPOSTE2", "41469": "BJPREBE1", "41470": "BJPREBE2", "41471": "BJPREPO1", "41472": "BJPREPO2", "41473": "BJPROYA1",
 "41474": "BJPROYA2", "41477": "BJRIVET1", "41478": "BJRIVET2", "41481": "BJROSTA1", "41482": "BJROSTA2", "41485": "BJSQUAR2",
 "41488": "BJSTRAU1", "41489": "BJSTRAU2", "41493": "BJTONKI1", "41494": "BJTONKI2", "41495": "BJTOUR1", "41496": "BJTOUR2",
 "41497": "BJVAUCA1", "41498": "BJVAUCA2", "41499": "BJVSCOT1", "41500": "BJVSCOT2", "41501": "BJXBLAN1", "41502": "BJXBLAN2",
 "41503": "BJZACHA1", "41504": "BJZACHA2", "41505": "BJZOLA1", "41506": "BJZOLA2", "41564": "ID3VALL1", "41565": "ID3VALL2",
 "41566": "IDADMIN1", "41567": "IDADMIN2", "41571": "IDATLAN1", "41572": "IDATLAN2", "41575": "IDCECOM1", "41576": "IDCECOM2",
 "41578": "IDCHAMP1", "41579": "IDCHAMP2", "41580": "IDCHASS1", "41581": "IDCHASS2", "41582": "IDDELOR1", "41583": "IDDELOR2",
 "41584": "IDDOISN1", "41585": "IDDOISN2", "41586": "IDFAUVE1", "41587": "IDFAUVE2", "41588": "IDGALOU1", "41589": "IDGARE1",
 "41590": "IDGBUIS1", "41591": "IDGERMA1", "41592": "IDGERMA2", "41595": "IDHOTEL1", "41596": "IDHOTEL2", "41597": "IDHUBER1",
 "41598": "IDHUBER2", "41599": "IDLANS1", "41600": "IDLANS2", "41602": "IDPISCI1", "41603": "IDPISCI2", "41604": "IDPLANT1",
 "41605": "IDPLANT2", "41606": "IDPLOUV1", "41607": "IDPLOUV2", "41608": "IDPPLAT1", "41609": "IDPPLAT2", "41610": "IDPVINC1",
 "41611": "IDPVINC2", "41615": "IDSAYES1", "41616": "IDSAYES2", "41617": "IDSEIGL1", "41618": "IDSEIGL2", "41620": "IDTRIFO1",
 "41621": "IDTRIFO2", "41622": "IDTRUFF1", "41623": "IDTRUFF2", "41624": "IDVICAT1", "41625": "IDVICAT2", "41634": "MBHLM1",
 "41635": "MBHLM2", "41654": "NVBASV1", "41655": "NVBASV2", "41659": "NVPLACE1", "41660": "NVPONTA1", "41661": "NVPONTA2",
 "41662": "NVRUFF1", "41663": "NVRUFF2", "41666": "QF3COMM1", "41667": "QF3COMM2", "41668": "QFA43ZI1", "41669": "QFALLIN1",
 "41670": "QFANJOU2", "41671": "QFANJOU3", "41672": "QFARRI1", "41673": "QFARRI2", "41674": "QFBRET1", "41675": "QFBRET2",
 "41676": "QFCHARR1", "41677": "QFCHARR2", "41678": "QFCOCHE1", "41679": "QFCOCHE2", "41680": "QFDAUPH1", "41681": "QFDAUPH2",
 "41682": "QFFURIN1", "41683": "QFFURIN2", "41684": "QFGARE1", "41685": "QFGARE2", "41686": "QFGARGU1", "41687": "QFGARGU2",
 "41688": "QFGARI1", "41689": "QFGARI2", "41690": "QFLAFA1", "41691": "QFLAFA2", "41692": "QFLIEUS1", "41693": "QFLIEUS2",
 "41694": "QFMAINE1", "41695": "QFMAINE2", "41696": "QFMAIRI1", "41697": "QFMAIRI2", "41698": "QFMALA1", "41699": "QFMALA2",
 "41700": "QFMOINE1", "41701": "QFMOINE2", "41702": "QFMONUM1", "41703": "QFMONUM2", "41705": "QFMUGUE1", "41706": "QFMUGUE2",
 "41707": "QFNOIRE1", "41708": "QFNOIRE2", "41709": "QFRP4R1", "41710": "QFRP4R2", "41711": "QFRUMO1", "41712": "QFRUMO2",
 "41713": "QFRURUI1", "41714": "QFRURUI2", "41724": "RMHALLS1", "41725": "RMHALLS2", "41726": "RMHOTLV1", "41727": "RMHOTLV2",
 "41728": "RMLAVAI1", "41729": "RMLAVAI2", "41733": "RMPHARM1", "41734": "RMPHARM2", "41736": "RMRPLAC1", "41737": "RMRPLAC2",
 "41744": "RMTILLE1", "41745": "RMTILLE2", "41750": "RMZAPER1", "41751": "RMZAPER2", "41783": "SSDEMPT1", "41784": "SSDEMPT2",
 "41786": "SSEGLIS1", "41787": "SSEGLIS2", "41788": "SSFLOS1", "41789": "SSFLOS2", "41796": "SSMOLLA1", "41797": "SSMOLLA2",
 "41802": "SSPRECH1", "41803": "SSPRECH2", "41812": "SSSMART1", "41813": "SSSMART2", "41816": "SSTRUIT1", "41817": "SSTRUIT2",
 "41820": "SSZONEA1", "41821": "SSZONEA2", "41842": "VFAILLA1", "41843": "VFAILLA2", "41844": "VFARMIE1", "41845": "VFARMIE2",
 "41846": "VFAUBEP2", "41847": "VFBERTH1", "41848": "VFBERTH2", "41849": "VFBOIS1", "41850": "VFBOIS2", "41851": "VFBOURG1",
 "41852": "VFBOURG2", "41853": "VFBRET1", "41854": "VFBRET2", "41855": "VFCCIN1", "41856": "VFCCIN2", "41857": "VFCHAR1",
 "41858": "VFCHAR2", "41859": "VFCHENE2", "41864": "VFCRUIZ1", "41865": "VFCRUIZ2", "41868": "VFESSAR2", "41872": "VFEUROP1",
 "41873": "VFEUROP2", "41874": "VFFOUGE1", "41875": "VFFOUGE2", "41876": "VFFOUGH2", "41877": "VFGINET1", "41878": "VFGINET2",
 "41879": "VFHALLE2", "41880": "VFHUDSO2", "41884": "VFMRAZ1", "41885": "VFMRAZ2", "41886": "VFMUISS1", "41887": "VFMUISS2",
 "41888": "VFNOYER1", "41889": "VFNOYER2", "41890": "VFPASTE1", "41891": "VFPASTE2", "41892": "VFPINED1", "41893": "VFPINED2",
 "41894": "VFPONT1", "41895": "VFPONT2", "41896": "VFQUINC2", "41898": "VFREPUB1", "41899": "VFREPUB2", "41900": "VFROCHE1",
 "41901": "VFROCHE2", "41904": "VFSECU1", "41905": "VFSECU2", "41908": "VFSTADE1", "41909": "VFSTADE2", "41910": "VFSTBC1",
 "41911": "VFSTBC2", "41914": "VFSTBC5", "41915": "VFSTBC6", "41919": "VFTECHO1", "41920": "VFTECHO2", "41923": "VFVELLE1",
 "41924": "VFVELLE2", "41925": "VMBELMO1", "41926": "VMBELMO2", "41929": "VMCHATE1", "41930": "VMCHATE2", "41933": "VMCOND1",
 "41934": "VMCOND2", "41937": "VMGARE1", "41938": "VMGARE2", "41943": "VMGUING1", "41944": "VMGUING2", "41945": "VMILOTS1",
 "41946": "VMILOTS2", "41947": "VMKIOSQ1", "41948": "VMKIOSQ2", "41951": "VMNAUTA1", "41952": "VMNAUTA2", "41957": "VPALPES2",
 "41958": "VPARTOI1", "41959": "VPARTOI2", "41962": "VPGARE1", "41963": "VPGARE2", "41964": "VPGARE3", "41965": "VPGENDA1",
 "41966": "VPGENDA2", "41967": "VPHPOST1", "41968": "VPHPOST2", "41969": "VPJMOUL1", "41970": "VPJMOUL2", "41971": "VPLIBER1",
 "41972": "VPLIBER2", "41973": "VPLOIPE1", "41974": "VPLOIPE2", "41975": "VPMAIRI1", "41976": "VPMAIRI2", "41977": "VPMALA1",
 "41978": "VPMALA2", "41979": "VPPICAR1", "41980": "VPPICAR2", "41981": "VPPISCI1", "41982": "VPPISCI2", "41983": "VPRIANT1",
 "41984": "VPRIANT2"
}));
// Relevés PAN du 12/12/2026. À Aubenas, courses uniques par ligne et heure initiale.
// Associer les arrêts par stop_sequence explicite, sans combler les séquences absentes.
const aubenasCourses=new Map(Object.entries({
 "AUBENAS:ServiceJourney:40413:LOC": {
  "rt": "4404|26505392:T4|14:50:00",
  "route": "AUBENAS:Line:4404:LOC",
  "points": {
   "FR:07019:ZE:16165:AUBENAS": "44619",
   "FR:07229:ZE:16045:AUBENAS": "44114",
   "FR:07229:ZE:16019:AUBENAS": "44087",
   "FR:07229:ZE:16020:AUBENAS": "44089",
   "FR:07229:ZE:16112:AUBENAS": "44205",
   "FR:07229:ZE:16046:AUBENAS": "44115",
   "FR:07019:ZE:15968:AUBENAS": "44032",
   "FR:07019:ZE:15960:AUBENAS": "44023",
   "FR:07019:ZE:15961:AUBENAS": "44024",
   "FR:07019:ZE:16116:AUBENAS": "44402",
   "FR:07019:ZE:15954:AUBENAS": "44015",
   "FR:07019:ZE:15952:AUBENAS": "44013",
   "FR:07019:ZE:16016:AUBENAS": "44084"
  }
 },
 "AUBENAS:ServiceJourney:40116:LOC": {
  "rt": "4401|26505209:T9|14:55:00",
  "route": "AUBENAS:Line:4401:LOC",
  "points": {
   "FR:07019:ZE:16162:AUBENAS": "44616",
   "FR:07019:ZE:15968:AUBENAS": "44032",
   "FR:07019:ZE:15945:AUBENAS": "44005",
   "FR:07019:ZE:15970:AUBENAS": "44034",
   "FR:07019:ZE:16001:AUBENAS": "44068",
   "FR:07019:ZE:15972:AUBENAS": "44036",
   "FR:07019:ZE:16014:AUBENAS": "44082",
   "FR:07019:ZE:15944:AUBENAS": "44004",
   "FR:07019:ZE:16093:AUBENAS": "44177",
   "FR:07019:ZE:16094:AUBENAS": "44178",
   "FR:07019:ZE:16095:AUBENAS": "44179",
   "FR:07019:ZE:16096:AUBENAS": "44180",
   "FR:07019:ZE:16173:AUBENAS": "44708",
   "FR:07019:ZE:15952:AUBENAS": "44013",
   "FR:07019:ZE:16016:AUBENAS": "44084",
   "FR:07019:ZE:16008:AUBENAS": "44075",
   "FR:07019:ZE:16006:AUBENAS": "44073",
   "FR:07019:ZE:15974:AUBENAS": "44038",
   "FR:07019:ZE:16000:AUBENAS": "44067"
  }
 },
 "AUBENAS:ServiceJourney:40215:LOC": {
  "rt": "4402|26505442:T8|15:07:00",
  "route": "AUBENAS:Line:4402:LOC",
  "points": {
   "FR:07122:ZE:15988:AUBENAS": "44054",
   "FR:07122:ZE:15985:AUBENAS": "44049",
   "FR:07122:ZE:16098:AUBENAS": "44184",
   "FR:07122:ZE:16099:AUBENAS": "44185",
   "FR:07122:ZE:16113:AUBENAS": "44206",
   "FR:07122:ZE:15989:AUBENAS": "44055",
   "FR:07231:ZE:16041:AUBENAS": "44110",
   "FR:07231:ZE:16035:AUBENAS": "44104",
   "FR:07231:ZE:16038:AUBENAS": "44107",
   "FR:07231:ZE:16036:AUBENAS": "44105",
   "FR:07231:ZE:16033:AUBENAS": "44102",
   "FR:07231:ZE:16031:AUBENAS": "44100",
   "FR:07231:ZE:16042:AUBENAS": "44111",
   "FR:07019:ZE:15965:AUBENAS": "44028",
   "FR:07019:ZE:16017:AUBENAS": "44085",
   "FR:07019:ZE:16171:AUBENAS": "44706",
   "FR:07019:ZE:15959:AUBENAS": "44022",
   "FR:07019:ZE:16173:AUBENAS": "44708",
   "FR:07019:ZE:72773:AUBENAS": "44209",
   "FR:07019:ZE:15943:AUBENAS": "44003",
   "FR:07019:ZE:16115:AUBENAS": "44302",
   "FR:07019:ZE:16016:AUBENAS": "44084",
   "FR:07019:ZE:16044:AUBENAS": "44113",
   "FR:07019:ZE:15971:AUBENAS": "44035",
   "FR:07019:ZE:16011:AUBENAS": "44079",
   "FR:07325:ZE:16012:AUBENAS": "44080",
   "FR:07325:ZE:16047:AUBENAS": "44116",
   "FR:07289:ZE:16028:AUBENAS": "44097",
   "FR:07289:ZE:16027:AUBENAS": "44096",
   "FR:07289:ZE:16021:AUBENAS": "44090",
   "FR:07289:ZE:16024:AUBENAS": "44093"
  }
 },
 "AUBENAS:ServiceJourney:40316:LOC": {
  "rt": "4403|26505251:T7|14:47:00",
  "route": "AUBENAS:Line:4403:LOC",
  "points": {
   "FR:07019:ZE:16164:AUBENAS": "44618",
   "FR:07019:ZE:15968:AUBENAS": "44032",
   "FR:07019:ZE:16044:AUBENAS": "44113",
   "FR:07019:ZE:15971:AUBENAS": "44035",
   "FR:07019:ZE:16016:AUBENAS": "44084",
   "FR:07019:ZE:16008:AUBENAS": "44075",
   "FR:07019:ZE:16006:AUBENAS": "44073",
   "FR:07116:ZE:15980:AUBENAS": "44044",
   "FR:07116:ZE:15978:AUBENAS": "44042",
   "FR:07116:ZE:15976:AUBENAS": "44040",
   "FR:07116:ZE:15982:AUBENAS": "44046",
   "FR:07331:ZE:16060:AUBENAS": "44129",
   "FR:07331:ZE:16049:AUBENAS": "44118",
   "FR:07331:ZE:16054:AUBENAS": "44123",
   "FR:07331:ZE:16063:AUBENAS": "44132",
   "FR:07331:ZE:16062:AUBENAS": "44131",
   "FR:07331:ZE:16052:AUBENAS": "44121"
  }
 }
}));
const bernayStops=new Map(Object.entries({
 "FR:27056:ZE:4810781540483072:ATOUMOD014": "BYHOP1",
 "FR:27056:ZE:4851335628324864:ATOUMOD014": "BYECLC2",
 "FR:27056:ZE:4884844963168256:ATOUMOD014": "BYSTMIC2",
 "FR:27056:ZE:5484943498018816:ATOUMOD014": "BYAJFK2",
 "FR:27056:ZE:5971865148325888:ATOUMOD014": "BYCMC2",
 "FR:27056:ZE:6010744870010880:ATOUMOD014": "BYRMAT1",
 "FR:27398:ZE:5668124840951808:ATOUMOD014": "BYAQUA1"
}));
function boardingKeys(row,format){
 const trip=String(row.tripId),route=String(row.routeId),stop=String(row.from);
 if(!format||format==='EXACT')return [trip,stop,route];
 if(format==='LEO37'){
  const pair=trip.match(/^(13046|13055)\{(DIM[12]_2)\}-(25|26)U_PSC_LMCJVSDF_01_DF$/);
  if(!pair||route!==pair[2]||route!==(pair[1]==='13046'?'DIM2_2':'DIM1_2'))return null;
  return [trip.replace('}-25U_', '}-26U_'),stop,route];
 }
 if(format==='TILT'){
  const ids=[trip,stop,route];
  return ids.every(id=>id.startsWith('TILT:')&&id.length>5)?ids.map(id=>id.slice(5)):null;
 }
 if(format==='LIA')return route.startsWith('8-')?[trip,stop,route.slice(2)]:null;
 if(format==='CITEA')return [trip.replace(/^sam2_(?=\d+$)/,'sam_'),stop,route];
 if(format==='AUBENAS'){
  const course=aubenasCourses.get(trip);
  if(!course||course.route!==route||!Object.hasOwn(course.points,stop))return null;
  return [course.rt,course.points[stop],course.rt.split('|')[0]];
 }
 if(format==='BERNAY'){
  if(trip!=='ATOUMOD014:ServiceJourney:5945799778238464x4:LOC'||route!=='ATOUMOD014:Line:30030155:LOC'||!bernayStops.has(stop))return null;
  return ['246{IBUS_3}-IBUS_PS1_LMWJVS',bernayStops.get(stop),'IBUS_3'];
 }
 if(format==='ZENBUS')return [trip,stop,route];
 if(format==='RUBAN'){
  const id=trip.match(/^BOURGOINxJALLIEU:ServiceJourney:(\d+)x(\d+):LOC$/);
  const line=route.match(/^BOURGOINxJALLIEU:Line:([^:]+):LOC$/);
  const code=rubanStops.get(stop.match(/^FR:\d+:ZE:(\d+):BOURGOINxJALLIEU$/)?.[1]);
  return id&&line&&code?[id[1]+'-'+id[2],code,line[1]]:null;
 }
 if(format==='RUBIS'){
  const line=route.match(/^RUBIS:Line:(\d+):LOC$/)?.[1];
  const point=rubisStops.get(row.originStop?.stopCode);
  if(!rubisRoutes[line]||!point||!trip.startsWith('RUBIS:ServiceJourney:')||!stop.endsWith(':RUBIS')||!/^\d+$/.test(row.rubisCourse))return null;
  return [String(row.rubisCourse),point,rubisRoutes[line]];
 }
 if(format==='TBM')return /^tbm\d+$/.test(trip)&&/^b_\d+_\d+$/.test(row.tbmTripId)?[row.tbmTripId,stop,route]:null;
 if(format==='RIOM'||format==='VICHY'){
  const code=row.originStop?.stopCode;
  const match=trip.match(/^(RIOM|VICHY):ServiceJourney:(\d+(?:x\d+)?):LOC$/);
  const line=route.match(/^(RIOM|VICHY):Line:([^:]+):LOC$/);
  if(!code||match?.[1]!==format||line?.[1]!==format||!stop.endsWith(':'+format))return null;
  return [match[2].replace('x','_'),code,line[2]];
 }
 if(!['BLOIS','ALEOP','AXEOBUS','NOGENT','VENDOME','SABLE_SUR_SARTHE','ILLYGO','BREVIBUS','VIERZON'].includes(format))return null;
 const prefix=format+':';
 const [t,s,r]=format==='AXEOBUS'?[prefix,prefix,prefix]:[prefix+'VehicleJourney:',prefix+'Quay:',prefix+'Line:'];
 if(!trip.startsWith(t)||!stop.startsWith(s)||!route.startsWith(r))return null;
 return [trip.slice(t.length),stop.slice(s.length),route.slice(r.length)];
}
// Sans start_date, ne retenir que les départs du jour civil de Paris, sans franchir minuit.
const boardingDay=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'});
// Les numéros de course diffèrent entre les deux publications. Exiger quatre arrêts dans le même ordre.
const patternCache=new WeakMap();
function patternUpdate(row,feed,format,planned){
 const timed=format==='PLANNED4',undated=timed||format==='TAO';
 const pattern=row.boardingPattern;
 if(!pattern||pattern.length!==4||pattern[0][0]!==row.from||!row.uniqueBoarding||row.frequencyBased||!Number.isFinite(planned))return null;
 const route=format==='MOCA'?row.routeId.match(/^ATOUMOD041:Line:(\d+):LOC$/)?.[1]:noticeRoute(row.routeId,format);
 if(!route)return null;
 if(undated&&(!Number.isFinite(feed.timestamp)||boardingDay.format(planned)!==row.serviceDate||
    boardingDay.format(feed.timestamp)!==row.serviceDate))return null;
 let groups=patternCache.get(feed);
 if(!groups){
  groups=new Map();
  const trips=new Map();
  for(const [key,events] of feed.departures){
   const [id,stop]=JSON.parse(key);
   if(!trips.has(id))trips.set(id,[]);
   const trip=trips.get(id);
   trip.push(events.length===1?{...events[0],stop}:null);
   if(trip.length<4)continue;
   const block=trip.slice(-4);
   if(!block.every(e=>Number.isFinite(timed?e?.planned:e?.forecast)&&e.route===block[0].route&&e.date===block[0].date))continue;
   const k=JSON.stringify([block[0].route,block[0].date,...block.map(e=>e.stop)]);
   if(!groups.has(k))groups.set(k,[]);
   groups.get(k).push({times:block.map(e=>timed?e.planned:e.forecast),seconds:block[0].seconds});
  }
  patternCache.set(feed,groups);
 }
 const stops=pattern.map(t=>format==='MOCA'?t[0].match(/^FR:\d+:ZE:(\d+):ATOUMOD041$/)?.[1]:t[0]);
 if(!stops.every(Boolean))return null;
 const key=JSON.stringify([route,undated?'':row.serviceDate.replace(/-/g,''),...stops]);
 const matches=(groups.get(key)||[]).filter(({times})=>times.every((t,i)=>Math.abs(t-planned-pattern[i][1])<=(timed?1000:300000)&&(!i||t>=times[i-1])));
 if(matches.length!==1)return null;
 const {times,seconds}=matches[0];
 if(timed&&!(seconds>0&&seconds<=3600))return null;
 const forecast=times[0]+(timed?seconds*1000:0);
 if(undated&&boardingDay.format(forecast)!==row.serviceDate)return null;
 if(forecast<=planned||forecast<feed.timestamp||forecast-feed.timestamp>10800000)return null;
 return {minutes:Math.ceil((forecast-planned)/60000),timestamp:feed.timestamp,estimated:true};
}
function gtfsBoardingUpdate(row,feed,format,allowForecast=false){
 if(!row.tripId||!row.from||!row.routeId||!row.serviceDate)return null;
 const planned=ms(row.departure);
 if(['CHAMONIX','ARTIS','PLANNED4','TAO','MOCA'].includes(format))return patternUpdate(row,feed,format,planned);
 const keys=boardingKeys(row,format);
 if(!keys||!keys.every(Boolean))return null;
 const candidates=feed.departures.get(JSON.stringify([keys[0],keys[1]]))||[];
 if(format==='TILT'&&candidates[0]?.forecast!==undefined){
  const x=candidates[0];
  if(candidates.length!==1||!Number.isFinite(x.forecast)||!Number.isFinite(planned)||
     x.forecast-planned>900000||x.forecast<feed.timestamp||x.forecast-feed.timestamp>10800000||
     ![planned,x.forecast,feed.timestamp].every(t=>Number.isFinite(t)&&boardingDay.format(t)===row.serviceDate))return null;
 }
 if(['AUBENAS','BERNAY','ZENBUS','RUBAN','NOGENT','VENDOME','SABLE_SUR_SARTHE','ILLYGO','BREVIBUS','VIERZON'].includes(format)){
  const x=candidates[0];
  if(candidates.length!==1||x.date!==row.serviceDate.replace(/-/g,'')||
     !Number.isFinite(x.forecast)||x.forecast<feed.timestamp||x.forecast-feed.timestamp>10800000||
     x.forecast-planned>900000)return null;
 }
 if(format==='EXACT'||format==='TILT'||format==='LEO37'){
  const x=candidates[0];
  if(format==='LEO37'&&x?.date!==row.serviceDate.replace(/-/g,''))return null;
  if(candidates.length!==1||!row.uniqueBoarding||row.frequencyBased||x.route!==keys[2]||
     x.planned!==planned||!(x.seconds>0&&x.seconds<=3600)||
     (x.date&&x.date!==row.serviceDate.replace(/-/g,'')))return null;
  const expected=planned+x.seconds*1000;
  if(![planned,expected,feed.timestamp].every(t=>Number.isFinite(t)&&boardingDay.format(t)===row.serviceDate)||
     expected<feed.timestamp||expected-feed.timestamp>10800000)return null;
  return {minutes:Math.ceil(x.seconds/60),timestamp:feed.timestamp};
 }
 if(candidates.some(x=>x.delayOnly)){
  const x=candidates[0];
  if(candidates.length!==1||x.route!==keys[2]||row.frequencyBased||row.uniqueBoarding!==true||
     !(x.seconds>0&&x.seconds<=3600)||!Number.isFinite(planned)||
     (x.date&&x.date!==row.serviceDate.replace(/-/g,'')))return null;
  const expected=planned+x.seconds*1000;
  if(![planned,expected,feed.timestamp].every(t=>Number.isFinite(t)&&boardingDay.format(t)===row.serviceDate)||
     Math.abs(expected-feed.timestamp)>60000)return null;
  return {minutes:Math.ceil(x.seconds/60),timestamp:feed.timestamp};
 }
 if(allowForecast&&candidates.length===1&&Number.isFinite(candidates[0].forecast)){
  const x=candidates[0];
  if(x.route!==keys[2]||row.frequencyBased||row.uniqueBoarding!==true)return null;
  if(x.date===''){
   if(allowForecast!=='sameDay'||![planned,x.forecast,feed.timestamp].every(t=>Number.isFinite(t)&&boardingDay.format(t)===row.serviceDate))return null;
   if(x.forecast<feed.timestamp||x.forecast-feed.timestamp>3*3600000)return null;
  }else if(x.date!==row.serviceDate.replace(/-/g,''))return null;
  const delta=x.forecast-planned;
  if(!(delta>0&&delta<=3600000))return null;
  return {minutes:Math.ceil(delta/60000),timestamp:feed.timestamp,estimated:true};
 }
 if(format==='LIA'){
  if(candidates.length!==1||!row.uniqueBoarding||row.frequencyBased)return null;
  const x=candidates[0],expected=x.planned+x.seconds*1000;
  if(![planned,expected,feed.timestamp].every(t=>Number.isFinite(t)&&boardingDay.format(t)===row.serviceDate)||
     expected<feed.timestamp||expected-feed.timestamp>10800000)return null;
 }
 const matches=candidates.filter(x=>((!format&&!x.route)||x.route===keys[2])&&
  (!x.date||x.date===row.serviceDate.replace(/-/g,''))&&Math.abs(x.planned-planned)<=60000);
 return matches.length===1&&matches[0].seconds>0?{minutes:Math.ceil(matches[0].seconds/60),timestamp:feed.timestamp}:null;
}
function makeProviders(r,opts={}){
  const dateParts=when=>{
   const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(when));
   const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));
   return {date:p.year+'-'+p.month+'-'+p.day,clock:p.hour+':'+p.minute+':00'};
  };

 const fetcher=opts.fetcher||((url,init)=>gtfsCacheFetch(r,url,init));
 const noticeSnapshots=new Map();
 function fetchLineNotices(source){
  if(source.extraUrl)return Promise.all([source.url,source.extraUrl].map(url=>fetchLineNotices({url,agency:source.agency})));
  const now=Date.now(),previous=noticeSnapshots.get(source.url);
  if(previous&&now-previous.at<60000)return previous.promise;
  const promise=Promise.resolve().then(async()=>{
   const response=await fetcher(source.url,{signal:AbortSignal.timeout(1600),cache:'no-store',credentials:'omit'});
   if(!response.ok)return null;
   const bytes=await boundedBoardingBytes(response,BOARDING_REALTIME_MAX_BYTES);
   return bytes?gtfsLineNotices(bytes,Date.now(),source.agency,source.networkAgency):null;
  }).catch(()=>null);
  noticeSnapshots.set(source.url,{at:now,promise});
  trimMemoryCache(noticeSnapshots,lowMemoryDevice(r)?2:6);
  return promise;
 }
 const boardingSnapshots=new Map();
 function fetchBoardingSnapshot(source,agency){
  const previous=boardingSnapshots.get(source.url);
  const now=Date.now();
  if(previous&&now-previous.at<30000)return previous.promise;
  const promise=Promise.resolve().then(async()=>{
   const response=await fetcher(source.url,{signal:AbortSignal.timeout(1600),cache:'no-store',credentials:'omit'});
   if(!response.ok)return null;
   const bytes=await boundedBoardingBytes(response,source.selective?BOARDING_LARGE_MAX_BYTES:BOARDING_REALTIME_MAX_BYTES);
   if(!bytes)return null;
   return combinedSnapshot(bytes,source,agency);
  }).catch(()=>null);
  boardingSnapshots.set(source.url,{at:now,promise});
  trimMemoryCache(boardingSnapshots,lowMemoryDevice(r)?2:4);
  return promise;
 }
 const P={};
 for(const line of ['360','380','460','461'])P['proximiti'+line]={
  name:'Proxim iTi Agile · ligne '+line,
  enabled:task=>proximitiPairs(task,line).length>0,
  disabledReason:'hors axe ou calendrier de la ligne '+line,
  run:async task=>proximitiJourneys(task,line)
 };
 // 22/11/2026 (Laurent : blocages répétés de 30-40 s mesurés sur son téléphone, réseau très lent — 0 à 5 Ko/s
 // vu sur ses captures) : un seul incident du worker (erreur réseau pendant un téléchargement GTFS sur une
 // connexion instable, par exemple) mettait __cpHubWorkerOff à true DÉFINITIVEMENT pour le reste de la
 // session. Chaque recherche suivante retombait alors sur le calcul synchrone sur le fil principal — et
 // décompresser/analyser un flux GTFS de plusieurs Mo en JS bloque réellement l'écran plusieurs dizaines de
 // secondes, ce qui correspond exactement aux mesures (toujours ~36-41 s, cohérent avec la taille des flux).
 // Le diagnostic confirmait d'ailleurs « fil principal » sur un des moteurs. Un incident réseau isolé ne doit
 // pas condamner tout le reste de la session au calcul synchrone : on retente un nouveau worker à chaque
 // appel, avec juste un court répit (10 s) après un échec pour éviter de boucler sur un worker réellement cassé.
 // 22/11/2026 (Laurent : « ça bloque encore », mesuré en direct dans le navigateur — tâches synchrones de
 // 400 ms à 3 s répétées, cohérent avec un calcul GTFS sur le fil principal) : la cause RÉELLE trouvée ici,
 // jamais corrigée jusqu'à présent — cette condition excluait le worker dès qu'un « fetcher » personnalisé
 // était fourni à makeProviders(), et app.js en fournit TOUJOURS un (regionalFetch) à chaque recherche réelle.
 // Résultat : le worker n'a jamais tourné une seule fois en production, malgré toute la logique de reprise et
 // de diagnostic ci-dessous — chaque recherche retombait systématiquement sur le calcul synchrone qui bloque
 // l'écran. Le worker ne reçoit de toute façon jamais ce fetcher (non clonable vers un Worker ; il utilise son
 // propre fetch et son propre cache hors ligne) — regionalFetch n'étant qu'un simple relais de window.fetch
 // sans aucune logique propre, rien n'empêche le worker de s'activer même quand un fetcher est fourni.
 const canWorker=()=>typeof r.Worker==='function'&&!(r.__cpHubWorkerOffUntil&&Date.now()<r.__cpHubWorkerOffUntil);
 // 22/11/2026 (Laurent : blocage encore à ~40 s après le correctif du répit de 10 s, sans amélioration visible) :
 // le code précédent remplaçait systématiquement la vraie erreur du worker par un message générique ('worker'),
 // impossible à diagnostiquer à distance. On garde maintenant la vraie raison (message du navigateur, ou
 // exception de construction si le Worker est bloqué d'emblée — ex. CSP — ce qui ne déclenchait même pas
 // onerror et n'était donc jamais compté comme un échec) dans un diagnostic visible, pour savoir enfin si le
 // worker échoue à chaque recherche (et pourquoi) ou seulement de temps en temps.
 const noteWorkerFail=reason=>{r.__cpHubWorkerLastError=reason+' ('+new Date().toLocaleTimeString('fr-FR',{timeZone:'Europe/Paris'})+')';r.__cpHubWorkerFailCount=(r.__cpHubWorkerFailCount||0)+1;};
 // 23/11/2026 (Laurent : « Correspondances entre réseaux (GTFS) : timeout » après le correctif de cession
 // entre paires — les autres moteurs (SNCF/FlixBus/BlaBlaCar Bus, trajets directs) n'échouaient plus, mais
 // celui-ci continuait d'échouer à 90 s pile) : P.local_correspondances et P['national_'+operator] ont
 // volontairement un budget de 150 s chacun (timeoutMs, plus bas dans ce fichier — pensé pour le cas où
 // plusieurs flux GTFS doivent d'abord être téléchargés sur une connexion lente), mais ce délai interne au
 // worker était figé à 90 s pour TOUT appel, quel que soit le calcul demandé — il coupait donc court avant
 // même que le budget de 150 s prévu par l'appelant ne soit atteint. Rendu configurable par appel.
 const makeWorker=()=>{
  let worker=null,workerSequence=0,workerDisposed=false,idleTimer=null;
  const workerPending=new Map();
  const stopWorker=error=>{
   clearTimeout(idleTimer);idleTimer=null;
   const current=worker;worker=null;
   for(const request of workerPending.values()){clearTimeout(request.t);request.reject(error);}
   workerPending.clear();
   current?.terminate();
  };
  const dispose=()=>{
   workerDisposed=true;
   stopWorker(new Error('Recherche transport annulée'));
  };
  const releaseIdle=()=>{clearTimeout(idleTimer);idleTimer=null;if(worker&&!workerPending.size)stopWorker(new Error('Worker inactif'));};
  // 11/12/2026 (Laurent : « Correspondances entre réseaux » et « TPG Genève + Alpbus » échouent encore à
  // chaque « Actualiser », même juste après un essai réussi) : ce délai d'inactivité (15-30 s) tuait le
  // worker — et avec lui tout le cache de flux GTFS décodés que readyFeedLimit vient d'agrandir (même date,
  // commentaire ci-dessus) — bien avant qu'un humain n'ait le temps de relire le diagnostic affiché et de
  // cliquer à nouveau. Une seule recherche de correspondances peut déjà prendre 90 s à elle seule : un répit
  // de 15-30 s après la FIN de cette recherche ne laisse quasiment jamais la moindre chance de réutiliser le
  // cache. La vraie pression mémoire est déjà gérée séparément par l'évènement 'convoyage-memory-pressure'
  // (releaseIdleWorkers, cf. plus bas) ; ce délai à l'ancienneté n'a plus besoin d'être aussi court — on le
  // porte à 5 min (2 min en mémoire réduite), largement au-delà du temps de lecture d'un diagnostic réel.
  const scheduleIdle=()=>{if(!workerPending.size){clearTimeout(idleTimer);idleTimer=setTimeout(releaseIdle,lowMemoryDevice(r)?120000:300000);}};
  const run=(payload,timeoutMs=90000)=>new Promise((resolve,reject)=>{
   clearTimeout(idleTimer);idleTimer=null;
   if(workerDisposed){reject(new Error('Recherche transport annulée'));return;}
   if(!worker){
    try{worker=new r.Worker('transport-hub-local-worker.js?v=marge-20270101');}
    catch(e){r.__cpHubWorkerOffUntil=Date.now()+10000;noteWorkerFail('construction: '+(e&&e.message||e));reject(e);return;}
    const activeWorker=worker;
    const fail=(reason)=>{
     if(worker!==activeWorker)return;
     noteWorkerFail(reason);
     r.__cpHubWorkerOffUntil=Date.now()+10000;
     stopWorker(new Error('worker'));
    };
    worker.onerror=e=>fail('erreur: '+(e&&(e.message||e.type)||'?'));
    worker.onmessageerror=()=>fail('message illisible');
    worker.onmessage=({data})=>{
     if(worker!==activeWorker)return;
     const q=workerPending.get(data?.id);if(!q)return;
     workerPending.delete(data.id);clearTimeout(q.t);
     if(data.error)q.reject(new Error(data.error));else q.resolve(data);
     scheduleIdle();
    };
   }
   const id=++workerSequence;
   const t=setTimeout(()=>{workerPending.delete(id);noteWorkerFail('délai dépassé ('+Math.round(timeoutMs/1000)+' s)');
    const error=new Error('timeout');
    // 12/12/2026 (Laurent : « gros problème », Correspondances entre réseaux ARVI Cluses→Scionzier toujours
    // en échec malgré le budget déjà porté à 150 s) : stopWorker() ici terminate()ait le worker dès ce
    // simple délai dépassé — alors que le calcul en cours (téléchargement ZIP + décodage CPU, potentiellement
    // long au tout premier passage sur une zone/réseau jamais vus, ex. ARVI) continuait réellement de
    // progresser à l'intérieur. Tuer le worker à cet instant jette tout ce travail : le prochain essai
    // retélécharge et redécode tout depuis zéro, condamnant une zone lente à ne jamais aboutir. On laisse
    // maintenant le worker vivre et terminer en tâche de fond — l'appelant abandonne (reject ci-dessous),
    // mais le flux ZIP (cp-gtfs-zips, 12 h) et le flux décodé (feeds/readyFeedLimit, cf. commentaire
    // 11/12/2026 en tête de transport-hub-local-worker.js) restent utilisables : un essai suivant sur la
    // même zone profite de ce travail déjà fait au lieu de repartir à zéro. Le worker n'est désormais
    // terminé que sur un vrai plantage (onerror/onmessageerror, cf. fail() ci-dessus), jamais sur un simple
    // délai côté appelant.
    if(!workerPending.size)scheduleIdle();
    reject(error);},timeoutMs);
   workerPending.set(id,{resolve,reject,t});
   try{worker.postMessage({id,...payload,loadTimeoutMs:payload.loadTimeoutMs??Math.max(1000,timeoutMs-5000),lowMemory:lowMemoryDevice(r)});}catch(e){workerPending.delete(id);clearTimeout(t);noteWorkerFail('postMessage: '+(e&&e.message||e));reject(e);scheduleIdle();}
  });
  return {run,dispose,releaseIdle,pending:()=>workerPending.size};
 };
 // 12/12/2026 (Laurent : « worker de calcul en échec » des milliers de fois en une session, « Alpbus
 // Fournier », « TPG Genève » et « Correspondances entre réseaux » en délai fournisseur dépassé alors que
 // d'autres moteurs plus légers réussissent) : la collecte automatisée « Escargot » a ajouté 42 réseaux GTFS
 // locaux rien qu'aujourd'hui (691 → 733, cf. LOCAL_GTFS_NETWORKS), avec en plus de nombreux flux temps réel
 // supplémentaires sur des réseaux déjà existants — jusqu'à 14 moteurs consultés pour une seule recherche.
 // Tous les moteurs « local_* » partageaient UN SEUL worker (localWorker ci-dessous) : le JavaScript y reste
 // mono-thread, donc le décodage CPU (dézip + lecture CSV) d'un flux lourd (TPG Genève ≈ 6 Mo) bloque
 // réellement le fil pendant que d'autres requêtes, déjà envoyées via postMessage, attendent en file — elles
 // finissent par dépasser leur propre délai individuel (90 s) même si le worker n'a jamais planté, juste
 // parce qu'il traitait encore la requête précédente. Un petit pool de workers locaux (au lieu d'un seul)
 // permet un vrai parallélisme OS (chaque Worker a son propre thread) : chaque réseau est systématiquement
 // dirigé vers le même membre du pool (hachage stable de son identifiant), pour que son cache de flux déjà
 // décodé (feeds, transport-hub-local-worker.js) reste utile d'une recherche à l'autre, comme avant ce
 // correctif. connectionWorker et nationalWorker restent inchangés : ce sont des appels uniques et lourds
 // (jusqu'à 8 réseaux fédérés en un seul calcul pour les correspondances), que le parallélisme ne peut pas
 // accélérer — leur budget a déjà été revu séparément (cf. commentaires du 11/12 et 12/12 ci-dessous).
 // 12/12/2026 (Laurent : « ça m'a bien mis des trajets avant » après un long blocage du bouton « rechercher
 // avant/après » — sur sa machine, 4 cœurs : fil principal + connectionWorker + nationalWorker + 3 workers
 // locaux, soit jusqu'à 6 fils JS à faire tourner en même temps) : un pool fixe à 3 ignore le nombre réel de
 // cœurs disponibles. Sur une machine à peu de cœurs, les 3 workers locaux se disputent le CPU avec
 // connectionWorker (calcul lourd des correspondances, jusqu'à 8 réseaux fédérés) et le ralentissent par
 // contention — visible sur « Correspondances entre réseaux » passé de 124 s à 208 s juste après l'ajout du
 // pool. On garde toujours au moins 2 cœurs pour le fil principal + connectionWorker/nationalWorker (ils ne
 // tournent presque jamais vraiment en parallèle l'un de l'autre, mais mieux vaut la marge), et jamais plus
 // de 3 (au-delà, les réseaux locaux les plus lourds — TPG Genève, Alpbus Fournier — ne gagnent plus grand-
 // chose, cf. correctif du pool lui-même). navigator absent (tests Node, vieux navigateur) → repli à 4 cœurs
 // supposés, comme avant ce correctif (pool de 2) plutôt que de deviner une machine très modeste.
 const LOCAL_WORKER_POOL_SIZE=Math.max(1,Math.min(3,(Number(r.navigator?.hardwareConcurrency)||4)-2));
 const localWorkerPool=Array.from({length:LOCAL_WORKER_POOL_SIZE},()=>makeWorker());
 const hashLocalKey=key=>{const s=String(key||'').split('|')[0];let h=0;for(let i=0;i<s.length;i++)h=(h*31+s.charCodeAt(i))>>>0;return h%LOCAL_WORKER_POOL_SIZE;};
 // 12/12/2026 (Laurent, même soir : « worker de calcul en échec » 797 fois sur une seule session, dernière
 // raison « délai dépassé (90 s) », alors que le pool ci-dessus (parallélisme réel par cœur) vient tout
 // juste d'être corrigé le jour même) : la collecte « Escargot » a fait passer le nombre de moteurs locaux
 // consultés pour une seule recherche jusqu'à 14 (cf. commentaire ci-dessus) — mais le hachage stable de
 // hashLocalKey() dirige chaque réseau vers TOUJOURS le même membre du pool, qu'il soit libre ou non. Avec
 // seulement 2-3 workers pour 14 réseaux, plusieurs d'entre eux retombent forcément sur le même membre : si
 // ce membre traite déjà un flux lourd (TPG Genève, Alpbus Fournier…), les réseaux suivants qui lui sont
 // assignés attendent en file et peuvent dépasser leur propre délai (90-100 s) sans que leur propre décodage
 // ait même commencé — le worker n'est pas en cause, seule la file d'attente l'est. On garde le hachage
 // comme choix par défaut (pour que le cache de flux déjà décodé, feeds/readyFeedLimit, reste utile d'une
 // recherche à l'autre sur ce même réseau), mais seulement quand ce membre est libre ; s'il a déjà une
 // requête en cours, on bascule vers le membre du pool le moins chargé à cet instant (idéalement inactif)
 // plutôt que de faire la queue derrière un réseau sans rapport. En l'absence de contention (cas courant),
 // ce choix ne change rien : tout le pool est libre, le hachage l'emporte toujours.
 const pickLocalWorker=key=>{
  const home=hashLocalKey(key);
  if(!localWorkerPool[home].pending())return localWorkerPool[home];
  let best=home,bestPending=localWorkerPool[home].pending();
  for(let i=0;i<LOCAL_WORKER_POOL_SIZE;i++){
   if(i===home)continue;
   const pending=localWorkerPool[i].pending();
   if(pending<bestPending){best=i;bestPending=pending;if(!pending)break;}
  }
  return localWorkerPool[best];
 };
 // 15/12/2026 (Laurent : « worker de calcul en échec » 1256 fois en une session, toujours « délai dépassé »,
 // alors que SAFETY_MAX venait d'être réduit à 400 la veille sans effet sur ce compteur) : connectionWorker
 // restait un worker UNIQUE partagé par toute l'appli, contrairement à localWorkerPool ci-dessus (même
 // raisonnement, cf. commentaire du 12/12). Or une seule recherche sollicite ce calcul plusieurs fois
 // (Aller + Jonction + Retour, lancés en boucle sans s'attendre les uns les autres, cf. for(const task of
 // tasks) plus bas), et le bouton « rechercher avant/après » en redemande encore un : ces appels faisaient
 // la queue les uns derrière les autres sur ce worker unique, et ceux qui attendaient dépassaient leur
 // propre délai (90-300 s) avant même que leur calcul ait commencé — le worker n'était pas en cause, comme
 // pour le pool local ci-dessus. Petit pool (2 maximum, jamais plus, et seulement sur un appareil à 4 cœurs
 // ou plus — sinon 1 seul worker, comportement inchangé) : on vise Aller/Jonction/Retour pouvant tourner en
 // parallèle sans se bloquer mutuellement, sans reproduire le même pool que localWorkerPool (déjà jusqu'à 3)
 // qui aurait un coût de contention CPU plus élevé pour un calcul par nature plus lourd. Hachage stable par
 // task.label (Aller/Jonction/Retour) : une même tâche (y compris ses recherches « avant/après » répétées)
 // reste sur le même membre du pool, pour que son cache de flux GTFS déjà décodés (feeds, worker-local,
 // cf. transport-hub-local-worker.js) reste utile d'un appel à l'autre, comme pour pickLocalWorker.
 const CONNECTION_WORKER_POOL_SIZE=Math.max(1,Math.min(2,(Number(r.navigator?.hardwareConcurrency)||4)-2));
 const connectionWorkerPool=Array.from({length:CONNECTION_WORKER_POOL_SIZE},()=>makeWorker());
 const hashConnectionKey=key=>{const s=String(key||'');let h=0;for(let i=0;i<s.length;i++)h=(h*31+s.charCodeAt(i))>>>0;return h%CONNECTION_WORKER_POOL_SIZE;};
 const pickConnectionWorker=key=>{
  const home=hashConnectionKey(key);
  if(CONNECTION_WORKER_POOL_SIZE===1||!connectionWorkerPool[home].pending())return connectionWorkerPool[home];
  let best=home,bestPending=connectionWorkerPool[home].pending();
  for(let i=0;i<CONNECTION_WORKER_POOL_SIZE;i++){
   if(i===home)continue;
   const pending=connectionWorkerPool[i].pending();
   if(pending<bestPending){best=i;bestPending=pending;if(!pending)break;}
  }
  return connectionWorkerPool[best];
 };
 const nationalWorker=makeWorker();
 const nationalLoads=new AbortController();
 const nationalFeedCaches=[];
 const releaseIdleWorkers=()=>{localWorkerPool.forEach(w=>w.releaseIdle());connectionWorkerPool.forEach(w=>w.releaseIdle());nationalWorker.releaseIdle();};
 r.addEventListener?.('convoyage-memory-pressure',releaseIdleWorkers);
 Object.defineProperty(P,'dispose',{value:()=>{r.removeEventListener?.('convoyage-memory-pressure',releaseIdleWorkers);nationalLoads.abort();nationalFeedCaches.forEach(cache=>cache.clear());localWorkerPool.forEach(w=>w.dispose());connectionWorkerPool.forEach(w=>w.dispose());nationalWorker.dispose();}});
 const workerCall=(payload,timeoutMs)=>(payload.op==='national'?nationalWorker:payload.op==='correspondances'||payload.op==='moteur'?pickConnectionWorker(payload.key):pickLocalWorker(payload.key)).run(payload,timeoutMs);
 const workerRows=(key,urls,date,from,to,extra,budget)=>workerCall({key,urls,date,from,to,radius:3000,...extra},budget);
 // 21/11/2026 (Laurent : « l'écran se fige pendant la recherche ») : la recherche de correspondances
 // (nearbyTransferTrips même réseau + CPGTFSFederation.crossNetworkTrips entre réseaux, jusqu'à 28 paires
 // de réseaux) est le calcul le plus lourd de toute la recherche transport et tournait sur le fil principal.
 // Déplacée dans le même worker que les trajets directs (local_<id>) : voir transport-hub-local-worker.js.
 const workerCorrespondances=(payload,budget)=>workerCall({op:'correspondances',...payload},budget).then(d=>d.rows);
 // 21/11/2026 (Laurent : « ça bloque toujours ») : SNCF (TER/TGV)/FlixBus/BlaBlaCar Bus (national_<id>
 // plus bas) appelaient CPNationalGTFSJourneys.loadAndSearch directement sur le fil principal — jusqu'à
 // 4 recherches par mission sur le plus gros flux GTFS de tous (réseau SNCF national). Déplacée dans le
 // même worker (transport-hub-local-worker.js importe aussi transport-national-gtfs-journeys.js).
 const workerNationalSearch=(operator,resource,searchOptions,budget)=>workerCall({op:'national',operator,resource,searchOptions},budget).then(d=>d.result);
 // Regional GTFS archives already hosted by the project. These are scheduled
 // candidates only; the pedestrian router and confirmation checks still apply.
 // 23/11/2026 : localNetworks/base/deployedBase hissés au niveau de makeProviders (au lieu d'être internes au
 // bloc GTFS ci-dessous) pour que l'enrichissement des étapes OTP2 (P.otp, plus bas) puisse aussi s'en servir,
 // même avant que ce bloc ne s'exécute. Valeurs par défaut sûres (liste vide/chaîne vide/null) si les
 // bibliothèques GTFS locales ne sont pas chargées : aucun comportement existant ne change.
 let localNetworks=[],base='',deployedBase=null;
 if(r.CPGTFSLoader?.loadResource&&r.CPGTFSIndex?.nearbyDirectTrips){
  // Ignore malformed feed registry rows instead of aborting every local provider during initialization.
  localNetworks=Array.isArray(LOCAL_GTFS_NETWORKS)?LOCAL_GTFS_NETWORKS.filter(row=>
   Array.isArray(row)&&row.length===4&&typeof row[0]==='string'&&typeof row[1]==='string'&&
   typeof row[2]==='string'&&Array.isArray(row[3])&&row[3].length===4&&row[3].every(Number.isFinite)
  ):[];
  // Main is the canonical feed publication branch; the feature branch is a legacy fallback.
  // Prefer published main feeds on both Web and Android, including prefetch and OTP enrichment.
  base='https://raw.githubusercontent.com/at374/convoyage-app/feature/transports-aura-suisse/data/gtfs/';
  deployedBase=null;
  try{const l=r.location;if(l&&l.protocol==='https:'&&/(^|\.)github\.io$/.test(l.hostname))deployedBase=new URL('data/gtfs/',l.href).href;}catch(_){}
  // Les réseaux déjà lus restent en mémoire d'une recherche à l'autre (10 au maximum) : la 2e recherche et les actualisations de 5 min sont instantanées.
  const cache=r.__cpHubFeedCache||(r.__cpHubFeedCache=new Map());
  if(!cache.__w){const o=cache.set.bind(cache);cache.set=(k,v)=>{o(k,v);trimMemoryCache(cache,lowMemoryDevice(r)?2:3);return cache;};cache.__w=true;}
  const inBounds=(p,b)=>p&&p.lat>=b[0]&&p.lon>=b[1]&&p.lat<=b[2]&&p.lon<=b[3];
  // Un réseau n'est lu que s'il a un arrêt près du départ ET de l'arrivée (environ 15 km : au-delà de la trottinette).
  // Sans grille, ou si le réseau a changé depuis qu'elle a été calculée, on ne filtre pas.
  const casesParFichier=new Map();
  const arretProche=(file,p)=>{
   const entree=opts.stopGrid?.get(file);
   if(!entree||entree[0]!==opts.feedSizes?.get(file))return true;
   let cases=casesParFichier.get(file);
   if(!cases){cases=new Set(entree[1].split(' '));casesParFichier.set(file,cases);}
   const y=Math.floor(p.lat*20),x=Math.floor(p.lon*20);
   for(let i=-3;i<=3;i++)for(let j=-4;j<=4;j++)if(cases.has((y+i)+','+(x+j)))return true;
   return false;
  };
  const toISO=(date,clock)=>{
   if(!/^\d{1,3}:[0-5]\d:[0-5]\d$/.test(clock||''))return null;
   const [h,m,s]=clock.split(':').map(Number);
   const wall=Date.parse(date+'T00:00:00Z')+(h*3600+m*60+s)*1000;
   const tz=new Intl.DateTimeFormat('en-US',{timeZone:'Europe/Paris',timeZoneName:'shortOffset'})
    .formatToParts(new Date(wall)).find(x=>x.type==='timeZoneName')?.value||'';
   const match=/^GMT([+-])(\d{1,2})(?::(\d{2}))?$/.exec(tz);
   if(!match)return null;
   const offset=(match[1]==='+'?1:-1)*(Number(match[2])*60+Number(match[3]||0));
   return new Date(wall-offset*60000).toISOString();
  };
  // Web Worker unique (réutilisé) : lecture et recherche des réseaux locaux hors du fil de l'écran.
  // Ces archives ne fournissent que des créneaux sur réservation. Les exclure des correspondances fixes.
  const flexFeeds=typeof opts.onFlexCandidates==='function'&&r.CPGTFSFlexCourses?.nearby
   ?Object.entries(FLEX_GROUP_FEEDS).map(([pan,[name,bounds]])=>['flex_'+pan,name,'flex/'+pan+'.zip',bounds,true]):[];
  for(const [id,name,file,bounds,flexOnly] of [...localNetworks,...flexFeeds]){
   P['local_'+id]={name:name+' GTFS',
    // 06/12/2026 (Laurent : « TPG Genève + Alpbus Fournier (272) GTFS : délai fournisseur dépassé (65 s) »,
    // en wifi rapide — le réseau n'est donc pas en cause) : à ce palier de taille (2-8 Mo, ce flux pèse
    // ~5 Mo), le temps qui compte n'est pas le téléchargement (quasi instantané vérifié) mais le DÉCODAGE
    // (dézippage + lecture CSV de dizaines de milliers de lignes), qui est du calcul CPU sur le téléphone,
    // indépendant de la vitesse réseau. Le correctif du jour (recherche « avant l'ouverture » désormais
    // systématique, au lieu de réservée aux fenêtres de plus de 3h) sollicite en outre chaque moteur jusqu'à
    // deux fois par recherche au lieu d'une, ce qui augmente la charge du fil de calcul (Worker) partagé
    // entre tous les moteurs et rend ce palier plus susceptible d'être dépassé. On porte ce palier de 65 s
    // à 90 s pour laisser une marge réaliste au décodage, sans toucher aux autres paliers (plus petits
    // fichiers, déjà confortables ; plus gros fichiers, déjà à 85 s — portés eux aussi à 100 s par cohérence).
    // 21/12/2026 (Laurent : Retour Échirolles→Epagny Metz-Tessy, « Aucun trajet trouvé » alors que des bus
    // existent à Grenoble ; diagnostic : « worker de calcul en échec (215 fois) — délai dépassé (35 s) », et
    // écran figé au retour sur l'onglet — ce dernier symptôme correspond exactement au repli synchrone sur le
    // fil principal décrit plus haut, déclenché par CHAQUE échec du worker) : le palier 512 Ko-2 Mo (ex. SIBRA
    // Annecy, ~2,1 Mo, tout juste sous ce seuil) n'avait jamais reçu la même marge que les paliers voisins déjà
    // relevés le 06/12 (65→90 s, 85→100 s par cohérence) ; porté à 60 s. Le palier le plus bas (≤512 Ko) reste
    // à 25 s, confortable pour sa taille, mais relevé légèrement à 30 s par cohérence avec les deux hausses.
    get timeoutMs(){
     const bytes=opts.feedSizes?.get(file);
     if(!Number.isFinite(bytes)||bytes<=0)return undefined;
     if(bytes<=512*1024)return 30000;
     if(bytes<=2*1024*1024)return 60000;
     if(bytes<=8*1024*1024)return 90000;
     return 100000;
    },
    enabled:task=>!!queryWindow(task)&&(flexOnly
     ?nearTransportBounds(pt(task.from),bounds,3000)&&nearTransportBounds(pt(task.to),bounds,3000)
     :inBounds(pt(task.from),bounds)&&inBounds(pt(task.to),bounds)&&arretProche(file,pt(task.from))&&arretProche(file,pt(task.to))),
    disabledReason:'trajet hors zone du réseau local ou horaires manquants',
    // Préparation à l'avance : seulement le téléchargement (gardé sur le téléphone), sans lecture du fichier, pour ne jamais figer l'écran.
    prefetch:async()=>{
     const urls=[...new Set([deployedBase?deployedBase+file:null,'https://raw.githubusercontent.com/at374/convoyage-app/main/data/gtfs/'+file,
      'https://at374.github.io/convoyage-app/data/gtfs/'+file,base+file,file==='courchevel-cable.zip'?'https://transport.data.gouv.fr/resources/84308/download':null].filter(Boolean))];
     for(const u of urls){try{const x=await fetcher(u);if(x&&x.ok){await x.arrayBuffer();return true;}}catch(_){}}
     return false;
    },
    run:async(task,signal)=>{
     const w=queryWindow(task),when=ms(w.when);
     if(!Number.isFinite(when))return [];
     // Publication sans retouche : sur le site déployé (GitHub Pages), la copie du site passe en premier (c'est elle
     // que les tâches de la branche publiée rafraîchissent) ; sinon main puis le site publié.
     // L'ancienne branche Transports n'intervient qu'en dernier recours.
     const urls=[...new Set([deployedBase?deployedBase+file:null,'https://raw.githubusercontent.com/at374/convoyage-app/main/data/gtfs/'+file,
      'https://at374.github.io/convoyage-app/data/gtfs/'+file,base+file,file==='courchevel-cable.zip'?'https://transport.data.gouv.fr/resources/84308/download':null].filter(Boolean))];
     const {date,clock}=dateParts(when),resource={format:'GTFS',url:urls[0],fallbackUrls:urls.slice(1)};
     // 05/12/2026 (Laurent : premier résultat « Aller » trop tardif, 3 clics sur « Rechercher un autre
     // trajet avant » nécessaires pour obtenir un départ pourtant évident dès la première recherche) :
     // `clock` ci-dessus vaut déjà l'heure limite MOINS la marge (queryWindow), car c'est l'ancre utilisée
     // pour choisir QUEL jour/quelle heure de service charger. Le filtre plus bas comparait à tort les
     // arrivées à cette même ancre déjà réduite de la marge, excluant dès la recherche réseau tout trajet
     // arrivant entre (heure limite − marge) et (heure limite) — alors que ces trajets sont parfaitement
     // valables (assess() calcule déjà la marge réelle et affiche « marge insuffisante » si besoin, sans
     // jamais les faire disparaître). Avec une marge de 60 min, un trajet arrivant 50 min avant l'heure
     // limite n'apparaissait donc jamais, obligeant à cliquer plusieurs fois sur « avant » pour le retrouver.
     // `limitClock` compare désormais à la vraie heure limite de la tâche (sans soustraire la marge) ;
     // la marge continue d'être vérifiée, mais en aval, par assess(), qui peut l'afficher au lieu de l'effacer.
     const limitClock=(()=>{
      const real=ms(w.arriveBy?task.latestArrival:task.earliestDeparture);
      if(!Number.isFinite(real))return clock;
      const parts=dateParts(real);
      return parts.date===date?parts.clock:(w.arriveBy?'23:59:59':'00:00:00');
     })();
     // 21/11/2026 : bug Y51/Albertville réel — l'adresse de livraison exacte et le domicile sont tous deux
     // à plus de 3 km à vol d'oiseau du plus proche arrêt Y51 (confirmé : 0 candidat à 3000 m, 126 à 5000 m,
     // sur les coordonnées réelles de la mission), alors que la marche réelle (calculée plus tard par le
     // routeur) reste dans la limite réglée par l'utilisateur. Ce rayon n'est qu'un PRÉ-FILTRE large et
     // approximatif (vol d'oiseau) ; le filtre de marche réelle (completeWalks/walkDetour/excessiveDetour)
     // s'applique ensuite et reste la seule limite qui compte pour l'affichage. Aligné sur le rayon de
     // 5000 m déjà utilisé par OpenTripPlanner (ligne ~1270), qui lui trouvait bien ce trajet.
     const radiusMeters=Math.max(5000,Number.isFinite(task.walkMaxMeters)&&task.walkMaxMeters>0?task.walkMaxMeters*1.5:5000);
     // Calcul hors du fil de l'écran (Web Worker) ; en cas d'échec du worker, ancien calcul sur le fil principal (même résultat).
     const boardingPatterns=['CHAMONIX','ARTIS','PLANNED4','TAO','MOCA'].includes(BOARDING_REALTIME_FEEDS[id]?.format)&&date===dateParts(Date.now()).date;
     let rows=null,_viaWorker=false,_feedInfo=null,localFeed=null,workerCandidates=null,workerFrequencyWindows=null;
     if(canWorker()){_viaWorker=true;try{({rows,candidates:workerCandidates,frequencyWindows:workerFrequencyWindows}=await workerRows(id+'|'+date,urls,date,pt(task.from),pt(task.to),{clock,arriveBy:!!w.arriveBy,directMeters:meters(pt(task.from),pt(task.to)),radius:radiusMeters,boardingPatterns,includeFlex:typeof opts.onFlexCandidates==='function'||!!opts.flexBookings},P['local_'+id].timeoutMs||90000));}catch(e){if(!(r.__cpHubWorkerOffUntil&&Date.now()<r.__cpHubWorkerOffUntil))throw e;rows=null;}}
     // 12/12/2026 (Laurent : « TPG Genève + Alpbus Fournier » montre le même symptôme que
     // local_correspondances hier soir — « délai fournisseur dépassé (90 s) (126 s) », la fenêtre Chrome ne
     // répond plus pendant un moment puis le résultat finit par arriver) : ce secours (ci-dessous) décode un
     // flux GTFS complet (potentiellement volumineux pour un réseau transfrontalier suisse) sur le fil
     // principal, et n'était jusqu'ici protégé que pour local_correspondances. Même logique ici : tant que le
     // worker vient de planter pour de vrai (fenêtre de récupération active), on considère plutôt qu'il n'y a
     // « pas de proposition cette fois » que de risquer ce blocage — le worker se rétablit de lui-même et la
     // prochaine recherche retentera normalement. Si le worker est simplement absent (navigateur sans Web
     // Worker), ce secours reste utilisé normalement : canWorker() vaut déjà false sans qu'aucune fenêtre de
     // récupération ne soit active, donc la condition ci-dessous ne s'applique pas dans ce cas.
     if(rows===null&&r.__cpHubWorkerOffUntil&&Date.now()<r.__cpHubWorkerOffUntil)return [];
     if(rows===null){
      _viaWorker=false;
      let promise=cache.get(id+'|'+date);
      if(!promise){
       promise=r.CPGTFSLoader.loadResource(resource,{fetcher,indexServiceDates:[date],retainSourceTables:false,timeoutMs:Math.max(1000,(P['local_'+id].timeoutMs||90000)-5000)});
       cache.set(id+'|'+date,promise);
       promise.catch(()=>cache.delete(id+'|'+date));
      }
      const feed=localFeed=await promise;
      _feedInfo={archiveBytes:feed.archiveBytes,expandedBytes:feed.expandedBytes,trips:feed.files?.trips?.length??null,stopTimes:feed.files?.stop_times?.length??null};
      rows=attachGTFSFares(feed,r.CPGTFSIndex.nearbyDirectTrips(feed.files,feed.index,date,pt(task.from),pt(task.to),radiusMeters),r.CPGTFSFares);
     }
     // 21/11/2026 : diagnostic temporaire (bug Y51 « 0 proposition reçue » en direct, non reproduit en simulation) —
     // capture la taille réelle du flux et le nombre de candidats bruts pour voir où ça diverge sur le téléphone.
     // 22/11/2026 (Laurent : « 8 propositions reçues » mais « kept=0 » dans le diagnostic — contradiction trouvée) :
     // launch() appelle CE moteur plusieurs fois pour la MÊME mission (une fois par « variante » de fenêtre horaire —
     // milieu de journée, avant ouverture…), et le total « propositions reçues » additionne tous les appels
     // (s.received[source]+=…), alors que ce diagnostic REMPLAÇAIT l'entrée à chaque appel : la dernière variante
     // (parfois vide) écrasait le kept d'une variante précédente qui avait pourtant trouvé des trajets. On conserve
     // maintenant le kept cumulé de TOUTES les variantes pour ce réseau, comme le fait déjà le total affiché.
     // 22/11/2026 (Laurent : liste « départs retenus » incohérente, mélangeant des horaires d'une tout autre
     // recherche) : la clé n'était QUE le nom du réseau, jamais remise à zéro — ce diagnostic accumulait donc
     // pour toujours, sur toute la durée de la session, les départs de TOUTES les recherches passées (autres
     // missions, autres dates), au lieu des seules variantes de LA recherche en cours. On préfixe désormais la
     // clé par le label de la mission (label|réseau), et launch() vide l'entrée au DÉBUT de chaque nouvelle
     // recherche pour ce label (voir plus bas) — seules les variantes de la recherche en cours s'accumulent.
     const dbgKey=task.label+'|'+name+' GTFS';
     try{const map=r.__cpGtfsDebug||(r.__cpGtfsDebug=new Map());const prev=map.get(dbgKey);
      map.set(dbgKey,{at:Date.now(),date,clock,from:pt(task.from),to:pt(task.to),radiusMeters,url:urls[0],viaWorker:_viaWorker,rawCandidates:Array.isArray(rows)?rows.length:null,feed:_feedInfo,kept:(prev&&Array.isArray(prev.kept))?prev.kept:[]});}catch(_){}
     if(signal?.aborted)return [];
     // GTFS-Flex metadata: course and booking windows are discovered automatically
     // from the same regional feed, never converted into invented fixed departures.
     // Only a separately supplied, operator-confirmed pickup AND arrival may yield a journey.
     // Non-exact frequency information is informational, never a confirmed journey.
     if(typeof opts.onFrequencyWindows==='function'&&!signal?.aborted){
      try{
       const windows=workerFrequencyWindows??(localFeed&&r.CPGTFSIndex.nearbyFrequencyWindows?.(localFeed.files,localFeed.index,date,pt(task.from),pt(task.to),radiusMeters))??[];
       const seconds=t=>{const a=String(t||'').split(':').map(Number);return a.length===3&&a.every(Number.isFinite)?a[0]*3600+a[1]*60+a[2]:NaN;};
       const cutoff=seconds(clock),direct=meters(pt(task.from),pt(task.to));
       const relevant=windows.filter(x=>x.frequencyBased===true&&x.serviceConfirmed===false)
        .filter(x=>w.arriveBy?seconds(x.windowStart)+x.estimatedRideSeconds<=cutoff:seconds(x.windowEndExclusive)>cutoff)
        .filter(x=>!(direct>0)||x.accessDistanceMeters+x.egressDistanceMeters<direct).slice(0,100);
       if(relevant.length)opts.onFrequencyWindows({task,network:name,windows:relevant});
      }catch(_){/* Frequency metadata must not interrupt scheduled routing. */}
     }
     const flexRows=[];
     if(r.CPGTFSFlexCourses?.nearby && (workerCandidates || localFeed)){
      try{
       let candidates=workerCandidates||r.CPGTFSFlexCourses.nearby(localFeed,date,pt(task.from),pt(task.to),radiusMeters);
       if(flexOnly){
        const radius=Math.min(3000,Number.isFinite(task.walkMaxMeters)?Math.max(0,task.walkMaxMeters):3000);
        const [h,m,s]=clock.split(':').map(Number),anchor=h*3600+m*60+(s||0);
        candidates=candidates.filter(c=>{
         if(w.arriveBy?c.dropoffWindow.startSeconds>anchor:c.pickupWindow.endSeconds<=anchor)return false;
         if(c.fromZone||c.toZone)return !!(c.fromZone||c.fromStops.some(x=>x.point&&meters(pt(task.from),x.point)<=radius))
          &&!!(c.toZone||c.toStops.some(y=>y.point&&meters(pt(task.to),y.point)<=radius));
         const origins=c.fromStops.filter(x=>x.point).map(x=>({id:x.id,d:meters(pt(task.from),x.point)})).filter(x=>x.d<=radius);
         return c.toStops.some(y=>{
          if(!y.point)return false;
          const distance=meters(pt(task.to),y.point);
          return origins.some(x=>x.id!==y.id&&x.d+distance<=radius);
         });
        });
       }
       if(typeof opts.onFlexCandidates==='function'&&candidates.length&&!signal?.aborted)
        opts.onFlexCandidates({task,network:name,candidates});
       if(flexOnly)return [];
       const bookings=Array.isArray(opts.flexBookings)?opts.flexBookings:[];
       for(const c of candidates)for(const booking of bookings){
        const confirmed=r.CPGTFSFlexCourses.toHubRow(c,booking);
        if(confirmed){flexRows.push(confirmed);break;}
       }
      }catch(_){/* Flex metadata unavailable: normal GTFS search remains operational. */}
     }
     if(flexOnly)return [];
     const sec=t=>{const a=String(t||'').split(':').map(Number);return a.length===3&&a.every(Number.isFinite)?a[0]*3600+a[1]*60+a[2]:NaN;};
     // Select the best boarding/alighting stop pair for each actual vehicle
     // BEFORE imposing the mobile card limit. Otherwise 500 stop-pair variants
     // from a few vehicles can hide later distinct departures.
     const best=new Map(),directMeters=meters(pt(task.from),pt(task.to));
     for(const x of rows){
      if(!(w.arriveBy?sec(x.arrival)<=sec(limitClock):sec(x.departure)>=sec(limitClock)))continue;
      const key=String(x.tripId||'')+'|'+date;
      const access=Number(x.accessDistanceMeters??x.originStop?.distanceMeters),egress=Number(x.egressDistanceMeters??x.destinationStop?.distanceMeters);
      if(!key||!Number.isFinite(access)||!Number.isFinite(egress))continue;
      const score=access+egress,previous=best.get(key);
      // Même règle que walkDetour : le filtre accès+sortie contre la marche directe élimine déjà le bruit
      // (sur un réseau dense comme TCL, des dizaines de variantes d'arrêt pour le même véhicule).
      if(directMeters>0&&score>=directMeters)continue;
      if(!previous||score<previous.score)best.set(key,{x,score});
     }
     // 20/11/2026 : demande de Laurent — garder TOUS les départs du jour qui répondent à la mission, pas
     // seulement les meilleurs (ex. Y51 Albertville→Annecy : 25 départs officiels, l'ancien plafond de 30
     // suffisait ici mais coupait sur des réseaux plus riches). SAFETY_MAX reste un garde-fou technique très
     // large, pas une limite métier : l'affichage (render) gère la lisibilité via « Voir plus ».
     // 22/11/2026 : ce plafond-ci porte sur TOUT le flux GTFS du réseau dans le rayon de marche (donc
     // potentiellement plusieurs lignes mélangées), pas seulement sur Y51 — 300 candidats/jour pour tout
     // un réseau est vite dépassé et coupait encore les départs Y51 de l'après-midi malgré les deux autres
     // plafonds déjà relevés (rank() et local_correspondances). Relevé à 1000 pour la même raison.
     const SAFETY_MAX=1000;
     // 21/11/2026 (demande Laurent) : networkId/networkUrls/serviceDate conservés sur chaque ligne —
     // nécessaires pour le bouton « Tous les horaires » (dayScheduleForLeg) qui refait une requête GTFS
     // complète sur CE réseau précis, pour CETTE ligne et CES arrêts, sans le filtre « après maintenant ».
     const filtered=[...best.values()].map(({x})=>({...x,network:name,networkId:id,networkUrls:urls,serviceDate:date,
       departure:toISO(date,x.departure),arrival:toISO(date,x.arrival)}))
      .filter(x=>x.departure&&x.arrival)
      .sort((a,b)=>w.arriveBy?Date.parse(b.arrival)-Date.parse(a.arrival):Date.parse(a.departure)-Date.parse(b.departure)).slice(0,SAFETY_MAX)
      .sort((a,b)=>Date.parse(a.departure)-Date.parse(b.departure));
     // 22/11/2026 (Laurent : Y51 a bien des départs l'après-midi dans le flux officiel — 12h15, 12h30, 13h30…
     // vérifiés — mais aucun n'atteint l'affichage) : on ne savait pas QUELS horaires ce moteur retenait
     // réellement après le filtre géographique (meilleur arrêt par véhicule), seulement leur nombre. On garde
     // maintenant la liste des départs retenus, pour voir s'ils sont bien après midi ou si le filtre
     // géographique/horaire les élimine déjà à cette étape, avant même la vérification de marge.
     try{const dbg=r.__cpGtfsDebug&&r.__cpGtfsDebug.get(dbgKey);if(dbg)dbg.kept=(Array.isArray(dbg.kept)?dbg.kept:[]).concat(filtered.map(x=>x.departure));}catch(_){}
     if(boardingPatterns&&localFeed)r.CPGTFSIndex.boardingPatterns?.(localFeed.files,localFeed.index,date,filtered);
     const journeys=fromGTFS(filtered.concat(flexRows),name);
     const noticeSource=LINE_NOTICE_FEEDS[id];
     let notices=noticeSource&&date===dateParts(Date.now()).date&&!signal?.aborted&&
      journeys.some(j=>j.legs.length===1&&noticeRoute(j.legs[0].gtfsRaw?.routeId,noticeSource.format))
      ?fetchLineNotices(noticeSource):null;
     const realtimeSource=BOARDING_REALTIME_FEEDS[id];
     if(realtimeSource&&date===dateParts(Date.now()).date&&journeys.length&&!signal?.aborted){
      const result=await fetchBoardingSnapshot(realtimeSource,COMBINED_NOTICE_AGENCIES.get(id));
      let snapshot=result?.snapshot;
      if(!notices&&result?.notices)notices=result.notices;
      if(snapshot?.select){
       const ids=new Set(journeys.filter(j=>j.legs.length===1).map(j=>{
        const row=j.legs[0].gtfsRaw;
        return realtimeSource.byRoute?row?.routeId:row&&boardingKeys(row,realtimeSource.format)?.[0];
       }).filter(Boolean));
       snapshot=await snapshot.select(ids,signal).catch(()=>null);
      }
      if(snapshot&&Date.now()-snapshot.timestamp>BOARDING_REALTIME_MAX_AGE)snapshot=null;
      // Ne jamais superposer deux prévisions, même si le premier flux indique zéro retard.
      let boardingSource=realtimeSource;
      const backup=BOARDING_BACKUPS[id];
      if(backup&&!signal?.aborted&&(!snapshot||snapshot.departures?.size===0)){
       boardingSource=backup;
       snapshot=(await fetchBoardingSnapshot(backup))?.snapshot;
       if(snapshot&&Date.now()-snapshot.timestamp>BOARDING_REALTIME_MAX_AGE)snapshot=null;
      }
      if(snapshot&&!signal?.aborted)for(const journey of journeys){
       if(journey.legs.length!==1)continue;
       const boarding=journey.legs[0],row=boarding.gtfsRaw;
       const update=row&&gtfsBoardingUpdate(row,snapshot,boardingSource.format,boardingSource.allowForecast);
       if(update)boarding.gtfsBoardingUpdate={...update,source:realtimeSource.name};
      }
     }
     if(notices){
      const snapshots=[].concat(await notices).filter(x=>x&&Date.now()-x.timestamp<=BOARDING_REALTIME_MAX_AGE);
      if(snapshots.length&&!signal?.aborted){
       const unavailable=new Set();
       for(const journey of journeys){
        if(journey.legs.length!==1)continue;
        const leg=journey.legs[0],row=leg.gtfsRaw;
        if(!row)continue;
        const routeId=noticeRoute(row.routeId,noticeSource?noticeSource.format:realtimeSource?.format);
        const from=noticeSource?.format==='ALEOP_NOTICE'?row.from?.match(/^ALEOP:Quay:([^:]+)$/)?.[1]:row.from;
        const messages=new Set();
        let timestamp=Infinity;
        for(const snapshot of snapshots){
         const result=departureNotices(snapshot,{routeId,from,tripId:row.tripId,frequencyBased:row.frequencyBased,departure:row.departure,directionId:row.directionId,agencyId:row.agencyId});
         if(result.unavailable)unavailable.add(journey);
         if(result.messages.length)timestamp=Math.min(timestamp,snapshot.timestamp);
         for(const message of result.messages)messages.add(message);
        }
        if(messages.size)leg.gtfsLineNotices={timestamp,messages:[...messages]};
       }
       if(unavailable.size)return journeys.filter(j=>!unavailable.has(j));
      }
     }
     return journeys;
    }};
  }
  // V306 : correspondances entre réseaux (ex. Taninges → Cluses en car Région à la demande, puis TER Cluses → Annecy).
  // Les réseaux qui touchent le départ ou l'arrivée + le flux SNCF sont chargés ; toutes les paires sont combinées (arrêts voisins ≤ 150 m,
  // 5 min minimum), et chaque réseau cherche aussi ses propres correspondances internes. Horaires théoriques, non confirmés.
  if(r.CPGTFSFederation?.crossNetworkTrips&&r.CPGTFSTime?.datedTrips&&r.CPGTFSIndex?.nearbyTransferTrips){
   const sncfFeed=['sncf_ter','SNCF (TER, TGV)','national-sncf-aura.zip',[44.0,3.6,46.7,7.4]];
   const area=b=>(b[2]-b[0])*(b[3]-b[1]);
   const urlsFor=file=>[...new Set([deployedBase?deployedBase+file:null,'https://raw.githubusercontent.com/at374/convoyage-app/main/data/gtfs/'+file,
      'https://at374.github.io/convoyage-app/data/gtfs/'+file,base+file,file==='courchevel-cable.zip'?'https://transport.data.gouv.fr/resources/84308/download':null].filter(Boolean))];
   const feedFor=(id,name,file,date,timeoutMs)=>{
    const key='x|'+id+'|'+date;let promise=cache.get(key);
    if(!promise){
     const urls=urlsFor(file);
     promise=r.CPGTFSLoader.loadResource({format:'GTFS',url:urls[0],fallbackUrls:urls.slice(1),datasetId:id,network:name},{fetcher,indexServiceDates:[date],retainSourceTables:false,timeoutMs});
     cache.set(key,promise);promise.catch(()=>cache.delete(key));
    }
    return promise;
   };
   const pickFeeds=task=>{
    const a=pt(task.from),b=pt(task.to);if(!a||!b)return [];
    const radius=Math.max(5000,(task.walkMaxMeters||0)*1.5);
    const endpoints=point=>[...localNetworks,sncfFeed].filter(n=>nearTransportBounds(point,n[3],radius)&&(n===sncfFeed||arretProche(n[2],point)));
    const departure=endpoints(a),arrival=endpoints(b);
    const reachesOtherEnd=(network,others)=>others.some(other=>other===network||
     r.CPGTFSFederation.bboxesNear?.(network[3],other[3])!==false);
    const candidates=new Set([
     ...departure.filter(network=>reachesOtherEnd(network,arrival)),
     ...arrival.filter(network=>reachesOtherEnd(network,departure))
    ]);
    const regional=localNetworks.find(n=>n[0]==='cars_haute_savoie');
    // Preserve the regional bridge when both endpoints are within its coverage.
    if(regional&&departure.includes(regional)&&arrival.includes(regional))candidates.add(regional);
    const local=[...candidates].filter(network=>network!==sncfFeed).sort((x,y)=>Number(y===regional&&departure.includes(regional)&&arrival.includes(regional))-Number(x===regional&&departure.includes(regional)&&arrival.includes(regional))||area(x[3])-area(y[3]));
    // Keep the closest endpoint networks before applying the feed-count cap. Sorting only by bbox area
    // let overlapping small networks displace the actual origin feed (for example Sibra at Epagny),
    // so the three-network bus→TER→bus search loaded SNCF and TAC but never queried Sibra.
    const bboxDistance=(point,bounds)=>meters(point,{lat:Math.min(bounds[2],Math.max(bounds[0],point.lat)),lon:Math.min(bounds[3],Math.max(bounds[1],point.lon))});
    // 12/12/2026 : tpg_geneve et alpbus_fournier_272 (désormais deux flux distincts, cf. commentaire plus
    // bas sur leur séparation) partagent exactement la même emprise géographique — sans dédoublonnage ici,
    // les DEUX occupaient à elles seules les 2 places protégées de closestAt() pour un point proche de
    // Genève, reproduisant exactement le bug Sibra ci-dessus décrit (deux entrées d'UN SEUL coin
    // géographique au lieu d'une, qui évinçaient le réseau local réellement le plus proche). On ne garde
    // qu'une entrée par emprise identique pour ce calcul de proximité ; l'entrée évincée ici reste
    // atteignable via le remplissage général par plafond (cap) juste en dessous.
    const closestAt=point=>{
     const seen=new Set(),picked=[];
     for(const network of local.filter(network=>nearTransportBounds(point,network[3],radius)&&arretProche(network[2],point))
        .sort((x,y)=>bboxDistance(point,x[3])-bboxDistance(point,y[3])||area(x[3])-area(y[3]))){
      const key=network[3].join(',');
      if(seen.has(key))continue;
      seen.add(key);picked.push(network);
      if(picked.length>=2)break;
     }
     return picked;
    };
    const pinned=new Set([...closestAt(a),...closestAt(b)]);
    if(regional&&departure.includes(regional)&&arrival.includes(regional))pinned.add(regional);
    const selected=[...pinned].sort((x,y)=>Number(y===regional&&departure.includes(regional)&&arrival.includes(regional))-Number(x===regional&&departure.includes(regional)&&arrival.includes(regional))||area(x[3])-area(y[3]));
    for(const network of local)if(selected.length<7&&!selected.includes(network))selected.push(network);
    // Réserver une place au rail et préserver au moins les réseaux les plus proches de chaque adresse.
    return candidates.has(sncfFeed)?[...selected.slice(0,7),sncfFeed]:selected.slice(0,8);
   };
   const connectionBudget=task=>{
    const sizes=pickFeeds(task).map(n=>opts.feedSizes?.get(n[2])||(n===sncfFeed?1024*1024:4*1024*1024));
    const mb=sizes.reduce((sum,size)=>sum+size,0)/(1024*1024);
    // 12/12/2026 (Laurent : « il ne faut pas limiter à 90 secondes, il faut augmenter le temps de
    // recherche dans ce cas » — Correspondances ARVI Cluses→Scionzier coupée à 90 s) : plafond et
    // coefficients relevés (90 s → ~150-250 s selon la zone, plafond 150 s → 300 s) pour laisser
    // davantage de temps sur une connexion lente avant d'abandonner l'appel. Combiné au fait que le
    // worker n'est plus tué sur un simple délai dépassé (cf. commentaire du 12/12/2026 sur stopWorker
    // plus haut dans ce fichier), le travail déjà engagé n'est de toute façon plus perdu même si ce
    // budget, une fois élargi, venait quand même à être dépassé.
    return Math.min(300000,60000+Math.ceil(mb)*10000+sizes.length*8000);
   };
   // Moteur intégré (remplace OTP2, retiré le 26/12/2026) : enchaîne sans limite de modes, horaires publiés.
   P.moteur={name:'Itinéraires enchaînés (bus, métro, tram, car, train)',
    enabled:task=>canWorker()&&!!queryWindow(task)&&pickFeeds(task).some(n=>n!==sncfFeed),
    disabledReason:'trajet hors zone des réseaux locaux ou horaires manquants',
    timeoutMs:connectionBudget,
    run:async(task,signal)=>{
     const w=queryWindow(task),earliest=ms(task.earliestDeparture),latest=ms(task.latestArrival);
     // 01/01/2027 (contrôle, Annecy → Strasbourg introuvable) : arriver « avant 23 h » ne cherchait que les départs des
     // 6 dernières heures, trop peu pour un long trajet. Le recul suit désormais la distance (de 6 h à 20 h).
     const recul=Math.min(20,Math.max(6,meters(pt(task.from),pt(task.to))/60000+2))*3600000;
     const debut=Number.isFinite(earliest)?earliest:(w.arriveBy?ms(w.when)-recul:ms(w.when));
     if(!Number.isFinite(debut))return [];
     const nets=pickFeeds(task).filter(n=>n!==sncfFeed).map(([,name,file])=>({network:name,urls:urlsFor(file)}));
     // 29/12/2026 (Laurent : « il n'y a pas de Flixbus ou BlaBlaCar ? ») : les cars longue distance sont aussi enchaînés avec les bus locaux.
     for(const [operateur,nom] of [['flixbus','FlixBus'],['blablacarBus','BlaBlaCar Bus']]){
      const car=operateur==='blablacarBus'&&blablacarArrete(debut)?null:nationalResourceForTrip(opts.nationalGTFSResources,operateur,pt(task.from),pt(task.to));
      if(car)nets.push({network:nom,urls:[car.url]});
     }
     const chercher=async(depuis,limite,relais=0)=>{
      const {date,clock}=dateParts(depuis),[h,m,sec]=String(clock).split(':').map(Number);
      const depart=h*3600+m*60+(sec||0),minuit=depuis-depart*1000;
      const d=await workerCall({op:'moteur',key:task.label,feeds:nets,date,from:pointMarcheP21(pt(task.from)),to:pointMarcheP21(pt(task.to)),depart,
       arriveeMax:Number.isFinite(limite)?Math.round((limite-minuit)/1000):null,marcheMax:task.walkMaxMeters>0?task.walkMaxMeters:3500,trottinetteMax:task.trottinetteMaxMeters||relais},connectionBudget(task));
      return {...d.result,minuit,date};
     };
     let res=await chercher(debut,latest);
     // Rien le jour même (soirée) : premiers départs du lendemain.
     if(!res.trajets.length&&!Number.isFinite(latest))res=await chercher(Date.parse(res.date+'T00:00:00Z')+27*3600000,latest);
     // 29/12/2026 (Laurent, présentation A) : aucun trajet à pied et trottinette non cochée : on cherche avec une
     // portion plus longue (10 km au plus) et le convoyeur choisit trottinette, taxi ou VTC.
     let relais=false;
     if(!res.trajets.length&&!(task.trottinetteMaxMeters>0)&&!signal?.aborted){res=await chercher(debut,latest,10000);relais=true;}
     if(signal?.aborted)return [];
     const at=s=>new Date(res.minuit+s*1000).toISOString();
     const modeDe=e=>{if(e.network==='FlixBus'||e.network==='BlaBlaCar Bus')return 'Car';if(e.network==='SNCF')return /^[CK]\d|car/i.test(e.line||'')?'Car':'Train';const n=Number(e.type);return n===0||(n>=900&&n<1000)?'Tram':n===1||(n>=400&&n<500)?'Métro':n===2||(n>=100&&n<200)?'Train':'Bus';};
     const alerts=res.manquants.length?['⚠ Horaires non chargés pour : '+res.manquants.join(', ')+' — d’autres trajets peuvent exister.']:[];
     return res.trajets.map(t=>({...journey('Moteur Convoyage Ultra',t.etapes.map((e,i)=>{
      const nomDe=i===0?(task.fromName||'Départ'):e.from?.name,nomA=i===t.etapes.length-1?(task.toName||'Arrivée'):e.to?.name;
      return leg(e.kind==='transit'?{...(e.network==='SNCF'?{sncfTripId:e.id}:{}),mode:modeDe(e),line:e.line||null,headsign:e.headsign,provider:e.network,onDemand:e.onDemand,from:e.from.name,to:e.to.name,fromPoint:e.from,toPoint:e.to,departure:at(e.dep),arrival:at(e.arr)}:
       {kind:e.kind,mode:e.kind==='scooter'?(relais?'Relais':'Trottinette'):'Marche',aChoisir:relais&&e.kind==='scooter',from:nomDe,to:nomA,fromPoint:e.from,toPoint:e.to,departure:at(e.dep),arrival:at(e.arr),
        distanceMeters:e.metres,durationSeconds:e.arr-e.dep,walkSource:'estimation (vol d’oiseau × 1,25)'});
     }),{alerts}),missing:[...new Set(t.etapes.filter(e=>e.kind==='transit'&&e.demandes&&(e.demandes.includes(e.from.name)||e.demandes.includes(e.to.name))).map(e=>bookingNote(e.network,e.line)))]}));
    }};
   P.local_correspondances={name:'Correspondances entre réseaux (GTFS)',
    enabled:task=>!!queryWindow(task)&&pickFeeds(task).length>0,
    disabledReason:'trajet hors zone des réseaux locaux ou horaires manquants',
    // 23/11/2026 (Laurent : « Correspondances entre réseaux (GTFS) : délai fournisseur dépassé (35 s) »,
    // Epagny Metz-Tessy → Thonon-les-Bains, tous les autres moteurs répondent) : même bug que les moteurs
    // nationaux (SNCF/FlixBus/BlaBlaCar) corrigé le 22/11 — ce moteur-ci n'avait jamais reçu le même
    // relevé de délai, alors qu'il est encore plus exposé : pickFeeds() charge jusqu'à 8 réseaux (contre 1
    // flux pour un moteur national), PUIS calcule jusqu'à 28 paires de réseaux (crossNetworkTrips, jusqu'à
    // 100 000 combinaisons chacune) avant de répondre. Sur le réseau de Laurent (0,06 à 1,7 Ko/s déjà
    // mesuré), le seul téléchargement de 8 flux GTFS au premier chargement dépasse largement 35 s, avant
    // même le calcul des correspondances. Comme pour les moteurs nationaux : chaque flux est mis en cache
    // 12 h (feedFor/cacheFetch), donc la patience n'est à demander qu'une fois par demi-journée et par zone.
    // 14/12/2026 (Laurent : « worker de calcul en échec 22 fois », toujours « délai dépassé (234 s) » —
    // malgré le correctif du jour même sur l'empilement de budget) : le vrai goulot, confirmé en direct,
    // reste le téléchargement des jusqu'à 8 flux GTFS EN DIRECT pendant la recherche, sur une connexion où
    // même un flux national de 138 Ko dépasse 35 s.
    // 14/12/2026, même soir (Laurent : « page ne répondant pas sur Chrome », « recherche Retour bloquée à
    // 0 % », juste après l'ajout ci-dessous d'un prefetch(task) qui téléchargeait d'un coup, sans pause,
    // jusqu'à 8 flux GTFS (jusqu'à 4 Mo chacun) dès que preparerTransports() tournait — y compris PENDANT
    // qu'une recherche réelle était en cours, avec qui il entrait alors en concurrence pour la bande
    // passante et le fil principal) : retiré. Contrairement aux moteurs nationaux (1 petit flux chacun,
    // même principe que local_*, resté en place plus bas dans ce fichier), le volume et le manque de pause
    // ici le rendaient trop risqué pour être corrigé à la hâte en pleine panne ; à refaire plus tard,
    // correctement pacé (et idéalement suspendu si une recherche réelle est déjà en cours), plutôt que
    // réactivé tel quel.
    timeoutMs:connectionBudget,
    run:async(task,signal)=>{
     const w=queryWindow(task),when=ms(w.when);
     if(!Number.isFinite(when))return [];
     const {date,clock}=dateParts(when);
     const nets=pickFeeds(task);
     const from=pt(task.from),to=pt(task.to);
     const window={...(Number.isFinite(ms(task.earliestDeparture))?{earliestDeparture:task.earliestDeparture}:{}),
      ...(Number.isFinite(ms(task.latestArrival))?{latestArrival:task.latestArrival}:{}),marginMinutes:marginFor(task)};
     if(window.earliestDeparture===undefined&&window.latestArrival===undefined)return [];
     // 21/11/2026 : même bug que le moteur direct Y51 — 700 m était trop juste pour l'arrêt
     // réel (ex. "Ecole Saint-François" à 1034 m). On élargit avec la même formule, et on
     // respecte le plafond de crossNetworkTrips (radiusMeters <= 5000, sinon il lève une erreur).
     const sameNetworkRadius=Math.max(5000,Number.isFinite(task.walkMaxMeters)&&task.walkMaxMeters>0?task.walkMaxMeters*1.5:5000);
     // 21/11/2026 : crossNetworkTrips (ex. Y51 → réseau urbain Sibra) a son propre budget de
     // candidats (maxJourneys/maxPairs) qui sature vite — un réseau urbain dense (Sibra) a des
     // dizaines d'arrêts proches de n'importe quel point, et sameNetworkRadius (5000 m, pensé pour
     // le cas SANS réseau relais) noie les bonnes correspondances (ex. Épagny/Tuilerie à 696 m) sous
     // des milliers de variantes d'arrêts lointains avant d'y arriver, et la recherche s'arrête
     // (searchTruncated) sans jamais les atteindre. Vérifié avec les coordonnées réelles : à 2000 m
     // la correspondance Gare Routière → Y51 → Sibra → Tuilerie (696 m du domicile) ressort bien ;
     // au-delà (2500 m+) elle redisparaît, noyée par la saturation. 2000 m reste largement au-dessus
     // des arrêts réels les plus proches ici (≈1000-1300 m côté Albertville, ≈350-700 m côté Épagny).
     const crossNetworkRadius=2000;
     // 21/11/2026 : la vraie saturation venait d'ici, pas seulement du rayon — par défaut (120 min),
     // la recherche garde TOUTE correspondance possible dans les 2h suivant chaque arrivée du premier
     // véhicule, donc pour UN SEUL départ Y51 elle énumère déjà des dizaines de bus Sibra différents
     // et épuise le budget de candidats avant de passer au départ Y51 suivant. Résultat vérifié : sur
     // les coordonnées réelles, un seul des ~20 départs Y51 du jour obtenait une correspondance Sibra.
     // Une attente de correspondance de 30 min reste largement suffisante (ce n'est qu'un horaire
     // théorique « à confirmer »), et permet à la recherche d'atteindre les 20 départs Y51 du jour :
     // vérifié, chacun obtient alors la même bonne correspondance (Ecole Saint-François → Sibra →
     // Tuilerie, 1736 m de marche totale) au lieu d'un seul.
     const maxWaitMinutes=30;
     // 22/11/2026 (Laurent : « ça bloque toujours », et les horaires Y51 qui disparaissent par intermittence) :
     // sans heure limite d'arrivée (ex. « retour au domicile » après une mission, sans contrainte derrière),
     // window.latestArrival restait absent → missionBounds()/serviceWindow() bornent alors la recherche à
     // l'INFINI (toute la journée de service, parfois 20h+). nearbyTransferTrips/crossNetworkTrips scannent
     // alors des dizaines de départs Y51 et des milliers de combinaisons d'arrêts Sibra avant d'atteindre leur
     // plafond de candidats (maxPairs/maxJourneys) — c'est là le calcul le plus lourd de toute la recherche,
     // ET la cause du classement instable (quels départs survivent dépend de l'ordre de scan, pas de la
     // pertinence). On borne d'abord la recherche à un créneau glissant de quelques heures après le départ au
     // plus tôt — largement suffisant pour plusieurs départs Y51 (toutes les heures) — et on ne retombe sur la
     // recherche complète (non bornée) que si ce créneau ne donne RIEN (ex. tôt le matin avant le 1er bus).
     const CORRESPONDANCE_HORIZON_MS=3*3600000;
     const scanWindow=(window.latestArrival===undefined&&Number.isFinite(ms(window.earliestDeparture)))
      ?{...window,latestArrival:new Date(ms(window.earliestDeparture)+CORRESPONDANCE_HORIZON_MS).toISOString()}
      :window;
     const runPass=async(scanW)=>{
      // 21/11/2026 (Laurent : « l'écran se fige pendant la recherche ») : cette double boucle (jusqu'à 28
      // paires de réseaux, chacune examinant jusqu'à 100 000 combinaisons d'horaires via crossNetworkTrips)
      // est le calcul le plus lourd de toute la recherche transport. Elle tournait entièrement sur le fil
      // principal et figeait l'affichage pendant son exécution. Calcul hors du fil de l'écran (Web Worker,
      // même worker que les trajets directs locaux) ; en cas d'échec du worker, ancien calcul sur le fil
      // principal (même résultat) en secours.
      let rows=null;
      if(canWorker()){
       // 06/12/2026 (Laurent, suite correspondance Annemasse Gare → Chablais Parc : la correspondance T1
       // réelle existe bien dans les horaires GTFS une fois la fenêtre « avant ouverture » corrigée ci-dessus,
       // mais restait introuvable car l'arrêt de descente réel est à ~1670 m de l'adresse de destination
       // (mesuré directement dans les données GTFS — bien plus que les 150 m, voire les 1000 m, déjà essayés)
       // — toujours bien en-deçà de walkMaxMeters (3000 m par défaut, déjà accepté ailleurs pour la marche
       // finale réelle). walkMaxMeters n'était pourtant jamais transmis à ce calcul : on le transmet désormais
       // pour que le rayon de présélection « arrêt local ↔ adresse réelle » (transferRadiusMeters, utilisé par
       // transport-gtfs-federation.js) suive la même tolérance de marche que le reste de l'appli, au lieu de
       // son défaut interne (1000 m), au même titre que sameNetworkRadius ci-dessus.
       try{rows=await workerCorrespondances({key:task.label,nets:nets.map(n=>({id:n[0],name:n[1],urls:urlsFor(n[2]),bbox:n[3]})),date,from,to,window:scanW,realWindow:window,sameNetworkRadius,crossNetworkRadius,maxWaitMinutes,walkMaxMeters:task.walkMaxMeters,budgetMs:connectionBudget(task)},connectionBudget(task));}
       catch(e){if(!(r.__cpHubWorkerOffUntil&&Date.now()<r.__cpHubWorkerOffUntil))throw e;rows=null;}
      }
      // 12/12/2026 (Laurent : « deuxième actualiser la page bloque », figé ~165 s pour un délai configuré
      // de 90 s — preuve que le fil principal lui-même était bloqué assez longtemps pour retarder jusqu'à
      // la détection du délai) : ce secours sans worker (ci-dessous) est le calcul le plus lourd de toute la
      // recherche transport (jusqu'à 28 paires de réseaux, cf. commentaires du 21/11 et 22/11 plus haut). Il
      // n'est déclenché ici que quand le worker vient de planter pour de vrai (r.__cpHubWorkerOffUntil actif,
      // posé par fail() dans makeWorker() sur un vrai crash, jamais par un simple délai dépassé) — mais avec
      // 12 fournisseurs interrogés en parallèle, UN SEUL crash peut faire retomber PLUSIEURS autres
      // fournisseurs lourds (ex. « TPG Genève + Alpbus » ET celui-ci) dans ce même secours en même temps,
      // empilant plusieurs dizaines de secondes de calcul bloquant sur le fil principal. Tant que le worker
      // est dans cette fenêtre de récupération (10 s), on considère plutôt qu'il n'y a « pas de correspondance
      // cette fois » plutôt que de risquer ce blocage — le worker se rétablit de lui-même et la prochaine
      // recherche (ou le prochain « Actualiser ») retentera normalement. Le secours plus léger de
      // local_<id> (un seul réseau, jamais de 28 paires) n'est pas concerné par ce changement.
      if(rows===null&&r.__cpHubWorkerOffUntil&&Date.now()<r.__cpHubWorkerOffUntil)return [];
      if(rows===null){
       const loaded=[],parallelism=lowMemoryDevice(r)?1:2;
       const loadDeadline=Date.now()+Math.max(1000,connectionBudget(task)-5000);
       for(let i=0;i<nets.length;i+=parallelism){
        if(signal?.aborted)return [];
        const remaining=loadDeadline-Date.now();if(remaining<=0)break;
        loaded.push(...(await Promise.all(nets.slice(i,i+parallelism).map(n=>feedFor(n[0],n[1],n[2],date,remaining).then(feed=>({...feed,bbox:n[3]})).catch(()=>null)))).filter(Boolean));
        await new Promise(resolve=>setTimeout(resolve,0));
       }
       if(signal?.aborted||loaded.length<1)return [];
       // 21/11/2026 : « Tous les horaires » (Y22) manquait sur les trajets de correspondance — fromGTFS()
       // lit networkUrls/serviceDate par JAMBE (r.legs[i]), jamais attachés ici (seul le moteur direct le
       // faisait). On les attache désormais, par réseau réel de chaque jambe (une correspondance entre deux
       // réseaux a deux jambes de réseaux différents, chacune avec ses propres URLs GTFS).
       const netUrls=new Map(nets.map(n=>[n[0],urlsFor(n[2])]));
       rows=[];
       for(let i=0;i<loaded.length;i++){
        // Correspondances à l'intérieur d'un même réseau.
        try{
         const bounds=r.CPGTFSTime.serviceWindow(loaded[i].files,date,scanW);
         const t=r.CPGTFSIndex.nearbyTransferTrips(loaded[i].files,loaded[i].index,date,from,to,sameNetworkRadius,{...bounds,maxWaitMinutes});
         const dated=r.CPGTFSTime.datedTransferTrips(loaded[i].files,loaded[i].index,t.journeys,window);
         const urls=netUrls.get(loaded[i].source.datasetId)||[];
         rows.push(...dated.map(x=>({...x,network:loaded[i].source.network,
          legs:x.legs?.map(l=>({...l,network:loaded[i].source.network,networkUrls:urls,serviceDate:l.date||date}))})));
        }catch(_){}
        // Correspondances entre deux réseaux différents.
        for(let j=i+1;j<loaded.length;j++){
         if(signal?.aborted)return [];
         // 22/11/2026 (Laurent : « ça se fige », blocage ~40 s qui persiste même après le correctif du worker —
         // le worker échoue peut-être systématiquement ici, quelle qu'en soit la raison) : cette boucle peut
         // enchaîner jusqu'à 28 paires de réseaux sur le fil principal sans jamais rendre la main au navigateur,
         // d'où un seul blocage continu de plusieurs dizaines de secondes. On rend la main avant CHAQUE paire
         // (même coût total, mais le navigateur peut peindre/réagir entre deux) : l'écran ne doit plus se figer
         // d'un bloc, que le worker fonctionne ou non.
         await new Promise(res=>setTimeout(res,0));
         if(signal?.aborted)return [];
         // 23/11/2026 : même filtre géographique que le worker (voir bboxesNear, transport-gtfs-federation.js)
         // — deux réseaux dont les emprises ne se touchent nulle part ne peuvent produire aucune correspondance.
         if(!r.CPGTFSFederation.bboxesNear(loaded[i].bbox,loaded[j].bbox))continue;
         try{
          const c=r.CPGTFSFederation.crossNetworkTrips([loaded[i],loaded[j]],date,from,to,scanW,{radiusMeters:crossNetworkRadius,maxWaitMinutes});
          const uI=netUrls.get(loaded[i].source.datasetId)||[],uJ=netUrls.get(loaded[j].source.datasetId)||[];
          rows.push(...c.journeys.map(x=>({...x,legs:x.legs.map(l=>({...l,
           networkUrls:(l.networkId===loaded[j].source.datasetId?uJ:uI),serviceDate:l.date||date}))})));
         }catch(_){}
         // 06/12/2026 (Laurent : « toutes les correspondances entre moyens de transport doit être possible et
         // recherché » — Epagny Metz-Tessy, aucune ligne locale directe vers la gare : il fallait 2 trajets
         // internes au réseau local AVANT la correspondance vers le réseau national) : en secours (sans worker),
         // même ajout additif que dans transport-hub-local-worker.js.
         if(r.CPGTFSFederation.crossNetworkTripsWithLocalTransfer){
          try{
           const uI=netUrls.get(loaded[i].source.datasetId)||[],uJ=netUrls.get(loaded[j].source.datasetId)||[];
           const urlsFor=id=>(id===loaded[j].source.datasetId?uJ:(id===loaded[i].source.datasetId?uI:[]));
           const c2=r.CPGTFSFederation.crossNetworkTripsWithLocalTransfer([loaded[i],loaded[j]],date,from,to,scanW,{radiusMeters:crossNetworkRadius,maxWaitMinutes,stationMaxWaitMinutes:90});
           rows.push(...c2.journeys.map(x=>({...x,legs:x.legs.map(l=>({...l,networkUrls:urlsFor(l.networkId),serviceDate:l.date||date}))})));
          }catch(_){}
         }
        }
       }
       // 06/12/2026 (Laurent : « Veux-tu que j'étende la fonctionnalité pour gérer ce chaînage à 3 réseaux
       // (local départ → nationale → local arrivée), au lieu d'un seul côté comme actuellement ? » — oui) :
       // crossNetworkTripsWithLocalTransfer ci-dessus ne sait ajouter un saut purement local que D'UN SEUL
       // côté ; certains trajets réels ont besoin d'un saut local DE CHAQUE côté (un réseau local différent
       // au départ et à l'arrivée), reliés par le flux national (SNCF, seul « réseau traversant » chargé ici,
       // cf. sncfFeed/pickFeeds ci-dessus). Additif : en secours (sans worker), même ajout que dans
       // transport-hub-local-worker.js. Bornée aux réseaux locaux effectivement chargés (≤7, cf. pickFeeds)
       // ET à ceux dont l'emprise touche réellement from OU to (nearTransportBounds, même rayon que les
       // correspondances ci-dessus) : en pratique only 1-2 réseaux locaux par extrémité, jamais les 7.
       // 06/12/2026 (bug « Correspondances entre réseaux (GTFS) : loaded is not defined » — gare d'Annemasse,
       // arrivée 08h10 : le worker renvoyait pourtant des correspondances valides) : ce bloc chaînage-3-réseaux
       // lisait `loaded`/`netUrls`, qui ne sont déclarés que DANS ce secours sans worker (if(rows===null)) — il
       // était pourtant placé APRÈS la fermeture de ce bloc et s'exécutait donc aussi quand le worker réussissait
       // (rows!==null), où `loaded` n'existe pas → ReferenceError. Inutile dans ce cas : le worker calcule déjà
       // ce chaînage lui-même (transport-hub-local-worker.js) et l'inclut dans les `rows` qu'il renvoie. Remis à
       // sa place : uniquement à l'intérieur du secours sans worker, là où `loaded`/`netUrls` existent.
       if(r.CPGTFSFederation.crossNetworkTripsChained){
        for(const sncfLoaded of loaded.filter(feed=>['sncf_ter','cars_haute_savoie'].includes(feed.source.datasetId))){
         const locals=loaded.filter(feed=>feed!==sncfLoaded);
         const bd=(p,b)=>(!p||!Array.isArray(b)||b.length!==4||!b.every(Number.isFinite))?0:(([s,w,n,e])=>s>n||w>e?0:meters(p,{lat:Math.min(n,Math.max(s,p.lat)),lon:Math.min(e,Math.max(w,p.lon))}))(b);
         const nearFrom=locals.filter(feed=>nearTransportBounds(from,feed.bbox,crossNetworkRadius)).sort((a,b)=>bd(from,a.bbox)-bd(from,b.bbox));
         const nearTo=locals.filter(feed=>nearTransportBounds(to,feed.bbox,crossNetworkRadius)).sort((a,b)=>bd(to,a.bbox)-bd(to,b.bbox));
         for(const lo of nearFrom){
          for(const ld of nearTo){
           if(lo===ld)continue;
           if(signal?.aborted)return [];
           await new Promise(res=>setTimeout(res,0));
           if(signal?.aborted)return [];
           try{
            const uLo=netUrls.get(lo.source.datasetId)||[],uLd=netUrls.get(ld.source.datasetId)||[],uSncf=netUrls.get(sncfLoaded.source.datasetId)||[];
            const urlsFor3=id=>(id===lo.source.datasetId?uLo:(id===ld.source.datasetId?uLd:(id===sncfLoaded.source.datasetId?uSncf:[])));
            // 06/12/2026 : même ajustement que l'appel au worker ci-dessus (transferRadiusMeters aligné sur
            // walkMaxMeters, l'arrêt de descente réel étant à ~1670 m de l'adresse de destination).
            const chainedTransferRadius=Math.max(1000,Number.isFinite(task.walkMaxMeters)&&task.walkMaxMeters>0?task.walkMaxMeters:1000);
            // 14/12/2026 : même correctif que transport-hub-local-worker.js (cf. commentaire là-bas) — un
            // rayon de correspondance large peut à lui seul prendre plus de 10 s sans apporter de trajet
            // supplémentaire utile ; on n'essaie le rayon large que si le rayon étroit n'a rien trouvé, avec
            // un budget de temps explicite par appel au lieu d'aucun.
            let foundAtNarrowRadius=false;
            for(const radius of new Set([1000,chainedTransferRadius])){
            if(radius!==1000&&foundAtNarrowRadius)break;
            const c3=r.CPGTFSFederation.crossNetworkTripsChained([lo,sncfLoaded,ld],date,from,to,scanW,{radiusMeters:crossNetworkRadius,maxWaitMinutes,stationMaxWaitMinutes:90,transferRadiusMeters:radius,timeBudgetMs:20000});
            if(radius===1000&&c3.journeys.length)foundAtNarrowRadius=true;
            rows.push(...c3.journeys.map(x=>({...x,legs:x.legs.map(l=>({...l,networkUrls:urlsFor3(l.networkId),serviceDate:l.date||date}))})));
            }
           }catch(_){}
          }
         }
        }
       }
      }
      return rows;
     };
     let rows=await runPass(scanWindow);
     if(signal?.aborted)return [];
     if((!Array.isArray(rows)||rows.length===0)&&scanWindow!==window)rows=await runPass(window);
     if(signal?.aborted)return [];
     const out=rows.filter(x=>x&&x.departure&&x.arrival).map(x=>({...x,onDemand:x.onDemand||!!x.legs?.some(l=>l&&l.onDemand)}));
     // 21/11/2026 : bug Y51/correspondances — un même véhicule (A) relié à un même véhicule (B) peut
     // techniquement « correspondre » à n'importe quel arrêt commun qu'ils desservent tous les deux (des
     // dizaines, le long de toute la ligne), ce qui produit des milliers de doublons du MÊME trajet logique
     // (même paire de courses, même horaires), seul l'arrêt de montée/correspondance/descente affiché change.
     // Un premier correctif (même date) dédoublonnait par tripId+horaires — mais l'horaire affiché (departure/
     // arrival du trajet complet) DÉPEND justement de l'arrêt de montée/descente choisi : Hôtel de Ville
     // (43 m de l'adresse réelle, car Y51 s'y arrête 10 min avant Thénésol) et Thénésol (6,4 km) donnent deux
     // horaires de départ différents pour LE MÊME bus, donc deux clés différentes — aucun des deux n'écrasait
     // l'autre et le candidat à 6,4 km de marche pouvait rester seul affiché. L'identité stable d'un même choix
     // de véhicule est son (ses) trip_id GTFS + la date de service, pas l'horaire dérivé de l'arrêt choisi. On
     // choisit désormais, pour chaque PAIRE DE VÉHICULES réellement empruntée, celui dont la marche totale
     // (accès + sortie) est la plus courte, avant le dédoublonnage final — même logique que le moteur direct
     // (ligne ~1140).
     const best=new Map();
     for(const x of out){
      const key=String(x.tripId||'')+'|'+(x.date||x.serviceDate||'');
      const access=Number(x.accessDistanceMeters??x.originStop?.distanceMeters),egress=Number(x.egressDistanceMeters??x.destinationStop?.distanceMeters);
      const score=Number.isFinite(access)&&Number.isFinite(egress)?access+egress:Infinity;
      const previous=best.get(key);
      if(!previous||score<previous.score)best.set(key,{x,score});
     }
     // 20/11/2026 : demande de Laurent — toutes les correspondances réalisables du jour, pas seulement les
     // 30 meilleures ; garde-fou technique très large (SAFETY_MAX), l'affichage gère la lisibilité.
     // 21/11/2026 : même règle que MAX_OTHERS dans rank() — 300 coupait déjà l'après-midi d'une relation dense
     // une fois les correspondances Y51×Sibra réellement enchaînées (une entrée par paire de courses
     // effectivement correspondante, pas des doublons). Relevé à 1000 pour la même raison.
     // 14/12/2026 (Laurent : gel à « 90 % · finalisation », capture montrant « Correspondances entre réseaux
     // (GTFS) : 1000 propositions reçues » — très au-dessus des 15 à 66 des autres moteurs, bien assez pour
     // expliquer un blocage à ce stade) : ramené à 400, accord explicite de Laurent pour arrêter le gel
     // maintenant, quitte à perdre de rares correspondances l'après-midi sur une relation très dense — reste
     // nettement au-dessus des 300 qui avaient posé problème le 21/11, pour limiter ce risque sans l'annuler.
     const seen=new Set(),uniq=[],SAFETY_MAX=400;
     for(const {x} of [...best.values()].sort((a,b)=>Date.parse(a.x.arrival)-Date.parse(b.x.arrival)||Date.parse(a.x.departure)-Date.parse(b.x.departure))){
      const k=String(x.tripId||'')+'|'+x.departure;if(seen.has(k))continue;seen.add(k);uniq.push(x);if(uniq.length>=SAFETY_MAX)break;
     }
     return fromGTFS(uniq.sort((a,b)=>Date.parse(a.departure)-Date.parse(b.departure)),'Correspondances');
    }};
  }
 }
 // National GTFS regional slices must be explicitly supplied by the application/server.
 // No direct download of full national feeds into Android and no invented ticket prices.
 if(r.CPNationalGTFSJourneys&&typeof r.CPNationalGTFSJourneys.loadAndSearch==='function'){
  const resources=opts.nationalGTFSResources||{};
  for(const [key,resource] of Object.entries(resources)){
   const operator=resource?.operator||key;
   if(!['sncf','blablacarBus','flixbus'].includes(operator))continue;
   if(!resource||!/^https:\/\//i.test(resource.url||''))continue;
   const name={sncf:'SNCF GTFS',blablacarBus:'BlaBlaCar Bus GTFS',flixbus:'FlixBus GTFS'}[operator]+
    (resource.area?' · '+resource.area:'');
   const file=new URL(resource.url).pathname.split('/').pop();
   const bytes=opts.feedSizes?.get(file)||resource.bytes||({sncf:1024*1024,flixbus:256*1024,blablacarBus:128*1024})[operator];
   const budget=bytes<=512*1024?35000:bytes<=2*1024*1024?55000:bytes<=8*1024*1024?85000:120000;
   // Calcul hors du fil de l'écran (Web Worker) ; fetcher/signal ne sont pas clonables vers le worker
   // (le worker utilise son propre cache hors ligne, et n'a jamais pris en charge l'annulation, comme
   // pour les trajets directs locaux ci-dessus) ; en cas d'échec du worker, ancien calcul sur le fil
   // principal (même résultat).
   const feedByDate=new Map();
   nationalFeedCaches.push(feedByDate);
   const nationalSearch=async params=>{
    const {operator:op,resource:res,fetcher:_f,signal:_s,...rest}=params;
    if(canWorker()){
     try{return await workerNationalSearch(op,res,rest,budget);}
     catch(e){if(!(r.__cpHubWorkerOffUntil&&Date.now()<r.__cpHubWorkerOffUntil))throw e;}
    }
    return r.CPNationalGTFSJourneys.loadAndSearch({...params,feedByDate,feedSignal:nationalLoads.signal});
   };
   const coversTrip=task=>!!queryWindow(task)&&!(operator==='blablacarBus'&&blablacarArrete(queryWindow(task).when))&&nationalResourceForTrip(resources,operator,pt(task.from),pt(task.to))===resource;
   P['national_'+key]={name,enabled:coversTrip,
    disabledReason:'trajet hors zone de ce flux GTFS ou adresse GPS ou horaire manquant',
    // 22/11/2026 (Laurent : « SNCF GTFS : délai fournisseur dépassé (35 s) », puis FlixBus/BlaBlaCar Bus
    // en erreur sur la même mission) : délai global (35 s) pensé pour un calcul bloquant l'écran — ce n'est
    // plus le cas depuis le badge « Recherche en cours » (le reste de l'appli continue pendant l'attente).
    // Mesuré ici : flux de 850 Ko (SNCF AURA), 138 Ko (FlixBus) et 36 Ko (BlaBlaCar Bus) — rien d'énorme,
    // mais sur le réseau de Laurent (0,06 à 1,7 Ko/s vu sur ses captures), même 138 Ko dépasse largement
    // 35 s au premier chargement. Une fois téléchargé, le flux est mis en cache 12 h (cp-gtfs-zips, cf.
    // cacheFetch plus haut et dans le worker) : la patience n'est à demander qu'une fois par demi-journée.
    // 14/12/2026 (Laurent : « BlaBlaCar Bus : erreur », « FlixBus : erreur », toujours le même « délai
    // fournisseur dépassé (35 s) » malgré le commentaire ci-dessus, qui expliquait le symptôme mais ne le
    // réglait pas) : contrairement aux réseaux locaux (local_*, prefetch plus haut dans ce fichier), ces
    // moteurs nationaux n'avaient AUCUN préchargement — preparerTransports() (app.js) ne les voyait même
    // pas. Le flux restait donc à télécharger EN DIRECT pendant la recherche, sur une connexion où même
    // 138 Ko dépasse 35 s. Ajout d'un prefetch minimal, même principe que les réseaux locaux : un simple
    // fetcher(resource.url) hors recherche, qui remplit le cache cp-gtfs-zips (12 h, gtfsCacheFetch plus
    // haut) avant que la recherche réelle n'en ait besoin — la recherche réelle le retrouve alors déjà prêt.
    prefetch:async()=>{
     for(const u of [resource.url,...(resource.fallbackUrls||[])]){
      try{const x=await fetcher(u);if(x&&x.ok){await x.arrayBuffer();return true;}}catch(_){}
     }
     return false;
    },
    timeoutMs:budget,
    run:async(task,signal)=>{
     if(!coversTrip(task)||signal?.aborted)return [];
     const window=queryWindow(task),when=ms(window.when);
     if(!Number.isFinite(when))return [];
     const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit',
      hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(when));
     const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));
     const date=p.year+'-'+p.month+'-'+p.day;
     const clock=p.hour+':'+p.minute+':00';
     // Match the 3 km walking-search envelope used in the AURA coverage audit.
     // These are straight-line candidate stops, not verified pedestrian routes:
     // completeWalks must still calculate exact walking distances and times.
     const base={operator,resource:{...resource,format:'GTFS'},fetcher,signal,
      from:pt(task.from),to:pt(task.to),radiusMeters:3000,maxResults:20,includeTransfers:true};
     const earliest=ms(task.earliestDeparture);
     const start=Number.isFinite(earliest)?dateParts(earliest):null;
     const searchParams={...base,date,...(window.arriveBy?{latestArrival:clock,
      ...(start?.date===date?{earliestDeparture:start.clock}:{})}:{earliestDeparture:clock})};
     let result=await nationalSearch(searchParams);
     // A second, bounded stop search is useful when the closest coach terminal
     // is outside 3 km (e.g. Lyon Perrache/Gerland vs Part-Dieu).
     // Candidate radius is NOT a validated pedestrian distance: completeWalks
     // still verifies walking geometry, timing and mission margin.
     const initialRows=Array.isArray(result?.journeys)?result.journeys:[];
     // Coaches can have a distant terminal even when nearby indirect services
     // exist. Search farther for a DIRECT coach, not just when results are empty.
     // Rail also needs the bounded fallback if nearby stations offer only indirect journeys.
     const hasDirect=initialRows.some(j=>j&&(!Array.isArray(j.legs)||j.legs.length<=1));
     const needExpanded=!initialRows.length||!hasDirect;
     let rows=initialRows;
     if(needExpanded&&!signal?.aborted&&opts.nationalStopFallback!==false){
      // Un échec du repli ne doit jamais faire perdre les résultats à 3 km (constaté en navigateur réel le 14/11/2026 :
      // le rayon de 6 km était refusé par le moteur, limité à 5 km → « Invalid walking search radius » pour tout le fournisseur).
      const expanded=await nationalSearch({...searchParams,radiusMeters:5000}).catch(e=>{if(signal?.aborted)throw e;return null;});
      if(Array.isArray(expanded?.journeys)&&expanded.journeys.length){
       const seen=new Set(rows.map(j=>JSON.stringify([j.tripId,j.line,j.departure,j.arrival,j.originStop?.stop_id||j.originStop?.name,j.destinationStop?.stop_id||j.destinationStop?.name])));
       for(const j of expanded.journeys){
        const key=JSON.stringify([j.tripId,j.line,j.departure,j.arrival,j.originStop?.stop_id||j.originStop?.name,j.destinationStop?.stop_id||j.destinationStop?.name]);
        if(!seen.has(key)){seen.add(key);rows.push(j);}
       }
      }
     }
     // After midnight, a service with GTFS time 24:30 belongs to yesterday's service date.
     // Query the previous service day as well, without inventing a new train or bus.
     if(Number(p.hour)<6&&(!window.arriveBy||start?.date!==date)){
      const previous=new Date(Date.parse(date+'T00:00:00Z')-86400000).toISOString().slice(0,10);
      const afterMidnight=(Number(p.hour)+24)+':'+p.minute+':00';
      const overnight=await nationalSearch({
       ...base,date:previous,...(window.arriveBy?{earliestDeparture:'24:00:00',latestArrival:afterMidnight}
        :{earliestDeparture:afterMidnight})});
      rows=rows.concat(overnight.journeys||[]);
     }
     let out=fromNationalGTFS(rows,operator,resource);
     // Cars FlixBus / BlaBlaCar Bus depuis les gares routières de Lyon (Part-Dieu, Perrache, Gerland) quand le départ ou l'arrivée
     // est trop loin pour y aller à pied (Corbas, Saint-Priest…) : l'accès est calculé ensuite par le serveur OTP2 (TCL), jamais estimé.
     if(operator!=='sncf'&&!signal?.aborted&&opts.lyonCoachAccess===true){
      for(const side of ['from','to']){
       const far=pt(task[side]);if(!far)continue;
       const near=LYON_COACH_ANCHORS.filter(a=>{const d=meters(far,a);return d>3500&&d<=25000;});
       if(!near.length)continue;
       const anchor=near.sort((a,b)=>meters(far,a)-meters(far,b))[0];
       const other=pt(task[side==='from'?'to':'from']);if(!other)continue;
       const extra=await nationalSearch({...searchParams,[side]:{lat:anchor.lat,lon:anchor.lon},radiusMeters:3500}).catch(()=>null);
       const found=Array.isArray(extra?.journeys)?extra.journeys:[];
       if(found.length)out=out.concat(fromNationalGTFS(found,operator,resource).map(j=>({...j,needsAccess:{side,anchor:anchor.name}})));
      }
     }
     return out;
    }};
  }
 }
 // OTP2 : uniquement si le propriétaire a configuré et activé son serveur HTTPS.
 // La requête GraphQL dépend du schéma exact de l'instance ; elle est fournie explicitement.
 // 23/11/2026 (Laurent : bouton « Tous les horaires » absent sur les étapes OTP2, ex. Bus 10 SIBRA) : OTP2
 // identifie ses lignes/arrêts par « idFlux:idEntité » (gtfsId, demandé depuis transport-otp-client.js).
 // On essaie de relier ce idFlux à l'un de nos réseaux locaux déjà connus (localNetworks) pour poser les
 // mêmes métadonnées (networkUrls/routeId/from/to/serviceDate) que fromGTFS() — seul moyen d'activer le
 // bouton. Sans correspondance trouvée, l'étape reste inchangée (pas de régression, juste pas de bouton,
 // comme aujourd'hui) : jamais d'horaire inventé ni de ligne mal identifiée.
 const normId=s=>String(s||'').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/[^a-z0-9]/g,'');
 const otpUrlsFor=file=>[...new Set([deployedBase?deployedBase+file:null,'https://raw.githubusercontent.com/at374/convoyage-app/main/data/gtfs/'+file,
      'https://at374.github.io/convoyage-app/data/gtfs/'+file,base+file,file==='courchevel-cable.zip'?'https://transport.data.gouv.fr/resources/84308/download':null].filter(Boolean))];
 const reseauOtp=feedId=>{
  const n=normId(feedId);if(!n)return null;
  for(const [id,nom,fichier] of localNetworks){
   if(n===normId(id)||n===normId(nom)||n===normId(fichier.replace(/\.zip$/,'')))return {id,nom,fichier};
  }
  return null;
 };
 const enrichirLegsOtp=journeys=>{
  for(const j of Array.isArray(journeys)?journeys:[]){
   for(const l of Array.isArray(j?.legs)?j.legs:[]){
    if(!l||l.kind==='walk'||!l.otpRouteGtfsId||!l.otpFromStopGtfsId||!l.otpToStopGtfsId||!l.otpServiceDate)continue;
    const iFeed=l.otpRouteGtfsId.indexOf(':');if(iFeed<=0)continue;
    const reseau=reseauOtp(l.otpRouteGtfsId.slice(0,iFeed));if(!reseau)continue;
    const bare=s=>{const i=s.indexOf(':');return i>0?s.slice(i+1):null;};
    const routeId=bare(l.otpRouteGtfsId),from=bare(l.otpFromStopGtfsId),to=bare(l.otpToStopGtfsId);
    const sd=l.otpServiceDate,serviceDate=sd.slice(0,4)+'-'+sd.slice(4,6)+'-'+sd.slice(6,8);
    if(routeId&&from&&to)l.gtfsRaw={networkUrls:otpUrlsFor(reseau.fichier),routeId,from,to,serviceDate,network:reseau.nom};
   }
  }
  return journeys;
 };
 if(r.CPOTPClient&&typeof r.CPOTPClient.search==='function')P.otp={
  name:'OpenTripPlanner (GTFS)',
  enabled:task=>opts.allowOTP===true&&typeof opts.otpEndpoint==='string'&&
   typeof opts.otpQuery==='function'&&!!queryWindow(task),
  disabledReason:'OTP2 non configuré : serveur HTTPS et requête GraphQL nécessaires',
  run:async(task,signal)=>{
   let w=queryWindow(task);
   // 06/12/2026 (Laurent : correspondance Annemasse Gare → T1 à 08h46 alors qu'un bus T1 part dès 08h13,
   // vérifié directement auprès du serveur OTP2 — la même gare, le même train d'arrivée à 08h10) : la
   // recherche « avant ouverture » (task._avantOuverture, voir launch() plus haut) interroge OTP2 en mode
   // « arrivée avant l'heure limite » (arriveBy), qui optimise pour minimiser l'ATTENTE TOTALE et choisit donc
   // volontiers une correspondance plus tardive quand elle suffit encore — l'inverse de ce que cette recherche
   // matinale doit faire (arriver le plus tôt possible, une grande avance étant un choix normal ici). On
   // repasse cette recherche en mode « départ au plus tôt » à partir de la même marge de 6 h (360 min) que
   // celle tolérée par ailleurs pour une arrivée très en avance (assess(), maxEarlyArrivalMinutes), pour que
   // OTP2 renvoie des correspondances triées vers l'arrivée la plus tôt possible plutôt que la plus tardive
   // tenable.
   if(task._avantOuverture===true&&w?.arriveBy===true){
    const deadline=ms(task.latestArrival);
    if(Number.isFinite(deadline)){
     const maxEarly=Number.isFinite(task.maxEarlyArrivalMinutes)?task.maxEarlyArrivalMinutes:360;
     w={when:new Date(deadline-maxEarly*60000).toISOString(),arriveBy:false};
    }
   }
   // A live GPS refresh must search from now, not optimize backwards from a planned arrival.
   if(task.liveGps&&Number.isFinite(ms(task.earliestDeparture)))
    w={when:new Date(ms(task.earliestDeparture)).toISOString(),arriveBy:false};
   const request=opts.otpQuery(task,w,task.liveGps?10:undefined);
   if(!request||typeof request.query!=='string'||!request.query.trim())return [];
   if(signal?.aborted)return [];
   const go=t=>r.CPOTPClient.search({
    enabled:true,endpoint:opts.otpEndpoint,query:request.query,
    variables:request.variables||{},fallbackQuery:request.fallbackQuery,fetch:fetcher,timeoutMs:t,signal
   });
   let response;
   try{response=await go(opts.otpTimeoutMs);}
   catch(e){
    // Démarrage à froid du serveur : la première requête le réveille, une seconde tentative aboutit souvent.
    if(signal?.aborted||!/délai dépassé/.test(String(e&&e.message||e)))throw e;
    response=await go(Math.min(60000,(Number(opts.otpTimeoutMs)||30000)+5000));
   }
   if(signal?.aborted)return [];
   return enrichirLegsOtp(response.journeys);
  },
  timeoutMs:(Number(opts.otpTimeoutMs)||30000)*2+10000
 };
 if(r.CPSwissTransport&&typeof r.CPSwissTransport.plan==='function')P.swiss={name:'Suisse',
  enabled:task=>inSwissArea(pt(task.from))||inSwissArea(pt(task.to)),disabledReason:'trajet hors zone suisse et Grand Genève',
  run:async task=>{const w=queryWindow(task);if(!w)return [];const f=pt(task.from),t=pt(task.to);
   // Nouvelles tentatives après une coupure réseau (« fetch failed » observé en réel, parfois sur tout un passage) :
   // 3 essais au total, après 1,5 s puis 4 s, dans la limite du délai du moteur.
   const wait=ms=>new Promise(res=>setTimeout(res,ms));
   const once=o=>r.CPSwissTransport.plan(o).catch(()=>wait(1500).then(()=>r.CPSwissTransport.plan(o)))
    .catch(()=>wait(4000).then(()=>r.CPSwissTransport.plan(o)));
   // 20/11/2026 : 8 -> 16 (demande de Laurent : ne plus couper les résultats avant le classement).
   let res=await once({from:f,to:t,when:w.when,arriveBy:w.arriveBy,limit:16,fetcher});
   // Coordonnée non reconnue (fréquent côté France) : nouvelle recherche de gare à gare, gares choisies par l'API elle-même.
   if((!res||!res.length)&&typeof r.CPSwissTransport.nearestStation==='function'){
    const [a,b]=await Promise.all([r.CPSwissTransport.nearestStation(f,fetcher),r.CPSwissTransport.nearestStation(t,fetcher)]);
    if(a&&b&&a.id!==b.id)res=await once({from:a.id,to:b.id,when:w.when,arriveBy:w.arriveBy,limit:16,fetcher});
   }
   return fromSwiss(res).map(j=>retaillerP21(j,task)).filter(Boolean);}};
 // OJP (opentransportdata.swiss) : relais serveur uniquement (ojp-relais), jeton jamais côté app. Désactivé sans
 // session connectée ou hors zone suisse/Grand Genève. Noms de lieu (task.fromCity/toCity) requis : OJP résout
 // lui-même la référence exacte (StopPlaceRef/StopPointRef) ; aucune référence n'est fabriquée ici.
 if(r.CPTransportOJP&&typeof r.CPTransportOJP.tripRequest==='function')P.ojp={name:'OJP Suisse',
  enabled:task=>!!opts.ojpSession&&!!task.fromCity&&!!task.toCity&&(inSwissArea(pt(task.from))||inSwissArea(pt(task.to))),
  disabledReason:'relais OJP non connecté, communes inconnues, ou trajet hors zone suisse',
  run:async(task,signal)=>{
   const w=queryWindow(task);if(!w)return [];
   const O=r.CPTransportOJP,session=opts.ojpSession;
   const resolve=async name=>{
    if(!name)return null;
    let xml;try{xml=await O.relayPost(session,O.locationRequest(name),fetcher);}catch(_){return null;}
    const locs=O.parseLocations(xml).filter(l=>l.refType&&!l.reason);
    return locs[0]||null;
   };
   const [from,to]=await Promise.all([resolve(task.fromCity),resolve(task.toCity)]);
   if(signal?.aborted||!from||!to)return [];
   const body=O.tripRequest(from,to,w.when,{});
   if(!body)return [];
   let tripXml;try{tripXml=await O.relayPost(session,body,fetcher);}catch(_){return [];}
   if(signal?.aborted)return [];
   const trips=O.parseTrips(tripXml);
   if(!trips.length)return [];
   // OJP n'a pas de paramètre « arriver après »/« arriver avant » distinct (tripRequest ne prend qu'un seul
   // DepArrTime) : l'API peut renvoyer un trajet légèrement avant l'instant demandé (constaté en réel le 15/11/2026).
   // Sans danger (un tel trajet est de toute façon rejeté par assess()), mais filtré ici pour ne pas encombrer la
   // fiche mission d'un « Transport non confirmé » de plus que nécessaire — même logique que les fournisseurs GTFS
   // locaux/nationaux, qui filtrent déjà leurs candidats par la fenêtre demandée.
   const target=ms(w.when);
   const fitsWindow=trip=>{
    const timed=(trip.legs||[]).filter(l=>l&&l.kind==='timed');
    if(!timed.length)return false;
    const dep=ms(timed[0].departure),arr=ms(timed[timed.length-1].arrival);
    if(!Number.isFinite(dep)||!Number.isFinite(arr)||!Number.isFinite(target))return true; // doute : on garde, assess() tranchera
    return w.arriveBy?arr<=target+60000:dep>=target-60000;
   };
   const windowed=trips.filter(fitsWindow);
   if(!windowed.length)return [];
   const entries=await Promise.all(windowed.map(async trip=>{
    let price=null;
    const fareBody=O.fareRequest(trip,{});
    if(fareBody){
     try{const fareXml=await O.relayPost(session,fareBody,fetcher);price=O.parseFare(fareXml,trip,{}).price;}catch(_){/* prix indisponible : la portion restera « Prix à confirmer » */}
    }
    return {trip,price};
   }));
   if(signal?.aborted)return [];
   return fromOJP(entries,{origin:pt(task.from),destination:pt(task.to)});
  }};
 if(r.CPRegionalRouting&&typeof r.CPRegionalRouting.plan==='function')P.regional={name:'Mobilités M',
  enabled:task=>!!opts.regionalEndpoint||r.CPRegionalRouting.supportsPublic?.(pt(task.from),pt(task.to)),disabledReason:'hors agglomération grenobloise',
  run:async(task,signal)=>{const w=queryWindow(task);if(!w)return [];
   const answer=await r.CPRegionalRouting.plan({signal,endpoint:opts.regionalEndpoint,from:pt(task.from),to:pt(task.to),
    departure:w.arriveBy?undefined:w.when,arrivalDeadline:w.arriveBy?w.when:undefined,fetcher});
   return fromRegional(answer.itineraries,answer.source||'Mobilités M');}};
 if(r.CPSncfFallback&&typeof r.CPSncfFallback.plan==='function')P.sncf={name:'SNCF',timeoutMs:75000,
  enabled:task=>!!(task.fromName||pt(task.from))&&!!(task.toName||pt(task.to)),disabledReason:'communes inconnues',
  run:async(task,signal)=>{const w=queryWindow(task);if(!w)return [];
   // Trois recherches décalées (+0, +20, +60 min) puis un seul trajet par train de départ (le plus rapide) :
   // évite 8 variantes du même premier train, souvent manqué à cause de la marche jusqu'à la gare.
   const base=ms(w.when),earliest=ms(task.earliestDeparture);
   const offsets=w.arriveBy?(Number.isFinite(earliest)?[0]:[0,-20,-60]):[0,20,60];
   // 20/11/2026 : 10 -> 20 (demande de Laurent : ne plus couper les résultats avant le classement).
   // 23/11/2026 (Laurent : une correspondance à 5 min, réellement proposée par la SNCF dans son propre horaire,
   // n'apparaissait jamais) : sncf-fallback.js rejette toute correspondance sous sa marge par défaut de 10 min
   // (search() : wait<margin*60000). 5 min est le minimum accepté par cette fonction (margin<5 lève une erreur) ;
   // en-dessous, aucune garantie de faisabilité réelle (quai différent, etc.), donc on ne descend pas plus bas.
   const answers=await Promise.allSettled(offsets.map(m=>r.CPSncfFallback.plan({from:{name:task.fromCity||'',point:pt(task.from)},to:{name:task.toCity||'',point:pt(task.to)},
    when:new Date(base+m*60000).toISOString(),arriveBy:w.arriveBy,earliestDeparture:Number.isFinite(earliest)?new Date(earliest).toISOString():undefined,limit:40,transferMinutes:5,signal,fetcher})));
   // Étape multi jours (Laurent, 25/12/2026 : Nîmes → Saint-Vulbas sans aucun train) : « arriver avant » ne remonte
   // que 12 h en arrière, donc la nuit seulement quand le rendez-vous est le matin. On cherche aussi les départs
   // depuis le début du créneau (la veille en journée), toujours avec la même heure limite d'arrivée.
   if(task.multiDay&&w.arriveBy&&Number.isFinite(earliest)&&base-earliest>43200000)
    answers.push(...await Promise.allSettled([r.CPSncfFallback.plan({from:{name:task.fromCity||'',point:pt(task.from)},to:{name:task.toCity||'',point:pt(task.to)},
     when:new Date(earliest).toISOString(),arriveBy:false,earliestDeparture:new Date(earliest).toISOString(),latestArrival:new Date(base).toISOString(),limit:40,transferMinutes:5,signal,fetcher})]));
   const successful=answers.filter(a=>a.status==='fulfilled').map(a=>a.value);
   const officiels=await ajouterApiSNCF(r,opts.ojpSession||r.CP_SESSION_RELAIS?.(),task,w,earliest,fetcher,signal);
   if(!successful.length&&officiels.length)return fromSNCF({itineraries:officiels});
   if(!successful.length){
    // 22/12/2026 (Laurent : « ❌ SNCF : Calendrier SNCF non publié pour 2027-01-11 » affiché comme anomalie
    // alors qu'un trajet avait quand même été trouvé par un autre moyen) : sncf-fallback.js ne publie qu'une
    // fenêtre glissante de 45 jours (refresh_sncf_fallback.py, DAYS) — une mission au-delà de cette
    // fenêtre déclenche CE message pour TOUTE mission suffisamment lointaine, structurellement, jamais une
    // vraie panne. Le confondre avec un échec réseau/parsing (qui, lui, peut légitimement priver la mission
    // d'un trajet réel) en faisait une anomalie systématique et non actionnable dès qu'une mission dépassait
    // ~1 semaine. Seul ce cas précis est traité comme une absence de résultat silencieuse (comme un moteur
    // hors zone) ; toute autre erreur SNCF (réseau, catalogue invalide, parsing…) reste remontée normalement.
    if(answers.every(a=>/^Calendrier SNCF non publié pour /.test(String(a.reason&&a.reason.message))))return [];
    throw answers[0].reason;
   }
   const best=new Map();
   for(const a of successful)for(const it of a.itineraries||[]){
    // 23/11/2026 : la clé ne retenait que le premier train + son départ, donc deux combinaisons partageant ce
    // même premier train (une correspondance serrée à 5 min, une autre après une longue attente) s'écrasaient
    // l'une l'autre — seule l'arrivée la plus rapide survivait, faisant disparaître l'option avec la plus longue
    // marge que Laurent voit pourtant réellement proposée par ailleurs. La clé couvre maintenant toute la
    // séquence de trains (chaque tripId + son départ) : les deux correspondances restent visibles séparément,
    // seuls les doublons exacts retrouvés par plusieurs recherches décalées sont encore fusionnés.
    const k=(it.legs||[]).map(l=>l.tripId+'@'+l.departure).join('>'),old=best.get(k);
    if(!old||Date.parse(it.arrival)<Date.parse(old.arrival))best.set(k,it);
   }
   let list=fusionSNCF([...best.values()],officiels);
   // 26/12/2026 (Laurent : « pourquoi rien », Saint-Priest → Epagny) : plan() ne fait qu'un changement et OTP2
   // n'existe plus. Sans résultat, balayage complet des horaires du jour (autant de changements que nécessaire).
   if(!list.length&&r.CPSncfFallback.chaine&&pt(task.from)&&pt(task.to)){
    const limite=w.arriveBy?base:base+43200000,debut=w.arriveBy?(Number.isFinite(earliest)?earliest:base-43200000):base;
    const x=await r.CPSncfFallback.chaine({from:pt(task.from),to:pt(task.to),earliest:debut,latest:limite,fetcher,signal}).catch(()=>null);
    const trains=(x?.legs||[]).filter(l=>l.kind==='transit');
    if(trains.length)list=[{departure:trains[0].departure,arrival:trains.at(-1).arrival,legs:trains.map(l=>({...l,trainNumber:l.headsign}))}];
   }
   if(r.CPSncfApi?.tempsReel)list=await r.CPSncfApi.tempsReel(list);
   const directs=fromSNCF({itineraries:list,sourceVersion:successful[0]?.sourceVersion});
   // 26/12/2026 (Laurent : « il enchaînait plusieurs modes de transport normalement ») : sans OTP2, les trains de
   // Lyon Part-Dieu sont aussi cherchés quand un bout du trajet est trop loin pour y aller à pied ; l'accès en
   // bus / métro / tram est ensuite calculé sur les horaires locaux (accessFor), jamais estimé.
   const viaLyon=[],anchor=LYON_COACH_ANCHORS[0];
   if(opts.lyonCoachAccess===true)for(const side of ['from','to']){
    const near=pt(task[side]),other=pt(task[side==='from'?'to':'from']);
    if(signal?.aborted||!near||!other)continue;
    const d=meters(near,anchor);if(d<=3500||d>25000||meters(other,anchor)<=25000)continue;
    const bout={name:anchor.name,point:{lat:anchor.lat,lon:anchor.lon}},loin={name:task[side==='from'?'toCity':'fromCity']||'',point:other};
    const ends=side==='from'?{from:bout,to:loin}:{from:loin,to:bout};
    const marge=45*60000,quand=base+(side==='from'&&!w.arriveBy?marge:side==='to'&&w.arriveBy?-marge:0);
    const dep=Number.isFinite(earliest)?earliest+(side==='from'?marge:0):NaN;
    let trajets=(await r.CPSncfFallback.plan({...ends,when:new Date(quand).toISOString(),arriveBy:w.arriveBy,earliestDeparture:Number.isFinite(dep)?new Date(dep).toISOString():undefined,limit:40,transferMinutes:5,signal,fetcher}).catch(()=>null))?.itineraries||[];
    if(!trajets.length&&r.CPSncfFallback.chaine){
     const x=await r.CPSncfFallback.chaine({from:ends.from.point,to:ends.to.point,fetcher,signal,marcheKm:1,maxKm:side==='from'?10:3,
      earliest:w.arriveBy?(Number.isFinite(dep)?dep:quand-43200000):quand,latest:w.arriveBy?quand:quand+43200000}).catch(()=>null);
     const t=(x?.legs||[]).filter(l=>l.kind==='transit');
     if(t.length)trajets=[{departure:t[0].departure,arrival:t.at(-1).arrival,legs:t.map(l=>({...l,trainNumber:l.headsign}))}];
    }
    trajets=trajets.slice().sort((a,b)=>w.arriveBy?Date.parse(b.departure)-Date.parse(a.departure):Date.parse(a.arrival)-Date.parse(b.arrival)).slice(0,4);
    viaLyon.push(...fromSNCF({itineraries:trajets}).map(j=>({...j,needsAccess:{side,anchor:anchor.name,train:true}})));
   }
   return directs.concat(viaLyon);}};
 return P;
}

/* ---------- Accès aux gares routières éloignées (OTP2) ---------- */
// 22/11/2026 (Laurent : un trajet d'accès à un car longue distance — ex. marche+Y22 arrivant 06:11 à la gare
// routière d'Annecy pour un BlaBlaCar Bus à 09:45, soit 3h34 d'attente — était proposé comme « programmé »
// alors que ce n'est pas praticable pour le convoyeur. Le choix « marche minimale » du 21/11/2026 reste
// nécessaire (évite de préférer une longue marche à un bus local), mais sans plafond sur l'attente, l'option
// la moins marchante peut être un bus arrivant des heures trop tôt. On borne maintenant la fenêtre d'accès
// acceptable à [dep-gap-COACH_ACCESS_MAX_WAIT_MIN, dep-gap] (et symétriquement pour la sortie du car) : au-delà,
// l'accès n'est plus considéré comme trouvé plutôt que de proposer une attente démesurée.
const COACH_ACCESS_MAX_WAIT_MIN=20;
// 22/11/2026 (Laurent : « tous les moteurs et fichiers locaux doivent être complémentaires… et se contrôler
// les uns les autres ») : l'accès à la gare routière d'un car longue distance ne passait que par OTP2, jamais
// par les réseaux locaux (Sibra, Star't Thonon…) déjà utilisés ailleurs (completeWalks) pour la même tâche —
// un OTP2 absent/lent/sans la bonne ligne faisait manquer un accès qu'un moteur local aurait trouvé, et
// inversement. accessFor() interroge maintenant les deux familles de sources en parallèle et garde la
// meilleure option tous horizons confondus (comme pickClosest/trySubstituteLongWalk le font déjà pour les
// marches de substitution).
async function accessFor(j,task,otp,localAccess,signal){
 const side=j.needsAccess.side,legs=j.legs,gap=10*60000,maxWait=COACH_ACCESS_MAX_WAIT_MIN*60000;
 const first=legs[0],last=legs[legs.length-1],miss=t=>({...j,needsAccess:undefined,missing:[...(j.missing||[]),j.needsAccess.train?t.replace('gare routière','gare'):t]});
 const otpOk=!!(otp&&otp.run&&(()=>{try{return otp.enabled(task);}catch(_){return false;}})());
 const localOk=!!(localAccess&&localAccess.run&&(()=>{try{return localAccess.enabled(task);}catch(_){return false;}})());
 if(!otpOk&&!localOk)return miss('accès à la gare routière non calculé (ni serveur OTP2 ni réseau local disponible)');
 let t2;
 // 22/11/2026 (suite, demande Laurent : « la recherche doit obligatoirement trouver un bus qui arrive 10 min
 // max avant le départ du car ») : marginFor() impose un plancher de 15 min dès que exactTarget/allowShortMargin
 // ne sont pas tous deux vrais — avec marginMinutes:10 ici, la requête OTP demandait donc une arrivée au plus
 // tard dep-gap-15min (25 min avant le car), au lieu de dep-gap-10min visée, ratant les correspondances qui
 // arrivent entre ces deux bornes. exactTarget+allowShortMargin ramène ce plancher à 5 min (marginFor gère le
 // min(base,5)), pour que la fenêtre réellement demandée à OTP colle à celle qu'accessFor() accepte ensuite.
 if(side==='from'){const dep=ms(first.departure),target=pt(first.fromPoint);if(!Number.isFinite(dep)||!target||!pt(task.from))return miss('accès à la gare routière non calculable');
  t2={...task,label:task.label,from:task.from,to:target,toName:first.from,latestArrival:new Date(dep-gap).toISOString(),marginMinutes:5,exactTarget:true,allowShortMargin:true,walkMaxMeters:undefined};delete t2.windowKind;}
 else{const arr=ms(last.arrival),from=pt(last.toPoint);if(!Number.isFinite(arr)||!from||!pt(task.to))return miss('trajet depuis la gare routière non calculable');
  t2={...task,from,fromName:last.to,to:task.to,earliestDeparture:new Date(arr+gap).toISOString(),marginMinutes:5,exactTarget:true,allowShortMargin:true,walkMaxMeters:undefined};delete t2.windowKind;
  if(!Number.isFinite(ms(task.latestArrival)))delete t2.latestArrival;}
 let otpErr=null,localErr=null;
 const [otpList,localList]=await Promise.all([
  otpOk?otp.run(t2,signal).catch(e=>{otpErr=e;return [];}):Promise.resolve([]),
  // Accès à un train : une seconde recherche part 20 min plus tard, le temps de rejoindre un arrêt éloigné.
  localOk?Promise.all([t2,...(j.needsAccess.train&&side==='from'&&Number.isFinite(ms(t2.earliestDeparture))?[{...t2,earliestDeparture:new Date(ms(t2.earliestDeparture)+1200000).toISOString()}]:[])]
   .map(t=>localAccess.run(t).catch(e=>{localErr=e;return [];}))).then(x=>x.flatMap(v=>Array.isArray(v)?v:[])):Promise.resolve([])
 ]);
 const list=[...(Array.isArray(otpList)?otpList:[]),...(Array.isArray(localList)?localList:[])];
 // Une source qui échoue (délai dépassé, erreur réseau…) ne doit pas faire taire l'autre : on ne signale
 // l'erreur que si, au final, aucune des deux n'a produit de proposition exploitable.
 if(!list.length&&(otpErr||localErr)){
  const e=otpErr||localErr;
  return miss('accès à la gare routière non calculé ('+String(e&&e.message||e).slice(0,60)+')');
 }
 const ok=list.filter(a=>a&&Array.isArray(a.legs)&&a.legs.length&&a.legs.every(l=>l&&Number.isFinite(ms(l.departure))&&Number.isFinite(ms(l.arrival))));
 let best=null;
 // 21/11/2026 : parmi les accès compatibles avec l'horaire, le plus proche de l'heure limite était toujours choisi —
 // ce qui favorise mécaniquement une longue marche (qui consomme toute la marge) plutôt qu'un bus local (Sibra…)
 // arrivant plus tôt avec de la marge. Repéré en réel : 37 min de marche proposées au départ du domicile alors
 // qu'un bus Sibra existait. On choisit maintenant l'option qui marche le moins, l'heure ne servant qu'à départager
 // les options à marche égale.
 // Accès à un train : la marche entre l'arrêt et la gare (et entre le départ et le premier arrêt) n'est pas dans la
 // proposition locale. Elle est comptée (vol d'oiseau × 1,25, 1,25 m/s) : 1,5 km au plus côté gare, et le temps de
 // la faire doit tenir avant le train (26/12/2026, vu en réel : descente à 3 km de Part-Dieu pour 15 min de marge).
 const train=j.needsAccess.train===true,hors=(p,q)=>{const d=pt(p)&&pt(q)?meters(pt(p),pt(q))*1.25:0;return Number.isFinite(d)?d:0;};
 const cote=a=>!train?0:side==='from'?hors(a.legs[a.legs.length-1].toPoint,first.fromPoint):hors(last.toPoint,a.legs[0].fromPoint);
 const tient=a=>{if(!train)return true;const gare=cote(a);if(gare>1500)return false;
  if(side==='from'){const debut=hors(task.from,a.legs[0].fromPoint),tot=ms(task.earliestDeparture);
   // Jusqu'au premier arrêt : à pied ; en trottinette (15 km/h) seulement si elle est cochée dans les Paramètres.
   const aPied=task.walkMaxMeters>0?task.walkMaxMeters:3500,approche=debut/(debut<=aPied?1.25:15/3.6)*1000;
   return debut<=Math.max(aPied,task.trottinetteMaxMeters||0)&&ms(a.legs[a.legs.length-1].arrival)+gare/1.25*1000+180000<=ms(first.departure)&&(!Number.isFinite(tot)||ms(a.legs[0].departure)-approche>=tot);}
  return ms(last.arrival)+gare/1.25*1000+180000<=ms(a.legs[0].departure);};
 const walkOf=a=>cote(a)+(a.legs||[]).filter(isFoot).reduce((s,l)=>s+(Number(l.distanceMeters)||0),0);
 if(side==='from'){const dep=ms(first.departure);
  const fit=ok.filter(a=>{const arr=ms(a.legs[a.legs.length-1].arrival);return tient(a)&&arr<=dep-gap&&arr>=dep-gap-maxWait&&(!Number.isFinite(ms(task.earliestDeparture))||ms(a.legs[0].departure)>=ms(task.earliestDeparture));});
  best=fit.sort((a,b)=>walkOf(a)-walkOf(b)||ms(b.legs[b.legs.length-1].arrival)-ms(a.legs[a.legs.length-1].arrival))[0];}
 else{const arr=ms(last.arrival);
  const fit=ok.filter(a=>{const dep=ms(a.legs[0].departure);return tient(a)&&dep>=arr+gap&&dep<=arr+gap+maxWait;});
  best=fit.sort((a,b)=>walkOf(a)-walkOf(b)||ms(a.legs[a.legs.length-1].arrival)-ms(b.legs[b.legs.length-1].arrival))[0];}
 // 22/11/2026 : attente excessive (au-delà de COACH_ACCESS_MAX_WAIT_MIN) plutôt qu'aucun accès du tout — message
 // distinct pour que le convoyeur comprenne que la ligne existe mais n'offre aucune correspondance praticable,
 // au lieu de croire qu'aucun transport n'existe pour cette portion.
 if(!best){
  const anyArriving=side==='from'?ok.some(a=>Number.isFinite(ms(a.legs[a.legs.length-1].arrival))&&ms(a.legs[a.legs.length-1].arrival)<=ms(first.departure)-gap):
   ok.some(a=>Number.isFinite(ms(a.legs[0].departure))&&ms(a.legs[0].departure)>=ms(last.arrival)+gap);
  return miss(anyArriving?'accès à la gare routière trouvé mais avec une attente de plus de '+COACH_ACCESS_MAX_WAIT_MIN+' min (correspondance trop lâche)':'aucun accès à la gare routière trouvé dans les horaires');
 }
 const merged=side==='from'?[...best.legs,...legs]:[...legs,...best.legs];
 const accessSource=best.sources?.[0]||best.source||'un moteur local';
 return {...j,needsAccess:undefined,legs:merged,sources:[...new Set([...(j.sources||[j.source]),...(best.sources||[best.source]).filter(Boolean)])],
  missing:[...(j.missing||[])],alerts:[...(j.alerts||[]),'Accès à la gare'+(j.needsAccess.train?'':' routière')+' calculé par '+accessSource+' (horaires théoriques).']};
}

/* ---------- Session ---------- */
// Include time spent waiting in the routing queue, even when the provider ignores cancellation.
function until(promise,deadline,fallback){
 let timer;
 return Promise.race([promise,new Promise(resolve=>{timer=setTimeout(()=>resolve(fallback),Math.max(0,deadline-Date.now()));})])
  .finally(()=>clearTimeout(timer));
}
// Cache des substitutions bus locales (anyLocalBus.run) : partagé entre TOUS les appels de createSession()
// de cette page (au niveau du module, pas à l'intérieur de createSession), avec une durée de vie courte
// (10 min). 23/12/2026 (Laurent, Sallanches 24/12 : « y en a marre tu dois trouver maintenant » / « tu dois
// tout améliorer pour que tous les moteurs fonctionnent » — recherches répétées sur « Actualiser Aller »,
// « worker de calcul en échec » 62 puis 111 puis 252 fois, nombre croissant à CHAQUE nouvel essai alors que
// les mêmes couples départ/arrivée étaient redemandés) : ce cache était déclaré À L'INTÉRIEUR de
// createSession() (cf. commentaire plus bas sur regionalRunCache), donc entièrement reconstruit à chaque
// nouvel appel — chaque clic sur « Actualiser » ou « rechercher avant/après » jetait tout travail de
// substitution déjà en cours ou déjà terminé pour les mêmes points, et relançait du zéro les mêmes appels
// aux réseaux locaux (feuilles GTFS) qui saturaient déjà le pool de workers (cf. commentaires du 12/12 sur
// LOCAL_WORKER_POOL_SIZE, volontairement laissé inchangé ici : le vrai gaspillage n'était pas un pool trop
// petit, mais ce travail refait inutilement). Remonté au niveau du module pour survivre d'un appel à
// l'autre : un essai encore en cours (ou son résultat, s'il a trouvé au moins une correspondance) profite
// désormais au prochain clic au lieu d'être jeté. Un résultat VIDE (aucune correspondance trouvée, qu'il
// s'agisse d'une vraie absence de transport ou d'un simple délai dépassé — les deux ne sont pas
// distinguables à ce niveau, cf. anyLocalBusRun ci-dessous) n'est PAS conservé au-delà de sa propre
// résolution : on préfère réessayer franchement au clic suivant plutôt que de figer un échec qui n'en est
// peut-être pas un. La promesse partagée ne rejette jamais (y compris si la session d'origine a été
// disposée entre-temps, ce qui annule son AbortController) : un rejet est ramené à un résultat vide, exactement
// comme un délai dépassé l'est déjà plus bas — jamais propagé tel quel à un appelant d'une session différente.
const REGIONAL_RUN_CACHE_TTL_MS=10*60000,REGIONAL_RUN_CACHE_MAX=200;
const regionalRunCacheGlobal=new Map();
function regionalRunCacheGet(key){
 const hit=regionalRunCacheGlobal.get(key);
 if(!hit)return undefined;
 if(Date.now()-hit.t>REGIONAL_RUN_CACHE_TTL_MS){regionalRunCacheGlobal.delete(key);return undefined;}
 return hit.promise;
}
function regionalRunCacheSet(key,rawPromise){
 const safe=rawPromise.catch(()=>[]);
 regionalRunCacheGlobal.set(key,{promise:safe,t:Date.now()});
 trimMemoryCache(regionalRunCacheGlobal,REGIONAL_RUN_CACHE_MAX);
 safe.then(list=>{if(!Array.isArray(list)||!list.length){const hit=regionalRunCacheGlobal.get(key);if(hit&&hit.promise===safe)regionalRunCacheGlobal.delete(key);}});
 return safe;
}
function createSession({tasks=[],providers={},router=null,scooterRouter=null,scooter=null,fareFor=null,walkMaxKm=3,timeoutMs=25000,enrichmentMs=14000,directWalkMs=enrichmentMs===14000?45000:enrichmentMs,maxProviderMs=Infinity,onUpdate=()=>{}}={}){
 tasks=tasks.map(t=>({...t,trottinetteMaxMeters:scooter&&scooter.enabled?(Number(scooter.maxKm)>0?Number(scooter.maxKm):10)*1000:0,walkMaxMeters:Number.isFinite(t.walkMaxMeters)?t.walkMaxMeters:(Number.isFinite(walkMaxKm)&&walkMaxKm>0?walkMaxKm*1000:undefined)}));
 const state={},controller=new AbortController(),requests=new Set();let disposed=false;
 // 21/11/2026 : une longue marche d'approche/sortie n'était comparée à un bus/tram local que dans
 // l'agglomération grenobloise (Mobilités M, providers.regional) — ailleurs (Thonon/Star't, Annecy/Sibra…),
 // completeWalks() ne proposait jamais qu'une marche pure, même quand le réseau local dessert exactement
 // les deux bouts de cette marche (ex. marche de 3,4 km en bout de trajet SNCF à Thonon-les-Bains, alors que
 // Star't Thonon dessert la gare et l'adresse de livraison). Les moteurs locaux (providers['local_<id>'])
 // existent déjà et savent répondre à un couple de points + une fenêtre horaire (mêmes enabled()/run() que
 // pour une mission complète) : on les réutilise ici pour UNE SEULE marche, sans les ajouter comme moteurs
 // de premier niveau (ce qui les ferait apparaître en double dans « Moteurs consultés »). Mobilités M reste
 // essayé en premier (compatibilité), les réseaux locaux ne sont tentés que si aucun résultat exploitable
 // n'en est ressorti.
 const localNetworkIds=Object.keys(providers).filter(k=>k.startsWith('local_')&&k!=='local_correspondances');
 // 22/11/2026 (Laurent : « tu vérifies avec les moteurs de la Suisse aussi ») : providers.swiss (transport.opendata.ch)
 // et providers.ojp (OJP opentransportdata.swiss) ont la même interface enabled(task)/run(task) qu'un réseau
 // local — mais leurs clés ne commencent pas par « local_ », donc localNetworkIds (filtre sur ce préfixe) les
 // ignorait complètement : une marche longue ou un accès de car près de la frontière (Grand Genève, Chablais,
 // Jura, Bâle…) n'était jamais comparée aux transports suisses. On les ajoute explicitement à la liste des
 // sources complémentaires.
 const complementIds=[...localNetworkIds,...['swiss','ojp'].filter(k=>providers[k])];
 const hasTransit=list=>Array.isArray(list)&&list.some(it=>it&&Array.isArray(it.legs)&&it.legs.length&&it.legs.some(l=>l&&l.kind!=='walk'));
 // 22/11/2026 (Laurent : « tous les moteurs et fichiers locaux doivent être complémentaires… et se contrôler
 // les uns les autres ») : run() s'arrêtait au PREMIER réseau local renvoyant un résultat exploitable,
 // sans comparer aux autres réseaux locaux pertinents pour la même tâche — à la frontière de deux réseaux
 // (ex. Thonon/Star't et un réseau voisin desservant tous les deux la même zone), le réseau essayé en
 // premier pouvait masquer une correspondance bien meilleure trouvée par un autre. pickClosest(), appelé
 // ensuite par trySubstituteLongWalk(), compare déjà toutes les options d'une même liste sur la marche
 // totale puis l'horaire : on lui fournit maintenant l'union de TOUTES les sources locales pertinentes
 // (Mobilités M, réseaux locaux français, et Suisse/OJP près de la frontière) au lieu de s'arrêter au
 // premier qui répond.
 // 23/12/2026 (Laurent, Sallanches 24/12 : « trouve la solution » — cf. le commentaire du même jour sur
 // trySubstituteLongWalk, où la fenêtre demandée à anyLocalBus.run() est désormais élargie à toute la
 // mission pour que des candidats différents puissent partager un même calcul) : sans ce cache, l'appel
 // ci-dessous reste refait à chaque candidat même quand sa requête est désormais identique à une requête
 // déjà en cours ou déjà terminée — élargir la fenêtre ne sert à rien sans mémoriser le résultat. On met en
 // cache la PROMESSE elle-même (pas seulement le résultat résolu), pour que les appels concurrents sur la
 // même requête (Aller et son « rechercher avant/après », par exemple) attendent le même calcul en vol au
 // lieu d'en lancer un second en parallèle.
 // 23/12/2026, plus tard le même soir (cf. commentaire détaillé juste avant createSession ci-dessus) : ce
 // Map était encore local à CETTE session et donc jeté à chaque nouvel appel de createSession() (chaque
 // clic « Actualiser ») ; regionalRunCacheGet/Set (module-niveau, TTL 10 min, jamais de rejet propagé)
 // le remplacent pour que deux clics rapprochés sur la même recherche ne relancent plus tout depuis zéro.
 const anyLocalBus={
  enabled:task=>{
   try{if(providers.regional&&providers.regional.enabled(task))return true;}catch(_){}
   return complementIds.some(k=>{try{return providers[k].enabled(task);}catch(_){return false;}});
  },
  run:(task,deadline=Date.now()+90000)=>{
   const key=JSON.stringify([task&&task.from&&[task.from.lat,task.from.lon],task&&task.to&&[task.to.lat,task.to.lon],
    task&&task.fromName,task&&task.toName,task&&task.earliestDeparture,task&&task.latestArrival,task&&task.marginMinutes]);
   const cached=regionalRunCacheGet(key);
   if(cached)return cached;
   return regionalRunCacheSet(key,anyLocalBusRun(task,deadline));
  }
 };
 async function anyLocalBusRun(task,deadline=Date.now()+90000){
   const rows=[];
   const runners=[];
   // 21/12/2026 : diagnostic temporaire (Laurent : marche 5,3 km Échirolles→Grenoble toujours écartée bien
   // que l'API Mobilités M réponde correctement en direct pour les mêmes coordonnées/horaire) — on isole ici
   // la contribution de CHAQUE moteur (enabled() a-t-il seulement été tenté, combien de lignes a-t-il rendu)
   // pour savoir si providers.regional est même appelé pour cette tâche, et ce qu'il renvoie individuellement.
   if(task.__debugTrace)task.__debugTrace.attempts=task.__debugTrace.attempts||[];
   const run=(p,name)=>{
    try{
     const en=!!p?.enabled(task);
     if(task.__debugTrace)task.__debugTrace.attempts.push({name,enabled:en});
     if(en)runners.push(Promise.resolve(p.run(task,controller.signal)).then(list=>{
      const n=Array.isArray(list)?list.length:-1;
      if(task.__debugTrace){const rec=task.__debugTrace.attempts.find(x=>x.name===name&&x.result===undefined);if(rec)rec.result=n;}
      if(Array.isArray(list))rows.push(...list);
     }).catch(e=>{if(task.__debugTrace){const rec=task.__debugTrace.attempts.find(x=>x.name===name&&x.result===undefined);if(rec)rec.result='erreur:'+(e&&e.message||e);}}));
    }catch(e){if(task.__debugTrace)task.__debugTrace.attempts.push({name,enabled:'erreur:'+(e&&e.message||e)});}
   };
   run(providers.regional,'regional');
   complementIds.forEach(k=>run(providers[k],k));
   if(!runners.length)return [];
   // 20/12/2026 : ce cap partagé par TOUTES les substitutions marche→bus de l'appli était fixe à 5 s,
   // insuffisant pour un premier chargement à froid d'un grand réseau urbain (Synchro Chambéry, 1257
   // arrêts). Porté à 15 s, toujours borné par Math.min() au temps réellement restant avant le deadline
   // global transmis par l'appelant : ne peut donc jamais dépasser le budget déjà alloué à l'enrichissement.
   // 21/12/2026 (Laurent : retour Échirolles→Epagny Metz-Tessy via Grenoble, dernière marche 5,3 km) :
   // 15 s restait trop court pour le premier décodage à froid d'un gros réseau urbain (M Réso Grenoble,
   // 7,3 Mo, jusqu'à 90 s selon le palier de poids ci-dessus) — la substitution bus/tram échouait alors
   // systématiquement par manque de temps, et la marche de secours dépassait la limite réglée. Porté à
   // 90 s pour couvrir ce palier, toujours borné par le deadline de l'appelant.
   await until(Promise.all(runners),Math.min(deadline,Date.now()+90000),null);
   const merged=rows.filter(it=>it&&Array.isArray(it.legs)&&it.legs.length);
   return hasTransit(merged)?merged:[];
 }
 // Mises à jour regroupées (au plus une par 350 ms et par direction) : chaque résultat réseau ne reconstruit plus toute la fiche,
 // ce qui figeait l'écran au défilement quand plusieurs jours sont cherchés en parallèle.
 const lastEmit={},timers={};
 const emitNow=label=>{if(!disposed)try{onUpdate(label,view(label));}catch(_){}};
 const visibleWithMissingWalks=(label,attempted)=>{
  const v=view(label,true),next=nextDepartureAfterMiss(v);
  // 06/12/2026 (Laurent : « afficher tous les trajets avant l'échéance, sans les filtrer ») : render()
  // affiche désormais allBeforeDeadline(v,next) pour une recherche à échéance (superset de picks+others+
  // hiddenPool), pas seulement selectJourneyCards(v,next) (6 meilleurs) — si on ne calcule la marche que
  // pour ces 6, tous les autres candidats affichés restent `computing:true` pour toujours et n'apparaissent
  // jamais. On priorise donc le calcul de marche sur ce même superset réellement affiché.
  const shown=allBeforeDeadline(v,next)||selectJourneyCards(v,next);
  const candidates=[...(next?[next]:[]),...shown,...v.alternatives];
  // Only extend deadline searches, and preserve the original visible candidates first.
  const extra=Number.isFinite(ms(v.task.latestArrival))?state[label].items.filter(j=>Number.isFinite(ms(j.arrival))&&ms(j.arrival)<=ms(v.task.latestArrival)&&!(j.reasons||[]).some(r=>/marche trop longue|arrivée après/.test(r))):[];
  const deadline=ms(v.task.latestArrival||v.task.arriveBy||v.task.deadline);
  const visible=new Set(candidates.map(j=>state[label].items.includes(j)?j:state[label].bySignature.get(signature(j))));
  return [...new Set([...visible,...extra])]
   .filter(j=>j&&!attempted.has(j)&&missingWalkLabels(j,v.task).length)
   .filter(j=>!Number.isFinite(deadline)||!Number.isFinite(ms(j.arrival))||ms(j.arrival)<deadline)
   .filter(j=>!(j.reasons||[]).some(r=>/annulée|horaires incohérents|départ avant la fin|hors plage de jour/.test(r)))
   .sort((a,b)=>{const score=j=>{const t=ms(j.arrival);return Number.isFinite(deadline)&&Number.isFinite(t)?(t>deadline?86400000:0)+Math.abs(deadline-t):0;};return Number(visible.has(b))-Number(visible.has(a))||score(a)-score(b);});
 };
 const finishVisibleWalks=(label,s)=>{
  const attempted=new Set();
  if(!router||s.walkCompletionStarted||!visibleWithMissingWalks(label,attempted).length)return false;
  s.walkCompletionStarted=true;
  const deadline=Date.now()+Math.min(60000,enrichmentMs*4);
  const pendingRoutes=new Map();
  const primary={route:(a,b)=>{
   if(Date.now()>=deadline||disposed)return null;
   const key=[a.lat,a.lon,b.lat,b.lon].join(',');
   if(!pendingRoutes.has(key)){if(pendingRoutes.size>=100)return null;pendingRoutes.set(key,until(router.route(a,b),deadline,null));}
   return pendingRoutes.get(key);
  }};
  const nearby={enabled:anyLocalBus.enabled,run:task=>Date.now()>=deadline||disposed?Promise.resolve([]):anyLocalBus.run(task,deadline)};
  s.pending++;s.total++;(s.deadlines||=[]).push(deadline);
  emitNow(label);
  (async()=>{
   // 06/12/2026 (suite : allBeforeDeadline peut rendre visibles bien plus de 6-12 candidats pour une
   // recherche à échéance) : le budget TOTAL de marches calculées par cet appel passe de 12 à 40 pour
   // couvrir ces candidats supplémentaires, mais la CONCURRENCE par vague reste plafonnée à 12 à la fois
   // (WALK_CONCURRENCY), comme avant, pour ne pas solliciter le moteur piéton public au point de déclencher
   // son cooldown (déjà observé lors de rafraîchissements rapprochés) — plusieurs vagues successives
   // couvrent donc le budget total au lieu d'une seule explosion de requêtes simultanées.
   // 27/12/2026 (Laurent : « il n'y a que 3 trajets alors qu'il y en a des dizaines ») : 40 trajets complétés au plus
   // laissaient les autres sans marche, donc masqués. Les trajets partagent leurs arrêts (marches en cache).
   const WALK_BUDGET=400,WALK_CONCURRENCY=12;let vague=0;
   let batch=visibleWithMissingWalks(label,attempted);
   while(batch.length&&attempted.size<WALK_BUDGET&&!disposed&&Date.now()<deadline){
    await Promise.all([...new Set(batch)].slice(0,Math.min(WALK_CONCURRENCY,WALK_BUDGET-attempted.size)).map(async j=>{
     attempted.add(j);
     const updated=await retryMissingWalks(j,s.task,primary,fareFor,nearby).catch(()=>null);
     if(disposed)return;
     const i=s.items.indexOf(j);
     if(i<0)return;
     // 06/12/2026 (Laurent : « Jonction y a pas de marche » — cartes Jonction/Retour restant bloquées sur
     // « Marches en cours de calcul » même une fois la recherche terminée) : pour une carte encore au
     // placeholder initial (computing:true, cf. ligne ~3184), cette tentative est la SEULE (walkCompletionStarted
     // empêche toute relance pour cette direction) — tant que le résultat n'améliorait pas STRICTEMENT le
     // nombre de marches manquantes, ou que l'appel échouait (`updated` null via le .catch ci-dessus), ce
     // placeholder n'était jamais remplacé : ni par un horaire complet, ni par un état définitif « marche non
     // calculée ». La carte restait donc sur « Marches en cours de calcul » pour toujours. On force ici la
     // sortie du seul état qui doit TOUJOURS se résoudre après cette tentative ; les autres cartes (déjà
     // reparties avec un motif explicite, ex. « quota de la fiche ») gardent le comportement d'origine : on
     // ne les réécrit que si le résultat les améliore réellement, pour ne pas leur faire perdre ce motif ni
     // reconsommer inutilement le quota du moteur piéton pour elles.
     if(j.computing){
      const resolved=updated||assess({...j,computing:false,
       missing:[...(j.missing||[]).filter(r=>!/^marches en cours de calcul$/i.test(r)),'marche non calculée (erreur du moteur piéton)']},s.task,fareFor);
      s.items[i]=resolved;attempted.add(resolved);
      for(const [key,current] of s.bySignature)if(current===j)s.bySignature.set(key,resolved);
      return;
     }
     if(!updated||missingWalkLabels(updated,s.task).length>=missingWalkLabels(j,s.task).length)return;
     s.items[i]=updated;attempted.add(updated);
     for(const [key,current] of s.bySignature)if(current===j)s.bySignature.set(key,updated);
    }));
    // Re-evaluate the final selection, including any alternative revealed by the new walking times.
    // Classement et affichage coûteux sur téléphone : pas à chaque vague.
    batch=batch.filter(j=>!attempted.has(j));
    if(!batch.length||++vague%4===0){batch=visibleWithMissingWalks(label,attempted);emitNow(label);}
   }
  })().catch(()=>{}).finally(()=>{
   if(disposed)return;
   s.pending--;s.deadlines=s.deadlines.filter(value=>value!==deadline);
   emit(label);
  });
  return true;
 };
 // 20/12/2026 (Laurent : « c'est trop long il y a encore 24 moteurs en attente c'est trop lourd ») : mesuré sur
 // un lot réaliste de 550 trajets reçus sur ~300 s de recherche, rank() (appelé à chaque emit() tant qu'un
 // moteur est en attente) coûte à lui seul ~26 s de temps CPU cumulé rien que sur du matériel serveur rapide —
 // bien plus sur un téléphone. Le fil principal étant occupé en continu par ces rafales de 850+ rappels
 // espacés de 350 ms, même un minuteur de 35 s (ex. Suisse) ne se déclenche parfois que des minutes plus tard
 // (setTimeout n'est jamais préemptif) : c'est une cause directe de la sensation de gel ET des délais moteur
 // mesurés bien au-delà de leur propre budget. On espace les rafraîchissements progressivement avec le volume
 // déjà reçu (rien ne change dans les résultats ni le classement, seulement la fréquence de recalcul) : pas de
 // raison de retrier 550 trajets toutes les 350 ms quand l'œil humain ne distingue de toute façon pas une mise
 // à jour de plus par seconde à ce stade.
 const emitIntervalMs=label=>{const n=state[label]?.items.length||0;return n>300?2500:n>100?1500:900;};
 const emit=label=>{
  if(disposed)return;
  const now=Date.now(),wait=emitIntervalMs(label)-(now-(lastEmit[label]||0));
  const finished=state[label]&&state[label].pending===0;
  if(finished&&finishVisibleWalks(label,state[label]))return;
  // Application en arrière-plan : un seul affichage au retour, pas une file de recalculs qui fige le téléphone.
  if(root.document?.hidden){if(!timers[label])timers[label]=setTimeout(()=>{timers[label]=null;emit(label);},800);return;}
  if(finished){if(timers[label]){clearTimeout(timers[label]);timers[label]=null;}lastEmit[label]=now;emitNow(label);return;}
  if(wait<=0&&!timers[label]){lastEmit[label]=now;emitNow(label);return;}
  if(timers[label])return;
  timers[label]=setTimeout(()=>{timers[label]=null;lastEmit[label]=Date.now();emitNow(label);},Math.max(0,wait));
 };
 // Un trajet qui part avant la fin de la mission précédente (souvent à cause de la marche d'accès) est impossible,
 // pas « non confirmé » : il n'est plus affiché, seul son nombre est indiqué (178 cartes inutiles sur 1 013 au
 // diagnostic réel du 14/11/2026).
 async function searchExtra(label,direction,boundary,visibleKeys=[],axis='departure'){
  const s=state[label];if(disposed||!s||s.extraSearching||!Number.isFinite(boundary))return [];
  const task=s.task,early=ms(task.earliestDeparture),late=ms(task.latestArrival);
  const cursorKey=axis+':'+direction;
  const byArrival=axis==='arrival',minute=60000,margin=marginFor(task)*minute;
  // La limite de mission reste évaluée par assess() sur la tâche originale.
  const hardLimit=direction==='after'?Infinity:(Number.isFinite(late)&&task.pickupWindowImpossible!==undefined?late-margin:Infinity);
  if(task.pickupWindowImpossible&&direction!=='after')return Object.assign([],{exhausted:true});
  // A fresh provider query on every click, including when a previous window was empty.
  const cursor=s.extraCursor?.[cursorKey];
  const edge=Number.isFinite(cursor)?(direction==='before'?Math.min(cursor,boundary):Math.max(cursor,boundary)):boundary;
  const step=direction==='before'?-1:1;
  const pivot=edge+step;
  const refDay=parisDayParts(task.afterMissedTransport?task.earliestDeparture:task.latestArrival||task.earliestDeparture);
  const pivotDay=parisDayParts(new Date(pivot).toISOString());
  if(refDay&&pivotDay){
   const first=Number.isFinite(task.dayStartMinutes)?task.dayStartMinutes:300;
   const last=Number.isFinite(task.dayEndMinutes)?task.dayEndMinutes:1439;
   if(direction==='before'&&(pivotDay.day<refDay.day||pivotDay.day===refDay.day&&pivotDay.minute<first)||
      direction==='after'&&(pivotDay.day>refDay.day||pivotDay.day===refDay.day&&pivotDay.minute>last))
    return Object.assign([],{exhausted:true});
  }
  const queryEnd=byArrival?edge+7200000:Infinity;
  const variant={...task,windowKind:undefined,windowStartMs:undefined,windowEndMs:undefined,
   ...(direction==='before'?{earliestDeparture:new Date(Math.max(Number.isFinite(early)?early:pivot-(byArrival?7200000:3600000),pivot-(byArrival?7200000:3600000))).toISOString(),latestArrival:byArrival?new Date(edge+margin).toISOString():undefined}:byArrival?{latestArrival:new Date(queryEnd+margin).toISOString()}:
    {earliestDeparture:new Date(Math.max(pivot,Number.isFinite(early)?early:pivot)).toISOString(),latestArrival:undefined})};
  if(!queryWindow(variant))return direction==='before'&&Number.isFinite(early)&&pivot<early?Object.assign([],{exhausted:true}):[];
  s.extraSearching=true;s.pending++;s.total=(s.total||0)+1;
  // 12/12/2026 (Laurent : augmenter le temps de recherche plutôt que de le plafonner à 90-120 s) :
  // plafond aligné sur celui de connectionBudget() (300 s) pour que la recherche « plus tôt/plus tard »
  // ne coupe pas plus court que la recherche principale.
  const providerBudget=Math.max(25000,...Object.values(providers).map(p=>Math.min(300000,Number(typeof p.timeoutMs==='function'?p.timeoutMs(variant):p.timeoutMs)||0)));
  const deadline=Date.now()+providerBudget;(s.deadlines||=[]).push(deadline);
  emitNow(label);
  const request=new AbortController();requests.add(request);
  const returned=new Set(),excluded=new Set(visibleKeys);
  let result=[];
  try{
   await Promise.all(Object.values(providers).map(async p=>{
    try{
     if(!p.enabled(variant))return;
     const rows=await until(Promise.resolve().then(()=>p.run(variant,request.signal)),deadline,[]);
     if(disposed||!Array.isArray(rows))return;
     const candidates=rows.filter(j=>{
      return Array.isArray(j?.legs)&&j.legs.length>0;
     });
     await add(label,p.name,candidates,Date.now()+enrichmentMs,returned);
    }catch(_){}
   }));
   if(!disposed){
    // Include previously received journeys for this same task, not only the latest provider response.
    const received=()=>true;
    const relevant=j=>{const time=extraTime(j,task,direction,axis);return received(j)&&!excluded.has(boardingKey(j)||signature(j))&&Number.isFinite(time)&&(direction==='before'?time<boundary:time>boundary);};
    const candidates=s.items.filter(j=>relevant(j)&&!j.computing).sort((a,b)=>Math.abs(extraTime(a,task,direction,axis)-boundary)-Math.abs(extraTime(b,task,direction,axis)-boundary));
    const extraDeadline=Date.now()+25000;
    const verifiedKeys=new Set();
    // 15/12/2026 (Laurent : « la recherche fige l'écran » sur avant/après — vraiment bloqué, rien ne répond,
    // et le bouton ne se grise même pas malgré le render() juste avant son appel) : dès que les marches d'un
    // candidat étaient déjà calculées (extraWalksComplete déjà vrai — le cas courant juste après une recherche
    // principale complète, exactement le moment où ces boutons sont cliqués), cette itération ne contenait
    // plus aucun await : avec plusieurs centaines de candidats (jusqu'à 415 constatés en conditions réelles),
    // la boucle tournait alors entièrement en synchrone, sans jamais rendre la main au navigateur — ni pour
    // peindre le bouton désactivé, ni pour répondre au tactile. s.items.indexOf(extra), en O(n), était en plus
    // calculé à CHAQUE itération alors qu'il n'est utile que pour relire un candidat réellement recalculé.
    // On ne le calcule plus que dans ce cas (même résultat : extra est déjà l'élément à jour sinon), et on
    // cède la main au navigateur toutes les 25 itérations même sans recalcul, pour garder l'écran réactif sans
    // changer le résultat.
    let sinceYield=0;
    for(const extra of candidates){
     if(disposed||Date.now()>=extraDeadline)break;
     let updated=extra;
     if(!extraWalksComplete(extra,task)){
      const at=s.items.indexOf(extra);
      await recalculateExtra(label,extra,extraDeadline);
      updated=at>=0?s.items[at]:extra;
     }
     if(updated)returned.add(updated);
     if(updated&&relevant(updated)&&extraWalksComplete(updated,task)&&ms(updated.arrival)<=hardLimit&&
       !(updated.reasons||[]).some(r=>/départ avant|hors plage de jour|marche trop longue|horaires incohérents|annulée|correspondance trop courte/.test(r))){verifiedKeys.add(boardingKey(updated)||signature(updated));if(verifiedKeys.size>=2)break;}
     if(++sinceYield>=25){sinceYield=0;await new Promise(resolve=>setTimeout(resolve,0));}
    }
    result=s.items.filter(j=>{
     const time=extraTime(j,task,direction,axis),key=boardingKey(j)||signature(j);
     return received(j)&&!excluded.has(key)&&!j.computing&&extraWalksComplete(j,task)&&Number.isFinite(time)&&ms(j.arrival)<=hardLimit&&
      (direction==='before'?time<boundary:time>boundary)&&
      !(j.reasons||[]).some(r=>/départ avant|hors plage de jour|marche trop longue|horaires incohérents|annulée|correspondance trop courte/.test(r))&&
      !(j.legs||[]).some(l=>l.kind==='walk'&&Number(l.distanceMeters)>task.walkMaxMeters);
    }).sort((a,b)=>{
     const missing=missingWalkLabels(a,task).length-missingWalkLabels(b,task).length;
     return missing||(direction==='before'?-1:1)*(extraTime(a,task,direction,axis)-extraTime(b,task,direction,axis));
    });
    const seen=new Set();result=result.filter(j=>{const key=boardingKey(j)||signature(j);if(!key||seen.has(key))return false;seen.add(key);return true;}).slice(0,2);
    // Providers do not guarantee exhaustive coverage of a two-hour window.
    // Advance only one minute after an empty search to avoid skipping unexamined departures.
    // A successful search resets the cursor to the newly displayed edge.
    (s.extraCursor||={})[cursorKey]=result.length?null:edge+step*minute;
   }
   return result;
  }finally{
   request.abort();requests.delete(request);
   if(!disposed){s.extraSearching=false;s.pending--;s.deadlines=s.deadlines.filter(t=>t!==deadline);emitNow(label);}
  }
 }
 async function recalculateExtra(label,journey,extraDeadline=Infinity){
  const s=state[label];if(disposed||!s||!router)return;
  const key=signature(journey);
  const old=s.items.includes(journey)?journey:s.bySignature.get(key);
  if(!old||old.computing||extraWalksComplete(old,s.task))return;
  const i=s.items.indexOf(old);if(i<0)return;
  const pending={...old,computing:true,feasible:false,scheduled:false};pending.toVerify=false;
  s.items[i]=pending;
  for(const [k,value] of s.bySignature)if(value===old)s.bySignature.set(k,pending);
  const deadline=Math.min(Date.now()+25000,extraDeadline);
  s.pending++;s.total++;(s.deadlines||=[]).push(deadline);
  emitNow(label);
  let updated=old;
  try{
   const bounded={route:(a,b)=>disposed||Date.now()>=deadline?Promise.resolve(null):until(router.route(a,b),deadline,null)};
   const nearby={enabled:anyLocalBus.enabled,run:task=>Date.now()>=deadline||disposed?Promise.resolve([]):anyLocalBus.run(task,deadline)};
   const result=await retryMissingWalks(old,s.task,bounded,fareFor,nearby);
   if(result&&extraWalksComplete(result,s.task))updated=result;
  }catch(_){}
  finally{
   if(!disposed){
    const index=s.items.indexOf(pending);if(index>=0)s.items[index]=updated;
    for(const [k,value] of s.bySignature)if(value===pending)s.bySignature.set(k,updated);
    s.pending--;s.deadlines=s.deadlines.filter(t=>t!==deadline);emitNow(label);
   }
  }
 }
 function view(label,includeFinalAlternatives=false){const s=state[label];
  const percent=s.total?Math.min(100,Math.round((s.total-s.pending)/s.total*100)):(s.pending===0?100:0);
  const remainingMs=s.pending&&Array.isArray(s.deadlines)&&s.deadlines.length?Math.max(0,Math.max(...s.deadlines)-Date.now()):0;
  const tooEarly=[],eligible=[];
  for(const j of s.items){
   // 05/12/2026 (Laurent : « pourquoi il ne cherche pas des trajets en train, pourtant il y en a ») : ce filtre
   // redérivait la limite de marche directement sur les jambes (l.distanceMeters>walkMaxMeters), en ignorant la
   // tolérance « point GPS approximatif » qu'assess() applique déjà (APPROX_TOLERANCE_M, cf. plus haut) — une
   // adresse sans numéro trouvée par géocodage (ex. concession Jean Lain, Sallanches) rend l'arrivée
   // « approximative », et la vraie marche d'accès à la gare la plus proche (ou de sortie) dépassait la limite
   // réglée de quelques centaines de mètres sans que ce soit une vraie marche impraticable. assess() tague alors
   // « marche longue à vérifier » (pas « marche trop longue ») et la ligne suivante (excluded) n'écarte QUE
   // « marche trop longue » — mais ce `continue` ici s'exécutait avant, sur les jambes brutes, sans la tolérance,
   // et sortait le trajet de la boucle avant même d'atteindre tooEarly/eligible : invisible nulle part (pas même
   // dans le pool masqué « marche trop longue, voir Réglages »), alors que des trains SNCF réels existaient.
   // On retire cette redérivation : le filtre par raisons (ligne suivante) applique déjà la même limite, avec la
   // tolérance, ET range correctement le trajet dans tooEarly (pool récupérable) plutôt que de le faire disparaître.
   if(s.task.liveGps&&!(ms(j.departure)>=ms(s.task.earliestDeparture)))continue;
   const excluded=!j.computing&&((!s.task.afterMissedTransport&&j.reasons.includes('arrivée après l’heure de mission'))||j.reasons.includes('départ avant la fin de la mission précédente')||j.reasons.includes('départ avant la relance')||j.reasons.includes('trajet hors plage de jour ou date de mission')||j.reasons.some(r=>r.startsWith('arrivée trop tôt pour le créneau choisi')||!s.task.afterMissedTransport&&r.startsWith('marche trop longue')));
   (excluded?tooEarly:eligible).push(j);
  }
  const ranked=rank(eligible,s.task,!!s.task.afterMissedTransport);
  // 05/12/2026 (Laurent : SIBRA « il y en a, il faut les chercher » — une ligne 10 directe et fréquente,
  // confirmée réelle dans le flux GTFS, ne ressort jamais alors qu'un trajet bus+bus bien plus tardif
  // s'affiche) : diagnostic temporaire, même esprit que __cpGtfsDebug (bug Y51) — on note, pour les trajets
  // qui arrivent tôt dans la journée (avant 12h, heure de Paris), s'ils sont restés éligibles ou écartés
  // (et pour quelle raison), PUIS s'ils ont survécu au classement (rank()) ou ont été fusionnés/masqués
  // derrière un autre trajet. Ne modifie aucun comportement ni aucun tri ; lecture seule, taille bornée.
  try{
   const earlyCut=12*3600000; // 12h00 heure de Paris, approx. via composants ISO (suffisant pour ce diagnostic)
   const parisMinuteOfDay=iso=>{const t=Date.parse(iso||'');if(!Number.isFinite(t))return null;
    const q=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Paris',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(t)).map(x=>[x.type,x.value]));
    return Number(q.hour)*60+Number(q.minute);};
   const describe=j=>({departure:j.departure,arrival:j.arrival,source:j.source||(j.sources||[])[0]||'?',
    legs:(j.legs||[]).map(l=>l.kind+(l.line?':'+l.mode+' '+l.line:l.kind==='walk'?':'+Math.round(l.distanceMeters||0)+'m':'')).join(' > '),
    feasible:!!j.feasible,scheduled:!!j.scheduled,reasons:j.reasons||[]});
   const earlyAll=s.items.filter(j=>{const m=parisMinuteOfDay(j.arrival);return m!==null&&m<earlyCut/60000;});
   // 05/12/2026 (suite : un premier relevé réel est revenu `undefined` — ce bloc n'écrivait rien du tout quand
   // earlyAll était vide, ce qui masquait un signal important : si AUCUN trajet matinal n'apparaît même dans
   // s.items brut, le problème est en amont de ce fichier (le moteur SIBRA n'a jamais été interrogé/n'a jamais
   // répondu pour ce créneau), pas dans assess()/rank(). On écrit donc toujours une entrée, y compris à 0, pour
   // distinguer les deux cas depuis la console.
   const inEligible=new Set(eligible),inTooEarly=new Set(tooEarly);
   const survivedRank=new Set([...ranked.picks.map(p=>p.journey),...ranked.others]);
   const rows=earlyAll.map(j=>({...describe(j),
    bucket:inEligible.has(j)?'eligible':inTooEarly.has(j)?'tooEarly':'absent(dedup rank ou non reçu)',
    dansClassementFinal:survivedRank.has(j)}));
   const map=root.__cpHubEarlyDebug||(root.__cpHubEarlyDebug=new Map());
   map.set(label,{at:Date.now(),totalItems:s.items.length,sources:[...new Set(s.items.map(j=>j.source||(j.sources||[])[0]||'?'))],task:{from:s.task.from,to:s.task.to,latestArrival:s.task.latestArrival,windowStartMs:s.task.windowStartMs,windowEndMs:s.task.windowEndMs,marginMinutes:s.task.marginMinutes},count:rows.length,rows});
  }catch(_){/* diagnostic uniquement : ne doit jamais interrompre l'affichage normal */}
  // 28/11/2026 (demande Laurent : « il faudrait qu'il refasse une recherche spécifique » pour les boutons
  // avant/après, quand le créneau souhaité ne contient aucun trajet « normal ») : ces trajets existent déjà
  // dans s.items (déjà interrogés auprès des moteurs), seulement écartés par rank() pour une marche trop
  // longue ou une arrivée trop tôt — pas besoin d'une nouvelle requête réseau pour les retrouver. On calcule
  // ce pool relâché systématiquement (pas seulement quand il n'y a AUCUN trajet normal) pour que les boutons
  // avant/après (extraJourneysAtEdge, plus bas) puissent s'y replier ; v.alternatives et son déclenchement
  // (!ranked.total) restent inchangés, c'est un champ distinct, seulement consommé par ces boutons.
  const relaxedCandidates=tooEarly.filter(j=>
   !j.reasons.some(r=>r.startsWith('marche trop longue'))&&
   !j.reasons.includes('départ avant la fin de la mission précédente')&&
   !j.reasons.includes('départ avant la relance')&&
   !j.reasons.includes('trajet hors plage de jour ou date de mission')&&
   (j.slackMinutes===null||j.slackMinutes>=j.marginMinutes));
  const relaxedRank=rank(relaxedCandidates,s.task,true);
  const hiddenPool=[...relaxedRank.picks.map(p=>p.journey),...relaxedRank.others];
  // 06/12/2026 (Laurent : « afficher tous les trajets possibles qui arrivent avant l'heure de prise en
  // charge, sans les filtrer » — diagnostic réel sur Epagny→Annemasse : sur 124 trajets reçus, 122 étaient
  // écartés comme « marche trop longue » avec une vraie distance déjà calculée par assess(), pas une
  // estimation provisoire ; hiddenPool/relaxedCandidates les exclut explicitement, donc ils ne ressortaient
  // JAMAIS, même via les boutons avant/après) : pool dédié pour une recherche à échéance, qui ne retire
  // QUE les trajets réellement impossibles (annulé, horaires incohérents, hors fenêtre de circulation,
  // avant la fin de la mission précédente) — la marche, même jugée trop longue, reste visible avec sa
  // distance réelle pour que le convoyeur juge lui-même si elle est praticable. Consommé uniquement par
  // allBeforeDeadline() ; hiddenPool, beforeDeadlinePool et les boutons avant/après respectent tous le même filtre de marche.
  // 11/12/2026 (Laurent : cas Epagny → Cran-Gevrier, prise en charge unique à 09h00 sans fenêtre) :
  // windowKind==='arrival' n'est posé par app.js QUE lorsque la mission a une vraie fenêtre de prise en
  // charge (endIso>pickupDate, ex. 09h00–12h00, cf. commentaire ci-dessus pour le cas Annemasse). Une
  // mission à heure de prise en charge unique (le cas le plus courant) n'a pas de windowKind du tout, donc
  // beforeDeadlinePool restait vide et aucun trajet n'était jamais affiché sans filtre pour ces missions-là
  // — exactement la régression « seulement 6 propositions, trajet aberrant de 2h04 » du 11/12/2026. La
  // vraie condition est « cette recherche a une échéance d'arrivée », pas « cette échéance est une fenêtre » :
  // on se base directement sur task.latestArrival (présent dans les deux cas), et sur task.windowStartMs
  // seulement quand il existe (fenêtre), sinon sur l'échéance elle-même.
  // 11/12/2026 (Laurent : « Aller, Jonction ET Retour doivent fonctionner à 100% ») : la généralisation
  // précédente (même date, cf. commentaire ci-dessus) ne couvrait que les recherches à échéance d'arrivée
  // (Aller/Jonction) ; les recherches « au plus tôt » (Retour, windowKind==='departure' ou simple
  // earliestDeparture sans fenêtre) restaient bloquées sur l'ancien plafond à 6 cartes, avec exactement le
  // même risque de masquer des trajets réels écartés pour « marche trop longue » (distance réelle, pas
  // estimée). On couvre maintenant les deux sens : échéance d'arrivée (borne haute = deadlineBound) OU
  // départ au plus tôt (borne basse = earliestBound), selon ce que la tâche définit réellement.
  const deadlineBound=arrivalDeadline(s.task);
  const earliestBound=Number.isFinite(s.task.windowStartMs)&&s.task.windowKind==='departure'?
   s.task.windowStartMs:ms(s.task.earliestDeparture);
  const isArrivalSearch=s.task.windowKind!=='departure'&&Number.isFinite(deadlineBound);
  const isDepartureSearch=!isArrivalSearch&&Number.isFinite(earliestBound);
  const beforeDeadlinePool=isArrivalSearch||isDepartureSearch?
   s.items.filter(j=>!j.computing&&
    (isArrivalSearch?Number.isFinite(ms(j.arrival))&&ms(j.arrival)<=deadlineBound:Number.isFinite(ms(j.departure))&&ms(j.departure)>=earliestBound)&&
    (j.legs||[]).reduce((sum,l)=>sum+(l.kind==='walk'&&Number.isFinite(l.distanceMeters)?Math.max(0,l.distanceMeters):0),0)<=(Number.isFinite(s.task.walkMaxMeters)?s.task.walkMaxMeters:3000)&&
    !j.reasons.includes('départ avant la fin de la mission précédente')&&
    !j.reasons.includes('départ avant la relance')&&
    !j.reasons.includes('trajet hors plage de jour ou date de mission')&&
    !j.reasons.some(r=>/annulée|horaires incohérents/.test(r))):[];
  const latePool=Number.isFinite(ms(s.task.latestArrival))?tooEarly.filter(j=>
   Number.isFinite(ms(j.arrival))&&j.reasons.includes('arrivée après l’heure de mission')&&
   !j.reasons.some(r=>/départ avant|hors plage de jour|annulée|horaires incohérents/.test(r))):[];
  // 25/12/2026 (Laurent : « les transports nationaux, rien ne fonctionne » — Nice → Epagny : trains réels jusqu'à
  // Annecy le soir, sans bus ensuite) : un trajet écarté UNIQUEMENT pour sa marche ne doit pas laisser l'écran vide.
  // Gardé à part ; render() ne le montre que s'il n'y a rien d'autre.
  const walkOnlyRefusal=j=>!j.computing&&(j.legs||[]).some(l=>!isFoot(l))&&(j.reasons||[]).some(r=>r.startsWith('marche trop longue'))&&
   !(j.reasons||[]).some(r=>/départ avant|hors plage de jour|arrivée après|arrivée trop tôt|annulée|horaires incohérents|correspondance trop courte|marge insuffisante/.test(r));
  const longWalkRank=s.pending===0||includeFinalAlternatives?rank(s.items.filter(walkOnlyRefusal),s.task,true):null;
  const longWalkFallback=longWalkRank?[...new Set([...longWalkRank.picks.map(p=>p.journey),...longWalkRank.others])]
   .sort((a,b)=>ms(a.arrival)-ms(b.arrival)).slice(0,4):[];
  const alternativeCandidates=(includeFinalAlternatives||s.pending===0)&&!ranked.total?relaxedCandidates:[];
  const alternateRank=(includeFinalAlternatives||s.pending===0)&&!ranked.total?relaxedRank:rank([],s.task,true);
  const alternatives=[...alternateRank.picks.map(p=>p.journey),...alternateRank.others]
   .sort((a,b)=>a.slackMinutes-b.slackMinutes||a.walkMeters-b.walkMeters).slice(0,3);
  // 22/11/2026 (Laurent : « toujours pas de Y51 après 13h01 », quasi tous les trajets écartés comme « avant la fin
  // de la mission précédente » malgré une fenêtre earliestDeparture cohérente affichée) : le seul compteur ne
  // permettait pas de savoir SUR QUEL calcul ce rejet se basait réellement (horaire du véhicule lui-même, ou
  // horaire de la marche d'accès prépendue, parfois faussée par une distance de marche aberrante). On garde un
  // échantillon (source + horaire du véhicule + horaire retenu après marche) des trajets rejetés pour cette seule
  // raison, pour voir directement où l'écart se situe au lieu de deviner encore.
  const beforeList=tooEarly.filter(j=>j.reasons.includes('départ avant la fin de la mission précédente'));
  const beforeSamples=beforeList.slice(0,6).map(j=>{
   const vehicleLeg=(j.legs||[]).find(l=>l&&l.kind!=='walk');
   return (j.source||j.sources?.[0]||'?')+' : véhicule '+(vehicleLeg?.departure?new Date(vehicleLeg.departure).toLocaleTimeString('fr-FR',{timeZone:'Europe/Paris',hour:'2-digit',minute:'2-digit'}):'—')+
    ' → départ retenu (après marche) '+(j.departure?new Date(j.departure).toLocaleTimeString('fr-FR',{timeZone:'Europe/Paris',hour:'2-digit',minute:'2-digit'}):'—');
  });
  // 21/12/2026 (Laurent : Retour Échirolles→Epagny Metz-Tessy, 12 trajets réels écartés « hors plage de jour »,
  // mais « le bus arrive aujourd'hui pas demain » — donc pas un trajet traversant minuit comme imaginé d'abord) :
  // aucun détail n'était affiché pour ce motif (seul « avant la fin de la mission précédente » en avait un),
  // rendant le vrai motif du rejet impossible à vérifier à distance. Même principe que beforeSamples ci-dessus :
  // horaire du véhicule lui-même et jour calendaire de départ/arrivée retenus, pour voir si le trajet est
  // réellement un jour différent de celui de la mission (et lequel) plutôt que de deviner.
  const nightList=tooEarly.filter(j=>j.reasons.includes('trajet hors plage de jour ou date de mission'));
  const nightSamples=nightList.slice(0,6).map(j=>{
   const vehicleLeg=(j.legs||[]).find(l=>l&&l.kind!=='walk');
   const fmt=v=>v?new Date(v).toLocaleString('fr-FR',{timeZone:'Europe/Paris',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'—';
   return (j.source||j.sources?.[0]||'?')+' : véhicule '+fmt(vehicleLeg?.departure)+' → arrivée '+fmt(j.arrival);
  });
  // 21/12/2026 (Laurent : « je prends le BlaBlaCar de 13h15 », mais absent des résultats, et absent aussi des 3
  // échantillons « avant la fin de la mission précédente » déjà expliqués ci-dessus — seul « marche trop longue »
  // (3 trajets) n'a encore aucun détail) : même principe, avec la distance de marche réelle en cause, pour voir
  // si c'est bien ce motif qui écarte ce trajet précis et quelle distance a été calculée.
  const longWalkList=tooEarly.filter(j=>j.reasons.some(r=>r.startsWith('marche trop longue')));
  // 21/12/2026 (Laurent : impossible de savoir, sans le nom des lieux, si la marche trop longue
  // concerne le départ (domicile) ou l'arrivée (dépôt) — deux zones géographiques différentes, donc deux
  // réseaux locaux de substitution différents) : on ajoute from/to de la marche elle-même au diagnostic.
  const longWalkSamples=[...new Set(longWalkList.map(j=>{
   const vehicleLeg=(j.legs||[]).find(l=>l&&l.kind!=='walk');
   const walkLeg=(j.legs||[]).find(l=>l&&l.kind==='walk'&&finite(l.distanceMeters)&&l.distanceMeters>REGIONAL_WALK_THRESHOLD_M);
   const reason=(j.reasons||[]).find(r=>r.startsWith('marche trop longue'))||'';
   const fmt=v=>v?new Date(v).toLocaleTimeString('fr-FR',{timeZone:'Europe/Paris',hour:'2-digit',minute:'2-digit'}):'—';
   return (j.source||j.sources?.[0]||'?')+' : véhicule '+fmt(vehicleLeg?.departure)+' — '+reason+
    (walkLeg?' ('+(walkLeg.from||'?')+' → '+(walkLeg.to||'?')+')':'');
  }))].slice(0,6);
  // 21/12/2026 : pourquoi la substitution bus/tram local n'a pas remplacé la marche ci-dessus (porte
  // fermée par enabled(), ou aucune proposition du moteur régional ne passe le filtre) — cf. les deux
  // points de journalisation ajoutés dans trySubstituteLongWalk (missing[], préfixe 🚌).
  const busSubstitutionSamples=[...new Set(longWalkList.flatMap(j=>(j.missing||[]).filter(m=>typeof m==='string'&&m.startsWith('🚌'))))].slice(0,6);
  return {task:s.task,...ranked,alternatives,longWalkFallback,hiddenPool,latePool,beforeDeadlinePool,extraSession:s,extraCandidates:eligible,recalculateExtra:journey=>recalculateExtra(label,journey),searchExtra:(direction,boundary,visibleKeys,axis)=>searchExtra(label,direction,boundary,visibleKeys,axis),extraSearching:!!s.extraSearching,hidden:{tooEarly:tooEarly.length,before:beforeList.length,beforeSamples,early:tooEarly.filter(j=>j.reasons.some(r=>r.startsWith('arrivée trop tôt'))).length,longWalk:longWalkList.length,longWalkSamples,busSubstitutionSamples,night:nightList.length,nightSamples},pending:s.pending,percent,remainingMs,errors:{...s.errors},skipped:{...s.skipped},received:{...s.received},discarded:{...s.discarded},durationsMs:{...s.durationsMs},done:s.pending===0,
  // 20/11/2026 (demande Laurent) : pouvoir suggérer la trottinette électrique quand des trajets sont écartés
  // uniquement pour une marche trop longue — seulement si l'option n'est pas déjà activée dans les Réglages.
  scooterEnabled:!!(scooter&&scooter.enabled),
  pedestrianStats:router?.stats?.()||null,
  diag:(()=>{const c={};let noTimes=0;for(const j of s.items){if(j.durationMinutes===null||j.durationMinutes===undefined)noTimes++;for(const r of new Set([...(j.reasons||[]),...(j.missing||[])].map(r=>String(r).replace(/\d+/g,'N').slice(0,90))))c[r]=(c[r]||0)+1;}
   return {evaluated:s.items.length,noTimes,reasons:Object.entries(c).sort((x,y)=>y[1]-x[1]).slice(0,5)};})()};}
 async function add(label,source,journeys,deadline=Date.now()+enrichmentMs,returned=null){
  const boundedRouter=engine=>engine&&({route:(a,b)=>Date.now()>=deadline||controller.signal.aborted?
   Promise.resolve(null):until(engine.route(a,b),deadline,null)});
  const walking=boundedRouter(router),cycling=boundedRouter(scooterRouter);
  const nearby={enabled:anyLocalBus.enabled,run:task=>Date.now()>=deadline||controller.signal.aborted?
   Promise.resolve([]):anyLocalBus.run(task,deadline)};
  const s=state[label];if(!s||disposed)return;
  s.received[source]=(s.received[source]||0)+(Array.isArray(journeys)?journeys.length:0);
  const cancelled=x=>x&&(x.cancelled===true||x.canceled===true||/^(cancelled|canceled|annul)/i.test(String(x.status||'')));
  const usable=(Array.isArray(journeys)?journeys:[]).map(j=>renameEnds(j,s.task)).filter(j=>j&&!cancelled(j)&&Array.isArray(j.legs)&&j.legs.length&&
   !j.legs.some(l=>cancelled(l)||BOATS.test(l.mode+' '+(l.line||''))));
  // Point d'arrivée ou de départ approximatif (adresse trouvée seulement au niveau de la voie ou de la commune) : le test « marcher
  // directement serait aussi court » n'est pas fiable (l'écart de plusieurs km vient de l'approximation), on garde le trajet.
  let clean=usable.filter(j=>(s.task.approximateEndpoint||!walkDetour(j,s.task)||j.needsAccess)&&!excessiveDetour(j,s.task));
  // Cars depuis une gare routière éloignée : accès (TCL…) calculé par OTP2, 12 cars au plus par moteur (20/11/2026 :
  // 6 -> 12, demande de Laurent) ; sans accès calculé, le car reste signalé « accès non calculé ».
  if(clean.some(j=>j.needsAccess)){
   const withAccess=clean.filter(j=>j.needsAccess).sort((a,b)=>ms(a.departure||a.legs[0]?.departure)-ms(b.departure||b.legs[0]?.departure)).slice(0,12);
   const resolved=await Promise.all(withAccess.map(j=>until(accessFor(j,s.task,providers.otp,nearby,controller.signal),Math.min(deadline,Date.now()+(j.needsAccess.train?25000:5000)),
    {...j,needsAccess:undefined,missing:[...(j.missing||[]),'accès à la gare routière non calculé (délai dépassé)']})));
   clean=clean.filter(j=>!j.needsAccess).concat(resolved.filter(j=>!(j.missing||[]).some(t=>/accès à la gare (?!routière)/.test(t))));
  }
  if(clean.length!==usable.length)s.discarded[source]=(s.discarded[source]||0)+usable.length-clean.length;
  // 1) Doublon d'un trajet déjà traité (autre moteur) : on ajoute la source, sans recalculer les marches.
  // 2) Trajet déjà hors délai sur ses seuls horaires : affiché « non confirmé » sans dépenser de marche.
  // 3) Les autres (8 au plus, les plus utiles d'abord) reçoivent leurs marches et s'affichent dès qu'ils sont prêts.
  const toWalk=[],queuedBySignature=new Map(),queuedByTimeKey=new Map();
  const immediateRejection=s.task.afterMissedTransport?/départ avant|horaires incohérents|annulée/:
   /arrivée après|marge insuffisante|départ avant|horaires incohérents|annulée/;
  for(const j of clean){
   const key=signature(j),known=key&&(s.bySignature.get(key)||queuedBySignature.get(key));
   if(known){known.sources=[...new Set([...(known.sources||[known.source]),...(j.sources||[j.source])])];
    mergeRideDetails(known,j);
    if(returned){returned.add(known);if(key)returned.add(key);}
    continue;}
   // 06/12/2026 (Laurent : le TER arrivant à 08h10 à Annemasse reste absent après le correctif du jour même sur
   // l'entrelacement par combinaison de réseaux) : crossNetworkTripsChained() teste plusieurs couples d'arrêts
   // proches pour une même paire de réseaux (jusqu'à 28 paires), ce qui peut renvoyer plusieurs dizaines de
   // variantes quasi identiques d'UNE SEULE correspondance réelle — même ligne, même horaire à la minute près,
   // seuls les arrêts de montée/descente exacts diffèrent de quelques dizaines de mètres. signature() ne les
   // fusionne pas : elle compare aussi les coordonnées GPS exactes de chaque arrêt. Mesuré en direct : 56
   // candidats « Sibra Annecy → SNCF » pour seulement 13 horaires réellement distincts, dont 6 variantes pour
   // le seul horaire de 08h10 — à elles seules, ces 6 quasi-doublons épuisaient une part du budget de marches
   // qui aurait dû suffire à calculer UNE SEULE marche pour ce créneau ; les 5 marches en trop laissaient cet
   // horaire retomber sur « marches non calculées (quota de la fiche) » même après l'entrelacement par source.
   // On ne garde donc plus, par couple (combinaison de réseaux, horaire arrondi à 2 min), qu'UN seul candidat
   // pour la file d'attente des marches ; les variantes de stricts mêmes horaires sont fusionnées dans ce
   // représentant (mêmes sources ajoutées), sans lui faire perdre son tour ni consommer de budget pour elles.
   const dep=ms(j.legs[0]?.departure),arr=ms(j.legs[j.legs.length-1]?.arrival);
   const stopKey=JSON.stringify(j.legs.filter(l=>!isFoot(l)).map(l=>[l.gtfsRaw?.tripId||l.line,l.gtfsRaw?.from||l.from,l.gtfsRaw?.to||l.to,l.fromPoint?.lat,l.fromPoint?.lon,l.toPoint?.lat,l.toPoint?.lon]));
   const timeKey=Number.isFinite(dep)&&Number.isFinite(arr)?(j.source||'')+'|'+Math.round(dep/120000)+'|'+Math.round(arr/120000)+'|'+stopKey:null;
   const sameTime=timeKey&&queuedByTimeKey.get(timeKey);
   if(sameTime){
    sameTime.j.sources=[...new Set([...(sameTime.j.sources||[sameTime.j.source]),...(j.sources||[j.source])])];
    mergeRideDetails(sameTime.j,j);
    continue;
   }
   const quick=assess(j,s.task,fareFor);
   if(quick.reasons.some(r=>immediateRejection.test(r))){
    if(key)s.bySignature.set(key,quick);s.items.push(quick);if(returned){returned.add(quick);if(key)returned.add(key);}continue;
   }
   if(key)queuedBySignature.set(key,j);
   const entry={j,key,quick};
   if(timeKey)queuedByTimeKey.set(timeKey,entry);
   toWalk.push(entry);
  }
  const isReturn=Number.isFinite(ms(s.task.earliestDeparture))&&!Number.isFinite(ms(s.task.latestArrival));
  // Priorité : prix connu d'abord (moins cher en tête), puis le plus utile (retour : départ le plus tôt ; aller : avance la plus juste).
  const pk=q=>q.price.status==='verified'||q.price.status==='free'?priceSortKey(q.price):Infinity;
  // Le budget de marches est partagé entre les moteurs. Sans priorité dédiée,
  // les premiers TER/bus locaux consomment les huit couples de points et les
  // cars longue distance restent indéfiniment « marches non calculées ».
  const coachPriority=t=>/(?:flixbus|blablacar\s*(?:bus|coach)|blablacarbus|ouibus)/i.test(
   [t.j.source,...(t.j.sources||[]),...(t.j.legs||[]).map(l=>l.provider||'')].join(' '))?0:1;
  toWalk.sort((a,b)=>coachPriority(a)-coachPriority(b)||
   (isReturn?ms(a.quick.departure)-ms(b.quick.departure):Math.abs((a.quick.slackMinutes??0)-(a.quick.marginMinutes||0))-Math.abs((b.quick.slackMinutes??0)-(b.quick.marginMinutes||0)))||
   (pk(a.quick)===pk(b.quick)?0:pk(a.quick)-pk(b.quick))||a.quick.durationMinutes-b.quick.durationMinutes);
  // 06/12/2026 (Laurent : « le TER qui arrive à 08h10 à Annemasse disparaît au rafraîchissement, enlever des
  // filtres pour que tous les trajets s'affichent ») : un seul appel « Correspondances entre réseaux (GTFS) »
  // peut renvoyer des dizaines de variantes quasi identiques d'une MÊME combinaison de réseaux (ex. Sibra Annecy
  // → SNCF, un départ toutes les 5-10 min toute la matinée), qui arrivent près de l'heure limite et sont donc
  // classées en tête par la priorité « avance la plus juste » ci-dessus. À elles seules, avant tri par
  // correspondance, elles épuisaient tout le budget de marches (8 à 24 couples) AVANT que les combinaisons plus
  // rares mais tout aussi valables (ex. … → TAC Annemasse, qui arrivent bien plus tôt donc classées après) n'en
  // reçoivent la moindre — d'où leur disparition, non déterministe selon l'ordre d'arrivée des réponses réseau.
  // On intercale maintenant les candidats par combinaison distincte (round-robin sur `source`, qui identifie la
  // chaîne de réseaux empruntée) avant d'appliquer le budget : l'ordre de priorité déjà calculé reste respecté
  // À L'INTÉRIEUR de chaque combinaison, mais aucune combinaison surreprésentée ne peut plus, à elle seule,
  // priver toutes les autres de leurs marches.
  {
   const bySource=new Map();
   for(const t of toWalk){const k=t.j.source||'';if(!bySource.has(k))bySource.set(k,[]);bySource.get(k).push(t);}
   // 06/12/2026 (Laurent : le TER arrivant à 08h10 à Annemasse reste absent après l'entrelacement par
   // combinaison de réseaux ci-dessus — mesuré en direct : une SEULE combinaison, « Sibra Annecy → SNCF »,
   // couvre déjà 13 horaires d'arrivée distincts via jusqu'à 48 bus d'apport différents vers le même train, et
   // le tri de priorité juste au-dessus classe TOUJOURS en tête les horaires arrivant tout juste à temps (écart
   // minimal à la marge requise) — jamais les horaires très en avance comme 08h10 pour une prise en charge à
   // 09h00, quel que soit le nombre de rafraîchissements) : au sein d'une même combinaison de réseaux, on
   // diversifie maintenant D'ABORD par horaire d'arrivée distinct (arrondi à 5 min) avant d'y réappliquer
   // l'ordre de priorité — le premier candidat de CHAQUE horaire passe avant le second candidat de n'importe
   // quel horaire, pour que le budget serve à couvrir toute la plage horaire plutôt qu'à affiner un seul
   // créneau déjà représenté plusieurs fois.
   for(const [k,list] of bySource){
    const byTime=new Map();
    for(const t of list){
     const arr=ms(t.quick.arrival);
     const timeKey=Number.isFinite(arr)?Math.round(arr/300000):'?';
     if(!byTime.has(timeKey))byTime.set(timeKey,[]);
     byTime.get(timeKey).push(t);
    }
    const timeGroups=[...byTime.values()];
    const diversified=[];
    for(let i=0;timeGroups.some(g=>i<g.length);i++)for(const g of timeGroups)if(i<g.length)diversified.push(g[i]);
    bySource.set(k,diversified);
   }
   const groups=[...bySource.values()];
   const interleaved=[];
   for(let i=0;groups.some(g=>i<g.length);i++)for(const g of groups)if(i<g.length)interleaved.push(g[i]);
   toWalk.length=0;toWalk.push(...interleaved);
  }
  // Affichage immédiat : chaque trajet apparaît tout de suite, « marches en cours de calcul », puis est remplacé.
  const pendingCard=new Map();
  for(const t of toWalk){
   const p=assess({...t.j,missing:[...(t.j.missing||[]),'marches en cours de calcul']},s.task,fareFor);p.computing=true;
   pendingCard.set(t,p);s.items.push(p);if(t.key)s.bySignature.set(t.key,p);if(returned){returned.add(p);if(t.key)returned.add(t.key);}
  }
  emit(label);
  const replace=(t,a)=>{const old=pendingCard.get(t);const i=s.items.indexOf(old);
   if(old){
    a.sources=[...new Set([...(a.sources||[]),...(old.sources||[])])];
    mergeRideDetails(a,old);
   }
   if(i>=0)s.items[i]=a;else s.items.push(a);if(t.key)s.bySignature.set(t.key,a);if(returned){returned.delete(old);returned.add(a);}};
  const walkBatch=batch=>Promise.all(batch.map(t=>completeWalks(t.j,s.task,walking,{enabled:!!(scooter&&scooter.enabled&&cycling),router:cycling,maxKm:scooter&&scooter.maxKm,speedKmh:scooter&&scooter.speedKmh},nearby).then(x=>{
   if(disposed)return;replace(t,assess(x,s.task,fareFor));emit(label);
  }).catch(()=>{
   // Ne pas laisser une carte bloquée sur « marches en cours de calcul »
   // lorsqu'un fournisseur piéton échoue ou dépasse son délai.
   if(disposed)return;
   replace(t,assess({...t.j,missing:[...(t.j.missing||[]),'marche non calculée (erreur du moteur piéton)']},s.task,fareFor));
   emit(label);
  })));
  // Quota compté en couples de points réellement à calculer, pas en trajets : les départs successifs d'une même
  // ligne partagent leurs arrêts, donc leurs marches (cache). Avant le 14/11/2026 seuls 8 à 16 trajets par moteur
  // recevaient leurs marches, même quand tous utilisaient les deux mêmes arrêts (diagnostic réel : 53,7 % des
  // trajets évalués, pour seulement 155 requêtes piétonnes sur 23 axes).
  const seen=s.walkPairs,select=(list,budget)=>{const take=[],rest=[];
   for(const t of list){const fresh=walkPairs(t.j,s.task).filter(k=>!seen.has(k));
    if(fresh.length<=budget){budget-=fresh.length;fresh.forEach(k=>seen.add(k));take.push(t);}else rest.push(t);}
   return [take,rest];};
  // Réserver un petit budget par compagnie de cars : les autres moteurs
  // arrivent en parallèle et peuvent avoir déjà consommé le quota commun.
  // Un budget local ne doit pas dépendre de l'ordre des réponses réseau.
  const coachSource=/(?:flixbus|blablacar\s*(?:bus|coach)|blablacarbus|ouibus)/i.test(source);
  const coachKey=coachSource?(/flixbus/i.test(source)?'flixbus':'blablacarBus'):null;
  // Les compteurs sont communs à toute la section, même quand plusieurs fournisseurs
  // répondent en parallèle. Un couple déjà réservé peut être réutilisé gratuitement.
  const selectWithinBudget=(list,limit)=>{
   const used=coachKey?s.coachWalkPairs[coachKey]:s.regularWalkPairs;
   const before=s.walkPairs.size;
   const selected=select(list,Math.max(0,limit-used));
   const added=s.walkPairs.size-before;
   if(coachKey)s.coachWalkPairs[coachKey]+=added;
   else s.regularWalkPairs+=added;
   return selected;
  };
  // Reserve a separate bounded pool for regional rail chains, even if another provider answered first.
  const rail=t=>(t.j.legs||[]).some(l=>!isFoot(l)&&(l.mode==='Train'||/\b(?:TER|LEX|SNCF)\b/i.test([l.provider,l.line,l.gtfsRaw?.network].join(' '))));
  const railCandidates=coachSource?[]:toWalk.filter(rail);
  const railBatch=[];
  if(railCandidates.length){const before=s.walkPairs.size;const [selected]=select(railCandidates,Math.max(0,16-(s.railWalkPairs||0)));s.railWalkPairs=(s.railWalkPairs||0)+s.walkPairs.size-before;railBatch.push(...selected);}
  await walkBatch(railBatch);
  const railDone=new Set(railBatch);
  let [batch,rest]=selectWithinBudget(toWalk.filter(t=>!railDone.has(t)),coachSource?4:8);
  await walkBatch(batch);
  if(!disposed&&rest.length){
   [batch,rest]=selectWithinBudget(rest,coachSource?8:16);
   await walkBatch(batch);
  }
  // Complete remaining candidates in bounded batches instead of leaving them permanently unmeasured.
  // The shared pedestrian router/cache still enforces its own request and timeout limits.
  // 12/12/2026 (Laurent : « tu dois trouver la solution pour que tous les moteurs fonctionnent
  // normalement » — OpenTripPlanner et Correspondances entre réseaux restaient en échec à ~124 s
  // alors que leurs propres délais (70 s, 90 s) sont bien plus courts et sans rapport entre eux) :
  // ce `rest` n'a AUCUN plafond — avec les 733 réseaux locaux d'Escargot (14 moteurs consultés par
  // recherche désormais, contre ~9-10 avant), chaque moteur qui réussit peut y déverser des dizaines
  // de couples de marche restants, tous servis par LE MÊME routeur piéton partagé, cadencé à une
  // requête/1,1 s (quota prioritaire déjà épuisé juste au-dessus). Comme ce `await` faisait partie de
  // la chaîne de promesses de CE moteur (bounded.then(js=>add(...))), tant que ce rattrapage tournait,
  // la boucle d'évènements restait occupée à enchaîner des centaines de cycles setTimeout/emit (un
  // rendu après CHAQUE marche) — assez pour retarder de façon mesurable le déclenchement d'un
  // minuteur sans rapport (celui d'OTP2 ou de Correspondances), les deux retombant alors au même
  // instant une fois le fil libéré. Le rattrapage reste utile (aucun trajet ne doit rester bloqué sur
  // « marches en cours de calcul ») mais n'a plus besoin de retenir CE moteur-ci pour autant : on le
  // détache de la chaîne awaited de add() (fire-and-forget, toujours protégé par `disposed`), pour que
  // add() — et donc le minuteur du moteur suivant — se libère dès le lot budgété traité.
  //
  // 12/12/2026, suite (Laurent : « la page Google Chrome bloque » — fil principal bloqué environ 8 s
  // d'un coup, mesuré en direct avec un PerformanceObserver('longtask') pendant une recherche réelle) :
  // détacher ce rattrapage de add() le sortait aussi de s.pending, qui ne retombe à 0 (« recherche
  // terminée ») que grâce au compteur pending/pending-- de CHAQUE moteur. emit() (plus bas) laisse
  // passer un rendu complet et IMMÉDIAT, sans le throttle de 350 ms, dès que s.pending atteint 0 — or
  // avec ce rattrapage détaché mais non compté dans pending, s.pending retombait à 0 pendant que
  // PLUSIEURS rattrapages (un par moteur qui réussit) continuaient à tourner en parallèle, chacun
  // appelant emit() à CHAQUE marche terminée (walkBatch) sans plus aucun throttle : exactement la
  // rafale de rendus complets qui bloquait le fil. Même principe que finishVisibleWalks ci-dessus
  // (s.pending++ / s.pending-- autour d'un rattrapage détaché) : tant que celui-ci tourne, la recherche
  // n'est pas vraiment « terminée » pour emit(), qui garde son throttle normal. Uniquement quand il y a
  // réellement un rattrapage à faire (rest non vide) : sinon (aucun trajet restant à marcher pour CE
  // moteur), on garde le comportement d'origine — un simple emit(), sans toucher pending/total — pour ne
  // pas fausser le pourcentage affiché ni retarder d'un cran la fin « recherche terminée » pour rien.
  if(!rest.length){if(!disposed)emit(label);return;}
  s.pending++;s.total=(s.total||0)+1;
  (async()=>{
   for(let offset=0;offset<rest.length&&!disposed;offset+=4){
    await walkBatch(rest.slice(offset,offset+4));
   }
  })().catch(()=>{}).finally(()=>{
   if(disposed)return;
   s.pending--;emit(label);
  });
 }
 // Jours non affichés (task.lazy) : leurs recherches ne démarrent qu'à l'ouverture de l'onglet (start(label)), pour ne pas saturer le téléphone.
 const lazy={};
 const launch=task=>{
  const label=task.label;
  // 22/11/2026 : vide le diagnostic « départs retenus » de CE label avant de relancer sa recherche, pour qu'il
  // ne mélange plus les horaires d'une recherche précédente (autre heure, autre jour) avec celle en cours —
  // voir le commentaire détaillé sur dbgKey plus haut dans ce fichier.
  try{if(r.__cpGtfsDebug)for(const k of [...r.__cpGtfsDebug.keys()])if(k.startsWith(label+'|'))r.__cpGtfsDebug.delete(k);}catch(_){}
  if(!pt(task.from)||!pt(task.to)){state[label].errors.adresses='adresse GPS manquante';emit(label);return;}
  // La relance recherche les futurs départs, même quand la marge de la mission est déjà dépassée.
  const searchTask=task.afterMissedTransport?{...task,latestArrival:undefined,windowKind:undefined,windowStartMs:undefined,windowEndMs:undefined}:task;
  if(!queryWindow(searchTask)){
   state[label].errors.horaires='créneau impossible : livraison trop tardive pour arriver avec la marge requise, ou horaires absents';
   emit(label);return;
  }
  // Fenêtre d'arrivée large (ex. 08:00–19:00) : une seule recherche « arriver avant 19:00 » ne renvoie que les trajets de l'après-midi.
  // Une seconde recherche « arriver avant l'ouverture » (08:00) ramène les trajets du matin ; les deux se complètent dans la même liste.
  // 06/12/2026 (Laurent, mission Hiflow Annemasse → Albertville : « le car ter qui arrive à 08h10 à Annemasse,
  // celui que je vais prendre », absent malgré tous les correctifs de crossNetworkTripsChained) : le seuil de
  // 3h ci-dessous (écart entre l'ouverture de la fenêtre et l'heure limite) n'était qu'une approximation de
  // « fenêtre large » pour déclencher cette seconde recherche « avant l'ouverture » — ici l'écart réel n'était
  // que d'environ 2h36 (ouverture 09:00, limite ~11:36), sous le seuil, donc cette recherche matinale n'était
  // JAMAIS lancée : le TER arrivant à 08:10 (avant l'ouverture à 09:00) ne pouvait structurellement jamais
  // apparaître, quel que soit par ailleurs le rayon ou les correspondances acceptées. Arriver avant l'ouverture
  // puis attendre est un choix parfaitement normal (confirmé explicitement par l'utilisateur), pas un cas limite
  // à ne traiter que pour les fenêtres larges : on ne restreint donc plus ce déclenchement à un écart minimal
  // arbitraire — toute fenêtre d'arrivée a droit à cette recherche complémentaire, son coût n'étant qu'un appel
  // de recherche asynchrone supplémentaire (déjà budgété comme les autres variantes ci-dessous).
  const variants=[searchTask];
  if(searchTask.windowKind==='arrival'&&Number.isFinite(task.windowStartMs)&&Number.isFinite(ms(task.latestArrival))&&ms(task.latestArrival)>task.windowStartMs){
   const open=parisDayParts(new Date(task.windowStartMs).toISOString());
   if(open&&open.minute>=375)variants.push({...task,latestArrival:new Date(task.windowStartMs).toISOString(),windowKind:undefined,windowStartMs:undefined,windowEndMs:undefined,_avantOuverture:true});
  }
  // Une recherche ne renvoie que les 5 à 10 trajets les plus proches de son heure : pour une fenêtre large, on ajoute des recherches
  // en milieu de journée (départs à 12:45 et 14:30, ou arrivées avant 12:30 et 15:00) afin que le début d'après-midi ne soit pas absent.
  if((searchTask.windowKind==='departure'||searchTask.windowKind==='arrival')&&Number.isFinite(task.windowStartMs)&&Number.isFinite(task.windowEndMs)){
   const startP=parisDayParts(new Date(task.windowStartMs).toISOString());
   if(startP)for(const minute of task.windowKind==='departure'?[765,870]:[750,900]){
    const at=task.windowStartMs+(minute-startP.minute)*60000;
    if(at<=task.windowStartMs+30*60000||at>=task.windowEndMs-30*60000)continue;
    const iso=new Date(at).toISOString();
    variants.push(task.windowKind==='departure'?{...task,earliestDeparture:iso,windowKind:undefined,windowStartMs:undefined,windowEndMs:undefined,_milieuJournee:true}
     :{...task,latestArrival:iso,windowKind:undefined,windowStartMs:undefined,windowEndMs:undefined,_milieuJournee:true});
   }
  }
  // 23/11/2026 (Laurent : pourcentage + temps restant dans le badge « Recherche en cours ») : total = nombre
  // de recherches asynchrones réellement lancées pour ce label (connu en entier à la fin de cette boucle
  // synchrone, donc stable), jamais décrémenté ; pending (déjà existant) baisse à chaque fin. deadlines garde,
  // pour chaque moteur encore en attente, l'instant où son propre délai expirera au plus tard (limitMs) — le
  // temps restant affiché est le plus grand de ces instants moins maintenant : une vraie borne supérieure
  // garantie par les timeouts déjà en place, pas une estimation inventée.
  // 23/11/2026 (Laurent : « 4 ou 5 minutes », bien au-delà du budget de 150 s d'un seul appel) : les variantes
  // d'heure ci-dessus existent pour des moteurs qui ne renvoient que les 5 à 10 trajets les plus proches d'un
  // instant donné (OTP2, TripGo…) — répéter l'appel avec une heure cible différente permet de couvrir toute la
  // journée. Correspondances entre réseaux et SNCF/FlixBus/BlaBlaCar Bus (GTFS) n'ont pas cette limite : ils
  // parcourent déjà TOUTE la fenêtre donnée en un seul appel (crossNetworkTrips/loadAndSearch, avec leur propre
  // logique de bornage — voir scanWindow dans local_correspondances). Les relancer pour chaque variante
  // d'heure ne trouve rien de plus, mais pouvait multiplier par jusqu'à 4 (ici) le nombre d'appels aux moteurs
  // les plus lourds de toute la recherche, tous sérialisés sur le même worker partagé (mono-thread) — exactement
  // la cause d'un total de plusieurs minutes même après le correctif du budget par appel (90 s → 150 s).
  const directDeadline=Date.now()+directWalkMs;
  const refusMarche={};
  const directRoutes=[walkOnly(task,router,walkMaxKm,refusMarche)];
  if(scooter&&scooter.enabled&&scooterRouter)
   directRoutes.push(scooterOnly(task,scooterRouter,{maxKm:scooter.maxKm,speedKmh:scooter.speedKmh}));
  const s=state[label];
  s.pending+=directRoutes.length;
  s.total=(s.total||0)+directRoutes.length;
  (s.deadlines||=[]).push(directDeadline);
  let remainingDirect=directRoutes.length;
  for(const [index,route] of directRoutes.entries()){
   const mode=index===0?'Marche directe':'Trottinette directe';
   const expired=Symbol('direct-timeout');
   until(route,directDeadline,expired).then(journey=>{
    if(disposed)return;
    if(journey===expired)s.errors[mode]='délai de calcul dépassé';
    else if(journey)s.items.push(assess(journey,task,fareFor));
    else if(index===0&&meters(pt(task.from),pt(task.to))<=walkMaxKm*1000)s.errors[mode]=refusMarche.texte||'aucun itinéraire piéton confirmé';
   }).catch(e=>{if(!disposed)s.errors[mode]=String(e?.message||e).slice(0,140);}).finally(()=>{
    if(disposed)return;
    s.pending--;
    if(--remainingDirect===0){
     const index=s.deadlines.indexOf(directDeadline);
     if(index>=0)s.deadlines.splice(index,1);
    }
    emit(label);
   });
  }
  const heavyOncePerLabel=key=>key==='local_correspondances'||key==='moteur'||key.startsWith('national_');
  // 23/12/2026 (Laurent : « je ne veux plus cliquer deux fois de suite sur rechercher. Tu dois trouver un
  // moyen de relancer immédiatement en arrière-plan les moteurs qui ne répondent pas tout de suite ») :
  // jusqu'ici, un moteur en « délai fournisseur dépassé » restait en échec jusqu'à ce que l'utilisateur
  // rouvre/actualise la fiche (ce qui relance TOUS les moteurs, y compris ceux ayant déjà répondu). attempt()
  // isole un seul essai moteur (extrait tel quel de l'ancienne boucle) pour pouvoir le rejouer UNE fois,
  // automatiquement, uniquement quand l'échec est CE timeout précis — jamais sur une réponse métier légitime
  // (« non applicable », 0 proposition, erreur réseau explicite du moteur) ni sur une recherche annulée
  // (panneau fermé/disposé). `retry` ne recompte pas `total` (le dénominateur de « Moteurs consultés » et le
  // pourcentage affiché restent stables), mais incrémente bien `pending` le temps de l'essai supplémentaire,
  // donc le badge « recherche en cours » affiché reflète cette tentative en arrière-plan sans action requise.
  const retried=new Set();
  const attempt=(variant,key,p,retry)=>{
   state[label].pending++;
   // Délai borné par moteur (idée reprise du module ChatGPT transport_mission_search.js).
   const providerTimeout=typeof p.timeoutMs==='function'?p.timeoutMs(variant):p.timeoutMs;
   const limitMs=Number.isFinite(providerTimeout)&&providerTimeout>0?Math.min(maxProviderMs,providerTimeout):Math.min(maxProviderMs,timeoutMs);
   const deadline=Date.now()+limitMs;(state[label].deadlines=state[label].deadlines||[]).push(deadline);
   const request=new AbortController();
   const abort=()=>request.abort();
   requests.add(request);
   let requestTimer,onAbort;
   // 23/11/2026 (Laurent : « cherche encore, optimise ») : pour distinguer enfin téléchargement/calcul lents
   // d'un simple appel réellement bloqué, le temps RÉEL de chaque moteur (succès ou échec) est désormais mesuré
   // et affiché dans « Détail par moteur » — plus besoin de deviner où va le temps à la prochaine remontée.
   const startedAt=Date.now();
   const timeoutMessage='délai fournisseur dépassé ('+Math.round(limitMs/1000)+' s)';
   const bounded=new Promise((resolve,reject)=>{
    onAbort=()=>reject(new Error('recherche annulée'));
    request.signal.addEventListener('abort',onAbort,{once:true});
    requestTimer=setTimeout(()=>{reject(new Error(timeoutMessage));abort();},limitMs);
    Promise.resolve().then(()=>p.run(variant,request.signal)).then(resolve,reject);
   }).finally(()=>{clearTimeout(requestTimer);request.signal.removeEventListener('abort',onAbort);requests.delete(request);});
   let activeDeadline=deadline;
   bounded.then(js=>{
    const idx=state[label].deadlines.indexOf(activeDeadline);
    activeDeadline=Date.now()+enrichmentMs;
    if(idx>=0)state[label].deadlines[idx]=activeDeadline;
    return add(label,p.name,js,activeDeadline);
   }).catch(e=>{
    if(disposed)return;
    const message=String(e&&e.message||e).slice(0,140);
    const retryKey=key+'|'+JSON.stringify(variant);
    if(!retry&&message===timeoutMessage&&!retried.has(retryKey)){
     retried.add(retryKey);
     // Relancé tel quel en arrière-plan, sans attendre une action de l'utilisateur ; state[label].errors
     // n'est posé qu'après cette tentative automatique, pour ne jamais afficher un échec que le moteur a en
     // fait résolu seul entre-temps.
     attempt(variant,key,p,true);
     return;
    }
    state[label].errors[p.name]=message;
   }).finally(()=>{if(disposed)return;state[label].pending--;
    (state[label].durationsMs=state[label].durationsMs||{})[p.name]=Date.now()-startedAt;
    const idx=state[label].deadlines.indexOf(activeDeadline);if(idx>=0)state[label].deadlines.splice(idx,1);emit(label);});
  };
  for(const variant of variants)for(const [key,p] of Object.entries(providers)){
   if(variant!==searchTask&&heavyOncePerLabel(key))continue;
   let ok=false;try{ok=p.enabled(variant)&&!!queryWindow(variant);}catch(_){}
   if(!ok){if(variant===searchTask)state[label].skipped[p.name]=p.disabledReason||'non applicable';continue;}
   state[label].total=(state[label].total||0)+1;
   attempt(variant,key,p,false);
  }
  emit(label);
 };
 for(const task of tasks){
  const label=task.label;state[label]={task,items:[],pending:0,errors:{},skipped:{},received:{},discarded:{},bySignature:new Map(),byTimeKey:new Map(),walkPairs:new Set(),regularWalkPairs:0,coachWalkPairs:{flixbus:0,blablacarBus:0}};
  if(task.extraOnly)continue;
  if(task.lazy){state[label].pending=1;lazy[label]=()=>{state[label].pending--;launch(task);};continue;}
  launch(task);
 }
 return {start:label=>{const f=lazy[label];if(f){delete lazy[label];if(!disposed)f();}},ingest:(label,source,journeys)=>add(label,source,journeys),view,
  dispose:()=>{if(disposed)return;disposed=true;controller.abort();requests.forEach(request=>request.abort());Object.values(timers).forEach(clearTimeout);providers.dispose?.();router?.dispose?.();scooterRouter?.dispose?.();},signal:controller.signal};
}

/* ---------- Affichage (cartes Android) ---------- */
function dayText(v){const t=ms(v);return Number.isFinite(t)?new Intl.DateTimeFormat('fr-FR',{weekday:'long',day:'numeric',month:'long',timeZone:'Europe/Paris'}).format(new Date(t)):'?';}
// Trois boutons pour la portion trop longue à pied. Aucun prix ni durée de taxi ou de VTC n'est inventé.
function choixRelais(doc,l){
 const bloc=el(doc,'div','cp-hub-relais'),info=el(doc,'p','cp-hub-note','Choisis un moyen pour cette portion.'),barre=el(doc,'div','cp-hub-relais-choix'),boutons=[];
 const voiture=nom=>nom+' : durée et prix à confirmer. Arrivée nécessaire à « '+(l.to||'?')+' » au plus tard à '+clock(l.arrival)+', départ possible dès '+clock(l.departure)+'.';
 for(const [titre,texte] of [['🛴 Trottinette','Trottinette : '+clock(l.departure)+' → '+clock(l.arrival)+' (estimation à 15 km/h), gratuit.'],['🚕 Taxi',voiture('Taxi')],['📱 VTC',voiture('VTC')]]){
  const b=el(doc,'button','cp-hub-relais-bouton',titre);b.type='button';b.setAttribute('aria-pressed','false');
  b.onclick=()=>{for(const x of boutons)x.setAttribute('aria-pressed',String(x===b));info.textContent=texte;};
  boutons.push(b);barre.appendChild(b);
 }
 bloc.appendChild(barre);bloc.appendChild(info);return bloc;
}
function clock(v){const t=ms(v);return Number.isFinite(t)?new Intl.DateTimeFormat('fr-FR',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Paris'}).format(new Date(t)):'?';}
function durationText(min){min=Math.round(min);return min>=60?Math.floor(min/60)+' h '+String(min%60).padStart(2,'0')+' min':min+' min';}
function signedDurationText(min){return min<0?'-'+durationText(Math.abs(min)):durationText(min);}
const ICON={Relais:'🚕',Marche:'🚶',Trottinette:'🛴',Train:'🚆',Bus:'🚌',Car:'🚍',Tram:'🚊',Métro:'🚇',Funiculaire:'🚡',Transport:'🚏'};
function el(doc,tag,cls,text){const e=doc.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e;}
// 29/12/2026 (Laurent : le 5 janvier le car annoncé à l'aéroport n'y était pas vendu) : le fichier FlixBus ne
// dit pas quels arrêts sont réellement en vente un jour donné ; on le signale, avec la recherche FlixBus du jour.
const flixbusCities=new Map();
function flixbusCityId(name,point){
 const query=String(name||'').replace(/\(.*?\)/g,' ').replace(/\bairport\b/i,' ').replace(/\s+/g,' ').trim();
 if(!query||!point||typeof root.fetch!=='function')return Promise.resolve(null);
 const key=query+'|'+point.lat.toFixed(3)+','+point.lon.toFixed(3);
 if(!flixbusCities.has(key))flixbusCities.set(key,root.fetch('https://global.api.flixbus.com/search/autocomplete/cities?lang=fr&country=fr&q='+encodeURIComponent(query))
  .then(response=>response.ok?response.json():[])
  .then(list=>{
   // La ville FlixBus la plus proche de l'arrêt (l'aéroport est une « ville » distincte de Lyon).
   const near=(Array.isArray(list)?list:[]).map(c=>({id:c.id,name:c.name,d:meters(point,pt(c.location))})).filter(c=>c.id&&c.d<=15000&&!/train station/i.test(String(c.name||''))).sort((a,b)=>a.d-b.d)[0];
   return near?near.id:null;
  }).catch(()=>{flixbusCities.delete(key);return null;}));
 return flixbusCities.get(key);
}
function flixbusSearchUrl(fromId,toId,day){
 return 'https://shop.flixbus.fr/search?departureCity='+encodeURIComponent(fromId)+'&arrivalCity='+encodeURIComponent(toId)+
  '&rideDate='+day.split('-').reverse().join('.')+'&adult=1&_locale=fr';
}
// 30/12/2026 (Laurent : « récupérer aussi le prix des FlixBus ») : prix en vente relevé sur le service de recherche
// de flixbus.fr, pour le départ exact du trajet (même heure à 2 min près, arrivée à 10 min près). Jamais estimé.
const flixbusPrices=new Map();
function flixbusTrip(data,l){
 const dep=Date.parse(l.departure),arr=Date.parse(l.arrival);
 for(const t of (data&&data.trips)||[])for(const r of Object.values(t.results||{})){
  if(Math.abs(Date.parse(r.departure&&r.departure.date)-dep)>120000||Math.abs(Date.parse(r.arrival&&r.arrival.date)-arr)>600000)continue;
  const price=Number(r.price&&(r.price.total_with_platform_fee||r.price.total));
  if(r.status!=='available')return {full:true};
  if(price>0)return {price};
 }
 return null;
}
function flixbusSearch(fromId,toId,day){
 const key=[fromId,toId,day].join('|'),seen=flixbusPrices.get(key);
 if(seen&&Date.now()-seen.at<600000)return seen.data;
 const data=root.fetch('https://global.api.flixbus.com/search/service/v4/search?from_city_id='+encodeURIComponent(fromId)+'&to_city_id='+encodeURIComponent(toId)+
  '&departure_date='+day.split('-').reverse().join('.')+'&products=%7B%22adult%22%3A1%7D&currency=EUR&locale=fr&search_by=cities&include_after_midnight_rides=1')
  .then(response=>{if(!response.ok)throw new Error('FlixBus '+response.status);return response.json();});
 flixbusPrices.set(key,{at:Date.now(),data});data.catch(()=>flixbusPrices.delete(key));
 return data;
}
// 30/12/2026 (Laurent, carte illico LIBERTÉ) : prix TER lu dans le comparateur officiel de la Région, via le
// serveur. Une correspondance TER → TER est un seul billet : on demande le prix de bout en bout.
const terPrices=new Map();
// Un TER n'est retenu que s'il est identifié comme tel (identifiant officiel SNCF ou mention TER) : les lignes des
// horaires embarqués ne portent qu'un code (« C4 », « 807A »), un TGV ne doit jamais recevoir un prix TER.
function isTerLeg(l){
 if(l.mode!=='Train'&&l.mode!=='Car')return false;
 // Le nom du flux national « SNCF (TER, TGV) » ne désigne pas le train : on l'ignore.
 const txt=String(l.line||'')+' '+String(l.provider||'').replace(/\(TER, TGV\)/i,''),id=String(l.tripId||l.sncfTripId||'');
 if(/TGV|INOUI|OUIGO|Intercit|Lyria|L[ée]man|CFF|SBB|\bTPG\b/i.test(txt)||/_[A-Z]:(OUI|OGO|IC|ICN|LYR|ICE|TRN|NAV):/.test(id))return false;
 // 30/12/2026 (Laurent : tarifs présents dans les moteurs) : les lignes TER arrivent aussi sans la mention
 // « TER », sous leur seul code régional (C21, K23, K1+) : le comparateur officiel doit être interrogé.
 return /_[A-Z]:(TER|CTE):/.test(id)||/\bTER\b/.test(txt)||(/^SNCF\b/.test(String(l.provider||''))&&/^[CK]\d{1,2}\+?$/.test(String(l.line||'').trim()));
}
function terChains(legs,match=isTerLeg){
 const chains=new Map();let start=null,last=null;
 for(const [i,l] of legs.entries()){
  if(match(l)){if(start===null)start=i;last=l;chains.set(start,{from:legs[start].from,to:last.to,fromPoint:legs[start].fromPoint,toPoint:last.toPoint,departure:legs[start].departure,via:[...(chains.get(start)?.via||[]),...(i===start?[]:[l.from])],indexes:[...(chains.get(start)?.indexes||[]),i]});}
  else if(!(l.kind==='walk'&&Number(l.meters||0)<=300))start=null;
 }
 return chains;
}
const TER_CARDS={illico_liberte:'illico LIBERTÉ',illico_liberte_jeunes:'illico LIBERTÉ JEUNES',illico_solidaire:'illico SOLIDAIRE',illico_mobilite:'illico MOBILITÉ'};
function terText(prices,c,card,day,is2026){
 if(!prices.length)return '💶 Prix TER : non disponible pour ce trajet.';
 const eur=n=>n.toFixed(2).replace('.',',')+' €';
 const rows=prices.map(p=>{const withCard=card&&p.carte!=null;
  if(withCard&&p.plein==null)return (p.via&&prices.length>1?p.via.toLowerCase()+' : ':'')+eur(p.carte)+' avec la carte '+card;
  return (p.via&&prices.length>1?p.via.toLowerCase()+' : ':'')+(withCard?eur(p.carte)+' avec la carte '+card+' (plein tarif '+eur(p.plein)+')':eur(p.plein)+' plein tarif');});
 const stale=is2026&&day>='2027-01-01';
 return '💶 Prix TER '+c.from+' → '+c.to+' : '+[...new Set(rows)].join(' · ')+(stale?' · Attention : tarif 2026 (2027 pas encore sorti)':'');
}
// Prix du comparateur pour ce trajet précis : l'itinéraire « VIA » emprunté, sinon le direct, sinon le prix unique.
function terAmount(prices,via,card){
 const key=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[^A-Z0-9]+/g,' ').trim();
 const value=p=>card?p.carte:p.plein;
 const names=via.map(key).filter(Boolean);
 const exactName=(route,name)=>(' '+key(route)+' ').includes(' '+name+' ');
 const routes=names.length?prices.filter(p=>key(p.via)!=='DIRECT'&&names.every(name=>exactName(p.via,name))):prices.filter(p=>key(p.via)==='DIRECT');
 // Un direct ne remplace jamais une correspondance non identifiée et inversement.
 // Le calculateur retourne parfois une seule ligne sans libellé (direct implicite).
 const selected=routes.length?routes:!names.length&&prices.length===1&&!key(prices[0].via)?prices:[];
 const all=[...new Set(selected.map(value))];
 return all.length===1&&Number.isFinite(all[0])?all[0]:null;
}
// 01/01/2027 : les cars TER de la ligne K23 s'arrêtent à « Lyon-Part-Dieu Gare Routière », le comparateur ne connaît
// que la gare : c'est le même billet.
const gareTer=n=>/^lyon[- ]part[- ]dieu gare routi[eè]re$/i.test(String(n||'').trim())?'Lyon Part Dieu':n;
function askTer(c,override){
 const session=typeof root.CP_SESSION_RELAIS==='function'?root.CP_SESSION_RELAIS():null,day=parisDayParts(c.departure)?.day;
 if(!session?.accessToken||!day||typeof root.fetch!=='function')return null;
 const weekend=!!root.CPTransportFareGrids?.weekendOuFerie(day);
 const mine=override!==undefined?override:(typeof root.CP_CARTE_SNCF==='function'?root.CP_CARTE_SNCF():null),card=TER_CARDS[mine]||null;
 const dePoint=pt(c.fromPoint),versPoint=pt(c.toPoint);
 const key=[c.from,c.to,day.slice(0,4),weekend,card?mine:'',dePoint?.lat,dePoint?.lon,versPoint?.lat,versPoint?.lon].join('|'),seen=terPrices.get(key);
 let data=seen&&Date.now()-seen.at<3600000?seen.data:null;
 if(!data){
  data=root.fetch(session.url+'/functions/v1/tarif-ter',{method:'POST',headers:{'content-type':'application/json',apikey:session.cle,authorization:'Bearer '+session.accessToken},
   body:JSON.stringify({de:gareTer(c.from),vers:gareTer(c.to),weekend,carte:card?mine:'',dePoint,versPoint})}).then(r=>{if(!r.ok)throw new Error('TER '+r.status);return r.json();});
  terPrices.set(key,{at:Date.now(),data});data.catch(()=>terPrices.delete(key));
 }
 return {data,day,card,mine};
}
// Both server and phone must ignore expired, future, disabled and malformed cards.
// An explicitly empty multi-card selection never falls back to the legacy card.
function activeSncfCardCodes(configured,day){
 if(!Array.isArray(configured))return null;
 const dateOk=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
 if(!dateOk(day))return [];
 return [...new Set(configured.filter(c=>c&&typeof c.code==='string'&&/^[a-z0-9_]+$/.test(c.code)&&c.code!=='aucune'&&c.enabled!==false&&(!c.validFrom||(dateOk(c.validFrom)&&c.validFrom<=day))&&(!c.validUntil||(dateOk(c.validUntil)&&c.validUntil>=day))).map(c=>c.code))];
}
// Même sélection pour la fiche et le calcul du total : carte active, date et correspondances réelles.
async function quoteTerChain(c){
 const configured=typeof root.CP_CARTES_SNCF==='function'?root.CP_CARTES_SNCF(parisDayParts(c.departure)?.day):null;
 const legacy=typeof root.CP_CARTE_SNCF==='function'?root.CP_CARTE_SNCF():null;
 const active=Array.isArray(configured)?configured:[legacy];
 const codes=[null,...new Set(active.map(x=>typeof x==='string'?x:x?.code).filter(x=>TER_CARDS[x]))];
 const candidates=await Promise.all(codes.map(async code=>{
  const asked=askTer(c,code);if(!asked)return null;
  const answer=await asked.data.catch(()=>null);if(!answer)return null;
  const carte=answer.region?null:asked.card;
  const amount=terAmount(answer.prix||[],c.via||[],!!carte);
  const full=terAmount(answer.prix||[],c.via||[],false);
  return amount>0?{answer,amount,carte,full,stale:!!answer.tarif2026&&asked.day>='2027-01-01'}:null;
 }));
 return candidates.filter(Boolean).sort((a,b)=>Number(a.stale)-Number(b.stale)||a.amount-b.amount)[0]||null;
}
function terChainLabel(c,quote){
 const eur=n=>n.toFixed(2).replace('.',',')+' €';
 return '💶 Billet TER '+c.from+' → '+c.to+' : '+eur(quote.amount)+(quote.carte?' avec la carte '+quote.carte:' plein tarif')+
  (quote.carte&&quote.full>0?' (plein tarif '+eur(quote.full)+')':'')+(quote.stale?' · Attention : tarif 2026 à confirmer pour 2027':'');
}
// Fait entrer les prix TER dans le total d'un trajet, seulement si cela suffit à connaître tout son prix.
async function completeTerPrice(j){
 const legs=j?.legs||[];let price=j?.price;
 if(!price||price.status==='verified'&&!price.tarif2026||price.status==='free'||legs.some(l=>l.aChoisir))return null;
 let fares=price.legFares||[];
 // 31/12/2026 : un prix TER 2026 déjà enregistré est redemandé, pour passer au tarif 2027 dès sa sortie.
 if(price.tarif2026){
  const anciens=fares.filter(f=>f&&f.tarif2026).reduce((s,f)=>s+f.amount,0);
  price={...price,tarif2026:false,amounts:{EUR:Math.round(((price.amounts?.EUR||0)-anciens)*100)/100},sources:(price.sources||[]).filter(s=>!/tarif 2026/.test(s))};
  fares=fares.map(f=>f&&f.tarif2026?null:f);
 }
 if(fares.some(f=>f&&f.aConfirmer)||Object.keys(price.amounts||{}).some(c=>c!=='EUR'))return null;
 const missing=legs.map((l,i)=>i).filter(i=>legs[i].kind!=='walk'&&legs[i].kind!=='scooter'&&!fares[i]);
 if(!missing.length)return null;
 // Le diagnostic nomme le tronçon qui bloque (mode, transporteur, ligne : aucune adresse).
 if(!missing.every(i=>isTerLeg(legs[i])))j.terRaison='autre tronçon sans tarif : '+[...new Set(missing.filter(i=>!isTerLeg(legs[i])).map(i=>[legs[i].mode,legs[i].provider,legs[i].line,(/_[A-Z]:([A-Z]+):/.exec(legs[i].tripId||legs[i].sncfTripId||'')||[])[1]].filter(Boolean).join(' ')))].join(' + ');
 let sum=price.amounts?.EUR||0,ancien=false,added=0;const legFares=legs.map((l,i)=>fares[i]||null);
 const fullSncf=[...terChains(legs,isSncfLeg).values()];
 for(const c of terChains(legs).values()){
  const indexes=c.indexes;
  if(!indexes.some(i=>missing.includes(i)))continue;
  if(!indexes.every(i=>missing.includes(i))||fullSncf.some(s=>s.indexes.some(i=>indexes.includes(i))&&s.indexes.some(i=>!indexes.includes(i))))continue;
  const best=await quoteTerChain(c);
  if(!best){j.terRaison='aucun tarif TER applicable au trajet';continue;}
  const {answer,amount,carte,stale:vieux}=best;
  sum+=amount;added++;
  missing.splice(0,missing.length,...missing.filter(i=>!indexes.includes(i)));
  indexes.forEach((i,k)=>{legFares[i]={amount:k?0:amount,covered:k>0,currency:'EUR',network:'TER '+(answer.region||'Auvergne-Rhône-Alpes'),source:'Comparateur officiel TER'+(carte?' · carte '+carte:' · plein tarif')+(vieux?' · tarif 2026':''),...(vieux?{tarif2026:true}:{})};});
  ancien=ancien||vieux;
 }
 if(!added)return null;
 sum=Math.round(sum*100)/100;
 if(missing.length)return {status:'unknown',amounts:{EUR:sum},label:'Prix à confirmer',partial:sum.toFixed(2).replace('.',',')+' €',missingSources:[...new Set(missing.map(i=>[legs[i].provider||'opérateur inconnu',legs[i].line].filter(Boolean).join(' ')))],sources:[...new Set([...(price.sources||[]),'Comparateur officiel TER'])],legFares,...(ancien?{tarif2026:true}:{})};
 const mention=ancien?' · Attention : tarif 2026 (2027 pas encore sorti)':'',extra=ancien?{tarif2026:true}:{};
 if(legFares.some(f=>f&&f.plafond))return {...extra,status:'plafond',amounts:{EUR:sum},label:'au plus '+sum.toFixed(2).replace('.',',')+' €'+mention,missingSources:[],sources:[...new Set([...(price.sources||[]),'Comparateur officiel TER'])],legFares};
 return {...extra,status:'verified',amounts:{EUR:sum},label:sum.toFixed(2).replace('.',',')+' €'+mention,missingSources:[],sources:[...new Set([...(price.sources||[]),'Comparateur officiel TER'])],legFares};
}
// 30/12/2026 (Laurent : « ajouter bouton ») : simple lien, le convoyeur lit lui-même le prix sur Mappy.
const mappyUrl=(de,vers)=>{const gare=n=>{const v=String(n||'').replace(/^gare (de |d['’])?/i,'');return encodeURIComponent((/^[aeiouyéèê]/i.test(v)?'Gare d\'':'Gare de ')+v);};return 'https://fr.mappy.com/itineraire#/train/'+gare(de)+'/'+gare(vers)+'/train/feuille_de_route/11';};
function mappyLien(doc,c){
 const a=el(doc,'a','cp-hub-ticket','🚆 Voir le prix sur Mappy');a.href=mappyUrl(c.from,c.to);a.target='_blank';a.rel='noopener noreferrer';
 if(a.addEventListener)a.addEventListener('click',e=>e.stopPropagation());
 return a;
}
function terCheck(doc,c,quote,covered=false){
 const note=el(doc,'div','cp-hub-note',covered?'':'💶 Prix TER : calcul en cours…');
 note.setAttribute('aria-live','polite');
 quote.then(q=>{note.textContent=q?(covered?'💶 Correspondance incluse dans le billet '+c.from+' → '+c.to:terChainLabel(c,q)):(covered?'':'💶 Prix TER non confirmé pour cet itinéraire.');})
  .catch(()=>{note.textContent=covered?'':'💶 Prix TER indisponible pour le moment.';});
 return note;
}
// Stable identity of an exact SNCF itinerary, used by server and phone.
// Deliberately excludes any personal address, user identifier or card data.
function mappyQuoteKey(l){
 const norm=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[^A-Z0-9]+/g,' ').trim();
 const dep=parisDayParts(l?.departure),arr=parisDayParts(l?.arrival),via=l?.via;
 if(!dep||!arr||dep.day!==arr.day||arr.minute<=dep.minute||!norm(l.from)||!norm(l.to)||!Number.isSafeInteger(l.connections)||l.connections<0||!Array.isArray(via)||via.length!==l.connections||via.some(v=>!norm(v)))return null;
 return JSON.stringify([norm(l.from),norm(l.to),dep.day,dep.minute,arr.minute,via.map(norm)]);
}
function mappyChainLeg(legs,c){
 const rides=c.indexes.map(i=>legs[i]);
 if(!rides.length)return null;
 for(let i=0;i<rides.length;i++){
  const l=rides[i],d=ms(l.departure),a=ms(l.arrival);
  if(!Number.isFinite(d)||!Number.isFinite(a)||a<=d)return null;
  if(i&&(d<ms(rides[i-1].arrival)||gareCle(gareTer(rides[i-1].to))!==gareCle(gareTer(l.from))))return null;
 }
 const first=rides[0],last=rides.at(-1);
 return {...first,to:last.to,toPoint:last.toPoint,arrival:last.arrival,connections:rides.length-1,via:c.via,mappyObservationOnly:rides.some(l=>l.mode!=='Train')};
}
// A through-ticket cannot be keyed across two Paris calendar days. Separate
// tickets may still be searched on each actual departure day, but only for
// a continuous chain of distinct, individually keyable SNCF trains.
function mappySplitLegs(legs,c){
 const chain=mappyChainLeg(legs,c);
 if(!chain||chain.mappyObservationOnly||c.indexes.length<2||c.indexes.length>3)return null;
 const seenTrips=new Set(),split=[];
 for(const i of c.indexes){
  const ride=legs[i],trip=ride.tripId||ride.sncfTripId;
  if(!isSncfLeg(ride)||ride.aChoisir||(trip&&seenTrips.has(trip)))return null;
  if(trip)seenTrips.add(trip);
  const leg=mappyChainLeg(legs,{indexes:[i],via:[]});
  if(!leg||!mappyQuoteKey(leg))return null;
  split.push({i,leg});
 }
 return split;
}
// A multi-transfer SNCF coach/mixed chain cannot prove its commercial
// through fare using the one-transfer/zero-transfer GTFS corroborator.
// Seek only standalone timetable observations; never a sum or verified quote.
function mappyCoachObservationLegs(legs,c){
 const chain=mappyChainLeg(legs,c);
 if(!chain?.mappyObservationOnly||chain.connections<2||!mappyQuoteKey(chain)||c.indexes.length>4)return [];
 const seen=new Set(),out=[];
 for(const i of c.indexes){
  const ride=legs[i];
  if(!isSncfLeg(ride)||ride.aChoisir)return [];
  const leg=mappyChainLeg(legs,{indexes:[i],via:[]});
  const key=leg&&mappyQuoteKey(leg);
  if(!key||seen.has(key))return [];
  seen.add(key);
  out.push({...leg,mappyObservationOnly:true});
 }
 return out;
}
const MAPPY_MAX_AGE=3*3600000;
function validMappyQuote(q){
 return q?.source==='mappy'&&q.cardCode===null&&Number.isSafeInteger(q.cents)&&q.cents>0;
}
function cachedMappyQuote(rows,key,now=Date.now()){
 if(!key)return null;
 let best=null;
 for(const row of rows||[])for(const q of row?.billets?.mappyQuotes||[]){
  if(q.key!==key||!validMappyQuote(q)||!Number.isFinite(q.observedAt)||q.observedAt>now||now-q.observedAt>=MAPPY_MAX_AGE)continue;
  if(!best||q.observedAt>best.observedAt)best=q;
  else if(q.observedAt===best.observedAt&&q.cents!==best.cents)return null;
 }
 return best;
}
// A cached public fare must not remain marked as a current price in a saved journey after expiry.
function expireMappyPrice(j,now=Date.now()){
 const p=j?.price;if(!p?.legFares)return j;
 const old=f=>f&&/^Mappy ·/.test(f.source||'')&&(!Number.isFinite(f.mappyObservedAt)||f.mappyObservedAt>now||now-f.mappyObservedAt>=MAPPY_MAX_AGE);
 const groups=new Set(p.legFares.filter(f=>old(f)&&f.mappySeparate).map(f=>f.mappySplitGroup));
 const expired=f=>old(f)||(f?.mappySeparate&&groups.has(f.mappySplitGroup));
 if(!p.legFares.some(expired))return j;
 const removed=p.legFares.filter(expired).reduce((sum,f)=>sum+(f.covered?0:f.amount),0);
 const amounts={...(p.amounts||{})};
 if(Number.isFinite(amounts.EUR))amounts.EUR=Math.max(0,Math.round((amounts.EUR-removed)*100)/100);
 const legFares=p.legFares.map(f=>expired(f)?null:f);
 const missingSources=[...new Set([...(p.missingSources||[]),'SNCF · prix Mappy expiré'])];
 return {...j,price:{...p,status:'unknown',amounts,label:'Prix à confirmer',partial:undefined,sources:(p.sources||[]).filter(s=>!/^Mappy ·/.test(s)),missingSources,legFares}};
}
async function completeSncfPrice(j){
 j=expireMappyPrice(j);
 // New SNCF quotes come exclusively from the public Mappy cache/provider.
 return completeMappyPrice(j).catch(()=>null);
}
// Un billet vendu par SNCF (TER, TGV, Intercités), hors trains suisses et Léman Express.
async function completeMappyPrice(j){
 const legs=j?.legs||[],price=j?.price;
 if(!price||['verified','free','plafond'].includes(price.status)||legs.some(l=>l.aChoisir))return null;
 const fares=legs.map((l,i)=>price.legFares?.[i]||null);
 if(fares.some(f=>f?.aConfirmer)||Object.keys(price.amounts||{}).some(c=>c!=='EUR'))return null;
 const missing=legs.map((l,i)=>i).filter(i=>!['walk','scooter'].includes(legs[i].kind)&&!fares[i]);
 if(!missing.length||typeof root.CP_MAPPY_QUOTE!=='function')return null;
 const chains=[...terChains(legs,isSncfLeg).values()].filter(c=>c.indexes.every(i=>missing.includes(i)));
 let added=0,sum=price.amounts?.EUR||0;
 for(const c of chains){
  const l=mappyChainLeg(legs,c);
  if(!l)continue;
  const throughKey=mappyQuoteKey(l);
  // SNCF coach or mixed chains may yield a timetable observation, never a rail fare.
  if(l.mappyObservationOnly){
   if(throughKey&&[0,1].includes(l.connections))await root.CP_MAPPY_QUOTE(l).catch(()=>null);
   else for(const single of mappyCoachObservationLegs(legs,c))await root.CP_MAPPY_QUOTE(single).catch(()=>null);
   continue;
  }
  const quote=throughKey?await root.CP_MAPPY_QUOTE(l).catch(()=>null):null;
  if(validMappyQuote(quote)){
   const amount=quote.cents/100;
   const observedAt=Number.isFinite(quote.observedAt)?quote.observedAt:Date.now();
   added++;sum+=amount;
   fares[c.indexes[0]]={amount,currency:'EUR',source:'Mappy · plein tarif',network:'SNCF',mappyObservedAt:observedAt};
   for(const k of c.indexes.slice(1))fares[k]={amount:0,currency:'EUR',source:'Mappy · correspondance incluse',network:'SNCF',covered:true,mappyObservedAt:observedAt};
   continue;
  }
  // An unverified through-ticket is not a valid quote. As an alternative,
  // price each distinct rail leg exactly, never reusing the whole-trip fare.
  // Only commit the result if every leg has its own confirmed public price.
  const singles=mappySplitLegs(legs,c);
  if(!singles)continue;
  const split=[];
  for(const {i,leg} of singles){
   const q=await root.CP_MAPPY_QUOTE(leg).catch(()=>null);
   if(!validMappyQuote(q))break;
   split.push({i,amount:q.cents/100,observedAt:Number.isFinite(q.observedAt)?q.observedAt:Date.now()});
  }
  if(split.length!==c.indexes.length)continue;
  for(const f of split){
   sum+=f.amount;
   fares[f.i]={amount:f.amount,currency:'EUR',source:'Mappy · plein tarif (billet séparé)',network:'SNCF',plafond:true,mappySeparate:true,mappySplitGroup:c.indexes[0],mappyObservedAt:f.observedAt};
  }
  added++;
 }
 if(!added)return null;
 sum=Math.round(sum*100)/100;
 const remaining=missing.filter(i=>!fares[i]),cap=fares.some(f=>f?.plafond),stale=fares.some(f=>f?.tarif2026);
 const separate=fares.some(f=>f?.mappySeparate);
 const sources=[...new Set([...(price.sources||[]),'Mappy · plein tarif',...(separate?['Mappy · billets séparés (correspondance non protégée)']:[])])],amounts={EUR:sum},label=sum.toFixed(2).replace('.',',')+' €';
 // A known SNCF fare is still shown under its schedule when a separate bus or tram fare is missing.
 // Never present a partial amount as the total or use it for profitability.
 if(remaining.length)return {status:'unknown',amounts,label:'Prix à confirmer',partial:label,missingSources:[...new Set(remaining.map(i=>[legs[i].provider||'opérateur inconnu',legs[i].line].filter(Boolean).join(' ')))],sources,legFares:fares,...(stale?{tarif2026:true}:{})};
 return {status:cap?'plafond':'verified',amounts,label:(cap?'au plus ':'')+label+(separate?' · billets séparés, correspondance non protégée':'')+(stale?' · Attention : tarif 2026 à confirmer pour 2027':''),missingSources:[],sources,legFares:fares,...(stale?{tarif2026:true}:{})};
}
function isSncfLeg(l){
 if(isTerLeg(l))return true;
 if(l.mode!=='Train')return false;
 const txt=String(l.line||'')+' '+String(l.provider||''),id=String(l.tripId||l.sncfTripId||'');
 if(/CFF|SBB|\bTPG\b|L[ée]man|Eurostar|Trenitalia|Renfe/i.test(txt))return false;
 return /SNCF|TGV|INOUI|OUIGO|Intercit|Lyria/i.test(txt)||/_[A-Z]:(OUI|OGO|IC|ICN):/.test(id);
}
const RELEVE_CARTES={...TER_CARDS,avantage_jeune:'Avantage Jeune',avantage_adulte:'Avantage Adulte',avantage_senior:'Avantage Senior',liberte:'Liberté'};
const gareCle=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[^A-Z0-9]+/g,' ').trim().slice(0,120);
function relevePrix(texte){
 const t=String(texte||'').replace(/\s|€/g,'').replace(',','.');
 if(!/^\d{1,3}(\.\d{1,2})?$/.test(t))return null;
 const n=Number(t);return n>0?n:null;
}
function releveTexte(rows){
 const jour=d=>String(d).slice(8,10)+'/'+String(d).slice(5,7)+'/'+String(d).slice(0,4);
 return (rows||[]).map(r=>'💶 '+Number(r.prix).toFixed(2).replace('.',',')+' € '+(r.carte==='aucune'?'plein tarif':'avec la carte '+(RELEVE_CARTES[r.carte]||r.carte))+' · voyage du '+jour(r.date_voyage)+' à '+r.heure+' · relevé le '+jour(parisDayParts(r.releve_le)?.day||r.releve_le)+(r.mien?' par vous':' par un convoyeur'));
}
function releveAppel(chemin,corps,prefer){
 const s=typeof root.CP_SESSION_RELAIS==='function'?root.CP_SESSION_RELAIS():null;
 if(!s?.accessToken||typeof root.fetch!=='function')return null;
 return root.fetch(s.url+'/rest/v1/'+chemin,{method:'POST',headers:{'content-type':'application/json',apikey:s.cle,authorization:'Bearer '+s.accessToken,...(prefer?{prefer}:{})},body:JSON.stringify(corps)})
  .then(async r=>{if(!r.ok)throw new Error('prix '+r.status);const t=await r.text();return t?JSON.parse(t):null;});
}
// Le convoyeur lit le prix lui-même sur SNCF Connect puis le saisit : rien n'est lu ni cliqué à sa place.
function releveBloc(doc,c){
 const day=parisDayParts(c.departure)?.day,heure=clock(c.departure);
 const box=el(doc,'div','cp-hub-note');
 if(!day||!(typeof root.CP_SESSION_RELAIS==='function'&&root.CP_SESSION_RELAIS()?.accessToken))return box;
 const mine=typeof root.CP_CARTE_SNCF==='function'?root.CP_CARTE_SNCF():null,maCarte=RELEVE_CARTES[mine]?mine:'aucune';
 const lien=el(doc,'a','cp-hub-ticket','🚆 Voir le prix SNCF');
 lien.href='https://www.sncf-connect.com/';lien.target='_blank';lien.rel='noopener noreferrer';
 box.appendChild(lien);
 box.appendChild(el(doc,'div',null,c.from+' → '+c.to+' · '+day.slice(8,10)+'/'+day.slice(5,7)+' à '+heure));
 const liste=el(doc,'div',null);box.appendChild(liste);
 const lire=()=>releveAppel('rpc/prix_releves_lire',{p_de:gareCle(c.from),p_vers:gareCle(c.to),p_carte:maCarte})?.then(rows=>{
  liste.textContent='';for(const texte of releveTexte(rows))liste.appendChild(el(doc,'div',null,texte));
 }).catch(()=>{liste.textContent='Prix relevés : indisponibles pour le moment.';});
 const champ=el(doc,'input',null);champ.type='text';champ.inputMode='decimal';champ.placeholder='Prix lu (€)';champ.size=9;champ.setAttribute('aria-label','Prix lu sur SNCF Connect, en euros');
 const choix=el(doc,'select',null);choix.setAttribute('aria-label','Tarif du prix lu');
 for(const [v,t] of maCarte==='aucune'?[['aucune','Plein tarif']]:[[maCarte,'Avec ma carte '+RELEVE_CARTES[maCarte]],['aucune','Plein tarif']]){const o=el(doc,'option',null,t);o.value=v;choix.appendChild(o);}
 choix.value=maCarte;
 const ok=el(doc,'button','cp-hub-ticket','Enregistrer le prix');ok.type='button';
 const etatNote=el(doc,'div',null);
 ok.addEventListener('click',()=>{
  const prix=relevePrix(champ.value);
  if(prix==null){etatNote.textContent='Saisissez un prix, par exemple 25,50.';return;}
  etatNote.textContent='Enregistrement…';
  const envoi=releveAppel('prix_releves?on_conflict=user_id,de_cle,vers_cle,date_voyage,heure,carte',
   {de_cle:gareCle(c.from),vers_cle:gareCle(c.to),date_voyage:day,heure,carte:choix.value||maCarte,prix,releve_le:new Date().toISOString()},'resolution=merge-duplicates,return=minimal');
  envoi?.then(()=>{etatNote.textContent='✅ Prix enregistré. Actualisez la recherche pour le voir dans le total.';champ.value='';mesPrixLus=0;chargerMesPrix();lire();}).catch(()=>{etatNote.textContent='Le prix n’a pas été enregistré. Réessayez.';});
 });
 for(const x of [champ,choix,ok,etatNote])box.appendChild(x);
 lire();
 return box;
}
function flixbusCheck(doc,l){
 const box=el(doc,'div','cp-hub-note','⚠ Vérifiez l’arrêt sur flixbus.fr : certains jours il n’est pas vendu. ');
 const link=el(doc,'a','cp-hub-ticket','Vérifier sur FlixBus');
 link.href='https://www.flixbus.fr/';link.target='_blank';link.rel='noopener noreferrer';box.appendChild(link);
 const day=parisDayParts(l.departure)?.day;
 const tarif=el(doc,'div','cp-hub-note','💶 Prix FlixBus : recherche…');
 // Seulement dans le navigateur : la recherche préremplie demande à FlixBus l'identifiant des deux villes.
 if(day&&root.document)Promise.all([flixbusCityId(l.from,pt(l.fromPoint)),flixbusCityId(l.to,pt(l.toPoint))])
  .then(([a,b])=>{
   if(!a||!b){tarif.textContent='💶 Prix FlixBus : non trouvé.';return;}
   link.href=flixbusSearchUrl(a,b,day);
   return flixbusSearch(a,b,day).then(data=>{
    const found=flixbusTrip(data,l),now=new Date().toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Paris'});
    tarif.textContent=!found?'💶 Prix FlixBus : ce départ n’apparaît pas à la vente ce jour-là.':found.full?'💶 FlixBus : ce départ est complet.':
     '💶 Prix FlixBus pour ce départ : '+found.price.toFixed(2).replace('.',',')+' € (frais compris, relevé à '+now+', il peut changer).';
   });
  }).catch(()=>{tarif.textContent='💶 Prix FlixBus : indisponible pour le moment.';});
 else tarif.textContent='';
 const both=el(doc,'div','cp-hub-flixbus');both.appendChild(tarif);both.appendChild(box);
 return both;
}
function mapSvg(doc,j){
 // Éviter la duplication de milliers de coordonnées GPS pour chaque carte.
 // Les géométries d'origine restent intactes ; seul le SVG est échantillonné.
 const pts=[];for(const l of j.legs){if(l.geometry&&l.geometry.length)pts.push(...l.geometry);else{if(l.fromPoint)pts.push(l.fromPoint);if(l.toPoint)pts.push(l.toPoint);}}
 if(pts.length<2)return null;
 // Projection Web Mercator, identique à celle des tuiles OpenStreetMap : le tracé se superpose exactement au fond de carte.
 const W=340,H=250,PAD=16,T=256;
 const mx=lon=>(lon+180)/360;
 const my=lat=>{const r=Math.max(-85.0511,Math.min(85.0511,lat))*Math.PI/180;return (1-Math.log(Math.tan(r)+1/Math.cos(r))/Math.PI)/2;};
 let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;
 for(const p of pts){x0=Math.min(x0,mx(p.lon));x1=Math.max(x1,mx(p.lon));y0=Math.min(y0,my(p.lat));y1=Math.max(y1,my(p.lat));}
 const spanX=Math.max(x1-x0,1e-7),spanY=Math.max(y1-y0,1e-7);
 const z=Math.max(3,Math.min(19,Math.floor(Math.min(Math.log2((W-2*PAD)/(spanX*T)),Math.log2((H-2*PAD)/(spanY*T))))));
 const scale=T*Math.pow(2,z),cx=(x0+x1)/2*scale,cy=(y0+y1)/2*scale;
 const X=p=>W/2+(mx(p.lon)*scale-cx),Y=p=>H/2+(my(p.lat)*scale-cy);
 const NS='http://www.w3.org/2000/svg',svg=doc.createElementNS(NS,'svg');
 svg.setAttribute('viewBox','0 0 '+W+' '+H);svg.setAttribute('class','cp-hub-map');svg.setAttribute('role','img');svg.setAttribute('aria-label','Carte OpenStreetMap des transports et tracés piétons disponibles, sans marche inventée.');
 const bg=doc.createElementNS(NS,'rect');bg.setAttribute('width',W);bg.setAttribute('height',H);bg.setAttribute('fill','#e8e6df');svg.appendChild(bg);
 // Fond de carte : tuiles OpenStreetMap (gratuites, attribution affichée). Hors ligne, le fond reste uni et le tracé visible.
 const n=Math.pow(2,z),txMin=Math.floor((cx-W/2)/T),txMax=Math.floor((cx+W/2)/T),tyMin=Math.max(0,Math.floor((cy-H/2)/T)),tyMax=Math.min(n-1,Math.floor((cy+H/2)/T));
 // Tuiles chargées seulement quand la carte arrive à l'écran (des dizaines de cartes par fiche ralentissaient le défilement du téléphone).
 const tileNodes=[];
 for(let tx=txMin;tx<=txMax;tx++)for(let ty=tyMin;ty<=tyMax;ty++){
  const im=doc.createElementNS(NS,'image');
  im.setAttribute('x',tx*T-cx+W/2);im.setAttribute('y',ty*T-cy+H/2);im.setAttribute('width',T);im.setAttribute('height',T);
  im.setAttribute('class','cp-hub-tile');
  const url='https://tile.openstreetmap.org/'+z+'/'+(((tx%n)+n)%n)+'/'+ty+'.png';
  tileNodes.push([im,url]);svg.appendChild(im);
 }
 const loadTiles=()=>{for(const [im,url] of tileNodes)im.setAttribute('href',url);tileNodes.length=0;};
 const IO=doc.defaultView&&doc.defaultView.IntersectionObserver;
 if(IO){try{const io=new IO(es=>{if(es.some(e=>e.isIntersecting)){io.disconnect();loadTiles();}},{rootMargin:'200px'});io.observe(svg);svg.__cpTiles=io;}catch(_){loadTiles();}}
 else loadTiles();
 for(const l of j.legs){
  const line=l.geometry&&l.geometry.length?l.geometry:(l.kind==='walk'||l.kind==='scooter'?[]:[l.fromPoint,l.toPoint].filter(Boolean));if(line.length<2)continue;
  // Maximum 500 sommets par tronçon à l'écran ; conserver départ et arrivée.
  const step=Math.max(1,Math.ceil((line.length-1)/499));
  const rendered=[];for(let i=0;i<line.length-1;i+=step)rendered.push(line[i]);
  rendered.push(line[line.length-1]);
  const coords=rendered.map(p=>X(p).toFixed(1)+','+Y(p).toFixed(1)).join(' ');
  // Liseré blanc sous le tracé pour qu'il reste lisible sur le fond de carte.
  const halo=doc.createElementNS(NS,'polyline');halo.setAttribute('points',coords);halo.setAttribute('fill','none');halo.setAttribute('stroke','#ffffff');halo.setAttribute('stroke-width',l.kind==='walk'?'7':'8');halo.setAttribute('stroke-linecap','round');halo.setAttribute('stroke-linejoin','round');svg.appendChild(halo);
  const pl=doc.createElementNS(NS,'polyline');pl.setAttribute('points',coords);
  pl.setAttribute('fill','none');pl.setAttribute('stroke',l.kind==='walk'?'#16a34a':l.kind==='scooter'?'#d97706':'#1d4ed8');pl.setAttribute('stroke-width',l.kind==='walk'?'4':'5');pl.setAttribute('stroke-linecap','round');pl.setAttribute('stroke-linejoin','round');
  if(l.kind==='walk'||l.kind==='scooter')pl.setAttribute('stroke-dasharray',l.kind==='walk'?'7 5':'2 6');svg.appendChild(pl);
 }
 for(const [p,color] of [[pts[0],'#16a34a'],[pts[pts.length-1],'#dc2626']]){const ci=doc.createElementNS(NS,'circle');ci.setAttribute('cx',X(p));ci.setAttribute('cy',Y(p));ci.setAttribute('r','7');ci.setAttribute('fill',color);ci.setAttribute('stroke','#ffffff');ci.setAttribute('stroke-width','2');svg.appendChild(ci);}
 // Interactive viewport: keep the original geometry and request only visible detailed tiles.
 if(svg.addEventListener&&svg.style&&doc.defaultView){
  const layers=doc.createElementNS(NS,'g'),detail=doc.createElementNS(NS,'g');
  const original=Array.from(svg.childNodes).slice(1);
  for(const node of original)layers.appendChild(node);
  svg.appendChild(layers);
  const firstTrace=original.find(node=>node.tagName.toLowerCase()!=='image');
  layers.insertBefore(detail,firstTrace||null);
  const max=2**(19-z);let zoom=1,dx=0,dy=0,timer;
  const pointers=new Map();
  svg.__cpDisposeMap=()=>{clearTimeout(timer);pointers.clear();svg.__cpTiles?.disconnect();};
  const point=e=>{const b=svg.getBoundingClientRect();return [(e.clientX-b.left)*W/b.width,(e.clientY-b.top)*H/b.height];};
  const paint=()=>{
   dx=Math.max(W*(1-zoom),Math.min(0,dx));dy=Math.max(H*(1-zoom),Math.min(0,dy));
   layers.setAttribute('transform','translate('+dx+' '+dy+') scale('+zoom+')');
   svg.style.touchAction=zoom>1?'none':'pan-y pinch-zoom';
   for(const node of original){
    if(node.tagName.toLowerCase()==='circle')node.setAttribute('r',7/zoom);
    if(node.tagName.toLowerCase()==='polyline'){
     if(!node.hasAttribute('data-base-width'))node.setAttribute('data-base-width',node.getAttribute('stroke-width'));
     node.setAttribute('stroke-width',Number(node.getAttribute('data-base-width'))/zoom);
    }
   }
   clearTimeout(timer);
   timer=setTimeout(()=>{
    if(!svg.isConnected)return;
    const k=Math.min(19-z,Math.floor(Math.log2(zoom)));
    detail.replaceChildren();
    if(k<1)return;
    const f=2**k,t=T/f,N=n*f,ox=cx-W/2,oy=cy-H/2;
    const a=Math.floor((ox-dx/zoom)/t),b=Math.floor((ox+(W-dx)/zoom)/t);
    const c=Math.max(0,Math.floor((oy-dy/zoom)/t)),d=Math.min(N-1,Math.floor((oy+(H-dy)/zoom)/t));
    if((b-a+1)*(d-c+1)>36)return;
    for(let i=a;i<=b;i++)for(let q=c;q<=d;q++){
     const im=doc.createElementNS(NS,'image');
     im.setAttribute('x',i*t-ox);im.setAttribute('y',q*t-oy);im.setAttribute('width',t);im.setAttribute('height',t);
     im.setAttribute('href','https://tile.openstreetmap.org/'+(z+k)+'/'+(((i%N)+N)%N)+'/'+q+'.png');detail.appendChild(im);
    }
   },180);
  };
  const zoomAt=(x,y,target)=>{const prev=zoom;zoom=Math.max(1,Math.min(max,target));dx=x-(x-dx)*zoom/prev;dy=y-(y-dy)*zoom/prev;paint();};
  const controls=doc.createElementNS(NS,'g');controls.setAttribute('class','cp-hub-map-controls');
  for(const [i,label,title,action] of [[0,'+','Agrandir',()=>zoomAt(W/2,H/2,zoom*2)],[1,'−','Réduire',()=>zoomAt(W/2,H/2,zoom/2)],[2,'⟳','Recentrer',()=>{zoom=1;dx=dy=0;paint();}]]){
   const g=doc.createElementNS(NS,'g');g.setAttribute('transform','translate(5 '+(5+i*35)+')');g.setAttribute('role','button');g.setAttribute('tabindex','0');g.setAttribute('aria-label',title);g.style.cursor='pointer';
   const rect=doc.createElementNS(NS,'rect');rect.setAttribute('width',32);rect.setAttribute('height',32);rect.setAttribute('rx',5);rect.setAttribute('fill','#fff');rect.setAttribute('stroke','#999');g.appendChild(rect);
   const txt=doc.createElementNS(NS,'text');txt.setAttribute('x',16);txt.setAttribute('y',23);txt.setAttribute('text-anchor','middle');txt.setAttribute('font-size','23');txt.setAttribute('fill','#222');txt.textContent=label;g.appendChild(txt);
   g.addEventListener('pointerdown',e=>e.stopPropagation());g.addEventListener('click',e=>{e.stopPropagation();action();});g.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();action();}});controls.appendChild(g);
  }
  svg.appendChild(controls);svg.style.touchAction='pan-y pinch-zoom';
  svg.addEventListener('dblclick',e=>{const [x,y]=point(e);zoomAt(x,y,zoom*2);});
  svg.addEventListener('pointerdown',e=>{pointers.set(e.pointerId,point(e));try{svg.setPointerCapture(e.pointerId);}catch(_){}});
  svg.addEventListener('pointermove',e=>{if(!pointers.has(e.pointerId))return;const old=pointers.get(e.pointerId),p=point(e);const other=[...pointers.entries()].find(([id])=>id!==e.pointerId)?.[1];pointers.set(e.pointerId,p);if(other){const d=Math.hypot(old[0]-other[0],old[1]-other[1]);if(d>0)zoomAt((p[0]+other[0])/2,(p[1]+other[1])/2,zoom*Math.hypot(p[0]-other[0],p[1]-other[1])/d);}else if(zoom>1){dx+=p[0]-old[0];dy+=p[1]-old[1];paint();}});
  for(const event of ['pointerup','pointercancel','lostpointercapture'])svg.addEventListener(event,e=>pointers.delete(e.pointerId));
 }
 const att=doc.createElementNS(NS,'text');att.setAttribute('x',W-4);att.setAttribute('y',H-5);att.setAttribute('text-anchor','end');att.setAttribute('font-size','9');att.setAttribute('fill','#333');att.textContent='© OpenStreetMap';svg.appendChild(att);
 return svg;
}
// Prix non connu : lien vers le site ou l'application officielle où acheter le billet (jamais un prix estimé).
// Adresses : sites des opérateurs nationaux et agency_url publiés dans les flux officiels (agrégat Oùra) ;
// les réseaux dont le flux ne donne pas de site voyageur renvoient vers le portail régional Oùra.
const TICKET_LINKS=[
 [/^cars région savoie · s50 \/ s51(?:\s|$)/i,'Altibus','https://booking-one.altibus.com/'],
 [/^cars région savoie · s35(?:\s|$)/i,'Oùra','https://boutique.oura.com/fr/travel'],
 [/^cars région savoie · s70(?:\s|$)/i,'Altibus','https://booking-one.altibus.com/'],
 [/^cars région savoie · s81(?:\s|$)/i,'Altibus','https://booking-one.altibus.com/'],
 [/^cars région savoie · s30(?:\s|$)/i,'Altibus','https://booking-one.altibus.com/'],
 [/^cars région savoie · s31(?:\s|$)/i,'Altibus','https://booking-one.altibus.com/'],
 [/^cars région savoie · s33(?:\s|$)/i,'Altibus','https://booking-one.altibus.com/'],
 [/^cars région savoie · s32(?:\s|$)/i,'Altibus','https://booking-one.altibus.com/'],
 [/^cars région savoie · s34(?:\s|$)/i,'Altibus','https://booking-one.altibus.com/'],
 [/^cars région savoie · s40(?:\s|$)/i,'Altibus','https://booking-one.altibus.com/'],
 [/^cars région savoie · s41(?:\s|$)/i,'Altibus','https://booking-one.altibus.com/'],
 [/^cars région savoie · s42(?:\s|$)/i,'Altibus','https://booking-one.altibus.com/'],
 [/^cars région savoie · s53(?:\s|$)/i,'Altibus','https://booking-one.altibus.com/'],
 [/^cars région savoie · s52(?:\s|$)/i,'Altibus','https://booking-one.altibus.com/'],
 [/^cars région savoie · s66(?:\s|$)/i,'Altibus','https://booking-one.altibus.com/'],
 [/^cars région savoie · s64(?:\s|$)/i,'Altibus','https://booking-one.altibus.com/'],
 [/^cars région savoie · s63(?:\s|$)/i,'Altibus','https://booking-one.altibus.com/'],
 [/^cars région savoie · s62(?:\s|$)/i,'Altibus','https://booking-one.altibus.com/'],
 [/^cars région savoie · s82\/s83$/i,'Altibus','https://booking-one.altibus.com/'],
 [/^cars région savoie · s7[12](?:\s|$)/i,'Altibus','https://booking-one.altibus.com/'],
 [/sncf|\bter\b|tgv|intercit|ouigo|l[ée]man express/i,'SNCF Connect','https://www.sncf-connect.com/'],
 [/flixbus/i,'FlixBus','https://www.flixbus.fr/'],
 [/blablacar(?:\s+bus|bus)|ouibus/i,'BlaBlaCar Bus','https://www.blablacar.fr/bus'],
 [/blablacar|covoiturage|carpool/i,'BlaBlaCar covoiturage','https://www.blablacar.fr/'],
 [/^(sbb|cff|ffs)\b|postauto|car postal|\bbls\b|\bmbc\b|\btl\b|travys|\btpn\b|\bcgn\b/i,'CFF','https://www.sbb.ch/fr'],
 // Retiré « ^but$ » (29/11/2026) : ce code était censé reconnaître un éventuel short-code TPG, mais il
 // capturait surtout le provider "But" renvoyé par le fournisseur pour la ligne C de Star't Thonon (cf.
 // thononCStops ci-dessous), ce qui affichait à tort un lien tpg.ch au lieu du lien Star't pour ce réseau.
 [/\btpg\b|unireso|^afo$/i,'tpg','https://www.tpg.ch/fr/acheter'],
 [/l[ée]man pass/i,'Léman Pass','https://www.lemanpass.com/points-de-vente/'],
 [/\btcl\b/i,'TCL','https://www.tcl.fr/'],
 [/sibra/i,'Sibra','https://www.sibra.fr/'],
 [/m r[ée]so|mobilit[ée]s m|\btag\b|tougo/i,'M réso','https://www.reso-m.fr/'],
 [/\btac\b/i,'TAC','https://tac-mobilites.fr/'],
 [/synchro/i,'Synchro','https://synchro.grandchambery.fr'],
 [/ond[ée]a/i,'Ondéa','https://www.ondea-bus.fr'],
 [/star['’]?t|thonon/i,"Star't",'https://www.star-t.fr'],
 [/j.?y ?bus/i,"J'ybus",'https://www.jybus.fr/'],
 [/^PACO autocars/i,'PACO','https://paco.fr/'],
 [/rubis/i,'Rubis','https://www.rubis.grandbourg.fr/'],
 [/[ée]va['’]?d|^evian$/i,"ÉVA'D",'https://www.evad.fr/'],
 [/chamonix/i,'Chamonix Bus','https://www.montblancbus.transdev.com/reseau/chamonix-bus/'],
 [/proxim ?iti/i,'Proxim iTi','https://www.proximiti.fr'],
 [/mobi['’]?vals/i,"Mobi'Vals",'https://www.mobivals.fr/'],
 [/\btra\b|albertville/i,'TRA Mobilité','https://savoie.transdev.com/'],
 [/duobus/i,'Duobus','https://www.duobus.fr/'],
 [/ruban/i,'Ruban','https://www.rubantransport.com/'],
 [/l['’]?va\b/i,"L'va",'http://www.lva-mobilite.fr'],
 [/colibri/i,'Colibri','https://www.cotiere-mobilite.com/colibri/le-reseau/'],
 [/coqueligo/i,'CoqueliGO','https://www.coqueligo.fr/'],
 [/tout['’]?enbus/i,"Tout'enbus",'https://www.toutenbus.fr'],
 [/trans['’]?cab/i,"Trans'Cab",'https://www.stabus.fr/fr/'],
 [/mont[ée]libus/i,'Montélibus','http://www.montelibus.fr'],
 [/maelis/i,'Maelis','https://www.maelis.eu'],
 [/t['’]?cap/i,"T'CAP",'https://www.t-cap.mobi/'],
 [/velay/i,'Mobilité en Velay','https://www.mobilite.lepuyenvelay.fr'],
 [/\brlv\b/i,'RLV Mobilités','https://rlv-mobilites.fr/'],
 [/star roanne/i,'Star Roanne','https://www.bus-star.com/'],
 [/tain-tournon/i,'Le Bus','https://www.archeagglo.fr/'],
 [/smtut|thiers/i,'SMTUT','http://www.bus-tut.com'],
 [/cit[ée]a|valence romans/i,'Citéa','https://www.citea.fr/'],
 [/\bstas\b|saint-[ée]tienne m[ée]tropole/i,'STAS','https://www.reseau-stas.fr/'],
 [/\bt2c\b|clermont auvergne m[ée]tropole/i,'T2C','https://www.t2c.fr/'],
 [/cars? r[ée]gion|\btam\b/i,'Cars Région','https://www.laregionvoustransporte.fr/']
];
// Prix officiels du titre « 1 voyage » TCL (ticket rechargeable), à partir du 01/09/2026 : guide tarifaire TCL mai 2026 (tcl.fr).
// La zone exacte d'un trajet n'est pas connue de l'application : les prix sont présentés par zones, jamais additionnés ni choisis à la place du voyageur.
const TCL_FARES={from:'2026-09-01',checkedAt:'2026-11-17',source:'https://www.tcl.fr/sites/default/files/2026-05/TCL_Campagne_Unification_Guide_Tarifaire_Mai2026_W.pdf',
 rows:[['Zones 1 et 2','2,10 €'],['2 zones voisines (sauf zone 1)','1,60 €'],['Toutes zones sauf zone 1','2,50 €'],['Toutes zones','3,70 €']]};
// Lien « navigation » : ouvre l'application de guidage du téléphone (Google Maps, voix et suivi en direct) avec départ et arrivée déjà remplis.
function navLink(doc,a,b,mode){
 const link=el(doc,'a','cp-hub-walk-map-link cp-hub-nav',mode==='bicycling'?'🧭 Guidage vocal (Google Maps, vélo)':'🧭 Guidage vocal (Google Maps, à pied)');
 link.href='https://www.google.com/maps/dir/?api=1&origin='+encodeURIComponent(a.lat+','+a.lon)+'&destination='+encodeURIComponent(b.lat+','+b.lon)+'&travelmode='+mode+'&dir_action=navigate';
 link.target='_blank';link.rel='noopener noreferrer';return link;
}
function ticketLink(provider){
 const name=String(provider||'').trim();if(!name)return null;
 // « Star Roanne » avant « Star't » : même racine.
 const hit=(/star roanne/i.test(name)?TICKET_LINKS.find(x=>x[1]==='Star Roanne'):null)||TICKET_LINKS.find(x=>x[0].test(name));
 return hit?{label:hit[1],url:hit[2]}:{label:'Oùra',url:'https://www.oura.com/'};
}
function ticketLinks(j){
 const seen=new Map();
 (j.legs||[]).forEach((l,i)=>{if(l.kind==='walk'||(j.price&&j.price.legFares&&j.price.legFares[i]))return;
  const t=ticketLink(l.provider);if(t&&!seen.has(t.url))seen.set(t.url,t);});
 return [...seen.values()];
}
const dayScheduleTablesCache=new Map();
root.addEventListener?.('convoyage-memory-pressure',()=>{
 reverseGeocodeCache.clear();
 dayScheduleTablesCache.clear();
 root.__cpHubFeedCache?.clear();
});
async function gtfsFeedForDaySchedule(raw){
 const key=JSON.stringify([raw.serviceDate,raw.networkUrls]);
 let entry=dayScheduleTablesCache.get(key);
 if(!entry||Date.now()>=entry.expiresAt){
  const loader=root.CPGTFSLoader;
  if(typeof loader?.loadResource!=='function')return null;
  entry={expiresAt:Infinity};
  entry.promise=loader.loadResource({format:'GTFS',url:raw.networkUrls[0],fallbackUrls:raw.networkUrls.slice(1)},
   {fetcher:(url,init)=>gtfsCacheFetch(root,url,init),indexServiceDates:[raw.serviceDate],retainSourceTables:true,maxFileBytes:80*1024*1024});
  dayScheduleTablesCache.set(key,entry);
  entry.promise.then(feed=>{
   if(feed)entry.expiresAt=Date.now()+GTFS_CACHE_TTL_MS;
   else if(dayScheduleTablesCache.get(key)===entry)dayScheduleTablesCache.delete(key);
  },()=>{
   if(dayScheduleTablesCache.get(key)===entry)dayScheduleTablesCache.delete(key);
  });
 }
 dayScheduleTablesCache.delete(key);
 dayScheduleTablesCache.set(key,entry);
 trimMemoryCache(dayScheduleTablesCache,lowMemoryDevice()?1:2);
 return entry.promise;
}
async function gtfsTablesForDaySchedule(raw){
 return dayScheduleTables(await gtfsFeedForDaySchedule(raw));
}
function dayScheduleTables(feed){
 const pl=root.CPSibraPlanner;
 if(!feed||typeof pl?.parseGtfsCsv!=='function')return null;
 if(!feed.dayScheduleTables){
  const csv=name=>pl.parseGtfsCsv(feed.files?.[name]||'')||[];
  feed.dayScheduleTables={stops:csv('stops.txt'),trips:csv('trips.txt'),routes:csv('routes.txt'),
   stop_times:csv('stop_times.txt'),calendar:csv('calendar.txt'),calendar_dates:csv('calendar_dates.txt')};
 }
 return feed.dayScheduleTables;
}
// Plusieurs fournisseurs (suisses via transport.opendata.ch/OJP — catégorie « B »/« T »/etc.
// collée devant le numéro —, mais aussi certains réseaux français comme Star't Thonon) renvoient
// un nom de ligne préfixé par le code du mode, redondant avec le mode déjà affiché à côté
// (« Bus B 82 », « Bus B C » au lieu de « Bus 82 », « Bus C »). On retire ce préfixe dès qu'il en
// reste un identifiant de ligne après lui, pour tout transport (France comme Suisse) — une ligne
// réellement nommée par une seule lettre (ex. ligne de bus/tram « B » sans numéro ni suite) n'a
// jamais d'espace derrière et n'est donc jamais touchée.
const BUS_LINE_PREFIX_RE=/^(b|bus|nfb|nfo|kb|exb)\s+(\S.*)$/i;
function stripBusLinePrefix(l){
 if(l.mode!=='Bus'||!l.line)return l;
 const m=String(l.line).trim().match(BUS_LINE_PREFIX_RE);
 if(!m)return l;
 return {...l,line:m[2].trim()};
}
// Ces deux arrêts identifient le service Star't C même après le retrait générique ci-dessus
// (le fournisseur y ajoutait parfois « but » après la lettre de ligne).
const THONON_C_URL='https://www.star-t.fr/se-deplacer/lignes-et-horaires/ligne-bus-c-0';
function thononCStops(l){
 return /^(?:thonon les bains )?les arts$/.test(scheduleLabel(l.from))&&
  /^(?:thonon(?: les bains)? )?serres mun(?:icipales)?$/.test(scheduleLabel(l.to));
}
// 29/11/2026 : le couple d'arrêts ci-dessus n'identifie qu'UN segment de la ligne C (celui observé au
// départ) ; tout autre trajet sur cette même ligne (ex. Pinsons → Les Arts, constaté sur une fiche réelle)
// doit être reconnu aussi, sans dépendre des noms exacts des arrêts — mais sans se fier au seul nom de
// ligne « C » (trop générique : d'autres réseaux en France ont aussi une ligne C sans rapport). On vérifie
// à la place que les deux points tombent dans la zone déjà câblée pour Star't Thonon.
const THONON_BOUNDS=(LOCAL_GTFS_NETWORKS.find(([id])=>id==='start_thonon')||[])[3]||null;
function thononArea(l){
 const a=pt(l.fromPoint),b=pt(l.toPoint);
 return !!THONON_BOUNDS&&[a,b].every(point=>point&&nearTransportBounds(point,THONON_BOUNDS,1500));
}
function normalizeThononBus(o){
 const l=stripBusLinePrefix(o);
 if(l.mode!=='Bus'||!/^c(?: but)?$/.test(scheduleLabel(l.line)))return l;
 const exact=thononCStops(l);
 if(!exact&&!thononArea(l))return l;
 return {...l,line:'C',provider:"Star't Thonon",...(exact?{terminus:'Saint-Disdille Campings'}:{})};
}
const TCL_LINE_BASE='https://at374.github.io/convoyage-app/data/tcl-lines/';
let tclManifestPromise=null,tclManifestAt=0;
async function tclLineSource(raw){
 if(!tclManifestPromise||Date.now()-tclManifestAt>3600000){
  tclManifestAt=Date.now();
  tclManifestPromise=(async()=>{
   for(const url of [TCL_LINE_BASE+'manifest.json','https://raw.githubusercontent.com/at374/convoyage-app/main/data/tcl-lines/manifest.json']){
    try{const response=await root.fetch(url,{cache:'no-store'});
     if(!response.ok)continue;
     const j=await response.json();
     if(j?.schemaVersion===1&&j.lines&&Object.keys(j.lines).length>76)return j.lines;
    }catch(_){}
   }
   return null;
  })();
 }
 const lines=await tclManifestPromise;
 if(!lines){tclManifestAt=Date.now()-3500000;return null;}
 const label=scheduleLabel(raw.line);
 const matches=Object.entries(lines).filter(([k])=>scheduleLabel(k)===label);
 if(matches.length!==1)return null;
 const file=matches[0][1]?.file;
 if(typeof file!=='string'||!/^[a-f0-9]{24}-[a-f0-9]{16}\.zip$/.test(file))return null;
 return {...raw,tclLine:false,networkUrls:[TCL_LINE_BASE+file,
  'https://raw.githubusercontent.com/at374/convoyage-app/main/data/tcl-lines/'+file]};
}
// 21/12/2026 (Laurent : « Tous les horaires » indisponible sur Tram A M Réso alors que le flux
// mreso-grenoble est bien chargé) : quand deux réseaux locaux se chevauchent géographiquement (ex. M Réso
// Grenoble et M Réso Grésivaudan, dont les bounds se recouvrent autour de Grenoble) et que le nom d'agence
// réel du GTFS/OTP2 ne permet toujours pas de trancher (cf. commentaire plus bas), l'ancienne version
// abandonnait purement et simplement (comme s'il n'y avait aucun réseau local) au lieu d'essayer les
// candidats restants un par un. scheduleSourceCandidatesForLeg() renvoie maintenant la liste ORDONNÉE de
// toutes les sources plausibles ; scheduleSourceForLeg() ne garde que la première (compat. des usages qui
// n'affichent qu'une métadonnée, ex. la date du bouton) et le bouton « Tous les horaires » lui-même essaie
// chaque candidat jusqu'à trouver un qui renvoie réellement des horaires (voir plus bas).
function scheduleSourceForLeg(l,useRaw=true){
 return scheduleSourceCandidatesForLeg(l,useRaw)[0]||null;
}
function scheduleSourceCandidatesForLeg(l,useRaw=true){
 l=normalizeThononBus(l);
 const raw=l.gtfsRaw;
 const tclEvidence=[l.provider,raw?.network].some(v=>/\btcl\b/i.test(String(v||'')))||
  (raw?.networkUrls||[]).some(url=>/\/tcl-lyon\.zip(?:$|\?)/i.test(String(url)));
 if(tclEvidence&&l.line){
  const serviceDate=raw?.serviceDate||parisDayParts(l.departure)?.day;
  if(serviceDate)return [{tclLine:true,network:'TCL',sourceUrl:'https://www.tcl.fr/',serviceDate,
   line:String(l.line).trim().replace(/^(?:bus|metro|métro|tram|tramway|funiculaire)\s+/i,''),
   fromPoint:pt(l.fromPoint),toPoint:pt(l.toPoint),fromName:l.from,toName:l.to,
   networkUrls:raw?.networkUrls||['https://at374.github.io/convoyage-app/data/gtfs/tcl-lyon.zip'],
   ...(useRaw&&hasExactSchedule(raw)?{routeId:raw.routeId,from:raw.from,to:raw.to}:{})}];
  return [];
 }
 if(useRaw&&hasExactSchedule(raw))return [raw];
 const date=parisDayParts(l.departure)?.day;
 const fromPoint=pt(l.fromPoint),toPoint=pt(l.toPoint);
 if(!date||!l.line)return [];
 const name=String(l.provider||'');
 const national=/sncf|\bter\b/i.test(name)?'sncf':/flixbus/i.test(name)?'flixbus':/blablacar.*bus/i.test(name)?'blablacarBus':null;
 const resource=nationalResourceForTrip(root.CP_NATIONAL_GTFS_RESOURCES,national,fromPoint,toPoint)||
  root.CP_NATIONAL_GTFS_RESOURCES?.[national];
 if(scheduleLabel(l.line)==='c'&&thononCStops(l)){
  const network='Star’t Thonon';
  return [{network,networkUrls:[
   'https://at374.github.io/convoyage-app/data/gtfs/start-thonon.zip',
   'https://www.data.gouv.fr/api/1/datasets/r/7cbb883b-d0cb-4bc7-b2e0-7537afdbc86e'
  ],serviceDate:date,routeId:'C',from:'T_BDC2',to:'T_SerrM2',sourceUrl:THONON_C_URL}];
 }
 const voiron={lat:45.373,lon:5.589};
 const isVoiron31=String(l.line).trim()==='31'&&[fromPoint,toPoint].every(point=>point&&meters(point,voiron)<=5000);
 const provider=scheduleLabel(name);
 // Le nom d'opérateur réel (agency.txt du GTFS/OTP2, ex. « M Réso - Métropole Grenobloise ») est presque
 // toujours plus long ou formulé différemment que le libellé interne court (« M Réso Grenoble ») : exiger
 // que ce libellé commence par le nom d'opérateur complet ne correspond quasiment jamais en pratique, et
 // désactivait silencieusement le bouton « Tous les horaires » pour des réseaux pourtant câblés (constaté
 // sur M Réso Grenoble). Le découpage géographique (bounds) identifie déjà le réseau de façon fiable ; le
 // nom ne sert plus qu'à départager les rares cas où plusieurs réseaux voisins se recouvrent — et quand
 // même ce départage échoue (ex. « M Réso - Métropole Grenobloise » ne matche ni l'alias Grenoble ni
 // Grésivaudan à cause du mot « Métropole » intercalé), on ne tranche plus arbitrairement : chaque réseau
 // encore en lice devient un candidat à essayer (voir le bouton « Tous les horaires » plus bas).
 const boundsMatches=LOCAL_GTFS_NETWORKS.filter(([,,,bounds])=>
  ![fromPoint,toPoint].some(point=>point&&!nearTransportBounds(point,bounds,200)));
 let matches=boundsMatches;
 if(boundsMatches.length>1&&provider){
  const named=boundsMatches.filter(([id,label])=>{
   const aliases=[scheduleLabel(id),scheduleLabel(label)];
   return aliases.some(alias=>alias===provider||provider.includes(alias)||alias.includes(provider)||
    (provider.length>=3&&alias.startsWith(provider+' ')));
  });
  if(named.length)matches=named;
 }
 // 21/12/2026 : quand plusieurs candidats restent en lice, les essayer dans l'ordre de déclaration ferait
 // souvent télécharger/analyser de gros réseaux régionaux ou nationaux (ex. Trenitalia France, Cars Région
 // Isère — bounds très larges) avant d'atteindre le bon réseau urbain, local et donc bien plus spécifique
 // (ex. mreso_grenoble). Essayer d'abord les bounds les plus petites (les plus précises) tombe presque
 // toujours juste en premier et évite ces téléchargements inutiles.
 const area=([,,,bounds])=>Math.max(0,bounds[2]-bounds[0])*Math.max(0,bounds[3]-bounds[1]);
 if(matches.length>1)matches=[...matches].sort((a,b)=>area(a)-area(b));
 const files=isVoiron31?['mreso-voironnais.zip']:matches.map(m=>m[2]);
 const commonNetworkUrls=raw?.networkUrls||[];
 const resourceUrls=resource?[resource.url,...(resource.fallbackUrls||[])]:[];
 const base={serviceDate:raw?.serviceDate||date,line:String(l.line),fromPoint,toPoint,fromName:l.from,toName:l.to};
 const sources=files.map(file=>({...base,networkUrls:[...new Set([
  ...commonNetworkUrls,
  'https://at374.github.io/convoyage-app/data/gtfs/'+file,
  'https://raw.githubusercontent.com/at374/convoyage-app/main/data/gtfs/'+file,
  'https://raw.githubusercontent.com/at374/convoyage-app/feature/transports-aura-suisse/data/gtfs/'+file,
  ...resourceUrls
 ])]}));
 // 29/12/2026 (Laurent, FlixBus 766 « grille indisponible ») : pour SNCF, FlixBus et BlaBlaCar le fichier national
 // passe AVANT les réseaux locaux du secteur ; en simple secours, il n'était jamais lu.
 if(!files.length||resource){
  const networkUrls=[...new Set([...commonNetworkUrls,...resourceUrls])];
  if(networkUrls.length)sources[resource?'unshift':'push']({...base,networkUrls});
 }
 return sources;
}
// 20/12/2026 (Laurent : « la recherche aller se fige encore » — mission Annemasse, 400 propositions GTFS) :
// scheduleLabel() est une fonction pure (normalisation Unicode + regex), mais rank() l'appelle dans des
// comparaisons O(n²) entre trajets (sameTransitSequence, overlappingBusJourney…) — les mêmes noms de ligne/
// arrêt reviennent des dizaines de fois dans un lot de 400 propositions, donc des centaines de milliers
// d'appels identiques à .normalize('NFD') (coûteux) au lieu de quelques centaines réellement distincts.
// Un cache par valeur d'entrée élimine ce travail répété sans changer aucun résultat.
const scheduleLabelCache=new Map();
function scheduleLabel(value){
 const key=value==null?'':value;
 let v=scheduleLabelCache.get(key);
 if(v===undefined){
  v=String(key).normalize('NFD').replace(/[\u0300-\u036f]/g,'')
   .toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
  if(scheduleLabelCache.size>=5000)scheduleLabelCache.clear();
  scheduleLabelCache.set(key,v);
 }
 return v;
}
const daySchedulesByFeed=new WeakMap();
async function dayScheduleForLeg(raw){
 if(raw?.tclLine){
  const full=await tclLineSource(raw);
  if(full){
   let rows=await dayScheduleForLeg(full).catch(()=>[]);
   // Exact platform IDs may cover only one boarding position in the full line feed.
   // Keep exact departures and also resolve named/geolocated stops on the same line.
   // The stop sequence in datedInterurbanRides enforces the requested direction.
   if(full.routeId&&full.from&&full.to&&(full.fromName||full.fromPoint)&&(full.toName||full.toPoint)){
    const additional=await dayScheduleForLeg({...full,routeId:null,from:null,to:null}).catch(()=>[]);
    rows=uniqueDayScheduleRows([...rows,...additional]);
   }
   if(rows.length)return rows;
  }
  // Existing clipped feed can prove individual times but not a complete TCL grid.
  return [];
 }
 if(!raw?.networkUrls?.length||!raw.serviceDate)return [];
 const feed=await gtfsFeedForDaySchedule(raw);
 if(!feed)return [];
 const indexer=root.CPGTFSIndex;
 const exact=raw.routeId&&raw.from&&raw.to;
 const indexed=!!(exact&&feed.index&&typeof indexer?.directTrips==='function');
 const key=JSON.stringify(exact
  ?[indexed?'index':'tables',String(raw.routeId),String(raw.from),String(raw.to)]
  :['stops',scheduleLabel(raw.line),scheduleLabel(raw.fromName),scheduleLabel(raw.toName),pt(raw.fromPoint),pt(raw.toPoint)]);
 let cache=daySchedulesByFeed.get(feed);
 if(!cache){cache=new Map();daySchedulesByFeed.set(feed,cache);}
 if(cache.has(key))return cache.get(key).map(row=>({...row}));
 let rows;
 if(indexed){
  const seconds=time=>time.split(':').reduce((sum,part)=>sum*60+Number(part),0);
  const route=feed.index.routeById?.get(String(raw.routeId));
  // BlaBlaCar Bus assigns a distinct route ID to each coach, even between the
  // same two stops. The full route description may differ because of stops
  // before/after this segment; keep all departures on this operator's line.
  const coachAgency=scheduleLabel(route?.route_short_name)==='blablacar bus'?route.agency_id:null;
  rows=indexer.directTrips(feed.files,feed.index,raw.serviceDate,String(raw.from),String(raw.to))
   .filter(ride=>{
    if(String(ride.routeId)===String(raw.routeId))return true;
    const candidate=coachAgency!==null&&feed.index.routeById.get(String(ride.routeId));
    return candidate&&candidate.agency_id===coachAgency&&
     scheduleLabel(candidate.route_short_name)==='blablacar bus';
   })
   .map(ride=>({trip_id:ride.tripId,departureSeconds:seconds(ride.departure),arrivalSeconds:seconds(ride.arrival),terminus:ride.terminus||ride.headsign||null}));
 }else{
  const tables=dayScheduleTables(feed),pl=root.CPSibraPlanner;
  if(!tables||typeof pl?.datedInterurbanRides!=='function')return [];
  rows=dayScheduleFromTables(raw,tables,pl);
  if(rows.length){
   const terminals=new Map();
   const tripIds=new Set(rows.map(row=>row.trip_id));
   for(const stop of tables.stop_times){
    if(!tripIds.has(stop.trip_id))continue;
    const previous=terminals.get(stop.trip_id);
    if(!previous||Number(stop.stop_sequence)>Number(previous.stop_sequence))terminals.set(stop.trip_id,stop);
   }
   const names=new Map(tables.stops.map(stop=>[stop.stop_id,stop.stop_name]));
   rows=rows.map(row=>({...row,terminus:names.get(terminals.get(row.trip_id)?.stop_id)||null}));
  }
 }
 const schedule=uniqueDayScheduleRows(rows);
 cache.set(key,schedule);
 trimMemoryCache(cache,lowMemoryDevice()?16:24);
 return schedule.map(row=>({...row}));
}
function dayScheduleFromTables(raw,tables,pl){
 const rides=(route,from,to)=>pl.datedInterurbanRides(tables,raw.serviceDate,String(route),String(from),String(to));
 let rows=[];
 if(raw.routeId&&raw.from&&raw.to)rows=rides(raw.routeId,raw.from,raw.to);
 else if(raw.line){
  const matchingStops=(point,name)=>{
   const label=scheduleLabel(name);
   // Plusieurs fournisseurs (dont Star't Thonon) libellent un arrêt « Ville, Nom de l'arrêt » (ex. « Thonon-les-Bains,
   // Pinsons ») alors que stop_name dans le GTFS local ne porte que le nom de l'arrêt (« Pinsons ») : sans ce
   // deuxième essai sur la partie après la dernière virgule, aucun arrêt ne matchait jamais par le nom pour ce
   // réseau (seul le repli par distance pouvait fonctionner, de façon moins fiable) — constaté le 29/11/2026 sur
   // la ligne C (Pinsons → Les Arts), en dehors du seul couple Les Arts/Serres Mun. déjà câblé en dur ailleurs.
   const parts=String(name||'').split(',');
   const shortLabel=parts.length>1?scheduleLabel(parts[parts.length-1]):null;
   const stops=tables.stops.flatMap(stop=>{
    const position=pt({lat:stop.stop_lat,lon:stop.stop_lon});
    const distance=point&&position?meters(point,position):null;
    const stopLabel=scheduleLabel(stop.stop_name);
    const named=(!!label&&stopLabel===label)||(!!shortLabel&&stopLabel===shortLabel);
    return named||(distance!==null&&distance<=100)?[{id:stop.stop_id,named,distance}]:[];
   });
   const named=stops.filter(stop=>stop.named&&(!point||stop.distance!==null&&stop.distance<=300));
   return (named.length?named:stops.filter(stop=>stop.distance!==null&&stop.distance<=100))
    .sort((a,b)=>(a.distance||0)-(b.distance||0)).slice(0,4);
  };
  const line=scheduleLabel(raw.line);
  const routes=tables.routes.filter(route=>[route.route_short_name,route.route_long_name,route.route_id]
   .some(name=>name&&line===scheduleLabel(name)));
  const fromStops=matchingStops(raw.fromPoint,raw.fromName);
  const toStops=matchingStops(raw.toPoint,raw.toName);
  for(const route of routes){
   for(const from of fromStops){
    for(const to of toStops){
     if(from.id!==to.id)rows.push(...rides(route.route_id,from.id,to.id));
    }
   }
  }
 }
 return rows;
}
function uniqueDayScheduleRows(rows){
 return [...new Map(rows.map(r=>[r.departureSeconds+':'+r.arrivalSeconds+':'+(r.terminus||''),r])).values()]
  .sort((a,b)=>a.departureSeconds-b.departureSeconds||a.arrivalSeconds-b.arrivalSeconds);
}
function hmFromSeconds(sec){
 if(!Number.isFinite(sec))return '?';
 return String(Math.floor(sec/3600)%24).padStart(2,'0')+':'+String(Math.floor(sec/60)%60).padStart(2,'0');
}
function walkingEndpoint(leg,task,side){
 const point=pt(leg[side+'Point']),target=pt(task?.[side]);
 const atMission=point&&target&&meters(point,target)<=SAME_POINT_M;
 const name=atMission&&task[side+'Name']?task[side+'Name']:leg[side];
 const address=atMission?String(task[side+'Address']||'').trim():'';
 const approximate=atMission&&(side==='from'?task.approximateFrom:task.approximateTo);
 return {point,name,address,approximate:!!approximate};
}
function directionForLeg(leg,task){
 const terminal=String(leg.terminus||'').trim();
 const candidate=terminal||String(leg.headsign||'').trim();
 const direction=/^(?:direction\s*[:–-]?\s*)?\d+$/i.test(candidate)?'':candidate;
 if(leg.kind==='walk'||leg.mode!=='Bus')return direction;
 const normalized=s=>String(s||'').trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
  .replace(/[^a-z0-9]+/g,' ').trim();
 const d=normalized(direction);
 const cities=[task?.fromCity,task?.toCity,...[leg.from,leg.to].filter(x=>String(x).includes(',')).map(x=>String(x).split(',')[0])];
 const cityOnly=!terminal&&!!d&&cities.some(city=>normalized(city)===d);
 if(!/^(?:(?:bus|ligne) )?0?31(?: voiron)?$/.test(normalized(leg.line)))return cityOnly?'':direction;
 if(/^(?:voiron )?leprince ringuet$/.test(d))return 'Leprince Ringuet';
 const generic=!d||/^(?:direction )?voiron(?: 38| 38500)?$/.test(d)||cityOnly;
 if(!generic)return direction;

 // Sens vérifié dans le GTFS voironnais : gare → Louis Néel → Leprince Ringuet.
 // Les variantes du libellé des arrêts ne changent pas l’ordre de la course.
 const stop=value=>normalized(value).replace(/(?:^| )(?:de )?voiron(?= |$)/g,' ').trim().replace(/ +/g,' ');
 const points=[pt(leg.fromPoint),pt(leg.toPoint)].filter(Boolean);
 const inVoiron=p=>p.lat>=45.34&&p.lat<=45.40&&p.lon>=5.55&&p.lon<=5.62;
 const local=points.length>0||[task?.fromCity,task?.toCity,leg.from,leg.to,d].some(v=>/\bvoiron\b/.test(normalized(v)));
 if(local&&points.every(inVoiron)&&
  /^(?:sncf|gare(?: routiere)?(?: sncf)?(?: nord)?|gare nord)$/.test(stop(leg.from))&&
  /^(?:louis neel|blanchisseries?|leprince ringuet)$/.test(stop(leg.to)))return 'Leprince Ringuet';
 return /^voiron(?: 38| 38500)?$/.test(d)||cityOnly?'':direction;
}
function missingWalkLabels(journey,task){
 const legs=journey.legs||[];
 if(!legs.length)return [];
 const uncovered=(a,b)=>!pt(a)||!pt(b)||meters(pt(a),pt(b))>SAME_POINT_M;
 const labels=[];
 if(task?.from&&uncovered(task.from,legs[0].fromPoint))labels.push('Approche à pied non calculée');
 if(task?.to&&uncovered(legs.at(-1).toPoint,task.to))labels.push('Marche finale non calculée');
 if(legs.some((l,i)=>i>0&&!isFoot(l)&&!isFoot(legs[i-1])&&uncovered(legs[i-1].toPoint,l.fromPoint)))
  labels.push('Marche de correspondance non calculée');
 return labels;
}
function extraWalksComplete(journey,task){
 const legs=journey?.legs||[];
 if(!legs.length||!pt(task?.from)||!pt(task?.to))return false;
 const connected=(a,b,tolerance=SAME_POINT_M)=>!!pt(a)&&!!pt(b)&&meters(pt(a),pt(b))<=tolerance;
 const tolerance=side=>['gps','adresse'].includes(task[side+'Precision'])?1:SAME_POINT_M;
 if(!connected(pointMarcheP21(pt(task.from)),legs[0].fromPoint,tolerance('from'))||!connected(legs.at(-1).toPoint,pointMarcheP21(pt(task.to)),tolerance('to')))return false;
 if(legs.some((l,i)=>i>0&&!connected(legs[i-1].toPoint,l.fromPoint)))return false;
 if(legs.some(l=>l.kind==='walk'&&(!finite(l.distanceMeters)||l.distanceMeters<0||!finite(l.durationSeconds)||l.durationSeconds<0||
  !Number.isFinite(ms(l.departure))||!Number.isFinite(ms(l.arrival))||Math.abs(ms(l.arrival)-ms(l.departure)-l.durationSeconds*1000)>1000||
  Number.isFinite(task.walkMaxMeters)&&l.distanceMeters>task.walkMaxMeters)))return false;
 return !(journey.missing||[]).some(reason=>/marches?.*(?:non calculée|en cours de calcul|sans durée)|positions? GPS.*(?:inconnue|non vérifiées)/i.test(reason));
}
function walkStatusLabel(journey,labels){
 if(journey.computing)return 'Marches en cours de calcul';
 const missing=journey.missing||[];
 if(missing.some(reason=>reason.includes('quota de la fiche')))return labels.join(' · ')+' (itinéraire non vérifié)';
 if(missing.some(reason=>reason.includes('erreur du moteur piéton')))return labels.join(' · ')+' (erreur du moteur piéton)';
 return labels.join(' · ');
}
async function retryMissingWalks(journey,task,router,fareFor,regional){
 const missing=(journey.missing||[]).filter(reason=>!/^marches? .*non calculée|^marches en cours de calcul/i.test(reason));
 // 20/12/2026 (Laurent : Epagny Metz-Tessy → Saint-Baldoph, bus Synchro trouvé mais marche résiduelle
 // non calculée faute de budget restant dans le premier passage) : cette repasse disposait déjà d'un
 // routeur piéton frais mais jamais de la comparaison bus/tram local (regional non transmis à
 // completeWalks), si bien qu'une marche encore trop longue au moment de cette repasse ne pouvait plus
 // jamais être remplacée par un bus — seulement reconfirmée ou écartée telle quelle. On transmet
 // maintenant le même agrégateur local (déjà chargé en cache par la première tentative, donc rapide ici).
 const route=await completeWalks({...journey,missing,computing:false},task,router,undefined,regional);
 return {...assess(route,task,fareFor),price:journey.price};
}
// 25/12/2026 (Laurent : « les transports de la même ligne ne doivent pas être séparés en deux ») : deux courses
// consécutives de la même ligne, même sens, au même arrêt, sont présentées dans un seul bloc — le changement de
// véhicule reste écrit (arrêt, heure de descente, heure de reprise), rien n'est effacé.
function sameLineContinuation(a,b,task=null){
 if(!a||!b||a.kind==='walk'||b.kind==='walk'||a.kind==='scooter'||b.kind==='scooter')return false;
 const n=v=>String(v||'').trim().toLowerCase();
 return !!n(a.line)&&n(a.line)===n(b.line)&&a.mode===b.mode&&n(a.provider)===n(b.provider)&&
  n(directionForLeg(a,task))===n(directionForLeg(b,task));
}
function groupSameLine(legs,task=null){
 const groups=[];
 for(const [i,l] of legs.entries()){
  const g=groups[groups.length-1];
  if(g&&sameLineContinuation(g[g.length-1].leg,l,task))g.push({leg:l,index:i});else groups.push([{leg:l,index:i}]);
 }
 return groups;
}
// 25/12/2026 (Laurent : « il faut éliminer tous les doublons dont les heures des trajets sont très rapprochées ») :
// départ ET arrivée à moins de 10 min d'un trajet déjà gardé = doublon. On garde le meilleur : confirmé, puis
// programmé, moins de véhicules, plus court, moins de marche.
const NEAR_DUPLICATE_MS=10*60000;
function dropNearDuplicates(journeys,already=[]){
 const state=j=>j.feasible?0:j.scheduled?1:j.computing?3:2,rides=j=>(j.legs||[]).filter(l=>!isFoot(l)).length;
 const near=(a,b)=>Math.abs(ms(a.departure)-ms(b.departure))<NEAR_DUPLICATE_MS&&Math.abs(ms(a.arrival)-ms(b.arrival))<NEAR_DUPLICATE_MS;
 const kept=[];
 for(const j of [...journeys].sort((a,b)=>state(a)-state(b)||rides(a)-rides(b)||a.durationMinutes-b.durationMinutes||(a.walkMeters||0)-(b.walkMeters||0)))
  if(!kept.some(k=>near(k,j))&&!already.some(k=>near(k,j)))kept.push(j);
 const keep=new Set(kept);
 return journeys.filter(j=>keep.has(j));
}
// 29/12/2026 (Laurent) : lignes entièrement à la demande (toutes les courses du GTFS), signalées quel que soit le moteur.
// Consigne publiée par le réseau dans la fiche de la ligne (routes.txt, route_desc).
const TAD_LIGNES={'Cars Région Ain|A10':{telephone:'04 8000 7000',delai:'Au plus tard la veille 12h ; pour un lundi, le vendredi 12h (lundi–samedi 8h–19h, hors jours fériés)'}};
// Toutes les autres lignes entièrement à la demande : liste refaite chaque jour depuis les GTFS publiés.
const TAD_COMPLETES=new Set();
let tadDemande=false;
function chargerTad(vue){
 if(tadDemande||!vue?.fetch)return;
 tadDemande=true;
 try{vue.fetch('data/gtfs/tad-lignes.json').then(r=>r.ok?r.json():[]).then(l=>{for(const k of l||[])TAD_COMPLETES.add(k);}).catch(()=>{tadDemande=false;});}catch(_){tadDemande=false;}
}
function tadEtape(l){
 if(!l||l.kind==='walk'||l.kind==='scooter')return null;
 const ligne=TAD_LIGNES[String(l.provider||'').trim()+'|'+String(l.line||'').trim()];
 if(ligne)return ligne;
 if(!l.onDemand&&!TAD_COMPLETES.has(String(l.provider||'').trim()+'|'+String(l.line||'').trim()))return null;
 const note=bookingNote(l.provider,l.line);
 return {telephone:(note.match(/\b0\d(?: ?\d){8}\b/)||[null])[0],delai:null};
}
function bandeauTad(doc,telephone,delai){
 const bandeau=el(doc,'span','cp-hub-tad-alerte','⚠ TAD à réserver avant');
 const numero=el(doc,telephone?'a':'small',null,telephone?'☎ '+telephone:'Numéro sur la fiche horaire de la ligne');
 if(telephone){numero.href='tel:'+telephone.replace(/\s/g,'');if(numero.addEventListener)numero.addEventListener('click',e=>e.stopPropagation());}
 bandeau.appendChild(numero);
 if(delai)bandeau.appendChild(el(doc,'small',null,delai));
 return bandeau;
}
// 27/12/2026 (Laurent, style A) : trajet avec transport à la demande → bandeau rouge et numéro de réservation.
function alerteTad(j){
 const note=[...(j.missing||[]),...(j.reasons||[])].find(r=>String(r).startsWith('📞'));
 const etape=(j.legs||[]).map(tadEtape).find(Boolean);
 if(!note&&!j.flexBooking&&!etape)return null;
 return {telephone:(String(note||'').match(/\b0\d(?: ?\d){8}\b/)||[null])[0]||etape?.telephone||null};
}
// 28/12/2026 (Laurent) : horaires de l'année écoulée reconduits tant que les nouveaux ne sont pas publiés.
function alerteHorairesReconduits(j){
 for(const l of j.legs||[]){const m=String(l&&l.headsign||'').match(/\(horaires (\d{4})\)/);if(m)return '⚠ Attention : horaires de '+m[1]+' ('+(Number(m[1])+1)+' pas encore sorti)';}
 return null;
}
function card(doc,j,labels,expanded=false,task=null){
 j=expireMappyPrice({...j,legs:j.legs.map(normalizeThononBus)});
 const c=el(doc,'details','cp-hub-card'+(j.feasible?' ok':j.scheduled?' sched':' warn'));
 if(expanded)c.open=true;
 const s=el(doc,'summary');
 if(labels&&labels.length)s.appendChild(el(doc,'span','cp-hub-chip',labels.join(' · ')));
 const reconduit=alerteHorairesReconduits(j);
 if(reconduit)s.appendChild(el(doc,'span','cp-hub-tad-alerte',reconduit));
 const tad=alerteTad(j);
 if(tad)s.appendChild(bandeauTad(doc,tad.telephone));
 s.appendChild(el(doc,'strong','cp-hub-times',clock(j.departure)+' → '+clock(j.arrival)+' · '+durationText(j.durationMinutes)));
 // 22/11/2026 (Laurent : « marquer en petit en dessous de l'heure l'adresse exacte de départ et d'arrivée, pour
 // éviter toute erreur de trajet ») : jusqu'ici le nom des extrémités n'apparaissait que dans le détail de
 // chaque étape, une fois la carte ouverte. On le reprend ici, visible dès le titre de la carte (fermée ou
 // non) — c'est déjà l'adresse la plus précise connue (celle de la mission, ou la marche GPS précise ci-dessous
 // si l'adresse de la mission est approximative).
 if(j.legs&&j.legs.length){
  const startName=j.legs[0]&&j.legs[0].from,endName=j.legs[j.legs.length-1]&&j.legs[j.legs.length-1].to;
  if(startName||endName)s.appendChild(el(doc,'small','cp-hub-endpoints',(startName||'?')+' → '+(endName||'?')));
 }
 // Prix affiché seulement s'il est réellement connu et vérifié : plus de mention « Prix à confirmer » ni de prix partiel.
 if(j.price.status!=='unknown')s.appendChild(el(doc,'span','cp-hub-price',j.price.label));
 if(j.price.status==='unknown')for(const t of ticketLinks(j)){
  const link=el(doc,'a','cp-hub-ticket','🎟️ '+t.label);link.href=t.url;link.target='_blank';link.rel='noopener noreferrer';
  link.title='Acheter le billet ou consulter le prix : '+t.label;link.setAttribute('aria-label','Acheter le billet sur '+t.label);
  if(link.addEventListener)link.addEventListener('click',e=>e.stopPropagation());s.appendChild(link);}
 const followers=new Set(groupSameLine(j.legs,task).flatMap(g=>g.slice(1).map(x=>x.index)));
 s.appendChild(el(doc,'span','cp-hub-modes',groupSameLine(j.legs,task).map(g=>({...g[0].leg,arrival:g[g.length-1].leg.arrival})).map(l=>{const icon=ICON[l.mode]||'🚏';if(l.kind==='walk')return icon+' '+durationText(Math.max(1,Math.round((l.durationSeconds||0)/60)));if(l.aChoisir)return '🛴/🚕 au choix';const line=l.line?' '+l.line:'';const times=Number.isFinite(ms(l.departure))&&Number.isFinite(ms(l.arrival))?' '+clock(l.departure)+'–'+clock(l.arrival):'';return icon+line+times;}).join(' › ')));
 for(const [i,l] of j.legs.entries()){
  if(l.kind==='walk'||followers.has(i)&&(!j.price?.legFares?.[i]||j.price.legFares[i].covered)||!['Bus','Car','Tram','Métro','Train'].includes(l.mode))continue;
  const direction=directionForLeg(l,task);
  const showedDirection=l.mode==='Bus'&&direction&&direction!==l.line;
  if(showedDirection)
   s.appendChild(el(doc,'small','cp-hub-endpoints',['Bus',l.line,'· Direction',direction].filter(Boolean).join(' ')));
  const f=j.price?.legFares?.[i];
  // 24/12/2026 (Laurent : « les bus sont répétés 2 fois au début dans l'étiquette ») : quand la ligne « Bus X ·
  // Direction … » ci-dessus est déjà affichée pour cette étape, elle commence déjà par le mode et la ligne —
  // les répéter ici (« Bus X Sibra Annecy · Tarif… ») double inutilement le texte. On ne les reprend donc que
  // si cette ligne de direction n'a PAS été affichée (autres modes, ou bus sans direction distincte résolue),
  // pour que l'étiquette du tarif garde un contexte (mode + ligne) même seule.
  if(f&&finite(f.amount)&&f.amount>=0&&/^(EUR|CHF)$/.test(f.currency)&&f.source)
   s.appendChild(el(doc,'small','cp-hub-leg-fare',(showedDirection?[l.provider]:[l.mode,l.line,l.provider]).filter(Boolean).join(' ')+' · '+(f.covered?'Correspondance incluse':(f.plafond?'Tarif : au plus ':'Tarif : ')+f.amount.toFixed(2).replace('.',',')+(f.currency==='EUR'?' €':' CHF'))));
 }
 s.appendChild(el(doc,'span','cp-hub-status',(j.feasible?'✅ ':j.scheduled?'🕒 ':'⚠️ ')+j.status+(j.slackMinutes!=null?' · '+(j.lateArrival?'retard '+durationText(j.latenessMinutes):j.deadlineEstimated?'avance avant fermeture estimée de l’agence ('+clock(j.deadlineMs)+')':'avance')+(j.lateArrival?'':' '+signedDurationText(j.slackMinutes))+' (marge '+durationText(j.marginMinutes)+')':'')));
 const walkLabels=missingWalkLabels(j,task);
 if(walkLabels.length)s.appendChild(el(doc,'small','cp-hub-endpoints','🚶 '+walkStatusLabel(j,walkLabels)));
 if(!j.feasible)s.appendChild(el(doc,'small','cp-hub-reason',j.statusDetail));
 c.appendChild(s);
 // Le détail et les polylignes SVG sont construits uniquement à la première ouverture.
 // Les cartes fermées restent légères, même si les moteurs renvoient beaucoup de trajets.
 let bodyBuilt=false,bodyNode=null;
 const releaseBody=()=>{
  if(!bodyNode)return;
  for(const map of bodyNode.querySelectorAll('svg.cp-hub-map')){map.__cpTiles?.disconnect();map.__cpDisposeMap?.();}
  bodyNode.remove();bodyNode=null;bodyBuilt=false;
 };
 const buildBody=()=>{
  if(bodyBuilt)return;
  bodyBuilt=true;
  const body=el(doc,'div','cp-hub-body');bodyNode=body;
  // Aide à la recherche de billet, juste sous le lien SNCF Connect (qui n'accepte pas de lien pré-rempli) :
  // noms exacts des gares à coller. Gare de départ = début du premier trajet SNCF, arrivée = fin du dernier.
  // Même aide pour tout réseau dont le billet s'achète sur un site (SNCF Connect, Cars Région, FlixBus, BlaBlaCar Bus…) : noms des arrêts à coller dans le site qui s'ouvre.
  const helpLabels=[...new Set(j.legs.filter((x,k)=>x.kind!=='walk'&&x.kind!=='scooter'&&!(j.price.legFares&&j.price.legFares[k])&&x.from&&x.to).map(x=>ticketLink(x.provider)?.label).filter(Boolean))];
  for(const netLabel of helpLabels){
   const netLegs=j.legs.filter((x,k)=>x.kind!=='walk'&&x.kind!=='scooter'&&!(j.price.legFares&&j.price.legFares[k])&&ticketLink(x.provider)?.label===netLabel&&x.from&&x.to);
   if(!netLegs.length||j.price.status!=='unknown')continue;
   const from=netLegs[0].from,to=netLegs[netLegs.length-1].to;
   const place=netLabel==='SNCF Connect'?['gare','gares']:['arrêt','arrêts'];
   if(netLabel==='TCL'&&String(netLegs[0].departure||'').slice(0,10)>=TCL_FARES.from){
    const tbox=el(doc,'div','cp-hub-search-help');
    tbox.appendChild(el(doc,'strong',null,'🎟️ Ticket TCL « 1 voyage » · prix selon les zones'));
    for(const [zone,price] of TCL_FARES.rows)tbox.appendChild(el(doc,'small',null,zone+' : '+price));
    const src=el(doc,'a','cp-hub-ticket','Grille officielle TCL (vérifiée le 17/11/2026)');src.href=TCL_FARES.source;src.target='_blank';src.rel='noopener noreferrer';tbox.appendChild(src);
    body.appendChild(tbox);continue;
   }
   const box=el(doc,'div','cp-hub-search-help');
   box.appendChild(el(doc,'strong',null,'🎟️ Chercher le prix sur '+netLabel));
   box.appendChild(el(doc,'small',null,'Départ « '+from+' » · arrivée « '+to+' » · '+dayText(netLegs[0].departure)+' vers '+clock(netLegs[0].departure)+'.'));
   for(const [label,text] of [['📋 Copier '+(netLabel==='SNCF Connect'?'la gare':'l’arrêt')+' de départ',from],['📋 Copier '+(netLabel==='SNCF Connect'?'la gare':'l’arrêt')+' d’arrivée',to]]){
    const b=el(doc,'button','cp-hub-copy',label);b.type='button';
    b.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();
     try{const w=doc.defaultView,n=w&&w.navigator;
      if(n&&n.clipboard&&n.clipboard.writeText)n.clipboard.writeText(text).then(()=>{b.textContent='✅ Copié';},()=>{b.textContent='Copie impossible';});
      else{const t=doc.createElement('textarea');t.value=text;doc.body.appendChild(t);t.select();doc.execCommand('copy');t.remove();b.textContent='✅ Copié';}
     }catch(_){b.textContent='Copie impossible';}});
    box.appendChild(b);}
   body.appendChild(box);
  }
  const ol=el(doc,'ol','cp-hub-legs');
 let lineBlock=null;
 const terByStart=terChains(j.legs),sncfByStart=terChains(j.legs,isSncfLeg),terByIndex=new Map();
 for(const chain of terByStart.values()){
  const known=chain.indexes.every(i=>j.price?.legFares?.[i]&&!j.price.legFares[i].plafond);
  const quote=known?null:quoteTerChain(chain);
  for(const i of chain.indexes)terByIndex.set(i,{chain,quote,first:i===chain.indexes[0]});
 }
 // Si tous les tronçons ont un tarif, le prix devient visible dans le résumé sans saisie.
 const completed=(!['verified','free','plafond'].includes(j.price.status)&&sncfByStart.size)?completeSncfPrice(j).catch(()=>null):Promise.resolve(null);
 completed.then(p=>{
  if(p)j.price=p;
  if(p&&p.status!=='unknown'){
   const existing=s.querySelector('.cp-hub-price');
   if(existing)existing.textContent=p.label;
   else s.insertBefore(el(doc,'span','cp-hub-price',p.label),s.querySelector('.cp-hub-modes'));
  }
 }).catch(()=>{});
 for(const [legIndex,l] of j.legs.entries()){
  const direction=directionForLeg(l,task);
  if(followers.has(legIndex)&&lineBlock){
   const prev=j.legs[legIndex-1];
   lineBlock.appendChild(el(doc,'div','cp-hub-sameline','🔁 Même ligne : changement de véhicule, descente à '+(prev.to||'?')+' à '+clock(prev.arrival)+', reprise'+(prev.to===l.from?'':' à '+(l.from||'?'))+' à '+clock(l.departure)+' → '+clock(l.arrival)+' '+(l.to||'?')));
   continue;
  }
  const li=el(doc,'li',l.kind==='walk'?'walk':'ride');
  lineBlock=li;
  const legTitle=el(doc,'strong',null,(ICON[l.mode]||'🚏')+' '+(l.aChoisir?'Trop loin à pied'+(l.distanceMeters!=null?' · ≈ '+(l.distanceMeters/1000).toFixed(1).replace('.',',')+' km':''):l.kind==='scooter'?'Trottinette'+(l.distanceMeters!=null?' '+(l.distanceMeters/1000).toFixed(1).replace('.',',')+' km':'')+(l.durationSeconds!=null?' · '+durationText(Math.max(1,Math.round(l.durationSeconds/60)))+' (estimé)':''):l.kind==='walk'?'Marche'+(l.distanceMeters!=null?' '+Math.round(l.distanceMeters)+' m':'')+(l.durationSeconds!=null?' · '+durationText(Math.max(1,Math.round(l.durationSeconds/60))):''):[l.mode,l.line,l.provider&&l.provider!==l.line?'('+l.provider+')':'',direction&&direction!==l.line?'→ direction '+direction:['Bus','Train','Car'].includes(l.mode)?'→ terminus non renseigné':''].filter(Boolean).join(' ')));
  li.appendChild(legTitle);
  const tadLigne=tadEtape(l);
  if(tadLigne)li.appendChild(bandeauTad(doc,tadLigne.telephone,tadLigne.delai));
  if(!direction&&l.mode==='Train'&&/SNCF/i.test(l.provider||'')&&/^\d+$/.test(String(l.headsign||'').trim())){
   root.CPSncfFallback?.terminusForLeg?.(l).then(value=>{
    if(value)legTitle.textContent=legTitle.textContent.replace('terminus non renseigné','direction '+value);
   }).catch(()=>{});
  }else if(!direction&&['Bus','Train','Car'].includes(l.mode)){
   // 29/11/2026 : le fournisseur en direct (OTP2/TripGo/OJP) ne renvoie pas toujours de terminus/headsign
   // (constaté sur Star't Thonon), alors que le GTFS local déjà téléchargé pour "Tous les horaires" le
   // connaît (trip_headsign). On réutilise cette même source pour compléter la direction affichée, en
   // retrouvant la course par son horaire de départ (le GTFS ne porte pas d'identité de trajet partagée
   // avec le fournisseur en direct).
   const depMinute=parisDayParts(l.departure)?.minute;
   const raw=Number.isFinite(depMinute)?scheduleSourceForLeg(l):null;
   if(raw?.networkUrls?.length){
    dayScheduleForLeg(raw).then(rows=>{
     const depSeconds=depMinute*60;
     const ride=rows.filter(row=>row.terminus)
      .sort((a,b)=>Math.abs(a.departureSeconds-depSeconds)-Math.abs(b.departureSeconds-depSeconds))[0];
     if(ride&&Math.abs(ride.departureSeconds-depSeconds)<=120){
      legTitle.textContent=legTitle.textContent.replace('terminus non renseigné','direction '+ride.terminus);
     }
    }).catch(()=>{});
   }
  }
  li.appendChild(el(doc,'div',null,clock(l.departure)+' '+(l.from||'?')+' → '+clock(l.arrival)+' '+(l.to||'?')+(l.agilePublishedDeparture?' · Heure à l’arrêt, départ affiché par l’opérateur à '+l.agilePublishedDeparture+' · arrivée au plus tard':'')+(l.delayMinutes?' · retard annoncé +'+durationText(l.delayMinutes):'')));
  const ter=terByIndex.get(legIndex),fare=j.price?.legFares?.[legIndex];
  if(ter?.quote||(!fare&&isSncfLeg(l))){
   const note=ter?.quote?terCheck(doc,ter.chain,ter.quote,!ter.first):el(doc,'div','cp-hub-note','💶 Recherche du prix du billet…');
   li.appendChild(note);
   completed.then(async p=>{
    const f=p?.legFares?.[legIndex];
    if(f&&/Mappy/.test(f.source||'')) {
     // Wait for the TER note (if any), then replace it with the actual public fare.
     if(ter?.quote)await ter.quote.catch(()=>null);
     const ch=[...sncfByStart.values()].find(c=>c.indexes.includes(legIndex));
     note.textContent=f.covered?'💶 Correspondance incluse dans le billet '+ch.from+' → '+ch.to:'💶 Billet SNCF '+ch.from+' → '+ch.to+' : '+f.amount.toFixed(2).replace('.',',')+' € · Mappy · plein tarif';
    }else if(!ter?.quote)note.textContent='💶 Prix SNCF non confirmé pour cet itinéraire.';
   }).catch(()=>{});
  }
  // Le prix déjà obtenu (comparateur, Mappy, relevé ou grille) se trouve lui aussi juste sous les horaires.
  if(fare&&isSncfLeg(l)&&!ter?.quote&&finite(fare.amount))li.appendChild(el(doc,'div','cp-hub-note',(fare.covered?'💶 Correspondance incluse'+(ter?' dans le billet '+ter.chain.from+' → '+ter.chain.to:''):(ter?'💶 Billet TER '+ter.chain.from+' → '+ter.chain.to+' : ':fare.plafond?'💶 Tarif : au plus ':'💶 Tarif : ')+fare.amount.toFixed(2).replace('.',',')+(fare.currency==='EUR'?' €':' CHF'))+' · '+fare.source+(fare.tarif2026?' · à confirmer pour 2027':'')));
  if(sncfByStart.has(legIndex)){
   const chain=sncfByStart.get(legIndex),extra=el(doc,'details','cp-hub-steps');
   extra.appendChild(el(doc,'summary',null,'Vérifier ou corriger le prix du billet'));
   extra.appendChild(mappyLien(doc,chain));extra.appendChild(releveBloc(doc,chain));
   li.appendChild(extra);
  }
  if(/flixbus/i.test(String(l.provider||'')))li.appendChild(flixbusCheck(doc,l));
  if(l.gtfsLineNotices&&Date.now()-l.gtfsLineNotices.timestamp<=BOARDING_REALTIME_MAX_AGE){
   const notes=el(doc,'details','cp-hub-steps');
   notes.appendChild(el(doc,'summary',null,'Informations de ligne et d’arrêt ('+l.gtfsLineNotices.messages.length+')'));
   for(const message of l.gtfsLineNotices.messages)notes.appendChild(el(doc,'p','cp-hub-note',message));
   li.appendChild(notes);
  }
  if(l.gtfsBoardingUpdate&&Date.now()-l.gtfsBoardingUpdate.timestamp<=BOARDING_REALTIME_MAX_AGE){
   li.appendChild(el(doc,'small',null,(l.gtfsBoardingUpdate.source||'GTFS-RT')+(l.gtfsBoardingUpdate.estimated?' · retard estimé à la montée : +':' · retard à la montée : +')+durationText(l.gtfsBoardingUpdate.minutes)+' (flux temps réel)'));
  }
  if(l.aChoisir)li.appendChild(choixRelais(doc,l));
  else if(l.kind==='scooter'){
   li.appendChild(el(doc,'small',null,'Tracé calculé (OpenStreetMap, mode vélo) · durée estimée à '+(l.speedKmh||j.scooterSpeedKmh||15)+' km/h : réglages de l’application'));
   const sm=mapSvg(doc,{legs:[l]});
   if(sm){sm.setAttribute('class','cp-hub-map cp-hub-walk-map');sm.setAttribute('aria-label','Carte du trajet en trottinette (OpenStreetMap)');li.appendChild(sm);}
   const sa=pt(l.fromPoint),sb=pt(l.toPoint);
   if(sa&&sb){const link=el(doc,'a','cp-hub-walk-map-link','🛴 Voir le trajet en trottinette');
    link.href='https://www.openstreetmap.org/directions?engine=fossgis_osrm_bike&route='+encodeURIComponent(sa.lat+','+sa.lon+';'+sb.lat+','+sb.lon);
    link.target='_blank';link.rel='noopener noreferrer';li.appendChild(link);
    li.appendChild(navLink(doc,sa,sb,'bicycling'));}
   if(Array.isArray(l.steps)&&l.steps.length){const guide=el(doc,'details','cp-hub-steps');
    guide.appendChild(el(doc,'summary',null,'🧭 Guidage · '+l.steps.length+' étape'+(l.steps.length>1?'s':'')));
    const st=el(doc,'ol',null);for(const x of l.steps)st.appendChild(el(doc,'li',null,x.text+(x.meters>0?' · '+(x.meters>=1000?(x.meters/1000).toFixed(1).replace('.',',')+' km':x.meters+' m'):'')));
    guide.appendChild(st);li.appendChild(guide);}
  }
  else if(l.kind==='walk'){
   li.appendChild(el(doc,'small',null,l.walkSource==='valhalla'?'Itinéraire piéton calculé (OpenStreetMap)':'Marche calculée par '+j.source));
   for(const [side,title] of [['from','Départ'],['to','Arrivée']]){
    const {point,name,address,approximate}=walkingEndpoint(l,task,side);
    const row=el(doc,'div','cp-hub-walk-address',title+' : '+(address||name||'point inconnu'));
    li.appendChild(row);
    if(address&&!approximate)continue;
    if(approximate&&address)row.appendChild(el(doc,'small',null,'Adresse de la mission · point de marche approximatif'));
    if(!point){row.appendChild(el(doc,'small',null,'Adresse exacte et GPS indisponibles'));continue;}
    const coordinates=point.lat.toFixed(6)+', '+point.lon.toFixed(6);
    const detail=el(doc,'small',null,'Adresse exacte indisponible · GPS '+coordinates);
    row.appendChild(detail);
    reverseGeocodeFR(doc.defaultView,point.lat,point.lon).then(result=>{
     if(result&&result.distanceMeters!==null&&result.distanceMeters<=50)
      detail.textContent='Adresse à proximité du point GPS : '+result.label+' · GPS '+coordinates;
    });
   }
   if(nearP21(pt(l.toPoint))||nearP21(pt(l.fromPoint))||(legIndex===0&&nearP21(pt(task?.from)))||(legIndex===j.legs.length-1&&nearP21(pt(task?.to)))){
    const n=el(doc,'div','cp-hub-p21',null);
    n.setAttribute('style','border:1px solid #f5b400;border-radius:10px;padding:8px 10px;margin:8px 0;background:rgba(245,180,0,.12)');
    n.appendChild(el(doc,'strong',null,'⚠️ Marche vers/depuis le parking P21 (Genève, secteur France)'));
    n.appendChild(el(doc,'p',null,'À pied : il faut passer à l’intérieur de l’aéroport, par l’agent de sécurité puis la douane française. Montrez impérativement le contrat de convoyage et une pièce d’identité.'));
    n.appendChild(el(doc,'p',null,'Autre solution, plus coûteuse : prendre un taxi devant l’aéroport, qui vous emmène jusqu’au sous-sol du parking P21.'));
    li.appendChild(n);}
   // Carte dédiée à cette marche, zoomée sur le trajet à pied (la carte d'ensemble est trop large pour voir les marches).
   const wm=mapSvg(doc,{legs:[l]});
   if(wm){wm.setAttribute('class','cp-hub-map cp-hub-walk-map');
    wm.setAttribute('aria-label','Carte de la marche '+(l.from||'départ')+' vers '+(l.to||'arrivée')+' (OpenStreetMap)');
    li.appendChild(wm);}
   // Bouton sous la carte de CHAQUE marche : ouvre cette marche en grand.
   const wa=pt(l.fromPoint),wb=pt(l.toPoint);
   if(wa&&wb){
    const walkNo=j.legs.slice(0,legIndex+1).filter(x=>x.kind==='walk').length;
    const link=el(doc,'a','cp-hub-walk-map-link','🚶 Voir la marche '+walkNo);
    link.href='https://www.openstreetmap.org/directions?engine=fossgis_osrm_foot&route='+encodeURIComponent(wa.lat+','+wa.lon+';'+wb.lat+','+wb.lon);
    link.target='_blank';link.rel='noopener noreferrer';li.appendChild(link);
    li.appendChild(navLink(doc,wa,wb,'walking'));
   }
   if(Array.isArray(l.steps)&&l.steps.length){
   // Guidage pas à pas fourni par le service piéton OpenStreetMap (jamais reconstruit ni inventé).
   const guide=el(doc,'details','cp-hub-steps');
   guide.appendChild(el(doc,'summary',null,'🧭 Guidage à pied · '+l.steps.length+' étape'+(l.steps.length>1?'s':'')));
   const steps=el(doc,'ol',null);
   for(const st of l.steps)steps.appendChild(el(doc,'li',null,st.text+(st.meters>0?' · '+(st.meters>=1000?(st.meters/1000).toFixed(1).replace('.',',')+' km':st.meters+' m'):'')));
   guide.appendChild(steps);li.appendChild(guide);
   }
  }
  else{const f=j.price.legFares?.[legIndex]||null;if(f&&!isSncfLeg(l))li.appendChild(el(doc,'small',null,(f.covered?'Correspondance incluse':(f.plafond?'Tarif : au plus ':'Tarif : ')+f.amount.toFixed(2).replace('.',',')+(f.currency==='EUR'?' €':' CHF'))+' · '+f.source));
   // Le carnet rechargeable Ondéa est utilisable sur les lignes 400–419, contrairement au M-ticket.
   // Ne pas présenter son prix d'achat comme le coût d'un trajet unique.
   if(!f&&/^ond[ée]a\b/i.test(String(l.provider||''))&&/^(?:40\d|41\d)$/.test(String(l.line||'').trim()))
    {const note=el(doc,'small','cp-hub-fare-option','Option : carnet de 10 voyages à 14,50 € sur carte Pass Ondéa. QR/M-ticket non acceptés sur ces lignes. ');
     const link=el(doc,'a',null,'Conditions officielles Ondéa');link.href='https://www.ondeagrandlac.fr/titres/titres-pour-tous-tarifs-applicables-du-1er-juillet-2026/titre-10-voyages';link.target='_blank';link.rel='noopener noreferrer';note.appendChild(link);li.appendChild(note);}
   // 21/11/2026 (demande Laurent) : bouton « tous les horaires » pour chaque ligne régionale/locale GTFS —
   // généralisé à toute fiche mission, plus seulement Y51 Albertville. Nécessite les métadonnées GTFS
   // brutes (networkUrls/routeId/arrêts/date) posées par fromGTFS() sur les trajets locaux (localNetworks).
   const raw=scheduleSourceForLeg(l);
   {
    const dayBtn=el(doc,'button','cp-hub-dayline','🕒 Tous les horaires '+(l.line||l.mode)+' du '+dayText(l.departure||raw?.serviceDate));
    dayBtn.type='button';
    dayBtn.setAttribute('data-ride-key',signature({legs:[l]}));
    dayBtn.setAttribute('aria-expanded','false');
    const dayRes=el(doc,'div','cp-hub-dayline-result');dayRes.setAttribute('aria-live','polite');
    let dayOpen=false;
    dayBtn.addEventListener('click',e=>{
     e.preventDefault();e.stopPropagation();
     if(dayBtn.disabled)return;
     // 21/11/2026 : deuxième clic doit replier (le clic ne faisait que relancer la même requête sans jamais
     // vider dayRes, donc le bouton semblait ne « rien faire » au second clic — signalé par Laurent).
     if(dayOpen){dayOpen=false;dayBtn.setAttribute('aria-expanded','false');dayRes.replaceChildren();return;}
     dayOpen=true;
     dayBtn.setAttribute('aria-expanded','true');
     dayBtn.disabled=true;dayRes.textContent='Chargement des horaires…';
     const showSource=()=>{
      dayRes.textContent='Grille complète indisponible dans la fiche. ';
      const source=raw?.sourceUrl?{url:raw.sourceUrl,label:raw.network}:ticketLink(l.provider);
      if(source){
       const link=el(doc,'a',null,'Consulter les horaires sur '+source.label);
       link.href=source.url;link.target='_blank';link.rel='noopener noreferrer';dayRes.appendChild(link);
      }
     };
     dayScheduleForLeg(raw).catch(()=>[]).then(async rows=>{
      if(rows.length||!raw?.routeId)return rows;
      // 21/12/2026 : quand plusieurs réseaux locaux se chevauchent sans que le nom d'agence permette de
      // trancher (ex. M Réso Grenoble/Grésivaudan), on essaie chaque candidat à la suite et on garde le
      // premier qui renvoie réellement des horaires, au lieu d'abandonner après un seul essai arbitraire.
      for(const candidate of scheduleSourceCandidatesForLeg(l,false)){
       try{const found=await dayScheduleForLeg(candidate);if(found.length)return found;}catch(_){}
      }
      return [];
     }).then(rows=>{
      dayRes.textContent='';
      if(!rows.length){showSource();return;}
      dayRes.appendChild(el(doc,'strong',null,rows.length+' départ'+(rows.length>1?'s':'')+' le '+(raw?.serviceDate||parisDayParts(l.departure)?.day)+' :'));
      const ul=el(doc,'ul',null);
      for(const row of rows)ul.appendChild(el(doc,'li',null,hmFromSeconds(row.departureSeconds)+' → '+hmFromSeconds(row.arrivalSeconds)+(row.terminus?' · direction '+row.terminus:'')));
      dayRes.appendChild(ul);
      dayRes.appendChild(el(doc,'small',null,'Horaires théoriques officiels (GTFS '+(l.provider||raw?.network||'')+'). Circulation réelle non vérifiée.'));
     }).catch(showSource)
      .finally(()=>{dayBtn.disabled=false;});
    });
    li.appendChild(dayBtn);li.appendChild(dayRes);
   }
  }
  ol.appendChild(li);
 }
 body.appendChild(ol);

 // Accès à une vraie carte pour chaque marche : le schéma SVG n'est pas une carte de rues.
 const svg=j.scooterOnly?null:mapSvg(doc,j);if(svg)body.appendChild(svg);
 else if(!j.scooterOnly)body.appendChild(el(doc,'p','cp-hub-note','Schéma indisponible : tracé GPS insuffisant.'));
 // 25/12/2026 (Laurent : « ça doit seulement apparaître dans le diagnostic ») : motifs techniques, tarif manquant et
 // sources sont repliés ; les retards et alertes réels restent visibles sur la fiche.
 const diag=el(doc,'details','cp-hub-diag');diag.appendChild(el(doc,'summary',null,'🩺 Diagnostic'));
 if(j.price.status==='unknown')diag.appendChild(el(doc,'p','cp-hub-note','Source tarifaire manquante : '+j.price.missingSources.join(', ')+'.'));
 if(j.delays.length)body.appendChild(el(doc,'p','cp-hub-note','Retards signalés : '+j.delays.join(', ')));
 if(j.alerts.length)body.appendChild(el(doc,'p','cp-hub-note','Alertes : '+j.alerts.join(' · ')));
 if(j.feasible)diag.appendChild(el(doc,'p','cp-hub-note',j.statusDetail));
 // 22/11/2026 (Laurent : aucun moyen de voir pourquoi un trajet est « Transport non confirmé » — le résumé
 // masque volontairement cp-hub-reason depuis le 20/11/2026 (style.css : .cp-hub-card>summary .cp-hub-reason
 // {display:none!important}), et jusqu'ici la raison n'était montrée dans le corps déplié QUE pour un trajet
 // réalisable. Résultat : un trajet non confirmé n'affichait sa raison NULLE PART dans l'interface, même
 // déplié — obligeant à deviner. On l'affiche maintenant dans le corps déplié pour un trajet non confirmé
 // aussi, clairement préfixé pour ne pas le confondre avec les horaires théoriques/temps réel.
 else if(!j.scheduled&&j.statusDetail)diag.appendChild(el(doc,'p','cp-hub-note cp-hub-reason-body','⚠️ Non confirmé : '+j.statusDetail));
 diag.appendChild(el(doc,'small','cp-hub-src','Sources : '+j.sources.join(', ')+(j.dataDate?' · données '+j.dataDate:'')));
 body.appendChild(diag);
  c.appendChild(body);
 };
 if(c.addEventListener)c.addEventListener('toggle',()=>{if(c.open)buildBody();else releaseBody();});
 // Environnements DOM sans événement toggle : construction au clic sur le résumé.
 if(s.addEventListener)s.addEventListener('click',event=>{
  if(!c.open){if(!bodyBuilt)buildBody();return;}
  if(event.defaultPrevented||event.target?.closest?.('a,button,input,select,textarea'))return;
  // Close explicitly so the summary can keep its viewport position rather than
  // letting the browser choose a new scroll anchor inside the collapsed body.
  if(!s.getBoundingClientRect||!event.preventDefault)return;
  event.preventDefault();
  const top=s.getBoundingClientRect().top;
  const scrollParents=[];
  const scrolling=doc.scrollingElement;
  for(let parent=c.parentElement;parent;parent=parent.parentElement){
   if(parent===scrolling)continue;
   const overflow=doc.defaultView?.getComputedStyle(parent).overflowY;
   if(/auto|scroll|overlay/.test(overflow||''))scrollParents.push(parent);
  }
  if(scrolling)scrollParents.push(scrolling);
  c.open=false;
  releaseBody();
  for(const parent of scrollParents){
   const delta=s.getBoundingClientRect().top-top;
   if(Math.abs(delta)>0.5)parent.scrollTop+=delta;
  }
 });
 // Une carte déjà ouverte à son insertion ne déclenche pas toujours toggle.
 // Construire immédiatement le contenu de la première proposition visible.
 if(c.open)buildBody();
 return c;
}
// Transports à la demande : information seulement (réservation obligatoire, aucun horaire ni prix affiché comme trajet).
const TAD=[
 {"name":"TGM à la demande (Grand Montauban)","bounds":[43.85,1.15,44.2,1.6],"url":"https://montgm.com/transports-a-la-demande/","bookingUrl":"https://libellule.reservations.cityway.fr/LIBELLULE/fr-fr","phone":"05 63 63 05 35","status":"À réserver — prise en charge non confirmée","note":"Lundi–samedi de 7 h à 19 h, hors jours fériés. Réservation obligatoire. L’opérateur indique une possibilité de réservation jusqu’à 2 h avant le départ. Vérifier les arrêts, la zone desservie et le créneau auprès de TGM."},
 {"name":"TGM à la demande PMR (Grand Montauban)","bounds":[43.85,1.15,44.2,1.6],"url":"https://montgm.com/transport-a-la-demande-pmr/","bookingUrl":"https://libellule.reservations.cityway.fr/LIBELLULE/fr-fr","phone":"05 63 63 05 35","status":"Adhésion obligatoire — prise en charge non confirmée","note":"Service réservé aux adhérents éligibles. Sur réservation, du lundi au samedi de 7 h à 19 h hors jours fériés. Confirmer le créneau et le délai de réservation auprès de TGM."},
 {name:'Flexi (Synchro mobilités, Grand Chambéry)',bounds:[45.45,5.75,45.65,6.15],url:'https://synchro.grandchambery.fr/',note:'Réservation obligatoire par téléphone (04 79 68 73 73), application ou site. Préavis : à vérifier auprès de l’opérateur.',bookingUrl:'https://synchro.grandchambery.fr/',phone:'04 79 68 73 73'},
 {name:'Cars Région Y92 / Y93 / Y94 à la demande (Cluses – Taninges – Morzine / Praz de Lys / Sixt)',bounds:[46.02,6.50,46.22,6.78],url:'https://www.laregionvoustransporte.fr/',phone:'04 8000 7000',note:'⚠️ à réserver 24 h à l’avance (la veille avant 16 h), 48 h ou plus pour un lundi (réserver le vendredi avant 16 h), 📞 numéro à appeler : 04 8000 7000 ; seuls les horaires de la fiche de ligne existent'},
 {name:'Mobéa (Ondéa Grand Lac)',bounds:[45.65,5.75,45.85,6.05],url:'https://www.ondeagrandlac.fr/',note:'Réservation obligatoire. Préavis et disponibilité à confirmer auprès de l’opérateur.',bookingUrl:'https://www.ondeagrandlac.fr/'},
 // 24/12/2026 : audit PAN AURA (petits réseaux + TAD) — CORUS (Rhône) et RésaLib (Rhône/Ain) repérés, pas de flux GTFS exploitable (réservation seule).
 // Bounds approximatifs = emprise du territoire de l’EPCI (source : Banatic/INSEE), à affiner si un flux GTFS apparaît un jour.
 {name:'CORUS (Ouest Rhodanien, Tarare)',bounds:[45.90,4.22,46.15,4.62],url:'https://www.ouestrhodanien.fr/transport-a-la-demande/',phone:'04 74 05 06 60',note:'Réservation obligatoire (inscription préalable requise). Préavis et créneaux à confirmer auprès de la COR.'},
 {name:'RésaLib (CA Villefranche Beaujolais Saône)',bounds:[45.88,4.58,46.10,4.75],url:'https://www.buslibellule.com/resalib/',phone:'0 800 350 380',note:'Réservation obligatoire. Complément à la demande du réseau Libellule ; préavis à confirmer auprès de l’opérateur.'}
];
const PIPA_TAD=[
 {name:'Cars Région A10 · Ambérieu-en-Bugey ↔ Lagnieu ↔ PIPA',line:'A10',url:'https://www.laregionvoustransporte.fr/cars-region/cars-region-de-lain/ligne/a10-amberieu-en-bugey-lagnieu-pipa/',
  bookingUrl:'https://aura.manett-ondemand.cityway.fr/',timetableUrl:'https://www.laregionvoustransporte.fr/cars-region/cars-region-de-lain/ligne/a10-amberieu-en-bugey-lagnieu-pipa/',phone:'04 8000 7000',
  note:'TAD sur horaires et arrêts précis publiés. Réservation obligatoire au plus tard la veille avant 12 h (hors week-ends et jours fériés). Service lundi–samedi hors jours fériés. Le trajet et l’heure de prise en charge doivent être confirmés par l’opérateur.',status:'À réserver — horaire et prise en charge non confirmés'},
 {name:'Cars Région A11 · Meximieux ↔ PIPA',line:'A11',url:'https://www.laregionvoustransporte.fr/cars-region/cars-region-de-lain/ligne/a11-meximieux-pipa/',
  bookingUrl:'https://aura.manett-ondemand.cityway.fr/',timetableUrl:'https://www.laregionvoustransporte.fr/cars-region/cars-region-de-lain/ligne/a11-meximieux-pipa/',phone:'04 8000 7000',
  note:'TAD sur horaires et arrêts précis publiés. Réservation obligatoire au plus tard la veille avant 12 h (hors week-ends et jours fériés). Service lundi–samedi hors jours fériés. Le trajet et l’heure de prise en charge doivent être confirmés par l’opérateur.',status:'À réserver — horaire et prise en charge non confirmés'}
];
function endpointText(x){
 if(typeof x==='string')return x;
 if(!x||typeof x!=='object')return '';
 return [x.address,x.label,x.name,x.city,x.town,x.from,x.to,x.from_address,x.to_address].filter(v=>typeof v==='string').join(' ');
}
// Grilles Proxim iTi publiées le 24 août 2026. Chaque ligne de course contient
// [index de l’arrêt, départ indiqué, arrivée maximale], en minutes locales. -1 : cellule vide.
// Les colonnes de correspondance (TER et bus 180/330/370) sont exclues.
const PROXIMITI_OFFICIAL=root.CP_PROXIMITI_460_461||{calendar:{},routes:{},stops:[]};
const PROXIMITI_STOPS=[
 ["Amancy Chef-lieu",46.073897,6.329154],
 ["Amancy L'Ardoisie",46.070492,6.343323],
 ["Amancy Les Prés",46.066481,6.343189],
 ["Amancy Sur Amancy",46.07194,6.326955],
 ["Amancy Vallières",46.069584,6.319944],
 ["Arenthon Lot. du Môle",46.081821,6.363848],
 ["Ayze Centre Nautique",46.076926,6.424861],
 ["Bonneville Agora",46.077322,6.412989],
 ["Bonneville Autoroute D1205",46.071875,6.426101],
 ["Bonneville Av. Genève",46.081811,6.404156],
 ["Bonneville Busard",46.073597,6.436115],
 ["Bonneville EHPAD",46.07997,6.405833],
 ["Bonneville Gare",46.077887,6.41667],
 ["Bonneville Hôtel de Ville",46.077575,6.408054],
 ["Bonneville Knodel",46.059414,6.388884],
 ["Bonneville Lac",46.067568,6.419282],
 ["Bonneville Martin Pêcheur",46.073182,6.431234],
 ["Bonneville P+R IUFM",46.074828,6.402262],
 ["Bonneville PA des Bordets",46.073293,6.424847],
 ["Bonneville Pont du Borne",46.072713,6.396504],
 ["Bonneville Quartier des Îles",46.08484,6.401455],
 ["Bonneville Supermarché",46.072853,6.420516],
 ["Bonneville École Pontchy",46.068297,6.406837],
 ["La Roche-sur-Foron Broys",46.057716,6.310529],
 ["La Roche-sur-Foron Gare",46.067986,6.303527],
 ["La Roche-sur-Foron Les Sources",46.0556,6.304672],
 ["La Roche-sur-Foron Pl. de la Grenette",46.067074,6.312904],
 ["La Roche-sur-Foron Rochexpo",46.071138,6.306889],
 ["La Roche-sur-Foron Rue de la Patience",46.062683,6.321949],
 ["Marignier Av de l'industrie",46.080213,6.503454],
 ["Marignier Collège",46.08345,6.504876],
 ["Marignier Gare",46.088684,6.507788],
 ["Marignier Précision",46.07832,6.510233],
 ["Marignier ZA Prés Paris",46.07627,6.50722],
 ["Marnaz Ecotech",46.067209,6.515278],
 ["St-Laurent Chef-Lieu",46.04741,6.35829],
 ["St-Pierre-en-F. 4 Maronniers",46.063412,6.354922],
 ["St-Pierre-en-F. Blansin",46.068851,6.373247],
 ["St-Pierre-en-F. Cité",46.066097,6.388079],
 ["St-Pierre-en-F. Collège Karine Ruby",46.064648,6.364054],
 ["St-Pierre-en-F. Fruitière",46.07681,6.357059],
 ["St-Pierre-en-F. Gare",46.058587,6.374355],
 ["St-Pierre-en-F. Les Crêts",46.054498,6.366155],
 ["St-Pierre-en-F. Mairie",46.059613,6.368664],
 ["St-Pierre-en-F. Nant de By",46.059462,6.359041],
 ["St-Pierre-en-F. PAE Les Jourdies",46.074981,6.37737],
 ["St-Pierre-en-F. Stade",46.065594,6.377872],
 ["St-Pierre-en-F. Toisinges",46.072992,6.388218],
 ["St-Sixt Champs de Chant",46.053129,6.318062],
 ["St-Sixt Chef Lieu",46.052602,6.328588],
 ["Thuet Cyclamens",46.069302,6.441867],
 ["Vougy La Pratz",46.068095,6.472352],
 ["Vougy Mairie",46.066814,6.491556],
 ["Vougy Stade",46.069493,6.461937],
 ["Éteaux Charny",46.074166,6.287962],
 ["Éteaux Chef lieu",46.065664,6.295181],
 ["Éteaux Parc d'activités",46.077376,6.292318]
].map(([name,lat,lon])=>({name,lat,lon}));
const PROXIMITI_BASE_STOP_COUNT=PROXIMITI_STOPS.length;
PROXIMITI_STOPS.push(...PROXIMITI_OFFICIAL.stops.map(stop=>({...stop})));
const PROXIMITI_ROUTES={
 360:{
  'green-0':[
   [[56,375,-1],[54,375,381],[55,374,385],[24,381,387],[27,382,389],[26,387,391],[28,390,394],[25,390,399],[23,389,401],[48,392,404],[49,391,405],[35,395,408],[42,399,408],[41,401,408],[14,402,411],[22,408,415],[15,410,417],[21,411,419],[10,413,419],[6,413,420],[12,417,422],[13,418,425],[11,419,426],[20,421,428]],
   [[56,435,-1],[54,435,441],[55,434,445],[24,441,447],[27,442,449],[26,447,451],[28,450,454],[25,450,459],[23,449,461],[48,452,464],[49,451,465],[35,455,468],[42,459,468],[41,461,468],[14,462,471],[22,468,475],[15,470,477],[21,471,479],[10,473,479],[6,473,480],[12,477,482],[13,478,485],[11,479,486],[20,481,488]],
   [[56,495,-1],[54,495,501],[55,494,505],[24,501,507],[27,502,509],[26,507,511],[28,510,514],[25,510,519],[23,509,521],[48,512,524],[49,511,525],[35,515,528],[42,519,528],[41,521,528],[14,522,531],[22,528,535],[15,530,537],[21,531,539],[10,533,539],[6,533,540],[12,537,542],[13,538,545],[11,539,546],[20,541,548]],
   [[56,555,-1],[54,555,561],[55,554,565],[24,561,567],[27,562,569],[26,567,571],[28,570,574],[25,570,579],[23,569,581],[48,572,584],[49,571,585],[35,575,588],[42,579,588],[41,581,588],[14,582,591],[22,588,595],[15,590,597],[21,591,599],[10,593,599],[6,593,600],[12,597,602],[13,598,605],[11,599,606],[20,601,608]],
   [[56,675,-1],[54,675,681],[55,674,685],[24,681,687],[27,682,689],[26,687,691],[28,690,694],[25,690,699],[23,689,701],[48,692,704],[49,691,705],[35,695,708],[42,699,708],[41,701,708],[14,702,711],[22,708,715],[15,710,717],[21,711,719],[10,713,719],[6,713,720],[12,717,722],[13,718,725],[11,719,726],[20,721,728]],
   [[56,795,-1],[54,795,801],[55,794,805],[24,801,807],[27,802,809],[26,807,811],[28,810,814],[25,810,819],[23,809,821],[48,812,824],[49,811,825],[35,815,828],[42,819,828],[41,821,828],[14,822,831],[22,828,835],[15,830,837],[21,831,839],[10,833,839],[6,833,840],[12,837,842],[13,838,845],[11,839,846],[20,841,848]],
   [[56,915,-1],[54,915,921],[55,914,925],[24,921,927],[27,922,929],[26,927,931],[28,930,934],[25,930,939],[23,929,941],[48,932,944],[49,931,945],[35,935,948],[42,939,948],[41,941,948],[14,942,951],[22,948,955],[15,950,957],[21,951,959],[10,953,959],[6,953,960],[12,957,962],[13,958,965],[11,959,966],[20,961,968]],
   [[56,975,-1],[54,975,981],[55,974,985],[24,981,987],[27,982,989],[26,987,991],[28,990,994],[25,990,999],[23,989,1001],[48,992,1004],[49,991,1005],[35,995,1008],[42,999,1008],[41,1001,1008],[14,1002,1011],[22,1008,1015],[15,1010,1017],[21,1011,1019],[10,1013,1019],[6,1013,1020],[12,1017,1022],[13,1018,1025],[11,1019,1026],[20,1021,1028]],
   [[56,1035,-1],[54,1035,1041],[55,1034,1045],[24,1041,1047],[27,1042,1049],[26,1047,1051],[28,1050,1054],[25,1050,1059],[23,1049,1061],[48,1052,1064],[49,1051,1065],[35,1055,1068],[42,1059,1068],[41,1061,1068],[14,1062,1071],[22,1068,1075],[15,1070,1077],[21,1071,1079],[10,1073,1079],[6,1073,1080],[12,1077,1082],[13,1078,1085],[11,1079,1086],[20,1081,1088]],
   [[56,1095,-1],[54,1095,1101],[55,1094,1105],[24,1101,1107],[27,1102,1109],[26,1107,1111],[28,1110,1114],[25,1110,1119],[23,1109,1121],[48,1112,1124],[49,1111,1125],[35,1115,1128],[42,1119,1128],[41,1121,1128],[14,1122,1131],[22,1128,1135],[15,1130,1137],[21,1131,1139],[10,1133,1139],[6,1133,1140],[12,1137,1142],[13,1138,1145],[11,1139,1146],[20,1141,1148]],
   [[56,1155,-1],[54,1155,1161],[55,1154,1165],[24,1161,1167],[27,1162,1169],[26,1167,1171],[28,1170,1174],[25,1170,1179],[23,1169,1181],[48,1172,1184],[49,1171,1185],[35,1175,1188],[42,1179,1188],[41,1181,1188],[14,1182,1191],[22,1188,1195],[15,1190,1197],[21,1191,1199],[10,1193,1199],[6,1193,1200],[12,1197,1202],[13,1198,1205],[11,1199,1206],[20,-1,1208]],
   [[56,1215,-1],[54,1215,1221],[55,1214,1225],[24,1221,1227],[27,1222,1229],[26,1227,1231],[28,1230,1234],[25,1230,1239],[23,1229,1241],[48,1232,1244],[49,1231,1245],[35,1235,1248],[42,1239,1248],[41,1241,1248],[14,1242,1251],[22,1248,1255],[15,1250,1257],[21,1251,1259],[10,1253,1259],[6,1253,1260],[12,-1,1262]]
  ],
  'green-1':[
   [[20,293,-1],[11,294,299],[13,295,300],[12,297,302],[6,298,304],[10,300,307],[21,299,309],[15,301,311],[22,302,313],[14,305,317],[41,311,319],[42,312,321],[35,316,324],[49,321,327],[48,322,328],[23,322,331],[25,323,331],[28,318,331],[26,322,332],[27,323,335],[24,332,337],[56,335,340],[54,335,341],[55,-1,345]],
   [[20,353,-1],[11,354,359],[13,355,360],[12,357,362],[6,358,364],[10,360,367],[21,359,369],[15,361,371],[22,362,373],[14,365,377],[41,371,379],[42,372,381],[35,376,384],[49,381,387],[48,382,388],[23,382,391],[25,383,391],[28,378,391],[26,382,392],[27,383,395],[24,392,397],[56,395,400],[54,395,401],[55,-1,405]],
   [[20,413,416],[11,414,419],[13,415,420],[12,417,422],[6,418,424],[10,420,427],[21,419,429],[15,421,431],[22,422,433],[14,425,437],[41,431,439],[42,432,441],[35,436,444],[49,441,447],[48,442,448],[23,442,451],[25,443,451],[28,438,451],[26,442,452],[27,443,455],[24,452,457],[56,455,460],[54,455,461],[55,-1,465]],
   [[20,473,476],[11,474,479],[13,475,480],[12,477,482],[6,478,484],[10,480,487],[21,479,489],[15,481,491],[22,482,493],[14,485,497],[41,491,499],[42,492,501],[35,496,504],[49,501,507],[48,502,508],[23,502,511],[25,503,511],[28,498,511],[26,502,512],[27,503,515],[24,512,517],[56,515,520],[54,515,521],[55,-1,525]],
   [[20,593,596],[11,594,599],[13,595,600],[12,597,602],[6,598,604],[10,600,607],[21,599,609],[15,601,611],[22,602,613],[14,605,617],[41,611,619],[42,612,621],[35,616,624],[49,621,627],[48,622,628],[23,622,631],[25,623,631],[28,618,631],[26,622,632],[27,623,635],[24,632,637],[56,635,640],[54,635,641],[55,-1,645]],
   [[20,713,716],[11,714,719],[13,715,720],[12,717,722],[6,718,724],[10,720,727],[21,719,729],[15,721,731],[22,722,733],[14,725,737],[41,731,739],[42,732,741],[35,736,744],[49,741,747],[48,742,748],[23,742,751],[25,743,751],[28,738,751],[26,742,752],[27,743,755],[24,752,757],[56,755,760],[54,755,761],[55,-1,765]],
   [[20,833,836],[11,834,839],[13,835,840],[12,837,842],[6,838,844],[10,840,847],[21,839,849],[15,841,851],[22,842,853],[14,845,857],[41,851,859],[42,852,861],[35,856,864],[49,861,867],[48,862,868],[23,862,871],[25,863,871],[28,858,871],[26,862,872],[27,863,875],[24,872,877],[56,875,880],[54,875,881],[55,-1,885]],
   [[20,893,896],[11,894,899],[13,895,900],[12,897,902],[6,898,904],[10,900,907],[21,899,909],[15,901,911],[22,902,913],[14,905,917],[41,911,919],[42,912,921],[35,916,924],[49,921,927],[48,922,928],[23,922,931],[25,923,931],[28,918,931],[26,922,932],[27,923,935],[24,932,937],[56,935,940],[54,935,941],[55,-1,945]],
   [[20,953,956],[11,954,959],[13,955,960],[12,957,962],[6,958,964],[10,960,967],[21,959,969],[15,961,971],[22,962,973],[14,965,977],[41,971,979],[42,972,981],[35,976,984],[49,981,987],[48,982,988],[23,982,991],[25,983,991],[28,978,991],[26,982,992],[27,983,995],[24,992,997],[56,995,1000],[54,995,1001],[55,-1,1005]],
   [[20,1013,1016],[11,1014,1019],[13,1015,1020],[12,1017,1022],[6,1018,1024],[10,1020,1027],[21,1019,1029],[15,1021,1031],[22,1022,1033],[14,1025,1037],[41,1031,1039],[42,1032,1041],[35,1036,1044],[49,1041,1047],[48,1042,1048],[23,1042,1051],[25,1043,1051],[28,1038,1051],[26,1042,1052],[27,1043,1055],[24,1052,1057],[56,1055,1060],[54,1055,1061],[55,-1,1065]],
   [[20,1073,1076],[11,1074,1079],[13,1075,1080],[12,1077,1082],[6,1078,1084],[10,1080,1087],[21,1079,1089],[15,1081,1091],[22,1082,1093],[14,1085,1097],[41,1091,1099],[42,1092,1101],[35,1096,1104],[49,1101,1107],[48,1102,1108],[23,1102,1111],[25,1103,1111],[28,1098,1111],[26,1102,1112],[27,1103,1115],[24,1112,1117],[56,1115,1120],[54,1115,1121],[55,-1,1125]],
   [[20,1133,1136],[11,1134,1139],[13,1135,1140],[12,1137,1142],[6,1138,1144],[10,1140,1147],[21,1139,1149],[15,1141,1151],[22,1142,1153],[14,1145,1157],[41,1151,1159],[42,1152,1161],[35,1156,1164],[49,1161,1167],[48,1162,1168],[23,1162,1171],[25,1163,1171],[28,1158,1171],[26,1162,1172],[27,1163,1175],[24,1172,1177],[56,1175,1180],[54,1175,1181],[55,-1,1185]]
  ],
  'orange-0':[
   [[56,555,-1],[54,555,561],[55,554,565],[24,561,567],[27,562,569],[26,567,571],[28,570,574],[25,570,579],[23,569,581],[48,572,584],[49,571,585],[35,575,588],[42,579,588],[41,581,588],[14,582,591],[22,588,595],[15,590,597],[21,591,599],[10,593,599],[6,593,600],[12,597,602],[13,598,605],[11,599,606],[20,601,608]],
   [[56,735,-1],[54,735,741],[55,734,745],[24,741,747],[27,742,749],[26,747,751],[28,750,754],[25,750,759],[23,749,761],[48,752,764],[49,751,765],[35,755,768],[42,759,768],[41,761,768],[14,762,771],[22,768,775],[15,770,777],[21,771,779],[10,773,779],[6,773,780],[12,777,782],[13,778,785],[11,779,786],[20,781,788]],
   [[56,915,-1],[54,915,921],[55,914,925],[24,921,927],[27,922,929],[26,927,931],[28,930,934],[25,930,939],[23,929,941],[48,932,944],[49,931,945],[35,935,948],[42,939,948],[41,941,948],[14,942,951],[22,948,955],[15,950,957],[21,951,959],[10,953,959],[6,953,960],[12,957,962],[13,958,965],[11,959,966],[20,961,968]],
   [[56,1095,-1],[54,1095,1101],[55,1094,1105],[24,1101,1107],[27,1102,1109],[26,1107,1111],[28,1110,1114],[25,1110,1119],[23,1109,1121],[48,1112,1124],[49,1111,1125],[35,1115,1128],[42,1119,1128],[41,1121,1128],[14,1122,1131],[22,1128,1135],[15,1130,1137],[21,1131,1139],[10,1133,1139],[6,1133,1140],[12,1137,1142],[13,1138,1145],[11,1139,1146],[20,1141,1148]]
  ],
  'orange-1':[
   [[20,533,536],[11,534,539],[13,535,540],[12,537,542],[6,538,544],[10,540,547],[21,539,549],[15,541,551],[22,542,553],[14,545,557],[41,551,559],[42,552,561],[35,556,564],[49,561,567],[48,562,568],[23,562,571],[25,563,571],[28,558,571],[26,562,572],[27,563,575],[24,572,577],[56,575,580],[54,575,581],[55,-1,585]],
   [[20,713,716],[11,714,719],[13,715,720],[12,717,722],[6,718,724],[10,720,727],[21,719,729],[15,721,731],[22,722,733],[14,725,737],[41,731,739],[42,732,741],[35,736,744],[49,741,747],[48,742,748],[23,742,751],[25,743,751],[28,738,751],[26,742,752],[27,743,755],[24,752,757],[56,755,760],[54,755,761],[55,-1,765]],
   [[20,893,896],[11,894,899],[13,895,900],[12,897,902],[6,898,904],[10,900,907],[21,899,909],[15,901,911],[22,902,913],[14,905,917],[41,911,919],[42,912,921],[35,916,924],[49,921,927],[48,922,928],[23,922,931],[25,923,931],[28,918,931],[26,922,932],[27,923,935],[24,932,937],[56,935,940],[54,935,941],[55,-1,945]],
   [[20,1073,1076],[11,1074,1079],[13,1075,1080],[12,1077,1082],[6,1078,1084],[10,1080,1087],[21,1079,1089],[15,1081,1091],[22,1082,1093],[14,1085,1097],[41,1091,1099],[42,1092,1101],[35,1096,1104],[49,1101,1107],[48,1102,1108],[23,1102,1111],[25,1103,1111],[28,1098,1111],[26,1102,1112],[27,1103,1115],[24,1112,1117],[56,1115,1120],[54,1115,1121],[55,-1,1125]]
  ]
 },
 380:{
  'green-0':[
   [[56,335,-1],[54,335,341],[55,334,345],[24,341,347],[27,342,349],[26,345,351],[4,346,353],[3,348,356],[0,348,357],[1,353,360],[2,354,361],[36,356,362],[44,357,363],[39,357,364],[40,356,367],[5,358,367],[45,358,367],[37,358,367],[43,358,367],[41,359,367],[46,360,367],[38,360,367],[47,366,368],[19,366,368],[17,367,370],[9,369,374],[11,369,374],[13,370,375],[7,371,377],[12,372,377],[6,373,379],[10,376,381],[16,375,382],[8,374,383],[18,374,383],[21,375,383],[50,376,386],[53,378,389],[51,379,389],[52,384,393],[34,387,396],[33,389,400],[32,388,400],[29,387,400],[30,388,400],[31,391,401]],
   [[56,395,-1],[54,395,401],[55,394,405],[24,401,407],[27,402,409],[26,405,411],[4,406,413],[3,408,416],[0,408,417],[1,413,420],[2,414,421],[36,416,422],[44,417,423],[39,417,424],[40,416,427],[5,418,427],[45,418,427],[37,418,427],[43,418,427],[41,419,427],[46,420,427],[38,420,427],[47,426,428],[19,426,428],[17,427,430],[9,429,434],[11,429,434],[13,430,435],[7,431,437],[12,432,437],[6,433,439],[10,436,441],[16,435,442],[8,434,443],[18,434,443],[21,435,443],[50,436,446],[53,438,449],[51,439,449],[52,444,453],[34,447,456],[33,449,460],[32,448,460],[29,447,460],[30,448,460],[31,451,461]],
   [[56,455,-1],[54,455,461],[55,454,465],[24,461,467],[27,462,469],[26,465,471],[4,466,473],[3,468,476],[0,468,477],[1,473,480],[2,474,481],[36,476,482],[44,477,483],[39,477,484],[40,476,487],[5,478,487],[45,478,487],[37,478,487],[43,478,487],[41,479,487],[46,480,487],[38,480,487],[47,486,488],[19,486,488],[17,487,490],[9,489,494],[11,489,494],[13,490,495],[7,491,497],[12,492,497],[6,493,499],[10,496,501],[16,495,502],[8,494,503],[18,494,503],[21,495,503],[50,496,506],[53,498,509],[51,499,509],[52,504,513],[34,507,516],[33,509,520],[32,508,520],[29,507,520],[30,508,520],[31,511,521]],
   [[56,515,-1],[54,515,521],[55,514,525],[24,521,527],[27,522,529],[26,525,531],[4,526,533],[3,528,536],[0,528,537],[1,533,540],[2,534,541],[36,536,542],[44,537,543],[39,537,544],[40,536,547],[5,538,547],[45,538,547],[37,538,547],[43,538,547],[41,539,547],[46,540,547],[38,540,547],[47,546,548],[19,546,548],[17,547,550],[9,549,554],[11,549,554],[13,550,555],[7,551,557],[12,552,557],[6,553,559],[10,556,561],[16,555,562],[8,554,563],[18,554,563],[21,555,563],[50,556,566],[53,558,569],[51,559,569],[52,564,573],[34,567,576],[33,569,580],[32,568,580],[29,567,580],[30,568,580],[31,571,581]],
   [[56,635,-1],[54,635,641],[55,634,645],[24,641,647],[27,642,649],[26,645,651],[4,646,653],[3,648,656],[0,648,657],[1,653,660],[2,654,661],[36,656,662],[44,657,663],[39,657,664],[40,656,667],[5,658,667],[45,658,667],[37,658,667],[43,658,667],[41,659,667],[46,660,667],[38,660,667],[47,666,668],[19,666,668],[17,667,670],[9,669,674],[11,669,674],[13,670,675],[7,671,677],[12,672,677],[6,673,679],[10,676,681],[16,675,682],[8,674,683],[18,674,683],[21,675,683],[50,676,686],[53,678,689],[51,679,689],[52,684,693],[34,687,696],[33,689,700],[32,688,700],[29,687,700],[30,688,700],[31,691,701]],
   [[56,755,-1],[54,755,761],[55,754,765],[24,761,767],[27,762,769],[26,765,771],[4,766,773],[3,768,776],[0,768,777],[1,773,780],[2,774,781],[36,776,782],[44,777,783],[39,777,784],[40,776,787],[5,778,787],[45,778,787],[37,778,787],[43,778,787],[41,779,787],[46,780,787],[38,780,787],[47,786,788],[19,786,788],[17,787,790],[9,789,794],[11,789,794],[13,790,795],[7,791,797],[12,792,797],[6,793,799],[10,796,801],[16,795,802],[8,794,803],[18,794,803],[21,795,803],[50,796,806],[53,798,809],[51,799,809],[52,804,813],[34,807,816],[33,809,820],[32,808,820],[29,807,820],[30,808,820],[31,811,821]],
   [[56,875,-1],[54,875,881],[55,874,885],[24,881,887],[27,882,889],[26,885,891],[4,886,893],[3,888,896],[0,888,897],[1,893,900],[2,894,901],[36,896,902],[44,897,903],[39,897,904],[40,896,907],[5,898,907],[45,898,907],[37,898,907],[43,898,907],[41,899,907],[46,900,907],[38,900,907],[47,906,908],[19,906,908],[17,907,910],[9,909,914],[11,909,914],[13,910,915],[7,911,917],[12,912,917],[6,913,919],[10,916,921],[16,915,922],[8,914,923],[18,914,923],[21,915,923],[50,916,926],[53,918,929],[51,919,929],[52,924,933],[34,927,936],[33,929,940],[32,928,940],[29,927,940],[30,928,940],[31,931,941]],
   [[56,935,-1],[54,935,941],[55,934,945],[24,941,947],[27,942,949],[26,945,951],[4,946,953],[3,948,956],[0,948,957],[1,953,960],[2,954,961],[36,956,962],[44,957,963],[39,957,964],[40,956,967],[5,958,967],[45,958,967],[37,958,967],[43,958,967],[41,959,967],[46,960,967],[38,960,967],[47,966,968],[19,966,968],[17,967,970],[9,969,974],[11,969,974],[13,970,975],[7,971,977],[12,972,977],[6,973,979],[10,976,981],[16,975,982],[8,974,983],[18,974,983],[21,975,983],[50,976,986],[53,978,989],[51,979,989],[52,984,993],[34,987,996],[33,989,1000],[32,988,1000],[29,987,1000],[30,988,1000],[31,991,1001]],
   [[56,995,-1],[54,995,1001],[55,994,1005],[24,1001,1007],[27,1002,1009],[26,1005,1011],[4,1006,1013],[3,1008,1016],[0,1008,1017],[1,1013,1020],[2,1014,1021],[36,1016,1022],[44,1017,1023],[39,1017,1024],[40,1016,1027],[5,1018,1027],[45,1018,1027],[37,1018,1027],[43,1018,1027],[41,1019,1027],[46,1020,1027],[38,1020,1027],[47,1026,1028],[19,1026,1028],[17,1027,1030],[9,1029,1034],[11,1029,1034],[13,1030,1035],[7,1031,1037],[12,1032,1037],[6,1033,1039],[10,1036,1041],[16,1035,1042],[8,1034,1043],[18,1034,1043],[21,1035,1043],[50,1036,1046],[53,1038,1049],[51,1039,1049],[52,1044,1053],[34,1047,1056],[33,1049,1060],[32,1048,1060],[29,1047,1060],[30,1048,1060],[31,1051,1061]],
   [[56,1055,-1],[54,1055,1061],[55,1054,1065],[24,1061,1067],[27,1062,1069],[26,1065,1071],[4,1066,1073],[3,1068,1076],[0,1068,1077],[1,1073,1080],[2,1074,1081],[36,1076,1082],[44,1077,1083],[39,1077,1084],[40,1076,1087],[5,1078,1087],[45,1078,1087],[37,1078,1087],[43,1078,1087],[41,1079,1087],[46,1080,1087],[38,1080,1087],[47,1086,1088],[19,1086,1088],[17,1087,1090],[9,1089,1094],[11,1089,1094],[13,1090,1095],[7,1091,1097],[12,1092,1097],[6,1093,1099],[10,1096,1101],[16,1095,1102],[8,1094,1103],[18,1094,1103],[21,1095,1103],[50,1096,1106],[53,1098,1109],[51,1099,1109],[52,1104,1113],[34,1107,1116],[33,1109,1120],[32,1108,1120],[29,1107,1120],[30,1108,1120],[31,1111,1121]],
   [[56,1115,-1],[54,1115,1121],[55,1114,1125],[24,1121,1127],[27,1122,1129],[26,1125,1131],[4,1126,1133],[3,1128,1136],[0,1128,1137],[1,1133,1140],[2,1134,1141],[36,1136,1142],[44,1137,1143],[39,1137,1144],[40,1136,1147],[5,1138,1147],[45,1138,1147],[37,1138,1147],[43,1138,1147],[41,1139,1147],[46,1140,1147],[38,1140,1147],[47,1146,1148],[19,1146,1148],[17,1147,1150],[9,1149,1154],[11,1149,1154],[13,1150,1155],[7,1151,1157],[12,1152,1157],[6,1153,1159],[10,1156,1161],[16,1155,1162],[8,1154,1163],[18,1154,1163],[21,1155,1163],[50,1156,1166],[53,1158,1169],[51,1159,1169],[52,1164,1173],[34,1167,1176],[33,1169,1180],[32,1168,1180],[29,1167,1180],[30,1168,1180],[31,1171,1181]],
   [[56,1175,-1],[54,1175,1181],[55,1174,1185],[24,1181,1187],[27,1182,1189],[26,1185,1191],[4,1186,1193],[3,1188,1196],[0,1188,1197],[1,1193,1200],[2,1194,1201],[36,1196,1202],[44,1197,1203],[39,1197,1204],[40,1196,1207],[5,1198,1207],[45,1198,1207],[37,1198,1207],[43,1198,1207],[41,1199,1207],[46,1200,1207],[38,1200,1207],[47,1206,1208],[19,1206,1208],[17,1207,1210],[9,1209,1214],[11,1209,1214],[13,1210,1215],[7,1211,1217],[12,1212,1217],[6,1213,1219],[10,1216,1221],[16,1215,1222],[8,1214,1223],[18,1214,1223],[21,1215,1223],[50,1216,1226],[53,1218,1229],[51,1219,1229],[52,1224,1233],[34,1227,1236],[33,1229,1240],[32,1228,1240],[29,1227,1240],[30,1228,1240],[31,-1,1241]]
  ],
  'green-1':[
   [[31,319,-1],[30,321,332],[29,322,332],[32,323,333],[33,323,333],[34,327,334],[52,329,335],[51,332,339],[53,333,339],[50,334,342],[21,338,344],[18,337,344],[8,336,344],[16,338,344],[10,339,344],[6,338,345],[12,342,347],[7,342,348],[13,343,350],[11,344,351],[9,344,351],[17,347,355],[19,347,356],[47,348,356],[38,350,359],[46,351,361],[41,352,362],[43,352,363],[37,351,363],[45,350,363],[5,352,363],[40,353,363],[39,352,363],[44,353,363],[36,354,363],[2,354,363],[1,356,364],[0,358,367],[3,358,368],[4,360,371],[26,362,372],[27,363,375],[24,372,377],[56,375,380],[54,375,381],[55,-1,385]],
   [[31,379,-1],[30,381,392],[29,382,392],[32,383,393],[33,383,393],[34,387,394],[52,389,395],[51,392,399],[53,393,399],[50,394,402],[21,398,404],[18,397,404],[8,396,404],[16,398,404],[10,399,404],[6,398,405],[12,402,407],[7,402,408],[13,403,410],[11,404,411],[9,404,411],[17,407,415],[19,407,416],[47,408,416],[38,410,419],[46,411,421],[41,412,422],[43,412,423],[37,411,423],[45,410,423],[5,412,423],[40,413,423],[39,412,423],[44,413,423],[36,414,423],[2,414,423],[1,416,424],[0,418,427],[3,418,428],[4,420,431],[26,422,432],[27,423,435],[24,432,437],[56,435,440],[54,435,441],[55,-1,445]],
   [[31,439,449],[30,441,452],[29,442,452],[32,443,453],[33,443,453],[34,447,454],[52,449,455],[51,452,459],[53,453,459],[50,454,462],[21,458,464],[18,457,464],[8,456,464],[16,458,464],[10,459,464],[6,458,465],[12,462,467],[7,462,468],[13,463,470],[11,464,471],[9,464,471],[17,467,475],[19,467,476],[47,468,476],[38,470,479],[46,471,481],[41,472,482],[43,472,483],[37,471,483],[45,470,483],[5,472,483],[40,473,483],[39,472,483],[44,473,483],[36,474,483],[2,474,483],[1,476,484],[0,478,487],[3,478,488],[4,480,491],[26,482,492],[27,483,495],[24,492,497],[56,495,500],[54,495,501],[55,-1,505]],
   [[31,499,509],[30,501,512],[29,502,512],[32,503,513],[33,503,513],[34,507,514],[52,509,515],[51,512,519],[53,513,519],[50,514,522],[21,518,524],[18,517,524],[8,516,524],[16,518,524],[10,519,524],[6,518,525],[12,522,527],[7,522,528],[13,523,530],[11,524,531],[9,524,531],[17,527,535],[19,527,536],[47,528,536],[38,530,539],[46,531,541],[41,532,542],[43,532,543],[37,531,543],[45,530,543],[5,532,543],[40,533,543],[39,532,543],[44,533,543],[36,534,543],[2,534,543],[1,536,544],[0,538,547],[3,538,548],[4,540,551],[26,542,552],[27,543,555],[24,552,557],[56,555,560],[54,555,561],[55,-1,565]],
   [[31,619,629],[30,621,632],[29,622,632],[32,623,633],[33,623,633],[34,627,634],[52,629,635],[51,632,639],[53,633,639],[50,634,642],[21,638,644],[18,637,644],[8,636,644],[16,638,644],[10,639,644],[6,638,645],[12,642,647],[7,642,648],[13,643,650],[11,644,651],[9,644,651],[17,647,655],[19,647,656],[47,648,656],[38,650,659],[46,651,661],[41,652,662],[43,652,663],[37,651,663],[45,650,663],[5,652,663],[40,653,663],[39,652,663],[44,653,663],[36,654,663],[2,654,663],[1,656,664],[0,658,667],[3,658,668],[4,660,671],[26,662,672],[27,663,675],[24,672,677],[56,675,680],[54,675,681],[55,-1,685]],
   [[31,739,749],[30,741,752],[29,742,752],[32,743,753],[33,743,753],[34,747,754],[52,749,755],[51,752,759],[53,753,759],[50,754,762],[21,758,764],[18,757,764],[8,756,764],[16,758,764],[10,759,764],[6,758,765],[12,762,767],[7,762,768],[13,763,770],[11,764,771],[9,764,771],[17,767,775],[19,767,776],[47,768,776],[38,770,779],[46,771,781],[41,772,782],[43,772,783],[37,771,783],[45,770,783],[5,772,783],[40,773,783],[39,772,783],[44,773,783],[36,774,783],[2,774,783],[1,776,784],[0,778,787],[3,778,788],[4,780,791],[26,782,792],[27,783,795],[24,792,797],[56,795,800],[54,795,801],[55,-1,805]],
   [[31,859,869],[30,861,872],[29,862,872],[32,863,873],[33,863,873],[34,867,874],[52,869,875],[51,872,879],[53,873,879],[50,874,882],[21,878,884],[18,877,884],[8,876,884],[16,878,884],[10,879,884],[6,878,885],[12,882,887],[7,882,888],[13,883,890],[11,884,891],[9,884,891],[17,887,895],[19,887,896],[47,888,896],[38,890,899],[46,891,901],[41,892,902],[43,892,903],[37,891,903],[45,890,903],[5,892,903],[40,893,903],[39,892,903],[44,893,903],[36,894,903],[2,894,903],[1,896,904],[0,898,907],[3,898,908],[4,900,911],[26,902,912],[27,903,915],[24,912,917],[56,915,920],[54,915,921],[55,-1,925]],
   [[31,919,-1],[30,921,932],[29,922,932],[32,923,933],[33,923,933],[34,927,934],[52,929,935],[51,932,939],[53,933,939],[50,934,942],[21,938,944],[18,937,944],[8,936,944],[16,938,944],[10,939,944],[6,938,945],[12,942,947],[7,942,948],[13,943,950],[11,944,951],[9,944,951],[17,947,955],[19,947,956],[47,948,956],[38,950,959],[46,951,961],[41,952,962],[43,952,963],[37,951,963],[45,950,963],[5,952,963],[40,953,963],[39,952,963],[44,953,963],[36,954,963],[2,954,963],[1,956,964],[0,958,967],[3,958,968],[4,960,971],[26,962,972],[27,963,975],[24,972,977],[56,975,980],[54,975,981],[55,-1,985]],
   [[31,979,989],[30,981,992],[29,982,992],[32,983,993],[33,983,993],[34,987,994],[52,989,995],[51,992,999],[53,993,999],[50,994,1002],[21,998,1004],[18,997,1004],[8,996,1004],[16,998,1004],[10,999,1004],[6,998,1005],[12,1002,1007],[7,1002,1008],[13,1003,1010],[11,1004,1011],[9,1004,1011],[17,1007,1015],[19,1007,1016],[47,1008,1016],[38,1010,1019],[46,1011,1021],[41,1012,1022],[43,1012,1023],[37,1011,1023],[45,1010,1023],[5,1012,1023],[40,1013,1023],[39,1012,1023],[44,1013,1023],[36,1014,1023],[2,1014,1023],[1,1016,1024],[0,1018,1027],[3,1018,1028],[4,1020,1031],[26,1022,1032],[27,1023,1035],[24,1032,1037],[56,1035,1040],[54,1035,1041],[55,-1,1045]],
   [[31,1039,1049],[30,1041,1052],[29,1042,1052],[32,1043,1053],[33,1043,1053],[34,1047,1054],[52,1049,1055],[51,1052,1059],[53,1053,1059],[50,1054,1062],[21,1058,1064],[18,1057,1064],[8,1056,1064],[16,1058,1064],[10,1059,1064],[6,1058,1065],[12,1062,1067],[7,1062,1068],[13,1063,1070],[11,1064,1071],[9,1064,1071],[17,1067,1075],[19,1067,1076],[47,1068,1076],[38,1070,1079],[46,1071,1081],[41,1072,1082],[43,1072,1083],[37,1071,1083],[45,1070,1083],[5,1072,1083],[40,1073,1083],[39,1072,1083],[44,1073,1083],[36,1074,1083],[2,1074,1083],[1,1076,1084],[0,1078,1087],[3,1078,1088],[4,1080,1091],[26,1082,1092],[27,1083,1095],[24,1092,1097],[56,1095,1100],[54,1095,1101],[55,-1,1105]],
   [[31,1099,1109],[30,1101,1112],[29,1102,1112],[32,1103,1113],[33,1103,1113],[34,1107,1114],[52,1109,1115],[51,1112,1119],[53,1113,1119],[50,1114,1122],[21,1118,1124],[18,1117,1124],[8,1116,1124],[16,1118,1124],[10,1119,1124],[6,1118,1125],[12,1122,1127],[7,1122,1128],[13,1123,1130],[11,1124,1131],[9,1124,1131],[17,1127,1135],[19,1127,1136],[47,1128,1136],[38,1130,1139],[46,1131,1141],[41,1132,1142],[43,1132,1143],[37,1131,1143],[45,1130,1143],[5,1132,1143],[40,1133,1143],[39,1132,1143],[44,1133,1143],[36,1134,1143],[2,1134,1143],[1,1136,1144],[0,1138,1147],[3,1138,1148],[4,1140,1151],[26,1142,1152],[27,1143,1155],[24,1152,1157],[56,1155,1160],[54,1155,1161],[55,-1,1165]],
   [[31,1159,1169],[30,1161,1172],[29,1162,1172],[32,1163,1173],[33,1163,1173],[34,1167,1174],[52,1169,1175],[51,1172,1179],[53,1173,1179],[50,1174,1182],[21,1178,1184],[18,1177,1184],[8,1176,1184],[16,1178,1184],[10,1179,1184],[6,1178,1185],[12,1182,1187],[7,1182,1188],[13,1183,1190],[11,1184,1191],[9,1184,1191],[17,1187,1195],[19,1187,1196],[47,1188,1196],[38,1190,1199],[46,1191,1201],[41,1192,1202],[43,1192,1203],[37,1191,1203],[45,1190,1203],[5,1192,1203],[40,1193,1203],[39,1192,1203],[44,1193,1203],[36,1194,1203],[2,1194,1203],[1,1196,1204],[0,1198,1207],[3,1198,1208],[4,1200,1211],[26,1202,1212],[27,1203,1215],[24,1212,1217],[56,1215,1220],[54,1215,1221],[55,-1,1225]]
  ],
  'orange-0':[
   [[12,433,-1],[6,434,438],[10,437,440],[16,436,441],[8,435,442],[18,435,442],[21,436,442],[50,437,445],[53,439,448],[51,440,448],[52,442,452],[34,445,455],[33,447,459],[32,446,459],[29,445,459],[30,446,459],[31,-1,460]],
   [[56,576,-1],[54,576,582],[55,575,586],[24,582,588],[27,583,590],[26,586,592],[4,587,594],[3,589,597],[0,589,598],[1,594,601],[2,595,602],[36,597,603],[44,598,604],[39,598,605],[40,597,606],[5,598,606],[45,599,606],[37,599,606],[43,599,606],[41,600,606],[46,601,606],[38,601,606],[47,607,606],[19,607,608],[17,608,609],[9,610,613],[11,610,613],[13,611,614],[7,612,616],[12,613,616],[6,614,618],[10,617,620],[16,616,621],[8,615,622],[18,615,622],[21,616,622],[50,617,625],[53,619,628],[51,620,628],[52,622,632],[34,625,635],[33,627,639],[32,626,639],[29,625,639],[30,626,639],[31,-1,640]],
   [[56,756,-1],[54,756,762],[55,755,766],[24,762,768],[27,763,770],[26,766,772],[4,767,774],[3,769,777],[0,769,778],[1,774,781],[2,775,782],[36,777,783],[44,778,784],[39,778,785],[40,777,786],[5,778,786],[45,779,786],[37,779,786],[43,779,786],[41,780,786],[46,781,786],[38,781,786],[47,787,786],[19,787,788],[17,788,789],[9,790,793],[11,790,793],[13,791,794],[7,792,796],[12,793,796],[6,794,798],[10,797,800],[16,796,801],[8,795,802],[18,795,802],[21,796,802],[50,797,805],[53,799,808],[51,800,808],[52,802,812],[34,805,815],[33,807,819],[32,806,819],[29,805,819],[30,806,819],[31,-1,820]],
   [[56,936,-1],[54,936,942],[55,935,946],[24,942,948],[27,943,950],[26,946,952],[4,947,954],[3,949,957],[0,949,958],[1,954,961],[2,955,962],[36,957,963],[44,958,964],[39,958,965],[40,957,966],[5,958,966],[45,959,966],[37,959,966],[43,959,966],[41,960,966],[46,961,966],[38,961,966],[47,967,966],[19,967,968],[17,968,969],[9,970,973],[11,970,973],[13,971,974],[7,972,976],[12,973,976],[6,974,978],[10,977,980],[16,976,981],[8,975,982],[18,975,982],[21,976,982],[50,977,985],[53,979,988],[51,980,988],[52,982,992],[34,985,995],[33,987,999],[32,986,999],[29,985,999],[30,986,999],[31,-1,1000]],
   [[56,1116,-1],[54,1116,1122],[55,1115,1126],[24,1122,1128],[27,1123,1130],[26,1126,1132],[4,1127,1134],[3,1129,1137],[0,1129,1138],[1,1134,1141],[2,1135,1142],[36,1137,1143],[44,1138,1144],[39,1138,1145],[40,1137,1146],[5,1138,1146],[45,1139,1146],[37,1139,1146],[43,1139,1146],[41,1140,1146],[46,1141,1146],[38,1141,1146],[47,1147,1146],[19,1147,1148],[17,1148,1149],[9,1150,1153],[11,1150,1153],[13,1151,1154],[7,1152,1156],[12,1153,1156],[6,1154,1158],[10,1157,1160],[16,1156,1161],[8,1155,1162],[18,1155,1162],[21,1156,1162],[50,1157,1165],[53,1159,1168],[51,1160,1168],[52,1162,1172],[34,1165,1175],[33,1167,1179],[32,1166,1179],[29,1165,1179],[30,1166,1179],[31,-1,1180]]
  ],
  'orange-1':[
   [[31,443,-1],[30,445,456],[29,446,456],[32,447,457],[33,447,458],[34,451,458],[52,449,459],[51,452,463],[53,453,463],[50,454,466],[21,458,468],[18,457,468],[8,456,468],[16,458,468],[10,459,468],[6,458,469],[12,462,471],[7,462,472],[13,463,474],[11,464,475],[9,464,475],[17,467,479],[19,467,480],[47,469,481],[38,470,483],[46,471,485],[41,472,485],[43,472,485],[37,471,485],[45,470,485],[5,472,485],[40,473,485],[39,472,485],[44,473,485],[36,474,485],[2,474,485],[1,476,486],[0,478,489],[3,478,490],[4,480,493],[26,482,494],[27,483,497],[24,492,499],[56,495,502],[54,495,503],[55,-1,507]],
   [[31,623,-1],[30,625,636],[29,626,636],[32,627,637],[33,627,638],[34,631,638],[52,629,639],[51,632,643],[53,633,643],[50,634,646],[21,638,648],[18,637,648],[8,636,648],[16,638,648],[10,639,648],[6,638,649],[12,642,651],[7,642,652],[13,643,654],[11,644,655],[9,644,655],[17,647,659],[19,647,660],[47,649,661],[38,650,663],[46,651,665],[41,652,665],[43,652,665],[37,651,665],[45,650,665],[5,652,665],[40,653,665],[39,652,665],[44,653,665],[36,654,665],[2,654,665],[1,656,666],[0,658,669],[3,658,670],[4,660,673],[26,662,674],[27,663,677],[24,672,679],[56,675,682],[54,675,683],[55,-1,687]],
   [[31,803,-1],[30,805,816],[29,806,816],[32,807,817],[33,807,818],[34,811,818],[52,809,819],[51,812,823],[53,813,823],[50,814,826],[21,818,828],[18,817,828],[8,816,828],[16,818,828],[10,819,828],[6,818,829],[12,822,831],[7,822,832],[13,823,834],[11,824,835],[9,824,835],[17,827,839],[19,827,840],[47,829,841],[38,830,843],[46,831,845],[41,832,845],[43,832,845],[37,831,845],[45,830,845],[5,832,845],[40,833,845],[39,832,845],[44,833,845],[36,834,845],[2,834,845],[1,836,846],[0,838,849],[3,838,850],[4,840,853],[26,842,854],[27,843,857],[24,852,859],[56,855,862],[54,855,863],[55,-1,867]],
   [[31,983,-1],[30,985,996],[29,986,996],[32,987,997],[33,987,998],[34,991,998],[52,989,999],[51,992,1003],[53,993,1003],[50,994,1006],[21,998,1008],[18,997,1008],[8,996,1008],[16,998,1008],[10,999,1008],[6,998,1009],[12,1002,1011],[7,1002,1012],[13,1003,1014],[11,1004,1015],[9,1004,1015],[17,1007,1019],[19,1007,1020],[47,1009,1021],[38,1010,1023],[46,1011,1025],[41,1012,1025],[43,1012,1025],[37,1011,1025],[45,1010,1025],[5,1012,1025],[40,1013,1025],[39,1012,1025],[44,1013,1025],[36,1014,1025],[2,1014,1025],[1,1016,1026],[0,1018,1029],[3,1018,1030],[4,1020,1033],[26,1022,1034],[27,1023,1037],[24,1032,1039],[56,1035,1042],[54,1035,1043],[55,-1,1047]],
   [[31,1163,-1],[30,1165,1176],[29,1166,1176],[32,1167,1177],[33,1167,1178],[34,1171,1178],[52,1169,1179],[51,1172,1183],[53,1173,1183],[50,1174,1186],[21,1178,1188],[18,1177,1188],[8,1176,1188],[16,1178,1188],[10,1179,1188],[6,1178,1189],[12,-1,1191]]
  ]
 }
};
for(const line of ['460','461']){const routes=PROXIMITI_OFFICIAL.routes[line];if(routes){const shift=PROXIMITI_BASE_STOP_COUNT-(PROXIMITI_OFFICIAL.baseStopCount||PROXIMITI_BASE_STOP_COUNT);PROXIMITI_ROUTES[line]=Object.fromEntries(Object.entries(routes).map(([key,trips])=>[key,trips.map(trip=>trip.map(([stop,dep,arr])=>[stop+shift,dep,arr]))]));}}

function proximitiServiceDay(task,line){
 const day=parisDayParts(task.latestArrival||task.earliestDeparture)?.day;
 if(!day)return null;
 if(['460','461'].includes(String(line)))return PROXIMITI_OFFICIAL.calendar[day]?day:null;
 if(day<'2026-11-28'||day>'2026-12-12'||['2026-11-29','2026-12-06'].includes(day))return null;
 return day;
}
function proximitiStopAvailable(stop,day,minute){
 // Ne pas calculer une marche vers le point nominal quand l’opérateur a déplacé l’arrêt.
 if(stop.name==='Marignier Gare'&&day<='2026-12-11')return false;
 if(stop.name==='St-Laurent Chef-Lieu')return false;
 return !stop.name.endsWith('Pl. de la Grenette')||!['2026-12-03','2026-12-10'].includes(day)||minute>=12*60;
}
function proximitiPairs(task,line){
 const day=proximitiServiceDay(task,line),from=pt(task.from),to=pt(task.to);
 if(!day||!from||!to)return [];
 const period=PROXIMITI_OFFICIAL.calendar[day]||(['2026-11-28','2026-12-05','2026-12-12'].includes(day)?'orange':'green');
 const max=Number.isFinite(task.walkMaxMeters)?Math.max(0,task.walkMaxMeters):3000;
 const originDistances=PROXIMITI_STOPS.map(p=>meters(from,p));
 const destinationDistances=PROXIMITI_STOPS.map(p=>meters(to,p));
 const direct=meters(from,to);
 const pairs=[];
 for(const direction of [0,1]){
  for(const trip of (PROXIMITI_ROUTES[line]?.[period+'-'+direction]||[])){
   let best=null;
   for(const [i,[fromId,departure]] of trip.entries()){
    const start=PROXIMITI_STOPS[fromId],approach=originDistances[fromId];
    if(departure<0||approach>max||!proximitiStopAvailable(start,day,departure))continue;
    for(const [toId,,arrival] of trip.slice(i+1)){
     const end=PROXIMITI_STOPS[toId],exit=destinationDistances[toId],distance=approach+exit;
     if(fromId===toId||arrival<departure||exit>max||distance>max||distance>=direct||
      !proximitiStopAvailable(end,day,arrival)||(best&&distance>=best.distance))continue;
     best={fromPoint:start,toPoint:end,departure,arrival,distance,day,terminus:PROXIMITI_STOPS[trip.at(-1)[0]].name};
    }
   }
   if(best)pairs.push(best);
  }
 }
 return pairs.sort((a,b)=>a.departure-b.departure);
}
function proximitiClock(minute){
 return [Math.floor(minute/60),minute%60].map(v=>String(v).padStart(2,'0')).join(':');
}
function proximitiParisDayStart(day){
 try{const zone=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Paris',timeZoneName:'longOffset'}).formatToParts(new Date(day+'T12:00:00Z')).find(p=>p.type==='timeZoneName')?.value||'GMT+01:00';const offset=zone==='GMT'?' +00:00':zone.replace(/^GMT/,'');return Date.parse(day+'T00:00:00'+offset.trim());}catch(_){return Date.parse(day+'T00:00:00+01:00');}
}
function proximitiJourneys(task,line){
 const earliest=ms(task.earliestDeparture),latest=ms(task.latestArrival);
 const journeys=[];
 for(const p of proximitiPairs(task,line)){
  const dayStart=proximitiParisDayStart(p.day);
  const ready=dayStart+(p.departure-5)*60000,arrival=dayStart+p.arrival*60000;
  if(ready<earliest||arrival>latest-marginFor(task)*60000)continue;
  journeys.push({
   sources:['Proxim iTi Agile · ligne '+line],
   missing:['Proxim iTi Agile : vérifier la course et la réservation éventuelle auprès de l’opérateur'],
   legs:[{kind:'ride',mode:'bus',line,provider:'Proxim iTi Agile',terminus:p.terminus,
    from:p.fromPoint.name,to:p.toPoint.name,fromPoint:p.fromPoint,toPoint:p.toPoint,
    departure:new Date(ready).toISOString(),arrival:new Date(arrival).toISOString(),
    agilePublishedDeparture:proximitiClock(p.departure)}]
  });
 }
 return journeys;
}
function proximitiReferences(task,line){
 const groups=new Map();
 for(const p of proximitiPairs(task,line)){
  const direction=p.fromPoint.name+' → '+p.toPoint.name;
  const rows=groups.get(direction)||[];
  rows.push(proximitiClock(p.departure)+'–'+proximitiClock(p.arrival));
  groups.set(direction,rows);
 }
 return [...groups].map(([direction,timetable])=>({
  name:'Proxim iTi Agile · ligne '+line+' · '+direction,
  status:'Horaires officiels à vérifier pour ce trajet',
  timetableDirection:direction,
  timetable:[...new Set(timetable)],
  note:'Être à l’arrêt 5 min avant l’heure indiquée. Le bus peut passer dans les 15 min suivantes. Enregistrement obligatoire aux arrêts sur demande et correspondances garanties sur demande ; délai limite publié : '+(line==='460'?'2 h avant le départ':line==='461'?'5 min avant le départ':'30 min avant le départ')+'.',
  url:['460','461'].includes(line)?PROXIMITI_OFFICIAL.source:'https://www.proximiti.fr/wp-content/uploads/2026/07/'+line+'-a-partir-du-24-08-2026.pdf',
  bookingUrl:'https://www.proximiti.fr/vos-deplacements/itineraire-enregistrement/',
  phone:'04 50 62 29 39'
 }));
}
// Fiche Rémi 36 U 2026–2027 : en vacances, les trois courses de chaque sens sont sur réservation.
const REMI_U_STOPS=[
 ['Vierzon Gare SNCF',47.226170,2.059327],
 ['Méreau Mairie',47.162663,2.049838],
 ['Lury-sur-Arnon Place de l’Église',47.127319,2.058196],
 ['Reuilly Gare SNCF',47.086136,2.047081],
 ['Diou Intersection D918/D2',47.047867,2.023826],
 ['Sainte-Lizaigne Centre',47.006840,2.022528],
 ['Issoudun Centre Hospitalier',46.957771,1.996844],
 ['Issoudun Gare SNCF',46.948483,1.985898]
].map(([name,lat,lon])=>({name,lat,lon}));
const REMI_U_VACATIONS=[
 ['2026-10-17','2026-11-01'],['2026-12-19','2027-01-03'],['2027-02-20','2027-03-07'],
 ['2027-04-17','2027-05-02'],['2027-05-06','2027-05-07'],['2027-07-03','2027-08-31']
];
function remiBookingDeadline(date){
 const deadline=new Date(date);
 const weekday=deadline.getUTCDay();
 deadline.setUTCDate(deadline.getUTCDate()-({0:2,1:3}[weekday]||1));
 return new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',weekday:'long',day:'numeric',month:'long'}).format(deadline);
}
function remiUVacationReference(task){
 const day=parisDayParts(task.latestArrival||task.earliestDeparture)?.day;
 if(!day||!REMI_U_VACATIONS.some(([start,end])=>day>=start&&day<=end))return null;
 const date=new Date(day+'T12:00:00Z'),weekday=date.getUTCDay();
 if(weekday===0||weekday===6||['2026-12-25','2027-01-01','2027-05-01','2027-05-06','2027-07-14','2027-08-15'].includes(day))return null;
 const from=pt(task.from),to=pt(task.to);
 if(!from||!to)return null;
 const nearest=point=>{
  let best=-1,distance=2000;
  for(const [index,stop] of REMI_U_STOPS.entries()){
   const next=meters(point,stop);
   if(next<=distance){best=index;distance=next;}
  }
  return best;
 };
 const start=nearest(from),end=nearest(to);
 if(start<0||end<0||start===end)return null;
 const eastToWest=start<end;
 const offset=eastToWest?[0,15,20,27,33,38,46,51]:[51,36,31,24,18,13,5,0];
 const departureMinutes=eastToWest?[570,735,1095]:[400,795,1035];
 const timetable=departureMinutes.map(t=>proximitiClock(t+offset[start])+'–'+proximitiClock(t+offset[end]));
 const deadline=remiBookingDeadline(date);
 const direction=REMI_U_STOPS[start].name+' → '+REMI_U_STOPS[end].name;
 return {
  name:'Rémi 36 · ligne U · '+direction,
  status:'Sur réservation · disponibilité à confirmer',
  timetable,timetableDirection:direction,timetableLabel:'Heure de départ → heure d’arrivée',
  note:'Réservation téléphonique obligatoire avant 17 h le '+deadline+'. La prise en charge doit être confirmée par Rémi.',
  phone:'0 806 70 33 33',
  url:'https://bo.remi-centrevaldeloire.fr/sites/default/files/fiche_horaire/REMI%2036%20-%20Fiche%20Horaires%202026-2027%20-%20Ligne%20U.pdf'
 };
}
// Ligne L 2026–2027 : la fiche donne une heure à Argenton et un symbole téléphone aux arrêts ruraux.
const REMI_L_TOWNS=[
 'Mouhet','Beaulieu','Bonneuil','Tilly','La Châtre-l’Anglin','Saint-Benoît-du-Sault','Chaillac',
 'Lignac','Dunet','Saint-Hilaire-sur-Benaize','Mauvières','Bélâbre','Chalais','Prissac','Roussines',
 'Parnac','Saint-Gilles','Sacierges-Saint-Martin','Saint-Civran','Vigoux','Chazelet','Celon','Luzeret'
];
const REMI_ROAD_HOLIDAYS=new Set([
 '2026-11-01','2026-11-11','2026-12-25','2027-01-01','2027-03-29','2027-05-01',
 '2027-05-06','2027-05-08','2027-05-17','2027-07-14','2027-08-15'
]);
function remiTownText(value){
 return ' '+String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/œ/g,'oe').replace(/[^a-z0-9]+/g,' ').trim()+' ';
}
function remiLReservationReference(task,a,b){
 const day=parisDayParts(task.latestArrival||task.earliestDeparture)?.day;
 if(!day||day<'2026-09-01'||day>'2027-08-31'||REMI_ROAD_HOLIDAYS.has(day))return null;
 const date=new Date(day+'T12:00:00Z'),weekday=date.getUTCDay();
 if(weekday===0)return null;
 const start=remiTownText(task.fromCity||task.from?.city||task.from?.town||a);
 const end=remiTownText(task.toCity||task.to?.city||task.to?.town||b);
 const arg=remiTownText('Argenton-sur-Creuse');
 const outward=start.includes(arg);
 if(outward===end.includes(arg))return null;
 const rural=outward?end:start;
 const townIndex=REMI_L_TOWNS.findIndex(town=>rural.includes(remiTownText(town)));
 if(townIndex<0)return null;
 const town=REMI_L_TOWNS[townIndex];
 const timetable=outward?['11:30','18:15']:[
  ...(weekday!==6?['07:20']:[]),'08:55',...([3,6].includes(weekday)?['14:30']:[])
 ];
 const schoolFriday=weekday===5&&day<='2027-07-02'&&!REMI_U_VACATIONS.some(([start,end])=>day>=start&&day<=end);
 if(outward&&schoolFriday&&townIndex<=REMI_L_TOWNS.indexOf('Parnac'))timetable.push('20:45');
 const direction=outward?'Argenton-sur-Creuse Gare → '+town:town+' → Argenton-sur-Creuse Gare';
 return {
  name:'Rémi 36 · ligne L · '+direction,
  status:'Sur réservation · disponibilité à confirmer',
  timetable,timetableDirection:direction,
  timetableLabel:outward?'Départs de la gare d’Argenton-sur-Creuse':'Arrivées à la gare d’Argenton-sur-Creuse',
  note:'Réservation téléphonique obligatoire avant 17 h le '+remiBookingDeadline(date)+'. Rémi confirme l’arrêt et l’heure du passage dans la commune. Consulter la fiche pour les services supplémentaires de veille de fête ou de vacances.',
  phone:'0 806 70 33 33',
  url:'https://bo.remi-centrevaldeloire.fr/sites/default/files/fiche_horaire/REMI%2036%20-%20Fiche%20Horaires%202026-2027%20-%20Ligne%20L.pdf'
 };
}
// Fiche 185 Rémi 18, valable du 01/09/2026 au 31/08/2027.
const REMI185_VIERZON=[
 'Dampierre-en-Graçay','Foëcy','Genouilly','Graçay','Massay','Méry-sur-Cher','Neuvy-sur-Barangeon',
 'Nohant-en-Graçay','Saint-Georges-sur-la-Prée','Saint-Hilaire-de-Court','Saint-Laurent',
 'Saint-Outrille','Thénioux','Vouzeron','Vignoux-sur-Barangeon'
];
const REMI185_MEHUN=[
 'Brinay','Cerbois','Chéry','Lazenay','Limeux','Lury-sur-Arnon','Méreau','Poisieux',
 'Preuilly','Quincy','Sainte-Thorette'
];
// Communes desservies par la navette Rémi+ vers le train à Mehun, vérifiées par code INSEE.
const REMI18_MEHUN_RAIL_TOWNS=['Cerbois','Lazenay','Limeux','Poisieux','Preuilly','Quincy','Sainte-Thorette'];
const REMI18_150_TOWNS_1=["Châteaumeillant","Le Châtelet","Ardenais","Loye-sur-Arnon","Arcomps","Saint-Saturnin","Culan","Vesdun","Reigny","Saint-Maur","Ids-Saint-Roch","Sidiailles","Ainay-le-Vieil","La Celette","Épineuil-le-Fleuriel","Saulzais-le-Potier","Ineuil","Morlac","Saint-Hilaire-en-Lignières","Touchay","Rezay","Saint-Pierre-les-Bois","Maisonnais","Beddes","Saint-Jeanvrin","Saint-Georges-de-Poisieux","Faverdines","La Perche","Saint-Christophe-le-Chaudry","Saint-Vitte","Saint-Priest-la-Marche","Préveranges"];
const REMI18_150_TOWNS_2=["Bouzais","Orval","Bruère-Allichamps","Marçais","Saint-Amand-Montrond","Charenton-du-Cher","Drevant","La Groutte","Colombiers","Meillant","Vernais","Saint-Pierre-les-Étieux","Arpheuilles","Coust","Bessais-le-Fromental","La Celle","Farges-Allichamps","Nozières","Orcenais"];
// Communes confirmées dans la recherche Rémi+ par code INSEE.
const REMI18_LEVET_TOWNS=["Levet","Lapan","Corquoy","Serruelles","Châteauneuf-sur-Cher","Chavannes","Saint-Baudel","Venesmes","Saint-Loup-des-Chaumes","Uzay-le-Venon","Villecelin","Crézançay-sur-Cher","Montlouis","Saint-Symphorien","La Celle-Condé","Chambon","Vallenay","Lignières"];
const REMI18_DUNOIS_TOWNS=["Bannegon","Le Pondy","Thaumiers","Verneuil","Raymond","Osmery","Saint-Denis-de-Palin","Lantan","Saint-Germain-des-Bois","Dun-sur-Auron","Bussy","Contres","Parnay","Chalivoy-Milon","Cogny"];
const REMI18_GUERCHE_LOCAL_TOWNS=["Marseilles-lès-Aubigny","Menetou-Couture","Jouet-sur-l'Aubois","Saint-Hilaire-de-Gondilly","Cours-les-Barres","Torteron","Le Chautay","La Guerche-sur-l'Aubois","Cuffy","Germigny-l'Exempt","Apremont-sur-Allier","La Chapelle-Hugon"];
const REMI18_SANCERGUES_TOWNS=["Herry","Groises","Lugny-Champagne","Saint-Martin-des-Champs","Sancergues","Charentonnay","Sévry","Argenvières","Jussy-le-Chaudrier","Couy","Saint-Léger-le-Petit","Précy","Garigny","Beffes"];
const REMI18_BAUGY_TOWNS=["Étréchy","Chaumoux-Marcilly","Gron","Villabon","Nohant-en-Goût","Villequiers","Farges-en-Septaine","Osmoy","Baugy","Savigny-en-Septaine","Soye-en-Septaine","Avord","Crosses","Jussy-Champagne","Vornay"];
const REMI18_SANCERROIS_TOWNS=["Sancerre","Saint-Satur","Bannay","Boulleret","Savigny-en-Sancerre","Sury-en-Vaux","Verdigny","Bué","Crézancy-en-Sancerre","Veaugues","Vinon","Ménétréol-sous-Sancerre","Thauvenay","Saint-Bouize","Couargues","Sens-Beaujeu","Subligny","Menetou-Râtel","Santranges","Belleville-sur-Loire","Concressault","Barlieu","Sury-près-Léré","Léré","Dampierre-en-Crot","Vailly-sur-Sauldre","Sury-ès-Bois","Assigny","Villegenon","Thou","Sainte-Gemme-en-Sancerrois","Jars","Le Noyer","Gardefort","Feux","Jalognes"];
const REMI18_AUBIGNY_TOWNS=["Aubigny-sur-Nère","Oizon","Ennordres","Ménétréol-sur-Sauldre","Sainte-Montaine","Argent-sur-Sauldre","Blancafort","Clémont","Brinon-sur-Sauldre","Ivoy-le-Pré","La Chapelle-d’Angillon","Presly","Nançay","Méry-ès-Bois"];
const REMI18_ANGILLON_TOWNS=["Ennordres","Ménétréol-sur-Sauldre","Ivoy-le-Pré","La Chapelle-d’Angillon","Presly","Nançay","Méry-ès-Bois"];
const REMI18_PAYS_FORT_TOWNS=["Concressault","Barlieu","Dampierre-en-Crot","Vailly-sur-Sauldre","Villegenon"];
const REMI18_HENRICHEMONT_TOWNS=["Henrichemont","Menetou-Salon","Achères","Neuilly-en-Sancerre","Neuvy-Deux-Clochers","Montigny","Humbligny","Morogues","Parassy","Aubinges","Les Aix-d’Angillon","Rians","Saint-Céols","Soulangis","Saint-Martin-d’Auxigny","Quantilly","Saint-Georges-sur-Moulon","Allogny","La Chapelotte","Saint-Palais","Allouis","Saint-Éloy-de-Gy","Vignoux-sous-les-Aix","Vasselay","Sainte-Solange","Azy","Brécy","Moulins-sur-Yèvre"];
const REMI18_LOCAL_SERVICES=[
 ["18-376",[1,2,3,4,5],"Saint-Germain-du-Puy","Nelson Mandela (avenue du Général-de-Gaulle)","06:55","18:45",["Moulins-sur-Yèvre","Nohant-en-Goût","Farges-en-Septaine","Osmoy"],"Ligne 120"],
 ["18-314",[2,5],"Saint-Florent-sur-Cher","Place de la République / mairie ou Carrefour Market","09:40","11:40",["Civray","Plou","Villeneuve-sur-Cher","Saint-Caprais","Saugy","Lunery","Primelles","Mareuil-sur-Arnon"],null],
 ["18-362",[1,2,3,4,5],"Saint-Florent-sur-Cher","Place de la République / mairie","13:20","19:05",["Civray","Morthomiers","Plou","Villeneuve-sur-Cher","Saint-Caprais","Saugy","Lunery","Primelles","Mareuil-sur-Arnon"],"Ligne V"],
 ["18-333",[3],"Henrichemont","Maison de santé, centre-ville ou Intermarché","09:15","11:45",REMI18_HENRICHEMONT_TOWNS,null],
 ["18-319",[2],"Les Aix-d'Angillon","Place Nationale (marché), Carrefour Market ou centre culturel","09:15","11:45",REMI18_HENRICHEMONT_TOWNS,null],
 ["18-319",[4],"Les Aix-d'Angillon","Place Nationale (marché), Carrefour Market ou centre culturel","14:00","16:30",REMI18_HENRICHEMONT_TOWNS,null],
 ["18-367",[1,2,3,4,5],"Rians","Les Granges","06:35","19:10",REMI18_HENRICHEMONT_TOWNS,"Ligne 110"],
 ["18-300",[2],"Aubigny-sur-Nère","France Services, marché, Intermarché ou Carrefour Market","09:30","11:30",REMI18_AUBIGNY_TOWNS,null],
 ["18-300",[4],"Aubigny-sur-Nère","France Services, marché, Intermarché ou Carrefour Market","14:00","16:00",REMI18_AUBIGNY_TOWNS,null],
 ["18-300",[6],"Aubigny-sur-Nère","France Services, marché, Intermarché ou Carrefour Market","09:45","11:30",REMI18_AUBIGNY_TOWNS,null],
 ["18-351",[1,2,3,4,5],"Aubigny-sur-Nère","Parking du Pré qui Danse",["06:55","10:15"],["16:45","18:45"],REMI18_AUBIGNY_TOWNS,"Ligne 100"],
 ["18-352",[1,2,3,4,5],"La Chapelle-d'Angillon","Alain Fournier","07:10","18:30",REMI18_ANGILLON_TOWNS,"Ligne 100"],
 ["18-371",[1,2,3,4,5],"Aubigny-sur-Nère","Parking du Pré qui Danse","06:55","18:45",REMI18_PAYS_FORT_TOWNS,"Ligne 100"],
 ["18-326",[6],"Aubigny-sur-Nère","Marché, centre-ville, Intermarché ou Carrefour Market","09:45","11:30",REMI18_PAYS_FORT_TOWNS,null],
 ["18-326",[2],"Aubigny-sur-Nère","France Travail, Intermarché, Carrefour Market ou marché","09:30","11:45",REMI18_SANCERROIS_TOWNS,null],
 ["18-375",[1,2,3,4,5],"Cosne-Cours-sur-Loire","Gare SNCF · matin",["06:30","07:25"],["17:30","19:00"],REMI18_SANCERROIS_TOWNS,"Train"],
 ["18-375",[1,2,3,4,5,6],"Cosne-Cours-sur-Loire","Gare SNCF, centre-ville ou Monte Cassino · après-midi","14:40","19:00",REMI18_SANCERROIS_TOWNS,"Train"],
 ["18-302",[4],"Saint-Satur","Marché, centre-ville ou France Services / La Poste","09:45","11:05",REMI18_SANCERROIS_TOWNS,null],
 ["18-304",[4,5],"Sancerre","Maison de santé, centre-bourg ou Carrefour Market","09:30","11:20",REMI18_SANCERROIS_TOWNS,null],
 ["18-353",[1,2,3,4,5],"Sancerre","Avenue de Verdun · matin","06:10","19:30",[...REMI18_SANCERROIS_TOWNS,'Neuvy-Deux-Clochers'],"Ligne 110"],
 ["18-353",[1,2,3,4,5,6],"Sancerre","Avenue de Verdun · fin de matinée","11:30","19:30",[...REMI18_SANCERROIS_TOWNS,'Neuvy-Deux-Clochers'],"Ligne 110"],
 ["18-303",[5],"Vailly-sur-Sauldre","Marché","10:00","11:00",REMI18_SANCERROIS_TOWNS,null],
 ["18-321",[4],"Avord","Maison de santé, marché, Intermarché ou France Services","09:15","11:35",REMI18_BAUGY_TOWNS,null],
 ["18-368",[1,2,3,4,5],"Avord","Gare SNCF","07:15","18:45",REMI18_BAUGY_TOWNS,"Train"],
 ["18-322",[5],"Baugy","Marché (place du Champ de Foire), Bi1 ou Maison départementale de l’action sociale","09:40","11:10",REMI18_BAUGY_TOWNS,null],
 ["18-334",[3],"Sancoins","Marché","09:30","11:30",REMI18_BAUGY_TOWNS,null],
 ["18-305",[3],"Sancergues","Maison de santé, mairie, centre, France Services ou marché","09:30","11:45",REMI18_SANCERGUES_TOWNS,null,null],
 ["18-306",[3,6],"La Charité-sur-Loire","Place du Général-de-Gaulle, parkings Super U, Aldi ou Intermarché","09:45","11:30",REMI18_SANCERGUES_TOWNS,null,null],
 ["18-354",[1,2,3,4,5],"Sancergues","Collège","13:30","19:20",REMI18_SANCERGUES_TOWNS,"Ligne 120"," Pour la navette du matin et les autres retours, confirmer l’heure auprès de Rémi : les horaires publiés diffèrent selon la source."],
 ["18-307",[2],"La Guerche-sur-l'Aubois","Maison de santé, place du Général-de-Gaulle, mairie, Bi1 ou Netto","09:30","11:30",REMI18_GUERCHE_LOCAL_TOWNS],
 ["18-307",[4],"La Guerche-sur-l'Aubois","Maison de santé, place du Général-de-Gaulle, mairie, Bi1 ou Netto","14:00","16:30",REMI18_GUERCHE_LOCAL_TOWNS],
 ["18-327",[5],"Baugy","Marché (place du Champ de Foire)","09:30","11:30",REMI18_GUERCHE_LOCAL_TOWNS],
 ["18-328",[1,2,3,4,5],"Nevers","Hôpital, Carrefour (arrêt TANEO) ou gare SNCF","14:00","18:30",[...REMI18_GUERCHE_LOCAL_TOWNS,'Beffes']],
 ["18-324",[1,6],"Nérondes","Maison de Santé Pluridisciplinaire, Hôtel de Ville (Marché), Intermarché","09:30","11:30",["Ourouer-les-Bourdelins","Blet","Mornay-Berry","Chassy","Nérondes","Bengy-sur-Craon","Tendron","Flavigny","Cornusse","Ignol","Croisy","Charly"],null],
 ["18-370",[1,2,3,4,5],"Nérondes","Gare SNCF","07:00","18:55",["Ourouer-les-Bourdelins","Blet","Mornay-Berry","Chassy","Nérondes","Bengy-sur-Craon","Tendron","Flavigny","Cornusse","Ignol","Croisy","Charly"],"Train"],
 ["18-325",[3],"Sancoins","Marché","09:30","11:30",["Ourouer-les-Bourdelins","Blet","Mornay-Berry","Chassy","Nérondes","Bengy-sur-Craon","Tendron","Flavigny","Cornusse","Ignol","Croisy","Charly"],null],
 ["18-356",[1,2,3,4,5],"Blet","Eglise","07:20","18:30",["Vereaux","Grossouvre","Sagonne","Neuvy-le-Barrois","Chaumont","Givardon","Sancoins","Mornay-sur-Allier","Neuilly-en-Dun","Augy-sur-Aubois","Saint-Aignan-des-Noyers"],"Ligne 145"],
 ["18-355",[1,2,3,4,5],"La Guerche-sur-l'Aubois","Gare SNCF","08:00","18:05",["Vereaux","Grossouvre","Sancoins","Marseilles-lès-Aubigny","Menetou-Couture","Jouet-sur-l'Aubois","Saint-Hilaire-de-Gondilly","Cours-les-Barres","Torteron","Le Chautay","La Guerche-sur-l'Aubois","Cuffy","Germigny-l'Exempt","Apremont-sur-Allier","La Chapelle-Hugon"],"Train"],
 ["18-329",[4],"Saint-Amand-Montrond","Centre Hospitalier Grannetières, Promenade Dubreuil/ Avenue de la République, Intermarché, Supermarché Leclerc","14:30","17:00",["Vereaux","Grossouvre","Sagonne","Neuvy-le-Barrois","Chaumont","Givardon","Sancoins","Mornay-sur-Allier","Neuilly-en-Dun","Augy-sur-Aubois","Saint-Aignan-des-Noyers"],null],
 ["18-329",[6],"Saint-Amand-Montrond","Centre Hospitalier Grannetières, Promenade Dubreuil/ Avenue de la République, Intermarché, Supermarché Leclerc",["08:45","15:00"],["12:15","18:00"],["Vereaux","Grossouvre","Sagonne","Neuvy-le-Barrois","Chaumont","Givardon","Sancoins","Mornay-sur-Allier","Neuilly-en-Dun","Augy-sur-Aubois","Saint-Aignan-des-Noyers"],null],
 ["18-308",[3,5],"Sancoins","Maison de Santé, Place Beurrière, Marché, Bi 1(ATAC), Intermarché","09:35","11:50",["Vereaux","Grossouvre","Sagonne","Neuvy-le-Barrois","Chaumont","Givardon","Sancoins","Mornay-sur-Allier","Neuilly-en-Dun","Augy-sur-Aubois","Saint-Aignan-des-Noyers"],null],
 ["18-323",[2,6],"Dun-sur-Auron","Maison de santé, marché, Super U ou France Services","09:35","12:35",REMI18_DUNOIS_TOWNS],
 ["18-369",[1,2,3,4,5],"Dun-sur-Auron","Halte routière","07:30","18:20",REMI18_DUNOIS_TOWNS,"Ligne 145"],
 ["18-335",[3],"Saint-Amand-Montrond","Centre hospitalier ou Promenade Dubreuil / avenue de la République","09:35","12:35",REMI18_DUNOIS_TOWNS],
 ["18-336",[2],"Nevers","Hôpital, Carrefour (arrêt TANEO) ou gare SNCF","14:45","17:45",["Vernais","Bannegon","Bessais-le-Fromental","Ourouer-les-Bourdelins","Vereaux","Blet","Grossouvre","Sagonne","Neuvy-le-Barrois","Chaumont","Givardon","Sancoins","Mornay-sur-Allier","Neuilly-en-Dun","Augy-sur-Aubois","Saint-Aignan-des-Noyers"]],
 ["18-360",[1,2,3,4,5],"Levet","Mairie","07:55","18:50",REMI18_LEVET_TOWNS,"Ligne 150"],
 ["18-337",[4],"Levet","Maison de santé","13:45","16:00",REMI18_LEVET_TOWNS,null],
 ["18-361",[1,2,3,4,5],"Châteauneuf-sur-Cher","Gare SNCF","06:50","18:10",REMI18_LEVET_TOWNS,"Train"],
 ["18-312",[6],"Châteauneuf-sur-Cher","Marché, mairie, La Poste, France Services ou Intermarché","09:45","11:45",REMI18_LEVET_TOWNS,null],
 ["18-313",[1],"Lignières","Centre-ville, marché, halle ou Carrefour Market","09:00","11:30",[...REMI18_LEVET_TOWNS,'Chezal-Benoît'],null],
 ["18-332",[3],"Saint-Amand-Montrond","Centre hospitalier ou Promenade Dubreuil / avenue de la République","09:30","11:45",REMI18_LEVET_TOWNS,null],
 ["18-332",[4],"Saint-Amand-Montrond","Centre hospitalier ou Promenade Dubreuil / avenue de la République","15:15","17:45",REMI18_LEVET_TOWNS,null],
 ["18-311",[1,5],"Châteaumeillant","Maison de santé, mairie, marché, Intermarché ou Espace France Services","09:30","11:30",REMI18_150_TOWNS_1,null],
 ["18-331",[4],"Le Châtelet","Centre-ville / marché","09:35","11:25",REMI18_150_TOWNS_1,null],
 ["18-330",[1],"Lignières","Centre-ville, marché ou halle","10:15","12:05",REMI18_150_TOWNS_1,null],
 ["18-309",[3,6],"Saint-Amand-Montrond","Hôpital, Promenade Dubreuil, Intermarché ou Espace France Services","09:45","12:25",REMI18_150_TOWNS_2,null],
 ["18-357",[1,2,3,4,5],"Saint-Amand-Montrond","Promenade Dubreuil / avenue de la République","07:30","17:20",REMI18_150_TOWNS_2,"Ligne 150"],
 ["18-359",[1,2,3,4,5],"Châteaumeillant","Rue de la Libération","07:00","18:50",REMI18_150_TOWNS_1,"Ligne F"],
 ["18-358",[1,2,3,4,5,6],"Saint-Amand-Montrond","Promenade Dubreuil / avenue de la République",["07:30","13:40"],"19:15",REMI18_150_TOWNS_1,"Ligne 150"],
 ["18-358",[1,2,3,4,5,6],"Orval","Gare SNCF de Saint-Amand-Montrond – Orval","08:45","18:35",REMI18_150_TOWNS_1,"Train"],
 ['18-363',[1,2,3,4,5],'Vierzon','Gare SNCF','07:20','18:25',REMI185_MEHUN,'Train'],
 ['18-364',[1,2,3,4,5],'Mehun-sur-Yèvre','Gare SNCF','08:05','18:55',REMI18_MEHUN_RAIL_TOWNS,'Train'],
 ['18-318',[4],'Graçay','Maison France Services, mairie, marché (place du Gapion) ou Carrefour Contact','09:05','11:00',REMI185_VIERZON],
 ['18-317',[6],'Vierzon','Hôpital, Forum République, Leclerc (Decour) ou Super U (Orée de Sologne)','09:25','11:25',REMI185_VIERZON],
 ['18-316',[3],'Mehun-sur-Yèvre','Maison de santé, place du 14 Juillet, marché ou Intermarché','09:20','11:30',REMI185_MEHUN],
 ['18-315',[6],'Vierzon','Hôpital, Forum République, Leclerc (Decour) ou Super U (Orée de Sologne)','09:20','11:30',REMI185_MEHUN]
];
const REMI185_CORRIDOR=['Vierzon','Vignoux-sur-Barangeon','Allouis','Mehun-sur-Yèvre','Berry-Bouy','Saint-Doulchard','Bourges'];
function remi185FeederReference(task,a,b){
 const day=parisDayParts(task.latestArrival||task.earliestDeparture)?.day;
 if(!day||day<'2026-09-01'||day>'2027-08-31'||REMI_ROAD_HOLIDAYS.has(day))return null;
 const date=new Date(day+'T12:00:00Z');
 if(date.getUTCDay()===0)return null;
 const from=remiTownText(task.fromCity||task.from?.city||task.from?.town||a);
 const to=remiTownText(task.toCity||task.to?.city||task.to?.town||b);
 const find=(list,text)=>list.find(town=>text.includes(remiTownText(town)));
 const start=find(REMI185_CORRIDOR,from),end=find(REMI185_CORRIDOR,to);
 const rural=[...REMI185_VIERZON,...REMI185_MEHUN];
 const outbound=end&&find(rural,from),inbound=start&&find(rural,to);
 if(!outbound&&!inbound)return null;
 const town=outbound||inbound,other=outbound?end:start;
 if(town===other)return null;
 const west=REMI185_VIERZON.includes(town);
 if(west&&date.getUTCDay()===6)return null;
 const access=west?'Vierzon Gare SNCF (quai C)':'Mehun-sur-Yèvre, arrêt 14 Juillet, ou Bourges Gare Routière';
 const times=west&&other!=='Vierzon'?(outbound?' Correspondance car signalée à 7 h 30 au départ de Vierzon.':' Le car arrive à 18 h 06 à Vierzon, départ de la navette à 18 h 20.'):(!outbound&&start==='Vierzon'?' Correspondance navette signalée à 18 h 40 à Mehun-sur-Yèvre, arrêt 14 Juillet.':'');
 return {
  name:'Rémi+ ligne 185 · '+(outbound?town+' → '+other:other+' → '+town),
  ...(west?{timetable:[outbound?'07:30':'18:20'],timetableLabel:outbound?'Arrivée à la gare de Vierzon':'Départ de la navette à la gare de Vierzon'}:{}),
  status:'Navette sur réservation · correspondance à confirmer',
  phone:'0 806 70 33 33',
  note:'Point de correspondance indiqué : '+access+'.'+times+' Appeler avant 17 h le '+remiBookingDeadline(date)+'. Rémi confirme le point de prise en charge et le car compatible.',
  url:'https://bo.remi-centrevaldeloire.fr/sites/default/files/fiche_horaire/REMI%2018%20-%20Fiche%20Horaires%202026-2027%20-%20Ligne%20185_V3%20PRINT_0.pdf'
 };
}
// Points Navette Relais des grilles commerciales Rémi 800 du 10/11/2026.
const REMI800_FEEDERS=[
 {stop:'Clion-sur-Indre · Bourg (Centre)',flyer:'36-63',arrive:'06:45',back:'19:05',towns:[
  'Arpheuilles','Châtillon-sur-Indre','Cléré-du-Bois','Clion-sur-Indre','Fléré-la-Rivière',
  'Le Tranger','Murs','Palluau-sur-Indre','Saint-Cyran-du-Jambot','Saint-Médard'
 ]},
 {stop:'Buzançais · Gare SNCF',flyer:'36-64',arrive:'07:40',back:'18:55',towns:[
  'Argy','Buzançais','Chézelles','La Chapelle-Orthemale','Méobecq','Neuillay-les-Bois',
  'Niherne','Saint-Genou','Saint-Lactencin','Sougé','Vendœuvres','Villedieu-sur-Indre'
 ]}
];
// Dessertes locales publiées dans les fiches Rémi+ 36-63 et 36-64.
const REMI800_LOCAL_SERVICES=[
 {sector:0,weekday:3,city:'Clion-sur-Indre',stop:'Bourg (centre) · Maison de santé',arrive:'09:45',back:'12:00'},
 {sector:0,weekday:5,city:'Châtillon-sur-Indre',stop:'Centre hospitalier, marché (place du Mail) ou Intermarché',arrive:'09:45',back:'12:00'},
 {sector:1,weekday:3,city:'Villedieu-sur-Indre',stop:'Rue Jean Jaurès · Maison de santé et marché',arrive:'09:35',back:'11:00'},
 {sector:1,weekday:5,city:'Buzançais',stop:'Marché (place de Gaulle) ou Maison de santé',arrive:'09:45',back:'12:00'}
];
function remi800LocalReference(task,a,b){
 const day=parisDayParts(task.latestArrival||task.earliestDeparture)?.day;
 if(!day||day<'2026-11-10'||day>'2027-08-31'||REMI_ROAD_HOLIDAYS.has(day))return null;
 const date=new Date(day+'T12:00:00Z');
 const start=remiTownText(task.fromCity||task.from?.city||task.from?.town||a);
 const end=remiTownText(task.toCity||task.to?.city||task.to?.town||b);
 for(const service of REMI800_LOCAL_SERVICES){
  const {sector,weekday,city,stop,arrive,back}=service;
  if(date.getUTCDay()!==weekday)continue;
  const outbound=end.includes(remiTownText(city));
  if(outbound===start.includes(remiTownText(city)))continue;
  const {towns,flyer}=REMI800_FEEDERS[sector];
  const town=towns.find(name=>(outbound?start:end).includes(remiTownText(name)));
  if(!town)continue;
  const direction=outbound?town+' → '+city:city+' → '+town;
  return {
   name:'Rémi+ desserte locale · '+direction,
   status:'Navette sur réservation',
   timetable:[outbound?arrive:back].flat(),
   timetableDirection:direction,
   timetableLabel:outbound?'Arrivée prévue à destination':'Départ de la navette au retour',
   phone:'0 806 70 33 33',
   note:'Arrêts desservis : '+stop+'. Appeler avant 17 h le '+remiBookingDeadline(date)+'. Rémi confirme l’arrêt et l’heure de prise en charge.',
   url:'https://bo.remi-centrevaldeloire.fr/sites/default/files/tad/flyers/'+flyer+'.pdf?v=ce134c3d4cc8d47d'
  };
 }
 return null;
}
const REMI800_CORRIDOR=[
 'Châteauroux','Buzançais','Saint-Genou','Clion-sur-Indre','Châtillon-sur-Indre','Fléré-la-Rivière',
 'Bridoré','Verneuil-sur-Indre','Saint-Jean-Saint-Germain','Perrusson','Loches','Chambourg-sur-Indre',
 'Azay-sur-Indre','Reignac-sur-Indre','Courçay','Tauxigny','Cormery','Truyes','Esvres','Veigné',
 'Montbazon','Chambray-lès-Tours','Tours','Villedieu-sur-Indre'
];
function remi800FeederReference(task,a,b){
 const day=parisDayParts(task.latestArrival||task.earliestDeparture)?.day;
 if(!day||day<'2026-11-10'||day>'2027-08-31'||REMI_ROAD_HOLIDAYS.has(day))return null;
 const date=new Date(day+'T12:00:00Z'),weekday=date.getUTCDay();
 if(weekday===0||weekday===6)return null;
 const start=remiTownText(task.fromCity||task.from?.city||task.from?.town||a);
 const end=remiTownText(task.toCity||task.to?.city||task.to?.town||b);
 const find=(list,text)=>list.find(town=>text.includes(remiTownText(town)));
 const otherStart=find(REMI800_CORRIDOR,start),otherEnd=find(REMI800_CORRIDOR,end);
 const feeder=text=>{
  for(const group of REMI800_FEEDERS){
   const town=find(group.towns,text);
   if(town)return {town,...group};
  }
  return null;
 };
 const outbound=otherEnd&&feeder(start),inbound=otherStart&&feeder(end);
 const connection=outbound||inbound;
 if(!connection)return null;
 const {town,stop,flyer,arrive,back}=connection,other=outbound?otherEnd:otherStart;
 if(town===other)return null;
 const direction=outbound?town+' → '+other:other+' → '+town;
 const chateauroux=other==='Châteauroux';
 return {
  name:'Rémi+ ligne 800 · '+direction,
  status:'Navette sur réservation · correspondance à confirmer',
  ...(chateauroux?{
   timetable:[outbound?arrive:back],
   timetableDirection:direction,
   timetableLabel:outbound?'Arrivée prévue au point de correspondance':'Départ du point de correspondance'
  }:{}),
  phone:'0 806 70 33 33',
  note:'Point de correspondance indiqué : '+stop+'. Appeler avant 17 h le '+remiBookingDeadline(date)+'. Service du lundi au vendredi, hors jours fériés. Rémi confirme la prise en charge et le car compatible.',
  url:'https://bo.remi-centrevaldeloire.fr/sites/default/files/tad/flyers/'+flyer+'.pdf?v=ce134c3d4cc8d47d'
 };
}
// Données des fiches Rémi+ 36-59, 36-60 et 36-61 et de la recherche officielle par commune.
const REMI433_FEEDERS=[
 {
  "stop": "Argenton-sur-Creuse · Gare routière",
  "arrive": "07:35",
  "back": "19:10",
  "flyer": "https://bo.remi-centrevaldeloire.fr/sites/default/files/tad/flyers/36-59.pdf?v=ce134c3d4cc8d47d",
  "towns": [
   "Argenton-sur-Creuse",
   "Velles",
   "Tendu",
   "Chasseneuil",
   "Saint-Gaultier",
   "Le Pont-Chrétien-Chabenet",
   "Saint-Marcel",
   "Mosnay",
   "Bouesse",
   "Le Pêchereau",
   "Chavin",
   "Le Menoux",
   "Celon",
   "Badecon-le-Pin",
   "Ceaulmont",
   "Pommiers",
   "Gargilesse-Dampierre",
   "Bazaiges",
   "Cuzion",
   "Baraize",
   "Éguzon-Chantôme"
  ]
 },
 {
  "stop": "Le Blanc · Place du Bateau",
  "arrive": "06:45",
  "back": "20:00",
  "flyer": "https://bo.remi-centrevaldeloire.fr/sites/default/files/tad/flyers/36-60.pdf?v=ce134c3d4cc8d47d",
  "towns": [
   "Néons-sur-Creuse",
   "Lureuil",
   "Tournon-Saint-Martin",
   "Preuilly-la-Ville",
   "Douadic",
   "Rosnay",
   "Lurais",
   "Pouligny-Saint-Pierre",
   "Fontgombault",
   "Sauzelles",
   "Ciron",
   "Le Blanc",
   "Ruffec",
   "Saint-Aigny",
   "Mérigny",
   "Concremiers",
   "Ingrandes"
  ]
 },
 {
  "stop": "Saint-Gaultier · Marché/Place du champ de foire",
  "arrive": "07:15",
  "back": "19:30",
  "flyer": "https://bo.remi-centrevaldeloire.fr/sites/default/files/tad/flyers/36-61.pdf?v=ce134c3d4cc8d47d",
  "towns": [
   "La Pérouille",
   "Nuret-le-Ferron",
   "Chitray",
   "Rivarennes",
   "Oulches",
   "Thenay",
   "Luzeret",
   "Sacierges-Saint-Martin",
   "Chazelet",
   "Vigoux",
   "Saint-Civran"
  ]
 }
];
const REMI_V_FEEDER={
 line:'V',stop:'Neuvy-Pailloux · Bourg',arrive:'07:40',back:'18:50',
 flyer:'https://bo.remi-centrevaldeloire.fr/sites/default/files/tad/flyers/36-54.pdf?v=ce134c3d4cc8d47d',
 towns:["Ambrault","Bommiers","Brives","Chouday","Condé","La Champenoise","Meunet-Planches","Neuvy-Pailloux","Pruniers","Saint-Aoustrille","Saint-Aubin","Sainte-Fauste","Saint-Valentin","Thizay","Vouillon","Lizeray"]
};
const REMI_F_I_FEEDERS=[
 {
  "line": "F",
  "stop": "La Châtre · Place du Champ de Foire",
  "arrive": "06:35",
  "back": "18:20",
  "flyer": "https://bo.remi-centrevaldeloire.fr/sites/default/files/tad/flyers/36-55.pdf?v=ce134c3d4cc8d47d",
  "towns": [
   "La Châtre",
   "Lacs",
   "Montlevicq",
   "Néret",
   "Le Magny",
   "Briantes",
   "La Motte-Feuilly",
   "Champillet",
   "Urciers",
   "Chassignolles",
   "Feusines",
   "Pouligny-Saint-Martin",
   "Lignerolles",
   "Sainte-Sévère-sur-Indre",
   "Pouligny-Notre-Dame",
   "Pérassay",
   "Sazeray",
   "Vigoulant",
   "Vijon"
  ]
 },
 {
  "line": "F",
  "stop": "Ardentes · Agora",
  "arrive": "07:05",
  "back": "17:50",
  "flyer": "https://bo.remi-centrevaldeloire.fr/sites/default/files/tad/flyers/36-56.pdf?v=ce134c3d4cc8d47d",
  "towns": [
   "Saint-Août",
   "La Berthenoux",
   "Saint-Chartier",
   "Saint-Christophe-en-Boucherie",
   "Verneuil-sur-Igneraie",
   "Thevet-Saint-Julien",
   "Nohant-Vic",
   "Lourouer-Saint-Laurent",
   "Vicq-Exemplet",
   "Sarzay",
   "Montgivray"
  ]
 },
 {
  "line": "I",
  "stop": "Aigurande · Monument aux Morts",
  "arrive": "07:15",
  "back": "19:30",
  "flyer": "https://bo.remi-centrevaldeloire.fr/sites/default/files/tad/flyers/36-57.pdf?v=ce134c3d4cc8d47d",
  "towns": [
   "Aigurande",
   "Saint-Denis-de-Jouhet",
   "La Buxerette",
   "Crozon-sur-Vauvre",
   "Montchevrier",
   "Orsennes",
   "Crevant",
   "Saint-Plantaire",
   "Lourdoueix-Saint-Michel"
  ]
 },
 {
  "line": "I",
  "stop": "Neuvy-Saint-Sépulchre · Place du Champ de Foire",
  "arrive": "06:40",
  "back": "19:05",
  "flyer": "https://bo.remi-centrevaldeloire.fr/sites/default/files/tad/flyers/36-58.pdf?v=ce134c3d4cc8d47d",
  "towns": [
   "Mers-sur-Indre",
   "Lys-Saint-Georges",
   "Buxières-d’Aillac",
   "Montipouret",
   "Tranzault",
   "Gournay",
   "Neuvy-Saint-Sépulchre",
   "Malicornay",
   "Maillet",
   "Mouhers",
   "Fougerolles",
   "Cluis"
  ]
 }
];
// Fiches Rémi+ vérifiées par code INSEE dans la recherche officielle.
const REMI_ABQS_FEEDERS=[
 {"line":"A","stop":"Valençay · Place du Champ de foire","arrive":"06:20","back":"18:35","flyer":"https://bo.remi-centrevaldeloire.fr/sites/default/files/tad/flyers/36-51.pdf?v=ce134c3d4cc8d47d","towns":["La Vernelle","Lye","Fontguenand","Villentrois-Faverolles-en-Berry","Valençay","Veuil","Luçay-le-Mâle","Vicq-sur-Nahon","Langé"]},
 {"line":"B","stop":"Chabris · Mairie / Marché / CC Chabris Pays de Bazelle","arrive":"06:15","back":"19:30","flyer":"https://bo.remi-centrevaldeloire.fr/sites/default/files/tad/flyers/36-52.pdf?v=ce134c3d4cc8d47d","towns":["Chabris","Menetou-sur-Nahon","Sembleçay","Dun-le-Poëlier","Val-Fouzon","Saint-Christophe-en-Bazelle","Anjouin","Bagneux","Poulaines","Orville"]},
 {"line":"B","stop":"Vatan · Rue des Récollets","arrive":"06:40","back":"19:05","flyer":"https://bo.remi-centrevaldeloire.fr/sites/default/files/tad/flyers/36-53.pdf?v=ce134c3d4cc8d47d","towns":["Buxeuil","Aize","Reboursin","Saint-Pierre-de-Jards","Saint-Florentin","Meunet-sur-Vatan","Luçay-le-Libre","Guilly","La Chapelle-Saint-Laurian","Vatan","Giroux","Fontenay","Liniez","Ménétréols-sous-Vatan"]},
 {"line":"Q","stop":"Mézières-en-Brenne · Route de Châtellerault(Centre)","arrive":"06:20","back":"19:30","flyer":"https://bo.remi-centrevaldeloire.fr/sites/default/files/tad/flyers/36-62.pdf?v=ce134c3d4cc8d47d","towns":["Obterre","Villiers","Saulnay","Paulnay","Sainte-Gemme","Azay-le-Ferron","Mézières-en-Brenne","Martizay","Saint-Michel-en-Brenne","Lingé","Migné"]},
 {"line":"A","stop":"Levroux · Place de La Poste","arrive":"07:50","back":"19:05","flyer":"https://bo.remi-centrevaldeloire.fr/sites/default/files/tad/flyers/36-65.pdf?v=ce134c3d4cc8d47d","towns":["Rouvres-les-Bois","Baudres","Bouges-le-Château","Moulins-sur-Céphons","Bretagne","Levroux","Francillon","Brion","Villegongis","Vineuil"]},
 {"line":"S","stop":"Pellevoisin · Bourg","arrive":"06:20","back":"19:20","flyer":"https://bo.remi-centrevaldeloire.fr/sites/default/files/tad/flyers/36-66.pdf?v=ce134c3d4cc8d47d","towns":["Écueillé","Jeu-Maloches","Gehée","Préaux","Heugnes","Selles-sur-Nahon","Frédille","Pellevoisin","Villegouin"]}
];
// Dessertes locales publiées dans les fiches Rémi+ des secteurs A, B, I, Q et 433.
const REMI36_LOCAL_SERVICES=[
 [[53,54],[3],"Vatan","Marché, Champagne Boischauts ou Carrefour Market","09:30","11:45","06"],
 [[53,54],[6],"Issoudun","Centre hospitalier La Tour Blanche, Leclerc ou arrêt Jardin","14:30","17:15","07"],
 [[55,56],[3],"La Châtre","Centre hospitalier, marché, Super U, Mission locale ou La Châtre Sainte-Sévère","14:00","16:30","08"],
 [[55,56],[6],"La Châtre","Centre hospitalier, marché ou Super U","09:00","11:45","08"],
 [[51,66],[2],"Valençay","Pôle de santé, hôpital, Champ de Foire, Écueillé Valençay ou Intermarché","09:30","11:30","03"],
 [[51,66],[3],"Écueillé","Maison de santé ou marché (arrêt Mairie)","09:30","11:30","04"],
 [59,[2],"Argenton-sur-Creuse","Avenue Rollinat, marché, maison de santé, Clos Saint-Joseph, Mission locale ou Vallée de la Creuse","14:00","16:45"],
 [59,[6],"Argenton-sur-Creuse","Avenue Rollinat, marché ou Carrefour Market","09:00","12:00"],
 [60,[3],"Le Blanc","Centre hospitalier, maison de santé, Leclerc ou marché (place André Gasnier)","09:30","11:45"],
 [60,[6],"Le Blanc","Centre hospitalier, maison de santé, Leclerc ou marché (place André Gasnier)","09:15","11:45"],
 [60,[5],"Ruffec","Communauté de communes Brenne-Val de Creuse","10:00","12:00"],
 [61,[5],"Saint-Gaultier","Marché (place du Champ de Foire)","09:00","11:00"],
 [61,[6],"Argenton-sur-Creuse","Centre / marché","10:15","12:45"],
 [52,[2],"Chabris","Maison de santé, mairie, marché, Pays de Bazelle ou Super U","09:45","11:45"],
 [52,[6],"Chabris","Mairie, marché, Pays de Bazelle ou Super U","09:45","11:45"],
 [57,[3],"Aigurande","Maison médicale Claude Monet, Marche Berrichonne, marché ou Intermarché","09:15","11:45"],
 [57,[5],"Aigurande","Marché (centre) ou Intermarché","09:30","11:30"],
 [58,[2,4],"Neuvy-Saint-Sépulchre","Place du Champ de Foire, maison de santé, Val de Bouzanne ou U Express","09:30","11:45"],
 [62,[4],"Mézières-en-Brenne","Place du Champ de Foire","09:00","11:00","15"],
 [62,[6],"Le Blanc","Centre hospitalier, maison de santé, Leclerc ou marché (place André Gasnier)","09:00","11:30","22"],
 [65,[1],"Levroux","Marché (centre)","08:45","11:45"],
 [65,[1,4],"Levroux","Centre hospitalier, Super U, Boischaut Champagne ou mairie","08:45","11:30"]
];
const REMI37_CHATILLON_TOWNS=["Loché-sur-Indrois","Saint-Hippolyte","Villedômain","Bridoré","Verneuil-sur-Indre","Saint-Flovier","Charnizay"];
const REMI37_LOCHES_TOWNS=["Loches","Beaulieu-lès-Loches","Perrusson","Saint-Jean-Saint-Germain","Chambourg-sur-Indre","Azay-sur-Indre","Dolus-le-Sec","Genillé","Chemillé-sur-Indrois","Loché-sur-Indrois","Betz-le-Château","Saint-Senoch","Varennes","Chanceaux-près-Loches","Tauxigny-Saint-Bauld","Saint-Quentin-sur-Indrois","Orbigny","Beaumont-Village","Ferrière-sur-Beaulieu","Montrésor","Manthelan","Villeloin-Coulangé","Nouans-les-Fontaines","Mouzay","Sennevières"];
const REMI37_LOCAL_SERVICES=[
 ["37-34",[3,5,6],"Loches","Hôpital, avenue de la Gare, place de Verdun, pôle social, France Services, Puygibault, MEETS, Vauzelles ou Grand Vau · matin","09:30","11:30",REMI37_LOCHES_TOWNS],
 ["37-34",[2,3,5],"Loches","Hôpital, avenue de la Gare, place de Verdun, pôle social, France Services, Puygibault, MEETS, Vauzelles ou Grand Vau · après-midi","13:30","15:30",REMI37_LOCHES_TOWNS],
 ["37-35",[3,5,6],"Perrusson","Centre commercial Leclerc · matin","09:30","11:30",REMI37_LOCHES_TOWNS],
 ["37-35",[2,3,5],"Perrusson","Centre commercial Leclerc · après-midi","13:30","15:30",REMI37_LOCHES_TOWNS],
 ["37-44",[2,5],"Châtillon-sur-Indre","Avenue de Verdun, rue Jean Lurçat (Intermarché) ou rue Grande (mairie, marché et France Services)","09:30","11:30",REMI37_CHATILLON_TOWNS],
 ["37-44",[4],"Châtillon-sur-Indre","Avenue de Verdun, rue Jean Lurçat (Intermarché) ou rue Grande (mairie, marché et France Services)","13:30","15:30",REMI37_CHATILLON_TOWNS]
];
function remiLocalReferences(task,a,b){
 const day=parisDayParts(task.latestArrival||task.earliestDeparture)?.day;
 if(!day||day<'2026-09-01'||day>'2027-08-31'||REMI_ROAD_HOLIDAYS.has(day))return [];
 const date=new Date(day+'T12:00:00Z'),weekday=date.getUTCDay();
 const start=remiTownText(task.fromCity||task.from?.city||task.from?.town||a);
 const end=remiTownText(task.toCity||task.to?.city||task.to?.town||b);
 const matches=[];
 for(const [id,days,city,stop,arrive,back,localFlyer,connection,serviceNote] of [...REMI36_LOCAL_SERVICES,...REMI18_LOCAL_SERVICES,...REMI37_LOCAL_SERVICES]){
  if(!days.includes(weekday))continue;
  const outbound=end.includes(remiTownText(city));
  if(outbound===start.includes(remiTownText(city)))continue;
  const hasDepartmentCode=typeof id==='string';
  const ids=[id].flat();
  const groups=[...REMI433_FEEDERS,REMI_V_FEEDER,...REMI_F_I_FEEDERS,...REMI_ABQS_FEEDERS]
   .filter(group=>ids.some(number=>group.flyer.includes('/36-'+number+'.pdf')));
  const towns=hasDepartmentCode?localFlyer:groups.flatMap(group=>group.towns);
  const flyer=hasDepartmentCode?'https://bo.remi-centrevaldeloire.fr/sites/default/files/tad/flyers/'+id+'.pdf':localFlyer?'https://bo.remi-centrevaldeloire.fr/sites/default/files/tad/flyers/36-'+localFlyer+'.pdf':groups[0].flyer;
  const origin=outbound?start:end;
  const town=towns.find(name=>origin.includes(remiTownText(name))&&
   (name!=='La Celle'||!origin.includes(remiTownText('La Celle-Condé'))));
  if(!town)continue;
  const direction=outbound?town+' → '+city:city+' → '+town;
  matches.push({
   name:'Rémi+ '+(connection==='Train'?'correspondance train':connection?'correspondance '+connection:'desserte locale')+' · '+direction+' · '+stop,
   status:'Navette sur réservation',
   timetable:[outbound?arrive:back].flat(),
   timetableDirection:direction,
   timetableLabel:outbound?'Arrivée prévue à destination':'Départ de la navette au retour',
   phone:'0 806 70 33 33',
   note:'Appeler avant 17 h le '+remiBookingDeadline(date)+'. Rémi confirme l’arrêt et l’heure de prise en charge.'+(connection==='Train'?' Vérifier l’horaire du train pour cette date.':connection?' Vérifier l’horaire du car pour cette date.':'')+(serviceNote||''),
   url:flyer
  });
 }
 return matches;
}
function remiChateaurouxFeederReference(task,a,b){
 const day=parisDayParts(task.latestArrival||task.earliestDeparture)?.day;
 if(!day||day<'2026-09-01'||day>'2027-08-31'||REMI_ROAD_HOLIDAYS.has(day))return null;
 const date=new Date(day+'T12:00:00Z'),weekday=date.getUTCDay();
 if(weekday===0||weekday===6)return null;
 const from=remiTownText(task.fromCity||task.from?.city||task.from?.town||a);
 const to=remiTownText(task.toCity||task.to?.city||task.to?.town||b);
 const chateauroux=remiTownText('Châteauroux');
 const outward=to.includes(chateauroux);
 if(outward===from.includes(chateauroux))return null;
 const townText=outward?from:to;
 for(const {line='433',stop,arrive,back,flyer,towns} of [...REMI433_FEEDERS,REMI_V_FEEDER,...REMI_F_I_FEEDERS,...REMI_ABQS_FEEDERS]){
  const town=towns.find(name=>townText.includes(remiTownText(name)));
  if(!town)continue;
  const direction=outward?town+' → Châteauroux':'Châteauroux → '+town;
  return {
   name:'Rémi+ ligne '+line+' · '+direction,
   status:'Navette sur réservation · correspondance à confirmer',
   timetable:[outward?arrive:back],
   timetableDirection:direction,
   timetableLabel:outward?'Arrivée prévue au point de correspondance':'Horaire de retour publié par Rémi',
   phone:'0 806 70 33 33',
   note:'Point de correspondance : '+stop+'. Appeler avant 17 h le '+remiBookingDeadline(date)+'. Rémi confirme l’heure de prise en charge à domicile et le car compatible.',
   url:flyer
  };
 }
 return null;
}
// Communes et communes de dépose du sélecteur officiel TXIK TXAK (30/11/2026).
// https://www.txiktxak.fr/vos-moyens-de-transport-a-la-carte/le-service-de-transport-a-la-demande/
const TXIK_TAD_DESTINATIONS=new Map([
["souraide","ahetze|ainhoa|arbonne|arcangues|ascain|ayherre|bassussarry|bonloc|cambo les bains|espelette|halsou|hasparren|itxassou|jatxou|larressorre|louhossoa|macaye|saint pee sur nivelle|sare|souraide|ustaritz"],
["sare","ahetze|ainhoa|arbonne|ascain|biriatou|cambo les bains|espelette|halsou|itxassou|jatxou|larressorre|louhossoa|saint pee sur nivelle|sare|souraide|urrugne|ustaritz"],
["ascain","ahetze|ainhoa|arbonne|ascain|biriatou|cambo les bains|espelette|halsou|itxassou|jatxou|saint pee sur nivelle|sare|souraide|urrugne|ustaritz"],
["halsou","ahetze|ainhoa|arbonne|ayherre|bonloc|briscous|cambo les bains|espelette|halsou|hasparren|itxassou|jatxou|la bastide clairence|lahonce|larressorre|louhossoa|macaye|mendionde|saint pee sur nivelle|souraide|urcuit|urt|ustaritz"],
["ahetze|arbonne","ahetze|anglet|arbonne|biarritz|bidart|guethary|saint jean de luz"],
["masparraute","aicirits camou suhast|aroue ithorots olhaiby|arraute charritte|ayherre|bardos|behasque lapiste|bidache|bonloc|guiche|hasparren|helette|iholdi|isturits|la bastide clairence|mendionde|osserain rivareyte|saint martin d arberoue|saint palais|sames|uhart mixe"],
["beguios","aicirits camou suhast|aroue ithorots olhaiby|arraute charritte|ayherre|bardos|behasque lapiste|bidache|bonloc|hasparren|helette|iholdi|irissarry|isturits|la bastide clairence|larceveau arros cibits|macaye|mendionde|osserain rivareyte|saint martin d arberoue|saint palais|uhart mixe"],
["luxe sumberraute","aicirits camou suhast|aroue ithorots olhaiby|arraute charritte|ayherre|bardos|behasque lapiste|bidache|bonloc|hasparren|helette|iholdi|irissarry|isturits|mendionde|osserain rivareyte|saint martin d arberoue|saint palais|uhart mixe"],
["beyrie sur joyeuse","aicirits camou suhast|aroue ithorots olhaiby|arraute charritte|ayherre|behasque lapiste|bonloc|cheraute|hasparren|helette|iholdi|irissarry|isturits|larceveau arros cibits|mauleon licharre|mendionde|osserain rivareyte|saint jean le vieux|saint martin d arberoue|saint palais|uhart mixe"],
["charritte de bas","aicirits camou suhast|aroue ithorots olhaiby|arraute charritte|barcus|behasque lapiste|cheraute|l hopital saint blaise|larceveau arros cibits|mauleon licharre|osserain rivareyte|saint palais|tardets sorholus|uhart mixe"],
["amendeuix oneix","aicirits camou suhast|aroue ithorots olhaiby|arraute charritte|bardos|behasque lapiste|bidache|cheraute|helette|iholdi|irissarry|mauleon licharre|osserain rivareyte|saint palais|uhart mixe"],
["ilharre|labets biscay","aicirits camou suhast|aroue ithorots olhaiby|arraute charritte|bardos|behasque lapiste|bidache|guiche|iholdi|la bastide clairence|osserain rivareyte|saint palais|sames|uhart mixe"],
["bergouey viellenave","aicirits camou suhast|aroue ithorots olhaiby|arraute charritte|bardos|behasque lapiste|bidache|guiche|la bastide clairence|osserain rivareyte|saint palais|sames"],
["gabat","aicirits camou suhast|aroue ithorots olhaiby|arraute charritte|bardos|behasque lapiste|bidache|iholdi|la bastide clairence|larceveau arros cibits|osserain rivareyte|saint palais|uhart mixe"],
["garris","aicirits camou suhast|aroue ithorots olhaiby|arraute charritte|behasque lapiste|bidache|cheraute|helette|iholdi|irissarry|la bastide clairence|larceveau arros cibits|mauleon licharre|mendionde|osserain rivareyte|saint palais|uhart mixe"],
["aicirits camou suhast|saint palais","aicirits camou suhast|aroue ithorots olhaiby|arraute charritte|behasque lapiste|bidache|cheraute|helette|iholdi|irissarry|larceveau arros cibits|mauleon licharre|osserain rivareyte|saint palais|uhart mixe"],
["arberats sillegue|arbouet sussaute","aicirits camou suhast|aroue ithorots olhaiby|arraute charritte|behasque lapiste|bidache|cheraute|iholdi|larceveau arros cibits|mauleon licharre|osserain rivareyte|saint palais|uhart mixe"],
["osserain rivareyte","aicirits camou suhast|aroue ithorots olhaiby|arraute charritte|behasque lapiste|bidache|cheraute|mauleon licharre|osserain rivareyte|saint palais|uhart mixe"],
["orsanco","aicirits camou suhast|aroue ithorots olhaiby|arraute charritte|behasque lapiste|cheraute|helette|iholdi|irissarry|ispoure|larceveau arros cibits|mauleon licharre|mendionde|osserain rivareyte|saint jean le vieux|saint jean pied de port|saint palais|uhart mixe"],
["behasque lapiste","aicirits camou suhast|aroue ithorots olhaiby|arraute charritte|behasque lapiste|cheraute|helette|iholdi|irissarry|larceveau arros cibits|mauleon licharre|osserain rivareyte|saint palais|uhart mixe"],
["larribar sorhapuru","aicirits camou suhast|aroue ithorots olhaiby|arraute charritte|behasque lapiste|cheraute|iholdi|irissarry|larceveau arros cibits|mauleon licharre|osserain rivareyte|saint palais|uhart mixe"],
["domezain berraute","aicirits camou suhast|aroue ithorots olhaiby|arraute charritte|behasque lapiste|cheraute|iholdi|larceveau arros cibits|mauleon licharre|osserain rivareyte|saint palais|uhart mixe"],
["aroue ithorots olhaiby|etcharry","aicirits camou suhast|aroue ithorots olhaiby|arraute charritte|behasque lapiste|cheraute|mauleon licharre|osserain rivareyte|saint palais|uhart mixe"],
["lantabat","aicirits camou suhast|aroue ithorots olhaiby|arraute charritte|behasque lapiste|helette|iholdi|irissarry|irouleguy|ispoure|larceveau arros cibits|macaye|mendionde|osserain rivareyte|osses|saint etienne de baigorry|saint jean le vieux|saint jean pied de port|saint martin d arrossa|saint palais|uhart cize|uhart mixe"],
["saint etienne de baigorry","aicirits camou suhast|aroue ithorots olhaiby|banca|behasque lapiste|cambo les bains|helette|iholdi|irissarry|irouleguy|ispoure|itxassou|larceveau arros cibits|macaye|mendionde|osses|saint etienne de baigorry|saint jean le vieux|saint jean pied de port|saint martin d arrossa|uhart cize"],
["ainharp|berrogain laruns|espes undurein|garindein|idaux mendy|musculdy","aicirits camou suhast|aroue ithorots olhaiby|barcus|behasque lapiste|cheraute|l hopital saint blaise|larceveau arros cibits|mauleon licharre|saint palais|tardets sorholus|uhart mixe"],
["arrast larrebieu","aicirits camou suhast|aroue ithorots olhaiby|barcus|behasque lapiste|cheraute|l hopital saint blaise|mauleon licharre|osserain rivareyte|saint palais|tardets sorholus|uhart mixe"],
["moncayolle larrory mendibieu","aicirits camou suhast|aroue ithorots olhaiby|barcus|behasque lapiste|cheraute|l hopital saint blaise|mauleon licharre|saint palais|tardets sorholus|uhart mixe"],
["arhansus|juxue","aicirits camou suhast|aroue ithorots olhaiby|behasque lapiste|cheraute|iholdi|irissarry|ispoure|larceveau arros cibits|mauleon licharre|saint jean le vieux|saint jean pied de port|saint palais|uhart cize|uhart mixe"],
["uhart mixe","aicirits camou suhast|aroue ithorots olhaiby|behasque lapiste|cheraute|iholdi|irissarry|larceveau arros cibits|mauleon licharre|osserain rivareyte|saint palais|uhart mixe"],
["pagolle","aicirits camou suhast|aroue ithorots olhaiby|behasque lapiste|cheraute|iholdi|l hopital saint blaise|larceveau arros cibits|mauleon licharre|saint jean le vieux|saint palais|tardets sorholus|uhart mixe"],
["lohitzun oyhercq","aicirits camou suhast|aroue ithorots olhaiby|behasque lapiste|cheraute|iholdi|larceveau arros cibits|mauleon licharre|osserain rivareyte|saint palais|uhart mixe"],
["lichos","aicirits camou suhast|aroue ithorots olhaiby|behasque lapiste|cheraute|mauleon licharre|osserain rivareyte|saint palais|uhart mixe"],
["la bastide clairence","aicirits camou suhast|arraute charritte|ayherre|bardos|behasque lapiste|bidache|bonloc|briscous|cambo les bains|guiche|halsou|hasparren|helette|isturits|itxassou|jatxou|la bastide clairence|lahonce|larressorre|macaye|mendionde|saint martin d arberoue|saint palais|sames|urcuit|urt|ustaritz"],
["isturits","aicirits camou suhast|arraute charritte|ayherre|bardos|behasque lapiste|bidache|bonloc|briscous|cambo les bains|guiche|hasparren|helette|iholdi|irissarry|isturits|itxassou|la bastide clairence|larressorre|louhossoa|macaye|mendionde|osses|saint martin d arberoue|saint martin d arrossa|saint palais"],
["saint esteben","aicirits camou suhast|arraute charritte|ayherre|bardos|behasque lapiste|bidache|bonloc|briscous|cambo les bains|hasparren|helette|iholdi|irissarry|irouleguy|ispoure|isturits|itxassou|la bastide clairence|louhossoa|macaye|mendionde|osses|saint jean pied de port|saint martin d arberoue|saint martin d arrossa|saint palais|uhart cize"],
["saint martin d arberoue","aicirits camou suhast|arraute charritte|ayherre|bardos|behasque lapiste|bidache|bonloc|briscous|cambo les bains|hasparren|helette|iholdi|irissarry|isturits|itxassou|la bastide clairence|louhossoa|macaye|mendionde|osses|saint martin d arberoue|saint martin d arrossa|saint palais"],
["bonloc","aicirits camou suhast|arraute charritte|ayherre|bardos|behasque lapiste|bidache|bonloc|briscous|cambo les bains|hasparren|helette|iholdi|irissarry|isturits|itxassou|la bastide clairence|louhossoa|macaye|mendionde|saint martin d arberoue|saint palais|ustaritz"],
["oregue","aicirits camou suhast|arraute charritte|ayherre|bardos|behasque lapiste|bidache|bonloc|briscous|guiche|hasparren|helette|iholdi|irissarry|isturits|la bastide clairence|lahonce|macaye|mendionde|saint martin d arberoue|saint palais|sames|uhart mixe|urcuit|urt"],
["arraute charritte","aicirits camou suhast|arraute charritte|ayherre|bardos|behasque lapiste|bidache|bonloc|guiche|hasparren|helette|iholdi|isturits|la bastide clairence|larceveau arros cibits|mendionde|osserain rivareyte|saint martin d arberoue|saint palais|sames|urt"],
["came","aicirits camou suhast|arraute charritte|ayherre|bardos|behasque lapiste|bidache|bonloc|guiche|hasparren|isturits|la bastide clairence|lahonce|saint martin d arberoue|saint palais|sames|urcuit|urt"],
["meharin","aicirits camou suhast|arraute charritte|ayherre|bardos|behasque lapiste|bidache|bonloc|hasparren|helette|iholdi|irissarry|isturits|la bastide clairence|larceveau arros cibits|macaye|mendionde|osses|saint martin d arberoue|saint martin d arrossa|saint palais|uhart mixe"],
["amorots succos","aicirits camou suhast|arraute charritte|ayherre|bardos|behasque lapiste|bidache|bonloc|hasparren|helette|iholdi|irissarry|isturits|la bastide clairence|macaye|mendionde|osserain rivareyte|saint martin d arberoue|saint palais|uhart mixe"],
["ayherre","aicirits camou suhast|arraute charritte|ayherre|bardos|bidache|bonloc|briscous|cambo les bains|guiche|halsou|hasparren|helette|iholdi|irissarry|isturits|itxassou|jatxou|la bastide clairence|lahonce|larressorre|louhossoa|macaye|mendionde|saint martin d arberoue|saint palais|urcuit|urt|ustaritz"],
["bidache|guiche","aicirits camou suhast|arraute charritte|ayherre|bardos|bidache|bonloc|briscous|guiche|hasparren|isturits|la bastide clairence|lahonce|saint martin d arberoue|saint palais|sames|urcuit|urt"],
["armendarits","aicirits camou suhast|arraute charritte|ayherre|behasque lapiste|bonloc|cambo les bains|hasparren|helette|iholdi|irissarry|irouleguy|ispoure|isturits|itxassou|larceveau arros cibits|louhossoa|macaye|mendionde|osses|saint jean le vieux|saint jean pied de port|saint martin d arberoue|saint martin d arrossa|saint palais|uhart cize|uhart mixe"],
["arancou","aicirits camou suhast|arraute charritte|bardos|behasque lapiste|bidache|guiche|la bastide clairence|osserain rivareyte|saint palais|sames"],
["irissarry","aicirits camou suhast|ayherre|banca|behasque lapiste|bonloc|cambo les bains|hasparren|helette|iholdi|irissarry|irouleguy|ispoure|isturits|itxassou|larceveau arros cibits|louhossoa|macaye|mendionde|osses|saint etienne de baigorry|saint jean le vieux|saint jean pied de port|saint martin d arberoue|saint martin d arrossa|saint palais|uhart cize|uhart mixe"],
["helette","aicirits camou suhast|ayherre|bardos|behasque lapiste|bonloc|briscous|cambo les bains|espelette|halsou|hasparren|helette|iholdi|irissarry|irouleguy|ispoure|isturits|itxassou|jatxou|la bastide clairence|larceveau arros cibits|larressorre|louhossoa|macaye|mendionde|osses|saint etienne de baigorry|saint jean le vieux|saint jean pied de port|saint martin d arberoue|saint martin d arrossa|saint palais|souraide|uhart cize|uhart mixe|ustaritz"],
["iholdy","aicirits camou suhast|ayherre|behasque lapiste|bonloc|cambo les bains|hasparren|helette|iholdi|irissarry|irouleguy|ispoure|isturits|itxassou|larceveau arros cibits|louhossoa|macaye|mendionde|osses|saint etienne de baigorry|saint jean le vieux|saint jean pied de port|saint martin d arberoue|saint martin d arrossa|saint palais|uhart cize|uhart mixe"],
["suhescun","aicirits camou suhast|ayherre|behasque lapiste|bonloc|hasparren|helette|iholdi|irissarry|irouleguy|ispoure|isturits|larceveau arros cibits|macaye|mendionde|osses|saint etienne de baigorry|saint jean le vieux|saint jean pied de port|saint martin d arberoue|saint martin d arrossa|saint palais|uhart cize|uhart mixe"],
["viodos abense de bas","aicirits camou suhast|barcus|behasque lapiste|cheraute|iholdi|l hopital saint blaise|larceveau arros cibits|mauleon licharre|tardets sorholus|uhart mixe"],
["ordiarp","aicirits camou suhast|barcus|behasque lapiste|cheraute|l hopital saint blaise|larceveau arros cibits|mauleon licharre|saint palais|tardets sorholus|uhart mixe"],
["cheraute|gotein libarrenx|mauleon licharre","aicirits camou suhast|barcus|behasque lapiste|cheraute|l hopital saint blaise|larceveau arros cibits|mauleon licharre|tardets sorholus|uhart mixe"],
["larceveau arros cibits","aicirits camou suhast|behasque lapiste|cheraute|helette|iholdi|irissarry|irouleguy|ispoure|larceveau arros cibits|mauleon licharre|osses|saint etienne de baigorry|saint jean le vieux|saint jean pied de port|saint martin d arrossa|saint palais|uhart cize|uhart mixe"],
["ostabat asme","aicirits camou suhast|behasque lapiste|cheraute|iholdi|irissarry|ispoure|larceveau arros cibits|mauleon licharre|osses|saint jean le vieux|saint jean pied de port|saint martin d arrossa|saint palais|uhart cize|uhart mixe"],
["bunus|hosta|saint just ibarre","aicirits camou suhast|behasque lapiste|cheraute|iholdi|irissarry|ispoure|larceveau arros cibits|mauleon licharre|saint jean le vieux|saint jean pied de port|saint palais|tardets sorholus|uhart cize|uhart mixe"],
["ibarrolle","aicirits camou suhast|behasque lapiste|cheraute|iholdi|irissarry|ispoure|larceveau arros cibits|mauleon licharre|saint jean le vieux|saint jean pied de port|saint palais|uhart mixe"],
["ainhice mongelos|jaxu|lacarre","aicirits camou suhast|behasque lapiste|helette|iholdi|irissarry|irouleguy|ispoure|larceveau arros cibits|mendionde|osses|saint etienne de baigorry|saint jean le vieux|saint jean pied de port|saint martin d arrossa|saint palais|uhart cize"],
["gamarthe","aicirits camou suhast|behasque lapiste|helette|iholdi|irissarry|irouleguy|ispoure|larceveau arros cibits|mendionde|osses|saint etienne de baigorry|saint jean le vieux|saint jean pied de port|saint martin d arrossa|saint palais|uhart cize|uhart mixe"],
["espelette","ainhoa|arcangues|ascain|ayherre|bassussarry|bonloc|briscous|cambo les bains|espelette|halsou|hasparren|helette|irissarry|itxassou|jatxou|la bastide clairence|lahonce|larressorre|louhossoa|macaye|mendionde|osses|saint pee sur nivelle|souraide|urcuit|ustaritz|villefranque"],
["larressore","ainhoa|arcangues|ayherre|bassussarry|bonloc|briscous|cambo les bains|espelette|halsou|hasparren|itxassou|jatxou|la bastide clairence|larressorre|macaye|mendionde|mouguerre|osses|saint pee sur nivelle|saint pierre d irube|souraide|urcuit|urt|ustaritz|villefranque"],
["jatxou","ainhoa|arcangues|ayherre|bassussarry|bonloc|cambo les bains|espelette|halsou|hasparren|itxassou|jatxou|la bastide clairence|lahonce|larressorre|macaye|mouguerre|saint pee sur nivelle|saint pierre d irube|souraide|urcuit|urt|ustaritz|villefranque"],
["ainhoa","ainhoa|ascain|ayherre|bonloc|cambo les bains|espelette|halsou|hasparren|itxassou|jatxou|larressorre|louhossoa|mendionde|saint pee sur nivelle|sare|souraide|ustaritz"],
["saint pee sur nivelle","ainhoa|ascain|cambo les bains|espelette|halsou|itxassou|jatxou|larressorre|saint pee sur nivelle|souraide|ustaritz"],
["macaye","ainhoa|ayherre|bonloc|briscous|cambo les bains|espelette|halsou|hasparren|helette|iholdi|irissarry|irouleguy|ispoure|isturits|itxassou|jatxou|la bastide clairence|larressorre|louhossoa|macaye|mendionde|osses|saint jean pied de port|saint martin d arberoue|saint martin d arrossa|souraide|uhart cize|ustaritz"],
["cambo les bains","ainhoa|ayherre|bonloc|briscous|cambo les bains|espelette|halsou|hasparren|helette|irissarry|isturits|itxassou|jatxou|la bastide clairence|lahonce|larressorre|macaye|mendionde|saint martin d arberoue|saint pierre d irube|souraide|urcuit|urt|ustaritz|villefranque"],
["louhossoa","ainhoa|ayherre|bonloc|cambo les bains|espelette|halsou|hasparren|helette|iholdi|irissarry|ispoure|isturits|itxassou|jatxou|larressorre|louhossoa|macaye|mendionde|osses|saint martin d arberoue|saint martin d arrossa|saint pee sur nivelle|souraide|uhart cize|ustaritz"],
["itxassou","ainhoa|ayherre|bonloc|cambo les bains|espelette|halsou|hasparren|helette|irissarry|itxassou|jatxou|la bastide clairence|lahonce|larressorre|macaye|mendionde|osses|saint pee sur nivelle|souraide|urcuit|ustaritz|villefranque"],
["arcangues|bassussarry","anglet|arcangues|bassussarry|bayonne|biarritz|bidart"],
["ustaritz","arcangues|ascain|ayherre|bassussarry|bonloc|briscous|cambo les bains|espelette|hasparren|itxassou|jatxou|lahonce|larressorre|saint pee sur nivelle|saint pierre d irube|sare|souraide|urcuit|ustaritz|villefranque"],
["bardos","arraute charritte|ayherre|bardos|bidache|bonloc|briscous|guiche|hasparren|isturits|la bastide clairence|lahonce|mouguerre|saint martin d arberoue|sames|urcuit|urt"],
["saint martin d arrossa","ayherre|banca|bonloc|cambo les bains|espelette|helette|iholdi|irissarry|irouleguy|ispoure|itxassou|larceveau arros cibits|larressorre|louhossoa|macaye|mendionde|osses|saint etienne de baigorry|saint jean le vieux|saint jean pied de port|saint martin d arrossa|souraide|uhart cize"],
["osses","ayherre|banca|bonloc|cambo les bains|hasparren|helette|iholdi|irissarry|irouleguy|ispoure|isturits|itxassou|larceveau arros cibits|louhossoa|macaye|mendionde|osses|saint etienne de baigorry|saint jean le vieux|saint jean pied de port|saint martin d arberoue|saint martin d arrossa|uhart cize"],
["hasparren","ayherre|bardos|bidache|bonloc|briscous|cambo les bains|espelette|guiche|halsou|hasparren|helette|irissarry|isturits|itxassou|jatxou|la bastide clairence|lahonce|larressorre|louhossoa|macaye|mendionde|saint martin d arberoue|sames|urcuit|urt|ustaritz"],
["briscous|lahonce|urcuit|urt","ayherre|bardos|bidache|bonloc|briscous|cambo les bains|guiche|halsou|hasparren|jatxou|la bastide clairence|lahonce|larressorre|mouguerre|saint pierre d irube|sames|urcuit|urt|ustaritz|villefranque"],
["sames","ayherre|bardos|bidache|bonloc|briscous|guiche|hasparren|la bastide clairence|lahonce|sames|urcuit|urt"],
["mendionde","ayherre|bardos|bonloc|briscous|cambo les bains|espelette|halsou|hasparren|helette|iholdi|irissarry|ispoure|isturits|itxassou|jatxou|la bastide clairence|lahonce|larressorre|louhossoa|macaye|mendionde|osses|saint martin d arberoue|saint martin d arrossa|souraide|uhart cize|urcuit|urt|ustaritz|villefranque"],
["bidarray","ayherre|bonloc|cambo les bains|espelette|hasparren|helette|iholdi|irissarry|irouleguy|ispoure|itxassou|larressorre|louhossoa|macaye|mendionde|osses|saint etienne de baigorry|saint jean pied de port|saint martin d arrossa|uhart cize"],
["irouleguy|ispoure|uhart cize","banca|helette|iholdi|irissarry|irouleguy|ispoure|larceveau arros cibits|mendionde|osses|saint etienne de baigorry|saint jean le vieux|saint jean pied de port|saint martin d arrossa|uhart cize"],
["saint jean pied de port","banca|helette|iholdi|irissarry|irouleguy|ispoure|louhossoa|macaye|osses|saint jean pied de port|saint martin d arrossa|uhart cize"],
["banca","banca|irissarry|irouleguy|ispoure|osses|saint etienne de baigorry|saint jean pied de port|saint martin d arrossa|uhart cize"],
["aussurucq|menditte|ossas suhare|sauguis saint etienne","barcus|cheraute|l hopital saint blaise|larceveau arros cibits|mauleon licharre|tardets sorholus"],
["alcay alcabehety sunharette|alos sibas abense|barcus|camou cihigue|etchebar|haux|l hopital saint blaise|lacarry arhan charritte de haut|laguinge restoue|larrau|lichans sunhar|licq atherey|montory|sainte engrace|tardets sorholus|trois villes","barcus|cheraute|l hopital saint blaise|mauleon licharre|tardets sorholus"],
["roquiague","barcus|cheraute|l hopital saint blaise|mauleon licharre|tardets sorholus|uhart mixe"],
["biriatou|urrugne","biriatou|hendaye|saint jean de luz|urrugne"],
["anhaux","helette|iholdi|irissarry|irouleguy|ispoure|larceveau arros cibits|larressorre|mendionde|osses|saint etienne de baigorry|saint jean le vieux|saint jean pied de port|saint martin d arrossa|uhart cize"],
["ascarat","helette|iholdi|irissarry|irouleguy|ispoure|larceveau arros cibits|mendionde|osses|saint etienne de baigorry|saint jean le vieux|saint jean pied de port|saint martin d arrossa|uhart cize"],
["saint jean le vieux","helette|iholdi|irissarry|irouleguy|ispoure|larceveau arros cibits|osses|saint etienne de baigorry|saint jean le vieux|saint jean pied de port|saint martin d arrossa|uhart cize"],
["bustince iriberry","iholdi|irissarry|irouleguy|ispoure|larceveau arros cibits|mendionde|osses|saint etienne de baigorry|saint jean le vieux|saint jean pied de port|saint martin d arrossa|uhart cize"],
["ahaxe alciette bascassan|aincille|behorleguy|bussunarits sarrasquette|caro|esterencuby|lasse|lecumberry|mendive|saint michel","iholdi|irissarry|irouleguy|ispoure|larceveau arros cibits|osses|saint etienne de baigorry|saint jean le vieux|saint jean pied de port|saint martin d arrossa|uhart cize"],
["arneguy","iholdi|irissarry|irouleguy|ispoure|osses|saint etienne de baigorry|saint jean le vieux|saint jean pied de port|saint martin d arrossa|uhart cize"],
["aldudes","irouleguy|ispoure|osses|saint etienne de baigorry|saint jean le vieux|saint jean pied de port|saint martin d arrossa|uhart cize"],
["urepel","irouleguy|ispoure|saint etienne de baigorry|saint jean pied de port|uhart cize"],
["mouguerre","mouguerre"],
["villefranque","saint pierre d irube|villefranque"],
].flatMap(([origins,destinations])=>{
 const points=new Set(destinations.split('|'));
 return origins.split('|').map(origin=>[origin,points]);
}));
const TXIK_TAD_COMMUNES=[...new Set([...TXIK_TAD_DESTINATIONS.keys(),
 ...[...TXIK_TAD_DESTINATIONS.values()].flatMap(points=>[...points])])].sort((a,b)=>b.length-a.length);
function txikTadCommune(value){
 const label=' '+scheduleLabel(value)+' ';
 return TXIK_TAD_COMMUNES.find(name=>label.includes(' '+name+' '));
}
function tadFor(task){
 const pts=[pt(task?.from),pt(task?.to)].filter(Boolean),base=TAD.filter(t=>pts.some(p=>p.lat>=t.bounds[0]&&p.lat<=t.bounds[2]&&p.lon>=t.bounds[1]&&p.lon<=t.bounds[3]));
 const a=endpointText(task?.from)+' '+String(task?.fromName||task?.fromCity||task?.origin||''),b=endpointText(task?.to)+' '+String(task?.toName||task?.toCity||task?.destination||'');
 const valAzun=/\b(?:arrens|marsous|aucun|bun|gaillagos|arcizans[- ]dessus|arras[- ]en[- ]lavedan)\b/i;
 const argeles=/\bargel[èe]s[- ]gazost\b/i;
 const day=parisDayParts(task?.latestArrival||task?.earliestDeparture)?.day;
 const urbusLocal=(point,text)=>point
  ?point.lat>=46.36&&point.lat<=46.41&&point.lon>=5.83&&point.lon<=5.90
  :/\bsaint[- ]claude\b/i.test(text);
 const urbusWeekday=day?new Date(day+'T12:00:00Z').getUTCDay():null;
 if((!day||day>='2025-03-17')&&urbusLocal(pt(task?.from),a+' '+String(task?.fromCity||''))&&
    urbusLocal(pt(task?.to),b+' '+String(task?.toCity||''))){
  const urbusLines=[
   ['T2','Henri Dunant ↔ Le Tomachon',[1,2,3,4,5,6],'Du lundi au samedi.'],
   ['T3','Serger et Valèvre ↔ Place du 9 Avril',[2,4,5,6],'Mardi et vendredi après-midi, jeudi et samedi matin.']
  ];
  for(const [line,direction,days,calendar] of urbusLines){
   if(urbusWeekday!==null&&!days.includes(urbusWeekday))continue;
   base.push({name:'Urbus Saint-Claude · '+line+' · '+direction,
    url:'https://www.urbus.fr/wp-content/uploads/2025/03/Depliant-'+line+'-10032025.pdf',
    bookingUrl:'https://www.urbus.fr/urbus-a-la-demande/',phone:'03 84 45 66 77',
    status:'À réserver — prise en charge non confirmée',
    note:calendar+' Réserver avant midi pour le lendemain. Vérifier l’arrêt desservi et l’horaire avec Urbus.'});
  }
 }
 if((!day||day>='2026-09-01'&&day<='2026-12-31')&&
    ((valAzun.test(a)&&argeles.test(b))||(valAzun.test(b)&&argeles.test(a)))){
  base.push({"name":"PTi’Bus Val d’Azun · Arrens-Marsous ↔ Argelès-Gazost","url":"https://ccpvg.fr/app/uploads/1/2026/08/Flyer-TAD-Arrens-Argeles-Lourdes-sept-dec-2026.pdf","phone":"0 805 608 100","status":"À réserver — prise en charge non confirmée","note":"Fiche valable jusqu’au 31 décembre 2026. Service du lundi au vendredi hors jours fériés. Appeler de 8 h à 16 h au plus tard la veille, ou le vendredi pour le lundi. Tarif indiqué : 2 € le trajet. Correspondance liO 965 à Argelès-Gazost."});
 }


 // Peisey-Vallandry A: the Landry–Peisey portion is sold through Altibus.
 if(day>='2026-12-12'&&day<='2027-04-24'){
  const stops=[
   {name:'Landry – Parking du Perrey',pattern:/\bperrey\b/i,points:[{lat:45.5761144,lon:6.7342751}]},
   {name:'Landry – Gare SNCF',pattern:/\blandry\b.*\b(?:gare|sncf)\b|\b(?:gare|sncf)\b.*\blandry\b/i,points:[{lat:45.5739785,lon:6.7337776}]},
   {name:'Peisey Village – Place Roscanvel',pattern:/\b(?:roscanvel|peisey[ -]+village)\b/i,points:[{lat:45.5431585,lon:6.7572327}]},
   {name:'Vallandry – Office de tourisme',pattern:/\bvallandry\b/i,points:[{lat:45.5540339,lon:6.7618643},{lat:45.5538222,lon:6.7619687}]},
   // Tourist office location for the parking area named in the timetable.
   {name:'Plan-Peisey – Cristaux Blancs',pattern:/\bcristaux blancs\b/i,points:[{lat:45.548276,lon:6.76441}]},
   {name:'Plan-Peisey – Hôtel La Vanoise',pattern:/\b(?:h[oô]tel )?la vanoise\b/i,points:[{lat:45.5499218,lon:6.7647428}]}
  ];
  const match=(endpoint,label)=>{
   const point=pt(endpoint);
   if(point){
    let closest=-1,distance=200;
    stops.forEach((stop,index)=>{
     const offset=Math.min(...stop.points.map(stopPoint=>meters(point,stopPoint)));
     if(offset<distance){closest=index;distance=offset;}
    });
    return closest;
   }
   const matches=stops.filter(stop=>stop.pattern.test(label));
   if(matches.length)return matches.length===1?stops.indexOf(matches[0]):-1;
   if(/\blandry\b/i.test(label))return 1;
   if(/\bplan[ -]+peisey\b/i.test(label))return 5;
   return -1;
  };
  const from=match(task?.from,a),to=match(task?.to,b);
  const uphill=from<2;
  if(from>=0&&to>=0&&uphill!==(to<2)){
   const saturday=new Date(day+'T12:00:00Z').getUTCDay()===6;
   // Columns follow the order of stops above, including the downhill timetable.
   const hours=uphill
    ?(saturday?[
      '- 07:25 07:45 07:55 08:00 -','- 08:35 08:55 09:05 09:10 -','- 12:00 12:20 12:30 12:35 -','- 13:10 13:30 13:40 13:45 -',
      '- 14:35 14:55 15:05 15:10 -','- 16:15 16:35 16:45 16:50 -','- 17:55 18:15 18:25 18:30 -'
     ]:[
      '08:05 08:06 08:20 08:25 08:28 08:30','10:00 10:01 10:15 10:20 10:26 10:30','12:00 12:01 12:15 12:20 12:26 12:30',
      '14:00 14:01 14:15 14:20 14:26 14:30','15:10 15:11 15:25 15:30 15:36 15:40','16:55 16:56 17:10 17:15 17:21 17:25',
      '18:05 18:06 18:20 18:25 18:31 18:35','19:25 19:26 19:45 19:55 20:03 20:05','20:55 20:56 21:15 21:25 21:33 21:35',
      '22:25 22:26 22:45 22:55 23:03 23:05'
     ])
    :(saturday?[
      '- 08:35 08:10 08:03 08:00 -','- 09:45 09:20 09:13 09:10 -','- 13:10 12:45 12:38 12:35 -','- 14:20 13:55 13:48 13:45 -',
      '- 16:15 15:50 15:43 15:40 -','- 17:55 17:30 17:23 17:20 -','- 19:05 18:40 18:33 18:30 -','24:25 24:24 24:00 23:56 23:50 -'
     ]:[
      '09:45 09:44 09:30 09:25 09:16 09:15','11:15 11:14 11:00 10:55 10:46 10:45','13:15 13:14 13:00 12:55 12:46 12:45',
      '15:05 15:04 14:50 14:45 14:36 14:35','16:50 16:49 16:35 16:30 16:21 16:20','18:00 17:59 17:45 17:40 17:31 17:30',
      '19:20 19:19 19:05 18:50 18:41 18:40','20:50 20:49 20:35 20:20 20:11 20:10','22:20 22:19 22:05 21:50 21:41 21:40',
      '23:50 23:49 23:35 23:20 23:11 23:10','24:30 24:29 24:15 24:00 23:51 23:50'
     ]);
   const clock=time=>time.startsWith('24:')?'00:'+time.slice(3)+' (J+1)':time;
   const timetable=hours.map(row=>row.split(' '))
    .filter(row=>row[from]!=='-'&&row[to]!=='-')
    .map(row=>clock(row[from])+'–'+clock(row[to]));
   if(timetable.length)base.push({
    name:'Peisey-Vallandry · Circuit A',url:'https://www.peisey-vallandry.com/brochures-plans.html',
    bookingUrl:'https://booking.altibus.com/minisite/landry',status:'À réserver — prise en charge non confirmée',
    note:'Portion Landry–Peisey payante. Vérifier le tarif et la disponibilité auprès d’Altibus. J+1 indique le lendemain de la date de service.'+([from,to].includes(4)?' Pour Cristaux Blancs, vérifier le point d’embarquement près du parking.':''),
    timetableDirection:stops[from].name+' → '+stops[to].name,
    timetableLabel:'Heure de départ → heure d’arrivée indicative',timetable
   });
  }
 }

 // S81 winter weekends require a phone reservation at least 24 hours ahead.
 if(day>='2026-12-12'&&day<='2027-04-17'&&[0,6].includes(new Date(day+'T12:00:00Z').getUTCDay())){
  const gare={lat:45.6194,lon:6.7717};
  const sainteFoyStops=[
   {lat:45.6032,lon:6.8624}, // Viclaire
   {lat:45.5904,lon:6.8837}, // Chef-lieu
   {lat:45.5728,lon:6.8861}, // La Thuile
   {lat:45.5788,lon:6.8937}, // La Bataillette
   {lat:45.5756,lon:6.8943}  // Centre station
  ];
  const near=(endpoint,label,stops,pattern)=>{
   const point=pt(endpoint);
   return point?stops.some(stop=>meters(point,stop)<=250):pattern.test(label);
  };
  const bourg=/\bbourg[- ]saint[- ]maurice\b/i;
  const sainteFoy=/\b(?:sainte[- ]foy|viclaire|la thuile|bataillette)\b/i;
  const uphill=near(task?.from,a,[gare],bourg)&&near(task?.to,b,sainteFoyStops,sainteFoy);
  const downhill=near(task?.to,b,[gare],bourg)&&near(task?.from,a,sainteFoyStops,sainteFoy);
  if(uphill||downhill){
   base.push({name:'Cars Région Savoie · S81 Bourg-Saint-Maurice ↔ Sainte-Foy-Tarentaise',
    url:'https://www.saintefoy-tarentaise.com/offres/navette-entre-bourg-saint-maurice-et-sainte-foy-station-sainte-foy-tarentaise-fr-4389920/',
    phone:'04 80 00 70 00',status:'À réserver — prise en charge non confirmée',
    note:'Service le samedi et le dimanche. Réserver par téléphone au moins 24 h à l’avance et confirmer l’horaire, l’arrêt et le tarif. Arrêts à Sainte-Foy : Viclaire, chef-lieu, La Thuile, La Bataillette et centre station (place des Charmettes).'});
  }
 }

 // S80 Saturday evening: the winter timetable requires a reservation.
 if(day>='2026-12-12'&&day<='2027-04-17'&&new Date(day+'T12:00:00Z').getUTCDay()===6){
  const stops=[
   ['Bourg-Saint-Maurice – Gare routière',/\bgare (?:routiere|sncf)\b/i,'19:00',{lat:45.61905806,lon:6.770915}],
   ['Bourg-Saint-Maurice – Camping',/\bcamping\b.*\bbourg saint maurice\b|\bbourg saint maurice\b.*\bcamping\b/i,'19:03',{lat:45.62256,lon:6.78467}],
   ['Séez – Les Contamines',/\bles contamines\b/i,'19:05',{lat:45.62344,lon:6.79486389}],
   ['Séez Centre',/\bseez centre\b/i,'19:06',{lat:45.62309,lon:6.79897}],
   ['Séez – Croix du Breuil',/\bcroix du breuil\b/i,'19:09',{lat:45.6209115,lon:6.8061348}],
   ['Villard-Dessus – Val Joli',/\bval joli\b/i,'19:14',{lat:45.6267225,lon:6.8124984}],
   ['La Rosière – Place des Eucherts',/\bplace des eucherts\b/i,'19:45',{lat:45.6253391,lon:6.8635442}],
   ['La Rosière Centre – Office de tourisme',/\bla rosiere centre\b|\bla rosiere\b.*\boffice de tourisme\b/i,'19:50',{lat:45.626796,lon:6.8499792}],
   ['La Rosière – Parking des Pistes',/\bparking des pistes\b/i,'19:55',{lat:45.6290144,lon:6.8479318}]
  ];
  const match=(endpoint,label)=>{
   const point=pt(endpoint);
   if(point)return stops.map((stop,index)=>({index,distance:meters(point,stop[3])}))
    .filter(stop=>stop.distance<=150).sort((left,right)=>left.distance-right.distance)[0]?.index??-1;
   const normalized=label.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[-–]/g,' ').replace(/\s+/g,' ');
   const matches=stops.filter(([,pattern],index)=>pattern.test(normalized)&&(index!==0||/\bbourg saint maurice\b/i.test(normalized)));
   return matches.length===1?stops.indexOf(matches[0]):-1;
  };
  const from=match(task?.from,a),to=match(task?.to,b);
  if(from>=0&&to>from){
   base.push({name:'Cars Région Savoie · S80',url:'https://www.larosiere.net/wp-content/uploads/2026/10/horaires-26-27-VD.pdf',
    bookingUrl:'https://booking-one.altibus.com/',status:'À réserver — prise en charge non confirmée',
    note:'Réservation obligatoire via Altibus. Aller simple plein tarif publié : 3 €. Vérifier la disponibilité auprès d’Altibus.',
    timetableDirection:stops[from][0]+' → '+stops[to][0],timetableLabel:'Heure de départ → heure d’arrivée indicative',
    timetable:[stops[from][2]+'–'+stops[to][2]]});
  }
 }

 // S71 Friday evening: booking by noon the previous day, per Altibus.
 if(day>='2026-12-18'&&day<='2027-03-26'&&new Date(day+'T12:00:00Z').getUTCDay()===5){
  const stops=[
   ['Aime – Gare routière',/\baime\b/i,'20:00',{lat:45.554627,lon:6.649081}],
   ['Plagne 1800',/\bplagne[ -]+1800\b/i,'20:35',{lat:45.514393,lon:6.677120}],
   ['Plagne Bellecôte',/\b(?:plagne[ -]+)?bellec[ôo]te\b/i,'20:45',{lat:45.5149499,lon:6.6974908}],
   ['Belle Plagne',/\bbelle[ -]+plagne\b/i,'20:50',{lat:45.508415,lon:6.706104}],
   ['Plagne Centre – Gare routière',/\bplagne[ -]+centre\b/i,'21:00',{lat:45.5067884,lon:6.6755677}],
   ['Plagne Villages – Télébus',/\bplagne[ -]+villages?\b.*\bt[ée]l[ée]bus\b/i,'21:10',{lat:45.5062200,lon:6.6843224}],
   ['Plagne Soleil',/\bplagne[ -]+soleil\b/i,'21:15'],
   ['Plagne Aime 2000',/\baime[ -]+2000\b/i,'21:35',{lat:45.510015,lon:6.667830}]
  ];
  const match=(endpoint,label)=>{
   const point=pt(endpoint);
   if(point)return stops.findIndex(([, , ,stop])=>stop&&meters(point,stop)<=250);
   const labelWithoutAime2000=label.replace(/\baime[ -]+2000\b/gi,'');
   const matches=stops.filter(([,pattern],index)=>pattern.test(index===0?labelWithoutAime2000:label));
   return matches.length===1?stops.indexOf(matches[0]):-1;
  };
  const from=match(task?.from,a),to=match(task?.to,b);
  if(from>=0&&to>from){
   base.push({name:'Cars Région Savoie · S71',url:'https://www.altibus.com/wp-content/uploads/S71-Aime-La-Plagne-station.pdf',
    bookingUrl:'https://booking-one.altibus.com/',status:'À réserver — prise en charge non confirmée',
    note:'Réserver la veille avant midi (jeudi). Vérifier le quai, le tarif et la disponibilité auprès d’Altibus.',
    timetableDirection:stops[from][0]+' → '+stops[to][0],timetableLabel:'Heure de départ → heure d’arrivée indicative',
    timetable:[stops[from][2]+'–'+stops[to][2]]});
  }
 }
 // S72: only the courses explicitly marked "sur réservation" in the winter timetable.
 if(day>='2026-12-12'&&day<='2027-04-17'){
  const weekday=new Date(day+'T12:00:00Z').getUTCDay();
  const stops=[
   {name:'Landry – Gare SNCF',pattern:/\blandry\b/i,lat:45.5739785,lon:6.7337776},
   {name:'Montchavin – Poste de Police',pattern:/\bmontchavin\b/i,lat:45.5602489,lon:6.7339975},
   {name:'Les Coches – Office de tourisme',pattern:/\bles coches\b/i,lat:45.5551580,lon:6.7268179}
  ];
  const match=(endpoint,label)=>{
   const point=pt(endpoint);
   if(point)return stops.findIndex(stop=>meters(point,stop)<=400);
   const matches=stops.filter(stop=>stop.pattern.test(label));
   return matches.length===1?stops.indexOf(matches[0]):-1;
  };
  const from=match(task?.from,a),to=match(task?.to,b);
  if(weekday&&from>=0&&to>=0&&from!==to){
   const uphill=from<to;
   const hours=weekday===6
    ?(uphill?[['17:20','17:40','17:50']]:[['18:20','18:00','17:50']])
    :(uphill?[['13:45','14:05','14:15']]:[['10:00','09:40','09:30'],['16:00','15:40','15:30']]);
   base.push({name:'Cars Région Savoie · S72',url:'https://www.altibus.com/wp-content/uploads/S72-Landry-Montchavin-Les-Coches.pdf',
    bookingUrl:'https://booking-one.altibus.com/',status:'À réserver — prise en charge non confirmée',
    note:'Réserver auprès d’Altibus et vérifier la disponibilité et le tarif. L’heure d’arrivée est indicative.',
    timetableDirection:stops[from].name+' → '+stops[to].name,
    timetableLabel:'Heure de départ → heure d’arrivée indicative',
    timetable:hours.map(row=>row[from]+'–'+row[to])});
  }
 }
 // Lignes du marché publiées par la Communauté de communes Pyrénées Vallées des Gaves.
 if(!day||new Date(day+'T12:00:00Z').getUTCDay()===2){
  const marketLines=[
   ['Artalens-Souin', /\b(?:artalens|souin|vier[- ]bordes|ar[bg]ouix|ayros|saint[- ]pastous|boo[- ]silhen)\b/i],
   ['Estaing', /\b(?:estaing|sireix|arcizans[- ]avant|uz|saint[- ]savin)\b/i],
   ['Gez', /\b(?:gez|s[èe]re[- ]en[- ]lavedan|salles|ouzous|agos[- ]vidalos|agos|vidalos|ayzac[- ]ost|ayzac|ost)\b/i],
   ['Préchac', /\b(?:pr[ée]chac|beaucens|villelongue|soulom|pierrefitte[- ]nestalas|adast|lau[- ]balagnas)\b/i]
  ];
  for(const [origin, stops] of marketLines){
   if((argeles.test(a)&&stops.test(b))||(argeles.test(b)&&stops.test(a))){
    base.push({...{"url":"https://ccpvg.fr/vie-pratique/transports/ptibus-transports-a-la-demandes/","phone":"0 805 608 100","status":"À réserver — prise en charge non confirmée","note":"Le mardi matin. Appeler de 8 h à 16 h au plus tard la veille. Tarif publié : 1 € par trajet ou 2 € aller-retour, à régler en espèces au chauffeur. Confirmer l’arrêt, le créneau et la disponibilité auprès de la centrale."},name:'PTi’Bus marché · '+origin+' ↔ Argelès-Gazost'});
   }
  }
 }
 if(!day||new Date(day+'T12:00:00Z').getUTCDay()===1){
  const luz=/\bluz[- ](?:saint|st\.?)[- ]sauveur\b/i;
  const marketLines=[
   ['Barèges', /\b(?:bar[èe]ges|sers|betpouey|viey|viella|esterre)\b/i],
   ['Gavarnie', /\b(?:gavarnie|g[èe]dre|pragn[èe]res)\b/i],
   ['Viscos', /\b(?:viscos|ch[èe]ze|saligos|sassis|esqui[èe]ze[- ]s[èe]re)\b/i]
  ];
  for(const [origin,stops] of marketLines){
   if((luz.test(a)&&stops.test(b))||(luz.test(b)&&stops.test(a))){
    base.push({name:'PTi’Bus marché · '+origin+' ↔ Luz-Saint-Sauveur',
     url:'https://ccpvg.fr/vie-pratique/transports/ptibus-transports-a-la-demandes/',phone:'0 805 608 100',
     status:'À réserver — prise en charge non confirmée',
     note:'Le lundi matin. Réserver le vendredi de 8 h à 16 h. Tarif publié : 1 € par trajet ou 2 € aller-retour, à régler en espèces au chauffeur. Faire confirmer l’arrêt et le créneau.'});
   }
  }
 }
 const aspe=/\b(?:sarrance|bedous|aydius|osse[- ]en[- ]aspe|l[ée]es[- ]athas|accous|lescun|cette[- ]eygun|etsaut|borce|urdos)\b/i;
 const aspeFrom=a.match(aspe)?.[0],aspeTo=b.match(aspe)?.[0];
 if(aspeFrom&&aspeTo&&scheduleLabel(aspeFrom)!==scheduleLabel(aspeTo)&&
    (!day||[3,4,6].includes(new Date(day+'T12:00:00Z').getUTCDay()))){
  base.push({name:'Mou Ha · TAD vallée d’Aspe',url:'https://www.hautbearn.fr/vivre-habiter/se-deplacer/transports-en-commun',
   bookingUrl:'https://start.tpo-resa.padam.io',phone:'05 64 19 02 59',
   status:'À réserver — prise en charge non confirmée',
   note:'Gratuit, entre arrêts désignés. Mercredi et samedi : 9 h à 18 h de novembre à mai, 8 h à 19 h 30 de juin à octobre. Jeudi : 8 h à 14 h. Hors jours fériés. Par téléphone, réserver avant 17 h la veille ou le jour ouvré précédent. Confirmer les arrêts et le créneau.'});
 }
 const fromTad=txikTadCommune(a),toTad=txikTadCommune(b);
 if(fromTad&&toTad&&(!day||new Date(day+'T12:00:00Z').getUTCDay()!==0)&&
    (TXIK_TAD_DESTINATIONS.get(fromTad)?.has(toTad)||TXIK_TAD_DESTINATIONS.get(toTad)?.has(fromTad))){
  base.push({name:'TXIK TXAK · transport à la demande',url:'https://www.txiktxak.fr/vos-moyens-de-transport-a-la-carte/le-service-de-transport-a-la-demande/',
   bookingUrl:'https://txiktxak-paysbasque.simpliciti.fr/',phone:'05 47 75 76 64',
   status:'Desserte et créneau à vérifier — réservation obligatoire',
   note:'Du lundi au samedi, hors jours fériés. Réservation possible jusqu’à une heure avant le départ, sous réserve de disponibilité. Tarif publié : 1,40 € le voyage. La desserte s’effectue entre une adresse et un point de dépose autorisé. Vérifier les adresses exactes auprès de TXIK TXAK.'});
 }
 const yegoAreas=[
  [/\b(?:azur|magescq|soustons[- ]costemale)\b/i,/\bsoustons\b/i,[1,3,5]],
  [/\b(?:orx|saubrigues)\b/i,/\b(?:labenne|saint[- ]vincent[- ]de[- ]tyrosse)\b/i,[2,4,6]],
  [/\b(?:josse|saubusse|saint[- ]jean[- ]de[- ]marsacq|sainte[- ]marie[- ]de[- ]gosse|saint[- ]martin[- ]de[- ]hinx)\b/i,
   /\bsaint[- ]vincent[- ]de[- ]tyrosse\b/i,[2,4,6]]
 ];
 const weekday=day?new Date(day+'T12:00:00Z').getUTCDay():null;
 if(yegoAreas.some(([origin,destination,days])=>(weekday===null||days.includes(weekday))&&
    ((origin.test(a)&&destination.test(b))||(origin.test(b)&&destination.test(a))))){
  base.push({name:'Yégo à la demande · MACS',url:'https://www.yego.fr/a-la-demande/',bookingUrl:'https://tad.trans-landes.fr/',
   phone:'05 58 56 87 50',status:'À réserver — prise en charge non confirmée',
   note:'Service gratuit, de 9 h à 12 h et de 13 h 30 à 16 h 30 selon le secteur, hors jours fériés. Réserver la veille avant 17 h, ou le samedi avant 12 h pour le lundi. Inscription avant le premier trajet. Confirmer l’adresse, l’arrêt Yégo et le créneau.'});
 }
 const orthe=/\b(?:b[ée]lus|cagnotte|cauneille|hastingues|labatut|oeyregave|orist|orthevielle|pey|port[- ]de[- ]lanne|saint[- ]cricq[- ]du[- ]gave|saint[- ][ée]tienne[- ]d['’]orthe|saint[- ]lon[- ]les[- ]mines|sorde[- ]l['’]abbaye)\b/i;
 const arrigans=/\b(?:estibeaux|habas|gaas|mimbaste|misson|mouscard[èe]s|ossages|pouillon|tilh)\b/i;
 const peyrehorade=/\bpeyrehorade\b/i;
 // Jours et plages sur place d’après la fiche Trans-Landes en vigueur au 01/09/2026.
 const transportheServices=[
  ['Pays d’Orthe',orthe,'Peyrehorade',peyrehorade,[3,5],'Mercredi et vendredi, de 9 h à 11 h ou de 9 h 45 à 11 h 45 sur place.','peyrehorade/',1],
  ['Pays d’Orthe',new RegExp(orthe.source+'|'+peyrehorade.source,'i'),'Dax',/\bdax\b/i,[2,4,6],'Mardi, jeudi et samedi, de 14 h 30 à 17 h 30 sur place.','dax/',1.5],
  ['Arrigans',arrigans,'Peyrehorade',peyrehorade,[4,5],'Jeudi de 9 h 30 à 11 h 30, vendredi de 14 h 30 à 17 h 30 sur place.','arrigan-peyrehorade/',1],
  ['Arrigans',arrigans,'Dax',/\bdax\b/i,[3,6],'Mercredi de 14 h 30 à 17 h 30, samedi de 9 h à 11 h sur place.','arrigan-dax/',1.5],
  ['Arrigans',arrigans,'Orthez',/\borthez\b/i,[2],'Mardi, de 9 h 30 à 11 h 30 sur place.','arrigan-orthez/',1.5]
 ];
 for(const [sector,origin,city,destination,days,window,page,price] of transportheServices){
  if((weekday===null||days.includes(weekday))&&
     ((origin.test(a)&&destination.test(b))||(origin.test(b)&&destination.test(a)))){
   base.push({name:'Transp’Orthe · '+sector+' ↔ '+city,url:'https://www.trans-landes.fr/se-deplacer/tad/transp-orthe/'+page,
    bookingUrl:'https://tad.trans-landes.fr/',phone:'05 58 56 80 88',status:'À réserver — prise en charge non confirmée',
    note:window+' Tarif adulte : '+(price===1?'1 € le trajet, 2 € aller-retour.':'1,50 € le trajet, 3 € aller-retour.')+
     ' Les pages de réservation indiquent la veille à 16 h, la fiche horaire de septembre indique 17 h. Réserver avant 16 h par précaution et confirmer l’arrêt et le créneau.'});
  }
 }
 const seignanxOrigin=/\b(?:biarrotte|biaudos|saint[- ]andr[ée][- ]de[- ]seignanx|saint[- ]barth[ée]lemy|saint[- ]laurent[- ]de[- ]gosse)\b/i;
 const seignanxRoutes=[
  [1,/\bsaint[- ](?:andr[ée]|martin)[- ]de[- ]seignanx\b/i,[2,4,6],'Mardi et jeudi matin et après-midi, samedi matin.'],
  [2,/\b(?:saint[- ]martin[- ]de[- ]seignanx|ondres|tarnos)\b/i,[3,6],'Mercredi matin et après-midi, samedi après-midi.'],
  [3,/\bbayonne\b/i,[5],'Vendredi matin et après-midi. À Bayonne, arrêt Réduit Boufflers.']
 ];
 for(const [line,destination,days,service] of seignanxRoutes){
  if((!day||day>='2026-11-03'&&days.includes(weekday))&&
     ((seignanxOrigin.test(a)&&destination.test(b))||(seignanxOrigin.test(b)&&destination.test(a)))){
   base.push({name:'Seignanx mobilités · itinéraire '+line,url:'https://www.trans-landes.fr/se-deplacer/tad/tad-seignanx-mobilites/itineraire-'+line+'/',
    bookingUrl:'https://tad.trans-landes.fr/',phone:'05 58 56 87 56',status:'À réserver — prise en charge non confirmée',
    note:service+' Hors jours fériés. Tarif publié : 1 € le trajet. Réserver avant 17 h la veille, ou le dernier jour ouvré en cas de férié. L’opérateur confirme l’arrêt et l’heure de prise en charge.'});
  }
 }
 const saintPaulDax=/\bsaint[- ]paul[- ]l[èe]s[- ]dax\b/i;
 const daxCity=text=>/\bdax\b/i.test(text)&&!saintPaulDax.test(text)&&!/\bb[ée]nesse[- ]l[èe]s[- ]dax\b/i.test(text);
 const couralinRoutes=[
  ['A',/\b(?:herm|gourbera)\b/i,text=>saintPaulDax.test(text)],
  ['B',/\bt[ée]thieu\b/i,text=>saintPaulDax.test(text)],
  ['C',/\b(?:candresse|yzosse)\b/i,daxCity],
  ['D',/\bsaugnac[- ]et[- ]cambran\b/i,daxCity],
  ['E',/\b(?:siest|heugas|b[ée]nesse[- ]l[èe]s[- ]dax|saint[- ]pandelon)\b/i,daxCity],
  ['F',/\b(?:rivi[èe]re[- ]saas[- ]et[- ]gourby|angoum[ée]|m[ée]es)\b/i,daxCity],
  ['G',/\b(?:tercis[- ]les[- ]bains|oeyreluy)\b/i,daxCity]
 ];
 // Calendrier 2026–2027 de la zone A (académie de Bordeaux).
 const zoneAHoliday=day&&[['2026-10-17','2026-11-02'],['2026-12-19','2027-01-04'],
  ['2027-02-13','2027-03-01'],['2027-04-10','2027-04-26'],['2027-07-03','2027-09-02']].some(([start,end])=>day>=start&&day<end);
 if(weekday!==0){
  for(const [line,origin,destination] of couralinRoutes){
   if(line==='G'&&day&&weekday!==6&&!zoneAHoliday)continue;
   if((origin.test(a)&&destination(b))||(origin.test(b)&&destination(a))){
    base.push({name:'Couralin+ · ligne '+line,url:'https://www.trans-landes.fr/se-deplacer/tad/couralin/'+line.toLowerCase()+'/',
     bookingUrl:'https://tad.trans-landes.fr/',phone:'05 58 56 80 85',status:'À réserver — prise en charge non confirmée',
     note:(line==='G'?'Samedi toute l’année et en semaine pendant les vacances de la zone A (calendrier 2026–2027). ':'Du lundi au samedi. ')+
      'Hors jours fériés. Pour le lundi, réserver le samedi avant midi. Pour les autres jours, la page générale indique 17 h la veille et certaines fiches de ligne 16 h. Vérifier la limite, l’arrêt et le créneau auprès de Trans-Landes.'});
   }
  }
 }
 const grandDax=/\b(?:angoum[ée]|b[ée]nesse[- ]l[èe]s[- ]dax|candresse|gourbera|herm|heugas|m[ée]es|narrosse|oeyreluy|rivi[èe]re[- ]saas[- ]et[- ]gourby|saint[- ]pandelon|saint[- ]vincent[- ]de[- ]paul|saugnac[- ]et[- ]cambran|seyresse|siest|tercis[- ]les[- ]bains|t[ée]thieu|yzosse)\b/i;
 const daxPole=text=>daxCity(text)||saintPaulDax.test(text);
 const daxArea=text=>daxPole(text)||grandDax.test(text);
 if(weekday!==0&&((daxArea(a)&&daxPole(b))||(daxArea(b)&&daxPole(a)))){
  base.push({name:'Couralin+ · substitution PMR et plus de 80 ans',url:'https://www.grand-dax.fr/vivre-au-grand-dax/deplacements-et-transports/transport-de-substitution/',
   bookingUrl:'https://tad.trans-landes.fr/',phone:'05 58 56 80 85',
   status:'Sous conditions d’accès — prise en charge non confirmée',
   note:'Sur réservation, jusqu’à trois allers-retours par semaine. Pour les PMR : domicile vers une adresse à Dax ou Saint-Paul-lès-Dax. Pour les plus de 80 ans : domicile vers un arrêt de substitution. Préciser sa situation à Trans-Landes et faire confirmer la desserte et le créneau.'});
 }
 const biscabusLocal=/\b(?:biscarrosse|navarrosse|maguide|mountagnotte)\b/i;
 // Le dépliant publie un calendrier distinct pour les samedis et des services sans réservation à Noël.
 const biscabusSpecial=day&&((day>='2026-12-19'&&day<='2027-01-03')||
  ['2026-11-11','2027-03-29','2027-05-01','2027-05-06','2027-05-08','2027-05-17'].includes(day));
 const biscabusSaturday=weekday===6&&((day>='2026-09-07'&&day<='2026-10-31')||(day>='2027-04-03'&&day<='2027-06-05'));
 const biscabusWeekday=weekday>=1&&weekday<=5&&day>='2026-11-02'&&day<='2027-06-11';
 if(biscabusLocal.test(a)&&biscabusLocal.test(b)&&(!day||!biscabusSpecial&&(biscabusSaturday||biscabusWeekday))){
  base.push({name:'Biscabus · plage, lac et bourg sur réservation',url:'https://www.trans-landes.fr/se-deplacer/tad/biscabus/demande/',
   bookingUrl:'https://tad.trans-landes.fr/',phone:'05 58 56 80 86',status:'À réserver — prise en charge non confirmée',
   note:'Selon le calendrier de la fiche du 7 septembre 2026 au 11 juin 2027. Réserver avant 17 h 30 la veille, ou le samedi avant midi pour un trajet le lundi. Correspondances avec les cars régionaux 415 et 511 à la gare routière. Confirmer l’arrêt et le départ auprès de Trans-Landes.'});
 }
 // Circuits Lakéo publiés à compter du 6 juillet 2026.
 const lakeoCircuits=[
  [1,/\b(?:biscarrosse|parentis[- ]en[- ]born|gastes|sainte[- ]eulalie[- ]en[- ]born)\b/i,/\bmimizan\b/i,'Lundi vers Mimizan'],
  [2,/\b(?:lue|ychoux)\b/i,/\bsanguinet\b/i,'Mardi vers Sanguinet'],
  [3,/\b(?:sanguinet|biscarrosse)\b/i,/\bparentis[- ]en[- ]born\b/i,'Mercredi vers Parentis-en-Born'],
  [3,/\bsanguinet\b/i,/\bbiscarrosse\b/i,'Mercredi vers Biscarrosse'],
  [4,/\b(?:sainte[- ]eulalie[- ]en[- ]born|gastes|lue|ychoux)\b/i,/\bparentis[- ]en[- ]born\b/i,'Jeudi vers Parentis-en-Born'],
  [4,/\b(?:parentis[- ]en[- ]born|ychoux|lue)\b/i,/\bmimizan\b/i,'Jeudi vers Mimizan'],
  [5,/\b(?:lue|sainte[- ]eulalie[- ]en[- ]born|gastes|parentis[- ]en[- ]born)\b/i,/\bbiscarrosse\b/i,'Vendredi vers Biscarrosse']
 ];
 for(const [serviceDay,origin,destination,service] of lakeoCircuits){
  if((!day||day>='2026-07-06'&&weekday===serviceDay)&&
     ((origin.test(scheduleLabel(a))&&destination.test(scheduleLabel(b)))||(origin.test(scheduleLabel(b))&&destination.test(scheduleLabel(a))))){
   base.push({name:'Lakéo TAD · '+service,url:'https://www.ccgrandslacs.fr/vivre-ici/mobilite/transport-a-la-demande/',
    bookingUrl:'https://tad.trans-landes.fr/',phone:'05 58 56 87 54',status:'À réserver — prise en charge non confirmée',
    note:'Hors jours fériés. Tarif publié : 2,50 € le trajet, 4,50 € aller-retour. Réserver avant 17 h la veille. Faire confirmer l’arrêt et le créneau, transmis par SMS après réservation.'});
  }
 }
 // Le samedi, Digo alterne selon le numéro de semaine ISO.
 if(!day||[2,3,4,5,6].includes(weekday)){
  const origins=[
   [1,/\b(?:lit et mixe|mixe|saint girons|vielle saint girons|vielle|leon|saint michel escalus|castets)\b/,[3,5],1,'Mercredi, vendredi et samedi en semaine impaire.'],
   [2,/\b(?:saint julien en born|uza|levignacq|linxe|taller|castets)\b/,[2,4],0,'Mardi, jeudi et samedi en semaine paire.']
  ];
  const first=scheduleLabel(a),second=scheduleLabel(b),destination=/\b(?:saint paul les dax|dax)\b/;
  let parity=null;
  if(weekday===6){
   const thursday=new Date(Date.parse(day+'T12:00:00Z')-2*86400000);
   const january=Date.UTC(thursday.getUTCFullYear(),0,1);
   parity=Math.ceil((thursday.getTime()-january)/604800000)%2;
  }
  for(const [line,origin,days,saturday,service] of origins){
   if((!day||days.includes(weekday)||parity===saturday)&&
      ((origin.test(first)&&destination.test(second))||(origin.test(second)&&destination.test(first)))){
    base.push({name:'Digo · TAD '+line,url:'https://digo-cln.fr/transport-a-la-demande-cote-landes-nature/',bookingUrl:'https://tad.trans-landes.fr/',
     phone:'05 58 56 87 52',status:'À réserver — prise en charge non confirmée',
     note:service+' Hors jours fériés. Destinations : Grand Mail, gare SNCF et hôpital de Dax. Réserver la veille jusqu’à 16 h. Tarif publié : 1 € l’aller ou 2 € aller-retour, en espèces. Confirmer l’arrêt et le créneau.'});
   }
  }
 }
 for(const line of ['360','380','460','461'])base.push(...proximitiReferences(task||{},line));
 const remiU=remiUVacationReference(task||{});
 if(remiU)base.push(remiU);
 const remiL=remiLReservationReference(task||{},a,b);
 if(remiL)base.push(remiL);
 const remi185=remi185FeederReference(task||{},a,b);
 if(remi185)base.push(remi185);
 const remi800=remi800FeederReference(task||{},a,b);
 if(remi800)base.push(remi800);
 const remi800Local=remi800LocalReference(task||{},a,b);
 if(remi800Local)base.push(remi800Local);
 base.push(...remiLocalReferences(task||{},a,b));
 const remiChateauroux=remiChateaurouxFeederReference(task||{},a,b);
 if(remiChateauroux)base.push(remiChateauroux);
 const pipa=/pipa|parc industriel de la plaine de l.?ain|saint[- ]?vulbas/i.test(a+' '+b);
 if(pipa){
  if(/amb[ée]rieu/i.test(a+' '+b))base.push(PIPA_TAD[0]);
  if(/meximieux/i.test(a+' '+b))base.push(PIPA_TAD[1]);
  // La fiche mission peut ne contenir que l’adresse d’arrivée. Afficher les deux accès PIPA
  // dans ce cas, sans prétendre qu’un départ depuis une ville précise a été trouvé.
  if(!/amb[ée]rieu|meximieux/i.test(a+' '+b))base.push(...PIPA_TAD);
 }
 return [...new Map(base.map(t=>[t.name,t])).values()];
}
let ordreInverse=false;try{ordreInverse=(globalThis.CPAccount?.storage || globalThis.localStorage)?.getItem('cp_hub_ordre')==='desc';}catch(_){}
function previousArrivalJourneys(task,view){
 if(task?.label!=='Jonction'||view?.task?.label!==task.label||
    (!task.afterMissedTransport&&!['gps','adresse','rue'].includes(task.toPrecision))||!pt(task.to))return [];
 const unchanged=({to,toPrecision,exactTarget,approximateTo,approximateEndpoint,lazy,walkMaxMeters,earliestDeparture,afterMissedTransport,fromAddress,toAddress,...rest})=>
  Object.entries(rest).filter(([,value])=>value!==undefined).sort(([a],[b])=>a.localeCompare(b));
 if(JSON.stringify(unchanged(task))!==JSON.stringify(unchanged(view.task)))return [];
 const oldStart=parisDayParts(view.task.earliestDeparture),newStart=parisDayParts(task.earliestDeparture);
 if(!oldStart||!newStart||oldStart.day!==newStart.day)return [];
 const prior=pt(view.task.to);
 if(!task.afterMissedTransport&&prior&&prior.lat===task.to.lat&&prior.lon===task.to.lon&&view.task.toPrecision===task.toPrecision)return [];
 return [...(view.picks||[]).map(p=>p.journey),...(view.others||[]),...(view.alternatives||[])]
  .map(j=>j.legs.filter(l=>!isFoot(l)).map(({mode,line,from,to,departure,arrival})=>({mode,line,from,to,departure,arrival})))
  .filter(legs=>legs.length);
}
function previousOnly(previous,view){
 const key=legs=>JSON.stringify(legs.filter(l=>!isFoot(l)).map(l=>[l.mode,l.line,l.from,l.to,ms(l.departure),ms(l.arrival)]));
 const seen=new Set([...(view.picks||[]).map(p=>p.journey),...(view.others||[])].filter(j=>!j.computing).map(j=>key(j.legs)));
 return previous.filter(legs=>{
  const id=key(legs);
  if(seen.has(id))return false;
  seen.add(id);return true;
 });
}
function nextDepartureAfterMiss(view,now=Date.now()){
 if(!view.task?.afterMissedTransport&&!view.task?.liveGps)return null;
 const earliest=Math.max(now,ms(view.task.earliestDeparture));
 return [...(view.picks||[]).map(p=>p.journey),...(view.others||[])]
  .filter(j=>!j.computing&&ms(j.departure)>=earliest&&Number.isFinite(ms(j.arrival))&&
   !(j.reasons||[]).some(r=>/horaires incohérents|annulée|hors plage de jour/.test(r)))
  .sort((a,b)=>ms(a.departure)-ms(b.departure)||ms(a.arrival)-ms(b.arrival))[0]||null;
}
// 28/11/2026 : extraite de selectJourneyCards pour être réutilisée par les boutons « Rechercher un
// autre trajet avant/après » (évite de dupliquer la logique d'identification d'une même course).
function boardingKey(j){
 const ride=j?.legs?.find(l=>!isFoot(l));
 if(!ride||!Number.isFinite(ms(ride.departure)))return null;
 const norm=s=>String(s||'').toLowerCase().trim();
 const raw=ride.gtfsRaw;
 // Preserve complete vehicle sequences for every chained journey, including coach + local bus.
 if((ride.mode==='Train'&&!raw?.tripId)||j.legs.filter(l=>!isFoot(l)).length>1)return JSON.stringify(['chain',j.legs.filter(l=>!isFoot(l)).map(l=>{
  const g=l.gtfsRaw;
  const finalRide=l===j.legs.filter(x=>!isFoot(x)).at(-1);
  return [l.mode,norm(g?.networkId||g?.network||l.provider),g?.tripId||norm(l.line),g?.date||g?.serviceDate||parisDayParts(l.departure)?.day,Math.floor(ms(l.departure)/60000),finalRide&&g?.tripId?'final-stop-variant':Math.floor(ms(l.arrival)/60000),finalRide&&g?.tripId?'':norm(l.to)];
 })]);
 if(raw?.tripId)return JSON.stringify([ride.mode,norm(raw.networkId||raw.network||ride.provider),raw.tripId,
  raw.date||raw.serviceDate||parisDayParts(ride.departure)?.day]);
 return JSON.stringify([ride.mode,norm(raw?.network||ride.provider),norm(ride.line),
  norm(ride.from),Math.floor(ms(ride.departure)/60000)]);
}
// 23/12/2026 (Laurent : mission Sallanches 24/12, « enlève les doublons » — deux cartes affichées côte à côte,
// départ/arrivée/durée totale strictement identiques, ne différant QUE par un embarquement interchangeable en
// cours de route — ex. réel observé : marche 5 min puis Bus 25 05:56 identique dans les deux cas, puis
// correspondance « Bus 21 06:07–06:25 » contre « Bus 2 06:24–06:27 », puis exactement le même train L2/L3 et le
// même bus Y85 jusqu'à l'arrivée) : boardingKey() (ci-dessus) identifie à raison CHAQUE embarquement réel
// distinct, y compris celui-là — demande explicite de Laurent le 06/12/2026, qui ne doit pas être affaiblie ici.
// Mais quand TOUS les autres embarquements ET l'heure de départ/arrivée globale sont rigoureusement identiques,
// et qu'un SEUL embarquement diffère (quelle que soit sa position dans la chaîne, pas seulement le premier), les
// deux options mènent au même résultat pour l'usager : peu importe lequel des deux bus interchangeables il
// prend, il attrape la suite identique derrière.
// 24/12/2026 (Laurent, même mission, vérification en direct : « là il y a un réel problème ») : second cas,
// cette fois avec un embarquement RÉEL EN PLUS plutôt qu'interchangeable — « Bus 21 10:04–10:21 › Bus 25
// 10:32–10:33 (direction Epagny Metz-Tessy, soit le point de départ) › L2 10:49 » contre « Bus 21 10:04–10:22 ›
// L2 10:49 » : même train L2 attrapé à la même heure, même arrivée et durée globale rigoureusement identiques,
// mais la première option ajoute un aller-retour de bus inutile (1 min, direction le point de départ) qui ne
// fait gagner ni arriver plus tôt. C'est trySubstituteLongWalk() (cf. plus haut, substitution d'une marche par
// un bus/tram local) qui propose cette correspondance : elle choisit par marche totale minimale (walkTotal),
// jamais en comparant si le résultat final est réellement meilleur qu'à pied. Revoir cette substitution en
// profondeur est risqué si tard avant une mission du lendemain (des dizaines de correctifs ciblés y sont déjà
// empilés, cf. commentaires datés ci-dessus) : on filtre donc ici, à l'affichage, le cas où un trajet n'est
// qu'un AUTRE trajet déjà retenu, avec UN SEUL embarquement réel strictement superflu en plus (mêmes horaires
// globaux, même suite de courses par ailleurs) — on ne garde alors que la version la plus simple (celle avec le
// moins d'embarquements), jamais celle qui ajoute un détour sans bénéfice.
// rideOutcomeSignature()/isOutcomeEquivalent()/outcomeHasRedundantExtra() ne servent qu'à repérer ces deux cas précis (toutes les autres
// courses confirmées par GTFS, horaires globaux identiques à la minute) pour ne garder qu'une seule carte parmi
// des options strictement équivalentes ou strictement moins bonnes — jamais entre deux trajets dont deux
// courses embarquées ou plus diffèrent véritablement (ou dont l'arrivée/la durée diffère), qui restent chacun
// affichés comme avant.
function rideOutcomeSignature(j){
 if(!j)return null;
 const rides=(j.legs||[]).filter(l=>!isFoot(l));
 if(rides.length<2)return null;
 if(!Number.isFinite(ms(j.departure))||!Number.isFinite(ms(j.arrival))||!Number.isFinite(j.durationMinutes))return null;
 const norm=s=>String(s||'').toLowerCase().trim();
 const rideSigs=[];
 for(const l of rides){
  const g=l.gtfsRaw;
  if(!g?.tripId)return null;
  rideSigs.push([l.mode,norm(g.networkId||g.network||l.provider),g.tripId,g.date||g.serviceDate||parisDayParts(l.departure)?.day].join('|'));
 }
 return{overall:JSON.stringify([Math.round(ms(j.departure)/60000),Math.round(ms(j.arrival)/60000),j.durationMinutes]),rideSigs};
}
// Même résultat global (overall identique) ET même nombre d'embarquements : équivalents si un SEUL diffère
// (embarquement interchangeable, cf. cas Bus 21/Bus 2 ci-dessus).
function isOutcomeEquivalent(a,b){
 if(!a||!b||a.overall!==b.overall||a.rideSigs.length!==b.rideSigs.length)return false;
 let diff=0;
 for(let i=0;i<a.rideSigs.length;i++)if(a.rideSigs[i]!==b.rideSigs[i])diff++;
 return diff<=1;
}
// Même résultat global, mais l'un des deux a EXACTEMENT un embarquement réel de plus que l'autre : superflu si
// en le retirant (à n'importe quelle position) on retombe exactement sur la suite de courses de l'autre (cf.
// cas Bus 25 « direction Epagny Metz-Tessy » ci-dessus). Renvoie le nombre d'embarquements du trajet le plus
// simple des deux si c'est le cas (toujours strictement inférieur à max(a,b).length), sinon null.
function outcomeHasRedundantExtra(a,b){
 if(!a||!b||a.overall!==b.overall)return null;
 const diffLen=a.rideSigs.length-b.rideSigs.length;
 if(Math.abs(diffLen)!==1)return null;
 const shorter=diffLen<0?a.rideSigs:b.rideSigs,longer=diffLen<0?b.rideSigs:a.rideSigs;
 for(let skip=0;skip<longer.length;skip++){
  let j=0,matches=true;
  for(let i=0;i<longer.length;i++){
   if(i===skip)continue;
   if(longer[i]!==shorter[j]){matches=false;break;}
   j++;
  }
  if(matches)return shorter.length;
 }
 return null;
}
function selectJourneyCards(view,next,limit=6){
 const others=[...(view.picks||[]).map(p=>p.journey),...(view.others||[])].filter(j=>j!==next);
 const quality=j=>j.feasible?0:j.scheduled?1:j.computing?3:2;
 const gap=j=>Number.isFinite(j.slackMinutes)?Math.abs(j.slackMinutes-(j.marginMinutes||0)):0;
 const deadline=Number.isFinite(ms(view.task?.latestArrival));
 const ranked=others.map(journey=>({journey,missing:missingWalkLabels(journey,view.task).length}))
  .sort((a,b)=>quality(a.journey)-quality(b.journey)||a.missing-b.missing||
   (deadline?gap(a.journey)-gap(b.journey):ms(a.journey.departure)-ms(b.journey.departure))||
   a.journey.durationMinutes-b.journey.durationMinutes);
 const seen=new Set([boardingKey(next)]),selected=[];
 const available=Math.max(0,limit-(next?1:0));
 const task=view.task;
 // Live GPS: retain a usable metro alternative even when tram/bus dominates the general ranking.
 if(task?.liveGps&&available>0&&!next?.legs?.some(l=>/^(Métro|Metro|Subway)$/i.test(l.mode||''))){
  const metro=ranked.map(x=>x.journey).filter(j=>(j.feasible||j.scheduled)&&ms(j.departure)>=ms(task.earliestDeparture)&&j.legs.some(l=>/^(Métro|Metro|Subway)$/i.test(l.mode||''))&&!seen.has(boardingKey(j))).sort((a,b)=>ms(a.departure)-ms(b.departure)||ms(a.arrival)-ms(b.arrival))[0];
  if(metro){selected.push(metro);seen.add(boardingKey(metro));}
 }
 if(selected.length<available&&available>1&&task?.windowKind==='arrival'&&Number.isFinite(task.windowStartMs)){
  const opening=parisDayParts(task.windowStartMs);
  if(opening&&opening.minute<720){
   const noon=task.windowStartMs+(720-opening.minute)*60000;
   // 05/12/2026 (Laurent : premier résultat « Aller » loin de l'ouverture — fallait cliquer plusieurs
   // fois sur « Rechercher un autre trajet avant » pour obtenir un départ pourtant évident dès le début) :
   // ce créneau « matin » ne prenait que le PREMIER élément de `ranked`, trié par écart à la marge avant
   // l'heure limite (gap) — pas par proximité de l'ouverture (windowStartMs). Avec une grande marge
   // (ex. 60 min), ce tri favorise un trajet qui arrive longtemps après l'ouverture (proche de l'heure
   // limite moins la marge) plutôt que le premier trajet raisonnable juste après l'ouverture, qui est
   // pourtant le but de ce créneau. On choisit maintenant, parmi les candidats du matin de la MEILLEURE
   // qualité disponible (réalisable/programmé d'abord, comme le fait déjà `ranked`), celui dont l'arrivée
   // est la plus proche de l'ouverture (et après elle si possible), plutôt que celui le plus proche de la marge.
   const eligible=ranked.filter(({journey})=>!journey.computing&&ms(journey.arrival)<noon&&
    (!boardingKey(journey)||!seen.has(boardingKey(journey))));
   const bestQuality=eligible.length?Math.min(...eligible.map(({journey})=>quality(journey))):null;
   const openingGap=({journey})=>{const arr=ms(journey.arrival),d=arr-task.windowStartMs;return d>=0?d:-d*2;};
   const morning=bestQuality===null?undefined:eligible.filter(({journey})=>quality(journey)===bestQuality)
    .sort((a,b)=>openingGap(a)-openingGap(b)||a.missing-b.missing||a.journey.durationMinutes-b.journey.durationMinutes)[0];
   if(morning){
    selected.push(morning.journey);
    seen.add(boardingKey(morning.journey));
   }
  }
 }
 for(const {journey} of ranked){
  if(selected.includes(journey))continue;
  if(selected.length>=available)break;
  const key=boardingKey(journey);
  if(key&&seen.has(key))continue;
  if(key)seen.add(key);
  selected.push(journey);
 }
 return selected;
}
// 06/12/2026 (Laurent : « il faut afficher tous les trajets possibles qui arrivent avant l'heure de
// prise en charge, sans les filtrer » — un TER arrivant à 08h10 à la gare routière d'Annemasse, et les
// bus réellement disponibles ensuite (pas seulement le T1), n'apparaissaient jamais) : selectJourneyCards
// plafonne à 6 cartes et classe par écart à la marge, ce qui peut masquer des trajets qui arrivent
// pourtant largement avant l'échéance ; surtout, les trajets écartés comme « arrivée trop tôt pour le
// créneau choisi » ou « marche trop longue » ne sortent normalement QUE via les boutons « Rechercher un
// autre trajet avant/après » (hiddenPool). Pour une recherche à échéance (windowKind==='arrival', ex.
// heure de prise en charge), on construit ici la liste complète — picks + others + hiddenPool réunis,
// sans classement ni plafond — de tout ce qui arrive avant cette échéance et qui n'est pas purement
// impossible (annulé, horaires incohérents, en dehors de la fenêtre de circulation, ou déjà avant la fin
// de la mission précédente) ; chaque embarquement réel (même train/bus) n'apparaît qu'une fois.
// 29/12/2026 (Jonage, avenue sans numéro) : quand l'adresse de la mission est elle-même approximative (rue ou
// centre-ville, déjà signalée sur la carte), la première ou la dernière marche ne peut pas tomber à 20 m près. Sa
// distance est calculée : le trajet reste affiché, avec ses alertes. Les marches entre deux arrêts restent strictes.
function boutApproximatif(task,i,n){return (i===0&&!!task.approximateFrom)||(i===n-1&&!!task.approximateTo);}
function allBeforeDeadline(view,next){
 const task=view?.task;
 // 11/12/2026 (cas Epagny → Cran-Gevrier, prise en charge unique à 09h00 sans fenêtre) : windowKind==='arrival'
 // ne couvre que les missions avec une vraie fenêtre de prise en charge ; la plupart des missions n'ont
 // qu'une heure unique, sans windowKind du tout. La vraie condition est « cette recherche a une échéance »,
 // basée sur task.latestArrival (toujours présent dans ce cas), avec repli sur windowStartMs quand une
 // fenêtre existe — même logique que beforeDeadlinePool dans view() ci-dessus.
 const deadlineBound=arrivalDeadline(task);
 // 11/12/2026 (Laurent : « Aller, Jonction ET Retour doivent fonctionner à 100% ») : symétrique pour les
 // recherches « au plus tôt » (Retour) — mêmes trajets réels (marche longue comprise, dans la limite de
 // 3 km) rendus visibles sans plafond, bornés cette fois par le départ le plus tôt possible plutôt que par
 // une échéance d'arrivée.
 const earliestBound=Number.isFinite(task?.windowStartMs)&&task?.windowKind==='departure'?
  task.windowStartMs:ms(task?.earliestDeparture);
 const isArrivalSearch=task&&task.windowKind!=='departure'&&Number.isFinite(deadlineBound);
 const isDepartureSearch=task&&!isArrivalSearch&&Number.isFinite(earliestBound);
 if(!task||(!isArrivalSearch&&!isDepartureSearch))return null;
 const impossible=/annulée|horaires incohérents|départ avant|trajet hors plage de jour ou date de mission|correspondance trop courte/;
 // beforeDeadlinePool (calculé par view(), cf. commentaire du 06/12/2026 ci-dessus) couvre aussi les
 // trajets écartés pour « marche trop longue » — hiddenPool continue de les exclure pour les boutons
 // avant/après, mais Laurent veut les voir ici, avec leur vraie distance de marche, pour juger lui-même.
 const maxWalkMeters=Number.isFinite(task.walkMaxMeters)&&task.walkMaxMeters>0?task.walkMaxMeters:3000;
 // 11/12/2026 : la marge de sécurité (marginFor) n'est appliquée au seuil que lorsqu'il s'agit réellement du
 // début d'une fenêtre de prise en charge (windowStartMs+windowKind==='arrival') — pour une échéance simple
 // sans fenêtre, le seuil est l'échéance elle-même (deadlineBound = task.latestArrival), déjà la limite dure.
 const cutoff=isArrivalSearch&&Number.isFinite(task.windowStartMs)&&task.windowKind==='arrival'?
  deadlineBound-marginFor(task)*60000:deadlineBound;
 const pool=[...(view.picks||[]).map(p=>p.journey),...(view.others||[]),...(view.hiddenPool||[]),...(view.beforeDeadlinePool||[])]
  .filter(j=>j&&j!==next&&!j.computing&&
   (isArrivalSearch?Number.isFinite(ms(j.arrival))&&ms(j.arrival)<=cutoff:Number.isFinite(ms(j.departure))&&ms(j.departure)>=earliestBound)&&
   !(j.reasons||[]).some(r=>impossible.test(r))&&
   !missingWalkLabels(j,task).length&&
   !(j.legs||[]).some((l,i)=>l.kind==='walk'&&l.gpsEndpointsMatched===false&&!boutApproximatif(task,i,j.legs.length))&&
   !(j.legs||[]).some(l=>l.kind==='walk'&&(!finite(l.distanceMeters)||l.distanceMeters<0||!finite(l.durationSeconds)||l.durationSeconds<0))&&
   (j.legs||[]).reduce((sum,l)=>sum+(l.kind==='walk'?l.distanceMeters:0),0)<=maxWalkMeters);
 const seen=new Set([boardingKey(next)].filter(Boolean)),selected=[];
 const nextOutcome=rideOutcomeSignature(next);
 const outcomesSeen=[]; // {sig,idx} pour les entrées de `selected` (remplaçables) ; le pick principal (next) n'y est jamais ajouté, seulement comparé.
 const quality=j=>j.feasible?0:j.scheduled?1:2;
 const walk=j=>(j.legs||[]).reduce((sum,l)=>sum+(l.kind==='walk'&&Number.isFinite(l.distanceMeters)?Math.max(0,l.distanceMeters):0),0);
 for(const journey of pool.sort((a,b)=>quality(a)-quality(b)||missingWalkLabels(a,task).length-missingWalkLabels(b,task).length||walk(a)-walk(b)||ms(a.departure)-ms(b.departure)||ms(a.arrival)-ms(b.arrival))){
  const key=boardingKey(journey);
  if(key&&seen.has(key))continue;
  // cf. commentaires du 23 et 24/12/2026 sur rideOutcomeSignature()/isOutcomeEquivalent()/outcomeHasRedundantExtra() :
  // même résultat réel que le pick principal ou qu'une carte déjà retenue (un seul embarquement interchangeable,
  // ou un embarquement réel strictement superflu en plus) — n'afficher qu'une seule carte. Quand le nouveau
  // candidat atteint ce même résultat avec MOINS d'embarquements qu'une carte déjà retenue, il la remplace
  // (jamais le pick principal, affiché à part et jamais remplacé ici).
  const outcome=rideOutcomeSignature(journey);
  if(outcome){
   if(nextOutcome&&(isOutcomeEquivalent(nextOutcome,outcome)||outcomeHasRedundantExtra(nextOutcome,outcome)!==null))continue;
   const dupIndex=outcomesSeen.findIndex(entry=>isOutcomeEquivalent(entry.sig,outcome)||outcomeHasRedundantExtra(entry.sig,outcome)!==null);
   if(dupIndex!==-1){
    const entry=outcomesSeen[dupIndex];
    if(outcome.rideSigs.length<entry.sig.rideSigs.length){selected[entry.idx]=journey;entry.sig=outcome;}
    continue;
   }
  }
  if(key)seen.add(key);
  if(outcome)outcomesSeen.push({sig:outcome,idx:selected.length});
  selected.push(journey);
 }
 return selected.sort((a,b)=>ms(a.departure)-ms(b.departure)||ms(a.arrival)-ms(b.arrival));
}
// 28/11/2026 (demande Laurent : boutons « Rechercher un autre trajet avant/après ») : parmi les
// propositions déjà reçues mais pas affichées dans les 6 cartes de base, cherche celles dont le départ
// est avant (resp. après) la fenêtre actuellement affichée, les plus proches de cette fenêtre en premier
// (pour qu'un clic répété agrandisse la fenêtre d'un cran à la fois, sans sauter des horaires).
// 28/11/2026 (demande Laurent, suite à un cas réel Thonon↔Epagny où le bouton répondait « pas de trajet
// trouvé » alors que d'autres trains existaient visiblement) : le pool normal (picks+others) ne contient
// QUE les trajets retenus par rank() pour cette mission — ceux écartés pour une marche trop longue ou une
// arrivée trop tôt (déjà reçus des moteurs, juste pas conservés) n'y figurent pas, même si un train réel
// existe à cet horaire. Plutôt que de lancer une nouvelle recherche réseau (ces trajets sont déjà en
// mémoire), on se replie sur view.hiddenPool (calculé dans view(), mêmes critères que les « alternatives »
// déjà affichées quand aucun trajet normal n'est trouvé) une fois le pool normal épuisé, marqué `relaxed`
// pour que render() l'affiche avec un repère visuel distinct.
function extraUsesArrival(task,direction){
 return false;
}
function extraTime(journey,task,direction,axis='departure'){
 return ms(axis==='arrival'?journey?.arrival:journey?.departure);
}
function extraJourneysAtEdge(view,next,excludeKeys,direction,boundaryMs,count){
 if(!(count>0)||!Number.isFinite(boundaryMs))return[];
 const seen=new Set(excludeKeys);
 const collect=(list,relaxed)=>list.filter(j=>j!==next).filter(journey=>{
  const time=extraTime(journey,view.task,direction);
  if(!Number.isFinite(time)||(journey.reasons||[]).some(r=>r.startsWith('marche trop longue')))return false;
  if(direction==='before'?time>=boundaryMs:time<=boundaryMs)return false;
  const key=boardingKey(journey);
  if(key&&seen.has(key))return false;
  if(key)seen.add(key);
  return true;
 }).map(journey=>({journey,relaxed}));
 const byTime=(a,b)=>(direction==='before'?-1:1)*(extraTime(a.journey,view.task,direction)-extraTime(b.journey,view.task,direction));
 const primary=collect([...(view.picks||[]).map(p=>p.journey),...(view.others||[])],false).sort(byTime);
 if(direction==='after'){
  const late=Number.isFinite(ms(view.task?.latestArrival))?collect(view.latePool||[],false):[];
  return [...primary,...collect(view.hiddenPool||[],true),...late].sort(byTime).slice(0,count);
 }
 const relaxed=collect(view.hiddenPool||[],true);
 return [...primary,...relaxed].sort(byTime).slice(0,count);
}
function viewFingerprint(v){
 const schedules=j=>JSON.stringify((j.legs||[]).filter(leg=>!isFoot(leg)).map(({gtfsRaw:r})=>
  r?[r.networkUrls,r.routeId,r.from,r.to,r.serviceDate]:null));
 const one=j=>j?[signature(j)||'',ms(j.departure),ms(j.arrival),j.computing?1:0,j.feasible?1:0,j.scheduled?1:0,(j.reasons||[]).length,(j.missing||[]).length,j.price&&j.price.status,j.price?.label,JSON.stringify(j.price?.legFares||[]),(j.sources||[]).length,j.walkMeters,schedules(j),j.legs?.map(l=>directionForLeg(l,v.task)).join('|'),walkStatusLabel(j,missingWalkLabels(j,v.task))].join(','):'';
 return [v.searchExtra?1:0,v.cpExtraReady?1:0,v.extraSearching?1:0,v.cpCachedPreview?1:0,v.cpPartialPreview?1:0,v.savedAt||0,v.done?1:0,v.total,JSON.stringify(v.previousArrival||[]),(v.alternatives||[]).map(one).join(';'),(v.picks||[]).map(p=>(p.labels||[]).join('+')+':'+one(p.journey)).join(';'),(v.others||[]).map(one).join(';'),v.others&&v.others.length,(v.hiddenPool||[]).map(one).join(';'),(v.latePool||[]).map(one).join(';'),(v.beforeDeadlinePool||[]).map(one).join(';'),
  JSON.stringify(v.frequencyWindows||[]),JSON.stringify(v.pedestrianStats||null),
  (v.flexCandidates||[]).map(c=>JSON.stringify([c.network,c.tripId,c.fromZone?.id,c.toZone?.id,c.pickupWindow,c.pickupRule])).join('|'),Object.entries(v.errors||{}).map(([k,e])=>k+e).join('|'),Object.entries(v.received||{}).join('|'),ordreInverse?'desc':'asc'].join('#');
}
function tignes1550EveningFor(task){
 const start=parisDayParts(task?.earliestDeparture),end=parisDayParts(task?.latestArrival);
 const day=(end||start)?.day;
 if(!day||day<'2026-12-12'||day>'2027-05-02')return [];
 const lac={lat:45.469638,lon:6.907286};
 const brevieres={lat:45.50687,lon:6.921583};
 const near=(endpoint,point,radius)=>{
  const location=pt(endpoint);
  return location&&meters(location,point)<=radius;
 };
 const towardLac=near(task?.from,brevieres,450)&&near(task?.to,lac,500);
 const towardBrevieres=near(task?.from,lac,500)&&near(task?.to,brevieres,450);
 const trips=towardLac?[[1245,1275],[1365,1395]]:towardBrevieres?[[1275,1305],[1395,1425]]:[];
 return trips.filter(([departure,arrival])=>
  (start?.day!==day||departure>=start.minute)&&(end?.day!==day||arrival<=end.minute))
  .map(([departure,arrival])=>hmFromSeconds(departure*60)+' → '+hmFromSeconds(arrival*60));
}

function tignesContinuousService(task){
 const start=parisDayParts(task?.earliestDeparture),end=parisDayParts(task?.latestArrival);
 const day=(end||start)?.day;
 if(!day||day<'2026-12-12'||day>'2027-05-02')return null;
 const from=pt(task?.from),to=pt(task?.to);
 if(!from||!to)return null;
 const inWindow=(first,last)=>
  (start?.day!==day||start.minute<last)&&(end?.day!==day||end.minute>first);
 const gare={lat:45.469638,lon:6.907286};
 const boisses={lat:45.495601,lon:6.927233};
 const towardBoisses=meters(from,gare)<300&&meters(to,boisses)<300;
 const towardGare=meters(from,boisses)<300&&meters(to,gare)<300;
 if(day>='2026-12-19'){
  const afternoon=towardBoisses?['15 h','18 h',900,1080]:towardGare?['14 h 45','17 h 45',885,1065]:null;
  if(afternoon&&inWindow(afternoon[2],afternoon[3]))return {
   line:'Tignes 1800',period:'de '+afternoon[0]+' à '+afternoon[1],sheet:'TIGNES_1800_HIVER.pdf'
  };
 }
 if(!inWindow(510,1230))return null;
 const stops=[
  {lat:45.471012,lon:6.914346}, // Le Lavachet
  gare,
  {lat:45.468845,lon:6.907728}, // Tovière
  {lat:45.453125,lon:6.898104}  // Val Claret – Grande Motte
 ];
 const nearby=point=>{
  let best=-1,distance=300;
  stops.forEach((stop,index)=>{
   const offset=meters(point,stop);
   if(offset<distance){best=index;distance=offset;}
  });
  return best;
 };
 const origin=nearby(from),destination=nearby(to);
 return origin>=0&&destination>=0&&origin!==destination?
  {line:'Tignes 2100',period:'de 8 h 30 à 20 h 30',sheet:'TIGNES_2100_HIVER.pdf'}:null;
}

function totalWalkMeters(j){
 return (j.legs||[]).reduce((sum,l)=>sum+(l.kind==='walk'&&Number.isFinite(l.distanceMeters)?Math.max(0,l.distanceMeters):0),0);
}
function enforceWalkingLimit(view,walkMaxKm){
 const km=Number(walkMaxKm);
 const limit=Number.isFinite(km)&&km>0?km*1000:
  Number.isFinite(view.task?.walkMaxMeters)?view.task.walkMaxMeters:3000;
 const possible=j=>j&&totalWalkMeters(j)<=limit&&!accesInterdit(j,view.task);
 // Les trajets « au choix » (trottinette, taxi, VTC) ne restent que si aucun trajet ne se fait à pied.
 const aChoix=j=>!!j?.legs?.some(l=>l.aChoisir);
 const aPied=[...(view.picks||[]).map(p=>p.journey),...(view.others||[])].some(j=>possible(j)&&!aChoix(j));
 const allowed=j=>possible(j)&&!(aPied&&aChoix(j));
 const picks=(view.picks||[]).filter(p=>allowed(p.journey));
 const others=(view.others||[]).filter(allowed);
 const removed=(view.picks||[]).length-picks.length+(view.others||[]).length-others.length;
 return {...view,task:{...view.task,walkMaxMeters:limit},picks,others,
  total:Math.max(0,Number(view.total||0)-removed),
  alternatives:(view.alternatives||[]).filter(allowed),
  hiddenPool:(view.hiddenPool||[]).filter(allowed),
  beforeDeadlinePool:(view.beforeDeadlinePool||[]).filter(allowed),
  latePool:(view.latePool||[]).filter(allowed),
  ...(Array.isArray(view.extraRetained)?{extraRetained:view.extraRetained.filter(item=>allowed(item?.journey))}:{})};
}
// 29/12/2026 (Laurent : « il devrait recharger la dernière recherche actualisée » : 2 trajets au lieu de 18) : trop
// lourde, la recherche enregistrée perdait toutes ses réserves. On garde exactement les trajets de la liste affichée
// (dans « others ») et on retire les réserves et le détail de diagnostic qui prenaient la place.
function compacterVue(view){
 if(!view?.done||view.cpCachedPreview||!view.task)return view;
 const filtree=enforceWalkingLimit(view),liste=cartesDeLaListe(filtree,null)||[];
 if(!liste.length)return view;
 const {hiddenPool,beforeDeadlinePool,latePool,extraCandidates,longWalkFallback,...reste}=view;
 return {...reste,others:dropNearDuplicates(liste,[]),
  ...(view.hidden?{hidden:Object.fromEntries(Object.entries(view.hidden).filter(([k])=>!k.endsWith('Samples')))}:{}),
  ...(view.skipped?{skipped:Object.fromEntries(Object.entries(view.skipped).filter(([,v])=>!String(v).startsWith('trajet hors zone')))}:{})};
}
// 26/12/2026 (Laurent : « il ne me donne plus les trajets déjà enregistrés ») : la liste complète écarte les trajets
// dont les marches ne sont pas calculées. Pendant une recherche, ou pour un résultat enregistré avant sa fin, elle
// peut donc être vide alors que des trajets existent : on les montre quand même, marches signalées non calculées.
function cartesDeLaListe(v,next){
 const tous=allBeforeDeadline(v,next);
 if(tous&&(tous.length||(v.done&&!v.cpCachedPreview)))return tous;
 return selectJourneyCards(v,next);
}
// Boutons d'heure au-dessus de la liste. Renvoie la fonction qui masque les cartes hors de l'heure choisie.
function boutonsHeures(doc,host,task,journeys,redessiner){
 const sort=host.__cpSort||{key:'departure',desc:false};
 const choix=host.__cpHeure||(host.__cpHeure={creneau:null});
 const axe=sort.key==='arrival'?'arrival':'departure';
 const nom=String(task?.label||'');
 const textes={departure:/^Aller/.test(nom)?'🏠 Je pars à':/^(Retour|Jonction)/.test(nom)?'📦 Je quitte la livraison à':'Je pars à',
  arrival:/^(Aller|Jonction)/.test(nom)?'🏁 J’arrive à la prise en charge à':/^Retour/.test(nom)?'🏠 J’arrive chez moi à':'J’arrive à'};
 const format=new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',weekday:'short',day:'numeric',hour:'2-digit',hourCycle:'h23'});
 const creneau=j=>{const t=ms(j?.[axe]);if(!Number.isFinite(t))return null;const p=Object.fromEntries(format.formatToParts(new Date(t)).map(x=>[x.type,x.value]));
  return {cle:Math.floor(t/3600000),jour:p.weekday+' '+p.day,heure:Number(p.hour)+' h'};};
 const creneaux=new Map();
 for(const j of journeys){const c=creneau(j);if(!c)continue;const x=creneaux.get(c.cle)||creneaux.set(c.cle,{...c,n:0}).get(c.cle);x.n++;}
 if(choix.creneau!=null&&!creneaux.has(choix.creneau))choix.creneau=null;
 const bouton=(classe,texte,actif,clic)=>{const b=el(doc,'button','cp-hub-ordre '+classe,texte);b.type='button';b.setAttribute('aria-pressed',String(actif));b.onclick=clic;return b;};
 const barre=el(doc,'div','cp-hub-axes');
 for(const key of ['departure','arrival']){
  const actif=sort.key===key;
  barre.appendChild(bouton('cp-hub-axe',textes[key]+(actif?(sort.desc?' ↓':' ↑'):''),actif,()=>{
   if(!actif)choix.creneau=null;host.__cpSort={key,desc:actif?!sort.desc:false};redessiner();}));
 }
 host.appendChild(barre);
 const grille=el(doc,'div','cp-hub-heures'),boutons=[];
 const info=el(doc,'p','cp-hub-note');
 let cartes=new Map();
 const appliquer=()=>{
  let n=0;
  for(const j of journeys){const oui=choix.creneau==null||creneau(j)?.cle===choix.creneau,node=cartes.get(j);if(oui)n++;if(node){node.hidden=!oui;if(node.style)node.style.display=oui?'':'none';}}
  for(const [cle,b] of boutons)b.setAttribute('aria-pressed',String(cle===choix.creneau));
  info.textContent=choix.creneau==null?'':n+' trajet'+(n>1?'s':'')+(axe==='arrival'?' : arrivée':' : départ')+' entre '+creneaux.get(choix.creneau).heure+' et '+((Number.parseInt(creneaux.get(choix.creneau).heure,10)+1)%24)+' h';
 };
 const ajouter=(cle,texte)=>{const b=bouton('cp-hub-h',texte,cle===choix.creneau,()=>{choix.creneau=cle;appliquer();});boutons.push([cle,b]);grille.appendChild(b);};
 const tries=[...creneaux.values()].sort((a,b)=>a.cle-b.cle),plusieursJours=new Set(tries.map(c=>c.jour)).size>1;
 ajouter(null,'Toutes\n'+journeys.length);
 let jour='';
 for(const c of tries){
  if(plusieursJours&&c.jour!==jour){jour=c.jour;grille.appendChild(el(doc,'span','cp-hub-jour',jour));}
  ajouter(c.cle,c.heure+'\n'+c.n);
 }
 host.appendChild(grille);host.appendChild(info);
 const duree=sort.key==='duration';
 host.appendChild(bouton('cp-hub-duree',duree&&sort.desc?'↓ Temps de trajet décroissant':'↑ Temps de trajet croissant',duree,()=>{
  host.__cpSort={key:'duration',desc:duree?!sort.desc:false};redessiner();}));
 return map=>{cartes=map;appliquer();};
}
// 26/12/2026 (Laurent : « quand on fait une recherche la page se met n'importe où ») : chaque réponse de moteur redessine
// la liste d'un trajet (Aller, Jonction, Retour). On mesure où est le lecteur AU MOMENT du redessin (il a pu faire
// défiler entre-temps) au lieu de le ramener à la position du clic : liste sous l'écran → on ne bouge pas ; liste
// au-dessus → on compense son changement de hauteur ; liste à l'écran → la même carte reste à la même place.
function gardePosition(host,occupe){
 try{
  const doc=host.ownerDocument,boite=host.closest('.feuilleBoite'),scroller=boite||doc.scrollingElement;
  if(!scroller)return ()=>{};
  const haut=()=>boite?boite.getBoundingClientRect().top:0;
  scroller.style.overflowAnchor='none';
  const avant=host.getBoundingClientRect(),position=scroller.scrollTop,vue=haut();
  const cartes=()=>Array.from(host.querySelectorAll('[data-journey-key]'));
  let repere=null;
  if(avant.top<vue&&avant.bottom>vue){
   const c=cartes().find(x=>x.getBoundingClientRect().bottom>vue);
   if(c)repere={cle:c.getAttribute('data-journey-key'),ecart:c.getBoundingClientRect().top-vue};
  }
  // Pendant la recherche, la liste ne rétrécit pas : sinon la page remonte ou saute en bas.
  host.style.minHeight=occupe&&avant.height>0?avant.height+'px':'';
  // La hauteur gardée ne doit jamais étirer les boutons ni écarter les lignes.
  host.style.alignContent='start';
  return ()=>{try{
   const apres=host.getBoundingClientRect();
   let cible=position;
   if(avant.bottom<=vue&&avant.height>0)cible=position+apres.height-avant.height;
   else if(repere){
    const c=cartes().find(x=>x.getAttribute('data-journey-key')===repere.cle);
    if(c){scroller.scrollTop=position;cible=position+c.getBoundingClientRect().top-haut()-repere.ecart;}
    else{scroller.scrollTop=position;cible=position+Math.min(0,host.getBoundingClientRect().top-haut());}
   }
   if(Math.abs(scroller.scrollTop-cible)>1)scroller.scrollTop=cible;
  }catch(_){}};
 }catch(_){return ()=>{};}
}
function render(host,v,walkMaxKm){
 v=enforceWalkingLimit(v,walkMaxKm);
 if(v.cpCachedPreview){
  // 26/12/2026 : recherche enregistrée avant la fin du calcul des marches, plus rien ne les calcule ici.
  const stale=j=>({...j,computing:false,reasons:(j.reasons||[]).filter(r=>r!=='marches en cours de calcul'),feasible:false,scheduled:false,toVerify:false,delayEligible:false,status:'Transport non confirmé — résultat antérieur'});
  v={...v,picks:(v.picks||[]).map(p=>({...p,journey:stale(p.journey)})),
   others:(v.others||[]).map(stale),alternatives:(v.alternatives||[]).map(stale),hiddenPool:(v.hiddenPool||[]).map(stale)};
 }
 const doc=host.ownerDocument;
 chargerTad(doc?.defaultView);
 // Rien de changé depuis le dernier dessin : on ne reconstruit pas la liste (évite saccades et perte de position au défilement).
 {const fp=viewFingerprint(v);if(host.__cpFp===fp&&host.childNodes.length)return;host.__cpFp=fp;}
 const restoreScroll=gardePosition(host,!v.done||!!v.extraSearching||!!host.__cpMore?.busy);
 // Préserver les cartes ouvertes lors des arrivées progressives des moteurs.
 // Sans cela, chaque résultat réseau referme les détails et recrée les SVG.
 const opened=new Map(Array.from(host.querySelectorAll('details.cp-hub-card[open]'))
  .filter(node=>node.hasAttribute('data-journey-key'))
  .map(node=>[node.getAttribute('data-journey-key'),new Set(Array.from(
   node.querySelectorAll('.cp-hub-dayline[aria-expanded="true"]'),button=>button.getAttribute('data-ride-key')))]));
 host.textContent='';host.setAttribute('data-transport-hub',VERSION);
 const next=nextDepartureAfterMiss(v);
 const coreTimeline=dropNearDuplicates(cartesDeLaListe(v,next),next?[next]:[]).map(journey=>({journey,labels:null}))
  .sort((x,y)=>ms(x.journey.departure)-ms(y.journey.departure)||ms(x.journey.arrival)-ms(y.journey.arrival));
 const count=coreTimeline.length+Number(!!next)+(v.alternatives?.length||0);
 const lastStretch=!count&&v.done?(v.longWalkFallback||[]):[];
 const countText=count+' trajet'+(count>1?'s':'')+(v.done?' affiché'+(count>1?'s':''):' provisoire'+(count>1?'s':''));
 const head=el(doc,'p','cp-hub-progress',count?countText:lastStretch.length?
  lastStretch.length+' trajet'+(lastStretch.length>1?'s':'')+' avec un dernier tronçon à organiser':v.done?
  (v.previousArrival?.length?'Aucun nouveau trajet complet trouvé':Object.keys(v.errors||{}).length?
   'Aucun trajet trouvé avec les moteurs qui ont répondu':'Aucun trajet trouvé'):'Recherche en cours');
 host.appendChild(head);
 if(v.previousArrival?.length){
  const prior=el(doc,'section','cp-hub-previous-arrival');
  prior.appendChild(el(doc,'h3',null,'Transports trouvés précédemment'));
  prior.appendChild(el(doc,'p','cp-hub-note',v.done?
   (v.task.afterMissedTransport?'Horaires de la recherche précédente, à titre de repère.':'Horaires de la recherche précédente. Marche finale vers le nouveau point GPS non confirmée.'):
   (v.task.afterMissedTransport?'Recherche du prochain départ en cours.':'Horaires de la recherche précédente. Recalcul en cours vers le nouveau point GPS.')));
  const list=el(doc,'ul');
  for(const legs of v.previousArrival){
   const text=legs.map(l=>[l.mode,l.line,clock(l.departure)+' '+l.from+' → '+clock(l.arrival)+' '+l.to].filter(Boolean).join(' ')).join(' · ');
   const dep=ms(legs[0].departure);
   const note=dep<Date.now()?' — départ passé':dep<ms(v.task?.earliestDeparture)?' — départ avant le nouveau créneau':'';
   list.appendChild(el(doc,'li',null,text+note));
  }
  prior.appendChild(list);host.appendChild(prior);
 }
 if(v.savedAt)host.appendChild(el(doc,'p','cp-hub-note','Recherche enregistrée le '+new Date(v.savedAt).toLocaleString('fr-FR',{timeZone:'Europe/Paris'})+'. Actualise pour vérifier les horaires et la circulation.'));
 const cartes=new Map();
 const addCard=(parent,j,labels,expandFirst=false)=>{
  const key=signature(j)||(j.walkOnly?'walk|'+Math.round(ms(j.departure)/60000)+'|'+Math.round(ms(j.arrival)/60000)+'|'+Math.round(j.durationMinutes||0):'');
  // Construire immédiatement les détails si cette carte était déjà ouverte :
  // poser node.open après card() ne construit pas toujours le corps au rendu.
  const node=card(doc,j,labels,expandFirst||(key&&opened.has(key)),v.task);
  // La première proposition est ouverte, les suivantes restent paresseuses.
  // Une marche seule n'a pas de ligne de transport : sa signature classique est vide.
  // Identifier aussi ces trajets pour ne pas refermer leur carte à chaque résultat réseau.
  if(key)node.setAttribute('data-journey-key',key);
  parent.appendChild(node);cartes.set(j,node);
  const expandedSchedules=opened.get(key);
  if(expandedSchedules?.size){
   for(const button of node.querySelectorAll('.cp-hub-dayline'))
    if(expandedSchedules.has(button.getAttribute('data-ride-key')))button.click();
  }
 };
 // Ouvrir automatiquement la première carte une seule fois par fiche.
 // Si le convoyeur la referme, une mise à jour réseau ne doit pas la rouvrir.
 const openInitial=false;   // 17/11/2026 : aucune carte n'est ouverte d'office, c'est le convoyeur qui ouvre celle qu'il veut
 if(openInitial)host.dataset.cpInitialCardOpened='true';
 // 20/11/2026 : une seule liste, tous les trajets (choix recommandés + autres propositions) par heure de départ croissante,
 // puis heure d'arrivée. Plus d'étiquettes « Moins cher / Meilleur compromis / Plus rapide » : les tarifs réels n'existent plus, tous les horaires trouvés sont listés.
 if(lastStretch.length){
  const limit=Number.isFinite(v.task?.walkMaxMeters)?v.task.walkMaxMeters:3000;
  const group=el(doc,'section','cp-hub-laststretch');
  group.appendChild(el(doc,'p','cp-hub-note','Aucun trajet complet : ces trains ou cars existent, mais une partie à pied dépasse ta marche maximale ('+String(limit/1000).replace('.',',')+' km) et aucun bus n’a été trouvé pour la remplacer. Prévois un taxi, un VTC ou une trottinette pour ce tronçon (prix non compris).'));
  for(const journey of lastStretch)addCard(group,journey,null);
  host.appendChild(group);
 }
 if(v.alternatives?.length){
  const group=el(doc,'details','cp-hub-alternatives');
  group.open=true;
  group.appendChild(el(doc,'summary',null,'Trajets hors critères ('+v.alternatives.length+')'));
  group.appendChild(el(doc,'p','cp-hub-note','Ces horaires restent à vérifier. Les écarts de marche ou de créneau sont indiqués sur chaque trajet.'));
  for(const journey of v.alternatives)addCard(group,journey,null);
  host.appendChild(group);
 }

 // 28/11/2026 (demande Laurent) : boutons « Rechercher un autre trajet avant/après ». Chaque fiche
 // (host, un par direction Aller/Jonction/Retour) garde son propre compteur de clics, en dehors des
 // 6 trajets de base — on recherche, parmi les propositions déjà reçues mais pas affichées, celles dont
 // le départ est juste avant (resp. après) la fenêtre de base, les plus proches en premier, pour que
 // chaque clic agrandisse la fenêtre d'un cran sans sauter d'horaire.
 const moreState=host.__cpMore?.session===v.extraSession&&host.__cpMore?host.__cpMore:(host.__cpMore={session:v.extraSession,before:0,after:0,retained:new Map(),active:false,exhausted:new Set()});
 const extraKey=j=>boardingKey(j)||signature(j)||JSON.stringify([j.walkOnly,j.scooterOnly,j.departure,j.arrival]);
 if(!moreState.active&&Array.isArray(v.extraRetained)&&v.extraRetained.length){
  moreState.active=true;
  for(const item of v.extraRetained)if(item?.journey)moreState.retained.set(extraKey(item.journey),item);
 }
 const currentCandidates=new Map([...(v.extraCandidates||[]),...(v.hiddenPool||[]),...(v.latePool||[])].map(j=>[extraKey(j),j]));
 const coreKeysBase=[boardingKey(next),...coreTimeline.map(it=>boardingKey(it.journey))];
 const boundaryBefore=coreTimeline.length?ms(coreTimeline[0].journey.departure):NaN;
 const boundaryAfter=coreTimeline.length?Math.max(...coreTimeline.map(it=>extraTime(it.journey,v.task,'after'))):NaN;
 // 28/11/2026 : un trajet venu du pool relâché (hiddenPool — écarté pour marche trop longue ou arrivée trop
 // tôt, mais réellement reçu des moteurs) garde une étiquette visible pour ne jamais paraître aussi fiable
 // qu'un trajet normalement retenu.
 const relaxedLabel=['Hors critères habituels (marche ou marge) — à vérifier'];
 const moreBtn=(dir)=>{
  moreState.exhausted ||= new Set();
  const word=dir==='before'?'avant':'après';
  const axis=host.__cpSort?.key||'departure';
  const edgeKey=axis+':'+dir;
  const exhausted=moreState.exhausted?.has(edgeKey);
  const canSearch=!!v.searchExtra&&(!v.cpCachedPreview||v.cpExtraReady)&&!v.extraSearching&&!moreState.busy&&!exhausted;
  const btn=el(doc,'button','cp-hub-ordre cp-hub-more',exhausted?'Aucun autre trajet '+word+' — recherche terminée':v.extraSearching||moreState.busy?'Recherche en cours…':'Rechercher d’autres trajets '+word);
  btn.type='button';btn.disabled=!canSearch;
  if(exhausted){btn.classList.add('cp-hub-more-exhausted');btn.title='Aucun nouveau trajet valide trouvé dans cette direction';btn.style.opacity='0.45';btn.style.filter='grayscale(1)';btn.style.cursor='not-allowed';}
  if(canSearch)btn.onclick=async()=>{
   const visible=timeline.map(it=>extraTime(it.journey,v.task,dir,axis)).filter(Number.isFinite);
   const boundary=dir==='before'?Math.min(...visible):Math.max(...visible);
   if(!Number.isFinite(boundary))return;
   moreState.active=true;moreState.busy=true;moreState.notice='';
   for(const it of timeline)moreState.retained.set(extraKey(it.journey),it);
   host.__cpFp=null;render(host,v);
   try{
    const rows=await v.searchExtra(dir,boundary,[...moreState.retained.keys()],axis);
    if(host.__cpMore!==moreState)return;
    for(const journey of rows||[])moreState.retained.set(extraKey(journey),{journey,labels:null});
    if(rows?.length){moreState.exhausted.delete(edgeKey);v.onExtraRetained?.([...moreState.retained.values()]);}
    if(!rows?.length){
     // 05/12/2026 (Laurent : « rechercher un autre trajet ne donne pas de nouveau trajet ») : searchExtra() exige
     // extraWalksComplete() (marches réellement calculées) sur chaque candidat avant de le renvoyer — un
     // fournisseur peut très bien avoir trouvé des trajets sans qu'aucun ne passe ce test si le moteur de marche
     // public est en pause (quota, cf. cooldownsDebug()). Message distinct pour ne pas laisser croire qu'il n'y a
     // vraiment rien, alors que la recherche n'a simplement pas pu vérifier les marches pour l'instant.
     const actifs=(typeof root!=='undefined'&&root.CPTransportWalking?.cooldownsDebug?.()||[]).filter(c=>c.actif);
     // Une réponse vide ne prouve pas l’épuisement des horaires des fournisseurs.
     if(rows?.exhausted===true)moreState.exhausted.add(edgeKey);
     moreState.notice=rows?.exhausted===true?'Aucun autre trajet '+word+' dans la plage autorisée.':actifs.length
      ?'Moteur de marche en pause (quota atteint côté serveur public) : impossible de vérifier de nouveaux trajets '+word+' pour l’instant — réessaie dans environ '+Math.max(1,Math.round(Math.max(...actifs.map(c=>c.finDansMs))/60000))+' min.'
      :'Aucun nouveau trajet trouvé '+word+' dans cette recherche. Réessayer pour poursuivre.';
    }
   }catch(_){moreState.notice='Recherche supplémentaire indisponible. Réessayer.';}
   finally{
    moreState.busy=false;
    if(host.__cpMore===moreState){host.__cpFp=null;render(host,moreState.latestView||v);}
   }
  };
  return btn;
 };
 moreState.latestView=v;
 const timelineMap=new Map();
 if(moreState.active){
  for(const [key,it] of moreState.retained){
   const candidate=currentCandidates.get(key);
   const journey=candidate&&extraWalksComplete(candidate,v.task)&&!candidate.computing?candidate:it.journey;
   if(totalWalkMeters(journey)<=v.task.walkMaxMeters)timelineMap.set(key,{...it,journey});
  }
 }else for(const it of coreTimeline)timelineMap.set(extraKey(it.journey),it);
 if(next)timelineMap.delete(extraKey(next));
 // 06/12/2026 (Laurent : « il doit obligatoirement donner en premier des trajets qui arrivent avant 09h00
 // début d'heure de prise en charge ») : le tri précédent était purement chronologique (départ puis arrivée),
 // ce qui pouvait faire remonter un trajet qui part plus tôt mais arrive APRÈS le début de la fenêtre (Aller)
 // ou qui part AVANT son ouverture (Retour) devant un trajet qui, lui, respecte la fenêtre. Priorité
 // obligatoire et non affectée par le bouton croissant/décroissant (qui ne doit régler que l'ordre chronologique
 // à l'intérieur de chaque groupe) : d'abord les trajets dans la fenêtre, puis les autres.
 const dansFenetre=j=>{
  if(!v.task||!Number.isFinite(v.task.windowStartMs)||(v.task.windowKind!=='arrival'&&v.task.windowKind!=='departure'))return 0;
  return v.task.windowKind==='arrival'?(ms(j.arrival)<=v.task.windowStartMs?0:1):(ms(j.departure)>=v.task.windowStartMs?0:1);
 };
 const sort=host.__cpSort||{key:'departure',desc:false};
 const secondary=sort.key==='departure'?'arrival':sort.key==='arrival'?'departure':'departure';
 // 23/12/2026 (Laurent : « rajoute un bouton tri croissant par temps de trajet sur Aller, Jonction et
 // Retour ») : troisième clé de tri, à côté de départ/arrivée — durationMinutes est un nombre de minutes,
 // pas une date, donc ms() (qui attend un horodatage départ/arrivée) ne s'applique pas directement ;
 // sortValue() choisit la bonne valeur brute selon la clé, sans toucher au tri départ/arrivée existant.
 const sortValue=(journey,key)=>key==='duration'?journey.durationMinutes:ms(journey[key]);
 const timelineItems=[...timelineMap.values()].sort((x,y)=>dansFenetre(x.journey)-dansFenetre(y.journey)||(sort.desc?-1:1)*(sortValue(x.journey,sort.key)-sortValue(y.journey,sort.key)||ms(x.journey[secondary])-ms(y.journey[secondary])));
 const shownJourneys=new Set(dropNearDuplicates(timelineItems.map(it=>it.journey),next?[next]:[]));
 const timeline=timelineItems.filter(it=>shownJourneys.has(it.journey));
 if(next){
  const late=Number.isFinite(next.slackMinutes)&&next.slackMinutes<0;
  const label=late?'Prochain départ · arrivée '+durationText(-next.slackMinutes)+' après l’heure de mission':
   (next.feasible||next.scheduled?'Prochain départ compatible':'Prochain départ · trajet à vérifier');
  timeline.unshift({journey:next,labels:[label]});
 }else if(v.done&&v.task?.afterMissedTransport){
  host.appendChild(el(doc,'p','cp-hub-note','Aucun départ ultérieur trouvé parmi les propositions reçues.'));
 }
 if(moreState.active)for(const it of timeline)moreState.retained.set(extraKey(it.journey),it);
 // 26/12/2026 (Laurent : « bouton A pour l'aller, la jonction et le retour ») : on choisit « je pars à » ou « j'arrive à »,
 // puis une heure ; seuls les trajets de cette heure restent affichés.
 const filtre=timeline.length>1?boutonsHeures(doc,host,v.task,timeline.map(it=>it.journey),()=>{host.__cpFp=null;render(host,moreState.latestView||v,walkMaxKm);}):null;
 if(coreTimeline.length||timeline.length)host.appendChild(moreBtn('before'));
 for(const item of timeline)addCard(host,item.journey,item.labels);
 filtre?.(cartes);
 if(coreTimeline.length||timeline.length)host.appendChild(moreBtn('after'));
 if(moreState.notice)host.appendChild(el(doc,'p','cp-hub-note',moreState.notice));
 if(v.done&&v.total>timeline.length&&timeline.length)
  host.appendChild(el(doc,'p','cp-hub-note',timeline.length+' trajets affichés sur '+v.total+' propositions comparées.'));
 // 05/12/2026 (Laurent : Jonction/Retour restaient bloqués sur « Marches en cours de calcul » sans jamais
 // afficher « ⚠ Diagnostic et anomalies », ce panneau n'apparaissant QU'UNE FOIS la recherche totalement
 // terminée (v.done) — alors que ces recherches lourdes (correspondances inter-réseaux + SNCF national),
 // sérialisées sur un même worker partagé, peuvent légitimement prendre plusieurs minutes. Sans ce panneau,
 // impossible de distinguer « ça avance encore » de « ça a planté » pendant toute cette attente. On affiche
 // maintenant un état d'avancement live (moteurs déjà répondus/en échec, nombre encore en attente) dès qu'au
 // moins un moteur a répondu, même avant la fin ; le panneau détaillé existant une fois v.done reste inchangé.
 if(!v.done&&(Object.keys(v.errors||{}).length||Object.keys(v.received||{}).length)){
  const d=el(doc,'details','cp-hub-diag-live');d.open=true;
  const answered=Object.keys(v.received||{}).length+Object.keys(v.errors||{}).length;
  d.appendChild(el(doc,'summary',null,'🩺 Recherche en cours — '+answered+' moteur'+(answered>1?'s':'')+' déjà répondu'+(answered>1?'s':'')+(Number.isFinite(v.pending)&&v.pending>0?' · '+v.pending+' encore en attente':'')));
  for(const [n,e] of Object.entries(v.errors||{}))d.appendChild(el(doc,'div',null,'❌ '+n+' : '+e));
  for(const [n,count] of Object.entries(v.received||{}))d.appendChild(el(doc,'div',null,'✅ '+n+' : '+count+' proposition'+(count>1?'s':'')+' reçue'+(count>1?'s':'')));
  host.appendChild(d);
 }
 // 05/12/2026 (Laurent : « actualiser la jonction n'a rien changé toujours pas de marche ») : un calcul de marche
 // en échec (délai dépassé, erreur) ne bloque jamais une carte — complete Walks()/son .catch() la remplacent
 // toujours par « marche non calculée » — mais si le serveur piéton public a répondu 429 (quota dépassé), TOUTES
 // les marches de TOUTES les directions restent indisponibles jusqu'à expiration du délai, quel que soit le
 // nombre d'actualisations cliquées (cooldowns est partagé au niveau du module, pas par recherche). Sans ce
 // message, ça ressemble à un blocage permanent plutôt qu'à une pause temporaire déjà en cours.
 try{
  const actifs=(typeof root!=='undefined'&&root.CPTransportWalking?.cooldownsDebug?.()||[]).filter(c=>c.actif);
  if(actifs.length){
   const mn=Math.max(1,Math.round(Math.max(...actifs.map(c=>c.finDansMs))/60000));
   host.appendChild(el(doc,'p','cp-hub-note','🚶⏸️ Moteur de marche en pause (quota atteint côté serveur public) — aucune marche ne sera calculée avant environ '+mn+' min. Les trajets déjà reçus restent affichés sans leurs horaires de porte à porte.'));
  }
 }catch(_){}
 // Regrouper les informations techniques et anomalies dans un seul accordéon.
 // Par défaut il reste fermé, y compris lorsque les moteurs ont terminé.
 const diagnosticStart=host.childNodes.length;
 // Ne montrer que les moteurs effectivement interrogés sur la direction choisie.
 // Les réseaux hors zone restent dans le diagnostic interne, pas dans la fiche mission.
 // 06/12/2026 (Laurent, à propos de l'anomalie « TPG Genève + Alpbus Fournier (272) GTFS : délai
 // fournisseur dépassé » : « s'il ne sert à rien pour ce trajet, ne pas le montrer ») : un moteur en
 // échec n'est un problème QUE s'il a pu priver la mission d'un trajet qu'elle n'aurait pas eu autrement.
 // Si la recherche a par ailleurs trouvé au moins un trajet exploitable (picks/others non vides), l'échec
 // d'un moteur local secondaire (zone en partie hors sujet, réseau redondant avec un autre déjà consulté
 // avec succès sur la même zone) n'a concrètement servi à rien pour ce trajet précis : on ne l'affiche
 // plus comme anomalie dans ce cas, pour ne garder le panneau « ⚠ Diagnostic et anomalies » que pour les
 // échecs qui ont réellement pu manquer un trajet (recherche sans aucun résultat, ou moteur non local —
 // SNCF/national/correspondances —, dont l'absence est structurellement plus susceptible de priver la
 // mission d'une solution).
 const foundSomething=!!(coreTimeline.length||timeline.length||(v.total||0)>0);
 const errsAll=Object.entries(v.errors||{});
 // A successful alternative does not establish coverage of another consulted network.
 const errs=errsAll;
 const consulted=Object.entries(v.received||{}).filter(([n])=>!errsAll.some(([e])=>e===n));
 if(v.done&&(errs.length||consulted.length)){
  const d=el(doc,'details','cp-hub-diag');d.appendChild(el(doc,'summary',null,'Moteurs consultés ('+(errs.length+consulted.length)+')'));
  // 23/11/2026 (Laurent : « cherche encore, optimise ») : durée réelle de chaque moteur (succès ou échec), pour
  // voir enfin où va le temps (téléchargement + calcul) sans avoir à deviner depuis un simple ressenti utilisateur.
  if(v.pedestrianStats){const p=v.pedestrianStats;const labels={calculated:'calculées',unavailable:'serveur indisponible',rate_limited:'quota serveur',budget_exceeded:'budget épuisé',invalid_coordinates:'coordonnées invalides',route_unavailable:'itinéraire refusé',cancelled:'annulées'};d.appendChild(el(doc,'div',null,'🚶 Moteur piéton (session) : '+(p.requests??0)+' requêtes · '+(p.hits??0)+' cache · '+Object.entries(p.outcomes||{}).map(([k,n])=>(labels[k]||k)+' : '+n).join(' · ')));}
  const dureeTxt=n=>{const ms=v.durationsMs&&v.durationsMs[n];return Number.isFinite(ms)?' ('+(ms>=1000?Math.round(ms/1000)+' s':Math.round(ms)+' ms')+')':'';};
  for(const [n,e] of errs)d.appendChild(el(doc,'div',null,'❌ '+n+' : '+e+dureeTxt(n)));
  for(const [n,count] of consulted){
   // 21/11/2026 : diagnostic temporaire — détail du téléchargement GTFS affiché seulement quand un
   // moteur local renvoie 0 proposition, pour voir en direct où ça bloque (taille du flux, candidats bruts).
   let detail='';
   const dbgN=v.task&&v.task.label?v.task.label+'|'+n:n;
   if(count===0){
    const dbg=root.__cpGtfsDebug&&root.__cpGtfsDebug.get(dbgN);
    if(dbg)detail=' [diag : date '+(dbg.date??'?')+' '+(dbg.clock??'?')+' · de '+(dbg.from?dbg.from.lat+','+dbg.from.lon:'?')+' à '+(dbg.to?dbg.to.lat+','+dbg.to.lon:'?')+' · rayon '+(dbg.radiusMeters??'?')+' m · '+(dbg.viaWorker?'worker':'fil principal')+(dbg.feed?' · flux '+(dbg.feed.archiveBytes??'?')+' o compressé / '+(dbg.feed.expandedBytes??'?')+' o décompressé, '+(dbg.feed.trips??'?')+' trips':'')+' · candidats bruts : '+(dbg.rawCandidates??'?')+']';
   }
   // 22/11/2026 : même quand count>0, afficher les départs réellement retenus par ce moteur (avant assess()) —
   // sert à voir si les trajets de l'après-midi existent déjà à ce stade ou sont déjà absents avant la
   // vérification de marge/mission précédente.
   if(count>0){
    const dbg=root.__cpGtfsDebug&&root.__cpGtfsDebug.get(dbgN);
    // 22/11/2026 (Laurent : « rien de changé », le diagnostic précédent restait invisible même après plusieurs
    // essais espacés de 10+ min — trop long pour un simple décalage de mise en ligne) : on affiche maintenant
    // TOUJOURS ce diagnostic quand count>0, même sans aucun départ retenu ou sans entrée dbg du tout, pour
    // distinguer enfin « le code n'est pas encore en ligne », « dbg absent » et « kept vide » au lieu de deviner.
    if(dbg&&Array.isArray(dbg.kept)&&dbg.kept.length)detail+=' [départs retenus : '+dbg.kept.map(t=>{const d=new Date(t);return Number.isFinite(d.getTime())?d.toLocaleTimeString('fr-FR',{timeZone:'Europe/Paris',hour:'2-digit',minute:'2-digit'}):'?';}).join(', ')+']';
   }
   d.appendChild(el(doc,'div',null,'✅ '+n+' : '+count+' proposition'+(count>1?'s':'')+' reçue'+(count>1?'s':'')+detail+dureeTxt(n)));
  }
  host.appendChild(d);
 }
 // Transparence pour les cars longue distance : l'absence de carte ne doit pas
 // être confondue avec un moteur absent ou un billet indisponible.
 if(v.done){
  // Ne pas afficher un moteur hors zone ou non activé : seules les
  // compagnies réellement consultées (ou en échec après lancement) comptent.
  const coachNames=['BlaBlaCar Bus GTFS','FlixBus GTFS'].filter(name=>
   Object.prototype.hasOwnProperty.call(v.received||{},name)||
   Object.prototype.hasOwnProperty.call(v.errors||{},name));
  // Toutes les propositions sont affichées (liste unique triée par heure de départ).
  const visibleJourneys=[...(v.picks||[]).map(p=>p.journey),...(v.others||[])];
  const coachRows=coachNames.map(name=>{
   const operator=name.replace(' GTFS','');
   const visible=visibleJourneys.filter(j=>
    (j.sources||[]).concat(j.source||'',(j.legs||[]).map(l=>l.provider||''))
     .some(value=>String(value).toLowerCase().includes(operator.toLowerCase()))).length;
   const error=v.errors?.[name];
   const skipped=v.skipped?.[name];
   const count=v.received?.[name];
   return {name,visible,status:error?'Erreur de recherche : '+error:
    skipped?'Moteur non interrogé : '+skipped:
    Number.isFinite(count)?count===0?'Aucun horaire reçu pour ce trajet et cette date':
     count+' horaire(s) reçu(s) avant filtrage des horaires et marches (prix non fournis par le GTFS)':
    'Aucune réponse du moteur'};
  });
  if(coachRows.length){
  const info=el(doc,'details','cp-hub-coach-status');
  const summary=coachRows.map(entry=>{
   const count=v.received?.[entry.name];
   return entry.name.replace(' GTFS','')+' : '+(v.errors?.[entry.name]?'erreur':
    Number.isFinite(count)?count===0?'aucun horaire reçu':
     entry.visible+' proposition(s) affichée(s) / '+count+' horaire(s) reçu(s)':
    'aucune réponse');
  }).join(' · ');
  info.appendChild(el(doc,'summary',null,summary));
  for(const entry of coachRows){
   info.appendChild(el(doc,'p','cp-hub-note',entry.name+' — '+entry.status));
   if(entry.visible===0&&(v.received?.[entry.name]||0)>0)
    info.appendChild(el(doc,'p','cp-hub-note',
     'Aucune proposition '+entry.name.replace(' GTFS','')+' affichée : les horaires reçus ne constituent pas un trajet validé pour cette mission. Vérifier les dates, les correspondances et les accès piétons.'));
  }
  info.appendChild(el(doc,'small',null,'Seuls les trajets correspondant aux dates, aux horaires et aux marches vérifiées apparaissent dans les propositions. Aucun tarif n’est inventé.'));
  host.appendChild(info);
  }
 }
 
  if(v.done&&v.hidden&&v.hidden.tooEarly)host.appendChild(el(doc,'p','cp-hub-note',v.hidden.tooEarly+' trajet'+(v.hidden.tooEarly>1?'s':'')+' écarté'+(v.hidden.tooEarly>1?'s':'')+' de la sélection'+' : horaires incompatibles avec la mission (départ avant la fin de la mission précédente, arrivée trop tôt) ou marche plus longue que la limite réglée.'));
 if(v.done&&v.hidden&&v.hidden.tooEarly){const h=v.hidden,parts=[];if(h.longWalk)parts.push(h.longWalk+' à cause d’une marche trop longue (réglage Paramètres)');if(h.before)parts.push(h.before+' partent avant la fin de la mission précédente');if(h.early)parts.push(h.early+' arrivent trop tôt');if(h.night)parts.push(h.night+' hors plage de jour');
  // 20/11/2026 (demande Laurent) : si des trajets sont écartés pour une marche trop longue et que la trottinette
  // électrique n'est pas déjà activée, le suggérer explicitement plutôt que de laisser "Aucun trajet trouvé" sans piste.
  if(parts.length)host.appendChild(el(doc,'p','cp-hub-note','Détail : '+parts.join(' · ')+'.'+(h.longWalk&&!v.scooterEnabled?' Une partie du trajet pourrait être couverte en trottinette électrique : activez-la dans Paramètres pour l’essayer.':'')));
  // 22/11/2026 (Laurent : « toujours pas de Y51 après 13h01 », quasi tous les trajets reçus écartés comme
  // « avant la fin de la mission précédente ») : affiche la fenêtre earliestDeparture/latestArrival réellement
  // utilisée pour CETTE recherche, pour voir directement si elle est décalée (mauvais jour, mauvaise heure)
  // au lieu de deviner encore.
  // 21/12/2026 : affiche aussi la fenêtre quand seul le motif « hors plage de jour » est présent (h.night),
  // auparavant réservé à h.before — c'est justement ce motif qui manquait de diagnostic (cf. plus bas).
  if(h.before||h.night)host.appendChild(el(doc,'p','cp-hub-note','🩺 fenêtre utilisée pour cette recherche : départ au plus tôt '+(v.task&&v.task.earliestDeparture?new Date(v.task.earliestDeparture).toLocaleString('fr-FR',{timeZone:'Europe/Paris'}):'—')+' · arrivée au plus tard '+(v.task&&v.task.latestArrival?new Date(v.task.latestArrival).toLocaleString('fr-FR',{timeZone:'Europe/Paris'}):'—')));
  // 22/11/2026 (suite) : échantillon des trajets réellement écartés pour ce motif — horaire du véhicule lui-même
  // vs horaire retenu après ajout de la marche d'accès, pour voir si l'écart vient du véhicule (horaire GTFS
  // incohérent) ou de la marche (distance/durée aberrante calculée par le routeur piéton).
  if(h.before&&Array.isArray(h.beforeSamples)&&h.beforeSamples.length)host.appendChild(el(doc,'p','cp-hub-note','🩺 exemples écartés : '+h.beforeSamples.join(' · ')));
  // 21/12/2026 : même principe pour « hors plage de jour » — montre le jour/l'heure réels du véhicule et de
  // l'arrivée retenue, pour vérifier si le trajet change vraiment de jour calendaire ou si le rejet vient d'ailleurs.
  if(h.night&&Array.isArray(h.nightSamples)&&h.nightSamples.length)host.appendChild(el(doc,'p','cp-hub-note','🩺 exemples écartés (hors plage de jour) : '+h.nightSamples.join(' · ')));
  // 21/12/2026 : même principe pour « marche trop longue », avec la distance réelle calculée (réglage Paramètres) —
  // seul motif qui n'avait encore aucun détail affiché, jusqu'ici impossible à vérifier sans deviner.
  if(h.longWalk&&Array.isArray(h.longWalkSamples)&&h.longWalkSamples.length)host.appendChild(el(doc,'p','cp-hub-note','🩺 exemples écartés (marche trop longue) : '+h.longWalkSamples.join(' · ')));
  if(Array.isArray(h.busSubstitutionSamples)&&h.busSubstitutionSamples.length)host.appendChild(el(doc,'p','cp-hub-note',h.busSubstitutionSamples.join(' · ')));}
 // 22/11/2026 (Laurent : blocage toujours ~40 s malgré le correctif du répit de 10 s après échec du worker) :
 // on affiche la vraie raison du dernier échec du worker de calcul (au lieu du message générique 'worker' affiché
 // avant), pour savoir enfin si le worker échoue systématiquement ici (réseau, sécurité, autre) plutôt que de
 // deviner encore — un échec systématique expliquerait un blocage constant malgré le répit de 10 s.
 if(v.done&&root.__cpHubWorkerLastError)host.appendChild(el(doc,'p','cp-hub-note','🔧 worker de calcul : en échec ('+root.__cpHubWorkerFailCount+' fois) — dernière raison : '+root.__cpHubWorkerLastError+(root.__cpHubWorkerOffUntil&&Date.now()<root.__cpHubWorkerOffUntil?' · désactivé encore '+Math.ceil((root.__cpHubWorkerOffUntil-Date.now())/1000)+' s':'')));
 // 22/11/2026 (Laurent : Y51 après 13h toujours invisible alors que certains trajets S'AFFICHENT pour la
 // même mission) : ce diagnostic complet (tous les motifs de rejet, pas seulement « avant la fin de la
 // mission précédente ») ne s'affichait QUE quand AUCUN trajet n'était affiché du tout (!v.total). Si ne
 // serait-ce qu'un seul trajet passe (ex. un car de nuit), Y51 peut être écarté pour un AUTRE motif
 // (marge insuffisante, correspondance manquante…) sans que ce diagnostic ne le révèle jamais. On l'affiche
 // désormais aussi dès qu'il reste des trajets non affichés, même quand d'autres trajets sont visibles.
 if(v.done&&(!v.total||(v.hidden&&v.hidden.tooEarly))&&v.diag&&v.diag.evaluated){const d=v.diag;host.appendChild(el(doc,'p','cp-hub-note','Diagnostic : '+d.evaluated+' proposition'+(d.evaluated>1?'s':'')+' évaluée'+(d.evaluated>1?'s':'')+(d.noTimes?', dont '+d.noTimes+' sans horaires exploitables':'')+(d.reasons.length?' · motifs : '+d.reasons.map(r=>r[0]+' ('+r[1]+')').join(' ; '):'')+'.'));}
 if(v.done&&v.discarded){const n=Object.values(v.discarded).reduce((x,y)=>x+y,0);if(n)host.appendChild(el(doc,'p','cp-hub-note',n+' proposition'+(n>1?'s':'')+' écartée'+(n>1?'s':'')+' (détour excessif ou marche plus directe).'));}
 if(v.done&&host.childNodes.length>diagnosticStart){
  const section=el(doc,'details','cp-hub-diagnostics');
  section.open=host.dataset.cpDiagnosticsOpen==='true';
  section.appendChild(el(doc,'summary',null,'⚠ Diagnostic et anomalies'));
  while(host.childNodes.length>diagnosticStart)section.appendChild(host.childNodes[diagnosticStart]);
  section.ontoggle=()=>{host.dataset.cpDiagnosticsOpen=section.open?'true':'false';};
  host.appendChild(section);
 }
 // Frequency-based services are informational and excluded from ranked journeys.
 if(Array.isArray(v.frequencyWindows)&&v.frequencyWindows.length){
  const valid=v.frequencyWindows.filter(c=>c?.frequencyBased===true&&c.serviceConfirmed===false&&c.windowStart&&c.windowEndExclusive&&Number.isFinite(c.headwaySeconds)&&c.headwaySeconds>0);
  if(valid.length){
   const group=el(doc,'section','cp-hub-flex-info cp-hub-frequency-results');
   group.appendChild(el(doc,'h3','cp-hub-tad-heading','Transports à fréquence régulière'));
   group.appendChild(el(doc,'p','cp-hub-note','Plages de circulation publiées, pas des départs fixes. Horaire exact non confirmé. La faisabilité de la mission reste à vérifier.'));
   const clock=t=>String(t).split(':').slice(0,2).join(':');
   const fmt=s=>Number.isFinite(s)?(s>=3600?Math.floor(s/3600)+' h ':'')+Math.ceil(s%3600/60)+' min':'à vérifier';
   for(const c of valid.slice(0,20)){
    const card=el(doc,'details','cp-hub-flex-card');
    card.appendChild(el(doc,'summary',null,[c.network,c.line,c.terminus?'→ '+c.terminus:'',clock(c.windowStart)+'–'+clock(c.windowEndExclusive)].filter(Boolean).join(' · ')));
    if(c.onDemand)card.appendChild(bandeauTad(doc,(bookingNote(c.network,c.line).match(/\b0\d(?: ?\d){8}\b/)||[null])[0]));
    card.appendChild(el(doc,'p','cp-hub-note',(c.originStop?.name||c.from)+' → '+(c.destinationStop?.name||c.to)+' · '+(c.date||'')));
    card.appendChild(el(doc,'p','cp-hub-note','Passage environ toutes les '+fmt(c.headwaySeconds)+' · Trajet estimé : '+fmt(c.estimatedRideSeconds)));
    card.appendChild(el(doc,'p','cp-hub-note','Transport non confirmé · Tarif et accès piéton à vérifier.'+(c.onDemand?' · Réservation à confirmer.':'')));
    group.appendChild(card);
   }
   if(valid.length>20)group.appendChild(el(doc,'p','cp-hub-note',(valid.length-20)+' autre(s) plage(s) détectée(s).'));
   host.appendChild(group);
  }
 }
// A GTFS-Flex window describes where/when a TAD can be REQUESTED.
 // It must never appear among ranked scheduled routes until a real booking
 // and concrete pickup/drop-off times are confirmed by the operator.
 if(Array.isArray(v.flexCandidates)&&v.flexCandidates.length){
  const safe=v.flexCandidates.filter(c=>c?.kind==='gtfs-flex-candidate'&&c.pickupWindow);
  const seen=new Set(),selected=[];
  for(const c of safe){
   const k=[c.network,c.tripId,c.fromZone?.id,c.toZone?.id,c.pickupWindow.startSeconds,c.pickupWindow.endSeconds].join('|');
   if(seen.has(k))continue;seen.add(k);selected.push(c);
  }
  if(selected.length){
   const group=el(doc,'section','cp-hub-flex-info cp-hub-tad-results');
   group.appendChild(el(doc,'h3','cp-hub-tad-heading','Résultats de transport à la demande'));
   group.appendChild(el(doc,'p','cp-hub-note','Services TAD détectés pour cette zone et cette date. Une fenêtre GTFS n’est pas un départ : la réservation et l’heure de prise en charge doivent être confirmées avant de déclarer le trajet réalisable.'));
   const asClock=n=>{if(!Number.isFinite(n))return '?';const h=Math.floor(n/3600),m=Math.floor(n%3600/60);return String(h).padStart(2,'0')+':'+String(m).padStart(2,'0');};
   for(const c of selected.slice(0,5)){
    const card=el(doc,'details','cp-hub-flex-card');
    const network=String(c.network||c.line||'Réseau TAD');
    const title=network+' · '+(c.line||'TAD')+' · '+asClock(c.pickupWindow.startSeconds)+'–'+asClock(c.pickupWindow.endSeconds)+' (fenêtre, non départ)';
    card.appendChild(el(doc,'summary',null,title));
    card.appendChild(bandeauTad(doc,(bookingNote(network,c.line).match(/\b0\d(?: ?\d){8}\b/)||[null])[0]));
    card.appendChild(el(doc,'p','cp-hub-note','Transport non confirmé · Prix à confirmer · Réservation et heure de prise en charge à confirmer. Trajet piéton non calculable sans heure et arrêts confirmés.'));
    if(c.fromZone||c.toZone){
     const zones=[c.fromZone&&'Montée dans la zone '+c.fromZone.name,c.toZone&&'Descente dans la zone '+c.toZone.name].filter(Boolean);
     card.appendChild(el(doc,'p','cp-hub-note',zones.join(' · ')+' · Accès sous conditions. Éligibilité et adresse à confirmer auprès du réseau.'));
     if(c.dropoffRule?.message&&c.pickupRule&&c.dropoffRule.message!==c.pickupRule.message)
      card.appendChild(el(doc,'p','cp-hub-note',c.dropoffRule.message));
    }
    const rule=c.pickupRule||c.dropoffRule;
    if(rule?.bookingType==='1'&&Number.isFinite(rule.noticeMinutes))
     card.appendChild(el(doc,'p','cp-hub-note','Préavis minimum : '+rule.noticeMinutes+' min avant la course.'));
    else if(rule?.bookingType==='2'&&Number.isFinite(rule.priorNoticeLastDay)&&rule.priorNoticeLastTime)
     card.appendChild(el(doc,'p','cp-hub-note','Réservation au plus tard '+rule.priorNoticeLastDay+' jour(s) avant, à '+rule.priorNoticeLastTime+'.'));
    else card.appendChild(el(doc,'p','cp-hub-note','Conditions de réservation à vérifier auprès de l’opérateur.'));
    if(rule?.bookingUrl&&/^https:\/\//i.test(rule.bookingUrl)){
     const link=el(doc,'a',null,'Réserver sur le site de l’opérateur');
     link.href=rule.bookingUrl;link.target='_blank';link.rel='noopener noreferrer';card.appendChild(link);
    }
    if(rule?.phoneNumber)card.appendChild(el(doc,'p','cp-hub-note','Réservation par téléphone : '+rule.phoneNumber));
    if(rule?.message)card.appendChild(el(doc,'p','cp-hub-note','Information opérateur : '+String(rule.message).slice(0,300)));
    if(rule?.infoUrl&&/^https:\/\//i.test(rule.infoUrl)){
     const link=el(doc,'a',null,'Informations de réservation');link.href=rule.infoUrl;link.target='_blank';link.rel='noopener noreferrer';card.appendChild(link);
    }
    group.appendChild(card);
   }
   if(selected.length>5)group.appendChild(el(doc,'p','cp-hub-note',selected.length-5+' autre(s) course(s) TAD dans cette zone.'));
   host.appendChild(group);
  }
 }

 const tignesEvening=v.done?tignes1550EveningFor(v.task):[];
 if(tignesEvening.length){
  const note=el(doc,'p','cp-hub-note','Tignes 1550 · Navette gratuite du soir entre Les Brévières et Tignes le Lac : '+tignesEvening.join(' · ')+'. Arrêt exact au Lac à confirmer. ');
  const link=el(doc,'a',null,'Consulter la fiche officielle');
  link.href='https://public.tignes.net/TIGNES.NET/NAVETTES/TIGNES_1550_HIVER.pdf';
  link.target='_blank';link.rel='noopener noreferrer';
  note.appendChild(link);
  host.appendChild(note);
 }
 const continuous=v.done?tignesContinuousService(v.task):null;
 if(continuous){
  const note=el(doc,'p','cp-hub-note',continuous.line+' · Navette gratuite en service continu '+continuous.period+'. Heure de passage non confirmée. ');
  const link=el(doc,'a',null,'Consulter la fiche officielle');
  link.href='https://public.tignes.net/TIGNES.NET/NAVETTES/'+continuous.sheet;
  link.target='_blank';link.rel='noopener noreferrer';
  note.appendChild(link);
  host.appendChild(note);
 }
 const tads=tadFor(v.task);

 if(v.done&&tads.length){
  const group=el(doc,'section','cp-hub-tad-results');
  group.appendChild(el(doc,'h3','cp-hub-tad-heading','Autres résultats TAD à réserver'));
  for(const t of tads){
   const item=el(doc,'article','cp-hub-tad-card');
   item.appendChild(el(doc,'strong',null,t.name));
   item.appendChild(bandeauTad(doc,t.phone||null));
   item.appendChild(el(doc,'p','cp-hub-note',t.status||'Transport à la demande · disponibilité à confirmer auprès de l’opérateur.'));
   item.appendChild(el(doc,'p','cp-hub-note',t.note));
   if(t.timetable){
    const times=el(doc,'details','cp-hub-tad-timetable');
    times.appendChild(el(doc,'summary',null,'Tous les horaires · '+t.timetableDirection));
    times.appendChild(el(doc,'p','cp-hub-note',t.timetableLabel||'Heure de départ indiquée → heure maximale d’arrivée'));
    const list=el(doc,'ul');
    for(const time of t.timetable)list.appendChild(el(doc,'li',null,time.replace('–',' → ')));
    times.appendChild(list);
    item.appendChild(times);
   }
   if(t.phone){const tel=el(doc,'a','cp-hub-tad-phone','☎ Réserver par téléphone : '+t.phone);tel.href='tel:'+t.phone.replace(/\s/g,'');item.appendChild(tel);}
   const links=el(doc,'p','cp-hub-tad-links');
   if(t.bookingUrl){const a=el(doc,'a',null,'Réserver en ligne');a.href=t.bookingUrl;a.target='_blank';a.rel='noopener noreferrer';links.appendChild(a);}
   if(t.url){if(links.childNodes.length)links.appendChild(doc.createTextNode(' · '));const a=el(doc,'a',null,'Conditions et horaires officiels');a.href=t.url;a.target='_blank';a.rel='noopener noreferrer';links.appendChild(a);}
   item.appendChild(links);
   item.appendChild(el(doc,'small','cp-hub-tad-caveat','Résultat indicatif, séparé du classement des trajets confirmés. Le coût total de transport et la prise en charge ne sont pas confirmés ici.'));
   group.appendChild(item);
  }
  host.appendChild(group);
 }
 if(v.done&&!v.picks.some(p=>p.journey.feasible)&&v.picks.some(p=>p.journey.scheduled))host.appendChild(el(doc,'p','cp-hub-note','Aucun trajet confirmé en temps réel pour l’instant. Les propositions « Horaire prévu » suivent les horaires officiels publiés, avec marches et marge vérifiées : à confirmer le jour J.'));
 else if(v.done&&!v.picks.some(p=>p.journey.feasible))host.appendChild(el(doc,'p','cp-hub-none','Transport non confirmé : aucune proposition ne permet d’arriver avec la marge requise, ou une marche/correspondance n’a pas pu être calculée.'));
 restoreScroll();
}

// Un trajet enregistré avant l'ajout d'un tarif est relu avec les grilles actuelles (un prix déjà trouvé est gardé).
const prixActuel=j=>{j=expireMappyPrice(j);if(['verified','free','plafond'].includes(j?.price?.status))return j;
 const p=priceOf(j,root.CPTransportFareGrids?.fareFor);return p.status==='verified'||p.status==='free'?{...j,price:p}:j;};
const trajetsEnregistres=v=>v?(cartesDeLaListe(enforceWalkingLimit(v),null)||[]).map(prixActuel):[];
const api={VERSION,trajetsEnregistres,isSncfLeg,releveBloc,releveTexte,relevePrix,terChains,terText,terAmount,activeSncfCardCodes,quoteTerChain,terChainLabel,completeTerPrice,completeMappyPrice,completeSncfPrice,mappyQuoteKey,mappyChainLeg,mappySplitLegs,mappyCoachObservationLegs,cachedMappyQuote,validMappyQuote,expireMappyPrice,mappyUrl,setMesPrix,flixbusTrip,compacterVue,alerteTad,bookingNote,extraWalksComplete,enforceWalkingLimit,gtfsLineNotices,noticesAtDeparture,departureNotices,noticeRoute,combinedSnapshot,gtfsRealtimeDepartures,gtfsBoardingUpdate,selectJourneyCards,allBeforeDeadline,cartesDeLaListe,missingWalkLabels,walkStatusLabel,retryMissingWalks,walkingEndpoint,directionForLeg,previousArrivalJourneys,previousOnly,nextDepartureAfterMiss,flexBookingCheck,nearP21,retaillerP21,estArretAeroportGeneve,GENEVE_AEROPORT_TERMINAL,P21_POINT,completeWalks,scooterOnly,accessFor,LYON_COACH_ANCHORS,ticketLink,ticketLinks,tadFor,cachedRouter,pt,meters,ms,fromSwiss,fromTripGo,fromRegional,fromSNCF,fromGTFS,ojpMode,fromOJP,attachGTFSFares,walkDetour,excessiveDetour,fromNationalGTFS,completeWalks,walkOnly,priceOf,assess,rank,
 marginFor,queryWindow,inSwissArea,makeProviders,createSession,render,scheduleSourceForLeg,scheduleSourceCandidatesForLeg,dayScheduleForLeg,flixbusCityId,flixbusSearchUrl,gtfsTablesForDaySchedule,hmFromSeconds,boardingKey,extraJourneysAtEdge};
if(typeof module==='object'&&module.exports)module.exports=api;
root.CPTransportHub=api;
})(typeof window!=='undefined'?window:globalThis);
