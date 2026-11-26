# ANALYZER.md — Analizador de posiciones

Especificación del analizador del módulo Patrimonio (`docs/PORTFOLIO.md`). Los **números** viven en `pipeline/config/analyzer_rules_v1.yaml` (`analyzer-v1`, estado **PROVISIONAL**); este documento fija el **significado** de cada regla con los mismos IDs. Mismo gobierno que la estrategia: un umbral solo cambia con versión nueva + ADR + instantánea de tests, y **nunca** para que un veredicto acierte más.

> **PROVISIONAL**: ningún umbral se ha calibrado con datos. Son anclas razonables (varias reutilizan los números de STRATEGY: D50 ≥ +1,5 es "extendido", Chandelier 22/3). El propietario puede revisarlas **antes** de la primera medición; después, los cambios son versionados.

---

## 1. Principios

1. **El veredicto lo calcula un motor de reglas determinista y versionado.** Entrada: posición, precios, datos del radar y contexto de mercado. Salida: veredicto + puntuación + lista de reglas con valor, umbral y puntos.
2. **El LLM solo explica** (§6). Tiene prohibido cambiar el veredicto. Si falla, se muestra el veredicto sin explicación.
3. **Funciones puras** (`pipeline/src/radar/wealth/analyzer/`): sin red, sin disco, sin reloj. Reutilizan `features/indicators.py` (SMA, ATR, RSI, D50, barras semanales), `strategy/exits.py` y `strategy/stops.py` (X1–X8, Chandelier) y `regime.py`; los indicadores que faltan (OBV, días de distribución, divergencias) se añaden a `features/` con tests contra casos hechos a mano.
4. **Point-in-time**: el análisis de una fecha `as_of` solo usa datos conocidos a esa fecha (mismo contrato que el radar). Cada análisis queda guardado, inmutable, y se mide después (§7).
5. **No ejecuta órdenes ni da asesoramiento.** Es una ayuda de decisión personal; cada pantalla lo indica.
6. **Perfil por posición**, no por activo: un fondo indexado nunca recibe el trato de una acción.

| Perfil | Quién | Veredictos |
|---|---|---|
| `NUCLEO` | Fondos indexados (cubo `largo` por defecto) | `MANTENER` · `APORTAR_AQUI` · `REVISAR` |
| `RADAR` | Posiciones con `signal_id` (vinculadas a una señal de la estrategia A) | `MANTENER` · `REDUCIR` · `VENDER` (no existe `AÑADIR`, §3) |
| `LIBRE` | Todo lo demás (NVIDIA, ETH, BTC, otras acciones y cripto) | `MANTENER` · `VIGILAR` · `REDUCIR` · `VENDER` |

El perfil se asigna al crear la posición (`pf_instruments.analyzer_profile` por defecto; sobrescribible por posición) y se registra en cada análisis.

---

## 2. Perfil NÚCLEO (fondos indexados)

**Nunca emite `VENDER` por técnico** (el YAML lo valida: `VENDER` no puede aparecer). Un fondo indexado no se vende porque el gráfico se vea mal; se decide a qué fondo va la próxima aportación.

Entradas: peso actual de cada fondo en el **núcleo** (valor a mercado / valor del núcleo), `target_allocation` (la rellena el propietario), antigüedad del valor liquidativo, estado de coste.

| ID | Regla | Veredicto |
|---|---|---|
| `N1` | peso < objetivo − `band_underweight_pp` (2,0 pp) | `APORTAR_AQUI`. Si hay varios, el de **mayor desviación negativa** (en pp) es el destino de la próxima aportación y los demás quedan en `MANTENER` |
| `N2` | peso > objetivo + `band_overweight_pp` (5,0 pp) | `REVISAR`: se recomienda **dejar de aportar** a ese fondo hasta volver a la banda; no se sugiere vender (la venta de fondos tributa; el simulador de vender frente a traspasar es de P4) |
| `N3` | valor liquidativo con más de `nav_stale_days` (5) días | `REVISAR` (precio no fiable) |
| `N4` | coste con origen pendiente o traspaso sin confirmar (`cost_status ≠ completo`) | `REVISAR` |
| `N5` | sin `target_allocation` para el fondo | `REVISAR` ("define tu asignación objetivo") |
| — | ninguna de las anteriores | `MANTENER` |

Precedencia: `N3` > `N4` > `N5` > `N2` > `N1` > `MANTENER`. La desviación se calcula con los pesos **tras** incluir la próxima aportación prevista si existe una plantilla recurrente (P4); hasta entonces, sin ella.

## 3. Perfil RADAR (posiciones con `signal_id`)

Reutiliza **tal cual** las reglas de salida X1–X8 de `docs/STRATEGY.md` §8 con las funciones existentes de `strategy/`. El analizador **no** añade reglas ni cambia umbrales: traduce el estado que la estrategia ya calcula.

