# ADR-0006 — Módulo Patrimonio (seguimiento de todo el patrimonio)

- **Fecha:** 2026-11-13
- **Estado:** aceptado (2026-11-15, con los umbrales del analizador PROVISIONALES tal como están en `analyzer_rules_v1.yaml`; se revisan a los 30 episodios de ANALYZER §7)
- **Afecta a:** CLAUDE.md (alcance), SPEC §3.1 (estructura) y §5 (modelo de datos), `docs/PORTFOLIO.md`, `docs/ANALYZER.md`, `ROADMAP.md`

## Contexto

El radar cubre solo la estrategia A sobre el S&P 500. El módulo **Patrimonio** añade un seguimiento unificado de todo el patrimonio (fondos indexados, acciones, cripto en exchanges y wallet fría, efectivo remunerado): saber el peso real, de dónde viene la rentabilidad, registrar movimientos en segundos, ver la situación fiscal orientativa en España y analizar cada posición con reglas claras.

Hechos que condicionan el diseño: existen traspasos entre fondos y transferencias entre wallets propias; la cripto exige FIFO global y permutas cripto↔cripto como transmisiones; los movimientos con origen incierto deben reflejarse explícitamente como incidencias sin inventar precios ni fechas.

## Decisión

1. Se añade el módulo **Patrimonio** dentro del mismo repositorio, web, Supabase y login, **independiente de la estrategia del radar**: solo lee sus tablas y reutiliza sus funciones puras; no ejecuta órdenes ni usa claves de brokers/exchanges. La estrategia (`STRATEGY.md`, `strategy_a_v1.yaml`) **no se toca**.
2. Modelo de **libro de movimientos**: saldos y posiciones siempre derivados de `pf_transactions` (hasta dos patas, comisión y retención explícitas, efectivo como instrumento); correcciones como `ajuste` con motivo; edición/borrado con rastro en `pf_audit_log`. Importes en `NUMERIC`/`Decimal`; cripto con 18 decimales.
3. Tablas nuevas con prefijo `pf_` (el radar ya usa `prices_daily`, `positions`, `fills`, `settings`, `theses`); `fx_daily` se reutiliza.
4. **(Modificada el 2026-11-13, a petición del propietario: GitHub Actions se quedó sin minutos y el módulo no debe depender de un agente automático.)** Los cálculos del módulo (saldos, lotes FIFO, valoración, rendimiento, fiscal) son **funciones puras en TypeScript** (`web/lib/wealth/`, con `decimal.js`) que se ejecutan **en el servidor de la web a petición**; la actualización de precios y el recálculo son **botones** en `/patrimonio` (Server Actions), sin workflows programados. Python queda para lo que ya tiene: los importadores locales (P2) y la sonda `radar probe-portfolio`. El analizador (P3) usará el mismo criterio: el perfil `LIBRE` y `NUCLEO` en TypeScript (la web ya porta los indicadores); `RADAR` leerá el estado de las reglas X calculado por el radar o se portará con test de equivalencia (se decide en P3).
5. Reglas fiscales españolas **orientativas** (FIFO por ISIN; traspasos de fondos que trasladan coste y fechas; FIFO global por activo en cripto; permutas como transmisión; recompensas como ingreso al recibirlas), siempre contrastables con un asesor, sin estado "declarado".
6. El **analizador** (`ANALYZER.md`) lo decide un motor de reglas determinista y versionado (`analyzer_rules_v1.yaml`, con instantánea congelada en tests); el LLM solo explica y no puede cambiar el veredicto.
7. Importaciones **locales**, idempotentes (`source` + `source_id`), con vista previa obligatoria; extractos originales en `data/private/` (en `.gitignore`), nunca en git ni sin procesar en Supabase; tests con fixtures sintéticas.
9. **(Añadida el 2026-11-13.)** La **P2 se simplifica**: en lugar de construir importadores para múltiples extractos históricos cerrados, el libro arranca con las posiciones iniciales vigentes (cantidad, coste total FIFO firme y fechas), cargadas con `radar load-positions` (vista previa + SQL idempotente bajo `data/private/`). Consecuencia: ya no hace falta CoinGecko con historia de más de 365 días; BTC y ETH se valoran con Yahoo (`BTC-EUR`, `ETH-EUR`, PROVISIONAL, como los fondos). Los importadores de la §9 de `PORTFOLIO.md` quedan como diseño de referencia no implementado.
8. **Licencias de las referencias**: Ghostfolio (AGPL-3.0), Rotki (AGPL-3.0) y Portfolio Performance (EPL; el repositorio indica EPL-1.0) se estudian como **inspiración**; **no se copia código**.

