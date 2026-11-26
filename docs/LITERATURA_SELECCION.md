# Literatura sobre cómo elegir acciones, frente a las reglas del radar

*2026-11-14; cifras contrastadas con los originales el mismo día (§7). Revisión de literatura académica y profesional sobre selección de acciones (calidad, valoración, momentum, tendencia, entrada técnica), contrastada regla a regla con la Estrategia A-1.0. **No cambia nada**: la estrategia no se toca (regla 1). Lo que aquí se propone son **candidatos a ablación** para el backtest de la Fase 4, que solo podrían entrar por ADR y con el protocolo de `VALIDATION.md`.*

---

## 0. En cinco líneas

1. **La mayoría de lo que usa el radar está respaldado**: calidad, rentabilidad, valoración por múltiplos de empresa (EBIT/EV), momentum 12-1 sin neutralizar por sector y filtros forenses conservadores.
2. **Lo más débil es el momento de entrada** (retroceso a la SMA50 con RSI enfriado, P1–P3): no hay evidencia académica directa de que comprar retrocesos mejore a comprar el momentum sin más, y en acciones grandes y líquidas el último mes tiende a **continuar**, no a revertir. P4 (volumen bajando) sí tiene apoyo.
3. **Hay cuatro mejoras con evidencia** que el radar no usa: **momentum residual** y **sorpresa de resultados (SUE)**, las más sólidas; **rentabilidad operativa en caja** y **crecimiento de activos**, con un matiz: en la revisión de Jensen, Kelly y Pedersen, los temas «rentabilidad» e «inversión» apenas añaden una vez incluidos los demás.
4. **Dos señales de contexto** con buena evidencia: compras **oportunistas** de directivos y **posiciones cortas**. Una de riesgo: las acciones «lotería» (**MAX**).
5. Cada variante que se pruebe cuenta en el Sharpe deflactado: hay que **elegir pocas y registrarlas antes** de ejecutar (≤ 4), no probarlo todo.

---

## 1. ¿Se sostiene la literatura de factores?

| Hallazgo | Fuente | Qué significa para el radar |
|---|---|---|
| 153 factores en 93 países. En EE. UU. replica el **84,9 %** (modelo bayesiano); 10 de 13 temas superan el 75 %, y las excepciones son **estacionalidad, apalancamiento y tamaño**. En la cartera tangente, 10 temas tienen peso significativo; los tres desplazados son **rentabilidad, inversión y tamaño** | Jensen, Kelly y Pedersen, *Is There a Replication Crisis in Finance?* (NBER w28432; JF 2023) | Los bloques del radar son de temas que replican. Pero rentabilidad e inversión aportan poco **además** de calidad, valor y momentum: A3 y A4 deben demostrar que suman |
| Con aprendizaje automático, todos los métodos coinciden: lo más informativo son las **tendencias de precio** (momentum, momentum de industria, reversión a corto, cambio de momentum, **máxima subida reciente**), después la **liquidez** y la **volatilidad** | Gu, Kelly y Xiu, *Empirical Asset Pricing via Machine Learning* (NBER w25398; RFS 2020) | Respalda el 45 % de peso en momentum y tendencia, y que la máxima subida reciente (MAX, A5) es informativa |
| Las anomalías rinden menos fuera de su muestra original y tras publicarse | Linnainmaa y Roberts; McLean y Pontiff (ya en PROPUESTA_MEJORAS_2) | Expectativas prudentes; periodo de test intacto |

---

## 2. Regla a regla

### 2.1 Elegibilidad (G1–G7)

| Regla | Evidencia | Valoración |
|---|---|---|
| G3 rentable y con caja; G4 deuda acotada | Calidad y bajo apalancamiento predicen rentabilidad (Asness, Frazzini y Pedersen, QMJ) | **Respaldada**. El apalancamiento como factor de rentabilidad no replica, pero aquí es un filtro de riesgo, no una apuesta |
| G5 Piotroski ≥ 4 | Fuera de EE. UU. (2000–2018), las de F-score alta baten a las de F-score baja en ~10 % al año y **mantiene su poder en todos los tamaños** (Walkshäusl 2020). Los estudios de fórmulas en EE. UU. dan rentabilidades menores que el original, sobre todo por excluir microcaps | **Respaldada** como filtro suave (solo excluye 0–3) |
| G6 dilución ≤ 5 % anual | Emisión neta de acciones: tema «inversión/financiación» que replica | **Respaldada** |
| G7 Beneish + devengos (dos alarmas) | No hay estudios fuera de muestra del M-score como predictor de rentabilidad; los devengos quedan **absorbidos** por la rentabilidad en caja (§2.2) | **Bien planteada**: conservadora, exige dos alarmas. Candidata a revisar si entra la rentabilidad en caja |

