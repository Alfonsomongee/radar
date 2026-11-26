from __future__ import annotations

from datetime import date, timedelta

import numpy as np
import pytest

from radar.config import load_settings, load_strategy_params
from radar.regime import classify_regime
from radar.strategy.exits import (
    X5Input,
    first_exit,
    x4_sell_half,
    x4_sell_session,
    x4_shares_to_sell,
    x5_exit,
    x6_exit,
    x7_exit,
    x8a_exit,
    x8b_exit,
    x8b_requalify_due,
)
from radar.strategy.params import StrategyParams
from radar.strategy.sizing import (
    Book,
    Candidate,
    Holding,
    allocate,
    correlation,
    drawdown,
    risk_per_trade,
    shares,
    target_weight,
)


@pytest.fixture(scope="module")
def p() -> StrategyParams:
    return load_strategy_params(load_settings().strategy_path)


RISK_ON = (True, 0.70, None)
NEUTRAL = (True, 0.50, None)


def test_m2_m3_burn_in_and_target_weight(p: StrategyParams) -> None:
    r = classify_regime(p, *RISK_ON)
    assert risk_per_trade(p, r, burn_in=False) == 0.01
    assert risk_per_trade(p, r, burn_in=True) == 0.005
    assert target_weight(r) == pytest.approx(1 / 12)


def test_m4_shares_min_of_risk_and_weight() -> None:
    # 10 000 EUR, FX 1.10 -> 11 000 USD; risk 1 % = 110 USD / R 5 = 22; weight 8.33 % / 100 = 9.16
    assert shares(10_000, 0.01, 1 / 12, 1.10, 5.0, 100.0) == 9
    # wide stop: risk binds (0.5 % -> 55 USD / R 9 = 6.1)
    assert shares(10_000, 0.005, 1 / 12, 1.10, 9.0, 100.0) == 6
    assert shares(100, 0.01, 1 / 12, 1.10, 5.0, 500.0) == 0


def _cand(sym: str, conv: float, sector: str = "IT", trigger: float = 100.0) -> Candidate:
    return Candidate(sym, sector, conv, trigger, trigger - 5.0, 2.0)


def test_m5_m9_limits_and_priority(p: StrategyParams) -> None:
    r = classify_regime(p, *NEUTRAL)  # 9 positions, 3 per week
    book = Book(100_000, 1.0)
    cands = [_cand(f"S{i}", 50 + i, sector=f"sec{i}") for i in range(5)]
    out = allocate(p, r, book, cands, burn_in=False, equity_history_eur=[100_000])
    acc = [d.symbol for d in out if d.accepted]
    assert acc == ["S4", "S3", "S2"]  # highest conviction first, max 3 per week
    assert all("M9" in d.reasons for d in out if not d.accepted)


def test_m6_sector_limit(p: StrategyParams) -> None:
    r = classify_regime(p, *RISK_ON)
    held = [Holding(f"H{i}", "IT", 10, 100.0, 95.0) for i in range(3)]
    out = allocate(p, r, Book(100_000, 1.0, held), [_cand("X", 90)], burn_in=False,
                   equity_history_eur=[100_000])  # fmt: skip
    assert out[0].reasons == ("M6",)


def test_m7_open_risk(p: StrategyParams) -> None:
    r = classify_regime(p, *RISK_ON)
    held = [Holding("H", "Energy", 1000, 100.0, 92.1)]  # 7 900 of 100 000 at risk
    out = allocate(p, r, Book(100_000, 1.0, held), [_cand("X", 90)], burn_in=False,
                   equity_history_eur=[100_000])  # fmt: skip
    assert "M7" in out[0].reasons


def test_m8_correlation_keeps_higher_conviction(p: StrategyParams) -> None:
    rng = np.random.default_rng(1)
    base = rng.normal(0, 0.01, 120)
    a = Candidate("A", "IT", 90, 100.0, 95.0, 2.0, base)
    b = Candidate("B", "Energy", 80, 100.0, 95.0, 2.0, base + rng.normal(0, 0.001, 120))
    c = Candidate("C", "Health Care", 70, 100.0, 95.0, 2.0, rng.normal(0, 0.01, 120))
    r = classify_regime(p, *RISK_ON)
    out = allocate(p, r, Book(100_000, 1.0), [c, b, a], burn_in=False, equity_history_eur=[1.0])
    by = {d.symbol: d for d in out}
    assert by["A"].accepted
    assert by["C"].accepted
    assert by["B"].reasons == ("M8",)
    assert correlation(base[:59], base[:59], 120, 60) is None  # < 60 common sessions -> N/A


