-- Backtest trial log (VALIDATION §6): every run, failed ones too, insert-only. The number of
-- trials feeds the Deflated Sharpe Ratio (criterion A5) and the weekly returns feed the PBO.
create table if not exists public.backtest_trials (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  model text not null,
  period text not null check (period in ('development', 'validation', 'test')),
  start_date date not null,
  end_date date not null,
  params_hash text not null,
  params jsonb not null,
  code_sha text not null,
  status text not null check (status in ('ok', 'failed')),
  error text,
  sharpe_weekly numeric,
  weekly_returns jsonb,
  metrics jsonb
);
create index if not exists backtest_trials_period on public.backtest_trials (period, created_at);

create or replace function public.backtest_trials_immutable() returns trigger
  language plpgsql set search_path = '' as $$
begin
  raise exception 'backtest_trials is insert-only (hiding trials invalidates the protocol)';
end;
$$;
revoke execute on function public.backtest_trials_immutable() from public, anon, authenticated;
drop trigger if exists backtest_trials_no_change on public.backtest_trials;
create trigger backtest_trials_no_change before update or delete on public.backtest_trials
  for each row execute function public.backtest_trials_immutable();

alter table public.backtest_trials enable row level security;
drop policy if exists backtest_trials_read_allowed on public.backtest_trials;
create policy backtest_trials_read_allowed on public.backtest_trials
  for select to authenticated using ((select private.is_allowed()));
grant select on public.backtest_trials to authenticated;
comment on table public.backtest_trials is 'Registro de todas las ejecuciones del backtest (VALIDATION §6). Solo inserción.';
