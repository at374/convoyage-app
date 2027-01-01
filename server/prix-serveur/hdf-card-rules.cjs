'use strict';
// Sources: https://www.ter.sncf.com/hauts-de-france/tarifs-cartes/ma-carte-ter-hauts-de-france
// https://www.ter.sncf.com/hauts-de-france/tarifs-cartes/autres-tarifs-ter/tarifs-avec-cartes-nationales
function hdfRate({card,scope,service}){
 if(service!=='TER'||scope!=='intraregional_hdf')return null;
 if(['hdf_ter','hdf_ter_moins26'].includes(card))return 50;
 if(['avantage_jeune','avantage_adulte','avantage_senior','liberte'].includes(card))return 25;
 return null;
}
function estimateHdf({normalFareCents,baseType,...trip}){
 const rate=hdfRate(trip);
 if(rate===null||baseType!=='official_normal_fare'||!Number.isSafeInteger(normalFareCents)||normalFareCents<=0)return null;
 return {cents:Math.round(normalFareCents*(100-rate)/100),rate,verified:false,source:'Official HDF card rule; rounding and ticket price to confirm'};
}
module.exports={hdfRate,estimateHdf};
if(require.main===module){
 const a=require('node:assert/strict'),t={card:'hdf_ter',scope:'intraregional_hdf',service:'TER',normalFareCents:2600,baseType:'official_normal_fare'};
 a.equal(estimateHdf(t).cents,1300);a.equal(estimateHdf({...t,card:'avantage_adulte'}).cents,1950);a.equal(estimateHdf({...t,baseType:'mappy'}),null);a.equal(estimateHdf({...t,service:'TER GV'}),null);
}