def test_m8_uses_available_sessions_from_60(p: StrategyParams) -> None:  # rule: M8 (ADR-0004)
    m8 = p.portfolio.M8
    rng = np.random.default_rng(2)
    x = rng.normal(0, 0.01, 120)
    assert correlation(x[:60], x[:60], m8.corr_window_sessions, m8.min_common_sessions) == (
        pytest.approx(1.0)
    )
    gappy = x.copy()
    gappy[:61] = np.nan  # 59 common sessions left
    assert correlation(gappy, x, m8.corr_window_sessions, m8.min_common_sessions) is None
    gappy[60] = x[60]  # 60 common sessions
    assert correlation(gappy, x, m8.corr_window_sessions, m8.min_common_sessions) == (
        pytest.approx(1.0)
    )


def test_m10_drawdown_blocks_entries(p: StrategyParams) -> None:
    assert drawdown([100, 120, 102]) == pytest.approx(0.15)
    r = classify_regime(p, *RISK_ON)
    out = allocate(p, r, Book(100_000, 1.0), [_cand("X", 90)], burn_in=False,
                   equity_history_eur=[100, 120, 102])  # fmt: skip
    assert out[0].reasons == ("M10",)


def test_stress_allows_no_entries(p: StrategyParams) -> None:
    r = classify_regime(p, False, 0.1, 1.2)
    out = allocate(p, r, Book(100_000, 1.0), [_cand("X", 90)], burn_in=False,
                   equity_history_eur=[1.0])  # fmt: skip
    assert not out[0].accepted
    assert "M9" in out[0].reasons


# ------------------------------------------------------------------------ exits


def test_x1_x8_precedence() -> None:
    assert first_exit(["X8", "X6", "X4", "X5"]) == "X5"
    assert first_exit(["X7", "X6"]) == "X7"
    assert first_exit([]) is None


def test_x4_session_and_threshold(p: StrategyParams) -> None:
    d = date(2026, 11, 18)
    sess = [d - timedelta(days=2), d - timedelta(days=1), d]
    assert x4_sell_session(p, sess, d, "amc") == d
    assert x4_sell_session(p, sess, d, "bmo") == d - timedelta(days=1)
    assert x4_sell_session(p, sess, d, "unknown") == d - timedelta(days=1)
    assert x4_sell_half(p, close_prev=104.9, fill=100.0, r=5.0)
    assert not x4_sell_half(p, close_prev=105.0, fill=100.0, r=5.0)
    assert x4_shares_to_sell(p, 9) == 4


def _x5(**kw: object) -> X5Input:
    base: dict[str, object] = {
        "new_filing_since_last_review": True, "fund_rank": 60.0, "roic_ttm": 0.20,
        "roic_ttm_4q_ago_first_reported": 0.22, "fscore": 7.0, "fscore_at_entry": 8.0,
        "accruals": 0.01, "accruals_sector_p90": 0.05, "net_income_ttm_rising": True,
        "beneish_m": -2.5,
    }  # fmt: skip
    base.update(kw)
    return X5Input(**base)  # type: ignore[arg-type]


def test_x5_fund_rank_or_two_triggers(p: StrategyParams) -> None:
    assert not x5_exit(p, _x5())
    assert x5_exit(p, _x5(fund_rank=29.0))
    assert not x5_exit(p, _x5(fund_rank=29.0, new_filing_since_last_review=False))
    assert not x5_exit(p, _x5(roic_ttm=0.16))  # one trigger only
    assert x5_exit(p, _x5(roic_ttm=0.16, fscore=6.0))
    assert x5_exit(p, _x5(accruals=0.06, beneish_m=-1.0))


def test_x6_x7_two_consecutive_weeks(p: StrategyParams) -> None:
    assert x6_exit(p, [50, 39, 38])
    assert not x6_exit(p, [39, 41, 39])
    assert x6_exit(p, [39, None])
    assert x7_exit(p, [99, 98], [100, 100])
    assert not x7_exit(p, [99, 101], [100, 100])


def test_x8_time_stop_and_requalification(p: StrategyParams) -> None:
    assert x8a_exit(p, 40, 0.9)
    assert not x8a_exit(p, 39, 0.0)
    assert not x8a_exit(p, 40, 1.0)
    t0 = date(2026, 1, 2)
    assert x8b_requalify_due(p, t0, t0 + timedelta(weeks=52))
    assert not x8b_requalify_due(p, t0, t0 + timedelta(weeks=51))
    # ADR-0004: and every 52 weeks after that
    assert x8b_requalify_due(p, t0, t0 + timedelta(weeks=104))
    assert not x8b_requalify_due(p, t0, t0 + timedelta(weeks=78))
    assert not x8b_requalify_due(p, t0, t0)
    assert x8b_exit(p, True, 59.0)
    assert not x8b_exit(p, True, 60.0)
    assert x8b_exit(p, False, 90.0)
