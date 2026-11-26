# ADR-0009 — Registro previo de cuatro ablaciones sugeridas por la literatura

- **Fecha:** 2026-11-14
- **Estado:** aceptado (aceptado el 2026-11-15; no cambia la estrategia ni el código de `strategy/`, `features/` ni `scoring.py`)
- **Afecta a:** VALIDATION §5 (ablación) y §6 (registro de pruebas). STRATEGY solo si, tras el backtest, otro ADR adopta alguna variante

## Contexto

La revisión de [`LITERATURA_SELECCION.md`](../LITERATURA_SELECCION.md), contrastada con los originales, respalda casi todas las reglas de A-1.0 y señala cuatro medidas con evidencia que la estrategia no usa. También indica que la regla con menos respaldo es el setup de retroceso (P1–P3); su ablación (M3 frente a M4) ya está registrada en VALIDATION §5.

Probar ideas después de ver resultados es la forma más rápida de sobreajustar. VALIDATION §6 obliga a registrar **todas** las pruebas, y el Sharpe deflactado (criterio A5) se endurece con cada una. Por eso las variantes se fijan aquí, **antes** de que exista el motor de backtest, y no se añadirán otras después de ver resultados.

## Decisión

Se añaden a la ablación de VALIDATION §5 cuatro variantes del modelo M6 (Estrategia A completa), cada una cambiando **una sola cosa** y ejecutada en desarrollo y validación, nunca en test:

| ID | Variante | Definición fijada de antemano | Evidencia |
|---|---|---|---|
| **A1** | Momentum residual | F11 se sustituye por el momentum 12-1 de los **residuos** de una regresión de rentabilidades mensuales sobre los tres factores de Fama-French de EE. UU. (ventana de 36 meses, mínimo 24), sumando los residuos de t−12 a t−2 y dividiendo por su desviación típica. F12 no cambia | Blitz, Huij y Martens (2011): beneficios ajustados por riesgo de alrededor del doble |
| **A2** | Sorpresa de resultados | Se añade al bloque Momentum SUE = (BPA_q − BPA_{q−4}) / σ(BPA_q − BPA_{q−4}) de los 8 últimos trimestres (mínimo 6), con el BPA diluido de EDGAR disponible point-in-time. Momentum_raw = 0,45·z(F11) + 0,30·z(F12) + 0,25·z(SUE) | Chan, Jegadeesh y Lakonishok (1996); Novy-Marx (2015) |
| **A3** | Rentabilidad operativa en caja | GPScore se sustituye por z(COP / AvgAssets), con COP = beneficio operativo − Δcuentas a cobrar − Δexistencias − Δgastos anticipados + Δingresos diferidos + Δproveedores + Δgastos devengados (TTM). F9 sale de Safety_raw y su peso se reparte a partes iguales entre F8 y F10 | Ball, Gerakos, Linnainmaa y Nikolaev (2016) |
| **A4** | Crecimiento de activos | Se añade a Safety_raw z(−crecimiento anual de los activos totales), con peso 0,25, y los demás se reescalan (0,30·F8, 0,25·−F9, 0,20·F10) | Cooper, Gulen y Schill (2008) |

**Actualización (2026-11-19):** [ADR-0017](0017-variantes-tras-la-lectura-completa-de-la-literatura.md) corrige la definición de A3 antes de la primera ejecución (§2), retira A4 sin ejecutarla (§3) y añade las variantes A5–A8.

**La definición exacta de A3 está pendiente de leer el artículo completo** (solo se ha verificado el resumen). Si al leerlo difiere, se corrige **antes** de la primera ejecución y se anota aquí; después, no.

**Regla de adopción** (la misma que VALIDATION §5): una variante solo se propone para adoptar, en un ADR nuevo, si mejora el Sharpe neto **en desarrollo y en validación** y no empeora el drawdown máximo frente a M6. Además, el Sharpe deflactado de la estrategia resultante, con **todas** las pruebas de `backtest_trials`, debe seguir ≥ 0,90. Si varias pasan, se combinan solo las que pasen por separado, y la combinación cuenta como una prueba más.

**Fuera de este registro** (no se probarán como reglas en A-1.x): MAX, cercanía al máximo de 52 semanas, operaciones de directivos y posiciones cortas. Se muestran como contexto en la ficha y en el IC en vivo; si alguna convence, irá en un ADR posterior con su propio registro.

## Alternativas consideradas

- **Probar todas las ideas de la literatura** — no: cada prueba sube el listón del Sharpe deflactado y aumenta la probabilidad de sobreajuste.
- **Adoptar ya las mejores sin backtest** — no: rompe la regla 1 (la estrategia no se toca sin evidencia propia) y la literatura muestra que las anomalías rinden menos fuera de su muestra.
- **Dejarlas para después del test** — no: el test se ejecuta una sola vez, y las eliminaciones o cambios deben decidirse antes (VALIDATION §5).

## Consecuencias

- Cuatro modelos más en la ablación (M6-A1 … M6-A4), en desarrollo y validación: 8 pruebas más en `backtest_trials`.
- A2–A4 necesitan campos de fundamentales que ya se descargan (BPA diluido trimestral, cuentas a cobrar, existencias, proveedores, activos totales); conviene confirmar su cobertura en los golden tests antes del backtest.
- La ficha mostrará estas medidas como **contexto informativo** (momentum residual, cercanía al máximo de 52 semanas, MAX). No afectan a ninguna señal.

## Evidencia

Pendiente: es el registro previo. La evidencia llegará con el informe del backtest de la Fase 4.
