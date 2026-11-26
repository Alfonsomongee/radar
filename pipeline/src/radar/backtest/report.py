"""Backtest report (VALIDATION §8). Pure: curves and trades in, numbers and Markdown out.

Curves are daily equity by session; risk metrics use **weekly** returns sampled on the
evaluation days (the same series ``backtest_trials`` stores), annualised with 52. Benchmarks
(M0 = SPY, M0b = RSP) are total-return curves built from ``tr_close``.
"""

from __future__ import annotations

import itertools
import math
from collections.abc import Mapping, Sequence
from datetime import date
from typing import Any

from radar.backtest.engine import BacktestResult, Trade

WEEKS = 52


def benchmark_curve(
    tr_close: Mapping[date, float], days: Sequence[date], capital: float
) -> dict[date, float]:
    """Buy and hold with dividends reinvested (M0/M0b), on ``days``; carries the last value."""
    out: dict[date, float] = {}
    base: float | None = None
    last: float | None = None
    for d in days:
        last = tr_close.get(d, last)
        if last is None:
            continue
        base = base or last
        out[d] = capital * last / base
    return out


def sample(curve: Mapping[date, float], days: Sequence[date]) -> list[float]:
    out: list[float] = []
    last: float | None = None
    for d in days:
        last = curve.get(d, last)
        if last is not None:
            out.append(last)
    return out


def returns(xs: Sequence[float]) -> list[float]:
    return [b / a - 1.0 for a, b in itertools.pairwise(xs) if a > 0]


def _mean(xs: Sequence[float]) -> float | None:
    return sum(xs) / len(xs) if xs else None


def _std(xs: Sequence[float]) -> float | None:
    if len(xs) < 2:
        return None
    m = sum(xs) / len(xs)
    return math.sqrt(sum((x - m) ** 2 for x in xs) / (len(xs) - 1))


def drawdown(curve: Mapping[date, float]) -> tuple[float, int | None]:
    """Maximum drawdown and the longest time (calendar days) from a peak to its recovery
    (open at the end counts up to the last day)."""
    days = sorted(curve)
    peak_v, peak_d, mdd, longest = -math.inf, None, 0.0, 0
    for d in days:
        v = curve[d]
        if v >= peak_v:
            if peak_d is not None:
                longest = max(longest, (d - peak_d).days)
            peak_v, peak_d = v, d
        else:
            mdd = min(mdd, v / peak_v - 1)
    if peak_d is not None and days and curve[days[-1]] < peak_v:
        longest = max(longest, (days[-1] - peak_d).days)
    return mdd, (longest or None)


def curve_metrics(curve: Mapping[date, float], weeks: Sequence[date],
                  bench: Mapping[date, float] | None = None) -> dict[str, Any]:  # fmt: skip
    days = sorted(curve)
    if len(days) < 2:
        return {}
    years = (days[-1] - days[0]).days / 365.25
    first, last = curve[days[0]], curve[days[-1]]
    r = returns(sample(curve, weeks))
    mu, sd = _mean(r), _std(r)
    down = [x for x in r if x < 0]
    dsd = math.sqrt(sum(x * x for x in down) / len(r)) if r and down else None
    cagr = (last / first) ** (1 / years) - 1 if years > 0 and first > 0 else None
    mdd, dd_days = drawdown(curve)
    out: dict[str, Any] = {
        "total_return": last / first - 1,
        "cagr": cagr,
        "volatility": None if sd is None else sd * math.sqrt(WEEKS),
        "sharpe": None if not sd or mu is None else mu / sd * math.sqrt(WEEKS),
        "sortino": None if not dsd or mu is None else mu / dsd * math.sqrt(WEEKS),
        "max_drawdown": mdd,
        "max_drawdown_days": dd_days,
        "calmar": None if cagr is None or mdd >= 0 else cagr / -mdd,
    }
    if bench:
        b = returns(sample(bench, weeks))
        n = min(len(r), len(b))
        if n > 2:
            rr, bb = r[-n:], b[-n:]
            act = [x - y for x, y in zip(rr, bb, strict=True)]
            te = _std(act)
            mb = sum(bb) / n
            vb = sum((y - mb) ** 2 for y in bb) / (n - 1)
            mr = sum(rr) / n
            cov = sum((x - mr) * (y - mb) for x, y in zip(rr, bb, strict=True)) / (n - 1)
            out["tracking_error"] = None if te is None else te * math.sqrt(WEEKS)
            out["information_ratio"] = None if not te else (sum(act) / n) / te * math.sqrt(WEEKS)
            out["beta"] = cov / vb if vb > 0 else None
    return out


