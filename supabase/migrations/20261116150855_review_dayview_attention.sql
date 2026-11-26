-- ADR-0016: devil's-advocate review of new signals, on-demand day view and attention log.
-- Additive only. None of these tables feeds a rule, the signal ledger or the backtest.
--   signal_reviews     LLM review of each new operable signal (informative, O4)
--   day_view_requests  «Calcular vista del día» button: at most one request per UTC day
--   day_view           cross section computed on demand with the last close (no signals)
--   attention_weekly   Wikipedia views and Finnhub headlines per member and week

create table if not exists public.signal_reviews (
  signal_id uuid not null references public.signals (id),
  prompt_version text not null,
  symbol text not null,
  as_of date not null,
  model text not null,
  accession_nos text[] not null default '{}',
  sources jsonb,
  review jsonb,
  error text,
  requests int not null default 0,
  prompt_tokens int,
  completion_tokens int,
  cost_usd numeric not null default 0,
  created_at timestamptz not null default now(),
  primary key (signal_id, prompt_version)
);
create index if not exists signal_reviews_symbol_created on public.signal_reviews (symbol, created_at desc);
alter table public.signal_reviews enable row level security;
drop policy if exists signal_reviews_read_allowed on public.signal_reviews;
create policy signal_reviews_read_allowed on public.signal_reviews
  for select to authenticated using ((select private.is_allowed()));
grant select on public.signal_reviews to authenticated;
comment on table public.signal_reviews is 'Revisión crítica («abogado del diablo») de cada señal operable nueva (ADR-0016). Informativa (O4): nunca cambia la señal.';

create table if not exists public.day_view_requests (
  id uuid primary key default gen_random_uuid(),
  requested_at timestamptz not null default now(),
  requested_by text,
  status text not null default 'pending' check (status in ('pending', 'running', 'done', 'failed')),
  started_at timestamptz,
  finished_at timestamptz,
  as_of date,
  message text
);
-- One request per UTC day; a failed one does not count, so it can be asked again.
create unique index if not exists day_view_requests_one_per_day
  on public.day_view_requests (((requested_at at time zone 'UTC')::date))
  where status <> 'failed';
alter table public.day_view_requests enable row level security;
drop policy if exists day_view_requests_read_allowed on public.day_view_requests;
create policy day_view_requests_read_allowed on public.day_view_requests
  for select to authenticated using ((select private.is_allowed()));
drop policy if exists day_view_requests_insert on public.day_view_requests;
create policy day_view_requests_insert on public.day_view_requests
  for insert to authenticated with check ((select private.is_allowed()) and status = 'pending');
grant select, insert on public.day_view_requests to authenticated;
comment on table public.day_view_requests is 'Peticiones de la vista del día desde la web (ADR-0016): como máximo una por día; las recoge una tarea de Windows del propietario.';

create table if not exists public.day_view (
  as_of date not null,
  symbol text not null,
  eligible boolean,
  conv_rank numeric,
  fund_rank numeric,
  mom_rank numeric,
  funnel jsonb,
  context jsonb,
  close numeric,
  request_id uuid references public.day_view_requests (id),
  computed_at timestamptz not null default now(),
  primary key (as_of, symbol)
);
alter table public.day_view enable row level security;
drop policy if exists day_view_read_allowed on public.day_view;
create policy day_view_read_allowed on public.day_view
  for select to authenticated using ((select private.is_allowed()));
grant select on public.day_view to authenticated;
comment on table public.day_view is 'Vista del día bajo demanda (ADR-0016): mismo cálculo que el semanal con el último cierre. NO genera señales.';

create table if not exists public.attention_weekly (
  as_of date not null,
  symbol text not null,
  wiki_article text,
  wiki_views_7d numeric,
  wiki_base_7d numeric,
  wiki_abnormal numeric,
  wiki_abnormal_pct numeric,
  news_7d int,
  news_capped boolean,
  news_pct numeric,
  primary key (as_of, symbol)
);
alter table public.attention_weekly enable row level security;
drop policy if exists attention_weekly_read_allowed on public.attention_weekly;
create policy attention_weekly_read_allowed on public.attention_weekly
  for select to authenticated using ((select private.is_allowed()));
grant select on public.attention_weekly to authenticated;
comment on table public.attention_weekly is 'Registro de atención (ADR-0016): visitas a Wikipedia y titulares de Finnhub por semana. Contexto para el IC en vivo; nunca regla sin ADR y backtest.';
