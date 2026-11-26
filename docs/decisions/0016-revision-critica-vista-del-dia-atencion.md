# ADR-0016 — Revisión crítica de las señales nuevas, vista del día bajo demanda y registro de atención

- **Fecha:** 2026-11-16
- **Estado:** aceptado (aceptado el 2026-11-16; información, sin efecto en ninguna regla)
- **Afecta a:** SPEC §4.2 (pasos 12b y 12c), §5 (tablas `signal_reviews`, `day_view_requests`, `day_view` y `attention_weekly`), §6 (`/dia`), §7 (revisión crítica). DATA §1 (Wikidata, visitas de Wikipedia y noticias de Finnhub). OPERACION (tarea «Radar vista del dia»). **No** afecta a STRATEGY ni a `strategy/`, `features/` o `scoring.py`

## Contexto

Las tres ideas aplazadas de la Ola 12 (ROADMAP, «Notas para fases futuras», 2026-11-16) se aprueban el 2026-11-16:

- No hay una revisión crítica de cada señal antes de ejecutarla. El analista LLM resume las presentaciones, pero no busca motivos para no comprar ahora.
- La estrategia es semanal y, entre sábados, no hay forma de ver cómo va el embudo con los últimos cierres.
- No se guarda ninguna medida de atención de los inversores. Si algún día se quiere evaluar, harán falta 6–12 meses de datos en vivo.

## Decisión

1. **Revisión crítica («abogado del diablo») de cada señal operable nueva** (`radar review`, después del analista en el semanal; tabla `signal_reviews`).
   - **Qué lee el modelo:**
     - el Item 1A de la parte II y el MD&A del último 10-Q, o el Item 1A del 10-K si no hay un 10-Q posterior;
     - hasta 5 8-K de los últimos 120 días (con el Exhibit 99.1 si es de resultados);
     - los titulares de Finnhub de 30 días;
     - el contexto del radar (avisos de ADR-0015 y alarmas forenses).
   - **Qué devuelve:** de 0 a 6 objeciones con gravedad, tipo y fuente citada, la principal y qué comprobar antes de ejecutar.
   - **Validación:** un esquema pydantic, y cada fuente tiene que ser una de las etiquetas entregadas. Los fallos se reintentan una vez.
   - **Coste:** comparte el tope diario y el presupuesto mensual con el analista.
   - **Alcance:** solo las señales operables de la última semana, nunca las sombras ni semanas de hace más de 10 días.
   - **Uso:** el resumen va por Telegram. El detalle está en `/ticker` y `/semana`. **Nunca cambia la señal.** Si el operador decide no ejecutar, lo anota en el diario (O4).
2. **Vista del día bajo demanda** (`/dia`; tablas `day_view_requests` y `day_view`; `radar run dayview`).
   - **Petición:** el botón solo guarda una petición. Como máximo hay una por día UTC, y Postgres lo impone con un índice único parcial. Una petición fallida no cuenta.
   - **Cálculo:** la tarea de Windows «Radar vista del dia» (cada 15 minutos, de 7:00 a 23:00, del usuario y sin permisos de administrador) la recoge. Actualiza precios, VIX y fundamentales, y ejecuta **el mismo** `compute_week` que el semanal con el último cierre.
   - **Qué guarda:** elegibilidad, rangos, embudo y contexto en `day_view`.
   - **Qué no toca:** nunca escribe `signals`, `signal_events`, `watchlist` ni `scores_weekly`. Las señales solo salen del semanal.
   - **Convivencia con el semanal:** mientras corren el semanal o el diario, la vista espera, porque comparten cupos de Finnhub y EDGAR.
3. **Registro semanal de atención** (`radar ingest attention`, después de la revisión; tabla `attention_weekly`; contexto en `/ticker`).
   - **Wikipedia:** visitas de personas, sin bots, al artículo de cada empresa en los 7 días que acaban en `t`, frente a la media de 7 días de las 52 semanas anteriores. La atención anómala se calcula como `ln((v₇ + 1) / (base + 1))`.
   - **Finnhub:** titulares distintos de la semana.
   - **Percentiles:** se guarda el percentil de cada medida en el universo.
   - **Uso:** nunca será regla sin un ADR posterior con backtest y registro de ablación (VALIDATION §5–6).

## Alternativas consideradas

- **Revisión crítica dentro del analista LLM** (más campos en su prompt): descartada. El analista no conoce las señales a propósito (SPEC §7) y se guarda en caché por presentación. La revisión sí sabe que hay una propuesta de compra y se repite por señal.
- **Vista del día en GitHub Actions o en Vercel:** descartada. Los minutos de Actions están agotados y no se usan (ADR-0007), y el pipeline de Python no corre en Vercel. Por eso el cálculo se hace en el PC, como el semanal.
- **13F de la SEC como medida de atención:** descartada para esto. Es trimestral, llega con 45 días de retraso y mide propiedad institucional, no atención.
- **Google Trends:** descartada. No tiene API oficial.
- **Sentimiento de noticias o redes de Finnhub:** son puntos de la API de pago. Wikipedia tiene histórico desde 2015, es de dominio público y permite reconstruir la medida hacia atrás si algún día se evalúa con backtest. Los titulares de Finnhub solo guardan un año, y por eso se registran desde ahora.

## Consecuencias

- **Semanal:** dos pasos más que no bloquean nada si fallan:
  - la revisión crítica, de 0 a 6 señales con 1–2 peticiones al LLM cada una;
  - la atención, con unas 3 consultas a Wikidata, ~500 a Wikimedia y ~500 a Finnhub (más los días sueltos de las semanas que llegan al tope), unos 12 minutos.
- **Finnhub:** cada respuesta trae como máximo unas 250 noticias. Si una semana llega a 200, se pide día a día. Si aun así un día llega al tope (NVDA la semana del 13-11-2026), se marca `news_capped` y la cifra es un mínimo.
- **Wikipedia:**
  - Exige un User-Agent descriptivo. Se usa uno genérico, sin datos personales, que se puede cambiar con `WIKIMEDIA_USER_AGENT`.
  - De 503 valores, 493 tienen artículo: por CIK o por ticker en NYSE o Nasdaq, solo si hay un único artículo. TKO es ambiguo y se queda sin él.
- **Vista del día:** necesita el PC encendido con la sesión iniciada y la tarea programada. Sin la tarea, el botón deja la petición pendiente, la web lo dice a los 30 minutos y `scripts\Radar-vista-del-dia.cmd` la calcula a mano.
- **Revisión crítica:** puede equivocarse o exagerar. La web enlaza cada objeción a su fuente y avisa de que hay que comprobarla.
