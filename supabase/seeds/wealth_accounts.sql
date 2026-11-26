-- Wealth module example seed: template accounts and sample instruments.
-- Adjust entities, instruments, and price symbols to match your own setup before running.
-- Idempotent: safe to run again.

insert into public.pf_accounts (entity, name, kind, currency, bucket, status, notes) values
  ('Broker Fondos (Ejemplo)', 'Fondos', 'broker', 'EUR', 'largo', 'active', 'ejemplo de cuenta de fondos indexados'),
  ('Broker Valores (Ejemplo)', 'Valores', 'broker', 'EUR', 'medio', 'active', 'ejemplo de bróker de acciones y ETF'),
  ('Banco Remunerado (Ejemplo)', 'Efectivo remunerado', 'banco', 'EUR', 'vida', 'active', 'ejemplo de cuenta remunerada en EUR'),
  ('Exchange Cripto (Ejemplo)', 'Cripto', 'exchange', 'EUR', 'medio', 'active', null),
  ('Wallet Autocustodia (Ejemplo)', 'BTC', 'wallet', 'EUR', 'largo', 'active', 'ejemplo de autocustodia')
on conflict (entity, name) do nothing;

insert into public.pf_instruments (kind, isin, ticker, coingecko_id, name, currency, price_source, analyzer_profile, sp500) values
  ('efectivo', null, 'EUR', null, 'Euro', 'EUR', 'none', 'libre', false),
  ('fondo', 'XX0000000001', null, null, 'Global Developed Index Fund (Ejemplo)', 'EUR', 'manual', 'nucleo', false),
  ('fondo', 'XX0000000002', null, null, 'Emerging Markets Index Fund (Ejemplo)', 'EUR', 'manual', 'nucleo', false),
  ('fondo', 'XX0000000003', null, null, 'Global Small-Cap Index Fund (Ejemplo)', 'EUR', 'manual', 'nucleo', false),
  ('accion', 'US67066G1040', 'NVDA', null, 'NVIDIA Corp', 'USD', 'alpaca', 'libre', true),
  ('cripto', null, 'BTC', 'bitcoin', 'Bitcoin', 'EUR', 'yahoo', 'libre', false),
  ('cripto', null, 'ETH', 'ethereum', 'Ethereum', 'EUR', 'yahoo', 'libre', false)
on conflict do nothing;

-- EURUSD pseudo-instrument (ECB reference rate, USD per EUR) used to convert USD prices:
insert into public.pf_instruments (kind, ticker, name, currency, price_source, analyzer_profile, price_symbol)
select 'efectivo', 'EURUSD', 'EURUSD (USD por EUR, BCE)', 'USD', 'none', 'libre', 'ECB:EURUSD'
where not exists (select 1 from public.pf_instruments where kind = 'efectivo' and ticker = 'EURUSD');
