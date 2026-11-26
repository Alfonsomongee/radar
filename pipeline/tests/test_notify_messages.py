"""Telegram texts: weekly summary and daily alerts (SPEC §4.2 step 14, §4.3)."""

from __future__ import annotations

from datetime import date

from radar.ledger.state import Earnings, Event
from radar.notify.messages import daily_alerts, weekly_summary


def test_weekly_summary_lists_signals_shadows_and_exits() -> None:
    sigs = [
        {"symbol": "AAA", "trigger_price": 101.5, "limit_price": 103.0, "stop0": 95.0,
         "theo_shares": 40, "blocked_by": None},
        {"symbol": "BBB", "trigger_price": 50.0, "limit_price": 51.0, "stop0": 45.0,
         "theo_shares": None, "blocked_by": "M9"},
    ]  # fmt: skip
    ex = [("CCC", Event("x", "TREND_EXIT", date(2026, 11, 6)))]
    txt = weekly_summary(date(2026, 11, 6), "RISK_ON", 4, 205, sigs, 29, ex, "dq: 0 errores")
    assert "AAA: activación 101.50, límite 103.00, stop 95.00, 40 acciones" in txt
    assert "Sombras: BBB (M9)" in txt
    assert "CCC: pérdida de tendencia (X7)" in txt
    assert "elegibles 205" in txt


def test_weekly_summary_without_signals() -> None:
    txt = weekly_summary(date(2026, 11, 6), "NEUTRAL", 3, 210, [], 10, [], "dq ok")
    assert "Sin señales esta semana." in txt


def test_daily_alerts() -> None:
    d = date(2026, 11, 10)
    ev = [("AAA", Event("x", "TRIGGERED", d, 101.0)),
          ("AAA", Event("x", "STOP_RAISED", d, 97.5)),
          ("BBB", Event("y", "CLOSED", d, 40.0, {"rule": "TREND_EXIT"}))]  # fmt: skip
    txt = daily_alerts(ev, [("AAA", Earnings(date(2026, 11, 12), "bmo"))],
                       [("AAA", date(2026, 11, 12))])  # fmt: skip
    assert txt is not None
    assert "AAA 2026-11-10: orden ejecutada: coloca hoy el stop GTC (K4) a 101.00" in txt
    assert "sube el stop en el broker a 97.50" in txt
    assert "BBB 2026-11-10: posición cerrada: pérdida de tendencia (X7)" in txt
    assert "venta de la mitad mañana" in txt


def test_no_alerts_no_message() -> None:
    assert daily_alerts([], [], []) is None


def test_daily_alert_lists_thesis_invalidators_for_earnings_positions() -> None:
    txt = daily_alerts(
        [], [], [("AAA", date(2026, 11, 12)), ("CCC", date(2026, 11, 12))],
        {"AAA": ["margen bruto < 40 %", "  "], "ZZZ": ["no aplica"]},
    )  # fmt: skip
    assert txt is not None
    assert "Invalidadores de la tesis de AAA: margen bruto < 40 %" in txt
    assert "CCC: resultados" in txt
    assert "Invalidadores de la tesis de CCC" not in txt  # no thesis written
    assert "ZZZ" not in txt  # not an earnings alert today


def test_daily_alert_invalidators_alone_send_nothing() -> None:
    assert daily_alerts([], [], [], {"AAA": ["x"]}) is None
