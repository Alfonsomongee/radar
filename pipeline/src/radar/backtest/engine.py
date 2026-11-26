"""Event-driven backtest of Strategy A (VALIDATION §3, ROADMAP Phase 4).

The engine runs **the live code**, week after week, on an in-memory ledger:

* each week ``t`` (last session of the calendar week): :func:`radar.weekly.compute_week`
  (eligibility, scores, regime, selection, setup, vetoes) and
  :func:`radar.ledger.jobs.weekly_ledger` (daily replay of the open signals up to ``t``,
  weekly exits X5-X8, new signals with the M-rule sizing);
* signals then fill, stop out and exit through :func:`radar.ledger.state.replay`, the same
  state machine as the daily job (E3-E7 entries, X1-X4 every session);
* after the last week every open signal is replayed up to ``end``.

Accounting (:func:`account`) turns the ledger into trades and a daily equity curve with the
VALIDATION §3 costs. The sizing capital of each week is the equity of the previous session
(compounding), converted to EUR with that day's EURUSD, as the live ``settings.capital_eur``.

Pure: every input comes from callables (the I/O loader lives in ``backtest/data.py``).
Known simplifications, documented in the report: dividends are not credited (conservative);
cash earns nothing (VALIDATION §3).
"""

from __future__ import annotations

import itertools
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date
from typing import Any

import pandas as pd

from radar.ledger.jobs import (
    cross_section_rows,
    earnings_inputs,
    event_row,
    regime_row,
    replay_signals,
    weekly_ledger,
)
from radar.ledger.store import MemoryLedger
from radar.strategy.params import StrategyParams
from radar.weekly import LIVE, Variant, compute_week, future_sessions
from radar.weekly_io import WeekInputs


@dataclass(frozen=True)
class Costs:
    """VALIDATION §3 base costs (USD per order and basis points per side)."""

    fee_usd: float = 1.0
    slippage_bp: float = 5.0
    half_spread_bp: float = 2.0
    stop_slippage_bp: float = 10.0

    def scaled(self, k: float) -> Costs:  # robustness: costs x2 (VALIDATION §6)
        return Costs(self.fee_usd * k, self.slippage_bp * k, self.half_spread_bp * k,
                     self.stop_slippage_bp * k)  # fmt: skip


@dataclass(frozen=True)
class Trade:
    signal_id: str
    symbol: str
    signal_t: date
    entry_date: date
    entry_price: float
    shares: int
    r_usd: float
    exit_date: date | None
    exit_price: float | None  # weighted by the fractions sold
    exit_rule: str | None
    pnl_usd: float  # net of costs, dividends included; open trades marked to the last close
    costs_usd: float
    dividends_usd: float = 0.0
    mfe_r: float | None = None  # best close while held, in R (VALIDATION §8)
    mae_r: float | None = None  # worst close while held, in R
    sector: str | None = None
    regime: str | None = None  # regime state of the signal week

    @property
    def r_multiple(self) -> float | None:
        risk = self.r_usd * self.shares
        return self.pnl_usd / risk if risk > 0 else None


@dataclass
class BacktestResult:
    weeks: list[date]
    equity_usd: dict[date, float]  # daily, from the first week to ``end``
    trades: list[Trade]
    signals: list[dict[str, Any]]
    events: list[dict[str, Any]]
    eligible_per_week: dict[date, int] = field(default_factory=lambda: dict[date, int]())
    regime_per_week: dict[date, str] = field(default_factory=lambda: dict[date, str]())
    invested_usd: dict[date, float] = field(default_factory=lambda: dict[date, float]())
    equity_eur: dict[date, float] = field(default_factory=lambda: dict[date, float]())

    def weekly_returns(self) -> list[float]:
        eq = [self.equity_usd[d] for d in self.weeks if d in self.equity_usd]
        return [b / a - 1.0 for a, b in itertools.pairwise(eq) if a > 0]


def week_ends(sessions: Sequence[date], start: date, end: date) -> list[date]:
    """Last session of every ISO week with a session in [start, end] (evaluation days ``t``)."""
    last: dict[tuple[int, int], date] = {}
    for d in sessions:
        if start <= d <= end:
            k = d.isocalendar()[:2]
            last[k] = max(last.get(k, d), d)
    return sorted(last.values())


def _day(e: Mapping[str, Any]) -> date:
    return date.fromisoformat(str(e["ts"])[:10])


def _ret_adj(price: float, bp: float, side: int) -> float:
    """Execution price after slippage/spread: buys pay more (side=+1), sells get less (-1)."""
    return price * (1.0 + side * bp / 10_000.0)


