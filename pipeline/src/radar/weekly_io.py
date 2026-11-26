"""Gather the inputs of :func:`radar.weekly.compute_week` from the data store (I/O side)."""

from __future__ import annotations

import json
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any

import pandas as pd

from radar.features.fundamentals import FundamentalView
from radar.ingest.fundamentals import FACTS_DIR, FILINGS_DIR
from radar.ingest.prices import ACTIONS_DIR, load_derived
from radar.normalize.earnings import EarningsEvent, events_from_8k, live_events
from radar.normalize.fundamentals_view import build_view
from radar.normalize.xbrl import PointInTime, Snapshot
from radar.storage.parquet_store import DataStore


@dataclass
class WeekInputs:
    t: date
    prices: dict[str, pd.DataFrame]
    views: dict[str, FundamentalView | None]
    members: dict[str, tuple[str | None, str | None]]
    vix: tuple[list[float | None], list[float | None]]
    dq_flags: dict[str, list[str]]
    earnings: dict[str, list[EarningsEvent]]
    # For the fundamentals tables (SPEC §5): snapshot at t by symbol, filing index by CIK.
    snapshots: dict[str, Snapshot] = field(default_factory=lambda: dict[str, Snapshot]())
    filings: dict[str, list[dict[str, Any]]] = field(
        default_factory=lambda: dict[str, list[dict[str, Any]]]()
    )


def _dates(col: Any) -> list[date]:
    return [pd.Timestamp(x).date() for x in col]


def split_factor_fn(actions: pd.DataFrame | None, t: date) -> Callable[[date], float]:
    """sf(d) = product of split ratios with ex-date in (d, t] (fundamentals_view)."""
    if actions is None or actions.empty:
        return lambda d: 1.0
    sp = actions[actions["kind"] == "split"]
    pairs = [(pd.Timestamp(e).date(), float(r)) for e, r in zip(sp["ex_date"], sp["ratio"],
                                                                 strict=True)]  # fmt: skip

    def sf(d: date) -> float:
        f = 1.0
        for ex, r in pairs:
            if d < ex <= t:
                f *= r
        return f

    return sf


def _series(vx: pd.DataFrame, col: str) -> dict[date, float | None]:
    out: dict[date, float | None] = {}
    for d, x in zip(_dates(vx["date"]), vx[col], strict=True):
        out[d] = None if pd.isna(x) else float(x)
    return out


def load_inputs(
    store: DataStore,
    t: date,
    members: Mapping[str, tuple[str | None, str | None]],
    finnhub_rows: list[dict[str, Any]] | None,
    log: Callable[[str], None] = lambda _: None,
) -> WeekInputs:
    prices: dict[str, pd.DataFrame] = {}
    for s in [*members, "SPY"]:
        d = load_derived(store, s)
        if d is None:
            continue
        d = d[[x <= t for x in _dates(d["date"])]].reset_index(drop=True)
        if not d.empty:
            prices[s] = d
    views: dict[str, FundamentalView | None] = {}
    hist: dict[str, list[EarningsEvent]] = {}
    snapshots: dict[str, Snapshot] = {}
    filings: dict[str, list[dict[str, Any]]] = {}
    for s, (cik, _) in members.items():
        if not cik:
            views[s] = None
            continue
        facts = store.read_parquet(f"{FACTS_DIR}/{cik}.parquet")
        if facts is None or facts.empty:
            views[s] = None
        else:
            for c in ("start", "end", "available_date"):
                facts[c] = [None if pd.isna(x) else pd.Timestamp(x).date() for x in facts[c]]
            sf = split_factor_fn(store.read_parquet(f"{ACTIONS_DIR}/{s}.parquet"), t)
            snap = PointInTime(facts).as_of(t)
            snapshots[s] = snap
            views[s] = build_view(snap, t, sf)
        fil = store.read_parquet(f"{FILINGS_DIR}/{cik}.parquet")
        if fil is not None and not fil.empty:
            filings[cik] = fil.to_dict("records")  # pyright: ignore[reportArgumentType]
            ev = events_from_8k(s, fil.to_dict("records"))  # pyright: ignore[reportArgumentType]
            hist[s] = [e for e in ev if e.report_date <= t]
    log(f"  vistas fundamentales: {sum(v is not None for v in views.values())}/{len(views)}")
    vx = store.read_parquet("normalized/vix.parquet")
    vix: tuple[list[float | None], list[float | None]] = ([], [])
    if vx is not None and "SPY" in prices:
        v1, v3 = _series(vx, "vix"), _series(vx, "vix3m")
        for d in _dates(prices["SPY"]["date"])[-10:]:
            vix[0].append(v1.get(d))
            vix[1].append(v3.get(d))
    dq_flags: dict[str, list[str]] = {}
    rep = store.read_bytes(f"reports/dq_{t}.json")
    if rep:
        for i in json.loads(rep)["issues"]:
            if i["severity"] == "flag" and i["symbol"]:
                dq_flags.setdefault(i["symbol"], []).append(i["check"])
    earnings = {s: list(v) for s, v in hist.items()}
    if finnhub_rows:
        for e in live_events(finnhub_rows, set(members), hist):
            if e.report_date > t:
                earnings.setdefault(e.symbol, []).append(e)
    return WeekInputs(t, prices, views, dict(members), vix, dq_flags, earnings, snapshots, filings)


