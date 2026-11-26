-- Phase 2 (SPEC §5): point-in-time fundamentals published by the weekly run.
-- Written by the pipeline (service role); read only by the allowed user.

-- Filing index: periodic reports (10-K/10-Q and amendments) and earnings 8-Ks (Item 2.02)
-- of the last 3 years. Keyed by (accession, symbol): dual-class shares (GOOGL/GOOG) share
-- one CIK and therefore the same accession numbers.
create table if not exists public.filings (
  accession_no text not null,
  symbol text not null,
  form text not null,
  period_end date,
  filed_at date,
  accepted_at timestamptz not null,
  url text not null,
  primary key (accession_no, symbol)
);
create index if not exists filings_symbol_accepted on public.filings (symbol, accepted_at desc);

-- Canonical quarterly values as known at each weekly run: flows of the quarter (Q4 and YTD
-- differences marked in data.derived) and the balance at its end. A restatement arrives with
-- a later accepted_at and adds a row; the original stays (point in time).
create table if not exists public.fundamentals (
  symbol text not null,
  period_end date not null,
  fiscal_year int,
  fiscal_period text not null check (fiscal_period in ('Q', 'FY')),
  accepted_at timestamptz not null,
  source text not null,
  data jsonb not null,
  primary key (symbol, period_end, fiscal_period, accepted_at)
);

-- Raw metrics F1-F14 of every member at t with the eligibility detail (G1-G7) and dq flags.
create table if not exists public.metrics_snapshot (
  symbol text not null,
  as_of date not null,
  metrics jsonb not null,
  quality_status text not null check (quality_status in ('eligible', 'excluded', 'no_data')),
  quality_detail jsonb not null,
  primary key (symbol, as_of)
);
create index if not exists metrics_snapshot_as_of on public.metrics_snapshot (as_of);

do $$
declare t text;
begin
  foreach t in array array['filings', 'fundamentals', 'metrics_snapshot'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_read_allowed', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select private.is_allowed()))',
      t || '_read_allowed', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
