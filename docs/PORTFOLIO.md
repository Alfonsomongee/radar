# PORTFOLIO.md — Módulo Patrimonio

Especificación del módulo **Patrimonio**: un "broker personal" de seguimiento de **todo** el patrimonio (fondos indexados, acciones, cripto en exchanges y wallet fría, y efectivo remunerado). Misma web, mismo login, mismo Supabase y mismo estilo que el radar. El analizador de posiciones se especifica aparte en `docs/ANALYZER.md`; las decisiones, en `docs/decisions/0006-modulo-patrimonio.md`.

**PROVISIONAL** marca lo no decidido por el propietario: se implementa con esa opción y se revisa al cerrar la fase. Lo fiscal es **orientativo**: no sustituye a un asesor y el módulo **nunca** marca nada como "declarado".

---

## 1. Propósito y no-objetivos

Permite:
1. ver en todo momento **cuánto tengo**, cómo evoluciona y **de dónde viene** la rentabilidad (lo que aporto frente a lo que pone el mercado);
2. **registrar en segundos** cualquier movimiento (nómina, aportación, compra, venta, traspaso);
3. conocer mi **situación fiscal real en España** (ganancias y pérdidas patrimoniales, rendimientos);
4. **analizar cada posición** con reglas claras y una explicación generada por LLM.

No-objetivos:
- **No ejecuta órdenes ni se conecta a brokers ni a exchanges con claves de API.** Los datos entran por registro manual e importación de extractos (CSV/ZIP/PDF que descarga el propietario).
- **No es la contabilidad fiscal oficial**: el resultado es una ayuda para preparar la declaración.
- **No sustituye** la estrategia del radar: es independiente y solo **lee** sus tablas y reutiliza sus funciones puras.

## 2. Principios obligatorios

| # | Principio | Consecuencia de diseño |
|---|---|---|
| 1 | **Libro de movimientos.** Saldos y posiciones **siempre derivados** de las transacciones; nunca editables a mano | No existe una tabla "saldo" escribible: las posiciones son una vista/cálculo sobre `pf_transactions`. Las correcciones son movimientos de tipo `ajuste` con **motivo obligatorio**; editar o borrar deja rastro en `pf_audit_log` (§5.6) |
| 2 | **`NUMERIC` / `Decimal`**, nunca `float`. Cripto con **18 decimales** | Columnas `numeric(38,18)` para cantidades y `numeric(20,8)` para importes en EUR; Python con `decimal.Decimal`; en TypeScript, cadenas decimales y una librería decimal (se elige en P1), nunca `number` para dinero |
| 3 | **Fechas en UTC** con la **zona de origen** registrada; tipo de cambio a EUR **del día de la operación** (BCE, ya existe en `fx_daily`) | `occurred_at timestamptz` + `occurred_tz text` (p. ej. `Europe/Madrid`); las fechas fiscales se derivan de la fecha local en `Europe/Madrid` |
| 4 | **Importaciones idempotentes** (`source` + `source_id`), con **vista previa obligatoria** y detección de duplicados | `unique(source, source_id)`; nada se escribe sin confirmar la vista previa (§9) |
| 5 | **Conciliación** por cuenta frente al **último saldo real** que indique el propietario | `pf_balance_checks` y `/patrimonio/conciliacion` (§10) |
| 6 | **Privacidad.** Extractos originales en `data/private/` (en `.gitignore` **antes** de copiar nada); nunca en git ni sin procesar en Supabase. **Sin IBAN, dirección postal ni movimientos de tarjeta de terceros** | Los importadores descartan esos campos al leer; en Supabase solo entran las filas normalizadas; los tests usan fixtures **sintéticas**, nunca extractos reales (§11) |
| 7 | **Cálculos como funciones puras con tests de casos hechos a mano** | `pipeline/src/radar/wealth/` sin red, disco ni reloj; cada regla fiscal y cada métrica tiene un caso resuelto a mano en el test |

## 3. Referencias estudiadas

Se estudiaron como **inspiración de modelo y funciones**. **No se copia código**: dos de ellas son AGPL-3.0 y la tercera EPL; el código del módulo es propio.

