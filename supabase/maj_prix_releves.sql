-- Prix SNCF relevés à la main par les convoyeurs, partagés sans montrer qui les a saisis.
create table if not exists public.prix_releves (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  de_cle text not null check (char_length(de_cle) between 2 and 120),
  vers_cle text not null check (char_length(vers_cle) between 2 and 120),
  date_voyage date not null,
  heure text not null check (heure ~ '^[0-2][0-9]:[0-5][0-9]$'),
  carte text not null check (carte in ('aucune','avantage_jeune','avantage_adulte','avantage_senior','illico_liberte','illico_liberte_jeunes','illico_solidaire','illico_mobilite','liberte')),
  prix numeric(7,2) not null check (prix > 0 and prix < 1000),
  releve_le timestamptz not null default now(),
  unique (user_id, de_cle, vers_cle, date_voyage, heure, carte)
);
create index if not exists prix_releves_trajet on public.prix_releves (de_cle, vers_cle, releve_le desc);
alter table public.prix_releves enable row level security;
revoke all on public.prix_releves from anon;
drop policy if exists prix_releves_siens on public.prix_releves;
create policy prix_releves_siens on public.prix_releves for all to authenticated
  using (user_id = (select auth.uid()) and (select public.abonnement_valide()))
  with check (user_id = (select auth.uid()) and (select public.abonnement_valide()));

-- Lecture partagée : ne renvoie jamais l'identité, seulement « c'est le mien » ou non.
create or replace function public.prix_releves_lire(p_de text, p_vers text, p_carte text)
returns table (date_voyage date, heure text, carte text, prix numeric, releve_le timestamptz, mien boolean)
language sql security definer set search_path = '' as $$
  select r.date_voyage, r.heure, r.carte, r.prix, r.releve_le, r.user_id = auth.uid()
  from public.prix_releves r
  where public.abonnement_valide() and r.de_cle = p_de and r.vers_cle = p_vers
    and r.carte in ('aucune', p_carte) and r.releve_le > now() - interval '12 months'
  order by r.releve_le desc limit 4
$$;
revoke all on function public.prix_releves_lire(text, text, text) from public, anon;
grant execute on function public.prix_releves_lire(text, text, text) to authenticated;
