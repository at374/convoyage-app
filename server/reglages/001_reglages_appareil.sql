-- Appliqué le 26/12/2026 sur le projet Supabase. Accès limité au convoyeur par la politique reglages_proprietaire.
alter table public.reglages add column if not exists reglages_appareil jsonb;
