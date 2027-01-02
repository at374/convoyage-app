-- NULL conserve le comportement de la carte historique ; [] signifie aucune carte active.
alter table public.reglages add column if not exists cartes_sncf jsonb;
comment on column public.reglages.cartes_sncf is 'Cartes SNCF individuelles : tableau JSON de codes et périodes de validité ; NULL = carte_sncf historique.';
