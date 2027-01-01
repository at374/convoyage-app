'use strict';
function eligibleTrain(train, constraints) {
 const dep=Date.parse(train.departure),arr=Date.parse(train.arrival);
 const start=Date.parse(constraints.earliestDeparture),end=Date.parse(constraints.latestArrival);
 const before=constraints.accessMinutes,after=constraints.egressMinutes,margin=constraints.marginMinutes??15;
 if(![dep,arr,start,end,before,after,margin].every(Number.isFinite)||[before,after,margin].some(n=>n<0)||arr<=dep)return false;
 return dep-before*60000>=start&&arr+(after+margin)*60000<=end;
}
module.exports={eligibleTrain};
if(require.main===module){
 const a=require('node:assert/strict');
 const c={earliestDeparture:'2027-01-02T05:00:00+01:00',latestArrival:'2027-01-02T08:55:00+01:00',accessMinutes:10,egressMinutes:10,marginMinutes:15};
 const t={departure:'2027-01-02T05:58:00+01:00',arrival:'2027-01-02T08:20:00+01:00'};
 a.equal(eligibleTrain(t,c),true);
 a.equal(eligibleTrain({...t,arrival:'2027-01-02T08:40:00+01:00'},c),false);
 a.equal(eligibleTrain(t,{...c,egressMinutes:undefined}),false);
 console.log('Synthetic mission timing tests passed');
}
