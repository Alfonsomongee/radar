-- In-app automated alert rules and messages for technical/quantitative buy signals.
-- Additive only: independent of the S&P 500 weekly strategy ledger (`signals` / `signal_events`).
-- RLS: single allowlisted user via `private.is_allowed()`; automated workers write via `service_role`.

create table if not exists public.alert_rules (
  id                uuid primary key default gen_random_uuid(),
  slug              text unique,
  symbol            text not null,
  name              text not null,
  description       text not null default '',
  profile           text not null check (profile in ('spot_dca', 'swing_tactico', 'regimen', 'riesgo')),
  timeframe         text not null check (timeframe in ('1D', '1W', '1M', 'intraday')),
  evaluation_mode   text not null default 'candle_close' check (evaluation_mode in ('candle_close', 'intraday')),
  condition_tree    jsonb not null,
  severity          text not null check (severity in ('info', 'opportunity', 'high_conviction', 'risk_warning')),
  cooldown_hours    int not null default 24 check (cooldown_hours >= 0),
  one_shot          boolean not null default false,
  enabled           boolean not null default true,
  snoozed_until     timestamptz,
  last_triggered_at timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint alert_rules_intraday_mode check (timeframe <> 'intraday' or evaluation_mode = 'intraday')
);

create index if not exists alert_rules_active_idx
  on public.alert_rules (evaluation_mode, timeframe, symbol)
  where enabled = true;

create or replace function public.alert_rules_set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

revoke execute on function public.alert_rules_set_updated_at() from public, anon, authenticated;

drop trigger if exists trg_alert_rules_updated_at on public.alert_rules;
create trigger trg_alert_rules_updated_at
  before update on public.alert_rules
  for each row execute function public.alert_rules_set_updated_at();

alter table public.alert_rules enable row level security;
revoke all on public.alert_rules from anon;
drop policy if exists alert_rules_all_allowed on public.alert_rules;
create policy alert_rules_all_allowed on public.alert_rules
  for all to authenticated
  using ((select private.is_allowed()))
  with check ((select private.is_allowed()));
grant select, insert, update, delete on public.alert_rules to authenticated;

comment on table public.alert_rules is 'Reglas declarativas de alertas de precio y fenómenos técnicos/cuantitativos (independientes del ledger semanal de S&P 500).';

create table if not exists public.alert_messages (
  id                uuid primary key default gen_random_uuid(),
  rule_id           uuid not null references public.alert_rules (id) on delete cascade,
  symbol            text not null,
  timeframe         text not null check (timeframe in ('1D', '1W', '1M', 'intraday')),
  candle_time       timestamptz not null,
  status            text not null default 'unread' check (status in ('unread', 'read', 'dismissed', 'snoozed')),
  is_provisional    boolean not null default false,
  title             text not null,
  summary           text not null,
  metrics_snapshot  jsonb not null default '{}'::jsonb,
  target_url        text not null,
  created_at        timestamptz not null default now()
);

-- Strict idempotency: repeated worker runs over the same candle never create duplicate messages.
create unique index if not exists alert_messages_idempotency_idx
  on public.alert_messages (rule_id, symbol, timeframe, candle_time);

create index if not exists alert_messages_inbox_idx
  on public.alert_messages (status, created_at desc);

create index if not exists alert_messages_rule_created_idx
  on public.alert_messages (rule_id, created_at desc);

alter table public.alert_messages enable row level security;
revoke all on public.alert_messages from anon;
drop policy if exists alert_messages_all_allowed on public.alert_messages;
create policy alert_messages_all_allowed on public.alert_messages
  for all to authenticated
  using ((select private.is_allowed()))
  with check ((select private.is_allowed()));
grant select, insert, update, delete on public.alert_messages to authenticated;

comment on table public.alert_messages is 'Mensajes in-app generados por el motor de alertas con idempotencia por (rule_id, symbol, timeframe, candle_time).';
