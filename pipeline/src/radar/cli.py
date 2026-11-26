"""Command line interface: ``radar``."""

from __future__ import annotations

from importlib.metadata import version as package_version
from typing import Any, Literal

import typer

from radar.config import load_settings, load_strategy_params

app = typer.Typer(
    name="radar",
    help="Radar S&P 500: pipeline semanal de datos, puntuación y señales.",
    no_args_is_help=True,
    add_completion=False,
)


def _utf8_console() -> None:
    """Reports use ≥, € and accents; a Windows console defaults to cp1252 and would crash
    on them (``radar.ps1`` sets PYTHONIOENCODING, a bare ``uv run radar`` does not)."""
    import sys

    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is not None and (stream.encoding or "").lower() not in ("utf-8", "utf8"):
            reconfigure(encoding="utf-8", errors="replace")


@app.callback()
def main() -> None:
    """Radar S&P 500: pipeline semanal de datos, puntuación y señales."""
    _utf8_console()


notify_app = typer.Typer(help="Avisos al propietario (canal configurable; hoy Telegram).")
app.add_typer(notify_app, name="notify")


@notify_app.command("test")
def notify_test(
    message: str = typer.Option("Radar S&P 500: conexión correcta", help="Texto a enviar."),
) -> None:
    """Envía un mensaje de prueba por el canal de avisos configurado."""
    from radar.notify import NotifyError, build_notifier

    try:
        notifier = build_notifier(load_settings())
        notifier.send(message)
    except NotifyError as exc:
        typer.echo(f"Error: {exc}", err=True)
        raise typer.Exit(code=1) from None
    typer.echo(f"Mensaje enviado por {notifier.channel}.")


@app.command()
def probe(
    only: list[str] | None = typer.Option(None, "--only", help="IDs a ejecutar (p. ej. P2)."),  # noqa: B008
) -> None:
    """Comprueba con datos reales qué da cada plan gratuito (ADR-0002 §5)."""
    from radar.config import PIPELINE_ROOT
    from radar.probe import Prober, write_report

    results = Prober(load_settings()).run(set(only) if only else None)
    for r in results:
        typer.echo(f"[{r.status:4}] {r.id:4} {r.title}: {r.summary}")
    path = write_report(results, PIPELINE_ROOT / "data" / "probe")
    typer.echo(f"Informe: {path}")


@app.command("probe-portfolio")
def probe_portfolio() -> None:
    """Comprueba las fuentes gratuitas de precios del módulo Patrimonio (PORTFOLIO §12)."""
    from radar.config import PIPELINE_ROOT
    from radar.probe import write_report
    from radar.wealth.probe import WealthProber

    results = WealthProber(load_settings()).run()
    for r in results:
        typer.echo(f"[{r.status:4}] {r.id:3} {r.title}: {r.summary}")
    typer.echo(f"Informe: {write_report(results, PIPELINE_ROOT / 'data' / 'probe')}")


@app.command("load-positions")
def load_positions(
    file: str = typer.Argument(
        "data/private/imports/posiciones_actuales.csv", help="CSV desde la raíz del repo"
    ),
    sql_out: str = typer.Option(
        "data/private/imports/seed_posiciones_actuales.sql",
        help="Dónde escribir el SQL (solo bajo data/private/)",
    ),
) -> None:
    """Vista previa y SQL idempotente de las posiciones actuales (Patrimonio P2 simplificada).

    No toca la base de datos: escribe el SQL bajo ``data/private/`` (ignorado por git) para
    aplicarlo después. Cargarlo dos veces no duplica nada (``on conflict (source, source_id)``)."""
    from pathlib import Path

    from radar.config import PIPELINE_ROOT
    from radar.wealth.load_positions import LoadError, parse_positions, render_preview, to_sql

    root = PIPELINE_ROOT.parent
    private = (root / "data" / "private").resolve()
    src, out = (root / file).resolve(), (root / sql_out).resolve()
    if private not in out.parents or private not in src.parents:
        raise typer.BadParameter("el CSV y el SQL deben estar bajo data/private/ (nunca en git)")
    try:
        positions = parse_positions(Path(src).read_text(encoding="utf-8"))
    except LoadError as e:
        typer.echo(f"ERROR: {e}")
        raise typer.Exit(1) from None
    typer.echo(render_preview(positions))
    out.write_text(to_sql(positions), encoding="utf-8")
    typer.echo(f"SQL escrito en {out.relative_to(root)} (idempotente; sin tocar la base de datos)")


universe_app = typer.Typer(help="Constituyentes del S&P 500 y tabla ticker-intervalo → CIK.")
app.add_typer(universe_app, name="universe")


@universe_app.command("sectors")
def universe_sectors() -> None:
    """Sector GICS de las empresas que ya no están en el índice (ADR-0012): SIC de EDGAR y
    ``config/sic_to_gics.csv``; las filas ``manual`` de ``config/historical_sectors.csv`` se
    conservan y los códigos ambiguos se listan para resolverlos a mano."""
    import csv

    from radar.backtest.data import HISTORICAL_SECTORS
    from radar.ingest.universe import read_table
    from radar.normalize.sic import gics_from_sic, load_sic_table
    from radar.providers.base import ProviderError
    from radar.providers.constituents import (
        DATASETS_CONSTITUENTS_URL,
        fetch_text,
        parse_datasets_constituents,
    )
    from radar.providers.edgar import Edgar

    s = load_settings()
    if not s.sec_user_agent:
        raise typer.BadParameter("falta SEC_USER_AGENT")
    cur = parse_datasets_constituents(fetch_text(DATASETS_CONSTITUENTS_URL))
    cur_by_cik = {m.cik.zfill(10): m.gics_sector for m in cur if m.cik and m.gics_sector}
    cur_tickers = {m.symbol for m in cur}
    old: dict[str, dict[str, str]] = {}
    if HISTORICAL_SECTORS.exists():
        with HISTORICAL_SECTORS.open(encoding="utf-8", newline="") as fh:
            old = {r["cik"].zfill(10): r for r in csv.DictReader(fh)}
    ciks = sorted({i.cik.zfill(10) for i in read_table()
                   if i.cik and not (i.end is None and i.ticker in cur_tickers)})  # fmt: skip
    table, edgar = load_sic_table(), Edgar.create(s.sec_user_agent)
    rows: dict[str, dict[str, str]] = {}
    review: list[str] = []
    for cik in ciks:
        if str(old.get(cik, {}).get("source", "")).startswith("manual"):
            rows[cik] = old[cik]
            continue
        if cik in cur_by_cik:
            rows[cik] = {"cik": cik, "gics_sector": cur_by_cik[cik], "source": "current_gics",
                         "sic": "", "name": ""}  # fmt: skip
            continue
        try:
            d = edgar.submissions(cik)
        except ProviderError as e:
            review.append(f"{cik}: error EDGAR {e}")
            continue
        sic, desc = str(d.get("sic") or ""), d.get("sicDescription") or ""
        name = d.get("name") or ""
        sector, ambiguous = gics_from_sic(sic, table)
        if sector:
            rows[cik] = {"cik": cik, "gics_sector": sector, "source": "sic", "sic": sic,
                         "name": name}  # fmt: skip
        else:
            why = "ambiguo" if ambiguous else "sin rango"
            review.append(f"{cik} | {name} | SIC {sic or '—'} {desc} | {why}")
    with HISTORICAL_SECTORS.open("w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=["cik", "gics_sector", "source", "sic", "name"],
                           lineterminator="\n", extrasaction="ignore")  # fmt: skip
        w.writeheader()
        w.writerows(sorted(rows.values(), key=lambda r: r["cik"]))
    manual = sum(r["source"].startswith("manual") for r in rows.values())
    typer.echo(f"{len(rows)} con sector ({manual} manuales), {len(review)} por resolver a mano:")
    for x in review:
        typer.echo(f"  {x}")


@universe_app.command("build")
def universe_build() -> None:
    """Reconstruye reference/constituents_cik.csv (DATA §5.1)."""
    from radar.ingest.universe import CIK_TABLE, build_universe, write_table

    rows, _ = build_universe(load_settings(), log=typer.echo)
    write_table(rows)
    for r in rows:
        if r.cik is None:
            typer.echo(f"  SIN CIK {r.ticker} {r.start}..{r.end or ''} {r.note}")
    typer.echo(f"Tabla: {CIK_TABLE}")


backfill_app = typer.Typer(help="Descarga reanudable del histórico de precios (Tiingo).")
app.add_typer(backfill_app, name="backfill")


def _data_store(local_only: bool):  # -> DataStore
    from radar.config import PIPELINE_ROOT
    from radar.storage.parquet_store import DataStore
    from radar.storage.supabase_store import SupabaseStorage

    s = load_settings()
    remote = None
    if not local_only:
        if not s.supabase_url or not s.supabase_service_role_key:
            raise typer.BadParameter("faltan SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY")
        remote = SupabaseStorage(
            s.supabase_url, s.supabase_service_role_key.get_secret_value(), s.storage.bucket
        )
        remote.ensure_bucket()
    return s, DataStore(PIPELINE_ROOT / "data", remote)


@backfill_app.command("tiingo")
def backfill_tiingo(
    local_only: bool = typer.Option(False, "--local-only", help="Sin copia en Storage."),
    max_symbols: int | None = typer.Option(None, help="Tope de símbolos en esta ejecución."),
) -> None:
    """Descarga los símbolos pendientes hasta agotar el presupuesto de la hora."""
    from radar.ingest.tiingo_backfill import (
        load_name_aliases,
        load_series_aliases,
        load_state,
        plan_jobs,
        run_backfill,
    )
    from radar.ingest.universe import read_table
    from radar.providers.http import RawStore
    from radar.providers.tiingo import (
        TiingoPrices,
        fetch_supported_tickers,
        parse_supported_tickers,
    )

    s, store = _data_store(local_only)
    if not s.tiingo_api_key:
        raise typer.BadParameter("falta TIINGO_API_KEY")
    state = load_state(store)
    client = TiingoPrices.create(
        s.tiingo_api_key.get_secret_value(),
        s.providers.tiingo,
        state.budget,
        raw=RawStore(store.root / "raw", store.remote),
    )
    jobs = plan_jobs(read_table(), series_aliases=load_series_aliases())
    listings = parse_supported_tickers(fetch_supported_tickers())
    summary = run_backfill(
        store,
        client,
        state,
        jobs,
        listings,
        max_symbols=max_symbols,
        log=typer.echo,
        name_aliases=load_name_aliases(),
    )
    typer.echo(
        f"Descargados {summary.fetched}, descartados sin petición {summary.skipped}, "
        f"pendientes {summary.remaining}. Parada: {summary.stopped_by or 'fin de la lista'}"
    )
    if summary.remaining == 0 and not state.completed_notified:
        rep = _coverage(store, state)
        from radar.notify import build_notifier

        build_notifier(s).send(
            "Radar S&P 500: histórico de Tiingo completo. Primer año con cobertura ≥ 90 %: "
            f"{rep['development_start_year'] or 'ninguno'}."
        )
        state.completed_notified = True
        from radar.ingest.tiingo_backfill import STATE_PATH

        store.write_bytes(STATE_PATH, state.model_dump_json(indent=1).encode())


