-- ADR-0015: weekly context that never enters a rule. Additive only.
--   scores_weekly.funnel   first layer that stops each member (G/C/P/V, or S) and its failed rules
--   scores_weekly.context  MAX, nearness to the 52-week high, SUE, short interest (with deciles)
--   short_interest         FINRA consolidated short interest, twice a month (R8)
--   forensic_flags         EDGAR full-text hits of fixed negative-conclusion phrases (R9)

alter table public.scores_weekly add column if not exists funnel jsonb;
alter table public.scores_weekly add column if not exists context jsonb;
comment on column public.scores_weekly.funnel is 'Embudo (ADR-0015): {stage: G|C|P|V|S, failed: [reglas], values: {regla: valor}}. Contexto.';
comment on column public.scores_weekly.context is 'Contexto de la literatura (ADR-0015): max21, near_high52, sue, si_pct, days_to_cover, percentiles y avisos (lottery, crowded_short). Nunca regla.';

create table if not exists public.short_interest (
  symbol text not null,
  settlement_date date not null,
  short_qty numeric not null,
  avg_daily_volume numeric,
  days_to_cover numeric,
  primary key (symbol, settlement_date)
);
alter table public.short_interest enable row level security;
drop policy if exists short_interest_read_allowed on public.short_interest;
create policy short_interest_read_allowed on public.short_interest
  for select to authenticated using ((select private.is_allowed()));
grant select on public.short_interest to authenticated;
comment on table public.short_interest is 'Posiciones cortas de FINRA (consolidatedShortInterest), quincenales. Contexto de riesgo (R8, ADR-0015), nunca regla.';

create table if not exists public.forensic_flags (
  symbol text not null,
  cik text not null,
  kind text not null check (kind in ('material_weakness', 'going_concern', 'non_reliance')),
  phrase text not null,
  accession_no text not null,
  document text not null,
  form text,
  file_date date,
  primary key (symbol, kind, accession_no, document)
);
create index if not exists forensic_flags_symbol_date on public.forensic_flags (symbol, file_date desc);
alter table public.forensic_flags enable row level security;
drop policy if exists forensic_flags_read_allowed on public.forensic_flags;
create policy forensic_flags_read_allowed on public.forensic_flags
  for select to authenticated using ((select private.is_allowed()));
grant select on public.forensic_flags to authenticated;
comment on table public.forensic_flags is 'Alarmas forenses de EDGAR (búsqueda de texto completo, frases fijas de conclusión negativa). Contexto (R9, ADR-0015), nunca regla.';
