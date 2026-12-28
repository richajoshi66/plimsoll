"""Recalculate the golden vectors without the engine, using Python's own exact fractions.

    python tools/check_vectors.py            # compare with the committed expectations
    python tools/check_vectors.py --write    # fill them in, for a new vector

The engine is tested against the same file, so both implementations must agree on every digit and
every input hash. This one is a script on purpose: it reads the published data and the method's
three constants, and imports nothing from the packages.
"""

import hashlib
import json
import sys
from decimal import ROUND_HALF_EVEN, Decimal, localcontext
from fractions import Fraction
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VECTORS = ROOT / "packages" / "factors" / "test" / "vectors" / "golden.json"
DATA = ROOT / "packages" / "factors" / "data"

TONNES = {"kg": Fraction(1, 1000), "tonne": Fraction(1), "short_ton": Fraction("0.90718474")}
KILOMETRES = {"km": Fraction(1), "mile": Fraction("1.609344")}
PLANNED_TO_ACTUAL = {"road": "1.05", "sea": "1.15"}


def fixed(value: Fraction, places: int) -> str:
    """Round half to even. Python's round() on a Fraction is exact and does the same."""
    with localcontext() as context:
        context.prec = 60
        units = Decimal(round(value * 10**places))
        return str(units.scaleb(-places).quantize(Decimal(1).scaleb(-places), ROUND_HALF_EVEN))


def find(prefix: str, element: dict, stage: str) -> dict | None:
    found = []
    for path in sorted(DATA.glob(f"{prefix}-*.json")):
        book = json.loads(path.read_text(encoding="utf-8"))
        start, end = book["validity"]["from"], book["validity"]["to"]
        if element["activityDate"] < start or (end and element["activityDate"] >= end):
            continue
        for row in book["factors"]:
            if (row["mode"], row["category"], row["stage"]) == (
                element["mode"],
                element["category"],
                stage,
            ):
                kept = {k: v for k, v in row.items() if k != "gases"}
                common = {"factorSet": book["id"], "quality": "default"}
                found.append(kept | common | {"validFrom": start, "validTo": end})
    if len(found) > 1:
        sys.exit(f"{element['id']}: {len(found)} factors")
    return found[0] if found else None


def expect(vector: dict) -> dict:
    element = vector["element"]
    mass, distance = element["mass"], element["distance"]
    tonne_km = (
        Fraction(mass["value"])
        * TONNES[mass["unit"]]
        * Fraction(distance["value"])
        * KILOMETRES[distance["unit"]]
    )
    factors = {stage: find(vector["factors"], element, stage) for stage in ("ttw", "wtt")}
    assert factors["ttw"], element["id"]
    adjust = "1"
    if distance["basis"] == "sfd" and factors["ttw"]["distance"]["basis"] == "actual":
        adjust = PLANNED_TO_ACTUAL.get(element["mode"], "1")

    kg = {}
    for stage, factor in factors.items():
        if factor is None:
            continue
        activity = tonne_km
        if factor["unit"] == "kgCO2e/short-ton-mile":
            activity = tonne_km / (TONNES["short_ton"] * KILOMETRES["mile"])
        kg[stage] = fixed(activity * Fraction(adjust) * Fraction(factor["value"]), 6)

    inputs = {
        "method": "plimsoll/1",
        "element": element,
        "factors": [factor for factor in factors.values() if factor],
    }
    canonical = json.dumps(inputs, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return {
        "tonneKm": fixed(tonne_km, 4),
        "distanceAdjustment": adjust,
        "ttwFactor": factors["ttw"]["id"],
        "ttwCo2eKg": kg["ttw"],
        "wttCo2eKg": kg.get("wtt"),
        "wtwCo2eKg": str(Decimal(kg["ttw"]) + Decimal(kg["wtt"])) if "wtt" in kg else None,
        "inputHash": hashlib.sha256(canonical.encode()).hexdigest(),
    }


def main() -> None:
    book = json.loads(VECTORS.read_text(encoding="utf-8"))
    wrong = []
    for vector in book["vectors"]:
        expected = expect(vector)
        if "--write" in sys.argv:
            vector["expected"] = expected
        elif vector["expected"] != expected:
            wrong.append(f"{vector['name']}: committed {vector['expected']}, here {expected}")
    if "--write" in sys.argv:
        content = json.dumps(book, indent=2, ensure_ascii=False) + "\n"
        VECTORS.write_text(content, encoding="utf-8", newline="\n")
    if wrong:
        sys.exit("\n".join(wrong))
    print(f"{len(book['vectors'])} golden vectors agree")


if __name__ == "__main__":
    main()
