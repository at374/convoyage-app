#!/usr/bin/env node
// Vérification de bout en bout des réseaux locaux : pour chaque réseau branché dans le hub, une vraie course (jour ouvré
// dans les 7 jours, entre deux arrêts de l'emprise) est redemandée au moteur de recherche (CPGTFSIndex) ; le réseau est
// « vérifié » seulement si le moteur retrouve cette course à l'heure prévue. Usage : node scripts/verifier-reseaux.cjs pairs.json [sortie.md]
'use strict';
const fs=require('fs'),path=require('path'),cp=require('child_process');
const ROOT=path.join(__dirname,'..');
const gtfs=require(path.join(ROOT,'transport-gtfs-index.js'));
const fareGrids=require(path.join(ROOT,'transport-fare-grids.js'));
const pairs=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
const out=process.argv[3]||path.join(ROOT,'docs','VERIFICATION-RESEAUX.md');
const sec=h=>{const m=/^(\d+):(\d+):(\d+)$/.exec(h||'');return m?(+m[1])*3600+(+m[2])*60+(+m[3]):NaN};
// 24/12/2026 (Laurent : « tout est raccordé et vérifié avec les tarifs si disponibles ») : en plus de vérifier
// que chaque réseau a des horaires valides, on vérifie que fareFor() — la même fonction que l'application —
// trouve bien un tarif pour une étape réelle (une vraie ligne/arrêts du fichier), ou qu'au moins un tarif GTFS
// natif (fare_attributes/fare_rules) existe. On n'affirme jamais « il manque un tarif » sans avoir réellement
// tenté de le trouver avec le même code que l'application (jamais par supposition sur le nom du réseau).
// Correspondance id → nom affiché (celui que fareFor() attend dans leg.provider) : lue directement dans
// transport-mission-hub.js (même motif que scripts/moteurs_regionaux_paires.py), car LOCAL_GTFS_NETWORKS n'est
// pas exporté par ce module — pas de risque de divergence puisque c'est la même unique source.
const idToDisplayName=new Map();
{
 const hubSrc=fs.readFileSync(path.join(ROOT,'transport-mission-hub.js'),'utf8');
 const re=/\[\s*['"]([\w-]+)['"]\s*,\s*(?:'([^']*)'|"([^"]*)")\s*,\s*['"]([\w-]+\.zip)['"]\s*,\s*\[([-0-9.,\s]+)\]\]/g;
 let m;while((m=re.exec(hubSrc)))idToDisplayName.set(m[1],m[2]!==undefined?m[2]:m[3]);
}
// Même normalisation que scheduleLabel() dans transport-mission-hub.js (comparaison insensible aux accents/casse).
function scheduleLabelLike(v){return String(v==null?'':v).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();}
// Ces 5 réseaux ont un tarif posé directement dans assess() (transport-mission-hub.js, AVANT l'appel à fareFor() —
// voir les comparaisons sur `provider` juste avant `return typeof fareFor==='function'?fareFor(l):null;`), donc
// fareFor()/GRIDS seul ne peut pas les voir et donnerait un faux « tarif inconnu ». On ne réplique que la clé de
// correspondance (le nom de fournisseur normalisé), jamais le prix, pour ne jamais dupliquer la grille elle-même.
const APP_LEVEL_SPECIAL_FARE_PROVIDERS=new Set(['mont en bus monteux','sorg en bus sorgues','mont en bus','sorg en bus',
 'plm paray le monial','uggo gard rhodanien','telepherique de la bastille grenoble']);
// Même correspondance route_type → mode que transport-mission-hub.js (fareFor() filtre sur leg.mode).
function modeFromRouteType(rawType){
 const type=rawType==null||String(rawType).trim()===''?NaN:Number(rawType);
 if(type===2||(type>=100&&type<200))return 'Train';
 if(type===0||(type>=900&&type<1000))return 'Tram';
 if(type===1||(type>=400&&type<500))return 'Métro';
 if(type===7||(type>=1400&&type<1500))return 'Funiculaire';
 if(type===6||(type>=1300&&type<1400))return 'Téléphérique';
 if(type>=200&&type<300)return 'Car';
 return 'Bus';
}
const fareCache=new Map();
function checkFareCoverage(file,networkId,files){
 if(fareCache.has(file))return fareCache.get(file);
 let result;
 try{
  const displayNameEarly=idToDisplayName.get(networkId);
  if(displayNameEarly&&APP_LEVEL_SPECIAL_FARE_PROVIDERS.has(scheduleLabelLike(displayNameEarly))){
   result={hasFare:true,reason:'tarif posé directement dans assess() (transport-mission-hub.js), hors grille fareFor()'};
   fareCache.set(file,result);return result;
  }
  const fareRules=gtfs.parseCSV(files['fare_rules.txt']||'');
  const fareAttrs=gtfs.parseCSV(files['fare_attributes.txt']||'');
  const fareIdsWithPrice=new Set(fareAttrs.filter(a=>a.price!=null&&a.price!=='').map(a=>a.fare_id));
  if(fareRules.some(r=>fareIdsWithPrice.has(r.fare_id))){
   result={hasFare:true,reason:'GTFS Fares V1 natif (fare_attributes/fare_rules)'};
  }else{
   const displayName=idToDisplayName.get(networkId);
   const routes=gtfs.parseCSV(files['routes.txt']||'');
   const trips=gtfs.parseCSV(files['trips.txt']||'');
   const stopTimes=gtfs.parseCSV(files['stop_times.txt']||'');
   const stops=gtfs.parseCSV(files['stops.txt']||'');
   if(!displayName||!routes.length||!trips.length||!stopTimes.length){
    result={hasFare:false,reason:'données insuffisantes pour construire une étape de test (pas de nom affiché ou pas de lignes/courses)'};
   }else{
    const stopName=new Map(stops.map(s=>[s.stop_id,s.stop_name]));
    const stopsByTrip=new Map();
    for(const st of stopTimes){const list=stopsByTrip.get(st.trip_id);if(list)list.push(st);else stopsByTrip.set(st.trip_id,[st]);}
    const firstTripByRoute=new Map();
    for(const t of trips)if(!firstTripByRoute.has(t.route_id)&&(stopsByTrip.get(t.trip_id)||[]).length>=2)firstTripByRoute.set(t.route_id,t.trip_id);
    let found=null;
    for(const route of routes){
     const tripId=firstTripByRoute.get(route.route_id);if(!tripId)continue;
     const picked=stopsByTrip.get(tripId).slice().sort((a,b)=>Number(a.stop_sequence)-Number(b.stop_sequence));
     const from=picked[0],to=picked[picked.length-1];
     const leg={kind:'transit',provider:displayName,mode:modeFromRouteType(route.route_type),
      line:route.route_short_name||route.route_long_name||'',
      from:stopName.get(from.stop_id)||from.stop_id,to:stopName.get(to.stop_id)||to.stop_id,
      departure:'2026-12-24T12:00:00'};
     const fare=fareGrids.fareFor(leg,fareGrids.GRIDS);
     if(fare){found=fare;break;}
    }
    result=found?{hasFare:true,reason:'fareFor() a trouvé un tarif (grille ou règle spéciale)'}
     :{hasFare:false,reason:'aucune règle GRIDS/spéciale ni GTFS Fares V1 ne correspond (testé sur '+routes.length+' ligne(s))'};
   }
  }
 }catch(e){result={hasFare:false,reason:'erreur pendant le contrôle tarif : '+String(e.message).slice(0,160)};}
 fareCache.set(file,result);
 return result;
}
const rows=[];
for(const p of pairs){
 const r={id:p.id+(p.jour?' ('+p.jour+')':''),file:p.file,trips:p.trips,statut:'',detail:''};
 if(p.status==='calendrier_expire'){r.statut='EXPIRÉ';r.detail='Dernière date de validité publiée : '+p.last_service_date+' ; aucun trajet validé';rows.push(r);continue;}
 if(p.error){r.statut='ÉCHEC';r.detail=p.error;rows.push(r);continue;}
 // 25/12/2026 : amp-referentiel et palmbus-cannes (seuls réseaux du corpus à dépasser 20 Mo de zip brut,
 // ~463 Mo et ~198 Mo une fois décompressés) ont fait planter ce script en production (« JavaScript heap
 // out of memory », run CI 51707544565) — lecture intégrale de tous les .txt en mémoire (ligne suivante)
 // puis gtfs.buildIndex() sur des centaines de Mo, répété pour chaque variante jour (3× pour ces deux
 // réseaux), en plus des ~1780 autres réseaux déjà traités dans le même processus Node. Les mêmes deux
 // réseaux sont par ailleurs déjà bloqués côté application pour la même raison de volumétrie, en attente
 // d'une décision de Laurent (filtrage par zone vs relèvement du plafond mémoire) — voir le commentaire du
 // même jour dans transport-mission-hub.js. En attendant, on ne tente plus l'analyse complète ici : mieux
 // vaut un statut explicite que de faire échouer la vérification de ~1780 autres réseaux.
 const rawBytes=(()=>{try{return fs.statSync(path.join(ROOT,'data','gtfs',p.file)).size;}catch{return 0;}})();
 const SAFE_RAW_BYTES=25*1024*1024;// tout le reste du corpus est ≤20 Mo brut ; marge avant ce seuil
 if(rawBytes>SAFE_RAW_BYTES){
  r.statut='NON VÉRIFIÉ';
  r.detail='fichier trop volumineux pour l\u2019analyse automatique ('+(rawBytes/1024/1024).toFixed(1)+' Mo brut) ; décision en attente (filtrage par zone vs relèvement du plafond mémoire), voir transport-mission-hub.js';
  rows.push(r);continue;
 }
 try{
  const dir=fs.mkdtempSync('/tmp/vr-');
  cp.execFileSync('unzip',['-q','-o',path.join(ROOT,'data','gtfs',p.file),'-d',dir]);
  const files={};for(const n of fs.readdirSync(dir))if(n.endsWith('.txt'))files[n]=fs.readFileSync(path.join(dir,n),'utf8');
  fs.rmSync(dir,{recursive:true,force:true});
  const idx=gtfs.buildIndex(files);
  if(p.frequency){
   const expected=p.frequency;
   const windows=p.exactStops
    ?gtfs.frequencyWindows(files,idx,p.date,...p.exactStops)
    :gtfs.nearbyFrequencyWindows(files,idx,p.date,p.from,p.to,300);
   const hit=windows.find(window=>window.tripId===expected.tripId
    &&window.from===expected.originStopId&&window.to===expected.destinationStopId
    &&sec(window.windowStart)===expected.start&&sec(window.windowEndExclusive)===expected.end
    &&window.headwaySeconds===expected.headway);
   r.statut=hit?'OK':'ÉCHEC';
   r.detail=hit
    ?p.date+' plage '+hit.windowStart+'–'+hit.windowEndExclusive+' retrouvée (intervalle de '+hit.headwaySeconds+' s)'
    :p.date+' plage GTFS non retrouvée ('+windows.length+' fenêtres proposées)';
   if(r.statut==='OK'){const fc=checkFareCoverage(p.file,p.id,files);r.tarif=fc.hasFare?'connu':'inconnu';r.tarifDetail=fc.reason;}
   rows.push(r);continue;
  }
  const res=p.exactStops
   ?gtfs.directTrips(files,idx,p.date,...p.exactStops)
   :gtfs.nearbyDirectTrips(files,idx,p.date,p.from,p.to,300);
  const list=Array.isArray(res)?res:(res&&res.journeys)||[];
  const want=sec(p.dep);
  const hit=list.find(j=>Math.abs(sec(j.departure)-want)<=60);
  if(hit){
   r.statut='OK';r.detail=p.date+' '+p.dep+' retrouvée ('+list.length+' départs proposés)';
   const fc=checkFareCoverage(p.file,p.id,files);r.tarif=fc.hasFare?'connu':'inconnu';r.tarifDetail=fc.reason;
  }
  else{r.statut='ÉCHEC';r.detail=p.date+' '+p.dep+' non retrouvée ('+list.length+' départs proposés)';}
 }catch(e){r.statut='ÉCHEC';r.detail=String(e.message).slice(0,120);}
 rows.push(r);
}
const ok=rows.filter(r=>r.statut==='OK').length;
const expired=rows.filter(r=>r.statut==='EXPIRÉ').length;
const failed=rows.filter(r=>r.statut==='ÉCHEC').length;
const unchecked=rows.filter(r=>r.statut==='NON VÉRIFIÉ').length;
// Un même fichier peut apparaître sur plusieurs lignes (variantes semaine/samedi/dimanche) : le tarif est une
// propriété du réseau, pas du jour, donc on ne le compte/liste qu'une fois par fichier.
const fareGapsByFileDedup=new Map();
for(const r of rows)if(r.statut==='OK'&&r.tarif==='inconnu'&&!fareGapsByFileDedup.has(r.file))
 fareGapsByFileDedup.set(r.file,{id:r.id.replace(/\s*\([^)]*\)$/,''),file:r.file,detail:r.tarifDetail});
const fareGaps=[...fareGapsByFileDedup.values()];
const L=['# Vérification de bout en bout des réseaux locaux','','Généré le '+new Date().toISOString().slice(0,10)+' par `scripts/verifier-reseaux.cjs`. Pour chaque réseau, une vraie course est redemandée au moteur de recherche ; pour les réseaux OK, un tarif réel est aussi redemandé à fareFor() (grille ou règle spéciale) ou recherché en GTFS Fares V1 natif.','',
 '**'+ok+' / '+rows.length+' contrôles réussis ; '+expired+' calendriers expirés ; '+failed+' échecs ; '+unchecked+' non vérifié(s) (fichier trop volumineux) ; '+fareGaps.length+' réseau(x) OK sans tarif connu.**','','| Réseau | Fichier | Courses | Statut | Détail | Tarif |','|---|---|---|---|---|---|'];
for(const r of rows)L.push('| '+[r.id,r.file,r.trips||'',r.statut,r.detail,r.statut==='OK'?(r.tarif==='connu'?'connu':'**inconnu**'):''].join(' | ')+' |');
fs.writeFileSync(out,L.join('\n')+'\n');
// 24/12/2026 (Laurent : « tous les moteurs doivent être mis à jour régulièrement pour ne pas bloquer, tu dois
// mettre en place une vérification automatique ») : la détection existait déjà (ce script, chaque jour) mais
// restait invisible — l'étape workflow qui l'exécute a `continue-on-error: true` (volontaire, pour ne jamais
// bloquer la publication des ~750 autres réseaux à cause d'une poignée en échec), donc le job global reste
// « vert » et personne n'est prévenu. On ajoute ici un résumé JSON, lu ensuite par scripts/alerter-reseaux.cjs
// pour ouvrir/mettre à jour une Issue GitHub quand des réseaux restent en échec — sans changer le statut ni le
// contenu de ce script (qui continue d'échouer avec le code 1 ci-dessous, inchangé).
const jsonOut=out.replace(/\.md$/,'.json');
fs.writeFileSync(jsonOut,JSON.stringify({
 generatedAt:new Date().toISOString(),ok,expired,failed,unchecked,total:rows.length,
 problems:rows.filter(r=>r.statut!=='OK').map(r=>({id:r.id,file:r.file,statut:r.statut,detail:r.detail})),
 fareGaps
},null,1)+'\n');
console.log(ok+'/'+rows.length+' OK');for(const r of rows.filter(r=>r.statut!=='OK'))console.log(r.statut,r.id,r.detail);
if(fareGaps.length)console.log(fareGaps.length+' réseau(x) OK sans tarif connu :');for(const g of fareGaps)console.log('  TARIF INCONNU',g.id,g.detail);
// Le code de sortie reste fondé uniquement sur les horaires (objet historique de ce script) : un tarif manquant
// est signalé (Markdown, JSON, puis Issue GitHub via alerter-reseaux.cjs) mais ne doit jamais, à lui seul, être
// traité comme un échec d'horaires par le reste du pipeline (ex. la logique de retry côté workflow).
process.exit(ok===rows.length?0:1);
