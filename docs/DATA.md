# DATA.md — Fuentes de datos, reglas point-in-time y calidad

## 0. Decisión de fondo

**Los fundamentales salen de EDGAR, tal como se publicaron, con un único código para la ejecución en vivo y el backtest.**

La validación exige datos tal como se publicaron (`VALIDATION.md` D3), y eso solo lo da EDGAR `companyfacts`. Usar otra fuente en vivo haría que el sistema validado y el que opera no fueran el mismo.

**El proyecto funciona a 0 €/mes** ([ADR-0002](decisions/0002-proveedores-gratuitos.md), que sustituye ADR-0001 punto 3): precios en vivo de Alpaca (plan gratuito), histórico para el backtest de Tiingo (plan gratuito, descarga incremental), calendario de Finnhub, fechas históricas de resultados desde los 8-K de EDGAR, constituyentes de un dataset abierto con CIK, GICS de Wikipedia y series de mercado de FRED. FMP queda como adaptador preparado para un pago puntual de un mes, no como proveedor fijo.

## 1. Matriz de proveedores

Estado tras `radar probe` del 2026-11-12 (resultados en ADR-0002 §5). **PROVISIONAL** = se usa la alternativa prevista porque la verificación falló o quedó incompleta.

| Proveedor | Rol | Qué se usa | Límites (documentación oficial, 2026-11-12) | Verificar en Fase 1 (`radar probe`, ADR-0002 §5) |
|---|---|---|---|---|
| **SEC EDGAR** | **Principal de fundamentales**, detección de presentaciones, **fechas y hora históricas de resultados** (8-K Item 2.02), textos para el LLM, Form 4 (V1), CIK | `companyfacts` (XBRL con `fy`, `fp`, `form`, `filed`, `accn`), `submissions` (`acceptanceDateTime`, `items`), índices diarios, documentos 10-K/10-Q/8-K, `company_tickers.json` | Gratis. User-Agent obligatorio (`"<nombre> <email>"`). Máx. 10 peticiones/s; usaremos ≤ 5/s | P9 OK (`acceptanceDateTime` en UTC) |
| **Alpaca Market Data — Basic (gratis)** | **Principal de precios en vivo**, splits y dividendos en vivo | `GET /v2/stocks/bars` multi-símbolo, `timeframe=1Day`, **`feed=sip`** (nunca IEX), `adjustment=raw`; `GET /v1/corporate-actions` (`cash_dividend`, `forward_split`, `reverse_split`, `spin_off`) | 200 llamadas/min; histórico desde 2016; `limit` ≤ 10 000 puntos por página **en total**; SIP solo con `end` ≥ 15 min de antigüedad. Cuenta "Paper Only" disponible en cualquier país | P1–P5 OK: cuenta paper desde España, SIP accesible (IEX = 1/30 del volumen SIP), datos desde 2016-01-04, excluidas y corporate actions |
| **Tiingo — Starter (gratis)** | **Histórico de precios para el backtest** (2012→, incluidas las excluidas; PROVISIONAL), dividendos y splits históricos, muestra de contraste semanal | `GET /tiingo/daily/<ticker>/prices?startDate&endDate&format=csv` (`open…volume`, `adj*`, `divCash`, `splitFactor`), `supported_tickers.zip` | **50 peticiones/hora, 1 000/día, 500 símbolos únicos/mes, 1 GB/mes**; uso personal, sin redistribución | P6 aviso (sin cabeceras de cuota); **P7 aviso**: `/prices` por ticker devuelve el instrumento actual (EMC) y algunas excluidas empiezan en 2016-01-04 → validación por intervalo (ADR-0002 §2.3) |
| **FMP** (adaptador preparado, **desactivado**) | Descarga del histórico en un único mes de pago opcional; plan gratuito como auditor de fundamentales (PROVISIONAL) | EOD sin ajustar, dividendos, splits, excluidas, constituyentes; estados financieros anuales (auditoría) | Sin verificar (web oficial inaccesible). Según fuentes secundarias, 30 años solo en Ultimate | Plan necesario **antes de pagar**; P13 auditoría con el plan gratuito |
| **Finnhub** (gratis) | **Principal del calendario de resultados en vivo**; noticias e insiders (V1) | `/calendar/earnings` (campo `hour`: `bmo` / `amc` / `dmh`), `/company-news`, `/stock/insider-transactions` | 60 llamadas/min, uso personal; ~1 500 filas por respuesta (pedir por semanas); sin histórico de hace un año. Las velas son premium: no se usan. `/company-news` devuelve como máximo ~250 noticias por petición (ADR-0016: semanas con muchas se piden día a día) | P8 OK: `hour` vacía en el 0,2 % de lo publicado y el 33 % de lo próximo (10 semanas) |
| **FRED** | **Régimen (MVP)**, respaldo de EURUSD, macro (V1) | `VIXCLS`, `VXVCLS` (R3), `DEXUSEU` (respaldo), `DGS10`, `DGS2`, `BAMLH0A0HYM2` | Gratis con API key | P11: `VXVCLS` desde 2007-12-04; `DEXUSEU` con 6 días de retraso |
| **Kenneth R. French Data Library** | Contexto web: estilo por factores en `/patrimonio/riesgo` (nunca regla) | ZIP con CSV diario de Fama-French 5 factores (2×3) + momentum, regiones EE. UU. y desarrollados (`radar ingest factors` → `factors_daily`) | Gratis, sin clave | Actualización mensual con ~1 mes de retraso; valores en %, `-99.99` = falta |
| **FINRA** (API de consultas, sin clave) | Contexto (R8, [ADR-0015](decisions/0015-contexto-semanal-embudo-cortos-alarmas.md)): posiciones cortas, nunca regla | `POST api.finra.org/data/group/otcMarket/name/consolidatedShortInterest` (`radar ingest short-interest` → `short_interest`) | Gratis, sin clave; 5000 registros por petición | Quincenal; se publica ~1 semana después de la liquidación (se usa con 12 días de retraso); símbolos sin punto (`BRKB`) |
| **EDGAR, búsqueda de texto completo** | Contexto (R9, ADR-0015): alarmas forenses con frases fijas, nunca regla | `GET efts.sec.gov/LATEST/search-index` con `q`, `forms`, `ciks` (10 dígitos), `dateRange=custom`, `startdt`, `enddt`, `from` (`radar ingest forensic` → `forensic_flags`) | Gratis; mismo `SEC_USER_AGENT` y límite que EDGAR | No documentada por la SEC: parámetros comprobados el 2026-11-16; a veces responde 200 sin `hits` (se reintenta); 100 resultados por página |
| **Wikidata** (SPARQL, sin clave) | Contexto (ADR-0016): artículo de la Wikipedia inglesa de cada empresa | `GET query.wikidata.org/sparql` por CIK (P5531, 10 dígitos) y, si falta, por ticker vigente en NYSE (Q13677) o Nasdaq (Q82059) (P414 + P249, sin P582) | Gratis; exige User-Agent descriptivo (403 sin él) | 493 de 503 valores con artículo el 2026-11-16; un ticker con varios artículos se descarta (TKO) |
| **Wikimedia, visitas** (REST, sin clave) | Contexto (ADR-0016): atención de los inversores, nunca regla | `GET wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user/{artículo}/daily/{inicio}/{fin}` (`radar ingest attention` → `attention_weekly`) | Gratis, dominio público; mismo User-Agent (`WIKIMEDIA_USER_AGENT` opcional) | Diario desde julio de 2015, sin bots (`user`); 404 si no hay datos en el rango |
| **BCE** (Data Portal) | **EURUSD diario** (PROVISIONAL, P11) | `EXR/D.USD.EUR.SP00.A` (tipo de referencia de las 14:15 CET), CSV sin clave | Gratis | Retraso de 1 día |
| **Massive** (antes Polygon.io) — Basic (gratis) | Contraste diario de precios y volumen, **primer respaldo en vivo**, CIK y FIGI de tickers retirados | `GET /v2/aggs/grouped/locale/us/market/stocks/{date}?adjusted=false` (todo el mercado en 1 llamada), `/v2/aggs/ticker/{t}/range/1/day/{from}/{to}`, `/stocks/v1/dividends`, `/stocks/v1/splits`, `/v3/reference/tickers?active=false` | Solo 2 años de histórico, fin de día; límite por minuto no publicado en la web (se usan ≤ 4 llamadas/min) | M1 OK |
| **`fja05680/sp500`** (GitHub, MIT) | **Constituyentes históricos** (D1): intervalos ticker-alta-baja desde 1996 | CSV importado una vez, versionado en Storage, actualizado a mano cuando el repositorio se actualice | Sin CIK: se añade con la tabla ticker-intervalo → CIK (§5.1) | — |
| **`index-constitution`** (PyPI, MIT) | Contraste de los constituyentes | `constituents_at`, `events` | Ticker canónico actual (no histórico); no resuelve tickers antiguos | — |
| **`datasets/s-and-p-500-companies`** (GitHub, ODC-PDDL) | **GICS actual** (D5, limitación aceptada) y CIK de los miembros actuales (PROVISIONAL, P10). Empresas que ya no están: SIC de EDGAR → GICS (`config/sic_to_gics.csv`) y casos ambiguos a mano en `config/historical_sectors.csv` (ADR-0012) | `data/constituents.csv`: Symbol, GICS Sector, GICS Sub-Industry, CIK (extraído de la tabla de Wikipedia, actualización ~semanal) | Gratis; lectura semanal | P10: Wikipedia directa devuelve HTTP 403 a clientes automáticos sin contacto |
| **yfinance** | Segundo respaldo de precios; **auditor de fundamentales** (PROVISIONAL, P13 sin clave de FMP) | Barras diarias, dividendos, splits | No oficial; bloquea IPs de centros de datos: caché y pausas | — |

