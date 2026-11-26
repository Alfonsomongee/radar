# ADR-0005 — Definiciones de datos: cascada de EBIT, partidas solo anuales y deuda cero

- **Fecha:** 2026-11-12
- **Estado:** aceptado (decisiones del mantenedor, 2026-11-12)
- **Afecta a:** DATA §5.3–§5.5 y §6; STRATEGY F1, F3, F6, F10, G3, G4 (solo en sus datos de entrada: no cambia ningún umbral); `normalize/fundamentals_view.py`, `normalize/xbrl.py`, `dq.py`

## Contexto
El primer ensayo en seco (t = 2026-11-11, 503 miembros) dio **166 elegibles**, por debajo del objetivo de 250–330. Otras **111 empresas** no cumplían solo porque les faltaba algún dato. Ninguna regla las rechazaba. Las causas eran tres limitaciones de los datos de EDGAR `companyfacts`:

1. **Sin `OperatingIncomeLoss`** (unas 42 empresas: JNJ, MRK, LLY, PFE, CVX, IBM, DE, NKE, SHW, KLAC…). Su cuenta de resultados no tiene la línea «resultado de explotación», así que el EBIT era N/A, y con él F1, F3, F6, F10, G3 y G4.
2. **Partidas que solo aparecen consolidadas en el 10-K** (unas 45 empresas: CAT, GM, LLY, BAX, CSCO…). Los 10-Q desglosan los intereses, la amortización o la deuda por segmentos. `companyfacts` excluye los hechos con dimensiones, así que no hay serie trimestral con la que formar un TTM de 4 trimestres.
3. **Empresas sin deuda** (ANET, ISRG, CPRT, FFIV, PLTR, TPL, GRMN, EXPD…). No publican ninguna etiqueta de deuda. La nota 8 de ADR-0004 dejaba su deuda en N/A, y eso las excluía por G4 aun estando sanas.

## Decisión
Tres definiciones de datos, con la procedencia de cada valor registrada en `Period.sources` y contada en `dq`. No cambian los umbrales ni las reglas de STRATEGY: solo cómo se obtienen sus datos de entrada.

### §1 — EBIT sin `OperatingIncomeLoss`: cascada
Si la etiqueta `OperatingIncomeLoss` no existe para el periodo, el EBIT se toma de la primera opción disponible:

1. **(a)** resultado antes de impuestos (`pretax_income`) + gastos por intereses (`interest_expense`). `ebit_source = pretax_plus_interest`.
2. **(b)** ingresos − `CostsAndExpenses` (o `OperatingCostsAndExpenses`). `ebit_source = revenue_minus_costs`.
3. Si no hay ninguna de las dos, N/A.

Se aplica igual al TTM y a cada ejercicio fiscal (FY). En el TTM, **las dos piezas deben ser TTM de 4 trimestres**. Un gasto por intereses obtenido por arrastre anual (§2) no sirve para construir el EBIT, porque §2 exige que el EBIT siga siendo TTM.

### §2 — Partidas solo anuales: arrastre del último 10-K
Si falta el TTM de 4 trimestres, se admite **el último valor anual del 10-K** (flujos) o **el último balance publicado con deuda** (partidas instantáneas). El periodo de ese valor debe haber terminado como mucho **15 meses** antes de `as_of`. `source = annual_carry`.

- **Solo** se aplica a `interest_expense`, `depreciation` (d_and_a) y los componentes de la deuda (`long_term_debt_*`, `short_term_borrowings`, `commercial_paper`, `debt_current`). Los componentes de la deuda se toman juntos de la misma fecha de balance, para no mezclar fechas.
- **Siguen exigiendo TTM de 4 trimestres:** ventas, EBIT, CFO, capex y beneficio neto.
- Solo se aplica al TTM actual (el de `as_of`). Los FY ya son anuales, y el TTM de hace 3 años (F2) no se arrastra.
- `dq` cuenta en cada ejecución cuántos valores y cuántas empresas usan el arrastre (`annual_carry`, `annual_carry_companies`, y uno por campo).

### §3 — Deuda = 0 solo con las tres condiciones
`total_debt = 0` con `debt_source = assumed_zero` solo si se cumplen **las tres** condiciones:

1. **Ninguna etiqueta de deuda en 3 años.** Ningún hecho con periodo terminado en los últimos 3 años antes de `as_of` usa una etiqueta de deuda. Cuentan las de la tabla de DATA §5.3 y las de evidencia de deuda: `DebtInstrumentCarryingAmount`, `DebtInstrumentFaceAmount`, `DebtLongtermAndShorttermCombinedAmount`, `LongTermDebtFairValue`, `OtherLongTermDebtNoncurrent`, `LongTermLineOfCredit`, `LinesOfCreditCurrent`, `LineOfCredit`, `NotesPayable`, `SeniorNotes`, `ConvertibleNotesPayable`, `ConvertibleDebtNoncurrent`, `SecuredDebt` y `UnsecuredDebt`.
2. **Intereses ausentes o casi nulos.** `interest_expense` e `InterestPaid` deben faltar o ser **≤ 0,1 % de las ventas** del mismo periodo. Se comprueban en el TTM y en cada FY de esos 3 años.
3. **Activo y patrimonio publicados.** La empresa tiene `total_assets` y `total_equity` en el balance del TTM.

