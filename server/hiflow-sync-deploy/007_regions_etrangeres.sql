-- À exécuter dans Supabase SQL Editor avant de déployer le réglage Hiflow régions étrangères.
-- 22/12/2026 (Laurent : « peux tu inclure les pays étrangers avec hiflow et rajoutant aussi les filtres
-- modifiables », puis confirmé : tout reste actif par défaut, une case par région Hiflow) : même principe
-- que server/driiveme-sync-deploy/007_pays_actifs.sql, mais le sens du défaut est inversé — Hiflow balaie
-- déjà, SANS réglage, les 4 régions étrangères (Wallonie, Flandre, Bruxelles-Capitale, DOM-TOM) à chaque
-- cycle (pas de sweep séparé comme pour DriiveMe), donc le défaut doit être la liste COMPLÈTE : tant que
-- Laurent n'a rien décoché dans les Réglages, rien ne change. Décocher une région dans l'app la retire
-- de ce tableau ; la synchro Hiflow (hiflow-sync.cjs) l'ignore alors à chaque cycle, sans affecter le
-- balayage des régions françaises ni le nettoyage régional (déjà limité aux régions dans REGION_DEPARTMENTS,
-- qui ne contient aucune des 4 régions étrangères).
alter table public.reglages add column if not exists hiflow_regions_etrangeres jsonb not null default '["DOM-TOM","Wallonie","Flandre","Bruxelles-Capitale"]'::jsonb;
alter table public.reglages drop constraint if exists reglages_hiflow_regions_etrangeres_valide;
-- Même technique que reglages_pays_actifs_valide (jsonb <@ liste autorisée) : vérifié
-- '["Wallonie"]' <@ liste → true, '["Wallonie","FR"]' <@ liste → false, '[]' <@ liste → true
-- (tableau vide = toutes les régions étrangères désactivées, choix valide de Laurent).
alter table public.reglages add constraint reglages_hiflow_regions_etrangeres_valide
  check (
    jsonb_typeof(hiflow_regions_etrangeres) = 'array'
    and hiflow_regions_etrangeres <@ '["DOM-TOM","Wallonie","Flandre","Bruxelles-Capitale"]'::jsonb
  );
