from __future__ import annotations

from radar.probe import finnhub_hour_stats, redact, tiingo_coverage, wikipedia_table

WIKI_HTML = """
<table class="wikitable" id="other"><tr><th>Nope</th></tr></table>
<table class="wikitable sortable" id="constituents">
<tbody>
<tr><th>Symbol</th><th>Security</th><th>GICS Sector</th><th>GICS <br/>Sub-Industry</th>
<th>CIK</th></tr>
<tr><td>MMM</td><td>3M</td><td>Industrials</td><td>Conglomerates</td><td>0000066740</td></tr>
<tr><td>AOS</td><td>A. O. Smith</td><td>Industrials</td><td>Building</td><td>0000091142</td></tr>
</tbody></table>
"""


def test_wikipedia_table_reads_headers_and_rows_of_target_table() -> None:
    headers, rows = wikipedia_table(WIKI_HTML)
    assert headers == ["Symbol", "Security", "GICS Sector", "GICS Sub-Industry", "CIK"]
    assert rows == 2


def test_wikipedia_table_missing() -> None:
    assert wikipedia_table("<html></html>") == ([], 0)


def test_finnhub_hour_stats_counts_empty_hours() -> None:
    rows = [{"hour": "bmo"}, {"hour": "amc"}, {"hour": ""}, {"hour": None}]
    stats = finnhub_hour_stats(rows)
    assert stats["rows"] == 4
    assert stats["empty_share"] == 0.5
    assert stats["hour_values"] == {"bmo": 1, "amc": 1, "": 2}


def test_finnhub_hour_stats_empty() -> None:
    assert finnhub_hour_stats([])["empty_share"] is None


def test_tiingo_coverage_keeps_earliest_stock_listing() -> None:
    csv_text = (
        "ticker,exchange,assetType,priceCurrency,startDate,endDate\n"
        "EMC,NYSE,Stock,USD,1988-12-16,2016-09-15\n"
        "EMC,NYSE,Stock,USD,2023-05-15,2023-12-29\n"
        "EMC,NYSE,ETF,USD,1980-01-01,1990-01-01\n"
        "AAPL,NASDAQ,Stock,USD,1980-12-12,2026-11-11\n"
    )
    cov = tiingo_coverage(csv_text, ["emc", "XXXX"])
    assert cov["XXXX"] is None
    assert cov["EMC"] is not None
    assert cov["EMC"]["startDate"] == "1988-12-16"


def test_redact_hides_every_secret() -> None:
    assert redact("token=abc&key=xyz", ["abc", "xyz", ""]) == "token=***&key=***"
