"""XBRL ``companyfacts`` -> canonical point-in-time fundamentals (DATA §4-5, STRATEGY §2.3).

Pure functions. Pipeline:

1. :func:`facts_frame` flattens ``companyfacts`` (only 10-K/10-Q and amendments) and
   attaches ``accepted_at`` from the filing index by accession number (DATA §4.1;
   fallback: the ``filed`` date at 00:00 ET, which is later than any real acceptance
   time on that day for availability purposes because only the date is compared).
2. :class:`PointInTime` keeps every version of every (tag, period). ``as_of(t)`` keeps
   the versions accepted on an ET date strictly before ``t`` (usable from the next
   session) and, per (tag, period), the most recent of them: the first report until a
   restatement is accepted, the restatement afterwards (DATA §4.2).
3. Canonical fields pick the first tag of the preference list (DATA §5.3) that has a
   value for the period; the tag used is reported. Two entries are built from other tags
   (ADR-0010 §2): ``GOODS_SERVICES`` (goods + services revenue) and ``ProfitLoss`` only
   for periods without a non-zero noncontrolling interest.
4. Quarterly flows come from 3-month facts or, when missing, by difference of
   year-to-date facts that share the fiscal-year start (cash-flow statements are YTD
   only; Q4 = FY - 9M) (DATA §5.2). The tags of a field are merged per period before
   the differences, so a tag change in mid-year does not lose the quarter (ADR-0010 §1).
   The earlier piece of a difference is taken in its latest version accepted no later
   than the later piece (ADR-0011): an original YTD is not netted against a restated one.
   Facts with other durations are ignored.
"""

from __future__ import annotations

import bisect
import itertools
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import pandas as pd

ET = ZoneInfo("America/New_York")
FORMS = {"10-K", "10-Q", "10-K/A", "10-Q/A", "10-KT", "10-KT/A"}

# ADR-0010 §2: entries of the preference lists built from other tags, period by period.
GOODS_SERVICES = "SalesRevenueGoodsNet+SalesRevenueServicesNet"
GOODS_SERVICES_PARTS = ("SalesRevenueGoodsNet", "SalesRevenueServicesNet")
PROFIT_LOSS = "ProfitLoss"  # includes noncontrolling interest: used only when it is 0
NCI_NET_INCOME = "NetIncomeLossAttributableToNoncontrollingInterest"
# ADR-0008 §1: pretax income published only split domestic / foreign (MCD); both required.
PRETAX_SPLIT = (
    "IncomeLossFromContinuingOperationsBeforeIncomeTaxesDomestic"
    "+IncomeLossFromContinuingOperationsBeforeIncomeTaxesForeign"
)
PRETAX_SPLIT_PARTS = (
    "IncomeLossFromContinuingOperationsBeforeIncomeTaxesDomestic",
    "IncomeLossFromContinuingOperationsBeforeIncomeTaxesForeign",
)
# Composite entries: name -> (parts, every part required for the period).
COMPOSITES: dict[str, tuple[tuple[str, ...], bool]] = {
    GOODS_SERVICES: (GOODS_SERVICES_PARTS, False),
    PRETAX_SPLIT: (PRETAX_SPLIT_PARTS, True),
}
# ADR-0014: substitute for shares outstanding when the cover page reports them per class.
BASIC_SHARES = "WeightedAverageNumberOfSharesOutstandingBasic"
QUARTER_DAYS = (80, 100)  # duration of a reported fiscal quarter
SOURCE_ONLY_TAGS = (
    *GOODS_SERVICES_PARTS,
    *PRETAX_SPLIT_PARTS,
    NCI_NET_INCOME,
    BASIC_SHARES,
)  # downloaded, not listed

