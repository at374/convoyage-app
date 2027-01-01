'use strict';
const normalize=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[^A-Z0-9]+/g,' ').trim();
const codes=new Map([
 ['ANNECY','FRNCY'],['GARE D ANNECY','FRNCY'],['ANNECY GARE','FRNCY'],
 ['LYON PART DIEU','FRLPD'],['GARE DE LYON PART DIEU','FRLPD']
]);
function stationCode(name){return codes.get(normalize(name))||null;}
module.exports={stationCode};
if(require.main===module){
 const a=require('node:assert/strict');
 a.equal(stationCode('Lyon Part-Dieu'),'FRLPD');
 a.equal(stationCode("Gare d’Annecy"),'FRNCY');
 a.equal(stationCode('Lyon Perrache'),null);
 a.equal(stationCode('Lyon'),null);
 console.log('Station registry tests passed');
}
