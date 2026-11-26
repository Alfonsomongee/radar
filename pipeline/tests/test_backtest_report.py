"""VALIDATION §8 report and §4 factor diagnostics: hand-checked values."""

from __future__ import annotations

import math
from datetime import date, timedelta

import pytest

from radar.backtest.diagnostics import diagnose, newey_west_t, ranks, spearman
from radar.backtest.engine import BacktestResult, Costs, Trade, account
from radar.backtest.report import benchmark_curve, by_year, curve_metrics, drawdown, full_report

D = [date(2016, 1, 4) + timedelta(days=7 * i) for i in range(60)]


def test_benchmark_curve_is_total_return_buy_and_hold() -> None:
    tr = {D[0]: 50.0, D[1]: 55.0, D[3]: 60.0}
    c = benchmark_curve(tr, D[:4], 1_000.0)
    assert c == {D[0]: 1_000.0, D[1]: 1_100.0, D[2]: 1_100.0, D[3]: 1_200.0}


def test_drawdown_and_recovery() -> None:
    c = {D[0]: 100.0, D[1]: 120.0, D[2]: 90.0, D[3]: 110.0, D[4]: 125.0}
    mdd, days = drawdown(c)
    assert mdd == pytest.approx(90 / 120 - 1)
    assert days == (D[4] - D[1]).days


def test_curve_metrics_against_a_benchmark() -> None:
    c = {d: 100.0 * 1.01**i for i, d in enumerate(D)}
    b = {d: 100.0 * 1.005**i for i, d in enumerate(D)}
    m = curve_metrics(c, D, b)
    assert m["max_drawdown"] == 0.0
    assert m["volatility"] == pytest.approx(0.0, abs=1e-9)
    assert m["total_return"] == pytest.approx(1.01**59 - 1)
    years = (D[-1] - D[0]).days / 365.25
    assert m["cagr"] == pytest.approx(1.01 ** (59 / years) - 1)


def test_by_year_chains_from_the_previous_year_end() -> None:
    c = {date(2016, 12, 30): 100.0, date(2017, 6, 30): 110.0, date(2017, 12, 29): 120.0}
    y = by_year(c, None)
    assert y[2017]["return"] == pytest.approx(0.20)


def test_dividends_are_credited_to_shares_held_before_the_ex_date() -> None:
    cal = [date(2016, 3, 1) + timedelta(days=i) for i in range(6)]
    sig = [{"id": "s", "symbol": "A", "as_of": "2016-02-29", "blocked_by": None,
            "theo_shares": 10, "r_usd": 5.0}]  # fmt: skip
    ev = [{"signal_id": "s", "type": "TRIGGERED", "ts": f"{cal[1]}T21:00:00Z", "price": 100.0}]
    inv: dict[date, float] = {}
    eq, [t] = account(sig, ev, lambda _: dict.fromkeys(cal, 100.0), cal, 1_000.0,
                      Costs(0, 0, 0, 0), lambda _: {cal[1]: 9.0, cal[3]: 2.0}, inv)  # fmt: skip
    assert t.dividends_usd == pytest.approx(20.0)  # the fill-day dividend is not ours
    assert eq[cal[-1]] == pytest.approx(1_020.0)
    assert inv[cal[2]] == pytest.approx(1_000.0)
    assert t.mfe_r == 0.0


def test_full_report_shapes() -> None:
    eq = {d: 100_000.0 + 100 * i for i, d in enumerate(D)}
    res = BacktestResult(D, eq, [Trade("s", "A", D[0], D[1], 10.0, 100, 1.0, D[5], 12.0, "X2",
                                       200.0, 3.0, sector="Industrials", regime="RISK_ON")],
                         [{"id": "s", "blocked_by": None, "theo_shares": 100}],
                         [{"signal_id": "s", "type": "TRIGGERED"}],
                         invested_usd=dict.fromkeys(D, 1_000.0))  # fmt: skip
    rep = full_report(res, {d: 1.0 + i / 100 for i, d in enumerate(D)}, None,
                      dict.fromkeys(D, 1.1), 100_000.0)  # fmt: skip
    assert rep["trades"]["closed_trades"] == 1
    assert rep["trades"]["activation_rate"] == 1.0
    assert rep["trades"]["expectancy_r"] == pytest.approx(2.0)
    assert rep["by_sector"]["Industrials"]["trades"] == 1
    assert rep["eur"]["total_return"] == pytest.approx(rep["usd"]["total_return"])
    assert "beta" in rep["usd"]


# ---------------------------------------------------------------- diagnostics


def test_ranks_and_spearman() -> None:
    assert ranks([3.0, 1.0, 2.0, 2.0]) == [4.0, 1.0, 2.5, 2.5]
    assert spearman([1, 2, 3, 4], [10, 20, 30, 40]) == pytest.approx(1.0)
    assert spearman([1, 2, 3, 4], [4, 3, 2, 1]) == pytest.approx(-1.0)


def test_newey_west_without_lags_is_the_plain_t() -> None:
    xs = [0.1, 0.2, 0.0, 0.3, 0.1]
    n, m = len(xs), sum(xs) / len(xs)
    s = sum((x - m) ** 2 for x in xs) / n
    assert newey_west_t(xs, 0) == pytest.approx(m / math.sqrt(s / n))


def test_diagnose_finds_a_perfect_factor() -> None:
    weeks = [date(2015, 1, 2) + timedelta(days=7 * i) for i in range(60)]
    syms = [f"S{i}" for i in range(30)]
    # symbol i grows at rate i; factor "good" = i, factor "noise" alternates
    tr = {s: {w: (1 + i / 1000) ** k for k, w in enumerate(weeks)} for i, s in enumerate(syms)}
    sections = [(w, {s: {"good": float(i), "noise": float((i * 7) % 5),
                         "quality": float(i), "momentum": float(-i)}
                     for i, s in enumerate(syms)}) for w in weeks]  # fmt: skip
    rep = diagnose(sections, lambda s: tr[s], ["good", "noise"])
    assert rep["ic"]["good"][13]["mean"] == pytest.approx(1.0)
    assert rep["quintiles"]["good"]["monotonic"]
    assert rep["quintiles"]["good"]["q5_minus_q1"] > 0
    assert abs(rep["ic"]["noise"][13]["mean"]) < 0.5
    assert rep["block_corr"]["quality~momentum"] == pytest.approx(-1.0)
    assert 52 in rep["ic"]["good"]
