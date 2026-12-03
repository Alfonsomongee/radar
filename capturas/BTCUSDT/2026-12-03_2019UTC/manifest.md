# Manifiesto de capturas — BTCUSDT

- **Ejecución (UTC):** 2026-12-03T20:19:45.161Z
- **Ejecución (Madrid):** 03/12/2026, 21:19:45
- **Precio del snapshot:** 1M: 52.574,45 USD · 1W: 52.574,45 USD · 1D: 52.574,45 USD
- **Snapshot congelado / WebSocket:** Sí (datos públicos REST congelados al inicio; WebSocket bloqueado durante toda la ejecución).

## Estado de la última vela por temporalidad

| Temporalidad | Apertura UTC | Cierre UTC | Estado | Cierre |
|---|---|---|---|---|
| 1M | 2026-12-01T00:00:00.000Z | 2026-12-31T23:59:59.999Z | **En curso** | 52.574,45 |
| 1W | 2026-11-30T00:00:00.000Z | 2026-12-06T23:59:59.999Z | **En curso** | 52.574,45 |
| 1D | 2026-12-03T00:00:00.000Z | 2026-12-03T23:59:59.999Z | **En curso** | 52.574,45 |

## Anclas de Anchored VWAP y rangos de Volume Profile

- **1M (1M/1M_02_vwap_volumen.png):** Ancla `2022-11-01T00:00:00.000Z` · Precio HLC3 inicial: **18.040,10** · Extremo vela: **15.476,00** (Vela del mínimo de noviembre de 2022 (~15.476 USD) · vela 2022-11-01 (mínimo 15476))
- **1W (1W/1W_02_vwap_volumen.png):** Ancla `2025-10-06T00:00:00.000Z` · Precio HLC3 inicial: **114.386,14** · Extremo vela: **126.199,63** (Semana del máximo histórico (~126.199,63 USD) · semana 2025-10-06 (máximo 126199.63))
- **1D (1D/1D_03_vwap_volumen.png):** Ancla `2026-09-21T00:00:00.000Z` · Precio HLC3 inicial: **84.955,30** · Extremo vela: **87.395,67** (Máximo de los 120 días previos al mínimo de 50.855 del 3-dic-2026 · vela 2026-09-21 (máximo 87395.67))
- **1M VP (1M/1M_02_vwap_volumen.png):** Modo `fijo` · `2017-08-01T00:00:00.000Z` → `2026-12-01T00:00:00.000Z` · POC **19.525,06** · VAH **49.085,49** · VAL **7957,94**
- **1W VP (1W/1W_02_vwap_volumen.png):** Modo `fijo` · `2024-01-01T00:00:00.000Z` → `2026-11-30T00:00:00.000Z` · POC **63.205,05** · VAH **96.984,75** · VAL **54.988,37**
- **1D VP (1D/1D_03_vwap_volumen.png):** Modo `visible` · `2026-03-09T00:00:00.000Z` → `2026-12-03T00:00:00.000Z` · POC **64.177,12** · VAH **78.260,50** · VAL **58.467,64**

## Archivos generados

