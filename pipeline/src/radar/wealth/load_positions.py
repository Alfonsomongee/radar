"""Loader of opening positions from a local CSV (Patrimonio P2; docs/PORTFOLIO.md §9).

Reads ``data/private/imports/posiciones_actuales.csv`` (one row per position, with its
total quantity, total FIFO cost in EUR and optional purchase detail) and builds the opening
ledger rows: for every lot an ``aportacion`` of EUR into the account plus a ``compra`` that spends
exactly that cash, so cash nets to 0 and nothing needs an incident.

Pure: parsing, validation, preview and SQL text. The CSV never enters git (``data/private/`` is
ignored); tests use synthetic files. The SQL is idempotent (``on conflict (source, source_id) do
nothing``), so loading twice changes nothing.
"""

from __future__ import annotations

import csv
import io
import re
from dataclasses import dataclass
from datetime import date
from decimal import ROUND_HALF_EVEN, Decimal

SOURCE = "seed_posiciones_actuales"
CENT = Decimal("0.01")
EURO_TOLERANCE = Decimal("0.01")

# CSV "cuenta" -> (pf_accounts.entity, pf_accounts.name)
ACCOUNTS: dict[str, tuple[str, str]] = {
    "Broker Fondos": ("Broker Fondos (Ejemplo)", "Fondos"),
    "Broker Valores": ("Broker Valores (Ejemplo)", "Valores"),
    "Wallet Autocustodia": ("Wallet Autocustodia (Ejemplo)", "BTC"),
    "Exchange Cripto": ("Exchange Cripto (Ejemplo)", "Cripto"),
}
KINDS = {"fondo", "accion", "etf", "cripto"}


class LoadError(ValueError):
    """The file does not describe a consistent set of positions: nothing is loaded."""


@dataclass(frozen=True)
class Lot:
    qty: Decimal
    cost: Decimal  # EUR, firm (adds up to the position's total cost)
    day: date
    note: str = ""


@dataclass(frozen=True)
class Position:
    account: tuple[str, str]
    kind: str
    isin: str | None
    ticker: str | None
    name: str
    lots: tuple[Lot, ...]

    @property
    def key(self) -> str:
        return self.isin or self.ticker or self.name

    @property
    def qty(self) -> Decimal:
        return sum((x.qty for x in self.lots), Decimal(0))

    @property
    def cost(self) -> Decimal:
        return sum((x.cost for x in self.lots), Decimal(0))


# --- parsing ----------------------------------------------------------------------------------


def eu_num(s: str) -> Decimal:
    """'1.234,56' -> 1234.56; '31,59' -> 31.59 (free text of the detail column)."""
    t = s.strip().replace(".", "").replace(",", ".")
    try:
        return Decimal(t)
    except ArithmeticError:
        raise LoadError(f"número no válido: {s!r}") from None


def _day_dmy(s: str) -> date:
    d, m, y = s.split("/")
    return date(int(y), int(m), int(d))


_NUM = r"\d[\d.]*(?:,\d+)?"
_PRIOR = re.compile(rf"(?P<q>{_NUM}) part\. previas \((?P<c>{_NUM}) €\)")
_BUY = re.compile(rf"(?P<q>{_NUM}) (?:part|acc)\. a (?P<p>{_NUM}) €(?P<rest>.*)")
_DATE = re.compile(r"\((\d{2}/\d{2}/\d{4})\)")
_PAREN_COST = re.compile(rf"\((?P<c>{_NUM}) €\)")
_POR_COST = re.compile(rf"\bpor (?P<c>{_NUM}) €")
_HEAD_DATE = re.compile(r"\bel (\d{2}/\d{2}/\d{4})\b")


@dataclass(frozen=True)
class _RawLot:
    qty: Decimal
    price: Decimal | None
    cost: Decimal | None  # explicit cost when the detail gives it
    day: date | None
    note: str