def _coverage(store, state):  # -> dict
    import json

    from radar.ingest.tiingo_backfill import (
        BARS_DIR,
        coverage_markdown,
        coverage_report,
        load_name_aliases,
        load_series_aliases,
    )
    from radar.ingest.universe import read_table

    spy = store.read_parquet(f"{BARS_DIR}/SPY.parquet")
    if spy is None:
        raise typer.BadParameter("sin serie de SPY: no hay calendario de sesiones")
    rep = coverage_report(
        read_table(),
        state,
        sorted(spy["date"]),
        name_aliases=load_name_aliases(),
        series_aliases=load_series_aliases(),
    )
    store.write_bytes("reports/tiingo_coverage.json", json.dumps(rep, indent=1).encode())
    store.write_bytes("reports/tiingo_coverage.md", coverage_markdown(rep).encode())
    return rep


@backfill_app.command("report")
def backfill_report(
    local_only: bool = typer.Option(False, "--local-only", help="Sin copia en Storage."),
) -> None:
    """Informe de cobertura por año (VALIDATION §2) con lo descargado hasta ahora."""
    from radar.ingest.tiingo_backfill import coverage_markdown, load_state

    _, store = _data_store(local_only)
    rep = _coverage(store, load_state(store))
    typer.echo(coverage_markdown(rep))


@backfill_app.command("earnings-report")
def backfill_earnings_report(
    local_only: bool = typer.Option(False, "--local-only", help="Sin copia en Storage."),
) -> None:
    """Cobertura por año de las fechas de resultados (8-K Item 2.02) del universo histórico."""
    import json
    from datetime import UTC, datetime

    from radar.ingest.fundamentals import FILINGS_DIR
    from radar.ingest.universe import read_table
    from radar.normalize.earnings import (
        Membership,
        coverage_by_year,
        coverage_markdown,
        events_from_8k,
    )

    _, store = _data_store(local_only)
    table = [r for r in read_table() if r.cik]
    events = {}
    for cik in {r.cik.zfill(10) for r in table if r.cik}:
        fil = store.read_parquet(f"{FILINGS_DIR}/{cik}.parquet")
        if fil is not None:
            events[cik] = events_from_8k(cik, fil.to_dict("records"))  # pyright: ignore[reportArgumentType]
    members = [Membership(r.ticker, r.cik.zfill(10), r.start, r.end) for r in table if r.cik]
    rep = coverage_by_year(members, events, datetime.now(UTC).date())
    rep["companies_with_filings"] = len(events)
    store.write_bytes("reports/earnings_coverage.json", json.dumps(rep, indent=1).encode())
    store.write_bytes("reports/earnings_coverage.md", coverage_markdown(rep).encode())
    typer.echo(coverage_markdown(rep))
    typer.echo(f"Empresas con índice de presentaciones: {len(events)} de {len(members)} intervalos")


@backfill_app.command("fundamentals-report")
def backfill_fundamentals_report(
    first_year: int = typer.Option(2012, "--from", help="Primer año a revisar."),
    local_only: bool = typer.Option(False, "--local-only", help="Sin copia en Storage."),
) -> None:
    """Cobertura por año de los fundamentales point-in-time del universo histórico."""
    import json
    from datetime import UTC, datetime

    import pandas as pd

    from radar.backtest.fundamentals_coverage import (
        Member,
        check_dates,
        coverage,
        coverage_markdown,
    )
    from radar.ingest.fundamentals import FACTS_DIR
    from radar.ingest.universe import read_table
    from radar.normalize.fundamentals_view import build_view
    from radar.normalize.xbrl import PointInTime

    _, store = _data_store(local_only)
    members = [Member(r.ticker, r.cik.zfill(10), r.start, r.end) for r in read_table() if r.cik]
    pits: dict[str, PointInTime | None] = {}

    def view_at(cik: str, d):  # -> FundamentalView | None
        if cik not in pits:
            facts = store.read_parquet(f"{FACTS_DIR}/{cik}.parquet")
            if facts is None or facts.empty:
                pits[cik] = None
            else:
                for c in ("start", "end", "available_date"):
                    facts[c] = [None if pd.isna(x) else pd.Timestamp(x).date() for x in facts[c]]
                pits[cik] = PointInTime(facts)
        pit = pits[cik]
        return None if pit is None else build_view(pit.as_of(d), d)

    rep = coverage(members, view_at, check_dates(first_year, datetime.now(UTC).date()))
    store.write_bytes("reports/fundamentals_coverage.json", json.dumps(rep, indent=1).encode())
    store.write_bytes("reports/fundamentals_coverage.md", coverage_markdown(rep).encode())
    typer.echo(coverage_markdown(rep).split("Empresas con")[0])
    typer.echo(f"Empresas con algún año no completo: {len(rep['not_ok'])}")


ingest_app = typer.Typer(help="Series auxiliares (DATA §5).")
app.add_typer(ingest_app, name="ingest")


@ingest_app.command("fx")
def ingest_fx(
    start: str = typer.Option("2011-01-01", help="Primera fecha (AAAA-MM-DD)."),
    local_only: bool = typer.Option(False, "--local-only", help="Sin copia en Storage."),
) -> None:
    """EURUSD: BCE como fuente principal y FRED (DEXUSEU) de respaldo -> normalized/fx.parquet."""
    from datetime import UTC, date, datetime

    from radar.ingest.fx import FX_PATH, fetch_fx
    from radar.providers.ecb import Ecb
    from radar.providers.fred import Fred
    from radar.providers.http import RawStore

    s, store = _data_store(local_only)
    raw = RawStore(store.root / "raw", store.remote)
    ecb = Ecb.create(raw=raw)
    fred = Fred.create(s.fred_api_key.get_secret_value(), raw=raw) if s.fred_api_key else None
    end = datetime.now(UTC).date()
    fx = fetch_fx(
        date.fromisoformat(start),
        end,
        ecb.eurusd,
        (lambda a, b: fred.series("DEXUSEU", a, b)) if fred else None,
        log=typer.echo,
    )
    if fx.empty:
        raise typer.Exit(code=1)
    store.write_parquet(FX_PATH, fx)
    typer.echo(f"{len(fx)} fixings {fx['date'].iloc[0]}..{fx['date'].iloc[-1]} -> {FX_PATH}")


@ingest_app.command("vix")
def ingest_vix(
    start: str = typer.Option("2011-01-01", help="Primera fecha (AAAA-MM-DD)."),
    local_only: bool = typer.Option(False, "--local-only", help="Sin copia en Storage."),
) -> None:
    """VIX y VIX3M diarios de FRED (VIXCLS, VXVCLS; R3) -> normalized/vix.parquet."""
    from datetime import UTC, date, datetime

    import pandas as pd

    from radar.providers.fred import Fred
    from radar.providers.http import RawStore

    s, store = _data_store(local_only)
    if not s.fred_api_key:
        raise typer.BadParameter("falta FRED_API_KEY")
    p = load_strategy_params(s.strategy_path)
    fred = Fred.create(
        s.fred_api_key.get_secret_value(), raw=RawStore(store.root / "raw", store.remote)
    )
    a, b = date.fromisoformat(start), datetime.now(UTC).date()
    vix = fred.series(p.regime.R3.vix_series, a, b)
    v3m = fred.series(p.regime.R3.vix3m_series, a, b)
    df = pd.DataFrame({"vix": vix, "vix3m": v3m})
    df.index.name = "date"
    df = df.reset_index().sort_values("date", ignore_index=True)
    store.write_parquet("normalized/vix.parquet", df)
    typer.echo(
        f"{len(df)} filas {df['date'].iloc[0]}..{df['date'].iloc[-1]} -> normalized/vix.parquet"
    )


# /regimen (SPEC §6, V1): curve, credit, VIX; context only (financial conditions, jobless claims,
# 10y-3m curve, 10y real yield, Sahm recession indicator), never a rule.
MACRO_SERIES = (
    "T10Y2Y",
    "BAMLH0A0HYM2",
    "VIXCLS",
    "NFCI",
    "ICSA",
    "T10Y3M",
    "DFII10",
    "SAHMREALTIME",
)


@ingest_app.command("macro")
def ingest_macro(
    start: str = typer.Option("2016-01-01", help="Primera fecha (AAAA-MM-DD)."),
    local_only: bool = typer.Option(False, "--local-only", help="Sin copia en Storage."),
) -> None:
    """Curva 10a-2a, diferencial high yield y VIX de FRED (informativo, /regimen)
    -> normalized/macro.parquet."""
    from datetime import UTC, date, datetime

    import pandas as pd

    from radar.providers.fred import Fred
    from radar.providers.http import RawStore

    s, store = _data_store(local_only)
    if not s.fred_api_key:
        raise typer.BadParameter("falta FRED_API_KEY")
    fred = Fred.create(
        s.fred_api_key.get_secret_value(), raw=RawStore(store.root / "raw", store.remote)
    )
    a, b = date.fromisoformat(start), datetime.now(UTC).date()
    df = pd.DataFrame({x: fred.series(x, a, b) for x in MACRO_SERIES})
    df.index.name = "date"
    df = df.reset_index().sort_values("date", ignore_index=True)
    store.write_parquet("normalized/macro.parquet", df)
    typer.echo(f"{len(df)} filas -> normalized/macro.parquet")


@ingest_app.command("factors")
def ingest_factors(
    start: str = typer.Option("2015-01-01", help="Primera fecha publicada (AAAA-MM-DD)."),
    publish: bool = typer.Option(True, "--publish/--dry-run", help="Escribir factors_daily."),
    local_only: bool = typer.Option(False, "--local-only", help="Sin copia en Storage."),
) -> None:
    """Factores Fama-French 5 + momentum diarios (EE. UU. y desarrollados) de la biblioteca de
    Kenneth French -> normalized/factors_<region>.parquet y factors_daily (contexto web)."""
    from datetime import date

    from radar.providers.french import FILES, FrenchLibrary
    from radar.providers.http import RawStore

    s, store = _data_store(local_only)
    lib = FrenchLibrary.create(raw=RawStore(store.root / "raw", store.remote))
    since = date.fromisoformat(start)
    rows: list[dict[str, Any]] = []
    for region in FILES:
        df = lib.region(region)
        store.write_parquet(f"normalized/factors_{region}.parquet", df)
        typer.echo(f"{region}: {len(df)} días {df['date'].min()}..{df['date'].max()}")
        for r in df[df["date"] >= since].to_dict("records"):
            rows.append(
                {"region": region, **{str(k): (None if v != v else v) for k, v in r.items()}}
            )
    if publish:
        n = _ledger(s, store, True).upsert("factors_daily", rows, "region,date")
        typer.echo(f"factors_daily: {n} filas desde {since}")


