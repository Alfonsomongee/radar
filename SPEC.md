# SPEC.md — Radar S&P 500

Especificación maestra. Fuente de verdad del **qué** y el **cómo**. Las reglas de inversión viven en `docs/STRATEGY.md`; las fuentes de datos, en `docs/DATA.md`; el plan de trabajo, en `docs/ROADMAP.md`; las decisiones, en `docs/decisions/`.

---

## 1. Propósito

Plataforma web **personal y privada** que cada semana:

1. actualiza datos de precios y fundamentales del S&P 500;
2. aplica un filtro de calidad fundamental y una estrategia técnica de swing/position trading (1–12 meses, velas diarias y semanales);
3. publica un informe con señales, lista de vigilancia, contexto de mercado y fichas por empresa;
4. registra cada señal de forma inmutable y mide su resultado frente al S&P 500, en USD y EUR;
5. ayuda a gestionar posiciones reales: tamaño, stops, avisos de resultados y salidas.

### No-objetivos
- **No** ejecuta órdenes en ningún broker. La ejecución es manual.
- **No** opera intradía ni con velas inferiores a diarias.
- **No** es pública ni da recomendaciones a terceros (licencias de datos y normativa).
- **No** usa un LLM para decidir, puntuar ni dimensionar.

---

## 2. Decisiones cerradas

| Tema | Decisión |
|---|---|
| Uso | Dinero real desde el inicio, con capital pequeño. Entrada real **solo tras superar el gate del MVP** (ROADMAP §Gate) y con rodaje al 0,5 % de riesgo durante 8 semanas |
| Estrategia inicial | A — Calidad a precio razonable + momentum, con entrada en retroceso (`A-1.0`), basada en el informe cuantitativo de partida y en la literatura de factores. B y C en V2 |
| Presupuesto de datos | **0 €/mes** (ADR-0002, sustituye ADR-0001 punto 3). **EDGAR**: fundamentales tal como se publicaron, fechas históricas de resultados (8-K Item 2.02) y CIK. **Alpaca** (plan gratuito, feed SIP): precios en vivo; respaldo yfinance. **Tiingo** (plan gratuito, descarga incremental reanudable): histórico para el backtest, con empresas excluidas; adaptador FMP preparado para un posible pago de un solo mes. **Finnhub**: calendario de resultados en vivo. **`fja05680/sp500`** + tabla ticker → CIK: constituyentes históricos. **`datasets/s-and-p-500-companies`** (copia de la tabla de Wikipedia): GICS actual (limitación D5). **FRED**: VIX y VIX3M. **BCE**: EURUSD. **Massive** (plan gratuito): contraste diario y respaldo en vivo. Precio TR calculado por el pipeline (DATA §5.6). Detalle y estado de verificación en DATA §1 |
| Hosting | **Vercel** (web) + **Supabase** (Postgres, Auth, Storage) |
| Frontend | **Next.js** (App Router) + TypeScript |
| LLM | Interfaz **multiproveedor compatible con OpenAI**; por defecto un plan gratuito (Gemini; alternativa Groq) con tope de peticiones (ADR-0002, sustituye ADR-0001 punto 6). Solo análisis cualitativo, V1 |
| Riesgo | Moderado: hasta 12 posiciones, 1 % de riesgo por operación |
| Universo | Solo S&P 500 |
| Divisa de referencia | EUR para el resultado; USD para niveles operativos |
| Avisos | Telegram (bot privado) |

---

## 3. Arquitectura

```
┌──────────────────── GitHub Actions (cron) ────────────────────┐
│  weekly.yml  (sábado)          daily.yml (mar–sáb)            │
│        │                              │                       │
│        ▼                              ▼                       │
│   Pipeline Python (paquete `radar`, CLI `radar`)              │
│   providers → ingest → normalize → features → regime          │
│   → eligibility → scoring → strategy → ledger → llm → publish │
└──────────┬───────────────────────────────┬────────────────────┘
           │ Parquet (raw/normalized)      │ upserts (service role)
           ▼                               ▼
   Supabase Storage (privado)      Supabase Postgres (RLS)
                                           │
                                           ▼
                              Next.js en Vercel (Supabase Auth,
                              1 usuario en allowlist)
                                           │
                                     Telegram (avisos)
```

- **Pipeline sin servidor**: solo corre en GitHub Actions. Nada que mantener encendido.
- **Datos pesados** (histórico completo de precios, respuestas crudas) en Parquet en Supabase Storage. **Datos que la web consulta** (últimos 3 años de precios, métricas, señales, cartera) en Postgres.
- La web lee de Postgres con el cliente de servidor de Supabase. Escribe solo en tablas de usuario (`positions`, `fills`, `theses`, `settings`).

