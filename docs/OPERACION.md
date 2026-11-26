# OPERACION.md — Cómo se opera el radar día a día

GitHub Actions no se usa (ADR-0007): los trabajos se lanzan a mano desde tu PC. Requisitos: el repositorio clonado **fuera de OneDrive** (p. ej. `C:\dev\radar`), el archivo `.env` en la raíz con las claves y `uv` instalado a nivel de usuario.

## Rutina

| Cuándo | Qué | Cómo |
|---|---|---|
| **Cada lunes a las 8:00**, con el cierre del viernes (tarea «Radar semanal»; a mano, cualquier momento entre el cierre del viernes y la apertura del lunes) | Ejecución semanal: precios, fundamentales, puntuación, señales, resumen por Telegram, analista LLM, revisión crítica de las señales nuevas, registro de atención y una hora de backfill de Tiingo | Automático; a mano, doble clic en `scripts\Radar-semanal.cmd` (~45 min) |
| Cada día hábil, **si hay señales pendientes, posiciones del radar o acciones en tu patrimonio** | Estados de las señales, stops, avisos de resultados; y un mensaje de contexto: resultados y 8-K de tus acciones, y valores en vigilancia que hoy cumplen el retroceso (solo informativo) | Doble clic en `scripts\Radar-diario.cmd` (~3 min) |
| **Una noche al mes** | Histórico de Tiingo para el backtest (cupo de 500 símbolos al mes) | Doble clic en `scripts\Radar-backfill-noche.cmd` antes de dormir (10 h) |
| Cuando quieras, entre semana | Vista del día: embudo y retroceso de todo el índice con el último cierre (no genera señales) | Botón «Calcular vista del día» en `/dia`; lo recoge la tarea «Radar vista del dia» o doble clic en `scripts\Radar-vista-del-dia.cmd` |
| Cuando quieras | Precios, métricas y análisis del patrimonio | Botones «Actualizar precios», «Actualizar métricas» y «Analizar» en la web |

**Tareas programadas de Windows.** Tareas del Programador de tareas, de tu usuario y sin permisos de administrador, que lanzan `scripts\radar.ps1`:

| Tarea | Cuándo | Qué ejecuta | Cómo se crea |
|---|---|---|---|
| `Radar semanal` | **Lunes, 8:00** (hora de Madrid), con el cierre del viernes; desde el 2026-11-20 | `radar.ps1 semanal` | Doble clic una vez en `scripts\Programar-semanal.cmd` |
| `Radar diario` | Martes a sábado, 8:00 (tras cada cierre de EE. UU.) | `radar.ps1 diario` | A mano en el Programador de tareas (no hay script) |

**Por qué el lunes y no el viernes por la mañana.** El semanal toma como `t` la última sesión cerrada que hay en los datos (STRATEGY: la última sesión de la semana, normalmente el viernes). El viernes a las 8:00 de Madrid son las 2:00 en Nueva York: calcularía con el cierre del jueves y registraría señales distintas de las del backtest. El lunes a las 8:00 ya tiene el cierre del viernes y termina (~45 min) mucho antes de introducir las órdenes (O2, lunes a las 15:30).

Solo corren con la sesión iniciada. Si el PC estaba apagado a esa hora, se lanzan al encenderlo («ejecutar lo antes posible»); si eso pasa después de la apertura del lunes, revisa las órdenes antes de introducirlas. Los `.cmd` siguen sirviendo para lanzarlas a mano. Para verlas o pararlas: Programador de tareas → Biblioteca, o `Get-ScheduledTask "Radar*"`; para quitarlas: `Unregister-ScheduledTask "Radar semanal"`.

**Descarga de Tiingo de diciembre (una sola vez).** `scripts\Programar-backfill-diciembre.cmd` (doble clic) crea la tarea «Radar backfill diciembre»: el 2026-12-01 a las 07:00 (01:00 en Nueva York, con el cupo mensual ya renovado) lanza `radar.ps1 backfill -Horas 18`. Cada símbolo gasta 2 llamadas y el límite útil es de 45 por hora, así que los ~360 símbolos pendientes necesitan unas 16–17 horas (unas 730 llamadas, dentro del límite diario de 900). El PC tiene que estar encendido y con la sesión iniciada; si estaba apagado, la tarea arranca al encenderlo.

La página **`/estado`** de la web dice qué toca hacer: si falta el semanal, si hay precios antiguos o cuánto presupuesto del LLM queda. El panel principal muestra un aviso cuando algo requiere atención.

## Desde la terminal

```powershell
.\scripts\radar.ps1 semanal              # igual que Radar-semanal.cmd
.\scripts\radar.ps1 semanal -AsOf 2026-11-13
.\scripts\radar.ps1 semanal -SinBackfill
.\scripts\radar.ps1 diario
.\scripts\radar.ps1 backfill -Horas 10
.\scripts\radar.ps1 estado               # cobertura del histórico de Tiingo
.\scripts\radar.ps1 vista                # vista del día pendiente (lo que hace la tarea)
.\scripts\radar.ps1 vista -Ahora         # vista del día sin petición y sin esperar al semanal
```