| Proyecto | Licencia | Qué aporta | Qué se toma (idea) | Qué se descarta |
|---|---|---|---|---|
| **Ghostfolio** (`ghostfolio/ghostfolio`) | AGPL-3.0 | Modelo `Account` (con `currency`, `platform`, saldos por fecha `AccountBalance`), `Order` (`BUY`, `SELL`, `DIVIDEND`, `FEE`, `INTEREST`, `LIABILITY`; `quantity`, `unitPrice`, `fee`), `SymbolProfile` (`isin`, `assetClass`/`assetSubClass`, fuente de datos por activo), `MarketData` (`marketPrice` por fecha), rentabilidad ROAI | Separar **perfil del instrumento** de **actividad**; precios en tabla propia por fecha con la fuente registrada; saldos de cuenta por fecha para conciliar | Una sola pata por actividad (no sirve para permutas cripto↔cripto ni traspasos); `Float` para dinero; usuario multi-tenant |
| **Portfolio Performance** (`portfolio-performance/portfolio`) | EPL (el repositorio indica EPL-1.0) | Cuenta de valores + cuenta de efectivo de referencia; 15 tipos de transacción (Compra, Venta, Entrega entrante/saliente, **Traspaso de valores**, Dividendo, Ingreso, Retirada, Intereses, Gastos, Impuestos, …); **TTWROR** (valoración diaria; aportaciones al inicio del día y retiradas al final) y **TIR/IRR**; **FIFO** o media móvil; el traspaso de valores conserva fecha y precio de compra originales | Flujos externos = ingreso/retirada/entregas; **TTWROR diario encadenado** para "lo que pone el mercado"; **XIRR** para el rendimiento del dinero aportado; el traspaso **conserva coste y fecha** (justo lo que exige el traspaso de fondos en España) | La cuenta de efectivo obligatoria por cuenta de valores (aquí el efectivo es un instrumento más, `EUR`); formatos propios de importación |
| **Rotki** (`rotki/rotki`) | AGPL-3.0 | Eventos con **tipo y subtipo** (Trade Spend/Receive/Fee, Transfer, Staking Reward, Receive Airdrop, Exchange Transfer…) y su tratamiento fiscal; método de coste (FIFO por defecto, LIFO, HIFO, ACB); permutas cripto↔cripto como **dos patas** (gasto y recepción) con orden de secuencia; transferencias entre cuentas propias **no imponibles**; comisión incluida en el coste de adquisición | Evento con **dos patas** y comisión explícita; separar **transferencia propia** (no tributa) de **disposición**; recompensas/airdrops como **ingreso valorado al recibir**; marcar eventos para revisión | Los subtipos de DeFi/EVM; reglas alemanas por defecto; el pool de coste de Rotki **no documenta** si es global o por cuenta: aquí es **global por activo** por la norma española (§7.2) |

Conclusión de diseño: una **transacción con hasta dos patas (activo y contrapartida), comisión y retención explícitas**; efectivo como instrumento; **lotes FIFO** derivados; transferencias enlazadas; valoración en EUR con la fuente registrada.

## 4. Arquitectura

```
Registro rápido (web) ─┐                              ┌─ /patrimonio, /patrimonio/[instrumento]
Importadores (CLI) ────┼─► Supabase: pf_transactions ─┼─ /patrimonio/movimientos, /importar, /conciliacion
  (vista previa web)   │   pf_instruments, pf_accounts│─ /patrimonio/fiscal, /analizador
Precios (botón web) ───┘   pf_prices, fx_daily        │
                                  │                   │
                  web/lib/wealth (TypeScript, funciones puras, en el servidor)
                  saldos · lotes FIFO · plusvalías · TWR/XIRR · análisis
```

- **Núcleo en TypeScript** (`web/lib/wealth/`): `money.ts` (decimales), `ledger.ts` (saldos), `lots.ts` (FIFO), `valuation.ts`, más adelante `tax-es.ts`, `performance.ts` (TWR, XIRR), `allocation.ts` y `analyzer/` (ANALYZER.md); **funciones puras** con tests de casos hechos a mano (`vitest`). **Python** (`pipeline/src/radar/wealth/`): `importers/` (P2, locales, uno por formato), `probe.py` y `analyzer_params.py` (validación de `analyzer_rules_v1.yaml`, que la web lee también con su propio test de equivalencia).
- **Independencia del radar**: no importa nada de `strategy/` salvo en el analizador (que reutiliza `features/`, `strategy/exits.py`, `strategy/stops.py` y `regime.py` **sin modificarlos**). El radar no lee ninguna tabla `pf_*`. Los módulos comunes se **extraen** (p. ej. el cliente de Supabase, `LlmClient`, `Notifier`, el limitador de proveedores) **sin cambiar su comportamiento** y sin retrasar los jobs semanal y diario del radar (cada extracción, en su propio commit, con los tests del radar en verde).
- **Dónde se calcula** (decidido el 2026-11-13, ADR-0006 §4): **en el servidor de la web, a petición, con funciones puras en TypeScript** (`web/lib/wealth/`, `decimal.js`). El libro es pequeño (~1.300 filas): saldos, lotes FIFO, plusvalías y rendimiento se calculan al abrir cada página a partir de `pf_transactions` y `pf_prices`, de modo que no hay tablas derivadas que puedan divergir del libro. **No hay jobs programados**: los precios se actualizan con el botón **«Actualizar precios»** de `/patrimonio` (Server Action que llama a las fuentes y guarda en `pf_prices`) y la curva histórica (`pf_snapshots`) con **«Recalcular histórico»**.
- **Prefijo `pf_`** en todas las tablas nuevas (el radar ya tiene `prices_daily`, `positions`, `fills`, `settings`, `theses`). `fx_daily` (EURUSD del BCE) se **reutiliza**.
- **Web**: Server Components por defecto; Client Components solo para gráficos y formularios; Tailwind + shadcn/ui; sin estado global. Misma `requireUser()`/RLS con la allowlist (`private.is_allowed()`).
- **Sin jobs**: el módulo no añade workflows (GitHub Actions no es fiable para él). Los botones de la web hacen el trabajo; si más adelante se quisiera automatizar, un cron de Vercel llamaría a la misma Server Action, y **no se activaría sin autorización** (punto de parada 3).

