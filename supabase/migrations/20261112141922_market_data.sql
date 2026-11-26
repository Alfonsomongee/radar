-- Phase 1 (ROADMAP): reference and market data tables (SPEC §5).
-- RLS on every table. Applied with the Supabase MCP; is_allowed() moves to the
-- non-exposed schema "private" in the next migration. Read access only for the allow-listed authenticated user
-- (SPEC §5); the pipeline writes with the service role, which bypasses RLS.

-- Allow-list: the e-mail lives in this table (written with the service role), never in
-- the migration. Nobody can read it through the API (RLS on, no policy).
create table if not exists public.app_allowlist (
  email text primary key
);
alter table public.app_allowlist enable row level security;

create or replace function public.is_allowed()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.app_allowlist a
    where lower(a.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;
revoke all on function public.is_allowed() from public;
grant execute on function public.is_allowed() to authenticated;

create table if not exists public.tickers (
  symbol text primary key,
  cik text,
  name text,
  gics_sector text,
  gics_industry text,
  share_class_group text,
  is_eligible boolean,
  updated_at timestamptz not null default now()
);

create table if not exists public.constituents_history (
  symbol text not null,
  start_date date not null,
  end_date date,
  cik text,
  primary key (symbol, start_date)
);

create table if not exists public.prices_daily (
  symbol text not null,
  date date not null,
  open numeric,
  high numeric,
  low numeric,
  close numeric,
  close_tr numeric,
  volume bigint,
  primary key (symbol, date)
);
create index if not exists prices_daily_date_idx on public.prices_daily (date);

create table if not exists public.fx_daily (
  date date primary key,
  eurusd numeric not null
);

create table if not exists public.runs (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  as_of date,
  strategy_version text,
  code_sha text,
  status text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  sources jsonb,
  dq_report jsonb
);

do $$
declare t text;
begin
  foreach t in array array['tickers','constituents_history','prices_daily','fx_daily','runs']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using ((select public.is_allowed()))',
      t || '_read_allowed', t);
  end loop;
end $$;
