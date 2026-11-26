# ADR-0004 — Aclaraciones de A-1.0 tras la firma

- **Fecha:** 2026-11-12
- **Estado:** aceptado (decisiones del mantenedor, 2026-11-12)
- **Afecta a:** STRATEGY F14, G4, F10, G7, N3, X4, X5, X8, M8; DATA §5.5; `strategy_a_v1.yaml` (`factors.F14`, `universe.G4`, `portfolio.M8`, `exits.X8`); `dq`

## Contexto
Al implementar las Fases 2 y 3 aparecieron nueve casos que STRATEGY A-1.0 no define o que admiten más de una lectura. Son las notas 4–12 de `docs/ROADMAP.md`. Mientras tanto, el código usaba una opción provisional marcada como PENDIENTE. No hay señales registradas ni backtest ejecutado, así que aclararlas no invalida ningún resultado.

## Decisión
Se resuelven las nueve notas. Cuatro de ellas (§1, §3, §7 y §9) cambian o completan reglas: se incorporan a STRATEGY.md y al YAML con referencia a este ADR. La versión sigue siendo **A-1.0**, porque todavía no hay ninguna señal ni ningún backtest que dependa de la redacción anterior. Las otras cinco confirman la implementación provisional.

### §1 — F14 MAState, retroceso en tendencia (nota 4) · cambia regla
Si C > SMA200 y SMA50 > SMA200 pero C ≤ SMA50, MAState = **0,5**. YAML: `factors.F14.pullback_value: 0.5`.
- **Motivo:** es justo el retroceso que busca el setup A.
- **Antes:** el caso era N/A. Por N8, el bloque de tendencia seguía calculándose con β y R², que suman el 60 % de su peso (el mínimo), así que no quedaba vacío por sí solo. Pero perdía la estructura de medias y bastaba un dato más ausente para dejar el bloque, y con él ConvRank, en N/A. En ese caso C1 no se cumplía.
- **Test:** `test_f14_pullback_in_uptrend_keeps_trend_block_and_c1`.

### §2 — G7 con accruals N/A (nota 5) · confirma
Si M ≥ −1,78 pero F9 o el P90 del sector son N/A, G7 se cumple: la exclusión exige las dos alarmas.

### §3 — G4 y F10 sin gastos financieros (nota 6) · cambia regla
Los gastos financieros se obtienen en cascada:
1. `InterestExpense` y sus alternativas (`InterestExpenseNonoperating`, `InterestExpenseDebt`, `InterestAndDebtExpense`).
2. Si no hay ninguno, `InterestPaidNet` / `InterestPaid` del estado de flujos.

**G4:**
- Si no hay ningún dato de intereses y deuda neta / EBITDA ≤ **1,0**, la condición de cobertura se da por cumplida.
- Si no, la cobertura es N/A y G4 no se cumple.
- La condición de apalancamiento (≤ 3,5) se sigue exigiendo.
- YAML: `universe.G4.no_interest_data_max_net_debt_to_ebitda: 1.0`.

**F10:** usa la misma cascada. Si queda N/A, se aplica N8 en el bloque Safety.

**Comprobación pendiente:** que Apple pase G4. Se verifica con los fundamentales reales en la ejecución en seco de elegibilidad.

### §4 — Percentiles (nota 7) · confirma
Interpolación lineal (el método por defecto de numpy), en N3 y en el P90 de G7.

### §5 — Deuda sin etiquetas (nota 8) · confirma y añade control
- Si no hay ninguna etiqueta de deuda, la deuda total es N/A: no se supone 0 (DATA §5.5).
- `dq` cuenta las empresas elegibles con deuda N/A y avisa si superan el **3 %** del universo elegible.

### §6 — X4, sesión de venta y de cálculo (nota 9) · confirma
- La venta se hace en la apertura de la última sesión que abre antes de la publicación:
  - D si la hora es `amc` o `dmh`;
  - D−1 si es `bmo` o desconocida.
- La ganancia se evalúa con el cierre de la sesión anterior a esa venta.

### §7 — X8 (b), recualificación periódica (nota 10) · cambia regla
La recualificación se comprueba a las 52 semanas de la señal y **después cada 52 semanas** (104, 156…). YAML: `exits.X8.requalify_repeats: true`.

### §8 — X5 con FundRank N/A (nota 11) · confirma
- Un FundRank N/A no cuenta como FundRank < 30.
- Los disparadores secundarios con datos N/A tampoco cuentan.

### §9 — M8 con historial corto (nota 12) · cambia regla
- Con **≥ 60** sesiones comunes con retornos en ambas series dentro de la ventana de 120, la correlación se calcula con las disponibles.
- Con menos de 60, M8 no se aplica.
- YAML: `portfolio.M8.min_common_sessions: 60`.

## Alternativas consideradas
- **§1 · MAState = 1:** se descarta porque no distingue entre estar por encima o por debajo de la media rápida.
- **§1 · mantener N/A:** se descarta por el efecto sobre ConvRank descrito arriba.
- **§3 · mantener N/A sin cascada:** excluiría por falta de dato a empresas solventes que no etiquetan sus gastos financieros, como Apple.
- **§3 · tratar todo "sin etiqueta" como gastos ≈ 0:** sería demasiado laxo con empresas endeudadas.
- **§7 · una sola comprobación:** dejaría sin revisar las posiciones de más de dos años.
- **§9 · exigir 120 sesiones:** M8 no se aplicaría tras cualquier hueco de datos.

## Consecuencias
- **Cambian:**
  - `ma_state`: recibe `pullback_value`;
  - `coverage` usa `interest_ttm`;
  - G4 aplica la cascada a partir de la métrica `interest_reported`;
  - `correlation` recibe `min_common`;
  - `x8b_requalify_due` repite cada 52 semanas.
- Se actualizan el modelo de parámetros, la comprobación regla a regla contra STRATEGY.md y la instantánea `tests/fixtures/strategy_params_snapshot.yaml`.
- **Excepción:** `test_strategy_params_frozen` exige una versión nueva para cualquier cambio de parámetros. Aquí no se cambia, por la decisión expresa del mantenedor explicada arriba. A partir de la primera señal registrada, cualquier cambio exigirá versión nueva.
- **Hay que vigilar:**
  - cuántas empresas pasan G4 por la vía "sin datos de intereses" (informe de elegibilidad);
  - la proporción de deuda N/A (`dq`, umbral 3 %).

## Evidencia (obligatoria si cambia la estrategia)
No hay señales ni backtest: no existen métricas de antes y después. La primera medida será la ejecución en seco de elegibilidad y puntuación sobre el universo actual.
