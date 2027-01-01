'use strict';
// https://www.ter.sncf.com/centre-val-de-loire/tarifs-cartes/cartes-reduction/carte-remi-liberte
function remiRate({card,network,scope,date,publicHoliday}){
 if(card!=='remi_liberte'||network!=='TER_REMI'||scope!=='intraregional_centre_val_de_loire'||!/^\d{4}-\d{2}-\d{2}$/.test(date||''))return null;
 const d=new Date(date+'T12:00:00Z');
 if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==date)return null;
 return [0,6].includes(d.getUTCDay())||publicHoliday===true?50:publicHoliday===false?33:null;
}
module.exports={remiRate};
if(require.main===module){
 const a=require('node:assert/strict'),t={card:'remi_liberte',network:'TER_REMI',scope:'intraregional_centre_val_de_loire',date:'2027-01-02'};
 a.equal(remiRate(t),50);a.equal(remiRate({...t,date:'2027-01-04',publicHoliday:false}),33);a.equal(remiRate({...t,date:'2027-01-01',publicHoliday:true}),50);a.equal(remiRate({...t,scope:'interregional'}),null);
 console.log('Remi fare rules passed');
}