# DATA §5.3. Composite fields (total_debt, long_term_debt fallback) are built in
# radar.features from these components.
FLOW_TAGS: dict[str, list[str]] = {
    "revenue": [
        "RevenueFromContractWithCustomerExcludingAssessedTax",
        "Revenues",
        "SalesRevenueNet",
        "RevenueFromContractWithCustomerIncludingAssessedTax",
        GOODS_SERVICES,  # ADR-0010 §2 (pre-ASC 606)
        "RegulatedAndUnregulatedOperatingRevenue",  # utilities
        "ElectricUtilityRevenue",
        "RevenuesNetOfInterestExpense",  # financials
    ],
    "cost_of_revenue": [
        "CostOfRevenue",
        "CostOfGoodsAndServicesSold",
        "CostOfGoodsSold",
        "CostOfServices",
    ],
    "sga_expense": ["SellingGeneralAndAdministrativeExpense"],
    "operating_income": ["OperatingIncomeLoss"],
    # EBIT cascade, step (b): revenue - total costs (ADR-0005 §1)
    "costs_and_expenses": ["CostsAndExpenses", "OperatingCostsAndExpenses"],
    "interest_expense": [
        "InterestExpense",
        "InterestExpenseNonoperating",
        "InterestExpenseDebt",
        "InterestAndDebtExpense",
        "InterestExpenseOperating",
    ],
    # Cash-flow fallback for G4/F10 when no interest expense is reported (ADR-0004 §3)
    "interest_paid": ["InterestPaidNet", "InterestPaid"],
    "pretax_income": [
        "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
        "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments",
        PRETAX_SPLIT,  # ADR-0008 §1
    ],
    "income_tax": ["IncomeTaxExpenseBenefit"],
    "net_income": [
        "NetIncomeLoss",
        "NetIncomeLossAvailableToCommonStockholdersBasic",  # ADR-0010 §2 (BKNG)
        PROFIT_LOSS,  # only without noncontrolling interest (ADR-0010 §2)
    ],
    "income_continuing_ops": ["IncomeLossFromContinuingOperations", "NetIncomeLoss"],
    "depreciation": [
        "DepreciationDepletionAndAmortization",
        "DepreciationAndAmortization",
        "DepreciationAmortizationAndAccretionNet",
        "Depreciation",
    ],
    "cfo": [
        "NetCashProvidedByUsedInOperatingActivities",
        "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations",
    ],
    "capex": ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"],
    "dividends_paid": ["PaymentsOfDividendsCommonStock", "PaymentsOfDividends"],
    "share_repurchases": ["PaymentsForRepurchaseOfCommonStock"],
    "share_issuance": ["ProceedsFromIssuanceOfCommonStock", "ProceedsFromStockOptionsExercised"],
    "diluted_shares": ["WeightedAverageNumberOfDilutedSharesOutstanding"],
    # ADR-0017 (variant A3 of the ablation only): R&D added back to operating profit
    "research_development": [
        "ResearchAndDevelopmentExpense",
        "ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost",
    ],
}
INSTANT_TAGS: dict[str, list[str]] = {
    "cash_and_equivalents": [
        "CashAndCashEquivalentsAtCarryingValue",
        "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
    ],
    "short_term_investments": [
        "ShortTermInvestments",
        "MarketableSecuritiesCurrent",
        "AvailableForSaleSecuritiesDebtSecuritiesCurrent",
        "AvailableForSaleSecuritiesDebtMaturitiesWithinOneYearFairValue",  # ADR-0008 §1
    ],
    "receivables": ["AccountsReceivableNetCurrent", "ReceivablesNetCurrent"],
    "current_assets": ["AssetsCurrent"],
    "ppe_net": [
        "PropertyPlantAndEquipmentNet",
        "PropertyPlantAndEquipmentAndFinanceLeaseRightOfUseAssetAfterAccumulatedDepreciationAndAmortization",
    ],
    "total_assets": ["Assets"],
    "current_liabilities": ["LiabilitiesCurrent"],
    "total_liabilities": ["Liabilities"],
    "long_term_debt_noncurrent": [
        "LongTermDebtNoncurrent",
        "LongTermDebtAndCapitalLeaseObligations",
        "LongTermNotesPayable",
        "ConvertibleLongTermNotesPayable",
    ],
    "long_term_debt_total": [
        "LongTermDebt",
        "LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities",
    ],
    "long_term_debt_current": [
        "LongTermDebtCurrent",
        "LongTermDebtAndCapitalLeaseObligationsCurrent",
        "NotesPayableCurrent",
    ],
    "short_term_borrowings": ["ShortTermBorrowings"],
    "commercial_paper": ["CommercialPaper"],
    "debt_current": ["DebtCurrent"],
    "total_equity": [
        "StockholdersEquity",
        "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest",
    ],
    "minority_interest": ["MinorityInterest"],
    # Mezzanine equity, between liabilities and equity: only for the identity check (ADR-0008 §2)
    "temporary_equity": [
        "TemporaryEquityCarryingAmountIncludingPortionAttributableToNoncontrollingInterests",
        "RedeemableNoncontrollingInterestEquityCarryingAmount",
    ],
    "preferred_equity": ["PreferredStockValue"],
    "shares_outstanding": ["EntityCommonStockSharesOutstanding", "CommonStockSharesOutstanding"],
    # ADR-0017 (variant A3 of the ablation only): working-capital pieces of cash-based
    # operating profitability (Ball, Gerakos, Linnainmaa and Nikolaev, 2016)
    "inventory": ["InventoryNet"],
    "prepaid_expenses": ["PrepaidExpenseCurrent", "PrepaidExpenseAndOtherAssetsCurrent"],
    "deferred_revenue_current": ["ContractWithCustomerLiabilityCurrent", "DeferredRevenueCurrent"],
    "deferred_revenue_noncurrent": [
        "ContractWithCustomerLiabilityNoncurrent",
        "DeferredRevenueNoncurrent",
    ],
    "accounts_payable": ["AccountsPayableCurrent", "AccountsPayableAndAccruedLiabilitiesCurrent"],
    "accrued_liabilities": ["AccruedLiabilitiesCurrent"],
}
# Debt fields (components of total_debt) and other tags that evidence debt; used only to
# decide debt_source = assumed_zero (ADR-0005 §3): no filing of the last 3 years may
# report any of them.
DEBT_FIELDS = (
    "long_term_debt_noncurrent",
    "long_term_debt_total",
    "long_term_debt_current",
    "short_term_borrowings",
    "commercial_paper",
    "debt_current",
)
DEBT_EVIDENCE_TAGS = [
    "DebtInstrumentCarryingAmount",
    "DebtInstrumentFaceAmount",
    "DebtLongtermAndShorttermCombinedAmount",
    "LongTermDebtFairValue",
    "OtherLongTermDebtNoncurrent",
    "LongTermLineOfCredit",
    "LinesOfCreditCurrent",
    "LineOfCredit",
    "NotesPayable",
    "SeniorNotes",
    "ConvertibleNotesPayable",
    "ConvertibleDebtNoncurrent",
    "SecuredDebt",
    "UnsecuredDebt",
]

