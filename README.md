# Radar

**Gráficos técnicos sin límites, radar cuantitativo point-in-time del S&P 500 a 0 €/mes y control patrimonial con fiscalidad FIFO en España.**

Radar nace como una plataforma web privada de arquitectura abierta pensada para inversores sistemáticos e independientes que necesitan herramientas de nivel institucional sin suscripciones ni cajas negras.

> **Aviso legal:** Todo el software y la documentación de este repositorio tienen fines estrictamente educativos, de investigación y de organización personal. No constituye asesoramiento financiero, fiscal ni de inversión, y **no ejecuta órdenes** en ningún bróker.

---

## Qué incluye

### 1. Gráficos avanzados sin límite de indicadores (`/graficos/[symbol]`)
Construido sobre `lightweight-charts` v5, Server Components de Next.js y funciones puras con tests sin red (`web/lib/charts/`):
- **Sin cupo de indicadores ni paywalls**: combina decenas de capas y paneles inferiores proporcionales a la vez.
- **Estructura y volumen institucional**:
  - **Fixed Range Volume Profile (FRVP)** interactivo y **Volume Profile de rango visible** (POC, VAH/VAL al 70 %, histograma, *Extender POC*).
  - **Retrocesos de Fibonacci** lineales y **logarítmicos automáticos** (*golden pocket* 0.618–0.65, extensiones, inversión) con **imán OHLC** (`Shift`).
  - **Anchored VWAP multi-ancla** con bandas ±1σ y ±2σ directamente al hacer clic en cualquier vela.
  - **SMC Lite sin repintado** (pivotes confirmados con $k = 5$ barras: BOS/CHoCH, Fair Value Gaps sin mitigar, Order Blocks y Liquidity Sweeps).
  - **VuManChu Cipher B** con onda de flujo RSI+MFI y divergencias regulares/ocultas causales sobre WT2.
- **Indicadores cuantitativos empíricos**: volatilidad de rango Yang-Zhang / Garman-Klass con percentil móvil, retorno *overnight* vs. intradía, volumen anormal + iliquidez de Amihud, spread efectivo de Abdi-Ranaldo, TSMOM escalado por volatilidad, beta/IVOL/momento residual y *tail risk* (`MAX(5)`, drawdown, Ulcer).
- **Motor visual causal `1W → 1D` long-only**: alineación top-down con la última semana cerrada, diez vetos microestructurales y stop ATR sin mirar al futuro.
- **Multimercado**: acciones y ETF de EE. UU. (Alpaca SIP con pre/posmercado en `5m`–`3M`), cripto en tiempo real por WebSocket desde el navegador (`BTCUSDT` / `ETHUSDT` con **CVD de agresor real** y **Coinbase Premium**) y series macro diarias (`SPX`, `NDX`, `VIX`, `US10Y`, `XAU`, `CRUDE`, `DXY`).
- **Persistencia local**: dibujos entre temporalidades y lista de seguimiento categorizada guardados exclusivamente en `localStorage`.

### 2. Radar cuantitativo del S&P 500 (`/universo`, `/semana`, `/regimen`, `/ticker/[symbol]`)
Pipeline semanal y diario en Python (`pipeline/`) conectado a Supabase Postgres + Storage, diseñado para operar con fuentes gratuitas (**0 €/mes**):
- **Datos point-in-time**: fundamentales XBRL de **SEC EDGAR** filtrados estrictamente por `accepted_at` (sin sesgo de anticipación), precios de Alpaca/Tiingo/Massive, VIX/macro de FRED, calendario de resultados de Finnhub, tipos EURUSD del BCE, posiciones cortas de FINRA y alarmas forenses en presentaciones SEC.
- **Estrategia transparente y congelada** (`docs/STRATEGY.md` + `pipeline/config/strategy_a_v1.yaml`): elegibilidad fundamental `G1–G7`, normalización robusta sectorial y transversal, convicción multifactorial (Calidad, Valor, Seguridad, Momentum, Tendencia), setup de retroceso `P1–P4` y gestión de régimen y riesgo (`R1–R3`, `K1–K4`, `X1–X8`).
- **Registro inmutable + señales sombra**: un trigger en Postgres impide alterar las señales emitidas (`signals`); las señales vetadas se registran como sombras para auditar el coste real de cada filtro (`signal_outcomes`).
- **Ficha por empresa y analista IA verificable**: ficha cuantitativa con 10 años de fundamentales EDGAR, comparación sectorial, compras de directivos y análisis bajo demanda con LLM compatible con OpenAI (Gemini gratuito / DeepSeek opcional) donde cada afirmación cita el identificador exacto del dato entregado.

