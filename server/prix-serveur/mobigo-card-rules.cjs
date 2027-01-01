'use strict';
// https://www.sncf-connect.com/catalogue/description/bourgogne-franche-comte-carte-tarif-reduit-26-et-plus
// https://www.ter.sncf.com/bourgogne-franche-comte/tarifs-carte/cartes-reduction/avantage-senior
function mobigoRate({card,network,scope,date,publicHoliday,zoneAVacation,calendarColor,travelClass=2}){
 if(network!=='TER_MOBIGO'||scope!=='intraregional_bourgogne_franche_comte'||!/^\d{4}-\d{2}-\d{2}$/.test(date||''))return null;
 const d=new Date(date+'T12:00:00Z');
 if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==date)return null;
 if(card==='mobigo_plus'&&travelClass===2){
 if([0,6].includes(d.getUTCDay())||publicHoliday===true||zoneAVacation===true)return 60;
 return publicHoliday===false&&zoneAVacation===false?30:null;
 }
 if(card==='avantage_senior')return calendarColor==='blue'?50:calendarColor==='white'?25:null;
 if(['avantage_jeune','avantage_adulte','liberte'].includes(card))return 0;
 return null;
}
module.exports={mobigoRate};
if(require.main===module){
 const a=require('node:assert/strict'),t={card:'mobigo_plus',network:'TER_MOBIGO',scope:'intraregional_bourgogne_franche_comte',date:'2027-01-02'};
 a.equal(mobigoRate(t),60);a.equal(mobigoRate({...t,date:'2027-01-04',publicHoliday:false,zoneAVacation:false}),30);a.equal(mobigoRate({...t,date:'2027-01-04',zoneAVacation:true}),60);a.equal(mobigoRate({...t,card:'avantage_senior',calendarColor:'blue'}),50);a.equal(mobigoRate({...t,scope:'interregional'}),null);
 console.log('Mobigo rules passed');
}
