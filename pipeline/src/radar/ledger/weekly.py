"""Weekly ledger step (SPEC §4.2 step 11; STRATEGY §5.3, §7, §8, §10). Pure.

* :func:`build_signals`: the candidates of the week with C1-C4 and P1-P4 met become
  signal records. V5 and V6 are added to the vetoes computed in ``radar.weekly``.
  Candidates with a veto other than V2 are not recorded (they stay in the report).
  STRATEGY §10 shadows are recorded with ``blocked_by``: ``regime`` (STRESS), ``V2``,
  or the M4-M10 rules that rejected them in :func:`radar.strategy.sizing.allocate`.
  The rest are actionable signals (``blocked_by`` null).
* :func:`review_exit`: the weekly review of an open position, X5-X8, with precedence.

Without ``capital_eur`` in ``settings`` there is no sizing: only the count limits M5
(positions) and M9 (entries per week) are applied, and ``theo_shares`` is null.
"""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from typing import Any

from radar.ledger.state import WEEKLY_EXITS, Event, signal_id, valid_until
from radar.regime import Regime
from radar.scoring import ScoreRow
from radar.strategy.exits import (
    X5Input,
    first_exit,
    x5_exit,
    x5_triggers,
    x6_exit,
    x7_exit,
    x8a_exit,
    x8b_exit,
    x8b_requalify_due,
)
from radar.strategy.params import StrategyParams
from radar.strategy.sizing import Book, allocate
from radar.strategy.sizing import Candidate as SizingCandidate
from radar.strategy.vetoes import v5, v6
from radar.weekly import Candidate, WeekResult


def _num(x: Any) -> Any:
    if isinstance(x, float) and not math.isfinite(x):
        return None
    return x


def _clean(d: Mapping[str, Any]) -> dict[str, Any]:
    return {k: _num(v) for k, v in d.items()}


@dataclass(frozen=True)
class LedgerContext:
    strategy_version: str
    code_sha: str | None
    run_id: str | None
    eurusd: float | None
    sectors: Mapping[str, str | None]
    open_or_pending: set[str]  # V5
    last_loss_sale: Mapping[str, date]  # V6
    capital_eur: float | None
    burn_in: bool
    equity_history_eur: Sequence[float] = ()
    open_book: Sequence[Any] = ()  # radar.strategy.sizing.Holding of open/pending entries


def _conditions(res: WeekResult, c: Candidate) -> dict[str, Any]:
    elig = next(e for e in res.eligibility if e.symbol == c.symbol)
    rules: dict[str, Any] = {k: {"passed": v.passed, "detail": v.detail}
                             for k, v in elig.rules.items()}  # fmt: skip
    for x in [*c.selection, *c.setup]:
        rules[x.rule] = {"passed": x.passed, "value": _num(x.value), "detail": x.detail}
    return rules


def _breakdown(res: WeekResult, s: str, row: ScoreRow) -> dict[str, Any]:
    return {
        "raw": _clean(res.raw.get(s, {})),
        "z": _clean(row.z),
        "conviction": _num(row.conviction),
        "fundamental": _num(row.fundamental),
        "beneish_penalty": row.beneish_penalty,
        "conv_rank": row.conv_rank,
        "fund_rank": row.fund_rank,
        "mom_rank": row.mom_rank,
        "label": row.label,
    }


