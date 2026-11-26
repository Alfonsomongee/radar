"""S&P 500 constituents: historical intervals and current members (DATA §1, ADR-0002 §2.4).

* ``fja05680/sp500`` (MIT): ``S&P 500 Historical Components & Changes (Updated).csv``,
  one row per change date with the full member list (``date,tickers``). Tickers are
  the ones in use ON that date.
* ``datasets/s-and-p-500-companies`` (ODC-PDDL): ``data/constituents.csv``, the current
  members with GICS and CIK (copied from the Wikipedia table, refreshed ~weekly).

Parsing is pure; downloading is a thin ``httpx`` call (public files, no key).
"""

from __future__ import annotations

import csv
import io
from datetime import date, timedelta

import httpx
from pydantic import BaseModel, ConfigDict

FJA_HISTORY_URL = (
    "https://raw.githubusercontent.com/fja05680/sp500/master/"
    "S%26P%20500%20Historical%20Components%20%26%20Changes%20(Updated).csv"
)
DATASETS_CONSTITUENTS_URL = (
    "https://raw.githubusercontent.com/datasets/s-and-p-500-companies/main/data/constituents.csv"
)


class Interval(BaseModel):
    """Membership of ``ticker`` from ``start`` to ``end`` (both inclusive; None = today)."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    ticker: str
    start: date
    end: date | None
    source: str = "fja05680"

    def overlaps(self, lo: date, hi: date | None = None) -> bool:
        return (self.end is None or self.end >= lo) and (hi is None or self.start <= hi)


class CurrentMember(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    symbol: str
    name: str
    gics_sector: str
    gics_sub_industry: str
    cik: str | None
    date_added: date | None


def normalize_cik(raw: str | int | None) -> str | None:
    if raw is None or str(raw).strip() in ("", "nan"):
        return None
    return str(int(str(raw).strip())).zfill(10)


def parse_fja_history(text: str) -> tuple[list[Interval], date]:
    """Intervals from the snapshot file. Returns (intervals, date of the last snapshot).

    A ticker present in snapshot i and absent in snapshot i+1 left the index on
    date(i+1); its last membership day is the calendar day before.
    """
    rows = sorted(
        (date.fromisoformat(r["date"]), {t.strip() for t in r["tickers"].split(",") if t.strip()})
        for r in csv.DictReader(io.StringIO(text))
    )
    if not rows:
        raise ValueError("fja05680: empty history file")
    out: list[Interval] = []
    prev: set[str] = set()
    start: dict[str, date] = {}
    for d, cur in rows:
        for t in cur - prev:
            start[t] = d
        for t in prev - cur:
            out.append(Interval(ticker=t, start=start.pop(t), end=d - timedelta(days=1)))
        prev = cur
    out.extend(Interval(ticker=t, start=start[t], end=None) for t in prev)
    return sorted(out, key=lambda i: (i.ticker, i.start)), rows[-1][0]


def parse_datasets_constituents(text: str) -> list[CurrentMember]:
    out: list[CurrentMember] = []
    for r in csv.DictReader(io.StringIO(text)):
        added = (r.get("Date added") or "").strip()[:10]
        out.append(
            CurrentMember(
                symbol=r["Symbol"].strip(),
                name=r["Security"].strip(),
                gics_sector=r["GICS Sector"].strip(),
                gics_sub_industry=r["GICS Sub-Industry"].strip(),
                cik=normalize_cik(r.get("CIK")),
                date_added=date.fromisoformat(added) if added else None,
            )
        )
    if len(out) < 450:
        raise ValueError(f"datasets constituents: only {len(out)} rows, expected ~503")
    return out


def reconcile_current(
    intervals: list[Interval], history_last: date, current: list[CurrentMember]
) -> list[Interval]:
    """Bring the historical intervals up to the current member list.

    ``fja05680`` is updated every few months; changes after its last snapshot are taken
    from the current list. Additions start on ``Date added`` (or the day after the last
    snapshot). Removals have no date in either source: they end on the day before the
    latest addition after the last snapshot, marked ``source="inferred"``.
    """
    now = {m.symbol for m in current}
    open_ = {i.ticker for i in intervals if i.end is None}
    adds = sorted(now - open_)
    removed = open_ - now
    add_dates = [
        max(m.date_added or history_last + timedelta(days=1), history_last + timedelta(days=1))
        for m in current
        if m.symbol in adds
    ]
    removal_end = (max(add_dates) if add_dates else history_last) - timedelta(days=1)
    out: list[Interval] = []
    for i in intervals:
        if i.end is None and i.ticker in removed:
            out.append(
                Interval(
                    ticker=i.ticker, start=i.start, end=max(removal_end, i.start), source="inferred"
                )
            )
        else:
            out.append(i)
    by_sym = {m.symbol: m for m in current}
    for t in adds:
        added = by_sym[t].date_added
        start = max(added or history_last + timedelta(days=1), history_last + timedelta(days=1))
        out.append(Interval(ticker=t, start=start, end=None, source="inferred"))
    return sorted(out, key=lambda i: (i.ticker, i.start))


def fetch_text(url: str, client: httpx.Client | None = None) -> str:
    c = client or httpx.Client(timeout=60.0, follow_redirects=True)
    r = c.get(url)
    r.raise_for_status()
    return r.text
