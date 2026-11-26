# STRATEGY.md — Estrategia A v1.0

**Calidad a precio razonable + momentum de medio plazo, con entrada en retroceso**

| Campo | Valor |
|---|---|
| Identificador | `A-1.0` |
| Responsable | Mantenedor |
| Estado | **Cerrada y congelada — 2026-11-12** |
| Horizonte | 1–12 meses · velas diarias y semanales · evaluación semanal |
| Universo | S&P 500 point-in-time, excluidos GICS 40 (Financials) y 60 (Real Estate) |
| Parámetros canónicos | `pipeline/config/strategy_a_v1.yaml` (mismos IDs que este documento) |
| Validación | `docs/VALIDATION.md` |
| Base teórica | Novy-Marx (2013), Piotroski (2000), Sloan (1996), Beneish (1999), Asness-Frazzini-Pedersen (2019), Jegadeesh-Titman (1993), Moskowitz-Grinblatt (1999), Faber (2007), Wilder (1978), LeBeau (stop Chandelier), Bailey-López de Prado (2014) |

---

## La estrategia en diez líneas

1. **Elegibilidad:** de las ~400 empresas no financieras del S&P 500, se descartan las que no tienen datos fiables, pierden dinero, están sobreendeudadas, se diluyen sin control o tienen dos alarmas contables a la vez (§3).
2. **Convicción:** cada superviviente recibe una puntuación 0–100: 55 % fundamentales (calidad, valoración, seguridad), comparados **dentro de su sector**, y 45 % momentum y tendencia, comparados con todo el universo (§4).
3. **Selección:** solo pasan las del **20 % superior** de convicción, con fundamentales y momentum por encima de la mediana y en tendencia alcista (§5.1).
4. **Momento de entrada:** de esas, solo se compra la que ha **corregido desde una posición extendida hasta su media de 50 sesiones**, con el RSI enfriado y el volumen bajando (§5.2).
5. **Orden:** stop-limit de compra por encima del máximo reciente, válida una semana. Si no se activa, no hay compra (§5.4).
6. **Stop:** bajo el mínimo del retroceso, nunca a menos de 1,5 ATR. Si queda a más de 3 ATR o del 10 %, no se opera (§5.5).
7. **Régimen:** SPY, amplitud del mercado y estructura del VIX deciden cuántas posiciones y cuánto riesgo se permiten (§6).
8. **Tamaño:** el menor entre el de riesgo fijo y el peso objetivo; en la práctica, cartera casi equiponderada (§7).
9. **Salida:** stop Chandelier en el broker, deterioro fundamental, pérdida de convicción o de tendencia, resultados y tiempo (§8).
10. **Disciplina:** el operador solo puede no ejecutar, nunca añadir; todo se registra; nada se optimiza a posteriori; la estrategia se suspende sola si deja de funcionar (§9–11).

---

## 0. Gobierno

1. **Este documento es la única fuente de reglas.** El código implementa; no interpreta ni completa huecos. Si algo es ambiguo, se para y se pregunta.
2. Cada regla tiene un ID: `G` elegibilidad, `N` normalización, `F` factores, `C` selección, `P` setup, `V` vetos, `E` entrada, `K` stop inicial, `R` régimen, `M` cartera, `X` salidas, `O` operativa. El YAML de parámetros usa los mismos IDs. `test_strategy_params_frozen` hace fallar CI si cambia un parámetro sin actualizar deliberadamente la instantánea.
3. **Los números se fijan a priori y no se optimizan.** Vienen de la literatura citada o son convenciones de ingeniería declaradas como tales.
4. **Lo único que puede decidir la validación es quitar bloques opcionales o pasar a pesos iguales** (`docs/VALIDATION.md` §5), con reglas registradas de antemano y siempre antes del periodo de test.
5. **Calibración única permitida:** si el universo elegible queda fuera de 200–380 empresas en el periodo de desarrollo, se pueden ajustar G4–G6 **una vez**, con ADR.
6. Cualquier otro cambio exige ADR, nueva versión (`A-1.1`) y evidencia: ≥ 30 señales cerradas o un backtest bajo el protocolo de validación. Las señales guardan la versión que las generó.
7. Ningún LLM interviene en la elegibilidad, la puntuación, la selección, el tamaño ni las salidas.

---

## 1. Arquitectura en cuatro capas

```
Universo PIT (S&P 500 sin Financials ni Real Estate)                    ~400
  │
  ├─ Capa 1 · ELEGIBILIDAD  G1–G7         ¿Negocio sano con datos fiables?      ~250–330
  ├─ Capa 2 · CONVICCIÓN    N1–N8, F1–F14 ¿Cuánto merece tenerlo? (0–100, rango)
  ├─ Capa 3 · ENTRADA       C, P, V, E, K ¿Buen momento y riesgo aceptable?     0–6 / semana
  └─ Capa 4 · CARTERA       R, M          ¿Cabe y con qué tamaño?
                                │
                 Salidas X (diarias y semanales) · Operativa O
```

