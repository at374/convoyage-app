'use strict';
// https://www.ter.sncf.com/pays-de-la-loire/tarifs-cartes/cartes-de-reduction
// https://www.ter.sncf.com/pays-de-la-loire/BILLETS-FORFAITS-CARTES%20ALEOP
function aleopRate({card,network,scope}){
 if(network!=='TER_ALEOP'||scope!=='intraregional_pays_de_la_loire')return null;
 if(['mezzo','mezzo_moins26','aleop_50','aleop_jeune_50'].includes(card))return 50;
 if(['avantage_jeune','avantage_adulte','avantage_senior'].includes(card))return 30;
 if(card==='liberte')return 50;
 return null;
}
module.exports={aleopRate};
if(require.main===module){
 const a=require('node:assert/strict'),t={network:'TER_ALEOP',scope:'intraregional_pays_de_la_loire'};
 a.equal(aleopRate({...t,card:'mezzo'}),50);
 a.equal(aleopRate({...t,card:'aleop_50'}),50);
 a.equal(aleopRate({...t,card:'avantage_adulte'}),30);
 a.equal(aleopRate({...t,card:'aleop_mobi'}),null);
 a.equal(aleopRate({...t,card:'mezzo',scope:'interregional'}),null);
 console.log('Aleop card rules passed');
}