- Si alguna regla X se dispara, el veredicto es el de `radar.fired_verdict` (X4 → `REDUCIR` porque vende la mitad; el resto → `VENDER`). Si coinciden varias, manda la precedencia de STRATEGY §8: X1/X2 > X5 > X4 > X7 > X6 > X8.
- Si no se dispara ninguna: `MANTENER`.
- **Regla más cercana a dispararse**: para cada regla se calcula una **proximidad** en [0, 1] (0 = lejos, 1 = disparada) y se muestra la mayor, con su valor y umbral. Se destacan las que superan `near_trigger_proximity` (0,75).

| Regla | Proximidad |
|---|---|
| X1 stop vigente | 1 − (cierre − stop) / (cierre_entrada − stop_0), acotada a [0, 1] (0 con el cierre en la entrada o por encima) |
| X2 Chandelier | misma fórmula con el stop Chandelier vigente |
| X4 resultados | 1 si hay resultados mañana y la ganancia no realizada < +1R; si no, 1 − sesiones_hasta_resultados / 5 con el mismo criterio de ganancia; 0 si la ganancia ≥ +1R |
| X5 fundamental | 1 si FundRank < 30; si no, (50 − FundRank) / 20 acotada a [0, 1] |
| X6 convicción | ConvRank < 40 en dos `t` seguidos = 1; en uno solo, 0,75; si no, (60 − ConvRank) / 20 acotada |
| X7 tendencia | cierre semanal bajo SMA200 en dos `t` seguidos = 1; en uno solo, 0,75; si no, 1 − (cierre / SMA200 − 1) / 0,10 acotada |
| X8 tiempo | (a) sesiones_mantenidas / 40 si MFE < 1R; (b) semanas desde la señal / 52 hacia la revisión |

Las proximidades son **informativas**: no generan veredicto por sí solas.

**Implementación (2026-11-13): el analizador no porta X1–X8.** Lee el estado que el radar ya guarda (`positions`, `signals`, `signal_events`, `scores_weekly`; `web/lib/wealth/analyzer/radar-state.ts`) y lo traduce: un evento de salida del radar (`STOPPED`/`CLOSED`, `FUND_EXIT`, `CONVICTION_EXIT`, `TREND_EXIT`, `TIME_EXIT`, `EARNINGS_REDUCE` de la semana) dispara su regla y el veredicto sale de la precedencia anterior. Lo que no se pueda leer (stop vigente, precio de entrada, ranking reciente) queda como «sin dato» y se anota. Los pocos números que usa (C1–C4, X5, X6, Beneish) son un espejo de `strategy_a_v1.yaml` con un test que falla si difieren.

La misma lectura alimenta dos banderas de `LIBRE` sobre acciones del S&P 500: `radar_entry_rules_failed` (¿incumpliría hoy C1–C4 como señal nueva? C1 sin umbral en STRESS → «sin dato») y `x5_triggered` (FundRank < 30, o 2 disparadores secundarios; de los cuatro solo se leen ROIC —contra la fila de hace ~52 semanas— y Beneish; F-score y devengos son N/A y, como en la estrategia, N/A no dispara). Sin fila de `scores_weekly` de los últimos 14 días, ambas quedan en «sin dato».

**No existe `AÑADIR` en el perfil `RADAR`** (corregido el 2026-11-13). La versión anterior lo condicionaba a una señal activa en `signals`, pero el veto **V5** de STRATEGY §5 (vetos de entrada) impide emitir una señal nueva mientras haya una posición abierta del mismo ticker, y la estrategia A-1.0 **no piramida**: la condición era un camino imposible. Los veredictos de `RADAR` son solo `MANTENER · REDUCIR · VENDER`. Quien quiera aportar más a un valor que ya tiene en cartera lo decide fuera del analizador (y, si el radar vuelve a señalarlo tras cerrar la posición, será una señal nueva con su tamaño según STRATEGY §7). `AÑADIR` tampoco lo emiten `LIBRE` ni `NUCLEO` (este último tiene `APORTAR_AQUI`, que reparte aportaciones nuevas entre fondos; no es añadir a una posición de acción).

## 4. Perfil LIBRE (puntuación de agotamiento y riesgo de techo)

Puntuación **0–100**: alto = más riesgo de techo. Es un detector de **agotamiento**, no un sistema de entrada ni de venta por precio objetivo (STRATEGY §8 explica por qué la extensión se gestiona estrechando el stop, no vendiendo; aquí la posición no tiene stop del radar).

