'use strict';
// Official SNCF TER Bretagne published fare tables, checked 2027-01-01.
// Only official tariff distance, never geographic or road distance.
function breizhgoFare({card,network,scope,tariffKm,distanceSource,travelClass=2}){
 if(network!=='TER_BREIZHGO'||scope!=='intraregional_bretagne'||distanceSource!=='official_tariff_distance'||!Number.isFinite(tariffKm)||tariffKm<0||![1,2].includes(travelClass))return null;
 const i=tariffKm<30?0:tariffKm<70?1:tariffKm<110?2:tariffKm<150?3:4;
 const type=['avantage_jeune','avantage_adulte','avantage_senior'].includes(card)?'avantage':card==='liberte'?'liberte':card==='aucune'?'normal':null;
 if(!type)return null;
 const tables={2:{normal:[500,1200,1700,2200,3000],avantage:[350,840,1190,1540,2100],liberte:[250,600,850,1100,1500]},1:{normal:[700,1680,2380,3080,4200],avantage:[490,1180,1670,2160,2940],liberte:[350,840,1190,1540,2100]}};
 return {cents:tables[travelClass][type][i],verified:false,source:'Published TER BreizhGo tariff table'};
}
module.exports={breizhgoFare};
if(require.main===module){
 const a=require('node:assert/strict'),t={card:'avantage_adulte',network:'TER_BREIZHGO',scope:'intraregional_bretagne',tariffKm:70,distanceSource:'official_tariff_distance'};
 a.equal(breizhgoFare(t).cents,1190);a.equal(breizhgoFare({...t,card:'liberte'}).cents,850);a.equal(breizhgoFare({...t,travelClass:1}).cents,1670);a.equal(breizhgoFare({...t,distanceSource:'road'}),null);
 console.log('BreizhGo tariff tests passed');
}
