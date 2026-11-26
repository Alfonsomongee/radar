"""LLM analyst step (SPEC §4 step 12 and §7): for this week's candidates and open
positions, read the latest filings and store a validated qualitative report.

Only runs when a company has a new filing (cache key = symbol + accession numbers +
prompt version + model). Never sees scores or signals and never feeds back into the
strategy."""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any, Protocol

from pydantic import BaseModel, ValidationError

from radar.llm.client import Completer, LlmError, LlmRateLimited
from radar.llm.pricing import BudgetExceeded
from radar.llm.prompts import PROMPT_VERSION, SYSTEM, retry_message, user_message
from radar.llm.schemas import AnalystReport
from radar.llm.sections import Section, clip, html_to_text, items

FREE_PROVIDERS = frozenset({"gemini", "groq"})
REQUESTS_PER_REPORT = 2  # one attempt plus one retry (SPEC §7)

# Characters per excerpt (≈ 4 characters per token; ~36k tokens in total).
LIMITS = {"1": 25_000, "1A": 30_000, "7": 35_000, "prior_1A": 20_000, "10Q_2": 20_000,
          "ex99": 15_000}  # fmt: skip
TITLES = {"1": "Item 1 Business", "1A": "Item 1A Risk Factors", "7": "Item 7 MD&A"}


# --- filing selection -------------------------------------------------------------


@dataclass(frozen=True)
class Filing:
    accession: str
    form: str
    filed: str
    document: str


@dataclass(frozen=True)
class Selection:
    tenk: Filing
    prior_tenk: Filing | None
    tenq: Filing | None
    earnings: Filing | None

    def accessions(self) -> list[str]:
        fs = [self.tenk, self.prior_tenk, self.tenq, self.earnings]
        return [f.accession for f in fs if f is not None]


def select_filings(rows: Iterable[dict[str, Any]]) -> Selection | None:
    """Latest 10-K, prior 10-K, latest 10-Q and latest 8-K with Item 2.02 (earnings
    release) from EDGAR ``submissions`` rows. Amendments are ignored."""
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
    tenk = [f for f, _ in fs if f.form == "10-K"]
    if not tenk:
        return None
    return Selection(
        tenk=tenk[0],
        prior_tenk=tenk[1] if len(tenk) > 1 else None,
        tenq=next((f for f, _ in fs if f.form == "10-Q"), None),
        earnings=next((f for f, it in fs if f.form == "8-K" and "2.02" in it), None),
    )


_EX991 = re.compile(r"ex[-_]?99[-_.]?0?1(?!\d).*\.html?$", re.I)


def exhibit_991(names: Iterable[str]) -> str | None:
    return next((n for n in names if _EX991.search(n)), None)


class FilingSource(Protocol):
    def recent(self, cik: str) -> list[dict[str, Any]]: ...
    def document(self, cik: str, accession: str, name: str) -> str: ...
    def files(self, cik: str, accession: str) -> list[str]: ...


def build_sections(src: FilingSource, cik: str, sel: Selection) -> list[Section]:
    out: list[Section] = []
    k = items(html_to_text(src.document(cik, sel.tenk.accession, sel.tenk.document)))
    for key in ("1", "1A", "7"):
        if key in k:
            out.append(Section(f"{sel.tenk.accession}#Item{key}",
                               f"10-K {sel.tenk.filed}, {TITLES[key]}",
                               clip(k[key], LIMITS[key])))  # fmt: skip
    if sel.prior_tenk is not None:
        p = sel.prior_tenk
        prior = items(html_to_text(src.document(cik, p.accession, p.document)))
        if "1A" in prior:
            out.append(Section(f"{p.accession}#Item1A",
                               f"10-K del año anterior {p.filed}, Item 1A Risk Factors",
                               clip(prior["1A"], LIMITS["prior_1A"])))  # fmt: skip
    if sel.tenq is not None:
        q = sel.tenq
        qi = items(html_to_text(src.document(cik, q.accession, q.document)))
        if "2" in qi:
            out.append(Section(f"{q.accession}#Item2", f"10-Q {q.filed}, Part I Item 2 MD&A",
                               clip(qi["2"], LIMITS["10Q_2"])))  # fmt: skip
    if sel.earnings is not None:
        e = sel.earnings
        ex = exhibit_991(src.files(cik, e.accession))
        if ex:
            out.append(Section(f"{e.accession}#Ex99.1",
                               f"8-K {e.filed}, Exhibit 99.1 nota de prensa de resultados",
                               clip(html_to_text(src.document(cik, e.accession, ex)),
                                    LIMITS["ex99"])))  # fmt: skip
    return out