**Principio de diseño:** la puntuación decide **qué** merece la pena tener y la capa de entrada decide **cuándo** comprarlo. El retroceso no forma parte de la puntuación: así la convicción no fluctúa de una semana a otra por un movimiento táctico, y la histéresis entre entrar (rango ≥ 80) y salir (rango < 40) funciona.

---

## 2. Definiciones

### 2.1 Calendario
- **Sesión** = sesión regular de la NYSE.
- **`t`** = fecha de evaluación = última sesión cerrada de la semana (normalmente viernes).
- **Semana de ejecución** = las 5 sesiones siguientes a `t`.
- El **régimen**, la **puntuación** y las **salidas de revisión semanal** se calculan solo en `t`. Las salidas por stop (X1–X3) y por resultados (X4) se vigilan a diario.

### 2.2 Series de precios
| Serie | Ajuste | Se usa en |
|---|---|---|
| **Precio operativo** | Solo splits | Todos los indicadores técnicos (§2.4), C4, P1–P4, V2–V3, E, K, X1–X3, X7, Breadth200, MAState (F14), el gráfico de la web |
| **Precio TR** (retorno total) | Splits y dividendos | F11–F13, M8, rentabilidades, comparativas y benchmarks |

Barras semanales: remuestreo de las diarias por semana de la NYSE (O primera, H máx, L mín, C último, V suma).

### 2.3 Fundamentales point-in-time
- Un dato contable se puede usar desde la **sesión siguiente** a su `accepted_at` en EDGAR. Si solo se conoce la fecha de presentación, desde la sesión siguiente a esa fecha.
- **TTM**: suma de los 4 últimos trimestres disponibles (flujos) o último balance disponible (balance).
- **Anual (FY)**: ejercicio fiscal completo del 10-K. `FY₀` = último disponible; `FY₋₁` = el anterior.
- **AvgAssets**: media del activo total actual y el de hace 4 trimestres (para FY: media del cierre de FY₀ y FY₋₁).
- **Gastos financieros ≈ 0**: ≤ 0,1 % de las ventas TTM.
- Ningún dato se imputa: si falta, la métrica es N/A (ver N8).

### 2.4 Indicadores técnicos (implementación propia, verificada contra TA-Lib)
| Nombre | Definición |
|---|---|
| `SMA(n)` | Media aritmética de `n` cierres |
| `TR` | max(H−L, \|H−C₋₁\|, \|L−C₋₁\|) |
| `ATR(n)` | Suavizado de Wilder del TR, α = 1/n, semilla = media de los `n` primeros TR |
| `RSI(14)` | RSI de Wilder; avg_loss = 0 y avg_gain > 0 → 100; ambos 0 → 50 |
| `D50_s` | (C_s − SMA50_s) / ATR14_s, con los valores de cada sesión `s` |
| `ADV50` | Media de C × V en 50 sesiones, en USD |
| `Breadth200` | % de **todos** los constituyentes del S&P 500 en `t` (incluidos Financials y Real Estate) con C > SMA200. Numerador y denominador solo incluyen a los miembros con ≥ 200 sesiones de historial; si estos son < 95 % de los miembros, aviso en `dq` |

---

## 3. Capa 1 — Elegibilidad (todas obligatorias)

| ID | Regla | Motivo |
|---|---|---|
| `G1` | Miembro del S&P 500 en `t`; GICS ≠ 40 y ≠ 60; una sola clase de acción por CIK (la de mayor ADV50); ≥ 260 sesiones de historial; ADV50 ≥ 20 M USD | Universo, liquidez, contabilidad comparable |
| `G2` | ≥ 5 ejercicios fiscales completos; último informe aceptado hace ≤ 200 días; sin banderas de calidad de datos | Datos suficientes y actuales |
| `G3` | EBIT_TTM > 0 **y** CFO_TTM > 0 | Rentable y genera caja |
| `G4` | Deuda neta / EBITDA_TTM ≤ 3,5 (deuda neta ≤ 0 cumple) **y** EBIT_TTM / gastos financieros_TTM ≥ 4 (gastos ≈ 0 cumple). Gastos financieros en cascada: `InterestExpense` (y alternativas) → `InterestPaidNet` / `InterestPaid` del estado de flujos; si no hay ninguno y deuda neta / EBITDA ≤ 1,0, la cobertura se da por cumplida; si no, N/A y G4 no se cumple (ADR-0004) | Solvencia |
| `G5` | Piotroski F-score (F8) ≥ 4 | Excluye el tramo débil (0–3) |
| `G6` | CAGR a 3 años de acciones diluidas ≤ 5 % | Dilución controlada |
| `G7` | **No** (Beneish M ≥ −1,78 **y** Accruals (F9) > P90 de su sector). P90 calculado sobre las empresas que cumplen G1–G2. Si M es N/A, G7 se cumple | Exclusión forense solo con dos alarmas independientes |

