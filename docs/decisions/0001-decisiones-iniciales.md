# ADR-0001 — Decisiones iniciales del proyecto

- **Fecha:** 2026-11-12
- **Estado:** aceptado; puntos 3 y 6 y el coste fijo **sustituidos por [ADR-0002](0002-proveedores-gratuitos.md)** (2026-11-12)
- **Afecta a:** SPEC §2, §3; DATA §1; STRATEGY §0, §7

## Contexto
Sesión de diseño previa a la construcción. El mantenedor eligió las opciones del cuestionario de especificación.

## Decisiones

1. **Dinero real desde el inicio, con capital pequeño**, pero solo después del *gate* (ROADMAP) y con rodaje al 0,5 % de riesgo durante 8 semanas.
   *Motivo:* un error de datos o de código en las primeras semanas cuesta dinero real. El gate y el rodaje reducen ese coste sin renunciar a operar de verdad.
2. **Estrategia A primero**: calidad a precio razonable + momentum de medio plazo, con entrada en retroceso. Integra el informe cuantitativo de diseño inicial (factores Quality/Value/Safety/Momentum con normalización sectorial robusta, régimen con amplitud y VIX/VIX3M, stop Chandelier, protocolo de validación con IC, ablación y Deflated Sharpe Ratio) en una arquitectura de cuatro capas: elegibilidad → convicción → entrada → cartera. B y C quedan para V2.
   *Motivo:* el informe aporta la mejor base disponible para decidir **qué** comprar; las capas de entrada y de cartera aportan el **cuándo** y el **cuánto** con reglas discretas y auditables. Un solo sistema permite atribuir resultados con claridad.
3. ~~**EDGAR como fuente principal de fundamentales; FMP Premium para precios, calendarios y constituyentes**; Finnhub y FRED como complementos.
   *Motivo:* la validación exige fundamentales tal como se publicaron, que solo da EDGAR; usar la misma fuente y el mismo código en vivo garantiza que el sistema validado y el que opera son el mismo. FMP Starter solo ofrece 5 años de histórico y fundamentales anuales, insuficiente para TTM y para la validación desde ~2014; Premium da 30 años, calendarios y constituyentes. yfinance no es fiable desde IPs de GitHub Actions. Los permisos exactos se verifican en la Fase 1 (ADR-0002).~~
   **Sustituido por ADR-0002**: proyecto a 0 €/mes. EDGAR sigue siendo la fuente principal de fundamentales; precios en vivo de Alpaca (gratis), histórico de Tiingo (gratis), calendario de Finnhub, fechas históricas de resultados desde 8-K de EDGAR, constituyentes de un dataset abierto con CIK, GICS de Wikipedia y FRED.
4. **Vercel + Supabase + Next.js.** La web necesita escribir (cartera, ajustes) y tener login; Supabase da Postgres, Auth, Storage y RLS en un solo servicio.
5. **Pipeline en GitHub Actions.** Corre en la nube; no requiere permisos de administrador en el ordenador local ni ninguna máquina encendida.
6. ~~**DeepSeek como LLM**~~, limitado al análisis cualitativo de documentos de la SEC (V1). No interviene en señales, puntuación ni tamaño.
   **Sustituido por ADR-0002** en cuanto al proveedor: interfaz multiproveedor compatible con OpenAI y, por defecto, un plan gratuito (Gemini o Groq) con tope de peticiones. Sigue sin intervenir en señales, puntuación ni tamaño.
7. **Riesgo moderado:** hasta 12 posiciones y 1 % de riesgo por operación, con las limitaciones M4–M10.
8. **Universo: solo S&P 500**, sin Financials ni Real Estate en v1.
9. **Resultados en EUR**, niveles operativos en USD.
10. **Avisos por Telegram.**

## Consecuencias
- ~~Coste fijo de ~60–100 USD/mes (DATA §8), con posible reducción tras la Fase 4.~~ Sustituido por ADR-0002: 0 €/mes.
- El normalizador XBRL de EDGAR es la pieza más laboriosa de la Fase 2.
- La primera operación real se hace después de las fases 0–6 y del gate, no antes.
- Cualquier cambio de estas decisiones requiere un ADR nuevo que sustituya el punto correspondiente.
