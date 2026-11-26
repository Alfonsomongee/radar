# ADR-0002 — Proveedores de datos gratuitos (proyecto a 0 €/mes)

- **Fecha:** 2026-11-12
- **Estado:** aceptado — verificado con datos reales por `radar probe` el 2026-11-12 (§5). Los puntos marcados **PROVISIONAL** usan la alternativa prevista porque la verificación falló o quedó incompleta; cualquier cambio se hace actualizando este ADR.
- **Afecta a:** sustituye **ADR-0001 punto 3** (proveedores) y **punto 6** (LLM), y su consecuencia de coste. SPEC §2, §3.1, §7, §8, §10; DATA §0, §1, §2, §5, §6, §8; ROADMAP Fases 1–4 y V1.

## Contexto

Se decide que el proyecto debe funcionar a **0 €/mes**. ADR-0001 contaba con FMP Premium (~59–69 USD/mes) como fuente principal de precios, calendarios y constituyentes, y con DeepSeek (de pago) como LLM.

La regla de fondo de DATA §0 no cambia: los fundamentales salen de EDGAR, tal como se publicaron, con el mismo código en vivo y en el backtest. Lo que cambia es de dónde salen el resto de los datos.

Hechos que condicionan el diseño (documentación oficial consultada el 2026-11-12; lo que la documentación no dice queda como verificación pendiente en §5):

- **Alpaca Market Data, plan Basic (gratis)**: histórico "since 2016", 200 llamadas/min al API histórico, `GET /v2/stocks/bars` multi-símbolo (`symbols=AAPL,MSFT,…`, `timeframe=1Day`, `limit` ≤ 10 000 puntos por página **en total, no por símbolo**, paginación con `page_token`/`next_page_token`), parámetro `adjustment` ∈ {`raw`, `split`, `dividend`, `spin-off`, `all`} y `feed` ∈ {`iex`, `sip`, `otc`, `boats`}. Sin suscripción, el feed SIP solo se puede consultar con `end` de al menos 15 minutos de antigüedad. Hay endpoint de acciones corporativas `GET /v1/corporate-actions` (tipos `cash_dividend`, `forward_split`, `reverse_split`, `spin_off`…) que la web de Alpaca marca como incluido en el plan gratuito. Una **cuenta "Paper Only" se puede abrir desde cualquier país con un correo**; pero la página de paper trading dice que esas cuentas solo tienen derecho a datos **IEX**. Esto contradice en parte lo anterior y es crítico (ver §2.1). La documentación no dice si las empresas excluidas de cotización siguen disponibles.
- **Tiingo (plan Starter, 0 USD)**: 50 peticiones/hora, 1 000/día, **500 símbolos únicos al mes**, 1 GB/mes de ancho de banda, solo uso personal y sin redistribución. Los límites horarios se reinician cada hora, el diario a medianoche (hora del este) y el mensual el día 1. Histórico de precios de "30+ años". `GET /tiingo/daily/<ticker>/prices?startDate=…&endDate=…` (JSON o CSV) devuelve `open, high, low, close, volume`, sus versiones `adj*` (ajuste CRSP por splits **y** dividendos), `divCash` (en la fecha ex) y `splitFactor`. Solo hay endpoints de un símbolo por petición. La documentación **no dice** si cubre empresas excluidas ni cómo trata la reutilización de tickers.
- **FMP**: la web oficial no se pudo leer (HTTP 403). Fuentes secundarias de 2026, sin verificar, indican que Starter y Premium solo dan 5 años de histórico y que los 30 años requieren **Ultimate** (~149 USD/mes). Esto contradice lo que asumía ADR-0001.
- **Finnhub (gratis)**: la documentación oficial no se pudo leer (página con JavaScript). Clientes de terceros describen el campo `hour` de `/calendar/earnings` con los valores `bmo`, `amc` y `dmh`. Falta verificar el acceso y la ventana temporal en el plan gratuito.
- **Constituyentes históricos**: `fja05680/sp500` (MIT, desde 1996, actualizado "cada par de meses" a partir de Wikipedia) e `index-constitution` (MIT, v1.0.1, API `constituents_at`) **se basan en tickers; ninguno trae CIK**. `index-constitution` usa el ticker canónico actual (p. ej., solo `META`, nunca `FB`).
- **EDGAR `submissions`**: JSON por CIK, con al menos un año o las 1 000 presentaciones más recientes, y ficheros adicionales para las anteriores. La página oficial no lista los nombres de los campos. `acceptanceDateTime` e `items` se comprueban con `radar probe`.
- **LLM gratis compatibles con OpenAI**: Groq (`https://api.groq.com/openai/v1`; límites del orden de 30 RPM, 1 000 RPD, 8 000 TPM y 200 000 TPD por modelo, aunque la tabla leída no deja claro si son los del plan gratuito) y Gemini (`https://generativelanguage.googleapis.com/v1beta/openai/`; disponible en España). En el plan gratuito de Gemini, Google puede usar las entradas para mejorar sus productos, **salvo en el EEE, Suiza y el Reino Unido**, donde se aplican las condiciones de datos del plan de pago. La página de límites no publica cifras del plan gratuito para los modelos Flash.

