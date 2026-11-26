# ADR-0010 — Trimestres derivados entre etiquetas y etiquetas XBRL del histórico

- **Fecha:** 2026-11-14
- **Estado:** aceptado (aceptado el 2026-11-15)
- **Afecta a:** DATA §5.2 (trimestres por diferencia de acumulados) y §5.3 (etiquetas por campo canónico). No cambia STRATEGY: son definiciones de datos, como ADR-0005 y ADR-0008
- **Relación:** amplía ADR-0008 §1 (`net_income`). El resto de ADR-0008 (`pretax_income`, `short_term_investments` y patrimonio temporal) sigue igual

## Contexto

Con el histórico de EDGAR del universo completo (ROADMAP Fase 4, D3) el informe `radar backfill fundamentals-report` mide, a 30 de junio de cada año, qué parte de los miembros del índice tiene un TTM conocido antes de esa fecha con ingresos, beneficio operativo, beneficio neto, CFO y activos totales:

- **55–63 % en 2012–2018** y **74–83 % desde 2019**.
- Huecos por campo (empresa-año): `net_income` 982, `revenue` 515, `cfo` 371, `operating_income` 332.
- En 2024 solo 24 de los 96 huecos son Financials o Real Estate (excluidos por G1).

Con esta cobertura, el universo elegible de 2012–2018 del backtest sería mucho menor que el de hoy y los resultados no serían comparables (VALIDATION D3). Se volvieron a descargar los `companyfacts` completos (todas las etiquetas) de las 450 empresas con algún hueco y se analizaron caso a caso. Hay **dos causas**.

### 1. Trimestres que no se derivan cuando la empresa cambia de etiqueta

DATA §5.2 obtiene los trimestres que no se publican sueltos (sobre todo los del estado de flujos de caja, que solo trae acumulados del año) por diferencia: 6 meses − 3 meses, 9 − 6, año − 9. El código lo hace **dentro de cada etiqueta**. Cuando una empresa cambia de etiqueta a mitad del ejercicio, los dos acumulados quedan en etiquetas distintas y el trimestre no sale.

Ejemplo verificado, Apple, CFO:
- hasta el primer trimestre del ejercicio 2017 publicó `NetCashProvidedByUsedInOperatingActivitiesContinuingOperations` (3 meses a 31-12-2016: 27.060 M);
- desde el segundo trimestre, `NetCashProvidedByUsedInOperatingActivities` (6 meses a 01-04-2017: 39.579 M).

El trimestre a 01-04-2017 (12.519 M) no se deriva, y el TTM de Apple a 30-06-2017 no tiene CFO.

### 2. Etiquetas que la lista no contempla

- **`net_income`**: muchas empresas sin participaciones minoritarias publican el resultado solo como `ProfitLoss`. Por ejemplo, Agilent no tiene ni un `NetIncomeLoss` entre 2014 y 2016. Otras solo publican `NetIncomeLossAvailableToCommonStockholdersBasic` (BKNG, ya en ADR-0008).
- **`revenue`**: antes de la norma de ingresos ASC 606 (2018) eran habituales `SalesRevenueGoodsNet` y `SalesRevenueServicesNet`. Las eléctricas usan `RegulatedAndUnregulatedOperatingRevenue` o `ElectricUtilityRevenue`, y algunas financieras `RevenuesNetOfInterestExpense`.

## Decisión

