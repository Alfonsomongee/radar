# ADR-0017 — Variantes adicionales y ajustes al registro tras leer completa la literatura del radar

- **Fecha:** 2026-11-19
- **Estado:** aceptado (revisado y validado el 2026-11-19; preguntas abiertas resueltas con las opciones recomendadas, ver el final). **No cambia STRATEGY ni el YAML**: el código nuevo son ganchos de la ablación cuyo valor por defecto deja la ejecución en vivo igual
- **Afecta a:** VALIDATION §5 (ablación) y §6 (registro de pruebas); ADR-0009 (definición de A3 y retirada de A4). STRATEGY §11 solo si el mantenedor acepta la pregunta abierta del final, y entonces con su propio ADR y versión A-1.1
- **Relación:** amplía ADR-0009 (variantes A1–A4) y usa los modelos de ADR-0013. Fuente: los 16 artículos de [`docs/literatura/radar/`](../literatura/radar/INDICE.md), leídos completos el 2026-11-19

## Contexto

ADR-0009 registró cuatro variantes (A1 momentum residual, A2 SUE, A3 rentabilidad operativa en caja, A4 crecimiento de activos) a partir de resúmenes. Ahora se han leído completos los 16 artículos descargados. Su lectura confirma la mayor parte de A-1.0, pero señala tres cosas que el registro actual no cubre:

1. **Al momentum de A-1.0 le falta la parte de beneficios.** Novy-Marx (2015, art. 06) muestra que el momentum de precio queda subsumido por el de beneficios. Al añadir SUE y CAR3, el coeficiente de r2,12 cae de t = 2,84 a 0,70 (Tabla 1). En el quintil de mayor tamaño, el WML no es significativo (t = 1,48) y SUE sí (t = 2,46; Tabla 3). El momentum de precio sin respaldo de beneficios es el que concentra el riesgo de *crash* (Tablas 4–5).
   - Hou, Xue y Zhang (art. 03), con cortes NYSE y ponderación por capitalización, sitúan entre los supervivientes más robustos a **Abr** (retorno anormal alrededor de resultados) y **dRoe** (variación interanual del ROE trimestral):

     | Señal | 1 mes | 6 meses | 12 meses |
     |---|---|---|---|
     | Abr | 0,74 % (t 5,85) | 0,30 % (3,24) | 0,22 % (2,84) |
     | dRoe | 0,76 % (5,43) | 0,39 % (3,28) | 0,27 % (2,57) |

     Abr tiene alfa q significativa y casi no se correlaciona con las demás.
   - SUE, ya registrado como A2, solo es significativo a 1 mes: 0,47 % (t 3,42), frente a 0,19 % (1,65) a 6 meses y 0,11 % (1,00) a 12.
2. **El componente de calidad más débil es el margen operativo (F3, MarginScore).** El nivel de margen no se replica: Pm 0,01 % (t 0,03) y ninguna versión trimestral es significativa (art. 03). El margen bruto tampoco da spread: 0,02 % (t 0,15), según Novy-Marx (2013, art. 01, Tabla A.4).
3. **El R² de F13 no tiene evidencia directa.** La medida de continuidad que sí está documentada es la discreción de la información (ID) de Da, Gurun y Warachka (art. 16). Con ella, el momentum continuo supera al discreto en 8,01 puntos a 6 meses (t 8,54; Tabla 2A); en grandes empresas la diferencia es de 4,92 (t 3,11; Tabla 3).

También aclara dos variantes ya registradas:
- **A3:** Hou-Xue-Zhang (Apéndice A.4.18) transcribe la definición de Ball, Gerakos, Linnainmaa y Nikolaev (2016). Difiere de la de ADR-0009 en el tratamiento del I+D. ADR-0009 permite corregirla antes de la primera ejecución.
- **A4:** la prima de inversión en grandes empresas es casi nula:
  - CMA_B: 0,06 % (t 0,98), según Fama-French (art. 02, Tabla 4);
  - spread de inversión dentro de las *big*: 0,09 % (art. 03, §4.1).