## Decisión

Arquitectura de datos a 0 €/mes:

| Necesidad | Principal | Respaldo / alternativa | Estado |
|---|---|---|---|
| Fundamentales | EDGAR `companyfacts` + `submissions` | — | Sin cambios |
| Precios en vivo (diarios) | **Alpaca Basic**, peticiones multi-símbolo, `feed=sip`, `adjustment=raw` | Massive (resumen diario de todo el mercado) → yfinance | **Decidido** (P1–P4 OK) |
| Dividendos y splits en vivo | Alpaca `/v1/corporate-actions` | Massive `/stocks/v1/dividends` y `/stocks/v1/splits`; Tiingo `divCash`/`splitFactor` | **Decidido** (P5 OK) |
| Precio TR | **Calculado por el pipeline** a partir de barras sin ajustar + splits + dividendos en efectivo (DATA §5.6), igual para todas las fuentes | Contraste con `adjustment=all` de Alpaca y `adjClose` de Tiingo | Decidido |
| Contraste diario de precios y volumen; CIK/FIGI de tickers retirados | **Massive (antes Polygon.io), plan gratuito**: `GET /v2/aggs/grouped/locale/us/market/stocks/{date}` (todo el mercado en 1 llamada), `/v3/reference/tickers?active=false` | — | **Decidido** (M1 OK). Solo 2 años de histórico: no sirve para el backtest |
| Histórico para el backtest (2012→, con empresas excluidas) | **Tiingo Starter**, descarga incremental reanudable durante varias semanas (§2.3), **validando cada serie contra el intervalo del constituyente** (tickers reutilizados) | **Adaptador FMP** preparado para pagar un único mes y descargarlo todo de golpe | **PROVISIONAL** (P7: tickers reutilizados y huecos antes de 2016) |
| Calendario de resultados en vivo | **Finnhub gratis** `/calendar/earnings` (campo `hour`), en ventanas semanales | Hora deducida del historial de 8-K Item 2.02 de la empresa (§2.5); si sigue desconocida, STRATEGY X4 la trata como antes de la apertura | **Decidido** (P8 OK) |
| Fechas de resultados históricas | **EDGAR 8-K con Item 2.02**; `acceptanceDateTime` (UTC) decide antes de la apertura / tras el cierre | — | **Decidido** (P9 OK) |
| Constituyentes históricos | **`fja05680/sp500`**, importado una vez y versionado, **con CIK como identificador permanente** mediante una tabla ticker-intervalo → CIK (§2.4) | `index-constitution` como contraste | Decidido |
| GICS | ~~Tabla actual del S&P 500 en Wikipedia~~ → **`datasets/s-and-p-500-companies`** (`constituents.csv`, ODC-PDDL, extraído de esa misma tabla de Wikipedia; Symbol, GICS Sector, GICS Sub-Industry, CIK). Limitación D5 aceptada | Wikipedia directa si el mantenedor aprueba un User-Agent con contacto | **PROVISIONAL** (P10: Wikipedia bloquea con HTTP 403) |
| VIX, VIX3M | FRED (`VIXCLS`, `VXVCLS`) | — | **Decidido** (P11 OK) |
| EURUSD | ~~FRED `DEXUSEU`~~ → **BCE**, tipo de referencia diario (`data-api.ecb.europa.eu`, serie `EXR/D.USD.EUR.SP00.A`, sin clave) | FRED `DEXUSEU` | **PROVISIONAL** (P11: `DEXUSEU` llega con 6 días de retraso) |
| Auditoría de fundamentales (DATA §6) | ~~FMP plan gratuito~~ → **yfinance** (muestra de 20 empresas/semana) | FMP gratis si se añade `FMP_API_KEY` | **PROVISIONAL** (P13 sin clave de FMP) |
| LLM (V1) | Interfaz multiproveedor compatible con OpenAI; **por defecto Gemini, plan gratuito**, con tope de peticiones | Groq (gratis); DeepSeek u otro de pago solo si `LLM_MONTHLY_BUDGET_USD` > 0 | **PROVISIONAL** en cuotas (P12: acceso OK; la API no publica la cuota) |