## 5. Modelo de datos (Supabase, RLS con la allowlist)

Convenciones de SPEC §5: `snake_case`, `timestamptz` en UTC, importes en EUR salvo sufijo, RLS activada en todas con política `private.is_allowed()` (lectura y escritura del propietario; el pipeline usa la service role). Nombres de la petición original → nombres reales: `accounts`→`pf_accounts`, `instruments`→`pf_instruments`, `transactions`→`pf_transactions`, `transfer_links`→`pf_transfer_links`, `prices_daily`→`pf_prices`, `snapshots`→`pf_snapshots`, `target_allocation`→`pf_target_allocation`, `analyses`→`pf_analyses`, `audit_log`→`pf_audit_log`.

### 5.1 Cuentas e instrumentos

```sql
pf_accounts(id uuid pk, entity text,               -- bróker de fondos, bróker de valores, exchange, wallet fría…
            name text, kind text,                  -- broker | banco | exchange | wallet | radar
            currency text default 'EUR',
            bucket text,                           -- vida | medio | largo
            status text default 'active',          -- active | closed | to_confirm
            notes text, created_at timestamptz)
pf_instruments(id uuid pk, kind text,              -- fondo | accion | etf | cripto | efectivo
               isin text null, ticker text null, coingecko_id text null,
               name text, currency text,
               price_source text,                  -- alpaca | coingecko | nav_gestora | manual | none
               analyzer_profile text,              -- nucleo | radar | libre (ANALYZER §1)
               sp500 boolean default false,
               unique(isin), unique(coingecko_id))
```

El **efectivo** es un instrumento (`kind='efectivo'`, EUR): así una compra tiene dos patas y el saldo de efectivo sale del libro. `bucket` (cubo) es de la **cuenta**; la asignación por cubo de un instrumento sale de dónde está.

### 5.2 Transacciones

```sql
pf_transactions(
  id uuid pk,
  account_id uuid fk,
  type text not null,                    -- ver §6
  occurred_at timestamptz not null,      -- UTC
  occurred_tz text not null,             -- zona de origen, p. ej. 'Europe/Madrid'
  instrument_id uuid fk,                 -- pata principal
  quantity numeric(38,18) not null,      -- CON SIGNO: + entra en la cuenta, − sale
  price numeric(38,18) null,             -- por unidad, en price_ccy
  price_ccy text null,
  counter_instrument_id uuid null,       -- contrapartida (efectivo o el otro activo de una permuta)
  counter_quantity numeric(38,18) null,  -- CON SIGNO, de signo contrario a `quantity` en compras/ventas/permutas
  fee numeric(38,18) not null default 0, -- ≥ 0, en fee_instrument_id
  fee_instrument_id uuid null,
  withholding_eur numeric(20,8) not null default 0,   -- retención a cuenta (p. ej. 19 % en intereses bancarios en España)
  fx_eur numeric(20,10) null,            -- EUR por unidad de price_ccy el día de la operación (BCE si es USD)
  value_eur numeric(20,8) null,          -- valor de la pata principal en EUR
  value_source text null,                -- 'trade' | 'ecb' | 'coingecko:<id>:<fecha>' | 'manual'
  source text not null,                  -- 'manual' | 'seed_csv' | nombre de importador futuro
  source_id text not null,               -- id estable en el origen; en manual, uuid
  status text not null default 'ok',     -- ok | revisar
  review_reason text null,
  adjust_reason text null,               -- OBLIGATORIO si type='ajuste' (CHECK)
  notes text null,
  created_at timestamptz default now(), created_by text,
  unique(source, source_id))
```

**Saldo derivado** de `(cuenta, instrumento)` = Σ `quantity` donde `instrument_id` coincide + Σ `counter_quantity` donde `counter_instrument_id` coincide − Σ `fee` donde `fee_instrument_id` coincide. `counter_quantity` es lo que la plataforma cobró **antes** de la comisión (la comisión siempre va **encima**; si el extracto da un total que ya la incluye, el importador resta la comisión). Las cantidades se guardan **netas de lo que la plataforma ya descontó**; la comisión se registra aparte y por defecto en EUR (en cripto, en el propio activo si el exchange la cobra así). No existe `UPDATE` de saldos.

