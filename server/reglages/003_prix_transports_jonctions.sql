begin;
create table public.prix_transports_jonctions (
 user_id uuid not null references auth.users(id) on delete cascade,
 first_platform text not null,
 first_external_id text not null,
 second_platform text not null,
 second_external_id text not null,
 signature text not null,
 billets jsonb not null default '{}'::jsonb,
 calcule_le timestamptz not null default now(),
 primary key (user_id,first_platform,first_external_id,second_platform,second_external_id),
 check (first_platform <> second_platform or first_external_id <> second_external_id),
 check (jsonb_typeof(billets) = 'object')
);
alter table public.prix_transports_jonctions enable row level security;
revoke all on public.prix_transports_jonctions from public, anon, authenticated;
grant select on public.prix_transports_jonctions to authenticated;
grant select,insert,update,delete on public.prix_transports_jonctions to service_role;
create policy jonctions_lecture_proprietaire on public.prix_transports_jonctions for select to authenticated using ((select auth.uid()) = user_id);
commit;
