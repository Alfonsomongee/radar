# ROADMAP.md — Plan de construcción

Reglas: una fase cada vez, en orden. Cada fase en su rama (`fase-N-nombre`). Una fase está hecha cuando se cumple su **"Hecho cuando"**, CI está en verde y las casillas están marcadas. Claude Code actualiza las casillas en el mismo commit que completa la tarea.

---

## Fase 0 — Andamiaje

- [x] Repo con la estructura de SPEC §3.1, `.gitignore`, `.env.example`, licencia privada
- [x] `pipeline/`: proyecto `uv` (Python 3.12), `ruff`, `pyright`, `pytest`, `hypothesis`, `typer`, `pydantic-settings`, `httpx`, `tenacity`, `pandas`, `pyarrow`, `duckdb`, `supabase`
- [x] CLI mínima: `radar --help`, `radar version`
- [x] Carga de configuración (`config.py`) desde variables de entorno y `config/settings.yaml`
- [x] `config/strategy_a_v1.yaml` (ya entregado): modelo pydantic que lo carga y valida, comprobación regla a regla contra STRATEGY.md (cualquier discrepancia se pregunta, no se corrige), instantánea en `tests/fixtures/` + `test_strategy_params_frozen`
- [x] `web/`: Next.js (App Router, TS estricto, Tailwind, shadcn/ui), página de inicio vacía
- [x] `supabase/`: proyecto creado, CLI configurada, migración inicial vacía
- [x] `.github/workflows/ci.yml`: lint, tipos y tests de Python y de la web
- [x] `docs/decisions/0000-plantilla.md` existe

**Hecho cuando:** CI en verde con un test trivial en cada lado; `radar --help` funciona.

---

## Fase 1 — Datos de mercado

Proveedores gratuitos según **ADR-0002** (0 €/mes) y DATA §1.

- [x] Interfaces de proveedores (DATA §2) + limitador con presupuestos por hora/día/mes + reintentos + guardado `raw/`; ajustes de proveedores en `settings.yaml` (el `raw/` es local; su copia en Storage va con el `Parquet store`)
- [x] `radar probe`: comprobaciones P1–P13 de ADR-0002 §5 con datos reales → resultados anotados en **ADR-0002** (alternativa PROVISIONAL si algo falla)
- [x] Adaptador Alpaca (principal en vivo): barras diarias multi-símbolo con `feed=sip` obligatorio + corporate actions
- [x] Adaptadores de respaldo con la misma interfaz: Massive (resumen diario, contraste) y yfinance
- [x] Series derivadas: precio operativo y precio TR a partir de barras sin ajustar + splits + dividendos (DATA §5.6), con tests
- [x] Adaptador Tiingo + descargador histórico incremental y reanudable (2012→) con presupuesto persistente; **arrancarlo en cuanto esté listo**, porque tarda ~2 meses naturales — **en marcha desde el 2026-11-12** (workflow `Backfill Tiingo`, cada 3 h)
- [ ] Adaptador FMP con la misma interfaz, desactivado por defecto (mes de pago opcional)
- [x] Constituyentes: actuales (`datasets/s-and-p-500-companies`, GICS y CIK; ADR-0002 P10) e históricos (`fja05680/sp500`) + tabla ticker-intervalo → CIK con correcciones manuales y test de cobertura
- [x] Normalización de símbolos por proveedor y deduplicación de doble clase (con tests)
- [x] `Parquet store` + descarga inicial completa + actualización incremental (por símbolo; 504 series desde 2016, Alpaca 503 + Massive 1)
- [x] EURUSD diario (BCE; respaldo FRED `DEXUSEU`, ADR-0002 P11)
- [x] Migración: `tickers`, `constituents_history`, `prices_daily`, `fx_daily`, `runs`
- [x] Publicación de los últimos 3 años en Postgres (`radar publish` y paso final de `radar run weekly`)
- [x] Paso `dq` con las comprobaciones de precios de DATA §6

**Hecho cuando:** `radar run weekly --to prices` reconstruye el universo completo, la actualización incremental tarda < 5 min y el informe `dq` sale sin errores.

---

## Fase 2 — Fundamentales point-in-time y filtro de calidad

- [x] Adaptador EDGAR: `companyfacts` (fuente principal) + `submissions` (`accepted_at` y detección de presentaciones nuevas)
- [x] Normalizador XBRL → campos canónicos con etiquetas alternativas (DATA §5.3), trimestres por diferencia y Q4 derivado (DATA §5.2), valores tal como se publicaron (DATA §4.2)
- [ ] Adaptador de estados financieros **solo para auditoría** (FMP gratis o yfinance, según P13 de ADR-0002)
- [x] Métricas brutas F1–F10 (STRATEGY §4.2) + Piotroski + Beneish + accruals + EV
- [x] Elegibilidad G1–G7 con detalle por regla
- [x] Refresco solo de las empresas con presentación nueva
- [x] Migración: `filings`, `fundamentals`, `metrics_snapshot` (`supabase/migrations/20261113172759_fundamentals_tables.sql`, aplicada el 2026-11-13; las rellena el run semanal)
- [x] Golden tests: 5 empresas calculadas a mano (incluida una con patrimonio negativo, p. ej. HD o MCD, y una sin coste de ventas reportado) — AAPL, MSFT, NVDA, MCD y BKNG; huecos de etiquetas en ADR-0008 (propuesto)
- [x] Comprobaciones `dq` de fundamentales (identidad contable, etiquetas no encontradas): 28 banderas en 353 empresas, universo elegible 209 → 205
- [ ] Auditoría cruzada EDGAR/auditor (depende del adaptador de auditoría)

**Hecho cuando:** los golden tests pasan con una tolerancia de ±0,5 pp y el universo elegible tiene 200–380 empresas (si no, ADR de calibración única, STRATEGY §0.5).

---

## Fase 3 — Indicadores, régimen y Estrategia A

- [x] `features/indicators.py` (STRATEGY §2.4) + golden tests frente a TA-Lib
- [x] Barras semanales, momentum 12-1 y 6-1, regresión logarítmica (β, R²), MAState, Breadth200
- [x] `features/normalize.py`: N1–N8 (winsorización, z robusto, contracción sectorial, re-estandarización de compuestos, regla de ausentes) con tests de cada caso límite (MAD = 0, sector con 1 empresa, bloque con < 60 % de peso)
- [x] `scoring.py`: Z_Q, Z_V, Z_S, Z_M, Z_T, ConvictionScore, FundamentalScore, penalización Beneish, rangos y clasificación
- [x] VIX/VIX3M desde FRED y `regime.py` (R1–R3, cuatro estados con sus límites)
- [x] `strategy/`: `selection.py` (C1–C4), `setup_a.py` (P1–P4), `vetoes.py` (V1–V6), `orders.py` (E1–E7, con el modelo de ejecución del broker), `stops.py` (K1–K4, X2–X3), `exits.py` (X1–X8), `sizing.py` (M1–M10): **funciones puras** (C1–C4 viven en `setup_a.py`)
- [x] Calendario de resultados con hora antes de la apertura / tras el cierre (Finnhub; respaldo: hora habitual según los 8-K Item 2.02, ADR-0002 §2.5) para V1 y X4
- [x] Lista de vigilancia (STRATEGY §5.6) para la web
- [x] Tests de propiedades: sin datos posteriores a `as_of`, stop < trigger, tamaño ≤ M3/M4, rangos en [0, 100]
- [x] Semana sintética de referencia → señales esperadas exactas

**Hecho cuando:** `radar run weekly --to scoring --dry-run` produce una lista de señales coherente sobre datos reales y todos los tests pasan.

---

## Fase 4 — Backtest point-in-time (gate de dinero real, parte 1)

Todo según `docs/VALIDATION.md`.