### 3.1 Estructura del repositorio

```
radar-sp500/
├── CLAUDE.md
├── SPEC.md
├── docs/
│   ├── STRATEGY.md
│   ├── DATA.md
│   ├── ROADMAP.md
│   └── decisions/            # ADRs: 0001-…, 0002-…
├── pipeline/
│   ├── pyproject.toml        # uv
│   ├── config/
│   │   ├── strategy_a_v1.yaml
│   │   └── settings.yaml     # no secretos
│   ├── src/radar/
│   │   ├── cli.py            # Typer: radar run|ingest|probe|backtest|…
│   │   ├── config.py         # pydantic-settings
│   │   ├── providers/        # alpaca.py, tiingo.py, fmp.py, edgar.py, finnhub.py, fred.py, constituents.py, wikipedia.py, yfinance_fallback.py
│   │   ├── ingest/           # universe, prices, facts (EDGAR), filings, earnings, fx, vix
│   │   ├── normalize/        # esquemas canónicos, mapeo de símbolos
│   │   ├── storage/          # parquet_store.py, supabase_store.py
│   │   ├── features/         # indicators.py, fundamentals.py, beneish.py, piotroski.py, normalize.py, ranks.py
│   │   ├── regime.py
│   │   ├── strategy/         # eligibility.py, selection.py, setup_a.py, vetoes.py, orders.py, stops.py, exits.py, sizing.py
│   │   ├── scoring.py
│   │   ├── ledger/           # signals.py, state_machine.py, outcomes.py
│   │   ├── backtest/         # engine.py, report.py
│   │   ├── llm/              # client.py (compatible con OpenAI, multiproveedor), prompts/, schemas.py (V1)
│   │   ├── notify/           # base.py (interfaz Notifier, independiente del canal), telegram.py
│   │   ├── dq.py             # calidad de datos
│   │   └── publish.py
│   └── tests/
│       ├── fixtures/         # respuestas de API grabadas, series de precios
│       └── …
├── web/                      # Next.js
├── supabase/
│   └── migrations/           # SQL versionado
└── .github/workflows/        # ci.yml, weekly.yml, daily.yml
```

---

## 4. Pipeline

### 4.1 Principios
- **Idempotente**: relanzar un paso con el mismo `as_of` produce el mismo resultado y no duplica filas.
- **Por pasos**: `radar run weekly --step <nombre>` y `radar run weekly --from <nombre>`.
- **Point-in-time**: ninguna función de estrategia recibe datos posteriores a `as_of`. Los fundamentales se filtran por `accepted_at`.
- **Funciones puras** en `strategy/`, `features/`, `scoring.py`: entrada = DataFrames/objetos a fecha `as_of`, salida = resultados. Sin E/S. El backtest y la ejecución en vivo usan **exactamente el mismo código**.
- **Trazabilidad**: cada ejecución crea una fila en `runs` con git SHA, versión de estrategia, fuentes usadas e informe de calidad de datos.

### 4.2 Job semanal (`weekly.yml`, sábado 06:00 UTC)

| # | Paso | Descripción |
|---|---|---|
| 1 | `universe` | Constituyentes actuales; detectar altas/bajas; GICS; deduplicar doble clase |
| 2 | `prices` | Descarga incremental (desde la última fecha almacenada − 5 sesiones) de **todos** los constituyentes (incluidos Financials y Real Estate, necesarios para Breadth200) + SPY + RSP + 11 ETFs sectoriales (XLK, XLV, XLY, XLP, XLI, XLE, XLU, XLB, XLC, XLF, XLRE) + EURUSD + VIX/VIX3M (FRED) |
| 3 | `filings` | Detectar presentaciones nuevas (10-K, 10-Q, 8-K) desde la última ejecución |
| 4 | `fundamentals` | Volver a descargar `companyfacts` de EDGAR **solo** de las empresas con presentación nueva; reconstruir trimestres y TTM tal como se publicaron (DATA §4–5); recalcular métricas |
| 5 | `earnings` | Calendario de resultados de las próximas 8 semanas |
| 5b | `short-interest`, `forensic` | Contexto (ADR-0015): posiciones cortas de FINRA y alarmas forenses de EDGAR; si fallan, la semana sigue |
| 6 | `dq` | Validaciones (ver `docs/DATA.md` §6). Errores críticos → abortar y avisar |
| 7 | `regime` | R1–R3, estado y límites |
| 8 | `eligibility` | G1–G7 → universo elegible |
| 9 | `scoring` | Normalización N1–N8, factores F1–F14, ConvictionScore, FundamentalScore, rangos; se guarda la sección transversal completa |
| 10 | `strategy` | Selección C1–C4, setup P1–P4, vetos, órdenes, stops, tamaño; lista de vigilancia; revisión semanal de salidas X5–X8 |
| 11 | `ledger` | Alta de señales nuevas (inmutables) y sombras; expirar pendientes; actualizar outcomes e IC semanal |
| 12 | `llm` | (V1) Analista para candidatos nuevos o con presentación nueva |
| 12b | `review` | Revisión crítica («abogado del diablo») de cada señal operable nueva, por Telegram (ADR-0016); informativa (O4), no bloquea |
| 12c | `attention` | Registro de atención: visitas a Wikipedia y titulares de Finnhub de cada miembro (ADR-0016); contexto, no bloquea |
| 13 | `publish` | Upserts en Postgres, Parquet en Storage, informe semanal |
| 14 | `notify` | Resumen por Telegram |

