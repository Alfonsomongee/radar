# Literatura científica para revisar el radar (Estrategia A-1.0)

Reunida el 2026-11-18. **Solo para leer y contrastar: no cambia ninguna regla** (STRATEGY §0.6 exige ADR para cualquier cambio).
La columna «Regla» indica qué parte de `docs/STRATEGY.md` toca cada artículo.

Aviso: varios PDF son **borradores o documentos de trabajo** (NBER, SSRN), no la versión publicada; las cifras pueden diferir ligeramente. Está indicado en cada caso.

---

## A. Descargados (16) — carpeta `pdf/`

| Nº | Archivo | Qué responde | Regla |
|---|---|---|---|
| 01 | `01_novy-marx-2013_gross-profitability-premium.pdf` (versión de jun. 2012) | La rentabilidad bruta sobre activos predice rendimientos casi tanto como el valor | F2 (GP/A), pesos de calidad |
| 02 | `02_fama-french-2015_five-factor-model_borrador-2013.pdf` (borrador nov. 2013) | Rentabilidad e inversión como factores; valor queda casi redundante | F1–F4, F5–F7, bloques de calidad/valor |
| 03 | `03_hou-xue-zhang_replicating-anomalies_NBER-w23394.pdf` | Cuántas «anomalías» se replican de verdad con controles estrictos | Toda la capa 2; riesgo de sobreajuste |
| 04 | `04_jegadeesh-titman-1993_returns-buying-winners-selling-losers.pdf` | Origen del momentum de 3 a 12 meses | F11, F12 |
| 05 | `05_asness-moskowitz-pedersen-2013_value-and-momentum-everywhere.pdf` | Valor y momentum, correlación negativa entre ambos, combinar | Pesos 55 / 45, F5–F7 con F11–F12 |
| 06 | `06_novy-marx-2015_fundamentally-momentum-is-fundamental-momentum.pdf` | El momentum de precio se explica en buena parte por el de beneficios | F11–F12 frente a fundamentales (C2/C3) |
| 07 | `07_daniel-moskowitz-2016_momentum-crashes_NBER-w20439.pdf` (documento de trabajo) | Cuándo y por qué el momentum se desploma | R (régimen), M10, STRESS |
| 08 | `08_faber-2006_quantitative-approach-tactical-asset-allocation.pdf` | Filtro de media móvil larga | C4, R1, X7 |
| 09 | `09_sullivan-timmermann-white-1999_data-snooping-technical-rules.pdf` | Reglas técnicas tras corregir el sesgo de haber probado muchas | P1–P4, validación |
| 10 | `10_bali-cakici-whitelaw_maxing-out-lotteries_NBER-w14804.pdf` (documento de trabajo) | Acciones «lotería» (máximo diario alto) rinden menos | Bandera `lottery` del contexto |
| 11 | `11_cohen-malloy-pomorski_decoding-inside-information_NBER-w16454.pdf` (documento de trabajo) | Compras de directivos «oportunistas» frente a rutinarias | Bandera `opportunistic_buy` |
| 12 | `12_harvey-liu-zhu-2016_and-the-cross-section-of-expected-returns.pdf` | Umbral de significación para factores tras muchas pruebas | VALIDATION, IC de bloques |
| 13 | `13_mclean-pontiff-2016_does-academic-research-destroy-predictability.pdf` | Las anomalías pierden fuerza tras publicarse | §13 «factores muy explotados» |
| 14 | `14_novy-marx-velikov_taxonomy-of-anomalies-trading-costs_NBER-w20721.pdf` (documento de trabajo) | Cuánto se come el coste de operar | §13, rotación, deslizamiento |
| 15 | `15_bailey-lopez-de-prado-2014_deflated-sharpe-ratio.pdf` | Corregir el Sharpe por número de pruebas | `backtest_trials`, VALIDATION |
| 16 | `16_da-gurun-warachka-2014_frog-in-the-pan.pdf` | Momentum continuo frente a momentum a saltos | F11–F13 (R², pendiente) |

---

## B. No he podido descargar (16): enlace para que los bajes

Motivo habitual: JSTOR o editorial de pago, SSRN que rechaza descargas automáticas, o un servidor que limita peticiones. Los enlaces con «buscar» son una búsqueda en Google Scholar porque no he podido verificar una dirección directa.