- [ ] Constituyentes históricos con identificador permanente (CIK) y retornos de salida (VALIDATION D1–D2), con el histórico de precios de Tiingo completo (o FMP un mes) e informe de cobertura por año
- [x] Fechas y hora históricas de resultados desde 8-K Item 2.02 de EDGAR (ADR-0002 §2.5). *Hecho (2026-11-14): índice completo de presentaciones de las 792 empresas del universo desde 2012 (`radar ingest fundamentals --historical`), informe `radar backfill earnings-report`: 99–100 % de los ~4 resultados anuales esperados en cada año de 2012 a 2025. Sin 8-K Item 2.02: FRC y SBNY (presentaban ante la FDIC, no la SEC) y ECHO (alta en 2026).*
- [ ] Histórico de fundamentales EDGAR desde 2009 con el normalizador de la Fase 2 (D3) + tests de disponibilidad (D4). *Avance (2026-11-14): `companyfacts` de 784 de las 792 empresas (las 8 restantes, CIK corregidos, ya descargadas); informe `radar backfill fundamentals-report` (TTM completo por año). Los tests D4 ya existían (`test_accepted_at_decides_availability_next_session`, reexpresiones). ADR-0010 implementado el 2026-11-15: TTM completo del 76–88 % en 2012–2018 y del 92–94 % desde 2019. IR, BHGE y FTI partidos el 2026-11-15. ADR-0011 (trimestres con piezas de la misma versión) implementado el 2026-11-15. Queda la serie de precios de Baker Hughes Inc (alias BHI, ver notas).*
- [ ] Motor diario dirigido por eventos que reutiliza `strategy/`, con costes, huecos y EURUSD (§3) *Avance (2026-11-15): `radar.backtest.engine` ejecuta semana a semana `compute_week` y `weekly_ledger` (el código en vivo) sobre un registro en memoria, con la máquina de estados diaria para entradas y salidas; contabilidad con los costes de §3 y huecos a la apertura; `radar.backtest.data` carga el universo, los precios de Tiingo (`series_for`), los fundamentales point-in-time y los 8-K por fecha; `radar backtest --start --end` rechaza el periodo de test y registra cada ejecución en `backtest_trials`. **No se ha ejecutado con datos reales.** Los sectores históricos ya están (ADR-0012, de 36 % de semanas-miembro sin GICS a 0 %); queda la cobertura de Tiingo (~76–80 % de los miembros con serie, se exige 90 %), y el comando se niega a ejecutar por debajo. Completado el 2026-11-15: dividendos abonados, resultados en USD y EUR, informe completo de §8 (`radar.backtest.report`) frente a SPY (M0) y RSP (M0b), y diagnóstico de factores de §4 (`radar diagnostics`: IC a 4/13/26/52 semanas con Newey-West, quintiles y correlación entre bloques). Modelos M1–M6-eq implementados según [ADR-0013](decisions/0013-definiciones-operativas-de-la-ablacion.md) (firmado el 2026-11-15): `radar backtest --modelo`. **El motor está completo; solo falta la cobertura de precios (90 %) para ejecutarlo.***
- [x] Tabla `backtest_trials`: registro automático de **toda** ejecución (§6). *Hecho (2026-11-14): tabla de solo inserción, `radar.backtest.trials` (fila y hash) y `radar.backtest.stats` (DSR, PBO por CSCV), informe `radar trials report`. Completado (2026-11-15): `radar backtest` y `radar diagnostics` registran cada ejecución con un id propio, también las fallidas; las que rechazan los guardas (periodo de test, sectores, cobertura) no llegan a ejecutarse ni a ver resultados.*
- [ ] Diagnóstico de factores: IC con Newey-West, quintiles, correlaciones (§4) *Código listo (2026-11-15): `radar diagnostics --start --end`, solo en desarrollo; falta ejecutarlo cuando la cobertura de precios llegue al 90 %.*
- [ ] Ablación M0–M6-eq en desarrollo y validación (§5) + robustez (§6) *Código listo (2026-11-15): los 9 modelos y `--costes-x` para la prueba de costes ×2; perturbaciones de §6 con `--set ruta=valor` (validadas contra las reglas de los parámetros; cada una con su hash en `backtest_trials`) e inicio desplazado con `--start`.*
- [x] Variantes de la literatura sobre M6 (ADR-0009 A1–A3, ADR-0017 A5–A8; A4 retirada) registradas e implementadas como modelos `M6-A1` … `M6-A8`. *Hecho (2026-11-19): `radar.features.literature` (medidas puras), gancho `Variant.literature` en `compute_week` y `compute_scores` (por defecto, la ejecución en vivo no cambia), factores de Fama-French mensuales para A1, tests en `test_literature_variants.py`. **No se ha ejecutado ninguna.** Antes de ejecutar A3 hay que volver a descargar los `companyfacts` (`radar ingest fundamentals --historical`) para que `normalized/facts` traiga los campos nuevos (DATA §5.4); A1 necesita `radar ingest factors`.*
- [ ] **ADR-0003 (parte 1)**: decisiones de ablación según las reglas registradas, **antes** del test
- [ ] Ejecución única del periodo de test + Deflated Sharpe Ratio
- [ ] Informe con las métricas de §8
- [ ] **ADR-0003 (parte 2)**: criterios A1–A6 y decisión GO / GO reducido / NO-GO. **Sin ajustar parámetros.**

**Hecho cuando:** El informe ha sido revisado y ADR-0003 firmado.

---

## Fase 5 — Registro, jobs y avisos

- [x] Migración: `signals` (con trigger de inmutabilidad), `signal_events`, `signal_outcomes`, `watchlist`, `scores_weekly`, `regime`, `earnings_calendar`, `settings`
- [x] Máquina de estados (SPEC §4.3) con tests de cada transición
- [x] Cálculo de outcomes (21/63/126/252 sesiones; USD y EUR; MFE/MAE en R)
- [x] `weekly.yml` y `daily.yml` con secretos, caché y avisos de fallo. **Desde el 2026-11-13 Actions está bloqueado por facturación: los trabajos se lanzan a mano con `scripts/radar.ps1` ([ADR-0007](decisions/0007-ejecucion-manual-y-presupuesto-llm.md), [OPERACION.md](OPERACION.md))**
- [x] Bot de Telegram: resumen semanal + avisos diarios

**Hecho cuando:** 2 ejecuciones semanales consecutivas y sus diarias corren sin intervención.

---

## Fase 6 — Web MVP

- [x] Supabase Auth con enlace mágico + allowlist + RLS (SPEC §5)
- [x] `/` panel principal
- [x] `/semana/[fecha]`
- [x] `/ticker/[symbol]` con `lightweight-charts` (velas, medias, volumen, RSI, marcadores, líneas de niveles), lista de reglas, fundamentales, puntuación, widget TradingView en pestaña auxiliar
- [x] `/senales`
- [x] `/cartera` con calculadora de tamaño (tests con `vitest`) y alta de ejecuciones
- [x] `/ajustes`
- [x] Despliegue en Vercel con variables de entorno (producción desde `main`; comprobado el 2026-11-13)

**Hecho cuando:** todo es usable en escritorio y móvil.

---

## ✅ Gate de dinero real

Todas a la vez:
1. ADR-0003 firmado con decisión **GO** o **GO reducido** (`docs/VALIDATION.md` §7).
2. **4 ejecuciones semanales consecutivas** sin intervención y con `dq` limpio.
3. STRATEGY.md revisado y cerrado.
4. `settings.rodaje_until` = fecha de la primera operación + 8 semanas → riesgo 0,5 % (M2).

---

## V1 — Contexto y análisis

- [x] `/rendimiento`: cartera modelo y real frente a SPY (USD/EUR), métricas STRATEGY §11, alerta de "en revisión" (curva real frente a SPY desde el 2026-11-14; se rellena con las ejecuciones)
- [x] Analista LLM multiproveedor compatible con OpenAI, por defecto en un plan gratuito con tope de peticiones (SPEC §7, ADR-0002) + ficha en `/ticker`
- [x] Respaldo de pago DeepSeek para el analista LLM (Gemini → DeepSeek con 5xx persistente), tarifas por modelo, coste por petición y `LLM_MONTHLY_BUDGET_USD` como tope duro (SPEC §7)
- [x] Comparación de Risk Factors entre años (dentro de la ficha LLM)
- [x] Form 4 (vía Finnhub `/stock/insider-transactions`, DATA §1): compras agrupadas de insiders (≥ 3 directivos en 30 días) como dato informativo
- [x] Noticias de la empresa (Finnhub) en `/ticker`
- [x] `/regimen`: breadth, SPY/SMA200, fuerza relativa de los 11 ETFs sectoriales; FRED (curva 10a−2a, diferencial high yield)
- [x] Tesis e invalidadores por posición (`theses`) con avisos: formulario en `/cartera`, aviso "sin tesis" en `/` y `/cartera`, e invalidadores en el aviso diario de Telegram con resultados en ≤ 3 sesiones
- [x] Panel de IC en vivo por bloque (STRATEGY §11) en `/rendimiento`
- [x] **Análisis integral bajo demanda** en `/ticker`: botón «Analizar ahora» (Server Action, sin job) que da al LLM todos los datos ya extraídos (indicadores técnicos, puntuación y reglas del radar, fundamentales de 10 años, eventos, noticias y el último resumen de EDGAR), con salida JSON validada que cita ids de datos entregados, guardada de solo inserción en `llm_analyses`; Gemini primero y DeepSeek solo con 5xx persistente y dentro de `LLM_MONTHLY_BUDGET_USD`. Requiere `LLM_BASE_URL`, `LLM_API_KEY` y `LLM_MODEL` (y `DEEPSEEK_API_KEY`) en Vercel
- [x] Visor de TradingView a pantalla completa en `/ticker` (el script del widget fija su contenedor a `height:100%` en línea; el tamaño vive ahora en un envoltorio exterior)

## V2 — Ampliación

- [ ] Estrategia B (Weinstein Fase 2 + FCF) en `docs/STRATEGY_B.md`, mismo gobierno
- [ ] Estrategia C (calidad con descuento) en `docs/STRATEGY_C.md`
- [ ] Rotación sectorial tipo RRG
- [ ] DCF inverso (crecimiento implícito en el precio)
- [ ] Vista fiscal: FIFO, plusvalías en EUR, aviso de la regla de los dos meses, retenciones
- [ ] Pruebas de robustez walk-forward
- [ ] Modelos para Financials y Real Estate

---

## Módulo Patrimonio (independiente del radar)

Especificación en `docs/PORTFOLIO.md` y `docs/ANALYZER.md`; decisión en ADR-0006. Cada fase en su rama `patrimonio-pN`, commits pequeños, CI en verde y merge a `main` por PR. No toca la estrategia ni retrasa los jobs del radar. **Puntos de parada:** (1) falta un extracto que no tengo; (2) ninguna fuente gratuita fiable para el valor liquidativo de los fondos; (3) antes de activar jobs o alertas nuevos en producción; (4) el periodo de test del backtest.

### P0 — Investigación y especificación