@ingest_app.command("short-interest")
def ingest_short_interest(
    days: int = typer.Option(45, "--dias", help="Fechas de liquidación de los últimos N días."),
    publish: bool = typer.Option(True, "--publish/--dry-run", help="Escribir short_interest."),
    local_only: bool = typer.Option(False, "--local-only", help="Sin copia en Storage."),
) -> None:
    """Posiciones cortas de FINRA (R8, ADR-0015) de los miembros actuales ->
    normalized/short_interest.parquet y short_interest. Contexto, nunca regla."""
    from datetime import UTC, datetime, timedelta

    from radar.ingest.context import SHORT_PATH, short_interest_rows, update_short_interest
    from radar.ingest.prices import MARKET_SYMBOLS, live_symbols
    from radar.providers.finra import FinraShortInterest

    s, store = _data_store(local_only)
    syms = [x for x in live_symbols() if x not in MARKET_SYMBOLS]
    today = datetime.now(UTC).date()
    since = today - timedelta(days=days)
    rows = update_short_interest(store, FinraShortInterest(), syms, since, today, log=typer.echo)
    typer.echo(f"posiciones cortas: {len(rows)} filas nuevas")
    if publish:
        out = short_interest_rows(store.read_parquet(SHORT_PATH), since)
        n = _ledger(s, store, True).upsert("short_interest", out, "symbol,settlement_date")
        typer.echo(f"short_interest: {n} filas desde {since}")


@ingest_app.command("forensic")
def ingest_forensic(
    days: int = typer.Option(30, "--dias", help="Presentaciones de los últimos N días."),
    since_opt: str = typer.Option("", "--desde", help="Primera fecha (AAAA-MM-DD); anula --dias."),
    publish: bool = typer.Option(True, "--publish/--dry-run", help="Escribir forensic_flags."),
    local_only: bool = typer.Option(False, "--local-only", help="Sin copia en Storage."),
) -> None:
    """Alarmas forenses de EDGAR (R9, ADR-0015): frases fijas de conclusión negativa
    (control interno no efectivo, duda sobre la continuidad, no fiarse de estados previos)
    en las presentaciones de los miembros actuales. Contexto, nunca regla."""
    from datetime import UTC, date, datetime, timedelta

    from radar.ingest.context import FORENSIC_PATH, forensic_rows, update_forensic
    from radar.ingest.prices import live_symbols
    from radar.providers.edgar import Edgar, EdgarFullText

    s, store = _data_store(local_only)
    if not s.sec_user_agent:
        raise typer.BadParameter("falta SEC_USER_AGENT")
    edgar = Edgar.create(s.sec_user_agent, max_per_second=s.providers.edgar.max_requests_per_second)
    symbols_of: dict[str, list[str]] = {}
    for sym, cik in live_symbols().items():
        if cik:
            symbols_of.setdefault(cik.zfill(10), []).append(sym)
    today = datetime.now(UTC).date()
    since = date.fromisoformat(since_opt) if since_opt else today - timedelta(days=days)
    rows = update_forensic(store, EdgarFullText(edgar), sorted(symbols_of), since, today,
                           log=typer.echo)  # fmt: skip
    typer.echo(f"alarmas forenses: {len(rows)} documentos desde {since}")
    if publish:
        out = forensic_rows(store.read_parquet(FORENSIC_PATH), symbols_of)
        n = _ledger(s, store, True).upsert(
            "forensic_flags", out, "symbol,kind,accession_no,document"
        )
        typer.echo(f"forensic_flags: {n} filas")


@ingest_app.command("attention")
def ingest_attention(
    publish: bool = typer.Option(
        False, "--publish/--dry-run", help="Escribir en attention_weekly (Postgres)."
    ),
    as_of: str = typer.Option("", "--as-of", help="Sesión t (AAAA-MM-DD); por defecto la última."),
    sin_noticias: bool = typer.Option(
        False, "--sin-noticias", help="Sin Finnhub (unas 500 peticiones, ~9 minutos)."
    ),
    local_only: bool = typer.Option(False, "--local-only", help="Sin copia en Storage."),
) -> None:
    """Registro de atención (ADR-0016): visitas a Wikipedia (7 días frente a su media de un
    año) y titulares de Finnhub de cada miembro. Solo contexto para el panel de IC en vivo;
    nunca regla."""
    from datetime import date

    import pandas as pd

    from radar.ingest.attention import attention_rows, store_attention
    from radar.ingest.prices import MARKET_SYMBOLS, PRICES_DIR, live_symbols
    from radar.providers.finnhub import Finnhub
    from radar.providers.wikimedia import Wikimedia

    s, store = _data_store(local_only)
    spy = store.read_parquet(f"{PRICES_DIR}/SPY.parquet")
    if spy is None or spy.empty:
        raise typer.BadParameter("sin precios de SPY")
    t = date.fromisoformat(as_of) if as_of else pd.Timestamp(spy["date"].max()).date()
    members = {k: v for k, v in live_symbols().items() if k not in MARKET_SYMBOLS and v}
    wm = Wikimedia.create(s.wikimedia_user_agent)
    by_cik = wm.articles(members.values())
    arts = {k: by_cik[c.zfill(10)] for k, c in members.items() if c.zfill(10) in by_cik}
    missing = [k for k in members if k not in arts]
    arts |= wm.articles_by_ticker(missing) if missing else {}
    none = ", ".join(sorted(set(members) - set(arts)))
    typer.echo(f"atención {t}: {len(arts)} de {len(members)} valores con artículo en la "
               f"Wikipedia inglesa (sin artículo: {none})")  # fmt: skip
    fh = None
    if s.finnhub_api_key and not sin_noticias:
        fh = Finnhub.create(
            s.finnhub_api_key.get_secret_value(),
            max_requests_per_minute=s.providers.finnhub.max_requests_per_minute,
        )
    elif not sin_noticias:
        typer.echo("  aviso: sin FINNHUB_API_KEY, solo Wikipedia")
    rows = attention_rows(t, list(members), arts, wm.daily_views,
                          fh.company_news if fh else None, log=typer.echo)  # fmt: skip
    store_attention(store, rows)
    ok_w = sum(r["wiki_abnormal"] is not None for r in rows)
    ok_n = sum(r["news_7d"] is not None for r in rows)
    typer.echo(f"  {len(rows)} filas · atención anómala en {ok_w} · noticias en {ok_n}")
    if publish:
        _ledger(s, store, True).upsert("attention_weekly", rows, "as_of,symbol")
        typer.echo("  publicado en attention_weekly")


def _price_providers(s, raw):  # -> list[PriceProvider]
    from radar.providers.alpaca import AlpacaPrices
    from radar.providers.base import PriceProvider
    from radar.providers.massive import Massive
    from radar.providers.yahoo import YahooPrices

    if not s.alpaca_api_key_id or not s.alpaca_api_secret_key:
        raise typer.BadParameter("faltan ALPACA_API_KEY_ID y ALPACA_API_SECRET_KEY")
    provs: list[PriceProvider] = [
        AlpacaPrices.create(
            s.alpaca_api_key_id.get_secret_value(),
            s.alpaca_api_secret_key.get_secret_value(),
            raw=raw,
            max_requests_per_minute=s.providers.alpaca.max_requests_per_minute,
        )
    ]
    if s.massive_api_key:
        provs.append(
            Massive.create(
                s.massive_api_key.get_secret_value(),
                raw=raw,
                max_requests_per_minute=s.providers.massive.max_requests_per_minute,
            )
        )
    provs.append(YahooPrices())
    return provs


def _ingest_prices(s, store, symbols: list[str] | None):  # -> (summary, symbols)
    from datetime import UTC, datetime

    from radar.ingest.prices import last_closed_end, live_symbols, update_prices
    from radar.providers.http import RawStore

    syms = symbols or list(live_symbols())
    provs = _price_providers(s, RawStore(store.root / "raw", store.remote))
    summ = update_prices(store, provs, syms, last_closed_end(datetime.now(UTC)), log=typer.echo)
    typer.echo(
        f"precios: {summ.updated} símbolos actualizados, {summ.new_bars} barras nuevas, "
        f"última sesión {summ.latest_session}, fuentes {dict(summ.by_source)}"
    )
    if summ.fallback_symbols:
        typer.echo(f"  respaldo: {summ.fallback_symbols}")
    if summ.missing_latest:
        typer.echo(f"  sin la última sesión: {summ.missing_latest}")
    return summ, syms


@ingest_app.command("prices")
def ingest_prices(
    symbols: str = typer.Option("", "--symbols", help="Solo estos símbolos (A,B,C)."),
    local_only: bool = typer.Option(False, "--local-only", help="Sin copia en Storage."),
) -> None:
    """Precios en vivo (Alpaca -> Massive -> yfinance): descarga inicial desde 2016 e
    incremental después -> normalized/prices/{SYMBOL}.parquet."""
    s, store = _data_store(local_only)
    only = [x.strip().upper() for x in symbols.split(",") if x.strip()]
    _ingest_prices(s, store, only or None)


@ingest_app.command("fundamentals")
def ingest_fundamentals(
    force: bool = typer.Option(False, "--force", help="Descarga todo aunque no haya cambios."),
    historical: bool = typer.Option(
        False, "--historical", help="Todas las empresas que han estado en el índice desde 2012."
    ),
    local_only: bool = typer.Option(False, "--local-only", help="Sin copia en Storage."),
) -> None:
    """EDGAR companyfacts + índice de presentaciones de los miembros actuales (o, con
    ``--historical``, de todo el universo histórico para el backtest, VALIDATION D1-D3);
    solo se descargan de nuevo las empresas con un 10-K/10-Q nuevo."""
    from radar.ingest.fundamentals import update_fundamentals
    from radar.ingest.prices import live_symbols
    from radar.providers.edgar import Edgar
    from radar.providers.http import RawStore

    s, store = _data_store(local_only)
    if not s.sec_user_agent:
        raise typer.BadParameter("falta SEC_USER_AGENT")
    edgar = Edgar.create(
        s.sec_user_agent,
        raw=RawStore(store.root / "raw", None),  # companyfacts are large: raw stays local
        max_per_second=s.providers.edgar.max_requests_per_second,
    )
    ciks = {c for c in live_symbols().values() if c}
    if historical:
        from radar.ingest.universe import read_table

        ciks |= {r.cik.zfill(10) for r in read_table() if r.cik}
    run = update_fundamentals(store, edgar, ciks, force=force, log=typer.echo)
    typer.echo(
        f"fundamentales: {run.checked} revisadas, {len(run.refreshed)} actualizadas, "
        f"{len(run.errors)} errores"
    )


