'use strict';
const normalize=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[^A-Z0-9]+/g,' ').trim();
const codes=new Map([
 ['ANNECY','FRNCY'],['GARE D ANNECY','FRNCY'],['ANNECY GARE','FRNCY'],
 ['LYON PART DIEU','FRLPD'],['GARE DE LYON PART DIEU','FRLPD'],
 ['AMIENS','FRQAM'],['LONGUEAU','FRCQL'],['PARIS NORD','FRPNO'],['PARIS GARE DU NORD','FRPNO'],['LYON SAINT EXUPERY TGV','FRJDQ'],['GRENOBLE','FRGNB'],['BORDEAUX SAINT JEAN','FRBOJ'],['TOULOUSE MATABIAU','FRXYT']
]);
function stationCode(name){return codes.get(normalize(name))||null;}
function resolveStation(value,rows){
 const input=String(value||'').trim();
 const uic=/^(?:stop_area:SNCF:)?(\d{8})$/i.exec(input)?.[1];
 const candidates=rows.filter(r=>uic?String(r.uic||'').split(/[^0-9]+/).includes(uic):normalize(r.name)===normalize(input));
 if(candidates.length!==1)return null;
 const r=candidates[0];
 return {...r,commercialCode:stationCode(r.name)};
}
module.exports={stationCode,resolveStation};
if(require.main===module){
 const a=require('node:assert/strict');
 a.equal(stationCode('Lyon Part-Dieu'),'FRLPD');
 a.equal(stationCode("Gare d’Annecy"),'FRNCY');
 a.equal(stationCode('Lyon Perrache'),null);
 a.equal(stationCode('Lyon'),null);
 a.equal(stationCode('Bordeaux Saint-Jean'),'FRBOJ');
 a.equal(stationCode('Toulouse Matabiau'),'FRXYT');
 a.equal(stationCode('Longueau'),'FRCQL');
 a.equal(stationCode('Amiens'),'FRQAM');
 const rows=[{name:'Annecy',uic:'87746008'},{name:'Lyon Part Dieu',uic:'87723197'},{name:'Lyon Perrache',uic:'87722025'}];
 a.equal(resolveStation('stop_area:SNCF:87723197',rows).commercialCode,'FRLPD');
 a.equal(resolveStation('Lyon Perrache',rows).commercialCode,null);
 a.equal(resolveStation('Lyon',rows),null);
 a.equal(resolveStation('Annecy',[...rows,rows[0]]),null);
 console.log('Station registry tests passed');
}
