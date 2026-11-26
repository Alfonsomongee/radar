# Métricas a observar en los activos del patrimonio y cómo importarlas

Investigación del 2026-11-13. Objetivo: saber **qué mirar** en los distintos tipos de activos de `/patrimonio` (fondos indexados, cripto, acciones individuales), **de dónde sacarlo gratis** y **cómo meterlo** en el analizador y en las explicaciones del LLM. No hay código nuevo en este documento: es el plan y la verificación de las fuentes. Es orientativo; no cambia ninguna regla del analizador (siguen siendo PROVISIONALES, ADR-0006).

## 0. Cómo se ha verificado (leer antes de fiarse de un dato)

| Nivel | Significa |
|---|---|
| **Probado** | Lo he llamado de verdad el 2026-11-13 **desde este ordenador (España)** y respondió. No garantiza que funcione desde Vercel (servidores en EE. UU., `iad1`). |
| **Documentado** | Lo dice la documentación oficial, sin haberlo llamado. |
| **No verificado** | Lo he leído en una búsqueda o un resumen, o la página no cargó. No usar sin comprobarlo. |

Corrección importante: la documentación de Coin Metrics da la dirección `api.coinmetrics.io`, pero **sin clave solo responde `community-api.coinmetrics.io`** (probado). Los ids de métricas gratuitas tampoco aparecen en esa documentación: los de abajo salen de llamarlos uno a uno.

## 1. Fondos indexados (iShares Developed World, iShares Emerging Markets, Vanguard Global Small-Cap)

Un fondo indexado no se «analiza» como una acción: no hay una señal de compra o venta. Lo que se vigila es **si sigue cumpliendo su función** y **dónde está el riesgo de lo que replica**.

| Métrica | Por qué | De dónde | Estado |
|---|---|---|---|
| Coste (gastos corrientes, OCF/TER) | Es el mejor predictor de cuánto se queda por el camino cada año | Ficha del fondo (KID): típicamente 0,12–0,30 % en indexados globales/emergentes/small-cap | Documentado (la clase concreta puede diferir: comprobar cada ISIN) |
| **Diferencia de réplica (tracking difference)** | Lo que el fondo rinde menos (o más) que su índice, acumulado. Debe parecerse al coste. Más del doble del coste, o creciente, es una fuga | Se calcula con **nuestros propios datos**: valor liquidativo del fondo (`pf_prices`) frente al índice o a un sustituto. Hay que bajar a `pf_prices` una serie del índice o de un ETF que lo replique | Cálculo posible; falta la serie de comparación |
| Error de réplica (tracking error) | Desviación típica anualizada de la diferencia diaria; mide la regularidad | Igual que el anterior | Igual |
| **Concentración (peso de las 10 mayores)** | World: Apple 5,65 %, NVIDIA 5,25 %, Microsoft 4,11 %… (útil para medir el solapamiento si también hay acciones directas). EM: TSMC 15,63 %, Samsung 7,55 %, SK Hynix 5,90 % | Ficha iShares (30/oct/2026); archivo «Download» XLS de la ficha | Documentado en la página; la URL del XLS **no verificada** |
| Valoración del índice | World: P/E 25,42 y P/B 4,07 (iShares, 30/oct/2026). Sirve para saber si se entra caro, no para decidir | Ficha iShares; CAPE de Shiller (Yale) | iShares: documentado. Shiller: **no verificado** (la web de Yale rechazó la conexión) |
| Pesos por país y por sector | EM depende de Taiwán, China, India y Corea; Small-Cap de EE. UU. | Ficha y factsheet del fondo | **No verificado** (las tablas no cargaron) |
| Tamaño del fondo y nº de posiciones | Un fondo que se encoge es riesgo operativo. World: ~29.200 M USD y 1.249 posiciones | Ficha | Documentado |
| Riesgo propio: volatilidad, caída máxima, rentabilidad a 1/3/5 años | Es lo que de verdad experimentas | **Nuestros precios** (`pf_prices`), sin fuente externa | Posible ya hoy |
| Prima de riesgo implícita de EE. UU. y por país | Contexto de valoración | Damodaran: `histimpl.xls` y `ctryprem*.xlsx` (Excel, **se actualiza una vez al año**) | Documentado |

