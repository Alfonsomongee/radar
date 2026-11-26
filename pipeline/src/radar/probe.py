"""``radar probe``: checks what each free data plan really gives (ADR-0002 §5, P1-P13 + Massive).

Live diagnostic, not part of the weekly pipeline. Every check returns a ``CheckResult``;
nothing here raises on a provider failure (a failure *is* a result). Secrets are never
printed: URLs with tokens are not logged and error texts are redacted.

Pure helpers (parsing, summaries) are separated so they can be tested offline.
"""

from __future__ import annotations

import csv
import io
import json
import time
import zipfile
from collections import Counter
from collections.abc import Callable, Iterable
from dataclasses import asdict, dataclass, field
from datetime import UTC, date, datetime, timedelta
from html.parser import HTMLParser
from pathlib import Path
from typing import Any, Literal

import httpx

from radar.config import Settings

Status = Literal["OK", "FAIL", "WARN", "SKIP"]

ALPACA_DATA = "https://data.alpaca.markets"
ALPACA_PAPER = "https://paper-api.alpaca.markets"
TIINGO = "https://api.tiingo.com"
TIINGO_SUPPORTED_ZIP = "https://apimedia.tiingo.com/docs/tiingo/daily/supported_tickers.zip"
FINNHUB = "https://finnhub.io/api/v1"
SEC_DATA = "https://data.sec.gov"
WIKI_SP500 = "https://en.wikipedia.org/wiki/List_of_S%26P_500_companies"
FRED = "https://api.stlouisfed.org/fred"
MASSIVE = "https://api.massive.com"
DATASETS_SP500_CSV = (
    "https://raw.githubusercontent.com/datasets/s-and-p-500-companies/main/data/constituents.csv"
)
ECB_EURUSD = "https://data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A"
GENERIC_UA = "radar-sp500-probe/0.1 (personal research tool)"

# Tickers that left the S&P 500 between 2014 and 2023 (acquisitions), for P4/P7.
DELISTED_SAMPLE = (
    "TWTR", "ATVI", "XLNX", "CELG", "MON", "YHOO", "EMC", "LLTC", "ALTR", "BRCM",
    "DTV", "FRX", "PCP", "SIAL", "RHT", "LO", "SNDK", "WFM", "CA", "ESRX",
)  # fmt: skip


@dataclass
class CheckResult:
    id: str
    title: str
    status: Status
    summary: str
    details: dict[str, Any] = field(default_factory=dict)


# --------------------------------------------------------------------------- pure helpers


def redact(text: str, secrets: Iterable[str]) -> str:
    for s in secrets:
        if s:
            text = text.replace(s, "***")
    return text


class _TableHeaderParser(HTMLParser):
    """Collects header cells and row count of the table with a given id."""

    def __init__(self, table_id: str) -> None:
        super().__init__()
        self._table_id = table_id
        self._depth = 0  # >0 while inside the target table
        self._in_th = False
        self._cell: list[str] = []
        self.headers: list[str] = []
        self.rows = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "table":
            if self._depth:
                self._depth += 1
            elif dict(attrs).get("id") == self._table_id:
                self._depth = 1
        elif self._depth == 1 and tag == "th":
            self._in_th, self._cell = True, []
        elif self._depth == 1 and tag == "tr":
            self.rows += 1

    def handle_endtag(self, tag: str) -> None:
        if tag == "table" and self._depth:
            self._depth -= 1
        elif tag == "th" and self._in_th:
            self._in_th = False
            if self.rows <= 1:  # header row only
                self.headers.append(" ".join("".join(self._cell).split()))

    def handle_data(self, data: str) -> None:
        if self._in_th:
            self._cell.append(data)


def wikipedia_table(html: str, table_id: str = "constituents") -> tuple[list[str], int]:
    """Header names and number of data rows of the S&P 500 constituents table."""
    p = _TableHeaderParser(table_id)
    p.feed(html)
    return p.headers, max(p.rows - 1, 0)


