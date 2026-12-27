"""The "Signature sneakers" link on the player pages, and the file behind it."""

from __future__ import annotations

import glob
import json
import os
import re

import pytest

import factoids as F
import prerender_pages as PP
import sneakers as SN
from prerender import config as C
from prerender import entities as E
from prerender import slugs as S

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
LINK = re.compile(r'<li><a href="(https://hoopsmatic\.com/signature-sneakers/[^"]*)">([^<]*)</a></li>')


def row(n=1, brand="Nike", done=True, **kw):
    return dict(dict(PLAYER="A B", BRAND=brand, NUMBER_OF_SHOES=n, DONE=done, SLUG="a-b"), **kw)


@pytest.fixture(scope="module")
def players():
    idx = F.build_index(F.load_data())
    return E.build_all(idx, S.load(os.path.join(REPO, C.SLUGS_PATH)))["players"]


@pytest.fixture(scope="module")
def rows():
    return SN.load(os.path.join(REPO, C.SNEAKERS_PATH))


@pytest.fixture(scope="module")
def linked():
    """{slug: [(url, label)]} of every built player page with the link."""
    out = {}
    for path in glob.glob(os.path.join(REPO, "player", "*", "index.html")):
        with open(path, encoding="utf-8") as fh:
            html = fh.read()
        if "signature-sneakers" in html:
            out[os.path.basename(os.path.dirname(path))] = LINK.findall(html)
    return out


# the wording is the one file nba-awards and hoopsmatic-hubs use too

@pytest.mark.parametrize("given,want", [
    (row(24), "24 signature models with Nike"),
    (row(5, "Jordan", False), "At least 5 signature models with Jordan"),
    (row(1, "Converse"), "1 signature model with Converse"),
    (row(21, "adidas, Nike"), "21 signature models with adidas and Nike"),
    (row(4, "Nike, AND1, adidas"), "4 signature models with Nike, AND1 and adidas"),
])
def test_the_wording(given, want):
    assert SN.text(given) == want


def test_only_a_confirmed_model_with_a_page_counts():
    assert SN.usable([row()])
    for bad in (row(0), row(SLUG=""), row(SLUG="../x"), row(SLUG='a"b')):
        assert SN.usable([bad]) == {}


def test_a_file_that_cannot_be_read_keeps_the_last_good_copy(tmp_path):
    path = tmp_path / "sneakers.json"
    good = [row(PLAYER="P %d" % i, SLUG="p-%d" % i) for i in range(9)]
    SN.refresh(path, lambda url: json.dumps(good).encode())
    before = path.read_text()
    assert len(SN.load(path)) == 9

    def down(url):
        raise OSError("down")
    for get in (down, lambda url: b"<html>", lambda url: b"[]",
                lambda url: json.dumps(good[:2]).encode()):
        assert "keeping the last good copy" in SN.refresh(path, get)
        assert path.read_text() == before


def test_with_no_copy_at_all_nobody_gets_the_link(players, tmp_path):
    assert PP.sneaker_links(players, SN.load(tmp_path / "none.json")) == {}


def test_every_page_with_the_link_has_it_once_and_it_is_his(players, rows, linked):
    want = {p.slug: [(SN.url(rows[p.name]), "Signature sneakers")]
            for p in players if p.name in rows}
    assert len(want) > 100
    assert linked == want


def test_the_link_is_the_last_of_the_related_list(linked):
    with open(os.path.join(REPO, "player", "lebron-james", "index.html"), encoding="utf-8") as fh:
        html = fh.read()
    related = html[html.index("<h2>Related</h2>"):]
    items = re.findall(r"<li><a [^>]*>([^<]*)</a></li>", related[:related.index("</ul>")])
    assert items[-1] == "Signature sneakers"
    assert "neaker" not in html[:html.index("</head>")]


def test_the_shared_names_link_only_the_man_with_the_shoes(linked):
    assert linked["dee-brown-1968"][0][0].endswith("/player/dee-brown/")
    assert linked["larry-johnson-1969"][0][0].endswith("/player/larry-johnson/")
    assert "dee-brown-1984" not in linked
    assert "gary-payton-ii" not in linked and "tim-hardaway-jr" not in linked


def test_a_bare_shared_name_or_the_wrong_year_is_nobody(players):
    shoes = row(1, "Reebok", SLUG="dee-brown")
    assert PP.sneaker_links(players, {"Dee Brown": shoes}) == {}
    assert len(PP.sneaker_links(players, {"Dee Brown (1968)": shoes})) == 1
    namesake = [p for p in players if p.name == "Dee Brown (1984)"][0]
    renamed = E.PlayerIdentity("x", "Dee Brown (1968)", namesake.records, data_key="x")
    assert PP.sneaker_links([renamed], {"Dee Brown (1968)": shoes}) == {}


def test_a_name_with_two_pages_gets_no_link(players):
    lebron = [p for p in players if p.name == "LeBron James"]
    shoes = {"LeBron James": row(24, SLUG="lebron-james")}
    assert len(PP.sneaker_links(lebron, shoes)) == 1
    assert PP.sneaker_links(lebron * 2, shoes) == {}


def test_a_player_without_shoes_has_no_link(rows, linked):
    assert "Gary Payton II" not in rows
    assert "alex-caruso" not in linked
