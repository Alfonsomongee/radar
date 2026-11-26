-- 8-K items of each filing ("2.02,9.01"): the web and the LLM show material events (officer
-- changes, non-reliance, acquisitions...). Additive: one nullable column, no data changed.
alter table public.filings add column if not exists items text;
comment on column public.filings.items is 'Comma-separated 8-K items from EDGAR submissions; null for periodic reports.';
