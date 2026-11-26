# VALIDATION.md — Protocolo de validación de la Estrategia A

Define **cómo se demuestra** que la estrategia de `docs/STRATEGY.md` merece dinero real. Todo lo de este documento está **registrado de antemano**: periodos, comparaciones, criterios de decisión. Se fija antes de ver resultados y no se cambia después.

---

## 1. Requisitos de los datos

| ID | Requisito |
|---|---|
| `D1` | **Universo point-in-time**: constituyentes del S&P 500 en cada fecha, con fecha de alta y de baja. Identificador permanente (CIK / ID del proveedor), nunca el ticker |
| `D2` | **Empresas que salen del índice**: se conservan sus precios hasta la exclusión, adquisición o liquidación, y el retorno de la salida se incluye |
| `D3` | **Fundamentales tal como se publicaron** (as-first-reported), reconstruidos desde EDGAR `companyfacts` con el mismo normalizador que se usa en vivo (`docs/DATA.md` §4–5) |
| `D4` | **Disponibilidad**: cada dato se usa desde la sesión siguiente a su `accepted_at` (STRATEGY §2.3) |
| `D5` | **Sectores GICS históricos** si están disponibles; si no, el actual, documentado como limitación |
| `D6` | Precios ajustados por splits para niveles y retorno total para rentabilidades (STRATEGY §2.2) |

Tests de propiedades obligatorios antes de cualquier ejecución: ninguna función recibe datos con fecha > `t`; el universo en `t` coincide con los constituyentes en `t`; ningún fundamental se usa antes de su `accepted_at`.

---

## 2. Periodos (fijos)

| Periodo | Fechas | Uso |
|---|---|---|
| Desarrollo | Primer año con cobertura de datos ≥ 90 % del universo (previsiblemente 2014) → 2018-12-31 | Depurar errores, ablaciones, diagnóstico de factores |
| Validación | 2019-01-01 → 2021-12-31 | Confirmar las decisiones de ablación |
| **Test** | 2022-01-01 → 2025-12-31 | **Una sola ejecución**, con la configuración congelada tras la validación. No se cambia nada después de verla |
| Prospectivo | 2026 en adelante | Forward-test en vivo (registro de señales) |

El periodo de test incluye un mercado bajista (2022) y un episodio de estrés (abril de 2025): es deliberado.

---

## 3. Simulación

- Motor diario dirigido por eventos que llama a **las mismas funciones** que la ejecución en vivo.
- Evaluación semanal en `t`; órdenes stop-limit durante la semana de ejecución con el modelo de ejecución E3–E6; stops y Chandelier diarios; X4 con la hora de publicación de resultados (STRATEGY §5–8).
- Capital inicial de 100.000 USD (escala irrelevante, sin restricciones de liquidez).
- **Costes base**: 1 USD por orden + 5 pb de deslizamiento por lado + medio diferencial estimado de 2 pb. En stops, deslizamiento de 10 pb (las órdenes stop se ejecutan peor).
- Huecos: si la apertura es peor que el stop, se ejecuta a la apertura.
- Efectivo sin remunerar (conservador).
- Divisa: resultados en USD y en EUR (EURUSD diario).

---

## 4. Diagnóstico de factores (periodo de desarrollo)

Para cada factor F1–F14, cada bloque (Z_Q, Z_V, Z_S, Z_M, Z_T), FundamentalScore y ConvictionScore:

1. **IC** = correlación de Spearman entre la puntuación en `t` y el retorno total de `t+1` a `t+h`, con h ∈ {4, 13, 26, 52} semanas, en cada fecha semanal.
2. **IC medio, ICIR** = media/desv. típica, con errores **Newey-West** (retardos = h − 1, por el solapamiento de las ventanas).
3. **Quintiles**: rentabilidad media a 13 semanas de cada quintil de la puntuación y **monotonía** Q1 < … < Q5.
4. **Correlación entre bloques** (para detectar duplicidades).

Es diagnóstico, no optimización: sirve para entender, no para cambiar pesos (STRATEGY §0.3).

---

## 5. Ablación (registrada de antemano)

Se ejecutan todas sobre desarrollo y validación.

| Modelo | Selección | Entrada |
|---|---|---|
| M0 | SPY (retorno total) | — |
| M0b | S&P 500 equiponderado (RSP) | — |
| M1 | Top 12 por Z_Q (calidad sola) | Apertura del lunes, rebalanceo mensual |
| M2 | Top 12 por calidad + momentum (0,5·Φ(Z_Q) + 0,5·Φ(Z_M)) | Apertura del lunes, rebalanceo mensual |
| M3 | ConvictionScore completo, C1–C4 | Apertura del lunes, sin setup de retroceso |
| M4 | M3 + setup de retroceso P1–P3 + E/K | Stop-limit (E1–E7) |
| M5 | M4 + P4 (filtro de volumen, H1) | Stop-limit (E1–E7) |
| M6 | M5 + régimen R | Stop-limit = **Estrategia A completa** |
| M6-eq | M6 con pesos iguales entre bloques (0,2 cada uno) | Stop-limit (E1–E7) |

### Reglas de decisión (fijadas antes de ejecutar)
- **Calidad y momentum son el núcleo y no se eliminan nunca.**
- Un componente opcional (Valoración, Seguridad, Tendencia, setup de retroceso, P4, régimen) **se elimina** solo si, **tanto en desarrollo como en validación**, su inclusión empeora el Sharpe neto **y** no mejora el drawdown máximo frente al modelo anterior de la tabla. Por defecto se mantiene, porque está justificado a priori.
- **Pesos**: se usan los de STRATEGY salvo que M6-eq supere a M6 en Sharpe neto en desarrollo **y** en validación; en ese caso se adoptan pesos iguales (más simples).
- Las eliminaciones se documentan en **ADR-0003** antes de ejecutar el test. No se puede eliminar nada más tras ver el test.

