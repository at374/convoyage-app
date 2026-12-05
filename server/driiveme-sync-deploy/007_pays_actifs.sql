-- À exécuter dans Supabase SQL Editor avant de déployer la rotation DriiveMe hors France.
-- 05/12/2026 (Laurent : « on peut maintenant intégrer les missions à l'étranger car certains convoyeurs les
-- font », puis « on va lire toute l'Europe driiveme mais en sécurisant la lecture pour ne pas se faire
-- bloquer », puis « les filtres pays seront intégrés à Convoyage Ultra ») : même principe que
-- 004_region_prioritaire.sql — `public.reglages` existe déjà (une ligne par convoyeur), on ajoute seulement
-- la liste DE SES pays activés (cases à cocher côté app, jamais de texte libre), tableau vide par défaut
-- (sweep étranger désactivé tant que le convoyeur n'a rien coché).
-- Codes ISO2 contraints à l'exacte liste des pays supportés par la liste de villes-pivots
-- (driiveme-vendor/geo-villes-etranger.js, CPVillesEtranger.PAYS) : Suisse, Belgique, Luxembourg, Allemagne
-- (zone frontalière), Italie (zone frontalière), Espagne (zone frontalière), Monaco, Andorre. Si d'autres
-- pays sont ajoutés à geo-villes-etranger.js plus tard, cette contrainte doit être étendue en même temps.
alter table public.reglages add column if not exists pays_actifs jsonb not null default '[]'::jsonb;
alter table public.reglages drop constraint if exists reglages_pays_actifs_valide;
-- Une sous-requête (jsonb_array_elements_text) n'est pas autorisée dans une contrainte CHECK en Postgres
-- (« cannot use subquery in check constraint ») : on utilise à la place l'opérateur de confinement jsonb
-- `<@` (« est contenu dans »), qui vérifie que CHAQUE élément de pays_actifs figure dans la liste autorisée —
-- vérifié : '["CH","BE"]' <@ liste → true, '["CH","FR"]' <@ liste → false, '[]' <@ liste → true.
alter table public.reglages add constraint reglages_pays_actifs_valide
  check (
    jsonb_typeof(pays_actifs) = 'array'
    and pays_actifs <@ '["CH","BE","LU","DE","IT","ES","MC","AD"]'::jsonb
  );
