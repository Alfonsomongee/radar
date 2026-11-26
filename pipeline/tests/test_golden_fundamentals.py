"""Golden tests of the fundamental metrics (ROADMAP Phase 2): 5 companies.

For each company, ``t`` is just after its latest 10-K and before the next 10-Q, so the TTM is
the fiscal year in the 10-K and every input can be checked line by line in that document.

* Inputs: ``fixtures/golden/inputs.yaml``, the figures reported in the 10-K (tag + accession),
  one per canonical field, chosen with the DATA §5.3 preference order.
* Expected values: computed HERE with the STRATEGY §4.2 / DATA §5 formulas written out again,
  without the pipeline's normalizer (no XBRL period logic, no TTM assembly, no Q4 derivation).
* Actual values: the pipeline end to end on the EDGAR facts stored for the company
  (``fixtures/golden/{SYM}_facts.csv.gz``): PointInTime -> build_view -> raw_metrics.

Tolerance ±0.5 pp on ratios (ROADMAP "Hecho cuando"); 1 % relative on multiples; F8 exact.

Cases: AAPL (plain), MSFT (June FY), NVDA (January FY), MCD (negative equity; pretax only
published split domestic/foreign) and BKNG (no cost of revenue reported; net income only as
NetIncomeLossAvailableToCommonStockholdersBasic, read since ADR-0010). MCD exposes a data
gap of DATA §5.3, as does NVDA (short-term investments untagged in its FY2026 10-K; the
FY2025 balance uses the point-in-time value of the last 10-Q): closed by ADR-0008.
"""

from __future__ import annotations

import math
from datetime import date
from pathlib import Path
from typing import Any

import pandas as pd
import pytest
import yaml

from radar.config import load_settings, load_strategy_params
from radar.features.fundamentals import raw_metrics
from radar.normalize.fundamentals_view import build_view
from radar.normalize.xbrl import PointInTime
from radar.strategy.params import StrategyParams

GOLDEN = Path(__file__).parent / "fixtures" / "golden"
INPUTS: dict[str, Any] = yaml.safe_load((GOLDEN / "inputs.yaml").read_text(encoding="utf-8"))
PRICE = 100.0  # fixed operating price: F5-F7 depend only on the share count and the 10-K
PP = 0.005  # ±0.5 pp


@pytest.fixture(scope="module")
def p() -> StrategyParams:
    return load_strategy_params(load_settings().strategy_path)


def _facts(sym: str) -> pd.DataFrame:
    f = pd.read_csv(GOLDEN / f"{sym}_facts.csv.gz")
    for c in ("start", "end", "available_date"):
        f[c] = [None if pd.isna(x) else pd.Timestamp(x).date() for x in f[c]]
    return f


def _pipeline(sym: str, p: StrategyParams) -> dict[str, float | None]:
    t = date.fromisoformat(INPUTS[sym]["as_of"])
    view = build_view(PointInTime(_facts(sym)).as_of(t), t)
    return raw_metrics(p, view, PRICE)


# ------------------------------------------------- expected values, written from the spec


def _v(block: dict[str, Any], key: str) -> float | None:
    x = block.get(key)
    return None if x is None else float(x["value"])


def _debt(b: dict[str, Any]) -> float | None:
    """DATA §5.3 total_debt."""
    ltd = _v(b, "long_term_debt_total")
    stb, cp = _v(b, "short_term_borrowings") or 0.0, _v(b, "commercial_paper") or 0.0
    if ltd is not None:
        return ltd + stb + cp
    nc, dc = _v(b, "long_term_debt_noncurrent"), _v(b, "debt_current")
    if nc is None and dc is None:
        return None
    current = dc if dc is not None else (_v(b, "long_term_debt_current") or 0.0) + stb + cp
    return current + (nc or 0.0)


def _ltd(b: dict[str, Any]) -> float | None:
    nc = _v(b, "long_term_debt_noncurrent")
    if nc is not None:
        return nc
    tot = _v(b, "long_term_debt_total")
    return None if tot is None else tot - (_v(b, "long_term_debt_current") or 0.0)


