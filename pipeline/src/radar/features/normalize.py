"""Cross-sectional normalisation N1-N8 (STRATEGY §4.1). Pure functions.

Values are dicts ``symbol -> float | None``; ``None`` is N/A and never enters a
statistic. Percentiles use linear interpolation (numpy default).
"""

from __future__ import annotations

import math
import statistics
from collections.abc import Mapping, Sequence

from radar.strategy.params import StrategyParams

Values = Mapping[str, float | None]


def _ok(x: float | None) -> bool:
    return x is not None and math.isfinite(x)


def percentile(xs: Sequence[float], q: float) -> float:
    s = sorted(xs)
    pos = (len(s) - 1) * q / 100
    lo = math.floor(pos)
    hi = min(lo + 1, len(s) - 1)
    return s[lo] + (s[hi] - s[lo]) * (pos - lo)


def orient(v: Values, sign: float) -> dict[str, float | None]:  # rule: N2
    return {k: (x * sign if x is not None and _ok(x) else None) for k, x in v.items()}


def winsorize(p: StrategyParams, v: Values) -> dict[str, float | None]:  # rule: N3
    xs = [x for x in v.values() if x is not None and _ok(x)]
    if not xs:
        return dict(v)
    lo_q, hi_q = p.normalization.N3_winsor_percentiles
    lo, hi = percentile(xs, lo_q), percentile(xs, hi_q)
    return {k: (min(max(x, lo), hi) if x is not None and _ok(x) else None) for k, x in v.items()}


def robust_z(p: StrategyParams, v: Values) -> dict[str, float | None]:  # rule: N4
    xs = [x for x in v.values() if x is not None and _ok(x)]
    if not xs:
        return dict.fromkeys(v)
    med = statistics.median(xs)
    mad = statistics.median([abs(x - med) for x in xs])
    scale = p.normalization.N4_mad_scale * mad
    if scale == 0:
        # MAD = 0: population standard deviation around the median (YAML N4_fallback)
        scale = math.sqrt(sum((x - med) ** 2 for x in xs) / len(xs))
    out: dict[str, float | None] = {}
    for k, x in v.items():
        if x is None or not _ok(x):
            out[k] = None
        else:
            out[k] = 0.0 if scale == 0 else (x - med) / scale
    return out


def clip(p: StrategyParams, v: Values) -> dict[str, float | None]:  # rule: N6
    c = p.normalization.N6_clip
    return {k: (min(max(x, -c), c) if x is not None else None) for k, x in v.items()}


def factor_z(
    p: StrategyParams,
    v: Values,
    sectors: Mapping[str, str],
    *,
    sector_shrinkage: bool,
    sign: float = 1.0,
) -> dict[str, float | None]:
    """N2 -> N3 -> N4 (universe, and sector with shrinkage for fundamentals) -> N6."""
    w = winsorize(p, orient(v, sign))
    zu = robust_z(p, w)
    if not sector_shrinkage:  # rule: N5 (F11-F14: universe only)
        return clip(p, zu)
    k = p.normalization.N5_shrinkage_k
    by_sector: dict[str, dict[str, float | None]] = {}
    for sym, x in w.items():
        by_sector.setdefault(sectors.get(sym, ""), {})[sym] = x
    out: dict[str, float | None] = {}
    for members in by_sector.values():
        zs = robust_z(p, members)
        n_s = sum(1 for x in members.values() if x is not None)
        wt = n_s / (n_s + k)
        for sym in members:
            a, b = zs[sym], zu[sym]
            out[sym] = None if a is None or b is None else wt * a + (1 - wt) * b  # rule: N5
    return clip(p, out)


def weighted(
    p: StrategyParams, parts: Sequence[tuple[float, float | None]]
) -> float | None:  # rule: N8
    """Weighted sum with weight renormalisation if >= N8 of the weight is available."""
    total = sum(w for w, _ in parts)
    avail = [(w, x) for w, x in parts if x is not None and _ok(x)]
    got = sum(w for w, _ in avail)
    if total <= 0 or got / total < p.normalization.N8_min_available_weight - 1e-12:
        return None
    return sum(w * x for w, x in avail) * total / got


def block_z(p: StrategyParams, raw: Values) -> dict[str, float | None]:  # rule: N7
    """Blocks are re-standardised with N4 (no winsorisation) and clipped to N6."""
    return clip(p, robust_z(p, raw))
