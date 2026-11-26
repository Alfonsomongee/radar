"""Point-in-time inputs of the backtest from the data store (I/O side of ``backtest/engine.py``).

* **Universe (D1)**: the intervals of ``reference/constituents_cik.csv``; a ticker is a member
  on ``t`` if one of its intervals covers ``t``. The CIK of that interval keys fundamentals.
* **Prices (D2, D6)**: the Tiingo series valid for the interval (:func:`series_for`, so a
  renamed company uses its new ticker's history), unadjusted bars + splits and dividends,
  derived with the live :func:`derive_series`; sliced to ``t`` for the weekly evaluation.
* **Fundamentals (D3, D4)**: ``PointInTime(facts).as_of(t)`` per CIK, the live normalizer.
  Share counts go on the split basis of the *price series*, which is derived once with all
  its splits (also those after ``t``): market cap = price x shares must use one basis, or a
  company that splits later looks 4x-40x cheaper at ``t`` (F5-F7) and the bias favours the
  future winners. Both factors scale together, so nothing after ``t`` leaks into a ratio.
* **Earnings**: 8-K Item 2.02 events of the CIK (ADR-0002 §2.5). The live job reads the
  coming dates from Finnhub; here the next event is taken from the 8-K history, i.e. the
  announced date is assumed known in advance (companies publish it weeks before).
* **Sectors (D5)**: current GICS for current members; ``config/historical_sectors.csv`` for
  the others. Members without a sector fail G1: :meth:`sector_gaps` measures it.
* No historical ``dq`` flags (only the live job computes them).
"""

from __future__ import annotations

import csv
import dataclasses
from collections.abc import Callable, Mapping, Sequence
from datetime import date
from pathlib import Path

import pandas as pd

from radar.config import PIPELINE_ROOT
from radar.features.fundamentals import FundamentalView
from radar.ingest.fundamentals import FACTS_DIR, FILINGS_DIR
from radar.ingest.tiingo_backfill import BARS_DIR, BackfillState, SeriesAliases, series_for
from radar.normalize.cik import ResolvedInterval
from radar.normalize.earnings import EarningsEvent, events_from_8k
from radar.normalize.fundamentals_view import build_view
from radar.normalize.prices import derive_series
from radar.normalize.xbrl import PointInTime
from radar.providers.base import BAR_COLUMNS, CorporateAction
from radar.storage.parquet_store import DataStore
from radar.weekly_io import WeekInputs, reference_view, split_factor_fn

HISTORICAL_SECTORS = PIPELINE_ROOT / "config" / "historical_sectors.csv"


def load_historical_sectors(path: Path = HISTORICAL_SECTORS) -> dict[str, str]:
    """``cik,gics_sector,source``: sector of companies that are no longer members."""
    if not path.exists():
        return {}
    with path.open(encoding="utf-8", newline="") as fh:
        return {r["cik"].strip().zfill(10): r["gics_sector"].strip() for r in csv.DictReader(fh)}


def _date(x: object) -> date:
    return pd.Timestamp(str(x)).date()


def tiingo_derived(raw: pd.DataFrame, symbol: str) -> pd.DataFrame:
    """Derived series (live :func:`derive_series`) of a stored Tiingo file, renamed to
    ``symbol`` (the member's ticker, which may differ from the series' ticker)."""
    b = raw.copy()
    b["symbol"] = symbol
    b["date"] = [_date(d) for d in b["date"]]
    acts: list[CorporateAction] = []
    n = len(b)
    sfs = b["split_factor"].tolist() if "split_factor" in b else [1.0] * n
    dvs = b["div_cash"].tolist() if "div_cash" in b else [0.0] * n
    for d, sf, dv in zip(b["date"], sfs, dvs, strict=True):
        if float(sf) != 1.0:
            acts.append(CorporateAction(symbol=symbol, kind="split", ex_date=d, ratio=float(sf),
                                        source="tiingo"))  # fmt: skip
        if float(dv) > 0:
            acts.append(CorporateAction(symbol=symbol, kind="cash_dividend", ex_date=d,
                                        cash_amount=float(dv), source="tiingo"))  # fmt: skip
    return derive_series(b[BAR_COLUMNS], acts)