- [x] Estudio de Ghostfolio, Portfolio Performance y Rotki (licencias AGPL-3.0, EPL y AGPL-3.0: solo inspiración, sin copiar código)
- [x] `docs/PORTFOLIO.md` (modelo, tipos de transacción, fiscalidad España, cálculos, importación, conciliación, privacidad, páginas)
- [x] `docs/ANALYZER.md` y `pipeline/config/analyzer_rules_v1.yaml` con modelo pydantic y test de instantánea congelada
- [x] `data/private/` y `posiciones/` en `.gitignore`
- [x] ADR-0006 (estado "propuesto" hasta que el propietario lo acepte)
- [x] El propietario acepta el ADR-0006 (2026-11-15), con los umbrales PROVISIONALES del analizador tal como están

### P1 — Modelo, registro rápido, precios y `/patrimonio`

- [x] Migración `pf_*` (cuentas, instrumentos, transacciones con CHECK, enlaces, precios, instantáneas, objetivo, conciliación, auditoría con trigger), aplicada en Supabase junto con la semilla de cuentas e instrumentos (`supabase/seeds/wealth_accounts.sql`)
- [x] `web/lib/wealth/`: decimales, saldos, lotes FIFO, traspasos de fondos, permutas y valoración (funciones puras) con tests de casos hechos a mano
- [x] `radar probe-portfolio` (Alpaca, valor liquidativo de fondos, CoinGecko, BCE) y resultados en ADR-0006
- [x] Precios por botón: adaptadores verificados y «Actualizar precios» en `/patrimonio` (sin workflows; ADR-0006 §4). **No probado aún desde Vercel** (Yahoo puede limitar IP de nube). «Recalcular histórico» reconstruye `pf_snapshots` entero (semanal, idempotente; `web/lib/wealth/history.ts`). Claves de Alpaca (paper) ya en Vercel (production y preview)
- [x] Registro rápido: «+ Movimiento» con sus seis formularios, validación (sin saldo negativo salvo ajuste) y aviso de duplicado. Pendiente: plantillas recurrentes (P4) y edición con historial desde la web (las funciones SQL `pf_update_transaction` / `pf_delete_transaction` ya existen)
- [x] `/patrimonio` y `/patrimonio/[instrumento]`: posiciones, asignación por tipo/cubo/cuenta/divisa, incidencias, lotes, historial, **curva de evolución con las aportaciones netas superpuestas** y **desviación en pp frente a `pf_target_allocation`** (núcleo por fondo y cubos; aviso explícito si los pesos de un `scope` no suman 100 %; formulario en `/patrimonio/objetivo`)
- [x] Contratos del analizador cerrados antes de P3 (2026-11-13): sin `AÑADIR` en `RADAR` (choca con el veto V5), episodio de venta como unidad del contraste binomial, calendario 365/252 para ventanas diarias de cripto, denominador del score fijo por clase de activo (`libre_score.py`, con tests)
- [x] Blindaje fiscal: el traspaso solo existe entre `kind = 'fondo'` (formulario, trigger de BD `wealth_guards`, incidencia del motor); ventana de antiaplicación por clase de activo (`tax-rules.ts`)

### P2 — Importadores, conciliación y carga de datos

**Simplificada el 2026-11-13 por decisión del propietario** (ADR-0006 §9): el histórico cerrado de 2024–2025 queda descartado y no se escriben importadores de esos extractos.

- [x] ~~Importadores CSV de múltiples entidades~~ — descartados; en su lugar, `radar load-positions` (`pipeline/src/radar/wealth/load_positions.py`): CSV `data/private/imports/posiciones_actuales.csv` → vista previa y SQL idempotente, con tests sobre CSV sintético y guardia de ruta (solo bajo `data/private/`)
- [x] Catálogo depurado y carga inicial de posiciones en `pf_transactions` desde CSV privado con efectivo neto a 0
- [x] BTC y ETH se valoran con Yahoo (`BTC-EUR`, `ETH-EUR`) en lugar de CoinGecko (365 días), para poder dibujar la curva desde 2024
- [x] Pulsar «Actualizar precios» y «Recalcular histórico» en `/patrimonio` con la sesión iniciada y definir la asignación objetivo en `/patrimonio/objetivo` (comprobado el 2026-11-15: precios hasta el 2026-11-14, instantáneas hasta el 2026-11-13 y 12 pesos objetivo)
- [x] Compra con **buscador**: el formulario busca en el catálogo y en las 503 acciones del S&P 500 (`tickers`); un valor nuevo se da de alta solo (USD, cotización de Alpaca, perfil LIBRE) y, opcionalmente, registra la aportación de efectivo que lo paga (efectivo a 0). Alpaca se pagina (el límite cuenta barras de todos los símbolos)
- [x] «Actualizar precios» y «Recalcular histórico» con progreso visible, errores como mensaje (sin pantalla de error), Yahoo en paralelo y `maxDuration` 120
- [ ] (Opcional, más adelante) `/patrimonio/movimientos`, `/patrimonio/cuentas/[id]` y conciliación con `pf_balance_checks`

### P3 — Fiscal y analizador

- [x] Motor fiscal `web/lib/wealth/tax-es.ts` e informe `/patrimonio/fiscal` (2024, 2025 y 2026 por separado) con CSV (`;`, coma decimal, BOM): transmisiones FIFO en EUR (fechas de adquisición y transmisión, valor, comisión, coste, resultado, plataforma), rendimientos (bruto, retención, neto), resumen por categoría **sin compensar** y incidencias (lotes por revisar, salidas sin conciliar, traspasos pendientes, avisos de recompra de 2 meses / 1 año; cripto aparte como aviso orientativo). Ejercicio según la fecha de España (desde 2024 hasta el año en curso y cualquier año con movimientos, sin caducar el 1 de enero). Cabecera fija «calculado, no declarado»: nada se marca como declarado. El aviso de recompra **no excluye** la pérdida
- [x] Motor del analizador en TypeScript (`web/lib/wealth/analyzer/`): espejo de `analyzer_rules_v1.yaml` con test que falla si difieren, **NÚCLEO** (N1–N5, nunca `VENDER`), **LIBRE** (puntuación 0–100, denominador fijo 100/85, «sin dato», calendario cripto 365/252, indicadores semanales/diarios) y **episodios de venta** (1 episodio = `VENDER` consecutivos; `MANTENER`/cierre lo termina; `REDUCIR`/`VIGILAR` no); tests por regla y por veredicto límite (43)
- [x] `pf_analyses` (insert-only, trigger que impide UPDATE/DELETE) y **ANALIZAR** como Server Action en `/patrimonio/analizador`: veredicto, puntuación y las reglas con valor, umbral y puntos; datos a fecha de cada análisis
- [x] **RADAR** lee el estado que el radar ya guardó (`positions`, `signals`, `signal_events`, `scores_weekly`; `analyzer/radar-state.ts`): **no se porta X1–X8** (el radar sigue siendo la única fuente). Las proximidades salen de los datos guardados y lo que no se puede leer queda en «sin dato». Hoy el radar no tiene señales ni posiciones, así que solo está probado con eventos sintéticos
- [x] OHLCV de BTC/ETH (Yahoo → `pf_prices.open/high/low/volume`, con rehecho único de la historia) y VIX (`^VIX` como seudo-instrumento): las reglas `d50_atr`, `chandelier_break`, `volume_climax`, `distribution_days`, `obv_divergence` y `vix` se calculan. Corregido `weekly_close_below_sma50/200`: usa la SMA diaria en la fecha del cierre semanal (STRATEGY X7), no medias de 50/200 semanas
- [x] Explicación LLM por posición (botón **Explicar**): `verdict_echo` idéntico al motor, fuentes validadas, `disagreement` aparte, tabla `pf_analysis_explanations` insert-only, mismo presupuesto y tope diario que `/ticker`
- [x] Análisis LLM más profundo (2026-11-13): contexto determinista (glosario y umbrales, reglas de entrada C1–C4 y zona de retroceso hoy, corto plazo, titulares etiquetados por relevancia), verificación numérica de las cifras citadas y modo **a fondo** con DeepSeek V4 Pro (razonamiento) en `/patrimonio/analizador` y `/ticker`, dentro del presupuesto mensual. Pendiente: probarlo con la clave real y decidir si el presupuesto actual basta
- [x] Asignación objetivo del núcleo cargada (78 % Developed World · 11 % Emerging · 11 % Small-Cap; `supabase/seeds/wealth_targets.sql`)
- [x] LIBRE lee `x5_triggered` y `radar_entry_rules_failed` (C1–C4) de la última fila de `scores_weekly` (≤ 14 días); sin fila reciente, «sin dato». Limitación que permanece: para los fondos, las reglas con máximos/mínimos y volumen siguen en «sin dato» (solo hay cierres)
- [x] Medición a 4/13/26 semanas en `/patrimonio/analizador` (`analyzer/outcomes.ts`, **derivada y recalculada en cada carga**: no hay tabla `pf_analysis_outcomes`): rentabilidad en EUR frente al SPY, MFE/MAE, tasa base de 3 años, contraste binomial unilateral por episodio a 13 semanas, tabla «k de n» y aviso «reglas en revisión» (≥ 30 episodios maduros y p > 0,10). Un análisis por posición y fecha de datos. El cierre de una posición (`closeDates`, derivado del libro) termina el episodio; si la posición se reabre después no hay fecha de cierre. El SPY entra al pulsar «Actualizar precios», que además rellena `ECB:EURUSD` (5 años) y las acciones de Alpaca (4 años) cuando su dato más antiguo no cubre 3,5 años, para que la tasa base de 3 años no nazca recortada. Sin probar desde Vercel

### P4 — Extras