- `1M/1M_01_medias_bandas.png` + `1M/1M_01_medias_bandas.json`: 1M log histórico completo: SMA 50, Bandas de Bollinger (20, 2) con central SMA 20, Regresión logarítmica y Donchian + proximidad a máximos
- `1M/1M_02_vwap_volumen.png` + `1M/1M_02_vwap_volumen.json`: 1M log histórico completo: Anchored VWAP ±1σ/±2σ desde mínimo nov-2022, Volume Profile histórico completo y HUD de riesgo
- `1M/1M_03_momentum.png` + `1M/1M_03_momentum.json`: 1M log histórico completo: solo velas + RSI (14) y divergencias + Squeeze Momentum
- `1W/1W_01_medias.png` + `1W/1W_01_medias.json`: 1W log desde 2021-01-01: Banda de soporte (SMA20/EMA21), SMA 30, SMA 50 y SMA 200
- `1W/1W_02_vwap_volumen.png` + `1W/1W_02_vwap_volumen.json`: 1W log desde 2021-01-01: Anchored VWAP ±1σ/±2σ desde máximo histórico, Volume Profile (2024-01-01 → hoy) y HUD de riesgo
- `1W/1W_03_smc.png` + `1W/1W_03_smc.json`: 1W log desde 2025-01-01: BOS/CHoCH, Strong High / Weak Low, Fair Value Gaps sin mitigar y Liquidity Sweeps
- `1W/1W_04_tendencia_relativa.png` + `1W/1W_04_tendencia_relativa.json`: 1W log desde 2021-01-01: SMA 30 + RSI (14) y divergencias + Fuerza relativa Mansfield vs SPY
- `1W/1W_05_volatilidad_riesgo.png` + `1W/1W_05_volatilidad_riesgo.json`: 1W log desde 2021-01-01: solo velas + Squeeze Momentum + Tail risk (MAX(3), drawdown y Ulcer)
- `1W/1W_06_gaussian.png` + `1W/1W_06_gaussian.json`: 1W log desde 2021-01-01: Gaussian Channel (144)
- `1D/1D_01_medias.png` + `1D/1D_01_medias.json`: 1D lineal últimos 270 días: EMA 21, SMA 50 y SMA 200
- `1D/1D_02_bandas_stops.png` + `1D/1D_02_bandas_stops.json`: 1D lineal últimos 270 días: Bandas de Bollinger (20, 2), ATR Trailing Stop (2x) y Donchian + proximidad a máximos
- `1D/1D_03_vwap_volumen.png` + `1D/1D_03_vwap_volumen.json`: 1D lineal últimos 270 días: Anchored VWAP ±1σ/±2σ desde máximo previo 120d, Volume Profile rango visible y HUD de riesgo
- `1D/1D_04_smc.png` + `1D/1D_04_smc.json`: 1D lineal últimos 90 días: BOS/CHoCH, Strong High / Weak Low, FVG sin mitigar, Order Blocks recientes y Liquidity Sweeps
- `1D/1D_05_flujo.png` + `1D/1D_05_flujo.json`: 1D lineal últimos 270 días: solo velas + RVOL (20) + CVD (taker-buy continuo) + Coinbase Premium
- `1D/1D_06_momentum.png` + `1D/1D_06_momentum.json`: 1D lineal últimos 270 días: solo velas + RSI (14) y divergencias + ATR (14)
- `1D/1D_07_cuant_tendencia.png` + `1D/1D_07_cuant_tendencia.json`: 1D lineal últimos 270 días: solo velas + TSMOM escalado por volatilidad + Extensión de corto plazo + Tail risk
- `1D/1D_08_cuant_liquidez.png` + `1D/1D_08_cuant_liquidez.json`: 1D lineal últimos 270 días: solo velas + Volatilidad de rango (YZ) + Volumen anormal + Amihud + Spread Abdi-Ranaldo

## Tabla resumen por temporalidad

| Métrica | 1M | 1W | 1D |
|---|---|---|---|
| Último cierre (en curso/actual) | 52.574,45 | 52.574,45 | 52.574,45 |
| Última vela cerrada | 59.612,76 | 60.013,02 | 58.934,83 |
| SMA 20 (o central BB) | 83.746,02 | — | 60.854,53 |
| EMA 21 | — | — | 62.112,15 |
| SMA 30 | — | 71.077,56 | — |
| SMA 50 | 64.874,78 | 73.167,74 | 71.426,92 |
| SMA 200 | — | 68.505,26 | 71.243,89 |
| Banda SMA20/EMA21 | — | 71.122,26 – 73.000,48 | — |
| RSI (14) | 40,12 | 29,44 | 17,69 |
| AVWAP | 41.667,42 | 78.262,86 | 72.432,39 |
| AVWAP ±1σ | 13.781,92 / 69.552,91 | 63.482,20 / 93.043,53 | 61.428,29 / 83.436,50 |
| AVWAP ±2σ | -14.103,57 / 97.438,41 | 48.701,53 / 107.824,19 | 50.424,18 / 94.440,60 |
| POC / VAH / VAL | 19.525,06 / 49.085,49 / 7957,94 | 63.205,05 / 96.984,75 / 54.988,37 | 64.177,12 / 78.260,50 / 58.467,64 |
| ATR Trailing Stop | — | — | 58.955,79 (bajista (stop encima)) |
| RVOL (20) | — | — | 4,54 |
| CVD | — | — | -1.186.771,36 |
| Coinbase Premium (%) | — | — | -0,20 |
| TSMOM (z / peso) | — | — | z -2,49 · peso -0,75 |
| Percentil YZ | — | — | 100,00 |
| Drawdown (%) | — | -57,42 | -39,30 |
| Ulcer Index | — | 40,63 | 29,56 |

## Avisos y notas

- [1M_01_medias_bandas] Bandas de Bollinger (20, 2) ya dibujan su línea central SMA 20 ('BB'), por lo que no se añade SMA 20 duplicada.
- [1M_01_medias_bandas] Regresión logarítmica descriptiva ajustada sobre toda la muestra cargada (no point-in-time).
- [1W_04_tendencia_relativa] Benchmark SPY para Mansfield RS obtenido del endpoint público de Yahoo Finance (sin credenciales ni clave de Alpaca).
- [1W_05_volatilidad_riesgo] En 1W, la implementación oficial de Tail risk usa MAX(3) sobre ventana de 26 semanas y Ulcer de 13 semanas (en 1D usa MAX(5)/63d).