1. **Trimestres por campo, no por etiqueta (DATA §5.2).** Antes de derivar trimestres, se fusionan los valores de todas las etiquetas del campo por periodo (inicio, fin), con el orden de preferencia de DATA §5.3: si dos etiquetas dan el mismo periodo, gana la primera. Después se aplican las diferencias de acumulados y el cuarto trimestre = año − 9 meses, como hasta ahora. La disponibilidad (`available_date`) de un trimestre derivado sigue siendo la más tardía de sus dos piezas (D4).
2. **Etiquetas nuevas al final de cada lista (DATA §5.3)**, de modo que no cambian ningún valor que ya se obtenía:
   - `net_income`:
     - `NetIncomeLossAvailableToCommonStockholdersBasic` (ADR-0008);
     - `ProfitLoss`, **solo si en ese periodo la empresa no publica `NetIncomeLossAttributableToNoncontrollingInterest` distinto de 0**. Si lo publica, `ProfitLoss` incluye la parte de los minoritarios y no se usa.
   - `revenue`:
     - `SalesRevenueGoodsNet` + `SalesRevenueServicesNet`: la suma si están las dos para el mismo periodo, o la que exista si solo hay una;
     - después, `RegulatedAndUnregulatedOperatingRevenue`, `ElectricUtilityRevenue` y `RevenuesNetOfInterestExpense`.
3. Se aplica igual **en vivo y en el backtest**: es el mismo normalizador (CLAUDE.md, regla 3).

## Efecto medido (simulación, 2026-11-14)

Sobre las 2.225 empresa-años incompletas de las 450 empresas afectadas:

| Cambio | Empresa-años que pasan a completas |
|---|---|
| Solo la decisión 1 (trimestres por campo) | 236 (CFO: de 371 huecos a 85) |
| + `net_income` (`ProfitLoss` y `...AvailableToCommonStockholdersBasic`) | 1.068 en total (`net_income`: de 982 a 10) |
| + `SalesRevenueGoodsNet` / `SalesRevenueServicesNet` | 1.367 |
| + etiquetas de eléctricas y financieras | **1.420** |

Cobertura de TTM completo por año, hoy y con la propuesta:

| Año | Hoy | Con ADR-0010 |
|---|---|---|
| 2012 | 55,5 % | 76,5 % |
| 2013 | 60,4 % | 82,1 % |
| 2014 | 57,6 % | 82,9 % |
| 2015 | 62,3 % | 86,0 % |
| 2016 | 62,6 % | 86,1 % |
| 2017 | 63,2 % | 87,0 % |
| 2018 | 61,3 % | 88,5 % |
| 2019 | 73,7 % | 92,5 % |
| 2020 | 77,0 % | 93,9 % |
| 2021 | 79,0 % | 93,9 % |
| 2022 | 78,3 % | 93,6 % |
| 2023 | 81,3 % | 94,0 % |
| 2024 | 80,9 % | 93,8 % |
| 2025 | 80,1 % | 94,2 % |
| 2026 | 82,5 % | 93,4 % |

La simulación usó `ProfitLoss` sin la condición de minoritarios y `SalesRevenueGoodsNet` sin sumarle los servicios: es una cota superior. Las cifras definitivas se miden tras implementar.

**Lo que queda sin cubrir** son sobre todo `operating_income` (≈ 340 empresa-años: financieras, aseguradoras y eléctricas sin esa línea, a las que ya se aplica la cascada de ADR-0005) y unos 140 de `revenue` en sectores con presentación propia (petróleo integrado, inmobiliario). No se proponen etiquetas para ellos: muchas son de G1 y añadir etiquetas sectoriales sin revisarlas una a una aumenta el riesgo de errores.

## Resultado de la implementación (2026-11-15)

Reimportados los `companyfacts` de 785 de 787 CIK (`radar ingest fundamentals --historical --force`; CIK 1132979 y 1288784 dan 404 en EDGAR).

Cobertura de TTM completo a 30 de junio, antes y después (`radar backfill fundamentals-report`):

| Año | Antes | Después |
|---|---|---|
| 2012 | 55,5 % | 76,1 % |
| 2013 | 60,4 % | 81,5 % |
| 2014 | 57,6 % | 82,5 % |
| 2015 | 62,3 % | 85,4 % |
| 2016 | 62,6 % | 85,7 % |
| 2017 | 63,2 % | 86,8 % |
| 2018 | 61,3 % | 88,3 % |
| 2019 | 73,7 % | 92,1 % |
| 2020 | 77,0 % | 93,7 % |
| 2021 | 79,0 % | 93,7 % |
| 2022 | 78,3 % | 93,4 % |
| 2023 | 81,3 % | 93,8 % |
| 2024 | 80,9 % | 93,6 % |
| 2025 | 80,1 % | 94,0 % |
| 2026 | 82,5 % | 93,2 % |