def _run_dq(store, syms: list[str], summ):  # -> DqReport
    import json

    import pandas as pd

    from radar.dq import DqReport, check_prices, check_sources
    from radar.ingest.prices import ACTIONS_DIR, PRICES_DIR

    bars = {x: store.read_parquet(f"{PRICES_DIR}/{x}.parquet") for x in syms}
    bars = {k: (v if v is not None else pd.DataFrame(columns=["date"])) for k, v in bars.items()}
    spy = bars.get("SPY")
    cal = [] if spy is None or spy.empty else sorted(pd.Timestamp(d).date() for d in spy["date"])
    splits: dict[str, set] = {}
    for x in syms:
        a = store.read_parquet(f"{ACTIONS_DIR}/{x}.parquet")
        if a is not None and not a.empty:
            splits[x] = {pd.Timestamp(d).date() for d in a.loc[a["kind"] == "split", "ex_date"]}
    as_of = cal[-1] if cal else summ.end
    rep = DqReport(as_of)
    since = cal[-260] if len(cal) > 260 else None  # last year: older history was checked
    check_prices(rep, {k: v for k, v in bars.items() if k != "SPY"}, cal, splits, since=since)
    check_sources(rep, summ.fallback_symbols, len(syms))
    store.write_bytes(f"reports/dq_{as_of}.json", json.dumps(rep.to_json(), indent=1).encode())
    store.write_bytes(f"reports/dq_{as_of}.md", rep.markdown().encode())
    return rep


run_app = typer.Typer(help="Ejecuciones del pipeline (SPEC §4).")
app.add_typer(run_app, name="run")


def _publish_market(s: Any, store: Any, syms: list[str], as_of: Any, dq: dict[str, Any],
                    sources: dict[str, Any]) -> None:  # fmt: skip
    """Prices (last 3 years), EURUSD, tickers and constituents_history to Postgres, plus a
    ``runs`` row with the dq report (SPEC §5). Upserts: re-running is harmless."""
    from datetime import UTC, datetime

    from radar.ingest.prices import load_derived
    from radar.ingest.universe import read_table
    from radar.providers.constituents import (
        DATASETS_CONSTITUENTS_URL,
        fetch_text,
        parse_datasets_constituents,
    )
    from radar.publish import (
        SupabaseWriter,
        publish_fx,
        publish_macro,
        publish_prices,
        publish_reference,
    )

    if not s.supabase_url or not s.supabase_service_role_key:
        raise typer.BadParameter("faltan SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY")
    w = SupabaseWriter(s.supabase_url, s.supabase_service_role_key.get_secret_value())
    started = datetime.now(UTC).isoformat()
    derived = {x: d for x in syms if (d := load_derived(store, x)) is not None}
    n_p = publish_prices(w, derived, as_of)
    fx = store.read_parquet("normalized/fx.parquet")
    n_fx = 0 if fx is None else publish_fx(w, fx, as_of)
    macro = store.read_parquet("normalized/macro.parquet")
    if macro is not None:
        publish_macro(w, macro, as_of)
    table = read_table()
    cik = {r.ticker: r.cik for r in table if r.end is None}
    cur = {m.symbol: {"cik": cik.get(m.symbol, m.cik), "name": m.name,
                      "gics_sector": m.gics_sector, "gics_sub_industry": m.gics_sub_industry,
                      "is_eligible": None}
           for m in parse_datasets_constituents(fetch_text(DATASETS_CONSTITUENTS_URL))}  # fmt: skip
    n_t, n_h = publish_reference(w, table, cur)
    import json

    dq = json.loads(json.dumps(dq, default=str))
    w.insert("runs", {"kind": "weekly_prices", "as_of": as_of.isoformat(), "status":
                      "ok" if not dq.get("errors") else "dq_errors", "started_at": started,
                      "finished_at": datetime.now(UTC).isoformat(), "sources": sources,
                      "dq_report": dq})  # fmt: skip
    typer.echo(f"Postgres: {n_p} precios, {n_fx} EURUSD, {n_t} tickers, {n_h} intervalos")


@run_app.command("weekly")
def run_weekly(
    to: str = typer.Option("prices", "--to", help="Último paso: prices."),
    dry_run: bool = typer.Option(False, "--dry-run", help="Sin escribir en Postgres."),
    local_only: bool = typer.Option(False, "--local-only", help="Sin copia en Storage."),
) -> None:
    """Ejecución semanal hasta el paso indicado. Por ahora: precios + EURUSD + VIX + dq
    y publicación en Postgres."""
    if to != "prices":
        raise typer.BadParameter("de momento solo --to prices (Fase 1)")
    s, store = _data_store(local_only)
    summ, syms = _ingest_prices(s, store, None)
    ingest_fx(start="2011-01-01", local_only=local_only)
    ingest_vix(start="2011-01-01", local_only=local_only)
    try:
        ingest_macro(start="2016-01-01", local_only=local_only)
    except Exception as e:  # informative series: never block the weekly run
        typer.echo(f"  aviso: series macro de FRED no descargadas ({type(e).__name__})")
    rep = _run_dq(store, syms, summ)
    j = rep.to_json()
    typer.echo(
        f"dq {rep.as_of}: {j['errors']} errores, {j['flags']} banderas, {j['warnings']} avisos"
    )
    for i in rep.errors:
        typer.echo(f"  ERROR {i.check}: {i.detail}")
    if not dry_run and not local_only:
        src = {"by_source": dict(summ.by_source), "fallback": summ.fallback_symbols}
        _publish_market(s, store, syms, rep.as_of, j, src)
    if rep.errors:
        raise typer.Exit(code=1)


@app.command("publish")
def publish_market(
    local_only: bool = typer.Option(False, "--local-only", help="Leer solo la copia local."),
) -> None:
    """Publica en Postgres lo ya descargado (precios 3 años, EURUSD, tickers, intervalos)."""
    import json

    from radar.ingest.prices import live_symbols

    s, store = _data_store(local_only)
    syms = list(live_symbols())
    spy = store.read_parquet("normalized/prices/SPY.parquet")
    if spy is None:
        raise typer.BadParameter("sin precios: ejecuta antes radar run weekly --dry-run")
    import pandas as pd

    as_of = pd.Timestamp(spy["date"].max()).date()
    raw = store.read_bytes(f"reports/dq_{as_of}.json")
    dq = json.loads(raw) if raw else {}
    _publish_market(s, store, syms, as_of, dq, {"manual": True})


def _code_sha() -> str | None:
    import os
    import subprocess

    from radar.config import PIPELINE_ROOT

    if os.environ.get("GITHUB_SHA"):
        return os.environ["GITHUB_SHA"]
    try:
        out = subprocess.run(["git", "rev-parse", "HEAD"], capture_output=True, text=True,
                             check=True, cwd=PIPELINE_ROOT)  # fmt: skip
        return out.stdout.strip() or None
    except (OSError, subprocess.CalledProcessError):
        return None


def _fx_map(store: Any) -> dict[Any, float]:
    import pandas as pd

    fx = store.read_parquet("normalized/fx.parquet")
    if fx is None:
        return {}
    return {pd.Timestamp(d).date(): float(v)
            for d, v in zip(fx["date"], fx["eurusd"], strict=True)}  # fmt: skip


def _ledger(s: Any, store: Any, publish: bool) -> Any:
    from radar.ledger.store import LocalLedger, SupabaseLedger

    if not publish:  # dry run: local JSON only, never copied to Storage
        from radar.storage.parquet_store import DataStore

        return LocalLedger(DataStore(store.root, None))
    if not s.supabase_url or not s.supabase_service_role_key:
        raise typer.BadParameter("faltan SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY")
    return SupabaseLedger(s.supabase_url, s.supabase_service_role_key.get_secret_value())


def _scoring_week(s: Any, store: Any, p: Any, as_of: str) -> tuple[Any, Any, Any]:
    """Eligibility, scores, regime, selection, setup and vetoes at ``t`` + fundamentals dq."""
    import json
    from datetime import date

    import pandas as pd

    from radar.dq import DqReport, check_fundamentals, check_statements, count_sources
    from radar.ingest.prices import MARKET_SYMBOLS, PRICES_DIR, live_symbols, load_derived
    from radar.providers.constituents import (
        DATASETS_CONSTITUENTS_URL,
        fetch_text,
        parse_datasets_constituents,
    )
    from radar.providers.finnhub import Finnhub
    from radar.weekly import compute_week, future_sessions
    from radar.weekly_io import finnhub_window, load_inputs

    spy = store.read_parquet(f"{PRICES_DIR}/SPY.parquet")
    if spy is None:
        raise typer.BadParameter("sin precios de SPY: ejecuta antes radar run weekly --to prices")
    t = date.fromisoformat(as_of) if as_of else pd.Timestamp(spy["date"].max()).date()
    gics = {m.symbol: m.gics_sector for m in parse_datasets_constituents(
        fetch_text(DATASETS_CONSTITUENTS_URL))}  # fmt: skip
    members = {sym: (cik, gics.get(sym)) for sym, cik in live_symbols().items()
               if sym not in MARKET_SYMBOLS}  # fmt: skip
    rows = None
    latest = pd.Timestamp(spy["date"].max()).date()
    # The live calendar (Finnhub) is valid for the latest session, with or without --as-of;
    # an older t has no calendar and V1/X4 cannot see its earnings: say so.
    if s.finnhub_api_key and t >= latest:
        a, b = finnhub_window(t)
        rows = Finnhub.create(s.finnhub_api_key.get_secret_value()).earnings(a, b)
    else:
        typer.echo(f"  AVISO: sin calendario de resultados para {t} (V1 y X4 no ven resultados)")
    inp = load_inputs(store, t, members, rows, log=typer.echo)
    for x in MARKET_SYMBOLS:
        if x not in inp.prices:
            d = load_derived(store, x)
            if d is not None:
                inp.prices[x] = d[[pd.Timestamp(v).date() <= t for v in d["date"]]]
    # DATA §6: accounting identity (flag -> G2/V4) and missing XBRL tags (warning), before
    # eligibility so the flags count this week.
    fdq = DqReport(t)
    check_statements(fdq, inp.views)
    for sym, checks in fdq.flagged().items():
        inp.dq_flags.setdefault(sym, []).extend(checks)
    res = compute_week(p, t, inp.prices, inp.views, inp.members, inp.vix, inp.dq_flags,
                       inp.earnings, future_sessions(t))  # fmt: skip
    candidates = [e.symbol for e in res.eligibility if e.rules["G1"].passed]
    check_fundamentals(fdq, {k: i.metrics for k, i in res.inputs.items()}, candidates,
                       len(res.eligible))  # fmt: skip
    count_sources(fdq, {k: v.ttm.sources for k, v in inp.views.items() if v and v.ttm})
    store.write_bytes(f"reports/dq_fundamentals_{t}.json",
                      json.dumps(fdq.to_json(), indent=1, default=str).encode())  # fmt: skip
    return res, inp, fdq