def parse_detail(detail: str) -> list[_RawLot]:
    """Lots described in the free-text detail; empty when the text gives no per-lot breakdown."""
    head = _HEAD_DATE.search(detail)
    head_day = _day_dmy(head.group(1)) if head else None
    body = detail.split(":", 1)[1] if ":" in detail.split("(")[0] else detail
    out: list[_RawLot] = []
    for chunk in (c.strip() for c in body.split(" + ")):
        pm = _PRIOR.search(chunk)
        if pm:
            out.append(
                _RawLot(eu_num(pm["q"]), None, eu_num(pm["c"]), None, "participaciones previas")
            )
            continue
        bm = _BUY.search(chunk)
        if not bm:
            continue
        rest = bm["rest"]
        dm = _DATE.search(rest)
        cm = _POR_COST.search(rest) or _PAREN_COST.search(rest)
        out.append(
            _RawLot(
                eu_num(bm["q"]),
                eu_num(bm["p"]),
                eu_num(cm["c"]) if cm else None,
                _day_dmy(dm.group(1)) if dm else head_day,
                "",
            )
        )
    return out


def _allocate(total: Decimal, raw: list[_RawLot]) -> list[Decimal]:
    """Per-lot cost that adds up EXACTLY to ``total``: explicit costs stay as written; the rest share
    what is left in proportion to units x price (rounded to cents, the last one absorbs rounding)."""
    fixed = sum((x.cost for x in raw if x.cost is not None), Decimal(0))
    floating = [i for i, x in enumerate(raw) if x.cost is None]
    left = total - fixed
    if not floating:
        if abs(left) > EURO_TOLERANCE:
            raise LoadError(f"los costes del detalle ({fixed}) no suman el coste total ({total})")
        return [x.cost or Decimal(0) for x in raw]
    weights = {i: raw[i].qty * (raw[i].price or Decimal(0)) for i in floating}
    wsum = sum(weights.values(), Decimal(0))
    if wsum <= 0 or left <= 0:
        raise LoadError("no se puede repartir el coste entre las compras del detalle")
    # The detail is rounded text; a large gap means the detail and the total describe different things.
    if abs(wsum - left) > max(Decimal(1), left * Decimal("0.01")):
        raise LoadError(
            f"unidades x precio ({wsum:.2f}) no encajan con el coste total restante ({left:.2f})"
        )
    out = [x.cost if x.cost is not None else Decimal(0) for x in raw]
    given = Decimal(0)
    for n, i in enumerate(floating):
        share = (
            left - given
            if n == len(floating) - 1
            else (left * weights[i] / wsum).quantize(CENT, ROUND_HALF_EVEN)
        )
        out[i] = share
        given += share
    return out


def parse_positions(csv_text: str) -> list[Position]:
    rows = list(csv.DictReader(io.StringIO(csv_text)))
    if not rows:
        raise LoadError("el archivo no tiene posiciones")
    out: list[Position] = []
    for n, row in enumerate(rows, start=2):  # line numbers as in a spreadsheet (header = 1)
        where = f"línea {n} ({row.get('nombre', '?')})"
        try:
            account = ACCOUNTS[row["cuenta"].strip()]
            kind = row["tipo_activo"].strip()
            if kind not in KINDS:
                raise LoadError(f"tipo_activo desconocido: {kind!r}")
            qty = Decimal(row["cantidad_total"])
            cost = Decimal(row["coste_total_eur"])
            first = date.fromisoformat(row["primera_compra"])
        except (KeyError, ArithmeticError, ValueError) as e:
            raise LoadError(f"{where}: {e}") from None
        if qty <= 0 or cost <= 0:
            raise LoadError(f"{where}: cantidad y coste deben ser positivos")
        raw = parse_detail(row.get("detalle_compras", ""))
        if raw:
            if sum((x.qty for x in raw), Decimal(0)) != qty:
                raise LoadError(f"{where}: las cantidades del detalle no suman {qty}")
            try:
                costs = _allocate(cost, raw)
            except LoadError as e:
                raise LoadError(f"{where}: {e}") from None
            lots = tuple(
                Lot(
                    x.qty,
                    c,
                    x.day or first,
                    "; ".join(t for t in (x.note, "" if x.day else "fecha = primera compra") if t),
                )
                for x, c in zip(raw, costs, strict=True)
            )
        else:
            lots = (
                Lot(qty, cost, first, "lote agregado (FIFO acumulado); fecha = primera compra"),
            )
        if sum((x.cost for x in lots), Decimal(0)) != cost:
            raise LoadError(f"{where}: el coste de los lotes no suma el coste total")
        out.append(
            Position(
                account,
                kind,
                row.get("isin", "").strip() or None,
                row.get("ticker", "").strip() or None,
                row["nombre"].strip(),
                lots,
            )
        )
    keys = [p.key for p in out]
    if len(set(keys)) != len(keys):
        raise LoadError("hay posiciones repetidas en el archivo")
    return out


