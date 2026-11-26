"""Telegram Bot API notifier (``sendMessage``, https://core.telegram.org/bots/api)."""

from __future__ import annotations

import httpx

from radar.notify.base import NotifyError, split_message

API_BASE = "https://api.telegram.org"
MAX_MESSAGE_LEN = 4096  # Bot API limit for the text of sendMessage


class TelegramNotifier:
    channel = "telegram"

    def __init__(self, token: str, chat_id: str, client: httpx.Client | None = None) -> None:
        if not token or not chat_id:
            raise NotifyError("telegram: TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are required")
        self._token = token
        self._chat_id = chat_id
        self._client = client or httpx.Client(timeout=20.0)

    def send(self, text: str) -> None:
        for chunk in split_message(text, MAX_MESSAGE_LEN):
            self._send_one(chunk)

    def _send_one(self, text: str) -> None:
        url = f"{API_BASE}/bot{self._token}/sendMessage"
        try:
            resp = self._client.post(
                url,
                json={"chat_id": self._chat_id, "text": text, "disable_web_page_preview": True},
            )
        except httpx.HTTPError as exc:
            # httpx errors embed the URL, which contains the token: never propagate it.
            raise NotifyError(f"telegram: network error ({type(exc).__name__})") from None
        try:
            payload = resp.json()
        except ValueError:
            payload = {}
        if resp.status_code != 200 or not payload.get("ok", False):
            description = str(payload.get("description", "")).replace(self._token, "***")
            detail = description or "no description"
            raise NotifyError(f"telegram: HTTP {resp.status_code}: {detail}")
