const {test}=require('node:test');
const assert=require('node:assert/strict');
const G=require('../geo.js');
for(const side of ['origin','destination']) test('Verified address wins over nearby GPS: '+side,()=>{
 const pre=side==='origin'?'from':'to';
 const m={[pre+'_city']:'Voiron',[pre+'_department']:'38',[side+'_address']:'25 chemin Exemple, 38500 Voiron',[side]:{lat:45.38,lng:5.58}};
 const key=G.cleAdresse(m,side);
 const point={lat:45.3804,lng:5.5804,precision:'adresse'};
 G.POINTS[key]=point;
 try{assert.deepEqual(G.coordonnees(m,side),point);}
 finally{delete G.POINTS[key];}
});