**Cómo importarlo.** Las fichas de los fondos no tienen una API estable y gratuita que haya podido verificar. Lo realista:
1. **Calculado en casa** (sin fuente externa): volatilidad, caída máxima, rentabilidades, y tracking difference si añadimos como «seudo-instrumento» el índice o un ETF que lo replique (como ya se hace con EURUSD y SPY).
2. **Foto mensual a mano**: un pequeño formulario para anotar OCF, P/E, P/B, peso de las 10 mayores y pesos por país con su fecha. Son 5 cifras al mes por fondo y evita depender de una web que cambie de formato.
3. Solo si el archivo XLS de iShares resulta descargable sin clave desde Vercel (por probar), automatizar la concentración y los pesos.

## 2. Bitcoin y Ethereum

| Métrica | Qué dice | Fuente | Estado |
|---|---|---|---|
| **MVRV** (valor de mercado / valor realizado) | Por encima de 1 el mercado cotiza sobre el coste medio de adquisición; por debajo de 1, bajo él. Hoy BTC 1,32 y ETH 0,94 | Coin Metrics, `CapMVRVCur` | **Probado** |
| **Precio realizado** | Coste medio de adquisición por moneda; zona de soporte histórico | `CapRealUSD` **no es gratis**, pero se deriva: precio realizado = `PriceUSD` / `CapMVRVCur` | Derivado, probado |
| Direcciones activas y nº de transacciones | Uso real de la red | `AdrActCnt`, `TxCnt` | **Probado** (BTC y ETH) |
| Tasa de hash (BTC) | Seguridad y capitulación de mineros (cinta de hash: media corta frente a larga) | Coin Metrics `HashRate` (BTC) o mempool.space `api/v1/mining/hashrate/3m` (campo `avgHashrate`) | **Probado** ambos |
| Entradas a exchanges | Presión vendedora potencial | Coin Metrics `FlowInExUSD` | **Probado** (BTC y ETH) |
| Oferta circulante | Emisión | `SplyCur`; ETH: comisiones en ETH `FeeTotNtv` | **Probado** |
| Índice de miedo y codicia | Sentimiento (solo Bitcoin) | `https://api.alternative.me/fng/?limit=2`. Hoy: 20, «Extreme Fear». **Exige citar la fuente junto al dato** | **Probado** |
| **Tasa de financiación y open interest** (apalancamiento) | Financiación muy alta = mercado apalancado a largo; riesgo de purga | Bybit v5 `GET /v5/market/funding/history` y `/v5/market/open-interest`; Binance `GET /fapi/v1/fundingRate` | **Probado desde España.** Binance suele bloquear IP de EE. UU.: **hay que probarlo desde Vercel**. OKX **no verificado** |
| TVL de Ethereum y dinero estable en Ethereum | Actividad económica sobre ETH | DefiLlama gratis: `api.llama.fi/v2/historicalChainTvl/Ethereum` y `stablecoincharts/Ethereum` | **Probado** |
| Ratio ETH/BTC | Fuerza relativa de ETH | Nuestros propios precios | Posible ya hoy |
| Staking de ETH (≈ 30 % del suministro según informes), emisión neta tras quema, uso de L2 | Oferta efectiva y demanda de bloques | No he verificado una fuente gratuita y estable | **No verificado**; el staking ratio puede anotarse a mano |
| Flujos de ETF de BTC/ETH | Demanda institucional | En DefiLlama es de pago (300 USD/mes) | De pago; alternativa manual sin verificar |

