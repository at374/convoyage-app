'use strict';
// https://www.ter.sncf.com/nouvelle-aquitaine/tarifs-cartes/cartes-reduction
function aquitaineRate({card,network,scope,travelClass=2}){
 if(network!=='TER_NOUVELLE_AQUITAINE'||scope!=='intraregional_nouvelle_aquitaine'||travelClass!==2)return null;
 return ({carte_plus:50,na_solidaire:80,avantage_jeune:30,avantage_senior:30,avantage_adulte:0,liberte:50})[card]??null;
}
module.exports={aquitaineRate};
if(require.main===module){
 const a=require('node:assert/strict'),t={network:'TER_NOUVELLE_AQUITAINE',scope:'intraregional_nouvelle_aquitaine'};
 a.equal(aquitaineRate({...t,card:'carte_plus'}),50);a.equal(aquitaineRate({...t,card:'na_solidaire'}),80);a.equal(aquitaineRate({...t,card:'avantage_adulte'}),0);a.equal(aquitaineRate({...t,card:'liberte',scope:'interregional'}),null);
 console.log('Aquitaine card rules passed');
}