| Nº | Artículo | Regla | Enlace |
|---|---|---|---|
| 17 | Piotroski (2000), «Value Investing: The Use of Historical Financial Statement Information to Separate Winners from Losers», *J. Accounting Research* | F8, G5 | https://doi.org/10.2307/2672906 |
| 18 | Sloan (1996), «Do Stock Prices Fully Reflect Information in Accruals and Cash Flows About Future Earnings?», *The Accounting Review* | F9, G7 | [buscar](https://scholar.google.com/scholar?q=%22Do+Stock+Prices+Fully+Reflect+Information+in+Accruals+and+Cash+Flows%22+Sloan+1996) |
| 19 | Beneish (1999), «The Detection of Earnings Manipulation», *Financial Analysts Journal* | G7, §4.3 | https://rpc.cfainstitute.org/research/financial-analysts-journal/1999/the-detection-of-earnings-manipulation |
| 20 | Moskowitz y Grinblatt (1999), «Do Industries Explain Momentum?», *J. Finance* | N5 (momentum no sectorial) | https://doi.org/10.1111/0022-1082.00146 |
| 21 | George y Hwang (2004), «The 52-Week High and Momentum Investing», *J. Finance* | Entrada lejos de máximos (P1–P2) | [buscar](https://scholar.google.com/scholar?q=%22The+52-Week+High+and+Momentum+Investing%22+George+Hwang) |
| 22 | Barroso y Santa-Clara (2015), «Momentum Has Its Moments», *J. Financial Economics* | R, M2 (riesgo variable del momentum) | https://papers.ssrn.com/abstract=2041429 |
| 23 | Jegadeesh (1990), «Evidence of Predictable Behavior of Security Returns», *J. Finance* | Por qué se excluye el último mes (F11); reversión a corto | https://econpapers.repec.org/RePEc:bla:jfinan:v:45:y:1990:i:3:p:881-98 |
| 24 | Lee y Swaminathan (2000), «Price Momentum and Trading Volume», *J. Finance* | P4 (volumen) | [buscar](https://scholar.google.com/scholar?q=%22Price+Momentum+and+Trading+Volume%22+Lee+Swaminathan) |
| 25 | Gervais, Kaniel y Mingelgrin (2001), «The High-Volume Return Premium», *J. Finance* | P4 (volumen) | [buscar](https://scholar.google.com/scholar?q=%22The+High-Volume+Return+Premium%22+Gervais+Kaniel+Mingelgrin) |
| 26 | Bernard y Thomas (1989), «Post-Earnings-Announcement Drift: Delayed Price Response or Risk Premium?», *J. Accounting Research* | V1, X4 | https://econpapers.repec.org/RePEc:bla:joares:v:27:y:1989::p:1-36 |
| 27 | Cooper, Gutiérrez y Hameed (2004), «Market States and Momentum», *J. Finance* | R (momentum según el estado del mercado) | https://papers.ssrn.com/abstract=299927 |
| 28 | DeMiguel, Garlappi y Uppal (2009), «Optimal Versus Naive Diversification», *Rev. Financial Studies* | M3 (cartera casi equiponderada) | https://econpapers.repec.org/RePEc:oup:rfinst:v:22:y:2009:i:5:p:1915-1953 |
| 29 | Kaminski y Lo (2014), «When Do Stop-Loss Rules Stop Losses?», *J. Financial Markets* | X1–X2 | https://dspace.mit.edu/handle/1721.1/114876 (el PDF dio «429, espera 15 min»: reintentar) |
| 30 | Asness, Porter y Stevens (2000), «Predicting Stock Returns Using Industry-Relative Firm Characteristics» | N5 (fundamentales relativos al sector) | [buscar](https://scholar.google.com/scholar?q=%22Predicting+Stock+Returns+Using+Industry-Relative+Firm+Characteristics%22+Asness+Porter+Stevens) |
| 31 | Novy-Marx (2012), «Is Momentum Really Momentum?», *J. Financial Economics* | F11 (12-1 frente a momentum intermedio) | https://mysimon.rochester.edu/novy-marx (lista de sus trabajos; la dirección directa que probé daba 404) |
| 32 | Bailey, Borwein, López de Prado y Zhu (2014), «Pseudo-Mathematics and Financial Charlatanism», *Notices of the AMS* | VALIDATION | https://www.ams.org/notices/201405/rnoti-p458.pdf |

---

## C. Cómo usarlo

1. Conviértelos a `.md` y súbelos al repositorio (por ejemplo `docs/literatura/`).
2. Yo los leo y devuelvo, **sin tocar reglas**, un informe por regla: qué dice cada artículo, a qué muestra y horizonte se refiere, qué coincide con A-1.0 y qué discrepa, y qué propondría como ADR **si** alguna discrepancia fuera relevante.
3. De estos artículos solo he leído partes de los números 07 y 09 (secciones de resultados); el resto está sin leer.