def _cash(b: dict[str, Any]) -> float | None:
    c = _v(b, "cash_and_equivalents")
    return None if c is None else c + (_v(b, "short_term_investments") or 0.0)


def _ic(b: dict[str, Any]) -> float | None:
    d, e, c = _debt(b), _v(b, "total_equity"), _cash(b)
    return None if d is None or e is None or c is None else d + e - c


def _avg(a: float | None, b: float | None) -> float | None:
    if b is None:
        return None
    return b if a is None else (a + b) / 2


def expected(sym: str, p: StrategyParams) -> dict[str, float | None]:
    c = INPUTS[sym]
    y0, y1, b0, b1, b2 = c["fy0"], c["fy1"], c["bal0"], c["bal1"], c["bal2"]
    rev, cogs, ebit = _v(y0, "revenue"), _v(y0, "cost_of_revenue"), _v(y0, "operating_income")
    pretax, tax, ni = _v(y0, "pretax_income"), _v(y0, "income_tax"), _v(y0, "net_income")
    cfo, capex = _v(y0, "cfo"), _v(y0, "capex")
    ta0, ta1, ta2 = _v(b0, "total_assets"), _v(b1, "total_assets"), _v(b2, "total_assets")
    avg_ta = _avg(ta1, ta0)
    assert rev
    assert ebit is not None
    assert cfo is not None
    assert capex is not None
    assert avg_ta
    out: dict[str, float | None] = {}

    # F1 ROIC (TTM = FY0): NOPAT / average invested capital
    rate = tax / pretax if pretax and pretax > 0 and tax is not None else 0.21
    nopat = ebit * (1 - min(max(rate, 0.0), 0.35))
    ic = _avg(_ic(b1), _ic(b0))
    if ic is None:
        out["roic_ttm"] = None
    elif ic <= 0:
        out["roic_ttm"] = 1.0 if nopat > 0 else -1.0
    else:
        out["roic_ttm"] = min(max(nopat / ic, -1.0), 1.0)

    out["gp_assets"] = None if cogs is None else (rev - cogs) / avg_ta  # F2
    out["om_ttm"] = ebit / rev  # F3
    fcf = cfo - capex  # F4
    out["fcf_assets"] = fcf / avg_ta
    out["cfo_to_ni"] = min(cfo / ni, 3.0) if ni and ni > 0 else None
    out["fcf_margin"] = fcf / rev
    out["F9"] = None if ni is None else (ni - cfo) / avg_ta  # Sloan accruals

    # F10 coverage: interest expense, else interest paid (ADR-0004); ~0 -> cap
    intr = _v(y0, "interest_expense")
    intr = intr if intr is not None else _v(y0, "interest_paid")
    if intr is not None and abs(intr) <= 0.001 * rev:
        out["F10"] = 50.0
    else:
        out["F10"] = None if not intr else min(ebit / intr, 50.0)

    # EV, F5-F7 with the cover-page share count of the 10-K
    cap = PRICE * float(c["cover_shares"]["value"])
    debt, cash = _debt(b0), _cash(b0)
    assert debt is not None
    assert cash is not None
    ev = (
        cap
        + debt
        + (_v(b0, "minority_interest") or 0.0)
        + (_v(b0, "preferred_equity") or 0.0)
        - cash
    )
    out["F5"] = fcf / ev if ev > 0 else None
    out["F6"] = ebit / ev if ev > 0 else None
    parts = [_v(y0, k) for k in ("dividends_paid", "share_repurchases", "share_issuance")]
    out["F7"] = (
        None
        if all(x is None for x in parts)
        else ((parts[0] or 0) + (parts[1] or 0) - (parts[2] or 0)) / cap
    )
    da = _v(y0, "depreciation")
    nd = debt - cash
    out["net_debt_to_ebitda"] = nd if nd <= 0 else (None if da is None else nd / (ebit + da))

    # F8 Piotroski, FY0 vs FY-1 (9 conditions; 7-8 computable -> floor(9 * met / known))
    a0, a1 = avg_ta, _avg(ta2, ta1)
    ni1, cfo1 = _v(y1, "net_income"), _v(y1, "cfo")
    roa0 = None if ni is None else ni / a0
    roa1 = None if ni1 is None or not a1 else ni1 / a1

    def gt(a: float | None, b: float | None) -> bool | None:
        return None if a is None or b is None else a > b

    l0, l1 = _ltd(b0), _ltd(b1)
    c5 = (
        True
        if l0 == 0 and l1 == 0
        else (None if l0 is None or l1 is None or not a1 else l0 / a0 < l1 / a1)
    )

    def cr(b: dict[str, Any]) -> float:
        return (_v(b, "current_assets") or math.nan) / (_v(b, "current_liabilities") or math.nan)

    s0, s1 = _v(b0, "shares_outstanding"), _v(b1, "shares_outstanding")
    rev1, cogs1 = _v(y1, "revenue"), _v(y1, "cost_of_revenue")
    gm0 = None if cogs is None else (rev - cogs) / rev
    gm1 = None if cogs1 is None or not rev1 else (rev1 - cogs1) / rev1
    conds = [gt(roa0, 0.0), gt(cfo, 0.0), gt(roa0, roa1), gt(cfo / a0, roa0), c5,
             gt(cr(b0), cr(b1)), None if s0 is None or s1 is None else s0 <= s1,
             gt(gm0, gm1), gt(rev / a0, None if not rev1 or not a1 else rev1 / a1)]  # fmt: skip
    _ = cfo1
    known = [x for x in conds if x is not None]
    met = sum(1 for x in known if x)
    out["F8"] = (
        None
        if len(known) < 7
        else float(met if len(known) == 9 else math.floor(9 * met / len(known)))
    )
    return out