### 2.2 Calidad (F1–F4)

| Regla | Evidencia | Valoración |
|---|---|---|
| F2 rentabilidad bruta (Novy-Marx) | Funciona fuera de muestra, algo más débil que en el original | **Respaldada** |
| F1 ROIC, F3 margen, F4 calidad del FCF | Rentabilidad y estabilidad: temas que replican | **Respaldadas** |
| *(falta)* **Rentabilidad operativa en caja** | La rentabilidad operativa **en caja** predice mejor que las medidas de rentabilidad que incluyen devengos, y **absorbe** el efecto de los devengos | **Candidato (A3)**: sustituir o complementar F2/F9 por rentabilidad operativa en caja. Se calcula con los fundamentales que ya hay |

Fuente: Ball, Gerakos, Linnainmaa y Nikolaev, *Accruals, Cash Flows, and Operating Profitability* (JFE 2016).

### 2.3 Valoración (F5–F7)

| Regla | Evidencia | Valoración |
|---|---|---|
| F6 EBIT/EV | Las empresas con **múltiplo de empresa** bajo (EV/EBITDA en el original) rinden más: prima de 5,28 % al año en EE. UU. 1963–2009. Las comparaciones profesionales sitúan los múltiplos de empresa por delante de P/E y valor contable | **Respaldada**. El original usa EBITDA; EBIT es una variante cercana |
| F5 FCF/EV, F7 retribución neta | Retribución al accionista y emisión neta: temas que replican | **Respaldadas** |

Fuentes: Loughran y Wellman (JFQA 2011, resumen verificado); Gray y Vogel, *Analyzing Valuation Measures* (JPM 2012; no verificado, enlace bloqueado).

### 2.4 Seguridad (F8–F10) y lo que falta

| Regla | Evidencia | Valoración |
|---|---|---|
| F8, F9, F10 | Ver G5, G7 y §2.2 | Bien, con F9 posiblemente redundante frente a la rentabilidad en caja |
| *(falta)* **Crecimiento de activos** (inversión) | El crecimiento anual de activos predice con fuerza rentabilidades anormales, **también en grandes empresas** (borradores: ~20 % al año entre deciles extremos). Pero el tema «inversión» queda desplazado en la cartera tangente de Jensen, Kelly y Pedersen, y parte se explica por la financiación externa (que G6 ya filtra) | **Candidato (A4)**, el más dudoso de los cuatro: crecimiento anual de activos totales, orientación (−), dentro de Seguridad o Valoración |
| *(falta)* **Bajo riesgo** | Betting against beta: Sharpe de 0,78 en 1926–2012 (verificado). Crítica de Novy-Marx y Velikov (2022): su construcción pesa mucho las pequeñas (no verificado en el original) | En una cartera solo larga de grandes empresas, mejor como **penalización de acciones «lotería»** (§2.6) que como bloque |

Fuentes: Cooper, Gulen y Schill (JF 2008); Lipson, Mortal y Schill (JFQA); Frazzini y Pedersen (JFE 2014).

### 2.5 Momentum y tendencia (F11–F14, C3, C4)