Cada regla suma puntos: `linear` (0 puntos en `lo`, todos en `hi`, lineal entre ambos; `hi < lo` = descendente) o `flag` (todos o ninguno). `Score = 100 · puntos / denominador`. **El denominador solo depende de la clase de activo**: 100 para empresas del S&P 500 y **85** para el resto (`fundamentales`, 15 puntos, no aplica). **Un dato que falta nunca reduce el denominador**: suma 0 puntos sobre ese mismo denominador y se lista como «sin dato» (nunca se rellena ni se interpola). Así, quitar datos solo puede **bajar** el score, nunca inflarlo, y los umbrales fijos 35/55/75 no cambian de significado según la disponibilidad de datos (implementación de referencia y test: `pipeline/src/radar/wealth/libre_score.py`, `tests/test_libre_score.py`).

> Consecuencia a tener presente (**PROVISIONAL**): para un activo que no es del S&P 500 el score se reescala por 100/85, de modo que los umbrales 35/55/75 equivalen a 29,75/46,75/63,75 puntos brutos. Es deliberado (el máximo alcanzable sigue siendo 100) y se revisará con los 30 episodios de §7.

### 4.1 Componentes y reglas

| Componente (máx.) | Regla | Definición | Puntos |
|---|---|---|---|
| **Extensión** (25) | `rsi_weekly` | RSI(14) de Wilder sobre barras semanales, de 65 a 80 | 7 |
| | `d50_atr` | D50 diario = (C − SMA50) / ATR14 (STRATEGY §2.4), de 1,5 a 4,5 | 7 |
| | `dist_sma200_pct` | C / SMA200 − 1, de 20 % a 50 % | 6 |
| | `consecutive_up_weeks` | semanas seguidas con cierre semanal mayor que el anterior, de 5 a 10 | 5 |
| **Agotamiento** (25) | `rsi_divergence_weekly` | el cierre semanal marca un máximo de 26 semanas pero el RSI semanal es menor que en el máximo de precio anterior (**el pico local más alto de la ventana**: un cierre mayor que los de las semanas contiguas; sin pico anterior no hay divergencia) | 8 |
| | `volume_climax` | volumen semanal ≥ 2 × la media de 20 semanas, cierre en el 40 % inferior del rango semanal y máximo de 26 semanas | 6 |
| | `distribution_days` | de las últimas 25 sesiones, las que cierran −0,2 % o peor con volumen mayor que el de la sesión anterior; de 3 a 7 | 6 |
| | `obv_divergence` | máximo de 13 semanas en precio sin máximo de 13 semanas en OBV (acumulado diario: +volumen si cierra al alza, −volumen si a la baja) | 5 |
| **Ruptura** (25) | `chandelier_break` | cierre < Chandelier (máximo de 22 sesiones − 3 · ATR22; `strategy/stops.py`) | 10 |
| | `weekly_close_below_sma50` | último cierre semanal cerrado < SMA50 **diaria** en la fecha de ese cierre (STRATEGY §8, X7; no una media de 50 semanas) | 8 |
| | `weekly_close_below_sma200` | último cierre semanal cerrado < SMA200 **diaria** en la fecha de ese cierre (cripto: 290 días) | 7 |
| **Fundamentales** (15, solo S&P 500) | `fund_rank` | FundRank del radar, de 50 a 25 (descendente) | 4 |
| | `conv_rank` | ConvRank del radar, de 50 a 25 (descendente) | 3 |
| | `x5_triggered` | X5 se dispararía con los datos vigentes (`strategy/exits.py::x5_triggers`) | 4 |
| | `earnings_within_sessions` | resultados en ≤ 3 sesiones | 2 |
| | `radar_entry_rules_failed` | hoy no cumpliría las condiciones de entrada C1–C4 del radar (si fuese una señal nueva) | 2 |
| **Sentimiento** (10, **solo suma**) | `vix` | VIX, de 20 a 35 | 4 |
| | `vix_vix3m` | VIX / VIX3M, de 1,00 a 1,15 | 3 |
| | `breadth200` | Breadth200 del radar, de 50 % a 30 % (descendente) | 3 |

El sentimiento **solo suma**: ningún valor del mercado resta puntos (un VIX bajo no "tranquiliza" una posición extendida).

### 4.2 Veredicto

| Condición | Veredicto |
|---|---|
| Score < `vigilar_min` (35) | `MANTENER` |
| 35 ≤ Score < `reducir_min` (55) | `VIGILAR` |
| 55 ≤ Score < `vender_min` (75) | `REDUCIR` |
| Score ≥ `vender_min` (75) **y** puntos de `ruptura` ≥ `vender_requires_ruptura_points` (10) | `VENDER` |
| Score ≥ 75 sin ruptura activa | `REDUCIR` (agotamiento sin confirmación de ruptura) |

`AÑADIR` **no** existe en `LIBRE`. La puntuación se calcula sobre datos al cierre del día; las barras semanales usan la semana en curso solo si está cerrada (si no, la última cerrada).

### 4.3 Aplicación a cripto