# Durations in days (DATA §5.2: ~90 = quarter, ~365 = year; YTD 6 and 9 months). The
# windows admit 52/53-week calendars: 12- and 16-week quarters (84 and 112 days) and
# 24/28- and 36/40-week YTD periods (COST, KR, PEP...).
_Q = (80, 120)
_YTD6 = (165, 200)
_YTD9 = (245, 290)
_YEAR = (350, 380)


def _contiguous_year(ends: list[date]) -> bool:
    """Four quarter ends spaced one quarter apart and spanning three quarters (~9 months),
    so 12/16-week quarters cannot add up to more (or less) than a fiscal year."""
    gaps = [(b - a).days for a, b in itertools.pairwise(ends)]
    return all(_is(g, _Q) for g in gaps) and _is(sum(gaps), _YTD9)


def _joined(*tags: str) -> str:
    """Tag(s) a derived value comes from: one name, or ``a|b`` when the pieces differ."""
    return "|".join(dict.fromkeys(tags))


def _dur(start: date, end: date) -> int:
    return (end - start).days + 1


def _is(d: int, rng: tuple[int, int]) -> bool:
    return rng[0] <= d <= rng[1]


def accepted_index(filings: Iterable[Mapping[str, Any]]) -> dict[str, datetime]:
    """``accessionNumber`` -> ``acceptanceDateTime`` (UTC, P9) from the filing index."""
    out: dict[str, datetime] = {}
    for f in filings:
        acc, ts = f.get("accessionNumber"), f.get("acceptanceDateTime")
        if acc and ts:
            out[str(acc)] = datetime.fromisoformat(str(ts).replace("Z", "+00:00"))
    return out