Duración objetivo: < 15 min. Cualquier fallo → mensaje de Telegram con el paso y el error.

### 4.3 Job diario (`daily.yml`, mar–sáb 05:30 UTC, tras el cierre de EE. UU.)

1. Precios del día para tickers con señal pendiente o posición abierta (modelo y real), SPY y EURUSD.
2. Máquina de estados de señales (STRATEGY §5.4 y §8): `PENDING → TRIGGERED | INVALIDATED | EXPIRED | GAPPED_OVER`; `TRIGGERED → BE | STOP_RAISED | STOPPED | EARNINGS_REDUCE | FUND_EXIT | CONVICTION_EXIT | TREND_EXIT | TIME_EXIT → CLOSED`.
3. Avisos a Telegram: orden activada o ejecutada (→ colocar stop GTC, K4), orden invalidada o expirada, stop tocado, breakeven alcanzado, nuevo stop Chandelier a trasladar al broker (X2), venta de la mitad mañana por resultados (X4), resultados en ≤ 3 sesiones, posición real con stop distinto del calculado por el sistema, interruptor M10.
4. Efecto colateral deseado: mantiene activo el proyecto de Supabase.
5. **Mensaje de contexto** (`alerts.py`, aparte de los avisos operativos; nunca es una orden ni una regla): valores de la última lista de vigilancia que **hoy** cumplen C4 y P1–P4 y ayer no (la señal, si la hay, solo sale en la revisión del viernes), resultados en ≤ 5 sesiones de las acciones que tienes en Patrimonio, y 8-K materiales o avisos NT 10-K/10-Q nuevos (≤ 10 días) de esas acciones y de las posiciones abiertas del radar, leídos de EDGAR `submissions` y guardados en `filings`. Por eso el paso 1 también descarga los precios de la lista de vigilancia y de tus acciones.

**Convenciones de la máquina de estados** (`ledger/state.py`, Fase 5):
- Cada día se **reconstruye** la historia de cada señal no cerrada a partir de su registro inmutable, las barras posteriores a `t` y las salidas semanales ya registradas. Solo se insertan los eventos nuevos (ids deterministas): relanzar un día no duplica nada.
- Orden dentro de una sesión: apertura (salida semanal pendiente → cierre total; X4 → venta de la mitad), intradía (stop del broker, X1; si la apertura queda por debajo del stop, se ejecuta a la apertura), cierre (X3, X2 y actualización del stop del broker si sube ≥ 0,25·ATR14).
- En la sesión de ejecución, el stop se compara con el mínimo de esa sesión (no se sabe qué ocurrió antes; lectura conservadora).
- R es siempre el de K3 (P_trigger − Stop_0). El riesgo real de una ejecución peor (E7) se guarda en el evento `TRIGGERED`.
- Las sombras siguen la misma máquina de estados (ejecución hipotética E3–E7) y tienen outcomes, para medir el coste de cada filtro.
- Hasta que exista la cartera real (Fase 6), V5, V6 y los límites M5–M9 usan la **cartera modelo** (señales operables no cerradas). Sin `capital_eur` en `settings` no hay tamaño: solo se aplican M5 (número de posiciones) y M9.
- **Outcomes** (`signal_outcomes`): desde el precio de ejecución hasta el cierre de la sesión de ejecución + 21/63/126/252, con la serie TR; en EUR con EURUSD de ambas fechas; SPY y el ETF SPDR del sector, de cierre a cierre; MFE/MAE en R.

