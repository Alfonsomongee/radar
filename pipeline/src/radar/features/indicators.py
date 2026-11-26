"""Technical indicators (STRATEGY §2.4, F11-F14). Pure numpy functions.

Conventions (match TA-Lib, verified by golden tests):

* outputs have the same length as the input; values before the first computable one
  are NaN;
* ``TR`` needs the previous close, so the first TR is at index 1;
* ``ATR(n)``: seed = mean of the first ``n`` TRs (indices 1..n), first value at index
  ``n``; then Wilder smoothing ``ATR_t = ATR_{t-1} + (TR_t - ATR_{t-1}) / n``;
* ``RSI(n)``: seed = mean gain / mean loss of the first ``n`` changes, first value at
  index ``n``; Wilder smoothing afterwards; avg_loss = 0 and avg_gain > 0 -> 100;
  both 0 -> 50.
"""

from __future__ import annotations

import math
from datetime import date

import numpy as np
import numpy.typing as npt

Arr = npt.NDArray[np.float64]


def _arr(x: npt.ArrayLike) -> Arr:
    return np.asarray(x, dtype=np.float64)


def sma(close: npt.ArrayLike, n: int) -> Arr:
    c = _arr(close)
    out = np.full(c.shape, np.nan)
    if len(c) >= n:
        cs = np.cumsum(np.insert(c, 0, 0.0))
        out[n - 1 :] = (cs[n:] - cs[:-n]) / n
    return out


def true_range(high: npt.ArrayLike, low: npt.ArrayLike, close: npt.ArrayLike) -> Arr:
    h, lo, c = _arr(high), _arr(low), _arr(close)
    out = np.full(c.shape, np.nan)
    if len(c) > 1:
        prev = c[:-1]
        out[1:] = np.maximum.reduce([h[1:] - lo[1:], np.abs(h[1:] - prev), np.abs(lo[1:] - prev)])
    return out


def _wilder(x: Arr, n: int, first: int) -> Arr:
    """Wilder smoothing of ``x`` with the seed = mean of x[first : first + n]."""
    out = np.full(x.shape, np.nan)
    if len(x) < first + n:
        return out
    v = float(np.mean(x[first : first + n]))
    out[first + n - 1] = v
    for i in range(first + n, len(x)):
        v = v + (float(x[i]) - v) / n
        out[i] = v
    return out


def atr(high: npt.ArrayLike, low: npt.ArrayLike, close: npt.ArrayLike, n: int) -> Arr:
    return _wilder(true_range(high, low, close), n, first=1)


def rsi(close: npt.ArrayLike, n: int) -> Arr:
    c = _arr(close)
    out = np.full(c.shape, np.nan)
    if len(c) <= n:
        return out
    d = np.diff(c)
    gain = _wilder(np.insert(np.where(d > 0, d, 0.0), 0, np.nan), n, first=1)
    loss = _wilder(np.insert(np.where(d < 0, -d, 0.0), 0, np.nan), n, first=1)
    for i in range(n, len(c)):
        g, lo = float(gain[i]), float(loss[i])
        if lo == 0.0:
            out[i] = 50.0 if g == 0.0 else 100.0
        else:
            out[i] = 100.0 - 100.0 / (1.0 + g / lo)
    return out


def d50(close: npt.ArrayLike, sma50: Arr, atr14: Arr) -> Arr:
    """D50_s = (C_s - SMA50_s) / ATR14_s, session by session."""
    c = _arr(close)
    with np.errstate(divide="ignore", invalid="ignore"):
        out = (c - sma50) / atr14
    out[~np.isfinite(out)] = np.nan
    return out


def adv(close: npt.ArrayLike, volume: npt.ArrayLike, n: int = 50) -> Arr:
    """ADVn = mean of close x volume over n sessions (USD; operating series)."""
    return sma(_arr(close) * _arr(volume), n)


def momentum(tr_close: npt.ArrayLike, skip: int, lookback: int) -> float | None:
    """F11/F12: P_{t-skip} / P_{t-lookback} - 1 on the TR series (last value = t)."""
    p = _arr(tr_close)
    if len(p) <= lookback:
        return None
    a, b = float(p[-1 - skip]), float(p[-1 - lookback])
    if not (math.isfinite(a) and math.isfinite(b)) or b <= 0:
        return None
    return a / b - 1


def log_regression(
    tr_close: npt.ArrayLike, window: int, annualization: int
) -> tuple[float, float] | None:
    """F13: OLS of ln(P_TR) on k = 1..window. Returns (beta * annualization, R^2)."""
    p = _arr(tr_close)
    if len(p) < window:
        return None
    y = np.log(p[-window:])
    if not np.all(np.isfinite(y)):
        return None
    k = np.arange(1, window + 1, dtype=np.float64)
    kc, yc = k - k.mean(), y - y.mean()
    sxx, syy = float(kc @ kc), float(yc @ yc)
    beta = float(kc @ yc) / sxx
    r2 = 0.0 if syy == 0 else (float(kc @ yc) ** 2) / (sxx * syy)
    return beta * annualization, r2


def ma_state(close: float, sma_fast: float, sma_slow: float, pullback: float) -> float | None:
    """F14: 1 if C > SMA50 > SMA200; 0 if C <= SMA200; otherwise ``pullback`` (0.5).

    "Otherwise" covers C > SMA200 with SMA50 <= SMA200 (STRATEGY) and the pullback in an
    uptrend, C > SMA200 and SMA50 > SMA200 but C <= SMA50 (ADR-0004 §1)."""
    if not all(math.isfinite(x) for x in (close, sma_fast, sma_slow)):
        return None
    if close <= sma_slow:
        return 0.0
    if close > sma_fast > sma_slow:
        return 1.0
    return pullback
    if close <= sma_slow:
        return 0.0
    if close > sma_fast > sma_slow:
        return 1.0
    if sma_fast <= sma_slow:
        return 0.5
    return None


def breadth(closes_last: list[float], sma200_last: list[float]) -> float | None:
    """Breadth200 over members with >= 200 sessions (caller filters): share with C > SMA200."""
    pairs = [
        (c, s) for c, s in zip(closes_last, sma200_last, strict=True)
        if math.isfinite(c) and math.isfinite(s)
    ]  # fmt: skip
    if not pairs:
        return None
    return sum(1 for c, s in pairs if c > s) / len(pairs)


def weekly_bars(
    sessions: list[date],
    open_: npt.ArrayLike,
    high: npt.ArrayLike,
    low: npt.ArrayLike,
    close: npt.ArrayLike,
    volume: npt.ArrayLike,
) -> list[tuple[date, float, float, float, float, float]]:
    """Daily bars -> NYSE weeks (STRATEGY §2.2): O first, H max, L min, C last, V sum.

    A week is the ISO calendar week of the sessions; the bar is dated with its last
    session (normally Friday, or the last session before a holiday)."""
    o, h, lo, c, v = _arr(open_), _arr(high), _arr(low), _arr(close), _arr(volume)
    out: list[tuple[date, float, float, float, float, float]] = []
    i = 0
    n = len(sessions)
    while i < n:
        wk = sessions[i].isocalendar()[:2]
        j = i
        while j + 1 < n and sessions[j + 1].isocalendar()[:2] == wk:
            j += 1
        w = slice(i, j + 1)
        out.append((sessions[j], float(o[i]), float(np.max(h[w])), float(np.min(lo[w])),
                    float(c[j]), float(np.sum(v[w]))))  # fmt: skip
        i = j + 1
    return out
