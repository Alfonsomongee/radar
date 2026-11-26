-- Asset metrics of the wealth module (docs/METRICAS_ACTIVOS.md, P4). Context for the page and the LLM
-- explanation only: no analyzer rule reads them. One value per (scope, metric, date):
--   scope = pf_instruments.id (as text) for per-asset metrics, or 'mercado' for market-wide ones.
-- Sources: «Actualizar métricas» (Coin Metrics community, alternative.me) and a manual monthly form
-- for the funds (source = 'manual'). Upsert, so pressing the button twice on the same day is harmless.
create table public.pf_metrics (
  id bigserial primary key,
  scope text not null,
  metric text not null,
  date date not null,
  value numeric,
  text_value text,
  source text not null,
  fetched_at timestamptz not null default now(),
  unique (scope, metric, date)
);
create index pf_metrics_scope on public.pf_metrics (scope, metric, date desc);

alter table public.pf_metrics enable row level security;
create policy pf_metrics_read on public.pf_metrics for select to authenticated using ((select private.is_allowed()));
create policy pf_metrics_insert on public.pf_metrics for insert to authenticated with check ((select private.is_allowed()));
create policy pf_metrics_update on public.pf_metrics for update to authenticated using ((select private.is_allowed())) with check ((select private.is_allowed()));
create policy pf_metrics_delete on public.pf_metrics for delete to authenticated using ((select private.is_allowed()));
grant select, insert, update, delete on public.pf_metrics to authenticated;
grant usage, select on sequence public.pf_metrics_id_seq to authenticated;