def facts_frame(companyfacts: Mapping[str, Any], accepted: Mapping[str, datetime]) -> pd.DataFrame:
    """One row per reported value: tag, unit, start, end, val, accn, fy, fp, form, filed,
    accepted_at, available_date (ET date of acceptance; usable from the next session)."""
    rows: list[dict[str, Any]] = []
    for taxonomy in ("us-gaap", "dei"):
        for tag, body in (companyfacts.get("facts", {}).get(taxonomy) or {}).items():
            for unit, values in (body.get("units") or {}).items():
                for v in values:
                    if v.get("form") not in FORMS:
                        continue
                    filed = date.fromisoformat(v["filed"])
                    acc = accepted.get(v.get("accn", ""))
                    avail = acc.astimezone(ET).date() if acc else filed
                    rows.append(
                        {
                            "tag": tag,
                            "unit": unit,
                            "start": date.fromisoformat(v["start"]) if v.get("start") else None,
                            "end": date.fromisoformat(v["end"]),
                            "val": float(v["val"]),
                            "accn": v.get("accn"),
                            "fy": v.get("fy"),
                            "fp": v.get("fp"),
                            "form": v["form"],
                            "filed": filed,
                            "accepted_at": acc,
                            "available_date": avail,
                        }
                    )
    cols = ["tag", "unit", "start", "end", "val", "accn", "fy", "fp", "form", "filed",
            "accepted_at", "available_date"]  # fmt: skip
    return pd.DataFrame(rows, columns=cols)


@dataclass(frozen=True)
class Value:
    val: float
    start: date | None
    end: date
    tag: str
    accn: str | None
    available_date: date
    is_restatement: bool = False
    derived: bool = False


class PointInTime:
    """All versions of all facts; :meth:`as_of` gives the view known before session ``t``.

    The snapshot depends only on how many facts are known (they are sorted by availability),
    so it is cached by that count: a weekly backtest rebuilds it only after a new filing.
    A :class:`Snapshot` is never mutated after construction, so sharing it is safe."""

    CACHE_SIZE = 32

    def __init__(self, facts: pd.DataFrame) -> None:
        self.facts = facts.sort_values(["available_date", "accn"], kind="stable").reset_index(
            drop=True
        )
        self._avail: list[date] = [
            x if type(x) is date else pd.Timestamp(x).date() for x in self.facts["available_date"]
        ]
        self._cache: dict[int, Snapshot] = {}

    def as_of(self, t: date) -> Snapshot:
        k = bisect.bisect_left(self._avail, t)  # facts with available_date < t
        snap = self._cache.get(k)
        if snap is None:
            snap = Snapshot(self.facts.iloc[:k])
            if len(self._cache) >= self.CACHE_SIZE:
                self._cache.pop(next(iter(self._cache)))
            self._cache[k] = snap
        return snap

    def first_available(self, field: str, end: date) -> date | None:
        """First date a value of ``field`` for a period ending on ``end`` became available
        (any duration: the 3-month fact, a YTD or the fiscal year). Later filings repeat the
        period as a comparative, so the latest version's date is not the first publication."""
        tags: set[str] = set()
        for t in FLOW_TAGS[field]:
            tags |= set(COMPOSITES[t][0]) if t in COMPOSITES else {t}
        f = self.facts
        hit = f[(f["end"] == end) & f["tag"].isin(tags)]
        return None if hit.empty else min(hit["available_date"])