**Momento:** el motor de backtest no se ha ejecutado con datos reales (ROADMAP, Fase 4: falta la cobertura de precios del 90 %). No se ha visto ningún resultado, así que todavía se pueden registrar variantes de antemano.

**Coste:** cada prueba endurece el Sharpe deflactado (Bailey y López de Prado, art. 15). Por eso este ADR añade pocas variantes y retira una.

## Decisión

### 1. Variantes nuevas sobre M6 (cada una cambia una sola cosa)

Se ejecutan en desarrollo y validación, nunca en test, igual que A1–A4.

| ID | Variante | Definición fijada de antemano | Evidencia |
|---|---|---|---|
| **A5** | Reacción a resultados (Abr) | Se añade al bloque Momentum `Abr = Σ_{d=−2}^{+1} (r_d − r_SPY,d)`. Detalles: <ul><li>Retornos diarios TR alrededor del último anuncio trimestral (8-K Item 2.02 en el histórico, Finnhub en vivo).</li><li>Día 0 = sesión del anuncio si `timing` es `bmo` o `dmh`, y la sesión siguiente si es `amc`.</li><li>Disponible desde la sesión siguiente al día +1.</li><li>N/A si el trimestre fiscal al que corresponde terminó hace más de 183 días naturales, o si el anuncio es anterior al cierre del trimestre.</li><li>Normalización: solo z_universo (como F11–F12, N5).</li><li>Pesos: `Momentum_raw = 0,45·z(F11) + 0,30·z(F12) + 0,25·z(Abr)`.</li></ul> | Chan, Jegadeesh y Lakonishok (1996); Hou-Xue-Zhang, §A.1.2 y Tabla 4; Novy-Marx (2015) |
| **A6** | Variación del ROE (dRoe) | Se añade al bloque Momentum `dRoe = Roe_q − Roe_{q−4}`. Detalles: <ul><li>Roe_q = beneficio antes de extraordinarios del trimestre / patrimonio neto del trimestre anterior.</li><li>Q4 = anual − 9 meses (DATA).</li><li>N/A si alguno de los dos patrimonios es ≤ 0, o con la misma regla de antigüedad que A5.</li><li>Normalización: solo z_universo.</li><li>Pesos: `Momentum_raw = 0,45·z(F11) + 0,30·z(F12) + 0,25·z(dRoe)`.</li></ul> | Hou-Xue-Zhang, §A.4.2 y Tabla 4 |
| **A7** | Calidad sin margen | MarginScore sale de Quality_raw y los demás pesos se reescalan en proporción: `Quality_raw = (0,35·ROICScore + 0,35·GPScore + 0,15·FCFScore) / 0,85` | Hou-Xue-Zhang (Pm, Pm^q); Novy-Marx (2013), Tabla A.4 |
| **A8** | Continuidad en lugar de R² | En Trend_raw, z(R²) se sustituye por z(ID), con orientación (−) por N2: `Trend_raw = 0,4·z(β) + 0,2·z(−ID) + 0,4·z(MAState)`. Detalles: <ul><li>`ID = sgn(PRET) · (%días negativos − %días positivos)`.</li><li>PRET = F11 y la misma ventana: sesiones t−251 a t−21, retornos TR diarios.</li><li>Los días con retorno 0 no cuentan como positivos ni negativos, pero sí en el denominador.</li></ul> | Da, Gurun y Warachka (2014), §2 y Tablas 2–3 |

**Elección de cifras:**
- **A5 y A6** usan el mismo reparto que A2 (0,45 / 0,30 / 0,25), para que sean comparables entre sí. No es un óptimo estimado.
- **A5:** el .md perdió la fórmula de Abr en la transcripción. El inicio de la ventana en d = −2 sale de Chan, Jegadeesh y Lakonishok (1996); el texto de Hou-Xue-Zhang confirma el final en d = +1. Si el original difiere, se corrige **antes** de la primera ejecución y se anota aquí.
- **A6:** el S&P 500 tiene empresas con patrimonio negativo por recompras. A6 las deja en N/A y se aplica N8 (el bloque se renormaliza si tiene ≥ 60 % del peso). Las alternativas (dRoa, o patrimonio en valor absoluto) serían otra prueba y no se registran.