### 2.1 Precios en vivo: Alpaca con feed SIP obligatorio
- El volumen de IEX es una fracción pequeña del volumen consolidado. Con barras IEX, **ADV50 (G1) y P4 darían valores erróneos**, y las barras semanales sumarían un volumen sin sentido. Por eso el adaptador pide siempre `feed=sip` de forma explícita: el valor por defecto difiere entre la especificación y las FAQ de Alpaca. **Nunca acepta IEX en silencio**: si la respuesta no es SIP, el adaptador falla.
- El job diario corre a las 05:30 UTC y el semanal el sábado; las dos horas cumplen la regla de "al menos 15 minutos de antigüedad".
- Una petición con N símbolos × M sesiones consume N·M puntos del `limit` de 10 000. La actualización semanal de unos 520 símbolos cabe en una página; la carga desde 2016 son ~140 páginas, menos de 1 minuto con 200 llamadas/min.
- **Verificado (P2, 2026-11-12)**: la cuenta paper-only obtiene `feed=sip` con `end` de ayer. El volumen IEX de AAPL del 2026-11-11 fue 1/30 del SIP (1,13 M frente a 34,6 M): usar IEX habría roto ADV50 y P4. Tiingo sigue sin servir para el día a día, porque el universo (~503 tickers + SPY + 11 ETFs sectoriales) supera los 500 símbolos únicos al mes.
- **Contraste diario con Massive**: una llamada al resumen diario de todo el mercado (`adjusted=false`) permite comparar cierre y volumen de todo el universo con Alpaca. Diferencia medida en AAPL del 2026-11-11: 0,4 % de volumen (Massive da volumen con decimales); el umbral de aviso se fija en `dq`. Massive es también el primer respaldo en vivo, antes que yfinance.

### 2.2 Precio TR
- Se guardan **barras sin ajustar** + eventos de split + dividendos en efectivo (fecha ex, importe). A partir de ahí se derivan las dos series de STRATEGY §2.2 con una fórmula única (DATA §5.6). No se guardan series ya ajustadas por el proveedor, porque su base cambia con cada nuevo evento y mezclaría bases en una descarga incremental.
- Fuentes de dividendos: Alpaca corporate actions en vivo y `divCash` de Tiingo para el histórico. Se descartan los dividendos de EDGAR (`CommonStockDividendsPerShareDeclared`): no traen la fecha ex y van por periodo contable.
- Control: `radar probe` y el paso `dq` comparan el TR calculado con `adjustment=all` de Alpaca y con `adjClose` de Tiingo en una muestra. Una diferencia de rentabilidad > 0,5 % en 252 sesiones genera un aviso.