def trade_metrics(res: BacktestResult) -> dict[str, Any]:
    trades = res.trades
    closed = [t for t in trades if t.exit_date is not None]
    wins = [t.pnl_usd for t in closed if t.pnl_usd > 0]
    losses = [-t.pnl_usd for t in closed if t.pnl_usd <= 0]
    rs = [x for t in closed if (x := t.r_multiple) is not None]
    days = sorted(res.equity_usd)
    years = (days[-1] - days[0]).days / 365.25 if len(days) > 1 else 0.0
    live = [s for s in res.signals if s.get("blocked_by") is None]
    trig = {str(e["signal_id"]) for e in res.events if e["type"] == "TRIGGERED"}
    sized = [s for s in live if s.get("theo_shares")]
    inv = [res.invested_usd.get(d, 0.0) / res.equity_usd[d] for d in days if res.equity_usd[d] > 0]
    bought = sum(t.entry_price * t.shares for t in trades)
    avg_eq = _mean([res.equity_usd[d] for d in days]) or 0.0
    return {
        "signals": len(res.signals),
        "signals_operable": len(live),
        "signals_per_week": len(res.signals) / len(res.weeks) if res.weeks else None,
        "activation_rate": len([s for s in sized if str(s["id"]) in trig]) / len(sized)
        if sized
        else None,
        "trades": len(trades),
        "closed_trades": len(closed),
        "trades_per_year": len(trades) / years if years > 0 else None,
        "win_rate": len(wins) / len(closed) if closed else None,
        "profit_factor": sum(wins) / sum(losses) if losses and sum(losses) > 0 else None,
        "expectancy_r": _mean(rs),
        "mfe_r_mean": _mean([t.mfe_r for t in closed if t.mfe_r is not None]),
        "mae_r_mean": _mean([t.mae_r for t in closed if t.mae_r is not None]),
        "costs_usd": sum(t.costs_usd for t in trades),
        "dividends_usd": sum(t.dividends_usd for t in trades),
        "exposure_mean": _mean(inv),
        "time_invested": (sum(1 for x in inv if x > 0) / len(inv)) if inv else None,
        "turnover_annual": (bought / avg_eq / years) if avg_eq > 0 and years > 0 else None,
        "eligible_mean": _mean([float(x) for x in res.eligible_per_week.values()]),
    }


def _group(trades: Sequence[Trade], key: str) -> dict[str, dict[str, Any]]:
    out: dict[str, list[Trade]] = {}
    for t in trades:
        out.setdefault(str(getattr(t, key) or "—"), []).append(t)
    return {k: {"trades": len(v), "pnl_usd": sum(t.pnl_usd for t in v),
                "expectancy_r": _mean([x for t in v if (x := t.r_multiple) is not None])}
            for k, v in sorted(out.items())}  # fmt: skip


def by_year(
    curve: Mapping[date, float], bench: Mapping[date, float] | None
) -> dict[int, dict[str, Any]]:
    out: dict[int, dict[str, Any]] = {}
    for y in sorted({d.year for d in curve}):
        ds = sorted(d for d in curve if d.year == y)
        prev = [d for d in curve if d.year < y]
        a = curve[max(prev)] if prev else curve[ds[0]]
        row: dict[str, Any] = {"return": curve[ds[-1]] / a - 1}
        if bench:
            bp = [d for d in bench if d.year < y]
            bs = sorted(d for d in bench if d.year == y)
            if bs:
                b0 = bench[max(bp)] if bp else bench[bs[0]]
                row["benchmark"] = bench[bs[-1]] / b0 - 1
        out[y] = row
    return out