### 5.3 Enlaces, precios, instantáneas, objetivo, conciliación

```sql
pf_transfer_links(id uuid pk,
  kind text,                       -- own_transfer (envío↔recepción propia) | fund_switch (traspaso salida↔entrada)
  out_tx uuid fk, in_tx uuid fk null,
  quantity_out numeric(38,18), quantity_in numeric(38,18) null,
  status text,                     -- confirmed | proposed (pendiente de confirmar) | unmatched (salida sin pareja)
  matched_by text,                 -- txid | amount_window | manual
  txid text null, network_fee numeric(38,18) default 0, notes text)
pf_prices(instrument_id uuid, date date, price numeric(38,18), currency text,
          source text, fetched_at timestamptz, is_stale boolean, pk(instrument_id, date))
pf_snapshots(date date, scope text, scope_id text,   -- scope: total | account | bucket | instrument | type | currency
             value_eur numeric(20,8), invested_eur numeric(20,8), net_flow_eur numeric(20,8),
             pk(date, scope, scope_id))
pf_target_allocation(scope text, scope_id text, target_pct numeric(7,4), valid_from date,
                     pk(scope, scope_id, valid_from))     -- la rellena el propietario. scope: 'nucleo' (scope_id = fondo; los pesos del núcleo suman 100) | 'bucket' (vida|medio|largo; suman 100) | 'type'.
                                                          -- Si los pesos vigentes de un scope no suman 100 %, la web lo avisa explícitamente.
pf_balance_checks(id uuid pk, account_id uuid, instrument_id uuid, as_of date,
                  reported_quantity numeric(38,18), source text, notes text)   -- "último saldo real" que indica el propietario
-- lotes FIFO y disposiciones NO se almacenan: se derivan al vuelo del libro (web/lib/wealth/lots.ts)
pf_import_batches(id, source, file_sha256, status, rows jsonb, created_at)  -- preparación y vista previa (§9)
pf_recurring_templates(id, name, kind, payload jsonb, schedule text)         -- plantillas recurrentes (P4)
pf_analyses / pf_analysis_outcomes / pf_analysis_requests                    -- ANALYZER.md
pf_audit_log(id bigserial, at timestamptz, table_name text, row_id uuid, action text, old jsonb, new jsonb, reason text)
```

### 5.4 Restricciones (CHECK) e invariantes

- `quantity ≠ 0`; `fee ≥ 0`; `adjust_reason` no vacío si `type='ajuste'`; `type` ∈ lista de §6; `fx_eur > 0`.
- En `compra`/`venta`/`permuta`: `counter_instrument_id` y `counter_quantity` obligatorios, de signo contrario.
- `unique(source, source_id)` (idempotencia).
- Todo `traspaso_salida`/`envio` sin pareja confirmada aparece en la **cola de incidencias**.

### 5.5 Inmutabilidad y rastro

- Las transacciones **no se borran ni editan en silencio**: un trigger `BEFORE UPDATE OR DELETE` escribe en `pf_audit_log` el antes y el después (y el `reason`, obligatorio desde la web) y solo entonces permite la operación. Editar = historial; las correcciones de saldo, **`ajuste` con motivo**.
- `pf_analyses` (y sus mediciones) son **solo inserción**, con trigger como `signals`.
- `pf_snapshots` (curva histórica) es derivado: el botón «Recalcular histórico» lo **reconstruye por completo** a partir de las transacciones y los precios (idempotente), de modo que nunca diverge del libro. Los lotes FIFO y las disposiciones no se guardan.

## 6. Tipos de transacción