| Regla | Evidencia | Valoración |
|---|---|---|
| F11 12-1, F12 6-1 | El momentum es de los factores más robustos | **Respaldado** |
| N5: momentum **sin** neutralizar por sector | Buena parte del momentum individual es momentum de industria. Ehsani, Harvey y Li (FAJ 2023): «el inversor solo largo debería, de media, evitar» neutralizar sectores; la mayor pérdida, en factores solo largos de grandes empresas, y el momentum empeora con la neutralidad | **Respaldada**: la decisión de STRATEGY es la correcta |
| F13 R² de la tendencia | El momentum que llega en **pequeños pasos continuos** («la rana en la olla») persiste mucho más (5,9 % frente a −2,1 %) que el que llega a saltos | **Respaldada**: el R² mide justo esa suavidad. Candidato: medida directa de «discreción de la información» |
| *(falta)* **Momentum residual** | Ordenar por la rentabilidad **propia** de la empresa (residuo frente a Fama-French) da beneficios ajustados por riesgo «de alrededor del doble» que el momentum normal (verificado en el resumen). Estudios posteriores: mitad de volatilidad y casi sin el *crash* de los años 30, algo más débil desde 2000 | **Candidato fuerte (A1)**: momentum residual 12-1 en lugar de, o junto a, F11. Los factores de French ya están en la base de datos |
| *(falta)* **Cercanía al máximo de 52 semanas** | «Domina y mejora» la capacidad de predicción de la rentabilidad pasada, individual y de industria, y sus previsiones **no revierten** a largo plazo | Candidato menor: desempate o parte de Tendencia |
| C4 medias en tendencia | Las reglas de medias móviles en acciones **individuales** apenas son rentables tras costes | **Como filtro de riesgo, bien**; no esperar que aporte rentabilidad por sí mismo |

Fuentes: Blitz, Huij y Martens (JEF 2011); Blitz, Hanauer y Vidojevic (2017); Da, Gurun y Warachka (RFS 2014); George y Hwang (JF 2004); Moskowitz y Grinblatt (JF 1999); Ehsani, Harvey y Li; Brock, Lakonishok y LeBaron (1992) y réplicas.

### 2.6 Entrada (P1–P4) y vetos

| Regla | Evidencia | Valoración |
|---|---|---|
| P1–P3: retroceso a la SMA50, venía extendida, RSI 35–50 | **No he encontrado estudios académicos** que muestren que comprar retrocesos de acciones con momentum mejore el resultado. Las acciones de **mucha rotación** muestran **momentum a corto** (el último mes continúa) y las de **poca rotación**, reversión; el efecto es más fuerte en las más grandes y líquidas y sobrevive a los costes | **La parte más débil de la estrategia**. Puede reducir el riesgo de entrada, pero también dejar fuera a las mejores (las que no retroceden). Por eso la ablación M3 → M4 de VALIDATION es **la prueba más importante** |
| P4: retroceso con volumen bajando | Las de poca rotación son las que revierten tras un mes malo. Además, las de rotación alta tienen rasgos «glamour» y rinden menos, y las ganadoras con mucho volumen revierten antes | **Respaldada**: es justo la condición que la literatura señala |
| V1: no entrar antes de resultados | Una parte importante del momentum se concentra **en** los resultados | Reduce riesgo, pero puede costar rentabilidad. Medirlo con las sombras (R3) |
| *(falta)* **Acciones «lotería» (MAX)** | Entre el decil de menor y el de mayor subida diaria máxima del último mes, la diferencia de rentabilidad supera el 1 % al mes. Trabajos posteriores lo atribuyen en parte a sobrerreacción y lo ven diluirse si el salto fue por resultados (no verificados en el original) | **Candidato (A5)**: veto o penalización si el mayor día del último mes es extremo y no fue por resultados |

Fuentes: Medhat y Schmeling, *Short-term Momentum* (RFS 2022); Lee y Swaminathan, *Price Momentum and Trading Volume* (JF 2000); Bali, Cakici y Whitelaw, *Maxing Out* (JFE 2011); Gorman et al. (2021).

### 2.7 Señales de resultados y de quién compra o vende

| Señal | Evidencia | Uso propuesto |
|---|---|---|
| **Sorpresa de resultados (SUE)** y revisiones de analistas | Rentabilidad pasada y sorpresa de resultados predicen cada una por su lado una deriva posterior, y no la explican el riesgo de mercado, el tamaño ni el valor. Controlar por sorpresas de resultados **reduce mucho** el rendimiento del momentum de precio (Novy-Marx) | **Candidato fuerte (A2)**: SUE trimestral (paseo aleatorio estacional) desde los fundamentales de EDGAR. Las revisiones de analistas no tienen fuente gratuita fiable |
| **Operaciones oportunistas de directivos** | Una cartera larga-corta que sigue solo a los directivos **oportunistas** (compran largo, venden corto) rinde 82 pb al mes (9,8 % anual, t = 2,15); la de los **rutinarios** (operan el mismo mes del año al menos tres años seguidos), nada | **Contexto en la ficha**: distinguir oportunistas de rutinarias (ya se leen las de Finnhub) |
| **Posiciones cortas** | El interés corto agregado predice el mercado; a nivel de acción, mucho corto = señal negativa | Contexto (R8, FINRA quincenal) |

