"""FINRA consolidated short interest (R8, DATA §1): context, never a rule.

Query API, dataset ``otcMarket/consolidatedShortInterest`` (all exchange-listed and OTC
equities, twice a month). Checked on 2026-11-16 with ``radar``'s own requests:

* ``POST https://api.finra.org/data/group/otcMarket/name/consolidatedShortInterest``, JSON
  body, no credentials. At most 5000 records per request (header ``record-max-limit``),
  ``record-total`` gives the full count; ``offset`` pages.
* ``settlementDate`` is the partition key: sorting needs it in an EQUAL filter, so the latest
  date is found with a ``dateRangeFilters`` query on one symbol.
* Symbols without the class dot: ``BRKB``, ``BFB`` (the radar uses ``BRK.B``).
* Fields used: ``symbolCode``, ``settlementDate``, ``currentShortPositionQuantity``,
  ``averageDailyVolumeQuantity``, ``daysToCoverQuantity``.

Publication lags the settlement date by about a week; :data:`PUBLICATION_LAG_DAYS` keeps the
weekly run point in time.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from datetime import date, timedelta
from typing import Any

import httpx

from radar.providers.base import ProviderError

URL = "https://api.finra.org/data/group/otcMarket/name/consolidatedShortInterest"
PAGE = 5000
PUBLICATION_LAG_DAYS = 12  # settlement -> public file, conservative (calendar days)
FIELDS = ["symbolCode", "settlementDate", "currentShortPositionQuantity",
          "averageDailyVolumeQuantity", "daysToCoverQuantity"]  # fmt: skip


def finra_symbol(symbol: str) -> str:
    """Radar symbol -> FINRA symbol (``BRK.B`` -> ``BRKB``)."""
    return symbol.replace(".", "").replace("-", "")


def parse_records(
    records: Iterable[Mapping[str, Any]], symbols: Iterable[str]
) -> list[dict[str, Any]]:
    """FINRA records -> rows keyed by the radar symbol (unknown symbols dropped)."""
    back = {finra_symbol(s): s for s in symbols}
    out: list[dict[str, Any]] = []
    for r in records:
        sym = back.get(str(r.get("symbolCode") or ""))
        qty = r.get("currentShortPositionQuantity")
        if sym is None or qty is None or not r.get("settlementDate"):
            continue
        out.append({
            "symbol": sym, "settlement_date": str(r["settlementDate"])[:10],
            "short_qty": float(qty),
            "avg_daily_volume": _f(r.get("averageDailyVolumeQuantity")),
            "days_to_cover": _f(r.get("daysToCoverQuantity")),
        })  # fmt: skip
    return out


def _f(x: Any) -> float | None:
    try:
        return None if x is None else float(x)
    except (TypeError, ValueError):
        return None


def latest_before(
    rows: Sequence[Mapping[str, Any]], t: date, lag: int = PUBLICATION_LAG_DAYS
) -> dict[str, dict[str, Any]]:
    """Latest settlement of each symbol already public at ``t`` (point in time)."""
    out: dict[str, dict[str, Any]] = {}
    cutoff = t - timedelta(days=lag)
    for r in rows:
        d = date.fromisoformat(str(r["settlement_date"])[:10])
        if d > cutoff:
            continue
        cur = out.get(str(r["symbol"]))
        if cur is None or str(cur["settlement_date"]) < str(r["settlement_date"]):
            out[str(r["symbol"])] = dict(r)
    return out


class FinraShortInterest:
    name = "finra"

    def __init__(self, client: httpx.Client | None = None) -> None:
        self._c = client or httpx.Client(timeout=60.0, headers={"Accept": "application/json"})

    def _post(self, body: dict[str, Any]) -> tuple[list[dict[str, Any]], int]:
        try:
            r = self._c.post(URL, json=body)
        except httpx.HTTPError as exc:
            raise ProviderError(f"finra: network error ({type(exc).__name__})") from None
        if r.status_code == 204:
            return [], 0
        if r.status_code != 200:
            raise ProviderError(f"finra: HTTP {r.status_code}: {r.text[:200]}")
        data = r.json()
        if not isinstance(data, list):
            raise ProviderError("finra: unexpected payload")
        total = int(r.headers.get("record-total") or len(data))
        return data, total  # pyright: ignore[reportUnknownVariableType]

    def settlement_dates(self, since: date, until: date, probe_symbol: str = "AAPL") -> list[str]:
        """Settlement dates between ``since`` and ``until`` (from one liquid symbol)."""
        recs, _ = self._post({
            "limit": 100, "fields": ["symbolCode", "settlementDate"],
            "compareFilters": [{"compareType": "equal", "fieldName": "symbolCode",
                                "fieldValue": probe_symbol}],
            "dateRangeFilters": [{"fieldName": "settlementDate", "startDate": since.isoformat(),
                                  "endDate": until.isoformat()}],
        })  # fmt: skip
        return sorted({str(r["settlementDate"])[:10] for r in recs})

    def for_date(self, settlement: str, symbols: Sequence[str]) -> list[dict[str, Any]]:
        """Records of ``symbols`` on one settlement date (paged, 500 symbols per request)."""
        codes = sorted({finra_symbol(s) for s in symbols})
        out: list[dict[str, Any]] = []
        for i in range(0, len(codes), 500):
            offset = 0
            while True:
                recs, total = self._post({
                    "limit": PAGE, "offset": offset, "fields": FIELDS,
                    "compareFilters": [{"compareType": "equal", "fieldName": "settlementDate",
                                        "fieldValue": settlement}],
                    "domainFilters": [{"fieldName": "symbolCode", "values": codes[i : i + 500]}],
                })  # fmt: skip
                out += recs
                offset += len(recs)
                if not recs or offset >= total:
                    break
        return out
