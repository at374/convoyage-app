-- Hiflow : horaires hebdomadaires d'ouverture des adresses de départ et d'arrivée.
-- La colonne est partagée avec DriiveMe ; IF NOT EXISTS rend cette migration sûre
-- si server/driiveme-sync-deploy/005_horaires.sql a déjà été exécutée.
alter table public.missions add column if not exists horaires jsonb;