BTC y ETH usan las mismas reglas con las series diarias de CoinGecko (OHLCV si existe, si no solo cierres: `d50_atr`, `chandelier_break` y `volume_climax` necesitan OHLC y volumen; **sin dato suman 0 sobre el mismo denominador y se listan como "sin dato"**). `fundamentales` no aplica (denominador 85).

**Contrato de calendario (comparabilidad de ventanas).** Los umbrales están pensados para acciones (~252 sesiones al año). La cripto cotiza 24/7 (365 días al año): 200 días naturales no cubren el mismo horizonte económico que la SMA200 de sesiones. Para que el mismo horizonte signifique lo mismo, las ventanas **diarias** se convierten con `calendar` del YAML: `ventana_cripto = round(N · 365 / 252)` (redondeo al alza en .5).

| Regla diaria | Acciones (sesiones) | Cripto (días naturales) |
|---|---|---|
| `dist_sma200_pct` (SMA200) | 200 | 290 |
| `d50_atr` (SMA50, ATR14) | 50 / 14 | 72 / 20 |
| `chandelier_break` (máximo 22, ATR22) | 22 | 32 |
| `distribution_days` (ventana) | 25 | 36 |

- Los **indicadores semanales** (RSI(14) semanal, SMA50/SMA200 semanales, máximos de 26 y 13 semanas, media de 20 semanas, semanas consecutivas al alza) **no se escalan**: el año tiene 52 semanas en ambos mercados. La barra semanal de cripto es la semana UTC lunes–domingo; solo cuenta cuando está cerrada.
- `distribution_days` es un **recuento**: el número de días en 36 días naturales no es comparable con el de 25 sesiones. Se normaliza a la escala de 25 barras antes de aplicar `lo=3, hi=7` (`recuento · 25 / 36`).
- `equivalent_window` y `count_per_original_window` (`libre_score.py`) fijan el contrato y tienen tests; el motor en TypeScript de P3 debe reproducir los mismos casos. **PROVISIONAL**: los umbrales de extensión están pensados para acciones; la volatilidad de la cripto hará que `LIBRE` puntúe más alto con más frecuencia. Se valorará tras 30 casos (§7) si procede un perfil `CRIPTO` propio (versión nueva).

## 5. Datos de entrada

| Dato | Fuente |
|---|---|
| Precios diarios (acciones y ETF) | `pf_prices` (Alpaca) o `prices_daily` del radar si es del S&P 500 |
| Precios diarios (cripto) | `pf_prices` (CoinGecko) |
| Valor liquidativo de fondos | `pf_prices` (gestora o manual con aviso de antigüedad) |
| Rangos, X5, calendario de resultados, VIX/VIX3M, Breadth200, régimen | tablas del radar (solo lectura): `scores_weekly`, `earnings_calendar`, `macro_daily`, `regime` |
| Noticias de la empresa | Finnhub (solo para el LLM) |
| Último 10-Q / 8-K | EDGAR (solo para el LLM; reutiliza `llm/sections.py`) |

**Estado de la implementación (P3, motor en `web/lib/wealth/analyzer/`)**: las acciones del S&P 500 (NVIDIA) usan OHLCV de `prices_daily`; BTC y ETH usan el OHLCV que Yahoo ya devuelve y que «Actualizar precios» guarda en `pf_prices` (`open/high/low/volume`; la primera pulsación tras la migración rehace los 5 años), con lo que `d50_atr`, `chandelier_break`, `volume_climax`, `distribution_days` y `obv_divergence` se calculan; los fondos solo tienen cierres y esas reglas siguen en «sin dato». El nivel del VIX sale de `^VIX` (Yahoo, seudo-instrumento `VIX` en `pf_prices`), porque `macro_daily` no tiene esa serie y la web no escribe en ella. `x5_triggered` y `radar_entry_rules_failed` (estado del radar) siguen «sin dato» hasta conectarlos. `weekly_close_below_sma200` necesita 200 sesiones diarias (290 días en cripto). Una semana cuenta como cerrada el viernes (acciones) o el domingo UTC (cripto).

Cada análisis guarda además la **fecha de cada dato** usado, para que un precio caducado sea visible.

## 6. Explicación por LLM

Entrada: un JSON con el **veredicto ya calculado**, las reglas (nombre, valor, umbral, puntos), los datos de la posición (cantidad, coste, P&L, peso), las noticias de Finnhub y el último 10-Q/8-K de EDGAR (recortado como en SPEC §7).

Salida (JSON validado con pydantic):

```json
{
  "verdict_echo": "REDUCIR",
  "summary": "string, máximo 120 palabras, en español",
  "factors": [{"factor": "string", "source": "regla:rsi_weekly | noticia:<id> | edgar:<accession#sección>"}],
  "watch": ["qué vigilar, string"],
  "disagreement": {"disagrees": false, "reason": "string"},
  "confidence": "low|medium|high"
}
```