class HistoricalData:
    def __init__(
        self,
        store: DataStore,
        table: Sequence[ResolvedInterval],
        state: BackfillState,
        current_sectors: Mapping[str, str],  # ticker -> GICS sector (current members)
        historical_sectors: Mapping[str, str] | None = None,  # CIK -> GICS sector
        log: Callable[[str], None] = lambda _: None,
        series_aliases: SeriesAliases | None = None,
    ) -> None:
        self.store, self.table, self.state, self.log = store, list(table), state, log
        self.aliases = dict(series_aliases or {})
        self.current = dict(current_sectors)
        self.hist = dict(historical_sectors or {})
        self._series: dict[str, pd.DataFrame | None] = {}  # series ticker -> derived
        self._splits: dict[str, pd.DataFrame] = {}  # series ticker -> split actions
        self._symbol_series: dict[str, str] = {}  # member ticker -> series ticker
        self._pit: dict[str, PointInTime | None] = {}
        self._events: dict[str, list[EarningsEvent]] = {}
        vx = store.read_parquet("normalized/vix.parquet")
        self._vix: dict[date, tuple[float | None, float | None]] = {}
        if vx is not None:
            for d, a, b in zip(vx["date"], vx["vix"], vx["vix3m"], strict=True):
                self._vix[_date(d)] = (None if pd.isna(a) else float(a),
                                       None if pd.isna(b) else float(b))  # fmt: skip
        fx = store.read_parquet("normalized/fx.parquet")
        self._fx = {} if fx is None else {_date(d): float(v) for d, v in
                                          zip(fx["date"], fx["eurusd"], strict=True)}  # fmt: skip

    # ------------------------------------------------------------ universe
    def members_at(self, t: date) -> list[ResolvedInterval]:
        return [i for i in self.table if i.start <= t and (i.end is None or t <= i.end)]

    def sector(self, iv: ResolvedInterval) -> str | None:
        if iv.end is None and iv.ticker in self.current:
            return self.current[iv.ticker]
        if iv.cik and iv.cik.zfill(10) in self.hist:
            return self.hist[iv.cik.zfill(10)]
        return None

    def sector_gaps(self, weeks: Sequence[date]) -> tuple[float, list[str]]:
        """Share of member-weeks without a GICS sector, and the tickers concerned."""
        n = miss = 0
        names: set[str] = set()
        for t in weeks:
            for iv in self.members_at(t):
                n += 1
                if self.sector(iv) is None:
                    miss += 1
                    names.add(iv.ticker)
        return (miss / n if n else 0.0), sorted(names)

    def price_coverage(self, weeks: Sequence[date]) -> float:
        """Mean share of members with a valid price series on each week (VALIDATION §2)."""
        shares: list[float] = []
        for t in weeks:
            ivs = self.members_at(t)
            ok = 0
            for iv in ivs:
                hit = series_for(iv, self.state, self.aliases)
                if hit is not None and hit[1] <= t <= hit[2]:
                    ok += 1
            if ivs:
                shares.append(ok / len(ivs))
        return sum(shares) / len(shares) if shares else 0.0

    # ------------------------------------------------------------ prices
    def _load_series(self, ticker: str) -> pd.DataFrame | None:
        if ticker not in self._series:
            raw = self.store.read_parquet(f"{BARS_DIR}/{ticker}.parquet")
            self._series[ticker] = None if raw is None or raw.empty else tiingo_derived(raw, ticker)
            if raw is not None and "split_factor" in raw:
                sp = raw[raw["split_factor"].astype(float) != 1.0]
                self._splits[ticker] = pd.DataFrame({
                    "kind": "split", "ex_date": [_date(d) for d in sp["date"]],
                    "ratio": sp["split_factor"].astype(float).to_list()})  # fmt: skip
        return self._series[ticker]

    def prices_of(self, symbol: str) -> pd.DataFrame | None:
        """Full series of a member ticker (the one valid for its latest interval seen)."""
        src = self._symbol_series.get(symbol, symbol)
        d = self._load_series(src)
        if d is None:
            return None
        if src != symbol:
            d = d.assign(symbol=symbol)
        return d

    def _bind(self, iv: ResolvedInterval) -> bool:
        hit = series_for(iv, self.state, self.aliases)
        if hit is None:
            return False
        self._symbol_series[iv.ticker] = hit[0]
        return True

    def calendar(self) -> list[date]:
        spy = self._load_series("SPY")
        return [] if spy is None else sorted(spy["date"])

    def eurusd_at(self, t: date) -> float | None:
        back = [d for d in self._fx if d <= t]
        return self._fx[max(back)] if back else None

    # ------------------------------------------------------------ fundamentals
    def _pit_of(self, cik: str) -> PointInTime | None:
        if cik not in self._pit:
            f = self.store.read_parquet(f"{FACTS_DIR}/{cik}.parquet")
            if f is None or f.empty:
                self._pit[cik] = None
            else:
                for c in ("start", "end", "available_date"):
                    f[c] = [None if pd.isna(x) else pd.Timestamp(x).date() for x in f[c]]
                self._pit[cik] = PointInTime(f)
        return self._pit[cik]

    def share_basis(self, symbol: str) -> Callable[[date], float]:
        """sf(d) for the shares of ``symbol``: every split of its price series after ``d``
        (the basis of :meth:`prices_of`, see the module docstring)."""
        return split_factor_fn(self._splits.get(self._symbol_series.get(symbol, symbol)), date.max)

    def _events_of(self, symbol: str, cik: str) -> list[EarningsEvent]:
        if cik not in self._events:
            fil = self.store.read_parquet(f"{FILINGS_DIR}/{cik}.parquet")
            rows = [] if fil is None else fil.to_dict("records")  # pyright: ignore[reportUnknownMemberType]
            self._events[cik] = events_from_8k(symbol, rows)  # pyright: ignore[reportArgumentType]
        return [e if e.symbol == symbol else dataclasses.replace(e, symbol=symbol)
                for e in self._events[cik]]  # fmt: skip

    def view_then_fn(self, t: date) -> Callable[[str, date], FundamentalView | None]:
        """X5 reference view: :func:`weekly_io.reference_view`, the live rule."""

        def f(symbol: str, ttm_end: date) -> FundamentalView | None:
            iv = next((i for i in self.members_at(t) if i.ticker == symbol), None)
            cik = iv.cik.zfill(10) if iv is not None and iv.cik else None
            pit = self._pit_of(cik) if cik else None
            if pit is None:
                return None
            return reference_view(pit, t, ttm_end, self.share_basis(symbol))

        return f

    # ------------------------------------------------------------ one week
    def inputs_at(self, t: date, extra: Sequence[str]) -> WeekInputs:
        prices: dict[str, pd.DataFrame] = {}
        members: dict[str, tuple[str | None, str | None]] = {}
        views: dict[str, FundamentalView | None] = {}
        earnings: dict[str, list[EarningsEvent]] = {}
        ivs = self.members_at(t)
        by_ticker = {i.ticker: i for i in ivs}
        for s in sorted(set(by_ticker) | set(extra) | {"SPY"}):
            iv = by_ticker.get(s)
            if iv is not None and not self._bind(iv):
                continue  # no valid series for the interval: absent this week (coverage)
            d = self.prices_of(s)
            if d is None:
                continue
            d = d[[x <= t for x in d["date"]]].reset_index(drop=True)
            if d.empty:
                continue
            prices[s] = d
            if iv is None:
                continue
            cik = iv.cik.zfill(10) if iv.cik else None
            members[s] = (cik, self.sector(iv))
            pit = self._pit_of(cik) if cik else None
            views[s] = None if pit is None else build_view(pit.as_of(t), t, self.share_basis(s))
            if cik:
                earnings[s] = self._events_of(s, cik)
        spy = prices.get("SPY")
        vix: tuple[list[float | None], list[float | None]] = ([], [])
        if spy is not None:
            for d in list(spy["date"])[-10:]:
                a, b = self._vix.get(d, (None, None))
                vix[0].append(a)
                vix[1].append(b)
        return WeekInputs(t, prices, views, members, vix, {}, earnings)
