-- Initial functional seed for BTCUSDT buy-decision & risk alerts.
-- Idempotent via `slug`: safe to re-run without duplicating rules.

insert into public.alert_rules (
  slug, symbol, name, description, profile, timeframe, evaluation_mode,
  condition_tree, severity, cooldown_hours, one_shot, enabled
)
values
  (
    'btcusdt-dca-tramo-1',
    'BTCUSDT',
    'DCA Tramo 1 — Soporte estructural',
    'Confluencia AVWAP 1W/1D −2σ y VAH histórico 1M (48.600–50.900 $).',
    'spot_dca',
    'intraday',
    'intraday',
    '{"type":"price_in_zone","min":48600,"max":50900}'::jsonb,
    'opportunity',
    24,
    false,
    true
  ),
  (
    'btcusdt-dca-tramo-2',
    'BTCUSDT',
    'DCA Tramo 2 — Banda baja mensual',
    'Confluencia BB− 1M y regresión logarítmica −2σ (44.700–47.200 $).',
    'spot_dca',
    'intraday',
    'intraday',
    '{"type":"price_in_zone","min":44700,"max":47200}'::jsonb,
    'high_conviction',
    24,
    false,
    true
  ),
  (
    'btcusdt-dca-tramo-3',
    'BTCUSDT',
    'DCA Tramo 3 — Capitulación secular',
    'Precio <= 42.700 $ o Mayer Multiple <= 0,60 (AVWAP nov-2022 y extremo cíclico).',
    'spot_dca',
    'intraday',
    'intraday',
    '{"type":"or","conditions":[{"type":"price_lte","value":42700},{"type":"metric_compare","metric":"mayer_multiple","op":"lte","value":0.6}]}'::jsonb,
    'high_conviction',
    48,
    false,
    true
  ),
  (
    'btcusdt-swing-rebote-tactico',
    'BTCUSDT',
    'Confirmación de rebote táctico',
    'Cierre diario >= 55.300 $ (o dentro de BB− 1D) con mejora de Coinbase Premium (>= −0,05 %) y CVD (> −1.192.000).',
    'swing_tactico',
    '1D',
    'candle_close',
    '{"type":"and","conditions":[{"type":"or","conditions":[{"type":"price_gte","value":55300},{"type":"close_vs_indicator","indicator":"bb_lower","op":"gte"}]},{"type":"metric_compare","metric":"coinbase_premium","op":"gte","value":-0.05},{"type":"metric_compare","metric":"cvd","op":"gt","value":-1192000}]}'::jsonb,
    'high_conviction',
    24,
    false,
    true
  ),
  (
    'btcusdt-regimen-anulacion-semanal',
    'BTCUSDT',
    'Anulación bajista semanal',
    'Cierre semanal >= 57.800 $ (recuperación del mínimo de junio y anulación del CHoCH bajista semanal).',
    'regimen',
    '1W',
    'candle_close',
    '{"type":"price_gte","value":57800}'::jsonb,
    'opportunity',
    24,
    false,
    true
  ),
  (
    'btcusdt-swing-choch-diario',
    'BTCUSDT',
    'CHoCH alcista diario / giro estructural',
    'Cierre diario >= 64.603 $ o CHoCH alcista confirmado en SMC (k=5).',
    'swing_tactico',
    '1D',
    'candle_close',
    '{"type":"or","conditions":[{"type":"price_gte","value":64603},{"type":"smc_event","event":"choch","direction":"bull","require_confirmed":true}]}'::jsonb,
    'high_conviction',
    24,
    false,
    true
  ),
  (
    'btcusdt-regimen-demanda-eeuu',
    'BTCUSDT',
    'Retorno de demanda spot EE. UU.',
    'Coinbase Premium >= 0,00 % durante 2 cierres diarios consecutivos.',
    'regimen',
    '1D',
    'candle_close',
    '{"type":"metric_compare","metric":"coinbase_premium","op":"gte","value":0,"consecutive_bars":2}'::jsonb,
    'opportunity',
    48,
    false,
    true
  ),
  (
    'btcusdt-swing-capitulacion-absorcion',
    'BTCUSDT',
    'Capitulación con absorción',
    'Clímax de volumen (RVOL >= 2,5) con sobreventa extrema (RSI <= 25, ext_z >= 2,0) y delta diario CVD contenido (>= −2.000 BTC).',
    'swing_tactico',
    '1D',
    'candle_close',
    '{"type":"and","conditions":[{"type":"metric_compare","metric":"rvol","op":"gte","value":2.5},{"type":"metric_compare","metric":"rsi","op":"lte","value":25},{"type":"metric_compare","metric":"ext_z","op":"gte","value":2.0},{"type":"metric_compare","metric":"cvd_daily_delta","op":"gte","value":-2000}]}'::jsonb,
    'opportunity',
    24,
    false,
    true
  ),
  (
    'btcusdt-riesgo-freno-compra',
    'BTCUSDT',
    'Freno de compra / ruptura bajista',
    'No adelantar compras y esperar al siguiente tramo: cierre diario <= 50.400 $ con presión vendedora (RVOL >= 2,0 o CVD <= −1.192.000).',
    'riesgo',
    '1D',
    'candle_close',
    '{"type":"and","conditions":[{"type":"price_lte","value":50400},{"type":"or","conditions":[{"type":"metric_compare","metric":"rvol","op":"gte","value":2.0},{"type":"metric_compare","metric":"cvd","op":"lte","value":-1192000}]}]}'::jsonb,
    'risk_warning',
    24,
    false,
    true
  )
on conflict (slug) do nothing;
