"""Data-quality step ``dq`` (DATA §6).

Flags on a ticker trigger STRATEGY V4 and G2. Errors abort the weekly run before
``scoring``. Pure functions over frames; the CLI gathers the inputs.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date
from typing import Any, Literal

import pandas as pd

Severity = Literal["error", "flag", "warning"]

MISSING_LATEST_ERROR_SHARE = 0.02  # > 2 % of tickers without the last session -> run error
MAX_GAP_SESSIONS = 3
MAX_DAILY_MOVE = 0.40
FALLBACK_NOTE_SHARE = 0.05  # DATA §1: > 5 % of tickers on a fallback -> note in runs.sources
DEBT_NA_MAX_SHARE = 0.03  # ADR-0004 §5
ELIGIBLE_RANGE = (200, 380)  # STRATEGY §0.5 / §3


@dataclass(frozen=True)
class Issue:
    check: str
    severity: Severity
    symbol: str | None
    detail: str


@dataclass
class DqReport:
    as_of: date
    issues: list[Issue] = field(default_factory=list)
    stats: dict[str, int] = field(default_factory=lambda: dict[str, int]())

    def add(self, check: str, sev: Severity, symbol: str | None, detail: str) -> None:
        self.issues.append(Issue(check, sev, symbol, detail))

    @property
    def errors(self) -> list[Issue]:
        return [i for i in self.issues if i.severity == "error"]

    def flagged(self) -> dict[str, list[str]]:
        """Symbol -> checks that flagged it (input for V4 / G2 ``dq_flags``)."""
        out: dict[str, list[str]] = {}
        for i in self.issues:
            if i.severity == "flag" and i.symbol:
                out.setdefault(i.symbol, []).append(i.check)
        return out

    def to_json(self) -> dict[str, Any]:
        return {
            "as_of": self.as_of.isoformat(),
            "errors": len(self.errors),
            "flags": sum(i.severity == "flag" for i in self.issues),
            "warnings": sum(i.severity == "warning" for i in self.issues),
            "stats": dict(self.stats),
            "issues": [i.__dict__ for i in self.issues],
        }

    def markdown(self) -> str:
        lines = [f"# Informe dq — {self.as_of.isoformat()}", ""]
        j = self.to_json()
        lines.append(f"Errores: {j['errors']} · banderas: {j['flags']} · avisos: {j['warnings']}")
        lines.append("")
        if self.stats:
            lines.append("Recuentos: " + " · ".join(f"{k} {v}" for k, v in self.stats.items()))
            lines.append("")
        for sev in ("error", "flag", "warning"):
            items = [i for i in self.issues if i.severity == sev]
            if not items:
                continue
            lines.append(f"## {sev}")
            for i in items:
                lines.append(f"- `{i.check}` {i.symbol or ''}: {i.detail}")
            lines.append("")
        return "\n".join(lines)


def _dates(df: pd.DataFrame) -> list[date]:
    return [pd.Timestamp(d).date() for d in df["date"]]


def check_prices(
    rep: DqReport,
    bars: Mapping[str, pd.DataFrame],
    calendar: Sequence[date],
    split_dates: Mapping[str, set[date]],
    *,
    since: date | None = None,
) -> None:
    """Price checks of DATA §6 on unadjusted bars (``since``: only recent sessions)."""
    cal = sorted(calendar)
    if not cal:
        rep.add("calendar", "error", None, "sin calendario de sesiones (SPY)")
        return
    latest = cal[-1]
    pos = {d: i for i, d in enumerate(cal)}
    missing = [s for s, df in bars.items() if df.empty or max(_dates(df)) < latest]
    share = len(missing) / len(bars) if bars else 0.0
    for s in missing:
        rep.add("missing_latest", "flag", s, f"sin barra el {latest}")
    if share > MISSING_LATEST_ERROR_SHARE:
        msg = f"{len(missing)} de {len(bars)} tickers ({share:.1%}) sin la última sesión"
        rep.add("missing_latest", "error", None, msg)
    for s, df in bars.items():
        if df.empty:
            continue
        d = df.sort_values("date")
        ds = _dates(d)
        lo = since or ds[0]
        # gaps: sessions of the calendar missing between consecutive bars
        idx = [pos[x] for x in ds if x in pos]
        for a, b, db in zip(idx, idx[1:], ds[1:], strict=False):
            if db >= lo and b - a - 1 > MAX_GAP_SESSIONS:
                rep.add("gap", "flag", s, f"{b - a - 1} sesiones sin barra antes de {db}")
        c = d["close"].to_numpy(dtype=float)
        for k in range(1, len(c)):
            if ds[k] < lo or c[k - 1] <= 0:
                continue
            mv = c[k] / c[k - 1] - 1
            if abs(mv) > MAX_DAILY_MOVE and ds[k] not in split_dates.get(s, set()):
                rep.add("jump", "flag", s, f"{mv:+.0%} el {ds[k]} sin split registrado")
        o, h, low, v = (d[x].to_numpy(dtype=float) for x in ("open", "high", "low", "volume"))
        for k in range(len(c)):
            if ds[k] < lo:
                continue
            if h[k] < max(o[k], c[k]) or low[k] > min(o[k], c[k]) or v[k] < 0:
                rep.add("ohlc", "flag", s, f"OHLC incoherente el {ds[k]}")


def check_sources(rep: DqReport, fallback: Mapping[str, str], n_symbols: int) -> None:
    if n_symbols and len(fallback) / n_symbols > FALLBACK_NOTE_SHARE:
        rep.add("fallback", "warning", None,
                f"{len(fallback)} de {n_symbols} tickers con proveedor de respaldo")  # fmt: skip


def check_fundamentals(
    rep: DqReport,
    metrics: Mapping[str, Mapping[str, float | None]],
    candidates: Sequence[str],
    n_eligible: int,
) -> None:
    """Debt N/A count (ADR-0004 §5) among G1 candidates, against the eligible size, and
    the eligible-universe range (STRATEGY §3)."""
    debt_na = sorted(s for s in candidates if metrics.get(s, {}).get("total_debt") is None)
    if n_eligible and len(debt_na) > DEBT_NA_MAX_SHARE * n_eligible:
        rep.add("debt_na", "warning", None,
                f"{len(debt_na)} empresas con deuda N/A (> 3 % de {n_eligible} elegibles): "
                + ", ".join(debt_na[:30]))  # fmt: skip
    lo, hi = ELIGIBLE_RANGE
    if not lo <= n_eligible <= hi:
        rep.add(
            "eligible_size",
            "warning",
            None,
            f"universo elegible = {n_eligible}, fuera de {lo} a {hi}",
        )


def count_sources(rep: DqReport, sources: Mapping[str, Mapping[str, str]]) -> None:
    """ADR-0005: per run, how many TTM values come from the EBIT cascade, the annual
    carry and the assumed-zero and reported-zero debt; ADR-0014: how many companies use
    the basic weighted average as shares outstanding (symbol -> field -> source)."""
    carry = [(s, f) for s, m in sources.items() for f, v in m.items() if v == "annual_carry"]
    rep.stats["annual_carry"] = len(carry)
    rep.stats["annual_carry_companies"] = len({s for s, _ in carry})
    for f in ("interest_expense", "depreciation", "total_debt"):
        rep.stats[f"annual_carry_{f}"] = sum(1 for _, x in carry if x == f)
    for src in ("assumed_zero", "reported_zero"):
        rep.stats[f"{src}_debt"] = sum(1 for m in sources.values() if m.get("total_debt") == src)
    for src in ("pretax_plus_interest", "revenue_minus_costs"):
        rep.stats[f"ebit_{src}"] = sum(
            1 for m in sources.values() if m.get("operating_income") == src
        )
    rep.stats["shares_basic_weighted_average"] = sum(  # ADR-0014
        1 for m in sources.values() if m.get("shares_outstanding") == "basic_weighted_average"
    )


IDENTITY_TOLERANCE = 0.01  # DATA §6: |Assets - (Liabilities + Equity)| > 1 % of assets -> flag
# Fields of the latest TTM period whose absence leaves a STRATEGY metric N/A (DATA §6: warning).
USED_TTM_FLOWS = ("revenue", "operating_income", "net_income", "cfo", "capex", "diluted_shares")
USED_BALANCE = ("total_assets", "current_assets", "current_liabilities", "total_equity",
                "cash_and_equivalents")  # fmt: skip
# Shares outstanding come from the latest cover page (dei), dated by the filing, not by the
# balance-sheet date: checked on ``view.shares_outstanding``, the value market cap uses.


def identity_gap(balance: Mapping[str, float]) -> float | None:
    """Relative gap of Assets = Liabilities + Equity on one balance sheet, or None when a total
    is missing (nothing to check). Equity may be reported with or without the non-controlling
    interest, so the smaller of the two gaps is used (no false flag from either convention)."""
    a, liab, eq = (balance.get(k) for k in ("total_assets", "total_liabilities", "total_equity"))
    if a is None or liab is None or eq is None or a <= 0:
        return None
    mi = balance.get("minority_interest") or 0.0
    te = balance.get("temporary_equity") or 0.0  # mezzanine equity (ADR-0008 §2)
    return min(abs(a - (liab + eq + x)) for x in (0.0, mi, te, mi + te)) / a


def check_statements(rep: DqReport, views: Mapping[str, Any]) -> None:
    """DATA §6 fundamentals: accounting identity on the latest balance sheet (flag, which
    triggers G2 and V4) and canonical fields with no XBRL tag found (warning; the metric that
    uses them is N/A). ``views``: symbol -> FundamentalView | None."""
    missing: dict[str, list[str]] = {}
    for s, v in sorted(views.items()):
        ttm = getattr(v, "ttm", None)
        if ttm is None:
            continue
        gap = identity_gap(ttm.balance)
        if gap is not None and gap > IDENTITY_TOLERANCE:
            rep.add("accounting_identity", "flag", s,
                    f"activo ≠ pasivo + patrimonio en {ttm.end}: diferencia {gap:.1%}")  # fmt: skip
        for f in USED_TTM_FLOWS:
            if ttm.flows.get(f) is None:
                missing.setdefault(f, []).append(s)
        for f in USED_BALANCE:
            if ttm.balance.get(f) is None:
                missing.setdefault(f, []).append(s)
        if getattr(v, "shares_outstanding", None) is None:
            missing.setdefault("shares_outstanding", []).append(s)
    mixed: dict[str, list[str]] = {}
    for s, v in sorted(views.items()):
        ttm = getattr(v, "ttm", None)
        for f in getattr(ttm, "mixed_tags", ()):
            mixed.setdefault(f, []).append(s)
    for f, syms in sorted(mixed.items()):  # ADR-0011 §2
        rep.add("mixed_tags", "warning", None,
                f"{f}: TTM con un trimestre derivado de dos etiquetas en {len(syms)} empresas: "
                + ", ".join(syms[:20]) + (" …" if len(syms) > 20 else ""))  # fmt: skip
    for f, syms in sorted(missing.items()):
        rep.add("xbrl_tag_missing", "warning", None,
                f"{f}: sin etiqueta en {len(syms)} empresas: {', '.join(syms[:20])}"
                + (" …" if len(syms) > 20 else ""))  # fmt: skip
    rep.stats["accounting_identity_flags"] = sum(
        1 for i in rep.issues if i.check == "accounting_identity"
    )