- **Orden de respaldo para precios en vivo**: Alpaca (SIP) → Massive → yfinance. Si el respaldo se usa para > 5 % de los tickers en una ejecución, se marca en `runs.sources` y en el informe. Si Alpaca devuelve un feed distinto de SIP, el adaptador falla: **nunca se mezcla volumen IEX**.
- **Histórico para el backtest**: Tiingo con descarga incremental reanudable (ADR-0002 §2.3): presupuesto persistente de peticiones por hora y por día, símbolos únicos por mes y bytes por mes, con un margen del 10 % y 25 símbolos/mes reservados para el contraste semanal. Con una clave de pago puntual de FMP, el mismo descargador termina lo pendiente con el adaptador de FMP.
- **Empresas que salen del índice** (D2): precios hasta la exclusión, adquisición o quiebra, desde Tiingo (PROVISIONAL, P7). Si Tiingo no las cubre: Alpaca desde 2016 + FMP un mes; la cobertura se mide en `dq` y el periodo de desarrollo empieza el primer año con cobertura ≥ 90 % (VALIDATION §2).
- **Fechas de resultados**: en vivo, Finnhub; en el histórico, 8-K con Item 2.02, y `acceptanceDateTime` (hora del este) decide la hora: antes de las 09:30 → `bmo`; desde las 16:00 → `amc`; en medio → `dmh`. Si Finnhub no da hora, se usa la hora habitual de los últimos 4 8-K Item 2.02 de la empresa, marcada como `estimated` (ADR-0002 §2.5).
- **Constituyentes históricos**: `fja05680/sp500`, con identificador permanente CIK mediante la tabla ticker-intervalo → CIK (§5.1) y contraste con `index-constitution`.

