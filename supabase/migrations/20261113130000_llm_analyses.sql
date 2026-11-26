-- On-demand integral analyses (button on /ticker). Written from the web with the user's session (RLS:
-- allowlisted user only). Insert-only: no UPDATE/DELETE grants. `facts` keeps exactly what the model saw.
create table public.llm_analyses (
  id uuid primary key default gen_random_uuid(),
  symbol text not null,
  as_of date not null,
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
create index llm_analyses_symbol_created on public.llm_analyses (symbol, created_at desc);
create index llm_analyses_created on public.llm_analyses (created_at);

alter table public.llm_analyses enable row level security;
create policy llm_analyses_read on public.llm_analyses for select to authenticated using ((select private.is_allowed()));
create policy llm_analyses_insert on public.llm_analyses for insert to authenticated with check ((select private.is_allowed()));
grant select, insert on public.llm_analyses to authenticated;