def account(
    signals: Sequence[Mapping[str, Any]],
    events: Sequence[Mapping[str, Any]],
    closes: Callable[[str], Mapping[date, float]],
    calendar: Sequence[date],
    capital_usd: float,
    costs: Costs,
    dividends: Callable[[str], Mapping[date, float]] | None = None,
    invested: dict[date, float] | None = None,
) -> tuple[dict[date, float], list[Trade]]:
    """Daily equity (USD) and trades of the model portfolio: signals not blocked, with
    ``theo_shares``, that triggered. Costs per VALIDATION §3 on every fill. ``dividends(s)``:
    cash per share by ex-date (operating basis, as the shares), credited to the shares held at
    the previous close (D6: total return). ``invested``, if given, receives the daily market
    value of the positions (exposure)."""
    by_sig: dict[str, list[Mapping[str, Any]]] = {}
    for e in events:
        by_sig.setdefault(str(e["signal_id"]), []).append(e)
    cash_flow: dict[date, float] = {}
    holdings: list[tuple[str, date, date | None, list[tuple[date, float]]]] = []
    trades: list[Trade] = []
    last_day = calendar[-1] if calendar else None
    for s in signals:
        if s.get("blocked_by") is not None or not s.get("theo_shares"):
            continue
        evs = sorted(by_sig.get(str(s["id"]), []), key=lambda e: _day(e))
        fill = next((e for e in evs if e["type"] == "TRIGGERED"), None)
        if fill is None:
            continue
        sym, n = str(s["symbol"]), int(s["theo_shares"])
        d0 = _day(fill)
        px = _ret_adj(float(fill["price"]), costs.slippage_bp + costs.half_spread_bp, +1)
        cost = n * (px - float(fill["price"])) + costs.fee_usd
        cash_flow[d0] = cash_flow.get(d0, 0.0) - n * px - costs.fee_usd
        steps: list[tuple[date, float]] = [(d0, float(n))]  # (day, shares held from that day)
        held = float(n)
        proceeds, sold, exit_fees = 0.0, 0.0, 0.0
        exit_day: date | None = None
        rule: str | None = None
        for e in evs:
            day = _day(e)
            if e["type"] == "EARNINGS_REDUCE":
                q = held * float((e.get("detail") or {}).get("sold_fraction", 0.5))
            elif e["type"] == "CLOSED":
                q = held
                rule = str((e.get("detail") or {}).get("rule") or "")
            else:
                continue
            bp = (costs.stop_slippage_bp if rule == "X1" and e["type"] == "CLOSED"
                  else costs.slippage_bp) + costs.half_spread_bp  # fmt: skip
            raw = float(e["price"])
            sp = _ret_adj(raw, bp, -1)
            cash_flow[day] = cash_flow.get(day, 0.0) + q * sp - costs.fee_usd
            cost += q * (raw - sp) + costs.fee_usd
            proceeds, sold, held = proceeds + q * sp, sold + q, held - q
            exit_fees += costs.fee_usd
            steps.append((day, held))
            if e["type"] == "CLOSED":
                exit_day = day
                break
        holdings.append((sym, d0, exit_day, steps))
        c = closes(sym)
        end_day = exit_day or last_day
        divs = 0.0
        if dividends is not None and end_day is not None:
            for ex, amount in dividends(sym).items():
                if d0 < ex <= end_day and amount:
                    q_prev = 0.0
                    for day, sh in steps:
                        if day < ex:
                            q_prev = sh
                    if q_prev > 0:
                        cash_flow[ex] = cash_flow.get(ex, 0.0) + q_prev * amount
                        divs += q_prev * amount
        mark = 0.0
        if held > 0 and last_day is not None:
            last = max((d for d in c if d <= last_day), default=None)
            mark = held * c[last] if last is not None else 0.0
        r_sh = float(s.get("r_usd") or 0.0)
        path = [v for d, v in c.items() if end_day is not None and d0 <= d <= end_day]
        mfe = (max(path) - float(fill["price"])) / r_sh if path and r_sh > 0 else None
        mae = (min(path) - float(fill["price"])) / r_sh if path and r_sh > 0 else None
        pnl = proceeds - exit_fees + mark + divs - n * px - costs.fee_usd
        trades.append(Trade(
            signal_id=str(s["id"]), symbol=sym, signal_t=date.fromisoformat(str(s["as_of"])),
            entry_date=d0, entry_price=float(fill["price"]), shares=n,
            r_usd=float(s.get("r_usd") or 0.0), exit_date=exit_day,
            exit_price=(proceeds / sold) if sold else None, exit_rule=rule, pnl_usd=pnl,
            costs_usd=cost, dividends_usd=divs, mfe_r=mfe, mae_r=mae,
            sector=s.get("sector"), regime=s.get("regime_state"),
        ))  # fmt: skip

    equity: dict[date, float] = {}
    cash = capital_usd
    series = {sym: closes(sym) for sym, *_ in holdings}
    last_px: dict[str, float] = {}
    for d in calendar:
        cash += cash_flow.get(d, 0.0)
        value = 0.0
        for sym, d0, d1, steps in holdings:
            if d < d0 or (d1 is not None and d >= d1):
                continue
            q = 0.0
            for day, sh in steps:
                if day <= d:
                    q = sh
            px = series[sym].get(d)
            if px is not None:
                last_px[sym] = px
            value += q * last_px.get(sym, 0.0)
        equity[d] = cash + value
        if invested is not None:
            invested[d] = value
    return equity, trades