## 2. Interfaz de proveedores

```python
class PriceProvider(Protocol):
    name: str
    def daily_bars(self, symbols: list[str], start: date, end: date) -> pd.DataFrame: ...
        # barras SIN AJUSTAR: symbol, date, open, high, low, close, volume
    def corporate_actions(self, symbols: list[str], start: date, end: date) -> list[CorporateAction]: ...
        # splits (ratio, fecha efectiva) y dividendos en efectivo (importe, fecha ex)
    # Las series operativa y TR las deriva el pipeline (§5.6), no el proveedor.

class FundamentalsProvider(Protocol):
    name: str
    def facts(self, cik: str) -> list[XbrlFact]: ...          # EDGAR: todos los hechos con fy, fp, form, filed, accn, start, end

class CalendarProvider(Protocol):
    def earnings(self, start: date, end: date) -> list[EarningsEvent]: ...   # timing: bmo | amc | dmh | unknown; timing_source: provider | estimated

class FilingsProvider(Protocol):
    def new_filings(self, ciks: list[str], since: datetime) -> list[Filing]: ...
    def document_sections(self, accession_no: str, items: list[str]) -> dict[str, str]: ...

class ConstituentsProvider(Protocol):
    def members_at(self, d: date) -> list[Member]: ...        # id permanente (CIK), símbolo vigente en d, GICS
```

Cada adaptador implementa: limitador token-bucket por proveedor (con presupuestos por hora, día y mes donde el proveedor los tenga, como Tiingo), reintentos con backoff exponencial (`tenacity`) en 429/5xx, timeout y **guardado de la respuesta cruda** en `raw/` antes de normalizar.

## 3. Almacenamiento