def _publish_fundamentals(ledger: Any, res: Any, inp: Any) -> None:
    """SPEC §5 fundamentals tables: filings, quarterly fundamentals and metrics_snapshot."""
    from radar.publish_fundamentals import filings_rows, metrics_snapshot_rows, quarterly_rows

    t = res.t
    acceptance = {
        sym: {str(r["accessionNumber"]): str(r["acceptanceDateTime"])
              for r in inp.filings.get(cik, []) if r.get("acceptanceDateTime")}
        for sym, (cik, _) in inp.members.items() if cik
    }  # fmt: skip
    ledger.upsert("filings", filings_rows(inp.members, inp.filings, t), "accession_no,symbol")
    ledger.upsert("fundamentals", quarterly_rows(inp.snapshots, acceptance),
                  "symbol,period_end,fiscal_period,accepted_at")  # fmt: skip
    has_view = {s: v is not None for s, v in inp.views.items()}
    ledger.upsert("metrics_snapshot",
                  metrics_snapshot_rows(t, res.raw, res.eligibility, inp.dq_flags, has_view),
                  "symbol,as_of")  # fmt: skip


def _echo(text: str) -> None:
    import sys

    sys.stdout.buffer.write((text + "\n").encode("utf-8"))
    sys.stdout.flush()


def _satellite_history(
    store: Any, ledger: Any, inp: Any, fx: dict[Any, float], t: Any
) -> list[float]:
    """M10 input: daily EUR value of the real satellite up to ``t``."""
    import pandas as pd

    from radar.ingest.prices import load_derived
    from radar.ledger.satellite import satellite_equity_eur

    cap = next((r["value"] for r in ledger.select("settings") if r["key"] == "capital_eur"), None)
    positions, fills = ledger.select("positions"), ledger.select("fills")
    if cap is None or not fills:
        return []
    closes: dict[str, dict[Any, float]] = {}
    for sym in {str(r["symbol"]) for r in positions}:
        d = inp.prices.get(sym)
        if d is None:
            d = load_derived(store, sym)
        if d is not None:
            pairs = zip(d["date"], d["close"], strict=True)
            closes[sym] = {pd.Timestamp(x).date(): float(c) for x, c in pairs}
    days = [pd.Timestamp(x).date() for x in inp.prices["SPY"]["date"]]
    return satellite_equity_eur(
        float(cap), positions, fills, closes, fx, [d for d in days if d <= t]
    )


@run_app.command("scoring")
def run_scoring(
    as_of: str = typer.Option("", "--as-of", help="Sesión t (AAAA-MM-DD); por defecto la última."),
    publish: bool = typer.Option(
        False, "--publish/--dry-run", help="Escribir señales y sección transversal en Postgres."
    ),
    notify: bool = typer.Option(False, "--notify", help="Enviar el resumen por Telegram."),
    local_only: bool = typer.Option(False, "--local-only", help="Sin copia en Storage."),
) -> None:
    """Pasos 6-11 y 13-14: elegibilidad, puntuación, régimen, selección, setup, vetos,
    registro de señales, publicación e informe. En seco, el registro va a
    ``data/ledger/*.json``."""
    from datetime import UTC, datetime

    from radar.ledger.jobs import (
        cross_section_rows,
        earnings_rows,
        fundamentals_rows,
        regime_row,
        run_id_for,
        watchlist_rows,
        weekly_ledger,
    )
    from radar.notify.messages import weekly_summary
    from radar.weekly_io import view_then_fn
    from radar.weekly_report import markdown

    s, store = _data_store(local_only)
    p = load_strategy_params(s.strategy_path)
    res, inp, fdq = _scoring_week(s, store, p, as_of)
    t = res.t
    ledger = _ledger(s, store, publish)
    sha = _code_sha()
    run_id = ledger.insert_run({
        "kind": "weekly", "as_of": t.isoformat(), "strategy_version": p.version,
        "code_sha": sha, "status": "ok" if not fdq.errors else "dq_errors",
        "started_at": datetime.now(UTC).isoformat(), "dq_report": fdq.to_json(),
    }) or run_id_for("weekly", t)  # fmt: skip
    ledger.upsert("regime", [regime_row(res, inp, p)], "as_of")
    from radar.weekly_io import week_context

    try:  # context only (ADR-0015): a failure never blocks the week
        ctx = week_context(store, inp)
    except Exception as exc:
        typer.echo(f"  AVISO: sin contexto semanal ({type(exc).__name__}: {exc})")
        ctx = None
    ledger.upsert("scores_weekly", cross_section_rows(p, res, inp, ctx), "as_of,symbol")
    fx = _fx_map(store)
    eurusd = next((fx[d] for d in sorted(fx, reverse=True) if d <= t), None)
    sat = _satellite_history(store, ledger, inp, fx, t)  # M10
    wl = weekly_ledger(p, res, inp, ledger, strategy_version=p.version, code_sha=sha,
                       run_id=run_id, eurusd=eurusd,
                       view_then=view_then_fn(store, inp.members, t),
                       equity_history_eur=sat)  # fmt: skip
    ledger.upsert("watchlist", watchlist_rows(res, run_id), "run_id,symbol")
    ledger.upsert("earnings_calendar", earnings_rows(inp), "symbol,date")
    ledger.upsert("fundamentals_annual", fundamentals_rows(t, inp.views),
                  "symbol,period_end,fiscal_period")  # fmt: skip
    _publish_fundamentals(ledger, res, inp)
    md = markdown(res, inp) + "\n\n" + fdq.markdown()
    act = [r for r in wl.signals if r["blocked_by"] is None]
    md += (f"\n\n## Registro\n\nSeñales registradas: {len(act)} · sombras: "
           f"{len(wl.signals) - len(act)} · salidas X5-X8: {len(wl.exits)} · eventos nuevos: "
           f"{len(wl.new_events)} · abiertas: {len(wl.open_positions)}")  # fmt: skip
    store.write_bytes(f"reports/scoring_{t}.md", md.encode())
    ledger.finish_run(run_id, datetime.now(UTC).isoformat())  # /estado: duration of the run
    _echo(md)
    if notify:
        from radar.notify import build_notifier

        sym = {str(r["id"]): str(r["symbol"]) for r in ledger.select("signals")}
        j = fdq.to_json()
        text = weekly_summary(t, res.regime.state, res.regime.max_new_per_week,
                              len(res.eligible), wl.signals, len(res.watchlist),
                              [(sym.get(e.signal_id, "?"), e) for e in wl.exits],
                              f"dq: {j['errors']} errores, {j['warnings']} avisos")  # fmt: skip
        build_notifier(s).send(text)


@run_app.command("daily")
def run_daily(
    publish: bool = typer.Option(True, "--publish/--dry-run", help="Escribir en Postgres."),
    notify: bool = typer.Option(True, "--notify/--no-notify", help="Avisos por Telegram."),
    local_only: bool = typer.Option(False, "--local-only", help="Sin copia en Storage."),
) -> None:
    """Job diario (SPEC §4.3): precios de los tickers con señal pendiente o posición
    abierta, SPY, ETFs y EURUSD; máquina de estados; outcomes; avisos."""
    from datetime import UTC, datetime

    import pandas as pd

    from radar.ingest.prices import MARKET_SYMBOLS, PRICES_DIR, load_derived
    from radar.ledger.jobs import FINAL, daily_ledger
    from radar.ledger.state import Earnings
    from radar.notify.messages import daily_alerts
    from radar.weekly import future_sessions

    started = datetime.now(UTC).isoformat()
    s, store = _data_store(local_only)
    p = load_strategy_params(s.strategy_path)
    ledger = _ledger(s, store, publish)
    sigs = ledger.select("signals")
    done = {str(r["signal_id"]) for r in ledger.select("signal_events") if r["type"] in FINAL}
    watch, held = _watch_and_held(ledger)
    syms = sorted({str(r["symbol"]) for r in sigs if str(r["id"]) not in done}
                  | set(MARKET_SYMBOLS) | set(watch) | set(held))  # fmt: skip
    _ingest_prices(s, store, syms)
    ingest_fx(start="2011-01-01", local_only=local_only)
    spy = store.read_parquet(f"{PRICES_DIR}/SPY.parquet")
    if spy is None or spy.empty:
        raise typer.BadParameter("sin precios de SPY")
    hist = sorted(pd.Timestamp(d).date() for d in spy["date"])
    today = hist[-1]
    sessions = hist + future_sessions(today)
    cache: dict[str, Any] = {}

    def prices(sym: str) -> Any:
        if sym not in cache:
            cache[sym] = load_derived(store, sym)
        return cache[sym]

    earn: dict[str, list[Earnings]] = {}
    for r in ledger.select("earnings_calendar"):
        tm = r.get("time") if r.get("time") in ("bmo", "amc", "dmh") else "unknown"
        earn.setdefault(str(r["symbol"]), []).append(Earnings(pd.Timestamp(r["date"]).date(), tm))
    res = daily_ledger(p, ledger, prices, today, sessions, earn, _fx_map(store))
    typer.echo(f"diario {today}: {sum(len(x.new) for x in res.new_events)} eventos nuevos, "
               f"{len(res.x4_alerts)} avisos X4, {res.outcomes} outcomes")  # fmt: skip
    # Trace for /estado (the weekly job already records its own row).
    finished = datetime.now(UTC).isoformat()
    ledger.insert_run({"kind": "daily", "as_of": today.isoformat(), "status": "ok",
                       "code_sha": _code_sha(), "strategy_version": p.version,
                       "started_at": started, "finished_at": finished})  # fmt: skip
    model = [x for x in res.new_events if x.row.get("blocked_by") is None]
    open_ids = {str(r["id"]): str(r["symbol"]) for r in ledger.select("positions")
                if r.get("status") == "open"}  # fmt: skip
    invalidators: dict[str, list[str]] = {}
    for t in ledger.select("theses"):
        sym = open_ids.get(str(t["position_id"]))
        if sym:
            invalidators.setdefault(sym, []).extend(str(i) for i in t.get("invalidators") or [])
    text = daily_alerts([(x.sig.symbol, e) for x in model for e in x.new],
                        [(x.sig.symbol, e) for x, e in res.x4_alerts],
                        [(x.sig.symbol, d) for x, d in res.earnings_soon],
                        invalidators)  # fmt: skip
    ctx = _context_alerts(s, p, ledger, today, sessions, prices, watch,
                          sorted(set(held) | set(open_ids.values())), held, publish)  # fmt: skip
    for msg in (text, ctx):
        if msg:
            _echo(msg)
            if notify:
                from radar.notify import build_notifier

                build_notifier(s).send(msg)


