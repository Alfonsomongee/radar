-- Real portfolio, written by the allowed user from the web (SPEC §5, §6 /cartera).
-- The pipeline only reads these tables (service role). RLS: read and write only for
-- the user in app_allowlist (private.is_allowed()).

create table if not exists public.positions (
  id uuid primary key default gen_random_uuid(),
  signal_id uuid null references public.signals(id),
  symbol text not null,
  opened_at date not null,
  status text not null default 'open' check (status in ('open', 'closed')),
  stop_current numeric null check (stop_current is null or stop_current > 0),
  notes text null,
  created_at timestamptz not null default now()
);
create index if not exists positions_status_idx on public.positions (status);
create index if not exists positions_signal_idx on public.positions (signal_id);

create table if not exists public.fills (
  id uuid primary key default gen_random_uuid(),
  position_id uuid not null references public.positions(id) on delete cascade,
  ts timestamptz not null,
  side text not null check (side in ('buy', 'sell')),
  qty numeric not null check (qty > 0),
  price numeric not null check (price > 0),
  fees numeric not null default 0 check (fees >= 0),
  eurusd numeric not null check (eurusd > 0),
  created_at timestamptz not null default now()
);
create index if not exists fills_position_idx on public.fills (position_id);

alter table public.positions enable row level security;
alter table public.fills enable row level security;

do $$
declare t text;
begin
  foreach t in array array['positions', 'fills'] loop
    execute format('drop policy if exists %I on public.%I', t || '_all_allowed', t);
    execute format(
      'create policy %I on public.%I for all to authenticated '
      'using ((select private.is_allowed())) with check ((select private.is_allowed()))',
      t || '_all_allowed', t);
  end loop;
end $$;

grant select, insert, update, delete on public.positions, public.fills to authenticated;