Reglas:
- `verdict_echo` debe ser **idéntico** al veredicto del motor; si no, la explicación se descarta y se muestra solo el veredicto ("sin explicación disponible").
- `disagreement` permite al modelo **discrepar** (p. ej. "la ruptura coincide con unos resultados que invalidan la señal técnica") sin cambiar el veredicto; se muestra aparte, etiquetado como opinión del modelo.
- Toda afirmación lleva `source`; una fuente que no sea una regla del motor, una noticia entregada o una etiqueta `accession#sección` entregada invalida el JSON. Resumen > 120 palabras invalida el JSON. Un reintento; si falla, se guarda el error.
- No se le dan precios objetivo ni recomendaciones; el prompt prohíbe recomendar comprar o vender. Versión del prompt en la clave de caché.
- **Coste**: reutiliza `FallbackClient` y el tope `LLM_MONTHLY_BUDGET_USD` del radar (SPEC §7); el gasto del analizador cuenta contra el mismo presupuesto mensual (**PROVISIONAL**: partida propia si el radar y el analizador compiten). Caché por (posición, fecha, versión de reglas, versión de prompt).
- **Implementado (P3)**: botón **Explicar** por posición en `/patrimonio/analizador` (Server Action `explainAnalysis`). Reutiliza el cliente `Gemini` + respaldo `DeepSeek` de `/ticker` (`lib/llm/client.ts`, configuración en `lib/llm/env.ts`), el mismo tope diario y el mismo presupuesto mensual (las explicaciones cuentan en `llmUsage`). La salida se valida (`lib/llm/explain.ts`): `verdict_echo` idéntico al del motor, resumen ≤ 120 palabras, cada `source` un id entregado (`pos.*`, `regla:<componente>.<regla>`, `news.*`, `edgar.*`), 1 reintento; si falla, se guarda el error y se muestra solo el veredicto. Se guarda en `pf_analysis_explanations` (insert-only, apunta al análisis inmutable). `disagreement` se muestra aparte como opinión del modelo. Versión del prompt: `analyzer-explain-v2`.
- **Contexto y verificación (2026-11-13, tras revisar el análisis integral de DELL):** el modelo recibía cifras sueltas y concluía «convicción favorable» sin conocer el umbral, o leía un MomRank de 98 como fuerza actual cuando el 12-1 **excluye el último mes** a propósito (DELL caía un 35 % en un mes con MomRank 98). Ahora recibe, como hechos citables: el glosario y los umbrales (`ref.*`), el estado HOY de las reglas de entrada C1–C4 y de la zona de retroceso P1 (`rad.entrada.*`, calculado con las funciones y números del radar, sin reglas nuevas), el comportamiento a corto plazo (`tec.ret_1d`, `tec.ret_5d`, peor y mejor día de 20 sesiones, días desde el último cierre) y cada titular etiquetado «menciona / NO menciona a la empresa» (uno que no la nombra no puede ser fortaleza ni riesgo). El prompt exige que cada punto diga solo lo que dice su hecho (sin añadir «crecimiento», «demanda»…), que las contradicciones aparentes se expliquen y que lo que se vigila sea comprobable. **Verificación numérica determinista** (`lib/llm/context.ts`): cada cifra que el modelo cita se compara con el hecho que enlaza (fracción como porcentaje, millones, coma decimal); si no coincide hay un reintento con el detalle y, si persiste, la explicación se guarda con `checks` y se muestra el aviso «Cifras por verificar». No comprueba el significado (eso lo hace el prompt y el modelo profundo), solo que el número exista.
- **A fondo:** el botón **Explicar a fondo** (y **Analizar a fondo** en `/ticker`) llama a `deepseek-v4-pro` con el modo de razonamiento activado (`thinking: enabled`, `reasoning_effort: high`; modelo sustituible con `LLM_DEEP_MODEL`), solo de pago y dentro de `LLM_MONTHLY_BUDGET_USD` (misma clave `DEEPSEEK_API_KEY`; el presupuesto se comprueba con el peor caso a tarifa punta: 1,32 / 3,96 USD por millón de tokens de entrada / salida, máx. 24 000 de salida: el razonamiento **cuenta** contra ese tope y se factura como salida). Sin `response_format` (la documentación no dice si es compatible con el razonamiento); el JSON se extrae de la respuesta. Añade `analysis` (lectura paso a paso ≤ 450 palabras), `tensions` y `triggers` (qué cambiaría la lectura del motor, con umbrales de los hechos), todos con fuentes validadas. El veredicto sigue siendo del motor (`verdict_echo` idéntico) y el modelo no recomienda. Versión: `analyzer-explain-deep-v1` / `integral-deep-v1`. **Primera prueba real (DELL, 2026-11-13): fallo.** Con 12 000 tokens de salida el modelo los gastó todos razonando (2 peticiones de 12 000 = 0,10 USD) y no llegó a escribir el JSON («la respuesta no es JSON válido»). Corrección: tope de 24 000, `finish_reason = length` se detecta y se muestra como «agotó sus tokens razonando», **un solo intento** en modo profundo (sin reintento, para no gastar dos veces ni pasar de 300 s), tiempo límite de 270 s y una instrucción al modelo para razonar de forma compacta. El coste de una petición truncada sí se registra.
- **Lenguaje llano (2026-11-18, `analyzer-explain-v4` / `analyzer-explain-deep-v3`):** las explicaciones salían densas (ids internos como `chandelier_break` en el texto, el mismo dato repetido en resumen, lectura, factores y tensiones, párrafos con quince cifras) y la comprobación numérica daba falsos avisos, porque el modelo calculaba puntuaciones hipotéticas («si el RSI sube a 65, 36,47 %») que no están en ningún hecho. Cambios, solo en la capa de explicación (el veredicto, las reglas, `verdict_echo`, la validación de fuentes y el presupuesto no se tocan): (1) **escenarios deterministas** (`lib/llm/scenarios.ts`): para el perfil `LIBRE` el motor calcula, con `libreVerdict` y los umbrales de `PARAMS`, la puntuación y el veredicto si cada regla cambiara, y los entrega como hechos citables `esc.*`; el modelo los cita, no hace aritmética; (2) **glosario en lenguaje llano** (`lib/llm/labels.ts`): hechos `ref.regla.*` con el nombre y el significado de cada regla y `ref.libre.escala` con la lectura de la escala 0-100 y sus umbrales; un test falla si se añade una regla a `PARAMS` sin entrada en el glosario; (3) **prompt** para un lector sin formación financiera: frases cortas, sin ids ni nombres de código en el texto, como mucho cuatro cifras por párrafo, sin repetir datos entre secciones, tensiones como «por un lado… por otro…», `triggers` apoyados en un `esc.*`, resumen de 2-3 frases (≤ 80 palabras pedidas; el límite de validación sigue en 120) y lectura profunda en tres párrafos (≤ 300 palabras pedidas; límite 450); (4) **web** (`wealth-explanation.tsx`): secciones «Qué está pasando», «Lo que más pesa», «Lo que parece no cuadrar», «Qué haría cambiar la lectura del motor» y «Qué vigilar», fuentes con nombre legible (el id queda en el tooltip) y el aviso de cifras plegado. El esquema JSON guardado no cambia (no hay campos nuevos), así que las explicaciones anteriores se siguen mostrando.
- **Contexto de tendencia y evidencia (2026-11-18, `analyzer-explain-v5` / `analyzer-explain-deep-v4`):** el motor `LIBRE` mide riesgo de techo, no tendencia: puede decir `MANTENER` con el precio ya bajo su media diaria de 200 sesiones (290 días en cripto), porque sus reglas de ruptura usan el cierre semanal. Para que la explicación lo cuente sin tocar el veredicto, a las posiciones `LIBRE` se les entregan hechos `tend.*` (`lib/llm/trend.ts`): distancia del precio a su media larga, cambio de esa media en 21 sesiones (30 días en cripto), rendimiento a 12 meses (252 sesiones, 365 días en cripto) y una etiqueta descriptiva (`alcista` / `bajista` / `mixta`). Las ventanas son las que el analizador ya usa (`equivalentWindow`); **no se añade ninguna regla, umbral ni punto**, y el modelo describe la tendencia sin recomendar. Va con un glosario citable `ref.*` que resume la investigación con su alcance y sus límites. **Leídos enteros (2026-11-18):** Moskowitz, Ooi y Pedersen (2012, *J. Financial Economics* 104(2): signo del rendimiento a 12 meses, 58 futuros, 1985-2009, volatilidad objetivo del 40 %; pérdidas cuando una crisis termina), Hurst, Ooi y Pedersen (versión AQR 1880-2013: señales de 1, 3 y 12 meses en 67 mercados, Sharpe neto 0,77, caída máxima del 26,3 %, series simuladas antes de los futuros), Zhu y Zhou (2009, *JFE* 92: la media móvil aporta valor solo si los rendimientos son predecibles), Neely y coautores (2014, *Management Science*), Sullivan, Timmermann y White (1999, *J. Finance* 54: 7.846 reglas en el Dow Jones 1897-1996; en 1987-1996 sin evidencia de valor), Daniel y Moskowitz (2016, documento de trabajo NBER w20439: 14 de las 15 peores rentabilidades mensuales del momentum con el mercado en pérdidas los dos años previos) y Liu y Tsyvinski (documento de trabajo NBER w24877 de 2018, publicado en *RFS* 34(6), 2021: momentum a **1-4 semanas**, no a 12 meses; Bitcoin desde 2011, Ripple desde 2013, Ethereum desde 2015 y con efecto menos significativo). **Solo abstract o resumen secundario (texto completo inaccesible: SSRN 403, MIT 429, editorial 403):** Kaminski y Lo (2014, *J. Financial Markets*, cuándo un stop reduce pérdidas), Detzel y coautores (2021, *Financial Management* 50(1), precio/media móvil en Bitcoin), Zarattini, Pagani y Barbon (2025, no citado en el glosario) y el preprint de Arefev en SSRN (momentum cripto no distinguible de cero en 2016-2023; sin revisión por pares). Los documentos de trabajo pueden diferir de la versión publicada. La señal `tend.senales_positivas` usa los mismos horizontes de 1, 3 y 12 meses de Hurst et al., solo como descripción. Se presentan como promedios históricos, nunca como promesa para el activo, y el prompt prohíbe citar otros estudios. Si la tendencia contradice el veredicto, el modelo lo dice en `disagreement` («opinión del modelo»). Para `NUCLEO` se añade `ref.nucleo.veredictos` (qué significa cada veredicto de un fondo, con las bandas de `PARAMS`). **No se toca el radar ni el perfil `RADAR`: no reciben ni `tend.*` ni el glosario de tendencia.** La evidencia es sobre carteras diversificadas de futuros o sobre índices, con muestras cortas en cripto y resultados mixtos (Sullivan et al., Arefev): por eso el prompt exige presentar a favor y en contra, con el horizonte de cada hallazgo. Pendiente (**PROVISIONAL**): leer Kaminski-Lo, Detzel y Zarattini antes de apoyar en ellos cualquier regla futura; un eje de tendencia en el motor sería `analyzer-v2` con ADR y no está decidido.
- **Calendario de cripto en la explicación y sección de investigación (2026-11-18, `analyzer-explain-v6` / `analyzer-explain-deep-v5`):** tras la primera prueba real con BTC, la explicación mezclaba «un 10,1 % bajo la media de 200 días» con «un 8,75 % bajo la de 290»: el motor mide la cripto con ventanas equivalentes en calendario (72 / 290 / 32 días, §4.3), pero los hechos técnicos genéricos cuentan barras (200 barras = 200 días) con etiquetas de acciones («1m» = 21 barras, «52w» = 252), y el glosario nombraba la regla como «media de 200 días». Ahora: (1) para cripto se descartan esos hechos (`dropSessionWindowFacts`: `tec.ret_*`, `tec.sma*`, `tec.dist_sma*`, `tec.d50_atr`, `tec.chandelier_22_3`, `tec.*_52w`) y `tend.*` los sustituye, con rendimientos a 1, 3 y 12 meses y la caída desde el máximo de 12 meses en las mismas ventanas; (2) el glosario de reglas indica las dos ventanas («50 sesiones, 72 días en cripto»); (3) `pos.tipo_activo` avisa de que la cripto usa ventanas de calendario; (4) en «A fondo» el modelo puede añadir `evidence` (0-3 puntos, cada uno con un hecho `ref.*` como fuente, validado) que la web muestra como «Qué dice la investigación», con la nota de que son promedios de estudios y no predicen el activo. Sin cambios en el motor, el radar ni los umbrales.
- **Cuándo se genera** (**PROVISIONAL**, a decidir en P3): el motor corre a diario para todas las posiciones y guarda veredicto y puntuación; la explicación LLM se genera cuando cambia el veredicto, cuando hay una presentación nueva en EDGAR y bajo demanda con el botón **ANALIZAR**. Al decidir (2026-11-13) que el módulo no depende de Actions (ADR-0006 §4), **ANALIZAR es una Server Action** que ejecuta el motor en TypeScript en el servidor y, si hace falta explicación, llama al LLM; no hay cola ni agente. Los perfiles `NUCLEO` y `LIBRE` se calculan así (los indicadores ya están portados en `web/lib/indicators.ts`). Para `RADAR`, X1–X8 viven en Python (`strategy/exits.py`): en P3 se decide entre leer el estado que el radar ya guarda (`signal_events`, `scores_weekly`) o portar las reglas a TypeScript con un test de equivalencia contra las mismas fixtures.

