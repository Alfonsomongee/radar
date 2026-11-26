"""Rows of the fundamentals tables published to Postgres (SPEC §5; ROADMAP Phase 2).

* ``filings``: periodic reports (10-K/10-Q and amendments), material 8-Ks (EVENT_ITEMS, with
  their items) and late-filing notices (NT 10-K/10-Q)
  accepted up to ``t``, last ``years`` years, with the EDGAR folder URL.
* ``fundamentals``: canonical quarterly values (flows of the quarter, balance at its end) as
  known at ``t``. ``accepted_at`` is the latest acceptance among the filings that gave the
  row's values, so a restatement adds a new row instead of overwriting the old one.
* ``metrics_snapshot``: raw metrics F1-F14 of each member at ``t`` with the eligibility
  detail (G1-G7) and the dq flags of the ticker.

No I/O: the CLI gathers the inputs and writes the rows (idempotent upserts).
"""

from __future__ import annotations

import math
from collections.abc import Iterable, Mapping, Sequence
from datetime import date, timedelta
from typing import Any

from radar.normalize.earnings import parse_acceptance
from radar.normalize.xbrl import FLOW_TAGS, FORMS, INSTANT_TAGS, Snapshot, Value

EDGAR_ARCHIVE = "https://www.sec.gov/Archives/edgar/data"


def _num(x: float | None) -> float | None:
    return None if x is None or not math.isfinite(x) else float(x)


def filing_url(cik: str, accession: str) -> str:
    """Folder of one filing in the EDGAR archive (``/data/{cik without zeros}/{accession}/``)."""
    return f"{EDGAR_ARCHIVE}/{int(cik)}/{accession.replace('-', '')}/"


# 8-K items worth an alert (context for the web and the LLM, never a rule): material agreements
# and their end, bankruptcy, acquisitions or disposals, earnings (2.02), impairments, delisting,
# auditor change, non-reliance on past statements (4.02), change of control and officer changes.
EVENT_ITEMS = frozenset({"1.01", "1.02", "1.03", "2.01", "2.02", "2.05", "2.06", "3.01", "4.01",
                         "4.02", "5.01", "5.02"})  # fmt: skip
LATE_FORMS = frozenset({"NT 10-K", "NT 10-Q"})  # notification of late filing


def _items(r: Mapping[str, Any]) -> list[str]:
    return [i.strip() for i in str(r.get("items") or "").split(",") if i.strip()]


def _is_event_8k(r: Mapping[str, Any]) -> bool:
    return r.get("form") in ("8-K", "8-K/A") and bool(EVENT_ITEMS.intersection(_items(r)))


def filings_rows(
    members: Mapping[str, tuple[str | None, str | None]],
    filings: Mapping[str, Sequence[Mapping[str, Any]]],
    t: date,
    years: int = 3,
) -> list[dict[str, Any]]:
    """``members``: symbol -> (cik, sector); ``filings``: cik -> filing index rows."""
    since = t - timedelta(days=365 * years + 1)
    out: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    for sym, (cik, _) in sorted(members.items()):
        if not cik:
            continue
        for r in filings.get(cik, ()):
            form, acc, accepted = (
                r.get("form"),
                r.get("accessionNumber"),
                r.get("acceptanceDateTime"),
            )
            keep = form in FORMS or form in LATE_FORMS or _is_event_8k(r)
            if not acc or not accepted or not keep:
                continue
            at = parse_acceptance(str(accepted))
            if at.date() > t or at.date() < since or (sym, str(acc)) in seen:
                continue
            seen.add((sym, str(acc)))
            report = r.get("reportDate")
            out.append({
                "symbol": sym, "accession_no": str(acc), "form": str(form),
                "period_end": str(report)[:10] if report else None,
                "filed_at": str(r.get("filingDate"))[:10] if r.get("filingDate") else None,
                "accepted_at": at.isoformat(), "url": filing_url(cik, str(acc)),
                "items": ",".join(_items(r)) or None,
            })  # fmt: skip
    return out


def quarterly_rows(
    snapshots: Mapping[str, Snapshot],
    acceptance: Mapping[str, Mapping[str, str]],
    quarters: int = 12,
) -> list[dict[str, Any]]:
    """``snapshots``: symbol -> Snapshot at ``t``; ``acceptance``: symbol -> accession ->
    ``acceptanceDateTime``. One row per symbol and quarter end (the latest ``quarters``)."""
    out: list[dict[str, Any]] = []
    for sym, snap in sorted(snapshots.items()):
        flows = {f: snap.quarters(f) for f in FLOW_TAGS}
        ends = sorted({e for q in flows.values() for e in q})[-quarters:]
        inst = {f: snap.instants(f) for f in INSTANT_TAGS}
        acc = acceptance.get(sym, {})
        for end in ends:
            used: list[Value] = []
            fl: dict[str, float | None] = {}
            derived: list[str] = []
            for f, q in flows.items():
                v = q.get(end)
                if v is not None:
                    fl[f] = _num(v.val)
                    used.append(v)
                    if v.derived:
                        derived.append(f)
            bal: dict[str, float | None] = {}
            for f, vals in inst.items():
                v = vals.get(end)
                if v is not None:
                    bal[f] = _num(v.val)
                    used.append(v)
            stamps = [parse_acceptance(acc[v.accn]) for v in used if v.accn and v.accn in acc]
            accepted = (
                max(stamps).isoformat()
                if stamps
                else f"{max(v.available_date for v in used)}T00:00:00+00:00"
            )
            out.append({
                "symbol": sym, "period_end": end.isoformat(), "fiscal_year": None,
                "fiscal_period": "Q", "accepted_at": accepted, "source": "edgar",
                "data": {"flows": fl, "balance": bal, "derived": sorted(derived),
                         "accessions": sorted({v.accn for v in used if v.accn})},
            })  # fmt: skip
    return out


def metrics_snapshot_rows(
    t: date,
    raw: Mapping[str, Mapping[str, float | None]],
    eligibility: Iterable[Any],
    dq_flags: Mapping[str, Sequence[str]],
    has_view: Mapping[str, bool],
) -> list[dict[str, Any]]:
    """``eligibility``: EligibilityResult (symbol, eligible, rules{id: RuleResult})."""
    out: list[dict[str, Any]] = []
    for e in eligibility:
        s = e.symbol
        status = "eligible" if e.eligible else ("no_data" if not has_view.get(s) else "excluded")
        metrics = {k: _num(v) if isinstance(v, float) else v for k, v in raw.get(s, {}).items()}
        out.append({
            "symbol": s, "as_of": t.isoformat(),
            "metrics": metrics,
            "quality_status": status,
            "quality_detail": {
                "rules": {k: {"passed": r.passed, "detail": r.detail} for k, r in e.rules.items()},
                "failed": [k for k, r in e.rules.items() if not r.passed],
                "dq_flags": list(dq_flags.get(s, ())),
            },
        })  # fmt: skip
    return out
