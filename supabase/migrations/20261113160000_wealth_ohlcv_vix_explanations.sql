-- Patrimonio P3 follow-up.
-- 1. pf_prices keeps open / high / low / volume when the source gives them (Yahoo crypto, Alpaca), so the
--    LIBRE rules that need them (d50_atr, chandelier_break, volume_climax, distribution_days, obv_divergence)
--    are computed instead of "sin dato". Existing rows stay null until the next full-range refresh.
alter table public.pf_prices
  add column open numeric,
  add column high numeric,
  add column low numeric,
  add column volume numeric;

-- 2. VIX as a pseudo-instrument (like EURUSD): the radar's macro_daily has no VIX series and the web cannot
--    write it, so «Actualizar precios» fetches ^VIX from Yahoo into pf_prices. Never held: no transactions.
insert into public.pf_instruments (kind, ticker, name, currency, price_source, analyzer_profile, price_symbol)
select 'efectivo', 'VIX', 'VIX (índice de volatilidad CBOE)', 'USD', 'yahoo', 'libre', '^VIX'
where not exists (select 1 from public.pf_instruments where ticker = 'VIX' and kind = 'efectivo');

-- 3. LLM explanations of an analysis (docs/ANALYZER.md §6). The analysis itself is immutable, so the
--    explanation is a separate insert-only row that points at it. The model only explains; it cannot change
--    the verdict (verdict_echo must match, otherwise the explanation is discarded and only the error is kept).
create table public.pf_analysis_explanations (
  id uuid primary key default gen_random_uuid(),
  analysis_id uuid not null references public.pf_analyses (id),
  model text not null,
  prompt_version text not null,
  report jsonb,
  facts jsonb not null,
  error text,
  requests int not null default 1,
  prompt_tokens int,
  completion_tokens int,
  cost_usd numeric not null default 0,
  created_at timestamptz not null default now(),
  created_by text
);
create index pf_analysis_explanations_analysis on public.pf_analysis_explanations (analysis_id, created_at desc);
create index pf_analysis_explanations_created on public.pf_analysis_explanations (created_at);

alter table public.pf_analysis_explanations enable row level security;
create policy pf_analysis_explanations_read on public.pf_analysis_explanations for select to authenticated using ((select private.is_allowed()));
create policy pf_analysis_explanations_insert on public.pf_analysis_explanations for insert to authenticated with check ((select private.is_allowed()));
grant select, insert on public.pf_analysis_explanations to authenticated;
