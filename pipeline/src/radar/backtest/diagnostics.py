"""Factor diagnostics (VALIDATION §4), development period only. Pure.

For every factor, block, FundamentalScore and ConvictionScore:

1. weekly **IC** = Spearman correlation between the score at ``t`` and the total return from
   the close of week ``t`` to the close of week ``t + h``, h in {4, 13, 26, 52} weeks;
2. mean IC, ICIR (mean / std) and a **Newey-West** t-statistic with ``h - 1`` lags (the
   windows overlap);
3. **quintiles**: mean 13-week return of each quintile, averaged over weeks, and whether
   Q1 < ... < Q5;
4. **correlation between blocks** (mean weekly Spearman), to find duplicates.

Diagnosis, not optimisation (STRATEGY §0.3): nothing here changes a weight.
"""

from __future__ import annotations

import itertools
import math
from collections.abc import Callable, Mapping, Sequence
from datetime import date
from typing import Any

HORIZONS = (4, 13, 26, 52)
QUINTILE_H = 13
MIN_NAMES = 20  # weeks with fewer scored names are skipped

CrossSection = Mapping[str, Mapping[str, float | None]]  # symbol -> score -> value


def ranks(xs: Sequence[float]) -> list[float]:
    """Average ranks (1-based), ties share the mean rank."""
    order = sorted(range(len(xs)), key=lambda i: xs[i])
    out = [0.0] * len(xs)
    i = 0
    while i < len(order):
        j = i
        while j + 1 < len(order) and xs[order[j + 1]] == xs[order[i]]:
            j += 1
        r = (i + j) / 2 + 1
        for k in range(i, j + 1):
            out[order[k]] = r
        i = j + 1
    return out


def spearman(a: Sequence[float], b: Sequence[float]) -> float | None:
    n = len(a)
    if n < 3 or n != len(b):
        return None
    ra, rb = ranks(a), ranks(b)
    ma, mb = sum(ra) / n, sum(rb) / n
    cov = sum((x - ma) * (y - mb) for x, y in zip(ra, rb, strict=True))
    va = sum((x - ma) ** 2 for x in ra)
    vb = sum((y - mb) ** 2 for y in rb)
    return cov / math.sqrt(va * vb) if va > 0 and vb > 0 else None


def newey_west_t(xs: Sequence[float], lags: int) -> float | None:
    """t-statistic of the mean of ``xs`` with Newey-West (Bartlett) standard errors."""
    n = len(xs)
    if n < 3:
        return None
    m = sum(xs) / n
    e = [x - m for x in xs]
    s = sum(x * x for x in e) / n
    for k in range(1, min(lags, n - 1) + 1):
        w = 1 - k / (lags + 1)
        s += 2 * w * sum(e[i] * e[i - k] for i in range(k, n)) / n
    return m / math.sqrt(s / n) if s > 0 else None


def forward_returns(tr: Callable[[str], Mapping[date, float]], weeks: Sequence[date], i: int,
                    h: int, symbols: Sequence[str]) -> dict[str, float]:  # fmt: skip
    """Total return of each symbol from the close of ``weeks[i]`` to that of ``weeks[i + h]``."""
    if i + h >= len(weeks):
        return {}
    t0, t1 = weeks[i], weeks[i + h]
    out: dict[str, float] = {}
    for s in symbols:
        c = tr(s)
        a, b = c.get(t0), c.get(t1)
        if a and b:
            out[s] = b / a - 1
    return out


def _pairs(cs: CrossSection, key: str, fwd: Mapping[str, float]) -> tuple[list[float], list[float]]:
    xs, ys = [], []
    for s, row in cs.items():
        v = row.get(key)
        if v is not None and math.isfinite(v) and s in fwd:
            xs.append(float(v))
            ys.append(fwd[s])
    return xs, ys


