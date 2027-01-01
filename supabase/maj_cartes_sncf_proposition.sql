-- Proposition de migration, non appliquée.
begin;
alter table public.reglages add column if not exists cartes_sncf jsonb;
alter table public.reglages add constraint reglages_cartes_sncf_array_check
 check (cartes_sncf is null or jsonb_typeof(cartes_sncf) = 'array');
-- NULL signifie ancien réglage; [] signifie aucune carte sélectionnée.
-- Les politiques RLS existantes restent inchangées.
comment on column public.reglages.cartes_sncf is
 'Cartes individuelles: code, validFrom, validUntil, enabled. NULL: utiliser carte_sncf historique.';
commit;
