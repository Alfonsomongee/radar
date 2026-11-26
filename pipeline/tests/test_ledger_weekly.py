"""Weekly ledger step: signals, shadows (STRATEGY §10), V5/V6 and the X5-X8 review."""

from __future__ import annotations

from datetime import date
from typing import Any

from radar.ledger.weekly import LedgerContext, ReviewInput, build_signals, review_exit
from radar.regime import classify_regime
from radar.scoring import ScoreRow
from radar.strategy.eligibility import EligibilityResult, RuleResult
from radar.strategy.exits import X5Input
from radar.strategy.params import StrategyParams
from radar.strategy.setup_a import Check
from radar.weekly import Candidate, WeekResult

T = date(2026, 11, 6)


def cand(sym: str, vetoes: list[str] | None = None, trigger: float = 100.0) -> Candidate:
    ok = [Check(r, True, 1.0, "") for r in ("C1", "C2", "C3", "C4")]
    setup = [Check(r, True, 1.0, "") for r in ("P1", "P2", "P3", "P4")]
    c = Candidate(sym, ok, setup, vetoes or [])
    c.trigger, c.limit, c.stop0, c.r, c.atr14 = trigger, trigger + 1, trigger - 5, 5.0, 2.0
    return c


def week(p: StrategyParams, cands: list[Candidate], *, r1: bool = True,
         breadth: float = 0.7, vix: float = 0.9) -> WeekResult:  # fmt: skip
    elig = [EligibilityResult(c.symbol, {"G1": RuleResult(True, "ok")}) for c in cands]
    scores = [ScoreRow(c.symbol, {"Z_Q": 1.0}, 90.0 - i, 70.0, 0.0, 95.0 - i, 80.0, 70.0)
              for i, c in enumerate(cands)]  # fmt: skip
    reg = classify_regime(p, r1, breadth, vix)
    return WeekResult(T, reg, elig, scores, cands, {}, {}, {c.symbol: {"F6": 0.05}
                                                           for c in cands})  # fmt: skip


def ctx(**kw: Any) -> LedgerContext:
    base: dict[str, Any] = {
        "strategy_version": "A-1.0",
        "code_sha": "abc",
        "run_id": None,
        "eurusd": 1.1,
        "sectors": {},
        "open_or_pending": set(),
        "last_loss_sale": {},
        "capital_eur": None,
        "burn_in": False,
    }
    base.update(kw)
    return LedgerContext(**base)


def test_actionable_signal_record_has_all_fields(params: StrategyParams) -> None:
    rows = build_signals(params, week(params, [cand("AAA")]), ctx())
    (r,) = rows
    assert r["blocked_by"] is None
    assert r["valid_until"] == "2026-11-13"
    assert r["conditions"]["P1"]["passed"] is True
    assert r["conditions"]["G1"]["passed"] is True
    assert r["score_breakdown"]["raw"]["F6"] == 0.05
    assert r["regime_state"] == "RISK_ON"


def test_v2_is_a_shadow_and_other_vetoes_are_not_recorded(params: StrategyParams) -> None:
    rows = build_signals(params, week(params, [cand("AAA", ["V2"]), cand("BBB", ["V1"])]), ctx())
    assert [(r["symbol"], r["blocked_by"]) for r in rows] == [("AAA", "V2")]


def test_v5_open_position_is_not_recorded(params: StrategyParams) -> None:
    rows = build_signals(params, week(params, [cand("AAA")]), ctx(open_or_pending={"AAA"}))
    assert rows == []


def test_v6_loss_sale_within_two_months(params: StrategyParams) -> None:
    rows = build_signals(params, week(params, [cand("AAA")]),
                         ctx(last_loss_sale={"AAA": date(2026, 10, 1)}))  # fmt: skip
    assert rows == []


def test_stress_regime_records_shadows(params: StrategyParams) -> None:
    w = week(params, [cand("AAA")], r1=False, breadth=0.2, vix=1.2)
    assert w.regime.state == "STRESS"
    (r,) = build_signals(params, w, ctx())
    assert r["blocked_by"] == "regime"


