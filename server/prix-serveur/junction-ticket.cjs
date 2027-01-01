'use strict';
function junctionTicket(b){
 const price=b?.prix;
 const cents=typeof price==='number'&&Number.isFinite(price)&&price>=0&&Number.isSafeInteger(Math.round(price*100))?Math.round(price*100):null;
 const verified=cents!==null&&['verified','free'].includes(b?.statutTarif)&&(b.statutTarif!=='free'||cents===0)&&!b.plafond&&!b.tarif2026&&!b.aConfirmer&&!b.trajetAConfirmer;
 const walkMeters=typeof b?.walkMeters==='number'&&Number.isFinite(b.walkMeters)&&b.walkMeters>=0?b.walkMeters:null;
 return {cents,verified,walkMeters};
}
module.exports={junctionTicket};
if(require.main===module){
 const a=require('node:assert/strict'),b={prix:14,statutTarif:'verified',walkMeters:850};
 a.deepEqual(junctionTicket(b),{cents:1400,verified:true,walkMeters:850});
 for(const flag of ['plafond','tarif2026','aConfirmer','trajetAConfirmer'])a.equal(junctionTicket({...b,[flag]:true}).verified,false);
 a.equal(junctionTicket({prix:0}).verified,false);
 a.equal(junctionTicket({...b,statutTarif:'free'}).verified,false);
 a.equal(junctionTicket(null).cents,null);
 a.equal(junctionTicket({...b,prix:-5}).verified,false);
 a.equal(junctionTicket({...b,prix:NaN}).cents,null);
 a.equal(junctionTicket({...b,prix:Infinity}).cents,null);
 a.deepEqual(junctionTicket({prix:0,statutTarif:'free',walkMeters:0}),{cents:0,verified:true,walkMeters:0});
 a.equal(junctionTicket({...b,walkMeters:null}).walkMeters,null);
 console.log('Junction ticket normalization tests passed');
}
