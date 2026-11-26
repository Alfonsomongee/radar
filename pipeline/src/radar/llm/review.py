"""Devil's-advocate review of each new operable signal (ADR-0016).

For every signal registered this week that is not a shadow, the LLM reads what changed
since the last annual report (latest 10-Q risk factors and MD&A, 8-Ks of the last months),
the recent news headlines and the radar's own context (ADR-0015 flags and forensic alarms),
and lists concrete reasons *not* to execute. It never changes the signal, the ledger or any
rule: it only helps the owner use O4 (discretion only to not execute), and the owner records
the reason in the journal as always.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any

from pydantic import ValidationError

from radar.llm.analyst import REQUESTS_PER_REPORT, Filing, FilingSource, analyze, exhibit_991
from radar.llm.client import Completer
from radar.llm.schemas import SignalReview
from radar.llm.sections import Section, clip, html_to_text, items

PROMPT_VERSION = "review-v1"
EIGHT_K_DAYS = 120  # 8-Ks filed in the last ~4 months
MAX_8K = 5
NEWS_DAYS = 30
MAX_NEWS = 40
MAX_SIGNAL_AGE_DAYS = 10  # never review an old week (e.g. the first run after deploying)
LIMITS = {"10Q_1A": 20_000, "10Q_2": 20_000, "10K_1A": 25_000, "8K": 6_000,
          "news": 12_000, "radar": 3_000}  # fmt: skip
NEWS_LABEL = "finnhub#news"
RADAR_LABEL = "radar#context"

SYSTEM = """You are a skeptical reviewer acting as devil's advocate for a private investor. \
A systematic model has proposed buying this company's stock this week with a stop-limit \
order. Your only job is to find concrete reasons NOT to execute that purchase now, using \
only the excerpts provided. You never use outside knowledge.

Rules:
- Every objection must be specific, supported by one excerpt and cite exactly one of the \
SOURCE labels given in the input. Do not invent labels.
- Look first at what is recent and material: new or worsened risk factors in the latest \
10-Q, 8-K events (executive or auditor changes, restatements, impairments, litigation, \
guidance cuts, acquisitions, new debt), negative news and the radar context flags.
- Generic risks that apply to any company (competition exists, the economy may slow) are \
not objections.
- If nothing material is found, return few or no objections and set \
"no_material_objection" to true. Never invent problems to fill the list.
- "severity": "high" = could on its own justify not buying now; "medium" = worth checking \
before executing; "low" = minor.
- Give no price targets or valuations and never recommend buying: the decision is the \
investor's.
- "strongest": one sentence with the single strongest objection, or one sentence saying \
there is none.
- "checks_before_executing": 1-4 concrete things the investor can verify in a few minutes \
(a document, a date, a figure).
- Write every string value in Spanish (Spain). Keep JSON keys and enum values in English.
- Answer with a single JSON object and nothing else, with exactly these keys:

{"objections": [{"objection": "string", "severity": "low|medium|high", \
"kind": "accounting|legal_regulatory|guidance_demand|balance_sheet|governance|competition|\
event|market_context|other", "source": "label"}],
 "strongest": "string", "checks_before_executing": ["string"],
 "no_material_objection": false, "confidence": "low|medium|high"}

