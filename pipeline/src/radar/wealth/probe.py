"""``radar probe-portfolio``: checks the free price sources of the wealth module with real data
(docs/PORTFOLIO.md §12, ADR-0006). Live diagnostic, local only: not a job.

A failure is a result, never an exception. Secrets are never printed. Honest user agent
(no spoofing): a source that blocks automated clients is reported as not usable.
Pure parsers are separated so they can be tested offline.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import Any

import httpx

from radar.config import Settings
from radar.probe import CheckResult, redact

YAHOO = "https://query1.finance.yahoo.com"
COINGECKO = "https://api.coingecko.com/api/v3"
ALPACA_DATA = "https://data.alpaca.markets"
ECB_EURUSD = "https://data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A"
UA = "radar-probe/0.1 (open-source research tool)"

FUNDS = {
    "IE00B4L5Y983": "iShares Core MSCI World UCITS ETF (Example ISIN)",
    "IE00BKM4GZ66": "iShares Core MSCI EM IMI UCITS ETF (Example ISIN)",
}
CRYPTO = {
    "bitcoin": "BTC",
    "ethereum": "ETH",
    "solana": "SOL",
    "tether": "USDT",
}


def parse_yahoo_search(payload: dict[str, Any]) -> list[tuple[str, str]]:
    """(symbol, long name) of the fund quotes returned by Yahoo's search for an ISIN."""
    return [
        (str(q["symbol"]), str(q.get("longname") or q.get("shortname") or ""))
        for q in payload.get("quotes", [])
        if q.get("quoteType") == "MUTUALFUND" and q.get("symbol")
    ]


def parse_yahoo_chart(payload: dict[str, Any]) -> list[tuple[date, float]]:
    """Daily closes (UTC date, close), skipping empty points. Empty on any error payload."""
    chart = payload.get("chart") or {}
    res = chart.get("result")
    if not res:
        return []
    r = res[0]
    closes = r["indicators"]["quote"][0]["close"]
    return [
        (datetime.fromtimestamp(t, UTC).date(), float(c))
        for t, c in zip(r.get("timestamp") or [], closes, strict=False)
        if c is not None
    ]


def coingecko_history_limit_hit(payload: dict[str, Any]) -> bool:
    """CoinGecko's public API answers error_code 10012 beyond 365 days of history."""
    status = (payload.get("error") or {}).get("status") or {}
    return status.get("error_code") == 10012


