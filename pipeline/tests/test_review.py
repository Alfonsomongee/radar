"""Devil's-advocate review of new signals (ADR-0016): filing selection, sections, schema,
which signals are reviewed, caps and the Telegram text. No network."""

from __future__ import annotations

import json
from datetime import UTC, date, datetime
from typing import Any

import httpx
import pytest

from radar.ledger.store import LocalLedger, MemoryLedger
from radar.llm.client import LlmClient
from radar.llm.review import (
    MAX_8K,
    NEWS_LABEL,
    PROMPT_VERSION,
    RADAR_LABEL,
    SYSTEM,
    filing_sections,
    news_section,
    pending_signals,
    radar_section,
    run_reviews,
    select_review_filings,
    validate,
)
from radar.notify.messages import review_summary
from radar.storage.parquet_store import DataStore

NOW = datetime(2026, 11, 14, 11, 0, tzinfo=UTC)
TODAY = NOW.date()


def _row(form: str, acc: str, filed: str, items_: str = "", doc: str = "d.htm") -> dict[str, Any]:
    return {"form": form, "accessionNumber": acc, "filingDate": filed, "items": items_,
            "primaryDocument": doc}  # fmt: skip


ROWS = [
    _row("8-K", "k8-new", "2026-11-09", "5.02,9.01"),
    _row("10-Q", "q3", "2026-10-30", doc="q3.htm"),
    _row("8-K", "k8-earn", "2026-10-29", "2.02,9.01"),
    _row("10-K", "k25", "2026-02-01", doc="k.htm"),
    _row("8-K", "k8-old", "2026-06-01", "8.01"),
    _row("10-Q/A", "qa", "2026-11-10"),
]

TENQ = """<html><body>
<p>Item 1. Financial Statements</p><p>…</p>
<p>Item 2. Management's Discussion</p><p>Orders fell 12% in the quarter.</p>
<p>Item 3. Quantitative</p><p>…</p>
<p>PART II</p><p>Item 1A. Risk Factors</p><p>A new antitrust investigation was opened.</p>
<p>Item 5. Other</p><p>…</p></body></html>"""


def test_select_review_filings_keeps_what_changed_since_the_10k() -> None:
    sel = select_review_filings(ROWS, TODAY)
    assert sel.tenk is not None
    assert sel.tenk.accession == "k25"
    assert sel.tenq is not None
    assert sel.tenq.accession == "q3"
    assert [f.accession for f, _ in sel.eightk] == ["k8-new", "k8-earn"]  # k8-old > 120 days
    assert sel.accessions() == ["k25", "q3", "k8-new", "k8-earn"]


def test_select_review_filings_drops_a_10q_older_than_the_10k_and_caps_8ks() -> None:
    rows = [_row("10-Q", "q-old", "2026-01-01"), _row("10-K", "k", "2026-02-01")]
    rows += [_row("8-K", f"e{i}", f"2026-11-0{i}") for i in range(1, 9)]
    sel = select_review_filings(rows, TODAY)
    assert sel.tenq is None
    assert len(sel.eightk) == MAX_8K
    assert sel.eightk[0][0].accession == "e8"


class FakeSource:
    def __init__(self, fail: bool = False) -> None:
        self.fail = fail
        self.asked: list[str] = []

    def recent(self, cik: str) -> list[dict[str, Any]]:
        if self.fail:
            raise httpx.ConnectError("down")
        return ROWS

    def document(self, cik: str, accession: str, name: str) -> str:
        self.asked.append(f"{accession}/{name}")
        if accession == "q3":
            return TENQ
        return f"<html><body><p>Document {name} of {accession}.</p></body></html>"

    def files(self, cik: str, accession: str) -> list[str]:
        return ["d.htm", "ex99-1.htm"] if accession == "k8-earn" else ["d.htm"]


def test_filing_sections_read_10q_risk_changes_mdna_and_recent_8ks() -> None:
    src = FakeSource()
    secs = filing_sections(src, "1", select_review_filings(ROWS, TODAY))
    labels = [s.source for s in secs]
    assert labels == ["q3#PartII-Item1A", "q3#Item2", "k8-new#8-K", "k8-earn#8-K"]
    assert "antitrust" in secs[0].text
    assert "Orders fell" in secs[1].text
    assert "k8-earn/ex99-1.htm" in src.asked  # earnings 8-K: the press release
    assert "k25/k.htm" not in src.asked  # the 10-K is only read when there is no newer 10-Q


