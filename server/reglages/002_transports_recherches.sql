-- Transports déjà recherchés, privés à chaque convoyeur (appliqué le 26/12/2026).
create table if not exists public.transports_recherches (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  cle text not null check (length(cle) <= 500),
  donnees jsonb not null check (pg_column_size(donnees) <= 600000),
  updated_at timestamptz not null default now(),
  primary key (user_id, cle)
);
alter table public.transports_recherches enable row level security;
create policy transports_proprietaire on public.transports_recherches for all to authenticated
  using (user_id = auth.uid() and abonnement_valide()) with check (user_id = auth.uid() and abonnement_valide());
revoke all on public.transports_recherches from anon;
grant select, insert, update, delete on public.transports_recherches to authenticated;
-- effacer_mes_donnees() efface aussi cette table.
