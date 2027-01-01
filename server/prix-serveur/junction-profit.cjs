'use strict';
const {missionCost}=require('./mission-cost.cjs');
function junctionProfit({revenueCents,firstAller,firstRetour,secondAller,secondRetour,jonction,otherCosts=[],directExtraCosts=[],homeExtraCosts=[],maxWalkMeters=3000}){
 const unknown={cents:null,verified:false,walkMeters:null};
 const leg=(id,l)=>({...unknown,...l,id});
 const direct=missionCost({revenueCents,legs:[leg('firstAller',firstAller),leg('jonction',jonction),leg('secondRetour',secondRetour)],otherCosts:[...otherCosts,...directExtraCosts],maxWalkMeters});
 const home=missionCost({revenueCents,legs:[leg('firstAller',firstAller),leg('firstRetour',firstRetour),leg('secondAller',secondAller),leg('secondRetour',secondRetour)],otherCosts:[...otherCosts,...homeExtraCosts],maxWalkMeters});
 const comparable=direct.netCents!==null&&home.netCents!==null&&direct.walkEligible&&home.walkEligible;
 return {direct,home,savingsCents:comparable?direct.netCents-home.netCents:null,preferred:comparable?(direct.netCents>home.netCents?'direct':direct.netCents<home.netCents?'home':'equal'):null};
}
module.exports={junctionProfit};
if(require.main===module){
 const a=require('node:assert/strict'),l=cents=>({cents,verified:true,walkMeters:500});
 const base={revenueCents:27000,firstAller:l(2100),firstRetour:l(3000),secondAller:l(2500),secondRetour:l(2000),jonction:l(1400),otherCosts:[6000]};
 a.equal(junctionProfit(base).savingsCents,4100);
 a.equal(junctionProfit({...base,directExtraCosts:[5000]}).preferred,'home');
 a.equal(junctionProfit({...base,directExtraCosts:[4100]}).preferred,'equal');
 a.equal(junctionProfit({...base,homeExtraCosts:[null]}).preferred,null);
 a.equal(junctionProfit({...base,otherCosts:[null]}).preferred,null);
 a.equal(junctionProfit({...base,jonction:{...l(1400),verified:false}}).preferred,null);
 a.equal(junctionProfit({...base,directExtraCosts:[null]}).savingsCents,null);
 a.equal(junctionProfit({...base,jonction:null}).preferred,null);
 a.equal(junctionProfit({...base,maxWalkMeters:1000}).preferred,null);
 a.equal(junctionProfit({...base,maxWalkMeters:2000}).preferred,'direct');
 a.equal(junctionProfit({...base,maxWalkMeters:1999}).preferred,null);
 a.equal(junctionProfit({...base,jonction:{...l(1400),walkMeters:null}}).preferred,null);
 a.equal(junctionProfit({...base,directExtraCosts:[4000]}).savingsCents,100);
 a.equal(junctionProfit({...base,directExtraCosts:[4200]}).savingsCents,-100);
 console.log('Junction profit synthetic tests passed');
}