| Zona | Contenido | Ubicación |
|---|---|---|
| `raw/` | Respuestas crudas por proveedor y fecha | Supabase Storage, bucket privado `radar-data` |
| `normalized/` | `prices/{SYMBOL}.parquet` y `actions/{SYMBOL}.parquet` (por símbolo, no por CIK: las clases de acciones comparten CIK), `facts/{cik}.parquet` (solo las etiquetas usadas, con `accepted_at`), `filings/{cik}.parquet` (índice de presentaciones e ítems de 8-K), `fx.parquet`, `vix.parquet`, `constituents.parquet` | Storage |
| `features/` | Indicadores y métricas por `as_of` (caché reconstruible) | Storage / caché de GitHub Actions |
| Postgres | Lo que consulta la web (SPEC §5) | Supabase |

Clave primaria interna de empresa: **CIK**. El ticker es un atributo con fechas de vigencia.

Lectura analítica con DuckDB sobre Parquet.

## 4. Reglas point-in-time (obligatorias)

1. Un hecho contable se puede usar desde la **sesión siguiente** a su `accepted_at` (hora del este de EE. UU.). `companyfacts` trae `filed` (fecha). El `accepted_at` exacto se obtiene de `submissions`, emparejando por número de presentación (`accn`). Si no se puede emparejar, se usa la sesión siguiente a `filed`.
2. **Tal como se publicó**: para cada (concepto, periodo) se usa el valor de la **primera** presentación que lo incluyó. Las re-expresiones posteriores se guardan, pero solo cuentan desde su propia fecha de aceptación.
3. Las funciones de estrategia reciben los datos ya filtrados a `as_of`; un test de propiedades lo comprueba.
4. Constituyentes: el universo de `t` son los miembros del índice en `t`.

## 5. Normalización

### 5.1 Símbolos y clases de acciones
- Forma canónica con punto (`BRK.B`); mapeos por proveedor (Alpaca, Tiingo, FMP, Yahoo, Finnhub; el formato de cada uno se comprueba con `radar probe`, no se supone) en `normalize/symbols.py`, con tests.
- **Ticker-intervalo → CIK**: cada intervalo de pertenencia al índice (ticker, alta, baja) se asigna a un CIK: miembros actuales por la tabla de Wikipedia o `company_tickers.json`; históricos por búsqueda en EDGAR del nombre de la empresa; lo que no se resuelva, en un CSV de correcciones manuales versionado en el repositorio. Un test exige que todo intervalo tenga CIK.
- Doble clase de acciones: agrupar por CIK; elegible solo la clase con mayor ADV50.

### 5.2 Trimestres a partir de XBRL
- Los 10-Q informan la cuenta de resultados del trimestre (3 meses) y acumulada, pero el **estado de flujos solo acumulado del año**. Trimestre de flujos = acumulado actual − acumulado anterior del mismo ejercicio.
- **Q4** = valor anual (10-K) − acumulado de 9 meses (10-Q del Q3), para todas las partidas de flujo y de resultados.
- Un periodo se identifica por (`start`, `end`); duración ≈ 90 días = trimestre, ≈ 365 días = anual. Los hechos con otras duraciones se ignoran.
- **Calendarios de 52/53 semanas** (Fase 2: COST, KR, PEP, AZO, DPZ): trimestres de 12 o 16 semanas. Ventanas: trimestre 80–120 días, acumulado de 6 meses 165–200, de 9 meses 245–290, año 350–380. Un TTM son 4 trimestres consecutivos cuyos finales abarcan 245–290 días (no puede sumar más ni menos de un ejercicio).
- Partidas de balance: el valor instantáneo en `end`.
- **Por campo, no por etiqueta** (ADR-0010 §1): antes de las diferencias se fusionan los hechos de todas las etiquetas del campo por periodo (`start`, `end`); si dos etiquetas dan el mismo periodo, gana la primera de §5.3. Así un cambio de etiqueta a mitad de ejercicio no pierde el trimestre. La disponibilidad de un trimestre derivado es la más tardía de sus piezas.
- **Misma versión** (ADR-0011): la pieza anterior de una diferencia se toma en su versión aceptada más recientemente **no después** de la versión de la pieza posterior. Un acumulado original se resta de lo que se conocía al publicarlo, y uno reexpresado de las versiones de su época. Esto vale para las diferencias de acumulados y para el Q4; en Q4 = año − (Q1 + Q2 + Q3), se aplica a los trimestres publicados sueltos.

### 5.3 Campos canónicos y etiquetas XBRL (tabla inicial)
El normalizador admite **varias etiquetas por campo, en orden de preferencia**, y registra cuál usó. Fase 2 amplía la tabla con los casos reales que fallen.