## 7. Medición de los veredictos

Cada análisis se guarda en `pf_analyses` (inmutable, mismo patrón que `signals`: trigger que impide `UPDATE`/`DELETE`) con la versión de reglas y de prompt, y se mide a **4, 13 y 26 semanas** (`pf_analysis_outcomes`).

- **Rentabilidad posterior** del activo en EUR frente al benchmark (`tracking.benchmark`, **PROVISIONAL**: SPY convertido a EUR; alternativa: el fondo MSCI World del propio núcleo), y MFE/MAE.
- **Acierto de `VENDER` y `REDUCIR`** (**PROVISIONAL**): la rentabilidad a 13 semanas del activo es **menor** que la del benchmark. Para `MANTENER` en `LIBRE`: no se mide como acierto, solo se informa la distribución.
- **Tasa base**: proporción de ventanas de 13 semanas, en el mismo activo durante los 3 años anteriores al análisis, en que el activo rinde menos que el benchmark. Evita premiar a `VENDER` por activos que simplemente rinden menos.
- **Episodio de venta (`sell_episode`): unidad independiente del contraste.** Un mismo activo puede recibir `VENDER` muchos días o semanas seguidas mientras sigue abierto; esas filas **no** son observaciones independientes (comparten activo y ventana de 13 semanas), y contarlas inflaría `n` y haría parecer significativo lo que es una sola observación. La unidad es el **episodio**: los análisis consecutivos en `VENDER` sobre la misma posición cuentan como **1 episodio**, medido **desde la fecha de su primer `VENDER`** (rentabilidad a 4/13/26 semanas, MFE/MAE y tasa base se calculan desde esa fecha). Un episodio **termina** cuando el veredicto de la posición vuelve a `MANTENER` o cuando la posición se cierra; un `VENDER` posterior abre un episodio **nuevo**. Los análisis intermedios (`REDUCIR`, `VIGILAR`) ni lo cierran ni lo duplican. Los análisis se siguen guardando uno a uno en `pf_analyses`; solo el **recuento del contraste** agrupa por episodio. `REDUCIR` se informa con el mismo criterio, pero no entra en el contraste.
  - Limitación conocida (**PROVISIONAL**): episodios de **distintas** posiciones que coinciden en el tiempo (una caída general del mercado) tampoco son independientes; con n pequeño se informa junto al contraste, sin corregirlo.