def test_news_section_dedupes_and_orders_newest_first() -> None:
    news = [{"datetime": 1794700000, "source": "A", "headline": "Old story", "summary": ""},
            {"datetime": 1794800000, "source": "B", "headline": "New story",
             "summary": "x" * 900},
            {"datetime": 1794750000, "source": "C", "headline": "New story",
             "summary": ""}]  # fmt: skip
    s = news_section(news, date(2026, 10, 15), TODAY)
    assert s is not None
    assert s.source == NEWS_LABEL
    lines = s.text.splitlines()
    assert len(lines) == 2
    assert "New story" in lines[0]
    assert "Old story" in lines[1]
    assert len(lines[0]) < 400  # summaries are clipped
    assert news_section([], TODAY, TODAY) is None


def test_radar_section_states_flags_and_alarms_as_facts() -> None:
    s = radar_section({"flags": ["lottery"], "sue": -2.5, "days_to_cover": 7.2, "si_date": "x"},
                      [{"kind": "material_weakness", "phrase": "was not effective",
                        "form": "10-K", "file_date": "2026-02-01"}])  # fmt: skip
    assert s is not None
    assert s.source == RADAR_LABEL
    assert "lottery" in s.text
    assert "-2.5" in s.text
    assert "7.2 days" in s.text
    assert "material_weakness" in s.text
    assert radar_section(None, []) is None


def _review(source: str = "q3#Item2", severity: str = "high") -> dict[str, Any]:
    return {"objections": [{"objection": "Los pedidos caen un 12 %.", "severity": severity,
                            "kind": "guidance_demand", "source": source}],
            "strongest": "Caída de pedidos.", "checks_before_executing": ["Leer el 10-Q"],
            "no_material_objection": False, "confidence": "medium"}  # fmt: skip


def test_validate_requires_known_labels_and_the_schema() -> None:
    labels = ["q3#Item2", NEWS_LABEL]
    assert validate(json.dumps(_review()), labels).objections[0].severity == "high"
    with pytest.raises(ValueError, match="unknown source"):
        validate(json.dumps(_review("made#up")), labels)
    bad = _review()
    bad["objections"][0]["severity"] = "critical"
    with pytest.raises(ValueError, match="schema"):
        validate(json.dumps(bad), labels)
    with pytest.raises(ValueError, match="invalid JSON"):
        validate("nope", labels)


def test_prompt_asks_only_for_reasons_not_to_buy_without_targets() -> None:
    assert "reasons NOT to execute" in SYSTEM
    assert "no price targets" in SYSTEM
    assert "Never invent problems" in SYSTEM
    assert "Spanish" in SYSTEM


SIGS = [
    {"id": "s1", "symbol": "AAA", "as_of": "2026-11-13", "blocked_by": None, "score": 1},
    {"id": "s2", "symbol": "BBB", "as_of": "2026-11-13", "blocked_by": None, "score": 3},
    {"id": "s3", "symbol": "SHD", "as_of": "2026-11-13", "blocked_by": "M6", "score": 9},
    {"id": "s0", "symbol": "OLD", "as_of": "2026-11-06", "blocked_by": None, "score": 9},
]


def test_pending_signals_are_this_weeks_operable_ones_not_yet_reviewed() -> None:
    assert [r["id"] for r in pending_signals(SIGS, [], NOW)] == ["s2", "s1"]
    done = [{"signal_id": "s2", "prompt_version": PROMPT_VERSION, "review": {"x": 1}},
            {"signal_id": "s1", "prompt_version": PROMPT_VERSION, "review": None}]  # fmt: skip
    assert [r["id"] for r in pending_signals(SIGS, done, NOW)] == ["s1"]  # failed: again
    assert [r["id"] for r in pending_signals(SIGS, [], NOW, ["AAA"])] == ["s1"]
    late = datetime(2026, 12, 1, tzinfo=UTC)
    assert pending_signals(SIGS, [], late) == []  # an old week is never reviewed
    assert pending_signals([], [], NOW) == []