| Tipo | Efecto en el libro | Fiscal (España, orientativo) |
|---|---|---|
| `compra` | `instrument +q`, contrapartida (efectivo u otro activo) `−`; comisión | Crea lote (coste = pago + comisión) |
| `venta` | `instrument −q`, contrapartida `+`; comisión | **Transmisión**: ganancia/pérdida = valor de transmisión − comisión − coste FIFO |
| `aportacion` | efectivo `+` desde **fuera del perímetro** | Flujo externo (sin efecto fiscal) |
| `retirada` | efectivo `−` hacia fuera del perímetro | Flujo externo |
| `nomina_entrada` | efectivo `+` en una cuenta (banco) | Flujo externo; sin efecto fiscal en el módulo |
| `dividendo` | efectivo `+` (bruto) y `withholding_eur` | Rendimiento del capital mobiliario; retención a cuenta; en dividendos de EE. UU. la retención en origen se anota para la deducción por doble imposición (**PROVISIONAL**) |
| `interes` | efectivo `+` | Rendimiento del capital mobiliario (bruto) |
| `retencion` | retención independiente (si el extracto la da en línea aparte) | Pago a cuenta |
| `comision` | `fee` suelta (custodia, red de una transferencia) | Gasto: se suma al coste/resta al valor de transmisión de la operación a la que pertenezca; si no pertenece a ninguna, informativa |
| `traspaso_salida` / `traspaso_entrada` | **solo `kind = 'fondo'`** (nunca `etf`, acción ni cripto): sale de un fondo y entra en otro **conservando coste y fecha de adquisición**; enlace `fund_switch` | **No tributa** (art. 94.1.a LIRPF); el coste y la antigüedad pasan al fondo de destino, lote a lote (FIFO) |
| `envio` / `recepcion` | **cripto** entre cuentas propias (exchange↔wallet↔exchange); enlace `own_transfer` | **No tributa**; la comisión de red del envío es gasto (**PROVISIONAL**: se resta del valor de transmisión de la última disposición del lote enviado; hasta decidirlo, se registra y no se computa) |
| `recompensa` / `staking` / `airdrop` | el activo `+` sin pago | **Ingreso** valorado en EUR al recibirlo (§7.3); marcado `revisar`; crea lote con ese coste |
| `permuta` | cripto↔cripto (incluidas stablecoins): dos patas | **Transmisión** del activo entregado y **adquisición** del recibido (§7.2) |
| `ajuste` | corrige saldo o coste con **motivo obligatorio**; puede llevar `fecha de adquisición` y coste | Lotes con `status='revisar'` hasta confirmarse |

## 7. Reglas fiscales (España) — orientativas

> Todo lo de esta sección es **PROVISIONAL y orientativo**: se basa en la normativa del IRPF (Ley 35/2006) y en la doctrina de la DGT tal como la conoce el propietario; **debe contrastarlo con un asesor** antes de usarlo en una declaración. El módulo calcula y muestra; **no marca nada como "declarado"**.

### 7.1 Fondos de inversión (FIFO por ISIN)

- **FIFO por ISIN**: las participaciones vendidas son las más antiguas del mismo ISIN (art. 37.2 LIRPF).
- **Traspaso entre fondos**: no tributa; el destino **hereda coste y fechas** de los lotes de origen, en proporción a las participaciones traspasadas (`fund_switch`). El valor de reembolso de la salida **no** es el coste del destino (el coste es el de adquisición original). Un traspaso sin confirmar se modela como `fund_switch` con `status='proposed'` ("pendiente de confirmar") para no inventar cantidades ni fechas.
- **Ajustes sin origen**: si falta la fecha o el coste original de participaciones previas, se registra como `ajuste` con motivo "origen pendiente", marcado `revisar`, y el informe fiscal lo lista como incidencia.
- **Solo los fondos se traspasan; un ETF no** (art. 94 LIRPF). Un ETF, aunque sea UCITS y se contrate en el mismo bróker que un fondo, **tributa como una acción**: cambiar de un ETF a otro es una **venta** (transmisión con ganancia o pérdida) más una **compra**. Blindaje en tres capas, para que nunca se conceda diferimiento a algo que no es un fondo: (1) el formulario de «Traspaso entre fondos» solo admite `kind = 'fondo'` en origen y destino y explica el motivo si se elige un ETF (`switchKindError`, `web/lib/wealth/tax-rules.ts`); (2) un trigger de base de datos rechaza cualquier `traspaso_salida`/`traspaso_entrada` cuyo instrumento no sea `fondo` (migración `wealth_guards`), y otro obliga a que un enlace `fund_switch` empareje `traspaso_salida` con `traspaso_entrada` (y `own_transfer`, `envio` con `recepcion`); (3) el motor de lotes, si recibiera un traspaso de un no-fondo (p. ej. un importador defectuoso), **no** traslada coste: lo deja en tránsito y lanza la incidencia `traspaso_no_fondo` pidiendo registrarlo como venta + compra.
- **Regla antiaplicación de pérdidas** (art. 33.5.f LIRPF): una pérdida patrimonial no computa si se recompran valores **homogéneos** dentro de una ventana alrededor de la venta. **El plazo depende de la clase de activo** (`washSaleRule`, `web/lib/wealth/tax-rules.ts`):

  | `kind` | Ventana (antes y después de la venta) | Tratamiento |
  |---|---|---|
  | `accion`, `etf` | **2 meses** (valores admitidos a negociación en mercados oficiales) | aviso |
  | `fondo` | **1 año** (participaciones no cotizadas) | aviso |
  | `cripto` | sin norma clara; **aviso orientativo aparte**, etiquetado como tal (no se mezcla con el cómputo de las clases anteriores) | aviso orientativo |
  | `efectivo` | no aplica | — |

  **PROVISIONAL**: el módulo **avisa**, no aplica el diferimiento automáticamente (V2 del roadmap del radar prevé el aviso; V6 de la estrategia ya evita recomprar dentro de los dos meses). La ventana es inclusiva y se calcula por fechas de calendario (`washSaleWindow`).