# --- one analysis ------------------------------------------------------------------


def cache_key(symbol: str, accessions: Sequence[str], prompt_version: str, model: str) -> str:
    raw = "|".join([symbol, ",".join(accessions), prompt_version, model])
    return hashlib.sha256(raw.encode()).hexdigest()


def validate(content: str, labels: Sequence[str]) -> AnalystReport:
    """Parse and validate; every ``source`` must cite one of the given labels."""
    try:
        rep = AnalystReport.model_validate(json.loads(content))
    except json.JSONDecodeError as e:
        raise ValueError(f"invalid JSON: {e}") from None
    except ValidationError as e:
        raise ValueError(f"schema: {e.errors(include_url=False)[:5]}") from None
    bad = [s for s in rep.sources() if not any(lbl in s for lbl in labels)]
    if bad:
        raise ValueError(f"unknown source labels: {bad[:5]}; allowed: {list(labels)}")
    return rep


@dataclass
class Outcome:
    report: dict[str, Any] | None = None
    error: str | None = None
    requests: int = 0
    prompt_tokens: int = 0
    completion_tokens: int = 0
    rate_limited: bool = False
    budget_exhausted: bool = False
    cost_usd: Decimal = Decimal(0)
    model: str | None = None  # model that actually answered (the backup may have)


def analyze(
    symbol: str,
    sections: list[Section],
    client: Completer,
    *,
    system: str = SYSTEM,
    user: str | None = None,
    check: Callable[[str, Sequence[str]], BaseModel] = validate,
) -> Outcome:
    """At most two requests: on invalid output, one retry; then give up (SPEC §7). The
    devil's-advocate review (ADR-0016) reuses it with its own prompt and schema."""
    out = Outcome()
    labels = [s.source for s in sections]
    user = user if user is not None else user_message(symbol, sections)
    msg = user
    for _ in range(REQUESTS_PER_REPORT):
        out.requests += 1
        try:
            c = client.complete(system, msg)
        except BudgetExceeded as e:
            out.requests -= 1  # nothing was sent
            out.error, out.budget_exhausted = str(e), True
            return out
        except LlmRateLimited as e:
            out.error, out.rate_limited = str(e), True
            return out
        except LlmError as e:
            out.error = str(e)
            return out
        out.prompt_tokens += c.prompt_tokens
        out.completion_tokens += c.completion_tokens
        out.cost_usd += c.cost_usd
        out.model = c.model or out.model
        try:
            out.report = check(c.content, labels).model_dump()
            out.error = None
            return out
        except ValueError as e:
            out.error = str(e)[:1000]
            msg = user + "\n\n" + retry_message(out.error)
    return out


# --- the weekly step ---------------------------------------------------------------


def select_symbols(
    signals: Sequence[dict[str, Any]],
    watchlist: Sequence[dict[str, Any]],
    positions: Sequence[dict[str, Any]],
) -> list[str]:
    """Open positions, then this week's signals (operable before shadow), then this
    week's watchlist by ConvRank."""
    last = max((str(r["as_of"]) for r in signals), default=None)
    week = [r for r in signals if str(r["as_of"]) == last]
    week.sort(key=lambda r: (r.get("blocked_by") is not None, -(r.get("score") or 0)))
    wl_last = max((str(r["as_of"]) for r in watchlist), default=None)
    wl = sorted((r for r in watchlist if str(r["as_of"]) == wl_last),
                key=lambda r: -(r.get("conv_rank") or 0))  # fmt: skip
    ordered = [str(p["symbol"]) for p in positions if p.get("status") == "open"]
    ordered += [str(r["symbol"]) for r in week] + [str(r["symbol"]) for r in wl]
    return list(dict.fromkeys(ordered))


@dataclass
class StepConfig:
    provider: str | None
    model: str | None
    max_requests_per_day: int | None
    monthly_budget_usd: float
    priced_models: frozenset[str] = frozenset()  # models with a tariff in settings.yaml


