-- Proposition de migration, non appliquée.
begin;
alter table public.reglages add column if not exists cartes_sncf jsonb;
do $migration$
begin
 if not exists (select 1 from pg_constraint where conrelid = 'public.reglages'::regclass and conname = 'reglages_cartes_sncf_array_check') then
  alter table public.reglages add constraint reglages_cartes_sncf_array_check
   check (cartes_sncf is null or jsonb_typeof(cartes_sncf) = 'array');
 end if;
end;
$migration$;
-- NULL signifie ancien réglage; [] signifie aucune carte sélectionnée.
-- Les politiques RLS existantes restent inchangées.
comment on column public.reglages.cartes_sncf is
 'Cartes individuelles: code, validFrom, validUntil, enabled. NULL: utiliser carte_sncf historique.';
commit;
