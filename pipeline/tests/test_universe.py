from __future__ import annotations

from datetime import date

import pytest

from radar.normalize.cik import (
    SourceHit,
    build_name_index,
    name_key,
    names_match,
    resolve_interval,
)
from radar.providers.constituents import (
    CurrentMember,
    Interval,
    normalize_cik,
    parse_datasets_constituents,
    parse_fja_history,
    reconcile_current,
)

FJA = """date,tickers
2015-01-02,"AAA,BBB,EMC"
2016-09-07,"AAA,BBB,NEW"
2017-01-03,"AAA,NEW,EMC"
"""


def test_fja_intervals_end_the_day_before_removal_and_handle_reentry() -> None:
    ivs, last = parse_fja_history(FJA)
    assert last == date(2017, 1, 3)
    by = {(i.ticker, i.start): i.end for i in ivs}
    assert by[("EMC", date(2015, 1, 2))] == date(2016, 9, 6)
    assert by[("EMC", date(2017, 1, 3))] is None  # same ticker re-enters -> new interval
    assert by[("BBB", date(2015, 1, 2))] == date(2017, 1, 2)
    assert by[("NEW", date(2016, 9, 7))] is None


def _member(sym: str, added: date | None, cik: str | None = "1") -> CurrentMember:
    return CurrentMember(
        symbol=sym,
        name=f"{sym} Inc.",
        gics_sector="Information Technology",
        gics_sub_industry="Software",
        cik=normalize_cik(cik),
        date_added=added,
    )


def test_reconcile_adds_new_members_and_closes_removed_ones_as_inferred() -> None:
    ivs, last = parse_fja_history(FJA)
    cur = [_member("AAA", None), _member("NEW", None), _member("ZZZ", date(2017, 3, 20))]
    out = reconcile_current(ivs, last, cur)
    zzz = next(i for i in out if i.ticker == "ZZZ")
    assert (zzz.start, zzz.end, zzz.source) == (date(2017, 3, 20), None, "inferred")
    emc = next(i for i in out if i.ticker == "EMC" and i.start == date(2017, 1, 3))
    assert (emc.end, emc.source) == (date(2017, 3, 19), "inferred")


def test_datasets_parser_normalises_cik_and_rejects_short_files() -> None:
    head = (
        "Symbol,Security,GICS Sector,GICS Sub-Industry,Headquarters Location,"
        "Date added,CIK,Founded\n"
    )
    row = (
        'MMM,3M,Industrials,Industrial Conglomerates,"Saint Paul, Minnesota",'
        "1957-03-04,66740,1902\n"
    )
    members = parse_datasets_constituents(head + row * 460)
    assert members[0].cik == "0000066740"
    assert members[0].date_added == date(1957, 3, 4)
    with pytest.raises(ValueError, match="expected"):
        parse_datasets_constituents(head + row)


@pytest.mark.parametrize(
    ("a", "b", "same"),
    [
        ("EMC CORPORATION", "EMC CORP", True),
        ("EMC CORPORATION", "VMWARE, INC.", False),
        ("3M", "3M CO", True),
        ("Alphabet Inc. (Class A)", "Alphabet Inc.", True),
        ("AT&T Inc.", "AT&T INC.", True),
        ("DOW CHEMICAL CO", "Dow Inc.", True),  # same first token: the CIK check is per date
        ("Apple Inc.", "Applied Materials Inc", False),
    ],
)
def test_names_match(a: str, b: str, same: bool) -> None:
    assert names_match(a, b) is same


def _names(cik: str) -> list[str]:
    return {
        "0000790070": ["EMC CORP"],
        "0001124610": ["VMWARE LLC", "VMWARE, INC."],
        "0000066740": ["3M CO", "MINNESOTA MINING & MANUFACTURING CO"],
    }.get(cik, [])


def test_massive_cik_with_wrong_name_falls_back_to_edgar_name_index() -> None:
    idx = build_name_index(["EMC CORP:0000790070:", "VMWARE, INC.:0001124610:"])
    r = resolve_interval(
        "EMC",
        date(2012, 1, 1),
        date(2016, 9, 6),
        "fja05680",
        override=None,
        current=None,
        massive=SourceHit("0001124610", "EMC CORPORATION"),
        edgar_names=_names,
        name_index=idx,
    )
    assert (r.cik, r.cik_source) == ("0000790070", "edgar_name")
    assert "mismatch" in r.note


def test_override_wins_and_ambiguous_names_stay_unresolved() -> None:
    ov = resolve_interval(
        "X", date(2013, 1, 1), None, "fja05680",
        override=("0000000042", "X CORP"), current=None, massive=None,
        edgar_names=_names, name_index={},
    )  # fmt: skip
    assert (ov.cik, ov.cik_source) == ("0000000042", "override")
    idx = {name_key("ACME CORP"): {"0000000001", "0000000002"}}
    un = resolve_interval(
        "ACME", date(2013, 1, 1), date(2014, 1, 1), "fja05680",
        override=None, current=None, massive=SourceHit(None, "ACME CORP"),
        edgar_names=_names, name_index=idx,
    )  # fmt: skip
    assert un.cik is None
    assert un.cik_source == "unresolved"
    assert "2 EDGAR CIKs" in un.note


def test_current_member_cik_is_verified_against_edgar() -> None:
    r = resolve_interval(
        "MMM", date(1996, 1, 2), None, "fja05680",
        override=None, current=SourceHit("0000066740", "3M"), massive=None,
        edgar_names=_names, name_index={},
    )  # fmt: skip
    assert (r.cik, r.cik_source) == ("0000066740", "datasets")


def test_interval_overlap() -> None:
    iv = Interval(ticker="A", start=date(2010, 1, 1), end=date(2011, 12, 31))
    assert not iv.overlaps(date(2012, 1, 1))
    assert Interval(ticker="A", start=date(2010, 1, 1), end=None).overlaps(date(2012, 1, 1))


def test_committed_cik_table_covers_every_interval_since_2012() -> None:
    """DATA §5.1: every ticker-interval in the index since 2012 maps to a CIK."""
    from radar.ingest.universe import CIK_TABLE, WINDOW_START, read_table

    rows = read_table(CIK_TABLE)
    assert len(rows) > 800
    missing = [f"{r.ticker} {r.start}" for r in rows if not r.cik]
    assert missing == []
    assert all(r.end is None or r.end >= WINDOW_START for r in rows)
    # one company per interval: no two open intervals share a ticker
    open_tickers = [r.ticker for r in rows if r.end is None]
    assert len(open_tickers) == len(set(open_tickers))


def test_apply_splits_cuts_one_ticker_used_by_two_companies() -> None:
    from radar.ingest.universe import apply_splits
    from radar.providers.constituents import Interval

    ivs = [
        Interval(ticker="AGN", start=date(1996, 1, 2), end=date(2020, 5, 11)),
        Interval(ticker="XYZ", start=date(2010, 1, 1), end=None),
    ]
    out = apply_splits(ivs, [("AGN", date(2015, 3, 17)), ("XYZ", date(2000, 1, 1))])
    assert [(i.ticker, i.start, i.end, i.source) for i in out] == [
        ("AGN", date(1996, 1, 2), date(2015, 3, 16), "fja05680"),
        ("AGN", date(2015, 3, 17), date(2020, 5, 11), "split"),
        ("XYZ", date(2010, 1, 1), None, "fja05680"),
    ]
