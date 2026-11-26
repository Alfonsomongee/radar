-- Patrimonio P3 close.
-- 1. pf_analysis_explanations is insert-only, like pf_analyses (same trigger function).
create trigger pf_analysis_explanations_no_change before update or delete on public.pf_analysis_explanations
  for each row execute function public.pf_analyses_immutable();

-- 2. SPY as the benchmark of the verdict measurement (analyzer tracking.benchmark = SPY_EUR, PROVISIONAL).
--    A pseudo-instrument like EURUSD and VIX: never held, priced from Yahoo by «Actualizar precios»,
--    converted to EUR with the ECB rate when the measurement is computed.
insert into public.pf_instruments (kind, ticker, name, currency, price_source, analyzer_profile, price_symbol)
select 'efectivo', 'SPY', 'SPY (benchmark de la medición, USD)', 'USD', 'yahoo', 'libre', 'SPY'
where not exists (select 1 from public.pf_instruments where ticker = 'SPY' and kind = 'efectivo');