**Qué es gratis en Coin Metrics (probado, host `https://community-api.coinmetrics.io/v4`)**
- BTC y ETH: `PriceUSD`, `CapMVRVCur`, `CapMrktCurUSD`, `AdrActCnt`, `TxCnt`, `SplyCur`, `FlowInExUSD`.
- Solo BTC: `HashRate`. Solo ETH: `FeeTotNtv` (su `HashRate` se queda en 2022, por el cambio a prueba de participación).
- **No gratis**: `CapRealUSD`, `FeeTotUSD`, `IssContPctAnn`, `NVTAdj`, `SplyFF`, `SplyActEver`, `GasUsedTx`.
- Límite documentado: 10 peticiones cada 6 s por IP. Licencia: Creative Commons **CC BY-NC (no comercial)**: vale para uso personal, no para un servicio de pago.

## 3. NVIDIA (NVDA)

NVDA es del S&P 500, así que el radar ya guarda fundamentales de 10 años, puntuación y reglas, noticias, resultados e insiders: el análisis integral ya los usa. **Falta lo que mueve a esta acción en concreto:**

| Métrica | Por qué | Fuente | Estado |
|---|---|---|---|
| Ingresos de **Data Center** y su crecimiento | Es la mayor parte del negocio (en el 2.º trimestre fiscal de 2026 fueron 41.100 M, +56 % interanual) | Notas de prensa de resultados (IR de NVIDIA) o XBRL de la SEC | Dato de prensa; XBRL por comprobar |
| Margen bruto (y ajustes puntuales como cargos por exportación) | El margen GAAP se distorsiona por cargos únicos | Mismas fuentes | Igual |
| Concentración de clientes | Cerca de la mitad de los ingresos de pocos hiperescaladores (cifra secundaria, **verificar en el 10-K**) | 10-K | No verificado |
| **Gasto de capital de los hiperescaladores** (Microsoft, Amazon, Alphabet, Meta) | Indicador adelantado de la demanda: lo dice la propia empresa | XBRL de la SEC de cada hiperescalador (partida de compra de inmovilizado) | URL de la API documentada; las partidas por probar |
| Controles de exportación (China) | Riesgo regulatorio que ya costó ~8.000 M en ingresos de H20 | Noticias y 10-K | Cualitativo |
| Revisión de estimaciones, previsión frente a consenso | Lo que mueve el precio tras resultados | Finnhub: **no he podido confirmar qué endpoints son gratuitos** (la web no cargó; fuentes de terceros hablan de 60 llamadas por minuto) | Probar con nuestra clave |

**API de la SEC (documentada):** `https://data.sec.gov/api/xbrl/companyfacts/CIK##########.json` y `.../companyconcept/CIK##########/us-gaap/<etiqueta>.json`; sin clave; máximo 10 peticiones por segundo; hay que **declarar un User-Agent** identificable. No usar un User-Agent falso. El CIK de NVIDIA no lo he verificado.

## 4. Macro transversal

- **Evitar FRED para esto.** Sus condiciones (leídas, parte por un resumen y **por confirmar**) prohíben guardar su contenido y usarlo con software de aprendizaje automático o modelos de lenguaje. El analizador alimenta un LLM y guarda los datos: choca.
- Alternativa oficial: Tesoro de EE. UU., curva diaria de tipos (feed XML y archivos CSV). Los parámetros actuales **no están verificados**. Para tipos reales o dólar habría que comprobar fuente y licencia.
- Ya guardamos VIX, SPY y EURUSD (BCE). Eso cubre riesgo y divisa sin fuente nueva.

## 5. Propuesta de importación (sin código todavía)

**Principios** (los mismos del módulo): botón en la web, sin trabajos programados ni Actions; datos con fecha y fuente; nada de claves en el código; tests con respuestas grabadas, sin red; ningún cambio de reglas sin ADR.

1. **Tabla `pf_metrics`** (insert/upsert): `scope` (instrumento o `mercado`), `metric`, `date`, `value`, `source`, `fetched_at`; único por (`scope`, `metric`, `date`). Misma seguridad que el resto (RLS con la allowlist).
2. **Botón «Actualizar métricas»** en `/patrimonio`, igual que «Actualizar precios», con un mensaje por fuente (qué se trajo y qué falló).
3. **Hechos para el LLM**: cada métrica entra como un hecho citable `met.<nombre>` con su fecha, más una línea de glosario `ref.<nombre>` que explica qué significa y qué umbral común se usa (por ejemplo «MVRV < 1: el precio está por debajo del coste medio agregado»). Así el modelo no inventa el significado, como pasó con el MomRank de DELL.
4. **Sin reglas nuevas**: las métricas informan al modelo y se muestran; no mueven el veredicto del motor. Si más adelante alguna debe contar, será un ADR.

