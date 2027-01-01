'use strict';
const normalize=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[^A-Z0-9]+/g,' ').trim();
const codes=new Map([
 ['ANNECY','FRNCY'],['GARE D ANNECY','FRNCY'],['ANNECY GARE','FRNCY'],
 ['LYON PERRACHE','FRLPE'],['GARE DE LYON PERRACHE','FRLPE'],['LYON PART DIEU','FRLPD'],['GARE DE LYON PART DIEU','FRLPD'],
 ['AMIENS','FRQAM'],['LONGUEAU','FRCQL'],['PARIS NORD','FRPNO'],['PARIS GARE DU NORD','FRPNO'],['LYON SAINT EXUPERY TGV','FRJDQ'],['GRENOBLE','FRGNB'],['BORDEAUX SAINT JEAN','FRBOJ'],['TOULOUSE MATABIAU','FRXYT']
]);
function stationCode(name){return codes.get(normalize(name))||null;}
function resolveStation(value,rows){
 const input=String(value||'').trim();
 const uic=/^(?:stop_area:SNCF:)?(\d{8})$/i.exec(input)?.[1];
 const alias=s=>normalize(s).replace(/^GARE (?:DE |D |DU |DES )?/, '').replace(/ GARE$/, '').replace(/^PARIS GARE DU NORD$/, 'PARIS NORD');
 let candidates=rows.filter(r=>uic?String(r.uic||'').split(/[^0-9]+/).includes(uic):normalize(r.name)===normalize(input));
 if(!uic&&candidates.length===0&&alias(input))candidates=rows.filter(r=>alias(r.name)===alias(input));
 if(candidates.length!==1)return null;
 const r=candidates[0];
 return {...r,commercialCode:stationCode(r.name)};
}
// The rail leg may call its stop "Gare SNCF" rather than the official
// registry name. Only remove explicit station descriptors; never fuzzy-match
// city names or guess a station in a multi-station city.
const railAlias=s=>normalize(s).replace(/^GARE\b(?: SNCF| TER| FERROVIAIRE)?(?: DE | D | DU | DES | )?/,'').replace(/ (?:GARE(?: SNCF| TER| FERROVIAIRE)?|SNCF)$/,'').trim();
function coordinates(p){
 const lat=p?.lat,lon=p?.lon??p?.lng;
 return typeof lat==='number'&&typeof lon==='number'&&Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<=90&&Math.abs(lon)<=180?{lat,lon}:null;
}
function stationDistance(a,b){
 a=coordinates(a);b=coordinates(b);if(!a||!b)return Infinity;
 const rad=Math.PI/180,dLat=(b.lat-a.lat)*rad,dLon=(b.lon-a.lon)*rad;
 const h=Math.sin(dLat/2)**2+Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin(dLon/2)**2;
 return 6371000*2*Math.asin(Math.sqrt(Math.min(1,h)));
}
function resolveRailStation(value,point,rows){
 const text=String(value||'').trim(),p=coordinates(point);
 if(!text)return {reason:'missingName'};
 const exact=resolveStation(text,rows);
 const checked=(station,method)=>{
  const d=stationDistance(p,station.point);
  if(p&&Number.isFinite(d)&&d>750)return {reason:'coordinateConflict'};
  return {station,method};
 };
 if(exact)return checked(exact,'name');
 // A unique explicit descriptor is a textual match, not a geographical guess.
 const stem=railAlias(text);
 const aliases=stem?rows.filter(r=>railAlias(r.name)===stem):[];
 if(aliases.length===1)return checked({...aliases[0],commercialCode:stationCode(aliases[0].name)},'alias');
 if(!p)return {reason:aliases.length>1?'ambiguousName':'unknownName'};
 if(/\b(?:ROUTIERE|AUTOCAR|BUS|TRAM|METRO)\b/.test(normalize(text)))return {reason:'notRailStation'};
 const nearby=rows.map(r=>({r,d:stationDistance(p,r.point)})).filter(x=>x.d<=350).sort((a,b)=>a.d-b.d);
 const first=nearby[0],second=nearby[1];
 // Air distance is only used to identify a public rail station, never as
 // walking distance. Refuse an ambiguous station cluster or distant point.
 if(!first||first.d>120)return {reason:'noNearbyStation'};
 if(second&&(second.d<250||second.d-first.d<150))return {reason:'ambiguousPoint'};
 if(aliases.length>1&&!aliases.some(r=>r.uic===first.r.uic))return {reason:'coordinateConflict'};
 const generic=/^(?:GARE|STATION|ARRET)(?: SNCF| TER| FERROVIAIRE)?$/.test(normalize(text));
 const tokens=x=>railAlias(x).split(' ').filter(t=>t.length>=3&&!['LES','DES','GARE','SNCF','TER','TGV'].includes(t));
 const wanted=new Set(tokens(text)),stationTokens=tokens(first.r.name);
 // A descriptive label must contain the station's distinguishing name, or
 // a token unique to this station in the registry (e.g. a shortened town
 // name). A shared city token like LYON alone must never validate Part-Dieu.
 const all=stationTokens.length>0&&stationTokens.every(t=>wanted.has(t));
 const unique=stationTokens.some(t=>wanted.has(t)&&rows.filter(r=>tokens(r.name).includes(t)).length===1);
 if(!generic&&!all&&!unique)return {reason:'namePointConflict'};
 return {station:{...first.r,commercialCode:stationCode(first.r.name)},method:'point'};
}
function identifyOffer(offer,rows){
 const origin=resolveStation(offer.originName,rows);
 const destination=resolveStation(offer.destinationName,rows);
 if(!origin||!destination||String(origin.uic)===String(destination.uic))return null;
 for(const [station,code] of [[origin,offer.origin],[destination,offer.destination]]){
 if(!/^FR[A-Z0-9]{3}$/.test(code||''))return null;
 if(station.commercialCode&&station.commercialCode!==code)return null;
 }
 return {originUic:origin.uic,destinationUic:destination.uic,originCode:offer.origin,destinationCode:offer.destination};
}
module.exports={stationCode,resolveStation,resolveRailStation,stationDistance,identifyOffer};
if(require.main===module){
 const a=require('node:assert/strict');
 a.equal(stationCode('Lyon Part-Dieu'),'FRLPD');
 a.equal(stationCode("Gare d’Annecy"),'FRNCY');
 a.equal(stationCode('Lyon Perrache'),'FRLPE');
 a.equal(stationCode('Lyon'),null);
 a.equal(stationCode('Bordeaux Saint-Jean'),'FRBOJ');
 a.equal(stationCode('Toulouse Matabiau'),'FRXYT');
 a.equal(stationCode('Longueau'),'FRCQL');
 a.equal(stationCode('Amiens'),'FRQAM');
 const rows=[{name:'Annecy',uic:'87746008'},{name:'Lyon Part Dieu',uic:'87723197'},{name:'Lyon Perrache',uic:'87722025'}];
 a.equal(resolveStation('stop_area:SNCF:87723197',rows).commercialCode,'FRLPD');
 a.equal(resolveStation('Lyon Perrache',rows).commercialCode,'FRLPE');
 a.equal(resolveStation('Lyon',rows),null);
 a.equal(resolveStation("Gare d’Annecy",rows).uic,'87746008');
 a.equal(resolveStation('Annecy Gare',rows).uic,'87746008');
 a.equal(resolveStation('Gare de Lyon Part-Dieu',rows).uic,'87723197');
 a.equal(resolveStation('Gare de Lyon',rows),null);
 a.equal(resolveStation('Annecy Gare',[...rows,rows[0]]),null);
 a.equal(resolveStation('Annecy',[...rows,rows[0]]),null);
 const publicRows=[
  {...rows[0],point:{lat:45.901965,lon:6.121835}},
  {...rows[1],point:{lat:45.760559,lon:4.859355}},
  {...rows[2],point:{lat:45.748476,lon:4.825733}}
 ];
 const annecy=publicRows[0].point,partDieu=publicRows[1].point;
 a.equal(resolveRailStation('Gare SNCF',annecy,publicRows).station.uic,'87746008');
 a.equal(resolveRailStation("Gare SNCF d'Annecy",null,publicRows).method,'alias');
 a.equal(resolveRailStation('Gare SNCF',null,publicRows).reason,'unknownName');
 a.equal(resolveRailStation('Gare de Grenoble',annecy,publicRows).reason,'namePointConflict');
 a.equal(resolveRailStation('Annecy',partDieu,publicRows).reason,'coordinateConflict');
 a.equal(resolveRailStation('Gare routière',annecy,publicRows).reason,'notRailStation');
 a.equal(resolveRailStation('Gare SNCF',annecy,[...publicRows,{name:'Annecy Test',uic:'12345678',point:{lat:45.902,lon:6.121835}}]).reason,'ambiguousPoint');
 a.equal(resolveRailStation('Lyon Part Dieu Villette',partDieu,publicRows).station.uic,'87723197');
 a.equal(resolveRailStation('Lyon Vaise Nord',partDieu,publicRows).reason,'namePointConflict');
 const north=[{name:'Amiens',uic:'87313874'},{name:'Paris Gare du Nord',uic:'87271031;87271023;87271007'}];
 a.equal(identifyOffer({originName:'Amiens',destinationName:'Paris Nord',origin:'FRQAM',destination:'FRPNO'},north).destinationUic,'87271031;87271023;87271007');
 console.log('Station registry tests passed');
}

