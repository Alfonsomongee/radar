"""Layer 1 - eligibility G1-G7 (STRATEGY §3). Pure functions, detail per rule.

A rule whose inputs are N/A is not met (all rules are mandatory and nothing is
imputed); the detail says ``"N/A"`` so the web and ``dq`` can tell data gaps from
genuine failures.
"""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field

from radar.strategy.params import StrategyParams

GICS_SECTOR_CODES: dict[str, int] = {
    "Energy": 10,
    "Materials": 15,
    "Industrials": 20,
    "Consumer Discretionary": 25,
    "Consumer Staples": 30,
    "Health Care": 35,
    "Financials": 40,
    "Information Technology": 45,
    "Communication Services": 50,
    "Utilities": 55,
    "Real Estate": 60,
}


@dataclass(frozen=True)
class EligibilityInput:
    symbol: str
    gics_sector: str | None
    is_member: bool
    is_primary_class: bool
    history_sessions: int
    adv50: float | None
    fiscal_years: int
    days_since_last_filing: int | None
    dq_flags: tuple[str, ...] = ()
    metrics: Mapping[str, float | None] = field(default_factory=lambda: dict[str, float | None]())


@dataclass(frozen=True)
class RuleResult:
    passed: bool
    detail: str


@dataclass(frozen=True)
class EligibilityResult:
    symbol: str
    rules: dict[str, RuleResult]

    @property
    def eligible(self) -> bool:
        return all(r.passed for r in self.rules.values())


def _na(x: float | None) -> bool:
    return x is None or (isinstance(x, float) and math.isnan(x))


def g1(p: StrategyParams, c: EligibilityInput) -> RuleResult:  # rule: G1
    g = p.universe.G1
    code = GICS_SECTOR_CODES.get(c.gics_sector or "")
    checks = {
        "member": c.is_member,
        "sector": code is not None and code not in p.universe.excluded_gics_sectors,
        "primary_class": c.is_primary_class,
        "history": c.history_sessions >= g.min_history_sessions,
        "adv50": c.adv50 is not None and c.adv50 >= g.min_adv50_usd,
    }
    failed = [k for k, ok in checks.items() if not ok]
    return RuleResult(not failed, "ok" if not failed else "fails: " + ",".join(failed))


def g2(p: StrategyParams, c: EligibilityInput) -> RuleResult:  # rule: G2
    g = p.universe.G2
    if c.days_since_last_filing is None:
        return RuleResult(False, "N/A: no filing")
    checks = {
        "fiscal_years": c.fiscal_years >= g.min_fiscal_years,
        "recent_filing": c.days_since_last_filing <= g.max_days_since_last_filing,
        "dq": not c.dq_flags,
    }
    failed = [k for k, ok in checks.items() if not ok]
    return RuleResult(not failed, "ok" if not failed else "fails: " + ",".join(failed))


def g3(p: StrategyParams, c: EligibilityInput) -> RuleResult:  # rule: G3
    ebit, cfo = c.metrics.get("ebit_ttm"), c.metrics.get("cfo_ttm")
    if ebit is None or cfo is None or _na(ebit) or _na(cfo):
        return RuleResult(False, "N/A")
    ok = ebit > p.universe.G3.ebit_ttm_gt and cfo > p.universe.G3.cfo_ttm_gt
    return RuleResult(ok, f"ebit={ebit:.4g} cfo={cfo:.4g}")


def g4(p: StrategyParams, c: EligibilityInput) -> RuleResult:  # rule: G4
    g = p.universe.G4
    nd, cov = c.metrics.get("net_debt_to_ebitda"), c.metrics.get("F10")
    if nd is None or _na(nd):
        return RuleResult(False, f"N/A: net_debt/ebitda={nd} coverage={cov}")
    lev_ok = nd <= 0 or nd <= g.max_net_debt_to_ebitda  # nd <= 0 is net cash (passes)
    if cov is None or _na(cov):
        # ADR-0004 §3: no interest expense nor interest paid reported and low leverage
        # -> the coverage condition is deemed met; otherwise N/A and G4 fails
        if (
            c.metrics.get("interest_reported") == 0.0
            and nd <= g.no_interest_data_max_net_debt_to_ebitda
        ):
            return RuleResult(lev_ok, f"net_debt/ebitda={nd:.3g} coverage=no interest data")
        return RuleResult(False, f"N/A: net_debt/ebitda={nd} coverage={cov}")
    # F10 is already 50 when interest ~ 0 (passes)
    ok = lev_ok and cov >= g.min_interest_coverage
    return RuleResult(ok, f"net_debt/ebitda={nd:.3g} coverage={cov:.3g}")


def g5(p: StrategyParams, c: EligibilityInput) -> RuleResult:  # rule: G5
    f = c.metrics.get("F8")
    if f is None or _na(f):
        return RuleResult(False, "N/A")
    return RuleResult(f >= p.universe.G5.min_piotroski, f"piotroski={f:g}")


def g6(p: StrategyParams, c: EligibilityInput) -> RuleResult:  # rule: G6
    g = c.metrics.get("diluted_shares_cagr_3y")
    if g is None or _na(g):
        return RuleResult(False, "N/A")
    return RuleResult(g <= p.universe.G6.max_diluted_shares_cagr_3y, f"cagr={g:.4f}")


def percentile_linear(values: Sequence[float], q: float) -> float:
    """Percentile with linear interpolation (numpy's default), q in [0, 100]."""
    xs = sorted(values)
    if not xs:
        raise ValueError("empty")
    pos = (len(xs) - 1) * q / 100
    lo = math.floor(pos)
    hi = min(lo + 1, len(xs) - 1)
    return xs[lo] + (xs[hi] - xs[lo]) * (pos - lo)


def evaluate(p: StrategyParams, companies: Sequence[EligibilityInput]) -> list[EligibilityResult]:
    """G1-G7 for the whole cross-section (G7 needs the sector P90 of accruals over the
    companies that pass G1-G2)."""
    base = {c.symbol: (g1(p, c), g2(p, c)) for c in companies}
    by_sector: dict[str, list[float]] = {}
    for c in companies:
        r1, r2 = base[c.symbol]
        acc = c.metrics.get("F9")
        if r1.passed and r2.passed and acc is not None and not _na(acc) and c.gics_sector:
            by_sector.setdefault(c.gics_sector, []).append(acc)
    p90 = {
        s: percentile_linear(v, p.universe.G7.accruals_sector_percentile)
        for s, v in by_sector.items()
    }
    out: list[EligibilityResult] = []
    for c in companies:
        r1, r2 = base[c.symbol]
        m, acc = c.metrics.get("beneish_m"), c.metrics.get("F9")
        thr = p90.get(c.gics_sector or "")
        if m is None or _na(m):
            r7 = RuleResult(True, "beneish N/A")
        elif acc is None or _na(acc) or thr is None:
            # one alarm cannot be confirmed by the second: the exclusion needs both
            r7 = RuleResult(True, f"M={m:.2f}, accruals or sector P90 N/A")
        else:
            both = m >= p.universe.G7.beneish_alert and acc > thr
            r7 = RuleResult(not both, f"M={m:.2f} accruals={acc:.4f} p90={thr:.4f}")
        rules = {
            "G1": r1,
            "G2": r2,
            "G3": g3(p, c),
            "G4": g4(p, c),
            "G5": g5(p, c),
            "G6": g6(p, c),
            "G7": r7,
        }
        out.append(EligibilityResult(c.symbol, rules))
    return out
