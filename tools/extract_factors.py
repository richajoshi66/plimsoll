# /// script
# requires-python = ">=3.12"
# dependencies = ["openpyxl==3.1.5"]
# ///
"""Write packages/factors/data/*.json from the publishers' own spreadsheets.

    uv run tools/extract_factors.py            # write
    uv run tools/extract_factors.py --check    # fail if the committed files differ

The spreadsheets are not committed. Download each URL below into .data/sources/. A file whose
SHA-256 differs from the one recorded here is refused, so a silent correction by a publisher is
noticed instead of absorbed.
"""

import hashlib
import json
import re
import sys
import warnings
from collections import Counter
from decimal import Decimal
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parent.parent
SOURCES = ROOT / ".data" / "sources"
OUT = ROOT / "packages" / "factors" / "data"

UK_ATTRIBUTION = (
    "Contains public sector information licensed under the Open Government Licence v3.0. "
    "Source: Department for Energy Security and Net Zero, {title}. Crown copyright."
)
UK_LICENCE = {
    "name": "Open Government Licence v3.0",
    "url": "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/",
}
EPA_LICENCE = {
    "name": "US public domain (17 U.S.C. 105)",
    "url": "https://edg.epa.gov/epa_data_license.html",
}

UK_EDITIONS = {
    2025: {
        "file": "ghg-conversion-factors-2025-flat-format.xlsx",
        "sha256": "8bfdb45b81ec4a88e3bdf4584637330f62e6bd09ce1940e654c5d7b7f736de94",
        "media": "6846b6ea57f3515d9611f0dd",
        "version": "1",
        "published": "2025-06-10",
    },
    2026: {
        "file": "ghg-conversion-factors-2026-flat-format-revised.xlsx",
        "sha256": "a9a455ab396dae226d510c7be6233748416d490c41a5d20f3dc7a0c45feecd5e",
        "media": "6a6c9748862aaf18d9c62ac9",
        "version": "1.2",
        "published": "2026-07-31",
    },
}
UK_FULL_2026 = {
    "file": "ghg-conversion-factors-2026-full-set.xlsx",
    "sha256": "b5c4f2f86cdc74707337b2fb013b44ded189a1b528f5e29ea99856ba65ae0205",
}
EPA = {
    "file": "ghg-emission-factors-hub-2025.xlsx",
    "sha256": "43afb91d79b2ae765b3a447549d9e1021a144a407cec5eb804be9fcf69a668a7",
}

UK_MODES = {
    "Vans": "road",
    "HGV (non-refrigerated, all diesel)": "road",
    "HGV (refrigerated, all diesel)": "road",
    "Rail": "rail",
    "Sea tanker": "sea",
    "Cargo ship": "sea",
    "Freight flights": "air",
}
# Generation stands where fuel burnt normally does, and grid losses are separate again (ADR 2).
UK_EXCLUDED = ("Battery Electric Vehicle", "Plug-in Hybrid Electric Vehicle")


def load(source: dict[str, str]) -> openpyxl.Workbook:
    path = SOURCES / source["file"]
    if not path.exists():
        sys.exit(f"missing {path}: see the download URLs in packages/factors/README.md")
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    if digest != source["sha256"]:
        sys.exit(f"{path.name} is not the file these factors were read from: {digest}")
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")  # cosmetic parts of the workbook that openpyxl skips
        return openpyxl.load_workbook(path, data_only=True)


def text(value: float | int | Decimal) -> str:
    """The shortest decimal that is the published cell: 0.07835, never 0.078350000000000003."""
    plain = format(Decimal(repr(value)) if not isinstance(value, Decimal) else value, "f")
    return plain.rstrip("0").rstrip(".") if "." in plain else plain


def slug(*parts: str | None) -> str:
    cleaned = (p.strip().lower().replace("+", " plus").replace(">", "over ") for p in parts if p)
    return "/".join(re.sub(r"[^a-z0-9.]+", "-", p).strip("-") for p in cleaned)


def uk_rows(book: openpyxl.Workbook) -> list[tuple]:
    rows = book["Factors by Category"].iter_rows(min_row=7, values_only=True)
    wanted = ("Freighting goods", "WTT- delivery vehs & freight")
    return [r for r in rows if r[2] in wanted and r[7] == "tonne.km" and r[8] == "kg CO2e"]