class Snapshot:
    """Latest known version per (tag, unit, start, end), as of one date."""

    def __init__(self, known: pd.DataFrame) -> None:
        # memo of quarters/annuals per field: the snapshot never changes after __init__
        self._memo: dict[tuple[str, str], dict[date, Value]] = {}
        self._by_tag: dict[str, dict[tuple[date | None, date], Value]] = {}
        # Every known version per (tag, period), in order of availability (ADR-0011).
        self._versions: dict[str, dict[tuple[date | None, date], list[Value]]] = {}
        first_val: dict[tuple[str, str, date | None, date], float] = {}
        for r in known.to_dict("records"):
            if r["unit"] not in ("USD", "shares", "USD/shares"):
                continue
            start: date | None = r["start"] if isinstance(r["start"], date) else None
            end: date = r["end"]
            key = (str(r["tag"]), str(r["unit"]), start, end)
            restated = key in first_val and first_val[key] != r["val"]
            first_val.setdefault(key, float(r["val"]))
            v = Value(
                val=float(r["val"]),
                start=start,
                end=end,
                tag=str(r["tag"]),
                accn=r["accn"],
                available_date=r["available_date"],
                is_restatement=restated,
            )
            self._by_tag.setdefault(v.tag, {})[(start, end)] = v
            self._versions.setdefault(v.tag, {}).setdefault((start, end), []).append(v)

    # ------------------------------------------------------------ instants
    def instants(self, field: str) -> dict[date, Value]:
        """Balance-sheet values by period end, first available tag per date."""
        out: dict[date, Value] = {}
        for tag in INSTANT_TAGS[field]:
            for (start, end), v in self._by_tag.get(tag, {}).items():
                if start is None and end not in out:
                    out[end] = v
        return dict(sorted(out.items()))

    def reported_since(self, tags: Iterable[str], since: date) -> bool:
        """Whether any of ``tags`` has a value for a period ending on or after ``since``."""
        return any(end >= since for tag in tags for (_, end) in self._by_tag.get(tag, {}))

    def values_since(self, tags: Iterable[str], since: date) -> list[float]:
        """Values of ``tags`` for periods ending on or after ``since`` (ADR-0005 §3b)."""
        return [
            v.val
            for tag in tags
            for (_, end), v in self._by_tag.get(tag, {}).items()
            if end >= since
        ]

    def latest_instant(self, field: str) -> Value | None:
        inst = self.instants(field)
        return inst[max(inst)] if inst else None

    def latest_reported_quarter(self, tag: str) -> Value | None:
        """Latest positive value of ``tag`` over one reported fiscal quarter (~3 months),
        as published: never a year, a year-to-date or a derived quarter (ADR-0014)."""
        lo, hi = QUARTER_DAYS
        qs = [
            v
            for (start, end), v in self._by_tag.get(tag, {}).items()
            if start is not None and lo <= (end - start).days <= hi and v.val > 0
        ]
        return max(qs, key=lambda v: (v.end, v.available_date), default=None)

    # ------------------------------------------------------------ flows
    def _tag_facts(self, tag: str) -> dict[tuple[date | None, date], Value]:
        """Facts of one entry of a preference list; composite entries per ADR-0010 §2 and
        ADR-0008 §1 (sum of the parts per period; all of them when ``required``)."""
        if tag in COMPOSITES:
            names, required = COMPOSITES[tag]
            series = [self._by_tag.get(t, {}) for t in names]
            out: dict[tuple[date | None, date], Value] = {}
            for k in set().union(*(s.keys() for s in series)):
                parts = [v for s in series if (v := s.get(k)) is not None]
                if required and len(parts) < len(names):
                    continue
                last = max(parts, key=lambda v: v.available_date)
                out[k] = Value(
                    val=sum(v.val for v in parts),
                    start=k[0],
                    end=k[1],
                    tag=tag if len(parts) == len(names) else parts[0].tag,
                    accn=last.accn,
                    available_date=last.available_date,
                    is_restatement=any(v.is_restatement for v in parts),
                )
            return out
        facts = self._by_tag.get(tag, {})
        if tag == PROFIT_LOSS:
            nci = self._by_tag.get(NCI_NET_INCOME, {})
            return {k: v for k, v in facts.items() if k not in nci or nci[k].val == 0}
        return facts

    def _field_facts(self, field: str) -> dict[tuple[date | None, date], Value]:
        """Facts of every tag of ``field`` by period; the first tag of the list wins
        (ADR-0010 §1)."""
        out: dict[tuple[date | None, date], Value] = {}
        for tag in FLOW_TAGS[field]:
            for k, v in self._tag_facts(tag).items():
                out.setdefault(k, v)
        return out

    def _version_at(self, v: Value, by: date) -> Value:
        """Latest version of ``v``'s fact accepted on or before ``by`` (ADR-0011); ``v`` itself
        when it has no recorded versions (composite entries) or none that early."""
        vs = self._versions.get(v.tag, {}).get((v.start, v.end), [])
        early = [x for x in vs if x.available_date <= by]
        return early[-1] if early else v

    def _derive_quarters(
        self, facts: Mapping[tuple[date | None, date], Value]
    ) -> dict[date, Value]:
        """Quarter values (by period end) from 3-month facts and YTD differences; the earlier
        piece in the version known when the later one was accepted (ADR-0011)."""
        out: dict[date, Value] = {}
        cum: dict[date, list[Value]] = {}
        for (start, end), v in facts.items():
            if start is None:
                continue
            d = _dur(start, end)
            if _is(d, _Q):
                out[end] = v
            if _is(d, _Q) or _is(d, _YTD6) or _is(d, _YTD9) or _is(d, _YEAR):
                cum.setdefault(start, []).append(v)
        for vals in cum.values():
            vals.sort(key=lambda x: x.end)
            for latest_prev, cur in itertools.pairwise(vals):
                if cur.end in out:
                    continue
                gap = (cur.end - latest_prev.end).days
                if not _is(gap, _Q):
                    continue
                prev = self._version_at(latest_prev, cur.available_date)
                out[cur.end] = Value(
                    val=cur.val - prev.val,
                    start=prev.end + timedelta(days=1),
                    end=cur.end,
                    tag=_joined(cur.tag, prev.tag),
                    accn=cur.accn,
                    available_date=max(cur.available_date, prev.available_date),
                    is_restatement=cur.is_restatement or prev.is_restatement,
                    derived=True,
                )
        # Q4 = FY - (Q1 + Q2 + Q3) when the 9-month YTD fact is missing but the three
        # quarters of the same fiscal year are known (contiguous from the FY start).
        for (start, end), fy in facts.items():
            if start is None or end in out or not _is(_dur(start, end), _YEAR):
                continue
            qs = sorted((v for e, v in out.items() if start < e < end), key=lambda x: x.end)
            # reported quarters in the version known when the 10-K was accepted (ADR-0011);
            # derived ones already pair their own pieces
            qs = [q if q.derived else self._version_at(q, fy.available_date) for q in qs]
            if len(qs) != 3 or qs[0].start != start:
                continue
            if any(not _is((b.end - a.end).days, _Q) for a, b in itertools.pairwise(qs)):
                continue
            if not _is((end - qs[-1].end).days, _Q):
                continue
            out[end] = Value(
                val=fy.val - sum(q.val for q in qs),
                start=qs[-1].end + timedelta(days=1),
                end=end,
                tag=_joined(fy.tag, *(q.tag for q in qs)),
                accn=fy.accn,
                available_date=max([fy.available_date] + [q.available_date for q in qs]),
                is_restatement=fy.is_restatement or any(q.is_restatement for q in qs),
                derived=True,
            )
        return out

    def quarters(self, field: str) -> dict[date, Value]:
        """Quarterly flow values by period end, from the merged tags of ``field``."""
        key = ("q", field)
        if key not in self._memo:
            self._memo[key] = dict(sorted(self._derive_quarters(self._field_facts(field)).items()))
        return dict(self._memo[key])  # a copy: callers may modify it

    def annuals(self, field: str) -> dict[date, Value]:
        """Fiscal-year values (10-K, ~365 days) by period end."""
        key = ("a", field)
        if key not in self._memo:
            out: dict[date, Value] = {}
            for (start, end), v in self._field_facts(field).items():
                if start is not None and _is(_dur(start, end), _YEAR):
                    out.setdefault(end, v)
            self._memo[key] = dict(sorted(out.items()))
        return dict(self._memo[key])

    def ttm(self, field: str) -> float | None:
        """Sum of the 4 latest contiguous quarters (STRATEGY §2.3); None if not available."""
        q = self.quarters(field)
        ends = sorted(q)[-4:]
        if len(ends) < 4:
            return None
        if not _contiguous_year(ends):
            return None
        return sum(q[e].val for e in ends)

    def ttm_at(self, field: str, end: date) -> float | None:
        """TTM ending on the quarter ``end`` (for year-over-year comparisons)."""
        q = self.quarters(field)
        ends = [e for e in sorted(q) if e <= end][-4:]
        if len(ends) < 4 or ends[-1] != end:
            return None
        if not _contiguous_year(ends):
            return None
        return sum(q[e].val for e in ends)