- [x] **Métricas por activo** (rama `mejoras`, 2026-11-13; plan en `METRICAS_ACTIVOS.md`): tabla `pf_metrics`, botón «Actualizar métricas» (Coin Metrics comunitario: MVRV, precio realizado, direcciones activas, entradas a exchanges, cinta de hash; miedo y codicia), riesgo de cada activo con nuestros precios (volatilidad, caídas, rentabilidad 1/3/5 años), ETH/BTC, ficha mensual manual de los fondos y hechos `met.*` con glosario `ref.*` en «Explicar» (los fondos reciben contexto por primera vez). Sin reglas nuevas. Migración `20261113161854_pf_metrics.sql` aplicada el 2026-11-13
- [x] **Aportación inteligente** (`/patrimonio/aportar`): reparto de una aportación entre los fondos del núcleo hacia el objetivo, solo comprando, con orden mínima y redondeo que nunca supera el importe
- [x] **Exposición real a NVIDIA** en `/patrimonio` (directa + peso dentro de los fondos según la ficha)
- [x] Corregir y borrar movimientos desde la web (`/patrimonio/movimiento/[id]`, motivo obligatorio, rastro en `pf_audit_log`)
- [ ] Funding y open interest de BTC/ETH (probar antes el geobloqueo desde Vercel; `preferredRegion = "fra1"` si hace falta), Data Center de NVIDIA desde el Exhibit 99.1, capex de hiperescaladores desde `fundamentals` (tras la Fase 2)
- [ ] Simulador vender/traspasar, Monte Carlo por cubo, contrafactual "todo en MSCI World", estrés, calendario de resultados y dividendos, diario de tesis, alertas y resumen mensual por Telegram (activable en `/ajustes`), plantillas de aportación recurrente

---

## Carril transversal — Experiencia web y datos de contexto (autorizado el 2026-11-14)

Plan de mejoras de experiencia y datos de contexto. Nada de esto cambia la estrategia: los datos nuevos son contexto (web, Telegram, LLM), nunca reglas.

- [x] Ola 0: `runs.finished_at` del job semanal, formato de cifras del LLM («M$» / «mil M$»), CIK de BNY (0001390777)
- [x] Ola 1: sistema de diseño sobrio (tokens, tema oscuro, tipografía, componentes, formato único, esqueletos), navegación en 4 apartados, barra inferior móvil, buscador ⌘K, PWA
- [x] Ola 2: Inicio, `/ticker` (G1–G7, sector, trimestrales, cronología SEC) y `/patrimonio` rediseñados
- [x] Ola 3: `/universo`, proximidad al setup, calendario de tus posiciones, mapa de mercado
- [x] Ola 4: eventos 8-K por tipo de punto (`filings.items`, migración `20261114111314`, comando `radar publish-filings`) y más series de FRED (NFCI, ICSA, T10Y3M, DFII10, SAHMREALTIME). Factores de Kenneth French aplazados: con un año de curva semanal la atribución no es fiable
- [x] Ola 6: `/rendimiento` cartera real del radar frente a SPY (vacía hasta que haya ejecuciones) y `/patrimonio` frente al mismo dinero en SPY (EUR) y en MSCI World. La atribución por factores queda aplazada con los factores de French
- [x] Ola 7 (lo aplazado, 2026-11-14): avisos de contexto en el job diario (valores en vigilancia que hoy cumplen C4 y P1–P4, resultados y 8-K de tus acciones), Semana y Señales en tarjetas, `/patrimonio/riesgo` (contribución al riesgo, estrés histórico e hipotético, Monte Carlo con aportaciones) y estilo por factores de Fama y French (`factors_daily`, migración `20261114131043`, `radar ingest factors`). La atribución por factores de la cartera real del radar espera a que haya ejecuciones
- [x] Ola 8 (P1–P3, 2026-11-14): rentabilidad TWR y TIR en Patrimonio (desde el inicio, este año, último año) con la brecha de comportamiento y la TIR de cada activo con ≥ 1 año; objetivo por clase de activo (`pf_target_allocation` con scope `type`, sin migración) con banda de rebalanceo 5/25, aportación para llegar sin vender y riesgo con el objetivo (`/patrimonio/riesgo`)

- [x] Ola 9 (R1–R3, 2026-11-14): Sharpe deflactado y PBO listos para el backtest (`backtest_trials`, `radar trials report`, resumen en `/rendimiento`); atribución por factores (EE. UU., FF5 + momentum) de la cartera modelo (cesta equiponderada de las señales activadas) y de la real; coste de cada filtro (sombras por V2, M4–M10 y régimen frente a las operables, a 63 sesiones)

- [x] Ola 10 (P6 + R6, 2026-11-14): diario de decisiones en `/patrimonio/diario` (tablas `decision_journal` y `decision_reviews`, migración aditiva) con revisiones a 3, 6 y 12 meses, tasa de acierto y efecto disposición (Odean) a partir de las ventas de Patrimonio; «Registrar compra» desde la tarjeta de cada señal operable, con el alta de `/cartera` rellenada (precio de activación, acciones calculadas, stop inicial) y el «por qué» que pasa al diario. Sin avisos de Telegram (punto de parada 3)

- [x] Ola 11 (R5 + P10, 2026-11-14): calidad de las señales en `/rendimiento` (distribución en R, ganancia y pérdida medias, duración, salidas por regla y calibración de la puntuación en tres grupos) e informe mensual en `/patrimonio/informe` (cifras del mes y del año, objetivo, riesgo, radar, diario y próximos 30 días). P5 (importadores) descartado el 2026-11-14: los movimientos se registran a mano

- [x] Ola 12 (contexto de selección, 2026-11-16, [ADR-0015](decisions/0015-contexto-semanal-embudo-cortos-alarmas.md), aceptado el 2026-11-16): embudo semanal por empresa (`scores_weekly.funnel`: capa G/C/P/V que la frena y reglas que fallan) en `/semana` y `/ticker`; SUE, MAX y cercanía al máximo de 52 semanas con su percentil en el universo y avisos «lotería» y «cortos masificados» (`scores_weekly.context`); posiciones cortas de FINRA (R8, `radar ingest short-interest`); alarmas forenses de EDGAR con frases fijas de conclusión negativa (R9, `radar ingest forensic`); directivos oportunistas frente a rutinarios en `/ticker` (Cohen, Malloy y Pomorski). Migración `20261116141844` aplicada el 2026-11-16
- [x] Ola 13 (revisión crítica, vista del día y atención, 2026-11-16, [ADR-0016](decisions/0016-revision-critica-vista-del-dia-atencion.md), aceptado el 2026-11-16): revisión «abogado del diablo» de cada señal operable nueva con el LLM (`radar review`, `signal_reviews`, Telegram, `/ticker` y `/semana`); vista del día bajo demanda (botón en `/dia`, `day_view_requests`, `radar run dayview`, tarea «Radar vista del dia» y bloqueo `logs\radar.lock` con el semanal y el diario); registro semanal de atención (visitas a Wikipedia por CIK o ticker vía Wikidata y titulares de Finnhub, `attention_weekly`, `/ticker`). Migración `20261116150855` aplicada el 2026-11-16. Ninguna toca reglas ni señales

## Módulo Gráficos (independiente del radar)

Decisión en [ADR-0018](decisions/0018-modulo-graficos-avanzados.md) (aceptado el 2026-11-25). Visualización y análisis técnico en `web/` (`/graficos/[symbol]`): **de solo lectura, sin escrituras en Supabase y sin tocar `pipeline/`, la estrategia ni `signals`/`signal_events`**. Ramas `graficos-gN`, commits pequeños y CI en verde. No retrasa ni cambia la Fase 4. **Puntos de parada:** (1) tras la Subfase 1, informar de lo que devuelve Alpaca en horario ampliado; (2) antes de usar `regions` en `vercel.json`; (3) antes de añadir una fuente de pago o una clave nueva.

### G1 — Capa de datos y Route Handler

- [x] Sonda de Alpaca con clave real y fixtures grabadas sin secretos (2026-11-25): **el SIP gratuito sí devuelve pre y posmercado** (AAPL `5Min`: 192 barras de 04:00 a 19:55 ET); `1Day` trae la vela parcial del día y funciona con `SMH`/`QQQ`; `adjustment=split` coincide con `prices_daily` en NVDA 10:1 (tercer decimal); las `1Hour`/`4Hour` de Alpaca van alineadas a la hora UTC, por eso `1h`/`4h` se construyen con `30Min` (ADR-0018 §Evidencia). `prices_daily` de AAPL terminaba el 2026-11-20: la cola se completa con Alpaca
- [x] `web/lib/charts/`: tipos, analizadores (Alpaca, Yahoo, Binance con `takerBuyBaseAssetVolume`, Coinbase), agregaciones puras (cubos de sesión `1h`/`4h`, `1W`/`1M`/`3M`, `4h` UTC de Coinbase), `mergeDailyTail`, `checkSplitCoherence` y calendario de sesión de EE. UU., con 64 tests sin red
- [x] `web/app/api/chart-data/route.ts`: sesión y email verificados con `401`/`403` (sin redirigir), listas blancas, caché de servidor con TTL 60–300 s, fuente por `CHART_INTRADAY_SOURCE`. Probado en local: sin sesión el `proxy.ts` redirige a `/login` y no devuelve datos. **Sin probar aún desde Vercel** (Alpaca intradía; Yahoo si se activa)
- [x] `.env.example` con las variables opcionales (hecho el 2026-11-25)

### G2 — Bloque A: indicadores estándar