### 2. Corrección de A3 (ADR-0009), antes de la primera ejecución

ADR-0009 dejó la definición de A3 «pendiente de leer el artículo completo». El artículo de Ball et al. no está en la carpeta. La definición se toma de su replicación en Hou-Xue-Zhang (Apéndice A.4.18), y la corrección se limita a lo que esta establece sin ambigüedad:

`COP = Ventas − coste de ventas − gastos generales (SG&A) − Δcuentas a cobrar − Δexistencias − Δgastos anticipados + Δingresos diferidos + Δproveedores + Δgastos devengados`

con variaciones anuales del balance (TTM frente a 4 trimestres antes).

| Aspecto | ADR-0009 | Corrección |
|---|---|---|
| Base de beneficio | «Beneficio operativo» (EBIT, neto de I+D) | Ventas − coste de ventas − SG&A: **el I+D no se resta**. Si la empresa incluye el I+D dentro del SG&A, se suma de vuelta |
| Denominador | AvgAssets | **AvgAssets, sin cambios**: convención de A-1.0 (§2.3), entre el activo actual de Cop y el retrasado de Cla. Ambos funcionan en el artículo (t 3,44 y 3,02) |
| Variación que falta | Sin especificar | **Pregunta abierta 1** |

Si no hay SG&A, A3 es N/A para esa empresa (N8).

**Ajuste por cobertura de datos (2026-11-19, antes de cualquier ejecución).** El sondeo de EDGAR (60 empresas al azar del universo) encontró `SellingGeneralAndAdministrativeExpense` solo en 31 de 60: con la fórmula anterior, A3 sería N/A para casi la mitad del universo. Se calcula entonces la misma magnitud con las piezas que sí están:

`base = EBIT + amortizaciones + I+D (0 si no se informa)`

Es la construcción de Compustat de la fuente: en Compustat, el coste de ventas y el SG&A excluyen la amortización, y el SG&A incluye el I+D. La diferencia con la fórmula de partida está en otros gastos operativos que la empresa presente aparte (deterioros, reestructuración), que aquí restan. A3 es N/A sin EBIT o sin amortizaciones.

### 3. Retirada de A4 (ADR-0009)

A4 (crecimiento de activos) se retira **sin ejecutarse**. La evidencia de los artículos leídos dice que su prima en grandes empresas es casi nula (ver Contexto). Retirarla antes de ver resultados no es sobreajuste y ahorra dos pruebas en el Sharpe deflactado.

### 4. Regla de adopción

Es la misma que en ADR-0009, sin cambios:
- Una variante solo se propone para adoptar, en un ADR nuevo, si mejora el Sharpe neto **en desarrollo y en validación** y no empeora el drawdown máximo frente a M6.
- El Sharpe deflactado de la estrategia resultante, con **todas** las pruebas de `backtest_trials`, debe seguir ≥ 0,90.
- Si varias pasan, solo se combinan las que hayan pasado por separado, y la combinación cuenta como una prueba más.
- Si A2, A5 y A6 pasan a la vez, la combinación de momentum de beneficios se define en ese ADR, nunca en este.

### 5. Listón para indicadores futuros (proceso, no estrategia)

Una medida nueva solo se registra como variante si cumple estas tres condiciones:
1. Tiene **t ≥ 3** en la literatura con cortes NYSE y ponderación por capitalización, o una replicación equivalente (Harvey-Liu-Zhu, art. 12; Hou-Xue-Zhang).
2. Su efecto se puede calcular point-in-time con las fuentes de DATA.
3. Su ADR declara de antemano que el efecto esperado en vivo es **como máximo la mitad** del publicado. McLean y Pontiff (art. 13) miden una caída media del 58 % tras la publicación, mayor en empresas grandes y líquidas.

## Lo que no se registra (y por qué)