Si falta cualquiera de las tres, la deuda sigue siendo N/A (ADR-0004, nota 8). El cero se aplica a los balances de esos 3 años: el del TTM, el de 4 trimestres antes y los FY. Así ROIC y EV son coherentes. Los FY de hace más de 3 años no se tocan, porque esta regla no da evidencia sobre ellos.

### §3b — Aclaración: deuda publicada como 0 (mantenedor, 2026-11-12)
Una etiqueta de deuda publicada con valor 0 es un dato. Si en los últimos 3 años antes de `as_of` se publica alguna etiqueta de deuda (las de §3.1) y **todos** sus valores son 0, la deuda es 0 con `debt_source = reported_zero`, sin exigir la condición de intereses. Casos: TPL (`LinesOfCreditCurrent = 0`) y LULU (`ShortTermBorrowings = 0`, `LineOfCredit = 0`). Con cualquier valor positivo en esa ventana, se vuelve a §3. Se aplica a los mismos balances que §3 y `dq` lo cuenta (`reported_zero_debt`).

### Aclaración: EBIT del TTM (mantenedor, 2026-11-12)
Confirmado: un valor `annual_carry` nunca construye EBIT (§1).

### §4 — Datos: sucesoras por reorganización (XOM)
Corrección de datos, no de definición. Desde el 2026-07-01 XOM presenta como ExxonMobil Holdings Corp (CIK 0002115436), una sociedad holding nueva. Su historia sigue bajo Exxon Mobil Corp (CIK 0000034088). Con solo dos 10-Q propios no había 4 trimestres consecutivos, así que no tenía TTM.

`config/cik_predecessors.csv` asigna a la sucesora los CIK predecesores. Sus hechos e índices de presentaciones se concatenan, y la lógica point-in-time conserva la última versión de cada periodo.

## Alternativas consideradas
- **Mantener N/A en todos los casos (DATA §5.5 sin cambios):** el universo elegible queda en ~166 empresas, fuera del rango de STRATEGY §3. Además, el sesgo no es aleatorio: excluye farmacéuticas, industriales con 10-Q por segmentos y empresas sin deuda.
- **EBIT por ingresos − coste de ventas − SG&A:** omite otros gastos de explotación (I+D, amortización de intangibles) y sobrestima el EBIT. La opción (b), con `CostsAndExpenses`, es el total publicado por la propia empresa.
- **Arrastrar también ventas, EBIT o CFO:** contaminaría con datos de hasta tres trimestres de antigüedad las métricas que más pesan en calidad y valor. Se descarta.
- **Deuda = 0 solo por no tener etiquetas de deuda:** una empresa con deuda clasificada con una etiqueta no prevista quedaría como sin deuda. Las condiciones de intereses y de balance publicado lo evitan.

## Consecuencias
- **El EBIT tiene dos definiciones más.** Con la vía (a), los resultados financieros no operativos distintos de los intereses (ingresos por intereses, participadas, partidas extraordinarias) quedan dentro del EBIT. `ebit_source` permite revisarlo por empresa.
- **Datos menos frescos.** Los valores con `annual_carry` pueden tener hasta 15 meses. Afectan a G4, F10, a la amortización de G4 y al EV, pero no a ventas, EBIT ni FCF.
- **Vigilancia en `dq`:** recuentos `annual_carry*`, `assumed_zero_debt` y `ebit_*` por ejecución (`reports/dq_fundamentals_{t}.json` y el informe de `radar run scoring`). El aviso `debt_na` (> 3 % de los elegibles, ADR-0004 §5) no cambia.
- **No invalida resultados:** no hay señales registradas ni backtest ejecutado.

## Evidencia
Ensayo en seco con t = 2026-11-11 y 503 miembros (`reports/scoring_2026-11-11.md`):

| | Antes | Después |
|---|---|---|
| Elegibles | 166 | **206** |
| G3 no cumplida | 140 | 64 |
| G4 N/A | 200 | 91 |
| Deuda N/A (universo) | 79 (15,7 %) | 43 (8,5 %) |
| Deuda N/A entre las candidatas tras G1 | — | 19 (9,2 % de los elegibles; sigue el aviso `debt_na`) |
| `annual_carry` | — | 77 valores en 74 empresas (intereses 36, D&A 21, deuda 20) |
| `assumed_zero` | — | 15 |
| EBIT por cascada | — | (a) 76 · (b) 10 |
| Bloques N/A entre los elegibles | 9 | 10 |
| Señales / vigilancia | 0 / 22 | 0 / 28 |

Incluye además la corrección de XOM (§4) y la etiqueta alternativa de patrimonio `StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest` (FFIV, CPRT). Semanas anteriores con el mismo código: 196 elegibles (2026-08-07), 194 (2026-09-04) y 194 (2026-10-02).
