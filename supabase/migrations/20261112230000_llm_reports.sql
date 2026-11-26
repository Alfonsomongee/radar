-- LLM analyst reports (SPEC §5 and §7, V1). Written by the pipeline with the service role;
-- the web only reads. A row with `error` and no `report` means "análisis no disponible";
-- the next run retries it. `requests` feeds the daily cap (LLM_MAX_REQUESTS_PER_DAY).

create table public.llm_reports (
  cache_key text primary key,
  symbol text not null,
  accession_nos text[] not null,
  model text not null,
  prompt_version text not null,
  report jsonb,
  error text,
  requests int not null default 0,
  prompt_tokens int,
  completion_tokens int,
  cost_usd numeric not null default 0,
  created_at timestamptz not null default now()
);

create index llm_reports_symbol_created on public.llm_reports (symbol, created_at desc);

alter table public.llm_reports enable row level security;

create policy llm_reports_read_allowed on public.llm_reports
  for select to authenticated using ((select private.is_allowed()));

grant select on public.llm_reports to authenticated;