Tamaño esperado: 250–330 empresas. Fuera de 200–380 → aviso de calidad de datos y, en desarrollo, calibración única (§0.5).

---

## 4. Capa 2 — Convicción

### 4.1 Normalización (cada métrica bruta, en cada `t`)

| ID | Paso |
|---|---|
| `N1` | Universo de normalización = universo elegible en `t` (tras G1–G7) |
| `N2` | **Orientación**: las métricas en las que "menos es mejor" (F9 accruals, σ del margen en F3) se multiplican por −1 |
| `N3` | **Winsorización** P1–P99 sobre el universo de normalización |
| `N4` | **z robusto**: z = (x − mediana) / (1,4826 · MAD), sobre los valores ya winsorizados y sin N/A. Si MAD = 0 → z = (x − mediana) / σ, con σ = desviación típica **poblacional** (ddof = 0). Si σ = 0 → z = 0 |
| `N5` | **Fundamentales (F1–F10): sectorial con contracción**. z = w · z_sector + (1 − w) · z_universo, con w = n_s / (n_s + 20), donde n_s es el número de empresas del sector con dato. **Momentum y tendencia (F11–F14): solo z_universo**, para conservar el momentum sectorial, que es un efecto documentado |
| `N6` | Recorte a [−3, 3] |
| `N7` | **Compuestos**: los sub-compuestos (ROICScore, GPScore, MarginScore, FCFScore) son sumas ponderadas de z **sin** re-estandarizar. Los **bloques** (Quality_raw, Value_raw, Safety_raw, Momentum_raw, Trend_raw) se re-estandarizan con N4 sobre el universo **sin volver a winsorizar** (sus entradas ya están acotadas por N6) y se recortan a [−3, 3] → `Z_Q, Z_V, Z_S, Z_M, Z_T` |
| `N8` | **Datos ausentes**, aplicado en cada nivel (sub-compuesto y bloque): si faltan piezas, se renormalizan los pesos **solo** si está disponible ≥ 60 % del peso de ese nivel; si no, ese nivel es N/A. Un **bloque N/A** impide entrar esa semana (la empresa sigue registrada). Nunca se compensa un bloque con otro |

### 4.2 Factores

**Calidad → `Z_Q`**

| ID | Métrica | Definición |
|---|---|---|
| `F1` | ROIC | ROIC = NOPAT / capital invertido medio. NOPAT = EBIT · (1 − t_ef), con t_ef = impuesto / BAI acotado a [0 %, 35 %] (21 % si BAI ≤ 0 o no calculable). Capital invertido (CI) = deuda financiera total + patrimonio neto − caja − inversiones a corto; medio = media de inicio y fin del periodo (si falta el inicio, el fin). La comparación con 0 se hace sobre el **CI medio** (el denominador). Si CI medio ≤ 0 y NOPAT > 0 → ROIC = 100 %; si CI medio ≤ 0 y NOPAT ≤ 0 → ROIC = −100 %. Recorte a [−100 %, 100 %]. Se aplica a cada periodo (TTM y cada FY) por separado. **ROICScore** = 0,6·z(ROIC_TTM) + 0,4·z(media del ROIC anual de los 5 últimos FY) |
| `F2` | Rentabilidad bruta (Novy-Marx) | GP/A = (Ventas − Coste de ventas)_TTM / AvgAssets. ΔGP/A = GP/A_t − GP/A en la fecha de hace 3 años. **GPScore** = 0,7·z(GP/A) + 0,3·z(ΔGP/A) |
| `F3` | Margen operativo | OM = EBIT / Ventas. **MarginScore** = 0,6·z(OM_TTM) + 0,4·z(−σ del OM anual de los 5 últimos FY) |
| `F4` | Calidad del FCF | FCF = CFO − capex. **FCFScore** = 0,5·z(FCF_TTM / AvgAssets) + 0,3·z(CFO_TTM / BN_TTM, solo si BN_TTM > 0, tope 3) + 0,2·z(FCF_TTM / Ventas_TTM) |

`Quality_raw` = 0,35·ROICScore + 0,35·GPScore + 0,15·MarginScore + 0,15·FCFScore

**Valoración → `Z_V`**

| ID | Métrica | Definición |
|---|---|---|
| `F5` | Rentabilidad FCF | FCF_TTM / EV |
| `F6` | Rentabilidad operativa | EBIT_TTM / EV (la inversa de EV/EBIT es monótona y no tiene problemas de signo) |
| `F7` | Retribución neta al accionista | (Dividendos pagados + recompras − emisión de acciones)_TTM / capitalización |

- **Capitalización** = precio operativo en `t` × acciones en circulación del último informe, ajustadas por los splits posteriores a ese informe.
- **EV** = capitalización + deuda total + minoritarios + preferentes − caja − inversiones a corto. Si EV ≤ 0, F5 y F6 son N/A.