| Idea | Motivo |
|---|---|
| Ventas **oportunistas** de directivos como veto | Evidencia: en grandes empresas rinden −0,55 %/mes (t −3,44; art. 11, Tabla IX); las ventas rutinarias no informan. Motivos para no registrarla:<ul><li>ADR-0009 la dejó fuera de A-1.x.</li><li>Clasificar a un directivo exige 3 años de Form 4 previos, y el XML estructurado de EDGAR solo existe desde ~2003. Hay que verificar en la documentación de la SEC (regla 9) la fecha exacta y la cobertura dentro del periodo de desarrollo.</li></ul>Candidata a un ADR posterior, después de medirla en el IC en vivo |
| MAX / *lottery* | No se replica (art. 03). En el art. 10 el decil alto son empresas pequeñas y perdedoras (momentum previo −11,7 %), no ganadores grandes. Sigue como contexto |
| Máximo de 52 semanas | Débil: 0,57 % (t 2,02) a 6 meses y no significativo a 1 y 12 (art. 03) |
| ROIC y Piotroski trimestrales (en lugar de la media de 5 FY y del F-score anual) | Las versiones anuales no se replican (Rna t 0,63; F t 1,06) y las trimestrales sí. No se registran para limitar el número de pruebas, y el F-score anual se usa sobre todo como filtro (G5). Queda anotado para A-1.1 si el diagnóstico de factores (VALIDATION §4) muestra un IC bajo en Calidad o Seguridad |
| Peso dinámico del momentum según el estado del mercado (Daniel y Moskowitz, art. 07) | El *crash* está sobre todo en la pata corta (perdedores), que A-1.0 no usa. Sus parámetros se estiman con la muestra completa. Solo como diagnóstico (Consecuencias) |
| Más peso de Valoración | Lo cubre M6-eq (ADR-0013). La correlación −0,65 entre valor y momentum (art. 05) se medirá en el diagnóstico antes de proponer nada |
| Ablación del setup de retroceso | Ya registrada: M3 frente a M4 frente a M5 (ADR-0013). Sullivan-Timmermann-White (art. 09) refuerza la regla de VALIDATION §5 de eliminar un componente opcional si no aporta |

## Alternativas consideradas

- **Adoptar ya Abr, dRoe y la retirada del margen sin backtest:** se rechaza. Rompe la regla 1 y la evidencia viene de carteras largo-corto con cientos de valores, no de 12 posiciones solo compradas.
- **Registrar todas las ideas de los 16 artículos:** se rechaza. Unas 10 variantes más supondrían 20 pruebas, y el umbral del Sharpe deflactado se volvería inalcanzable con 5 años de desarrollo.
- **Mantener A4:** posible, pero gasta dos pruebas en una prima que la literatura sitúa casi en cero en grandes empresas.
- **Meter A5 y A6 en el bloque Calidad y normalizarlos por sector:** se rechaza. Son señales de sorpresa de beneficios, que se interpretan como momentum (Novy-Marx 2015), y N5 normaliza el momentum solo frente al universo.

## Consecuencias

**Pruebas**
- La ablación pasa de 8 a 14 variantes sobre M6 (A1, A2, A3 corregida, A5, A6, A7, A8).
- Pruebas registradas de antemano: 16 (ADR-0013) + 14 (A1–A3 y A5–A8 en desarrollo y validación) = **30**, más la robustez de VALIDATION §6.

**Datos**
- **A5:** solo necesita precios TR diarios, SPY y las fechas y horas de resultados, que ya están (ROADMAP Fase 4: 8-K Item 2.02 desde 2012, 99–100 % de cobertura).
- **A6:** necesita el beneficio trimestral antes de extraordinarios y el patrimonio neto. Hay que confirmar su cobertura en los golden tests antes del backtest, igual que A2.
- **A3 corregida:** necesita SG&A y, si existe, I+D. Hay que confirmar las etiquetas XBRL con `radar probe` (regla 9).
- **A8:** solo necesita precios.

**Código**
- Cada variante necesita un gancho en `radar.backtest.models` cuyo valor por defecto deje la ejecución en vivo igual (como ADR-0013), y tests con el ID de la variante.

