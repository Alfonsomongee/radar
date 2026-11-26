-- Daily Fama-French 5 factors + momentum (Kenneth R. French Data Library), decimals. Context for
-- the web (factor exposure), never a rule. region: 'us' or 'developed'.
create table if not exists public.factors_daily (
  region text not null check (region in ('us', 'developed')),
  date date not null,
  mkt_rf numeric,
  smb numeric,
  hml numeric,
  rmw numeric,
  cma numeric,
  mom numeric,
  rf numeric,
  primary key (region, date)
);
alter table public.factors_daily enable row level security;
drop policy if exists factors_daily_read_allowed on public.factors_daily;
create policy factors_daily_read_allowed on public.factors_daily
  for select to authenticated using ((select private.is_allowed()));
grant select on public.factors_daily to authenticated;
comment on table public.factors_daily is 'Fama-French 5 factores + momentum diarios (biblioteca de Kenneth French). Contexto, nunca regla.';
