import { readFile } from "node:fs/promises";

import openapiTS, { astToString } from "openapi-typescript";
import { describe, expect, it } from "vitest";

import { address, publicationNumber, readSearch } from "../src/lib/address.ts";
import {
  amount,
  count,
  day,
  dayBefore,
  difference,
  kgToTonnes,
  moment,
  monthAfter,
  monthName,
  shareOf,
  tonnes,
  tonnesDifference,
} from "../src/lib/format.ts";
import { assumption, basis, causes, editionOf, mode, reason } from "../src/lib/words.ts";

describe("numbers", () => {
  it("keep digits that a JavaScript number would lose", () => {
    const text = "123456789012345678.123457";
    expect(Number(text).toFixed(6)).not.toBe(text);
    expect(amount(text, 6)).toBe("123,456,789,012,345,678.123457");
  });

  it("round half to even, as the ledger does", () => {
    expect([amount("0.125", 2), amount("0.135", 2), amount("2.5", 0)]).toEqual([
      "0.12",
      "0.14",
      "2",
    ]);
  });

  it.each([
    ["1197.698880", "1.197698880"],
    ["0.000001", "0.000000001"],
    ["12.5", "0.0125"],
    ["-57292.000000", "-57.292000000"],
    ["7", "0.007"],
  ])("%s kg is %s t", (kg, t) => {
    expect(kgToTonnes(kg)).toBe(t);
  });

  it("show the sign of a difference, and none for zero", () => {
    expect(["-57292", "20000", "0"].map((kg) => tonnesDifference(kg))).toEqual([
      "−57.29",
      "+20.00",
      "0.00",
    ]);
    expect(difference("1.25")).toBe("+1.2");
    expect([tonnes("544440.1"), count(1234)]).toEqual(["544.44", "1,234"]);
  });

  it("compare a part with the whole, also when there is nothing", () => {
    expect([shareOf("1", "4"), shareOf("1", "0")]).toEqual([0.25, 0]);
  });
});

describe("dates", () => {
  it("are read from the text, whatever the computer's time zone", () => {
    expect(moment("2026-12-31T23:59:59.999999Z")).toBe("31 Dec 2026, 23:59 UTC");
    expect([day("2026-03-01"), dayBefore("2026-03-01"), dayBefore("2027-01-01")]).toEqual([
      "1 Mar 2026",
      "28 Feb 2026",
      "31 Dec 2026",
    ]);
  });

  it("know the month after December", () => {
    expect([monthName("2025-12"), monthAfter("2025-12"), monthAfter("2026-08")]).toEqual([
      "Dec 2025",
      "2026-01",
      "2026-09",
    ]);
  });
});

describe("addresses", () => {
  it("carry the moment and leave out what is not set", () => {
    expect(address("/shipments", { lane: "A & B > C", seq: 3, mode: undefined })).toBe(
      "/shipments?lane=A+%26+B+%3E+C&seq=3",
    );
    expect(address("/")).toBe("/");
  });

  it("refuse an unreadable publication instead of showing the latest", () => {
    expect([publicationNumber("0"), publicationNumber(undefined)]).toEqual([0, undefined]);
    for (const bad of ["1e3", "-1", "latest", "9999999999"]) {
      expect(() => publicationNumber(bad)).toThrow();
    }
  });

  it("are read once per name", async () => {
    const search = Promise.resolve({ seq: ["1", "2"], by: "", other: "x" });
    expect(await readSearch(search, ["seq", "by"])).toEqual({ seq: "1" });
  });
});

describe("words", () => {
  it("exist for the API's codes, and an unknown code is shown as it is", () => {
    expect(causes(["activity_corrected", "factor_changed"])).toBe(
      "Shipment data corrected and emission factor changed",
    );
    expect([mode("inland_waterway"), mode("new")]).toEqual(["Inland waterway", "new"]);
    expect([basis("gcd"), basis("new")]).toEqual(["Great-circle distance", "new"]);
    expect([reason("import"), assumption("new")]).toEqual(["File import", "new"]);
    expect(editionOf("uk-ghg-2026/27_304_3132_14_1")).toBe("uk-ghg-2026");
  });
});

describe("the API's types", () => {
  it("match the contract (pnpm --filter @plimsoll/web api-types)", async () => {
    const contract = new URL("../../api/openapi.json", import.meta.url);
    const committed = await readFile(new URL("../src/lib/api-types.ts", import.meta.url), "utf8");
    // The program puts a notice above what the library returns.
    expect(committed).toContain(astToString(await openapiTS(contract)));
  });
});