| Campo canónico | Etiquetas `us-gaap` (en orden) |
|---|---|
| revenue | `RevenueFromContractWithCustomerExcludingAssessedTax`, `Revenues`, `SalesRevenueNet`, `RevenueFromContractWithCustomerIncludingAssessedTax`; después (ADR-0010) `SalesRevenueGoodsNet` + `SalesRevenueServicesNet` (la suma si están las dos en el mismo periodo, o la que exista), `RegulatedAndUnregulatedOperatingRevenue`, `ElectricUtilityRevenue`, `RevenuesNetOfInterestExpense` |
| cost_of_revenue | `CostOfRevenue`, `CostOfGoodsAndServicesSold`, `CostOfGoodsSold`, `CostOfServices` |
| sga_expense | `SellingGeneralAndAdministrativeExpense` |
| operating_income (EBIT) | `OperatingIncomeLoss`; si no existe, cascada de ADR-0005 §1 (§5.5) |
| costs_and_expenses (EBIT, vía b) | `CostsAndExpenses`, `OperatingCostsAndExpenses` |
| interest_expense | `InterestExpense`, `InterestExpenseNonoperating`, `InterestExpenseDebt`, `InterestAndDebtExpense`, `InterestExpenseOperating` (Fase 2: GD) |
| interest_paid (respaldo de G4/F10, ADR-0004) | `InterestPaidNet`, `InterestPaid` (estado de flujos) |
| pretax_income | `IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest`, `IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments` |
| income_tax | `IncomeTaxExpenseBenefit` |
| net_income | `NetIncomeLoss`, `NetIncomeLossAvailableToCommonStockholdersBasic` (ADR-0010), `ProfitLoss` solo si en ese periodo no hay `NetIncomeLossAttributableToNoncontrollingInterest` distinto de 0 (ADR-0010) |
| income_continuing_ops | `IncomeLossFromContinuingOperations`, y si no existe `NetIncomeLoss` |
| depreciation (d_and_a) | `DepreciationDepletionAndAmortization`, `DepreciationAndAmortization`, `DepreciationAmortizationAndAccretionNet` (Fase 2: WMT, GE), `Depreciation` |
| cfo | `NetCashProvidedByUsedInOperatingActivities`, `NetCashProvidedByUsedInOperatingActivitiesContinuingOperations` |
| capex | `PaymentsToAcquirePropertyPlantAndEquipment`, `PaymentsToAcquireProductiveAssets` |
| dividends_paid | `PaymentsOfDividendsCommonStock`, `PaymentsOfDividends` |
| share_repurchases | `PaymentsForRepurchaseOfCommonStock` |
| share_issuance | `ProceedsFromIssuanceOfCommonStock`, `ProceedsFromStockOptionsExercised` |
| cash_and_equivalents | `CashAndCashEquivalentsAtCarryingValue`, `CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents` |
| short_term_investments | `ShortTermInvestments`, `MarketableSecuritiesCurrent`, `AvailableForSaleSecuritiesDebtSecuritiesCurrent` |
| receivables | `AccountsReceivableNetCurrent`, `ReceivablesNetCurrent` |
| current_assets | `AssetsCurrent` |
| ppe_net | `PropertyPlantAndEquipmentNet`, `PropertyPlantAndEquipmentAndFinanceLeaseRightOfUseAssetAfterAccumulatedDepreciationAndAmortization` (Fase 2: HD) |
| total_assets | `Assets` |
| current_liabilities | `LiabilitiesCurrent` |
| long_term_debt | `LongTermDebtNoncurrent`, `LongTermDebtAndCapitalLeaseObligations` (Fase 2: HD), `LongTermNotesPayable`, `ConvertibleLongTermNotesPayable` (Fase 2: DASH, DDOG, ILMN); si no, `LongTermDebt` (o `LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities`) − `LongTermDebtCurrent` (o `LongTermDebtAndCapitalLeaseObligationsCurrent`, `NotesPayableCurrent`) |
| total_debt | `LongTermDebt` + `ShortTermBorrowings` + `CommercialPaper` (las que existan), o deuda no corriente + deuda corriente, donde deuda corriente = `DebtCurrent` o, si no existe, vencimientos corrientes + `ShortTermBorrowings` + `CommercialPaper` (Fase 2). Si no hay ninguna etiqueta de deuda: N/A, salvo deuda = 0 con las tres condiciones de ADR-0005 §3 (§5.5) |
| total_equity | `StockholdersEquity`, `StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest` (Fase 2: FFIV, CPRT) |
| minority_interest | `MinorityInterest` |
| preferred_equity | `PreferredStockValue` |
| diluted_shares | `WeightedAverageNumberOfDilutedSharesOutstanding` |
| research_development (solo variante A3, ADR-0017) | `ResearchAndDevelopmentExpense`, `ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost` |
| inventory (solo A3) | `InventoryNet` |
| prepaid_expenses (solo A3) | `PrepaidExpenseCurrent`, `PrepaidExpenseAndOtherAssetsCurrent` (incluye otros activos corrientes: aproximación) |
| deferred_revenue_current / deferred_revenue_noncurrent (solo A3) | `ContractWithCustomerLiabilityCurrent`, `DeferredRevenueCurrent` / `ContractWithCustomerLiabilityNoncurrent`, `DeferredRevenueNoncurrent` |
| accounts_payable (solo A3) | `AccountsPayableCurrent`, `AccountsPayableAndAccruedLiabilitiesCurrent` (con esta, los gastos devengados ya van dentro) |
| accrued_liabilities (solo A3) | `AccruedLiabilitiesCurrent` |
| shares_outstanding | `dei:EntityCommonStockSharesOutstanding`, `CommonStockSharesOutstanding`; si no hay ninguna (varias clases de acciones), la media ponderada básica `WeightedAverageNumberOfSharesOutstandingBasic` del último trimestre publicado ([ADR-0014](decisions/0014-acciones-en-circulacion-con-varias-clases.md), origen `basic_weighted_average`) |