### 2.3 Histórico con Tiingo: descarga incremental reanudable
- Una petición por símbolo para todo el rango (2012-01-01 → hoy), en CSV para ahorrar ancho de banda.
- Un **presupuesto** persistente (fichero de estado en Storage) cuenta las peticiones de la hora, las del día, los símbolos únicos del mes natural y los bytes del mes. El descargador se detiene **antes** de superar cualquier límite, con un margen de seguridad del 10 %, y retoma en la siguiente ejecución. Cada símbolo queda en un estado (`pending` | `done` | `not_found` | `error`); la descarga es idempotente.
- Orden: primero los constituyentes con más tiempo en el índice dentro del periodo de desarrollo, luego el resto y al final SPY y los ETFs sectoriales. Se reservan **25 símbolos/mes** para la comparación cruzada con Alpaca.
- **Validación de cada serie (P7)**: `/prices` busca por ticker y devuelve el instrumento que lo usa **hoy**. Pedir `EMC` (EMC Corp, retirada en 2016) devolvió otra empresa con datos de 2023. Por eso el descargador comprueba que las fechas devueltas cubren el intervalo del constituyente (`fja05680`) y que coinciden con `startDate`/`endDate` de `supported_tickers`. Si no coinciden, el estado es `ticker_reused` y la serie no se guarda. Además, algunas excluidas (BRCM, LLTC, PCP) solo tienen datos desde 2016-01-04 en Tiingo. Esos huecos van al informe de cobertura y se cubren con el mes de FMP, con un mes puntual de FMP, o se aplica VALIDATION §2: el periodo de desarrollo empieza el primer año con cobertura ≥ 90 %.
- Estimación: unos 850–950 tickers únicos desde 2012 → **2 meses naturales** de símbolos únicos. Las peticiones (≤ 1 000/día) y el ancho de banda (~0,4 MB por símbolo en CSV) no son el cuello de botella.
- **Adaptador FMP**: misma interfaz `PriceProvider`, desactivado por defecto (`FMP_API_KEY` vacía). Si se contrata un mes, una sola ejecución descarga todo lo pendiente. **Antes de pagar** hay que confirmar en la web oficial qué plan cubre ≥ 2012, empresas excluidas y constituyentes históricos: según fuentes secundarias podría ser Ultimate, no Premium.

### 2.4 Constituyentes con CIK
- `fja05680/sp500` da intervalos (ticker, alta, baja) con el ticker vigente en cada fecha, que es justo lo que hace falta para pedir precios históricos por ticker.
- Tabla `ticker-intervalo → CIK`: (1) miembros actuales, con el CIK de la tabla de Wikipedia o el `company_tickers.json` de la SEC; (2) históricos, con búsqueda en EDGAR por nombre de la empresa; (3) lo que no se resuelva va a un CSV de correcciones manuales versionado en el repo. Un test exige que **todo intervalo tenga CIK**.
- `index-constitution` se usa para contrastar: las diferencias de pertenencia en una fecha se listan en el informe `dq` del backtest.

### 2.5 Calendario y hora de resultados
- **En vivo**: Finnhub `/calendar/earnings` con `hour`: `bmo` = antes de la apertura, `amc` = tras el cierre, `dmh` = durante la sesión; vacío = `unknown`.
- **Histórico** (backtest): presentaciones 8-K cuyo `items` contenga `2.02`. `acceptanceDateTime` viene en **UTC** (sufijo `Z`; verificado en P9: los 8-K de Apple llegan a las 20:30Z en verano y a las 21:30Z en invierno, es decir, a las 16:30 ET). Se convierte a hora del este y se aplica: antes de las 09:30 → `bmo`; desde las 16:00 → `amc`; en medio → `dmh`. Se toma la primera presentación con Item 2.02 de cada trimestre fiscal. Limitación documentada: el 8-K puede llegar minutos u horas después de la nota de prensa; el error típico convierte un `amc` en un `amc` más tardío, no en un `bmo`.
- **Respaldo en vivo** (si Finnhub no da la hora o da `unknown`): la hora habitual de la empresa según sus últimos 4 8-K Item 2.02, marcada como `estimated`.

### 2.6 LLM
- Un único cliente compatible con OpenAI, configurado por `LLM_PROVIDER`, `LLM_BASE_URL`, `LLM_API_KEY` y `LLM_MODEL`. Ningún nombre de modelo está escrito en el código.
- Por defecto, **Gemini con el plan gratuito**: para un usuario en España se aplican las condiciones de datos del plan de pago (sin uso para entrenamiento), y las entradas son documentos públicos de la SEC. Groq queda como alternativa gratuita, aunque su límite de ~8 000 tokens/min obliga a recortar más las secciones del 10-K.
- Topes: `LLM_MAX_REQUESTS_PER_DAY` (si se alcanza, el paso `llm` se omite y se avisa) y `LLM_MONTHLY_BUDGET_USD` (0 por defecto, lo que **impide usar proveedores de pago**).

## Alternativas consideradas
- **Mantener FMP Premium** — descartado por el requisito de 0 €/mes y porque, según fuentes secundarias, Premium no tendría ya los 30 años de histórico.
- **yfinance como principal** — no es oficial y bloquea IPs de centros de datos (GitHub Actions). Se queda como respaldo y como alternativa provisional si Alpaca solo diera IEX.
- **Tiingo también en vivo** — el universo supera los 500 símbolos únicos al mes.
- **Stooq u otras fuentes de CSV gratuitas para el histórico** — no garantizan las empresas excluidas ni un ajuste documentado.
- **Precio TR con `adjustment=all` de Alpaca o `adjClose` de Tiingo** — base de ajuste móvil y distinta entre proveedores; se usan solo como contraste.

