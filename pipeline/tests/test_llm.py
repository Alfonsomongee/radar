"""LLM analyst (SPEC §7): section extraction, filing selection, validation, caps and
cache. No network: the provider is an ``httpx.MockTransport``."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

import httpx
import pytest

from radar.llm.analyst import (
    StepConfig,
    analyze,
    cache_key,
    exhibit_991,
    gate,
    requests_today,
    run_step,
    select_filings,
    select_symbols,
    validate,
)
from radar.llm.client import FallbackClient, LlmClient, LlmError
from radar.llm.pricing import (
    Budget,
    BudgetExceeded,
    Price,
    request_cost,
    spent_this_month,
    worst_case_cost,
)
from radar.llm.prompts import PROMPT_VERSION, SYSTEM
from radar.llm.sections import Section, clip, html_to_text, items

NOW = datetime(2026, 11, 14, 9, 0, tzinfo=UTC)

TENK = """<html><head><style>p{}</style></head><body>
<div style="display:none"><ix:header><ix:hidden>hidden fact</ix:hidden></ix:header></div>
<table><tr><td>Item 1.</td><td>Business</td><td>3</td></tr>
<tr><td>Item 1A.</td><td>Risk Factors</td><td>9</td></tr>
<tr><td>Item 7.</td><td>Management&#8217;s Discussion</td><td>20</td></tr></table>
<p>PART I</p>
<p>Item 1.&#160;&#160;&#160;Business</p><p>The Company designs widgets and sells services.</p>
<p>Item 1A. Risk Factors</p><p>Competition is intense.</p><p>Supply chains may fail.</p>
<p>Item 1B. Unresolved Staff Comments</p><p>None.</p>
<p>ITEM 7. MANAGEMENT&#8217;S DISCUSSION AND ANALYSIS</p><p>Revenue grew 8%.</p>
<p>Item 8. Financial Statements</p><p>…</p>
</body></html>"""


def test_html_to_text_drops_hidden_xbrl_and_styles() -> None:
    t = html_to_text(TENK)
    assert "hidden fact" not in t
    assert "p{}" not in t
    assert "Item 1. Business" in t  # nbsp normalised
    assert "Management\u2019s" in t  # &#8217; unescaped


def test_items_take_the_body_not_the_table_of_contents() -> None:
    k = items(html_to_text(TENK))
    assert "designs widgets" in k["1"]
    assert "Supply chains" in k["1A"]
    assert "Unresolved" not in k["1A"]  # 1B is its own item
    assert "Revenue grew" in k["7"]
    assert "1B" in k


def test_clip_marks_truncation() -> None:
    assert clip("abc", 10) == "abc"
    out = clip("line one\nline two\nline three", 20)
    assert out.endswith("[…recortado]")
    assert len(out) < 40


def _row(form: str, acc: str, filed: str, items_: str = "", doc: str = "d.htm") -> dict[str, Any]:
    return {"form": form, "accessionNumber": acc, "filingDate": filed, "items": items_,
            "primaryDocument": doc}  # fmt: skip


ROWS = [
    _row("8-K", "a-8k-other", "2026-11-09", "8.01,9.01"),
    _row("10-K", "a-10k-26", "2026-11-03", doc="k26.htm"),
    _row("8-K", "a-8k-q4", "2026-11-02", "2.02,9.01"),
    _row("10-Q", "a-10q-q3", "2026-07-31"),
    _row("10-K/A", "a-10ka", "2026-02-01"),
    _row("10-K", "a-10k-25", "2025-10-31"),
    _row("10-K", "a-10k-24", "2024-11-01"),
]


def test_select_filings_latest_and_prior() -> None:
    sel = select_filings(ROWS)
    assert sel is not None
    assert sel.tenk.accession == "a-10k-26"
    assert sel.tenk.document == "k26.htm"
    assert sel.prior_tenk is not None
    assert sel.prior_tenk.accession == "a-10k-25"  # amendments ignored
    assert sel.tenq is not None
    assert sel.tenq.accession == "a-10q-q3"
    assert sel.earnings is not None
    assert sel.earnings.accession == "a-8k-q4"  # Item 2.02 only
    assert sel.accessions() == ["a-10k-26", "a-10k-25", "a-10q-q3", "a-8k-q4"]


def test_select_filings_without_10k() -> None:
    assert select_filings([_row("10-Q", "x", "2026-01-01")]) is None


def test_exhibit_991_names() -> None:
    assert exhibit_991(["aapl-20261102.htm", "a8-kex991q4202609262026.htm"]) == (
        "a8-kex991q4202609262026.htm"
    )
    assert exhibit_991(["d123ex99-1.htm"]) == "d123ex99-1.htm"
    assert exhibit_991(["ex99_01.html"]) == "ex99_01.html"
    assert exhibit_991(["ex9910.htm", "ex99-2.htm", "r1.htm"]) is None


def test_cache_key_changes_with_any_input() -> None:
    base = cache_key("AAA", ["1", "2"], "v1", "m")
    assert base == cache_key("AAA", ["1", "2"], "v1", "m")
    assert base != cache_key("AAA", ["1", "3"], "v1", "m")  # new filing
    assert base != cache_key("AAA", ["1", "2"], "v2", "m")
    assert base != cache_key("AAA", ["1", "2"], "v1", "n")


def _report(source: str = "acc1#Item1A") -> dict[str, Any]:
    return {
        "business_model": "Fabrica widgets.",
        "revenue_drivers": [{"driver": "Widgets", "share_hint": "~60 %", "source": "acc1#Item1"}],
        "moat": {"type": "marca", "evidence": "…", "durability": "high", "source": "acc1#Item1"},
        "key_risks": [{"risk": "Competencia", "severity": "medium", "new_vs_prior_year": False,
                       "source": source}],
        "last_quarter": {"summary": "…", "guidance_change": "none", "source": "acc2#Ex99.1"},
        "bull_case": ["a"], "bear_case": ["b"], "thesis_invalidators": ["c"], "red_flags": [],
        "confidence": "medium",
    }  # fmt: skip


LABELS = ["acc1#Item1", "acc1#Item1A", "acc2#Ex99.1"]


def test_validate_accepts_the_spec_schema() -> None:
    rep = validate(json.dumps(_report()), LABELS)
    assert rep.confidence == "medium"


@pytest.mark.parametrize(
    "mutate",
    [
        lambda r: r.pop("bear_case"),
        lambda r: r.update(confidence="very high"),
        lambda r: r.update(extra="x"),
        lambda r: r["last_quarter"].update(guidance_change="up"),
    ],
)
def test_validate_rejects_schema_violations(mutate: Any) -> None:
    r = _report()
    mutate(r)
    with pytest.raises(ValueError, match="schema"):
        validate(json.dumps(r), LABELS)


def test_validate_rejects_invented_sources_and_bad_json() -> None:
    with pytest.raises(ValueError, match="unknown source"):
        validate(json.dumps(_report("acc9#Item7")), LABELS)
    with pytest.raises(ValueError, match="invalid JSON"):
        validate("not json", LABELS)


def test_prompt_forbids_recommendations_and_hides_scores() -> None:
    assert "Do not recommend buying, selling" in SYSTEM
    assert "not told any score" in SYSTEM


# --- client and retries ----------------------------------------------------------


def _client(responses: list[tuple[int, Any]], seen: list[dict[str, Any]]) -> LlmClient:
    it = iter(responses)

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append(json.loads(req.content))
        assert req.headers["Authorization"] == "Bearer k"
        status, content = next(it)
        if status != 200:
            return httpx.Response(status, text="err k")
        body = {"choices": [{"message": {"content": content}}],
                "usage": {"prompt_tokens": 100, "completion_tokens": 10}}  # fmt: skip
        return httpx.Response(200, json=body)

    return LlmClient("https://x/v1/", "k", "model-x", sleep=lambda _: None,
                     client=httpx.Client(transport=httpx.MockTransport(handler)))  # fmt: skip


SECTIONS = [Section(lbl, lbl, "text") for lbl in LABELS]


def test_client_sends_json_mode_and_reads_usage() -> None:
    seen: list[dict[str, Any]] = []
    out = analyze("AAA", SECTIONS, _client([(200, json.dumps(_report()))], seen))
    assert out.report is not None
    assert out.error is None
    assert out.requests == 1
    assert (out.prompt_tokens, out.completion_tokens) == (100, 10)
    assert seen[0]["model"] == "model-x"
    assert seen[0]["response_format"] == {"type": "json_object"}
    assert "### SOURCE: acc1#Item1A" in seen[0]["messages"][1]["content"]


def test_one_retry_on_invalid_output_then_success() -> None:
    seen: list[dict[str, Any]] = []
    out = analyze("AAA", SECTIONS, _client([(200, "{}"), (200, json.dumps(_report()))], seen))
    assert out.report is not None
    assert out.requests == 2
    assert "previous answer was rejected" in seen[1]["messages"][1]["content"]


def test_gives_up_after_one_retry() -> None:
    out = analyze("AAA", SECTIONS, _client([(200, "{}"), (200, "nope")], []))
    assert out.report is None
    assert out.error is not None
    assert out.requests == 2


def test_429_is_not_retried() -> None:
    out = analyze("AAA", SECTIONS, _client([(429, None)], []))
    assert out.rate_limited
    assert out.requests == 1


def test_5xx_backs_off_then_succeeds() -> None:
    seen: list[dict[str, Any]] = []
    out = analyze("AAA", SECTIONS, _client([(503, None), (200, json.dumps(_report()))], seen))
    assert out.report is not None
    assert len(seen) == 2


def test_http_error_redacts_key() -> None:
    c = _client([(500, None)] * 3, [])
    with pytest.raises(LlmError) as e:
        c.complete("s", "u")
    assert "k" not in str(e.value).split(":", 1)[1].replace("***", "")


# --- gate, caps, selection and the step ------------------------------------------


def test_gate_free_and_paid_providers() -> None:
    assert gate(StepConfig("gemini", "m", 200, 0)) is None
    assert gate(StepConfig("Groq", "m", 100, 0)) is None
    assert "LLM_MONTHLY_BUDGET_USD = 0" in (gate(StepConfig("deepseek", "m", 200, 0)) or "")
    assert gate(StepConfig("deepseek", "m", 200, 5)) is not None  # no tariffs: refuse
    assert "LLM_MAX_REQUESTS_PER_DAY" in (gate(StepConfig("gemini", "m", None, 0)) or "")
    assert gate(StepConfig(None, "m", 200, 0)) is not None


def test_requests_today_counts_utc_day() -> None:
    rows = [{"requests": 2, "created_at": "2026-11-14T01:00:00+00:00"},
            {"requests": 1, "created_at": "2026-11-13T23:59:00+00:00"}]  # fmt: skip
    assert requests_today(rows, NOW) == 2


def test_select_symbols_order() -> None:
    sig = [{"symbol": "OLD", "as_of": "2026-11-06", "blocked_by": None, "score": 9},
           {"symbol": "SHD", "as_of": "2026-11-13", "blocked_by": "M6", "score": 9},
           {"symbol": "OP", "as_of": "2026-11-13", "blocked_by": None, "score": 1}]  # fmt: skip
    wl = [{"symbol": "W1", "as_of": "2026-11-13", "conv_rank": 80},
          {"symbol": "W2", "as_of": "2026-11-13", "conv_rank": 95},
          {"symbol": "W0", "as_of": "2026-11-06", "conv_rank": 99}]  # fmt: skip
    pos = [{"symbol": "POS", "status": "open"}, {"symbol": "CLO", "status": "closed"},
           {"symbol": "OP", "status": "open"}]  # fmt: skip
    assert select_symbols(sig, wl, pos) == ["POS", "OP", "SHD", "W2", "W1"]


class FakeSource:
    def __init__(self) -> None:
        self.docs = 0

    def recent(self, cik: str) -> list[dict[str, Any]]:
        return [_row("10-K", f"{cik}-k", "2026-11-03", doc="k.htm")]

    def document(self, cik: str, accession: str, name: str) -> str:
        self.docs += 1
        return TENK

    def files(self, cik: str, accession: str) -> list[str]:
        return []


def _ok_report(cik: str) -> str:
    r = _report(f"{cik}-k#Item1A")
    r["revenue_drivers"][0]["source"] = f"{cik}-k#Item1"
    r["moat"]["source"] = f"{cik}-k#Item1"
    r["last_quarter"]["source"] = f"{cik}-k#Item7"
    return json.dumps(r)


def test_step_uses_cache_and_skips_unknown() -> None:
    src = FakeSource()
    key = cache_key("AAA", ["1-k"], PROMPT_VERSION, "model-x")
    existing = [{"cache_key": key, "report": {"x": 1}, "requests": 1,
                 "created_at": "2026-11-01T00:00:00+00:00"}]  # fmt: skip
    res = run_step(["AAA", "BBB", "NOCIK"], {"AAA": "1", "BBB": "2"}, src,
                   _client([(200, _ok_report("2"))], []), existing, 200, NOW)  # fmt: skip
    assert res.cached == ["AAA"]
    assert res.analysed == ["BBB"]
    assert res.skipped == ["NOCIK"]
    assert src.docs == 1  # the cached company's filings are not downloaded
    (row,) = res.rows
    assert row["accession_nos"] == ["2-k"]
    assert row["report"] is not None
    assert row["error"] is None
    assert row["cost_usd"] == 0


def test_step_retries_cached_errors_and_stops_at_cap() -> None:
    key = cache_key("AAA", ["1-k"], PROMPT_VERSION, "model-x")
    existing = [{"cache_key": key, "report": None, "error": "x", "requests": 2,
                 "created_at": "2026-11-14T08:00:00+00:00"}]  # fmt: skip
    res = run_step(["AAA", "BBB"], {"AAA": "1", "BBB": "2"}, FakeSource(),
                   _client([(200, _ok_report("1"))], []), existing, 4, NOW)  # fmt: skip
    assert res.analysed == ["AAA"]
    assert res.rows[0]["requests"] == 3  # earlier today's attempts still count
    assert res.stopped is not None
    assert "tope diario" in res.stopped  # 2 + 1 used, BBB would need up to 2 more


def test_step_stops_on_429() -> None:
    res = run_step(["AAA", "BBB"], {"AAA": "1", "BBB": "2"}, FakeSource(),
                   _client([(429, None)], []), [], 200, NOW)  # fmt: skip
    assert res.failed == ["AAA"]
    assert res.stopped is not None
    assert "429" in res.stopped
    assert res.rows[0]["error"] == "HTTP 429"


class BrokenSource(FakeSource):
    def recent(self, cik: str) -> list[dict[str, Any]]:
        if cik == "1":
            raise RuntimeError("edgar down")
        return super().recent(cik)


def test_step_isolates_edgar_errors_per_company() -> None:
    res = run_step(["AAA", "BBB"], {"AAA": "1", "BBB": "2"}, BrokenSource(),
                   _client([(200, _ok_report("2"))], []), [], 200, NOW)  # fmt: skip
    assert "edgar down" in res.errors["AAA"]
    assert res.analysed == ["BBB"]


# --- paid backup (DeepSeek) and the monthly hard cap ------------------------------

PRICE = Price(Decimal("0.30"), Decimal("1.20"))  # per 1M tokens


def _paid(
    responses: list[tuple[int, Any]],
    seen: list[dict[str, Any]],
    budget: Budget,
    *,
    model: str = "backup-m",
    usage: tuple[int, int] = (10_000, 2_000),
) -> LlmClient:
    it = iter(responses)

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append(json.loads(req.content))
        status, content = next(it)
        if status != 200:
            return httpx.Response(status, text="err")
        body = {"choices": [{"message": {"content": content}}],
                "usage": {"prompt_tokens": usage[0], "completion_tokens": usage[1]}}  # fmt: skip
        return httpx.Response(200, json=body)

    return LlmClient("https://b/", "k", model, sleep=lambda _: None, price=PRICE, budget=budget,
                     max_tokens=6000, extra_body={"thinking": {"type": "disabled"}},
                     client=httpx.Client(transport=httpx.MockTransport(handler)))  # fmt: skip


def test_request_cost_uses_cache_miss_and_output_rates() -> None:
    # 10k in at 0.30 + 2k out at 1.20 per million
    assert request_cost(PRICE, 10_000, 2_000) == Decimal("0.0054")


def test_worst_case_cost_overestimates_tokens() -> None:
    # 30k chars -> 10k tokens (3 chars per token) + 6000 output tokens
    assert worst_case_cost(PRICE, 30_000, 6000) == Decimal("0.0102")


def test_budget_check_refuses_when_worst_case_does_not_fit() -> None:
    b = Budget(Decimal("0.01"), Decimal("0.001"))
    with pytest.raises(BudgetExceeded):
        b.check(PRICE, 30_000, 6000)  # needs 0.0102, only 0.009 left
    Budget(Decimal("0.02"), Decimal("0.001")).check(PRICE, 30_000, 6000)


def test_spent_this_month_ignores_other_months() -> None:
    rows = [{"cost_usd": 0.5, "created_at": "2026-11-02T00:00:00+00:00"},
            {"cost_usd": 0.25, "created_at": "2026-11-13T00:00:00+00:00"},
            {"cost_usd": 9, "created_at": "2026-10-31T23:59:00+00:00"}]  # fmt: skip
    assert spent_this_month(rows, NOW) == Decimal("0.75")


def test_backup_runs_only_after_persistent_5xx_and_records_cost_and_model() -> None:
    seen_a: list[dict[str, Any]] = []
    seen_b: list[dict[str, Any]] = []
    budget = Budget(Decimal(2))
    primary = _client([(503, None)] * 3, seen_a)
    backup = _paid([(200, json.dumps(_report()))], seen_b, budget)
    out = analyze("AAA", SECTIONS, FallbackClient(primary, backup))
    assert out.report is not None
    assert len(seen_a) == 3  # first try + the two backoffs, all 503
    assert out.model == "backup-m"
    assert out.cost_usd == Decimal("0.0054") == budget.spent
    assert seen_b[0]["thinking"] == {"type": "disabled"}
    assert seen_b[0]["max_tokens"] == 6000
    assert seen_b[0]["response_format"] == {"type": "json_object"}


def test_backup_is_not_used_when_primary_answers() -> None:
    seen_b: list[dict[str, Any]] = []
    budget = Budget(Decimal(2))
    out = analyze("AAA", SECTIONS, FallbackClient(
        _client([(200, json.dumps(_report()))], []), _paid([], seen_b, budget)))  # fmt: skip
    assert out.report is not None
    assert out.model == "model-x"
    assert seen_b == []
    assert out.cost_usd == 0


def test_429_on_primary_never_falls_back() -> None:
    seen_b: list[dict[str, Any]] = []
    out = analyze("AAA", SECTIONS, FallbackClient(
        _client([(429, None)], []), _paid([], seen_b, Budget(Decimal(2)))))  # fmt: skip
    assert out.rate_limited
    assert seen_b == []


def test_429_on_backup_stops_as_rate_limited() -> None:
    out = analyze("AAA", SECTIONS, FallbackClient(
        _client([(503, None)] * 3, []), _paid([(429, None)], [], Budget(Decimal(2)))))  # fmt: skip
    assert out.rate_limited


def test_exhausted_budget_blocks_the_request_before_sending_it() -> None:
    seen_b: list[dict[str, Any]] = []
    budget = Budget(Decimal("0.005"))  # worst case for this prompt is ~0.0072 + input
    out = analyze("AAA", SECTIONS, FallbackClient(
        _client([(503, None)] * 3, []), _paid([], seen_b, budget)))  # fmt: skip
    assert out.budget_exhausted
    assert out.report is None
    assert out.requests == 0
    assert seen_b == []
    assert "presupuesto mensual" in (out.error or "")


def test_step_stops_when_budget_runs_out_and_stores_cost() -> None:
    budget = Budget(Decimal("0.015"))  # worst case ~0.0073 each: fits 2 reports (0.0054), not a 3rd
    seen_b: list[dict[str, Any]] = []
    client = FallbackClient(
        _client([(503, None)] * 9, []),
        _paid([(200, _ok_report("1")), (200, _ok_report("2"))], seen_b, budget,
              usage=(10_000, 2_000)),
    )  # fmt: skip
    res = run_step(["AAA", "BBB", "CCC"], {"AAA": "1", "BBB": "2", "CCC": "3"}, FakeSource(),
                   client, [], 200, NOW)  # fmt: skip
    assert res.analysed == ["AAA", "BBB"]
    assert res.rows[0]["cost_usd"] == pytest.approx(0.0054)
    assert res.rows[0]["model"] == "backup-m"
    assert res.rows[0]["cache_key"] == cache_key("AAA", ["1-k"], PROMPT_VERSION, "model-x")
    assert res.stopped is not None
    assert "presupuesto mensual" in res.stopped
    assert res.failed == ["CCC"]


def test_gate_paid_primary_needs_budget_and_a_tariff() -> None:
    assert gate(StepConfig("deepseek", "m", None, 2, frozenset({"m"}))) is None
    assert "sin tarifa" in (gate(StepConfig("deepseek", "m", None, 2, frozenset())) or "")
    assert "LLM_MONTHLY_BUDGET_USD = 0" in (
        gate(StepConfig("deepseek", "m", None, 0, frozenset({"m"}))) or ""
    )


def test_paid_client_requires_price_budget_and_max_tokens_together() -> None:
    with pytest.raises(ValueError, match="together"):
        LlmClient("https://x", "k", "m", price=PRICE)