`Value_raw` = 0,40·z(F5) + 0,35·z(F6) + 0,25·z(F7)

**Seguridad → `Z_S`**

| ID | Métrica | Definición |
|---|---|---|
| `F8` | Piotroski F-score | 9 condiciones binarias, FY₀ frente a FY₋₁: (1) ROA > 0; (2) CFO > 0; (3) ΔROA > 0; (4) CFO/AvgAssets > ROA; (5) Δ(deuda LP / AvgAssets) < 0, o deuda LP = 0 en ambos; (6) Δ ratio de liquidez > 0; (7) acciones en circulación FY₀ ≤ FY₋₁; (8) Δ margen bruto > 0; (9) Δ rotación de activos > 0. ROA = BN / AvgAssets. Si las 9 son calculables, F = cumplidas. Si hay 7 u 8 calculables: F = ⌊9 × cumplidas / calculables⌋ (truncado hacia abajo: con datos incompletos se presume lo menos favorable; p. ej. 4 de 8 → ⌊4,5⌋ = 4). Si hay menos de 7, F es N/A (y G5 no se cumple) |
| `F9` | Accruals (Sloan) | (BN − CFO)_TTM / AvgAssets. Orientación (−) |
| `F10` | Cobertura | EBIT_TTM / gastos financieros_TTM, tope 50; gastos ≈ 0 → 50. Gastos con la misma cascada que G4; si quedan N/A, se aplica N8 (ADR-0004) |

`Safety_raw` = 0,40·z(F8) + 0,35·z(−F9) + 0,25·z(F10)

**Momentum → `Z_M`** (precio TR)

| ID | Métrica | Definición |
|---|---|---|
| `F11` | Momentum 12-1 | P_{t−21} / P_{t−252} − 1 |
| `F12` | Momentum 6-1 | P_{t−21} / P_{t−126} − 1 |

`Momentum_raw` = 0,6·z(F11) + 0,4·z(F12)

Excluir el último mes es deliberado: el retroceso reciente que buscamos para entrar no penaliza el momentum.

**Tendencia → `Z_T`**

| ID | Métrica | Definición |
|---|---|---|
| `F13` | Regresión logarítmica | MCO de ln(P_TR) sobre k = 1…126 (últimas 126 sesiones). β × 252 (pendiente anualizada) y R² |
| `F14` | Estructura de medias (precio operativo) | MAState = 1 si C > SMA50 > SMA200; 0,5 si C > SMA200 y SMA50 ≤ SMA200, o si C > SMA200 y SMA50 > SMA200 pero C ≤ SMA50 (retroceso en tendencia, ADR-0004); 0 si C ≤ SMA200 |

`Trend_raw` = 0,4·z(β) + 0,2·z(R²) + 0,4·z(MAState)

### 4.3 Beneish M-score (datos anuales FY₀ frente a FY₋₁)

```
M = −4,84 + 0,920·DSRI + 0,528·GMI + 0,404·AQI + 0,892·SGI + 0,115·DEPI
          − 0,172·SGAI + 4,679·TATA − 0,327·LVGI
```

| Índice | Definición |
|---|---|
| DSRI | (Cuentas a cobrar / Ventas)₀ / (Cuentas a cobrar / Ventas)₋₁ |
| GMI | Margen bruto₋₁ / Margen bruto₀ |
| AQI | [1 − (Activo corriente + Inmovilizado material neto + Valores negociables) / Activo total]₀ / [ídem]₋₁ |
| SGI | Ventas₀ / Ventas₋₁ |
| DEPI | [Amort. / (Amort. + Inmov. material neto)]₋₁ / [ídem]₀ |
| SGAI | (Gastos generales / Ventas)₀ / (Gastos generales / Ventas)₋₁ |
| LVGI | [(Pasivo corriente + Deuda LP) / Activo total]₀ / [ídem]₋₁ |
| TATA | (Beneficio de operaciones continuadas − CFO)₀ / Activo total₀ |

Coeficientes y umbrales congelados en el YAML (`scores.beneish`). Si un índice no es calculable (p. ej., sin coste de ventas o sin SG&A), M es N/A: sin penalización y G7 se cumple. Si un denominador es 0, el índice no es calculable.

Bandas: M ≥ −1,78 → **alerta**; −2,22 ≤ M < −1,78 → **zona gris**; M < −2,22 → sin alerta.

### 4.4 Puntuaciones y rangos

Φ = función de distribución normal estándar.

```
ConvictionScore  = 100 · [ 0,30·Φ(Z_Q) + 0,15·Φ(Z_V) + 0,10·Φ(Z_S)
                         + 0,30·Φ(Z_M) + 0,15·Φ(Z_T) ]  + Pen_Beneish    → recorte [0, 100]

FundamentalScore = 100 · [ 0,30·Φ(Z_Q) + 0,15·Φ(Z_V) + 0,10·Φ(Z_S) ] / 0,55

Pen_Beneish = −8 si alerta ; −3 si zona gris ; 0 en otro caso o si M es N/A
```