- **Aviso "reglas en revisión"**: con ≥ `review_min_sell_episodes` (30) **episodios** `VENDER` con 13 semanas cumplidas desde su primer `VENDER`, si el contraste binomial **unilateral** de la tasa de acierto frente a la tasa base da p-valor > `review_alpha` (0,10), el analizador muestra "reglas en revisión" junto a `VENDER` (sigue calculando; la decisión de cambiarlas es del propietario, por ADR). El contraste y la tasa base son **PROVISIONALES**.
- `/patrimonio/analizador` muestra la tasa de acierto por perfil, veredicto y horizonte, con el número de **episodios** (sin porcentajes sueltos: siempre "k de n"; n son episodios, no filas de análisis).

**Implementación (2026-11-13):** la medición es **derivada**: `web/lib/wealth/analyzer/outcomes.ts` la recalcula en cada carga a partir de `pf_analyses` (inmutable) y `pf_prices`, de modo que no puede divergir y no hace falta la tabla `pf_analysis_outcomes`. Solo se miden `LIBRE` y `RADAR` (los veredictos de `NUCLEO` indican dónde aportar, no que el precio vaya a bajar). Se cuenta un análisis por posición y fecha de datos (volver a pulsar ANALIZAR el mismo día no suma). Un horizonte solo se mide cuando el último precio llega al final de la ventana; la tasa base exige ≥ 26 ventanas semanales. El cierre de la posición (fecha en que su saldo total llegó a 0 y sigue en 0, derivada del libro) también termina el episodio; los análisis posteriores al cierre no cuentan.

