"""Point-in-time fundamentals coverage of the historical universe (VALIDATION D1, D3, D4).

On one check date per year (``CHECK_MONTH``/``CHECK_DAY``), every company in the index on
that date is classified from the view known before that session:

* ``ok``: a TTM with every field in ``REQUIRED_FLOWS`` and ``REQUIRED_BALANCE``;
* ``incomplete``: a TTM missing some required field;
* ``no_ttm``: facts, but no four contiguous quarters;
* ``no_facts``: nothing downloaded for its CIK.

Pure: the caller builds the views (``None`` = no facts).
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from datetime import date
from typing import Any, Literal

from radar.features.fundamentals import FundamentalView

CHECK_MONTH, CHECK_DAY = 6, 30
REQUIRED_FLOWS = ("revenue", "operating_income", "net_income", "cfo")
REQUIRED_BALANCE = ("total_assets",)

Status = Literal["ok", "incomplete", "no_ttm", "no_facts"]
STATUSES: tuple[Status, ...] = ("ok", "incomplete", "no_ttm", "no_facts")


@dataclass(frozen=True)
class Member:
    ticker: str
    cik: str
    start: date
    end: date | None


def check_dates(first_year: int, today: date) -> list[date]:
    out = [date(y, CHECK_MONTH, CHECK_DAY) for y in range(first_year, today.year + 1)]
    return [d for d in out if d <= today]


def classify(v: FundamentalView | None) -> tuple[Status, list[str]]:
    if v is None:
        return "no_facts", []
    if v.ttm is None:
        return "no_ttm", []
    missing = [f for f in REQUIRED_FLOWS if v.ttm.flows.get(f) is None]
    missing += [f for f in REQUIRED_BALANCE if v.ttm.balance.get(f) is None]
    return ("incomplete", missing) if missing else ("ok", [])


def coverage(
    members: Iterable[Member],
    view_at: Callable[[str, date], FundamentalView | None],
    dates: Iterable[date],
) -> dict[str, Any]:
    ms = list(members)
    by_year: dict[int, dict[str, Any]] = {}
    gaps: dict[str, int] = {}
    worst: dict[str, list[str]] = {}
    for d in dates:
        counts = dict.fromkeys(STATUSES, 0)
        for m in ms:
            if not (m.start <= d and (m.end is None or d <= m.end)):
                continue
            st, missing = classify(view_at(m.cik, d))
            counts[st] += 1
            for f in missing:
                gaps[f] = gaps.get(f, 0) + 1
            if st != "ok":
                worst.setdefault(f"{m.ticker} {m.cik}", []).append(f"{d.year}:{st}")
        n = sum(counts.values())
        by_year[d.year] = {"date": d.isoformat(), "members": n, **counts,
                           "ok_ratio": round(counts["ok"] / n, 4) if n else None}  # fmt: skip
    return {
        "by_year": by_year,
        "missing_fields": dict(sorted(gaps.items(), key=lambda kv: -kv[1])),
        "not_ok": dict(sorted(worst.items())),
    }


def coverage_markdown(rep: Mapping[str, Any]) -> str:
    lines = [
        "# Cobertura de fundamentales point-in-time (EDGAR)",
        "",
        f"Miembros del índice en cada fecha ({CHECK_DAY}/{CHECK_MONTH}) con un TTM conocido antes "
        f"de esa sesión que tiene {', '.join(REQUIRED_FLOWS + REQUIRED_BALANCE)}.",
        "",
        "| Año | Miembros | Completo | Incompleto | Sin TTM | Sin datos | % completo |",
        "|---|---|---|---|---|---|---|",
    ]
    for y, r in rep["by_year"].items():
        ratio = "—" if r["ok_ratio"] is None else f"{r['ok_ratio']:.1%}"
        lines.append(
            f"| {y} | {r['members']} | {r['ok']} | {r['incomplete']} | {r['no_ttm']} "
            f"| {r['no_facts']} | {ratio} |"
        )
    lines += ["", "Campos que más faltan (empresa-año): "
              + (", ".join(f"{k} {v}" for k, v in rep["missing_fields"].items()) or "ninguno"),
              "", f"Empresas con algún año no completo: {len(rep['not_ok'])}"]  # fmt: skip
    lines += [f"- {k}: {' '.join(v)}" for k, v in rep["not_ok"].items()]
    return "\n".join(lines) + "\n"
