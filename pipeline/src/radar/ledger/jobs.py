"""Weekly (step 11 ``ledger``) and daily jobs of the ledger (SPEC §4.2, §4.3). I/O side.

The rules live in ``ledger.state``, ``ledger.weekly`` and ``ledger.outcomes`` (pure);
this module reads the store, assembles their inputs and writes the results. Every write
is idempotent: deterministic ids + insert-only for signals and events, upserts
elsewhere.

Model portfolio = actionable signals (``blocked_by`` null). V5 (open or pending), V6
(loss sale within two months) and the M5-M9 book use it until the real portfolio
(``positions``/``fills``) arrives with the web (Phase 6).
"""

from __future__ import annotations

import uuid
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any

import numpy as np
import pandas as pd

from radar.context import funnel_stage
from radar.features.fundamentals import FundamentalView, roic_ttm
from radar.features.indicators import atr, d50, sma
from radar.ledger.outcomes import SECTOR_ETF, compute_outcomes
from radar.ledger.state import (
    NAMESPACE,
    WEEKLY_EXITS,
    Earnings,
    Event,
    SessionInd,
    SignalRef,
    State,
    replay,
    x4_alert_due,
)
from radar.ledger.store import LedgerStore
from radar.ledger.weekly import LedgerContext, ReviewInput, build_signals, review_exit
from radar.normalize.earnings import EarningsEvent
from radar.strategy.eligibility import percentile_linear
from radar.strategy.exits import X5Input
from radar.strategy.orders import Bar
from radar.strategy.params import StrategyParams
from radar.strategy.setup_a import c2, c3, c4
from radar.strategy.sizing import Holding
from radar.weekly import WeekResult
from radar.weekly_io import WeekInputs

FINAL = {"INVALIDATED", "EXPIRED", "GAPPED_OVER", "CLOSED"}


def run_id_for(kind: str, t: date) -> str:
    return str(uuid.uuid5(NAMESPACE, f"run|{kind}|{t.isoformat()}"))


def _d(x: Any) -> date:
    return x if isinstance(x, date) else date.fromisoformat(str(x)[:10])


def signal_ref(row: Mapping[str, Any]) -> SignalRef:
    return SignalRef(str(row["id"]), str(row["symbol"]), _d(row["as_of"]),
                     float(row["trigger_price"]), float(row["limit_price"]), float(row["stop0"]),
                     float(row["atr"]), str(row.get("entry_mode") or "stop_limit"))  # fmt: skip


def event_row(e: Event) -> dict[str, Any]:
    return {"id": e.id, "signal_id": e.signal_id, "ts": f"{e.day.isoformat()}T21:00:00Z",
            "type": e.type, "price": e.price, "detail": e.detail}  # fmt: skip


def stored_event(r: Mapping[str, Any]) -> Event:
    return Event(str(r["signal_id"]), r["type"], _d(r["ts"]), r.get("price"),
                 dict(r.get("detail") or {}))  # fmt: skip


def bars_of(df: pd.DataFrame, after: date, until: date) -> list[Bar]:
    ds = [pd.Timestamp(x).date() for x in df["date"]]
    o, h, lo, c = (df[k].to_numpy(dtype=float) for k in ("open", "high", "low", "close"))
    return [Bar(d, float(o[i]), float(h[i]), float(lo[i]), float(c[i]))
            for i, d in enumerate(ds) if after < d <= until]  # fmt: skip


def session_indicators(p: StrategyParams, df: pd.DataFrame) -> dict[date, SessionInd]:
    h, lo, c = (df[k].to_numpy(dtype=float) for k in ("high", "low", "close"))
    a14 = atr(h, lo, c, p.indicators.atr_period)
    a22 = atr(h, lo, c, p.indicators.chandelier_atr_period)
    dd = d50(c, sma(c, p.factors.F14.sma_fast), a14)
    out: dict[date, SessionInd] = {}
    for i, x in enumerate(df["date"]):
        if np.isfinite(a14[i]) and np.isfinite(a22[i]):
            di = float(dd[i]) if np.isfinite(dd[i]) else 0.0
            out[pd.Timestamp(x).date()] = SessionInd(float(a14[i]), float(a22[i]), di)
    return out