### 4.4 Backtest y validación (`radar backtest`, `radar validate`)
Protocolo completo en `docs/VALIDATION.md`: datos point-in-time y tal como se publicaron, periodos fijos (desarrollo / validación / test único), costes, diagnóstico de IC, ablación, robustez, Deflated Sharpe Ratio y criterios de aceptación registrados de antemano. El motor reutiliza exactamente las funciones de `strategy/`, `features/` y `scoring.py`. Toda ejecución queda en `backtest_trials`.

---

## 5. Modelo de datos (Supabase Postgres)

Convenciones: `snake_case`, `timestamptz` en UTC, importes en USD salvo sufijo `_eur`. Todas las tablas con RLS activada.

```sql
-- Referencia
tickers(symbol text pk, cik text, name text, gics_sector text, gics_industry text,
        share_class_group text, is_eligible bool, updated_at timestamptz)
constituents_history(symbol text, start_date date, end_date date null, pk(symbol, start_date))

-- Mercado (últimos ~3 años; histórico completo en Parquet)
prices_daily(symbol text, date date, open numeric, high numeric, low numeric, close numeric,
             close_tr numeric, volume bigint, pk(symbol, date))
fx_daily(date date pk, eurusd numeric)

-- Fundamentales
filings(symbol text, accession_no text, form text, period_end date, filed_at date,
        accepted_at timestamptz, url text, items text null, pk(accession_no, symbol))
                                     -- 10-K/10-Q (y enmiendas), 8-K materiales (1.01-1.03, 2.01, 2.02,
                                     -- 2.05, 2.06, 3.01, 4.01, 4.02, 5.01, 5.02) y NT 10-K/10-Q de los
                                     -- últimos 3 años; solo contexto (web, LLM), nunca reglas;
                                     -- GOOGL/GOOG comparten CIK y número de registro
fundamentals(symbol text, period_end date, fiscal_year int null, fiscal_period text ('Q'|'FY'),
             accepted_at timestamptz, source text, data jsonb, pk(symbol, period_end, fiscal_period, accepted_at))
                                     -- valores trimestrales tal como se conocían en cada run
                                     -- ({flows, balance, derived, accessions}); una reexpresión añade fila
fundamentals_annual(symbol text, period_end date, fiscal_period text, as_of date, data jsonb,
                    pk(symbol, period_end, fiscal_period))   -- 10 FY + TTM point-in-time del último
                                     -- run semanal ({flows, balance, sources}), para /ticker
metrics_snapshot(symbol text, as_of date, metrics jsonb, quality_status text,
                 quality_detail jsonb, pk(symbol, as_of))
earnings_calendar(symbol text, date date, time text, source text, fetched_at timestamptz, pk(symbol, date))
                                     -- próximos (Finnhub) y pasados ~13 meses (8-K Item 2.02), para X4

-- Ejecuciones y mercado
runs(id uuid pk, kind text, as_of date, strategy_version text, code_sha text, status text,
     started_at timestamptz, finished_at timestamptz, sources jsonb, dq_report jsonb)
regime(as_of date pk, spy_close numeric, spy_sma200 numeric, breadth numeric, vix_ratio numeric, state text)

-- Registro de señales (inmutable)
signals(id uuid pk, run_id uuid, symbol text, strategy_version text, as_of date,
        regime_state text, regime jsonb, conditions jsonb, vetoes jsonb, blocked_by text null,
        score numeric, score_breakdown jsonb, sector text, trigger_price numeric,
        limit_price numeric, stop0 numeric, r_usd numeric, atr numeric, eurusd numeric,
        theo_shares int, valid_until date, code_sha text, created_at timestamptz,
        unique(strategy_version, as_of, symbol))
        -- id = uuid5(versión|as_of|símbolo): relanzar la semana no duplica.
        -- blocked_by null = señal operable; si no, sombra: regime | V2 | M4-M10 (STRATEGY §10)
signal_events(id uuid pk, signal_id uuid, ts timestamptz, type text, price numeric, detail jsonb)
        -- id = uuid5(señal|tipo|día); solo inserción (trigger), como signals
signal_outcomes(signal_id uuid, horizon int, ret_usd numeric, ret_eur numeric,
                spy_ret_usd numeric, spy_ret_eur numeric, sector_ret_usd numeric,
                mfe_r numeric, mae_r numeric, computed_at timestamptz, pk(signal_id, horizon))
watchlist(run_id uuid, as_of date, symbol text, conv_rank numeric, missing_rules text[], distance jsonb, pk(run_id, symbol))
scores_weekly(as_of date, symbol text, raw jsonb, z jsonb, conviction numeric, fundamental numeric,
              conv_rank numeric, fund_rank numeric, mom_rank numeric, eligible bool,
              eligibility jsonb, funnel jsonb, context jsonb,
              pk(as_of, symbol))   -- raw incluye close y sma200 en t (X7); funnel y context: ADR-0015
                                     -- sección transversal completa, para IC en vivo
short_interest(symbol text, settlement_date date, short_qty numeric, avg_daily_volume numeric,
               days_to_cover numeric, pk(symbol, settlement_date))   -- FINRA, contexto (ADR-0015)
forensic_flags(symbol text, cik text, kind text, phrase text, accession_no text, document text,
               form text, file_date date, pk(symbol, kind, accession_no, document))   -- EDGAR, contexto
backtest_trials(id uuid pk, created_at timestamptz, model text, period text, start_date date,
                end_date date, params_hash text, params jsonb, code_sha text, status text,
                error text, sharpe_weekly numeric, weekly_returns jsonb, metrics jsonb)
                -- toda ejecución, solo inserción; alimenta el DSR y el PBO (radar trials report)

-- Cartera real (escribe el usuario desde la web)
positions(id uuid pk, signal_id uuid null, symbol text, opened_at date, status text,   -- open | closed
          stop_current numeric, notes text)
fills(id uuid pk, position_id uuid, ts timestamptz, side text, qty numeric, price numeric,
      fees numeric, eurusd numeric)
theses(position_id uuid pk, thesis text, invalidators jsonb, updated_at timestamptz)   -- V1
decision_journal(id uuid pk, decided_at date, scope text, action text, symbol text,
                 position_id uuid null, instrument_id uuid null, price numeric, currency text,
                 thesis text, sell_if text, horizon_months int, confidence int)   -- diario (P6)
decision_reviews(id uuid pk, journal_id uuid fk, due_months int, reviewed_at date,
                 outcome text, price numeric, note text, unique(journal_id, due_months))
settings(key text pk, value jsonb, updated_at timestamptz)   -- capital_eur, risk_pct, rodaje_until, v6_enabled, …

-- LLM (V1)
llm_reports(symbol text, cache_key text pk, accession_nos text[], model text,
            prompt_version text, report jsonb, error text, requests int,
            prompt_tokens int, completion_tokens int, cost_usd numeric, created_at timestamptz)
signal_reviews(signal_id uuid fk, prompt_version text, symbol text, as_of date, model text,
               accession_nos text[], sources jsonb, review jsonb, error text, requests int,
               prompt_tokens int, completion_tokens int, cost_usd numeric, created_at timestamptz,
               pk(signal_id, prompt_version))   -- revisión crítica (ADR-0016), informativa

-- Vista del día y atención (ADR-0016; nunca señales ni reglas)
day_view_requests(id uuid pk, requested_at timestamptz, requested_by text, status text,
                  started_at timestamptz, finished_at timestamptz, as_of date, message text)
                  -- una por día UTC (índice único parcial; las fallidas no cuentan)
day_view(as_of date, symbol text, eligible bool, conv_rank, fund_rank, mom_rank numeric,
         funnel jsonb, context jsonb, close numeric, request_id uuid, computed_at timestamptz,
         pk(as_of, symbol))
attention_weekly(as_of date, symbol text, wiki_article text, wiki_views_7d, wiki_base_7d,
                 wiki_abnormal, wiki_abnormal_pct numeric, news_7d int, news_capped bool,
                 news_pct numeric, pk(as_of, symbol))
```

