-- Decision journal (PROPUESTA_MEJORAS_2, P6): why each buy or sell was made, the horizon, what
-- would make you sell, and reviews at 3, 6 and 12 months. Covers the radar and Patrimonio.
create table if not exists public.decision_journal (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  decided_at date not null,
  scope text not null check (scope in ('radar', 'patrimonio')),
  action text not null check (action in ('compra', 'venta', 'mantener', 'otra')),
  symbol text not null,
  position_id uuid references public.positions(id) on delete set null,
  instrument_id uuid references public.pf_instruments(id) on delete set null,
  price numeric,
  currency text,
  thesis text not null default '',
  sell_if text not null default '',
  horizon_months integer check (horizon_months between 1 and 360),
  confidence integer check (confidence between 1 and 5)
);
create index if not exists decision_journal_decided on public.decision_journal (decided_at desc);

create table if not exists public.decision_reviews (
  id uuid primary key default gen_random_uuid(),
  journal_id uuid not null references public.decision_journal(id) on delete cascade,
  due_months integer not null check (due_months in (3, 6, 12)),
  reviewed_at date not null,
  outcome text not null check (outcome in ('acertada', 'fallida', 'pronto', 'no_aplica')),
  price numeric,
  note text not null default '',
  unique (journal_id, due_months)
);

alter table public.decision_journal enable row level security;
alter table public.decision_reviews enable row level security;
drop policy if exists decision_journal_all_allowed on public.decision_journal;
create policy decision_journal_all_allowed on public.decision_journal
  for all to authenticated using ((select private.is_allowed())) with check ((select private.is_allowed()));
drop policy if exists decision_reviews_all_allowed on public.decision_reviews;
create policy decision_reviews_all_allowed on public.decision_reviews
  for all to authenticated using ((select private.is_allowed())) with check ((select private.is_allowed()));
grant select, insert, update, delete on public.decision_journal, public.decision_reviews to authenticated;
comment on table public.decision_journal is 'Diario de decisiones (P6): tesis, horizonte y qué te haría vender.';
comment on table public.decision_reviews is 'Revisiones del diario a 3, 6 y 12 meses.';