Use 0-6 objections."""


def user_message(symbol: str, sections: Sequence[Section]) -> str:
    parts = [f"Company: {symbol}",
             "Proposed: buy-stop-limit order this week (systematic signal).", ""]  # fmt: skip
    for s in sections:
        parts += [f"### SOURCE: {s.source} ({s.title})", s.text, ""]
    return "\n".join(parts)


def validate(content: str, labels: Sequence[str]) -> SignalReview:
    try:
        rev = SignalReview.model_validate(json.loads(content))
    except json.JSONDecodeError as e:
        raise ValueError(f"invalid JSON: {e}") from None
    except ValidationError as e:
        raise ValueError(f"schema: {e.errors(include_url=False)[:5]}") from None
    bad = [s for s in rev.sources() if not any(lbl in s for lbl in labels)]
    if bad:
        raise ValueError(f"unknown source labels: {bad[:5]}; allowed: {list(labels)}")
    return rev


# --- what to read ------------------------------------------------------------------


@dataclass(frozen=True)
class ReviewSelection:
    tenk: Filing | None
    tenq: Filing | None  # only when filed after the latest 10-K
    eightk: tuple[tuple[Filing, str], ...]  # (filing, items), newest first

    def accessions(self) -> list[str]:
        fs = [self.tenk, self.tenq, *(f for f, _ in self.eightk)]
        return [f.accession for f in fs if f is not None]


def select_review_filings(rows: Iterable[dict[str, Any]], today: date) -> ReviewSelection:
    """Latest 10-K, the latest 10-Q if newer, and up to ``MAX_8K`` 8-Ks of the last
    ``EIGHT_K_DAYS`` days (EDGAR ``submissions`` rows; amendments ignored)."""
    fs = sorted(
        (
            (Filing(str(r["accessionNumber"]), str(r["form"]), str(r.get("filingDate") or ""),
                    str(r.get("primaryDocument") or "")), str(r.get("items") or ""))
            for r in rows
            if r.get("form") in ("10-K", "10-Q", "8-K") and r.get("accessionNumber")
        ),
        key=lambda x: x[0].filed,
        reverse=True,
    )  # fmt: skip
    tenk = next((f for f, _ in fs if f.form == "10-K"), None)
    tenq = next((f for f, _ in fs if f.form == "10-Q"), None)
    if tenq is not None and tenk is not None and tenq.filed < tenk.filed:
        tenq = None
    since = (today - timedelta(days=EIGHT_K_DAYS)).isoformat()
    eightk = tuple((f, it) for f, it in fs if f.form == "8-K" and f.filed >= since)[:MAX_8K]
    return ReviewSelection(tenk, tenq, eightk)


def filing_sections(src: FilingSource, cik: str, sel: ReviewSelection) -> list[Section]:
    out: list[Section] = []
    if sel.tenq is not None:
        q = sel.tenq
        qi = items(html_to_text(src.document(cik, q.accession, q.document)))
        if "1A" in qi:  # a 10-Q only has Item 1A in Part II: changes to the risk factors
            out.append(Section(f"{q.accession}#PartII-Item1A",
                               f"10-Q {q.filed}, Part II Item 1A Risk Factors",
                               clip(qi["1A"], LIMITS["10Q_1A"])))  # fmt: skip
        if "2" in qi:
            out.append(Section(f"{q.accession}#Item2", f"10-Q {q.filed}, Part I Item 2 MD&A",
                               clip(qi["2"], LIMITS["10Q_2"])))  # fmt: skip
    if sel.tenq is None and sel.tenk is not None:
        k = sel.tenk
        ki = items(html_to_text(src.document(cik, k.accession, k.document)))
        if "1A" in ki:
            out.append(Section(f"{k.accession}#Item1A",
                               f"10-K {k.filed}, Item 1A Risk Factors",
                               clip(ki["1A"], LIMITS["10K_1A"])))  # fmt: skip
    for f, it in sel.eightk:
        doc = f.document
        if "2.02" in it:  # earnings: the press release is in Exhibit 99.1
            doc = exhibit_991(src.files(cik, f.accession)) or doc
        if not doc:
            continue
        text = html_to_text(src.document(cik, f.accession, doc))
        out.append(Section(f"{f.accession}#8-K", f"8-K {f.filed}, items {it or '—'}",
                           clip(text, LIMITS["8K"])))  # fmt: skip
    return out


def news_section(news: Sequence[Mapping[str, Any]], start: date, end: date) -> Section | None:
    """Finnhub headlines, newest first, one per line (``MAX_NEWS`` at most)."""
    seen: set[str] = set()
    lines: list[str] = []
    for n in sorted(news, key=lambda x: -int(x.get("datetime") or 0)):
        head = str(n.get("headline") or "").strip()
        if not head or head in seen:
            continue
        seen.add(head)
        day = datetime.fromtimestamp(int(n.get("datetime") or 0), UTC).date().isoformat()
        summ = str(n.get("summary") or "").strip().replace("\n", " ")[:300]
        src = n.get("source") or "?"
        lines.append(f"{day} · {src} · {head}" + (f" — {summ}" if summ else ""))
        if len(lines) >= MAX_NEWS:
            break
    if not lines:
        return None
    return Section(NEWS_LABEL, f"Titulares de noticias {start.isoformat()} a {end.isoformat()}",
                   clip("\n".join(lines), LIMITS["news"]))  # fmt: skip


FLAG_TEXT = {
    "lottery": "lottery stock: its largest daily gain of the month is in the top 10% of the "
    "S&P 500 (Bali, Cakici and Whitelaw)",
    "crowded_short": "crowded short: days to cover in the top 10% of the S&P 500",
}


def radar_section(
    context: Mapping[str, Any] | None, forensic: Sequence[Mapping[str, Any]]
) -> Section | None:
    """The radar's own context (ADR-0015) as plain facts the model may cite."""
    lines: list[str] = []
    c = context or {}
    lines += [f"Flag: {FLAG_TEXT.get(str(f), str(f))}" for f in c.get("flags") or []]
    if c.get("sue") is not None:
        lines.append(f"Standardized unexpected earnings (SUE) of the last quarter: "
                     f"{float(c['sue']):+.1f}")  # fmt: skip
    if c.get("days_to_cover") is not None:
        lines.append(f"FINRA short interest: {float(c['days_to_cover']):.1f} days to cover "
                     f"(settlement {c.get('si_date') or '?'})")  # fmt: skip
    for h in forensic:
        lines.append(f"EDGAR full-text alarm ({h.get('kind')}): phrase \"{h.get('phrase')}\" in "
                     f"{h.get('form')} filed {h.get('file_date')}")  # fmt: skip
    if not lines:
        return None
    return Section(RADAR_LABEL, "Contexto del radar (avisos y alarmas)",
                   clip("\n".join(lines), LIMITS["radar"]))  # fmt: skip


