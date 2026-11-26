# ADR-0012 — Sector GICS de las empresas que ya no están en el índice

- **Fecha:** 2026-11-15
- **Estado:** aceptado (aceptado el 2026-11-15)
- **Afecta a:** VALIDATION D5 y DATA §1 (fuente del GICS). No cambia STRATEGY
- **Relación:** necesario para ejecutar el backtest (ROADMAP Fase 4) sin sesgo de supervivencia

## Contexto

El sector GICS se usa en:
- G1 (excluye Financials y Real Estate);
- la neutralización por sector de las puntuaciones;
- los límites por sector de la cartera (M);
- la referencia sectorial de X5.

La única fuente es `datasets/s-and-p-500-companies`, que solo trae **los miembros actuales**. VALIDATION D5 aceptó usar el sector actual como limitación, pero no dice qué hacer con las empresas que ya no están.

Hoy el motor de backtest deja sin sector a todas las empresas que salieron del índice, y G1 las excluye a todas. Medido el 2026-11-15:

| Periodo | Semanas-miembro sin sector | Empresas |
|---|---|---|
| Desarrollo (2014–2018) | **35,9 %** | 263 |
| Validación (2019–2021) | 22,9 % | 168 |

Así, el backtest solo podría elegir empresas que hoy siguen en el índice: es exactamente el sesgo de supervivencia que VALIDATION D2 prohíbe. El comando `radar backtest` se niega a ejecutar si falta más de un 2 %.

## Decisión

1. **Fuente: el código SIC de EDGAR** (`submissions/CIK##########.json`, campos `sic` y `sicDescription`), gratis y ya descargado por el proveedor EDGAR. Se traduce a sector GICS con una tabla fija, `config/sic_to_gics.csv`, por rangos de SIC, versionada y con test.
2. **Códigos ambiguos, a mano.** Los SIC que no determinan el sector GICS se resuelven uno a uno con el nombre de la empresa y su descripción, en `config/historical_sectors.csv` (`cik,gics_sector,source`), con `source = manual`. Por ejemplo:
   - 7370–7379: software o servicios de internet (IT o Communication Services);
   - 4800s: telecomunicaciones o medios;
   - 5900s: distribución o comercio.

   Cualquier empresa de un código ambiguo sin fila manual queda **sin sector**, y cuenta para el límite del 2 %.
3. **Solo para empresas que ya no están en el índice.** Los miembros actuales siguen con el GICS actual (D5). El sector es el del último SIC, documentado como limitación: el GICS de 2014 pudo ser otro, y en 2018 se creó Communication Services.
4. Las finanzas y el inmobiliario se reconocen por SIC con poco margen de error:
   - Financials: 6000–6499 y 6700–6799, salvo los REIT;
   - Real Estate: 6500–6553 y 6798 (REIT).

   Es lo que más importa, porque G1 los excluye.

## Resultado de la implementación (2026-11-15)

- `config/sic_to_gics.csv`: 69 rangos (gana el más estrecho; sector vacío = a mano). `radar.normalize.sic`, con tests de Financials y Real Estate (REIT 6798 dentro del rango 6700–6799, que es Financials).
- `radar universe sectors`: 326 CIK que ya no están en el índice (o con un intervalo anterior), de los cuales:
  - **237 por SIC**;
  - **37 por el GICS actual** (el mismo CIK sigue en el índice con otro ticker);
  - **52 a mano**, con la taxonomía GICS actual, la misma de los miembros de hoy. Así, los procesadores de pagos (TSYS, Western Union) van a Financials y las tiendas de todo a un dólar (Family Dollar) a Consumer Staples, como desde 2023. Tres quedan con `manual_verify`, porque no se sabe con seguridad si el cambio de 2023 los movió a Industrials: Paycom, The Trade Desk y Dayforce.
- **Semanas-miembro sin sector: 35,9 % → 0,0 % en desarrollo y 22,9 % → 0,0 % en validación.**
- El backtest sigue bloqueado por la cobertura de precios (§2 de VALIDATION, mínimo 90 %): `radar backtest` también se niega a ejecutar por debajo de ese umbral.


- **Dejarlas sin sector.** Sesgo de supervivencia (D2). Se rechaza.
- **Admitirlas sin sector, saltando G1 y la neutralización.** Mete bancos y REIT en la estrategia. Se rechaza.
- **GICS histórico de pago** (Compustat, FactSet). No hay presupuesto (ADR-0002).
- **Wikipedia histórica.** Bloquea los clientes automáticos (P10) y tampoco da el sector en cada fecha.

## Consecuencias

- Nuevo paso `radar universe sectors`: descarga el SIC de los CIK que ya no están, aplica la tabla y escribe `historical_sectors.csv`, con un informe de los casos ambiguos que hay que revisar a mano.
- Tests de la tabla SIC → GICS, sobre todo de los rangos de Financials y Real Estate.
- Medir antes y después el porcentaje sin sector de §Contexto. El backtest se puede ejecutar cuando baje del 2 %.
