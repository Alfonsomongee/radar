"""SEC EDGAR (DATA §1). Phase 1 uses only company names for the CIK table; Phase 2
extends this module with ``companyfacts`` and ``submissions`` filings.

EDGAR requires a ``User-Agent`` with a contact (``SEC_USER_AGENT``) and at most 10
requests/s; we stay at ``settings.providers.edgar`` (5/s).
"""

from __future__ import annotations

from typing import Any

from radar.providers.base import ProviderError
from radar.providers.http import HttpFetcher, RawStore
from radar.providers.limits import LimitRule, RateLimiter

SUBMISSIONS_URL = "https://data.sec.gov/submissions/CIK{cik}.json"
CIK_LOOKUP_URL = "https://www.sec.gov/Archives/edgar/cik-lookup-data.txt"


class Edgar:
    name = "edgar"

    def __init__(self, user_agent: str, fetcher: HttpFetcher) -> None:
        if not user_agent or "@" not in user_agent:
            raise ProviderError("edgar: SEC_USER_AGENT must be '<name> <email>'")
        self._headers = {"User-Agent": user_agent, "Accept-Encoding": "gzip, deflate"}
        self._f = fetcher

    @classmethod
    def create(
        cls, user_agent: str, raw: RawStore | None = None, max_per_second: float = 5
    ) -> Edgar:
        lim = RateLimiter("edgar", [LimitRule(window="second", limit=max(int(max_per_second), 1))])
        return cls(user_agent, HttpFetcher("edgar", lim, raw=raw))

    def submissions(self, cik: str) -> dict[str, Any]:
        return self._f.get_json(
            SUBMISSIONS_URL.format(cik=cik.zfill(10)), label="submissions", headers=self._headers
        )

    def company_names(self, cik: str) -> list[str]:
        """Current and former registrant names of ``cik``."""
        d = self.submissions(cik)
        names = [d.get("name") or ""]
        names += [f.get("name") or "" for f in d.get("formerNames") or []]
        return [n for n in names if n]

    def cik_lookup_lines(self) -> list[str]:
        """``cik-lookup-data.txt``: every EDGAR entity name ever used, ``NAME:CIK:``."""
        resp = self._f.client.get(CIK_LOOKUP_URL, headers=self._headers, timeout=300.0)
        if resp.status_code != 200:
            raise ProviderError(f"edgar cik-lookup-data: HTTP {resp.status_code}")
        return resp.content.decode("latin-1").splitlines()


COMPANYFACTS_URL = "https://data.sec.gov/api/xbrl/companyfacts/CIK{cik}.json"
SUBMISSIONS_FILE_URL = "https://data.sec.gov/submissions/{name}"


def companyfacts_url(cik: str) -> str:
    return COMPANYFACTS_URL.format(cik=cik.zfill(10))


class EdgarFilings:
    """``companyfacts`` (all XBRL facts) and the full filing index of ``submissions``."""

    def __init__(self, edgar: Edgar) -> None:
        self.e = edgar

    def companyfacts(self, cik: str) -> dict[str, Any]:
        return self.e._f.get_json(  # pyright: ignore[reportPrivateUsage]
            companyfacts_url(cik),
            label="companyfacts",
            headers=self.e._headers,  # pyright: ignore[reportPrivateUsage]
        )

    def filing_index(self, cik: str) -> list[dict[str, Any]]:
        """Every filing (``recent`` plus the older ``files`` pages) as row dicts with
        ``accessionNumber, form, filingDate, acceptanceDateTime, reportDate, items``."""
        sub = self.e.submissions(cik)
        pages = [sub.get("filings", {}).get("recent", {})]
        for f in sub.get("filings", {}).get("files", []) or []:
            pages.append(
                self.e._f.get_json(  # pyright: ignore[reportPrivateUsage]
                    SUBMISSIONS_FILE_URL.format(name=f["name"]),
                    label="submissions-page",
                    headers=self.e._headers,  # pyright: ignore[reportPrivateUsage]
                )
            )
        rows: list[dict[str, Any]] = []
        for p in pages:
            cols = list(p)
            n = len(p.get("accessionNumber", []))
            rows += [{c: p[c][i] if i < len(p[c]) else None for c in cols} for i in range(n)]
        return rows


ARCHIVES_URL = "https://www.sec.gov/Archives/edgar/data/{cik}/{acc}/{name}"