def diagnose(
    sections: Sequence[tuple[date, CrossSection]],
    tr: Callable[[str], Mapping[date, float]],
    keys: Sequence[str],
    blocks: Sequence[str] = ("quality", "value", "safety", "momentum", "trend"),
) -> dict[str, Any]:
    weeks = [t for t, _ in sections]
    ic: dict[str, dict[int, list[float]]] = {k: {h: [] for h in HORIZONS} for k in keys}
    quint: dict[str, list[list[float]]] = {k: [] for k in keys}
    for i, (_t, cs) in enumerate(sections):
        syms = list(cs)
        for h in HORIZONS:
            fwd = forward_returns(tr, weeks, i, h, syms)
            if not fwd:
                continue
            for k in keys:
                xs, ys = _pairs(cs, k, fwd)
                if len(xs) < MIN_NAMES:
                    continue
                r = spearman(xs, ys)
                if r is not None:
                    ic[k][h].append(r)
                if h == QUINTILE_H:
                    order = sorted(range(len(xs)), key=lambda j: xs[j])
                    n = len(order)
                    q = [[ys[order[j]] for j in range(n) if j * 5 // n == b] for b in range(5)]
                    quint[k].append([sum(x) / len(x) for x in q])
    out: dict[str, Any] = {"weeks": len(weeks), "ic": {}, "quintiles": {}, "block_corr": {}}
    for k in keys:
        row: dict[int, Any] = {}
        for h in HORIZONS:
            xs = ic[k][h]
            if not xs:
                continue
            m = sum(xs) / len(xs)
            sd = math.sqrt(sum((x - m) ** 2 for x in xs) / (len(xs) - 1)) if len(xs) > 1 else None
            row[h] = {"mean": m, "icir": (m / sd) if sd else None,
                      "t_nw": newey_west_t(xs, h - 1), "weeks": len(xs)}  # fmt: skip
        out["ic"][k] = row
        if quint[k]:
            q = [sum(w[b] for w in quint[k]) / len(quint[k]) for b in range(5)]
            mono = all(a < b for a, b in itertools.pairwise(q))
            out["quintiles"][k] = {"q": q, "q5_minus_q1": q[4] - q[0], "monotonic": mono}
    for i, a in enumerate(blocks):
        for b in blocks[i + 1 :]:
            cs_r: list[float] = []
            for _t, cs in sections:
                xa: list[float] = []
                xb: list[float] = []
                for r in cs.values():
                    va, vb = r.get(a), r.get(b)
                    if va is not None and vb is not None:
                        xa.append(float(va))
                        xb.append(float(vb))
                x = spearman(xa, xb) if len(xa) >= MIN_NAMES else None
                if x is not None:
                    cs_r.append(x)
            if cs_r:
                out["block_corr"][f"{a}~{b}"] = sum(cs_r) / len(cs_r)
    return out


def markdown(rep: Mapping[str, Any], title: str) -> str:
    head = "| Puntuación | IC 4 s | IC 13 s (t NW) | IC 26 s | IC 52 s | Q5-Q1 (13 s) | Monótona |"
    lines = [f"# {title}", "", f"Semanas: {rep['weeks']}", "", head,
             "|---|---|---|---|---|---|---|"]  # fmt: skip

    def ic(k: str, h: int) -> str:
        r = rep["ic"].get(k, {}).get(h)
        return "—" if not r else f"{r['mean']:+.3f}"

    for k in rep["ic"]:
        r13 = rep["ic"][k].get(13)
        t13 = f" ({r13['t_nw']:+.1f})" if r13 and r13.get("t_nw") is not None else ""
        q = rep["quintiles"].get(k)
        lines.append(f"| {k} | {ic(k, 4)} | {ic(k, 13)}{t13} | {ic(k, 26)} | {ic(k, 52)} | "
                     f"{'—' if not q else f'{q['q5_minus_q1']:+.2%}'} | "
                     f"{'—' if not q else ('sí' if q['monotonic'] else 'no')} |")  # fmt: skip
    if rep["block_corr"]:
        lines += ["", "| Bloques | Correlación media |", "|---|---|"]
        lines += [f"| {k} | {v:+.2f} |" for k, v in rep["block_corr"].items()]
    return "\n".join(lines) + "\n"
