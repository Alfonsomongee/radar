import math
import random
from datetime import date

from radar.backtest.stats import (
    deflated_sharpe,
    expected_max_sharpe,
    moments,
    pbo,
    probabilistic_sharpe,
)
from radar.backtest.trials import params_hash, selection_report, trial_row


def test_psr_is_one_half_at_the_benchmark_and_grows_with_length():
    assert probabilistic_sharpe(0.1, 100, 0.0, 3.0, 0.1) == 0.5
    short = probabilistic_sharpe(0.1, 50, 0.0, 3.0)
    long = probabilistic_sharpe(0.1, 500, 0.0, 3.0)
    assert 0.5 < short < long < 1


def test_psr_penalises_negative_skew_and_fat_tails():
    base = probabilistic_sharpe(0.1, 200, 0.0, 3.0)
    assert probabilistic_sharpe(0.1, 200, -1.0, 3.0) < base
    assert probabilistic_sharpe(0.1, 200, 0.0, 10.0) < base


def test_expected_max_sharpe_grows_with_trials():
    # False Strategy Theorem, unit variance. By hand for 1,000 trials:
    # 0.4228 * invPhi(0.999) + 0.5772 * invPhi(1 - 1/(1000 e)) = 1.3065 + 1.9490.
    assert expected_max_sharpe(1, 1.0) == 0.0
    assert math.isclose(expected_max_sharpe(10, 1.0), 1.5745, abs_tol=1e-3)
    assert math.isclose(expected_max_sharpe(1000, 1.0), 3.2555, abs_tol=1e-3)


def test_deflated_sharpe_falls_with_more_trials():
    rng = random.Random(7)
    r = [0.003 + rng.gauss(0, 0.02) for _ in range(520)]
    one = deflated_sharpe(r, [])
    many = deflated_sharpe(r, [rng.gauss(0, 0.05) for _ in range(50)])
    assert one is not None
    assert many is not None
    assert one.sr0 == 0.0
    assert math.isclose(one.dsr, one.psr0)
    assert many.sr0 > 0
    assert many.dsr < one.dsr
    assert (many.trials, many.periods) == (50, 520)


def test_moments_of_a_symmetric_sample():
    mo = moments([-1.0, 0.0, 1.0] * 10)
    assert mo is not None
    assert math.isclose(mo.skew, 0.0, abs_tol=1e-12)
    assert moments([1.0, 1.0, 1.0]) is None


def test_pbo_is_high_for_noise_and_low_for_a_real_edge():
    rng = random.Random(1)
    noise = [[rng.gauss(0, 0.02) for _ in range(20)] for _ in range(320)]
    p_noise = pbo(noise, 8)
    assert p_noise is not None
    assert p_noise.splits == 70  # C(8, 4)
    assert 0.3 < p_noise.pbo < 0.8
    edge = [[rng.gauss(0.01 if j == 0 else 0.0, 0.02) for j in range(20)] for _ in range(320)]
    p_edge = pbo(edge, 8)
    assert p_edge is not None
    assert p_edge.pbo < 0.1
    assert pbo(noise, 7) is None
    assert pbo([[0.0]] * 40, 8) is None


def test_trial_rows_hash_and_selection_report():
    assert params_hash({"a": 1, "b": 2}) == params_hash({"b": 2, "a": 1})
    rng = random.Random(3)
    span = {"model": "M6", "period": "development", "start": date(2012, 1, 6)}
    rows = [
        trial_row(
            **span,
            end=date(2019, 12, 27),
            params={"k": k},
            code_sha="abc",
            weekly_returns=[rng.gauss(0.002 * (k == 0), 0.02) for _ in range(200)],
        )
        for k in range(6)
    ]
    rows.append(
        trial_row(
            **span,
            end=date(2019, 12, 27),
            params={"k": 99},
            code_sha="abc",
            weekly_returns=None,
            status="failed",
            error="boom",
        )
    )
    dsr, p = selection_report(rows, params_hash({"k": 0}))
    assert dsr is not None
    assert dsr.trials == 6
    assert p is not None
    assert 0 <= p.pbo <= 1
    assert selection_report(rows, "missing") == (None, None)
