/* SNCF GTFS fallback — station-to-station theoretical schedules only.
 * Public data: SNCF Voyageurs, ODbL and producer conditions.
 * No mission/auth/settings writes and no personal locations sent to a provider.
 */
(function(root){
  'use strict';
  const BASE='data/sncf/';
  const cache=new Map(),pending=new Map();
  const CACHE_MAX_DAYS=4,CACHE_MAX_BYTES=24*1024*1024;
  let cacheBytes=0;
  function rememberDay(key,data){
    // Approximate retained size from the actual number of stops and events.
    const bytes=1024+data.stations.length*256+data.trips.reduce((n,t)=>n+256+t[3].length*96,0);
    if(bytes>CACHE_MAX_BYTES)return;
    while(cache.size&&(cache.size>=CACHE_MAX_DAYS||cacheBytes+bytes>CACHE_MAX_BYTES)){
      const oldest=cache.keys().next().value;cacheBytes-=cache.get(oldest).bytes;cache.delete(oldest);
    }
    cache.set(key,{data,bytes});cacheBytes+=bytes;
  }
  const norm=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
  function validDate(value){return /^20\d{2}-\d{2}-\d{2}$/.test(value)&&new Date(value+'T12:00:00Z').toISOString().slice(0,10)===value;}
  function localDate(value){return new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));}
  function serviceBase(day){
    if(!validDate(day))throw Error('Date SNCF invalide');
    const noon=Date.parse(day+'T12:00:00Z');
    const offset=new Intl.DateTimeFormat('en-US',{timeZone:'Europe/Paris',timeZoneName:'shortOffset'}).formatToParts(new Date(noon)).find(p=>p.type==='timeZoneName').value;
    const m=/^GMT([+-])(\d{1,2})(?::(\d{2}))?$/.exec(offset);
    if(!m)throw Error('Fuseau Paris indisponible');
    return noon-(m[1]==='+'?1:-1)*(Number(m[2])*60+Number(m[3]||0))*60000-43200000;
  }
  function point(p){return p&&p.lat!=null&&(p.lon!=null||p.lng!=null)&&p.lat!==''&&(p.lon??p.lng)!==''&&
    Number.isFinite(Number(p.lat))&&Number.isFinite(Number(p.lon??p.lng))&&Math.abs(Number(p.lat))<=90&&Math.abs(Number(p.lon??p.lng))<=180&&!(Number(p.lat)===0&&Number(p.lon??p.lng)===0);}
  function distance(a,b){const rad=x=>x*Math.PI/180,lat=rad(b[2]-Number(a.lat)),lon=rad(b[3]-Number(a.lon??a.lng));const h=Math.sin(lat/2)**2+Math.cos(rad(Number(a.lat)))*Math.cos(rad(b[2]))*Math.sin(lon/2)**2;return 6371000*2*Math.asin(Math.min(1,Math.sqrt(h)));}
  function stationsFor(query,stations){
    const name=norm(typeof query==='string'?query:query?.name);
    const exact=name?stations.map((s,i)=>({s,i})).filter(x=>norm(x.s[1])===name):[];
    if(exact.length){
      if(point(query?.point))return exact.map(x=>({index:x.i,name:x.s[1],distanceMeters:distance(query.point,x.s)})).filter(x=>x.distanceMeters<=20000).sort((a,b)=>a.distanceMeters-b.distanceMeters).slice(0,3);
      return exact.length===1?[{index:exact[0].i,name:exact[0].s[1],distanceMeters:null}]:[];
    }
    if(point(query?.point))return stations.map((s,i)=>({index:i,name:s[1],distanceMeters:distance(query.point,s)})).filter(x=>x.distanceMeters<=20000).sort((a,b)=>a.distanceMeters-b.distanceMeters).slice(0,3);
    if(!name)return [];
    return stations.map((s,i)=>({index:i,name:s[1]})).filter(x=>norm(x.name).startsWith(name+' ')).slice(0,12);
  }
  function validateDay(data,day,sha){
    if(!data||data.schemaVersion!==1||data.date!==day||data.timeZone!=='Europe/Paris'||data.sourceSha256!==sha||data.realtime!==false||data.transportConfirmed!==false||!Array.isArray(data.stations)||data.stations.length>15000||!Array.isArray(data.trips)||data.trips.length>30000)throw Error('Index SNCF invalide');
    const ids=new Set();
    for(const s of data.stations){if(!Array.isArray(s)||typeof s[0]!=='string'||ids.has(s[0])||typeof s[1]!=='string'||!Number.isFinite(s[2])||!Number.isFinite(s[3])||Math.abs(s[2])>90||Math.abs(s[3])>180)throw Error('Gare SNCF invalide');ids.add(s[0]);}
    const trips=new Set();
    for(const t of data.trips){if(!Array.isArray(t)||typeof t[0]!=='string'||trips.has(t[0])||!Array.isArray(t[3])||t[3].length<2||t[3].length>1000)throw Error('Course SNCF invalide');trips.add(t[0]);
      let previous=-1;for(const e of t[3]){if(!Array.isArray(e)||e.length!==5||!e.every(Number.isInteger)||e[0]<0||e[0]>=data.stations.length||e[1]<previous||e[1]<0||e[2]<e[1]||e[2]>259199||e[3]<0||e[3]>3||e[4]<0||e[4]>3)throw Error('Horaire SNCF invalide');previous=e[2];}}
    return data;
  }
  const abortError=()=>new DOMException('Recherche SNCF annulée','AbortError');
  function checkSignal(signal){if(signal?.aborted)throw abortError();}
  async function json(url,fetcher,signal,timeoutMs=8000){
    checkSignal(signal);
    const controller=new AbortController(),cancel=()=>controller.abort();
    signal?.addEventListener('abort',cancel,{once:true});
    const timer=setTimeout(cancel,timeoutMs);
    try{
      // 29/12/2026 (Laurent : « ❌ SNCF : Failed to fetch ») : une coupure réseau passagère pendant le
      // téléchargement est retentée deux fois avant d'être signalée.
      for(let essai=0;;essai++){
        try{
          const r=await fetcher(url,{signal:controller.signal,cache:'no-cache',credentials:'omit',referrerPolicy:'no-referrer'});
          checkSignal(controller.signal);if(!r.ok)throw Error('Index SNCF indisponible ('+r.status+')');
          const data=await r.json();checkSignal(controller.signal);return data;
        }catch(error){
          if(error?.name!=='TypeError'||controller.signal.aborted)throw error;
          if(essai>=2)throw Error('Connexion coupée pendant le chargement des horaires SNCF : relancez la recherche');
          await new Promise(ok=>setTimeout(ok,1000*(essai+1)));checkSignal(controller.signal);
        }
      }
    }catch(error){
      if(controller.signal.aborted&&!signal?.aborted)throw Error('Délai de chargement SNCF dépassé');
      throw error;
    }finally{clearTimeout(timer);signal?.removeEventListener('abort',cancel);}
  }
  async function loadDay(day,manifest,fetcher,signal){
    checkSignal(signal);
    const resource=manifest.dates[day];if(!resource||resource.file!=='sncf-'+day+'.json'||!/^[a-f0-9]{64}$/.test(resource.sha256))throw Error('Calendrier SNCF non publié pour '+day);
    const key=manifest.sourceSha256+'|'+resource.sha256+'|'+day;
    if(cache.has(key)){const hit=cache.get(key);cache.delete(key);cache.set(key,hit);return hit.data;}
    let entry=pending.get(key);
    if(!entry||entry.controller.signal.aborted){
      entry={controller:new AbortController(),users:new Set(),settled:false};const current=entry;
      const timeoutMs=resource.bytes>2097152?60000:25000;
      current.promise=json(BASE+resource.file+'?v='+resource.sha256.slice(0,16),fetcher,current.controller.signal,timeoutMs).then(value=>{
        checkSignal(current.controller.signal);
        // Les jours lointains peuvent venir d'une publication SNCF un peu plus ancienne.
        const data=validateDay(value,day,resource.sourceSha256||manifest.sourceSha256);
        rememberDay(key,data);return data;
      }).finally(()=>{current.settled=true;if(pending.get(key)===current)pending.delete(key);});
      pending.set(key,current);
    }
    return subscribe(entry,signal,()=>{if(pending.get(key)===entry)pending.delete(key);});
  }
  const pendingManifests=new WeakMap();
  const defaultFetch=(...args)=>root.fetch(...args);
  function loadManifest(fetcher,signal){
    checkSignal(signal);
    let entry=pendingManifests.get(fetcher);
    if(!entry||entry.controller.signal.aborted){
      entry={controller:new AbortController(),users:new Set(),settled:false};
      const current=entry;
      const discard=()=>{if(pendingManifests.get(fetcher)===current)pendingManifests.delete(fetcher);};
      current.promise=json(BASE+'manifest.json',fetcher,current.controller.signal).finally(()=>{
        current.settled=true;discard();
      });
      pendingManifests.set(fetcher,current);
    }
    return subscribe(entry,signal,()=>{if(pendingManifests.get(fetcher)===entry)pendingManifests.delete(fetcher);});
  }
  function subscribe(entry,signal,discard){
    return new Promise((resolve,reject)=>{
      const user={};let finished=false;entry.users.add(user);
      const cleanup=()=>{
        entry.users.delete(user);signal?.removeEventListener('abort',cancel);
        if(!entry.settled&&!entry.users.size){entry.controller.abort();discard();}
      };
      const cancel=()=>{if(finished)return;finished=true;cleanup();reject(abortError());};
      signal?.addEventListener('abort',cancel,{once:true});
      entry.promise.then(value=>{if(finished)return;finished=true;cleanup();resolve(value);},error=>{if(finished)return;finished=true;cleanup();reject(error);});
      if(signal?.aborted)cancel();
    });
  }
  function search(days,options){
    const threshold=Date.parse(options.when);if(!Number.isFinite(threshold)||!/[zZ]|[+-]\d{2}:\d{2}$/.test(options.when))throw Error('Date avec fuseau requise');
    const earliest=options.earliestDeparture===undefined?null:Date.parse(options.earliestDeparture);
    if(earliest!==null&&(!Number.isFinite(earliest)||!/[zZ]|[+-]\d{2}:\d{2}$/.test(options.earliestDeparture)))throw Error('Départ minimum SNCF invalide');
    const latest=options.latestArrival===undefined?null:Date.parse(options.latestArrival);
    if(latest!==null&&(!Number.isFinite(latest)||!/[zZ]|[+-]\d{2}:\d{2}$/.test(options.latestArrival)))throw Error('Arrivée limite SNCF invalide');
    const margin=options.transferMinutes??10;if(!Number.isInteger(margin)||margin<5||margin>120)throw Error('Marge ferroviaire invalide');
    const limit=options.limit??5;if(!Number.isInteger(limit)||limit<1||limit>40)throw Error('Limite SNCF invalide');
    const first=[],second=new Map(),direct=[];let originFound=false,destinationFound=false;
    const makeLeg=(data,t,a,b,base)=>({source:'SNCF GTFS',serviceDate:data.date,tripId:t[0],line:t[1],trainNumber:t[2]||null,terminus:data.stations[t[3].at(-1)[0]][1],from:data.stations[a[0]][1],to:data.stations[b[0]][1],fromStationId:data.stations[a[0]][0],toStationId:data.stations[b[0]][0],fromPoint:{lat:data.stations[a[0]][2],lon:data.stations[a[0]][3]},toPoint:{lat:data.stations[b[0]][2],lon:data.stations[b[0]][3]},departure:base+a[2]*1000,arrival:base+b[1]*1000});
    for(const data of days){
      const origins=new Set(stationsFor(options.from,data.stations).map(s=>s.index));
      const destinations=new Set(stationsFor(options.to,data.stations).map(s=>s.index));
      originFound ||= origins.size>0;destinationFound ||= destinations.size>0;
      const base=serviceBase(data.date);
      for(const t of data.trips){const events=t[3];
        for(let i=0;i<events.length-1;i++){const a=events[i];if(a[3]!==0)continue;
          const fromHere=origins.has(a[0]),dep=base+a[2]*1000;
          if((earliest!==null&&dep<earliest)||(!fromHere&&dep<(!options.arriveBy?threshold:threshold-43200000)))continue;
          for(let j=i+1;j<events.length;j++){const b=events[j];if(b[4]!==0)continue;
            const toHere=destinations.has(b[0]);if(!fromHere&&!toHere)continue;
            const arr=base+b[1]*1000;
            if(a[0]===b[0]||arr<dep||arr-dep>43200000||(latest!==null&&arr>latest))continue;
            if(fromHere&&toHere&&(!options.arriveBy?dep>=threshold:arr<=threshold))direct.push({legs:[makeLeg(data,t,a,b,base)],departure:dep,arrival:arr});
            if(fromHere&&!destinations.has(a[0])&&(!options.arriveBy?dep>=threshold:dep>=threshold-43200000)&&arr<=threshold+43200000){first.push(makeLeg(data,t,a,b,base));}
            if(toHere&&(!options.arriveBy?dep>=threshold:arr<=threshold)&&dep>=threshold-43200000){const id=data.stations[a[0]][0];if(!second.has(id))second.set(id,[]);second.get(id).push(makeLeg(data,t,a,b,base));}
          }
        }
      }
    }
    const combined=[];let combinations=0,truncated=false;
    for(const departures of second.values())departures.sort((a,b)=>a.departure-b.departure);
    outer:for(const a of first){
      const departures=second.get(a.toStationId);
      if(!departures)continue;
      const earliestTransfer=a.arrival+margin*60000,latestTransfer=a.arrival+7200000;
      let start=0,end=departures.length;
      while(start<end){
        const mid=(start+end)>>>1;
        if(departures[mid].departure<earliestTransfer)start=mid+1;else end=mid;
      }
      for(let i=start;i<departures.length&&departures[i].departure<=latestTransfer;i++){
        if(++combinations>200000){truncated=true;break outer;}
        const b=departures[i],wait=b.departure-a.arrival;
        if(b.arrival-a.departure>43200000||(a.tripId===b.tripId&&a.serviceDate===b.serviceDate)||a.fromStationId===b.toStationId)continue;
        combined.push({legs:[a,b],departure:a.departure,arrival:b.arrival,transferMinutes:wait/60000,transferWalkingVerified:false});
      }
    }
    const useful=combined.filter(x=>!direct.some(d=>d.legs[0].tripId===x.legs[0].tripId&&d.legs[0].serviceDate===x.legs[0].serviceDate&&d.legs[0].fromStationId===x.legs[0].fromStationId&&d.arrival<=x.arrival));
    const all=[...direct,...useful],seen=new Set();
    all.sort((a,b)=>options.arriveBy?b.departure-a.departure||a.legs.length-b.legs.length||a.arrival-b.arrival:a.departure-b.departure||a.arrival-b.arrival||a.legs.length-b.legs.length);
    const results=all.filter(x=>{const key=x.legs.map(l=>l.tripId+'|'+l.serviceDate+'|'+l.fromStationId+'|'+l.toStationId+'|'+l.departure).join(';');if(seen.has(key))return false;seen.add(key);return true;}).slice(0,limit).map(x=>({...x,departure:new Date(x.departure).toISOString(),arrival:new Date(x.arrival).toISOString(),price:null,transportConfirmed:false,realtime:false,walkingVerified:false}));
    return {status:!originFound||!destinationFound?'stations_not_found':results.length?'ok':'no_trains_in_loaded_days',itineraries:results,truncated,serviceDates:days.map(d=>d.date),transportConfirmed:false,realtime:false};
  }
  async function plan(options){
    const fetcher=options.fetcher||defaultFetch;
    if(typeof fetcher!=='function'||!Number.isFinite(Date.parse(options.when)))throw Error('Requête SNCF invalide');
    checkSignal(options.signal);
    const manifest=await loadManifest(fetcher,options.signal);
    if(manifest.schemaVersion!==1||!manifest.dates||!/^[a-f0-9]{64}$/.test(manifest.sourceSha256))throw Error('Catalogue SNCF invalide');
    const day=localDate(options.when);if(!manifest.dates[day])throw Error('Calendrier SNCF non publié pour '+day);
    const previous=new Date(Date.parse(day+'T12:00:00Z')-86400000).toISOString().slice(0,10);
    const dates=[...(manifest.dates[previous]?[previous]:[]),day];
    const days=await Promise.all(dates.map(d=>d===day?loadDay(d,manifest,fetcher,options.signal):loadDay(d,manifest,fetcher,options.signal).catch(()=>null)));
    checkSignal(options.signal);
    return {...search(days.filter(Boolean),options),sourceVersion:manifest.sourceVersion,sourceSha256:manifest.sourceSha256,licenseUrl:manifest.licenseUrl};
  }
  async function terminusForLeg(leg,fetcher=defaultFetch) {
    const number=String(leg.headsign||'').trim();
    const departure=Date.parse(leg.departure),arrival=Date.parse(leg.arrival);
    if(!/^\d+$/.test(number)||!Number.isFinite(departure)||!Number.isFinite(arrival))return null;
    const day=localDate(departure);
    const manifest=await loadManifest(fetcher);
    const data=await loadDay(day,manifest,fetcher);
    const base=serviceBase(day);
    const name=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
    const endings=new Set();
    for(const [id,line,trainNumber,stops] of data.trips){
      if((trainNumber?String(trainNumber):/^OCESN(\d+)[A-Z]/.exec(id)?.[1])!==number||line!==leg.line)continue;
      const start=stops.findIndex(stop=>Math.abs(base+stop[2]*1000-departure)<60000&&name(data.stations[stop[0]][1])===name(leg.from));
      if(start<0||!stops.slice(start+1).some(stop=>Math.abs(base+stop[1]*1000-arrival)<60000&&name(data.stations[stop[0]][1])===name(leg.to)))continue;
      endings.add(data.stations[stops.at(-1)[0]][1]);
    }
    return endings.size===1?[...endings][0]:null;
  }
  // 26/12/2026 (Laurent : « toutes les missions multi jours doivent être réalisables ») : plan() ne fait qu'un
  // changement (Cublac → Castelnau en demande deux ou plus). Ici, balayage des horaires publiés du jour, sans limite
  // de changements (10 min par correspondance, même gare). L'accès aux gares est une estimation à vol d'oiseau × 1,25.
  function balayer(liaisons,depart,arrivee){
    const pret=new Map(depart),origine=new Set(depart.keys()),parent=new Map(),montee=new Map();let meilleur=null;
    for(const c of liaisons){
      if(meilleur&&c.dep>=meilleur.t)break;
      let m=montee.get(c.trip);
      if(!m){if(!c.monte||!(pret.get(c.de)<=c.dep))continue;m={gare:c.de,dep:c.dep};montee.set(c.trip,m);}
      if(!c.descend)continue;
      const etape={trip:c.trip,de:m.gare,dep:m.dep,vers:c.vers,arr:c.arr};
      if(!origine.has(c.vers)&&c.arr+600000<(pret.get(c.vers)??Infinity)){pret.set(c.vers,c.arr+600000);parent.set(c.vers,etape);}
      if(arrivee.has(c.vers)&&m.gare!==c.vers){const t=c.arr+arrivee.get(c.vers);if(!meilleur||t<meilleur.t)meilleur={t,etape};}
    }
    if(!meilleur)return null;
    const etapes=[meilleur.etape];
    for(let e=meilleur.etape;!origine.has(e.de)&&etapes.length<12;){e=parent.get(e.de);if(!e)return null;etapes.unshift(e);}
    return {t:meilleur.t,etapes};
  }
  function chainer(days,{from,to,fromName,toName,earliest,latest,speedKmh=15,maxKm=10,marcheKm=3.5}){
    const stations=new Map(),courses=new Map(),liaisons=[];
    for(const data of days){const base=serviceBase(data.date);
      for(const s of data.stations)stations.set(s[0],s);
      for(const t of data.trips){const id=data.date+'|'+t[0],ev=t[3];courses.set(id,{line:t[1],numero:t[2]||null,tripId:t[0],arrets:ev.map(e=>({gare:data.stations[e[0]][0],arr:base+e[1]*1000,descend:e[4]===0}))});
        for(let i=0;i<ev.length-1;i++){const a=ev[i],b=ev[i+1];
          liaisons.push({trip:id,i,de:data.stations[a[0]][0],vers:data.stations[b[0]][0],dep:base+a[2]*1000,arr:base+b[1]*1000,monte:a[3]===0,descend:b[4]===0});}
      }
    }
    // Un train qui passe par la gare où l'on repartirait plus tard : on y descend, au lieu de faire un aller-retour.
    const raccourcir=etapes=>{for(let i=0;i<etapes.length-1;i++){const e=etapes[i],arrets=courses.get(e.trip).arrets;
      for(let j=etapes.length-1;j>i;j--){const a=arrets.find(x=>x.descend&&x.gare===etapes[j].de&&x.arr>e.dep&&x.arr+600000<=etapes[j].dep);
        if(a){etapes.splice(i,j-i,{...e,vers:a.gare,arr:a.arr});break;}}}return etapes;};
    // Gares proches d'abord (la plus proche + 3 km), puis jusqu'à la distance maximale en trottinette.
    const proche=p=>Math.min(maxKm,Math.min(...[...stations.values()].map(s=>distance(p,s)*1.25/1000))+3);
    for(const [ro,rd] of [[proche(from),proche(to)],[maxKm,maxKm]]){
      const pres=(p,rayon)=>{const out=new Map();for(const s of stations.values()){const m=distance(p,s)*1.25;if(m<=rayon*1000){const sec=m<=marcheKm*1000?m/1.25:m/(speedKmh/3.6);out.set(s[0],{m:Math.round(m),ms:Math.round(sec)*1000});}}return out;};
      const o=pres(from,ro),d=pres(to,rd);if(!o.size||!d.size)continue;
      const aller=balayer(liaisons.filter(c=>c.dep>=earliest&&c.arr<=latest).sort((x,y)=>x.dep-y.dep||x.i-y.i),
        new Map([...o].map(([k,v])=>[k,earliest+v.ms])),new Map([...d].map(([k,v])=>[k,v.ms])));
      if(!aller||aller.t>latest)continue;
      // Même balayage à rebours : départ le plus tard pour la même heure d'arrivée.
      const inverse=liaisons.filter(c=>c.dep>=earliest&&c.arr<=aller.t).map(c=>({trip:c.trip,i:-c.i,de:c.vers,vers:c.de,dep:-c.arr,arr:-c.dep,monte:c.descend,descend:c.monte})).sort((x,y)=>x.dep-y.dep||x.i-y.i);
      const retour=balayer(inverse,new Map([...d].map(([k,v])=>[k,-aller.t+v.ms])),new Map([...o].map(([k,v])=>[k,v.ms])));
      const etapes=raccourcir(retour&&-retour.t>=earliest?retour.etapes.slice().reverse().map(e=>({trip:e.trip,de:e.vers,vers:e.de,dep:-e.arr,arr:-e.dep})):aller.etapes.slice());
      const point=id=>({lat:stations.get(id)[2],lon:stations.get(id)[3]}),nom=id=>stations.get(id)[1],acc=o.get(etapes[0].de),sor=d.get(etapes.at(-1).vers),iso=t=>new Date(t).toISOString();
      const marche=(a,de,vers,debut)=>({kind:'walk',mode:'walk',from:de,to:vers,distanceMeters:a.m,durationSeconds:Math.round(a.m/1.25),departure:iso(debut),arrival:iso(debut+a.ms),estimated:true});
      const depart=etapes[0].dep-acc.ms,arrivee=etapes.at(-1).arr+sor.ms;
      return {departure:iso(depart),arrival:iso(arrivee),walkMeters:acc.m+sor.m,changes:etapes.length-1,legs:[marche(acc,fromName||'Départ',nom(etapes[0].de),depart),
        ...etapes.map(e=>({kind:'transit',mode:'Train',line:courses.get(e.trip).line,headsign:courses.get(e.trip).numero,tripId:courses.get(e.trip).tripId,fromPoint:point(e.de),toPoint:point(e.vers),from:nom(e.de),to:nom(e.vers),departure:iso(e.dep),arrival:iso(e.arr)})),
        marche(sor,nom(etapes.at(-1).vers),toName||'Arrivée',etapes.at(-1).arr)]};
    }
    return null;
  }
  async function chaine(options){
    const fetcher=options.fetcher||defaultFetch,manifest=await loadManifest(fetcher,options.signal);
    const dates=[...new Set([localDate(options.earliest),localDate(options.latest)])].filter(d=>manifest.dates[d]);
    if(!dates.includes(localDate(options.earliest)))return null;
    return chainer(await Promise.all(dates.map(d=>loadDay(d,manifest,fetcher,options.signal))),options);
  }
  // Gares les plus proches des deux extrémités, même pour une date hors des horaires embarqués.
  async function garesProches(options){
    const fetcher=options.fetcher||defaultFetch,manifest=await loadManifest(fetcher,options.signal);
    const voulu=localDate(Date.parse(options.when)),jour=manifest.dates[voulu]?voulu:Object.keys(manifest.dates).sort().at(-1);
    const data=await loadDay(jour,manifest,fetcher,options.signal);
    const gare=query=>{const s=stationsFor(query,data.stations)[0];return s?data.stations[s.index][0]:null;};
    return {from:gare(options.from),to:gare(options.to)};
  }
  const api={garesProches,chaine,chainer,terminusForLeg,plan,search,stationsFor,validateDay,serviceBase};root.CPSncfFallback=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
