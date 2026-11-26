"""EDGAR documents → plain text → the sections the analyst reads (SPEC §7). Pure."""

from __future__ import annotations

import html
import re
from dataclasses import dataclass
from html.parser import HTMLParser

_BLOCK = {
    "p", "div", "br", "tr", "li", "table", "h1", "h2", "h3", "h4", "h5", "h6", "section",
}  # fmt: skip
_SKIP = {"script", "style", "head", "title", "ix:header"}
_HIDDEN = re.compile(r"display\s*:\s*none", re.I)


class _Text(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.out: list[str] = []
        self._skip: str | None = None
        self._depth = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if self._skip is not None:
            if tag == self._skip:
                self._depth += 1
            return
        style = next((v or "" for k, v in attrs if k == "style"), "")
        if tag in _SKIP or _HIDDEN.search(style):
            self._skip, self._depth = tag, 1
            return
        if tag in _BLOCK:
            self.out.append("\n")
        elif tag == "td":
            self.out.append(" ")

    def handle_endtag(self, tag: str) -> None:
        if self._skip is not None:
            if tag == self._skip:
                self._depth -= 1
                if self._depth == 0:
                    self._skip = None
            return
        if tag in _BLOCK:
            self.out.append("\n")

    def handle_data(self, data: str) -> None:
        if self._skip is None:
            self.out.append(data)


def html_to_text(doc: str) -> str:
    """Visible text of an (inline XBRL) HTML filing, one block per line."""
    p = _Text()
    p.feed(doc)
    p.close()
    text = html.unescape("".join(p.out)).replace("\xa0", " ")
    lines = (re.sub(r"[ \t\r\f\v]+", " ", ln).strip() for ln in text.split("\n"))
    return "\n".join(ln for ln in lines if ln)


_ITEM = re.compile(r"^item\s+(\d{1,2}[a-c]?)(?![0-9a-z])\s*[.:\-\u2013\u2014]?", re.I | re.M)


def items(text: str) -> dict[str, str]:
    """``{"1": …, "1A": …, "7": …}``. Each heading also appears in the table of contents,
    so for each item the longest span up to the next heading wins."""
    hits = [(m.start(), m.group(1).upper()) for m in _ITEM.finditer(text)]
    out: dict[str, str] = {}
    for i, (pos, key) in enumerate(hits):
        end = hits[i + 1][0] if i + 1 < len(hits) else len(text)
        body = text[pos:end].strip()
        if len(body) > len(out.get(key, "")):
            out[key] = body
    return out


@dataclass(frozen=True)
class Section:
    source: str  # "accession#section", the label the model must cite
    title: str  # e.g. "10-K 2026-11-03, Item 1A Risk Factors"
    text: str


def clip(text: str, limit: int) -> str:
    if len(text) <= limit:
        return text
    cut = text.rfind("\n", 0, limit)
    return text[: cut if cut > limit // 2 else limit] + "\n[…recortado]"