def finnhub_hour_stats(rows: list[dict[str, Any]]) -> dict[str, Any]:
    """Share of earnings rows with an empty ``hour`` and the distinct values seen."""
    hours = Counter(str(r.get("hour") or "") for r in rows)
    n = sum(hours.values())
    return {
        "rows": n,
        "hour_values": dict(hours),
        "empty_share": round(hours.get("", 0) / n, 3) if n else None,
    }


def tiingo_coverage(csv_text: str, tickers: Iterable[str]) -> dict[str, dict[str, str] | None]:
    """Rows of ``supported_tickers.csv`` for each ticker (all listings, US stocks only)."""
    wanted = {t.upper() for t in tickers}
    found: dict[str, dict[str, str] | None] = dict.fromkeys(sorted(wanted))
    lines = csv_text.splitlines()
    header = [h.strip() for h in lines[0].split(",")]
    for line in lines[1:]:
        values = line.split(",")
        row = dict(zip(header, values, strict=False))
        t = row.get("ticker", "").upper()
        if t in wanted and row.get("assetType") == "Stock":
            prev = found[t]
            # keep the listing with the earliest start (the historical one)
            if prev is None or row.get("startDate", "") < prev.get("startDate", ""):
                found[t] = row
    return found


# --------------------------------------------------------------------------- runner