Metadatos por valor: `period_start`, `period_end`, `fy`, `fp`, `form`, `accn`, `filed`, `accepted_at`, `tag_used`, `is_restatement`.

### 5.4 Uso por factor (STRATEGY §4)
- **F1 ROIC**: operating_income, pretax_income, income_tax, total_debt, total_equity, cash_and_equivalents, short_term_investments.
- **F2 GP/A**: revenue, cost_of_revenue, total_assets.
- **F3**: operating_income, revenue.
- **F4**: cfo, capex, net_income, total_assets, revenue.
- **F5–F7, EV**: precio operativo, shares_outstanding (+ splits posteriores), total_debt, minority_interest, preferred_equity, cash_and_equivalents, short_term_investments, dividends_paid, share_repurchases, share_issuance.
- **F8 Piotroski**: net_income, cfo, total_assets, long_term_debt, current_assets, current_liabilities, shares_outstanding, revenue, cost_of_revenue.
- **F9–F10**: net_income, cfo, total_assets, operating_income, interest_expense.
- **Beneish**: receivables, revenue, cost_of_revenue, current_assets, ppe_net, short_term_investments, total_assets, depreciation, sga_expense, current_liabilities, long_term_debt, income_continuing_ops, cfo.
- **G4**: total_debt, cash, short_term_investments, operating_income, d_and_a, interest_expense.
- **Variantes de la ablación** (solo backtest, [ADR-0009](decisions/0009-ablaciones-de-literatura.md) y [ADR-0017](decisions/0017-variantes-tras-la-lectura-completa-de-la-literatura.md)): A2 net_income y diluted_shares trimestrales; A3 operating_income, depreciation, research_development, total_assets y las variaciones anuales de receivables, inventory, prepaid_expenses, deferred_revenue_*, accounts_payable y accrued_liabilities (una variación que falta cuenta como 0, excepción declarada en ADR-0017); A6 net_income trimestral y total_equity. Sondeo de cobertura del 2026-11-19 (60 empresas al azar del universo, valores desde 2014): I+D 23/60, existencias 43/60, gastos anticipados 30/60, ingresos diferidos corrientes 38/60, proveedores 49/60, gastos devengados 46/60 (`AccruedLiabilitiesCurrent` 25/60), patrimonio 58/60; `SellingGeneralAndAdministrativeExpense` solo 31/60, por eso A3 no parte del SG&A. **Los campos nuevos solo existen en `normalized/facts` tras volver a descargar los `companyfacts`** (`radar ingest fundamentals --historical`).