## Consecuencias
- **Coste fijo: 0 €/mes** (DATA §8). Gasto opcional y puntual: un mes de FMP para acelerar el histórico.
- **Precios en vivo y en el backtest de proveedores distintos** (Alpaca/Tiingo). Hay una sola fórmula de ajuste (DATA §5.6) y una comparación cruzada semanal en `dq`. El precio de cierre consolidado es el mismo dato en ambos; las diferencias de volumen se vigilan.
- La carga del histórico dura **semanas**, no horas. La Fase 4 no puede empezar hasta tenerla completa (o haber pagado el mes de FMP).
- El histórico de Alpaca empieza en 2016: en vivo basta; para el backtest no.
- La pieza nueva más laboriosa es la tabla ticker-intervalo → CIK.
- El LLM gratuito puede cambiar de cuotas o de condiciones sin aviso: la interfaz multiproveedor permite cambiar de proveedor con variables de entorno.
- ADR-0001 punto 3, punto 6 y la consecuencia de "coste fijo de ~60–100 USD/mes" quedan **sustituidos** por este ADR.

## 5. Verificación con datos reales (`radar probe`, 2026-11-12)

Ejecutado con `uv run radar probe` y las claves reales de `.env` (cuenta paper de Alpaca, Tiingo Starter, Finnhub, FRED, Massive Basic y Gemini; sin FMP ni Groq). El informe JSON completo queda en `pipeline/data/probe/` (no se versiona). Estados: **OK**, **AVISO** (funciona, con matices) y **FALLO** (se aplica la alternativa, marcada PROVISIONAL en §2).