### 7.2 Cripto (FIFO global por activo)

- **FIFO GLOBAL por activo**: un único pool por criptomoneda **entre todas las plataformas y wallets** del propietario (no por exchange). Un `envio`/`recepcion` propio no toca el pool.
- **Cada venta y cada permuta cripto↔cripto** (incluidas las stablecoins USDT/USDC) es una **transmisión** con ganancia o pérdida en EUR: valor de transmisión (EUR del día) − comisión − coste FIFO. La pata recibida es una **adquisición** con coste = ese mismo valor en EUR.
- **Valoración en EUR de operaciones contra USDT/USDC**: con el precio histórico del día; fuente **CoinGecko** (registrada en `value_source`). **Riesgo a verificar en P1**: el plan gratuito de CoinGecko limita la historia diaria (≈ 365 días); las operaciones desde febrero de 2024 podrían exigir otra fuente o un plan de pago (punto de parada 2 si no hay fuente gratuita fiable).
- **Comisiones**: la comisión de compra se suma al coste; la de venta resta del valor de transmisión.
- **Sin pareja**: `envio` sin `recepcion` conciliada = **"salida a wallet propia sin conciliar"** (cola de incidencias); el pool no cambia.
- **Modelo 721 / otros avisos informativos** (saldos en el extranjero): fuera de alcance; se anotan como aviso **PROVISIONAL** si el valor en exchanges extranjeros supera el umbral legal.

### 7.3 Recompensas, Earn y airdrops

Se valoran en **EUR al recibirlos** y se registran como **ingreso** (`income_eur`) y como **lote** con ese coste. **Clasificación PROVISIONAL** (rendimiento del capital mobiliario frente a ganancia patrimonial según el caso): se guardan como "ingreso a clasificar" y se marcan `revisar`.

### 7.4 Acciones y efectivo

- **Acciones**: FIFO por valor; comisión en el coste; EUR del día de la operación; en cuentas en USD, valoración con el BCE (`fx_daily`).
- **Efectivo remunerado**: intereses **mensuales con retención**: `interes` por el bruto y `withholding_eur`, sin saldo propio editable.

### 7.5 Informe por año

`/patrimonio/fiscal` agrupa por **ejercicio** (2024, 2025 y 2026, **por separado**) con exportación a CSV:

| Bloque | Contenido |
|---|---|
| Transmisiones | una fila por disposición de lote: activo, fechas de adquisición y de transmisión, valor de transmisión, coste, comisiones, resultado en EUR, plataforma |
| Rendimientos | dividendos, intereses, recompensas: bruto, retención, neto |
| Resumen | ganancia/pérdida **neta** por categoría (fondos, acciones, cripto) y total; **sin** aplicar compensaciones entre categorías ni límites (**PROVISIONAL**) |
| Incidencias | lotes `revisar`, salidas sin conciliar, traspasos por confirmar, avisos de dos meses |

Cabecera fija: "Orientativo. No sustituye a un asesor. Estado: calculado, **no declarado**."

**Implementación (2026-11-13):** `web/lib/wealth/tax-es.ts` (puro) deriva el informe de `deriveLots` en cada carga. El ejercicio sigue la fecha de **España** (no UTC). El coste incluye la comisión de compra; el valor de transmisión se muestra bruto de la comisión de venta y el resultado ya la descuenta. Un ajuste manual no es una transmisión (solo incidencia). Las recompensas, el staking y los airdrops figuran en Rendimientos por su valor en EUR, marcados «pendiente de clasificar». El aviso de recompra (art. 33.5.f: 2 meses en acciones y ETF, 1 año en fondos, aviso aparte en cripto) busca compras del mismo activo en la ventana, sin contar los lotes vendidos en la propia operación; **solo avisa**, nunca excluye la pérdida. Limitación (P4): si la comisión de venta se paga en cripto y no en EUR, el resultado es correcto pero la columna «Comisión» muestra 0 y el valor de transmisión aparece neto de ella. Los ejercicios van de 2024 al año en curso (fecha de España) más cualquier año con movimientos. El CSV usa `;`, coma decimal y BOM (`/patrimonio/fiscal/csv?ano=2025`).

## 8. Cálculos

