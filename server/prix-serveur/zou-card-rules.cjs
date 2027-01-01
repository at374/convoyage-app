'use strict';
// https://www.ter.sncf.com/sud-provence-alpes-cote-d-azur/tarifs-cartes/cartes-reduction
function zouRate({card,network,scope,reservationRequired}){
 if(network!=='TRAIN_ZOU'||scope!=='intraregional_paca'||reservationRequired!==false)return null;
 return new Map([['zou_malin',30],['zou_solidaire',50],['zou_solidaire_plus',90]]).get(card)??null;
}
module.exports={zouRate};
if(require.main===module){
 const a=require('node:assert/strict'),t={network:'TRAIN_ZOU',scope:'intraregional_paca',reservationRequired:false};
 a.equal(zouRate({...t,card:'zou_malin'}),30);
 a.equal(zouRate({...t,card:'zou_solidaire_plus'}),90);
 a.equal(zouRate({...t,card:'zou_malin',reservationRequired:true}),null);
 a.equal(zouRate({...t,card:'zou_malin',scope:'interregional'}),null);
 console.log('ZOU rules passed');
}