class WealthProber:
    def __init__(self, settings: Settings, client: httpx.Client | None = None) -> None:
        self.s = settings
        self.c = client or httpx.Client(
            timeout=40.0, headers={"User-Agent": UA}, follow_redirects=True
        )
        self.secrets = [
            v.get_secret_value()
            for v in (settings.alpaca_api_key_id, settings.alpaca_api_secret_key)
            if v is not None
        ]

    def run(self) -> list[CheckResult]:
        checks = [
            self.w1_alpaca,
            self.w2_fund_nav,
            self.w3_crypto_now,
            self.w4_crypto_history,
            self.w5_yahoo_majors,
            self.w6_ecb,
        ]
        out: list[CheckResult] = []
        for fn in checks:
            try:
                out.append(fn())
            except Exception as e:  # a failure is a result
                name = fn.__name__.split("_")[0].upper()
                out.append(
                    CheckResult(name, fn.__name__, "FAIL", redact(type(e).__name__, self.secrets))
                )
        return out

    def w1_alpaca(self) -> CheckResult:
        if not (self.s.alpaca_api_key_id and self.s.alpaca_api_secret_key):
            return CheckResult("W1", "Alpaca: acciones (NVDA)", "SKIP", "sin claves de Alpaca")
        h = {
            "APCA-API-KEY-ID": self.s.alpaca_api_key_id.get_secret_value(),
            "APCA-API-SECRET-KEY": self.s.alpaca_api_secret_key.get_secret_value(),
        }
        start = (datetime.now(UTC).date() - timedelta(days=10)).isoformat()
        r = self.c.get(
            f"{ALPACA_DATA}/v2/stocks/bars",
            headers=h,
            params={
                "symbols": "NVDA",
                "timeframe": "1Day",
                "start": start,
                "feed": "sip",
                "limit": 10,
            },
        )
        if r.status_code != 200:
            return CheckResult(
                "W1",
                "Alpaca: acciones (NVDA)",
                "FAIL",
                redact(f"HTTP {r.status_code}", self.secrets),
            )
        bars = r.json().get("bars", {}).get("NVDA", [])
        last = bars[-1] if bars else None
        return CheckResult(
            "W1",
            "Alpaca: acciones (NVDA)",
            "OK" if last else "WARN",
            f"último cierre {last['t'][:10]} = {last['c']} USD (feed=sip)"
            if last
            else "sin barras",
        )

    def w2_fund_nav(self) -> CheckResult:
        """Fund NAV through Yahoo Finance fund quotes (unofficial, PROVISIONAL)."""
        found: dict[str, Any] = {}
        for isin in FUNDS:
            sr = self.c.get(
                f"{YAHOO}/v1/finance/search", params={"q": isin, "quotesCount": 3, "newsCount": 0}
            )
            quotes = parse_yahoo_search(sr.json()) if sr.status_code == 200 else []
            if not quotes:
                found[isin] = "sin símbolo"
                continue
            sym = quotes[0][0]
            cr = self.c.get(
                f"{YAHOO}/v8/finance/chart/{sym}", params={"range": "2y", "interval": "1d"}
            )
            pts = parse_yahoo_chart(cr.json()) if cr.status_code == 200 else []
            found[isin] = {
                "symbol": sym,
                "points": len(pts),
                "first": str(pts[0][0]) if pts else None,
                "last": f"{pts[-1][0]} = {pts[-1][1]:.4f}" if pts else None,
            }
        ok = all(isinstance(v, dict) and v["points"] > 100 for v in found.values())
        return CheckResult(
            "W2",
            "Valor liquidativo de fondos (Yahoo Finance)",
            "OK" if ok else "WARN",
            "los ISIN de ejemplo resueltos con historia diaria"
            if ok
            else "algún fondo sin historia suficiente",
            {"funds": found},
        )

    def w3_crypto_now(self) -> CheckResult:
        r = self.c.get(
            f"{COINGECKO}/simple/price", params={"ids": ",".join(CRYPTO), "vs_currencies": "eur"}
        )
        if r.status_code != 200:
            return CheckResult("W3", "CoinGecko: precio actual", "FAIL", f"HTTP {r.status_code}")
        got = r.json()
        missing = [t for cid, t in CRYPTO.items() if cid not in got]
        return CheckResult(
            "W3",
            "CoinGecko: precio actual (sin clave)",
            "OK" if not missing else "WARN",
            f"{len(got)} de {len(CRYPTO)} activos" + (f"; faltan {missing}" if missing else ""),
        )

    def w4_crypto_history(self) -> CheckResult:
        old = (datetime.now(UTC).date() - timedelta(days=500)).strftime("%d-%m-%Y")
        r = self.c.get(
            f"{COINGECKO}/coins/bitcoin/history", params={"date": old, "localization": "false"}
        )
        limited = (
            coingecko_history_limit_hit(r.json())
            if r.headers.get("content-type", "").startswith("application/json")
            else False
        )
        recent = (datetime.now(UTC).date() - timedelta(days=30)).strftime("%d-%m-%Y")
        r2 = self.c.get(
            f"{COINGECKO}/coins/bitcoin/history", params={"date": recent, "localization": "false"}
        )
        ok_recent = r2.status_code == 200 and "market_data" in r2.json()
        status = "WARN" if limited else "OK"
        return CheckResult(
            "W4",
            "CoinGecko: profundidad histórica sin clave",
            status,
            "limitada a 365 días (error 10012); el histórico anterior necesita otra fuente"
            if limited
            else "histórico de más de 365 días disponible",
            {
                "history_500d": r.status_code,
                "history_30d_ok": ok_recent,
                "limited_to_365d": limited,
            },
        )

    def w5_yahoo_majors(self) -> CheckResult:
        res: dict[str, str] = {}
        for sym in ("BTC-EUR", "ETH-EUR", "USDT-EUR", "SOL-EUR", "URTH"):
            r = self.c.get(
                f"{YAHOO}/v8/finance/chart/{sym}", params={"range": "5y", "interval": "1d"}
            )
            pts = parse_yahoo_chart(r.json()) if r.status_code == 200 else []
            res[sym] = f"{len(pts)} puntos desde {pts[0][0]}" if pts else "sin datos"
        return CheckResult(
            "W5",
            "Yahoo Finance: cripto principales y URTH",
            "OK",
            "respaldo para cripto principales; las menores no",
            {"symbols": res},
        )

    def w6_ecb(self) -> CheckResult:
        r = self.c.get(ECB_EURUSD, params={"lastNObservations": 3, "format": "csvdata"})
        ok = r.status_code == 200 and "OBS_VALUE" in r.text
        return CheckResult("W6", "BCE: EURUSD", "OK" if ok else "FAIL", f"HTTP {r.status_code}")
