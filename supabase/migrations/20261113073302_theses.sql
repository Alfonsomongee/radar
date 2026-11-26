-- Thesis and invalidators per open position (SPEC §5, V1). Written by the allowed user from
-- the web; the daily job only reads it (service role) to remind the invalidators when a
-- position has earnings coming up.

create table if not exists public.theses (
  position_id uuid primary key references public.positions(id) on delete cascade,
  thesis text not null default '',
  invalidators text[] not null default '{}',
  updated_at timestamptz not null default now()
);

alter table public.theses enable row level security;

drop policy if exists theses_all_allowed on public.theses;
create policy theses_all_allowed on public.theses
  for all to authenticated
  using ((select private.is_allowed())) with check ((select private.is_allowed()));

grant select, insert, update, delete on public.theses to authenticated;
