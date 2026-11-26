# ADR-0013 — Definiciones operativas de los modelos de la ablación (M0–M6-eq)

- **Fecha:** 2026-11-15
- **Estado:** aceptado (aceptado el 2026-11-15)
- **Afecta a:** VALIDATION §5 (ablación). No cambia STRATEGY ni el modelo M6, que es la Estrategia A tal cual
- **Relación:** las variantes A1–A4 de ADR-0009 se definen sobre M6 y no cambian

## Contexto

VALIDATION §5 enumera los modelos de la ablación con una línea cada uno. Para programarlos hacen falta detalles que no fija:
- el universo;
- el día y la frecuencia de rebalanceo;
- las salidas de M3;
- qué significa «sin régimen»;
- los pesos del FundamentalScore en M6-eq.

Si se deciden después de ver resultados, la ablación deja de estar registrada de antemano. Por eso se fijan aquí, antes de cualquier ejecución. El motor (`radar backtest`) ya ejecuta M6, M0 (SPY) y M0b (RSP) sin necesidad de este ADR.

## Decisión

**Común a todos:**
- capital inicial de 100.000 USD, reinvirtiendo;
- costes de VALIDATION §3;
- dividendos abonados;
- resultados en USD y EUR;
- mismos periodos;
- universo = los elegibles en `t` (G1–G7) de la Estrategia A;
- evaluación los viernes (última sesión de la semana);
- toda ejecución se registra en `backtest_trials`.

| Modelo | Definición operativa |
|---|---|
| **M0** | SPY con dividendos reinvertidos, comprar y mantener (ya implementado) |
| **M0b** | RSP con dividendos reinvertidos, comprar y mantener (ya implementado; requiere la serie RSP de Tiingo) |
| **M1** | En la primera semana de cada mes: las 12 elegibles con mayor Z_Q (desempate por ticker), **equiponderadas** (1/12 del patrimonio). Compra y venta a la **apertura** de la primera sesión tras `t`. Sin stops, sin régimen, sin salidas X. Si una empresa sale del índice entre rebalanceos, se mantiene hasta el siguiente; si deja de cotizar, se vende al último cierre |
| **M2** | Igual que M1 con la puntuación 0,5·Φ(Z_Q) + 0,5·Φ(Z_M) |
| **M3** | Cada semana, las que pasan **C1–C4** y los vetos que no dependen del setup (V1, V4, V5, V6). Entrada **a mercado en la apertura** de la primera sesión tras `t`, sin P1–P3 ni orden stop-limit. Stop inicial con la fórmula de K, usando la apertura como precio de entrada. Tamaño con las reglas M y salidas X1–X8 como en la Estrategia A. **Régimen fijo RISK_ON** |
| **M4** | M3 + setup P1–P3 + entrada E/K (stop-limit E1–E7, veto V2 y V3). Sin P4. Régimen fijo RISK_ON |
| **M5** | M4 + P4 (filtro de volumen). Régimen fijo RISK_ON |
| **M6** | Estrategia A completa, con régimen R1–R3 (ya implementado) |
| **M6-eq** | M6 con pesos iguales: ConvictionScore 0,2 por bloque; FundamentalScore 1/3 para calidad, valoración y seguridad (la versión «igual» de sus tres bloques) |

**«Régimen fijo RISK_ON»** significa que ningún efecto del régimen se aplica:
- los límites M de posiciones, riesgo, exposición y altas por semana son los de RISK_ON;
- no hay umbral defensivo en C1;
- no hay bloqueo en STRESS;
- no hay Chandelier estrecho en STRESS.

Así, M5 frente a M6 mide exactamente el valor del régimen.

**Por qué M3 conserva el stop y las salidas.** Así, M3 frente a M4 aísla el valor del setup de retroceso y de la entrada stop-limit. Si M3 no tuviera stop, la comparación mezclaría dos cosas (entrada y gestión del riesgo), y las reglas M de tamaño, que necesitan R, no se podrían aplicar.

## Implementación (2026-11-15)

- `radar.weekly.Variant` (régimen fijo, reglas del setup omitidas, entrada a la apertura). Su valor por defecto deja `compute_week` exactamente como en vivo: los 731 tests anteriores pasan sin cambios.
- `ledger.state.replay`: con `entry_mode = "open"`, la señal se llena a la apertura de la primera sesión y el stop es `min(K1, apertura − K2·ATR14)`. El resto (X1–X8, R, tamaño) es el mismo código.
- `radar.backtest.rebalance`: M1 y M2.
- `radar.backtest.models`: el registro de modelos y los pesos de M6-eq.
- `radar backtest --modelo M1|M2|M3|M4|M5|M6|M6-eq`.
- Tests: `test_ablation_models.py`.


- **M3 sin stop, con salidas solo semanales.** Mezcla el efecto de la entrada con el de no gestionar el riesgo. Se rechaza.
- **M1/M2 con rebalanceo semanal.** VALIDATION dice «mensual».
- **«Sin régimen» como DEFENSIVE permanente.** Sería otro régimen, no su ausencia.

## Consecuencias

- Ganchos en el código, con valores por defecto que dejan la ejecución en vivo igual:
  - `compute_week`: régimen fijo y omisión de reglas del setup;
  - la máquina de estados: entrada «a mercado en la apertura»;
  - un motor de cartera para M1/M2.
- Tests de cada modelo con datos sintéticos.
- `radar backtest --modelo M1…M6-eq`.
- Cada modelo, ejecutado en desarrollo y en validación, cuenta como una prueba: 8 modelos × 2 periodos = 16, más las 8 de ADR-0009.