| # | Comprobación | Resultado (2026-11-12) | Acción |
|---|---|---|---|
| P1 | Alpaca: cuenta paper-only desde España; la clave de datos funciona | **OK**. Cuenta `ACTIVE` (USD) abierta desde España; datos IEX y SIP accesibles | — |
| P2 | Alpaca: `feed=sip` con `end` > 15 min en Basic/paper-only | **OK**. SIP aceptado con `end` = ayer. Volumen del 2026-11-11: AAPL 34,6 M (SIP) frente a 1,13 M (IEX); SPY 39,2 M frente a 1,11 M | Alpaca **principal en vivo, decidido**. Adaptador: `feed=sip` siempre |
| P3 | Alpaca: profundidad histórica gratuita | **OK**. Primera barra diaria SIP: 2016-01-04 (AAPL y SPY) | En vivo basta; no sirve para 2012–2015 |
| P4 | Alpaca: barras de tickers excluidos | **OK**. TWTR (459 barras 2021–2022), ATVI (447), XLNX (281), CELG (476 desde 2018) | Respaldo del histórico de excluidas desde 2016 |
| P5 | Alpaca: `/v1/corporate-actions` en el plan gratuito | **OK**. AAPL+NVDA 2020–2024: 40 dividendos en efectivo; splits 4:1 AAPL 2020-08-31, 4:1 NVDA 2021-07-20 y 10:1 NVDA 2024-06-10. Campos de dividendo: `cusip`, `ex_date`, `foreign`, `id`, `process_date`, `rate`, `special`, `symbol` | — |
| P6 | Tiingo: límites reales | **AVISO**. La clave funciona. La API **no devuelve cabeceras de cuota**, así que no se pueden medir los límites sin agotarlos | El presupuesto usa los límites publicados (50/h, 1 000/día, 500 símbolos/mes) con un margen del 10 % (§2.3). Si llega un 429, cuenta como límite alcanzado |
| P7 | Tiingo: cobertura de excluidas y tickers reutilizados | **AVISO**. 20/20 de la muestra en `supported_tickers` (2014–2023), con precios y `divCash`/`splitFactor` (TWTR 2014–2022, CELG 2014–2019). Pero hay dos problemas: (a) **tickers reutilizados**: `/prices` de `EMC` devuelve otro instrumento (datos de 2023), no EMC Corp; (b) **huecos antes de 2016**: BRCM, LLTC y PCP solo tienen datos desde 2016-01-04, y `DTV` es otro instrumento (2016–2019) | Histórico de Tiingo **PROVISIONAL**, con validación por intervalo y estado `ticker_reused` (§2.3). La cobertura por año se mide en `dq`; los huecos se cubren con un mes de FMP o con VALIDATION §2 |
| P8 | Finnhub gratis: calendario con hora | **OK**. Miembros del S&P 500, ventanas semanales: últimas 10 semanas, 429 publicaciones con hora vacía en el **0,2 %** (`bmo` 246, `amc` 181, `dmh` 1); próximas 10 semanas, 104 filas con hora vacía en el **33 %** (la hora se rellena al acercarse la fecha). Una consulta devuelve **como mucho ~1 500 filas** (hay que pedir por semanas). Hace un año: 0 filas (sin histórico gratuito) | Principal en vivo, **decidido**. Si falta la hora: 8-K habitual (§2.5); si aún falta, X4 la trata como `bmo` |
| P9 | EDGAR `submissions`: `acceptanceDateTime` e `items` | **OK**. AAPL: 46 8-K con Item 2.02 en `recent`. El fichero antiguo (`…-submissions-001.json`, desde 1994) también trae `items` y `acceptanceDateTime`: 133/133 8-K con `items`. Hora en **UTC** (`2026-11-02T21:30:23.000Z` = 16:30 ET) | Fechas y hora históricas desde 8-K, **decidido** |
| P10 | Wikipedia: tabla actual (Symbol, GICS, CIK) | **FALLO**. HTTP 403 ("robot policy") tanto en la página como en `api.php` con un User-Agent sin contacto | Alternativa **PROVISIONAL**: `datasets/s-and-p-500-companies` `constituents.csv` (ODC-PDDL, extraído de esa misma tabla, último commit 2026-11-05): 503 filas con Symbol, GICS Sector, GICS Sub-Industry y CIK. Para volver a Wikipedia hace falta que el mantenedor apruebe un User-Agent con un contacto |
| P11 | FRED: inicio de `VXVCLS`; retraso de `DEXUSEU` | **AVISO**. `VXVCLS` desde 2007-12-04 y `VIXCLS` desde 1990, con 2 días de retraso (OK para R3 y el backtest 2012→). `DEXUSEU`: último dato del 2026-11-06, **6 días de retraso** (publicación semanal). BCE: último dato del 2026-11-11, **1 día** | EURUSD del **BCE**, **PROVISIONAL**, con FRED de respaldo |
| P12 | LLM: cuotas gratuitas | **AVISO**. Gemini (plan gratuito): 63 modelos y respuesta 200 de `models/gemini-flash-lite-latest`. **Sin cabeceras de cuota.** Groq no se probó (sin clave) | Gemini por defecto, **PROVISIONAL** en cuotas: `LLM_MAX_REQUESTS_PER_DAY=200` y el 429 cuenta como tope (SPEC §7) |
| P13 | FMP gratis: estados financieros (auditoría) | **No ejecutado** (sin `FMP_API_KEY`) | Auditoría con **yfinance**, **PROVISIONAL** |
| M1 | Massive (antes Polygon.io), plan gratuito | **OK**. Autenticación con el parámetro `apiKey`; base `https://api.massive.com`. AAPL diario **solo desde 2024-11-12** (2 años, 501 barras). El resumen diario de todo el mercado del 2026-11-11 devuelve 12 580 tickers en 1 llamada. `/stocks/v1/dividends` y `/stocks/v1/splits` responden. `/v3/reference/tickers?active=false` da TWTR con `cik` 0001418091, `delisted_utc` y `composite_figi`. Sin cabeceras de cuota; se espaciaron las llamadas 13 s (el límite por minuto del plan gratuito no se pudo leer en la web) | Contraste diario de precios y volumen, primer respaldo en vivo y apoyo a la tabla ticker → CIK de las excluidas. **No sirve para el backtest** |

## Evidencia
No aplica: no cambia la estrategia. Fuentes consultadas: documentación de Alpaca (about-market-data-api, reference/stockbars, market-data-faq, paper-trading, corporateactions), Tiingo (pricing, documentation/end-of-day, documentation/general/overview), GitHub `fja05680/sp500`, PyPI `index-constitution`, SEC (edgar/sec-api-documentation), Groq (docs/rate-limits, docs/openai) y Gemini (rate-limits, openai, terms, available-regions).