- [x] `web/lib/charts/indicators/`: MA Ribbon (SMA20, EMA21, SMA30, SMA50, SMA200 con toggles individuales, color por pendiente y banda SMA20/EMA21), Bollinger (20, 2) con Bandwidth % y su lectura (compresión/expansión), Gaussian Channel (4 polos, 144, ×1,414, relleno por pendiente), ATR Trailing Stop (1,5×/2×/3×), bandas de regresión logarítmica, CVD (real con `takerBuyBaseAssetVolume`; `CVD (Est.)` en acciones; reinicio Sesión/Semana/Mes/Continuo), RVOL (>1,5× y clímax >2,5×), Mansfield RS (SPY, QQQ, SMH, BTCUSDT), Coinbase Premium (`4h` agregado desde `1h`), Squeeze Momentum (4 colores + compresión), WaveTrend + Money Flow, RSI 14 con MA y divergencias regulares, ATR en $ y %. Funciones puras con tests sin red (series cortas, volumen cero, rangos planos, `NaN`; ATR y RSI contrastados con `lib/indicators.ts`)
- [x] Página `/graficos/[symbol]` (Server Component: `prices_daily` + cola de Alpaca, o `1Day` completo de Alpaca desde 2016 para `1W`/`1M`/`3M` y para valores fuera de `prices_daily`; `resolveDailySeries` con respaldo a Alpaca completo si difieren más de un 1 %), cliente cripto en el navegador (Binance REST + WebSocket, Coinbase), temporalidades `5m`–`3M`, escala lineal/logarítmica, insignia de fuente y retraso, watchlist con buscador libre, overlay «Señales Radar» de solo lectura y refresco cada 5 min (pestaña visible + horario de mercado o Pre/Post; manual con espera de 15 s). Estado en `searchParams`, sin librerías de estado global
- [x] Comprobado en el navegador con un arnés local temporal (ya retirado): acciones sintéticas con los 15 indicadores a la vez y BTCUSDT en vivo (WebSocket, velas de Binance y Coinbase pedidas desde el navegador, premium y CVD reales). **Falta probar la página con sesión iniciada y datos reales de Supabase + Alpaca, y desde Vercel**

### G3 — Bloque B: primitivas, HUD y presets

- [x] Primitivas de canvas (`ISeriesPrimitive`) y capas, cada una con su toggle: **Anchored VWAP multi-ancla** (clic en una vela o selector de fecha, borrar anclas una a una o todas, bandas ±1σ y ±2σ), **Volume Profile** (rango visible, con recálculo limitado a un fotograma por movimiento, o rango fijo por fechas; POC, VAH y VAL con el 70 % del volumen, nodos altos y bajos), **SMC Lite** (BOS/CHoCH, Strong High/Weak Low, FVG sin mitigar, Order Blocks recientes) y **Liquidity Sweeps**. Detección en funciones puras (`web/lib/charts/indicators/{avwap,volume-profile,smc}.ts`) con tests sin red, incluida una propiedad de no repintado: los pivotes se confirman con **k = 5 barras** (`SMC_PIVOT_K`) y añadir barras nunca cambia un evento anterior
- [x] HUD de riesgo compacto y opcional: ATR(14) en $ y %, rangos 1,5× y 2,0× ATR y distancia (% y múltiplos de ATR) a SMA 50, SMA 200 y el último AVWAP, con «—» cuando falten barras o no haya ancla
- [x] Presets de un clic que **solo son un punto de partida**: reemplazan la lista de indicadores (no queda nada del estado anterior), pueden fijar temporalidad, escala y benchmark, y nunca bloquean la selección manual: `Acciones · Macro (1W)`, `Acciones · Ejecución (1D/4H)`, `BTC · Ciclo (3M/1M/1W)`, `Intradía (5m/15m)` y `Limpio`
- [x] Menú **Indicadores** único por categorías (Overlays, Estructura / Canvas, Paneles inferiores) con las subcapas de MA Ribbon, AVWAP y SMC, interruptor de grupo, y chips de los activos con «×» y «Apagar todos» siempre visibles en la barra superior. Todo es un identificador de la lista `ind` de la URL. Paneles inferiores compactos (96 px) o amplios (150 px) y precio con altura fija
- [x] Comprobado en el navegador con el arnés local temporal (ya retirado): capas SMC, AVWAP con anclaje por clic, Volume Profile, HUD, presets y menú. **Falta probar con sesión iniciada y datos reales (`/graficos/NVDA`, `/graficos/SMH`, `/graficos/BTCUSDT`) y desde Vercel**

### G4 — Bloque C: indicadores cuantitativos y herramientas de dibujo

- [x] **C1 — Parches de auditoría** (2026-11-26): política de `adjustment=split` documentada en el ADR-0018 (conserva D = C · V y la coherencia de los overlays; matiz ex-dividendo), guarda de AVWAP con volumen ≤ 0 fijada por tests, nota honesta en `CVD (Est.)` (heurística intravela, no order flow L2) y test de regresión de presets en `BTCUSDT` (siempre cripto y escala log)
- [x] **C1 — Siete módulos cuantitativos** puros y sin mirar al futuro, en el menú «Indicadores»: volatilidad de rango Yang-Zhang/Garman-Klass con percentil, overnight vs. intradía, volumen anormal + Amihud, Donchian + proximidad a máximos, spread de Abdi-Ranaldo, TSMOM con volatilidad EWMA de Finch y régimen de sesión intradía (ETF de índice frente a acción). HUD con volatilidad YZ/GK y sexto preset `Cuantitativo (Empírico)`. Las interpretaciones y desviaciones respecto a la especificación (anualización por temporalidad, peso objetivo de TSMOM, definiciones ONFH/ROD/ROD3) están en el ADR-0018. **Falta verlos con sesión iniciada y datos reales**
- [x] **C2 — Herramientas de dibujo** (2026-11-26): barra «Dibujo» con cursor (seleccionar, arrastrar vértices o el dibujo entero, `Supr`), línea horizontal con etiqueta de precio en el eje, tendencia con conmutador a rayo, zona rectangular con rango de precios y «extender a la derecha», paleta de 5 colores, «Borrar todos» con confirmación y `Ctrl+Z`, e **imán OHLC** (botón o `Shift`) con anillo. Persistencia solo en `localStorage` (`radar:charts:drawings:v1:<símbolo>`), con coordenadas `(time, price)` y mapeo puro a la barra más cercana entre temporalidades (un bloque de `1W` aparece en `1D`/`4H`). Lógica pura con 30 tests sin red (imán, hit-testing, serialización corrupta/vacía/versión antigua, mapeo entre temporalidades). Comprobado en el navegador con un arnés local temporal (ya retirado): bloque de `1W` visto en `1D`, arrastre sin desplazar el gráfico, rayo, `Supr`, `Ctrl+Z`, «Borrar todos» y su deshacer. **Falta probarlo con sesión iniciada y en pantallas táctiles**

- [x] **Rediseño de uso y lista de seguimiento** (2026-11-26): barra superior única, carril de dibujo, cuadro de indicadores con buscador y **lista de seguimiento lateral** con precios (acciones y ETF vía `/api/chart-quotes`, cripto vía Binance), añadir y quitar valores y lista guardada solo en el navegador. Índices, divisas, materias primas y VIX de la lista de seguimiento de referencia quedan fuera por falta de fuente (ADR-0018). **Falta probar con sesión iniciada y datos reales**

### G5 — Bloque D: cierre cuantitativo `1W`/`1D` y motor de señales visual

- [x] **D1 — Adaptaciones causales y tres paneles** (2026-11-26): `tsmom` también en `1W` (volatilidad Yang-Zhang de 20 semanas; en renta variable peso *long-only* en [0, 1] con σ objetivo 15 % ETF / 35 % acción), `arSpreadZ` en `spread_arm`, `tugZ` y `gapFadeExtreme` en `ovid`, y los paneles `shext` (extensión de corto plazo con volatilidad rezagada), `bres` (beta, IVOL y momento residual frente al benchmark) y `tail` (MAX(5), drawdown, Ulcer y rebote tras caída). Vectores analíticos exactos y tests de prefijo; decisiones en el ADR-0018 (§Bloque D). **Falta verlos con sesión iniciada y datos reales**
- [x] **D2 — Motor de señales `1W`/`1D` long-only** (2026-11-26): máquina de estados pura en `web/lib/charts/signals/` (diez vetos, histéresis de tres votos en ETF `1W`, cooldown, stop ATR comprobado con el valor heredado), alineación causal `1W → 1D` con la última semana cerrada y la matriz con «Señales Radar» (solo lectura), capa visual opcional (marcadores Compra / Acumular / Reducir / Salida / Veto y tarjeta HUD) y presets «Cuantitativo · 1W» y «Cuantitativo · 1D». Tests de prefijo, no-repintado (1 y 10 velas extremas), matriz, histéresis, cooldown y bordes OHLCV. Interpretaciones en el ADR-0018 (§D2). Comprobado en el navegador con datos sintéticos (arnés temporal, ya retirado). **Falta verlo con sesión iniciada y datos reales (`/graficos/NVDA`, `/graficos/SPY`)**

### G6 — Bloque E: análisis visual y dibujo interactivo

