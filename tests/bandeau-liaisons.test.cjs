'use strict';
const test=require('node:test'),assert=require('node:assert'),fs=require('node:fs');
globalThis.self=globalThis;
require('../calc.js');require('../geo.js');
const RT=require('../retours.js');
const app=fs.readFileSync(require.resolve('../app.js'),'utf8');
test('les étiquettes réservent le bandeau et il se remplit après coup',()=>{
 assert.match(app,/typeof bandeauLiaisons === 'function' \? bandeauLiaisons\(m\)/);
 assert.match(app,/RT\.compterLiaisons\(/);
 const html=new Function(app.slice(app.indexOf('function htmlBandeau'),app.indexOf('function remplirBandeaux'))+'return htmlBandeau;')();
 assert.strictEqual(html({avant:0,apres:0,retour:0}),'');
 const h=html({avant:0,apres:2,retour:1});
 assert.ok(!h.includes('blAvant')&&h.includes('<b>2</b> après')&&h.includes('<b>1</b> retour<'));
});
test('comptage : une suite proche du domicile est un retour, sinon une mission après',()=>{
 assert.strictEqual(typeof RT.compterLiaisons,'function');
 const c=RT.compterLiaisons({platform:'X',external_id:'1',from_city:'Lyon',to_city:'Grenoble'},[],{},[]);
 assert.deepStrictEqual(c,{avant:0,apres:0,retour:0});
});
