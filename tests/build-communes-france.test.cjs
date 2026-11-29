const {test}=require('node:test');const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');

const SCRIPT = require.resolve('../scripts/build_communes_france.py');

test('build_communes_france.py transforme un jeu de communes brut en liste compacte [code, nom, dep, lat, lng], en ignorant les communes sans centre ou avec des coordonnées invalides', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'communes-'));
  const source = path.join(tmp, 'fixture.json');
  const sortie = path.join(tmp, 'communes-france.json');
  // 30000 communes factices valides (pour passer le garde-fou « jeu de données suspect » du script),
  // plus les cas limites réels qu'on veut voir filtrés.
  const valides = Array.from({length: 30000}, (_, i) => ({
    nom: 'Commune' + i,
    code: String(10000 + i),
    departement: {code: '01'},
    centre: {type: 'Point', coordinates: [5 + i * 0.0001, 45 + i * 0.0001]},
  }));
  const brut = [
    ...valides,
    {nom: 'Epagny Metz-Tessy', code: '74112', departement: {code: '74'}, centre: {type: 'Point', coordinates: [6.09269, 45.93561]}},
    {nom: 'Rumilly', code: '74225', departement: {code: '74'}, centre: {type: 'Point', coordinates: [5.94028, 45.86694]}},
    {nom: 'Sans centre', code: '99999', departement: {code: '99'}},
    {nom: 'Coordonnées invalides', code: '99998', departement: {code: '99'}, centre: {type: 'Point', coordinates: [999, 999]}},
    {nom: 'Sans département', code: '99997', centre: {type: 'Point', coordinates: [2, 48]}},
  ];
  fs.writeFileSync(source, JSON.stringify(brut));

  execFileSync('python3', ['-I', SCRIPT, '--out', sortie, '--source', source], {encoding: 'utf8'});

  const lignes = JSON.parse(fs.readFileSync(sortie, 'utf8'));
  assert.equal(lignes.length, 30002, 'doit garder les 30000 factices + Epagny + Rumilly, et rejeter les 3 cas invalides');
  const parNom = Object.fromEntries(lignes.map(l => [l[1], l]));
  assert.ok(parNom['Rumilly'], 'Rumilly doit être présente');
  assert.deepEqual(parNom['Rumilly'], ['74225', 'Rumilly', '74', 45.86694, 5.94028]);
  assert.ok(!parNom['Sans centre'] && !parNom['Coordonnées invalides'] && !parNom['Sans département']);

  fs.rmSync(tmp, {recursive: true, force: true});
});

test('build_communes_france.py refuse un jeu de données trop petit (garde-fou anti-réponse tronquée ou API cassée)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'communes-'));
  const source = path.join(tmp, 'fixture.json');
  const sortie = path.join(tmp, 'communes-france.json');
  fs.writeFileSync(source, JSON.stringify([
    {nom: 'Rumilly', code: '74225', departement: {code: '74'}, centre: {type: 'Point', coordinates: [5.94028, 45.86694]}},
  ]));
  assert.throws(() => execFileSync('python3', ['-I', SCRIPT, '--out', sortie, '--source', source], {encoding: 'utf8', stdio: 'pipe'}));
  fs.rmSync(tmp, {recursive: true, force: true});
});