- [x] **Gráficos con la interfaz completa en toda la web, series macro y categorías** (2026-11-26): el gráfico avanzado se incrusta en la ficha del valor (con los niveles de la señal), en «Régimen» (SPY frente a su SMA200) y en la ficha de instrumento de Patrimonio (acciones, ETF y BTC / ETH); las series que no son velas de un valor siguen con `LineChart`. Nuevas series macro con velas diarias de Yahoo (`VIX`, `VIX3M`, `US3M`–`US30Y`, `XAU`, `XAG`, `CRUDE`, `DXY`, `SPX`, `NDX`) en el gráfico y en la lista de seguimiento, y lista agrupada por categorías plegables (Semiconductores, Comunicación…). Fuente no oficial y sin volumen: ver ADR-0018 (§Ampliación del módulo). **Falta verlo con sesión iniciada y datos reales**
- [x] **E1 — VuManChu Cipher B + Divergencias** (2026-11-26): variante del panel de WaveTrend en «Tendencia y momentum» (`cipb`, más `cipbh` para las divergencias ocultas), con WT 9/12/3, onda de flujo RSI+MFI (60, 150, 2,5), cruces (destacados con WT2 en ±53) y divergencias regulares sobre WT2 con pivotes confirmados 3 barras después (sin repintado). Heurístico visual, independiente del motor cuantitativo. Tests de bordes, prefijo y no-repintado; interpretaciones en el ADR-0018 (§E1). **Falta verlo con sesión iniciada y datos reales**
- [x] **E2 — Retroceso de Fibonacci interactivo** (2026-11-26): herramienta de dibujo `Fibonacci` (dos clics, imán OHLC, arrastre de A / B / dibujo, `Supr`, `Ctrl+Z`, persistencia local compatible con el formato v1) con niveles 0 – 1, *golden pocket*, extensiones, extender → e invertir; cálculo logarítmico automático en escala log. Tests de niveles lineales y logarítmicos, inversión, hit-testing y (de)serialización; ADR-0018 (§E2). **Falta verlo con sesión iniciada y datos reales**
- [x] **E3 — Fixed Range Volume Profile interactivo** (2026-11-26): herramienta de dibujo `Perfil fijo (FRVP)` (dos clics, varios perfiles a la vez, arrastre de bordes con una actualización por fotograma, `Supr`, `Ctrl+Z`) con POC, VAH y VAL, histograma al 33 % del bloque, «Extender POC →» y recálculo automático al cambiar de temporalidad; persistencia local compatible con v1. Tests de recorte por rango, bordes vacíos y de una vela, hit-testing y serialización; ADR-0018 (§E3). **Falta verlo con sesión iniciada y datos reales**

### G7 — Capturas automatizadas y sistema de alertas in-app

- [x] **Capturas automatizadas de gráficos** (`scripts/capturas/`, `npm run capturas`): Playwright + Chromium headless con snapshot congelado, exportación JSON+PNG y manifiestos (`capturas/BTCUSDT/2026-12-03_2019UTC/`), detrás de `RADAR_CAPTURE_MODE=1` en `/capture/[symbol]`.
- [x] **Motor de alertas y mensajes in-app** (`web/lib/alerts/`, `/api/alerts/*`, `/alertas`, `AlertBell` en el header, `.github/workflows/alerts.yml`, `scripts/alerts/evaluate.mjs`): evaluador puro reutilizando los indicadores existentes (`smc.ts`, `donchian.ts`, `liquidity.ts`, `tailRiskLottery.ts`, `tsmom.ts`, `shortHorizonExtension.ts`, `vol-regime.ts`, `avwap.ts`, `panes.ts`, `hud.ts`), idempotencia por `(rule_id, symbol, timeframe, candle_time)`, anti-ruido `candle_close`, confirmación `k = 5`, `consecutive_bars`, `one_shot`, seed de 9 reglas BTCUSDT y tests unitarios sobre el snapshot `2026-12-03_2019UTC`.
- [ ] **Pendiente en entorno con acceso a Supabase y claves:** aplicar migración `supabase/migrations/20261203120000_alert_system.sql` (`supabase db push`), cargar `supabase/seeds/alert_rules_btcusdt.sql` (o pulsar «Cargar 9 reglas BTCUSDT» en `/alertas`), configurar `CRON_SECRET` / `SUPABASE_SERVICE_ROLE_KEY` si se programa `/api/alerts/evaluate` o `npm run alerts:evaluate`, y verificar `/alertas` y la bandeja del header con sesión iniciada.

## Notas para fases futuras

La especificación de la estrategia (A-1.0) quedó **cerrada para la Fase 0** el 2026-11-12: todas las dudas detectadas al comprobar el YAML regla a regla están resueltas en STRATEGY.md y en `strategy_a_v1.yaml`. Las ambigüedades nuevas se anotan aquí cuando aparezcan al implementar la fase que las use (Fases 2 y 3).

- **2026-11-12 — ADR-0002 (proveedores gratuitos).** Dudas que **no** se resuelven ahora y se deciden al llegar a su fase (si afectan a la estrategia, con ADR):
  1. ~~**Fase 3, X4 y V1 con hora de resultados `unknown` o `estimated`.**~~ **Resuelta (2026-11-12):** STRATEGY X4 "Hora desconocida: se asume antes de la apertura" (`exits.X4.unknown_timing_assumption: bmo`).
  2. **Fase 4, GICS de las empresas excluidas.** La tabla de Wikipedia solo trae los miembros actuales. Las empresas que salieron del índice no tienen GICS ahí, y G1 (excluir 40 y 60) y la normalización sectorial (N) lo necesitan. Opciones: tabla de cambios de Wikipedia, mapeo SIC → sector o asignación manual. Requiere ADR antes del backtest.
  3. **Fase 4, calendario.** El histórico de Tiingo tarda ~2 meses naturales por el límite de 500 símbolos únicos al mes. Si se arranca tarde, retrasa la Fase 4, salvo que se contrate un mes de FMP.
- **2026-11-12 — Dudas al implementar las Fases 2 y 3.** **Resueltas en [ADR-0004](decisions/0004-aclaraciones-a-1-0-tras-la-firma.md)** (§1 F14 = 0,5; §3 cascada de intereses en G4/F10; §7 X8b cada 52 semanas; §9 M8 con ≥ 60 sesiones; el resto, confirmadas). Se conserva el texto original:
  4. **F14 MAState, caso no definido.** STRATEGY da 1 si C > SMA50 > SMA200; 0,5 si C > SMA200 y SMA50 ≤ SMA200; 0 si C ≤ SMA200. No cubre **SMA200 < C ≤ SMA50 con SMA50 > SMA200**, que es justo un retroceso dentro de una tendencia alcista (el setup que buscamos). Hoy devuelve N/A: el bloque de tendencia se calcula igualmente con β y R² (60 % del peso, N8). Opciones: 0,5 (tendencia intacta, precio por debajo de la media rápida) o 1. Requiere ADR.
  5. **G7 con accruals N/A.** STRATEGY solo dice que G7 se cumple si M es N/A. Si M ≥ −1,78 pero F9 o el P90 del sector son N/A, el código da G7 por cumplido (la exclusión exige las dos alarmas). Confirmar.
  6. **G4 sin gastos financieros publicados.** Apple dejó de etiquetar `InterestExpense` en sus últimos informes; F10 queda N/A y G4 no se cumple (N/A ≠ "gastos ≈ 0"). Opciones: mantenerlo (excluye a la empresa por falta de dato), o tratar "sin etiqueta de intereses y sin deuda relevante" como gastos ≈ 0. Se medirá cuántas empresas afecta al calcular el universo elegible real.
  7. **Percentiles** (N3 y P90 de G7): interpolación lineal (la de numpy por defecto). STRATEGY no fija el método; el efecto es mínimo.
  8. **Deuda total sin ninguna etiqueta de deuda:** N/A (no se supone 0, DATA §5.5). Afecta a ROIC, EV y G4 de empresas sin deuda; se medirá con el universo real.
  9. **X4, sesión de la venta y del cálculo.** Tal como está escrita ("la última sesión completa anterior a la publicación … vender en la apertura de esa sesión"), con publicación tras el cierre el día D esa sesión es D, pero su cierre no se conoce en su apertura. El código vende en la apertura de la última sesión que **abre** antes de la publicación (D si `amc`/`dmh`; D−1 si `bmo` o desconocida, lo que cumple "la venta se adelanta una sesión") y evalúa la ganancia con el **cierre de la sesión anterior** a esa venta (coincide con el aviso de SPEC "venta de la mitad mañana"). Confirmar.
  10. **X8 (b), una sola vez.** "A las 52 semanas" se implementa como una comprobación en la revisión semanal en la que se cumplen exactamente 52 semanas desde la señal, no cada semana a partir de entonces. Confirmar.
  11. **X5 con FundRank N/A.** No cuenta como FundRank < 30 (a diferencia de X6, donde el YAML dice que una posición sin rango cuenta como por debajo). Los disparadores secundarios con datos N/A tampoco cuentan. Confirmar.
  12. **M8 con menos de 120 sesiones comunes.** La correlación es N/A y M8 no se aplica (G1 ya exige historial largo, así que solo afectaría a huecos de datos). Confirmar.
- **2026-11-12 — Constituyentes y descarga de Tiingo (Fase 1/Fase 4):**
  13. **Hueco de Watson/Actavis 2012-2015 en `fja05680`.** El histórico solo tiene un ticker AGN continuo de 1996 a 2020. Se ha partido el 2015-03-17 (`config/interval_splits.csv`): Allergan Inc (CIK 850693) antes y Allergan plc (antes Actavis, CIK 1578845) después. Watson/Actavis era miembro del índice entre 2012 y 2015 con los tickers WPI y ACT, y no aparece en el histórico: falta un miembro en esos años (sesgo de supervivencia pequeño). Para Allergan Inc de 2012 a 2015 no hay serie, porque Tiingo sirve con el ticker AGN la serie de Actavis y además la llama "Allergan Inc": el nombre de los metadatos de Tiingo no es fiable para distinguir empresas. Por eso la descarga solo acepta la serie de un ticker para el CIK más reciente (`ticker_reused` para los anteriores).
  14. **Empresas renombradas.** Si el ticker antiguo ya no existe en Tiingo (ABC → COR, Cencora), el intervalo se cubre con la serie del ticker nuevo del mismo CIK (`series_for`, `aliased_intervals` en el informe de cobertura). El cargador de precios de la Fase 4 debe usar la misma función.
  15. **Solapamientos de tickers de la misma empresa** en `fja05680` (KORS/CPRI en 2016-2018; PSKY/SKYD en 2026): mismo CIK, así que se quedan en uno al deduplicar por empresa en G1 (máximo ADV50).
