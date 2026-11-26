# ADR-0015 — Contexto semanal: embudo, SUE, MAX, posiciones cortas, alarmas forenses e insiders

- **Fecha:** 2026-11-16
- **Estado:** aceptado (aceptado el 2026-11-16; contexto, sin efecto en ninguna regla)
- **Afecta a:** SPEC §5 (`scores_weekly.funnel` y `.context`, tablas `short_interest` y `forensic_flags`), DATA §1 (FINRA y búsqueda de texto de EDGAR), PROPUESTA_MEJORAS_2 R7–R9. **No** afecta a STRATEGY ni a `strategy/`, `features/` o `scoring.py`

## Contexto

Salen de 0 a 6 señales por semana, y la web no explicaba por qué el resto se queda fuera: solo existía la lista de vigilancia, con las que ya cumplen C1–C4. Además, varias medidas con evidencia académica que la estrategia no usa (ADR-0009, «fuera de este registro») no se veían, o se veían sin referencia frente al universo. Son la sorpresa de resultados (SUE), el MAX, las posiciones cortas, las alarmas forenses de texto y el tipo de directivo que compra.

## Decisión

Se publican cada semana, **como contexto**, sin entrar en ninguna regla ni en el registro de señales:

1. **Embudo por empresa** (`scores_weekly.funnel`): la primera capa que la frena (G elegibilidad, C selección, P retroceso, V vetos) con las reglas que fallan y su valor, o `S` si pasa todas. Las capas son las del código en vivo (`compute_week` guarda C1–C4 y P1–P4 de todas las elegibles). La web enseña cuántas empresas llegan a cada capa, qué reglas frenan más y cuáles están a una sola regla.
2. **Medidas por empresa** (`scores_weekly.context`), todas point-in-time a `t`:
   - **MAX**: mayor rentabilidad diaria de 21 sesiones. Aviso «lotería» si está en el **decil alto del universo** de esa semana (Bali, Cakici y Whitelaw, 2011).
   - **Cercanía al máximo de 52 semanas** (George y Hwang, 2004).
   - **SUE**, con la definición de A2 en ADR-0009: (BPA_q − BPA_q−4) / desviación típica de esa diferencia en los 8 últimos trimestres (mínimo 6). El BPA diluido se calcula como beneficio neto del trimestre / acciones diluidas medias del trimestre, ajustadas por *splits* desde la fecha de publicación de cada cifra. En un cuarto trimestre sin dato trimestral de acciones se usa la media del ejercicio. Se calcula así porque `EarningsPerShareDiluted` no está entre las etiquetas descargadas y añadirla obligaría a bajar otra vez `companyfacts`. Si A2 se ejecuta en la Fase 4, esta aproximación se revisará antes de la primera ejecución.
   - **Posiciones cortas de FINRA** (R8): días para cubrir y cortos / acciones en circulación. El aviso «cortos masificados» se basa en el **decil alto de días para cubrir** (Hong, Li, Ni, Scheinkman y Yan, 2015), no en el porcentaje de acciones. El motivo: con varias clases de acciones el número de acciones no corresponde a la clase cotizada (el 2026-11-11 BRK.B daba un 1.618 % y FOX/FOXA millones). Un porcentaje mayor del 100 % no se muestra. Una liquidación se considera pública 12 días naturales después.
3. **Alarmas forenses** (R9, `forensic_flags`): búsqueda de texto completo de EDGAR con **frases exactas de conclusión negativa, fijadas aquí antes de ver resultados**:
   - Control interno: «internal control over financial reporting was not effective» y «disclosure controls and procedures were not effective».
   - Continuidad: «raise substantial doubt about our/the Company's ability to continue as a going concern» y «substantial doubt exists».
   - Reexpresión: «should no longer be relied upon» en 8-K. Además están ya los 8-K Item 4.02 y 4.01 y los NT 10-K/10-Q de `filings`.
4. **Directivos oportunistas frente a rutinarios** en `/ticker` (Cohen, Malloy y Pomorski, 2012). Rutinario es el directivo que hizo compras o ventas en mercado abierto en el mismo mes de cada uno de los tres años anteriores. Oportunista es el que operó en esos tres años sin repetir mes. El resto no tiene historial suficiente. Se usan cuatro años de Form 4 de Finnhub.

Las frases, los deciles y el retraso de publicación no se ajustarán después de ver resultados. Si alguna medida convence en el panel de IC en vivo, irá en un ADR posterior con su propio registro de ablación (VALIDATION §5–6).

## Alternativas consideradas

- **Palabras sueltas en la búsqueda de EDGAR** («material weakness», «going concern», «restatement»): descartada tras medirla. En un año, «material weakness» aparece en 608 de unas 790 empresas del universo histórico, por las advertencias estándar de riesgos. «going concern» marca a Zions, Sempra o WTW, y «non-reliance» a 198 empresas. Con las frases de conclusión negativa salen 5–6 empresas en tres años: ADM, Discover, Axon, Advance Auto Parts, Trimble y Organon en control interno, y DISH/EchoStar y Big Lots en continuidad. Sigue habiendo falsos positivos (WTW, un anexo de Aptiv sobre Motional), y por eso la web enlaza al documento.
- **Cortos / acciones como aviso principal**: descartada por el problema de las clases de acciones (ver arriba). Además, días para cubrir tiene evidencia propia y no depende del recuento de acciones.
- **Foros y sentimiento de redes como filtro**: descartado. No tienen histórico point-in-time y la evidencia apunta a peores rentabilidades tras oleadas de atención minorista. Queda en «Notas para fases futuras» la opción de registrar una medida de atención desde ahora para evaluarla más adelante.
- **Usar cualquiera de estas medidas como regla ya**: no. Sería cambiar la estrategia sin backtest (CLAUDE.md, regla 1).

## Consecuencias

- La semana y la ficha explican por qué una empresa no da señal y avisan de riesgos que el XBRL no ve. No cambia ninguna señal, ni el registro, ni los resultados del backtest.
- El job semanal hace dos pasos nuevos que no bloquean nada si fallan (`radar ingest short-interest` y `radar ingest forensic`) y unas 80 peticiones más a EDGAR (≤ 5/s) y 2–4 a FINRA.
- Fuentes nuevas sin clave y sin coste: la API de consultas de FINRA y la búsqueda de texto de EDGAR. Esta última no está documentada por la SEC: sus parámetros se comprobaron con respuestas reales el 2026-11-16 y los tests usan respuestas grabadas. Si la SEC la cambia, el paso falla con aviso y la semana sigue.
- Hay que vigilar los falsos positivos de las alarmas: son una invitación a leer el documento, nunca una conclusión.
