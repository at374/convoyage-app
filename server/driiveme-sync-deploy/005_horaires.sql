-- À exécuter dans Supabase SQL Editor avant de déployer la version DriiveMe qui capture les horaires
-- hebdomadaires d'ouverture départ/arrivée (lus sur la fiche détail, rubrique « Disponibilité »), utiles
-- pour savoir précisément quand se présenter sur les missions DriiveMe réparties sur plusieurs jours.
alter table public.missions add column if not exists horaires jsonb;
