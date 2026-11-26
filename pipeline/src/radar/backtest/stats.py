"""Selection-bias statistics for the backtest report (VALIDATION §6-§7, criterion A5). Pure.

* :func:`probabilistic_sharpe`: probability that the true Sharpe exceeds a benchmark, given the
  sample length, skewness and kurtosis of the returns (Bailey & López de Prado, 2012).
* :func:`expected_max_sharpe`: the Sharpe the best of ``n`` unskilled trials would show by luck,
  from the variance of the trial Sharpes (False Strategy Theorem).
* :func:`deflated_sharpe`: PSR against that expected maximum (Bailey & López de Prado, 2014).
* :func:`pbo`: probability of backtest overfitting by combinatorially symmetric
  cross-validation, CSCV (Bailey, Borwein, López de Prado & Zhu, 2017).

Sharpe ratios here are per period (not annualised): the formulas use the number of periods.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass
from itertools import combinations
from statistics import NormalDist

EULER_GAMMA = 0.5772156649015329
_N = NormalDist()


@dataclass(frozen=True)
class Moments:
    n: int
    mean: float
    sd: float
    skew: float
    kurt: float  # non-excess: 3 for a normal distribution


def moments(r: Sequence[float]) -> Moments | None:
    n = len(r)
    if n < 3:
        return None
    m = sum(r) / n
    d2 = sum((x - m) ** 2 for x in r) / n
    if d2 <= 0:
        return None
    d3 = sum((x - m) ** 3 for x in r) / n
    d4 = sum((x - m) ** 4 for x in r) / n
    sd = math.sqrt(sum((x - m) ** 2 for x in r) / (n - 1))
    return Moments(n=n, mean=m, sd=sd, skew=d3 / d2**1.5, kurt=d4 / d2**2)


def sharpe(r: Sequence[float]) -> float | None:
    mo = moments(r)
    return None if mo is None else mo.mean / mo.sd


def probabilistic_sharpe(
    sr: float, n: int, skew: float, kurt: float, sr_star: float = 0.0
) -> float:
    """PSR(SR*) = Phi((SR - SR*) sqrt(n - 1) / sqrt(1 - skew SR + (kurt - 1)/4 SR^2))."""
    den = 1 - skew * sr + (kurt - 1) / 4 * sr**2
    if n < 2 or den <= 0:
        return math.nan
    return _N.cdf((sr - sr_star) * math.sqrt(n - 1) / math.sqrt(den))


def expected_max_sharpe(n_trials: int, var_sr: float) -> float:
    """E[max SR] of ``n_trials`` independent zero-skill trials with Sharpe variance ``var_sr``."""
    if n_trials <= 1 or var_sr <= 0:
        return 0.0
    a = _N.inv_cdf(1 - 1 / n_trials)
    b = _N.inv_cdf(1 - 1 / (n_trials * math.e))
    return math.sqrt(var_sr) * ((1 - EULER_GAMMA) * a + EULER_GAMMA * b)


@dataclass(frozen=True)
class Deflated:
    sharpe: float  # per period
    sr0: float  # expected maximum Sharpe by luck, per period
    dsr: float  # probability that the true Sharpe is above sr0
    psr0: float  # probability that it is above 0 (no deflation)
    trials: int
    periods: int


def deflated_sharpe(returns: Sequence[float], trial_sharpes: Sequence[float]) -> Deflated | None:
    """DSR of the selected strategy's ``returns`` given the Sharpe of **every** trial run
    (including the selected one), all per period. Fewer than two trials: no deflation."""
    mo = moments(returns)
    if mo is None:
        return None
    sr = mo.mean / mo.sd
    k = len(trial_sharpes)
    if k >= 2:
        mu = sum(trial_sharpes) / k
        var = sum((s - mu) ** 2 for s in trial_sharpes) / (k - 1)
    else:
        var = 0.0
    sr0 = expected_max_sharpe(k, var)
    return Deflated(
        sharpe=sr,
        sr0=sr0,
        dsr=probabilistic_sharpe(sr, mo.n, mo.skew, mo.kurt, sr0),
        psr0=probabilistic_sharpe(sr, mo.n, mo.skew, mo.kurt, 0.0),
        trials=max(k, 1),
        periods=mo.n,
    )


@dataclass(frozen=True)
class Pbo:
    pbo: float  # share of splits where the in-sample winner ranks below the out-of-sample median
    splits: int
    logits: tuple[float, ...]
    degradation: float  # mean (OOS Sharpe of the IS winner - its IS Sharpe)


def pbo(matrix: Sequence[Sequence[float]], blocks: int = 16) -> Pbo | None:
    """CSCV over a T x N matrix (rows = periods, columns = trials). The rows are cut into
    ``blocks`` contiguous blocks (even); every half of them is in-sample once and the rest is
    out-of-sample. Needs ≥ 2 trials and ≥ 2 periods per block."""
    t = len(matrix)
    n = len(matrix[0]) if t else 0
    if n < 2 or blocks < 2 or blocks % 2 or t < 2 * blocks:
        return None
    size = t // blocks
    parts = [list(range(i * size, (i + 1) * size if i < blocks - 1 else t)) for i in range(blocks)]

    def sharpes(rows: list[int]) -> list[float]:
        out: list[float] = []
        for j in range(n):
            s = sharpe([matrix[i][j] for i in rows])
            out.append(-math.inf if s is None else s)
        return out

    logits: list[float] = []
    degr: list[float] = []
    for chosen in combinations(range(blocks), blocks // 2):
        ins = [i for b in chosen for i in parts[b]]
        outs = [i for b in range(blocks) if b not in chosen for i in parts[b]]
        s_in = sharpes(ins)
        s_out = sharpes(outs)
        best = max(range(n), key=lambda j: s_in[j])
        rank = 1 + sum(1 for j in range(n) if s_out[j] < s_out[best])  # 1 = worst OOS
        w = rank / (n + 1)
        logits.append(math.log(w / (1 - w)))
        if math.isfinite(s_out[best]) and math.isfinite(s_in[best]):
            degr.append(s_out[best] - s_in[best])
    return Pbo(
        pbo=sum(1 for x in logits if x <= 0) / len(logits),
        splits=len(logits),
        logits=tuple(logits),
        degradation=sum(degr) / len(degr) if degr else math.nan,
    )