def build_signals(p: StrategyParams, res: WeekResult, ctx: LedgerContext) -> list[dict[str, Any]]:
    t, reg = res.t, res.regime
    by = {r.symbol: r for r in res.scores}
    setups = [c for c in res.candidates
              if all(x.passed for x in c.selection) and all(x.passed for x in c.setup)]  # fmt: skip
    vetoes: dict[str, list[str]] = {}
    for c in setups:
        v = list(c.vetoes)
        if v5(c.symbol, ctx.open_or_pending):
            v.append("V5")
        if v6(p, t, ctx.last_loss_sale.get(c.symbol)):
            v.append("V6")
        vetoes[c.symbol] = v
    recorded = [c for c in setups if set(vetoes[c.symbol]) <= {"V2"}]
    blocked: dict[str, str | None] = {}
    shares: dict[str, int | None] = {c.symbol: None for c in recorded}
    sizable = [c for c in recorded if not vetoes[c.symbol]]
    for c in recorded:
        if vetoes[c.symbol]:
            blocked[c.symbol] = "V2"
    if reg.state == "STRESS":
        for c in sizable:
            blocked[c.symbol] = "regime"
    else:
        for sym, n, why in _allocate(p, reg, sizable, by, ctx):
            shares[sym] = n
            blocked[sym] = ",".join(why) if why else None
    rows: list[dict[str, Any]] = []
    for c in recorded:
        row = by[c.symbol]
        if c.trigger is None or c.limit is None or c.stop0 is None:
            continue  # cannot happen: selection and setup passed imply prices
        rows.append({
            "id": signal_id(ctx.strategy_version, t, c.symbol),
            "run_id": ctx.run_id,
            "symbol": c.symbol,
            "strategy_version": ctx.strategy_version,
            "as_of": t.isoformat(),
            "regime_state": reg.state,
            "regime": {"r1": reg.r1, "breadth": reg.breadth, "vix_ratio": _num(reg.vix_ratio)},
            "conditions": _conditions(res, c),
            "vetoes": vetoes[c.symbol],
            "blocked_by": blocked.get(c.symbol),
            "score": _num(row.conviction),
            "score_breakdown": _breakdown(res, c.symbol, row),
            "sector": ctx.sectors.get(c.symbol),
            "trigger_price": c.trigger,
            "limit_price": c.limit,
            "stop0": c.stop0,
            "r_usd": c.r,
            "atr": c.atr14,
            "eurusd": ctx.eurusd,
            "theo_shares": shares.get(c.symbol),
            "valid_until": valid_until(t).isoformat(),
            "code_sha": ctx.code_sha,
            **({"entry_mode": c.entry_mode} if c.entry_mode != "stop_limit" else {}),
        })  # fmt: skip
    return rows


def _allocate(
    p: StrategyParams,
    reg: Regime,
    cands: list[Candidate],
    by: Mapping[str, ScoreRow],
    ctx: LedgerContext,
) -> list[tuple[str, int | None, tuple[str, ...]]]:
    sc = [SizingCandidate(c.symbol, ctx.sectors.get(c.symbol) or "", by[c.symbol].conviction or 0.0,
                          c.trigger or 0.0, c.stop0 or 0.0, c.atr14 or 0.0)
          for c in cands]  # fmt: skip
    if ctx.capital_eur and ctx.eurusd:
        book = Book(ctx.capital_eur, ctx.eurusd, list(ctx.open_book))
        dec = allocate(p, reg, book, sc, burn_in=ctx.burn_in,
                       equity_history_eur=ctx.equity_history_eur)  # fmt: skip
        return [(d.symbol, d.shares, d.reasons) for d in dec]
    from radar.strategy.sizing import priority

    out: list[tuple[str, int | None, tuple[str, ...]]] = []
    new, held = 0, len(ctx.open_book)
    for c in priority(sc):
        why: list[str] = []
        if new >= reg.max_new_per_week:
            why.append("M9")
        if held + 1 > reg.max_positions:
            why.append("M5")
        if not why:
            new, held = new + 1, held + 1
        out.append((c.symbol, None, tuple(why)))
    return out


# ---------------------------------------------------------------- weekly exits review


@dataclass(frozen=True)
class ReviewInput:
    signal_id: str
    signal_t: date
    sessions_held: int
    mfe_r: float
    x5: X5Input
    conv_ranks: Sequence[float | None]  # previous t, current t
    weekly_closes: Sequence[float]
    sma200: Sequence[float]
    c2_c4_met: bool
    conv_rank: float | None


def review_exit(p: StrategyParams, t: date, x: ReviewInput) -> Event | None:
    """X5-X8 at the weekly review ``t``; the exit executes at the next open."""
    hit: list[str] = []
    if x5_exit(p, x.x5):
        hit.append("X5")
    if x7_exit(p, x.weekly_closes, x.sma200):
        hit.append("X7")
    if x6_exit(p, x.conv_ranks):
        hit.append("X6")
    if x8a_exit(p, x.sessions_held, x.mfe_r) or (
        x8b_requalify_due(p, x.signal_t, t) and x8b_exit(p, x.c2_c4_met, x.conv_rank)
    ):
        hit.append("X8")
    rule = first_exit(hit)
    if rule is None:
        return None
    detail: dict[str, Any] = {"rule": rule, "triggered": hit}
    if rule == "X5":
        detail["x5_secondary"] = x5_triggers(p, x.x5)
        detail["fund_rank"] = x.x5.fund_rank
    return Event(x.signal_id, WEEKLY_EXITS[rule], t, None, detail)