### 5.5 Reglas
- Si falta un campo, la métrica afectada es N/A y se aplica STRATEGY N8. **Nunca se imputa.** Las tres definiciones siguientes (ADR-0005) no son imputaciones: usan valores publicados por la empresa o, en el caso de la deuda cero, la ausencia documentada de deuda. Cada valor obtenido así lleva su procedencia en `Period.sources`.
- **EBIT sin `OperatingIncomeLoss`** (ADR-0005 §1): (a) `pretax_income` + `interest_expense` (`pretax_plus_interest`); si no, (b) ingresos − `costs_and_expenses` (`revenue_minus_costs`); si no, N/A. Vale para el TTM y para cada FY. En el TTM, las dos piezas deben ser TTM de 4 trimestres: un interés con arrastre anual no construye EBIT.
- **Arrastre anual** (ADR-0005 §2): solo para `interest_expense`, `depreciation` y los componentes de deuda del TTM actual. Si falta el TTM de 4 trimestres, se toma el último valor del 10-K (flujos) o el último balance con deuda (componentes de una misma fecha) cuyo periodo terminó ≤ 15 meses antes de `as_of` (`annual_carry`). Ventas, EBIT, CFO, capex y beneficio neto siguen exigiendo TTM de 4 trimestres.
- **Deuda = 0** (ADR-0005 §3, `assumed_zero`) solo si se cumplen tres condiciones. Primera: ningún hecho con periodo terminado en los últimos 3 años usa una etiqueta de deuda (las de §5.3 más `DEBT_EVIDENCE_TAGS` de `normalize/xbrl.py`). Segunda: `interest_expense` e `interest_paid` faltan o son ≤ 0,1 % de las ventas del mismo periodo (TTM y FY de esos 3 años). Tercera: hay `total_assets` y `total_equity`. El cero se aplica a los balances de esos 3 años (TTM, TTM − 4 trimestres, FY).
- **Deuda publicada como 0** (ADR-0005 §3b, `reported_zero`): si en los últimos 3 años se publica alguna etiqueta de deuda y **todos** sus valores son 0 (TPL: `LinesOfCreditCurrent`; LULU: `ShortTermBorrowings`, `LineOfCredit`), la deuda es 0. Es un dato, no una suposición: no se exigen las condiciones de intereses. Tiene prioridad sobre `assumed_zero` y se aplica a los mismos balances.
- **Sucesoras por reorganización:** `config/cik_predecessors.csv` asigna a un CIK nuevo (holding) los CIK predecesores. Por ejemplo, XOM: 0002115436 ← 0000034088 desde el 2026-07-01. Hechos e índices se concatenan al descargar, y §4.2 conserva la última versión de cada periodo.
- Signos: capex, dividendos y recompras como importes positivos de salida; `FCF = cfo − capex`.
- Moneda: todo en USD; un emisor que reporte en otra moneda se marca y se excluye en v1.

### 5.6 Series de precios derivadas (STRATEGY §2.2)
Se guardan **barras sin ajustar** + splits + dividendos en efectivo, de cualquier proveedor. El pipeline deriva las dos series con una sola fórmula, igual para Alpaca, Tiingo, FMP y yfinance:

- **Factor de split** acumulado hacia atrás: `S_t` = producto de los ratios de los splits con fecha efectiva posterior a `t`. **Precio operativo** = precio sin ajustar / `S_t`; volumen operativo = volumen × `S_t`.
- **Precio TR**: índice de retorno total con `TR_0` = precio operativo de la primera sesión y `TR_t = TR_{t−1} · (C_t + D_t) / C_{t−1}`, donde `C` es el cierre operativo y `D_t` el dividendo en efectivo por acción (en la base operativa) con fecha ex en `t`. Las rentabilidades TR incluyen así la reinversión del dividendo en la fecha ex.
- Los dividendos de EDGAR no se usan para esto: no traen fecha ex.
- **Contraste**: `radar probe` y `dq` comparan la rentabilidad TR calculada con `adjustment=all` de Alpaca y `adjClose` de Tiingo en una muestra; una diferencia > 0,5 % en 252 sesiones genera un aviso.
- Un split nuevo o un dividendo corregido no reescribe las barras guardadas: las series derivadas se recalculan de forma determinista.
- **Una sola base de splits para precio y acciones.** La capitalización (F5–F7) es precio operativo × acciones, así que las acciones de los fundamentales van en la **misma base** que la serie de precios. En vivo, la serie acaba hoy y la base es la de `t`. En el backtest, la serie de Tiingo se deriva una vez con todos sus splits, también los posteriores a `t`, y las acciones usan esa misma base (`HistoricalData.share_basis`). Con la base de `t`, NVDA en 2019 tendría una capitalización 40 veces menor y parecería baratísima: anticipación a favor de los ganadores futuros (corregido el 2026-11-15). Los dos factores escalan juntos, así que ningún ratio ve nada posterior a `t`.
- **Nombres de Tiingo revisados**: `pipeline/config/tiingo_name_aliases.csv` (`ticker,tiingo_name,reason`) acepta empresas renombradas que la comparación aproximada de nombres no reconoce (VF Corp / V.F. Corporation, SLB / Schlumberger). Un `name_mismatch` cuyo nombre aparece ahí vuelve a `pending` en la siguiente descarga. Cada fila exige un motivo; un ticker reutilizado por otra empresa (BBT → Beacon Financial) no se añade nunca.
- **Series bajo otro ticker**: `pipeline/config/tiingo_series_aliases.csv` (`ticker,start,series,reason`) asigna a un intervalo del índice la serie que Tiingo guarda con otro ticker (Baker Hughes Inc → `BHI`, Gap → `GAP`, Computer Sciences → `CSC`). El ticker de la serie se descarga como trabajo revisado: se validan las fechas, pero no se compara el nombre. La serie solo sirve para ese intervalo y se recorta a sus fechas. `series` puede ser el propio ticker, para aceptar una serie continua que la regla del último CIK rechazaría (FMC Technologies → TechnipFMC, `FTI`).