class EdgarDocuments:
    """Filing documents for the LLM analyst (SPEC §7): ``submissions`` recent rows (with
    ``primaryDocument``), the filing folder listing (``index.json``) and the documents."""

    def __init__(self, edgar: Edgar) -> None:
        self.e = edgar

    def _get(self, url: str, label: str, ext: str) -> bytes:
        return self.e._f.get_bytes(  # pyright: ignore[reportPrivateUsage]
            url,
            label=label,
            headers=self.e._headers,
            ext=ext,  # pyright: ignore[reportPrivateUsage]
        )

    def _url(self, cik: str, accession: str, name: str) -> str:
        return ARCHIVES_URL.format(cik=int(cik), acc=accession.replace("-", ""), name=name)

    def recent(self, cik: str) -> list[dict[str, Any]]:
        p = self.e.submissions(cik).get("filings", {}).get("recent", {}) or {}
        n = len(p.get("accessionNumber", []))
        return [{c: p[c][i] if i < len(p[c]) else None for c in p} for i in range(n)]

    def files(self, cik: str, accession: str) -> list[str]:
        import json

        body = self._get(self._url(cik, accession, "index.json"), "filing-index", "json")
        items = json.loads(body).get("directory", {}).get("item", []) or []
        return [str(i.get("name") or "") for i in items]

    def document(self, cik: str, accession: str, name: str) -> str:
        return self._get(self._url(cik, accession, name), "filing-doc", "htm").decode(
            "utf-8", errors="replace"
        )


FULL_TEXT_URL = "https://efts.sec.gov/LATEST/search-index"
FULL_TEXT_PAGE = 100  # hits per page of the full-text search (checked on 2026-11-16)

# R9 (ADR-0015): exact phrases of a NEGATIVE conclusion, fixed before looking at results. The
# generic words («material weakness», «going concern», «restatement») appear in the risk
# factors of most S&P 500 filings (608 of ~790 companies in one year) and are not used.
FORENSIC_QUERIES: dict[str, tuple[tuple[str, ...], str]] = {
    "material_weakness": (
        ('"internal control over financial reporting was not effective"',
         '"disclosure controls and procedures were not effective"'),
        "10-K,10-Q,10-K/A,10-Q/A",
    ),
    "going_concern": (
        ('"raise substantial doubt about our ability to continue as a going concern"',
         '"raise substantial doubt about the Company\'s ability to continue as a going concern"',
         '"substantial doubt exists"'),
        "10-K,10-Q,10-K/A,10-Q/A",
    ),
    "non_reliance": (('"should no longer be relied upon"',), "8-K,8-K/A"),
}  # fmt: skip


def parse_full_text_hits(payload: dict[str, Any], kind: str, phrase: str) -> list[dict[str, Any]]:
    """Hits of ``efts.sec.gov/LATEST/search-index`` -> one row per (filing, document, cik).
    ``_id`` is ``<accession>:<document>``; ``_source`` carries ``ciks``, ``form``,
    ``file_date`` and ``adsh``."""
    out: list[dict[str, Any]] = []
    for h in (payload.get("hits") or {}).get("hits") or []:
        src = h.get("_source") or {}
        adsh = str(src.get("adsh") or str(h.get("_id", "")).split(":")[0])
        doc = str(h.get("_id", "")).split(":", 1)[1] if ":" in str(h.get("_id", "")) else ""
        for cik in src.get("ciks") or []:
            out.append({"cik": str(cik).zfill(10), "kind": kind, "phrase": phrase,
                        "accession_no": adsh, "document": doc, "form": src.get("form"),
                        "file_date": src.get("file_date")})  # fmt: skip
    return out


class EdgarFullText:
    """EDGAR full-text search (2001 onward). Not described in the SEC API documentation; the
    parameters below were checked against live responses on 2026-11-16: ``q`` (quoted
    phrase), ``forms`` (comma list), ``dateRange=custom`` with ``startdt``/``enddt``,
    ``ciks`` (comma list of 10-digit CIKs; unpadded CIKs match nothing) and ``from``."""

    def __init__(self, edgar: Edgar) -> None:
        self._e = edgar

    def search(
        self, phrase: str, forms: str, ciks: list[str], since: str, until: str
    ) -> list[dict[str, Any]]:
        """Every hit of ``phrase`` for ``ciks`` (batches of 100) filed in [since, until]."""
        pages: list[dict[str, Any]] = []
        padded = sorted({c.zfill(10) for c in ciks})
        for i in range(0, len(padded), 100):
            start = 0
            while True:
                params = {
                    "q": phrase,
                    "forms": forms,
                    "ciks": ",".join(padded[i : i + 100]),
                    "dateRange": "custom",
                    "startdt": since,
                    "enddt": until,
                    "from": start,
                }
                d = self._page(params)
                pages.append(d)
                n = len((d.get("hits") or {}).get("hits") or [])
                if n < FULL_TEXT_PAGE:
                    break
                start += FULL_TEXT_PAGE
        return pages

    def _page(self, params: dict[str, Any], attempts: int = 3) -> dict[str, Any]:
        """One page; the service sometimes answers 200 without ``hits`` (seen on 2026-11-16)."""
        for _ in range(attempts):
            d = self._e._f.get_json(  # pyright: ignore[reportPrivateUsage]
                FULL_TEXT_URL,
                label="full-text-search",
                params=params,
                headers=self._e._headers,  # pyright: ignore[reportPrivateUsage]
            )
            if isinstance(d, dict) and "hits" in d:
                return d  # pyright: ignore[reportUnknownVariableType]
        raise ProviderError("edgar full-text search: response without hits")