def finnhub_window(t: date) -> tuple[date, date]:
    return t + timedelta(days=1), t + timedelta(days=21)


def view_then_fn(
    store: DataStore, members: Mapping[str, tuple[str | None, str | None]], t: date
) -> Callable[[str, date], FundamentalView | None]:
    """X5: the view of the TTM that ends 4 fiscal quarters before ``ttm_end``, as it was
    first published (the day after its last quarter became available). Shares on the split
    basis of ``t``, like the current view: a split between its two fiscal years is not an
    issuance (F8 condition 7, compared by X5's ``fscore_drop``)."""

    def f(symbol: str, ttm_end: date) -> FundamentalView | None:
        cik = members.get(symbol, (None, None))[0]
        facts = store.read_parquet(f"{FACTS_DIR}/{cik}.parquet") if cik else None
        if facts is None or facts.empty:
            return None
        for c in ("start", "end", "available_date"):
            facts[c] = [None if pd.isna(x) else pd.Timestamp(x).date() for x in facts[c]]
        sf = split_factor_fn(store.read_parquet(f"{ACTIONS_DIR}/{symbol}.parquet"), t)
        return reference_view(PointInTime(facts), t, ttm_end, sf)

    return f


def reference_view(
    pit: PointInTime, t: date, ttm_end: date, sf: Callable[[date], float]
) -> FundamentalView | None:
    """X5 (``roic_lookback_basis: fiscal_quarters_as_first_reported``): the view of the TTM
    that ends 4 fiscal quarters before ``ttm_end``, as known the day after that quarter was
    FIRST published (a later 10-Q repeats it as a comparative, so the date of its latest
    version would give today's TTM instead). Facts known at ``t`` only. Pure."""
    q = pit.as_of(t).quarters("revenue")
    target = date(ttm_end.year - 1, ttm_end.month, min(ttm_end.day, 28))
    near = min(q, key=lambda d: abs((d - target).days), default=None)
    if near is None or abs((near - target).days) > 20:
        return None
    first = pit.first_available("revenue", near)
    if first is None or first >= t:
        return None
    day = first + timedelta(days=1)
    v = build_view(pit.as_of(day), day, sf)
    return v if v.ttm is not None and v.ttm.end == near else None


def week_context(store: DataStore, inp: WeekInputs) -> dict[str, dict[str, Any]]:
    """``scores_weekly.context`` of every member at ``t`` (ADR-0015, never a rule): MAX,
    nearness to the 52-week high, SUE and FINRA short interest already public at ``t``."""
    import numpy as np

    from radar.context import context_rows, max_daily_return, near_high52, quarterly_eps, sue
    from radar.ingest.context import SHORT_PATH
    from radar.providers.finra import latest_before

    t = inp.t
    max21: dict[str, float | None] = {}
    high52: dict[str, float | None] = {}
    for s in inp.members:
        d = inp.prices.get(s)
        if d is None or d.empty:
            continue
        c = d["close"].to_numpy(dtype=float)
        max21[s] = max_daily_return(c)
        high52[s] = near_high52(d["high"].to_numpy(dtype=float), c)
    sue_q: dict[str, float | None] = {}
    for s, snap in inp.snapshots.items():
        sf = split_factor_fn(store.read_parquet(f"{ACTIONS_DIR}/{s}.parquet"), t)
        sue_q[s] = sue(quarterly_eps(snap, sf))
    short: dict[str, dict[str, Any]] = {}
    si = store.read_parquet(SHORT_PATH)
    if si is not None and not si.empty:
        rows = si[si["symbol"].isin(list(inp.members))].to_dict("records")
        for s, r in latest_before(rows, t).items():  # pyright: ignore[reportArgumentType]
            v = inp.views.get(s)
            sh = v.shares_outstanding if v is not None else None
            pct = float(r["short_qty"]) / sh if sh and np.isfinite(sh) and sh > 0 else None
            short[s] = {"si_pct": pct, "days_to_cover": r.get("days_to_cover"),
                        "settlement_date": str(r["settlement_date"])[:10]}  # fmt: skip
    return context_rows(max21, high52, sue_q, short)