def uk_set(year: int, labels: dict[str, tuple]) -> dict:
    edition = UK_EDITIONS[year]
    title = f"Greenhouse gas reporting: conversion factors {year}"
    set_id = f"uk-ghg-{year}"
    factors = []
    for row in uk_rows(load(edition)):
        row_id, value = row[0], row[9]
        # Row ids are stable between editions and labels are not, so both use the 2026 wording.
        level2, level3, level4, column = labels[row_id][3:7]
        if value is None or column in UK_EXCLUDED:
            continue
        stage = "wtt" if level2.startswith("WTT- ") else "ttw"
        kind = level2.removeprefix("WTT- ")
        kind = kind[0].upper() + kind[1:]
        mode = UK_MODES[kind]
        factors.append(
            {
                "id": f"{set_id}/{row_id}",
                "mode": mode,
                "category": slug(kind, level3, level4, column),
                "stage": stage,
                "value": text(value),
                "unit": "kgCO2e/tonne-km",
                # Stated for air only: 2026 methodology paper, paragraph 8.38.
                "distance": {"basis": "gcd", "stated": True}
                if mode == "air"
                else {"basis": "actual", "stated": False},
                "sourceRef": f"Factors by Category, ID {row_id}",
            }
        )
    base = "https://assets.publishing.service.gov.uk/media"
    return {
        "id": set_id,
        "publisher": "UK Department for Energy Security and Net Zero",
        "title": title,
        "version": edition["version"],
        "published": edition["published"],
        "sourceUrl": f"{base}/{edition['media']}/{edition['file']}",
        "sourceSha256": edition["sha256"],
        "licence": UK_LICENCE,
        "attribution": UK_ATTRIBUTION.format(title=title),
        "validity": {
            "from": f"{year}-01-01",
            "to": f"{year + 1}-01-01",
            "basis": "publisher",
            "note": f"Published for reporting {year} emissions.",
        },
        "gwp": "IPCC AR5, 100 years",
        "factors": sorted(factors, key=lambda f: (f["mode"], f["category"], f["stage"])),
    }


def check_against_full_set() -> None:
    """The July 2026 flat file against the June full set, which lays the same data out as tables.

    Every freight value must appear on the matching sheet, in tonne.km rows, at least as often as
    it does in the flat file. That catches a changed value, not two values that swapped places.
    """
    book = load(UK_FULL_2026)
    flat = uk_rows(load(UK_EDITIONS[2026]))
    for sheet in ("Freighting goods", "WTT- delivery vehs & freight"):
        full = Counter(
            text(cell)
            for row in book[sheet].iter_rows(values_only=True)
            if "tonne.km" in row
            for cell in row
            if isinstance(cell, float)
        )
        ours = Counter(text(r[9]) for r in flat if r[2] == sheet and r[9] is not None)
        if missing := ours - full:
            sys.exit(f"flat file and full set disagree on {sheet}: {dict(missing)}")


def epa_set() -> dict:
    sheet = load(EPA)["Emission Factors Hub"]
    # Per short ton-mile rows only. Waterborne craft mixes sea and inland, and the distance
    # behind the aircraft row is not stated, so neither can be placed without guessing.
    rows = {425: ("Medium- and Heavy-Duty TruckC", "road"), 426: ("Rail", "rail")}
    gwp = {"ch4": Decimal(28), "n2o": Decimal(265)}
    factors = []
    for number, (label, mode) in rows.items():
        cells = [sheet[f"{column}{number}"].value for column in "CDEFG"]
        if cells[0] != label or cells[4] != "short ton-mile":
            sys.exit(f"EPA Table 8 moved: row {number} is {cells}")
        co2, ch4, n2o = (Decimal(repr(v)) for v in cells[1:4])
        factors.append(
            {
                "id": f"us-epa-2025/table-8/{mode}",
                "mode": mode,
                "category": slug(label.removesuffix("C") if mode == "road" else label),
                "stage": "ttw",
                "value": text(co2 + (ch4 * gwp["ch4"] + n2o * gwp["n2o"]) / 1000),
                "unit": "kgCO2e/short-ton-mile",
                "distance": {"basis": "actual", "stated": False},
                "sourceRef": f"Table 8, cells D{number}:F{number}",
                # Published per gas. The value above is co2 + (28 ch4 + 265 n2o) / 1000.
                "gases": {"co2Kg": text(co2), "ch4G": text(ch4), "n2oG": text(n2o)},
            }
        )
    return {
        "id": "us-epa-2025",
        "publisher": "US Environmental Protection Agency",
        "title": "GHG Emission Factors Hub 2025, Table 8",
        "version": "2025",
        "published": "2025-01-15",
        "sourceUrl": "https://www.epa.gov/system/files/other-files/2025-01/ghg-emission-factors-hub-2025.xlsx",
        "sourceSha256": EPA["sha256"],
        "licence": EPA_LICENCE,
        "attribution": "Source: US Environmental Protection Agency, GHG Emission Factors Hub, January 2025.",
        "validity": {
            "from": "2025-01-01",
            "to": None,
            "basis": "convention",
            "note": "EPA states no validity period. We use the edition's year until a newer edition.",
        },
        "gwp": "IPCC AR5, 100 years",
        "factors": factors,
    }


def main() -> None:
    labels = {row[0]: row for row in uk_rows(load(UK_EDITIONS[2026]))}
    check_against_full_set()
    stale = []
    for factor_set in (uk_set(2025, labels), uk_set(2026, labels), epa_set()):
        path = OUT / f"{factor_set['id']}.json"
        content = json.dumps(factor_set, indent=2, ensure_ascii=False) + "\n"
        if "--check" in sys.argv:
            if not path.exists() or path.read_text(encoding="utf-8") != content:
                stale.append(path.name)
        else:
            path.write_text(content, encoding="utf-8", newline="\n")
        print(f"{factor_set['id']}: {len(factor_set['factors'])} factors")
    if stale:
        sys.exit(f"committed data differs from the sources: {', '.join(stale)}")


if __name__ == "__main__":
    main()
