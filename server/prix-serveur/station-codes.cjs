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
module.exports={stationCode,resolveStation,identifyOffer};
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
 const north=[{name:'Amiens',uic:'87313882'},{name:'Paris Gare du Nord',uic:'87271007'}];
 a.equal(identifyOffer({originName:'Amiens',destinationName:'Paris Nord',origin:'FRQAM',destination:'FRPNO'},north).destinationUic,'87271007');
 console.log('Station registry tests passed');
}