**Inmutabilidad**: un trigger de Postgres impide `UPDATE`/`DELETE` en `signals` (salvo el rol de servicio, en migraciones explícitas). Los cambios de estado van a `signal_events`.

**RLS**: lectura solo para el usuario autenticado cuyo email está en `ALLOWED_EMAIL`. Escritura en `positions`, `fills`, `theses`, `settings` solo para ese usuario. El pipeline escribe con la service role key, que **solo** existe como secreto de GitHub Actions.

---

## 6. Web (Next.js en Vercel)

Stack: Next.js (App Router, Server Components), TypeScript estricto, Tailwind, shadcn/ui, TanStack Table, `lightweight-charts` (gráficos de precios), Recharts o ECharts (fundamentales y régimen), `@supabase/ssr`. Idioma de la interfaz: español. Diseño sobrio, denso en información, legible en móvil.

| Ruta | Contenido |
|---|---|
| `/login` | Enlace mágico de Supabase Auth; solo `ALLOWED_EMAIL` |
| `/` | Estado del régimen · señales nuevas de la semana · posiciones abiertas con distancia al stop en R · avisos (resultados, stops) · tamaño de la lista de vigilancia · fecha y estado de la última ejecución |
| `/semana/[fecha]` | Informe semanal: señales ordenadas por puntuación, señales bloqueadas (y por qué), lista de vigilancia (convicción alta esperando retroceso, con la regla que falta), altas y bajas respecto a la semana anterior, resumen de calidad de datos |
| `/ticker/[symbol]` | Gráfico con velas diarias/semanales, SMA50/200, volumen, RSI y D50 en paneles, marcadores de señales históricas y líneas de trigger/límite/stop inicial/stop Chandelier · lista de reglas con su valor y si cumple · radar de los 5 bloques con sus z y percentiles · fundamentales 10 años (tabla + gráficos) · puntuación desglosada · próximos eventos · pestaña auxiliar con el widget de TradingView · (V1) ficha del analista LLM |
| `/dia` | (ADR-0016) Vista del día bajo demanda: botón «Calcular vista del día» (una petición al día, la calcula la tarea «Radar vista del dia» del PC) · elegibilidad, embudo y retroceso con el último cierre · empresas que pasan todas las capas hoy y las que avanzan respecto al semanal. **No genera señales** |
| `/senales` | Registro completo, filtrable por versión, estado, sector y régimen; MAE/MFE |
| `/cartera` | Posiciones reales · **calculadora de tamaño** (señal + capital + EURUSD → acciones, nominal, riesgo en €, comprobación de M4–M9) · alta de ejecuciones |
| `/rendimiento` | (V1) Métricas de STRATEGY §11, curva de la cartera modelo en R con drawdown y exposición, IC en vivo por bloque. Pendiente: curva de la real frente a SPY, en USD y EUR |
| `/regimen` | (V1) Historial de breadth, SPY frente a SMA200, fuerza relativa sectorial |
| `/ajustes` | Capital del satélite, riesgo, fin del rodaje, V6 (regla de los dos meses) activado |