def stress_fn(regimes: Sequence[Mapping[str, Any]]) -> Callable[[date], bool]:
    """STRESS from the first session after a ``t`` in STRESS until the next review."""
    rows = sorted((_d(r["as_of"]), str(r["state"])) for r in regimes)

    def f(s: date) -> bool:
        prev = [st for t, st in rows if t < s]
        return bool(prev) and prev[-1] == "STRESS"

    return f


@dataclass
class Replayed:
    row: dict[str, Any]
    sig: SignalRef
    events: list[Event]
    state: State
    new: list[Event] = field(default_factory=lambda: list[Event]())


def replay_signals(
    p: StrategyParams,
    ledger: LedgerStore,
    prices: Callable[[str], pd.DataFrame | None],
    until: date,
    earnings: Mapping[str, Sequence[Earnings]],
    sessions: Sequence[date],
) -> list[Replayed]:
    """Replay every signal not yet in a final state; ``new`` = events not stored yet."""
    sigs = ledger.select("signals")
    stored = ledger.select("signal_events")
    by_sig: dict[str, list[Event]] = {}
    for r in stored:
        by_sig.setdefault(str(r["signal_id"]), []).append(stored_event(r))
    stress = stress_fn(ledger.select("regime"))
    out: list[Replayed] = []
    for row in sigs:
        sid = str(row["id"])
        have = by_sig.get(sid, [])
        if any(e.type in FINAL for e in have):
            st = State(status="CLOSED" if any(e.type == "CLOSED" for e in have) else "EXPIRED")
            out.append(Replayed(row, signal_ref(row), have, st))
            continue
        df = prices(str(row["symbol"]))
        sig = signal_ref(row)
        if df is None:
            out.append(Replayed(row, sig, have, State()))
            continue
        wk = [e for e in have if e.type in WEEKLY_EXITS.values()]
        ev, st = replay(p, sig, bars_of(df, sig.t, until), session_indicators(p, df),
                        stress=stress, earnings=earnings.get(sig.symbol, ()),
                        weekly_exits=wk, sessions=sessions)  # fmt: skip
        ids = {e.id for e in have}
        new = [e for e in ev if e.id not in ids]
        out.append(Replayed(row, sig, [*have, *new], st, new))
    return out


def model_open(rep: Sequence[Replayed]) -> list[Replayed]:
    return [x for x in rep if x.row.get("blocked_by") is None
            and x.state.status in ("PENDING", "TRIGGERED")]  # fmt: skip


def last_loss_sales(rep: Sequence[Replayed]) -> dict[str, date]:
    """V6 on the model portfolio: last close with exit price below the fill."""
    out: dict[str, date] = {}
    for x in rep:
        if x.row.get("blocked_by") is not None:
            continue
        fill = next((e for e in x.events if e.type == "TRIGGERED"), None)
        close = next((e for e in x.events if e.type == "CLOSED"), None)
        if fill and close and fill.price and close.price is not None and close.price < fill.price:
            out[x.sig.symbol] = max(out.get(x.sig.symbol, close.day), close.day)
    return out


def earnings_inputs(ev: Mapping[str, Sequence[EarningsEvent]]) -> dict[str, list[Earnings]]:
    out: dict[str, list[Earnings]] = {}
    for s, es in ev.items():
        for e in es:
            timing = e.timing if e.timing in ("bmo", "amc", "dmh") else "unknown"
            out.setdefault(s, []).append(Earnings(e.report_date, timing))  # pyright: ignore[reportArgumentType]
    return out


# ---------------------------------------------------------------- weekly


@dataclass
class WeeklyLedgerResult:
    signals: list[dict[str, Any]]
    exits: list[Event]
    new_events: list[Event]
    open_positions: list[Replayed]