class Prober:
    def __init__(self, settings: Settings, client: httpx.Client | None = None) -> None:
        self.s = settings
        self.c = client or httpx.Client(timeout=60.0, follow_redirects=True)
        self.today = datetime.now(UTC).date()
        self.secrets = [
            v.get_secret_value()
            for v in (
                settings.alpaca_api_key_id,
                settings.alpaca_api_secret_key,
                settings.tiingo_api_key,
                settings.finnhub_api_key,
                settings.fred_api_key,
                settings.llm_api_key,
                settings.fmp_api_key,
                settings.massive_api_key,
            )
            if v is not None
        ]

    # -- helpers
    def _err(self, exc: Exception | httpx.Response) -> str:
        if isinstance(exc, httpx.Response):
            text = f"HTTP {exc.status_code}: {exc.text[:300]}"
        else:
            text = f"{type(exc).__name__}"
        return redact(text, self.secrets)

    def _alpaca_headers(self) -> dict[str, str]:
        assert self.s.alpaca_api_key_id
        assert self.s.alpaca_api_secret_key
        return {
            "APCA-API-KEY-ID": self.s.alpaca_api_key_id.get_secret_value(),
            "APCA-API-SECRET-KEY": self.s.alpaca_api_secret_key.get_secret_value(),
        }

    def _alpaca_bars(self, symbols: str, **params: Any) -> httpx.Response:
        q = {"symbols": symbols, "timeframe": "1Day", "adjustment": "raw", **params}
        return self.c.get(f"{ALPACA_DATA}/v2/stocks/bars", params=q, headers=self._alpaca_headers())

    def _tiingo_headers(self) -> dict[str, str]:
        assert self.s.tiingo_api_key
        return {"Authorization": f"Token {self.s.tiingo_api_key.get_secret_value()}"}

    # -- Alpaca
    def p1(self) -> CheckResult:
        t = "Alpaca: cuenta paper desde España y clave de datos"
        if not (self.s.alpaca_api_key_id and self.s.alpaca_api_secret_key):
            return CheckResult("P1", t, "SKIP", "sin claves de Alpaca")
        r = self.c.get(f"{ALPACA_PAPER}/v2/account", headers=self._alpaca_headers())
        if r.status_code != 200:
            return CheckResult("P1", t, "FAIL", self._err(r))
        acc = r.json()
        d = self._alpaca_bars("AAPL", feed="iex", start=str(self.today - timedelta(days=10)))
        det = {
            "account_status": acc.get("status"),
            "currency": acc.get("currency"),
            "data_iex_http": d.status_code,
        }
        ok = acc.get("status") == "ACTIVE" and d.status_code == 200
        return CheckResult("P1", t, "OK" if ok else "WARN", f"cuenta {acc.get('status')}", det)

    def p2(self) -> CheckResult:
        t = "Alpaca: feed=sip con end > 15 min en el plan gratuito"
        if not self.s.alpaca_api_key_id:
            return CheckResult("P2", t, "SKIP", "sin claves de Alpaca")
        end = self.today - timedelta(days=1)
        start = end - timedelta(days=10)
        vols: dict[str, Any] = {}
        for feed in ("sip", "iex"):
            r = self._alpaca_bars("AAPL,SPY", feed=feed, start=str(start), end=str(end))
            if r.status_code != 200:
                if feed == "sip":
                    return CheckResult("P2", t, "FAIL", self._err(r))
                continue
            bars = r.json().get("bars") or {}
            vols[feed] = {sym: (b[-1]["t"][:10], b[-1]["v"]) for sym, b in bars.items() if b}
        det: dict[str, Any] = {"last_bar_volume": vols}
        sip, iex = vols.get("sip", {}), vols.get("iex", {})
        if "AAPL" in sip and "AAPL" in iex and iex["AAPL"][1]:
            det["sip_over_iex_volume_AAPL"] = round(sip["AAPL"][1] / iex["AAPL"][1], 1)
        return CheckResult("P2", t, "OK", "SIP aceptado", det)

    def p3(self) -> CheckResult:
        t = "Alpaca: profundidad histórica gratuita (primera barra diaria SIP)"
        if not self.s.alpaca_api_key_id:
            return CheckResult("P3", t, "SKIP", "sin claves de Alpaca")
        first: dict[str, str | None] = {}
        for sym in ("AAPL", "SPY"):
            r = self._alpaca_bars(sym, feed="sip", start="1990-01-01", limit=1)
            if r.status_code != 200:
                return CheckResult("P3", t, "FAIL", self._err(r))
            b = (r.json().get("bars") or {}).get(sym) or []
            first[sym] = b[0]["t"][:10] if b else None
        earliest = min((d for d in first.values() if d), default=None)
        st: Status = "OK" if earliest and earliest <= "2016-01-31" else "WARN"
        return CheckResult("P3", t, st, f"primera barra {first}", {"first_bar": first})

    def p4(self) -> CheckResult:
        t = "Alpaca: barras de tickers ya excluidos"
        if not self.s.alpaca_api_key_id:
            return CheckResult("P4", t, "SKIP", "sin claves de Alpaca")
        out: dict[str, Any] = {}
        for sym, (a, b) in {
            "TWTR": ("2021-01-04", "2022-10-27"),
            "ATVI": ("2022-01-03", "2023-10-12"),
            "XLNX": ("2021-01-04", "2022-02-14"),
            "CELG": ("2018-01-02", "2019-11-20"),
        }.items():
            r = self._alpaca_bars(sym, feed="sip", start=a, end=b, limit=10000)
            if r.status_code != 200:
                out[sym] = self._err(r)
                continue
            bars = (r.json().get("bars") or {}).get(sym) or []
            out[sym] = {"bars": len(bars), "first": bars[0]["t"][:10] if bars else None}
        have = [s for s, v in out.items() if isinstance(v, dict) and v["bars"] > 0]
        st: Status = "OK" if len(have) == len(out) else ("WARN" if have else "FAIL")
        return CheckResult("P4", t, st, f"con barras: {have}", out)

    def p5(self) -> CheckResult:
        t = "Alpaca: corporate actions (dividendos y splits) en el plan gratuito"
        if not self.s.alpaca_api_key_id:
            return CheckResult("P5", t, "SKIP", "sin claves de Alpaca")
        r = self.c.get(
            f"{ALPACA_DATA}/v1/corporate-actions",
            params={
                "symbols": "AAPL,NVDA",
                "types": "cash_dividend,forward_split",
                "start": "2020-01-01",
                "end": "2024-12-31",
                "limit": 1000,
            },
            headers=self._alpaca_headers(),
        )
        if r.status_code != 200:
            return CheckResult("P5", t, "FAIL", self._err(r))
        ca = r.json().get("corporate_actions") or {}
        divs = ca.get("cash_dividends") or []
        splits = ca.get("forward_splits") or []
        det = {
            "cash_dividends": len(divs),
            "forward_splits": [
                {k: s.get(k) for k in ("symbol", "ex_date", "new_rate", "old_rate")} for s in splits
            ],
            "dividend_fields": sorted(divs[0]) if divs else [],
        }
        ok = bool(divs) and bool(splits)
        summary = f"{len(divs)} dividendos, {len(splits)} splits"
        return CheckResult("P5", t, "OK" if ok else "WARN", summary, det)

    # -- Tiingo
    def p6(self) -> CheckResult:
        t = "Tiingo: límites reales (cabeceras de la API)"
        if not self.s.tiingo_api_key:
            return CheckResult("P6", t, "SKIP", "sin clave de Tiingo")
        r = self.c.get(f"{TIINGO}/tiingo/daily/aapl", headers=self._tiingo_headers())
        if r.status_code != 200:
            return CheckResult("P6", t, "FAIL", self._err(r))
        rl = {k: v for k, v in r.headers.items() if "limit" in k.lower() or "quota" in k.lower()}
        det = {"rate_limit_headers": rl, "aapl_meta": r.json()}
        if rl:
            return CheckResult("P6", t, "OK", f"cabeceras: {rl}", det)
        msg = "la API no expone cabeceras de cuota; se usan los límites publicados con margen"
        return CheckResult("P6", t, "WARN", msg, det)

    def p7(self) -> CheckResult:
        t = "Tiingo: cobertura de tickers excluidos"
        if not self.s.tiingo_api_key:
            return CheckResult("P7", t, "SKIP", "sin clave de Tiingo")
        z = self.c.get(TIINGO_SUPPORTED_ZIP)
        if z.status_code != 200:
            return CheckResult("P7", t, "FAIL", self._err(z))
        with zipfile.ZipFile(io.BytesIO(z.content)) as zf:
            csv_text = zf.read(zf.namelist()[0]).decode("utf-8")
        cov = tiingo_coverage(csv_text, DELISTED_SAMPLE)
        listed = {k: v for k, v in cov.items() if v}
        missing = [k for k, v in cov.items() if not v]
        # Prices for 3 delisted tickers (uses 3 of the 500 unique symbols of the month).
        prices: dict[str, Any] = {}
        for sym in ("TWTR", "CELG", "EMC"):
            r = self.c.get(
                f"{TIINGO}/tiingo/daily/{sym.lower()}/prices",
                params={"startDate": "2014-01-01", "endDate": "2023-12-31"},
                headers=self._tiingo_headers(),
            )
            if r.status_code != 200:
                prices[sym] = self._err(r)
                continue
            rows = r.json()
            prices[sym] = {
                "rows": len(rows),
                "first": rows[0]["date"][:10] if rows else None,
                "last": rows[-1]["date"][:10] if rows else None,
                "fields": sorted(rows[0]) if rows else [],
            }
        det = {
            "sample": len(cov),
            "in_supported_tickers": {
                k: {"start": v.get("startDate"), "end": v.get("endDate")}
                for k, v in listed.items()
                if v
            },
            "missing": missing,
            "prices": prices,
        }
        share = len(listed) / len(cov)
        # Listing that starts at Tiingo's 2016-01-04 cut-off: history before 2016 missing.
        late = sorted(k for k, v in listed.items() if v and v.get("startDate") == "2016-01-04")
        # Ticker reuse: /prices by ticker returns the *current* instrument.
        reused = sorted(
            sym
            for sym, pr in prices.items()
            if isinstance(pr, dict)
            and pr["last"]
            and (listed.get(sym) or {}).get("endDate", "9") < pr["last"]
        )
        det.update({"history_from_2016_only": late, "ticker_reused_in_prices": reused})
        st: Status = "OK" if share >= 0.9 and not late and not reused else "WARN"
        if share < 0.5:
            st = "FAIL"
        summary = (
            f"{len(listed)}/{len(cov)} en supported_tickers; solo desde 2016: {late}; "
            f"ticker reutilizado en /prices: {reused}"
        )
        return CheckResult("P7", t, st, summary, det)

    # -- Finnhub
    def p8(self) -> CheckResult:
        t = "Finnhub gratis: calendario de resultados con hora (miembros del S&P 500)"
        if not self.s.finnhub_api_key:
            return CheckResult("P8", t, "SKIP", "sin clave de Finnhub")
        token = self.s.finnhub_api_key.get_secret_value()
        members = self._sp500_symbols()
        det: dict[str, Any] = {"members": len(members)}
        # Weekly windows: the free endpoint caps a response at ~1500 rows.
        for name, start in (
            ("past_10w", self.today - timedelta(days=70)),
            ("next_10w", self.today),
        ):
            rows: list[dict[str, Any]] = []
            capped = 0
            for k in range(0, 70, 7):
                a = start + timedelta(days=k)
                r = self.c.get(
                    f"{FINNHUB}/calendar/earnings",
                    params={"from": str(a), "to": str(a + timedelta(days=6)), "token": token},
                )
                if r.status_code != 200:
                    return CheckResult("P8", t, "FAIL", self._err(r), det)
                week = r.json().get("earningsCalendar") or []
                capped += len(week) >= 1500
                rows += [x for x in week if x.get("symbol") in members]
                time.sleep(1.1)  # free plan: 60 calls/min
            det[name] = {**finnhub_hour_stats(rows), "capped_windows": capped}
        r = self.c.get(
            f"{FINNHUB}/calendar/earnings",
            params={
                "from": str(self.today - timedelta(days=372)),
                "to": str(self.today - timedelta(days=365)),
                "token": token,
            },
        )
        det["one_year_ago_rows"] = (
            len(r.json().get("earningsCalendar") or []) if r.status_code == 200 else self._err(r)
        )
        past = det["past_10w"]
        if not past["rows"]:
            return CheckResult("P8", t, "FAIL", "sin filas del S&P 500", det)
        summary = (
            f"hora vacía: {past['empty_share']:.0%} en publicados, "
            f"{det['next_10w']['empty_share'] or 0:.0%} en próximos 10 semanas"
        )
        st: Status = "OK" if past["empty_share"] <= 0.05 else "WARN"
        return CheckResult("P8", t, st, summary, det)

    # -- EDGAR
    def p9(self) -> CheckResult:
        t = "EDGAR submissions: acceptanceDateTime e items (8-K 2.02)"
        if not self.s.sec_user_agent:
            return CheckResult("P9", t, "SKIP", "sin SEC_USER_AGENT")
        h = {"User-Agent": self.s.sec_user_agent}
        r = self.c.get(f"{SEC_DATA}/submissions/CIK0000320193.json", headers=h)
        if r.status_code != 200:
            return CheckResult("P9", t, "FAIL", self._err(r))
        data = r.json()
        rec = data["filings"]["recent"]
        forms, items, acc = rec["form"], rec.get("items"), rec.get("acceptanceDateTime")
        if items is None or acc is None:
            return CheckResult("P9", t, "FAIL", "faltan items o acceptanceDateTime", {})
        e8k = [
            (rec["filingDate"][i], acc[i])
            for i, f in enumerate(forms)
            if f == "8-K" and "2.02" in (items[i] or "")
        ]
        files = data["filings"].get("files") or []
        old: dict[str, Any] = {"files": len(files)}
        if files:
            time.sleep(0.2)
            r2 = self.c.get(f"{SEC_DATA}/submissions/{files[-1]['name']}", headers=h)
            if r2.status_code == 200:
                od = r2.json()
                f8 = [i for i, f in enumerate(od["form"]) if f == "8-K"]
                old.update(
                    {
                        "oldest_file": files[-1]["name"],
                        "has_items": "items" in od,
                        "has_acceptance": "acceptanceDateTime" in od,
                        "oldest_filing": min(od["filingDate"]) if od["filingDate"] else None,
                        "8k_with_items": sum(1 for i in f8 if od["items"][i]),
                        "8k_total": len(f8),
                    }
                )
        det = {"recent_8k_2_02": e8k[:6], "recent_8k_2_02_count": len(e8k), "older": old}
        return CheckResult("P9", t, "OK" if e8k else "WARN", f"{len(e8k)} 8-K 2.02 recientes", det)

    # -- Wikipedia
    def _sp500_symbols(self) -> set[str]:
        r = self.c.get(DATASETS_SP500_CSV)
        r.raise_for_status()
        syms = {row["Symbol"] for row in csv.DictReader(io.StringIO(r.text))}
        return syms | {x.replace(".", "-") for x in syms}

    def p10(self) -> CheckResult:
        t = "Wikipedia: tabla actual del S&P 500 (Symbol, GICS, CIK)"
        need = ["Symbol", "GICS Sector", "GICS Sub-Industry", "CIK"]
        r = self.c.get(WIKI_SP500, headers={"User-Agent": GENERIC_UA})
        det: dict[str, Any] = {"wikipedia_http": r.status_code}
        if r.status_code == 200:
            headers, rows = wikipedia_table(r.text)
            missing = [c for c in need if c not in headers]
            det.update({"headers": headers, "rows": rows, "missing": missing})
            st: Status = "OK" if not missing and 490 <= rows <= 510 else "WARN"
            return CheckResult("P10", t, st, f"{rows} filas; faltan {missing}", det)
        det["wikipedia_error"] = self._err(r)[:160]
        # Alternative: datasets/s-and-p-500-companies (ODC-PDDL, scraped from Wikipedia).
        alt = self.c.get(DATASETS_SP500_CSV)
        if alt.status_code != 200:
            return CheckResult("P10", t, "FAIL", "Wikipedia y alternativa no accesibles", det)
        rows_alt = list(csv.DictReader(io.StringIO(alt.text)))
        cols = list(rows_alt[0]) if rows_alt else []
        det["alternative"] = {
            "source": DATASETS_SP500_CSV,
            "rows": len(rows_alt),
            "columns": cols,
            "missing": [c for c in need if c not in cols],
        }
        return CheckResult(
            "P10",
            t,
            "FAIL",
            f"Wikipedia HTTP {r.status_code}; alternativa con {len(rows_alt)} filas",
            det,
        )

    # -- FRED
    def p11(self) -> CheckResult:
        t = "FRED: inicio de VXVCLS y retraso de DEXUSEU/VIXCLS"
        if not self.s.fred_api_key:
            return CheckResult("P11", t, "SKIP", "sin clave de FRED")
        key = self.s.fred_api_key.get_secret_value()
        det: dict[str, Any] = {}
        for sid in ("VXVCLS", "VIXCLS", "DEXUSEU"):
            r = self.c.get(
                f"{FRED}/series",
                params={"series_id": sid, "api_key": key, "file_type": "json"},
            )
            if r.status_code != 200:
                return CheckResult("P11", t, "FAIL", f"{sid}: {self._err(r)}")
            s = r.json()["seriess"][0]
            obs = self.c.get(
                f"{FRED}/series/observations",
                params={
                    "series_id": sid,
                    "api_key": key,
                    "file_type": "json",
                    "sort_order": "desc",
                    "limit": 10,
                },
            ).json()["observations"]
            last = next((o["date"] for o in obs if o["value"] != "."), None)
            det[sid] = {
                "observation_start": s["observation_start"],
                "last_value_date": last,
                "lag_days": (self.today - date.fromisoformat(last)).days if last else None,
                "last_updated": s.get("last_updated"),
            }
        ecb = self.c.get(ECB_EURUSD, params={"format": "csvdata", "lastNObservations": "1"})
        if ecb.status_code == 200:
            last_ecb = list(csv.DictReader(io.StringIO(ecb.text)))[-1]["TIME_PERIOD"]
            lag = (self.today - date.fromisoformat(last_ecb)).days
            det["ECB_EURUSD"] = {"last_value_date": last_ecb, "lag_days": lag}
        else:
            det["ECB_EURUSD"] = self._err(ecb)
        fx_lag = det["DEXUSEU"]["lag_days"]
        st: Status = "OK" if fx_lag is not None and fx_lag <= 3 else "WARN"
        summary = (
            f"VXVCLS desde {det['VXVCLS']['observation_start']}; DEXUSEU retraso {fx_lag} días"
        )
        return CheckResult("P11", t, st, summary, det)

    # -- LLM
    def p12(self) -> CheckResult:
        t = "LLM: plan gratuito accesible (modelos y una petición mínima)"
        if not (self.s.llm_api_key and self.s.llm_base_url):
            return CheckResult("P12", t, "SKIP", "sin LLM_API_KEY/LLM_BASE_URL")
        base = self.s.llm_base_url.rstrip("/")
        h = {"Authorization": f"Bearer {self.s.llm_api_key.get_secret_value()}"}
        r = self.c.get(f"{base}/models", headers=h)
        if r.status_code != 200:
            return CheckResult("P12", t, "FAIL", self._err(r))
        models = [m["id"] for m in r.json().get("data", [])]
        model = self.s.llm_model or next((m for m in models if "flash" in m and "lite" in m), None)
        model = model or next((m for m in models if "flash" in m), models[0] if models else None)
        det: dict[str, Any] = {"provider": self.s.llm_provider, "models": len(models)}
        if not model:
            return CheckResult("P12", t, "FAIL", "sin modelos", det)
        c = self.c.post(
            f"{base}/chat/completions",
            headers=h,
            json={
                "model": model,
                "messages": [{"role": "user", "content": "Responde solo: OK"}],
                "max_tokens": 50,
            },
        )
        det["model"] = model
        det["chat_http"] = c.status_code
        det["rate_limit_headers"] = {k: v for k, v in c.headers.items() if "ratelimit" in k.lower()}
        if c.status_code != 200:
            return CheckResult("P12", t, "FAIL", self._err(c), det)
        return CheckResult("P12", t, "OK", f"{self.s.llm_provider}: {model} responde", det)

    # -- FMP
    def p13(self) -> CheckResult:
        t = "FMP gratis: estados financieros anuales (auditoría)"
        if not self.s.fmp_api_key:
            return CheckResult("P13", t, "SKIP", "sin FMP_API_KEY: auditoría con yfinance")
        return CheckResult("P13", t, "SKIP", "pendiente de implementar con clave FMP")

    # -- Massive (ex-Polygon)
    def massive(self) -> CheckResult:
        t = "Massive (ex-Polygon) plan gratuito: auth, profundidad, resumen diario, acciones"
        if not self.s.massive_api_key:
            return CheckResult("M1", t, "SKIP", "sin MASSIVE_API_KEY")
        key = self.s.massive_api_key.get_secret_value()
        det: dict[str, Any] = {}

        def get(path: str, params: dict[str, Any] | None = None) -> httpx.Response:
            # Free plan: few calls per minute; be gentle and retry once on 429.
            r = self.c.get(f"{MASSIVE}{path}", params={**(params or {}), "apiKey": key})
            if r.status_code == 429:
                time.sleep(65)
                r = self.c.get(f"{MASSIVE}{path}", params={**(params or {}), "apiKey": key})
            time.sleep(13)
            return r

        end = self.today - timedelta(days=1)
        r = get(f"/v2/aggs/ticker/AAPL/range/1/day/2000-01-01/{end}", {"adjusted": "false"})
        if r.status_code != 200:
            return CheckResult("M1", t, "FAIL", self._err(r))
        res = r.json().get("results") or []
        det["rate_limit_headers"] = {k: v for k, v in r.headers.items() if "limit" in k.lower()}
        det["aapl_bars"] = len(res)
        det["aapl_first"] = (
            datetime.fromtimestamp(res[0]["t"] / 1000, UTC).date().isoformat() if res else None
        )
        det["aapl_last"] = (
            datetime.fromtimestamp(res[-1]["t"] / 1000, UTC).date().isoformat() if res else None
        )
        det["aapl_last_volume"] = res[-1]["v"] if res else None
        # Grouped daily for the last bar date: whole market in one call.
        if res:
            r = get(
                f"/v2/aggs/grouped/locale/us/market/stocks/{det['aapl_last']}",
                {"adjusted": "false"},
            )
            if r.status_code == 200:
                g = r.json().get("results") or []
                det["grouped_daily"] = {"date": det["aapl_last"], "tickers": len(g)}
            else:
                det["grouped_daily"] = self._err(r)
        r = get("/stocks/v1/dividends", {"ticker": "AAPL", "limit": 5})
        det["dividends"] = (
            {"rows": len(r.json().get("results") or [])} if r.status_code == 200 else self._err(r)
        )
        r = get("/stocks/v1/splits", {"ticker": "AAPL", "limit": 5})
        det["splits"] = (
            {"rows": len(r.json().get("results") or [])} if r.status_code == 200 else self._err(r)
        )
        r = get("/v3/reference/tickers", {"ticker": "TWTR", "active": "false", "market": "stocks"})
        det["delisted_twtr"] = (
            [
                {k: x.get(k) for k in ("ticker", "cik", "delisted_utc", "composite_figi")}
                for x in r.json().get("results") or []
            ]
            if r.status_code == 200
            else self._err(r)
        )
        summary = f"AAPL desde {det['aapl_first']} ({len(res)} barras)"
        return CheckResult("M1", t, "OK", summary, det)

    def run(self, only: set[str] | None = None) -> list[CheckResult]:
        checks: list[tuple[str, Callable[[], CheckResult]]] = [
            ("P1", self.p1), ("P2", self.p2), ("P3", self.p3), ("P4", self.p4),
            ("P5", self.p5), ("P6", self.p6), ("P7", self.p7), ("P8", self.p8),
            ("P9", self.p9), ("P10", self.p10), ("P11", self.p11), ("P12", self.p12),
            ("P13", self.p13), ("M1", self.massive),
        ]  # fmt: skip
        out: list[CheckResult] = []
        for cid, fn in checks:
            if only and cid not in only:
                continue
            try:
                out.append(fn())
            except Exception as exc:  # a probe failure is a result, never a crash
                msg = redact(f"{type(exc).__name__}: {exc}", self.secrets)
                # httpx errors embed URLs that may contain tokens; keep only the type
                if isinstance(exc, httpx.HTTPError):
                    msg = type(exc).__name__
                out.append(CheckResult(cid, cid, "FAIL", msg[:300]))
        return out


def write_report(results: list[CheckResult], directory: Path) -> Path:
    directory.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    path = directory / f"probe-{stamp}.json"
    path.write_text(
        json.dumps([asdict(r) for r in results], ensure_ascii=False, indent=2, default=str),
        encoding="utf-8",
    )
    return path