**Diagnóstico** (VALIDATION §4, sin efecto en señales; anotar en ROADMAP «Notas para fases futuras»):
- correlación de Z_V con Z_M en el universo elegible;
- correlación de ID con R²;
- rendimiento de M6 condicionado al estado de Daniel y Moskowitz: retorno del mercado a 24 meses < 0, y su interacción con la varianza a 126 sesiones;
- rotación unilateral mensual de cada prueba, para aplicar la regla de coste de Novy-Marx y Velikov (art. 14).

**Expectativa honesta:** en el S&P 500, solo comprado y con 12 posiciones, las mejoras esperables son pequeñas. Las cifras de los artículos son largo-corto y sobre todo previas a 2014. Por eso se espera, como mucho, la mitad del efecto publicado.

## Detalles operativos fijados al implementar (2026-11-19, antes de cualquier ejecución)

- **A5:** el 8-K de resultados no informa del trimestre fiscal, así que la antigüedad (≤ 183 días) se mide desde la fecha del anuncio. Si la ventana del último anuncio aún no ha cerrado en `t` (día +1 > `t`), se usa el anuncio anterior. Con hora `unknown`, el día 0 es la sesión del anuncio. El mercado es SPY con retorno total.
- **A6:** el beneficio y el patrimonio trimestrales se conocen desde la sesión siguiente a la aceptación del 10-Q o 10-K (DATA §4), que llega semanas después del anuncio. Es más tarde que en el artículo, que usa la fecha del anuncio: la variante es conservadora. El cuarto trimestre se deriva como anual − 9 meses (DATA §5.2).
- **A1:** los factores son los diarios de EE. UU. de la biblioteca de French (`radar ingest factors`), compuestos a meses naturales. El mes `t−1` es el último mes natural completo antes de `t`. La biblioteca publica con ~1 mes de retraso; en el backtest se usan los factores del mes completo, que son rentabilidades de mercado realizadas, no datos de la empresa.
- **A8:** ventana de F11 (sesiones `t−252` a `t−21`, retornos TR diarios).
- **Implementación:** `radar.features.literature` (funciones puras), `Variant.literature` en `compute_week` y `compute_scores`, modelos `M6-A1` … `M6-A8` en `radar.backtest.models`, tests en `tests/test_literature_variants.py`. Con el valor por defecto, la ejecución en vivo no cambia: los tests anteriores pasan sin cambios.

## Preguntas abiertas (resueltas por el mantenedor el 2026-11-19)

1. **A3, componentes del balance que faltan.** Ball et al. (vía Hou-Xue-Zhang) fijan en cero las variaciones que no se informan (gastos anticipados, ingresos diferidos…). STRATEGY §2.3 dice «ningún dato se imputa».
   - **Decidido: opción a.** Tomar como 0 las variaciones que faltan **solo** en A3, como hace la fuente, y declararlo como excepción de esta variante.
   - Descartada, opción b: A3 es N/A si falta cualquier componente. Es más estricta, pero dejaría a muchas empresas sin dato, porque pocas informan de todos.
2. **Regla de suspensión por IC (STRATEGY §11).** No forma parte de este registro; cambiarla exige A-1.1. El problema: «IC medio a 13 semanas ≤ 0 durante 26 semanas seguidas» se calcula con ventanas solapadas, y 26 semanas equivalen a unas 2 observaciones independientes, así que la regla tiene muy poca potencia y mucho ruido.
   - Descartada, opción a: mantenerla.
   - **Decidido: opción b**, sustituirla por un IC medio sobre 52 semanas con su t de Newey-West (12 retardos), que es como VALIDATION §4 mide el IC. El umbral de suspensión se fijaría en ese ADR a partir de la distribución del IC en desarrollo, nunca después de ver el test. Como cambia STRATEGY §11, se hará en su propio ADR con versión A-1.1 cuando exista el diagnóstico de factores de desarrollo; queda anotado en ROADMAP.

## Evidencia

Pendiente: es un registro previo. La evidencia llegará con el informe del backtest de la Fase 4. Las cifras de este ADR salen de los artículos de [`docs/literatura/radar/`](../literatura/radar/INDICE.md) (tablas citadas en cada fila). Varios son documentos de trabajo; las cifras pueden diferir ligeramente de la versión publicada.