## 8. Casos y ejemplos de referencia (para los tests)

Los tests del motor (P3) usarán casos hechos a mano, uno por regla y uno por veredicto límite, entre ellos:

- `LIBRE` con RSI semanal 80, D50 4,5 y distancia a SMA200 50 % → componente `extension` con sus 25 puntos más 0 en el resto = Score 25 → `MANTENER` (la extensión sola no basta).
- Score 80 con 0 puntos de `ruptura` → `REDUCIR`, no `VENDER`.
- Score 75 con `chandelier_break` activo (10 puntos) → `VENDER`.
- Cripto sin volumen: reglas dependientes de volumen listadas como "sin dato", denominador = 100 − 15 = 85 (no aplica `fundamentales`) **y el mismo 85 con o sin volumen**; igual con denominador 100 para una empresa del S&P 500 (`test_missing_data_adds_zero_points_and_never_shrinks_the_denominator`).
- Ventanas de cripto: SMA200 → 290 días, SMA50 → 72, Chandelier → 32, distribución → 36 (`test_crypto_windows_cover_the_same_economic_horizon`).
- Episodios: `VENDER` los días 1, 2 y 3 sobre la misma posición = **1** episodio desde el día 1; `VENDER`, `MANTENER`, `VENDER` = **2**; `VENDER, REDUCIR, VENDER` sin `MANTENER` = **1** (test de P3).
- `NUCLEO` con un fondo +6 pp sobre objetivo y otro −3 pp bajo objetivo → el primero `REVISAR`, el segundo `APORTAR_AQUI`.
- `NUCLEO` jamás devuelve `VENDER` (test de propiedad).
- `RADAR`: X4 disparada y X6 en vigilancia → `REDUCIR`; si además se dispara X1 → `VENDER` (precedencia).
