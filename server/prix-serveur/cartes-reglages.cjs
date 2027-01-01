'use strict';
function cardsFromSettings(r,date){
 const source=Array.isArray(r.cartes_sncf)?r.cartes_sncf:[{code:r.carte_sncf}];
 const validDate=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
 if(!validDate(date))return [];
 const seen=new Set();
 return source.filter(c=>c&&typeof c.code==='string'&&/^[a-z0-9_]+$/.test(c.code)&&c.code!=='aucune'&&c.enabled!==false&&(!c.validFrom||(validDate(c.validFrom)&&c.validFrom<=date))&&(!c.validUntil||(validDate(c.validUntil)&&c.validUntil>=date))).filter(c=>!seen.has(c.code)&&seen.add(c.code)).map(c=>({code:c.code,validFrom:c.validFrom||null,validUntil:c.validUntil||null}));
}
module.exports={cardsFromSettings};
if(require.main===module){
 const a=require('node:assert/strict'),d='2027-01-02';
 a.equal(cardsFromSettings({carte_sncf:'illico_liberte'},d).length,1);
 a.equal(cardsFromSettings({carte_sncf:'illico_liberte',cartes_sncf:[]},d).length,0);
 a.equal(cardsFromSettings({cartes_sncf:[{code:'a'},{code:'a'},{code:'b',enabled:false},{code:'c',validUntil:'2026-12-31'},{code:'d',validFrom:'2027-01-03'}]},d).length,1);
 console.log('Card settings compatibility tests passed');
}