def run_backtest(
    p: StrategyParams,
    weeks: Sequence[date],
    end: date,
    calendar: Sequence[date],
    inputs_at: Callable[[date, Sequence[str]], WeekInputs],
    prices_of: Callable[[str], pd.DataFrame | None],
    eurusd_at: Callable[[date], float | None],
    *,
    capital_usd: float = 100_000.0,
    costs: Costs | None = None,
    strategy_version: str | None = None,
    view_then_at: Callable[[date], Callable[[str, date], Any]] | None = None,
    variant: Variant = LIVE,
    ff3_monthly: Mapping[date, tuple[float, float, float, float]] | None = None,
    log: Callable[[str], None] = lambda _: None,
) -> BacktestResult:
    """Run Strategy A over ``weeks`` and replay the open signals up to ``end``.

    ``inputs_at(t, extra)``: point-in-time inputs of week ``t`` (members at ``t`` plus the
    symbols in ``extra``, open positions that may have left the index). ``prices_of(s)``:
    the full derived series of ``s`` (the replay only reads bars after each signal's ``t``,
    up to the day it is called with). ``calendar``: trading sessions (SPY).
    """
    costs = costs or Costs()
    version = strategy_version or p.version
    led = MemoryLedger()
    cal = [d for d in calendar if weeks and weeks[0] <= d <= end]
    res_weeks: list[date] = []
    elig: dict[date, int] = {}
    regimes: dict[date, str] = {}
    capital = capital_usd

    def closes_of(sym: str) -> dict[date, float]:
        df = prices_of(sym)
        if df is None:
            return {}
        return {pd.Timestamp(d).date(): float(c) for d, c in zip(df["date"], df["close"],
                                                                 strict=True)}  # fmt: skip

    cache: dict[str, dict[date, float]] = {}
    dcache: dict[str, dict[date, float]] = {}

    def closes(sym: str) -> dict[date, float]:
        if sym not in cache:
            cache[sym] = closes_of(sym)
        return cache[sym]

    def dividends(sym: str) -> dict[date, float]:
        if sym not in dcache:
            df = prices_of(sym)
            dcache[sym] = {} if df is None or "dividend" not in df else {
                pd.Timestamp(d).date(): float(x)
                for d, x in zip(df["date"], df["dividend"], strict=True) if x}  # fmt: skip
        return dcache[sym]

    for i, t in enumerate(weeks):
        open_syms = sorted({str(r["symbol"]) for r in led.select("signals")
                            if r.get("blocked_by") is None})  # fmt: skip
        inp = inputs_at(t, open_syms)
        if "SPY" not in inp.prices:
            raise ValueError(f"no SPY series at {t}")
        fx = eurusd_at(t)
        # sizing capital: equity at the previous session (compounding), as settings.capital_eur
        sat: list[float] = []  # M10: the simulated portfolio is the satellite (EUR, daily)
        if i > 0:
            eq, _ = account(led.select("signals"), led.select("signal_events"), closes,
                            [d for d in cal if d <= t], capital_usd, costs,
                            dividends)  # fmt: skip
            capital = eq[max(eq)] if eq else capital_usd
            sat = [v / f for d, v in sorted(eq.items()) if (f := eurusd_at(d))]
        if fx:
            led.upsert("settings", [{"key": "capital_eur", "value": capital / fx}], "key")
        res = compute_week(p, t, inp.prices, inp.views, inp.members, inp.vix, inp.dq_flags,
                           inp.earnings, future_sessions(t), variant, ff3_monthly)  # fmt: skip
        led.upsert("regime", [regime_row(res, inp, p)], "as_of")
        led.upsert("scores_weekly", cross_section_rows(p, res, inp), "as_of,symbol")
        weekly_ledger(p, res, inp, led, strategy_version=version, code_sha=None, run_id=None,
                      eurusd=fx, view_then=view_then_at(t) if view_then_at else None,
                      equity_history_eur=sat)  # fmt: skip
        res_weeks.append(t)
        elig[t] = len(res.eligible)
        regimes[t] = res.regime.state
        if i % 13 == 0:
            log(f"  {t}: elegibles {len(res.eligible)}, régimen {res.regime.state}, "
                f"señales acumuladas {len(led.select('signals'))}")  # fmt: skip

    # replay every signal up to ``end`` (fills, stops and exits after the last week)
    sessions = list(cal)
    earn: dict[str, list[Any]] = {}
    if weeks:
        last_inp = inputs_at(weeks[-1], sorted({str(r["symbol"]) for r in led.select("signals")}))
        earn = earnings_inputs(last_inp.earnings)
    rep = replay_signals(p, led, prices_of, end, earn, sessions)
    led.insert_new("signal_events", [event_row(e) for x in rep for e in x.new], "id")

    invested: dict[date, float] = {}
    equity, trades = account(led.select("signals"), led.select("signal_events"), closes, cal,
                             capital_usd, costs, dividends, invested)  # fmt: skip
    eur = {d: v / f for d, v in equity.items() if (f := eurusd_at(d))}
    return BacktestResult(res_weeks, equity, trades, led.select("signals"),
                          led.select("signal_events"), elig, regimes, invested, eur)  # fmt: skip