# --- preview ----------------------------------------------------------------------------------


def render_preview(positions: list[Position]) -> str:
    lines = ["Posición | cuenta | lote | fecha | cantidad | coste EUR | nota"]
    total = Decimal(0)
    for p in positions:
        for i, lot in enumerate(p.lots, start=1):
            lines.append(
                f"{p.ticker or p.isin} | {p.account[0]} · {p.account[1]} | {i} | {lot.day} | {lot.qty} | {lot.cost} | {lot.note}"
            )
        total += p.cost
    lines.append(
        f"Total aportado (= coste): {total} EUR en {len(positions)} posiciones; efectivo resultante: 0"
    )
    return "\n".join(lines)


# --- SQL --------------------------------------------------------------------------------------


def _q(s: str) -> str:
    return "'" + s.replace("'", "''") + "'"


def _instrument(p: Position) -> str:
    if p.isin:
        return f"(select id from public.pf_instruments where isin = {_q(p.isin)})"
    return f"(select id from public.pf_instruments where kind = {_q(p.kind)} and ticker = {_q(p.ticker or '')})"


_EUR = "(select id from public.pf_instruments where kind = 'efectivo' and ticker = 'EUR')"


def to_sql(positions: list[Position]) -> str:
    """Idempotent SQL: re-running it inserts nothing new."""
    cols = (
        "account_id, type, occurred_at, occurred_tz, instrument_id, quantity, price, price_ccy, "
        "counter_instrument_id, counter_quantity, value_eur, value_source, source, source_id, "
        "status, notes, created_by"
    )
    stmts = ["begin;"]
    for p in positions:
        acct = f"(select id from public.pf_accounts where entity = {_q(p.account[0])} and name = {_q(p.account[1])})"
        for i, lot in enumerate(p.lots, start=1):
            note = f"Carga inicial desde posiciones_actuales.csv: coste firme{(' · ' + lot.note) if lot.note else ''}"
            sid = f"{p.key}:{i}"
            stmts.append(
                f"insert into public.pf_transactions ({cols}) values ({acct}, 'aportacion', "
                f"'{lot.day}T11:00:00Z', 'Europe/Madrid', {_EUR}, {lot.cost}, null, null, null, null, "
                f"{lot.cost}, 'manual', {_q(SOURCE)}, {_q(sid + ':aportacion')}, 'ok', {_q(note)}, 'loader') "
                "on conflict (source, source_id) do nothing;"
            )
            price = (lot.cost / lot.qty).quantize(Decimal("0.00000001"), ROUND_HALF_EVEN)
            stmts.append(
                f"insert into public.pf_transactions ({cols}) values ({acct}, 'compra', "
                f"'{lot.day}T12:00:00Z', 'Europe/Madrid', {_instrument(p)}, {lot.qty}, {price}, 'EUR', {_EUR}, "
                f"{-lot.cost}, {lot.cost}, 'manual', {_q(SOURCE)}, {_q(sid + ':compra')}, 'ok', {_q(note)}, 'loader') "
                "on conflict (source, source_id) do nothing;"
            )
    stmts.append("commit;")
    return "\n".join(stmts) + "\n"
