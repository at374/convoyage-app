'use strict';
// Prices in integer cents. Only verified quotes for the same journey.
function chooseFare({journeyId,date,cards=[],quotes=[]}) {
  const valid=new Set(cards.filter(c=>c.code&&(!c.validFrom||c.validFrom<=date)&&(!c.validUntil||c.validUntil>=date)).map(c=>c.code));
  const eligible=quotes.filter(q=>q.journeyId===journeyId&&q.date===date&&q.verified===true&&q.applicable===true&&Number.isSafeInteger(q.cents)&&q.cents>=0&&(!q.cardCode||valid.has(q.cardCode)));
  eligible.sort((a,b)=>a.cents-b.cents);
  return {best:eligible[0]??null,eligible,missingCards:[...valid].filter(code=>!eligible.some(q=>q.cardCode===code))};
}
module.exports={chooseFare};
if(require.main===module){
 const assert=require('node:assert/strict');
 const base={journeyId:'test',date:'2027-01-02',verified:true,applicable:true};
 const result=chooseFare({...base,cards:[{code:'a'},{code:'b'},{code:'expired',validUntil:'2026-12-31'}],quotes:[{...base,cents:3390},{...base,cardCode:'a',cents:2000},{...base,cardCode:'b',cents:1695},{...base,cardCode:'expired',cents:0},{...base,cardCode:'a',cents:1,verified:false}]});
 assert.equal(result.best.cents,1695);
 assert.equal(chooseFare({...base,quotes:[]}).best,null);
 console.log('Synthetic multi-card tests passed');
}