## 6. Validaciones de calidad de datos (paso `dq`)

Cualquier bandera en un ticker activa **STRATEGY V4** y **G2**.

| Comprobación | Severidad |
|---|---|
| Ticker del universo sin barra en la última sesión | Error de ejecución si > 2 % de tickers; si no, bandera en el ticker |
| Huecos de > 3 sesiones en la serie | Bandera |
| Variación diaria > 40 % sin split registrado | Bandera |
| OHLC incoherente (H < max(O, C), L > min(O, C), volumen < 0) | Bandera |
| Último 10-Q/10-K aceptado hace > 200 días | Bandera |
| Identidad contable fallida: \|Activo − (Pasivo + Patrimonio)\| > 1 % del activo | Bandera |
| Diferencia > 5 % entre EDGAR y el auditor (FMP gratis; si no, yfinance; PROVISIONAL) en ventas o beneficio neto del último FY (muestra de 20 empresas por semana) | Aviso, con lista de casos |
| Diferencia de cierre > 0,5 % entre Alpaca y Tiingo en la misma sesión, o de volumen > 10 % (muestra semanal con los símbolos reservados) | Aviso, con lista de casos |
| Rentabilidad TR calculada frente a la del proveedor: diferencia > 0,5 % en 252 sesiones (§5.6) | Aviso |
| Respuesta de Alpaca con un feed distinto de SIP | Error del adaptador → respaldo |
| Cobertura del histórico (backtest): % de intervalos de constituyentes con precios completos, por año | Informe; fija el inicio del periodo de desarrollo (VALIDATION §2) |
| Evento de resultados con `timing` = `unknown` o `estimated` | Aviso en el ticker |
| Etiqueta XBRL no encontrada para un campo usado | Aviso (la métrica queda N/A) |
| TTM con un trimestre derivado de dos etiquetas distintas (`mixed_tags`, ADR-0011 §2) | Aviso, por campo y con la lista de empresas |
| Universo elegible fuera de 200–380 | Aviso (STRATEGY §3) |
| Empresas con deuda N/A > 3 % de los elegibles (candidatas tras G1) | Aviso (ADR-0004 §5) |
| Recuentos por ejecución de `annual_carry` (valores, empresas y por campo), `assumed_zero_debt`, `reported_zero_debt` y EBIT por cascada | Informativo, en `reports/dq_fundamentals_{t}.json` (ADR-0005) |
| Fallo de un proveedor principal | Error → abortar la ejecución y avisar |

Los errores abortan la ejecución semanal antes del paso `scoring`. No se publican señales con datos dudosos.

## 7. Licencias

Todos los planes son de uso personal y no comercial (Tiingo, Finnhub y Alpaca lo exigen expresamente). La tabla de Wikipedia es CC BY-SA y los datasets de constituyentes son MIT. La web es privada (un único usuario). No se redistribuyen datos ni se publican señales. Si eso cambia, hay que revisar licencias y normativa antes.

## 8. Coste mensual estimado

**Objetivo: 0 €/mes** (ADR-0002).

| Concepto | Coste |
|---|---|
| EDGAR, Alpaca Basic, Tiingo Starter, Finnhub, FRED, Wikipedia, datasets de constituyentes, yfinance | 0 |
| Supabase | 0 (plan gratuito; vigilar la pausa por inactividad y el límite de 500 MB) |
| Vercel Hobby, GitHub Actions | 0 |
| LLM (V1) | 0: plan gratuito (Gemini por defecto, o Groq) con tope `LLM_MAX_REQUESTS_PER_DAY`; `LLM_MONTHLY_BUDGET_USD` = 0 impide usar proveedores de pago |
| **Opcional y puntual**: FMP durante un único mes para descargar el histórico de golpe | Precio del plan que cubra ≥ 2012 + excluidas (verificar antes de pagar; posiblemente Ultimate, ~149 USD según fuentes secundarias) |