Fuentes: Chan, Jegadeesh y Lakonishok (JF 1996; FAJ 1999); Novy-Marx, *Fundamentally, Momentum Is Fundamental Momentum*; Cohen, Malloy y Pomorski, *Decoding Inside Information* (JF 2012); Rapach, Ringgenberg y Zhou (JFE 2016).

---

## 3. Propuesta: qué probar en el backtest (Fase 4)

Todas son **ablaciones registradas de antemano**, sobre desarrollo y validación, nunca sobre el test. Cada una añade pruebas a `backtest_trials`, lo que sube el listón del Sharpe deflactado (A5): por eso son pocas y se fijan antes.

| ID | Cambio | Evidencia | Datos | Prioridad |
|---|---|---|---|---|
| **A1** | Momentum residual 12-1 (residuo de FF3 con 36 meses) en lugar de F11 | Fuerte, varios mercados | Precios + `factors_daily` (ya están) | 1 |
| **A2** | SUE como tercer componente del bloque Momentum | Fuerte | Fundamentales trimestrales EDGAR (ya están) | 2 |
| **A3** | Rentabilidad operativa en caja en lugar de F2 y F9 | Buena; debe demostrar que suma sobre Calidad | Fundamentales (ya están) | 3 |
| **A4** | Crecimiento de activos (−) en Seguridad | Buena, también en grandes; la más dudosa (JKP) | Fundamentales (ya están) | 4 |
| A5 | Veto MAX (mayor día del último mes > P95 del universo, salvo resultados) | Media | Precios + calendario | Si sobra presupuesto de pruebas |
| — | M3 frente a M4 (con y sin retroceso): **ya está** en VALIDATION §5 | — | — | La literatura la convierte en la prueba clave |

**Reglas para no autoengañarse:**
- Registrar A1–A4 en un **ADR antes** de ejecutar nada; las demás ideas, a «Notas para fases futuras».
- Una variante solo se adopta si mejora el Sharpe neto **en desarrollo y en validación** y no empeora el drawdown (mismo criterio que VALIDATION §5).
- El Sharpe deflactado con **todas** las pruebas debe seguir por encima de 0,90.

## 4. Lo que se puede hacer ya, sin tocar la estrategia

- **Contexto en la ficha** (informativo, nunca regla): momentum residual, cercanía al máximo de 52 semanas, SUE del último trimestre, si el directivo que compra es oportunista, día máximo del último mes.
- **Diagnóstico de IC en vivo** (ya existe en Rendimiento) ampliado a estas medidas, para ver si ordenan bien antes del backtest.

## 5. Lo que no se propone

- **Más indicadores técnicos** (MACD, Bollinger, osciladores): la evidencia en acciones individuales tras costes es pobre.
- **Tamaño, estacionalidad o apalancamiento como factores**: no replican.
- **Neutralizar el momentum por sector**: perjudica a una cartera solo larga.
- **Optimizar pesos** de los bloques: VALIDATION solo compara con pesos iguales, y debe seguir así.

## 6. Fuentes