| Cálculo | Definición |
|---|---|
| **Valor** por posición, cuenta, cubo, tipo, divisa y total | cantidad derivada × último precio en EUR (`pf_prices`; USD con `fx_daily`); el efectivo vale su saldo |
| **Lotes FIFO** | cada compra/entrada crea un lote (cantidad, coste EUR, fecha de adquisición); ventas y permutas consumen lotes por orden de fecha; `fund_switch` traslada lotes con su coste y fecha; derivado, reconstruible |
| **Plusvalías latentes y realizadas** | latente = valor de mercado − coste de lotes abiertos; realizada = Σ `pf_disposals` |
| **TWR** | encadenado diario sobre el valor del perímetro; flujos externos = `aportacion`, `retirada`, `nomina_entrada` (entran al **inicio** del día, salen al **final**, convención de Portfolio Performance). Periodos: 1M, 3M, YTD, 1A y desde el inicio |
| **XIRR** | tasa interna con los flujos externos fechados y el valor final; mismos periodos |
| **Aportaciones frente a rendimiento de mercado** | Δ valor = aportaciones netas + rendimiento; rendimiento = Δ precio de mercado + dividendos/intereses − comisiones (la parte de "lo que pone el mercado") |
| **Dividendos e intereses** | brutos y netos de retención, por periodo |
| **Desviación frente a `target_allocation`** | peso actual − objetivo por fondo del núcleo y por cubo, en pp |
| **Comparación** | frente a MSCI World y SPY **en EUR** (**PROVISIONAL**: MSCI World con el ETF `URTH` de Alpaca × EURUSD, o el propio fondo iShares Developed World del núcleo; SPY × EURUSD) |
| **Flujo interno** | movimientos entre cuentas propias (incluido el efectivo) se enlazan como transferencias y **no** son flujos externos |

El **perímetro** es el conjunto de cuentas registradas; todo lo que cruza su frontera es un flujo externo.

## 9. Importación

> **Alcance implementado.** El módulo puede arrancar a partir de las posiciones actuales mediante `radar load-positions` (`pipeline/src/radar/wealth/load_positions.py`, con tests sobre CSV sintético): lee `data/private/imports/posiciones_actuales.csv` (con cantidad, coste total FIFO firme en EUR y fechas), muestra la **vista previa** (un lote por fila) y escribe un SQL **idempotente** bajo `data/private/` (`on conflict (source, source_id) do nothing`) que se aplica a Supabase. Cada lote es una `aportacion` de EUR a la cuenta más una `compra` que gasta exactamente ese efectivo, de modo que el **efectivo queda en 0** y no hay incidencias; el coste total de cada posición es el del CSV (los costes por compra se reparten proporcionalmente a unidades × precio para cuadrar exactamente con él). Donde el CSV no desglosa los lotes, se carga **un lote agregado** fechado en la primera compra y marcado en las notas. Lo que sigue en esta sección describe el diseño futuro de importadores de extractos.

Un importador **propio y probado** por formato (en `radar/wealth/importers/`), siempre **local** (el extracto no sale del ordenador): lee el fichero original de `data/private/imports/`, normaliza, **descarta campos sensibles** (IBAN, dirección, tarjetas de terceros) y deja las filas en `pf_import_batches` con estado `staged`. La web muestra la **vista previa** (filas nuevas, duplicados, sin clasificar, conflictos) y solo con la confirmación del usuario se insertan en `pf_transactions` (`insert … on conflict (source, source_id) do nothing`: idempotente).

Detección de duplicados: (1) por `(source, source_id)`; (2) **heurística** entre fuentes: misma cuenta, activo, cantidad ±tolerancia y ventana de ±1 día. La vista previa los lista y exige decisión.

## 10. Conciliación

- **De saldos**: por (cuenta, instrumento), saldo derivado frente al `pf_balance_checks` más reciente indicado por el usuario; diferencia, tolerancia (cripto: la comisión de red; fondos: 0,000001 participaciones) y estado. Una diferencia no se "corrige": se explica con un movimiento o se registra un `ajuste` con motivo.
- **De transferencias**: por activo, cantidad (con tolerancia por comisión de red), ventana temporal y **TxID** si existe. Una salida sin pareja queda como "salida a wallet propia sin conciliar"; una pareja propuesta (`proposed`) se confirma a mano.

## 11. Privacidad

1. `data/private/` y `posiciones/` en `.gitignore` **desde el primer commit**.
2. Los extractos originales **no** se suben a git, ni a Storage, ni a Supabase sin procesar. En Supabase solo entran filas normalizadas (§9), sin IBAN, dirección postal ni movimientos de tarjeta de terceros.
3. **Tests con fixtures sintéticas** (cada formato con filas inventadas que reproducen su estructura): ningún dato real en el repositorio.
4. Las direcciones de wallets propias nunca se guardan en el repositorio público; cualquier nota privada vive solo en Supabase protegida por RLS.
5. Secretos solo en variables de entorno; `.env.example` al día.

## 12. Precios (gratis; verificar con `radar probe-portfolio`)

| Activo | Fuente prevista | Estado |
|---|---|---|
| Acciones y ETF (p. ej. NVDA, URTH) | **Alpaca** (ya configurada) | verificada con el probe |
| **Fondos de inversión** | valor liquidativo desde Yahoo Finance (resolución por ISIN), o **manual con aviso de antigüedad** | **PROVISIONAL** (fuente no oficial) |
| Cripto | **Yahoo Finance** (`BTC-EUR`, `ETH-EUR`) y **CoinGecko** (`coingecko_id`) | verificada con el probe (CoinGecko gratis limitado a 365 días) |
| EURUSD | **BCE** (`fx_daily`, ya existe) | OK |

