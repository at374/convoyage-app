'use strict';
// https://www.sncf-voyageurs.com/fr/voyagez-avec-nous/en-france/ter/cartes-de-reduction/
// https://www.ter.sncf.com/occitanie/tarifs-cartes/cartes-plus-26-ans/carte-nationale-liberte
function lioRate({card,network,scope,officialCalendarRate}){
 if(network!=='TER_LIO'||scope!=='intraregional_occitanie')return null;
 if(card==='liberte')return 25;
 if(card==='avantage_adulte')return 0;
 if(['avantage_jeune','avantage_senior'].includes(card))return [25,50].includes(officialCalendarRate)?officialCalendarRate:null;
 return null;
}
module.exports={lioRate};
if(require.main===module){
 const a=require('node:assert/strict'),t={network:'TER_LIO',scope:'intraregional_occitanie'};
 a.equal(lioRate({...t,card:'liberte'}),25);
 a.equal(lioRate({...t,card:'avantage_adulte'}),0);
 a.equal(lioRate({...t,card:'avantage_senior'}),null);
 a.equal(lioRate({...t,card:'avantage_senior',officialCalendarRate:50}),50);
 a.equal(lioRate({...t,card:'liberte',scope:'interregional'}),null);
 console.log('liO card rules passed');
}