`lightweight-charts` exige el logo/enlace de atribución de TradingView: se mantiene activado.

Implementación (Fase 6): las páginas se renderizan en cada petición (sin Cache Components: todas leen la sesión). `proxy.ts` refresca la sesión de Supabase y manda a `/login` sin sesión; `lib/auth.ts` (capa de acceso a datos) verifica el JWT con `getClaims()` y que el email sea `ALLOWED_EMAIL` en cada página y Server Action, y la RLS lo vuelve a exigir con `app_allowlist`. El enlace mágico solo se envía a `ALLOWED_EMAIL`, con la misma respuesta para cualquier dirección, y vuelve por `/auth/confirm`. La calculadora de `/cartera` porta M2–M7 y M9 de `strategy/sizing.py`; M8 y M10 los aplica el pipeline y se muestran a partir de `signals.blocked_by`. Los parámetros que usa la web (`lib/strategy.ts`) se comprueban en un test contra `strategy_a_v1.yaml`.

---

## 7. Analista LLM (V1)

- **Proveedor**: cualquiera compatible con la API de OpenAI, elegido por variables de entorno (`LLM_PROVIDER`, `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`). Por defecto, el plan gratuito de Gemini (alternativa gratuita: Groq); los proveedores de pago (p. ej., DeepSeek) solo se usan si `LLM_MONTHLY_BUDGET_USD` > 0 (ADR-0002 §2.6). Ningún nombre de modelo en el código; comprobar los vigentes en la documentación del proveedor al implementarlo.
- **Entradas** (todas de EDGAR): 10-K más reciente (Item 1 Business, Item 1A Risk Factors, Item 7 MD&A), Item 1A del 10-K anterior (para la comparación), último 10-Q (Item 2), último 8-K con Exhibit 99.1 (nota de prensa de resultados). Recorte por secciones hasta el presupuesto de tokens.
- **Salida**: JSON validado con pydantic:

```json
{
  "business_model": "string",
  "revenue_drivers": [{"driver": "string", "share_hint": "string", "source": "accession#section"}],
  "moat": {"type": "string", "evidence": "string", "durability": "low|medium|high", "source": "…"},
  "key_risks": [{"risk": "string", "severity": "low|medium|high", "new_vs_prior_year": true, "source": "…"}],
  "last_quarter": {"summary": "string", "guidance_change": "raised|maintained|lowered|none", "source": "…"},
  "bull_case": ["string"],
  "bear_case": ["string"],
  "thesis_invalidators": ["string"],
  "red_flags": ["string"],
  "confidence": "low|medium|high"
}
```

