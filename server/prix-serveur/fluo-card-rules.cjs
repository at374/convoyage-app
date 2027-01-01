'use strict';
// https://www.ter.sncf.com/grand-est/tarifs-cartes/cartes-reduction/carte-fluo
function estimateFluo({card,network,scope,normalFareCents,baseType}){
 if(!['fluo','fluo_jeune'].includes(card)||network!=='TER_FLUO'||scope!=='intraregional_grand_est'||baseType!=='official_normal_fare'||!Number.isSafeInteger(normalFareCents)||normalFareCents<=0)return null;
 return {cents:Math.ceil(normalFareCents/20)*10,rate:50,verified:false,source:'TER Fluo official normal fare rule'};
}
module.exports={estimateFluo};
if(require.main===module){
 const a=require('node:assert/strict'),t={card:'fluo',network:'TER_FLUO',scope:'intraregional_grand_est',normalFareCents:1080,baseType:'official_normal_fare'};
 a.equal(estimateFluo(t).cents,540);a.equal(estimateFluo({...t,normalFareCents:1090}).cents,550);a.equal(estimateFluo({...t,baseType:'mappy'}),null);a.equal(estimateFluo({...t,scope:'international'}),null);
 console.log('Fluo fare rules passed');
}