- **Rangos** (percentil 0–100 dentro del universo elegible; 100 = mejor): `ConvRank` (de ConvictionScore), `FundRank` (de FundamentalScore), `MomRank` (de Z_M). Fórmula: PR = 100 · (r − 1) / (n − 1), donde r es el rango ascendente (1 = peor) con **empates promediados** y n el número de empresas con valor no N/A; si n = 1, PR = 100. Los N/A no tienen rango. **ConvictionScore es N/A si cualquiera de sus cinco bloques es N/A; FundamentalScore es N/A si lo es Calidad, Valoración o Seguridad.** Esas empresas no cuentan en n (ni en el rango correspondiente). Una posición abierta sin ConvRank (por un bloque N/A o por haber dejado de ser elegible) cuenta como ConvRank < 40 a efectos de X6. Los umbrales se comparan sin redondear (`≥ 80` incluye el 80 exacto; `< 40` lo excluye).
- **Pesos**: 55 % fundamentales y 45 % momentum y tendencia. Hipótesis a priori, no óptimo estimado. `VALIDATION.md` la compara con pesos iguales.

### 4.5 Clasificación (informativa, para la web)
| ConvRank | Etiqueta |
|---|---|
| ≥ 90 | Prioritaria |
| 80–89 | Candidata |
| 60–79 | En vigilancia |
| 40–59 | Neutral |
| < 40 | Evitar |

---

## 5. Capa 3 — Entrada

### 5.1 Selección (todas obligatorias)
| ID | Regla |
|---|---|
| `C1` | ConvRank ≥ 80 (≥ 90 en `DEFENSIVE`) y ningún bloque N/A |
| `C2` | FundRank ≥ 50: unos fundamentales flojos no se compensan con momentum |
| `C3` | MomRank ≥ 50: unos buenos fundamentales sin persistencia de precio no bastan |
| `C4` | C > SMA200 **y** SMA50 > SMA200 **y** SMA200_t > SMA200_{t−20} |

### 5.2 Setup de retroceso (todas obligatorias)
| ID | Regla | Lógica |
|---|---|---|
| `P1` | D50_t ∈ [−1,5 ; +0,5] | El precio está en la zona de la SMA50 |
| `P2` | max(D50_s) en las 20 sesiones anteriores a `t` ≥ +1,5 | Viene de estar extendido: es un retroceso, no un precio que se mueve de lado alrededor de la media |
| `P3` | min(RSI14) en las 5 últimas sesiones ∈ [35, 50] | Enfriado sin colapso (< 30 suele indicar ruptura de tendencia) |
| `P4` | media(V, 5) ≤ 0,9 · media(V, 50) | Retroceso con volumen decreciente. **Hipótesis de ejecución H1**, sometida a ablación |

### 5.3 Vetos (cualquiera descarta la señal)
| ID | Veto |
|---|---|
| `V1` | Resultados previstos en las 10 sesiones siguientes a `t`. Si la fecha es desconocida y los últimos resultados tienen > 80 días naturales, se asumen inminentes |
| `V2` | R > 3,0·ATR14 **o** R / P_trigger > 10 % (R en §5.5) |
| `V3` | Hueco bajista (apertura < mínimo anterior − 2·ATR14) en las 10 últimas sesiones: posible noticia, revisión manual |
| `V4` | Bandera de calidad de datos en el ticker |
| `V5` | Ya existe posición abierta o señal pendiente del mismo ticker |
| `V6` | Venta con pérdidas del mismo ticker en los últimos dos meses (fecha a fecha). Con la regla española de los dos meses (art. 33.5.f LIRPF), recomprar en ese plazo **aplaza** la pérdida fiscal hasta vender las acciones nuevas. Activado por defecto |

### 5.4 Orden de entrada (stop-limit de compra, válida durante la semana de ejecución)
| ID | Regla |
|---|---|
| `E1` | Precio de activación `P_trigger` = max(H_t, H_{t−1}) + 0,1·ATR14_t |
| `E2` | Precio límite `P_limit` = P_trigger + 0,5·ATR14_t. No se persigue el precio |
| `E3` | **Activación**: primera sesión de la semana de ejecución con H ≥ P_trigger. Una vez activada, la orden es una orden límite a P_limit hasta el final de la semana |
| `E4` | **Ejecución** (también es el modelo del backtest): si la apertura de la sesión de activación ≤ P_limit → precio = max(apertura, P_trigger). Si la apertura > P_limit → solo se ejecuta si, ese día o los siguientes de la semana, L ≤ P_limit, a precio P_limit (o a la apertura si es inferior). Si no, `GAPPED_OVER` |
| `E5` | **Invalidación**: si antes de activarse alguna sesión cierra por debajo de Stop_0 → se cancela (`INVALIDATED`) |
| `E6` | Sin activación al cierre de la semana → `EXPIRED` |
| `E7` | El tamaño se calcula con P_trigger y R (§7). Si la ejecución es peor que P_trigger, el riesgo real (precio de ejecución − Stop_0) se registra; Stop_0 no cambia |

