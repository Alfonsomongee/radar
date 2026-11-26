-- Published point-in-time fundamentals for the web (/ticker, 10-year table): the last
-- 10 fiscal years and the TTM of each member as known at the latest weekly run.
-- Written by the pipeline (service role); read only by the allowed user.
create table if not exists public.fundamentals_annual (
  symbol text not null,
  period_end date not null,
  fiscal_period text not null check (fiscal_period in ('FY', 'TTM')),
  as_of date not null,
  data jsonb not null,
  primary key (symbol, period_end, fiscal_period)
);
alter table public.fundamentals_annual enable row level security;
drop policy if exists fundamentals_annual_read_allowed on public.fundamentals_annual;
create policy fundamentals_annual_read_allowed on public.fundamentals_annual
  for select to authenticated using ((select private.is_allowed()));
grant select on public.fundamentals_annual to authenticated;
