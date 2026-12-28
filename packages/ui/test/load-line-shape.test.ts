import { describe, expect, it } from "vitest";

import { endOf, historyShape, positionOf, TAIL, WIDTH } from "../src/load-line-shape.ts";

describe("the drawing of the history", () => {
  it("interrupts the line where the ledger had no total", () => {
    const { line, gaps } = historyShape([10, 20, null, 20]);
    // Two separate strokes, and nothing drawn from the second total to the fourth.
    expect(line.match(/M/g)).toHaveLength(2);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]?.x).toBe(positionOf(2, 4));
    expect(gaps[0]?.width).toBeCloseTo(WIDTH / 3);
  });

  it("steps: a total holds until the next publication", () => {
    const { line } = historyShape([50, 100]);
    expect(line).toBe(`M0 54H${WIDTH}L${WIDTH} 8H${WIDTH + TAIL}`);
  });

  it("puts the first and last publication at the ends, and a single one in the middle", () => {
    expect([positionOf(0, 5), positionOf(4, 5), positionOf(0, 1)]).toEqual([0, WIDTH, WIDTH / 2]);
    expect(endOf(4, 5)).toBe(WIDTH + TAIL);
  });

  it("survives a ledger with nothing in it", () => {
    expect(historyShape([null]).line).toBe("");
    expect(historyShape([0]).line).not.toContain("NaN");
  });
});