def full_report(res: BacktestResult, spy_tr: Mapping[date, float],
                rsp_tr: Mapping[date, float] | None, eurusd: Mapping[date, float],
                capital: float) -> dict[str, Any]:  # fmt: skip
    """VALIDATION §8: strategy, M0 (SPY) and M0b (RSP), in USD and EUR."""
    days = sorted(res.equity_usd)
    spy = benchmark_curve(spy_tr, days, capital)
    rsp = benchmark_curve(rsp_tr, days, capital) if rsp_tr else {}

    def eur(c: Mapping[date, float]) -> dict[date, float]:
        return {d: v / f for d, v in c.items() if (f := eurusd.get(d))}

    out: dict[str, Any] = {
        "usd": curve_metrics(res.equity_usd, res.weeks, spy),
        "eur": curve_metrics(eur(res.equity_usd), res.weeks, eur(spy)),
        "trades": trade_metrics(res),
        "M0_spy": {"usd": curve_metrics(spy, res.weeks), "eur": curve_metrics(eur(spy), res.weeks)},
        "by_year": by_year(res.equity_usd, spy),
        "by_regime": _group(res.trades, "regime"),
        "by_sector": _group(res.trades, "sector"),
    }
    if rsp:
        out["M0b_rsp"] = {
            "usd": curve_metrics(rsp, res.weeks),
            "eur": curve_metrics(eur(rsp), res.weeks),
        }
        out["usd_vs_rsp"] = curve_metrics(res.equity_usd, res.weeks, rsp)
    return out


def _f(x: Any, pct: bool = True) -> str:
    if x is None:
        return "—"
    return f"{x:.1%}" if pct else f"{x:.2f}"


def markdown(rep: Mapping[str, Any], title: str) -> str:
    u, e, t = rep["usd"], rep["eur"], rep["trades"]
    s0 = rep["M0_spy"]
    rows = [
        ("CAGR", "cagr", True), ("Volatilidad", "volatility", True), ("Sharpe", "sharpe", False),
        ("Sortino", "sortino", False), ("Drawdown máximo", "max_drawdown", True),
        ("Calmar", "calmar", False),
    ]  # fmt: skip
    lines = [f"# {title}", "", "| Métrica | Estrategia USD | Estrategia EUR | SPY USD | SPY EUR |",
             "|---|---|---|---|---|"]  # fmt: skip
    for name, k, pct in rows:
        lines.append(f"| {name} | {_f(u.get(k), pct)} | {_f(e.get(k), pct)} | "
                     f"{_f(s0['usd'].get(k), pct)} | {_f(s0['eur'].get(k), pct)} |")  # fmt: skip
    lines += ["", f"Beta {_f(u.get('beta'), False)} · tracking error {_f(u.get('tracking_error'))} "
              f"· information ratio {_f(u.get('information_ratio'), False)} · recuperación más "
              f"larga {u.get('max_drawdown_days') or '—'} días", "",
              "| Operativa | Valor |", "|---|---|"]  # fmt: skip
    for k, v in t.items():
        pct = k in {"win_rate", "activation_rate", "exposure_mean", "time_invested"}
        lines.append(f"| {k} | {_f(v, pct) if isinstance(v, float) else v} |")
    lines += ["", "| Año | Estrategia | SPY |", "|---|---|---|"]
    for y, r in rep["by_year"].items():
        lines.append(f"| {y} | {_f(r['return'])} | {_f(r.get('benchmark'))} |")
    for name in ("by_regime", "by_sector"):
        lines += ["", f"| {'Régimen' if name == 'by_regime' else 'Sector'} | Operaciones | "
                  "Resultado USD | Esperanza R |", "|---|---|---|---|"]  # fmt: skip
        for k, r in rep[name].items():
            lines.append(
                f"| {k} | {r['trades']} | {r['pnl_usd']:,.0f} | {_f(r['expectancy_r'], False)} |"
            )
    return "\n".join(lines) + "\n"
