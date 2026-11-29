-- À exécuter dans Supabase SQL Editor avant de déployer la nouvelle version DriiveMe (session persistante).
-- Une ligne par utilisateur/plateforme : garde les cookies de connexion (Playwright storageState) d'un appel
-- Cloud Run à l'autre, pour ne plus avoir à se reconnecter à chaque passage (~toutes les 5 min, 24h/24) —
-- c'est cette reconnexion incessante qui a fini par faire bloquer le compte par l'anti-robot de DriiveMe
-- (Cloudflare, HTTP 429 « trop de lectures », 29/11/2026).
create table if not exists public.plateforme_sessions (
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null,
  state jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, platform)
);

alter table public.plateforme_sessions enable row level security;
-- Aucun accès client : ces cookies de session ne doivent jamais être lisibles depuis l'app ou un token
-- utilisateur — seules les fonctions serveur avec service_role (ce robot Cloud Run) les lisent/écrivent.
revoke all on public.plateforme_sessions from anon, authenticated;
grant all on public.plateforme_sessions to service_role;