`radar probe-portfolio` (Python, local, con las claves del `.env`) comprueba cada fuente con datos reales y anota el resultado en el ADR-0006 (como `radar probe` en ADR-0002); los adaptadores de la web implementan solo lo verificado, y se ejecutan con el botón **«Actualizar precios»**. Un precio con más de N días (`nav_stale_days` para fondos) se marca `is_stale` y se avisa.

## 13. Registro rápido

Botón global **"+ Movimiento"** (modal, usable en móvil) con formularios simples:

| Formulario | Genera |
|---|---|
| Nómina → cuenta | `nomina_entrada` |
| Aportación a fondo | `aportacion` + `compra` del fondo (dos filas enlazadas en un solo envío) |
| Compra / venta | `compra`/`venta` con efectivo como contrapartida y comisión |
| Traspaso entre fondos | par `traspaso_salida`/`traspaso_entrada` con enlace `fund_switch` |
| Envío entre cuentas cripto | par `envio`/`recepcion` con enlace `own_transfer` |
| Ajuste de saldo | `ajuste` con motivo obligatorio |

Validación fuerte (cuenta/activo coherentes, importe > 0, fecha no futura, comisión ≥ 0, saldo no negativo salvo ajuste explícito), **aviso de duplicado** (misma cuenta, activo, cantidad y día), **plantillas recurrentes** (aportación mensual según `pf_target_allocation`, P4) y **edición con historial** (`pf_audit_log`, motivo obligatorio).

## 14. Páginas

Mismo estilo sobrio del radar, legible en móvil, en español.

| Ruta | Contenido |
|---|---|
| `/patrimonio` | Botones «Actualizar precios» y «Recalcular histórico»; total; evolución con aportaciones superpuestas; asignación por tipo, cubo, cuenta y divisa; posiciones; incidencias |
| `/patrimonio/[instrumento]` | Gráfico con mis operaciones, historial, P&L y botón **ANALIZAR** |
| `/patrimonio/cuentas/[id]` | Saldos, movimientos y conciliación de la cuenta |
| `/patrimonio/movimientos` | Libro completo, filtros, edición con historial |
| `/patrimonio/importar` | Vista previa y confirmación de importaciones |
| `/patrimonio/conciliacion` | Saldos y transferencias por conciliar |
| `/patrimonio/fiscal` | Informe por año y exportación a CSV |
| `/patrimonio/analizador` | Tasa de acierto de los veredictos (ANALYZER §7) |

## 15. Fases (resumen; el detalle y las casillas, en `ROADMAP.md`)

| Fase | Contenido | Rama |
|---|---|---|
| **P0** | Esta especificación, `ANALYZER.md`, `analyzer_rules_v1.yaml` con instantánea, ADR-0006 | `patrimonio-p0` |
| **P1** | Modelo y migraciones, registro rápido, precios y `probe-portfolio`, `/patrimonio` y detalle | `patrimonio-p1` |
| **P2** | **Simplificada**: carga de posiciones iniciales desde CSV privado (`radar load-positions`); conciliación por cuenta con `pf_balance_checks` queda opcional | `patrimonio-p2` |
| **P3** | Fiscal y analizador | `patrimonio-p3` |
| **P4** | Extras: exposición real, aportación inteligente, simulador vender/traspasar, Monte Carlo por cubo, contrafactual "todo en MSCI World", estrés, calendario, diario de tesis, alertas y resumen mensual por Telegram | `patrimonio-p4` |

**Puntos de parada** (se para y se pregunta): (1) falta un extracto que no tengo; (2) ninguna fuente gratuita fiable para el valor liquidativo de los fondos; (3) antes de activar jobs o alertas nuevos en producción; (4) el periodo de test del backtest del radar.

## 16. Decisiones PROVISIONAL (resumen)

1. (Resuelta) Cálculos en TypeScript en el servidor de la web y actualización por botones (§4, ADR-0006 §4).
2. Clasificación fiscal de recompensas/Earn/airdrops (§7.3) y de la comisión de red de un `envio` (§6).
3. Regla de dos meses/un año: solo aviso (§7.1).
4. Resumen fiscal sin compensaciones entre categorías (§7.5).
5. Benchmarks: MSCI World con `URTH` × EURUSD (o el fondo del núcleo) y SPY × EURUSD (§8).
6. Importes estimados en órdenes de fondos marcados como `revisar` hasta contrastarlos (§9).
7. Fuente de precios de cripto históricos y de NAV de fondos (§12), pendientes del probe.
8. Dónde corre el motor del analizador para el perfil `RADAR` (ANALYZER §6; `NUCLEO` y `LIBRE` en TypeScript).
9. Librería decimal de la web (P1).
