-- Phase 5 (ROADMAP): signal ledger, weekly cross-section, regime, earnings calendar and
-- settings (SPEC §5). RLS on every table: read for the allow-listed user; the pipeline
-- writes with the service role. settings is also writable by the allow-listed user
-- (web /ajustes, Phase 6).

create table if not exists public.signals (
  id uuid primary key,                      -- uuid5(strategy_version|as_of|symbol): idempotent
  run_id uuid references public.runs (id),
  symbol text not null,
  strategy_version text not null,
  as_of date not null,
  regime_state text not null,
  regime jsonb not null,                    -- R1, Breadth200, VIXratio5
  conditions jsonb not null,                -- every G, C, P and V rule with value and result
  vetoes jsonb not null,
  blocked_by text,                          -- null = actionable; otherwise shadow (regime, M5-M9, V2)
  score numeric,
  score_breakdown jsonb not null,           -- raw and z of F1-F14, blocks, ranks, Beneish
  sector text,
  trigger_price numeric not null,
  limit_price numeric not null,
  stop0 numeric not null,
  r_usd numeric not null,
  atr numeric not null,
  eurusd numeric,
  theo_shares int,
  valid_until date not null,
  code_sha text,
  created_at timestamptz not null default now(),
  unique (strategy_version, as_of, symbol)
);
create index if not exists signals_symbol_idx on public.signals (symbol);
create index if not exists signals_as_of_idx on public.signals (as_of);

create table if not exists public.signal_events (
  id uuid primary key,                      -- uuid5(signal_id|type|day): idempotent
  signal_id uuid not null references public.signals (id),
  ts timestamptz not null,
  type text not null check (type in (
    'TRIGGERED','INVALIDATED','EXPIRED','GAPPED_OVER','BE','STOP_RAISED','STOPPED',
    'EARNINGS_REDUCE','FUND_EXIT','CONVICTION_EXIT','TREND_EXIT','TIME_EXIT','CLOSED',
    'DISCRETIONARY')),
  price numeric,
  detail jsonb
);
create index if not exists signal_events_signal_idx on public.signal_events (signal_id, ts);

create table if not exists public.signal_outcomes (
  signal_id uuid not null references public.signals (id),
  horizon int not null,
  ret_usd numeric, ret_eur numeric,
  spy_ret_usd numeric, spy_ret_eur numeric,
  sector_ret_usd numeric,
  mfe_r numeric, mae_r numeric,
  computed_at timestamptz not null default now(),
  primary key (signal_id, horizon)
);

create table if not exists public.watchlist (
  run_id uuid not null references public.runs (id),
  as_of date not null,
  symbol text not null,
  conv_rank numeric,
  missing_rules text[] not null,
  distance jsonb not null,
  primary key (run_id, symbol)
);
create index if not exists watchlist_as_of_idx on public.watchlist (as_of);

create table if not exists public.scores_weekly (
  as_of date not null,
  symbol text not null,
  raw jsonb,
  z jsonb,
  conviction numeric, fundamental numeric,
  conv_rank numeric, fund_rank numeric, mom_rank numeric,
  eligible boolean not null,
  eligibility jsonb,
  primary key (as_of, symbol)
);

create table if not exists public.regime (
  as_of date primary key,
  spy_close numeric, spy_sma200 numeric,
  breadth numeric, vix_ratio numeric,
  state text not null
);

create table if not exists public.earnings_calendar (
  symbol text not null,
  date date not null,
  time text,
  source text,
  fetched_at timestamptz not null default now(),
  primary key (symbol, date)
);

create table if not exists public.settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- Immutability (CLAUDE.md rule 5, SPEC §5): no UPDATE/DELETE on signals or their events,
-- not even with the service role. An explicit migration may disable the trigger.
create or replace function private.forbid_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'immutable table %: % not allowed', tg_table_name, tg_op;
end;
$$;

drop trigger if exists signals_immutable on public.signals;
create trigger signals_immutable before update or delete on public.signals
  for each row execute function private.forbid_mutation();
drop trigger if exists signal_events_immutable on public.signal_events;
create trigger signal_events_immutable before update or delete on public.signal_events
  for each row execute function private.forbid_mutation();

do $$
declare t text;
begin
  foreach t in array array['signals','signal_events','signal_outcomes','watchlist',
                           'scores_weekly','regime','earnings_calendar','settings']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_read_allowed', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using ((select private.is_allowed()))',
      t || '_read_allowed', t);
  end loop;
end $$;

drop policy if exists settings_write_allowed on public.settings;
create policy settings_write_allowed on public.settings for all to authenticated
  using ((select private.is_allowed())) with check ((select private.is_allowed()));