Cada ejecución deja un log en `logs\` (no se sube a git). Si un paso falla, el script para, guarda el error en el log y avisa por Telegram.

## Si algo falla
- **«Falta el archivo .env»**: copia `.env.example` a `.env` y rellena las claves.
- **«No encuentro uv»**: instálalo a nivel de usuario siguiendo https://docs.astral.sh/uv/ (no requiere administrador).
- **El semanal falla en `dq`**: el informe de calidad de datos del log dice qué símbolo falla. No fuerces la publicación.
- **«Server disconnected» al publicar**: un corte de red con Supabase. La escritura lo reintenta 4 veces (hasta ~1 minuto) con una conexión nueva; si aun así falla, vuelve a lanzar el semanal (es idempotente). El script impide que el equipo entre en reposo mientras corre, pero no cierres la tapa del portátil.
- **El analista LLM falla**: no bloquea la semana. Mira `/estado` por si se ha agotado el presupuesto mensual.

## Contexto semanal (ADR-0015)

El semanal ya ejecuta `radar ingest short-interest` (últimos 45 días) y `radar ingest forensic` (últimos 30 días), sin bloquear la semana si fallan. La **primera vez**, tras aplicar la migración `20261116141844_context_funnel_short_forensic.sql`, carga el histórico:

```powershell
cd pipeline
uv run radar ingest short-interest --dias 400
uv run radar ingest forensic --desde 2023-11-01
```

El embudo y las medidas de contexto (`scores_weekly.funnel` y `.context`) aparecen a partir del siguiente `radar run scoring --publish`.

## Revisión crítica, vista del día y atención (ADR-0016)

- **Revisión crítica.** El semanal ejecuta `radar review --publish --notify` tras el analista LLM: una lectura escéptica del último 10-Q, los 8-K y las noticias de cada señal operable nueva, por Telegram y en `/ticker` y `/semana`. Es solo informativa (O4) y no bloquea la semana. Para repetirla: `uv run radar review --publish --symbols AAPL`.
- **Registro de atención.** El semanal ejecuta `radar ingest attention --publish` (~12 minutos): visitas a Wikipedia de 7 días frente a su media de 52 semanas y titulares de Finnhub de la semana, en `attention_weekly` y en `/ticker`. Es contexto: no entra en ninguna regla.
- **Vista del día.** El botón de `/dia` solo guarda una petición (una al día; si falla, se puede pedir otra). La calcula el PC:
  1. **Una vez**, doble clic en `scripts\Programar-vista-del-dia.cmd`. Crea la tarea «Radar vista del dia», de tu usuario y sin administrador: cada 15 minutos de 7:00 a 23:00 mira si hay una petición pendiente y, si la hay, actualiza precios, VIX y fundamentales, calcula el embudo con el último cierre y avisa por Telegram (~5–10 min). Si no hay petición, termina en segundos.
  2. Mientras corren el semanal o el diario (archivo `logs\radar.lock` de menos de 4 horas), la vista espera a la siguiente vuelta, porque comparten los cupos de Finnhub y EDGAR.
  3. Sin la tarea, la petición queda pendiente: `scripts\Radar-vista-del-dia.cmd` la calcula a mano. Para quitar la tarea: `Unregister-ScheduledTask "Radar vista del dia"`.

## Migraciones
Se aplican con `supabase db push` desde una máquina con la CLI de Supabase, o con el SQL en el editor del panel de Supabase. El nombre de cada archivo debe coincidir con la versión registrada en la base de datos (`supabase migration list`).

## Backtest (Fase 4)

Solo cuando la cobertura de precios de Tiingo llegue al 90 % (el comando se niega antes, sin gastar pruebas). **Cada ejecución cuenta** para el Sharpe deflactado: no lo lances «para ver».

```powershell
cd pipeline
uv run radar diagnostics --start 2014-01-01 --end 2018-12-31          # factores (§4), solo desarrollo
uv run radar backtest --start 2014-01-01 --end 2018-12-31 --modelo M6  # Estrategia A
uv run radar backtest --start 2014-01-01 --end 2018-12-31 --modelo M3  # ablación (M1..M6-eq)
uv run radar backtest --start 2014-01-01 --end 2018-12-31 --costes-x 2 # robustez: costes x2
uv run radar backtest --start 2014-01-01 --end 2018-12-31 --set exits.X2.k=3.6   # perturbación
uv run radar trials report --period development                       # DSR y PBO
```

El periodo de test (2022–2025) se rechaza siempre: se ejecuta una sola vez, tras ADR-0003.