def gate(cfg: StepConfig) -> str | None:
    """Reason to skip the whole step, or None (ADR-0002 §2.6)."""
    if not cfg.provider or not cfg.model:
        return "LLM_PROVIDER / LLM_MODEL sin definir"
    if cfg.provider.lower() not in FREE_PROVIDERS:
        if cfg.monthly_budget_usd <= 0:
            return f"proveedor de pago '{cfg.provider}' con LLM_MONTHLY_BUDGET_USD = 0"
        if cfg.model not in cfg.priced_models:
            return (
                f"proveedor de pago '{cfg.provider}': sin tarifa de '{cfg.model}' (settings.yaml)"
            )
        return None
    if not cfg.max_requests_per_day:
        return "LLM_MAX_REQUESTS_PER_DAY sin definir (obligatorio en planes gratuitos)"
    return None


def requests_today(rows: Iterable[dict[str, Any]], now: datetime) -> int:
    day = now.astimezone(UTC).date().isoformat()
    return sum(
        int(r.get("requests") or 0) for r in rows if str(r.get("created_at", ""))[:10] == day
    )


@dataclass
class StepSummary:
    analysed: list[str] = field(default_factory=list)
    cached: list[str] = field(default_factory=list)
    failed: list[str] = field(default_factory=list)
    skipped: list[str] = field(default_factory=list)  # no CIK or no 10-K
    errors: dict[str, str] = field(default_factory=dict)  # EDGAR failures, retried next run
    stopped: str | None = None  # cap reached / 429
    rows: list[dict[str, Any]] = field(default_factory=list)


def run_step(
    symbols: Sequence[str],
    ciks: dict[str, str],
    src: FilingSource,
    client: Completer,
    existing: Sequence[dict[str, Any]],
    cap: int,
    now: datetime,
) -> StepSummary:
    """Analyse ``symbols`` in order until the daily cap or a 429. Returns rows to upsert
    into ``llm_reports`` (key ``cache_key``)."""
    by_key = {str(r["cache_key"]): r for r in existing}
    used = requests_today(existing, now)
    day = now.astimezone(UTC).date().isoformat()
    out = StepSummary()
    for sym in symbols:
        cik = ciks.get(sym)
        try:
            sel = select_filings(src.recent(cik)) if cik else None
        except Exception as e:  # one company's EDGAR error never stops the step
            out.errors[sym] = f"EDGAR: {type(e).__name__}: {str(e)[:200]}"
            continue
        if sel is None:
            out.skipped.append(sym)
            continue
        accs = sel.accessions()
        key = cache_key(sym, accs, PROMPT_VERSION, client.model)
        prev = by_key.get(key)
        if prev is not None and prev.get("report") is not None:
            out.cached.append(sym)
            continue
        if used + REQUESTS_PER_REPORT > cap:
            out.stopped = f"tope diario alcanzado ({used}/{cap} peticiones)"
            break
        try:
            sections = build_sections(src, cik or "", sel)
        except Exception as e:
            out.errors[sym] = f"EDGAR: {type(e).__name__}: {str(e)[:200]}"
            continue
        res = analyze(sym, sections, client)
        used += res.requests
        prior_today = prev is not None and str(prev.get("created_at", ""))[:10] == day
        prior_cost = (
            Decimal(str(prev.get("cost_usd") or 0))
            if prev is not None and str(prev.get("created_at", ""))[:7] == day[:7]
            else Decimal(0)
        )  # the row is overwritten: keep what an earlier failed attempt already cost
        out.rows.append({
            "cache_key": key, "symbol": sym, "accession_nos": accs,
            "model": res.model or client.model,
            "prompt_version": PROMPT_VERSION, "report": res.report, "error": res.error,
            "requests": res.requests + (int(prev.get("requests") or 0) if prior_today and prev
                                        else 0),
            "prompt_tokens": res.prompt_tokens, "completion_tokens": res.completion_tokens,
            "cost_usd": float(round(res.cost_usd + prior_cost, 6)),
            "created_at": now.isoformat(),
        })  # fmt: skip
        (out.analysed if res.report is not None else out.failed).append(sym)
        if res.budget_exhausted:
            out.stopped = res.error
            break
        if res.rate_limited:
            out.stopped = "el proveedor respondió 429 (cuenta como tope alcanzado)"
            break
    return out