### 3. Patrimonio y fiscalidad España (`/patrimonio`, `/patrimonio/fiscal`, `/patrimonio/analizador`)
- **Libro contable de movimientos** en `decimal.js` (`web/lib/wealth/`) con rastro de auditoría en `pf_audit_log`.
- **Motor fiscal FIFO en EUR** adaptado a normativa española: FIFO por ISIN, traspasos entre fondos con herencia de coste y fecha de adquisición (art. 94 LIRPF, bloqueando ETF mediante triggers de BD y validaciones), FIFO global cripto, avisos de regla antiaplicación (2 meses en acciones/ETF, 1 año en fondos) y exportación CSV.
- **Análisis cuantitativo de cartera**: riesgo y simulación Monte Carlo, TWR/TIR y brecha de comportamiento, analizador de posiciones por perfil (`Núcleo` / `Radar` / `Libre`) y diario de decisiones con revisiones programadas.

---

## Arquitectura y stack

```text
Pipeline Python 3.12 (uv · Typer)  ──▶  Supabase (Postgres + RLS + Storage Parquet)  ──▶  Web Next.js 16 (Vercel)
```

| Capa | Tecnologías |
|---|---|
| **Frontend** | Next.js 16 (App Router, Server Components), React 19, TypeScript estricto, Tailwind CSS v4, shadcn/ui, `lightweight-charts` v5 |
| **Backend / Pipeline** | Python 3.12, `uv`, Pydantic v2, Pandas, PyArrow, DuckDB, Typer, Ruff, Pyright |
| **Base de datos y Auth** | Supabase (Postgres con RLS estricta + `app_allowlist` de un único email + Enlace Mágico OTP) |
| **Tests** | Vitest (>1.000 tests offline en `web/`) y Pytest (`-m "not live"` en `pipeline/`) |

---

## Puesta en marcha rápida

### Requisitos
- **Node.js ≥ 22** y npm
- **Python 3.12** y [`uv`](https://docs.astral.sh/uv/)
- Proyecto en **Supabase** (gratuito) + claves gratuitas de proveedores de datos (ver `.env.example`)

### 1. Clonar y configurar variables de entorno
```bash
git clone https://github.com/Alfonsomongee/radar.git
cd radar
cp .env.example .env
```
Para desarrollo web local, crea también `web/.env.local` con al menos:
```env
NEXT_PUBLIC_SUPABASE_URL=...
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=...
ALLOWED_EMAIL=tu-email@ejemplo.com
ALPACA_API_KEY_ID=...
ALPACA_API_SECRET_KEY=...
FINNHUB_API_KEY=...
```

### 2. Base de datos (Supabase)
Aplica las migraciones SQL de `supabase/migrations/` y autoriza tu correo en `public.app_allowlist`:
```bash
supabase link --project-ref <tu-project-ref>
supabase db push
```
Opcionalmente, si quieres probar el módulo Patrimonio con cuentas e instrumentos de plantilla, revisa y adapta `supabase/seeds/wealth_accounts.sql` y `supabase/seeds/wealth_targets.sql`.

### 3. Arrancar el pipeline Python
```bash
cd pipeline
uv sync
uv run radar probe
uv run pytest -m "not live"
```

### 4. Arrancar la web Next.js
```bash
cd web
npm ci
npm run lint && npm run typecheck && npm test
npm run dev
```
Abre `http://localhost:3000` e inicia sesión con el correo configurado en `ALLOWED_EMAIL`.

---

## Documentación técnica

- [`SPEC.md`](SPEC.md) — Arquitectura general, flujos semanal/diario y modelo de datos.
- [`docs/STRATEGY.md`](docs/STRATEGY.md) — Reglas exactas de la Estrategia A (`A-1.0`).
- [`docs/DATA.md`](docs/DATA.md) — Fuentes de datos a 0 €/mes, reconstrucción XBRL point-in-time y controles de calidad (`dq`).
- [`docs/VALIDATION.md`](docs/VALIDATION.md) — Protocolo de backtest sin sesgo de supervivencia ni *data snooping* (DSR, PBO).
- [`docs/PORTFOLIO.md`](docs/PORTFOLIO.md) y [`docs/ANALYZER.md`](docs/ANALYZER.md) — Módulo Patrimonio, fiscalidad FIFO y analizador de posiciones.
- [`docs/decisions/`](docs/decisions/) — Registro completo de decisiones técnicas (ADRs `0001`–`0018`).

---

## Licencia

[MIT](LICENSE) © 2026 [Alfonsomongee](https://github.com/Alfonsomongee)
