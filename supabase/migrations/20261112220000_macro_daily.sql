-- FRED series for /regimen (V1, informative): 10y-2y curve, high-yield spread, VIX.
create table if not exists public.macro_daily (
  series text not null,
  date date not null,
  value numeric not null,
  primary key (series, date)
);
alter table public.macro_daily enable row level security;
drop policy if exists macro_daily_read_allowed on public.macro_daily;
create policy macro_daily_read_allowed on public.macro_daily
  for select to authenticated using ((select private.is_allowed()));
grant select on public.macro_daily to authenticated;
