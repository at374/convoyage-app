const {test}=require('node:test');
const assert=require('node:assert/strict');
const src=require('node:fs').readFileSync(require('node:path').join(__dirname,'../routes-ui.js'),'utf8');
// 30/12/2026 : Paris → Bordeaux affichait 61,80 € au lieu de 60,90 € (péage de sortie de Chambray compté en passant sur l'A10).
const B=new Function('return '+src.match(/const BRETELLES_PEAGE = (\[.*\]);/)[1])();
test('Chambray et Neuillé-Pont-Pierre ne comptent que sur la bretelle (cabines OpenStreetMap)',()=>{
 const c=B.find(b=>b.id==='cofiroute-ouvert-chambray'),n=B.find(b=>b.id==='cofiroute-ouvert-neuille-pont-pierre');
 assert.ok(c.rampeKm<0.012&&c.points.length===4);
 assert.ok(n.rampeKm<0.068&&n.points.length===2);
});