### Variantes de la literatura sobre M6 (registradas de antemano)
Cada una cambia una sola cosa de la puntuación y se ejecuta en desarrollo y validación (`radar backtest --modelo M6-A…`). Definiciones y regla de adopción en [ADR-0009](decisions/0009-ablaciones-de-literatura.md) y [ADR-0017](decisions/0017-variantes-tras-la-lectura-completa-de-la-literatura.md):

| Modelo | Cambio sobre M6 |
|---|---|
| M6-A1 | Momentum residual (FF3) en lugar de F11 |
| M6-A2 | SUE añadido al bloque Momentum (0,45 / 0,30 / 0,25) |
| M6-A3 | Rentabilidad operativa en caja en lugar de GPScore; F9 sale de Seguridad |
| M6-A5 | Reacción a resultados (Abr, días −2 a +1) añadida al bloque Momentum |
| M6-A6 | Variación interanual del ROE trimestral (dRoe) añadida al bloque Momentum |
| M6-A7 | Calidad sin MarginScore (F3), pesos reescalados |
| M6-A8 | Discreción de la información (ID) en lugar del R² de F13 |

A4 (crecimiento de activos) se retiró sin ejecutarse (ADR-0017 §3). Con ADR-0013, son 30 pruebas registradas de antemano, más la robustez de §6.

---

## 6. Robustez (sobre desarrollo + validación)

| Prueba | Criterio de aprobación |
|---|---|
| Costes ×2 | Sharpe neto ≥ 80 % del de costes base |
| Perturbación ±20 % de: k Chandelier, umbrales de D50, banda de RSI, ventanas de momentum, umbral C1 (70/80/90) | Ninguna perturbación cambia el signo del exceso de rentabilidad frente a SPY; Sharpe neto ≥ 50 % del central |
| Sin el mejor año | Exceso de rentabilidad frente a SPY sigue siendo ≥ 0 |
| Sin el mejor sector | Ídem |
| Inicio desplazado (cada semana del primer trimestre como fecha de inicio) | Dispersión del CAGR documentada; ningún inicio con drawdown > 1,5 × el central |

**Registro de pruebas:** toda ejecución de backtest (cualquier configuración) se guarda automáticamente en `backtest_trials` (hash de parámetros, periodo, métricas). El número total de pruebas alimenta el Deflated Sharpe Ratio. **Esconder pruebas invalida el protocolo.**

---

## 7. Criterios de aceptación (periodo de test, neto de costes)

| ID | Criterio |
|---|---|
| `A1` | Integridad: tests de propiedades point-in-time en verde; conciliación de una muestra de 20 operaciones a mano |
| `A2` | IC medio a 13 semanas de ConvictionScore > 0 en desarrollo, validación y test; Q5 − Q1 > 0 en al menos 2 de los 3 periodos |
| `A3` | Sharpe neto de la estrategia ≥ Sharpe de SPY **y** drawdown máximo ≤ el de SPY (ambos en EUR) |
| `A4` | Profit factor ≥ 1,3 y esperanza > 0 R |
| `A5` | Deflated Sharpe Ratio ≥ 0,90, con el número de pruebas real de `backtest_trials` |
| `A6` | Todas las pruebas de robustez de §6 aprobadas |

### Decisión (ADR-0003)
| Resultado | Decisión |
|---|---|
| A1–A6 | **GO**: rodaje (8 semanas al 0,5 %) y después parámetros normales |
| A1–A4, pero falla A5 o A6 | **GO reducido**: riesgo máx. 0,5 % durante 6 meses y nueva revisión con datos en vivo |
| Falla A1 | Corregir los errores y repetir **desarrollo y validación** (el test sigue sin tocarse si no se llegó a ejecutar) |
| Falla A2 o A3 | **NO-GO**: el sistema sigue funcionando como radar sin dinero; el capital va al índice |

### Honestidad estadística
Unos 10 años de datos con ~150–300 operaciones no pueden **demostrar** una ventaja; como mucho no la refutan. Los criterios están pensados para descartar un sistema perjudicial o roto, no para garantizar uno bueno. La evidencia definitiva es el forward-test en vivo (STRATEGY §11).

Los objetivos del informe de partida (Sharpe neto > 1,0, CAGR > SPY) se registran como **aspiracionales**: no son criterio de GO, porque exigirlos llevaría a rechazar casi cualquier sistema long-only o a buscar parámetros hasta cumplirlos.

---

## 8. Métricas del informe de backtest

CAGR, volatilidad, Sharpe, Sortino, drawdown máximo y duración de la recuperación, Calmar, Information Ratio y tracking error frente a SPY, beta, tasa de acierto, profit factor, esperanza en R, MAE/MFE, rotación anual, exposición media y tiempo invertido, número de operaciones por año, señales por semana, tasa de activación de las órdenes stop-limit, costes totales, desglose por año, por régimen y por sector. Todo en USD y en EUR. Curvas: capital frente a SPY y RSP, drawdown y exposición.

---

## 9. Seguimiento en vivo frente al backtest

Cada mes se compara el comportamiento real con la distribución del backtest: señales por semana, tasa de activación, deslizamiento, esperanza en R e IC semanal. Una desviación persistente (> 2 desviaciones típicas durante 3 meses) obliga a revisar errores de datos o de ejecución antes de pensar en cambiar la estrategia.
