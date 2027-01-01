'use strict';
// https://www.sncf-voyageurs.com/fr/voyagez-avec-nous/en-france/ter/cartes-de-reduction/
// Intraregional eligible TER only. null means conditions require further verification.
const rates={aura:[0,0,0,0],hdf:[25,25,25,25],bretagne:[30,30,30,50],grand_est:[25,25,25,25],normandie:[30,null,30,50],pays_de_la_loire:[30,null,30,50],nouvelle_aquitaine:[30,0,30,50],centre_val_de_loire:[25,0,25,0],bourgogne_franche_comte:[0,0,null,0],occitanie:[null,0,null,25],paca:[0,0,0,0]};
function regionalRate({region,card,date,scope}){
 if(scope!=='intraregional'||!/^2027-\d{2}-\d{2}$/.test(date||''))return null;
 const i=['avantage_jeune','avantage_adulte','avantage_senior','liberte'].indexOf(card);
 return i<0?null:rates[region]?.[i]??null;
}
module.exports={regionalRate};
if(require.main===module){
 const a=require('node:assert/strict'),t={region:'aura',card:'avantage_adulte',date:'2027-01-01',scope:'intraregional'};
 a.equal(regionalRate(t),0);a.equal(regionalRate({...t,region:'hdf'}),25);a.equal(regionalRate({...t,region:'normandie'}),null);a.equal(regionalRate({...t,scope:'interregional'}),null);
 console.log('TER national card rules passed');
}
