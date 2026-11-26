"""Channel-agnostic notification interface (SPEC §6).

The pipeline only talks to ``Notifier``; Telegram is today's channel and can be
replaced by another implementation without touching the callers.
"""

from __future__ import annotations

from typing import Protocol


class NotifyError(RuntimeError):
    """A notification could not be delivered. Messages never contain secrets."""


class Notifier(Protocol):
    """Sends plain-text messages to the owner."""

    @property
    def channel(self) -> str:
        """Short channel name for logs (e.g. ``telegram``)."""
        ...

    def send(self, text: str) -> None:
        """Deliver ``text``. Raises ``NotifyError`` on failure."""
        ...


def split_message(text: str, max_len: int) -> list[str]:
    """Split ``text`` into chunks of at most ``max_len`` chars, preferring line breaks."""
    if max_len <= 0:
        raise ValueError("max_len must be positive")
    if not text:
        raise ValueError("empty message")
    chunks: list[str] = []
    rest = text
    while len(rest) > max_len:
        cut = rest.rfind("\n", 0, max_len + 1)
        if cut <= 0:
            cut = max_len
        chunks.append(rest[:cut])
        rest = rest[cut:].lstrip("\n")
    if rest:
        chunks.append(rest)
    return chunks