Huecos por campo (empresa-año): `net_income` 982 → 33, `revenue` 515 → 143, `cfo` 371 → 86, `operating_income` 332 → 339. Como se esperaba, queda sobre todo `operating_income` de financieras, aseguradoras y eléctricas.

**Universo elegible en vivo** el 13-11-2026, mismo código de estrategia y mismos precios: **206 → 221**. No sale ninguna empresa. Entran 15:
- G5 (Piotroski sin `net_income` o CFO): AVGO, BKNG, BSX, CF, CMI, FCX, FOXA, ITW, OXY, PH y TECH.
- G3: BDX y GD.
- G3 y G4: PPG.
- G4: ROP.

Comprobado a mano:
- BKNG: `net_income` de `...AvailableToCommonStockholdersBasic`, 5.404 M$ en FY2025, igual que el beneficio antes de impuestos menos el impuesto de su 10-K.
- ITW: `ProfitLoss` sin minoritarios.

**Observación abierta (BDX).** BDX clasificó negocios como discontinuados en 2026 y cambió de etiqueta y de base a la vez:
- el Q1 del FY2026 solo se publica como CFO total (657 M$);
- el acumulado de 6 meses solo como CFO de operaciones continuadas (1.328 M$).

El trimestre derivado (671 M$) mezcla las dos bases. Antes del ADR ese trimestre no existía y BDX no tenía TTM de CFO.

Hay un caso parecido que ya existía antes del ADR y ocurre **dentro de una misma etiqueta**. El Q4 del FY2025 (1.852 M$) es el anual original (3.430 M$) menos el acumulado de 9 meses reexpresado en 2026 sin los negocios discontinuados (1.578 M$). Con las piezas originales sale 1.354 M$.

Afecta a la magnitud (FCF, `cfo_to_ni`), no al signo que mira G3. Queda anotado en ROADMAP («Notas para fases futuras»). Si se decide corregir, irá en un ADR propio: derivar solo con piezas de la misma versión.

## Alternativas consideradas

- **Dejarlo como está.** El backtest de 2012–2018 trabajaría con un 55–63 % del índice, sesgado hacia las empresas que etiquetan de una forma concreta. Se rechaza: compromete D3.
- **Solo añadir etiquetas, sin la decisión 1.** No arregla los cambios de etiqueta a mitad de ejercicio. El CFO seguiría con 371 huecos.
- **`ProfitLoss` sin condición.** Mete la parte de los minoritarios en F8, F9 y `cfo_to_ni` de las empresas que los tienen. Se rechaza.
- **Usar los `frames` de EDGAR** (un valor por periodo ya consolidado). Dan el último valor publicado, no el que se conocía en cada fecha: rompe el point-in-time.

## Consecuencias

- Hay que **reimportar los fundamentales** de todo el universo (`radar ingest fundamentals --historical --force`), porque los parquet solo guardan las etiquetas usadas.
- Puede cambiar el universo elegible en vivo en algunas empresas. Se mide antes y después en la misma fecha y se anota aquí.
- Golden tests (`test_golden_fundamentals.py`): deben seguir pasando. BKNG pasa a tener `net_income`, lo que invierte la parte de `test_known_data_gaps_are_visible`, igual que con ADR-0008.
- Tests nuevos:
  - trimestre derivado con el acumulado de 6 meses en una etiqueta y el de 3 en otra (caso de Apple);
  - `ProfitLoss` aceptado sin minoritarios y rechazado con ellos;
  - suma de bienes y servicios.

## Evidencia

- `pipeline/data/reports/fundamentals_coverage.md` (estado actual, 2026-11-14).
- Simulación sobre los `companyfacts` completos de 450 empresas (script de un solo uso, no versionado). Casos verificados a mano: Apple (CFO, 2017) y Agilent (`ProfitLoss`, 2014–2016).
