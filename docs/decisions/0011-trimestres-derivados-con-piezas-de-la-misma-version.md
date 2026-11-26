# ADR-0011 — Trimestres derivados con piezas de la misma versión

- **Fecha:** 2026-11-15
- **Estado:** aceptado (aceptado el 2026-11-15)
- **Afecta a:** DATA §5.2 (trimestres por diferencia de acumulados) y §6 (`dq`). No cambia STRATEGY
- **Relación:** complementa ADR-0010 §1, que sigue igual

## Contexto

DATA §5.2 obtiene un trimestre restando dos acumulados del mismo ejercicio: 6 meses − 3, 9 − 6, año − 9. El point-in-time (DATA §4.2) guarda **la última versión conocida** de cada acumulado. Cuando una empresa reexpresa el acumulado anterior y todavía no el actual, o al revés, la resta mezcla dos bases.

Caso de BDX, CFO del FY2025:
- anual original de su 10-K de noviembre de 2025: 3.430 M$;
- acumulado de 9 meses reexpresado en el 10-Q de agosto de 2026, sin los negocios que pasaron a discontinuados: 1.578 M$;
- Q4 derivado: 3.430 − 1.578 = **1.852 M$**. Con las piezas originales (3.430 − 2.076) sale 1.354 M$.

Las reexpresiones de comparativos son habituales. En 2017 y 2018 coinciden con las normas que cambiaron el estado de flujos (ASU 2016-15 y 2016-18).

Hay un segundo caso, añadido por ADR-0010 §1: las dos piezas vienen de **etiquetas distintas**, y a veces una es de operaciones totales y la otra de continuadas. Por ejemplo, BDX en el FY2026: Q1 total 657 M$ y acumulado de 6 meses de continuadas 1.328 M$.

## Medición (2026-11-15)

Universo histórico a 30 de junio de cada año, 2012–2026, solo los trimestres del TTM de `revenue`, `operating_income`, `net_income` y `cfo`:

| | Empresas por año con algún trimestre afectado | Trimestres afectados |
|---|---|---|
| Versiones mezcladas (una pieza reexpresada y la otra no) | 17–60; 179 en 2017 y 117 en 2018 | 749 (CFO 672) |
| Etiquetas distintas (ADR-0010 §1) | 20–75 | 769 (CFO 545) |

Efecto de las versiones mezcladas sobre el TTM del campo, frente a restar las dos piezas tal como se publicaron por primera vez (735 casos medibles):
- **mediana 0,6 %**;
- percentil 90: 10 %;
- 110 casos por encima del 5 % y **47 por encima del 20 %**.

## Decisión

1. **Misma versión.** Para derivar `cur − prev`, se usa la versión de `prev` aceptada más recientemente **no después** de la versión de `cur` que se está usando. Así:
   - un acumulado original se resta de las piezas que se conocían cuando se publicó;
   - uno reexpresado, de las versiones de su misma época.

   La disponibilidad sigue siendo la más tardía de las dos piezas (D4). Lo mismo vale para Q4 = año − 9 meses y para Q4 = año − (Q1 + Q2 + Q3).
2. **Etiquetas distintas: aviso, no regla.** Un trimestre derivado con piezas de dos etiquetas se marca en `dq` como `mixed_tags` (aviso, nunca error), con la empresa, el campo y el periodo. ADR-0010 sigue rigiendo el cálculo, porque sin él esos trimestres no existirían.
3. Igual en vivo y en el backtest.

## Resultado de la implementación (2026-11-15)

Medido con el mismo universo (ya con IR, BHGE y FTI partidos) y los mismos datos, `main` frente a la rama:

- **Cobertura de TTM completo: sin cambios** (76,7–88,3 % en 2012–2018 y 92,1–94,0 % desde 2019). Era lo esperado: el ADR corrige valores, no añade datos.
- **Universo elegible en vivo** el 13-11-2026: **221 → 220**. Sale BDX por G4. Con el Q4 del FY2025 bien emparejado, el beneficio operativo y la amortización del TTM bajan, y la deuda neta / EBITDA pasa a 3,68 (umbral 3,5). Antes, ese Q4 restaba el acumulado de 9 meses reexpresado del anual original e inflaba el EBITDA. El CFO TTM de BDX pasa de 3.956 a 3.458 M$.
- **Aviso `mixed_tags`** en la misma fecha, por campo:
  - `cfo` en 6 empresas: APD, BDX, GD, GEHC, PNR y SPGI;
  - `net_income` en 11;
  - `revenue` en 7;
  - campos auxiliares: `depreciation` 27 e `interest_expense` 24.

  Son avisos, no cambian ningún cálculo.
- La regla de §1 también aplica cuando solo se reexpresa después la pieza anterior: el trimestre ya derivado no cambia, porque se usa la versión conocida «no después» de la posterior (test `test_adr0011_restated_9m_alone_uses_the_latest_6m_known_then`). En Q4 = año − (Q1 + Q2 + Q3), la regla se aplica a los trimestres publicados sueltos; los derivados ya emparejan sus propias piezas.

## Alternativas consideradas

- **Dejarlo como está.** La mediana es pequeña, pero en 47 empresas-año el TTM se mueve más de un 20 %. Eso cambia F7 (FCF) y `cfo_to_ni`, y puede cambiar la convicción. Se rechaza.
- **Usar siempre las primeras versiones.** Ignora reexpresiones legítimas que ya se conocían en `t`: rompe DATA §4.2.
- **Descartar los trimestres con versiones mezcladas.** Vuelve a dejar huecos, sobre todo en 2017–2018.
- **Separar operaciones totales y continuadas por campo.** Haría falta un campo canónico más (`cfo_continuing`) y revisar F7–F10. Es demasiado para el beneficio; se puede retomar si `mixed_tags` resulta frecuente en las señales.

## Consecuencias

- `Snapshot` necesita el historial de versiones de cada acumulado (hoy solo guarda la última). `PointInTime` ya lo tiene.
- Tests nuevos:
  - caso BDX: Q4 con el anual original y el acumulado de 9 meses reexpresado;
  - reexpresión simultánea de las dos piezas, que debe seguir dando la diferencia reexpresada;
  - aviso `mixed_tags`.
- Medir antes y después: el informe de cobertura y el universo elegible en vivo en la misma fecha.
