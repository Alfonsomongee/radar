"""Conviction and fundamental scores, Beneish penalty, ranks (STRATEGY §4.2-4.5). Pure.

Input: raw metrics per symbol (``radar.features.fundamentals.raw_metrics`` plus
``F11, F12, beta, r2, ma_state`` from the price features) and the GICS sector, for the
eligible universe at ``t`` (N1).
"""

from __future__ import annotations

import math
from collections.abc import Mapping
from dataclasses import dataclass

from radar.features.fundamentals import beneish_penalty
from radar.features.normalize import block_z, factor_z, weighted
from radar.strategy.params import StrategyParams

Raw = Mapping[str, Mapping[str, float | None]]
BLOCKS = ("quality", "value", "safety", "momentum", "trend")

# Literature variants of the ablation (ADR-0009 A1-A3, ADR-0017 A5-A8; A4 withdrawn by
# ADR-0017 §3). Each changes one thing of the conviction score; ``None`` is the live strategy.
LITERATURE_VARIANTS = ("A1", "A2", "A3", "A5", "A6", "A7", "A8")
EARNINGS_MOMENTUM = {"A2": "sue", "A5": "abr", "A6": "droe"}  # raw metric added to momentum
EARNINGS_MOMENTUM_WEIGHTS = (0.45, 0.30, 0.25)  # F11, F12, added measure (ADR-0009 A2)


def phi(z: float) -> float:
    return 0.5 * (1.0 + math.erf(z / math.sqrt(2.0)))


@dataclass(frozen=True)
class ScoreRow:
    symbol: str
    z: dict[str, float | None]  # Z_Q, Z_V, Z_S, Z_M, Z_T
    conviction: float | None
    fundamental: float | None
    beneish_penalty: float
    conv_rank: float | None = None
    fund_rank: float | None = None
    mom_rank: float | None = None

    @property
    def label(self) -> str | None:
        return None if self.conv_rank is None else classify(self.conv_rank)


def classify(conv_rank: float) -> str:  # STRATEGY §4.5 (informative)
    if conv_rank >= 90:
        return "Prioritaria"
    if conv_rank >= 80:
        return "Candidata"
    if conv_rank >= 60:
        return "En vigilancia"
    if conv_rank >= 40:
        return "Neutral"
    return "Evitar"


def percent_ranks(values: Mapping[str, float | None]) -> dict[str, float | None]:
    """PR = 100 (r - 1) / (n - 1), ascending rank with averaged ties; N/A excluded."""
    known = sorted((x, k) for k, x in values.items() if x is not None and math.isfinite(x))
    n = len(known)
    out: dict[str, float | None] = dict.fromkeys(values)
    i = 0
    while i < n:
        j = i
        while j + 1 < n and known[j + 1][0] == known[i][0]:
            j += 1
        r = (i + j) / 2 + 1  # average rank, 1-based
        for _, k in known[i : j + 1]:
            out[k] = 100.0 if n == 1 else 100.0 * (r - 1) / (n - 1)
        i = j + 1
    return out


