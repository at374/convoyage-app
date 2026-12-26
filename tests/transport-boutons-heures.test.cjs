const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs');
const src = fs.readFileSync(require.resolve('../transport-mission-hub.js'), 'utf8');
const fonction = src.slice(src.indexOf('function boutonsHeures('), src.indexOf('function render(host,v,walkMaxKm){'));
const boutonsHeures = new Function('el', 'ms', fonction + ';return boutonsHeures;')(
  (doc, tag, cls, text) => ({ tag, cls: cls || '', textContent: text || '', attrs: {}, children: [], style: {}, setAttribute(k, v) { this.attrs[k] = v; }, appendChild(x) { this.children.push(x); return x; } }),
  x => Date.parse(x));
test('choisir une heure de départ ne laisse que les trajets de cette heure', () => {
  const trajets = ['07:11', '07:41', '08:11'].map(h => ({ departure: '2026-12-28T' + h + ':00+01:00', arrival: '2026-12-28T10:00:00+01:00' }));
  const host = { children: [], appendChild(x) { this.children.push(x); return x; } };
  const appliquer = boutonsHeures({}, host, { label: 'Retour' }, trajets, () => {});
  const cartes = new Map(trajets.map(j => [j, { style: {} }])); appliquer(cartes);
  const [axes, grille] = host.children;
  assert.match(axes.children[0].textContent, /Je quitte la livraison/);
  assert.match(axes.children[1].textContent, /J’arrive chez moi/);
  assert.deepStrictEqual(grille.children.map(b => b.textContent), ['Toutes\n3', '7 h\n2', '8 h\n1']);
  grille.children[2].onclick();
  assert.deepStrictEqual([...cartes.values()].map(c => !!c.hidden), [true, true, false]);
  grille.children[0].onclick();
  assert.deepStrictEqual([...cartes.values()].map(c => !!c.hidden), [false, false, false]);
});
