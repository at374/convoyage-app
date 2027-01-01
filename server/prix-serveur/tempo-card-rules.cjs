'use strict';
// https://www.ter.sncf.com/normandie/tarifs-cartes/cartes-reduction-tempo/normandie-paris-plus26ans
function tempoRate({card,service,scope,date,publicHoliday}){
 if(card!=='tempo'||!['NOMAD','NOMAD_RESA'].includes(service)||scope!=='intraregional_normandie'||!/^\d{4}-\d{2}-\d{2}$/.test(date||''))return null;
 const d=new Date(date+'T12:00:00Z');
 if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==date)return null;
 if([0,6].includes(d.getUTCDay())||publicHoliday===true)return 50;
 return publicHoliday===false?25:null;
}
function estimateTempo(t){
 const rate=tempoRate(t),base=t.service==='NOMAD_RESA'?'official_semiflex':'official_normal_fare';
 if(rate===null||t.baseType!==base||!Number.isSafeInteger(t.normalFareCents)||t.normalFareCents<=0)return null;
 return {cents:Math.round(t.normalFareCents*(100-rate)/100),rate,verified:false,source:'Official Tempo rule; ticket price to confirm'};
}
module.exports={tempoRate,estimateTempo};
if(require.main===module){
 const a=require('node:assert/strict'),t={card:'tempo',service:'NOMAD',scope:'intraregional_normandie',date:'2027-01-02',normalFareCents:2000,baseType:'official_normal_fare'};
 a.equal(estimateTempo(t).cents,1000);a.equal(tempoRate({...t,date:'2027-01-04',publicHoliday:false}),25);a.equal(tempoRate({...t,date:'2027-01-01',publicHoliday:true}),50);a.equal(estimateTempo({...t,baseType:'mappy'}),null);a.equal(tempoRate({...t,date:'2027-01-04'}),null);
 console.log('Tempo fare rules passed');
}