def compute_scores(
    p: StrategyParams, raw: Raw, sectors: Mapping[str, str], literature: str | None = None
) -> list[ScoreRow]:
    """``literature``: one of :data:`LITERATURE_VARIANTS` (backtest ablation only)."""
    if literature is not None and literature not in LITERATURE_VARIANTS:
        raise ValueError(f"variante desconocida: {literature}")
    lit = literature
    syms = sorted(raw)

    def col(name: str) -> dict[str, float | None]:
        return {s: raw[s].get(name) for s in syms}

    def zf(name: str, sign: float = 1.0) -> dict[str, float | None]:
        return factor_z(p, col(name), sectors, sector_shrinkage=True, sign=sign)

    def zu(name: str, sign: float = 1.0) -> dict[str, float | None]:
        return factor_z(p, col(name), sectors, sector_shrinkage=False, sign=sign)

    f = p.factors
    b = p.blocks
    z_roic_t, z_roic_5 = zf("roic_ttm"), zf("roic_5y_mean")
    z_gpa, z_dgpa = zf("gp_assets"), zf("delta_gp_assets")
    z_om, z_omsd = zf("om_ttm"), zf("om_std_5y", sign=-1.0)
    z_fa, z_cn, z_fm = zf("fcf_assets"), zf("cfo_to_ni"), zf("fcf_margin")
    z5, z6, z7 = zf("F5"), zf("F6"), zf("F7")
    z8, z9, z10 = zf("F8"), zf("F9", sign=-1.0), zf("F10")
    z11, z12 = zu("resid_mom" if lit == "A1" else "F11"), zu("F12")  # A1: residual momentum
    zb, zma = zu("beta"), zu("ma_state")
    zr2 = zu("id", sign=-1.0) if lit == "A8" else zu("r2")  # A8: continuity (low ID) for R^2
    z_em = zu(EARNINGS_MOMENTUM[lit]) if lit in EARNINGS_MOMENTUM else None  # A2, A5, A6
    z_cop = zf("cop_assets") if lit == "A3" else None  # A3: replaces GPScore

    raw_blocks: dict[str, dict[str, float | None]] = {k: {} for k in BLOCKS}
    for s in syms:
        roic_s = weighted(p, [(f.F1.weights.roic_ttm, z_roic_t[s]),
                              (f.F1.weights.roic_5y_mean, z_roic_5[s])])  # fmt: skip
        gp_s = weighted(p, [(f.F2.weights.gp_assets, z_gpa[s]),
                            (f.F2.weights.delta_gp_assets, z_dgpa[s])])  # fmt: skip
        mg_s = weighted(p, [(f.F3.weights.om_ttm, z_om[s]),
                            (f.F3.weights.neg_om_std_5y, z_omsd[s])])  # fmt: skip
        fcf_s = weighted(p, [(f.F4.weights.fcf_assets, z_fa[s]), (f.F4.weights.cfo_to_ni, z_cn[s]),
                             (f.F4.weights.fcf_margin, z_fm[s])])  # fmt: skip
        q = b.quality
        if z_cop is not None:  # rule: A3
            gp_s = z_cop[s]
        q_parts = [(q.F1, roic_s), (q.F2, gp_s), (q.F3, mg_s), (q.F4, fcf_s)]
        if lit == "A7":  # rule: A7 (ADR-0017): MarginScore out, the rest rescaled
            kept = q.F1 + q.F2 + q.F4
            q_parts = [(q.F1 / kept, roic_s), (q.F2 / kept, gp_s), (q.F4 / kept, fcf_s)]
        raw_blocks["quality"][s] = weighted(p, q_parts)
        raw_blocks["value"][s] = weighted(
            p, [(b.value.F5, z5[s]), (b.value.F6, z6[s]), (b.value.F7, z7[s])]
        )
        sf = b.safety
        s_parts = [(sf.F8, z8[s]), (sf.F9, z9[s]), (sf.F10, z10[s])]
        if lit == "A3":  # rule: A3 (ADR-0009): F9 out, its weight split equally F8/F10
            s_parts = [(sf.F8 + sf.F9 / 2, z8[s]), (sf.F10 + sf.F9 / 2, z10[s])]
        raw_blocks["safety"][s] = weighted(p, s_parts)
        m_parts = [(b.momentum.F11, z11[s]), (b.momentum.F12, z12[s])]
        if z_em is not None:  # rule: A2, A5, A6
            w11, w12, wem = EARNINGS_MOMENTUM_WEIGHTS
            m_parts = [(w11, z11[s]), (w12, z12[s]), (wem, z_em[s])]
        raw_blocks["momentum"][s] = weighted(p, m_parts)
        raw_blocks["trend"][s] = weighted(
            p, [(b.trend.beta, zb[s]), (b.trend.r2, zr2[s]), (b.trend.ma_state, zma[s])]
        )
    zblk = {k: block_z(p, v) for k, v in raw_blocks.items()}

    cw, fw = p.scores.conviction_weights, p.scores.fundamental_weights
    rows: list[ScoreRow] = []
    for s in syms:
        z = {k: zblk[k][s] for k in BLOCKS}
        pen = beneish_penalty(p, raw[s].get("beneish_m"))
        conv: float | None = None
        if all(z[k] is not None for k in BLOCKS):
            base = sum(getattr(cw, k) * phi(z[k] or 0.0) for k in BLOCKS)
            conv = min(max(100.0 * base + pen, 0.0), 100.0)
        fund: float | None = None
        fund_blocks = ("quality", "value", "safety")
        if all(z[k] is not None for k in fund_blocks):
            tot = sum(getattr(fw, k) for k in fund_blocks)
            fund = 100.0 * sum(getattr(fw, k) * phi(z[k] or 0.0) for k in fund_blocks) / tot
        rows.append(ScoreRow(s, z, conv, fund, pen))
    cr = percent_ranks({r.symbol: r.conviction for r in rows})
    fr = percent_ranks({r.symbol: r.fundamental for r in rows})
    mr = percent_ranks({r.symbol: r.z["momentum"] for r in rows})
    return [
        ScoreRow(
            r.symbol,
            r.z,
            r.conviction,
            r.fundamental,
            r.beneish_penalty,
            cr[r.symbol],
            fr[r.symbol],
            mr[r.symbol],
        )
        for r in rows
    ]
