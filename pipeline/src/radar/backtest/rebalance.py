"""M1 and M2 of the ablation (ADR-0013): monthly equal-weight top 12, no stops, no regime.

On the first evaluation week of each month the 12 eligible names with the highest score
(ties by ticker) become the target, each 1/12 of equity; trades at the open of the next
session with the VALIDATION §3 costs. Names that leave the index are kept until the next
rebalance; a series that ends is sold at its last close. Dividends are credited. Pure.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from datetime import date
from typing import Any

import pandas as pd

from radar.backtest.engine import BacktestResult, Costs
from radar.scoring import ScoreRow, phi
from radar.strategy.params import StrategyParams
from radar.weekly import compute_week, future_sessions
from radar.weekly_io import WeekInputs

TOP_N = 12


def score_m1(r: ScoreRow) -> float | None:  # Z_Q alone
    return r.z.get("quality")


def score_m2(r: ScoreRow) -> float | None:  # 0.5·Φ(Z_Q) + 0.5·Φ(Z_M)
    q, m = r.z.get("quality"), r.z.get("momentum")
    return None if q is None or m is None else 0.5 * phi(q) + 0.5 * phi(m)


def pick(
    scores: Sequence[ScoreRow], score: Callable[[ScoreRow], float | None], n: int = TOP_N
) -> list[str]:
    rows = [(v, r.symbol) for r in scores if (v := score(r)) is not None]
    rows.sort(key=lambda x: (-x[0], x[1]))
    return [s for _, s in rows[:n]]


def month_starts(weeks: Sequence[date]) -> set[date]:
    seen: set[tuple[int, int]] = set()
    out: set[date] = set()
    for t in weeks:
        k = (t.year, t.month)
        if k not in seen:
            seen.add(k)
            out.add(t)
    return out


def _bars(df: pd.DataFrame | None) -> dict[date, tuple[float, float, float]]:
    """date -> (open, close, dividend) in the operating basis."""
    if df is None:
        return {}
    div = df["dividend"] if "dividend" in df else [0.0] * len(df)
    rows = zip(df["date"], df["open"], df["close"], div, strict=True)
    return {pd.Timestamp(d).date(): (float(o), float(c), float(x)) for d, o, c, x in rows}


def run_rebalance(
    p: StrategyParams,
    weeks: Sequence[date],
    end: date,
    calendar: Sequence[date],
    inputs_at: Callable[[date, Sequence[str]], WeekInputs],
    prices_of: Callable[[str], pd.DataFrame | None],
    eurusd_at: Callable[[date], float | None],
    score: Callable[[ScoreRow], float | None],
    *,
    capital_usd: float = 100_000.0,
    costs: Costs | None = None,
    log: Callable[[str], None] = lambda _: None,
) -> BacktestResult:
    costs = costs or Costs()
    bp = (costs.slippage_bp + costs.half_spread_bp) / 10_000.0
    cal = [d for d in calendar if weeks and weeks[0] <= d <= end]
    rebal = month_starts(weeks)
    targets: dict[date, list[str]] = {}  # session of the trades -> target names
    elig: dict[date, int] = {}
    regimes: dict[date, str] = {}
    for t in weeks:
        inp = inputs_at(t, ())
        res = compute_week(p, t, inp.prices, inp.views, inp.members, inp.vix, inp.dq_flags,
                           inp.earnings, future_sessions(t))  # fmt: skip
        elig[t] = len(res.eligible)
        regimes[t] = res.regime.state
        if t in rebal:
            nxt = next((d for d in cal if d > t), None)
            if nxt is not None:
                targets[nxt] = pick(res.scores, score)
    bars: dict[str, dict[date, tuple[float, float, float]]] = {}

    def b(sym: str) -> dict[date, tuple[float, float, float]]:
        if sym not in bars:
            bars[sym] = _bars(prices_of(sym))
        return bars[sym]

    cash, pos = capital_usd, dict[str, float]()
    last: dict[str, float] = {}
    equity: dict[date, float] = {}
    invested: dict[date, float] = {}
    signals: list[dict[str, Any]] = []
    for d in cal:
        for s, q in pos.items():  # dividends to the shares held at the previous close
            x = b(s).get(d)
            if x and x[2]:
                cash += q * x[2]
        for s in list(pos):  # series ended: sell at its last close
            if d not in b(s) and max(b(s), default=d) < d:
                cash += pos.pop(s) * last.get(s, 0.0) * (1 - bp) - costs.fee_usd
        if d in targets:
            tgt = targets[d]
            opens = {s: x[0] for s in set(pos) | set(tgt) if (x := b(s).get(d))}
            value = cash + sum(q * opens.get(s, last.get(s, 0.0)) for s, q in pos.items())
            want = {s: value / len(tgt) / opens[s] for s in tgt if s in opens} if tgt else {}
            for s in sorted(set(pos) | set(want)):
                px = opens.get(s)
                if px is None:
                    continue
                dq = want.get(s, 0.0) - pos.get(s, 0.0)
                if abs(dq * px) < 1.0:
                    continue
                side = 1 if dq > 0 else -1
                cash -= dq * px * (1 + side * bp) + costs.fee_usd
                pos[s] = pos.get(s, 0.0) + dq
                if abs(pos[s]) < 1e-9:
                    pos.pop(s)
            signals.append({"as_of": d.isoformat(), "targets": tgt})
        value = 0.0
        for s, q in pos.items():
            x = b(s).get(d)
            if x:
                last[s] = x[1]
            value += q * last.get(s, 0.0)
        equity[d] = cash + value
        invested[d] = value
    eur = {d: v / f for d, v in equity.items() if (f := eurusd_at(d))}
    log(f"  {len(targets)} rebalanceos, patrimonio final {equity[cal[-1]]:,.0f} USD" if cal else "")
    return BacktestResult(list(weeks), equity, [], signals, [], elig, regimes, invested, eur)


def by_symbol(res: BacktestResult) -> Mapping[str, Any]:  # informative: names ever held
    names: dict[str, int] = {}
    for s in res.signals:
        for n in s.get("targets", []):
            names[n] = names.get(n, 0) + 1
    return dict(sorted(names.items(), key=lambda kv: -kv[1]))
