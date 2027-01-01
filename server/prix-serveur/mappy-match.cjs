'use strict';
function matchFare(offers,train){
 if(!train.origin||!train.destination||!train.departure||!train.arrivalTime||!Number.isInteger(train.connections))return null;
 const matches=offers.filter(o=>o.origin===train.origin&&o.destination===train.destination&&o.departure===train.departure&&o.arrivalTime===train.arrivalTime&&o.connections===train.connections&&o.source==='mappy'&&o.cardCode===null&&Number.isSafeInteger(o.cents)&&o.cents>0);
 return matches.sort((a,b)=>a.cents-b.cents)[0]||null;
}
module.exports={matchFare};
if(require.main===module){
 const a=require('node:assert/strict');
 const t={origin:'FRNCY',destination:'FRLPD',departure:'2027-01-02-06-52',arrivalTime:'08:53',connections:0};
 const o={...t,cents:3490,source:'mappy',cardCode:null};
 a.equal(matchFare([o],t).cents,3490);
 for(const [k,v] of Object.entries({origin:'OTHER',destination:'OTHER',departure:'2027-01-03-06-52',arrivalTime:'09:53',connections:1}))a.equal(matchFare([o],{...t,[k]:v}),null);
 a.equal(matchFare([{...o,cardCode:'liberte'}],t),null);
 console.log('Exact train fare matching tests passed');
}
