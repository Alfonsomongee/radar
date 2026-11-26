-- Wealth P1: add optional price_symbol column and Yahoo Finance as a supported price_source.
alter table public.pf_instruments add column price_symbol text;
alter table public.pf_instruments drop constraint pf_instruments_price_source_check;
alter table public.pf_instruments add constraint pf_instruments_price_source_check
  check (price_source in ('alpaca', 'coingecko', 'yahoo', 'nav_gestora', 'manual', 'none'));

update public.pf_instruments set price_symbol = 'NVDA' where isin = 'US67066G1040';