### 5.5 Stop inicial
| ID | Regla |
|---|---|
| `K1` | Stop_0 = min(L de las 10 últimas sesiones) − 0,5·ATR14_t |
| `K2` | Suelo de ruido: si P_trigger − Stop_0 < 1,5·ATR14_t → Stop_0 = P_trigger − 1,5·ATR14_t |
| `K3` | R = P_trigger − Stop_0 (riesgo por acción, USD) |
| `K4` | Tras la ejecución, Stop_0 se coloca **en el broker** como orden stop de venta GTC ese mismo día |

### 5.6 Lista de vigilancia (informativa)
Empresas con C1–C4 cumplidas que **no** tienen setup completo. Se publican con las reglas P que fallan y su distancia al umbral (p. ej. "P1: D50 = +1,9, necesita ≤ +0,5"). No generan órdenes.

---

## 6. Capa 4a — Régimen de mercado (se calcula en `t`)

| Entrada | Definición |
|---|---|
| `R1` | Cierre de SPY (precio operativo) > SMA200(SPY) |
| `R2` | Breadth200 |
| `R3` | VIXratio5 = **media de los cocientes diarios** VIX_s / VIX3M_s (FRED: `VIXCLS`, `VXVCLS`). Se toman las sesiones con ambos datos **dentro de las 10 últimas sesiones**, y de ellas las 5 más recientes; si hay 3 o 4, se promedian esas; nunca se busca más atrás. Con menos de 3, R3 es N/A, la condición de `STRESS` se considera no cumplida y `dq` avisa |

| Estado | Condición (en orden; gana la primera que se cumple) | Máx. posiciones | Riesgo/operación | Exposición bruta máx. | Entradas/semana | Umbral C1 |
|---|---|---|---|---|---|---|
| `STRESS` | no R1 **y** Breadth200 < 25 % **y** VIXratio5 > 1,05 | — | — | — | **0** | — |
| `DEFENSIVE` | no R1 **o** Breadth200 < 40 % | 6 | 0,50 % | 50 % | 2 | ConvRank ≥ 90 |
| `NEUTRAL` | R1 **y** Breadth200 ∈ [40 %, 60 %) | 9 | 0,75 % | 75 % | 3 | ConvRank ≥ 80 |
| `RISK_ON` | R1 **y** Breadth200 ≥ 60 % | 12 | 1,00 % | 100 % | 4 | ConvRank ≥ 80 |

- El régimen **no obliga a vender** (evita rotación y fiscalidad): limita las entradas nuevas. Si la exposición actual supera el máximo, no se abre nada hasta bajar de él.
- En `STRESS`: cero entradas nuevas; las posiciones abiertas se mantienen con sus reglas de salida; el stop Chandelier de todas pasa a k = 2,0 desde la primera sesión tras `t`. Al salir de `STRESS`, k vuelve a 3,0, pero el stop nunca baja (X2), así que el nivel ya alcanzado se conserva. Las órdenes de entrada pendientes de la semana anterior ya habrán expirado (E6).
- Las señales bloqueadas por régimen se registran como *sombra*.

---

## 7. Capa 4b — Tamaño y cartera

| ID | Regla |
|---|---|
| `M1` | **Capital** = valor del satélite en EUR al cierre de `t` (efectivo + posiciones a precio de mercado × EURUSD) |
| `M2` | Riesgo por operación = el del régimen; durante el **rodaje** (8 semanas desde la primera operación real), como máximo 0,5 % |
| `M3` | Peso objetivo = exposición bruta máx. del régimen / máx. posiciones (= 8,33 % en todos los regímenes) |
| `M4` | Acciones = floor( min( Capital · riesgo · EURUSD / R ; Capital · peso_objetivo · EURUSD / P_trigger ) ). Si el resultado es 0, no se opera |
| `M5` | Posiciones abiertas + órdenes pendientes ≤ máximo del régimen; exposición bruta tras la entrada ≤ máximo del régimen |
| `M6` | Máximo 3 posiciones y 30 % del nominal por sector GICS |
| `M7` | Riesgo abierto total Σ max(0, precio − stop vigente) × acciones ≤ 8 % del capital |
| `M8` | Correlación de 120 sesiones de retornos diarios (TR) > 0,75 con una posición abierta o una señal ya aceptada → solo la de mayor ConvictionScore. Con ≥ 60 sesiones comunes se calcula con las disponibles; con menos de 60, M8 no se aplica (ADR-0004) |
| `M9` | Entradas nuevas por semana ≤ las del régimen |
| `M10` | **Interruptor de emergencia**: drawdown del satélite (EUR, al cierre diario) ≥ 15 % desde máximos → sin entradas nuevas hasta revisión manual + ADR |