# --- the step ----------------------------------------------------------------------


def pending_signals(
    signals: Sequence[Mapping[str, Any]],
    reviews: Sequence[Mapping[str, Any]],
    now: datetime,
    symbols: Sequence[str] = (),
) -> list[Mapping[str, Any]]:
    """Operable signals (not shadows) of the latest week, recent enough and without a
    successful review with this prompt; highest score first. ``symbols`` narrows them."""
    if not signals:
        return []
    last = max(str(r["as_of"]) for r in signals)
    if date.fromisoformat(last[:10]) < now.astimezone(UTC).date() - timedelta(
        days=MAX_SIGNAL_AGE_DAYS
    ):
        return []
    done = {str(r["signal_id"]) for r in reviews
            if r.get("review") is not None
            and r.get("prompt_version") == PROMPT_VERSION}  # fmt: skip
    out = [r for r in signals if str(r["as_of"]) == last and r.get("blocked_by") is None
           and str(r["id"]) not in done
           and (not symbols or str(r["symbol"]) in symbols)]  # fmt: skip
    return sorted(out, key=lambda r: -(float(r.get("score") or 0)))


@dataclass
class ReviewSummary:
    reviewed: list[str] = field(default_factory=list)
    failed: list[str] = field(default_factory=list)
    errors: dict[str, str] = field(default_factory=dict)
    stopped: str | None = None
    rows: list[dict[str, Any]] = field(default_factory=list)


def run_reviews(
    pending: Sequence[Mapping[str, Any]],
    ciks: Mapping[str, str],
    src: FilingSource,
    news: Callable[[str, date, date], list[dict[str, Any]]],
    context: Callable[[str, str], tuple[Mapping[str, Any] | None, list[dict[str, Any]]]],
    client: Completer,
    previous: Sequence[Mapping[str, Any]],
    used_today: int,
    cap: int,
    now: datetime,
) -> ReviewSummary:
    """Review ``pending`` in order until the daily cap, a 429 or the budget. Rows go to
    ``signal_reviews`` (key ``signal_id,prompt_version``; a failed attempt is overwritten)."""
    by_id = {str(r["signal_id"]): r for r in previous if r.get("prompt_version") == PROMPT_VERSION}
    today = now.astimezone(UTC).date()
    out = ReviewSummary()
    used = used_today
    for sig in pending:
        sym, sid = str(sig["symbol"]), str(sig["id"])
        if used + REQUESTS_PER_REPORT > cap:
            out.stopped = f"tope diario alcanzado ({used}/{cap} peticiones)"
            break
        cik = ciks.get(sym)
        try:
            sel = select_review_filings(src.recent(cik), today) if cik else None
            sections = filing_sections(src, cik, sel) if cik and sel else []
        except Exception as e:  # one company's EDGAR error never stops the step
            out.errors[sym] = f"EDGAR: {type(e).__name__}: {str(e)[:200]}"
            sel, sections = None, []
        a = today - timedelta(days=NEWS_DAYS)
        try:
            ns = news_section(news(sym, a, today), a, today)
        except Exception as e:
            out.errors[sym] = f"noticias: {type(e).__name__}: {str(e)[:200]}"
            ns = None
        ctx, forensic = context(sym, str(sig["as_of"]))
        rs = radar_section(ctx, forensic)
        sections += [x for x in (ns, rs) if x is not None]
        if not sections:
            out.errors[sym] = "sin documentos, noticias ni contexto que revisar"
            continue
        res = analyze(sym, sections, client, system=SYSTEM,
                      user=user_message(sym, sections), check=validate)  # fmt: skip
        used += res.requests
        prev = by_id.get(sid)
        month = today.isoformat()[:7]
        same_month = prev is not None and str(prev.get("created_at", ""))[:7] == month
        prior_cost = Decimal(str(prev.get("cost_usd") or 0)) if prev and same_month else Decimal(0)
        out.rows.append({
            "signal_id": sid, "symbol": sym, "as_of": str(sig["as_of"])[:10],
            "model": res.model or client.model, "prompt_version": PROMPT_VERSION,
            "accession_nos": sel.accessions() if sel else [],
            "sources": [{"source": s.source, "title": s.title} for s in sections],
            "review": res.report, "error": res.error, "requests": res.requests,
            "prompt_tokens": res.prompt_tokens, "completion_tokens": res.completion_tokens,
            "cost_usd": float(round(res.cost_usd + prior_cost, 6)),
            "created_at": now.isoformat(),
        })  # fmt: skip
        (out.reviewed if res.report is not None else out.failed).append(sym)
        if res.budget_exhausted:
            out.stopped = res.error
            break
        if res.rate_limited:
            out.stopped = "el proveedor respondió 429 (cuenta como tope alcanzado)"
            break
    return out