def weekly_ledger(
    p: StrategyParams,
    res: WeekResult,
    inp: WeekInputs,
    ledger: LedgerStore,
    *,
    strategy_version: str,
    code_sha: str | None,
    run_id: str | None,
    eurusd: float | None,
    view_then: Callable[[str, date], Any] | None = None,
    equity_history_eur: Sequence[float] = (),
) -> WeeklyLedgerResult:
    """``equity_history_eur``: daily value of the real satellite up to ``t`` (M10; see
    :mod:`radar.ledger.satellite`). Empty = no executions yet, M10 cannot trigger."""
    t = res.t
    sectors = {s: sec for s, (_, sec) in inp.members.items()}
    settings = {r["key"]: r["value"] for r in ledger.select("settings")}
    sessions = sorted({pd.Timestamp(x).date() for x in inp.prices["SPY"]["date"]})
    earn = earnings_inputs(inp.earnings)
    rep = replay_signals(p, ledger, lambda s: inp.prices.get(s), t, earn, sessions)
    new_events = [e for x in rep for e in x.new]
    ledger.insert_new("signal_events", [event_row(e) for e in new_events], "id")

    # ---- weekly review X5-X8 of open model positions
    prev_scores = _previous_scores(ledger, t)
    by = {r.symbol: r for r in res.scores}
    exits: list[Event] = []
    for x in model_open(rep):
        if x.state.status != "TRIGGERED" or any(e.type in WEEKLY_EXITS.values() for e in x.events):
            continue
        ri = _review_input(p, res, inp, x, prev_scores, by, view_then)
        if ri is None:
            continue
        e = review_exit(p, t, ri)
        if e is not None:
            exits.append(e)
    ledger.insert_new("signal_events", [event_row(e) for e in exits], "id")

    # ---- new signals and shadows
    open_rows = model_open(rep)
    book = [Holding(x.sig.symbol, sectors.get(x.sig.symbol) or "",
                    float(x.row.get("theo_shares") or 0) * x.state.fraction,
                    _last_close(inp, x.sig.symbol) if x.state.status == "TRIGGERED"
                    else x.sig.trigger,
                    x.state.broker_stop or x.sig.stop0)
            for x in open_rows]  # fmt: skip
    rodaje = settings.get("rodaje_until")
    ctx = LedgerContext(
        strategy_version=strategy_version, code_sha=code_sha, run_id=run_id, eurusd=eurusd,
        sectors=sectors, open_or_pending={x.sig.symbol for x in open_rows},
        last_loss_sale=last_loss_sales(rep),
        capital_eur=float(settings["capital_eur"]) if settings.get("capital_eur") else None,
        burn_in=bool(rodaje) and t <= _d(rodaje), open_book=book,
        equity_history_eur=tuple(equity_history_eur),
    )  # fmt: skip
    rows = build_signals(p, res, ctx)
    ledger.insert_new("signals", rows, "id")
    return WeeklyLedgerResult(rows, exits, new_events, open_rows)


def _last_close(inp: WeekInputs, s: str) -> float:
    d = inp.prices.get(s)
    return float(d["close"].iloc[-1]) if d is not None and not d.empty else 0.0


def _previous_scores(ledger: LedgerStore, t: date) -> dict[str, dict[str, Any]]:
    rows = [r for r in ledger.select("scores_weekly") if _d(r["as_of"]) < t]
    if not rows:
        return {}
    last = max(_d(r["as_of"]) for r in rows)
    return {str(r["symbol"]): r for r in rows if _d(r["as_of"]) == last}


def _review_input(
    p: StrategyParams,
    res: WeekResult,
    inp: WeekInputs,
    x: Replayed,
    prev: Mapping[str, Mapping[str, Any]],
    by: Mapping[str, Any],
    view_then: Callable[[str, date], Any] | None,
) -> ReviewInput | None:
    s = x.sig.symbol
    d = inp.prices.get(s)
    if d is None or d.empty:
        return None
    c = d["close"].to_numpy(dtype=float)
    s50, s200 = sma(c, p.factors.F14.sma_fast), sma(c, p.factors.F14.sma_slow)
    row = by.get(s)
    raw = res.raw.get(s, {})
    pv = prev.get(s, {})
    praw: dict[str, Any] = dict(pv.get("raw") or {})
    conv = row.conv_rank if row else None
    fund = row.fund_rank if row else None
    sel_ok = all(ch.passed for ch in (c2(p, fund), c3(p, row.mom_rank if row else None),
                                      c4(p, c, s50, s200)))  # fmt: skip
    # X5 inputs
    v = inp.views.get(s)
    prev_t = _d(pv["as_of"]) if pv else res.t - timedelta(days=7)
    new_filing = bool(v is not None and v.last_filing is not None and v.last_filing >= prev_t)
    roic_then, ni_rising = None, None
    if new_filing and v is not None and v.ttm is not None and view_then is not None:
        then = view_then(s, v.ttm.end)
        if then is not None and then.ttm is not None:
            roic_then = roic_ttm(p, then)
            a, b = v.ttm.f("net_income"), then.ttm.f("net_income")
            ni_rising = None if a is None or b is None else a > b
    sector = inp.members.get(s, (None, None))[1]
    f9 = [float(r["F9"] or 0.0) for k, r in res.raw.items()
          if inp.members.get(k, (None, None))[1] == sector and r.get("F9") is not None
          and k in res.eligible]  # fmt: skip
    bd: dict[str, Any] = dict(x.row.get("score_breakdown") or {})
    entry_raw: dict[str, Any] = dict(bd.get("raw") or {})
    x5 = X5Input(
        new_filing_since_last_review=new_filing, fund_rank=fund, roic_ttm=raw.get("roic_ttm"),
        roic_ttm_4q_ago_first_reported=roic_then, fscore=raw.get("F8"),
        fscore_at_entry=entry_raw.get("F8"), accruals=raw.get("F9"),
        accruals_sector_p90=percentile_linear(f9, p.universe.G7.accruals_sector_percentile)
        if f9 else None,
        net_income_ttm_rising=ni_rising, beneish_m=raw.get("beneish_m"),
    )  # fmt: skip
    pc: float | None = praw.get("close")
    ps: float | None = praw.get("sma200")
    closes = [float(pc), float(c[-1])] if pc is not None else [float(c[-1])]
    smas = [float(ps), float(s200[-1])] if ps is not None else [float(s200[-1])]
    return ReviewInput(
        signal_id=x.sig.id, signal_t=x.sig.t, sessions_held=x.state.sessions_held,
        mfe_r=x.state.mfe_r, x5=x5, conv_ranks=[pv.get("conv_rank"), conv] if pv else [conv],
        weekly_closes=closes, sma200=smas, c2_c4_met=sel_ok, conv_rank=conv,
    )  # fmt: skip