**Prioridad** cuando hay más señales que huecos: ConvictionScore descendente; en empate, menor R/ATR14.

**Qué límite actúa en la práctica:** el riesgo solo manda cuando la distancia al stop supera riesgo / peso_objetivo.

| Situación | Peso objetivo | Riesgo | El riesgo manda si el stop está a más de… |
|---|---|---|---|
| RISK_ON | 8,33 % | 1,00 % | 12 % → nunca, porque V2 veta stops > 10 % |
| NEUTRAL | 8,33 % | 0,75 % | 9 % |
| DEFENSIVE o rodaje | 8,33 % | 0,50 % | 6 % |

En `RISK_ON` la cartera es casi equiponderada al 8,33 %, con un riesgo efectivo por posición del 0,4–0,8 %. El 1 % es un techo, no un objetivo. En los regímenes defensivos y en el rodaje, el límite de riesgo reduce el tamaño de las acciones con stops amplios, lo que equivale a ponderar por volatilidad inversa sin tener que estimarla.

---

## 8. Salidas

| ID | Regla | Vigilancia | Ejecución |
|---|---|---|---|
| `X1` | **Stop vigente** en el broker (orden stop GTC) | Broker, durante la sesión | Automática en el broker |
| `X2` | **Stop Chandelier** (LeBeau): Stop_s = max(Stop_{s−1} ; HHE_s − k·ATR22_s ; BE si aplica), donde HHE = máximo desde la entrada. k = 3,0; k = 2,0 en `STRESS` o si D50_s > 3,0 (extensión). Solo sube, nunca baja | Diaria, al cierre | La orden del broker se actualiza antes de la apertura siguiente cuando el nuevo stop supera al vigente en ≥ 0,25·ATR14 |
| `X3` | **Breakeven**: si un cierre ≥ precio de ejecución + 1,5R → BE = precio de ejecución | Diaria | Vía X2 |
| `X4` | **Resultados**: si en la última sesión completa anterior a la publicación la ganancia no realizada < +1R → vender la mitad en la apertura de esa sesión. Si ≥ +1R → mantener. **Hora desconocida**: se asume antes de la apertura (la venta se adelanta una sesión) | Diaria (calendario) | Orden a mercado en la apertura |
| `X5` | **Deterioro fundamental**, evaluado **solo** en la primera revisión semanal tras un 10-Q/10-K nuevo: salida si FundRank < 30, **o** si se cumplen ≥ 2 de: ROIC_TTM < ROIC del TTM que termina **4 trimestres fiscales antes** (mismo trimestre fiscal del año anterior), con los valores tal como se publicaron entonces, − 5 pp; F-score ≤ F-score en la entrada − 2; Accruals > P90 de su sector con BN_TTM creciente; Beneish en alerta | Semanal | Apertura de la sesión siguiente a `t` |
| `X6` | **Pérdida de convicción** (histéresis): ConvRank < 40 en dos `t` consecutivos | Semanal | Ídem |
| `X7` | **Pérdida de tendencia**: cierre semanal < SMA200 diaria en dos `t` consecutivos | Semanal | Ídem |
| `X8` | **Tiempo**: (a) tras 40 sesiones con MFE < 1R → salida; (b) a las 52 semanas, y después cada 52 semanas, debe volver a cumplir C2–C4 con ConvRank ≥ 60; si no, salida (ADR-0004) | Semanal | Ídem |

- **Precedencia**, si coinciden: X1/X2 > X5 > X4 > X7 > X6 > X8.
- Tras una venta parcial (X4), las reglas siguen aplicándose a la mitad restante con el mismo stop.
- **No hay toma de beneficios a un objetivo fijo**: el momentum de medio plazo persiste, y la extensión se gestiona estrechando el stop (X2), no vendiendo.

---

## 9. Operativa del propietario

| ID | Cuándo | Qué |
|---|---|---|
| `O1` | Sábado | Leer el informe semanal: régimen, señales con su tamaño, salidas X5–X8, stops que hay que subir |
| `O2` | Lunes, antes de la apertura de EE. UU. (15:30 hora de Madrid) | Introducir las stop-limit de compra (P_trigger, P_limit, validez hasta el viernes, tamaño M4), las ventas de revisión semanal (a mercado en la apertura) y los stops actualizados |
| `O3` | Cada día con aviso | Si se ejecuta una compra: colocar el stop GTC (K4) y registrar la ejecución en la web. Subir stops (X2). Ventas por resultados (X4) |
| `O4` | Siempre | **Discrecionalidad solo para no ejecutar**: se puede no ejecutar una señal o salir antes, registrando el motivo. **Nunca** abrir lo que el sistema no da, ampliar tamaños ni bajar un stop |
| `O5` | Requisito del broker | Órdenes stop-limit de compra con validez de una semana y stop de venta GTC sobre acciones de EE. UU. Si el broker no las admite, hay que decidir una alternativa con ADR antes de operar |