def _client(contents: list[tuple[int, str]]) -> LlmClient:
    it = iter(contents)

    def handler(req: httpx.Request) -> httpx.Response:
        status, content = next(it)
        if status != 200:
            return httpx.Response(status, text="err")
        body = {"choices": [{"message": {"content": content}}],
                "usage": {"prompt_tokens": 50, "completion_tokens": 5}}  # fmt: skip
        return httpx.Response(200, json=body)

    return LlmClient("https://x/v1/", "k", "model-x", sleep=lambda _: None,
                     client=httpx.Client(transport=httpx.MockTransport(handler)))  # fmt: skip


def _no_news(sym: str, a: date, b: date) -> list[dict[str, Any]]:
    return []


def _ctx(sym: str, as_of: str) -> tuple[dict[str, Any] | None, list[dict[str, Any]]]:
    return {"flags": ["crowded_short"]}, []


def test_run_reviews_stores_one_row_per_signal_with_sources_and_cost() -> None:
    pend = pending_signals(SIGS, [], NOW)
    res = run_reviews(pend, {"AAA": "1", "BBB": "2"}, FakeSource(), _no_news, _ctx,
                      _client([(200, json.dumps(_review()))] * 2), [], 0, 10, NOW)  # fmt: skip
    assert res.reviewed == ["BBB", "AAA"]
    row = res.rows[0]
    assert row["signal_id"] == "s2"
    assert row["prompt_version"] == PROMPT_VERSION
    assert row["review"]["objections"][0]["severity"] == "high"
    assert {s["source"] for s in row["sources"]} >= {"q3#Item2", RADAR_LABEL}
    assert row["accession_nos"][:2] == ["k25", "q3"]
    assert row["requests"] == 1


def test_run_reviews_stops_at_the_daily_cap() -> None:
    pend = pending_signals(SIGS, [], NOW)
    res = run_reviews(pend, {"AAA": "1", "BBB": "2"}, FakeSource(), _no_news, _ctx,
                      _client([(200, json.dumps(_review()))]), [], 8, 10, NOW)  # fmt: skip
    assert res.reviewed == ["BBB"]
    assert res.stopped is not None
    assert "tope diario" in res.stopped


def test_run_reviews_survives_an_edgar_error_with_news_and_context() -> None:
    pend = pending_signals(SIGS, [], NOW, ["AAA"])
    ok = _review(RADAR_LABEL, "medium")
    res = run_reviews(pend, {"AAA": "1"}, FakeSource(fail=True), _no_news, _ctx,
                      _client([(200, json.dumps(ok))]), [], 0, 10, NOW)  # fmt: skip
    assert "AAA" in res.errors
    assert res.reviewed == ["AAA"]
    assert [s["source"] for s in res.rows[0]["sources"]] == [RADAR_LABEL]


def test_run_reviews_skips_a_signal_with_nothing_to_read() -> None:
    pend = pending_signals(SIGS, [], NOW, ["AAA"])
    res = run_reviews(pend, {}, FakeSource(), _no_news, lambda s, a: (None, []),
                      _client([]), [], 0, 10, NOW)  # fmt: skip
    assert res.rows == []
    assert "sin documentos" in res.errors["AAA"]


def test_review_summary_is_short_and_says_it_is_informative() -> None:
    rows = [{"symbol": "AAA", "review": _review()},
            {"symbol": "BBB", "review": {**_review(), "objections": [],
                                         "no_material_objection": True,
                                         "strongest": "Nada material."}},
            {"symbol": "CCC", "review": None, "error": "429"}]  # fmt: skip
    text = review_summary(rows)
    assert "solo informativa" in text
    assert "AAA: objeciones 1 alta" in text
    assert "BBB: sin objeciones materiales" in text
    assert "CCC: revisión fallida" in text
    assert "O4" in text


def test_ledgers_filter_with_select_eq(tmp_path: Any) -> None:
    rows = [{"as_of": "2026-11-13", "symbol": "A", "x": 1},
            {"as_of": "2026-11-13", "symbol": "B", "x": 2},
            {"as_of": "2026-11-06", "symbol": "A", "x": 3}]  # fmt: skip
    for led in (MemoryLedger(), LocalLedger(DataStore(tmp_path, None))):
        led.upsert("scores_weekly", rows, "as_of,symbol")
        got = led.select_eq("scores_weekly", {"as_of": "2026-11-13", "symbol": "A"})
        assert [r["x"] for r in got] == [1]
        with pytest.raises(ValueError, match="insert-only"):
            led.upsert("signals", [{"id": "s"}], "id")
