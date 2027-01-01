'use strict';
// Source: https://www.sncf-connect.com/bons-plans/cartes-avantage
// Eligibility only: never infer a verified reduced fare from a Mappy quote.
function avantageEligibility({card,date,service}){
 if(!['avantage_jeune','avantage_adulte','avantage_senior'].includes(card))return 'unknown';
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date||''))return 'unknown';
 const d=new Date(date+'T12:00:00Z');
 if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==date)return 'unknown';
 if(service==='OUIGO')return 'ineligible';
 if(!['TGV INOUI','INTERCITES'].includes(service))return 'unknown';
 if(card==='avantage_adulte'&&![0,6].includes(d.getUTCDay()))return 'unknown';
 return 'eligible';
}
module.exports={avantageEligibility};
if(require.main===module){
 const a=require('node:assert/strict');
 const t={card:'avantage_adulte',date:'2027-01-02',service:'TGV INOUI'};
 a.equal(avantageEligibility(t),'eligible');
 a.equal(avantageEligibility({...t,date:'2027-01-04'}),'unknown');
 a.equal(avantageEligibility({...t,service:'OUIGO'}),'ineligible');
 a.equal(avantageEligibility({...t,service:'TER'}),'unknown');
 console.log('Avantage eligibility tests passed');
}