- **2026-11-12 — Fase 5, universo elegible en el límite.** Tras ADR-0005 el universo elegible es 206 (t = 2026-11-11), pero 194–196 en agosto–octubre de 2026: justo por debajo del aviso de 200 (STRATEGY §3). La mayor causa restante es G4 (91 N/A, sobre todo deuda N/A por etiquetas de deuda presentes pero no en la fecha del TTM: PANW, MNST, VRSN, ULTA) y G5 (110). **Decisión de el mantenedor (2026-11-12): no se calibra nada todavía; se decide con el backtest (STRATEGY §0.5).** Cualquier cambio de definición, por ADR.
- **2026-11-12 — Fase 5, activación de los jobs.** Los workflows programados solo se ejecutan desde la rama por defecto: `weekly.yml` y `daily.yml` tienen que llegar a `main`, y la variable de repositorio `PIPELINE_REF` puede apuntar a la rama de la fase (como `BACKFILL_REF`). Sin `capital_eur` en `settings` las señales no llevan tamaño (solo M5 y M9).
- **2026-11-13 — V1, resto de `/rendimiento`.** (a) La curva de la cartera modelo está en **R acumuladas** (cada señal operable activada, valorada a mercado cada sesión; X4 cuenta por su fracción), con drawdown máximo desde un máximo que parte de 0 y exposición media en posiciones abiertas; no necesita capital. La curva de la **cartera real frente a SPY** sigue pendiente: exige valorar las ejecuciones reales día a día con el capital del satélite. (b) El **IC en vivo** (Spearman de ConvictionScore y de Z_Q/Z_V/Z_S/Z_M/Z_T frente al retorno a 13 semanas, sobre el universo elegible) se calcula al abrir la página, con los cierres de `prices_daily`; aparece 13 semanas después de la primera ejecución semanal. Si la página se vuelve lenta, moverlo al pipeline semanal (tabla propia). (c) **Cuestión abierta:** la condición de revisión "IC medio de ConvictionScore a 13 semanas ≤ 0 durante 26 semanas seguidas" admite dos lecturas (media móvil de 26 semanas ≤ 0, o 26 IC semanales consecutivos ≤ 0). La web muestra ambas cifras pero **no** activa el estado "en revisión" por IC hasta que se fije la definición (por ADR).
- **2026-11-12 — Fase 6, web.** Implementada sin datos publicados todavía (no hay ninguna ejecución semanal en Supabase): las páginas muestran sus estados vacíos y falta probarlas con datos reales y una sesión iniciada. Para entrar hace falta `ALLOWED_EMAIL` en Vercel/`.env.local` **y** el mismo email en `public.app_allowlist` (lo exige la RLS). La tabla de fundamentales de 10 años de `/ticker` depende de las tablas `fundamentals`/`metrics_snapshot` (pendiente de la Fase 2); hoy muestra las métricas TTM de `scores_weekly.raw`. V6 se activa en el YAML, no en `settings`, así que `/ajustes` lo muestra solo como lectura. supabase-js avisa de que Node 20 queda obsoleto: en Vercel conviene Node 22.

- **2026-11-13 — Métricas por activo del patrimonio (P4).** Investigación y plan de importación (tabla `pf_metrics`, botón «Actualizar métricas», hechos `met.*` para el LLM) en [`docs/METRICAS_ACTIVOS.md`](METRICAS_ACTIVOS.md), con lo verificado en vivo y lo que no. Primero lo barato y ya probado (Coin Metrics, miedo y codicia, hash rate, métricas de riesgo de los fondos con precios propios); probar desde Vercel el funding/OI y la API XBRL de la SEC antes de fiarse.
- **2026-11-13 — Rama `mejoras` (revisión integral).** Página `/estado` (salud del sistema con la acción que toca) y aviso en el panel; el job diario registra su fila en `runs`; CI sin ejecuciones duplicadas ni de solo documentación; Node ≥ 22; migración de seguridad (`pf_audit` sin `EXECUTE` para `anon`/`authenticated`, `search_path` fijo en `pf_analyses_immutable`) aplicada el 2026-11-13; presupuesto LLM de 10 USD (ADR-0007). Queda abierto el camino crítico: la **Fase 2** (migraciones de fundamentales, golden tests de 5 empresas, `dq` de fundamentales) y el backfill de Tiingo para la Fase 4.
- **2026-11-14 — Segunda propuesta de mejoras**: TWR/TIR y brecha de comportamiento, objetivo y presupuesto de riesgo por cubos, bandas de rebalanceo, diario de decisiones, avisos fiscales (720/721, dos meses); en el radar, Sharpe deflactado y PBO en el backtest, atribución por factores, coste de cada filtro y riesgo de *crash* del momentum.

- **2026-11-14 — Literatura sobre selección de acciones** ([`LITERATURA_SELECCION.md`](LITERATURA_SELECCION.md)). Cifras contrastadas con los originales. Candidatos a ablación para la Fase 4, registrados de antemano en [ADR-0009](decisions/0009-ablaciones-de-literatura.md) (propuesto, pendiente de firma): A1 momentum residual, A2 sorpresa de resultados (SUE), A3 rentabilidad operativa en caja, A4 crecimiento de activos (A5 veto MAX si sobra presupuesto de pruebas). La ablación M3 frente a M4 (retroceso) pasa a ser la prueba clave: es la regla con menos respaldo académico. No cambia nada de la estrategia.

- **2026-11-14 — CIK del universo histórico (D1).** Al descargar EDGAR para las 293 empresas que salieron del índice aparecieron **9 intervalos con un CIK equivocado**, todos resueltos por Massive con una entidad antigua o una filial del mismo nombre (AET, ARNC, CCE, CHK, CVC, DISCA, DISCK, HRS, RTN). Corregidos en `config/cik_overrides.csv` y en `reference/constituents_cik.csv`, con el nombre de EDGAR verificado. Se enlazan además **8 reorganizaciones en holding** en `config/cik_predecessors.csv` (APA, AVGO, BLK, CI, DIS, MYL, WRK, XRX), con el mismo mecanismo que XOM: también alargan el histórico en vivo de APA, AVGO, BLK, CI y DIS. **Resuelto el 2026-11-15 (ver nota de esa fecha), antes pendiente:** IR (hasta 2020-03 era Ingersoll-Rand plc, hoy TT, CIK 1466258; después Gardner Denver, CIK 1699150), BHGE (Baker Hughes Inc hasta 2017-07, fusión con GE Oil & Gas) y FTI (FMC Technologies hasta 2017-01, fusión con Technip). Aviso: si Tiingo sirve con el ticker IR la serie de Gardner Denver también antes de 2020, el precio de esos años es de otra empresa (mismo problema que la nota 13).
- **2026-11-14 — Cobertura de fundamentales point-in-time (D3).** `radar backfill fundamentals-report`: miembros del índice a 30 de junio con TTM conocido que trae ingresos, beneficio operativo, beneficio neto, CFO y activos totales: **55–63 % en 2012–2018, 74–82 % desde 2019**. Lo que más falta es `net_income` (982 empresa-año), luego `revenue` (515), `cfo` (371) y `operating_income` (332). En 2024 solo 24 de los 96 huecos son Financials o Real Estate (excluidos por G1); el resto son etiquetas XBRL no reconocidas, sobre todo en Industrials, Utilities y Materials. Causas y propuesta en [ADR-0010](decisions/0010-trimestres-entre-etiquetas-y-etiquetas-historicas.md) (firmado e implementado el 2026-11-15): derivar los trimestres por campo y no por etiqueta (una empresa que cambia de etiqueta a mitad de ejercicio pierde el trimestre, p. ej. el CFO de Apple en 2017) y añadir `ProfitLoss` sin minoritarios y etiquetas de ingresos anteriores a ASC 606. Simulado: 77–89 % y 93–94 %. Medido tras implementarlo: **76–88 % en 2012–2018 y 92–94 % desde 2019**. Universo elegible en vivo del 13-11-2026: 206 → 221 (entran 15, no sale ninguna).
- **2026-11-15 — IR, BHGE y FTI partidos (D1).** Fechas y CIK verificados en EDGAR (nombres anteriores y formularios de cotización), en `config/interval_splits.csv`, `config/cik_overrides.csv` y `reference/constituents_cik.csv`:
  - **IR** el 2020-03-03: Ingersoll-Rand plc (CIK 1466258, hoy TT) hasta el 2020-03-02 y, desde entonces, Ingersoll Rand Inc. (antes Gardner Denver, CIK 1699150).
  - **BHGE** el 2017-07-05: Baker Hughes Inc (CIK 808362, 25-NSE ese día) antes y Baker Hughes, a GE company (CIK 1701605) después.
  - **FTI** el 2017-01-17: FMC Technologies (CIK 1135152, 25-NSE ese día) antes y TechnipFMC (CIK 1681459) después.

  Descargados los `companyfacts` de 808362 y 1135152. **Precios, pendiente de reevaluar el estado de Tiingo cuando acabe la descarga en curso** (la descarga reescribe su estado: no se toca mientras corre). Con los intervalos partidos, `assess` marca como `ticker_reused` los tramos de un CIK anterior:
  - El tramo IR de Ingersoll-Rand plc deja de usar la serie de Gardner Denver (Tiingo IR empieza el 2017-05-12) y pasa a cubrirse con la serie de **TT**, que en Tiingo arranca en 1985 y tiene el mismo CIK (`series_for`).
  - El tramo BHGE 2017-2019 se cubre con **BKR**, que tiene el mismo CIK.
  - Baker Hughes Inc 2012-2017 necesitaría la serie de **BHI** (Tiingo la lista hasta el 2017-07-05), pero no hay ningún ticker del universo que la pida: hace falta un alias de serie por intervalo (por ejemplo, `config/price_aliases.csv`).
  - FMC Technologies 2012-2016 queda sin serie por la misma regla conservadora, aunque la serie FTI de Tiingo es continua desde 2001.