def metrics(res: BacktestResult, spy_closes: Mapping[date, float]) -> dict[str, Any]:
    """Core VALIDATION §8 metrics (USD); the full report adds EUR, sectors and regimes."""
    import math

    from radar.backtest.stats import sharpe

    days = sorted(res.equity_usd)
    if len(days) < 2:
        return {}
    eq = [res.equity_usd[d] for d in days]
    years = (days[-1] - days[0]).days / 365.25
    cagr = (eq[-1] / eq[0]) ** (1 / years) - 1 if years > 0 and eq[0] > 0 else None
    peak, mdd = eq[0], 0.0
    for x in eq:
        peak = max(peak, x)
        mdd = min(mdd, x / peak - 1)
    wr = res.weekly_returns()
    closed = [t for t in res.trades if t.exit_date is not None]
    wins = [t.pnl_usd for t in closed if t.pnl_usd > 0]
    losses = [-t.pnl_usd for t in closed if t.pnl_usd <= 0]
    rs = [r for t in closed if (r := t.r_multiple) is not None]
    spy = [spy_closes[d] for d in days if d in spy_closes]
    spy_ret = spy[-1] / spy[0] - 1 if len(spy) > 1 else None
    sr = sharpe(wr) if wr else None
    return {
        "start": days[0].isoformat(),
        "end": days[-1].isoformat(),
        "final_equity_usd": eq[-1],
        "total_return": eq[-1] / eq[0] - 1,
        "cagr": cagr,
        "max_drawdown": mdd,
        "sharpe_weekly": sr,
        "sharpe_annual": None if sr is None else sr * math.sqrt(52),
        "spy_total_return_price": spy_ret,
        "signals": len(res.signals),
        "trades": len(res.trades),
        "closed_trades": len(closed),
        "win_rate": len(wins) / len(closed) if closed else None,
        "profit_factor": sum(wins) / sum(losses) if losses and sum(losses) > 0 else None,
        "expectancy_r": sum(rs) / len(rs) if rs else None,
        "costs_usd": sum(t.costs_usd for t in res.trades),
        "trades_per_year": len(res.trades) / years if years > 0 else None,
        "signals_per_week": len(res.signals) / len(res.weeks) if res.weeks else None,
        "mean_eligible": (
            sum(res.eligible_per_week.values()) / len(res.eligible_per_week)
            if res.eligible_per_week
            else None
        ),
    }


def collect_sections(
    p: StrategyParams,
    weeks: Sequence[date],
    inputs_at: Callable[[date, Sequence[str]], WeekInputs],
    log: Callable[[str], None] = lambda _: None,
) -> list[tuple[date, dict[str, dict[str, float | None]]]]:
    """Weekly cross-sections of the eligible universe for the factor diagnostics (VALIDATION
    §4): raw metrics F1-F14, the five blocks and both scores, from the live ``compute_week``."""
    out: list[tuple[date, dict[str, dict[str, float | None]]]] = []
    for i, t in enumerate(weeks):
        inp = inputs_at(t, ())
        res = compute_week(p, t, inp.prices, inp.views, inp.members, inp.vix, inp.dq_flags,
                           inp.earnings, future_sessions(t))  # fmt: skip
        cs: dict[str, dict[str, float | None]] = {}
        for r in res.scores:
            row: dict[str, float | None] = {
                k: (float(v) if isinstance(v, int | float) else None)
                for k, v in res.raw.get(r.symbol, {}).items()
            }
            row.update(r.z)
            row["FundamentalScore"] = r.fundamental
            row["ConvictionScore"] = r.conviction
            cs[r.symbol] = row
        out.append((t, cs))
        if i % 26 == 0:
            log(f"  {t}: {len(cs)} elegibles con puntuación")
    return out