**Orden recomendado**
1. *Barato y ya verificado:* Coin Metrics (MVRV, precio realizado derivado, direcciones activas, entradas a exchanges), índice de miedo y codicia, tasa de hash de mempool.space, ETH/BTC y las métricas de riesgo de los fondos calculadas con nuestros precios.
2. *Antes de fiarse:* funding y open interest desde Vercel (geobloqueo), y XBRL de la SEC para NVDA y los hiperescaladores.
3. *A mano:* foto mensual de los fondos (OCF, P/E, P/B, 10 mayores, países) y staking de ETH.
4. *Por investigar:* estimaciones (Finnhub), flujos de ETF, curva de tipos del Tesoro.

## 6. Riesgos y condiciones de uso

- **Geobloqueo:** lo probado desde España puede fallar desde Vercel (EE. UU.). Cada fuente nueva se prueba allí antes de darla por buena.
- **Licencias:** Coin Metrics es CC BY-NC (uso personal sí; servicio comercial no). El índice de miedo y codicia exige citar la fuente junto al dato. DefiLlama gratis no incluye flujos de ETF.
- **Frescura:** cada métrica lleva su fecha y la web debe marcarla si tiene más de unos días, como ya se hace con los precios.
- **Interpretación:** MVRV, financiación o P/E son contexto, no señales de compra o venta, y nada de esto es asesoramiento.

## 7. Revisión y estado de implementación (2026-11-13, rama `mejoras`)

**Implementado:** tabla `pf_metrics`; botón «Actualizar métricas» (Coin Metrics comunitario y miedo y codicia, con respuestas grabadas en `web/lib/wealth/metrics/fixtures/`); riesgo de cada activo con nuestros precios; ETH/BTC; ficha mensual manual de los fondos (OCF, PER, P/VC, 10 mayores y peso de NVIDIA); exposición real a NVIDIA; hechos `met.*` y glosario `ref.*` en «Explicar». La tasa de hash sale de Coin Metrics (`HashRate`, cinta de hash SMA30/SMA60). No hace falta mempool.space.

**Correcciones a lo escrito arriba:**
- **Data Center de NVIDIA por XBRL:** la API `companyfacts` / `companyconcept` de la SEC solo publica hechos **sin dimensiones**, y los segmentos son dimensionales, así que esa vía no los da. Hay que leerlos del Exhibit 99.1 del 8-K de resultados (el pipeline ya lo descarga para el analista LLM) o anotarlos a mano.
- **CIK de NVIDIA:** `0001045810` (`pipeline/reference/constituents_cik.csv`).
- **Capex de hiperescaladores:** Microsoft, Amazon, Alphabet y Meta son del S&P 500 y el pipeline ya descarga sus `companyfacts`. Conviene leerlo de `fundamentals` cuando existan las migraciones de la Fase 2, no con un cliente nuevo en la web.
- **FRED:** el radar **ya usa** FRED (VIX, VIX3M, curva 10a−2a, diferencial high yield). Si sus condiciones impiden guardar los datos o dárselos a un LLM, el problema afecta también al radar. Hay que leerlas y decidirlo en un ADR para todo el proyecto.
- **Funding y open interest:** Binance y, muy probablemente, Bybit restringen IP de EE. UU. Antes de implementarlo, probar desde Vercel. Si falla, fijar `export const preferredRegion = "fra1"` en la ruta que lo descargue (configuración de Next.js que Vercel respeta).
- **Clase de los fondos:** la clase concreta del fondo puede variar según el comercializador; la ficha mensual se rellena con el ISIN exacto.