@run_app.command("dayview")
def run_dayview(
    pending_only: bool = typer.Option(
        False, "--pending-only", help="Solo si hay una petición pendiente desde la web."
    ),
    publish: bool = typer.Option(False, "--publish/--dry-run", help="Escribir en Postgres."),
    notify: bool = typer.Option(False, "--notify", help="Enviar el resumen por Telegram."),
    prices: bool = typer.Option(
        True, "--precios/--sin-precios", help="Actualizar antes precios, VIX y fundamentales."
    ),
    local_only: bool = typer.Option(False, "--local-only", help="Sin copia en Storage."),
) -> None:
    """Vista del día bajo demanda (ADR-0016): elegibilidad, puntuaciones, embudo y setup con
    el último cierre, en ``day_view``. Mismo código que el semanal, pero NO genera señales ni
    toca el registro, la vigilancia ni ``scores_weekly``."""
    from datetime import UTC, datetime

    from radar.dayview import day_view_rows, next_request, summary
    from radar.ledger.jobs import cross_section_rows
    from radar.weekly_io import week_context

    s, store = _data_store(local_only)
    ledger = _ledger(s, store, publish)
    req: dict[str, Any] | None = None
    if pending_only:
        found = next_request(ledger.select_eq("day_view_requests", {"status": "pending"}))
        if found is None:
            typer.echo("vista del día: sin peticiones pendientes")
            return
        req = dict(found)
        req.update(status="running", started_at=datetime.now(UTC).isoformat())
        ledger.upsert("day_view_requests", [req], "id")

    def close_request(status: str, message: str, as_of: str | None = None) -> None:
        if req is not None:
            req.update(status=status, message=message[:2000], as_of=as_of,
                       finished_at=datetime.now(UTC).isoformat())  # fmt: skip
            ledger.upsert("day_view_requests", [req], "id")

    try:
        if prices:
            summ, syms = _ingest_prices(s, store, None)
            try:
                ingest_vix(start="2011-01-01", local_only=local_only)
            except Exception as e:  # the regime then uses the last stored VIX
                typer.echo(f"  aviso: VIX sin actualizar ({type(e).__name__})")
            try:
                ingest_fundamentals(force=False, historical=False, local_only=local_only)
            except Exception as e:
                typer.echo(f"  aviso: fundamentales sin actualizar ({type(e).__name__})")
            _run_dq(store, syms, summ)  # dq flags of today's session (G2/V4)
        p = load_strategy_params(s.strategy_path)
        res, inp, _ = _scoring_week(s, store, p, "")
        try:  # context only (ADR-0015)
            ctx = week_context(store, inp)
        except Exception as exc:
            typer.echo(f"  AVISO: sin contexto ({type(exc).__name__}: {exc})")
            ctx = None
        now = datetime.now(UTC).isoformat()
        rows = day_view_rows(cross_section_rows(p, res, inp, ctx), now,
                             str(req["id"]) if req else None)  # fmt: skip
        ledger.upsert("day_view", rows, "as_of,symbol")
        text = summary(res.t.isoformat(), rows)
    except Exception as exc:
        close_request("failed", f"{type(exc).__name__}: {exc}")
        raise
    close_request("done", text, res.t.isoformat())
    _echo(text)
    if notify:
        from radar.notify import build_notifier

        build_notifier(s).send(text)


def _watch_and_held(ledger: Any) -> tuple[list[str], list[str]]:
    """Watch-list symbols of the last weekly run and the stocks held in Patrimonio."""
    from radar.alerts import held_stocks

    wl = ledger.select("watchlist")
    last = max((str(r["as_of"]) for r in wl), default=None)
    watch = sorted({str(r["symbol"]) for r in wl if str(r["as_of"]) == last})
    held = held_stocks(ledger.select("pf_transactions"), ledger.select("pf_instruments"))
    return watch, held


def _context_alerts(s: Any, p: Any, ledger: Any, today: Any, sessions: Any, prices: Any,
                    watch: list[str], filers: list[str], held: list[str],
                    publish: bool) -> str | None:  # fmt: skip
    """A2/A3/B1 (context, never orders): watch-list names that reach C4 and P1-P4 today,
    earnings of your stocks within 5 sessions and their new material 8-Ks."""
    import pandas as pd

    from radar.alerts import earnings_soon, entered_setup, new_filings
    from radar.ingest.fundamentals import recent_rows
    from radar.notify.messages import context_alerts
    from radar.providers.edgar import Edgar
    from radar.publish_fundamentals import filings_rows

    setup: list[str] = []
    for sym in watch:
        try:
            d = prices(sym)
        except Exception as e:  # one bad series must not stop the alerts
            typer.echo(f"aviso: {sym} sin precios ({type(e).__name__})")
            continue
        if d is not None and not d.empty and entered_setup(p, d):
            setup.append(sym)
    soon = earnings_soon(held, ledger.select("earnings_calendar"), today, sessions)
    fresh: list[dict[str, Any]] = []
    ciks = {str(r["symbol"]): r.get("cik") for r in ledger.select("tickers")}
    if filers and s.sec_user_agent:
        edgar = Edgar.create(s.sec_user_agent,
                             max_per_second=s.providers.edgar.max_requests_per_second)  # fmt: skip
        rows: list[dict[str, Any]] = []
        for sym in filers:
            cik = ciks.get(sym)
            if not cik:
                continue
            try:
                sub = edgar.submissions(str(cik))
            except Exception as e:  # EDGAR down must not stop the job
                typer.echo(f"aviso: EDGAR {sym} ({type(e).__name__})")
                continue
            rows += filings_rows({sym: (str(cik), None)}, {str(cik): recent_rows(sub)}, today, 1)
        known = {str(r["accession_no"]) for r in ledger.select("filings")}
        recent = (pd.Timestamp(today) - pd.Timedelta(days=10)).date()
        fresh = [f for f in new_filings(rows, known)
                 if f.get("filed_at") and pd.Timestamp(f["filed_at"]).date() >= recent]  # fmt: skip
        if publish and rows:
            ledger.upsert("filings", rows, "accession_no,symbol")
    return context_alerts(setup, [(e.symbol, e.day, e.time) for e in soon], fresh)


@app.command()
def version() -> None:
    """Muestra la versión del pipeline y la de la estrategia cargada."""
    settings = load_settings()
    params = load_strategy_params(settings.strategy_path)
    typer.echo(f"radar {package_version('radar')} · estrategia {params.version}")


if __name__ == "__main__":
    app()


@app.command("publish-filings")
def publish_filings(
    local_only: bool = typer.Option(True, "--local-only/--remote", help="Leer el Parquet local."),
) -> None:
    """Re-publica ``filings`` (10-K/10-Q, 8-K materiales con sus puntos, NT 10-K/10-Q) desde los
    índices de EDGAR ya guardados, sin recalcular la semana. Idempotente (upsert)."""
    import pandas as pd

    from radar.ingest.fundamentals import FILINGS_DIR
    from radar.ingest.prices import MARKET_SYMBOLS, PRICES_DIR, live_symbols
    from radar.publish_fundamentals import filings_rows

    s, store = _data_store(local_only)
    spy = store.read_parquet(f"{PRICES_DIR}/SPY.parquet")
    if spy is None:
        raise typer.BadParameter("sin precios de SPY: ejecuta antes radar run weekly --to prices")
    t = pd.Timestamp(spy["date"].max()).date()
    members: dict[str, tuple[str | None, str | None]] = {
        sym: (cik, None) for sym, cik in live_symbols().items() if sym not in MARKET_SYMBOLS
    }
    filings: dict[str, list[dict[str, Any]]] = {}
    for cik in sorted({c for c, _ in members.values() if c}):
        fil = store.read_parquet(f"{FILINGS_DIR}/{cik}.parquet")
        if fil is not None and not fil.empty:
            filings[cik] = fil.to_dict("records")  # pyright: ignore[reportArgumentType]
    rows = filings_rows(members, filings, t)
    n = _ledger(s, store, True).upsert("filings", rows, "accession_no,symbol")
    events = sum(1 for r in rows if r.get("items"))
    typer.echo(f"filings: {n} filas ({events} 8-K con puntos) para {len(filings)} empresas, t={t}")


@app.command("llm")
def run_llm(
    publish: bool = typer.Option(
        False, "--publish/--dry-run", help="Guardar los informes en Postgres."
    ),
    notify: bool = typer.Option(False, "--notify", help="Avisar por Telegram si hay tope."),
    symbols: str = typer.Option("", "--symbols", help="Solo estos tickers, separados por comas."),
    local_only: bool = typer.Option(False, "--local-only", help="Sin copia en Storage."),
) -> None:
    """Paso 12 (V1): analista LLM para candidatos y posiciones con presentación nueva
    (SPEC §7). Nunca bloquea la ejecución semanal."""
    from datetime import UTC, datetime

    from radar.ingest.universe import read_table
    from radar.llm.analyst import StepConfig, gate, run_step, select_symbols
    from radar.providers.edgar import Edgar, EdgarDocuments

    s, store = _data_store(local_only)
    cfg = StepConfig(s.llm_provider, s.llm_model, s.llm_max_requests_per_day,
                     s.llm_monthly_budget_usd, frozenset(s.llm.prices))  # fmt: skip
    why = gate(cfg)
    if why is None and (not s.llm_api_key or not s.llm_base_url):
        why = "faltan LLM_API_KEY / LLM_BASE_URL"
    if why is None and not s.sec_user_agent:
        why = "falta SEC_USER_AGENT"

    def warn(text: str) -> None:
        typer.echo(f"aviso: {text}")
        if notify:
            from radar.notify import build_notifier

            build_notifier(s).send(f"Radar S&P 500, analista LLM: {text}")

    if why is not None:
        warn(f"paso llm omitido: {why}")
        return
    ledger = _ledger(s, store, publish)
    syms = [x.strip().upper() for x in symbols.split(",") if x.strip()] or select_symbols(
        ledger.select("signals"), ledger.select("watchlist"), ledger.select("positions")
    )
    ciks = {r.ticker: r.cik for r in read_table() if r.end is None and r.cik}
    src = EdgarDocuments(
        Edgar.create(
            s.sec_user_agent or "", max_per_second=s.providers.edgar.max_requests_per_second
        )
    )
    now = datetime.now(UTC)
    existing = ledger.select("llm_reports")
    reviews = ledger.select("signal_reviews")
    client, budget = _llm_completer(s, [*existing, *reviews], now)
    cap = s.llm_max_requests_per_day or 10**6  # a paid primary is limited by the budget
    # The daily cap is shared with the devil's-advocate review (ADR-0016).
    res = run_step(syms, ciks, src, client, [*existing, *_today_only(reviews, now)], cap, now)
    if res.rows:
        ledger.upsert("llm_reports", res.rows, "cache_key")
    typer.echo(
        f"llm: {len(syms)} candidatos · {len(res.analysed)} analizados · {len(res.cached)} en "
        f"caché · {len(res.failed)} fallidos · {len(res.skipped)} sin 10-K/CIK · "
        f"gasto del mes {budget.spent:.4f} de {budget.limit:.2f} USD"
    )
    for r in res.rows:
        if r["error"]:
            typer.echo(f"  {r['symbol']}: {str(r['error'])[:200]}")
    if res.stopped:
        done = {*res.analysed, *res.cached, *res.failed, *res.skipped, *res.errors}
        warn(f"{res.stopped}; quedan {len([x for x in syms if x not in done])} pendientes")