## Alternativas consideradas

- **Usar Ghostfolio, Portfolio Performance o Rotki directamente** — no cubren a la vez los traspasos de fondos con herencia de coste, el FIFO global cripto español, la fiscalidad por ejercicio ni el analizador; añaden un servicio que mantener (Ghostfolio, Rotki) o un cliente de escritorio (Portfolio Performance), y las licencias (AGPL) complican reutilizar su código.
- **Hoja de cálculo** — sin idempotencia, sin rastro de cambios, sin lotes FIFO fiables.
- **Calcular en Python con un job diario en Actions** (primera versión de este ADR) — descartada: depende de minutos de Actions y de un agente automático; la actualización pasa a botones en la web.
- **Una sola pata por transacción (estilo Ghostfolio)** — no representa permutas cripto↔cripto ni traspasos.
- **Saldos editables** — viola el principio 1; se sustituyen por `ajuste` con motivo.

## Consecuencias

- Una fase nueva por bloque (P0–P4), cada una en su rama `patrimonio-pN` y con su PR; el radar mantiene sus jobs y su CI sin cambios. Los módulos comunes se extraen sin cambiar el comportamiento del radar.
- El resultado fiscal es una ayuda, no una declaración: puede equivocarse en casos dudosos (clasificación de recompensas, comisión de red, dos meses); se muestran como incidencias, no se ocultan.
- Riesgos abiertos: fuente gratuita fiable del valor liquidativo de los fondos (punto de parada 2); profundidad histórica del plan gratuito de CoinGecko para valorar permutas contra USDT/USDC desde 2024; extractos originales que el propietario aún no ha colocado en `data/private/imports/` (punto de parada 1); activar jobs o alertas nuevos en producción requiere autorización (punto de parada 3).
- Los umbrales del analizador son **PROVISIONALES** y no se calibran con datos; cualquier cambio posterior, por versión + ADR.

## Evidencia (obligatoria si cambia la estrategia)

No cambia la estrategia. Para el módulo, resultados de `radar probe-portfolio` del **2026-11-13** (P1); la comparación de los importadores con `transacciones_historicas.csv` queda para P2.

| ID | Fuente | Resultado |
|---|---|---|
| W1 | **Alpaca** (acciones, `feed=sip`) | OK: NVDA, último cierre 2026-11-12 = 166,19 USD |
| W2 | **Valor liquidativo de fondos**: Yahoo Finance (cotizaciones de fondos, JSON público no oficial) | OK: resolución ISIN → símbolo `.F` con valor liquidativo diario en EUR y `range=2y` |
| W3 | **CoinGecko** sin clave: precio actual | OK: principales criptoactivos (`bitcoin`, `ethereum`, `tether`…) |
| W4 | CoinGecko sin clave: historia | **Limitada a 365 días** (error 10012): no sirve para valorar histórico largo |
| W5 | Yahoo Finance: cripto | `BTC-EUR`, `ETH-EUR` y `USDT-EUR` con historia larga; altcoins menores sin cobertura |
| W6 | **BCE** EURUSD | OK |
| — | Páginas dinámicas de gestoras o agregadores | Descartadas: bloquean clientes automáticos o carecen de descarga pública verificable |

Consecuencias: **no se activa el punto de parada 2** (hay fuente gratuita para el valor liquidativo), pero Yahoo no es una API oficial: es **PROVISIONAL**, con precio manual y aviso de antigüedad como respaldo (`pf_prices.is_stale`). Para cripto: CoinGecko (≤ 365 días) + Yahoo (`BTC-EUR`, `ETH-EUR`, `USDT-EUR` con historia larga). El ETF `URTH` aparece en Yahoo; en Alpaca no devolvió barras.
