# CLAUDE.md — Radar S&P 500

Plataforma personal y privada: pipeline semanal en Python (GitHub Actions) que analiza el S&P 500 con una estrategia de calidad a precio razonable + momentum, con entrada en retroceso (`docs/STRATEGY.md`), registra señales de forma inmutable y las publica en una web Next.js (Vercel + Supabase). Se opera con dinero real: los errores cuestan dinero.

## Orden de lectura al empezar cada sesión
1. Este archivo.
2. `docs/ROADMAP.md` → identifica la **fase en curso** (primera con casillas sin marcar). Trabaja solo en ella.
3. `SPEC.md` (arquitectura, modelo de datos, web).
4. `docs/STRATEGY.md` si tocas `strategy/`, `features/`, `scoring.py`, `regime.py`, `ledger/` o `backtest/`. Además, `docs/VALIDATION.md` si tocas `backtest/`.
5. `docs/DATA.md` si tocas `providers/`, `ingest/`, `normalize/` o `dq.py`.
6. `docs/decisions/` para el porqué de las decisiones.

## Reglas inquebrantables
1. **La estrategia no se toca.** Los números y reglas de `docs/STRATEGY.md` y `pipeline/config/strategy_a_v1.yaml` se implementan tal cual. No cambies umbrales, no añadas condiciones, no "mejores" nada. Si algo es ambiguo o parece un error: para, explícalo y propone un ADR. Nunca ajustes parámetros para que un backtest o un test salga mejor.
2. **Point-in-time.** Ninguna función de estrategia o de features puede ver datos posteriores a `as_of`. Fundamentales: solo los que tienen `accepted_at` anterior a la sesión de `as_of`.
3. **Funciones puras** en `strategy/`, `features/` y `scoring.py`: sin red, sin disco, sin reloj del sistema. El backtest y la ejecución en vivo usan el mismo código.
4. **Tests sin red.** Proveedores probados con fixtures grabadas. Los tests contra APIs reales llevan `@pytest.mark.live` y no corren en CI.
5. **El registro de señales es inmutable.** Nunca escribas código que modifique filas existentes de `signals`; los cambios de estado van a `signal_events`.
6. **Nada de ejecución de órdenes.** No se integra ningún broker ni se envían órdenes.
7. **Secretos** solo en variables de entorno. Nunca en código, YAML, fixtures, logs ni mensajes de commit. Mantén `.env.example` al día.
8. **No te salgas de la fase.** Si ves algo útil de una fase posterior, anótalo en "Notas para fases futuras" al final de `ROADMAP.md` y sigue.
9. **No inventes endpoints ni campos de APIs.** Consulta la documentación (Context7 o la web oficial) o la salida de `radar probe`. Si un endpoint no existe en el plan, dilo.
10. **Los cambios de decisiones van en un ADR** (`docs/decisions/NNNN-titulo.md`, a partir de la plantilla).
11. **Toda ejecución de backtest se registra** en `backtest_trials`, también las de prueba o las fallidas. Nunca ejecutes el periodo de test de `VALIDATION.md` salvo confirmación explícita tras firmar la parte 1 de ADR-0003.

## Convenciones
- Código, identificadores, nombres de tests y commits: **inglés**. Documentación e interfaz de la web: **español**.
- Python 3.12, `uv`, `ruff` (lint + formato), `pyright` en modo estricto en `strategy/`, `features/`, `ledger/`.
- Tipos explícitos y modelos `pydantic` en las fronteras (proveedores, configuración, LLM).
- Fechas en UTC (`timestamptz`); fechas de sesión como `date`. Precios en USD.
- IDs de reglas de STRATEGY.md en el código: `# rule: P4` junto a su implementación y en el nombre del test (`test_p4_rsi_window`).
- Commits pequeños, con formato Conventional Commits (`feat(strategy): implement vetoes V1-V6`).
- Web: Server Components por defecto; Client Components solo para gráficos e interacción. Tailwind + shadcn/ui. Sin librerías de estado global en el MVP.

## Comandos
```bash
# Pipeline
cd pipeline
uv sync
uv run ruff check . && uv run ruff format --check .
uv run pyright
uv run pytest -m "not live"
uv run radar probe                       # permisos del plan de datos
uv run radar run weekly --dry-run        # sin escribir en Supabase
uv run radar run weekly --step prices    # un paso concreto
uv run radar backtest --start 2010-01-01

# Ejecución manual (sin GitHub Actions, ADR-0007; ver docs/OPERACION.md)
.\scripts\radar.ps1 semanal | diario | backfill -Horas 10 | estado

# Web
cd web
npm ci
npm run lint && npm run typecheck && npm test
npm run dev

# Supabase
supabase migration new <nombre>
supabase db push
```

## Entorno
El propietario **no es administrador** de su ordenador. No propongas instaladores que pidan permisos de administrador. Usa herramientas a nivel de usuario (`uv`, Node mediante un gestor de versiones por usuario) o trabaja en la nube (Claude Code web, Codespaces, GitHub Actions).

## Definición de hecho (cada tarea)
- [ ] Tests nuevos o actualizados que cubren la regla o función (con su ID de regla si aplica).
- [ ] `ruff`, `pyright`, `pytest -m "not live"` (y lint/tipos/tests de la web si se ha tocado) en verde.
- [ ] Casilla marcada en `docs/ROADMAP.md`.
- [ ] Si cambia una decisión o una interfaz: SPEC/DATA actualizados o ADR nuevo.
- [ ] Al final de la sesión, resumen breve: qué se hizo, qué queda de la fase, dudas abiertas.