- **Reglas**: toda afirmación lleva `source`; el modelo no recibe la puntuación ni la señal; el prompt prohíbe recomendaciones de compra o venta; si el JSON no valida → un reintento → si falla, se guarda el error y la web muestra "análisis no disponible".
- **Caché**: `cache_key` = hash(símbolo, números de presentación, `prompt_version`, modelo). Solo se paga cuando hay una presentación nueva.
- **Topes**: `LLM_MAX_REQUESTS_PER_DAY` (planes gratuitos) y `LLM_MONTHLY_BUDGET_USD` (0 por defecto). Si se alcanza cualquiera de los dos, el paso `llm` se omite y se avisa. Un 429 del proveedor cuenta como tope alcanzado: no se reintenta en bucle.
- **Implementación** (`pipeline/src/radar/llm/`, comando `radar llm`, paso del workflow semanal con `continue-on-error`):
  - **Qué empresas**: posiciones abiertas, luego las señales de la última semana (operables antes que sombras) y luego la lista de vigilancia por ConvRank. Se procesan en ese orden hasta el tope.
  - **Documentos**: `submissions` (filas `recent`, con `primaryDocument`) elige el último 10-K, el anterior, el último 10-Q y el último 8-K con Item 2.02; el Exhibit 99.1 sale del listado `index.json` de la carpeta de la presentación. Las enmiendas (10-K/A) se ignoran. Recortes por sección (en caracteres): Item 1 25 000, Item 1A 30 000, Item 7 35 000, Item 1A anterior 20 000, 10-Q Item 2 20 000, Ex. 99.1 15 000.
  - **Llamada**: `POST {LLM_BASE_URL}/chat/completions` con `response_format: {"type": "json_object"}`. Ante 5xx (proveedor saturado) espera 10 s y 30 s antes de rendirse; el 429 nunca se reintenta. Cada `source` debe citar una de las etiquetas `accession#sección` entregadas; si no, cuenta como JSON no válido.
  - **Tope diario**: suma de `requests` de las filas creadas hoy (UTC). Antes de cada empresa se reservan 2 peticiones (intento + reintento). Una fila con `error` se reintenta en la siguiente ejecución.
  - **Respaldo de pago (DeepSeek)**: cadena Gemini → DeepSeek (`llm/client.py::FallbackClient`). Solo se usa si el principal sigue con **5xx tras las esperas** (10 s y 30 s); un 429 nunca se reintenta ni cae al respaldo. Requiere `LLM_MONTHLY_BUDGET_USD` > 0 y `DEEPSEEK_API_KEY`. Modelo, URL, tope de salida y tarifas por 1M de tokens viven en `settings.yaml` (`llm.fallback`, `llm.prices`); se usa la tarifa de **horas punta y cache miss** (la más cara) y se supone que `completion_tokens` incluye el razonamiento. DeepSeek se llama con `thinking: {type: disabled}` y `response_format: json_object`.
  - **Tope duro del mes**: antes de cada petición de pago se calcula su coste en el **peor caso** (prompt a 3 caracteres/token + `max_output_tokens`) y si no cabe en lo que queda de `LLM_MONTHLY_BUDGET_USD` la petición **no se envía** y el paso se detiene con aviso. El gasto del mes es la suma de `llm_reports.cost_usd` del mes UTC; una fila reintentada conserva el coste de los intentos anteriores. La fila guarda el modelo que respondió (`model`) y su coste; la `cache_key` usa siempre el modelo principal, para que un cambio de proveedor no invalide la caché.
  - **Coste real medido** (2026-11-13, AAPL, `deepseek-flash`): 23 922 tokens de entrada + 2 188 de salida = 0,0098 USD por informe (unos 200 informes con 2 USD).
  - **Modelo** (variable `LLM_MODEL`): `gemini-flash-lite-latest` (ADR-0002, P12). Es un alias que Google cambia con 2 semanas de aviso; el caché no se invalida al cambiar el modelo detrás del alias.
  - **Web**: pestaña "Analista (LLM)" en `/ticker`. Manda la fila más reciente: si falló, muestra "análisis no disponible". Los riesgos nuevos respecto al 10-K anterior llevan la marca "nuevo" (comparación de Risk Factors entre años).
