-- À exécuter dans Supabase SQL Editor avant de déployer la nouvelle version DriiveMe (pause progressive).
-- `public.sources_etat` existe déjà (table partagée par toutes les plateformes, dont la colonne
-- `prochain_essai` n'était encore utilisée par aucun code versionné) ; on ajoute seulement le compteur
-- d'échecs consécutifs nécessaire pour calculer une pause qui s'allonge progressivement plutôt que fixe.
alter table public.sources_etat add column if not exists echecs_consecutifs integer not null default 0;
