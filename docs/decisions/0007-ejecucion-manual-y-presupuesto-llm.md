# ADR-0007 — Ejecución manual de los trabajos y presupuesto LLM de 10 USD

- **Fecha:** 2026-11-13
- **Estado:** aceptado (decisión del propietario en la sesión del 2026-11-13)
- **Afecta a:** SPEC §3, §4.2, §4.3, §7 y §8; ADR-0002 §2.6 (tope de pago del LLM); ROADMAP Fase 5

## Contexto
Desde el 2026-11-13 a las 06:46 UTC, GitHub Actions no arranca ningún trabajo del repositorio privado: *"recent account payments have failed or your spending limit needs to be increased"*. Por eso no corren CI, el job diario, el semanal ni el backfill de Tiingo. El propietario decide no resolverlo por ahora y lanzar los trabajos a mano una vez por semana.

El análisis a fondo del LLM (DeepSeek V4 Pro con razonamiento) cuesta unos 0,10 USD por petición. Con el tope de 2 USD/mes caben unas 20.

## Decisión
1. Los trabajos del radar se ejecutan **desde el PC del propietario** con `scripts/radar.ps1`, o con doble clic en `scripts/Radar-semanal.cmd`, `Radar-diario.cmd` y `Radar-backfill-noche.cmd`. Los pasos son los mismos que en los workflows, con el `.env` local, un log en `logs/` y aviso por Telegram si algo falla. Los workflows se conservan sin cambios y volverán a correr solos si se arregla la facturación.
2. `LLM_MONTHLY_BUDGET_USD` pasa de 2 a **10 USD** (unos 9 €) en el `.env` local, en la variable de GitHub y en Vercel. Sigue siendo un tope duro: el cálculo del peor caso no cambia.

## Alternativas consideradas
- Hacer público el repositorio (minutos gratis): expone la estrategia y la configuración. No.
- Mover los trabajos a otro proveedor de CI o a Vercel Cron: el trabajo semanal tarda unos 45 minutos, más que el límite de una función de Vercel. Añade otra pieza sin necesidad.
- Mantener el tope en 2 USD: limita el modo «a fondo» a unas 20 llamadas al mes.

## Consecuencias
- **El trabajo diario solo importa cuando hay señales pendientes o posiciones del radar.** Hoy no hay ninguna. Cuando las haya, hay que lanzarlo cada día hábil o se pierden avisos de stop y de resultados. `/estado` lo avisa.
- **Backfill de Tiingo:** el plan gratuito permite unos 50 símbolos por hora y 500 al mes. Una noche al mes con `Radar-backfill-noche.cmd` (10 horas) agota el cupo. El semanal añade una hora de backfill al final. El calendario de la Fase 4 depende de no saltarse esas noches.
- El *gate* de dinero real exige 4 semanales consecutivos sin intervención. Con ejecución manual, «sin intervención» significa sin tocar código ni datos: pulsar el botón no cuenta como intervención.
- La nueva página `/estado` muestra cuándo corrió cada trabajo, la frescura de los precios y el gasto del LLM. El job diario registra ahora su fila en `runs`.
- El gasto del LLM puede llegar a 10 USD al mes. Lo comparten el analista del pipeline, `/ticker` y las explicaciones del patrimonio.