def _today_only(rows: list[dict[str, Any]], now: Any) -> list[dict[str, Any]]:
    """Rows created today (UTC), reduced to what the daily cap counts, with a key that never
    matches an analyst cache key."""
    day = now.date().isoformat()
    return [{"cache_key": f"_review_{i}", "requests": r.get("requests"),
             "created_at": r.get("created_at")}
            for i, r in enumerate(rows) if str(r.get("created_at", ""))[:10] == day]  # fmt: skip


def _llm_completer(s: Any, spent_rows: list[dict[str, Any]], now: Any) -> tuple[Any, Any]:
    """Primary model, with the paid backup when there is budget (ADR-0002 §2.6). The monthly
    budget counts every pipeline LLM row (analyst reports and signal reviews)."""
    from decimal import Decimal

    from radar.llm.client import Completer, FallbackClient, LlmClient
    from radar.llm.pricing import Budget, Price, spent_this_month

    assert s.llm_api_key
    assert s.llm_base_url
    assert s.llm_model
    budget = Budget(Decimal(str(s.llm_monthly_budget_usd)), spent_this_month(spent_rows, now))
    paid = s.llm_monthly_budget_usd > 0

    def price(model: str) -> Price | None:
        p = s.llm.prices.get(model)
        return Price(p.input_per_m, p.output_per_m) if p and paid else None

    fb = s.llm.fallback
    primary_price = price(s.llm_model)
    primary = LlmClient(
        s.llm_base_url, s.llm_api_key.get_secret_value(), s.llm_model,
        price=primary_price, budget=budget if primary_price else None,
        max_tokens=fb.max_output_tokens if primary_price else None,
    )  # fmt: skip
    client: Completer = primary
    backup_price = price(fb.model)
    if backup_price and s.deepseek_api_key and s.llm_provider != fb.provider:
        client = FallbackClient(
            primary,
            LlmClient(fb.base_url, s.deepseek_api_key.get_secret_value(), fb.model,
                      price=backup_price, budget=budget, max_tokens=fb.max_output_tokens,
                      extra_body=fb.extra_body),
        )  # fmt: skip
    else:
        typer.echo(
            "llm: sin proveedor de respaldo (presupuesto 0, sin DEEPSEEK_API_KEY o sin tarifa)"
        )
    return client, budget


@app.command("review")
def run_review(
    publish: bool = typer.Option(
        False, "--publish/--dry-run", help="Guardar las revisiones en Postgres."
    ),
    notify: bool = typer.Option(False, "--notify", help="Enviar las revisiones por Telegram."),
    symbols: str = typer.Option("", "--symbols", help="Solo las señales de estos tickers."),
    local_only: bool = typer.Option(False, "--local-only", help="Sin copia en Storage."),
) -> None:
    """Revisión crítica («abogado del diablo») de cada señal operable nueva (ADR-0016):
    riesgos del último 10-Q, 8-K recientes, noticias y avisos del radar. Solo informativa
    (O4); nunca bloquea la ejecución semanal ni cambia la señal."""
    from datetime import UTC, datetime, timedelta

    from radar.ingest.context import FORENSIC_PATH
    from radar.ingest.universe import read_table
    from radar.llm.analyst import StepConfig, gate, requests_today
    from radar.llm.review import pending_signals, run_reviews
    from radar.notify.messages import review_summary
    from radar.providers.edgar import Edgar, EdgarDocuments
    from radar.providers.finnhub import Finnhub

    s, store = _data_store(local_only)
    cfg = StepConfig(s.llm_provider, s.llm_model, s.llm_max_requests_per_day,
                     s.llm_monthly_budget_usd, frozenset(s.llm.prices))  # fmt: skip
    why = gate(cfg)
    if why is None and (not s.llm_api_key or not s.llm_base_url):
        why = "faltan LLM_API_KEY / LLM_BASE_URL"
    if why is None and not s.sec_user_agent:
        why = "falta SEC_USER_AGENT"
    if why is not None:
        typer.echo(f"aviso: revisión crítica omitida: {why}")
        return
    ledger = _ledger(s, store, publish)
    now = datetime.now(UTC)
    reviews = ledger.select("signal_reviews")
    only = [x.strip().upper() for x in symbols.split(",") if x.strip()]
    pending = pending_signals(ledger.select("signals"), reviews, now, only)
    if not pending:
        typer.echo("revisión crítica: no hay señales operables nuevas sin revisar")
        return
    existing = ledger.select("llm_reports")
    client, budget = _llm_completer(s, [*existing, *reviews], now)
    used = requests_today([*existing, *reviews], now)
    cap = s.llm_max_requests_per_day or 10**6
    ciks = {r.ticker: r.cik for r in read_table() if r.end is None and r.cik}
    src = EdgarDocuments(
        Edgar.create(
            s.sec_user_agent or "", max_per_second=s.providers.edgar.max_requests_per_second
        )
    )
    fh = (Finnhub.create(s.finnhub_api_key.get_secret_value(),
                         max_requests_per_minute=s.providers.finnhub.max_requests_per_minute)
          if s.finnhub_api_key else None)  # fmt: skip

    def news(sym: str, a: Any, b: Any) -> list[dict[str, Any]]:
        return fh.company_news(sym, a, b) if fh else []

    hits = store.read_parquet(FORENSIC_PATH)
    cutoff = (now - timedelta(days=730)).date().isoformat()

    def context(sym: str, as_of: str) -> tuple[dict[str, Any] | None, list[dict[str, Any]]]:
        rows = ledger.select_eq("scores_weekly", {"as_of": as_of[:10], "symbol": sym})
        ctx = rows[0].get("context") if rows else None
        cik = str(ciks.get(sym, "")).zfill(10)
        fz: list[dict[str, Any]] = []
        if hits is not None and not hits.empty:
            m = hits[hits["cik"].astype(str).str.zfill(10) == cik]
            recs = [{str(k): v for k, v in r.items()} for r in m.to_dict("records")]
            fz = [r for r in recs if str(r.get("file_date") or "") >= cutoff]
        return ctx, fz

    res = run_reviews(pending, ciks, src, news, context, client, reviews, used, cap, now)
    if res.rows:
        ledger.upsert("signal_reviews", res.rows, "signal_id,prompt_version")
    typer.echo(f"revisión crítica: {len(pending)} señales · {len(res.reviewed)} revisadas · "
               f"{len(res.failed)} fallidas · gasto del mes {budget.spent:.4f} de "
               f"{budget.limit:.2f} USD")  # fmt: skip
    for sym, err in res.errors.items():
        typer.echo(f"  {sym}: {err}")
    if res.stopped:
        typer.echo(f"  aviso: {res.stopped}")
    if res.rows:
        text = review_summary(res.rows)
        _echo(text)
        if notify:
            from radar.notify import build_notifier

            build_notifier(s).send(text)


trials_app = typer.Typer(help="Registro de pruebas del backtest (VALIDATION §6): DSR y PBO.")
app.add_typer(trials_app, name="trials")


@trials_app.command("report")
def trials_report(
    period: str = typer.Option("development", help="development | validation"),
    selected: str | None = typer.Option(
        None, help="params_hash elegido; por defecto, el de mayor Sharpe del periodo"
    ),
) -> None:
    """Sharpe deflactado (A5) y probabilidad de sobreajuste (PBO, CSCV) con todas las pruebas."""
    from radar.backtest.trials import selection_report

    if period not in ("development", "validation"):
        raise typer.BadParameter("solo development o validation (el test no se toca)")
    ledger = _ledger(load_settings(), None, publish=True)
    rows = ledger.select("backtest_trials")
    same = [r for r in rows if r.get("period") == period]
    ok = [r for r in same if r.get("status") == "ok" and r.get("sharpe_weekly") is not None]
    typer.echo(
        f"pruebas: {len(rows)} en total · {len(same)} en {period} "
        f"({len(same) - len(ok)} fallidas o sin rentabilidades)"
    )
    if not ok:
        typer.echo("sin pruebas válidas: el informe aparece cuando exista el backtest (Fase 4)")
        return
    pick = selected or max(ok, key=lambda r: float(r["sharpe_weekly"]))["params_hash"]
    dsr, p = selection_report(rows, pick, period)  # type: ignore[arg-type]
    if dsr is None:
        raise typer.BadParameter(f"no hay una prueba válida con params_hash {pick}")
    ann = 52**0.5
    typer.echo(
        f"elegida {pick[:12]}: Sharpe anual {dsr.sharpe * ann:.2f} · por suerte cabría esperar "
        f"{dsr.sr0 * ann:.2f} con {dsr.trials} pruebas · DSR {dsr.dsr:.3f} "
        f"(A5 exige ≥ 0,90) · PSR(0) {dsr.psr0:.3f} · {dsr.periods} semanas"
    )
    if p is None:
        typer.echo("PBO: hacen falta ≥ 2 pruebas con ≥ 16 semanas comunes")
    else:
        typer.echo(
            f"PBO {p.pbo:.0%} en {p.splits} particiones · degradación media del Sharpe "
            f"semanal fuera de muestra {p.degradation:+.3f}"
        )


# ---------------------------------------------------------------- backtest (Phase 4)

DEV_END = "2018-12-31"
VAL_START, VAL_END = "2019-01-01", "2021-12-31"
TEST_START, TEST_END = "2022-01-01", "2025-12-31"
MAX_SECTOR_GAP = 0.02  # share of member-weeks without GICS that still allows a run
SET_OPTION = typer.Option(None, "--set", help="Perturbación ruta=valor (VALIDATION §6).")
MIN_PRICE_COVERAGE = 0.90  # VALIDATION §2: members with a valid price series