- **2026-11-15 — M10 no está conectado.** `strategy/sizing.allocate` aplica M10 (drawdown ≥ 15 % → sin entradas nuevas) si recibe `equity_history_eur`, pero `ledger.jobs.weekly_ledger` construye `LedgerContext` sin ese dato: el interruptor nunca salta, ni en vivo ni en el backtest. STRATEGY §7 habla del «drawdown del satélite (EUR, al cierre diario)» sin decir si es la cartera real (`fills`) o la cartera modelo. **Resuelto el 2026-11-15:** se fija que el satélite es la **cartera real**. `radar.ledger.satellite` calcula su valor diario en EUR (`capital_eur` de `settings` + resultado de los `fills`, cada uno a su EURUSD, + posiciones abiertas al cierre) y el trabajo semanal lo pasa a `weekly_ledger`. En el backtest, el satélite es la cartera simulada. Tests: `test_m10_*`.
- **2026-11-15 — Trimestres derivados con piezas de distinta base (BDX).** Cuando una empresa clasifica negocios como discontinuados, la diferencia de acumulados puede restar una pieza de operaciones totales y otra de continuadas. Pasa entre etiquetas (ADR-0010 §1) y también dentro de una etiqueta cuando el acumulado anterior se reexpresa y el anual no. Ejemplo: el CFO de BDX del FY2025-26, cuyo Q4 sale 1.852 M$ y con las piezas originales sería 1.354 M$. Opción para un ADR: derivar solo con piezas aceptadas en la misma versión (el anual con el acumulado de 9 meses del mismo ejercicio sin reexpresar), o marcar esos trimestres como `mixed_basis` en `dq`. Medido el 2026-11-15: versiones mezcladas en 17–179 empresas por año (pico en 2017–2018) y etiquetas distintas en 20–75; con versiones mezcladas, el TTM cambia una mediana del 0,6 %, pero más de un 20 % en 47 empresas-año. [ADR-0011](decisions/0011-trimestres-derivados-con-piezas-de-la-misma-version.md) firmado e implementado el 2026-11-15: trimestres con piezas de la misma versión y aviso `mixed_tags`. La cobertura no cambia; el universo elegible del 13-11-2026 pasa de 221 a 220 (sale BDX por G4, con su EBITDA ya sin inflar).
- **2026-11-15 — Cobertura de precios: el 90 % no depende solo del presupuesto.** El presupuesto mensual de Tiingo (500 símbolos únicos, 427 útiles con margen y reserva) se agotó en noviembre; se reinicia el **2026-12-01** y hacen falta ~16–17 horas de `radar.ps1 backfill` (2 llamadas por símbolo, 45 por hora; tarea «Radar backfill diciembre», ver OPERACION) para los 350 símbolos sin intentar y los 9 reabiertos por `tiingo_name_aliases.csv`. El informe `radar backfill report` da ahora el **máximo alcanzable** por año: 94,0 % en 2012–2015 (92,8 % antes de los alias de serie de `tiingo_series_aliases.csv`: BHI, WYN, GAP, BFH, BBBYQ, CSC y FTI) y ≥ 96 % desde 2016, contando los renombrados que se cubrirán por CIK cuando se descargue su ticker nuevo (UTX→RTX, ANTM→ELV, BLL→BALL, JEC→J…). El margen sobre el 90 % es estrecho: si tras la descarga de diciembre 2012–2015 queda por debajo, las opciones son (a) empezar el desarrollo en el primer año ≥ 90 %, como ya prevé VALIDATION §2, o (b) un mes de FMP para los ~20 intervalos sin serie (TSS, LLL, CA, MON, SPLS, STI, EMC, APC…: tickers que Tiingo sirve hoy para otra empresa o no lista). Alternativas gratuitas revisadas el 2026-11-15: Alpaca (gratis, con excluidas, pero solo desde 2016: ya es la fuente en vivo); Alpha Vantage gratis solo da las 100 últimas sesiones (`outputsize=full` es de pago); Massive gratis, 2 años; Stooq y yfinance descartadas en ADR-0002 (sin excluidas garantizadas). Decisión del mantenedor, no del código.
- **2026-11-15 — Revisión del motor (anticipación).** Corregido: (1) capitalización en el backtest con acciones en otra base de splits que el precio (empresas con splits futuros parecían hasta 40 veces más baratas, F5–F7); (2) la vista de referencia de X5 (`roic_lookback_basis: fiscal_quarters_as_first_reported`) se fechaba con la última versión del trimestre, que es el comparativo del 10-Q de este año, y devolvía siempre `None`: el disparador «roic» de X5 no podía saltar nunca, en vivo ni en el backtest; ahora usa la primera publicación (`PointInTime.first_available`) y la misma base de splits que la vista actual. Revisado sin cambios: precios y VIX cortados en `t`, fundamentales con `available_date < t`, ADV invariante a splits, contabilidad y reproducción diaria. Limitación aceptada que conviene recordar al leer el informe: los miembros actuales llevan el GICS de hoy (VALIDATION D5, ADR-0012), así que Visa, Mastercard, PayPal, FIS, Fiserv y Global Payments (Financials desde 2023) quedan excluidas por G1 en todo 2012–2021, aunque entonces eran Information Technology.
- **2026-11-16 — Ideas aplazadas de la Ola 12 (contexto de selección).**
  - **Hecho el 2026-11-16 (Ola 13, ADR-0016)** las tres primeras: la revisión crítica, la vista del día y el registro de atención (con Wikipedia y Finnhub en lugar del 13F, que es trimestral y con 45 días de retraso).
  - **Revisión crítica automática** de cada señal nueva («abogado del diablo» con el analista LLM: riesgos del último 10-Q, 8-K y noticias) en el informe del sábado y en Telegram. No cambia la señal: ayuda a decidir no ejecutar (O4).
  - **«Vista del día» bajo demanda**: un botón en la web guarda una petición en Supabase (máximo una al día). Una tarea de Windows de tu usuario la recoge y publica elegibilidad, puntuaciones, embudo y setups en una tabla aparte, marcada como «no genera señales». La estrategia sigue siendo semanal.
  - **Registrar atención o sentimiento desde ahora** (13F de la SEC, o una fuente con API y licencia verificadas) para medirlo con el panel de IC en vivo en 6–12 meses. Nunca como filtro sin ADR y backtest.
  - **Estrategia B** (Weinstein + FCF) sigue en V2. La comparación M3 frente a M4 ya está registrada para la Fase 4 (ADR-0013).
- **2026-11-16 — Acciones en circulación con varias clases ([ADR-0014](decisions/0014-acciones-en-circulacion-con-varias-clases.md), firmado e implementado).** Sin cifra de portada, la capitalización (F5–F7) usa la media ponderada básica del último trimestre publicado (80–100 días), ajustada por splits; origen `basic_weighted_average` y recuento en dq (`shares_basic_weighted_average`). Medido antes de firmar: mediana del 0,34 % frente a la portada en 19.969 informes de empresas con una sola clase (0,84 % tras un 10-K). Redescarga de `companyfacts` con la etiqueta terminada el 2026-11-16: 789 empresas, ningún error (322 pendientes de la ejecución del 15-nov, cortada en el CIK 0001039101). Efecto en los miembros del índice: ganan capitalización de 7 a 13 por fecha (2013: BRCM, EL, EXPE, GHC, HRL, MKC, RL; 13-11-2026: ABNB, DASH, EL, HRL, LEN, META, MKC, OKTA, RDDT, RL, TKO, UHS, XYZ); quedan sin ella de 3 a 10.
- **2026-11-19 — Literatura del radar leída completa ([ADR-0017](decisions/0017-variantes-tras-la-lectura-completa-de-la-literatura.md), aceptado).**
  - **Regla de suspensión por IC (STRATEGY §11), acordada en principio:** sustituir «IC medio a 13 semanas ≤ 0 durante 26 semanas» (ventanas solapadas: unas 2 observaciones independientes) por un IC medio sobre 52 semanas con su t de Newey-West (12 retardos). El umbral se fijará a partir de la distribución del IC en desarrollo (VALIDATION §4), **antes** del test, en su propio ADR con versión A-1.1.
  - **Diagnóstico pendiente (sin efecto en señales):** correlación Z_V–Z_M en el universo, correlación ID–R², rendimiento de M6 condicionado al estado de Daniel y Moskowitz (mercado a 24 meses < 0 y varianza a 126 sesiones) y rotación unilateral mensual de cada prueba (Novy-Marx y Velikov).
  - **Candidata para después de medirla en el IC en vivo:** ventas oportunistas de directivos (Cohen, Malloy y Pomorski) como veto. Antes hay que verificar en la documentación de la SEC la fecha desde la que el Form 4 es XML estructurado (regla 9).
