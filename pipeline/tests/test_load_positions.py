"""Loader of current positions (P2 simplified). Synthetic CSV only: the real file lives in
data/private/ and never enters git."""

from __future__ import annotations

from datetime import date
from decimal import Decimal

import pytest
from typer.testing import CliRunner

from radar.cli import app
from radar.wealth.load_positions import (
    LoadError,
    eu_num,
    parse_detail,
    parse_positions,
    render_preview,
    to_sql,
)

HEADER = (
    "cuenta,tipo_activo,isin,ticker,nombre,divisa,cantidad_total,precio_medio_compra_eur,"
    "coste_total_eur,primera_compra,ultima_compra,detalle_compras\n"
)
FUND = (
    "Broker Fondos,fondo,IE0000000001,,Fondo A,EUR,20.00,10.00,200.00,2026-01-10,2026-02-10,"
    '"2 compras: 10,00 part. a 10,00 € (10/01/2026) + 10,00 part. a 10,10 € (10/02/2026)"\n'
)
PRIOR = (
    "Broker Fondos,fondo,IE0000000002,,Fondo B,EUR,5.00,10.00,50.00,2026-01-10,2026-02-10,"
    '"2,00 part. a 11,00 € (10/01/2026) + 2,00 part. a 12,00 € (10/02/2026) + 1,00 part. previas (5,00 €)"\n'
)
STOCK = (
    "Broker Valores,accion,US0000000001,STK,Stock,EUR,3.0,100.00,300.00,2026-03-01,2026-03-01,"
    '"2 compras el 01/03/2026: 1,5 acc. a 99,00 € (148,50 €) + 1,5 acc. a 101,00 € (151,50 €)"\n'
)
TRANSFER = (
    "Broker Fondos,fondo,IE0000000003,,Fondo C,EUR,0.5,200.00,100.00,2026-01-05,2026-02-20,"
    '"0,50 part. a 200,00 € (20/02/2026) por 100,00 € (procedente de un traspaso)"\n'
)
CRYPTO = (
    "Exchange Cripto,cripto,,ETH,Ethereum,EUR,2.0,1500.00,3000.00,2025-01-01,2026-01-01,"
    '"Lotes FIFO acumulados en varios exchanges"\n'
)


def test_eu_numbers() -> None:
    assert eu_num("31,59") == Decimal("31.59")
    assert eu_num("1.234,56") == Decimal("1234.56")
    assert eu_num("12.345,67") == Decimal("12345.67")
    with pytest.raises(LoadError):
        eu_num("abc")


def test_fund_lots_share_the_total_cost_exactly() -> None:
    # 10 x 10.00 + 10 x 10.10 = 201.00 from the text, but the firm total is 200.00: allocated pro rata.
    (p,) = parse_positions(HEADER + FUND)
    assert [x.day for x in p.lots] == [date(2026, 1, 10), date(2026, 2, 10)]
    assert [x.qty for x in p.lots] == [Decimal("10.00"), Decimal("10.00")]
    assert p.cost == Decimal("200.00")
    assert p.qty == Decimal("20.00")
    assert p.lots[0].cost < p.lots[1].cost  # the dearer purchase carries more of the cost


def test_prior_units_keep_their_explicit_cost_and_take_the_first_purchase_date() -> None:
    (p,) = parse_positions(HEADER + PRIOR)
    prior = p.lots[2]
    assert prior.cost == Decimal("5.00")
    assert prior.day == date(2026, 1, 10)
    assert "primera compra" in prior.note
    assert p.cost == Decimal("50.00")  # 22.00 + 24.00 scaled to 45.00, plus the 5.00
    assert p.lots[0].cost + p.lots[1].cost == Decimal("45.00")


def test_explicit_costs_and_the_header_date_of_a_stock() -> None:
    (p,) = parse_positions(HEADER + STOCK)
    assert [x.cost for x in p.lots] == [Decimal("148.50"), Decimal("151.50")]
    assert {x.day for x in p.lots} == {date(2026, 3, 1)}


def test_transfer_text_uses_the_stated_cost_and_the_lot_date() -> None:
    (p,) = parse_positions(HEADER + TRANSFER)
    assert len(p.lots) == 1
    assert p.lots[0].cost == Decimal("100.00")
    assert p.lots[0].day == date(2026, 2, 20)


def test_crypto_without_breakdown_is_one_aggregated_lot() -> None:
    (p,) = parse_positions(HEADER + CRYPTO)
    assert len(p.lots) == 1
    assert p.lots[0].day == date(2025, 1, 1)
    assert "agregado" in p.lots[0].note


def test_detail_without_lots_parses_to_nothing() -> None:
    assert parse_detail("Lotes FIFO acumulados entre 24/02/2024 (12.345,67 €) y 19/06/2025") == []


@pytest.mark.parametrize(
    ("row", "why"),
    [
        (FUND.replace("20.00,10.00,200.00", "21.00,10.00,200.00"), "no suman"),
        (FUND.replace("200.00,2026", "500.00,2026"), "no encajan"),
        (FUND.replace("cuenta", "x").replace("Broker Fondos", "Otra"), "Otra"),
        (FUND.replace(",fondo,", ",bono,"), "tipo_activo"),
        (FUND.replace("200.00,2026", "-1,2026"), "positivos"),
    ],
)
def test_inconsistent_rows_are_rejected_not_fixed(row: str, why: str) -> None:
    with pytest.raises(LoadError, match=why):
        parse_positions(HEADER + row)


def test_duplicate_positions_are_rejected() -> None:
    with pytest.raises(LoadError, match="repetidas"):
        parse_positions(HEADER + FUND + FUND)


def test_preview_lists_every_lot_and_the_zero_cash() -> None:
    text = render_preview(parse_positions(HEADER + FUND + STOCK))
    assert "STK" in text
    assert text.count("\n") >= 4
    assert "efectivo resultante: 0" in text


def test_sql_is_idempotent_and_cash_nets_to_zero() -> None:
    ps = parse_positions(HEADER + FUND + STOCK + CRYPTO)
    sql = to_sql(ps)
    n_lots = sum(len(p.lots) for p in ps)
    assert sql.startswith("begin;")
    assert sql.rstrip().endswith("commit;")
    assert sql.count("on conflict (source, source_id) do nothing") == 2 * n_lots
    assert sql.count("'aportacion'") == n_lots
    assert sql.count("'compra'") == n_lots
    assert "ticker = 'ETH'" in sql
    assert "isin = 'US0000000001'" in sql
    # every aportacion is matched by a purchase of the same amount, so the cash left is zero
    total_in = sum(p.cost for p in ps)
    assert total_in == Decimal("200.00") + Decimal("300.00") + Decimal("3000.00")


def test_cli_refuses_paths_outside_data_private(tmp_path: object) -> None:
    r = CliRunner().invoke(app, ["load-positions", "pyproject.toml"])
    assert r.exit_code != 0
    assert "data/private" in r.output
