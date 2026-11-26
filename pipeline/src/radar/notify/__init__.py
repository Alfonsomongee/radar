"""Owner notifications behind a channel-agnostic interface (SPEC §6)."""

from __future__ import annotations

from radar.config import Settings
from radar.notify.base import Notifier, NotifyError, split_message
from radar.notify.telegram import TelegramNotifier

__all__ = ["Notifier", "NotifyError", "TelegramNotifier", "build_notifier", "split_message"]


def build_notifier(settings: Settings) -> Notifier:
    """Return the configured notifier. Today only Telegram (SPEC §6)."""
    token = settings.telegram_bot_token.get_secret_value() if settings.telegram_bot_token else ""
    return TelegramNotifier(token=token, chat_id=settings.telegram_chat_id or "")
