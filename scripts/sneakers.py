"""Signature Sneakers: the wording and the link for one player, from nba-player-data's sneakers.json.

Read when the pages are built, never in the visitor's browser. The last good copy is committed; when the file cannot be
read, or looks wrong, that copy is used and the build goes on. Only the fields in FIELDS are kept: the "could be" count,
the second lines and the years are not shown anywhere, so they are not stored.

The same file lives in nba-awards, salary-season-finder and hoopsmatic-hubs, so the text reads the same in all three.
"""
import json
import os
import re
import urllib.request

URL = "https://jsierrahoopshype.github.io/nba-player-data/sneakers.json"
PAGE = "https://hoopsmatic.com/signature-sneakers/"
FIELDS = ("PLAYER", "BRAND", "NUMBER_OF_SHOES", "DONE", "SLUG")
_SLUG = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
_YEAR = re.compile(r"\s*\((\d{4})\)\s*$")


def usable(rows):
    """{PLAYER: row} of the players with a confirmed model and a page of their own."""
    out = {}
    for r in rows if isinstance(rows, list) else ():
        if not isinstance(r, dict):
            continue
        n, slug = r.get("NUMBER_OF_SHOES"), r.get("SLUG")
        if (type(n) is int and n > 0 and isinstance(slug, str) and _SLUG.fullmatch(slug)
                and isinstance(r.get("PLAYER"), str) and r["PLAYER"].strip() and brands(r)):
            out[r["PLAYER"]] = {k: r.get(k) for k in FIELDS}
    return out


def brands(row):
    return [b.strip() for b in str(row.get("BRAND") or "").split(",") if b.strip()]


def join(words):
    return words[0] if len(words) == 1 else ", ".join(words[:-1]) + " and " + words[-1]


def text(row):
    """'24 signature models with Nike', or 'At least 5 signature models with Jordan' while his history is not complete."""
    n = row["NUMBER_OF_SHOES"]
    s = f"{n} signature model{'' if n == 1 else 's'} with {join(brands(row))}"
    return s if row.get("DONE") is True else "At least " + s


def url(row):
    return f"{PAGE}player/{row['SLUG']}/"


def birth_year(name):
    """The birth year nba-player-data adds to a name two players share: 'Dee Brown (1968)' -> 1968."""
    m = _YEAR.search(name or "")
    return int(m.group(1)) if m else None


def load(path):
    """The committed copy as {PLAYER: row}; {} when there is none, so the pages are built without the links."""
    try:
        with open(path, encoding="utf-8") as f:
            return usable(json.load(f))
    except (OSError, ValueError):
        return {}


def _download(address):
    req = urllib.request.Request(address, headers={"User-Agent": "hoopsmatic-build"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read()


def refresh(path, get=_download):
    """Bring the committed copy up to date. Never raises. A file that cannot be read, or that lost more than a third of
    its players, is not taken. Returns what happened, for the build log."""
    old = load(path)
    try:
        new = usable(json.loads(get(URL).decode("utf-8")))
    except Exception as ex:                                  # noqa: BLE001  no reason is good enough to stop the build
        return f"sneakers.json not read ({type(ex).__name__}): keeping the last good copy, {len(old)} players"
    if not new or len(new) * 3 < len(old) * 2:
        return f"sneakers.json has {len(new)} players against {len(old)}: keeping the last good copy"
    if new != old:
        body = "[\n" + ",\n".join(json.dumps(new[k], ensure_ascii=False) for k in sorted(new)) + "\n]\n"
        tmp = str(path) + ".tmp"
        try:
            with open(tmp, "w", encoding="utf-8") as f:
                f.write(body)
            os.replace(tmp, path)
        except OSError as ex:
            return f"sneakers.json not saved ({type(ex).__name__}): keeping the last good copy, {len(old)} players"
    return f"ok sneakers.json {len(new)} players"
