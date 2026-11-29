const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs');
// 29/11/2026 (Laurent : filtre "20 km maxi à vol d'oiseau" actif, mais des missions à ~127 km et ~400 km du départ
// (Rumilly, Meythet — 74, non géocodées précisément) passaient quand même le filtre, sans que la ligne "vol d'oiseau"
// ne s'affiche sur la fiche (kmVolOiseau exclut déjà le repli "departement", mais kmDeMoi — utilisé pour FILTRER et
// TRIER la liste — ne l'excluait pas). Comme le domicile est souvent proche du chef-lieu lui-même (ex. Epagny Metz-
// Tessy, à ~6 km d'Annecy), une ville inconnue du 74 retombe sur Annecy et semble, à tort, toute proche du domicile.
const src=fs.readFileSync(require.resolve('../app.js'),'utf8');

test('kmDeMoi (filtre et tri par distance) exclut le repli "departement", comme kmVolOiseau (affichage)', () => {
  const m = src.match(/const kmDeMoi = m => \{[^}]*\};/);
  assert.ok(m, 'définition de kmDeMoi introuvable');
  assert.match(m[0], /c && c\.precision !== 'departement'/, 'kmDeMoi doit ignorer un repli trop grossier, pas seulement kmVolOiseau');
});
