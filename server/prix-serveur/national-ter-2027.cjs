'use strict';
// SNCF Voyageurs official TER card conditions, updated 2026-12-17.
const rates={aura:[0,0,0,0],hdf:[25,25,25,25],bretagne:[30,30,30,50],grand_est:[25,25,25,25],normandie:[30,30,30,50],pays_de_la_loire:[30,30,30,50],nouvelle_aquitaine:[30,0,30,50],centre_val_de_loire:[25,0,25,0],bourgogne_franche_comte:[0,0,null,0],occitanie:[null,0,null,25],paca:[0,0,0,0]};
function rate({card,fromRegion,toRegion,date,reservationRequired,eligibleWeekendReturn,calendarRate}){
 if(!/^2027-\d{2}-\d{2}$/.test(date||''))return null;
 const d=new Date(date+'T12:00:00Z');if(!Number.isFinite(+d)||d.toISOString().slice(0,10)!==date)return null;
 const i=['avantage_jeune','avantage_adulte','avantage_senior','liberte'].indexOf(card);if(i<0)return null;
 if([fromRegion,toRegion].includes('aura'))return 0;
 let r=fromRegion;
 if(fromRegion!==toRegion){
 const other=fromRegion==='idf'?toRegion:toRegion==='idf'?fromRegion:null;
 if(!['hdf','normandie','grand_est','bourgogne_franche_comte','centre_val_de_loire'].includes(other))return null;
 r=other;
 }
 const n=rates[r]?.[i];if(n===undefined)return null;
 if(n===null)return [25,50].includes(calendarRate)?calendarRate:null;
 if(i!==1||n===0||['hdf','grand_est','bretagne'].includes(r))return n;
 if(r==='normandie'&&reservationRequired===false)return n;
 if(r==='normandie'&&reservationRequired!==true)return null;
 if(r==='normandie'&&[0,6].includes(d.getUTCDay()))return n;
 return eligibleWeekendReturn===true?n:null;
}
module.exports={rate};
if(require.main===module){
 const a=require('node:assert/strict'),t={card:'avantage_adulte',fromRegion:'hdf',toRegion:'idf',date:'2027-01-04'};
 a.equal(rate(t),25);a.equal(rate({...t,fromRegion:'aura',toRegion:'aura'}),0);a.equal(rate({...t,fromRegion:'normandie',reservationRequired:false}),30);a.equal(rate({...t,fromRegion:'normandie',reservationRequired:true}),null);a.equal(rate({...t,fromRegion:'pays_de_la_loire',toRegion:'pays_de_la_loire'}),null);
 console.log('National TER 2027 tests passed');
}