def cross_section_rows(
    p: StrategyParams,
    res: WeekResult,
    inp: WeekInputs,
    context: Mapping[str, Mapping[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """``scores_weekly``: every member, with the close and SMA200 at ``t`` (X7), the layer
    of the funnel that stopped it and the context measures (ADR-0015, never a rule)."""
    by = {r.symbol: r for r in res.scores}
    vetoes = {c.symbol: c.vetoes for c in res.candidates}
    out: list[dict[str, Any]] = []
    for e in res.eligibility:
        s = e.symbol
        raw = dict(res.raw.get(s, {}))
        d = inp.prices.get(s)
        if d is not None and not d.empty:
            c = d["close"].to_numpy(dtype=float)
            s200 = sma(c, p.factors.F14.sma_slow)
            raw["close"] = float(c[-1])
            raw["sma200"] = float(s200[-1]) if np.isfinite(s200[-1]) else None
        r = by.get(s)
        out.append({
            "as_of": res.t.isoformat(), "symbol": s, "raw": _safe(raw),
            "z": _safe(r.z) if r else None,
            "conviction": _f(r.conviction) if r else None,
            "fundamental": _f(r.fundamental) if r else None,
            "conv_rank": r.conv_rank if r else None, "fund_rank": r.fund_rank if r else None,
            "mom_rank": r.mom_rank if r else None, "eligible": e.eligible,
            "eligibility": {k: {"passed": v.passed, "detail": v.detail}
                            for k, v in e.rules.items()},
            "funnel": funnel_stage(e, res.checks.get(s), vetoes.get(s, ())).to_json(),
            "context": _safe(dict((context or {}).get(s, {}))) if context else None,
        })  # fmt: skip
    return out


def watchlist_rows(res: WeekResult, run_id: str) -> list[dict[str, Any]]:
    by = {r.symbol: r for r in res.scores}
    return [{"run_id": run_id, "as_of": res.t.isoformat(), "symbol": c.symbol,
             "conv_rank": by[c.symbol].conv_rank if c.symbol in by else None,
             "missing_rules": [g.rule for g in c.gaps],
             "distance": {g.rule: {"value": _f(g.value), "target": g.target,
                                   "distance": _f(g.distance), "text": g.text()}
                          for g in c.gaps}}
            for c in res.watchlist]  # fmt: skip


def regime_row(res: WeekResult, inp: WeekInputs, p: StrategyParams) -> dict[str, Any]:
    spy = inp.prices["SPY"]["close"].to_numpy(dtype=float)
    s200 = sma(spy, 200)
    rg = res.regime
    return {"as_of": res.t.isoformat(), "spy_close": float(spy[-1]),
            "spy_sma200": _f(float(s200[-1])), "breadth": rg.breadth,
            "vix_ratio": _f(rg.vix_ratio), "state": rg.state}  # fmt: skip


def earnings_rows(inp: WeekInputs) -> list[dict[str, Any]]:
    """Upcoming (Finnhub) and past (8-K Item 2.02) reports of the last ~13 months, so the
    daily replay sees the same X4 dates as the weekly one."""
    return [{"symbol": e.symbol, "date": e.report_date.isoformat(), "time": e.timing,
             "source": e.source}
            for es in inp.earnings.values() for e in es
            if e.report_date > inp.t - timedelta(days=400)]  # fmt: skip


FUNDAMENTAL_YEARS = 10


def fundamentals_rows(
    t: date, views: Mapping[str, FundamentalView | None], years: int = FUNDAMENTAL_YEARS
) -> list[dict[str, Any]]:
    """``fundamentals_annual``: the last ``years`` fiscal years and the TTM of each
    member as known at ``t`` (point in time), for the /ticker table."""
    out: list[dict[str, Any]] = []
    for s, v in views.items():
        if v is None:
            continue
        periods = [("FY", fy) for fy in v.fiscal_years[-years:]]
        if v.ttm is not None:
            periods.append(("TTM", v.ttm))
        for kind, per in periods:
            out.append({
                "symbol": s, "period_end": per.end.isoformat(), "fiscal_period": kind,
                "as_of": t.isoformat(),
                "data": {"flows": _safe(per.flows), "balance": _safe(per.balance),
                         "sources": dict(per.sources)},
            })  # fmt: skip
    return out


def _f(x: float | None) -> float | None:
    return None if x is None or not np.isfinite(x) else float(x)


def _safe(d: Mapping[str, Any]) -> dict[str, Any]:
    return {k: (_f(v) if isinstance(v, float) else v) for k, v in d.items()}


# ---------------------------------------------------------------- daily


@dataclass
class DailyResult:
    new_events: list[Replayed]
    x4_alerts: list[tuple[Replayed, Earnings]]
    earnings_soon: list[tuple[Replayed, date]]
    outcomes: int


def daily_ledger(
    p: StrategyParams,
    ledger: LedgerStore,
    prices: Callable[[str], pd.DataFrame | None],
    today: date,
    sessions: Sequence[date],
    earnings: Mapping[str, Sequence[Earnings]],
    fx: Mapping[date, float],
) -> DailyResult:
    rep = replay_signals(p, ledger, prices, today, earnings, sessions)
    new = [e for x in rep for e in x.new]
    ledger.insert_new("signal_events", [event_row(e) for e in new], "id")
    fut = [s for s in sessions if s > today]
    nxt = fut[0] if fut else None
    x4: list[tuple[Replayed, Earnings]] = []
    soon: list[tuple[Replayed, date]] = []
    for x in model_open(rep):
        if x.state.status != "TRIGGERED":
            continue
        df = prices(x.sig.symbol)
        if df is None or df.empty:
            continue
        ev = earnings.get(x.sig.symbol, ())
        a = x4_alert_due(p, x.state, x.sig.r, float(df["close"].iloc[-1]), nxt, sessions, ev)
        if a is not None:
            x4.append((x, a))
        for e in ev:
            if e.report_date > today and e.report_date in fut[:3]:
                soon.append((x, e.report_date))
    # outcomes of every filled signal (real and shadows)
    spy = prices("SPY")
    rows: list[dict[str, Any]] = []
    for x in rep:
        fill = next((e for e in x.events if e.type == "TRIGGERED"), None)
        df = prices(x.sig.symbol)
        if fill is None or fill.price is None or df is None:
            continue
        etf = SECTOR_ETF.get(str(x.row.get("sector") or ""))
        for o in compute_outcomes(fill.day, fill.price, x.sig.r, df, spy,
                                  prices(etf) if etf else None, fx):  # fmt: skip
            rows.append({"signal_id": x.sig.id, "horizon": o.horizon, "ret_usd": o.ret_usd,
                         "ret_eur": o.ret_eur, "spy_ret_usd": o.spy_ret_usd,
                         "spy_ret_eur": o.spy_ret_eur, "sector_ret_usd": o.sector_ret_usd,
                         "mfe_r": o.mfe_r, "mae_r": o.mae_r})  # fmt: skip
    n = ledger.upsert("signal_outcomes", rows, "signal_id,horizon") if rows else 0
    return DailyResult([x for x in rep if x.new], x4, soon, n)