- Jensen, Kelly y Pedersen (2023), *Is There a Replication Crisis in Finance?* — [Alpha Architect](https://alphaarchitect.com/is-there-a-replication-crisis-in-finance/), [NBER w28432](https://nber.org/system/files/working_papers/w28432/w28432.pdf)
- Gu, Kelly y Xiu (2020), *Empirical Asset Pricing via Machine Learning* — [NBER w25398](https://www.nber.org/papers/w25398.pdf)
- Blitz, Huij y Martens (2011), *Residual Momentum* — [RePEc](https://econpapers.repec.org/RePEc:eee:empfin:v:18:y:2011:i:3:p:506-521); [CXO Advisory](https://www.cxoadvisory.com/momentum-investing/idiosyncratic-pure-or-residual-momentum-as-a-stock-return-predictor); [Swedroe, Alpha Architect](https://alphaarchitect.com/swedroe-spotlight-enhancing-momentum-strategies-via-idiosyncratic-momentum/)
- Da, Gurun y Warachka (2014), *Frog in the Pan* — [RePEc](https://ideas.repec.org/a/oup/rfinst/v27y2014i7p2171-2218..html); [Alpha Architect 2022](https://alphaarchitect.com/2022/02/what-explains-the-momentum-factor-frog-in-the-pan-is-still-the-king/)
- George y Hwang (2004), *The 52-Week High and Momentum Investing* — [PDF](https://www.bauer.uh.edu/tgeorge/papers/gh5-paper.pdf); [Quantpedia](https://quantpedia.com/Screener/Details/88)
- Moskowitz y Grinblatt (1999), *Do Industries Explain Momentum?* — [RePEc](https://econpapers.repec.org/RePEc:bla:jfinan:v:54:y:1999:i:4:p:1249-1290); Ehsani, Harvey y Li, *Is Sector Neutrality in Factor Investing a Mistake?* — [PDF](https://people.duke.edu/~charvey/Research/Published_Papers/P165_Is_sector_neutrality.pdf)
- Ball, Gerakos, Linnainmaa y Nikolaev (2016), *Accruals, Cash Flows, and Operating Profitability* — [PDF](https://faculty.tuck.dartmouth.edu/images/uploads/faculty/joseph-gerakos/Ball,_Gerakos,_Linnainmaa,_et_al._2016.pdf)
- Cooper, Gulen y Schill (2008), *Asset Growth and the Cross-Section of Stock Returns* — [Alpha Architect](https://alphaarchitect.com/the-asset-growth-effect-in-stock-returns/); Lipson, Mortal y Schill — [JFQA](https://resolve.cambridge.org/core/journals/journal-of-financial-and-quantitative-analysis/article/on-the-scope-and-drivers-of-the-asset-growth-effect/B8CFCF68A82E273E979221EF26A77096)
- Loughran y Wellman (2011) y Gray y Vogel (2012), múltiplos de empresa — [Alpha Architect](https://alphaarchitect.com/digging-into-the-enterprise-multiple-value-factor/); [Gray y Vogel, PDF](https://alphaarchitect.com/wp-content/uploads/2022/11/AAJPMFall12AnalyzingValuationMeasures.pdf); [JOIM](https://joim.com/the-dirty-dozen-of-valuation-ratios-is-one-better-than-another)
- Piotroski fuera de muestra — [Quantpedia](https://quantpedia.com/out-of-sample-test-of-formula-investing-strategies/); [Walkshäusl 2020](https://epub.uni-regensburg.de/44019/1/Walksh%C3%A4usl2020_Article_PiotroskiSFSCOREInternationalE.pdf)
- Frazzini y Pedersen (2014), *Betting Against Beta* — [PDF](https://www.johnhcochrane.com/s/BettingAgainstBeta.pdf); [Alpha Architect](https://alphaarchitect.com/betting-against-beta-new-insights/)
- Bali, Cakici y Whitelaw (2011), *Maxing Out* — [RePEc](https://econpapers.repec.org/RePEc:eee:jfinec:v:99:y:2011:i:2:p:427-446); Gorman et al. (2021) — [PDF](https://cfr.ivo-welch.info/published/papers/gorman2021could.pdf)
- Medhat y Schmeling (2022), *Short-term Momentum* — [RePEc](https://econpapers.repec.org/RePEc:oup:rfinst:v:35:y:2022:i:3:p:1480-1526.); [Alpha Architect](https://alphaarchitect.com/short-term-momentum/)
- Lee y Swaminathan (2000), *Price Momentum and Trading Volume* — [RePEc](https://ideas.repec.org/a/bla/jfinan/v55y2000i5p2017-2069.html)
- Brock, Lakonishok y LeBaron (1992) y Han, Yang y Zhou (2013) — [JFQA](https://resolve.cambridge.org/core/journals/journal-of-financial-and-quantitative-analysis/article/new-anomaly-the-crosssectional-profitability-of-technical-analysis/B9E41049F2E55B4F274D46E72ECA8E29)
- Chan, Jegadeesh y Lakonishok (1996, 1999) — [CFA Institute](https://rpc.cfainstitute.org/research/financial-analysts-journal/1999/the-profitability-of-momentum-strategies); Novy-Marx — [Alpha Architect](https://alphaarchitect.com/2016/01/is-price-momentum-a-brother-from-another-mother/)
- Cohen, Malloy y Pomorski (2012), *Decoding Inside Information* — [NBER](https://www.nber.org/papers/w16454.pdf)
- Rapach, Ringgenberg y Zhou (2016), *Short Interest and Aggregate Stock Returns* — [RePEc](https://econpapers.repec.org/RePEc:eee:jfinec:v:121:y:2016:i:1:p:46-65)

*Las cifras se contrastaron con los originales (§7); lo que no se pudo verificar está marcado.*

## 7. Contraste con los originales (2026-11-14)

| Afirmación | Fuente leída | Estado |
|---|---|---|
| 84,9 % de réplica en EE. UU.; 153 factores, 93 países; excepciones estacionalidad, apalancamiento y tamaño; rentabilidad, inversión y tamaño desplazados en la tangente | PDF completo, NBER w28432 | **Confirmado** |
| Predictores dominantes: tendencias de precio, liquidez, volatilidad; mom1m, mom12m, chmom, indmom, maxret, mom36m entre los principales | PDF completo, NBER w25398 | **Confirmado** |
| Momentum residual: beneficios ajustados por riesgo de alrededor del doble | Resumen (EconPapers) | **Confirmado**; el método exacto del residuo, pendiente |
| «Rana en la olla»: 5,94 % frente a −2,07 % | Resumen (IDEAS) | **Confirmado**; la fórmula de la discreción, pendiente |
| 52 semanas: domina la rentabilidad pasada y no revierte | Resumen (SSRN y copias) | **Confirmado** |
| Momentum a corto en alta rotación, reversión en baja; más fuerte en grandes; sobrevive a costes | Resumen (EconPapers) | **Confirmado** |
| Volumen y momentum: rotación alta = rasgos glamour y menos rentabilidad; ganadoras con mucho volumen revierten antes | PDF completo | **Confirmado** |
| Rentabilidad en caja: supera a las medidas con devengos y absorbe los devengos | Resumen (IDEAS) | **Confirmado**. «Hasta 10 años vista»: **retirado**, no está en el resumen |
| Crecimiento de activos: fuerte, también en grandes | Resumen (Wiley) | **Confirmado**. «20 % al año»: solo en borradores de SSRN |
| Múltiplo de empresa: prima de 5,28 % al año (EV/EBITDA) | Resumen (SSRN y EconPapers) | **Confirmado**. Gray y Vogel (17,66 %): **no verificado** (enlace bloqueado) |
| MAX: diferencia > 1 % al mes | Resumen (EconPapers) | **Confirmado**; «1,03 % ponderado por valor» **corregido** a «> 1 %» |
| Piotroski más débil en grandes empresas | PDF completo, Walkshäusl (2020) | **Corregido**: mantiene su poder en todos los tamaños (~10 % al año, fuera de EE. UU.) |
| Directivos oportunistas: 82 pb al mes; rutinario = mismo mes, ≥ 3 años | PDF completo, NBER w16454 | **Confirmado** (cartera larga-corta, t = 2,15) |
| Momentum y sorpresas de resultados | Resúmenes (NBER 5375 y w20984) | **Confirmado**. «9,7 puntos al año con revisiones» (FAJ 1999): **retirado**, solo para socios |
| Neutralidad sectorial perjudica al inversor solo largo | PDF completo, FAJ 2023 | **Confirmado**, también para momentum |
| BAB: Sharpe 0,78 | PDF completo | **Confirmado**. Crítica de Novy-Marx y Velikov: no verificada |

Fuentes adicionales usadas en el contraste: [NBER w28432](https://www.nber.org/papers/w28432), [NBER w25398](https://www.nber.org/papers/w25398), [Ball et al. en IDEAS](https://ideas.repec.org/a/eee/jfinec/v121y2016i1p28-45.html), [Cooper et al. en Wiley](https://onlinelibrary.wiley.com/doi/abs/10.1111/j.1540-6261.2008.01370.x), [George y Hwang en SSRN](https://papers.ssrn.com/sol3/papers.cfm?abstract_id=1104491), [Loughran y Wellman en EconPapers](https://econpapers.repec.org/RePEc:cup:jfinqa:v:46:y:2012:i:06:p:1629-1650_00), [Medhat y Schmeling en EconPapers](https://econpapers.repec.org/RePEc:oup:rfinst:v:35:y:2022:i:3:p:1480-1526.), [Bali et al. en EconPapers](https://econpapers.repec.org/RePEc:nbr:nberwo:14804), [Novy-Marx, NBER w20984](https://www.nber.org/papers/w20984), [Chan et al., NBER 5375](https://econpapers.repec.org/RePEc:nbr:nberwo:5375), [Walkshäusl 2020](https://epub.uni-regensburg.de/44019/).
