# ADR-0008 — Etiquetas XBRL que faltan y patrimonio temporal en la identidad contable

- **Fecha:** 2026-11-13
- **Estado:** aceptado (aceptado el 2026-11-15). El punto 1 de `net_income` ya lo implementó ADR-0010
- **Afecta a:** DATA §5.3 (etiquetas por campo canónico), DATA §6 (identidad contable)

## Contexto

Los golden tests de la Fase 2 (`pipeline/tests/test_golden_fundamentals.py`) comparan, línea a línea con el 10-K, las métricas F1–F10 de AAPL, MSFT, NVDA, MCD y BKNG. Pasan los cinco con ±0,5 pp. Al prepararlos aparecieron tres casos en los que la lista de etiquetas de DATA §5.3 no encuentra un dato que la empresa sí publica:

| Empresa | Campo | Qué publica | Efecto hoy |
|---|---|---|---|
| BKNG | `net_income` | Solo `NetIncomeLossAvailableToCommonStockholdersBasic` en su último 10-K | `cfo_to_ni` y F9 (accruals) N/A |
| MCD | `pretax_income` | Solo dividido: `IncomeLossFromContinuingOperationsBeforeIncomeTaxesDomestic` (3.291 M) + `...Foreign` (7.606 M) | Tipo impositivo por defecto del 21 % en NOPAT (F1) |
| NVDA | `short_term_investments` | En el 10-K del FY2026 solo `AvailableForSaleSecuritiesDebtSecurities` (39.520 M) y otras fuera de la lista | Caja infravalorada → deuda neta y capital invertido sobrevalorados (F1, EV de F5–F6) |

La medición sobre el universo real (t = 2026-11-11, 501 vistas) confirma que no son casos aislados. El aviso `xbrl_tag_missing` (DATA §6) cuenta, entre otros, 47 empresas sin `net_income`, 25 sin `operating_income` y 90 sin `capex` en el último TTM. Parte de ellas son bancos y aseguradoras, que G1 ya excluye.

La comprobación de identidad contable (activo = pasivo + patrimonio, tolerancia 1 %) marca 28 de las 353 empresas que se pueden comprobar. Solo 4 eran elegibles: EFX, HSIC, MMM y UBER, con lo que el universo elegible baja de 209 a 205, dentro de 200–380. En varias (BX 24,5 %, TKO 30,5 %, SPGI 11,1 %, KDP) la diferencia parece ser **patrimonio temporal**: participaciones minoritarias rescatables, que el balance presenta entre el pasivo y el patrimonio. No parece un error de los datos. DATA §6 no dice si cuenta como patrimonio.

## Decisión

1. Añadir a DATA §5.3, al final del orden de preferencia de cada campo:
   - `net_income`: `NetIncomeLossAvailableToCommonStockholdersBasic`.
   - `pretax_income`: la suma de `...BeforeIncomeTaxesDomestic` y `...Foreign` cuando están las dos para el mismo periodo y no existe la etiqueta total.
   - `short_term_investments`: `AvailableForSaleSecuritiesDebtSecuritiesCurrent` y, si no existe, `AvailableForSaleSecuritiesDebtMaturitiesWithinOneYearFairValue`.
2. En la identidad contable de DATA §6, sumar al patrimonio el patrimonio temporal (`TemporaryEquityCarryingAmountIncludingPortionAttributableToNoncontrollingInterests` o `RedeemableNoncontrollingInterestEquityCarryingAmount`) cuando se publique.

## Resultado de la implementación (2026-11-15)

Medido el 13-11-2026 con los mismos precios y la misma tabla, antes y después de reimportar los fundamentales:

- **Universo elegible: 220 → 224.** Entran EFX, HSIC y MMM, que antes caían por G2 (identidad contable), y GE, que caía por G4. No sale ninguna.
- **Banderas de identidad contable: 28 → 12.** Desaparecen BEN, CBRE, DLR, DVA, EFX, FRT, HSIC, HST, IVZ, MMM, SPGI, TROW, UDR, VMRK, VTR y XYL. No aparece ninguna nueva.
- **Golden tests:** MCD lee su beneficio antes de impuestos (3.291 + 7.606 M$ en FY2025) y NVDA sus inversiones a corto plazo. El test de huecos conocidos pasa a comprobar que están cerrados.
- **Observación sobre NVDA:** la etiqueta elegida (`...MaturitiesWithinOneYearFairValue`) da 20.427 M$, los títulos que vencen en menos de un año. El balance puede presentar como corrientes más títulos (el contexto citaba 39.520 M$ en `AvailableForSaleSecuritiesDebtSecurities`). Mejora frente a 0, pero puede quedarse corto; si se quiere afinar, irá en otro ADR.

## Alternativas consideradas

- **Dejarlo como está.** Las métricas quedan N/A o sesgadas sin que nada lo indique, salvo el aviso agregado. Para NVDA el sesgo afecta a F1, F5 y F6 de una posición real.
- **Usar `LiabilitiesAndStockholdersEquity` en la identidad.** Siempre coincide con el activo, así que la comprobación dejaría de detectar nada.
- **Cambiar de proveedor de fundamentales.** Contradice ADR-0002 (coste 0 € y EDGAR como fuente principal).

## Consecuencias

- Más empresas con F1, F9 y `cfo_to_ni` calculables. El universo elegible puede cambiar en unas pocas empresas, y hay que medirlo antes y después.
- `test_known_data_gaps_are_visible` fija hoy los tres huecos. Si se acepta el ADR, ese test se invierte y los valores esperados de BKNG, MCD y NVDA se recalculan con el 10-K.
- La identidad contable dejaría de marcar las empresas con patrimonio temporal (posiblemente BX, TKO, SPGI y KDP). Las demás banderas siguen, y hay que revisarlas una a una.

## Evidencia

- Golden tests: 7/7 en verde con las reglas actuales (los huecos están fijados a propósito).
- Medición del 2026-11-13: 353 empresas comprobadas, 28 banderas de identidad, 4 elegibles afectadas. El universo elegible pasa de 209 a 205.
- No cambia STRATEGY: son definiciones de datos (como ADR-0005).