- **Revisión crítica de cada señal** (ADR-0016, `llm/review.py`, `radar review`, `PROMPT_VERSION = review-v1`). A diferencia del analista, sabe que hay una propuesta de compra y busca motivos para **no** ejecutarla ahora.
  - **Alcance**: señales operables (no sombra) de la última semana, de 10 días como mucho, sin una revisión correcta con el `PROMPT_VERSION` vigente.
  - **Entradas**: Item 1A de la parte II y MD&A (Item 2) del último 10-Q, o Item 1A del 10-K si es posterior; hasta 5 8-K de 120 días (Exhibit 99.1 si es el 2.02); titulares de Finnhub de 30 días (`finnhub#news`, máximo 40); contexto del radar (`radar#context`: avisos de ADR-0015, SUE, días para cubrir y alarmas forenses de 2 años).
  - **Salida** (`SignalReview`): de 0 a 6 objeciones (`objection`, `severity` low/medium/high, `kind`, `source`), `strongest`, `checks_before_executing`, `no_material_objection` y `confidence`. Cada `source` tiene que ser una etiqueta entregada.
  - **Coste y topes**: los mismos que el analista; el tope diario y el gasto del mes suman `llm_reports` y `signal_reviews`.
  - **Uso**: resumen por Telegram («solo informativa, O4»), tarjeta en `/ticker` y sección «Revisión crítica (IA)» en `/semana`. Nunca cambia la señal.

---

## 8. Configuración y secretos

| Variable | Dónde | Uso |
|---|---|---|
| `ALPACA_API_KEY_ID`, `ALPACA_API_SECRET_KEY` | GH Actions | Precios en vivo, splits y dividendos (Alpaca Market Data, plan gratuito) |
| `TIINGO_API_KEY` | GH Actions | Histórico de precios para el backtest y contraste semanal |
| `MASSIVE_API_KEY` | GH Actions | Massive (antes Polygon.io), plan gratuito: contraste de precios y resumen diario (ADR-0002 §5 M1) |
| `FMP_API_KEY` | GH Actions | Opcional: adaptador FMP (mes de pago puntual o auditoría con el plan gratuito). Vacía = desactivado |
| `SEC_USER_AGENT` | GH Actions | Obligatorio en EDGAR: `"<nombre> <email>"` |
| `FINNHUB_API_KEY` | GH Actions | Calendario de resultados (principal) y noticias (V1) |
| `FRED_API_KEY` | GH Actions | VIX y VIX3M (MVP), respaldo de EURUSD; macro (V1) |
| `LLM_PROVIDER`, `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`, `LLM_MAX_REQUESTS_PER_DAY`, `LLM_MONTHLY_BUDGET_USD` | GH Actions | Analista LLM (V1), SPEC §7 |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | GH Actions | Escritura del pipeline |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Vercel | Cliente web |
| `ALLOWED_EMAIL` | Vercel + RLS | Único usuario |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | GH Actions | Avisos |

`.env.example` en el repo con todas las variables vacías. `.env*` en `.gitignore`. Nunca secretos en código, YAML ni fixtures.

---

## 9. Calidad, tests y CI

- Python: `ruff` (lint + formato), `pyright` (tipos), `pytest`. Web: `eslint`, `tsc --noEmit`, `vitest` para lógica (calculadora de tamaño).
- **Tests sin red**: los proveedores se prueban con respuestas grabadas en `tests/fixtures/`. Los tests de integración reales se marcan `@pytest.mark.live` y no corren en CI.
- **Golden tests**:
  - indicadores frente a valores de referencia de TA-Lib (generados una vez fuera de CI y guardados como fixtures);
  - métricas fundamentales de 5 empresas (incluida una con patrimonio negativo) calculadas a mano;
  - una semana sintética que debe producir exactamente las señales esperadas.
- **Tests de propiedades** (`hypothesis`): ninguna función de estrategia usa datos posteriores a `as_of`; stop < trigger siempre; el tamaño nunca supera M4.
- `test_strategy_params_frozen` (ver STRATEGY §0.2).
- CI (`ci.yml`) en cada push: lint, tipos, tests de Python y de la web.

---

## 10. Riesgos del proyecto

| Riesgo | Mitigación |
|---|---|
| Datos erróneos → operaciones reales erróneas | Paso `dq` bloqueante, veto V4, auditoría cruzada de fundamentales y contraste de precios Alpaca/Tiingo (DATA §6), rodaje al 0,5 % |
| Cambios de API o de plan del proveedor (sobre todo en planes gratuitos) | Capa `providers/` con interfaz común y respaldo por necesidad (DATA §1); `radar probe` comprueba los permisos del plan |
| Pausa del proyecto Supabase gratuito por inactividad | El job diario lo mantiene activo; si aun así se pausa, pasar a Pro |
| Sesgo de supervivencia o de mirar al futuro en el backtest | Constituyentes históricos, filtro por `accepted_at`, tests de propiedades |
| Deriva del alcance en Claude Code | ROADMAP por fases con "hecho cuando"; CLAUDE.md prohíbe salirse de la fase |
| Sobreajuste | STRATEGY §0.4; cambios solo vía ADR |
