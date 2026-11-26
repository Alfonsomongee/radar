-- Analyzer results (Patrimonio P3, docs/ANALYZER.md §7). One row per analysis of a position, written from the
-- web with the user's session (RLS: allowlisted user only). IMMUTABLE like `signals`: no UPDATE/DELETE, so the
-- later measurement (4/13/26 weeks, sell episodes) always reads exactly what the engine said at the time.
create table public.pf_analyses (
  id uuid primary key default gen_random_uuid(),
  instrument_id uuid not null references public.pf_instruments (id),
  as_of date not null,                       -- date of the latest price used (point in time)
  profile text not null check (profile in ('nucleo', 'radar', 'libre')),
  verdict text not null,
  score numeric,                             -- LIBRE 0-100; null for the other profiles
  rules_version text not null,               -- e.g. analyzer-v1
  detail jsonb not null,                     -- rules with value / threshold / points, "sin dato", data dates, why
  created_at timestamptz not null default now(),
  created_by text
);
create index pf_analyses_instrument_created on public.pf_analyses (instrument_id, created_at desc);

create function public.pf_analyses_immutable() returns trigger language plpgsql as $$
begin
  raise exception 'pf_analyses is insert-only (analyzer results are immutable)';
end;
$$;
create trigger pf_analyses_no_change before update or delete on public.pf_analyses
  for each row execute function public.pf_analyses_immutable();

alter table public.pf_analyses enable row level security;
create policy pf_analyses_read on public.pf_analyses for select to authenticated using ((select private.is_allowed()));
create policy pf_analyses_insert on public.pf_analyses for insert to authenticated with check ((select private.is_allowed()));
grant select, insert on public.pf_analyses to authenticated;