# ------------------------------------------------- tests

RATIOS = ["roic_ttm", "gp_assets", "om_ttm", "fcf_assets", "fcf_margin", "F9", "F5", "F6", "F7"]
MULTIPLES = ["cfo_to_ni", "F10", "net_debt_to_ebitda"]


@pytest.mark.parametrize("sym", sorted(INPUTS))
def test_golden_metrics_match_the_10k(sym: str, p: StrategyParams) -> None:
    exp, got = expected(sym, p), _pipeline(sym, p)
    for k in RATIOS:
        e, g = exp[k], got[k]
        assert (e is None) == (g is None), f"{sym} {k}: expected {e}, pipeline {g}"
        if e is not None and g is not None:
            assert abs(e - g) <= PP, f"{sym} {k}: expected {e:.4%}, pipeline {g:.4%}"
    for k in MULTIPLES:
        e, g = exp[k], got[k]
        assert (e is None) == (g is None), f"{sym} {k}: expected {e}, pipeline {g}"
        if e is not None and g is not None:
            assert g == pytest.approx(e, rel=0.01, abs=1e-9), f"{sym} {k}"
    assert got["F8"] == exp["F8"], f"{sym} F8: expected {exp['F8']}, pipeline {got['F8']}"


def test_cases_cover_the_required_situations() -> None:
    """ROADMAP: one company with negative equity and one without cost of revenue."""
    assert _v(INPUTS["MCD"]["bal0"], "total_equity") is not None
    assert (_v(INPUTS["MCD"]["bal0"], "total_equity") or 0) < 0
    assert INPUTS["BKNG"]["fy0"]["cost_of_revenue"] is None


def test_known_data_gaps_are_closed(p: StrategyParams) -> None:
    """The DATA §5.3 gaps found by these golden tests, closed by signed ADRs:
    BKNG's net income (ADR-0010), MCD's pretax income split domestic + foreign and NVDA's
    short-term investments (ADR-0008). NVDA's value is the AFS debt maturing within one year
    (20,427 M), the tag ADR-0008 chose; its balance sheet line may be larger."""
    bkng = _pipeline("BKNG", p)
    assert bkng["cfo_to_ni"] == pytest.approx(min(9409 / 5404, 3.0))
    assert bkng["F9"] is not None
    assert _v(INPUTS["MCD"]["fy0"], "pretax_income") == pytest.approx(3291e6 + 7606e6)
    assert _v(INPUTS["NVDA"]["bal0"], "short_term_investments") == pytest.approx(20427e6)