def backtest_period(start: Any, end: Any) -> Literal["development", "validation"]:
    """VALIDATION §2: development or validation. The test period is refused here: it runs once,
    after ADR-0003 part 1, and only on explicit maintainer confirmation (CLAUDE.md rule 11)."""
    from datetime import date

    ts, te = date.fromisoformat(TEST_START), date.fromisoformat(TEST_END)
    if start <= te and end >= ts:
        raise typer.BadParameter(
            f"el periodo de test ({TEST_START}..{TEST_END}) no se ejecuta con este comando"
        )
    if end <= date.fromisoformat(DEV_END):
        return "development"
    if start >= date.fromisoformat(VAL_START) and end <= date.fromisoformat(VAL_END):
        return "validation"
    raise typer.BadParameter("el rango debe caer entero en desarrollo (..2018) o en validación "
                             "(2019-2021)")  # fmt: skip


def _record_trial(led: Any, row: dict[str, Any]) -> None:
    """Every run is a new row (a fresh id): the same configuration run twice counts twice."""
    import uuid

    if led is not None:
        led.insert_new("backtest_trials", [{**row, "id": str(uuid.uuid4())}], "id")


def _historical(store: Any, start: str, end: str) -> tuple[Any, Any, Any, list[Any], list[Any]]:
    """Period, guards and loader shared by ``backtest`` and ``diagnostics``: nothing runs (and
    no trial is spent) when the test period is touched, sectors are missing or prices short."""
    from datetime import date

    from radar.backtest.data import HistoricalData, load_historical_sectors
    from radar.backtest.engine import week_ends
    from radar.ingest.tiingo_backfill import load_series_aliases, load_state
    from radar.ingest.universe import read_table
    from radar.providers.constituents import (
        DATASETS_CONSTITUENTS_URL,
        fetch_text,
        parse_datasets_constituents,
    )

    d0, d1 = date.fromisoformat(start), date.fromisoformat(end)
    period = backtest_period(d0, d1)
    gics = {m.symbol: m.gics_sector for m in parse_datasets_constituents(
        fetch_text(DATASETS_CONSTITUENTS_URL)) if m.gics_sector}  # fmt: skip
    hd = HistoricalData(store, read_table(), load_state(store), gics, load_historical_sectors(),
                        log=typer.echo, series_aliases=load_series_aliases())  # fmt: skip
    cal = hd.calendar()
    weeks = week_ends(cal, d0, d1)
    gap, names = hd.sector_gaps(weeks)
    if gap > MAX_SECTOR_GAP:
        raise typer.BadParameter(
            f"{gap:.1%} de las semanas-miembro sin sector GICS ({len(names)} empresas, p. ej. "
            f"{', '.join(names[:8])}): fallarían G1 y el backtest tendría sesgo de supervivencia "
            "(D2). Completa config/historical_sectors.csv (ADR-0012). No se ha ejecutado nada."
        )
    cov = hd.price_coverage(weeks)
    if cov < MIN_PRICE_COVERAGE:
        raise typer.BadParameter(
            f"cobertura de precios {cov:.1%} < {MIN_PRICE_COVERAGE:.0%} (VALIDATION §2): falta el "
            "histórico de Tiingo de parte del universo (radar.ps1 backfill). No se ha ejecutado."
        )
    return (d0, d1), period, hd, cal, weeks


def _tr_map(df: Any) -> dict[Any, float]:
    import pandas as pd

    if df is None:
        return {}
    return {
        pd.Timestamp(d).date(): float(x) for d, x in zip(df["date"], df["tr_close"], strict=True)
    }


def _ff3_monthly(store: Any) -> dict[Any, tuple[float, float, float, float]]:
    """Variant A1 (ADR-0009): US Fama-French factors of ``radar ingest factors``, compounded
    to calendar months."""
    import pandas as pd

    from radar.features.literature import monthly_factors

    df = store.read_parquet("normalized/factors_us.parquet")
    if df is None or df.empty:
        raise typer.BadParameter("M6-A1 necesita los factores: ejecuta `radar ingest factors`")
    rows = [(pd.Timestamp(r["date"]).date(), float(r["mkt_rf"]), float(r["smb"]), float(r["hml"]),
             float(r["rf"])) for r in df.to_dict("records")]  # fmt: skip
    return monthly_factors(rows)


@app.command("backtest")
def backtest(
    start: str = typer.Option(..., "--start", help="Primera semana (AAAA-MM-DD)."),
    end: str = typer.Option(..., "--end", help="Última sesión (AAAA-MM-DD)."),
    costs_x: float = typer.Option(1.0, "--costes-x", help="Multiplicador de costes (robustez)."),
    modelo: str = typer.Option(
        "M6",
        "--modelo",
        help="M1-M6 o M6-eq (ADR-0013); M6-A1, A2, A3, A5, A6, A7 o A8 (ADR-0009, ADR-0017).",
    ),
    sets: list[str] | None = SET_OPTION,
    local_only: bool = typer.Option(False, "--local-only", help="Sin Storage ni backtest_trials."),
) -> None:
    """Un modelo de la ablación (por defecto M6 = Estrategia A completa) con el código en vivo,
    semana a semana (VALIDATION §3), con el informe de §8 frente a SPY (M0) y RSP (M0b). Toda
    ejecución se registra en ``backtest_trials``, también las fallidas (§6)."""
    import json

    from radar.backtest.engine import Costs, run_backtest
    from radar.backtest.models import model, params_for, with_overrides
    from radar.backtest.rebalance import run_rebalance, score_m1, score_m2
    from radar.backtest.report import full_report, markdown
    from radar.backtest.trials import trial_row

    try:
        m = model(modelo)
    except ValueError as e:
        raise typer.BadParameter(str(e)) from e
    s, store = _data_store(local_only)
    try:
        p = with_overrides(params_for(load_strategy_params(s.strategy_path), m), sets or [])
    except ValueError as e:
        raise typer.BadParameter(str(e)) from e
    (d0, d1), period, hd, cal, weeks = _historical(store, start, end)
    cost = Costs().scaled(costs_x)
    capital = 100_000.0
    params = {"model": m.name, "strategy": p.model_dump(mode="json"), "costs": cost.__dict__,
              "capital_usd": capital, "variant": m.variant.__dict__ | {
                  "skip_setup": sorted(m.variant.skip_setup)}}  # fmt: skip
    sha = _code_sha() or "unknown"
    led = None if local_only else _ledger(s, store, True)
    try:
        if m.kind == "rebalance":
            res = run_rebalance(p, weeks, d1, cal, hd.inputs_at, hd.prices_of, hd.eurusd_at,
                                score_m1 if m.name == "M1" else score_m2, capital_usd=capital,
                                costs=cost, log=typer.echo)  # fmt: skip
        else:
            ff3 = _ff3_monthly(store) if m.variant.literature == "A1" else None
            res = run_backtest(p, weeks, d1, cal, hd.inputs_at, hd.prices_of, hd.eurusd_at,
                               capital_usd=capital, costs=cost, log=typer.echo,
                               view_then_at=hd.view_then_fn, variant=m.variant,
                               ff3_monthly=ff3)  # fmt: skip
        fx = {d: f for d in cal if (f := hd.eurusd_at(d))}
        rep = full_report(res, _tr_map(hd.prices_of("SPY")), _tr_map(hd.prices_of("RSP")) or None,
                          fx, capital)  # fmt: skip
        row = trial_row(model=m.name, period=period, start=d0, end=d1, params=params,
                        code_sha=sha, weekly_returns=res.weekly_returns(), metrics=rep)  # fmt: skip
    except Exception as e:  # a failed run is a trial too (VALIDATION §6)
        row = trial_row(model=m.name, period=period, start=d0, end=d1, params=params,
                        code_sha=sha, weekly_returns=None, status="failed",
                        error=str(e)[:500])  # fmt: skip
        _record_trial(led, row)
        raise
    _record_trial(led, row)
    name = f"reports/backtest_{m.name}_{period}_{d0}_{d1}"
    store.write_bytes(f"{name}.json", json.dumps({"report": rep, "trades": [
        t.__dict__ for t in res.trades]}, indent=1, default=str).encode())  # fmt: skip
    md = markdown(rep, f"Backtest {m.name} · {period} · {d0} a {d1}")
    store.write_bytes(f"{name}.md", md.encode())
    _echo(md)


@app.command("diagnostics")
def diagnostics(
    start: str = typer.Option(..., "--start", help="Primera semana (AAAA-MM-DD)."),
    end: str = typer.Option(..., "--end", help="Última semana (AAAA-MM-DD)."),
    local_only: bool = typer.Option(False, "--local-only", help="Sin Storage ni backtest_trials."),
) -> None:
    """Diagnóstico de factores (VALIDATION §4): IC de Spearman a 4/13/26/52 semanas con
    Newey-West, quintiles y correlación entre bloques. Se registra en ``backtest_trials``
    como modelo ``DIAG`` (sin rentabilidades: no cuenta para el Sharpe deflactado)."""
    import json

    from radar.backtest.diagnostics import diagnose, markdown
    from radar.backtest.engine import collect_sections
    from radar.backtest.trials import trial_row

    s, store = _data_store(local_only)
    p = load_strategy_params(s.strategy_path)
    (d0, d1), period, hd, _cal, weeks = _historical(store, start, end)
    if period != "development":
        raise typer.BadParameter("el diagnóstico de factores se hace en desarrollo (VALIDATION §4)")
    led = None if local_only else _ledger(s, store, True)
    params = {"model": "DIAG", "strategy": p.model_dump(mode="json")}
    sha = _code_sha() or "unknown"
    try:
        sections = collect_sections(p, weeks, hd.inputs_at, log=typer.echo)
        cache: dict[str, dict[Any, float]] = {}

        def tr(sym: str) -> dict[Any, float]:
            if sym not in cache:
                cache[sym] = _tr_map(hd.prices_of(sym))
            return cache[sym]

        keys = sorted({k for _, cs in sections for row in cs.values() for k in row})
        rep = diagnose(sections, tr, keys)
    except Exception as e:
        _record_trial(led, trial_row(model="DIAG", period=period, start=d0, end=d1, params=params,
                                     code_sha=sha, weekly_returns=None, status="failed",
                                     error=str(e)[:500]))  # fmt: skip
        raise
    _record_trial(led, trial_row(model="DIAG", period=period, start=d0, end=d1, params=params,
                                 code_sha=sha, weekly_returns=None, metrics=rep))  # fmt: skip
    name = f"reports/diagnostics_{d0}_{d1}"
    store.write_bytes(f"{name}.json", json.dumps(rep, indent=1, default=str).encode())
    md = markdown(rep, f"Diagnóstico de factores · {d0} a {d1}")
    store.write_bytes(f"{name}.md", md.encode())
    _echo(md)