---

## 10. Registro (inmutable)

Por cada señal se registra en el momento de crearla:
- versión de estrategia, `t` y régimen con sus tres entradas;
- el valor de **todas** las reglas G, C, P y V, se cumplan o no;
- los valores brutos y z de F1–F14, Z_Q…Z_T, Beneish, puntuaciones y rangos;
- P_trigger, P_limit, Stop_0, R, ATR14, EURUSD y tamaño teórico;
- git SHA del código.

También se registran las señales bloqueadas por régimen, por M5–M9 y por V2 (*sombras*), para medir el coste de oportunidad de cada filtro, y cada semana la **sección transversal completa** del universo elegible, para el IC en vivo. Las decisiones discrecionales (O4) se registran con su motivo.

---

## 11. Evaluación en vivo y revisión

Métricas por versión, separando cartera modelo (todas las señales) y cartera real:
- número de señales, tasa de activación, tasa de acierto, esperanza en R y profit factor;
- MAE/MFE;
- rentabilidad a 21/63/126/252 sesiones frente a SPY y al ETF del sector, en USD y en EUR;
- drawdown máximo y exposición media;
- **IC semanal** (Spearman frente al retorno a 13 semanas) de ConvictionScore y de cada bloque;
- deslizamiento real frente al supuesto.

Revisión obligatoria a las 30 señales cerradas y cada 6 meses (todos los números de esta sección están en `review` del YAML). La estrategia pasa a **"en revisión"** (sin entradas nuevas hasta ADR) si:
- esperanza < 0 R con ≥ 30 señales cerradas, o
- satélite en EUR < SPY en EUR − 10 pp en los últimos 12 meses, o
- IC medio de ConvictionScore a 13 semanas ≤ 0 durante 26 semanas seguidas, o
- se activa M10.

---

## 12. Fuera de v1 (y por qué)

| Elemento | Motivo |
|---|---|
| Modelo oculto de Márkov (HMM) para el régimen | Añade estimación y riesgo de sobreajuste; primero se valida el régimen determinista |
| OBV, desequilibrio de volumen, VWAP anclado, Connors RSI, Bandas de Bollinger | Sin evidencia robusta de valor incremental; se añadirían solo si suben el IC fuera de muestra |
| Kelly, incluido el fraccionario | Exige estimar rentabilidades esperadas y covarianzas por acción, algo poco fiable |
| Altman Z | Diseñado para manufactureras (1968) y engañoso con patrimonio negativo; G4 y F10 miden la solvencia de forma más directa |
| Amortización de deuda dentro de la retribución al accionista | No es una distribución al accionista; se usa la retribución neta |
| 25–40 posiciones | El propietario eligió 12; implica más riesgo idiosincrásico, aceptado conscientemente |
| Umbral absoluto de puntuación (≥ 75) | Una media de Φ tiende a 50 y su reparto cambia con la dispersión del mercado; un umbral por rango es estable |
| Compensar un bloque ausente con los demás | Una empresa sin fundamentales no puede puntuar solo por momentum (N8) |
| Financials y Real Estate | Requieren métricas propias (ROTE, CET1, FFO). V2 |

---

## 13. Supuestos y limitaciones

- Los stops no protegen de huecos de apertura; V1, X4 y M7 mitigan, no eliminan.
- Calidad y momentum son factores conocidos y muy explotados; la ventaja esperada después de costes es modesta. El valor principal está en la disciplina, el control del riesgo y la auditoría.
- Con 12 posiciones, la dispersión frente al índice es alta aunque el sistema tenga ventaja.
- El efectivo sin invertir no rinde dentro del sistema y cuenta en contra frente a SPY.
- La validación histórica (unos 10–12 años con datos tal como se publicaron) tiene poca potencia estadística; ver `VALIDATION.md` §7.
- Fiscalidad española: cada venta tributa en la base del ahorro; los dividendos de EE. UU. llevan un 15 % de retención en origen con W-8BEN. V6 evita **aplazar** pérdidas al recomprar; no evita la fiscalidad. Una venta parcial con pérdidas dentro de los dos meses posteriores a la compra (X4) también aplaza esa pérdida hasta vender el resto.
- Divisa: niveles en USD, resultado en EUR.
- Esto es una herramienta personal, no asesoramiento financiero.

---

## Gobierno de la versión

- [x] Cada regla de `strategy_a_v1.yaml` está congelada y documentada; cualquier cambio requiere una nueva versión y su ADR. — 2026-11-12

La responsabilidad de las ejecuciones reales y la verificación de O5 con el bróker corresponde siempre al operador.
