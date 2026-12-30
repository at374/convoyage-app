// Prix maximum officiels (plein tarif, 2de classe) TGV INOUI, OUIGO et Intercités. Source : open data SNCF (ODbL).
const fs=require('fs');
const {cleGare}=require('../transport-fare-grids.js');
const BASE='https://ressources.data.sncf.com/api/explore/v2.1/catalog/datasets/';
const lire=async url=>{const r=await fetch(url);if(!r.ok)throw new Error(url+' '+r.status);return r.json();};
const jour=t=>t&&t.split('/').reverse().join('-');
function construire(tgv,intercites,dates){
 const out={source:'https://ressources.data.sncf.com/ (ODbL)',inoui:{depuis:dates.inoui,prix:{}},ouigo:{depuis:dates.ouigo,prix:{}},ouigoClassique:{depuis:dates.ouigo,prix:{}},intercites:{depuis:dates.intercites,prix:{}}};
 const mettre=(marque,a,b,max)=>{const x=cleGare(a),y=cleGare(b),v=Number(max);if(!x||!y||!(v>0))return;const k=[x,y].sort().join('|');out[marque].prix[k]=Math.max(out[marque].prix[k]||0,v);};
 const plein=r=>String(r.classe)==='2'&&r.profil_tarifaire==='Tarif Normal';
 for(const r of tgv.filter(plein))mettre(r.transporteur==='TGV INOUI'?'inoui':r.transporteur==='OUIGO'?'ouigo':'ouigoClassique',r.gare_origine,r.gare_destination,r.prix_maximum);
 for(const r of intercites.filter(plein))mettre('intercites',r.origine,r.destination,r.prix_max);
 return out;
}
async function main(){
 const desc=async id=>String((await lire(BASE+id)).metas.default.description||'').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
 const dt=await desc('tarifs-tgv-inoui-ouigo'),di=await desc('tarifs-intercites');
 const dates={inoui:jour(dt.match(/INOUI[^0-9]{0,60}(\d\d\/\d\d\/\d{4})/)?.[1]),ouigo:jour(dt.match(/OUIGO[^0-9]{0,30}à partir du (\d\d\/\d\d\/\d{4})(?!.*OUIGO[^0-9]{0,30}à partir)/)?.[1]),intercites:jour(di.match(/à partir du (\d\d\/\d\d\/\d{4})/)?.[1])};
 if(!dates.inoui||!dates.ouigo||!dates.intercites)throw new Error('Date de validité introuvable : '+dt.slice(0,300)+' | '+di.slice(0,200));
 const out=construire(await lire(BASE+'tarifs-tgv-inoui-ouigo/exports/json'),await lire(BASE+'tarifs-intercites/exports/json'),dates);
 for(const m of ['inoui','ouigo','intercites']){const n=Object.keys(out[m].prix).length;console.log(m,n,'depuis',out[m].depuis);if(n<50)throw new Error('Trop peu de trajets '+m);}
 fs.writeFileSync('data/plafonds-sncf.json',JSON.stringify(out));
}
module.exports={construire};
if(require.main===module)main().catch(e=>{console.error(e.message);process.exit(1);});
