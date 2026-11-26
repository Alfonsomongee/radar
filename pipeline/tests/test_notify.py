from __future__ import annotations

import json

import httpx
import pytest

from radar.notify import NotifyError, TelegramNotifier, split_message

TOKEN = "123:dummy-token-for-test"


def _client(handler: httpx.MockTransport) -> httpx.Client:
    return httpx.Client(transport=handler)


def test_telegram_sends_message_to_chat() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"ok": True, "result": {"message_id": 1}})

    TelegramNotifier(TOKEN, "42", _client(httpx.MockTransport(handler))).send("hola")
    assert len(seen) == 1
    assert seen[0].url.path == f"/bot{TOKEN}/sendMessage"
    body = json.loads(seen[0].content)
    assert body["chat_id"] == "42"
    assert body["text"] == "hola"


def test_telegram_error_is_reported_without_token() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            400, json={"ok": False, "description": f"Bad Request: chat not found {TOKEN}"}
        )

    notifier = TelegramNotifier(TOKEN, "42", _client(httpx.MockTransport(handler)))
    with pytest.raises(NotifyError, match="chat not found") as exc:
        notifier.send("hola")
    assert TOKEN not in str(exc.value)


def test_telegram_network_error_hides_url() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("boom", request=request)

    notifier = TelegramNotifier(TOKEN, "42", _client(httpx.MockTransport(handler)))
    with pytest.raises(NotifyError) as exc:
        notifier.send("hola")
    assert TOKEN not in str(exc.value)
    assert exc.value.__cause__ is None


def test_telegram_requires_token_and_chat() -> None:
    with pytest.raises(NotifyError, match="TELEGRAM_CHAT_ID"):
        TelegramNotifier(TOKEN, "")


def test_long_message_is_split_on_line_breaks() -> None:
    text = "\n".join(["x" * 30] * 10)
    chunks = split_message(text, 100)
    assert all(len(c) <= 100 for c in chunks)
    assert "".join(chunks).replace("\n", "") == text.replace("\n", "")


def test_split_without_line_breaks() -> None:
    assert split_message("a" * 250, 100) == ["a" * 100, "a" * 100, "a" * 50]