def test_m9_entries_per_week_shadow_without_capital(params: StrategyParams) -> None:
    cs = [cand(s) for s in ("A", "B", "C", "D", "E")]  # RISK_ON allows 4 per week
    rows = build_signals(params, week(params, cs), ctx())
    assert [r["blocked_by"] for r in rows] == [None, None, None, None, "M9"]
    assert all(r["theo_shares"] is None for r in rows)


def test_sizing_with_capital(params: StrategyParams) -> None:
    (r,) = build_signals(params, week(params, [cand("AAA")]), ctx(capital_eur=50_000.0))
    # M4: min(50k*1%*1.1/5, 50k*8.33%*1.1/100) = min(110, 45.8) -> 45
    assert r["theo_shares"] == 45
    assert r["blocked_by"] is None


def _x5(**kw: Any) -> X5Input:
    base: dict[str, Any] = {
        "new_filing_since_last_review": False,
        "fund_rank": 60.0,
        "roic_ttm": None,
        "roic_ttm_4q_ago_first_reported": None,
        "fscore": None,
        "fscore_at_entry": None,
        "accruals": None,
        "accruals_sector_p90": None,
        "net_income_ttm_rising": None,
        "beneish_m": None,
    }
    base.update(kw)
    return X5Input(**base)


def review(**kw: Any) -> ReviewInput:
    base: dict[str, Any] = {
        "signal_id": "s",
        "signal_t": date(2026, 9, 4),
        "sessions_held": 10,
        "mfe_r": 2.0,
        "x5": _x5(),
        "conv_ranks": [70.0, 70.0],
        "weekly_closes": [110.0, 110.0],
        "sma200": [100.0, 100.0],
        "c2_c4_met": True,
        "conv_rank": 70.0,
    }
    base.update(kw)
    return ReviewInput(**base)


def test_review_no_exit(params: StrategyParams) -> None:
    assert review_exit(params, T, review()) is None


def test_review_x7_trend_exit(params: StrategyParams) -> None:
    e = review_exit(params, T, review(weekly_closes=[95.0, 94.0]))
    assert e is not None
    assert e.type == "TREND_EXIT"
    assert e.day == T


def test_review_precedence_x5_over_x7_and_x6(params: StrategyParams) -> None:
    x5 = _x5(new_filing_since_last_review=True, fund_rank=20.0)
    e = review_exit(params, T, review(x5=x5, weekly_closes=[95.0, 94.0], conv_ranks=[30.0, 20.0]))
    assert e is not None
    assert e.type == "FUND_EXIT"
    assert e.detail["triggered"] == ["X5", "X7", "X6"]


def test_review_x8a_time_stop(params: StrategyParams) -> None:
    e = review_exit(params, T, review(sessions_held=40, mfe_r=0.5))
    assert e is not None
    assert e.type == "TIME_EXIT"


def test_fundamentals_rows_last_years_and_ttm() -> None:
    from radar.features.fundamentals import FundamentalView, Period
    from radar.ledger.jobs import fundamentals_rows

    fys = [Period(end=date(2010 + i, 12, 31), flows={"revenue": float(i)}) for i in range(12)]
    ttm = Period(
        end=date(2026, 9, 30),
        flows={"revenue": float("nan")},
        balance={"total_assets": 5.0},
        sources={"total_debt": "reported_zero"},
    )
    v = FundamentalView(as_of=date(2026, 11, 6), ttm=ttm, ttm_prev_balance={}, ttm_3y=None,
                        ttm_3y_prev_balance={}, fiscal_years=fys, last_filing=None,
                        shares_outstanding=None, diluted_shares_fy={})  # fmt: skip
    rows = fundamentals_rows(date(2026, 11, 6), {"AAA": v, "BBB": None})
    assert len(rows) == 11
    assert rows[0]["period_end"] == "2012-12-31"
    last = rows[-1]
    assert last["fiscal_period"] == "TTM"
    assert last["data"]["flows"]["revenue"] is None
    assert last["data"]["sources"] == {"total_debt": "reported_zero"}
